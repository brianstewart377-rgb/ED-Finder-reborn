#!/usr/bin/env python3
"""Back up the ED-Finder database on the machine that runs the site.

    sudo python3 backup.py check    say what a backup would do, and whether the
                                    machine is ready. Changes nothing.
    sudo python3 backup.py small    back up what cannot be made again
    sudo python3 backup.py full     back up the whole database
    sudo python3 backup.py status   list the backups that are there
    sudo python3 backup.py again    start the full backup once more if the last
                                    Sunday's never came to its end (a timer
                                    runs this on the other mornings)

Two kinds of backup, because the database is two kinds of thing.

  small   What cannot be made again: everything users have written (their
          accounts, watchlists and journal imports), what the EDDN listener
          has gathered from the live feed, the history of the factions in
          members' systems (the public files only have today's), and this
          machine's own settings files that hold no password or key. Every night. It began as a few
          megabytes and a minute, and grows with what the listener gathers.
          It can be brought back on its own: the records that members'
          journals point at, in another part of the database, are in it too
          (records.gz), and nothing else that its rows need is missing.

  full    The whole database in one file. The galaxy in it could be built
          again from Spansh's public files, but that takes days; this file
          brings it back in hours. Tens of gigabytes and a few hours. Once a
          week.

Where they go: EDFINDER_BACKUP_DIR, which must be on a different drive from
the database. A backup on the database's own drive is lost with it, so the
tool refuses that. Where the machine's list of drives (/etc/fstab) says a
drive is attached at that folder or above it, the tool also refuses to run
unless one is: with the drive switched off, the folder is still there, on
another drive, and the backups would quietly go to it (they did, for ten
days in November 2026). Each backup is written under a name ending in ".partial"
and given its real name only when it is complete and has been read back, so a
backup that is there is a whole one.

Read back means every byte. While a backup is written its fingerprint (SHA-256)
is taken; then it is pushed out to the drive, read from the drive again, and
must have the same fingerprint, and PostgreSQL's own pg_restore must be able to
read it to its end. Until December 2026 only its list of contents was read,
which stands at the front of the file: one cut short behind it passed. For the
weekly full backup this is one more pass over the file, after the database has
been let go; the time it took is in the note beside the file and in "status".
The fingerprint is kept there as well, so that damage done later can be seen
(restore.py test).

A full backup that is cut off, by a power cut say, is tried again the next
morning at 07:00 UTC, and every morning until one has come to its end: see
"again" above and edfinder-backup-again.timer.

How many are kept: the newest 14 small ones and the newest 2 full ones. Older
ones are removed only after a new one is safely there. If the drive is too
full for a new full backup, the oldest full ones go first, but never the last
one. Only files this tool made, by their names, are ever removed.

A full backup reads every table for hours, and while it does, no job can
have a table to itself. The nightly state refresh needs that for a moment
(it empties one table and fills it again), and would wait behind the backup
with everything that reads that table waiting behind it. So a full backup
waits for a nightly job that is running to finish (8 hours at most), the
nightly jobs wait for a full backup that is running (systemd's order), and
its timer is set for a time when none starts for hours. The wait is done here
because systemd cannot do it both ways: two jobs that each wait for the other
are a loop, and systemd refuses to start the second of them. Start one by
hand through systemd, so that the nightly jobs wait their turn:

    sudo systemctl start edfinder-backup-full.service

To bring a backup back, or to try whether one would come back, see restore.py
beside this script and the README ("Bringing a backup back").

Settings come from the environment, then from a "deploy.conf" file beside
this script (KEY=VALUE lines, shared with the other tools), then from the
defaults below. No setting holds a password.

Passwords and keys are never copied. The drive the backups are on is not
locked, so anyone who held it would hold them. They live in
EDFINDER_BACKUP_SECRETS_DIR (/etc/edfinder on the Pi) and in /etc/edfinder-keys,
and the tool refuses to run if EDFINDER_BACKUP_SETTINGS names either, or
anything inside them. What the small backup does keep of that folder is the
names of its files and of the settings in its ".env" files, never a value, so
that a machine built again knows what to make again (README, "Backups").

Standard library only; needs Python 3.9 or newer.
"""
from __future__ import annotations

import argparse
import fcntl
import gzip
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

HERE = Path(__file__).resolve().parent

DEFAULTS: Dict[str, str] = {
    # Where backups are kept. On the Pi, a folder on the drive it starts
    # from, which is not the drive the database is on.
    "EDFINDER_BACKUP_DIR": "/var/backups/edfinder",
    # The folder the database's drive is mounted at. Backups may not go on
    # that drive. Empty: do not check (a machine with one drive only).
    "EDFINDER_BACKUP_DATA_DIR": "/srv/data",
    # The machine's list of its drives and the folder each is attached at.
    # Where it says a drive belongs at the backup folder or above it, a backup
    # is refused unless a drive is attached there. Empty: do not check.
    "EDFINDER_BACKUP_FSTAB": "/etc/fstab",
    # How many of each kind to keep.
    "EDFINDER_BACKUP_KEEP_SMALL": "14",
    "EDFINDER_BACKUP_KEEP_FULL": "2",
    # How pg_dump squeezes the file.
    "EDFINDER_BACKUP_COMPRESS": "zstd:3",
    # The small backup: the parts of the database that hold what users have
    # written, and the settings files and folders of this machine.
    "EDFINDER_BACKUP_SCHEMAS": "v3_identity v3_private",
    # Also in the small backup, in a file of its own: what the EDDN listener
    # has gathered. It can only be gathered as it happens, so a lost week of
    # it is lost for good. Empty: leave it out.
    "EDFINDER_BACKUP_SIGHTINGS_SCHEMAS": "v3_observe",
    # And single tables, in a third file, from parts of the database that are
    # otherwise made again every night. The readings of factions and of
    # populations are kept from day to day, and Spansh's files only have the
    # newest one. A table that is not there yet is said and left out. Empty: none.
    "EDFINDER_BACKUP_TABLES": "v3_state.faction_reading v3_state.population_reading",
    "EDFINDER_BACKUP_SETTINGS": "/opt/edfinder/deploy.conf",
    # The folder where this machine keeps its passwords and keys. Never
    # copied (the backup drive is not locked): only the names of what is in it
    # are noted. Empty: there is no such folder. /etc/edfinder-keys, where the
    # carrier link's lock key and the key for messages on phones are, is always
    # kept out as well.
    "EDFINDER_BACKUP_SECRETS_DIR": "/etc/edfinder",
    # Room that must still be free on the backup drive after a full backup.
    "EDFINDER_BACKUP_SPARE_GB": "20",
    # The nightly jobs a full backup must not run beside (systemd units).
    "EDFINDER_BACKUP_NOT_DURING": "edfinder-galaxy-update.service edfinder-state-refresh.service",
    # The database: its container, and the user and database name inside it
    # (the same settings the galaxy update uses). No password belongs here.
    "EDFINDER_DB_CONTAINER": "edfinder-v3-phase4c-full-20260827_r5-postgres",
    "EDFINDER_DB_USER": "edfinder_v3",
    "EDFINDER_DB_NAME": "edfinder_v3_phase4c_full_20260827_r5",
}

NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
TABLE_NAME = re.compile(r"^[a-z][a-z0-9_]{0,62}\.[a-z][a-z0-9_]{0,62}$")
COMPRESS = re.compile(r"^(none|gzip|lz4|zstd)(:[0-9]{1,2})?$")
STAMP = "%Y%m%dT%H%M%SZ"
# The names this tool gives its backups. Nothing else is ever removed.
SMALL_NAME = re.compile(r"^edfinder-small-[0-9]{8}T[0-9]{6}Z$")
FULL_NAME = re.compile(r"^edfinder-full-[0-9]{8}T[0-9]{6}Z\.dump$")
PARTIAL = ".partial"
# Where passwords and keys are kept, besides EDFINDER_BACKUP_SECRETS_DIR. Never
# copied into a backup, whatever EDFINDER_BACKUP_SETTINGS says.
ALWAYS_SECRET = ("/etc/edfinder-keys",)
# A line of a ".env" file that sets a setting: NAME=value, perhaps after "export ".
SETTING_NAME = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=")
# With no earlier full backup to go by, how big one is taken to be: this
# share of the database's size on disk. A dump leaves the indexes out and is
# squeezed, so the real figure is well under it.
FIRST_FULL_SHARE = 0.4
# With an earlier one to go by: its size, and this much more.
NEXT_FULL_GROWTH = 1.25
# A small backup with an earlier one to go by: that one's size, this many
# times over, must be free before a new one is begun. Twice, since it grows
# with what the listener gathers, so that the night it is refused there would
# still have been room: the email comes before a backup is cut short.
NEXT_SMALL_ROOM = 2.0
# A full backup waits this long at most for a nightly job to finish: with the
# few hours the backup itself takes, that stays inside its service's 12 hours.
WAIT_FOR_JOBS_SECONDS = 8 * 3600
WAIT_POLL_SECONDS = 60
WAIT_NOTE_SECONDS = 30 * 60
# When the week's full backup is due: Sundays at 07:00 UTC, as its timer says.
FULL_DUE_WEEKDAY, FULL_DUE_HOUR = 6, 7
FULL_SERVICE = "edfinder-backup-full.service"

# Files are read and written this much at a time, and what has been read is
# dropped from the machine's memory every so often: a file of over 100 GB would
# otherwise push out what the site needs there.
CHUNK = 1 << 20
DROP_EVERY = 64 * CHUNK

# Tables whose rows a migration writes (030), so that they are there in any
# database the sightings are brought back into: their rows are left out of the
# sightings' file, or bringing them back would stop at the first one.
FILLED_BY_MIGRATIONS = ("v3_observe.sighting_source_binding",)

# The start of one table's rows in what pg_restore writes out.
COPY_LINE = re.compile(rb"^COPY (.+?) \(.*\) FROM stdin;$")

# Members' journals point at records in another part of the database, which say
# where each one came from and by which reader it was read. PostgreSQL refuses a
# row that points at nothing, so the ones pointed at go into the small backup.
# This finds the columns that point there, so that a new one is not forgotten.
POINTERS_SQL = """
SELECT b.attname, c.conrelid::regclass::text, quote_ident(a.attname)
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
 CROSS JOIN LATERAL unnest(c.conkey, c.confkey) AS k(mine, theirs)
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.mine
  JOIN pg_attribute b ON b.attrelid = c.confrelid AND b.attnum = k.theirs
 WHERE c.contype = 'f' AND n.nspname IN (%s)
   AND ((c.confrelid = to_regclass('v3_source.source_run') AND b.attname = 'source_run_id')
     OR (c.confrelid = to_regclass('v3_source.source_artifact') AND b.attname = 'artifact_id'))
 ORDER BY 1, 2, 3"""
RECORDS_SQL = """COPY (
WITH RECURSIVE wanted(id) AS (
    SELECT id FROM (%(runs)s) pointed
    UNION
    SELECT r.retry_of_source_run_id FROM v3_source.source_run r JOIN wanted ON r.source_run_id = wanted.id
     WHERE r.retry_of_source_run_id IS NOT NULL
), runs AS (
    SELECT r.* FROM v3_source.source_run r WHERE r.source_run_id IN (SELECT id FROM wanted)
), artifacts AS (
    SELECT a.* FROM v3_source.source_artifact a
     WHERE a.artifact_id IN (SELECT artifact_id FROM runs UNION SELECT id FROM (%(artifacts)s) pointed)
), policies AS (
    SELECT p.* FROM v3_source.source_rights_policy p
     WHERE p.rights_policy_id IN (SELECT rights_policy_id FROM runs UNION SELECT rights_policy_id FROM artifacts)
)
SELECT 'source', to_jsonb(s) FROM v3_source.source s
 WHERE s.source_id IN (SELECT source_id FROM runs UNION SELECT source_id FROM artifacts UNION SELECT source_id FROM policies)
UNION ALL SELECT 'policy', to_jsonb(p) FROM policies p
UNION ALL SELECT 'artifact', to_jsonb(a) FROM artifacts a
UNION ALL SELECT 'run', to_jsonb(r) FROM runs r
) TO STDOUT"""

TABLES_SQL = "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')"
SIZE_SQL = "SELECT pg_database_size(current_database())"


class BackupError(Exception):
    """Something went wrong; the message says what, in plain words."""


def say(message: str) -> None:
    print(message, flush=True)


def read_conf(path: Path) -> Dict[str, str]:
    values: Dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def size_text(count: float) -> str:
    for unit, step in (("GB", 1e9), ("MB", 1e6), ("kB", 1e3)):
        if count >= step:
            return "%.1f %s" % (count / step, unit)
    return "%d bytes" % count


