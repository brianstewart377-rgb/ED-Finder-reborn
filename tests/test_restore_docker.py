"""Bringing a backup back (deploy/restore.py), as the README says it, on a new
database server that has nothing on it.

A backup is only trusted here once every table of members' data has come back
with rows in it and the same contents. The database backed up is the scored test
database with rows of the real shape in every table the small backup takes
(tests/helpers/member_rows.py: a table without one fails here). The server it is
brought back to is a container of its own (tests/helpers/new_pi.py), so it lacks
what a new Pi lacks: the two roles the migrations make belong to a server and are
in no backup.

On 22 December 2026 the first version of these tests, against the code of that
day, failed four times over: the README's command for the small backup stopped at
the first table that names another ("account_commander_access"), a journal was
refused for want of the record it points at, the full backup stopped at 'role
"v3_derived_purge_executor" does not exist', and nothing tried a cut-off backup
again.

Needs Docker and RATINGS_V4_VALIDATION_DATABASE_URL. Skipped without them, unless
REQUIRE_DOCKER_TESTS=1 is set (CI sets it).
"""
from __future__ import annotations

from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
from types import SimpleNamespace
from uuid import uuid4

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
import pytest

from tests.helpers import member_rows
from tests.helpers.new_pi import CONTENT, DATABASE, NewPi, readme_commands
from tests.test_backup import CONTAINER, DSN, Kit, REQUIRED, _REASON, row_counts, tool
from tests.test_galaxy_scores import template  # noqa: F401

if REQUIRED and not CONTAINER:
    raise RuntimeError("Docker tests are required but cannot run: the test database is in no container")
pytestmark = pytest.mark.skipif(bool(_REASON) or not CONTAINER, reason=_REASON or "the test database is in no container")

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("edfinder_restore", ROOT / "deploy" / "restore.py")
restore = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(restore)

AFTER_A_LOSS = "#### After losing the database: the full backup, then the newest small one"
ONLY_MEMBERS = "#### Only what members have written"
MIGRATION_FIRST = '#### When it says "Apply the newest migrations first"'
# The last are two tables of a part of the database that is otherwise made again every night.
OF_MEMBERS = ("v3_identity.", "v3_private.", "v3_observe.", "v3_state.faction_reading", "v3_state.population_reading")
A_WEDNESDAY = datetime(2026, 12, 23, 19, 0, tzinfo=timezone.utc)


def contents(conninfo: str, tables: list[str]) -> dict[str, str]:
    with psycopg.connect(conninfo, autocommit=True) as connection:
        connection.execute("SET timezone = 'UTC'")
        return {table: connection.execute(CONTENT % table).fetchone()[0] for table in tables}


@pytest.fixture(scope="module")
def pi(tmp_path_factory):
    image = subprocess.run(["docker", "inspect", "--format", "{{.Config.Image}}", CONTAINER],
                           capture_output=True, text=True, check=True).stdout.strip()
    made = NewPi(tmp_path_factory.mktemp("pi"), image)
    yield made
    made.remove()


@pytest.fixture(scope="module")
def lost(pi, template, tmp_path_factory):  # noqa: F811
    """A database with members in it, its full backup of Sunday, what members
    did after that, and the small backup of the night after. (After ``pi``,
    which needs the real docker: from here on a stand-in is found first.)"""
    name = "restore_live_" + uuid4().hex
    patch = pytest.MonkeyPatch()
    with psycopg.connect(DSN, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {} TEMPLATE {}").format(sql.Identifier(name), sql.Identifier(template[0])))
        try:
            conninfo = make_conninfo(DSN, dbname=name)
            member_rows.fill(conninfo)
            kit = Kit(SimpleNamespace(conninfo=conninfo), tmp_path_factory.mktemp("lost"), patch)
            kit.stamps("20261220T070000Z", "20261222T023000Z")
            assert tool.main(["full"]) == 0
            member_rows.a_few_days_later(conninfo)
            assert tool.main(["small"]) == 0
            counts = row_counts(conninfo)
            # Less the one table there that a migration fills.
            members = [table for table in counts if table.startswith(OF_MEMBERS) and table not in tool.FILLED_BY_MIGRATIONS]
            yield SimpleNamespace(
                conninfo=conninfo, directory=kit.directory, counts=counts, members=members,
                contents=contents(conninfo, members), full="edfinder-full-20261220T070000Z.dump",
                small="edfinder-small-20261222T023000Z", kit=kit)
        finally:
            patch.undo()
            admin.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))


