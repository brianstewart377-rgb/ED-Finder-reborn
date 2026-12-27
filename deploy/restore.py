#!/usr/bin/env python3
"""Bring a backup back, or try whether the newest ones would come back.

    sudo python3 restore.py test      try it: reads the newest full backup to its
                                      last byte, then brings members' data back
                                      in a database of its own, thrown away
                                      afterwards. Starts in the background and
                                      returns at once. Never touches the site's
                                      database.
    sudo python3 restore.py result    how that test went, or how far it is

    sudo python3 restore.py look NAME      what a small backup holds, beside what
                                           the database holds. Changes nothing.
    sudo python3 restore.py members NAME --replace
                                           bring a small backup back: what the
                                           members' tables hold is replaced by
                                           what is in it. Everybody signs in
                                           once more afterwards
    sudo python3 restore.py full NAME      bring a whole database back, into an
                                           empty one. About a day's work.

NAME is a backup's name as "backup.py status" shows it. The README ("Bringing a
backup back") says which of these to use when, step by step.

Why pg_restore alone is not enough for a small backup:

  - Members' journals point at records in another part of the database. They are
    in a file of their own (records.gz), and a database may know the same record
    under another number, so they are matched and not just copied.
  - The backup lists its tables by name, and the database refuses a row that
    comes before the one it points at. So the rules between tables are set aside
    while the rows go in, and every one of them is checked at the end.

All of it is one step for the database: either everything is there afterwards,
every rule holds and every table has the number of rows the backup has, or
nothing has changed.

BACKUPS MADE BEFORE 23 DECEMBER 2026 have no records.gz. They can be brought back
all the same. A record that is in neither the backup nor the database is replaced
by a stand-in that says so. Nothing a member wrote is lost by that: the record
only said by which reader, and when, a journal was read, so the site may ask the
member to send that journal again. With a full backup from after the journal
arrived brought back first, the real records are there and no stand-in is made.

The test's database: a container of its own, from the image the site's database
runs, with no network and its own folder on the backup drive; never more than two
processor cores, at the lowest priority, and a small share of memory. Its one
password-less user can be reached by nothing outside that container. It is removed
at the end, whichever way the test ends.

Settings are backup.py's, which must be beside this script. Standard library
only; needs Python 3.9 or newer.
"""
from __future__ import annotations

import argparse
import copy
import fcntl
import gzip
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Dict, Iterator, List, Optional, Sequence, Tuple

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import backup  # noqa: E402  (the settings, and how a backup is read)
from backup import BackupError, Settings, size_text, took  # noqa: E402

# The two roles the migrations make (016 and 030). They belong to the database
# server and not to the database, so no backup of the database holds them, and a
# full backup cannot be brought back without them. Neither can sign in, so
# neither has a password. A test fails when a migration adds another.
ROLES = ("v3_derived_purge_executor", "v3_station_observer")

# The parts of the database that are made again every night or from Spansh's
# files. The test leaves their rows out: they are nearly all of the size.
MADE_AGAIN = re.compile(r"^(v3_gen_.*|v3_derived|v3_spatial|v3_state|v3_retired|v3_purge_staging)$")

# The nightly work. While a full backup is brought back, which takes a day, none of
# it may start. A backup made meanwhile would be of a half filled database and the
# newest one there is, and a full one would hold the restore up for hours. The other
# jobs would find a database that is not whole.
NIGHTLY = ("edfinder-galaxy-update", "edfinder-state-refresh", "edfinder-backup-small", "edfinder-backup-full",
           "edfinder-backup-again")
STOP_NIGHTLY = "sudo systemctl stop " + " ".join(name + ".timer" for name in NIGHTLY)

TEST_CONTAINER = "edfinder-restore-test"
TEST_FOLDER = "restore-test-database"
TEST_LOG = "restore-test.log"
# The name starts as the backups' do, so that the network check does not restart
# the machine while it runs (network_check.py).
TEST_UNIT = "edfinder-backup-test.service"
TEST_ROOM = 20e9
# The test may start from 07:00 until 21:00 UTC, not on a Sunday: away from the
# nightly work (02:30 to about 07:00) and from the weekly full backup.
TEST_HOURS = range(7, 21)
START_SECONDS = 300
# What the test's database may use. The Pi does not keep the limits set on its
# containers' memory, so PostgreSQL is told to be small as well: under 1 GB. Its
# files are thrown away, so it need not be careful with them.
TEST_SETTINGS = ("listen_addresses=127.0.0.1", "shared_buffers=256MB", "work_mem=16MB", "maintenance_work_mem=256MB",
                 "max_connections=10", "max_worker_processes=2", "max_parallel_workers=0",
                 "max_parallel_maintenance_workers=0", "autovacuum=off", "fsync=off", "full_page_writes=off",
                 "synchronous_commit=off", "wal_level=minimal", "max_wal_senders=0", "jit=off")