def took(seconds: float) -> str:
    if seconds >= 3600:
        return "%d h %02d min" % (seconds // 3600, seconds % 3600 // 60)
    if seconds >= 60:
        return "%d min %02d s" % (seconds // 60, seconds % 60)
    return "%d s" % seconds


class Settings:
    def __init__(self, environ: Optional[Dict[str, str]] = None,
                 conf: Optional[Dict[str, str]] = None) -> None:
        environ = dict(os.environ if environ is None else environ)
        conf = read_conf(HERE / "deploy.conf") if conf is None else conf
        values = {key: environ.get(key, conf.get(key, default)) for key, default in DEFAULTS.items()}
        self.directory = Path(values["EDFINDER_BACKUP_DIR"])
        if not self.directory.is_absolute():
            raise BackupError("EDFINDER_BACKUP_DIR: %r is not a full path" % values["EDFINDER_BACKUP_DIR"])
        data = values["EDFINDER_BACKUP_DATA_DIR"].strip()
        self.data_directory: Optional[Path] = Path(data) if data else None
        fstab = values["EDFINDER_BACKUP_FSTAB"].strip()
        self.fstab: Optional[Path] = Path(fstab) if fstab else None
        try:
            self.keep_small = int(values["EDFINDER_BACKUP_KEEP_SMALL"])
            self.keep_full = int(values["EDFINDER_BACKUP_KEEP_FULL"])
            self.spare = float(values["EDFINDER_BACKUP_SPARE_GB"]) * 1e9
        except ValueError:
            raise BackupError("EDFINDER_BACKUP_KEEP_SMALL, _KEEP_FULL and _SPARE_GB must be numbers") from None
        if self.keep_small < 1 or self.keep_full < 1 or self.spare < 0:
            raise BackupError("EDFINDER_BACKUP_KEEP_SMALL and _KEEP_FULL must be 1 or more, and _SPARE_GB not below 0")
        self.compress = values["EDFINDER_BACKUP_COMPRESS"].strip()
        if not COMPRESS.match(self.compress):
            raise BackupError("EDFINDER_BACKUP_COMPRESS: %r is not a way pg_dump squeezes a file "
                              "(for example zstd:3 or gzip:6)" % self.compress)
        self.schemas = values["EDFINDER_BACKUP_SCHEMAS"].split()
        self.sightings_schemas = values["EDFINDER_BACKUP_SIGHTINGS_SCHEMAS"].split()
        self.tables = values["EDFINDER_BACKUP_TABLES"].split()
        self.settings_paths = [Path(item) for item in values["EDFINDER_BACKUP_SETTINGS"].split()]
        self.db_container = values["EDFINDER_DB_CONTAINER"]
        self.db_user = values["EDFINDER_DB_USER"]
        self.db_name = values["EDFINDER_DB_NAME"]
        for key, value in (("EDFINDER_DB_CONTAINER", self.db_container), ("EDFINDER_DB_USER", self.db_user),
                           ("EDFINDER_DB_NAME", self.db_name),
                           *(("EDFINDER_BACKUP_SCHEMAS", schema) for schema in self.schemas),
                           *(("EDFINDER_BACKUP_SIGHTINGS_SCHEMAS", schema) for schema in self.sightings_schemas)):
            if not NAME.match(value):
                raise BackupError("%s: %r is not a plain name" % (key, value))
        if not self.schemas:
            raise BackupError("EDFINDER_BACKUP_SCHEMAS names nothing to back up")
        for table in self.tables:
            if not TABLE_NAME.match(table):
                raise BackupError("EDFINDER_BACKUP_TABLES: %r is not a schema and a table (for example "
                                  "v3_state.faction_reading)" % table)
        for path in self.settings_paths:
            if not path.is_absolute():
                raise BackupError("EDFINDER_BACKUP_SETTINGS: %r is not a full path" % str(path))
        secrets = values["EDFINDER_BACKUP_SECRETS_DIR"].strip()
        self.secrets_directory: Optional[Path] = Path(secrets) if secrets else None
        if self.secrets_directory is not None and not self.secrets_directory.is_absolute():
            raise BackupError("EDFINDER_BACKUP_SECRETS_DIR: %r is not a full path" % secrets)
        for path in self.settings_paths:
            for folder in self.secret_folders:
                if inside(path, folder):
                    raise BackupError("EDFINDER_BACKUP_SETTINGS: %s is where passwords and keys are kept. "
                                      "The backup drive is not locked, so they are never copied there. "
                                      "Take it out of the list" % path)
        self.not_during = values["EDFINDER_BACKUP_NOT_DURING"].split()
        for unit in self.not_during:
            if not NAME.match(unit):
                raise BackupError("EDFINDER_BACKUP_NOT_DURING: %r is not a unit's name" % unit)

    @property
    def secret_folders(self) -> List[Path]:
        """Every folder whose contents must never be copied into a backup."""
        found = [Path(item) for item in ALWAYS_SECRET]
        if self.secrets_directory is not None:
            found.append(self.secrets_directory)
        return found

    @property
    def small_directory(self) -> Path:
        return self.directory / "small"

    @property
    def full_directory(self) -> Path:
        return self.directory / "full"

    def tool(self, name: str, *args: str, stdin: bool = False) -> List[str]:
        """A PostgreSQL tool run inside the database's container, as the
        database's own local user."""
        return ["docker", "exec", *(["-i"] if stdin else []), self.db_container, name, *args]


# -- the database ---------------------------------------------------------------


def query(settings: Settings, statement: str) -> str:
    command = settings.tool("psql", "-X", "-U", settings.db_user, "-d", settings.db_name, "-At", "-c", statement)
    try:
        done = subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise BackupError("the database could not be asked: %s" % error) from error
    if done.returncode != 0:
        raise BackupError("the database did not answer: %s" % done.stderr.strip()[-300:])
    return done.stdout.strip()


def tables_in(settings: Settings, schemas: Optional[Sequence[str]] = None,
              without_rows_of: Sequence[str] = ()) -> int:
    if schemas is None:
        return int(query(settings, TABLES_SQL))
    listed = ", ".join("'%s'" % schema for schema in schemas)
    left_out = ", ".join("'%s'" % table for table in without_rows_of)
    return int(query(settings, "SELECT count(*) FROM pg_tables WHERE schemaname IN (%s)%s" % (
        listed, " AND schemaname || '.' || tablename NOT IN (%s)" % left_out if left_out else "")))


def single_tables(settings: Settings) -> List[str]:
    """The single tables to back up that the database has."""
    if not settings.tables:
        return []
    listed = ", ".join("('%s')" % table for table in settings.tables)
    return query(settings, "SELECT name FROM (VALUES %s) AS wanted(name) WHERE to_regclass(name) IS NOT NULL "
                           "ORDER BY 1" % listed).splitlines()


def said_by(errors) -> str:
    """The end of what a program wrote on its error stream."""
    errors.seek(0)
    return errors.read().decode("utf-8", "replace").strip()[-300:]


def settle(handle) -> None:
    """Push a file out to the drive, and drop the copy kept in memory, so that
    what is read next comes from the drive."""
    handle.flush()
    os.fsync(handle.fileno())
    os.posix_fadvise(handle.fileno(), 0, 0, os.POSIX_FADV_DONTNEED)


def new_file(target: Path):
    """A new file that only its owner (root) can read, open for writing."""
    return os.fdopen(os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb")


def fingerprint(target: Path) -> str:
    digest = hashlib.sha256()
    with open(target, "rb") as handle:
        for part in iter(lambda: handle.read(CHUNK), b""):
            digest.update(part)
    return digest.hexdigest()


def dump(settings: Settings, target: Path, schemas: Optional[Sequence[str]] = None,
         without_rows_of: Sequence[str] = (), tables: Sequence[str] = ()) -> str:
    """One pg_dump file: the whole database, or the schemas or tables named. Returns the
    fingerprint of what pg_dump sent, taken before it went to the drive."""
    command = settings.tool("pg_dump", "-U", settings.db_user, "-d", settings.db_name,
                            "--format=custom", "--compress=" + settings.compress)
    if schemas is not None:
        # A schema that is not there is a mistake to hear about, not to skip.
        command += ["--strict-names", *(part for schema in schemas for part in ("-n", schema))]
    if tables:
        command += ["--strict-names", *(part for table in tables for part in ("-t", table))]
    command += ["--exclude-table-data=" + table for table in without_rows_of]
    return keep_output(command, target, "pg_dump")


def keep_output(command: Sequence[str], target: Path, name: str) -> str:
    """Run a program and keep what it writes in a new file, safely on the
    drive. Returns the fingerprint of what it wrote."""
    digest, size = hashlib.sha256(), 0
    with tempfile.TemporaryFile() as errors:
        try:
            with new_file(target) as out:
                process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=errors)
                try:
                    for part in iter(lambda: process.stdout.read(CHUNK), b""):
                        digest.update(part)
                        out.write(part)
                        size += len(part)
                    settle(out)
                finally:
                    # On an error here the pipe is closed, which ends the program.
                    process.stdout.close()
                    code = process.wait()
        except OSError as error:
            raise BackupError("%s could not be run, or its file not written: %s" % (name, error)) from error
        if code != 0:
            raise BackupError("%s stopped with an error: %s" % (name, said_by(errors)))
    if size == 0:
        raise BackupError("%s wrote an empty file" % name)
    return digest.hexdigest()


def tables_in_file(settings: Settings, target: Path) -> int:
    """How many tables' rows a backup's list of contents names. The list is at
    the front of the file: this says nothing about what comes after it."""
    try:
        with open(target, "rb") as handle:
            done = subprocess.run(settings.tool("pg_restore", "--list", stdin=True), stdin=handle,
                                  capture_output=True, timeout=600)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise BackupError("the backup could not be read back: %s" % error) from error
    if done.returncode != 0:
        raise BackupError("the backup does not read back: %s"
                          % done.stderr.decode("utf-8", "replace").strip()[-300:])
    return sum(1 for line in done.stdout.decode("utf-8", "replace").splitlines() if " TABLE DATA " in line)


def pour(target: Path, command: Sequence[str], errors, digest=None) -> int:
    """Give a program a big file to read, from its first byte to its last, and
    return its exit code. What has been read is dropped from memory as it goes:
    a file of over 100 GB would push out what the site needs there. With a
    digest the file is read to its end even if the program needs no more of it."""
    with open(target, "rb") as handle:
        process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=errors)
        done, taken = 0, True
        try:
            for part in iter(lambda: handle.read(CHUNK), b""):
                if digest is not None:
                    digest.update(part)
                done += len(part)
                if taken:
                    try:
                        process.stdin.write(part)
                    except BrokenPipeError:
                        taken = False  # it has stopped reading: its exit code says why
                if not taken and (digest is None or process.poll()):
                    break
                if done % DROP_EVERY == 0:
                    os.posix_fadvise(handle.fileno(), 0, done, os.POSIX_FADV_DONTNEED)
        finally:
            try:
                process.stdin.close()
            except BrokenPipeError:
                pass  # the same
            code = process.wait()
            os.posix_fadvise(handle.fileno(), 0, 0, os.POSIX_FADV_DONTNEED)
    return code


def read_through(settings: Settings, target: Path, written: Optional[str]) -> str:
    """Read a backup from the drive, from its first byte to its last, keeping
    nothing. It must have the fingerprint it was written with (where that is
    known), and pg_restore must be able to read it to its end. One pass over
    the file does both. Returns the fingerprint."""
    digest = hashlib.sha256()
    with tempfile.TemporaryFile() as errors:
        try:
            code = pour(target, settings.tool("pg_restore", "--file=/dev/null", stdin=True), errors, digest)
        except OSError as error:
            raise BackupError("the backup could not be read back: %s" % error) from error
        if code != 0:
            raise BackupError("the backup does not read back: %s" % said_by(errors))
    if written is not None and digest.hexdigest() != written:
        raise BackupError("the backup does not read back: what is on the drive is not what was written there "
                          "(its fingerprint differs)")
    return digest.hexdigest()


def rows_in_file(settings: Settings, target: Path) -> Dict[str, int]:
    """Read a (small) backup to its end and count the rows of each table in it,
    by the names PostgreSQL gives the tables."""
    rows: Dict[str, int] = {}
    table: Optional[str] = None
    with tempfile.TemporaryFile() as errors:
        try:
            with open(target, "rb") as handle:
                process = subprocess.Popen(settings.tool("pg_restore", "--data-only", "--file=-", stdin=True),
                                           stdin=handle, stdout=subprocess.PIPE, stderr=errors)
                try:
                    for line in process.stdout:
                        if table is not None:
                            if line == b"\\.\n":
                                table = None
                            else:
                                rows[table] += 1
                            continue
                        match = COPY_LINE.match(line)
                        if match:
                            table = match.group(1).decode("utf-8")
                            rows[table] = 0
                finally:
                    process.stdout.close()
                    code = process.wait()
        except OSError as error:
            raise BackupError("the backup could not be read back: %s" % error) from error
        if code != 0:
            raise BackupError("the backup does not read back: %s" % said_by(errors))
    if table is not None:
        raise BackupError("the backup does not read back: it ends in the middle of %s" % table)
    return rows


def pointers(settings: Settings, schemas: Sequence[str]) -> Dict[str, List[Tuple[str, str]]]:
    """The columns of these schemas' tables that point at the records of where
    data came from: {"source_run_id": [(table, column), ...], "artifact_id": ...}."""
    found: Dict[str, List[Tuple[str, str]]] = {"source_run_id": [], "artifact_id": []}
    answer = query(settings, POINTERS_SQL % ", ".join("'%s'" % schema for schema in schemas))
    for line in answer.splitlines():
        kind, table, column = line.split("|")
        found[kind].append((table, column))
    return found


def pointed_at(columns: Sequence[Tuple[str, str]]) -> str:
    """A question for every id those columns hold, each once."""
    return " UNION ".join("SELECT %s AS id FROM %s WHERE %s IS NOT NULL" % (column, table, column)
                          for table, column in columns) or "SELECT NULL::uuid AS id WHERE false"


def keep_records(settings: Settings, target: Path) -> Optional[int]:
    """The records that members' rows point at, one a line. Taken after the
    rows themselves: such a record is written before the first row that points
    at it and never removed, so none can be missing. None where nothing in
    these schemas can point at one."""
    columns = pointers(settings, settings.schemas)
    if not columns["source_run_id"] and not columns["artifact_id"]:
        return None
    statement = RECORDS_SQL % {"runs": pointed_at(columns["source_run_id"]),
                               "artifacts": pointed_at(columns["artifact_id"])}
    command = settings.tool("psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-U", settings.db_user,
                            "-d", settings.db_name, "-c", statement)
    count = 0
    with tempfile.TemporaryFile() as errors:
        try:
            with new_file(target) as out:
                process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=errors)
                try:
                    with gzip.GzipFile(fileobj=out, mode="wb") as packed:
                        for line in process.stdout:
                            packed.write(line)
                            count += 1
                    settle(out)
                finally:
                    process.stdout.close()
                    code = process.wait()
        except OSError as error:
            raise BackupError("the journals' records could not be kept: %s" % error) from error
        if code != 0:
            raise BackupError("the journals' records could not be read: %s" % said_by(errors))
    return count