def follow_the_readme(pi, lost, heading: str, directory: Path | None = None) -> list[str]:
    """Every command under a heading, word for word but for the date. After each that brings something back
    nobody is signed in: the site may be started then, whatever the README says."""
    said = []
    for command in readme_commands(heading):
        for wanted, name in (("edfinder-full-<date>.dump", lost.full), ("edfinder-small-<date>", lost.small)):
            command = command.replace(wanted, name)
        assert "<" not in command, command
        done = pi.run(command, directory or lost.directory)
        assert done.returncode == 0, "%s\n%s\n%s" % (command, done.stdout[-1500:], done.stderr[-1500:])
        said.append(done.stdout)
        if "restore.py full" in command or "restore.py members" in command:
            nobody_is_in(pi)
    return said


# What is not as it was: nobody is signed in with a backup, and nothing works on by it that its member may have taken
# back since.
SIGN_INS, TAKEN_BACK = "v3_identity.session", restore.TAKEN_BACK


def members_are_back(pi, lost) -> None:
    counts = pi.counts()
    assert {table: counts[table] for table in lost.members} == {
        table: 0 if table in TAKEN_BACK else lost.counts[table] for table in lost.members}
    nobody_is_in(pi)
    same = [table for table in lost.members if table not in (SIGN_INS, *TAKEN_BACK)]
    assert pi.contents(same) == {table: lost.contents[table] for table in same}
    assert min(lost.counts[table] for table in lost.members) > 0


def nobody_is_in(pi) -> None:
    assert pi.sql("SELECT session_state, revocation_reason, count(*) FROM v3_identity.session GROUP BY 1, 2 ORDER BY 1") == (
        "REVOKED|backup_brought_back|1\nROTATED|rotated|1")


def readers(pi) -> dict[str, int]:
    """By which reader each journal kept there was read, from its own record."""
    lines = pi.sql("SELECT s.source_code || ' ' || r.importer_version, count(*) FROM v3_private.private_import i "
                   "JOIN v3_source.source_run r USING (source_run_id) JOIN v3_source.source s USING (source_id) "
                   "GROUP BY 1 ORDER BY 1").splitlines()
    return {name: int(number) for name, number in (line.split("|") for line in lines)}


def the_reader() -> str:
    from edfinder_api.journal.event_contract import JOURNAL_READER
    return "frontier_journal " + JOURNAL_READER


# As restore.py writes it.
STAND_IN = "frontier_journal restored-without-record"


# -- as the README says ------------------------------------------------------------


def test_after_a_loss_the_full_backup_and_the_small_one_over_it_bring_everything_back(pi, lost):
    pi.empty()
    said = follow_the_readme(pi, lost, AFTER_A_LOSS)
    assert said[0].strip() == "0", "the look first says that the new database is empty"
    for words in ("Everybody signs in once more", "Messages on phones are off as well", "The carrier links with Frontier are gone",
                  "Where each commander was last is not known", "Tell the members"):
        assert words in said[-2]
    # Which of the small backups to go on with, as another may be made by then; and the nights are back.
    assert "Now bring back %s over it" % lost.small in said[2]
    assert pi.timers_off() == set()
    members_are_back(pi, lost)
    # And the rest of the database, the galaxy among it, is Sunday's. The one
    # thing not there is a note of the file the new member's journal came in,
    # which nothing points at.
    counts = pi.counts()
    differs = {table: (counts.get(table), rows) for table, rows in lost.counts.items() if counts.get(table) != rows}
    assert differs == {"v3_source.source_artifact": (lost.counts["v3_source.source_artifact"] - 1,
                                                     lost.counts["v3_source.source_artifact"]),
                       **{table: (0, lost.counts[table]) for table in TAKEN_BACK}}
    assert readers(pi) == {the_reader(): 3}