SOMEBODY_SQL = ("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                "AND backend_type = 'client backend' AND pid <> pg_backend_pid()")

RECORDS_SQL = """
CREATE TEMP TABLE edf_record (part text, kept jsonb) ON COMMIT DROP;
COPY pg_temp.edf_record FROM stdin;
%s\\.
CREATE TEMP TABLE edf_source (was bigint PRIMARY KEY, now bigint NOT NULL) ON COMMIT DROP;
CREATE TEMP TABLE edf_policy (was bigint PRIMARY KEY, now bigint NOT NULL) ON COMMIT DROP;
DO $records$
DECLARE
    one record;
    here bigint;
    there bigint;
BEGIN
    -- A source is known by its code, and a policy by its source and version:
    -- this database may have given the same one another number.
    FOR one IN SELECT r.* FROM pg_temp.edf_record t
                CROSS JOIN LATERAL jsonb_populate_record(NULL::v3_source.source, t.kept) r WHERE t.part = 'source'
    LOOP
        SELECT s.source_id INTO here FROM v3_source.source s WHERE s.source_code = one.source_code;
        IF here IS NULL THEN
            here := one.source_id;
            IF EXISTS (SELECT 1 FROM v3_source.source s WHERE s.source_id = here) THEN
                SELECT max(s.source_id) + 1 INTO here FROM v3_source.source s;
            END IF;
            INSERT INTO v3_source.source SELECT r.* FROM jsonb_populate_record(
                NULL::v3_source.source, to_jsonb(one) || jsonb_build_object('source_id', here)) r;
        END IF;
        INSERT INTO pg_temp.edf_source VALUES (one.source_id, here);
    END LOOP;
    FOR one IN SELECT r.* FROM pg_temp.edf_record t
                CROSS JOIN LATERAL jsonb_populate_record(NULL::v3_source.source_rights_policy, t.kept) r WHERE t.part = 'policy'
    LOOP
        SELECT m.now INTO there FROM pg_temp.edf_source m WHERE m.was = one.source_id;
        SELECT p.rights_policy_id INTO here FROM v3_source.source_rights_policy p
         WHERE p.source_id = there AND p.policy_version = one.policy_version;
        IF here IS NULL THEN
            here := one.rights_policy_id;
            IF EXISTS (SELECT 1 FROM v3_source.source_rights_policy p WHERE p.rights_policy_id = here) THEN
                SELECT max(p.rights_policy_id) + 1 INTO here FROM v3_source.source_rights_policy p;
            END IF;
            INSERT INTO v3_source.source_rights_policy SELECT r.* FROM jsonb_populate_record(
                NULL::v3_source.source_rights_policy,
                to_jsonb(one) || jsonb_build_object('rights_policy_id', here, 'source_id', there)) r;
        END IF;
        INSERT INTO pg_temp.edf_policy VALUES (one.rights_policy_id, here);
    END LOOP;
END $records$;
INSERT INTO v3_source.source_artifact
SELECT a.* FROM pg_temp.edf_record t
  JOIN pg_temp.edf_source s ON s.was = (t.kept->>'source_id')::bigint
  JOIN pg_temp.edf_policy p ON p.was = (t.kept->>'rights_policy_id')::bigint
 CROSS JOIN LATERAL jsonb_populate_record(NULL::v3_source.source_artifact,
       t.kept || jsonb_build_object('source_id', s.now, 'rights_policy_id', p.now)) a
 WHERE t.part = 'artifact'
ON CONFLICT DO NOTHING;
INSERT INTO v3_source.source_run
SELECT r.* FROM pg_temp.edf_record t
  JOIN pg_temp.edf_source s ON s.was = (t.kept->>'source_id')::bigint
  JOIN pg_temp.edf_policy p ON p.was = (t.kept->>'rights_policy_id')::bigint
  LEFT JOIN v3_source.source_artifact a ON a.artifact_id = (t.kept->>'artifact_id')::uuid AND a.source_id = s.now
  LEFT JOIN v3_source.source_run other ON other.source_id = s.now
        AND other.idempotency_key = t.kept->>'idempotency_key'
 CROSS JOIN LATERAL jsonb_populate_record(NULL::v3_source.source_run, t.kept || jsonb_build_object(
       'source_id', s.now, 'rights_policy_id', p.now, 'artifact_id', a.artifact_id,
       -- The same journal sent once more since the backup: both records stay.
       'idempotency_key', (t.kept->>'idempotency_key') || CASE WHEN other.source_run_id IS NULL THEN ''
                          ELSE ' (from a backup: ' || (t.kept->>'source_run_id') || ')' END)) r
 WHERE t.part = 'run'
   AND NOT EXISTS (SELECT 1 FROM v3_source.source_run known WHERE known.source_run_id = (t.kept->>'source_run_id')::uuid);
"""

# After rows were given numbers by hand, the next number the database gives
# must be a free one (as migration 030 does it).
NUMBERS_SQL = """
SELECT setval('v3_source.source_source_id_seq', GREATEST(
    (SELECT max(source_id) FROM v3_source.source), (SELECT last_value FROM v3_source.source_source_id_seq)));
SELECT setval('v3_source.source_rights_policy_rights_policy_id_seq', GREATEST(
    (SELECT max(rights_policy_id) FROM v3_source.source_rights_policy),
    (SELECT last_value FROM v3_source.source_rights_policy_rights_policy_id_seq)));
"""

STAND_INS_SQL = """
CREATE TEMP TABLE edf_missing ON COMMIT DROP AS
SELECT pointed.id FROM (%s) pointed
 WHERE NOT EXISTS (SELECT 1 FROM v3_source.source_run r WHERE r.source_run_id = pointed.id);
DO $stand_ins$
DECLARE
    here bigint;
    policy bigint;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_temp.edf_missing) THEN
        RETURN;
    END IF;
    INSERT INTO v3_source.source (source_code, display_name, authority_class)
    VALUES ('frontier_journal', 'Frontier Elite Dangerous Journal', 'FRONTIER_DIRECT')
    ON CONFLICT (source_code) DO NOTHING;
    SELECT s.source_id INTO STRICT here FROM v3_source.source s WHERE s.source_code = 'frontier_journal';
    INSERT INTO v3_source.source_rights_policy (source_id, policy_version, rights_class, retention_class,
                                                distribution_allowed, effective_at)
    VALUES (here, 'restored-without-record', 'PRIVATE_ONLY', 'PRIVATE_USER_CONTENT', false, now())
    ON CONFLICT (source_id, policy_version) DO NOTHING;
    SELECT p.rights_policy_id INTO STRICT policy FROM v3_source.source_rights_policy p
     WHERE p.source_id = here AND p.policy_version = 'restored-without-record';
    INSERT INTO v3_source.source_run (source_run_id, source_id, rights_policy_id, acquisition_kind, trust_zone, run_state,
        idempotency_key, started_at, completed_at, importer_version, importer_code_sha256, importer_config_sha256,
        normalizer_version, normalizer_sha256)
    SELECT m.id, here, policy, 'JOURNAL_IMPORT', 'PRIVATE', 'SUCCEEDED', 'restored without its record: ' || m.id,
           now(), now(), 'restored-without-record', nothing.hash, nothing.hash, 'restored-without-record', nothing.hash
      FROM pg_temp.edf_missing m CROSS JOIN (SELECT decode(repeat('00', 32), 'hex') AS hash) nothing;
END $stand_ins$;
SELECT 'edf|stand-ins|' || count(*) FROM pg_temp.edf_missing;
"""

CHECKS_SQL = """
CREATE TEMP TABLE edf_table (name regclass PRIMARY KEY, expected bigint NOT NULL) ON COMMIT DROP;
INSERT INTO pg_temp.edf_table VALUES %s;
CREATE TEMP TABLE edf_said (line text) ON COMMIT DROP;
DO $checks$
DECLARE
    one record;
    found_ bigint;
BEGIN
    FOR one IN SELECT name, expected FROM pg_temp.edf_table LOOP
        EXECUTE format('SELECT count(*) FROM %%s', one.name) INTO found_;
        IF found_ <> one.expected THEN
            RAISE EXCEPTION '%% has %% rows, and the backup has %%', one.name, found_, one.expected;
        END IF;
    END LOOP;
    -- Every rule that ties one of these tables to another, whichever way.
    FOR one IN
        SELECT c.conrelid::regclass AS child, c.confrelid::regclass AS parent, cardinality(c.conkey) AS columns,
               NOT EXISTS (SELECT 1 FROM pg_temp.edf_table t WHERE t.name = c.confrelid) AS outside,
               bool_and(NOT a.attnotnull) AS may_be_empty, min(quote_ident(a.attname)) AS first_column,
               string_agg(format('c.%%I IS NOT NULL', a.attname), ' AND ') AS filled,
               string_agg(format('p.%%I = c.%%I', b.attname, a.attname), ' AND ') AS same
          FROM pg_constraint c
         CROSS JOIN LATERAL unnest(c.conkey, c.confkey) AS k(mine, theirs)
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.mine
          JOIN pg_attribute b ON b.attrelid = c.confrelid AND b.attnum = k.theirs
         WHERE c.contype = 'f'
           AND (c.conrelid IN (SELECT name FROM pg_temp.edf_table) OR c.confrelid IN (SELECT name FROM pg_temp.edf_table))
         GROUP BY c.oid, c.conrelid, c.confrelid, c.conkey
         ORDER BY 1, 2
    LOOP
        EXECUTE format('SELECT count(*) FROM %%s c WHERE %%s AND NOT EXISTS (SELECT 1 FROM %%s p WHERE %%s)',
                       one.child, one.filled, one.parent, one.same) INTO found_;
        CONTINUE WHEN found_ = 0;
        IF one.outside AND one.may_be_empty AND one.columns = 1
           AND one.child IN (SELECT name FROM pg_temp.edf_table) THEN
            -- A note of something this database does not have, that may be left
            -- empty (the background job that dealt with a request, say).
            EXECUTE format('UPDATE %%s c SET %%s = NULL WHERE %%s AND NOT EXISTS (SELECT 1 FROM %%s p WHERE %%s)',
                           one.child, one.first_column, one.filled, one.parent, one.same);
            INSERT INTO pg_temp.edf_said VALUES (format('edf|emptied|%%s.%%s|%%s', one.child, one.first_column, found_));
        ELSE
            RAISE EXCEPTION '%% rows of %% point at rows of %% that are not there', found_, one.child, one.parent;
        END IF;
    END LOOP;
END $checks$;
SELECT line FROM pg_temp.edf_said;
"""

# A sign-in lasts for weeks (config.py of the site), and the backup has the ones of
# its night: with them somebody would be in again who has signed out since, or was
# signed out, a lost phone say. So they are all ended.
#
# The same goes for what a member can take back at any moment, and which works on by
# itself until they do: the phones that get messages, the carrier links, and the
# system a commander was seen in last. Nobody can tell from a backup who has taken
# what back since, so none of it comes back (personal_data_registry.json). Each is
# made again by whoever still wants it. The table of phones came with migration 067.
TAKEN_BACK = ("v3_private.member_phone", "v3_private.haul_frontier_link", "v3_private.commander_position")
NOBODY_IN_SQL = """
DO $nobody_in$
DECLARE
    one text;
BEGIN
    UPDATE v3_identity.session SET session_state = 'REVOKED', revoked_at = GREATEST(now(), created_at),
           revocation_reason = 'backup_brought_back' WHERE session_state = 'ACTIVE';
    FOREACH one IN ARRAY ARRAY[%s] LOOP
        IF to_regclass(one) IS NOT NULL THEN
            EXECUTE 'DELETE FROM ' || one;
        END IF;
    END LOOP;
END $nobody_in$;
""" % ", ".join("'%s'" % table for table in TAKEN_BACK)


def say(message: str) -> None:
    print(message, flush=True)


def now() -> datetime:
    return datetime.now(timezone.utc)


# -- the database a backup goes into -------------------------------------------------


def tell(server: Settings, script: Iterator[bytes]) -> List[List[str]]:
    """Send one long script to the database and return the lines it answered that
    begin with "edf|", in parts. The script is made as it is sent. Where making
    it fails, its last lines (COMMIT) are never sent, so nothing has changed."""
    # Terse: an error says which rule was broken, and not the member's row.
    command = server.tool("psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=terse",
                          "-U", server.db_user, "-d", server.db_name, stdin=True)
    with tempfile.TemporaryFile() as answers, tempfile.TemporaryFile() as errors:
        try:
            process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=answers, stderr=errors)
        except OSError as error:
            raise BackupError("the database could not be asked: %s" % error) from error
        try:
            for part in script:
                process.stdin.write(part)
        except BrokenPipeError:
            pass  # it has stopped with an error, which is read below
        finally:
            try:
                process.stdin.close()
            except BrokenPipeError:
                pass  # the same
            code = process.wait()
        if code != 0:
            raise BackupError("the database refused it, and nothing was changed: %s" % backup.said_by(errors))
        answers.seek(0)
        lines = answers.read().decode("utf-8", "replace").splitlines()
    return [line.split("|")[1:] for line in lines if line.startswith("edf|")]