# -- the folder -------------------------------------------------------------------


def same_drive(one: Path, other: Path) -> bool:
    return os.stat(one).st_dev == os.stat(other).st_dev


def nearest_existing(path: Path) -> Path:
    while not path.exists():
        path = path.parent
    return path


def listed_drive(folder: Path, fstab: Path) -> Optional[Path]:
    """The folder a drive must be attached at for ``folder`` to be on it, by
    the machine's own list (fstab's second column): the deepest one that is
    the folder or above it. None where the list names none but "/": the
    folder is then on the drive the machine starts from, which is always
    there."""
    try:
        lines = fstab.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return None
    found: Optional[Path] = None
    for line in lines:
        fields = line.split("#", 1)[0].split()
        if len(fields) < 2 or not fields[1].startswith("/"):
            continue
        # The list writes a space in a name as \040.
        place = Path(re.sub(r"\\([0-7]{3})", lambda match: chr(int(match.group(1), 8)), fields[1]))
        if place == Path("/") or not (place == folder or place in folder.parents):
            continue
        if found is None or len(place.parts) > len(found.parts):
            found = place
    return found


def unattached_drive(settings: Settings) -> Optional[str]:
    """What to say when the backup drive is not attached, or None."""
    if settings.fstab is None:
        return None
    place = listed_drive(settings.directory, settings.fstab)
    if place is None or os.path.ismount(place):
        return None
    return ("the backup drive is not attached. %s says a drive belongs at %s, and none is attached there, "
            "so a backup would land on another drive. Check that the drive is switched on and plugged "
            "in. Nothing was written" % (settings.fstab, place))