def test_the_small_backup_comes_back_on_its_own_into_a_database_made_from_the_migrations(pi, lost):
    pi.empty()
    pi.migrate()
    # This database has given the journals' numbers to something else.
    numbers = ("SELECT s.source_id, p.rights_policy_id FROM v3_source.source s "
               "JOIN v3_source.source_rights_policy p USING (source_id) WHERE s.source_code = 'frontier_journal'")
    with psycopg.connect(lost.conninfo) as connection:
        ((source, policy),) = connection.execute(numbers).fetchall()
    pi.sql("INSERT INTO v3_source.source (source_id, source_code, display_name, authority_class) "
           "VALUES (%d, 'test.taken', 'Taken', 'LEGACY_FALLBACK')" % source)
    pi.sql("INSERT INTO v3_source.source_rights_policy (rights_policy_id, source_id, policy_version, rights_class, "
           "retention_class, effective_at) VALUES (%d, %d, '1.0', 'INTERNAL_USE', 'NONE', now())" % (policy, source))
    said = follow_the_readme(pi, lost, ONLY_MEMBERS)
    assert "Nothing was changed." in said[0] and "in backup" in said[0]
    members_are_back(pi, lost)
    # The journals' own records came with it, under the source they belong to.
    assert readers(pi) == {the_reader(): 3}
    assert pi.sql(numbers) == "%d|%d" % (source + 1, policy + 1)
    # The site can go on from here: the next number is a free one.
    pi.sql("INSERT INTO v3_source.source (source_code, display_name, authority_class) VALUES ('test.next', 'Next', 'LEGACY_FALLBACK')")
    # Once more, over itself: the same, and no record twice.
    runs = pi.counts()["v3_source.source_run"]
    follow_the_readme(pi, lost, ONLY_MEMBERS)
    members_are_back(pi, lost)
    assert pi.counts()["v3_source.source_run"] == runs


def test_a_full_backup_from_before_a_migration_takes_the_readmes_two_commands(pi, lost):
    """065 is not in the database yet, and the small backup has its table. The file is
    this checkout's: CI does not fetch it."""
    apply, again = readme_commands(MIGRATION_FIRST)
    again = again.replace("edfinder-small-<date>", lost.small)
    fetch, rest = apply.split(" && ", 1)
    address = fetch.split(" ")[-1]
    file = ROOT / "sql" / address.split("/sql/", 1)[1]
    pi.empty()
    pi.migrate()
    pi.sql("DROP TABLE v3_state.population_reading")
    pi.run(readme_commands(ONLY_MEMBERS)[1], lost.directory)
    stopped = pi.run(again, lost.directory)
    assert stopped.returncode != 0
    assert "has no v3_state.population_reading, which the backup has. Apply the newest migrations first" in (
        stopped.stdout + stopped.stderr)
    done = pi.run("cp '%s' /tmp/065.sql && %s" % (file, rest), lost.directory)
    assert done.returncode == 0, done.stdout + done.stderr
    lines = done.stdout.strip().splitlines()
    assert lines[0] == "/tmp/065.sql: OK" and lines[-1] == "COMMIT"
    done = pi.run(again, lost.directory)
    assert done.returncode == 0, done.stdout + done.stderr
    members_are_back(pi, lost)


# -- backups made before this ------------------------------------------------------