def make_roles(server: Settings) -> None:
    """The roles a full backup expects, where they are not there yet."""
    statement = "DO $roles$ BEGIN %s END $roles$" % " ".join(
        "IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '%s') THEN CREATE ROLE %s NOLOGIN NOINHERIT; END IF;"
        % (role, role) for role in ROLES)
    # psql prints "DO"; an error is raised by query().
    backup.query(server, statement)


def rows_as_sql(server: Settings, dump: Path) -> Iterator[bytes]:
    """A backup's rows as the commands that put them in."""
    with open(dump, "rb") as handle, tempfile.TemporaryFile() as errors:
        process = subprocess.Popen(server.tool("pg_restore", "--data-only", "--file=-", stdin=True),
                                   stdin=handle, stdout=subprocess.PIPE, stderr=errors)
        try:
            yield from iter(lambda: process.stdout.read(backup.CHUNK), b"")
        finally:
            process.stdout.close()
            code = process.wait()
        if code != 0:
            raise BackupError("the backup does not read back: %s" % backup.said_by(errors))


def check_fingerprints(folder: Path) -> bool:
    """Whether a small backup's files are as they were written. False where it
    was made before they were noted."""
    prints = backup.noted(folder).get("sha256")
    if not isinstance(prints, dict):
        return False
    for name, print_ in prints.items():
        if not (folder / name).is_file() or backup.fingerprint(folder / name) != print_:
            raise BackupError("%s in %s is damaged: it is not what was written there. Use an earlier backup"
                              % (name, folder.name))
    return True