def drive_problem(settings: Settings) -> Optional[str]:
    """Why backups may not go where they are set to go, or None."""
    unattached = unattached_drive(settings)
    if unattached:
        return unattached
    if settings.data_directory is None:
        return None
    if not settings.data_directory.exists():
        return ("EDFINDER_BACKUP_DATA_DIR: %s is not there, so it cannot be told whether the backups "
                "would be on the database's own drive" % settings.data_directory)
    if same_drive(nearest_existing(settings.directory), settings.data_directory):
        return ("%s is on the same drive as the database (%s). A backup there would be lost with the "
                "database. Set EDFINDER_BACKUP_DIR to a folder on another drive"
                % (settings.directory, settings.data_directory))
    return None


def prepare(settings: Settings) -> None:
    problem = drive_problem(settings)
    if problem:
        raise BackupError(problem)
    try:
        for folder in (settings.directory, settings.small_directory, settings.full_directory):
            folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    except PermissionError:
        raise BackupError("%s cannot be written. Run this with sudo" % settings.directory) from None


def lock(settings: Settings, kind: str):
    """One backup of a kind at a time. The two kinds each have their own
    lock: they write to different folders and only read the database, so the
    nightly small backup must not fail because the weekly full one, which
    takes hours, is still going."""
    handle = open(settings.directory / (".lock-" + kind), "w")
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        raise BackupError("another %s backup is already running" % kind) from None
    return handle


def backups(folder: Path, pattern: "re.Pattern[str]") -> List[Path]:
    """This tool's finished backups in a folder, oldest first."""
    if not folder.is_dir():
        return []
    return sorted(item for item in folder.iterdir() if pattern.match(item.name))


def size_of(item: Path) -> int:
    if item.is_dir():
        return sum(part.stat().st_size for part in item.rglob("*") if part.is_file())
    return item.stat().st_size


def remove(item: Path) -> None:
    if item.is_dir():
        shutil.rmtree(item)
    else:
        item.unlink()
        note = item.with_name(item.name + ".json")
        if note.exists():
            note.unlink()


def clear_partials(folder: Path) -> None:
    """A backup that never finished (the machine went off, say) is no backup."""
    for item in folder.iterdir():
        if item.name.endswith(PARTIAL) and item.name.startswith("edfinder-"):
            say("Removing an unfinished backup left from before: %s" % item.name)
            if item.is_dir():
                shutil.rmtree(item)
            else:
                item.unlink()


def keep_newest(folder: Path, pattern: "re.Pattern[str]", keep: int) -> None:
    found = backups(folder, pattern)
    for item in found[:max(0, len(found) - keep)]:
        say("Removing the oldest: %s" % item.name)
        remove(item)