@pytest.fixture
def old(lost, tmp_path):
    """The same backups as they were made until 22 December 2026: no records of
    the journals, no fingerprints and no numbers of rows."""
    folder = tmp_path / "old-backups"
    shutil.copytree(lost.directory, folder)
    small = folder / "small" / lost.small
    (small / "records.gz").unlink()
    for note in (small / "about.json", folder / "full" / (lost.full + ".json")):
        about = json.loads(note.read_text())
        note.write_text(json.dumps({key: value for key, value in about.items()
                                    if key not in ("rows", "records", "sha256", "read_back_seconds")}))
    return folder


def test_an_old_small_backup_comes_back_on_its_own_with_stand_ins_for_what_it_lacks(pi, lost, old):
    pi.empty()
    pi.migrate()
    said = follow_the_readme(pi, lost, ONLY_MEMBERS, old)
    assert "3 of the journals' own records are in neither this backup nor the database" in said[2]
    members_are_back(pi, lost)
    assert readers(pi) == {STAND_IN: 3}


def test_an_old_small_backup_over_an_old_full_one_uses_the_records_the_full_one_has(pi, lost, old):
    pi.empty()
    said = follow_the_readme(pi, lost, AFTER_A_LOSS, old)
    assert "1 of the journals' own records are in neither" in said[-2]
    members_are_back(pi, lost)
    assert readers(pi) == {the_reader(): 2, STAND_IN: 1}


def test_a_small_backup_from_before_the_newest_tables_comes_back(pi, lost, tmp_path):
    """The owner's oldest small backups are from 13 November 2026, when there
    were 26 tables. One from before trips and plans, and before a column that
    readings of sites have now, goes into a database that has them all."""
    before = "restore_before_" + uuid4().hex
    folder = tmp_path / "backups" / "small" / lost.small
    folder.mkdir(parents=True)
    with psycopg.connect(DSN, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {} TEMPLATE {}").format(
            sql.Identifier(before), sql.Identifier(psycopg.conninfo.conninfo_to_dict(lost.conninfo)["dbname"])))
        try:
            conninfo = make_conninfo(DSN, dbname=before)
            with psycopg.connect(conninfo, autocommit=True) as connection:
                connection.execute("DROP TABLE v3_private.trip, v3_private.colony_plan")
                connection.execute("ALTER TABLE v3_private.haul_site_reading DROP COLUMN journal_fid")
            settings = tool.Settings()
            settings.db_name = before
            tool.dump(settings, folder / "users.dump", ["v3_identity", "v3_private"])
        finally:
            admin.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(before)))
    (folder / "about.json").write_text('{"kind": "small", "tables": 37}')
    pi.empty()
    pi.migrate()
    # A plan of somebody who is not in that backup would be left with no owner.
    pi.sql("INSERT INTO v3_identity.account (account_id) VALUES ('00000000-0000-0000-0000-0000000000ff'); "
           "INSERT INTO v3_private.colony_plan (owner_account_id, system_id64, copy_id, version, changed_at) VALUES "
           "('00000000-0000-0000-0000-0000000000ff', 1, '00000000-0000-0000-0000-000000000000', 0, now())")
    done = pi.run("sudo python3 /opt/edfinder/restore.py members %s --replace" % lost.small, tmp_path / "backups")
    assert done.returncode == 1 and (
        "1 rows of v3_private.colony_plan point at rows of v3_identity.account that are not there") in done.stdout
    assert pi.counts()["v3_identity.account"] == pi.counts()["v3_private.colony_plan"] == 1
    pi.sql("DELETE FROM v3_private.colony_plan")
    said = follow_the_readme(pi, lost, ONLY_MEMBERS, tmp_path / "backups")
    assert "left as they were: v3_private.colony_plan, v3_private.trip." in said[2]
    there = pi.counts()
    newer = ("v3_private.trip", "v3_private.colony_plan")
    for table in lost.members:
        expected = 0 if table in (*newer, *TAKEN_BACK) or table.startswith(("v3_observe.", "v3_state.")) else lost.counts[table]
        assert there[table] == expected, table
    assert pi.sql("SELECT count(*) FROM v3_private.haul_site_reading WHERE journal_fid IS NULL") == "1"