def dumps_in(folder: Path) -> List[Path]:
    found = [folder / name for name in ("users.dump", "sightings.dump", "history.dump") if (folder / name).is_file()]
    if folder / "users.dump" not in found:
        raise BackupError("%s holds no users.dump, so it is no small backup" % folder)
    return found


def whole_parts(tables: Sequence[str]) -> List[str]:
    """The parts of the database (schemas) a small backup holds all of. The one
    or two tables in it from a part that is made again every night (the history of
    factions, in v3_state) do not make that part one of them."""
    parts = {table.split(".")[0].strip('"') for table in tables}
    return sorted(part for part in parts if not MADE_AGAIN.match(part))


def rows_in(server: Settings, folder: Path) -> Dict[str, int]:
    """Every table in a small backup with its number of rows, counted in its files."""
    rows: Dict[str, int] = {}
    for dump in dumps_in(folder):
        rows.update(backup.rows_in_file(server, dump))
    return rows


def rows_there(server: Settings, tables: Sequence[str]) -> Dict[str, Optional[int]]:
    """The same tables in the database; None for one that is not there."""
    listed = ", ".join("('%s')" % table.replace("'", "''") for table in tables)
    present = set(backup.query(server, "SELECT name FROM (VALUES %s) AS wanted(name) WHERE to_regclass(name) IS NOT NULL"
                               % listed).splitlines())
    if not present:
        return {table: None for table in tables}
    counted = backup.query(server, " UNION ALL ".join(
        "SELECT '%s', count(*) FROM %s" % (table.replace("'", "''"), table) for table in tables if table in present))
    numbers = {name: int(number) for name, number in (line.rsplit("|", 1) for line in counted.splitlines())}
    return {table: numbers.get(table) for table in tables}