def running_jobs(settings: Settings) -> List[str]:
    """The nightly jobs that are running now. Empty where there is no systemd."""
    if not settings.not_during or shutil.which("systemctl") is None:
        return []
    try:
        done = subprocess.run(["systemctl", "is-active", *settings.not_during], stdin=subprocess.DEVNULL,
                              capture_output=True, text=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise BackupError("systemd could not be asked what is running: %s" % error) from error
    states = done.stdout.split()
    if len(states) != len(settings.not_during):
        raise BackupError("systemd gave an answer that could not be read: %r" % done.stdout.strip()[:200])
    # A job that runs once and ends is "activating" for as long as it runs.
    return [unit for index, unit in enumerate(settings.not_during) if states[index] in ("active", "activating")]


def minutes_text(seconds: float) -> str:
    minutes = int(seconds) // 60
    hours, minutes = divmod(minutes, 60)
    return ("%d h %d min" % (hours, minutes)) if hours else ("%d min" % minutes)


def wait_for_jobs(settings: Settings) -> None:
    """Wait until no nightly job is running. A full backup holds every table
    open for hours, and those jobs need one to themselves.

    systemd cannot do this wait: the nightly jobs already wait for a full
    backup, and two jobs that each wait for the other are a loop. On
    22 November 2026 a galaxy update that ran long made systemd refuse to
    start the Sunday backup at all ("Found ordering cycle")."""
    busy = running_jobs(settings)
    if not busy:
        return
    say("Waiting for %s to finish before the backup starts ..." % " and ".join(busy))
    began = last_note = time.monotonic()
    while busy:
        waited = time.monotonic() - began
        if waited >= WAIT_FOR_JOBS_SECONDS:
            raise BackupError("%s is still running after %s of waiting. A full backup holds every "
                              "table open for hours, and that job needs one to itself. Start the "
                              "backup once it has finished" % (" and ".join(busy), minutes_text(waited)))
        time.sleep(WAIT_POLL_SECONDS)
        busy = running_jobs(settings)
        if busy and time.monotonic() - last_note >= WAIT_NOTE_SECONDS:
            last_note = time.monotonic()
            say("  still waiting for %s, %s so far ..." % (" and ".join(busy),
                                                           minutes_text(last_note - began)))
    say("It has finished, after %s. Starting the backup." % minutes_text(time.monotonic() - began))


def stamp() -> str:
    return datetime.now(timezone.utc).strftime(STAMP)


def made_at(item: Path) -> datetime:
    text = re.search(r"[0-9]{8}T[0-9]{6}Z", item.name).group(0)  # type: ignore[union-attr]
    return datetime.strptime(text, STAMP).replace(tzinfo=timezone.utc)


# -- the two kinds ------------------------------------------------------------------


def inside(path: Path, folder: Path) -> bool:
    """Whether a path is the folder or anything in it, by its spelling alone
    (the folder need not exist)."""
    path, folder = Path(os.path.normpath(path)), Path(os.path.normpath(folder))
    return path == folder or folder in path.parents


def note_what_is_not_copied(settings: Settings) -> Dict[str, object]:
    """The names, and only the names, of what the secrets folder holds: its
    files, and the settings in each ".env" file. So that a machine built again
    knows what to make again. A value is never kept or shown."""
    folder = settings.secrets_directory
    if folder is None:
        return {}
    if not folder.is_dir():
        return {"folder": str(folder), "found": False}
    files: List[str] = []
    names: Dict[str, List[str]] = {}
    try:
        for path in sorted(folder.rglob("*")):
            if not path.is_file():
                continue
            relative = str(path.relative_to(folder))
            files.append(relative)
            if path.suffix == ".env":
                found: List[str] = []
                for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
                    match = SETTING_NAME.match(line)
                    if match and match.group(1) not in found:
                        found.append(match.group(1))
                names[relative] = found
    except PermissionError as error:
        raise BackupError("the secrets folder cannot be read (%s). Run this with sudo" % error.filename) from None
    return {"folder": str(folder), "found": True, "files": files, "setting_names": names}


def pack_settings(settings: Settings, target: Path) -> List[str]:
    """This machine's settings files that hold no password or key, in one file
    only root can read. Their contents are copied, never read here or shown."""
    missing = [str(path) for path in settings.settings_paths if not path.exists()]
    if missing:
        raise BackupError("EDFINDER_BACKUP_SETTINGS names what is not there: %s" % ", ".join(missing))
    descriptor = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    names: List[str] = []
    try:
        with os.fdopen(descriptor, "wb") as out, tarfile.open(fileobj=out, mode="w:gz") as archive:
            for path in settings.settings_paths:
                archive.add(str(path), arcname=str(path).lstrip("/"))
            names = archive.getnames()
    except PermissionError as error:
        raise BackupError("a settings file cannot be read (%s). Run this with sudo" % error.filename) from None
    return names


def room_for_small(settings: Settings) -> Optional[str]:
    """Why the drive has too little room for the next small backup, or None.
    It goes by the last one; before the first there is nothing to go by."""
    folder = settings.small_directory
    existing = backups(folder, SMALL_NAME)
    if not existing:
        return None
    last = size_of(existing[-1])
    needed = last * NEXT_SMALL_ROOM
    free = shutil.disk_usage(folder).free
    if free >= needed:
        return None
    return ("not enough room on the backup drive for a small backup: %s free, about %s needed (the last one "
            "was %s, and room for %g of that size is asked for, since it grows). %d small backups are kept in "
            "%s, %s in all. To see what is on the drive: sudo python3 %s status"
            % (size_text(free), size_text(needed), size_text(last), NEXT_SMALL_ROOM, len(existing), folder,
               size_text(sum(size_of(item) for item in existing)), Path(__file__).resolve()))


def small(settings: Settings) -> int:
    prepare(settings)
    with lock(settings, "small"):
        folder = settings.small_directory
        clear_partials(folder)
        # Before anything is asked of the database or written. Nothing is removed
        # to make the room: how many nights are kept is the owner's to change.
        no_room = room_for_small(settings)
        if no_room:
            raise BackupError(no_room + ". Nothing was written, and nothing was removed")
        began = time.monotonic()
        name = "edfinder-small-" + stamp()
        if (folder / name).exists():
            raise BackupError("a small backup was made this very second (%s). Run it again" % name)
        partial = folder / (name + PARTIAL)
        partial.mkdir(mode=0o700)
        try:
            say("Backing up what users have written (%s) ..." % ", ".join(settings.schemas))
            prints = {"users.dump": dump(settings, partial / "users.dump", settings.schemas)}
            wanted = tables_in(settings, settings.schemas)
            rows = rows_in_file(settings, partial / "users.dump")
            found = len(rows)
            if found != wanted or found == 0:
                raise BackupError("the backup holds %d tables, and the database has %d there" % (found, wanted))
            records = keep_records(settings, partial / "records.gz")
            sightings = 0
            if settings.sightings_schemas:
                say("Backing up what the listener has gathered (%s) ..." % ", ".join(settings.sightings_schemas))
                prints["sightings.dump"] = dump(settings, partial / "sightings.dump", settings.sightings_schemas,
                                                FILLED_BY_MIGRATIONS)
                wanted = tables_in(settings, settings.sightings_schemas, FILLED_BY_MIGRATIONS)
                gathered = rows_in_file(settings, partial / "sightings.dump")
                sightings = len(gathered)
                rows.update(gathered)
                if sightings != wanted or sightings == 0:
                    raise BackupError("the backup holds %d tables of sightings, and the database has %d there"
                                      % (sightings, wanted))
            single = single_tables(settings)
            for table in sorted(set(settings.tables) - set(single)):
                say("Note: the database has no %s yet, so it is left out." % table)
            if single:
                say("Backing up the history that cannot be had again (%s) ..." % ", ".join(single))
                prints["history.dump"] = dump(settings, partial / "history.dump", tables=single)
                history = rows_in_file(settings, partial / "history.dump")
                if sorted(history) != single:
                    raise BackupError("the backup holds the history of %s, and not of %s"
                                      % (", ".join(sorted(history)) or "nothing", ", ".join(single)))
                rows.update(history)
            say("Backing up this machine's settings (not its passwords or keys) ...")
            names = pack_settings(settings, partial / "settings.tar.gz")
            left_out = note_what_is_not_copied(settings)
            for name_, print_ in prints.items():
                if fingerprint(partial / name_) != print_:
                    raise BackupError("the backup does not read back: %s on the drive is not what was written there "
                                      "(its fingerprint differs)" % name_)
            for name_ in ("records.gz", "settings.tar.gz"):
                if (partial / name_).exists():
                    prints[name_] = fingerprint(partial / name_)
            about = {"made": datetime.now(timezone.utc).isoformat(timespec="seconds"), "kind": "small",
                     "database": settings.db_name, "schemas": settings.schemas, "tables": found,
                     "sightings_schemas": settings.sightings_schemas, "sightings_tables": sightings,
                     "single_tables": single,
                     "rows": rows, "records": records, "sha256": prints,
                     "settings_files": len(names), "not_copied": left_out, "bytes": size_of(partial)}
            with new_file(partial / "about.json") as out:
                out.write((json.dumps(about, indent=1) + "\n").encode("utf-8"))
                settle(out)
            partial.rename(folder / name)
        except BaseException:
            shutil.rmtree(partial, ignore_errors=True)
            raise
        say("DONE: %s (%s; %d tables, %d of sightings, %d of history, %d settings files) in %s."
            % (folder / name, size_text(about["bytes"]), found, sightings, len(single), len(names),
               took(time.monotonic() - began)))
        keep_newest(folder, SMALL_NAME, settings.keep_small)
    return 0


def room_for_full(settings: Settings) -> Tuple[float, str]:
    """How much room a full backup is taken to need, and what that rests on."""
    existing = backups(settings.full_directory, FULL_NAME)
    if existing:
        last = existing[-1].stat().st_size
        return last * NEXT_FULL_GROWTH + settings.spare, "the last one was %s" % size_text(last)
    whole = int(query(settings, SIZE_SQL))
    return whole * FIRST_FULL_SHARE + settings.spare, ("the database is %s on disk, and a first backup "
                                                       "is taken to be under %d%% of that"
                                                       % (size_text(whole), FIRST_FULL_SHARE * 100))


def make_room(settings: Settings, needed: float) -> None:
    """Remove the oldest full backups if that, and only that, makes the room.
    The newest is never removed."""
    folder = settings.full_directory
    free = shutil.disk_usage(folder).free
    if free >= needed:
        return
    spare = backups(folder, FULL_NAME)[:-1]
    if free + sum(size_of(item) for item in spare) < needed:
        raise BackupError("not enough room on the backup drive: %s free, about %s needed. Nothing was removed"
                          % (size_text(free), size_text(needed)))
    for item in spare:
        say("Making room: removing the oldest full backup, %s" % item.name)
        remove(item)
        if shutil.disk_usage(folder).free >= needed:
            return


def full(settings: Settings) -> int:
    prepare(settings)
    with lock(settings, "full"):
        wait_for_jobs(settings)
        folder = settings.full_directory
        clear_partials(folder)
        needed, why = room_for_full(settings)
        make_room(settings, needed)
        began = time.monotonic()
        name = "edfinder-full-" + stamp() + ".dump"
        if (folder / name).exists():
            raise BackupError("a full backup was made this very second (%s). Run it again" % name)
        partial = folder / (name + PARTIAL)
        say("Backing up the whole database to %s (%s). This takes hours on a big database ..."
            % (folder / name, why))
        try:
            written = dump(settings, partial)
            found = tables_in_file(settings, partial)
            if found == 0:
                raise BackupError("the backup reads back with no tables in it")
            now = tables_in(settings)
            made_in = time.monotonic() - began
            say("Written: %s in %s. The database is let go. Reading the file back from the drive, to its end ..."
                % (size_text(partial.stat().st_size), took(made_in)))
            read_through(settings, partial, written)
            read_in = time.monotonic() - began - made_in
            about = {"made": datetime.now(timezone.utc).isoformat(timespec="seconds"), "kind": "full",
                     "database": settings.db_name, "tables": found, "bytes": partial.stat().st_size,
                     "seconds": round(made_in), "read_back_seconds": round(read_in), "sha256": written,
                     "compress": settings.compress}
            note = folder / (name + ".json")
            with new_file(note) as out:
                out.write((json.dumps(about, indent=1) + "\n").encode("utf-8"))
                settle(out)
            partial.rename(folder / name)
        except BaseException:
            if partial.exists():
                partial.unlink()
            raise
        if found != now:
            say("Note: the backup holds %d tables and the database has %d now. "
                "Tables made or removed while it ran would explain that." % (found, now))
        say("DONE: %s (%s; %d tables) in %s, of which %s to read it back."
            % (folder / name, size_text(about["bytes"]), found, took(made_in + read_in), took(read_in)))
        keep_newest(folder, FULL_NAME, settings.keep_full)
    return 0


def last_due(now: datetime) -> datetime:
    """When a full backup was last due: the latest Sunday, 07:00 UTC."""
    due = (now - timedelta(days=(now.weekday() - FULL_DUE_WEEKDAY) % 7)).replace(
        hour=FULL_DUE_HOUR, minute=0, second=0, microsecond=0)
    return due if due <= now else due - timedelta(days=7)


def again(settings: Settings) -> int:
    """Start the full backup if none has come to its end since it was last due.

    A power cut at 08:00 on a Sunday once meant no full backup for a week: the
    timer had gone off, so nothing was missed as far as systemd could tell. A
    backup only has its real name when it is whole, so its name says it all."""
    due = last_due(datetime.now(timezone.utc))
    found = [] if unattached_drive(settings) else backups(settings.full_directory, FULL_NAME)
    if found and made_at(found[-1]) >= due:
        say("Nothing to do: %s was made after the full backup was last due (%s UTC)."
            % (found[-1].name, due.strftime("%A %d %B, %H:%M")))
        return 0
    say("No full backup has come to its end since it was last due (%s UTC). Starting %s ..."
        % (due.strftime("%A %d %B, %H:%M"), FULL_SERVICE))
    # Through systemd, so that the nightly jobs wait for it and its end is
    # reported. If it is running already, this changes nothing.
    try:
        done = subprocess.run(["systemctl", "start", "--no-block", FULL_SERVICE], stdin=subprocess.DEVNULL,
                              capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise BackupError("systemd could not be asked to start it: %s" % error) from error
    if done.returncode != 0:
        raise BackupError("systemd would not start it: %s" % done.stderr.strip()[-300:])
    say("Started. It takes hours; how it ends is reported as for any full backup.")
    return 0


# -- looking --------------------------------------------------------------------------


def noted(item: Path) -> Dict[str, object]:
    """What was noted about a backup when it was made. Empty where there is no note."""
    note = item / "about.json" if item.is_dir() else item.with_name(item.name + ".json")
    try:
        found = json.loads(note.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return found if isinstance(found, dict) else {}


def describe(kind: str, found: List[Path], keep: int, stale_days: float) -> bool:
    """Say what is there. True if the newest is fresh enough."""
    if not found:
        say("  %s: none yet." % kind)
        return False
    newest = found[-1]
    age = (datetime.now(timezone.utc) - made_at(newest)).total_seconds() / 86400
    say("  %s: %d kept (of %d at most). Newest %s, %s, %.1f days old."
        % (kind, len(found), keep, newest.name, size_text(size_of(newest)), age))
    note = noted(newest)
    if note.get("read_back_seconds") is not None:
        say("    Read back from the drive to its last byte when it was made, in %s."
            % took(float(str(note["read_back_seconds"]))))
    elif kind.startswith("Full"):
        say("    Made before backups were read back to their end: only its list of contents was checked.")
    for item in found[:-1]:
        say("    also %s, %s" % (item.name, size_text(size_of(item))))
    if age > stale_days:
        say("    That is older than it should be (more than %g days)." % stale_days)
        return False
    return True


def status(settings: Settings) -> int:
    unattached = unattached_drive(settings)
    if unattached:
        # What is listed below is then whatever landed on the other drive.
        say("PROBLEM: %s." % unattached)
    say("Backups in %s:" % settings.directory)
    describe("Small (every night)", backups(settings.small_directory, SMALL_NAME), settings.keep_small, 2)
    describe("Full (every week)", backups(settings.full_directory, FULL_NAME), settings.keep_full, 8)
    if settings.directory.exists():
        say("  Free on that drive: %s." % size_text(shutil.disk_usage(settings.directory).free))
    no_room = None if unattached else room_for_small(settings)
    if no_room:
        say("PROBLEM: %s." % no_room)
    return 1 if unattached or no_room else 0


def check(settings: Settings) -> int:
    problems: List[str] = []
    say("Backups go to %s." % settings.directory)
    problem = drive_problem(settings)
    if problem:
        problems.append(problem)
    elif settings.data_directory is None:
        say("  Not checked: whether that is the database's own drive (EDFINDER_BACKUP_DATA_DIR is empty).")
    else:
        say("  That is a different drive from the database's (%s)." % settings.data_directory)
    if not problem and settings.fstab is not None:
        place = listed_drive(settings.directory, settings.fstab)
        if place is not None:
            say("  The drive %s lists at %s is attached." % (settings.fstab, place))
    missing = [str(path) for path in settings.settings_paths if not path.exists()]
    if missing:
        problems.append("EDFINDER_BACKUP_SETTINGS names what is not there: %s" % ", ".join(missing))
    else:
        say("  Settings to keep: %s." % ", ".join(str(path) for path in settings.settings_paths))
    say("  Never copied (passwords and keys): %s. Only the names of what is in them are noted."
        % ", ".join(str(folder) for folder in settings.secret_folders))
    try:
        wanted = tables_in(settings, settings.schemas)
        if wanted == 0:
            problems.append("the database has no tables in %s" % ", ".join(settings.schemas))
        else:
            say("  The small backup: %d tables (%s)." % (wanted, ", ".join(settings.schemas)))
        if settings.sightings_schemas:
            gathered = tables_in(settings, settings.sightings_schemas, FILLED_BY_MIGRATIONS)
            if gathered == 0:
                problems.append("the database has no tables in %s" % ", ".join(settings.sightings_schemas))
            else:
                say("  And in it, what the listener has gathered: %d tables (%s)."
                    % (gathered, ", ".join(settings.sightings_schemas)))
        single = single_tables(settings)
        for table in settings.tables:
            say("  And the history that cannot be had again: %s." % table if table in single
                else "  Left out, because the database has no such table yet: %s." % table)
        needed, why = room_for_full(settings)
        free = shutil.disk_usage(nearest_existing(settings.directory)).free
        say("  The full backup: about %s of room needed at most (%s); %s free."
            % (size_text(needed), why, size_text(free)))
        removable = sum(size_of(item) for item in backups(settings.full_directory, FULL_NAME)[:-1])
        if free + removable < needed:
            problems.append("not enough room for a full backup: %s free, about %s needed"
                            % (size_text(free), size_text(needed)))
    except BackupError as error:
        problems.append(str(error))
    try:
        busy = running_jobs(settings)
        if busy:
            say("  Running now: %s. A full backup would not start until it has finished." % " and ".join(busy))
    except BackupError as error:
        problems.append(str(error))
    if os.geteuid() != 0:
        say("  Not run as root: the real backups need sudo, to read the settings files.")
    for item in problems:
        say("PROBLEM: %s." % item)
    if not problems:
        say("READY.")
    return 1 if problems else 0


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Back up the ED-Finder database.")
    parser.add_argument("command", choices=("check", "small", "full", "status", "again"))
    arguments = parser.parse_args(argv)
    try:
        settings = Settings()
        return {"check": check, "small": small, "full": full, "status": status,
                "again": again}[arguments.command](settings)
    except BackupError as error:
        say("FAILED: %s." % error)
        return 1


if __name__ == "__main__":
    # Nobody but root reads anything this makes, folders and locks included.
    os.umask(0o077)
    sys.exit(main())