# -- what must hold as the database grows ------------------------------------------


def test_the_roles_and_the_records_are_the_ones_the_database_has(pi):
    pi.empty()
    pi.migrate()
    roles = pi.sql("SELECT rolname, rolcanlogin, rolpassword IS NOT NULL FROM pg_authid "
                   "WHERE rolname !~ '^pg_' AND rolname <> 'edfinder_v3' ORDER BY 1").splitlines()
    assert roles == ["%s|f|f" % name for name in sorted(restore.ROLES)], (
        "a migration makes a role that restore.py does not: a full backup could not be brought back without it. "
        "Add it to ROLES in deploy/restore.py")
    # What members' rows point at outside their own tables. The records are in
    # the small backup. A job is a note of what dealt with a request; no code
    # fills it, and restore.py empties it where the job is not there.
    outside = pi.sql(
        "SELECT DISTINCT confrelid::regclass FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid "
        "JOIN pg_class p ON p.oid = c.confrelid WHERE c.contype = 'f' "
        "AND t.relnamespace::regnamespace::text IN ('v3_identity', 'v3_private') "
        "AND p.relnamespace::regnamespace::text NOT IN ('v3_identity', 'v3_private') ORDER BY 1").splitlines()
    assert sorted(outside) == ["v3_async.job", "v3_source.source_artifact", "v3_source.source_run"], (
        "members' rows point at a table that the small backup leaves out. Put what they point at into it "
        "(keep_records in deploy/backup.py), and bring it back in deploy/restore.py")


# -- nothing half done, and nothing by accident ------------------------------------