def members_script(server: Settings, folder: Path, rows: Dict[str, int]) -> Iterator[bytes]:
    """Everything the database is told, from BEGIN to COMMIT."""
    tables = sorted(rows)
    schemas = whole_parts(tables)
    yield (b"BEGIN;\nSET LOCAL lock_timeout = '10s';\nSET LOCAL statement_timeout = 0;\n")
    records = folder / "records.gz"
    if records.is_file():
        head, tail = RECORDS_SQL.split("%s")
        yield head.encode("utf-8")
        try:
            with gzip.open(records, "rb") as packed:
                yield from iter(lambda: packed.read(backup.CHUNK), b"")
        except (OSError, EOFError) as error:
            raise BackupError("records.gz in %s is damaged: %s" % (folder.name, error)) from error
        yield tail.encode("utf-8")
    yield NUMBERS_SQL.encode("utf-8")
    # The rules between tables, and the ones that keep history from being
    # changed, wait until every row is in. CHECKS_SQL then looks at them all.
    yield b"SET LOCAL session_replication_role = replica;\n"
    yield "".join("DELETE FROM %s;\n" % table for table in tables).encode("utf-8")
    for dump in dumps_in(folder):
        yield from rows_as_sql(server, dump)
    yield b"\nSET LOCAL session_replication_role = origin;\n"
    yield ("ANALYZE %s;\n" % ", ".join(tables)).encode("utf-8")
    pointing = backup.pointers(server, schemas)["source_run_id"]
    yield (STAND_INS_SQL % backup.pointed_at(pointing)).encode("utf-8")
    yield (CHECKS_SQL % ", ".join("('%s', %d)" % (table.replace("'", "''"), rows[table]) for table in tables)).encode("utf-8")
    yield NOBODY_IN_SQL.encode("utf-8")
    yield b"COMMIT;\n"


def bring_members(server: Settings, folder: Path, tell_him: Callable[[str], None] = say) -> Dict[str, int]:
    """Replace what the members' tables hold with what a small backup holds.
    Returns the rows of each table."""
    marked = check_fingerprints(folder)
    rows = rows_in(server, folder)
    noted = backup.noted(folder).get("rows")
    if noted is not None and noted != rows:
        raise BackupError("%s holds other numbers of rows than were noted when it was made" % folder.name)
    missing = [table for table, there in rows_there(server, sorted(rows)).items() if there is None]
    if missing:
        raise BackupError("this database has no %s, which the backup has. Apply the newest migrations first. "
                          "Nothing was changed" % ", ".join(missing))
    said = tell(server, members_script(server, folder, rows))
    schemas = whole_parts(sorted(rows))
    since = [name for name in backup.query(
        server, "SELECT quote_ident(schemaname) || '.' || quote_ident(tablename) FROM pg_tables WHERE schemaname IN (%s) "
        "ORDER BY 1" % ", ".join("'%s'" % schema for schema in schemas)).splitlines()
        if name not in rows and name not in backup.FILLED_BY_MIGRATIONS]
    if since:
        tell_him("   Not in this backup, because it is older than they are, and left as they were: %s." % ", ".join(since))
    if not marked:
        tell_him("   This backup is from before fingerprints were kept, so only its reading to the end was checked.")
    for kind, *more in said:
        if kind == "stand-ins" and int(more[0]):
            tell_him("   %s of the journals' own records are in neither this backup nor the database. A stand-in "
                     "was made for each. Everything the members sent is there; the site may ask for those journals "
                     "again." % more[0])
        elif kind == "emptied":
            tell_him("   %s: %s pointed at something this database does not have, and are now empty." % (more[0], more[1]))
    return rows


def bring_full(server: Settings, dump: Path, *how: str) -> None:
    """Bring a full backup back, or the parts of it that ``how`` asks for."""
    command = server.tool("pg_restore", "-U", server.db_user, "-d", server.db_name, "--no-owner", "--exit-on-error",
                          *how, stdin=True)
    with tempfile.TemporaryFile() as errors:
        try:
            code = backup.pour(dump, command, errors)
        except OSError as error:
            raise BackupError("pg_restore could not be run: %s" % error) from error
        if code != 0:
            raise BackupError("pg_restore stopped with an error: %s" % backup.said_by(errors))


# -- by hand, after a loss -------------------------------------------------------------


def named_backup(settings: Settings, name: str, folder: Path, pattern: "re.Pattern[str]") -> Path:
    unattached = backup.unattached_drive(settings)
    if unattached:
        raise BackupError(unattached)
    if not pattern.match(name) or not (folder / name).exists():
        raise BackupError("there is no backup named %s in %s. \"sudo python3 %s status\" lists the ones there are"
                          % (name, folder, HERE / "backup.py"))
    return folder / name


def look(settings: Settings, name: str) -> int:
    folder = named_backup(settings, name, settings.small_directory, backup.SMALL_NAME)
    marked = check_fingerprints(folder)
    rows = rows_in(settings, folder)
    there = rows_there(settings, sorted(rows))
    say("%s: %s, made %s UTC. It reads to its end%s." % (
        name, size_text(backup.size_of(folder)), backup.made_at(folder).strftime("%d %B %Y, %H:%M"),
        ", and its files are as they were written" if marked else ""))
    say("%-44s %12s %12s" % ("Table", "in backup", "in database"))
    for table in sorted(rows):
        number = there[table]
        say("%-44s %12d %12s" % (table, rows[table], "no table" if number is None else number))
    say("%-44s %12d %12d" % ("Together", sum(rows.values()), sum(number or 0 for number in there.values())))
    others = int(backup.query(settings, SOMEBODY_SQL))
    say("Connected to that database now: %d (the site, the listener and the nightly jobs count)." % others)
    say("Nothing was changed.")
    return 0


def members(settings: Settings, name: str, replace: bool) -> int:
    folder = named_backup(settings, name, settings.small_directory, backup.SMALL_NAME)
    others = int(backup.query(settings, SOMEBODY_SQL))
    if others:
        raise BackupError("this database is in use (%d connected): the site, the listener or a nightly job. Stop them "
                          "first (README, \"Bringing a backup back\"). Nothing was changed" % others)
    accounts = rows_there(settings, ["v3_identity.account"])["v3_identity.account"]
    if accounts and not replace:
        raise BackupError("this database holds the data of %d members already. To replace all of it with what is in "
                          "%s, give the command again with --replace. Nothing was changed" % (accounts, name))
    began = time.monotonic()
    say("Bringing back %s ..." % name)
    rows = bring_members(settings, folder)
    say("DONE in %s: %d tables, %d rows, the same numbers as in the backup, and every rule between them holds."
        % (took(time.monotonic() - began), len(rows), sum(rows.values())))
    say("Everybody signs in once more: every sign-in that was in the backup is ended now. One of them could be on a phone "
        "that was lost since.")
    if rows.get("v3_private.member_phone"):
        say("Messages on phones are off as well. Whoever wants them switches them on again on their phone.")
    if rows.get("v3_private.haul_frontier_link"):
        say("The carrier links with Frontier are gone as well. Whoever wants theirs links their carrier again, in Haul.")
    if rows.get("v3_private.commander_position"):
        say("Where each commander was last is not known now. It is again as soon as their plugin says it.")
    say("What was taken away since that backup is back too, for example a member you stopped, an invite you took back or a "
        "plugin key that was cancelled. Do that once more.")
    say("Tell the members: a build that somebody stopped sharing since is shared again. Whoever did that does it once more, "
        "in Haul.")
    return 0


def full(settings: Settings, name: str) -> int:
    dump = named_backup(settings, name, settings.full_directory, backup.FULL_NAME)
    if int(backup.query(settings, "SELECT count(*) FROM pg_tables WHERE schemaname LIKE 'v3\\_%'")):
        raise BackupError("this database is not empty. A full backup goes into an empty one only. Nothing was changed")
    awake = [unit for name_ in NIGHTLY for unit in (name_ + ".timer", name_ + ".service") if running(unit)]
    if awake:
        raise BackupError("the nightly work would meet a half filled database, and a backup made of that would be the "
                          "newest one (%s). Nothing was changed. Run this first, and this command again when no job of it "
                          "runs any more:\n%s\nAfter the small backup is back too, the README says how to start it again"
                          % (", ".join(awake), STOP_NIGHTLY))
    smalls = backup.backups(settings.small_directory, backup.SMALL_NAME)
    began = time.monotonic()
    say("Bringing back the whole database from %s (%s). This takes about a day at its full size ..."
        % (name, size_text(dump.stat().st_size)))
    make_roles(settings)
    try:
        bring_full(settings, dump)
    except BackupError as error:
        raise BackupError("%s. This database is now half filled, and must be made empty before the next try"
                          % str(error).rstrip(".")) from error
    say("Everything is in, after %s. Counting the tables afresh, so that searches are quick ..."
        % took(time.monotonic() - began))
    tell(settings, iter([NOBODY_IN_SQL.encode("utf-8"), b"ANALYZE;\n"]))
    say("DONE in %s: %d tables. Now bring back %s over it, and start the nightly work again only after that (README)."
        % (took(time.monotonic() - began), backup.tables_in(settings),
           smalls[-1].name if smalls else "the newest small backup"))
    return 0


# -- the test ---------------------------------------------------------------------------