def test_a_restore_that_cannot_be_finished_changes_nothing(pi, lost, old):
    pi.empty()
    pi.migrate()
    follow_the_readme(pi, lost, ONLY_MEMBERS)
    command = "sudo python3 /opt/edfinder/restore.py members %s" % lost.small
    done = pi.run(command, lost.directory)
    assert done.returncode == 1 and "holds the data of 3 members already" in done.stdout
    before = pi.contents(lost.members)
    # Refused near the end, by a rule this database has: all of it is undone.
    pi.sql("ALTER TABLE v3_private.watchlist ADD CONSTRAINT not_sol CHECK (name <> 'Sol') NOT VALID")
    done = pi.run(command + " --replace", lost.directory)
    assert done.returncode == 1 and "nothing was changed" in done.stdout and "not_sol" in done.stdout
    pi.sql("ALTER TABLE v3_private.watchlist DROP CONSTRAINT not_sol")
    assert pi.contents(lost.members) == before
    # A database without a table the backup has.
    pi.sql("ALTER TABLE v3_private.trip RENAME TO trip_elsewhere")
    done = pi.run(command + " --replace", lost.directory)
    assert done.returncode == 1 and "this database has no v3_private.trip" in done.stdout
    pi.sql("ALTER TABLE v3_private.trip_elsewhere RENAME TO trip")
    # A backup damaged since it was made.
    small = old / "small" / lost.small
    shutil.copy(lost.directory / "small" / lost.small / "about.json", small / "about.json")
    shutil.copy(lost.directory / "small" / lost.small / "records.gz", small / "records.gz")
    dump = bytearray((small / "users.dump").read_bytes())
    dump[-500] ^= 0xFF
    (small / "users.dump").write_bytes(dump)
    done = pi.run(command + " --replace", old)
    assert done.returncode == 1 and "users.dump in %s is damaged" % lost.small in done.stdout
    # A full backup goes into an empty database only.
    done = pi.run("sudo python3 /opt/edfinder/restore.py full " + lost.full, lost.directory)
    assert done.returncode == 1 and "this database is not empty" in done.stdout
    # The site still running.
    site = subprocess.Popen([pi.real, "exec", pi.name, "psql", "-U", "edfinder_v3", "-d", DATABASE, "-c",
                             "SELECT pg_sleep(600)"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(10):
            done = pi.run(command + " --replace", lost.directory)
            if done.returncode:
                break
        assert "this database is in use (1 connected)" in done.stdout
    finally:
        pi.sql("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE '%pg_sleep(600)%' AND pid <> pg_backend_pid()")
        site.wait(timeout=30)
    assert pi.contents(lost.members) == before
    done = pi.run("sudo python3 /opt/edfinder/restore.py members ../../etc --replace", lost.directory)
    assert done.returncode == 1 and "there is no backup named ../../etc" in done.stdout


def test_a_full_restore_does_not_start_while_the_nightly_work_can(pi, lost):
    """It takes a day. A small backup made in the night between would be of a half filled database, and the newest
    one there is: the one the README says to go on with."""
    pi.empty()
    command = "sudo python3 /opt/edfinder/restore.py full " + lost.full
    done = pi.run(command, lost.directory)
    assert done.returncode == 1 and "edfinder-backup-small.timer" in done.stdout and restore.STOP_NIGHTLY in done.stdout
    assert pi.counts() == {}
    # What it says to run is what the README says, and names every job that writes to the database or keeps a copy of it.
    stop, *_, start = [one for one in readme_commands(AFTER_A_LOSS) if "systemctl" in one]
    assert stop == restore.STOP_NIGHTLY and start == stop.replace(" stop ", " start ")
    jobs = {path.stem for path in (ROOT / "deploy").glob("edfinder-*.timer")}
    assert jobs - set(restore.NIGHTLY) == {"edfinder-eddn-check", "edfinder-find-warmup"}
    assert pi.run(stop, lost.directory).returncode == 0
    assert pi.timers_off() == {name + ".timer" for name in restore.NIGHTLY}
    assert pi.run(start, lost.directory).returncode == 0


def test_a_number_of_rows_that_is_not_the_backups_undoes_it_all(pi, lost, old, trying, monkeypatch):
    pi.empty()
    pi.migrate()
    really = restore.rows_in
    monkeypatch.setattr(restore, "rows_in", lambda *of: {**really(*of), "v3_private.trip": 2})
    with pytest.raises(restore.BackupError, match="v3_private.trip has 1 rows, and the backup has 2"):
        restore.bring_members(restore.Settings(), old / "small" / lost.small)
    assert pi.counts()["v3_private.trip"] == pi.counts()["v3_identity.account"] == 0


def test_a_note_of_a_job_that_this_database_does_not_have_is_emptied(pi, lost, trying, tmp_path):
    """No code of the site fills these two columns; the database allows it."""
    pi.empty()
    pi.migrate()
    settings = restore.Settings()
    restore.bring_members(settings, lost.directory / "small" / lost.small)
    pi.sql("INSERT INTO v3_async.job (job_id, job_type, idempotency_key, job_state, payload, max_attempts) "
           "VALUES ('00000000-0000-0000-0000-0000000000ee', 'export', 'one', 'RUNNING', '{}', 1)")
    pi.sql("UPDATE v3_identity.personal_data_request SET processing_job_id = '00000000-0000-0000-0000-0000000000ee'")
    folder = tmp_path / lost.small
    folder.mkdir()
    restore.backup.dump(settings, folder / "users.dump", ["v3_identity", "v3_private"])
    pi.empty()
    pi.migrate()
    said: list[str] = []
    restore.bring_members(settings, folder, said.append)
    assert "   v3_identity.personal_data_request.processing_job_id: 1 pointed at something this database does not have, " \
        "and are now empty." in said
    assert pi.sql("SELECT count(*), count(processing_job_id) FROM v3_identity.personal_data_request") == "1|0"


# -- the owner's test --------------------------------------------------------------


@pytest.fixture
def trying(pi, lost, monkeypatch):
    """restore.py's own test, run here: its database is a real container beside
    the "site's", which is the new Pi's."""
    monkeypatch.setenv("PATH", "%s%s%s" % (pi.programs, os.pathsep, os.environ["PATH"]))
    monkeypatch.setenv("EDFINDER_BACKUP_DIR", str(lost.directory))
    for key in ("EDFINDER_DB_CONTAINER", "EDFINDER_DB_USER", "EDFINDER_DB_NAME"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setattr(restore, "now", lambda: A_WEDNESDAY)
    monkeypatch.setattr(restore, "TEST_ROOM", 0)
    return SimpleNamespace(run=lambda *command: restore.main(list(command)))


def left_behind(lost) -> list[str]:
    found = subprocess.run(["docker", "ps", "-a", "--format", "{{.Names}}"], capture_output=True, text=True, check=True)
    return [name for name in found.stdout.split() if name == restore.TEST_CONTAINER] + [
        item.name for item in lost.directory.iterdir() if item.name == restore.TEST_FOLDER]


@pytest.mark.parametrize("made", ["today", "before 23 December"])
def test_the_owners_test_passes_touches_nothing_and_cleans_up(pi, lost, old, trying, capsys, monkeypatch, made):
    """Also with the backups he has now, which the first run will meet."""
    if made != "today":
        monkeypatch.setenv("EDFINDER_BACKUP_DIR", str(old))
    pi.empty()
    pi.sql("CREATE TABLE the_sites_own (note text); INSERT INTO the_sites_own VALUES ('untouched')")
    limits: list[str] = []
    really = restore.bring_members

    def looked_at(server, folder, *more):
        assert server.db_container == restore.TEST_CONTAINER
        shown = subprocess.run(["docker", "inspect", "--format", "{{.HostConfig.NetworkMode}} {{.HostConfig.NanoCpus}} "
                                "{{.HostConfig.Memory}} {{.HostConfig.RestartPolicy.Name}} {{.Config.User}} {{len .Mounts}}",
                                restore.TEST_CONTAINER], capture_output=True, text=True, check=True)
        limits.append(shown.stdout.strip())
        return really(server, folder, *more)

    monkeypatch.setattr(restore, "bring_members", looked_at)
    code = trying.run("test", "--here")
    said = capsys.readouterr().out
    assert code == 0, said
    assert limits == ["none 2000000000 2147483648 no %d:%d 1" % (os.geteuid(), os.getegid())]
    lines = said.splitlines()
    assert "%s (" % lost.full in lines[1] and "   Whole. It took" in lines[2]
    assert ("made before fingerprints were kept" in lines[2]) == (made != "today")
    assert "2 members among them" in lines[4], "Sunday's backup has two members"
    rows = sum(lost.counts[table] for table in lost.members)
    assert "%d tables of members' data and sightings, %d rows, the same numbers as in the backup" % (
        len(lost.members), rows) in lines[-2]
    # One journal came after Sunday, so an old small backup lacks its record.
    assert ("   1 of the journals' own records are in neither" in said) == (made != "today")
    assert lines[-1].startswith("PASSED, 19:00 UTC. Both backups come back.")
    assert left_behind(lost) == left_behind(SimpleNamespace(directory=old)) == []
    assert pi.counts() == {"public.the_sites_own": 1}
    # It is kept for looking at later.
    assert trying.run("result") == 0
    assert capsys.readouterr().out == said


def test_the_owners_test_fails_on_a_damaged_backup_and_still_cleans_up(pi, lost, old, trying, capsys, monkeypatch):
    monkeypatch.setenv("EDFINDER_BACKUP_DIR", str(old))
    dump = old / "full" / lost.full
    whole = dump.read_bytes()
    dump.write_bytes(whole[:-1000])
    assert trying.run("test", "--here") == 1
    said = capsys.readouterr().out
    assert "FAILED: the backup does not read back" in said and "were not touched" in said
    assert left_behind(SimpleNamespace(directory=old)) == []
    assert trying.run("result") == 1
    # What a test that was cut off left behind is cleared away.
    (old / restore.TEST_FOLDER / "18").mkdir(parents=True)
    log = old / restore.TEST_LOG
    log.write_text("\n".join(log.read_text().splitlines()[:2]) + "\n")
    capsys.readouterr()
    assert trying.run("result") == 1 and "It was cut off before its end" in capsys.readouterr().out
    assert trying.run("tidy") == 0
    assert left_behind(SimpleNamespace(directory=old)) == []


def assert_systemd_takes(command: list[str], run) -> None:
    """The real systemd knows every setting in it: the same command, with a
    program that does nothing and a name of its own."""
    real = {**os.environ, "PATH": "/usr/sbin:/usr/bin:/sbin:/bin"}
    if shutil.which("sudo", path=real["PATH"]) is None or run(
            ["sudo", "-n", "systemctl", "is-system-running"], capture_output=True, text=True, env=real).stdout.strip() not in (
            "running", "degraded", "starting"):
        assert not REQUIRED, "this machine has no systemd to ask"
        return
    unit = "--unit=edfinder-ci-%s.service" % uuid4().hex[:8]
    harmless = [unit if part.startswith("--unit=") else "--property=ExecStopPost=/bin/true" if "ExecStopPost" in part else part
                for part in command[:command.index("/usr/bin/python3")]]
    done = run(["sudo", "-n", *harmless, "--wait", "/bin/true"], capture_output=True, text=True, timeout=60, env=real)
    assert done.returncode == 0, done.stderr


def test_the_owners_test_does_not_start_at_a_bad_time(lost, trying, capsys, monkeypatch):
    started: list[list[str]] = []
    monkeypatch.setattr(restore, "throwaway", lambda settings: pytest.fail("it started"))
    for when in (datetime(2026, 12, 27, 19, 0, tzinfo=timezone.utc), datetime(2026, 12, 23, 21, 0, tzinfo=timezone.utc),
                 datetime(2026, 12, 23, 2, 30, tzinfo=timezone.utc)):
        monkeypatch.setattr(restore, "now", lambda when=when: when)
        assert trying.run("test", "--here") == 1
        assert "it starts between 07:00 and 21:00 UTC, and not on a Sunday" in capsys.readouterr().out
    monkeypatch.setattr(restore, "now", lambda: A_WEDNESDAY)
    monkeypatch.setattr(restore.backup, "running_jobs", lambda settings: [tool.FULL_SERVICE])
    assert trying.run("test", "--here") == 1 and "is running. Start the test when it has finished" in capsys.readouterr().out
    # Started as the owner starts it: through systemd, in the background, with
    # the clearing up done by systemd if it is killed.
    monkeypatch.setattr(restore.backup, "running_jobs", lambda settings: [])
    monkeypatch.setattr(restore, "running", lambda name: False)
    monkeypatch.setattr(restore.os, "geteuid", lambda: 0)
    really_run = subprocess.run
    monkeypatch.setattr(restore.subprocess, "run", lambda command, **_: (
        started.append(command), subprocess.CompletedProcess(command, 0, "", ""))[1])
    assert trying.run("test") == 0
    (command,) = started
    assert command[0] == "systemd-run" and "--unit=edfinder-backup-test.service" in command
    assert_systemd_takes(command, really_run)
    assert command[-4:] == ["/usr/bin/python3", str(ROOT / "deploy" / "restore.py"), "test", "--here"]
    assert "--property=ExecStopPost=/usr/bin/python3 %s tidy" % (ROOT / "deploy" / "restore.py") in command
    assert "restore.py result" in capsys.readouterr().out