def docker(*args: str, timeout: float = 120) -> "subprocess.CompletedProcess[str]":
    try:
        return subprocess.run(["docker", *args], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise BackupError("docker could not be asked: %s" % error) from error


def tidy(settings: Settings) -> None:
    """Take away the test's own container and folder. Nothing else is touched:
    both names are fixed, and the site's database has neither."""
    if settings.db_container == TEST_CONTAINER:
        raise BackupError("EDFINDER_DB_CONTAINER names the restore test's own container")
    if docker("container", "inspect", TEST_CONTAINER).returncode == 0:
        gone = docker("rm", "-f", "-v", TEST_CONTAINER)
        if gone.returncode != 0:
            raise BackupError("the test's container could not be removed: %s" % gone.stderr.strip()[-300:])
    folder = settings.directory / TEST_FOLDER
    if folder.is_symlink():
        raise BackupError("%s is a link and not the test's own folder" % folder)
    if folder.is_dir():
        shutil.rmtree(folder)


def test_lock(settings: Settings):
    handle = open(settings.directory / ".lock-restore-test", "w")
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        raise BackupError("a restore test is already running. \"sudo python3 %s result\" says how far it is"
                          % (HERE / "restore.py")) from None
    return handle


def ready_for_test(settings: Settings) -> Tuple[Path, Path]:
    """The newest full and small backup, or why the test cannot start now."""
    problem = backup.drive_problem(settings)
    if problem:
        raise BackupError(problem)
    moment = now()
    if moment.weekday() == backup.FULL_DUE_WEEKDAY or moment.hour not in TEST_HOURS:
        raise BackupError("it is %s UTC. The test takes a few hours, so it starts between %02d:00 and %02d:00 UTC, and "
                          "not on a Sunday: it would meet the nightly work or the weekly backup"
                          % (moment.strftime("%A %H:%M"), TEST_HOURS.start, TEST_HOURS.stop))
    others = copy.copy(settings)
    others.not_during = [*settings.not_during, backup.FULL_SERVICE, "edfinder-backup-small.service"]
    busy = backup.running_jobs(others)
    if busy:
        raise BackupError("%s is running. Start the test when it has finished" % " and ".join(busy))
    fulls = backup.backups(settings.full_directory, backup.FULL_NAME)
    smalls = backup.backups(settings.small_directory, backup.SMALL_NAME)
    if not fulls or not smalls:
        raise BackupError("there is no %s backup to try" % ("full" if not fulls else "small"))
    free = shutil.disk_usage(settings.directory).free
    if free < TEST_ROOM:
        raise BackupError("%s free on the backup drive, and the test wants %s" % (size_text(free), size_text(TEST_ROOM)))
    return fulls[-1], smalls[-1]


def throwaway(settings: Settings) -> Settings:
    """Start the test's own database, and say how to reach it: like the site's,
    but in the other container."""
    image = docker("container", "inspect", "--format", "{{.Image}}", settings.db_container)
    if image.returncode != 0:
        raise BackupError("the site's database container was not found: %s" % image.stderr.strip()[-300:])
    folder = settings.directory / TEST_FOLDER
    folder.mkdir(mode=0o700)
    # Not as root inside either: as the image's own database user.
    user, group = (999, 999) if os.geteuid() == 0 else (os.geteuid(), os.getegid())
    os.chown(folder, user, group)
    started = docker(
        "run", "-d", "--name", TEST_CONTAINER, "--network", "none", "--restart", "no", "--pull", "never",
        "--user", "%d:%d" % (user, group), "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--cpus", "2", "--cpu-shares", "64", "--memory", "2g", "--memory-swap", "2g", "--pids-limit", "200",
        "--oom-score-adj", "900", "--shm-size", "256m",
        "--mount", "type=bind,source=%s,target=/var/lib/postgresql" % folder,
        "-e", "POSTGRES_USER=" + settings.db_user, "-e", "POSTGRES_DB=" + settings.db_name,
        "-e", "POSTGRES_HOST_AUTH_METHOD=trust", image.stdout.strip(),
        *(part for setting in TEST_SETTINGS for part in ("-c", setting)))
    if started.returncode != 0:
        raise BackupError("the test's database could not be started: %s" % started.stderr.strip()[-300:])
    server = copy.copy(settings)
    server.db_container = TEST_CONTAINER
    waiting = time.monotonic()
    # Over its network address: while it is being set up it answers on its socket only.
    while docker("exec", TEST_CONTAINER, "psql", "-X", "-h", "127.0.0.1", "-U", server.db_user, "-d", server.db_name,
                 "-c", "SELECT 1").returncode != 0:
        if time.monotonic() - waiting > START_SECONDS:
            raise BackupError("the test's database did not start: %s" % docker("logs", "--tail", "5", TEST_CONTAINER).stderr[-300:])
        time.sleep(1)
    return server


def try_them(settings: Settings, dump: Path, folder: Path, tell_him: Callable[[str], None]) -> None:
    server = throwaway(settings)
    size = dump.stat().st_size
    written = backup.noted(dump).get("sha256")
    began = time.monotonic()
    tell_him("1. The newest full backup, %s (%s): reading it from its first byte to its last ..." % (dump.name, size_text(size)))
    backup.read_through(server, dump, str(written) if written else None)
    tell_him("   Whole. It took %s.%s" % (took(time.monotonic() - began), "" if written else
             " (It was made before fingerprints were kept, so only that it can be read to its end is known.)"))
    began = time.monotonic()
    tell_him("2. The same backup, brought back in a database of its own, all but the galaxy's own rows ...")
    make_roles(server)
    bring_full(server, dump, "--section=pre-data")
    schemas = [schema for schema in backup.query(server, "SELECT nspname FROM pg_namespace WHERE nspname LIKE 'v3\\_%' "
                                                 "ORDER BY 1").splitlines() if not MADE_AGAIN.match(schema)]
    bring_full(server, dump, "--section=data", *(part for schema in schemas for part in ("-n", schema)))
    bring_full(server, dump, "--section=post-data")
    accounts = rows_there(server, ["v3_identity.account"])["v3_identity.account"]
    tell_him("   It came back: %d tables, and %s members among them. It took %s."
             % (backup.tables_in(server), accounts, took(time.monotonic() - began)))
    began = time.monotonic()
    tell_him("3. The newest small backup, %s, brought back over it, as after a loss ..." % folder.name)
    rows = bring_members(server, folder, tell_him)
    tell_him("   It came back: %d tables of members' data and sightings, %d rows, the same numbers as in the backup. "
             "It took %s." % (len(rows), sum(rows.values()), took(time.monotonic() - began)))


def run_test(settings: Settings) -> int:
    """The test itself, here and now. Everything it says is kept for "result"."""
    dump, folder = ready_for_test(settings)
    with test_lock(settings):
        log = settings.directory / TEST_LOG
        if log.exists():
            log.unlink()
        with backup.new_file(log) as kept:
            def tell_him(line: str) -> None:
                say(line)
                kept.write((line + "\n").encode("utf-8"))
                kept.flush()

            tell_him("Restore test, started %s UTC. The site's database is not touched."
                     % now().strftime("%d %B %Y, %H:%M"))
            code = 1
            try:
                tidy(settings)
                try:
                    try_them(settings, dump, folder, tell_him)
                    code = 0
                finally:
                    tidy(settings)
            except BackupError as error:
                tell_him("FAILED: %s." % error)
                tell_him("The site and its database were not touched.")
                return 1
            tell_him("PASSED, %s UTC. Both backups come back. The test's own database has been removed."
                     % now().strftime("%H:%M"))
            return code


def running(unit: str) -> bool:
    try:
        done = subprocess.run(["systemctl", "is-active", unit], stdin=subprocess.DEVNULL, capture_output=True,
                              text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise BackupError("systemd could not be asked what is running: %s" % error) from error
    return done.stdout.strip() in ("active", "activating", "deactivating")


def start_test(settings: Settings) -> int:
    """Start the test in the background, so that it goes on when the terminal closes."""
    if os.geteuid() != 0:
        raise BackupError("run this with sudo")
    if running(TEST_UNIT):
        raise BackupError("a restore test is already running. \"sudo python3 %s result\" says how far it is"
                          % (HERE / "restore.py"))
    ready_for_test(settings)
    here = str(HERE / "restore.py")
    done = subprocess.run(
        ["systemd-run", "--unit=" + TEST_UNIT, "--description=ED-Finder: try whether the backups come back", "--collect",
         "--property=Nice=15", "--property=IOSchedulingClass=idle", "--property=RuntimeMaxSec=8h",
         "--property=ExecStopPost=/usr/bin/python3 %s tidy" % here, "/usr/bin/python3", here, "test", "--here"],
        stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=60)
    if done.returncode != 0:
        raise BackupError("systemd would not start it: %s" % done.stderr.strip()[-300:])
    say("Started, in the background. It takes one to three hours. The site stays up, and you can close this window.")
    say("To see how far it is, and later how it went:  sudo python3 %s result" % here)
    return 0


def result(settings: Settings) -> int:
    log = settings.directory / TEST_LOG
    going = running(TEST_UNIT)
    if not log.exists():
        say("The test has just started." if going else "No restore test has been run yet.")
        return 0
    lines = log.read_text(encoding="utf-8").splitlines()
    for line in lines:
        say(line)
    if any(line.startswith("PASSED") for line in lines):
        return 0
    if going:
        say("Still going. Look again later.")
        return 0
    if not any(line.startswith("FAILED") for line in lines):
        say("It was cut off before its end (the machine was restarted, say). The site was not touched. Start it again.")
    return 1


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Bring a backup back, or try whether the newest ones would come back.")
    commands = parser.add_subparsers(dest="command", required=True)
    trying = commands.add_parser("test", help="try whether the newest backups come back, in the background")
    trying.add_argument("--here", action="store_true", help="run it in this window instead (what the background job does)")
    commands.add_parser("result", help="how the test went, or how far it is")
    commands.add_parser("tidy", help="remove what a test that was cut off left behind")
    for name, help_ in (("look", "what a small backup holds, beside what the database holds"),
                        ("members", "bring a small backup back"), ("full", "bring a full backup back into an empty database")):
        one = commands.add_parser(name, help=help_)
        one.add_argument("name", help="the backup's name, as \"backup.py status\" shows it")
        if name == "members":
            one.add_argument("--replace", action="store_true", help="replace the members' data that is there now")
    asked = parser.parse_args(argv)
    try:
        settings = Settings()
        if asked.command == "test":
            return run_test(settings) if asked.here else start_test(settings)
        if asked.command == "tidy":
            with test_lock(settings):
                tidy(settings)
            return 0
        if asked.command == "result":
            return result(settings)
        if asked.command == "look":
            return look(settings, asked.name)
        if asked.command == "members":
            return members(settings, asked.name, asked.replace)
        return full(settings, asked.name)
    except BackupError as error:
        say("FAILED: %s." % error)
        return 1


if __name__ == "__main__":
    # Nobody but root reads anything this makes, folders and locks included.
    os.umask(0o077)
    sys.exit(main())
