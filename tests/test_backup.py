"""Backups (deploy/backup.py), made from a real database and brought back.

The database is the scored test database: the twelve real fixture systems as
production held them in August, with their scores and Find rows. A backup is
only trusted here once it has been restored and the rows counted.

The tool runs PostgreSQL's own programs inside the database's container
(``docker exec``). A stand-in ``docker`` sends those to the real PostgreSQL 18
container the other database tests use; where there is no Docker, to the same
programs installed on this machine. Either way the real pg_dump and
pg_restore do the work.

Needs RATINGS_V4_VALIDATION_DATABASE_URL, and Docker or PostgreSQL's own
programs of the database's version. Skipped without them, unless
REQUIRE_DOCKER_TESTS=1 is set (CI sets it).
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import fcntl
import gzip
import hashlib
import importlib.util
import json
import os
import shutil
import stat
import subprocess
import sys
import tarfile
from collections import namedtuple
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

import psycopg
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo
import pytest

from tests.test_galaxy_scores import galaxy, template  # noqa: F401

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "deploy" / "backup.py"
DSN = os.environ.get("RATINGS_V4_VALIDATION_DATABASE_URL", "")
REQUIRED = os.environ.get("REQUIRE_DOCKER_TESTS") == "1"
CONTAINER_NAME = "backup-test-db"

_spec = importlib.util.spec_from_file_location("edfinder_backup", TOOL)
tool = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(tool)


def _container() -> str:
    """The Docker container the test database runs in, found by its port."""
    if not DSN or shutil.which("docker") is None:
        return ""
    port = urlsplit(DSN).port or 5432
    found = subprocess.run(["docker", "ps", "--filter", "publish=%d" % port, "--format", "{{.Names}}"],
                           capture_output=True, text=True)
    names = found.stdout.split()
    return names[0] if found.returncode == 0 and len(names) == 1 else ""


def _own_programs() -> str:
    """A folder on this machine with pg_dump of the database's version or newer."""
    if not DSN:
        return ""
    try:
        with psycopg.connect(DSN, connect_timeout=5) as connection:
            server = int(connection.execute("SHOW server_version_num").fetchone()[0]) // 10000
    except psycopg.Error:
        return ""
    folders = [str(Path(found).parent) for found in [shutil.which("pg_dump")] if found]
    folders += sorted((str(path) for path in Path("/usr/lib/postgresql").glob("*/bin")), reverse=True)
    for folder in folders:
        try:
            said = subprocess.run([os.path.join(folder, "pg_dump"), "--version"], capture_output=True, text=True)
            if said.returncode == 0 and int(said.stdout.split()[-1].split(".")[0]) >= server:
                return folder
        except (OSError, ValueError, IndexError):
            continue
    return ""


CONTAINER = _container()
PROGRAMS = "" if CONTAINER else _own_programs()
_REASON = ("" if CONTAINER or PROGRAMS else
           "no PostgreSQL programs for the test database: needs RATINGS_V4_VALIDATION_DATABASE_URL, and "
           "Docker or pg_dump of the database's version")
if _REASON and REQUIRED:
    raise RuntimeError("Docker tests are required but cannot run: " + _REASON)
pytestmark = pytest.mark.skipif(bool(_REASON), reason=_REASON or "available")

FAKE_DOCKER = r'''#!%(python)s
"""docker exec: PostgreSQL's own program, in the real test container or, where
there is no Docker, installed on this machine. FAKE_DOCKER_FAIL names a
program that writes half a file and then fails, as a lost connection would."""
import os, sys
args = sys.argv[1:]
if args[:1] != ["exec"]:
    sys.exit(64)
args = args[1:]
flags = []
while args and args[0].startswith("-"):
    flags.append(args.pop(0))
container, program, rest = args[0], args[1], args[2:]
if container != %(name)r:
    sys.stderr.write("Error response from daemon: No such container: %%s\n" %% container)
    sys.exit(1)
with open(os.environ["FAKE_DOCKER_LOG"], "a") as log:
    log.write(program + "\n")
if os.environ.get("FAKE_DOCKER_FAIL") == program:
    sys.stdout.write("half a file")
    sys.stdout.flush()
    sys.stderr.write("%%s: error: connection to server was lost\n" %% program)
    sys.exit(1)
real = os.environ.get("FAKE_DOCKER_REAL")
if real:
    os.execv(real, ["docker", "exec", *flags, os.environ["FAKE_DOCKER_CONTAINER"], program, *rest])
os.execv(os.path.join(os.environ["FAKE_PG_PROGRAMS"], program),
         [program, "-h", os.environ["FAKE_PG_HOST"], "-p", os.environ["FAKE_PG_PORT"], *rest])
'''

FAKE_SYSTEMCTL = r'''#!%(python)s
"""systemctl is-active: the units named in FAKE_SYSTEMCTL_RUNNING are running.
With FAKE_SYSTEMCTL_CHECKS_LEFT naming a file that holds a number, they run
for that many more questions only, then have finished. systemctl start: noted
in FAKE_DOCKER_LOG, and refused with FAKE_SYSTEMCTL_REFUSES."""
import os, sys
if sys.argv[1:2] == ["start"]:
    if os.environ.get("FAKE_SYSTEMCTL_REFUSES"):
        sys.stderr.write("Failed to start it: Transaction order is cyclic.\n")
        sys.exit(1)
    with open(os.environ["FAKE_DOCKER_LOG"], "a") as log:
        log.write("systemctl " + " ".join(sys.argv[1:]) + "\n")
    sys.exit(0)
running = set((os.environ.get("FAKE_SYSTEMCTL_RUNNING") or "").split())
left = os.environ.get("FAKE_SYSTEMCTL_CHECKS_LEFT")
if left:
    count = int(open(left).read())
    open(left, "w").write(str(count - 1))
    if count <= 0:
        running = set()
units = sys.argv[2:]
for unit in units:
    print("activating" if unit in running else "inactive")
sys.exit(0 if units and all(unit in running for unit in units) else 3)
'''


class Kit:
    """One test's backup folder, settings files and stand-in programs."""

    def __init__(self, galaxy, tmp_path: Path, monkeypatch) -> None:  # noqa: F811
        self.galaxy = galaxy
        self.monkeypatch = monkeypatch
        self.settings = conninfo_to_dict(galaxy.conninfo)
        self.directory = tmp_path / "backups"
        self.log = tmp_path / "docker.log"
        self.log.write_text("")
        # Where this machine keeps its passwords and keys, as the Pi does:
        # never copied, only its names noted.
        self.secret = "owner-token-" + uuid4().hex
        self.password = "db-password-" + uuid4().hex
        etc = tmp_path / "etc-edfinder"
        etc.mkdir()
        (etc / "api.env").write_text("OWNER_TOKEN=%s\nexport CORS_ORIGINS=https://example.invalid\n# a note\n" % self.secret)
        (etc / "postgres-password").write_text(self.password + "\n")
        (etc / "report").mkdir()
        (etc / "report" / "backup-small.url").write_text("https://hc.invalid/" + uuid4().hex + "\n")
        self.secrets_dir = etc
        # The settings that hold no password: a folder and a file.
        plain = tmp_path / "plain-settings"
        plain.mkdir()
        (plain / "network.conf").write_text("NETWORK=edfinder\n")
        (plain / "ports.conf").write_text("PORT=58080\n")
        (tmp_path / "deploy.conf").write_text("EDFINDER_NETWORK=edfinder\n")
        self.settings_paths = [plain, tmp_path / "deploy.conf"]
        programs = tmp_path / "bin"
        programs.mkdir()
        for name, text in (("docker", FAKE_DOCKER), ("systemctl", FAKE_SYSTEMCTL)):
            path = programs / name
            path.write_text(text % {"python": sys.executable, "name": CONTAINER_NAME})
            path.chmod(path.stat().st_mode | stat.S_IXUSR)
        real_docker = shutil.which("docker") if CONTAINER else None
        values = {
            "PATH": str(programs) + os.pathsep + os.environ["PATH"],
            "FAKE_DOCKER_LOG": str(self.log),
            "FAKE_PG_PROGRAMS": PROGRAMS,
            "FAKE_PG_HOST": self.settings.get("host", "localhost"),
            "FAKE_PG_PORT": str(self.settings.get("port", 5432)),
            "EDFINDER_BACKUP_DIR": str(self.directory),
            # Not checked unless a test says where the database's drive is.
            "EDFINDER_BACKUP_DATA_DIR": "",
            # Nor whether a drive is attached, unless a test gives the list.
            "EDFINDER_BACKUP_FSTAB": "",
            "EDFINDER_BACKUP_SETTINGS": " ".join(str(path) for path in self.settings_paths),
            "EDFINDER_BACKUP_SECRETS_DIR": str(self.secrets_dir),
            "EDFINDER_BACKUP_SPARE_GB": "0",
            "EDFINDER_DB_CONTAINER": CONTAINER_NAME,
            "EDFINDER_DB_USER": self.settings["user"],
            "EDFINDER_DB_NAME": self.settings["dbname"],
        }
        if real_docker:
            values.update(FAKE_DOCKER_REAL=real_docker, FAKE_DOCKER_CONTAINER=CONTAINER)
        for key, value in values.items():
            monkeypatch.setenv(key, value)
        for key in ("FAKE_DOCKER_FAIL", "FAKE_SYSTEMCTL_RUNNING"):
            monkeypatch.delenv(key, raising=False)
        self._stamps = iter(())

    def stamps(self, *texts: str) -> None:
        """The names the next backups get, instead of the clock's."""
        self._stamps = iter(texts)
        self.monkeypatch.setattr(tool, "stamp", lambda: next(self._stamps))

    def run(self, command: str, capsys) -> tuple[int, str]:
        capsys.readouterr()
        code = tool.main([command])
        return code, capsys.readouterr().out

    def names(self, kind: str) -> list[str]:
        folder = self.directory / kind
        return sorted(item.name for item in folder.iterdir()) if folder.is_dir() else []

    def program(self, name: str, *args: str, stdin=None) -> subprocess.CompletedProcess:
        """One of PostgreSQL's programs, by the same road the tool takes."""
        return subprocess.run(["docker", "exec", *(["-i"] if stdin is not None else []), CONTAINER_NAME, name, *args],
                              stdin=stdin if stdin is not None else subprocess.DEVNULL, capture_output=True)


@pytest.fixture
def kit(galaxy, tmp_path, monkeypatch):  # noqa: F811
    return Kit(galaxy, tmp_path, monkeypatch)


def row_counts(conninfo: str) -> dict[str, int]:
    """Every table of a database with its number of rows."""
    with psycopg.connect(conninfo, autocommit=True) as connection:
        tables = connection.execute(
            "SELECT schemaname, tablename FROM pg_tables "
            "WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2").fetchall()
        return {"%s.%s" % (schema, table): connection.execute(
            sql.SQL("SELECT count(*) FROM {}.{}").format(sql.Identifier(schema), sql.Identifier(table))).fetchone()[0]
            for schema, table in tables}


# -- the full backup ------------------------------------------------------------


def test_a_full_backup_brings_every_row_back(kit, capsys):
    code, said = kit.run("full", capsys)
    assert code == 0, said
    names = kit.names("full")
    dumps = [name for name in names if name.endswith(".dump")]
    assert len(dumps) == 1 and tool.FULL_NAME.match(dumps[0])
    assert names == [dumps[0], dumps[0] + ".json"], "nothing unfinished is left"
    backup = kit.directory / "full" / dumps[0]
    assert stat.S_IMODE(backup.stat().st_mode) == 0o600
    about = json.loads((kit.directory / "full" / (dumps[0] + ".json")).read_text())
    assert about["kind"] == "full" and about["bytes"] == backup.stat().st_size and about["tables"] == 144
    assert "DONE:" in said and "144 tables" in said
    # It was read back from the drive to its end, and its fingerprint kept.
    assert "Reading the file back from the drive, to its end ..." in said and "to read it back." in said
    assert about["sha256"] == hashlib.sha256(backup.read_bytes()).hexdigest() and about["read_back_seconds"] >= 0
    for name in names:
        assert stat.S_IMODE((kit.directory / "full" / name).stat().st_mode) == 0o600
    code, looked = kit.run("status", capsys)
    assert "Read back from the drive to its last byte when it was made, in" in looked

    # Bring it back into an empty database, and count.
    live = row_counts(kit.galaxy.conninfo)
    # 106 until migration 030 added the two tables of station sightings, 108
    # until 031 added the two of Find's facts for each system, 112 until 034
    # added the nine of Haul, 121 until 036 dropped Ratings V4's seven, 116
    # until 040 added the one that holds each commander's hold size, 117 until
    # 041 added the builds a member has removed from their Haul list, 118 until
    # 042 added the listener's three about planets, 121 until 043 added the
    # system each commander is in, 122 until 045 added members' own notes, 123
    # until 046 added named trips, 124 until 047 added members' colony plans, 125
    # until 048 added the readings of factions and whose systems they are kept for,
    # 127 until 049 added the owner's invites, 128 until 054 added the systems
    # that sell claims, 129 until 055 added when each station was last seen, 130
    # until 050 added who a Haul build is shared with and who helps with it, 132
    # until 056 added the stops a member has sent to EDMC, 133 until 057 added
    # what a member marks, 134 until 059 added the trips a member is planning, 135
    # until 060 added a list of stops for each commander, 136 until 061 added what
    # players saw in stock, 137 until 062 added who ran members' systems, 138 until
    # 063 added what each of a member's PCs sends.
    assert len(live) == 144
    # Among them every body of the twelve real systems.
    bodies = sum(len(record["bodies"]) for record in kit.galaxy.records.values())
    assert live[kit.galaxy.schema + ".bodies"] == bodies == 389
    scratch = "backup_restore_" + uuid4().hex
    with psycopg.connect(DSN, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(scratch)))
        try:
            with open(backup, "rb") as handle:
                done = kit.program("pg_restore", "-U", kit.settings["user"], "-d", scratch,
                                   "--no-owner", "--no-acl", "--exit-on-error", stdin=handle)
            assert done.returncode == 0, done.stderr.decode()[-500:]
            conninfo = make_conninfo(DSN, dbname=scratch)
            assert row_counts(conninfo) == live
            # The rules that guard the Find table came back with it.
            with psycopg.connect(conninfo, autocommit=True) as restored:
                with pytest.raises(psycopg.errors.RaiseException, match="governed purge"):
                    restored.execute("DELETE FROM v3_derived.system_search")
                # The count can tell a missing row: take one away and it differs.
                restored.execute("DELETE FROM v3_identity.role WHERE ctid = (SELECT min(ctid) FROM v3_identity.role)")
            assert row_counts(conninfo) != live
        finally:
            admin.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(scratch)))


def test_a_full_backup_waits_for_a_nightly_job_to_finish(kit, capsys, monkeypatch, tmp_path):
    """Seen on the Pi on 22 November 2026: the galaxy update was still running
    when the Sunday backup was due. The backup waits for it, then runs."""
    monkeypatch.setattr(tool, "WAIT_POLL_SECONDS", 0)
    monkeypatch.setenv("FAKE_SYSTEMCTL_RUNNING", "edfinder-galaxy-update.service")
    left = tmp_path / "checks-left"
    left.write_text("3")
    monkeypatch.setenv("FAKE_SYSTEMCTL_CHECKS_LEFT", str(left))
    code, said = kit.run("full", capsys)
    assert code == 0, said
    assert "Waiting for edfinder-galaxy-update.service to finish before the backup starts ..." in said
    assert "It has finished, after 0 min. Starting the backup." in said
    assert len([name for name in kit.names("full") if name.endswith(".dump")]) == 1
    assert "pg_dump" in kit.log.read_text()
    assert int(left.read_text()) < 0, "it asked until the job had finished"


def test_a_full_backup_gives_up_on_a_nightly_job_that_runs_too_long(kit, capsys, monkeypatch):
    monkeypatch.setattr(tool, "WAIT_POLL_SECONDS", 0)
    monkeypatch.setattr(tool, "WAIT_FOR_JOBS_SECONDS", 0.2)
    monkeypatch.setenv("FAKE_SYSTEMCTL_RUNNING", "edfinder-state-refresh.service")
    code, said = kit.run("full", capsys)
    assert code == 1
    assert "FAILED: edfinder-state-refresh.service is still running after 0 min of waiting" in said
    assert kit.names("full") == [] and "pg_dump" not in kit.log.read_text()
    # The small backup takes a minute and holds nothing up: it runs.
    code, said = kit.run("small", capsys)
    assert code == 0, said


def test_a_full_backup_makes_room_only_when_that_is_enough(kit, capsys, monkeypatch):
    monkeypatch.setenv("EDFINDER_BACKUP_KEEP_FULL", "3")
    kit.stamps("20261101T070000Z", "20261108T070000Z", "20261115T070000Z", "20261122T070000Z")
    assert kit.run("full", capsys)[0] == 0 and kit.run("full", capsys)[0] == 0
    first, second = (name for name in kit.names("full") if name.endswith(".dump"))
    folder = kit.directory / "full"
    size = (folder / second).stat().st_size
    needed = size * tool.NEXT_FULL_GROWTH
    Usage = namedtuple("Usage", "total used free")

    def drive(free_when_empty: float):
        def usage(_path):
            used = sum(item.stat().st_size for item in folder.iterdir() if item.is_file())
            return Usage(0, used, free_when_empty - used)
        return usage

    # Too little room even with the oldest gone: it stops, and removes nothing.
    monkeypatch.setattr(tool.shutil, "disk_usage", drive(size * 2.1))
    code, said = kit.run("full", capsys)
    assert code == 1 and "not enough room" in said and "Nothing was removed" in said
    assert [name for name in kit.names("full") if name.endswith(".dump")] == [first, second]
    # Room once the oldest has gone: the oldest goes, the newest stays, and the new one is made.
    monkeypatch.setattr(tool.shutil, "disk_usage", drive(size * 2 + needed * 0.9))
    code, said = kit.run("full", capsys)
    assert code == 0, said
    assert "Making room: removing the oldest full backup, " + first in said
    kept = [name for name in kit.names("full") if name.endswith(".dump")]
    assert kept == [second, "edfinder-full-20261115T070000Z.dump"]
    assert not (folder / (first + ".json")).exists()


# -- the small backup -----------------------------------------------------------


def test_a_small_backup_holds_what_users_have_written_and_the_plain_settings(kit, capsys):
    code, said = kit.run("small", capsys)
    assert code == 0, said
    (name,) = kit.names("small")
    assert tool.SMALL_NAME.match(name)
    folder = kit.directory / "small" / name
    assert sorted(item.name for item in folder.iterdir()) == [
        "about.json", "history.dump", "records.gz", "settings.tar.gz", "sightings.dump", "users.dump"]
    about = json.loads((folder / "about.json").read_text())
    # The tables of the two schemas: 26 until migration 034 added the plugin
    # keys and Haul's four private tables, 037 added the claimed systems,
    # 040 added each commander's hold size, 041 the builds a member has
    # removed from their list, 043 the system each commander is in, 045
    # members' own notes and bookmarks, 046 the trips they have named, 047 their
    # colony plans, 048 the systems whose factions are kept for them, 049 the
    # owner's invites, 050 the two of builds shared with other members, 056 the
    # stops a member has sent to EDMC, 057 what a member marks, 059 the trips
    # they are planning, 060 a list of stops for each commander and 063 what each
    # of a member's PCs sends.
    assert about["tables"] == 50 and about["schemas"] == ["v3_identity", "v3_private"]
    assert "50 tables" in said
    # What the listener has gathered: the station sightings and, since 042, the
    # three about planets, since 055 when each station was last seen and since 061
    # what it had in stock, and since 062 who runs members' systems. One table more there is filled by migration 030.
    assert about["sightings_tables"] == 7 and about["sightings_schemas"] == ["v3_observe"]
    assert "7 of sightings" in said
    # And the histories of factions and of populations, which Spansh's files do not have.
    assert about["single_tables"] == ["v3_state.faction_reading", "v3_state.population_reading"] and "2 of history" in said

    # The settings come back byte for byte, in a file only its owner can read.
    for item in folder.iterdir():
        assert stat.S_IMODE(item.stat().st_mode) == 0o600, item.name
        assert item.name == "about.json" or about["sha256"][item.name] == hashlib.sha256(item.read_bytes()).hexdigest()
    # How many rows each table has in it, and the records of journals: none yet.
    held = {name: rows for name, rows in row_counts(kit.galaxy.conninfo).items()
            if name.startswith(("v3_identity.", "v3_private.", "v3_observe.", "v3_state.faction_reading",
                                "v3_state.population_reading"))
            and name not in tool.FILLED_BY_MIGRATIONS}
    assert about["rows"] == held and about["rows"]["v3_identity.role"] == 4
    assert about["records"] == 0 and gzip.decompress((folder / "records.gz").read_bytes()) == b""
    with tarfile.open(folder / "settings.tar.gz") as archive:
        held = {member.name: archive.extractfile(member).read() for member in archive.getmembers() if member.isfile()}
    wanted = {}
    for path in kit.settings_paths:
        for item in ([path] if path.is_file() else sorted(path.iterdir())):
            wanted[str(item).lstrip("/")] = item.read_bytes()
    assert held == wanted and len(held) == 3
    # Passwords and keys are not in the backup at all, nor shown. Only the
    # names of what the secrets folder holds are noted.
    for secret in (kit.secret, kit.password):
        assert secret not in said
        for item in folder.iterdir():
            assert secret.encode() not in item.read_bytes(), item.name
    assert about["not_copied"] == {
        "folder": str(kit.secrets_dir), "found": True,
        "files": ["api.env", "postgres-password", "report/backup-small.url"],
        "setting_names": {"api.env": ["OWNER_TOKEN", "CORS_ORIGINS"]}}

    # The rows come back. The roles are the four real rows the migrations put there.
    live = kit.galaxy.connection
    assert live.execute("SELECT count(*) FROM v3_identity.role").fetchone() == (4,)
    roles = live.execute("SELECT * FROM v3_identity.role ORDER BY 1").fetchall()
    live.execute("DELETE FROM v3_identity.role")
    assert live.execute("SELECT count(*) FROM v3_identity.role").fetchone() == (0,)
    with open(folder / "users.dump", "rb") as handle:
        done = kit.program("pg_restore", "-U", kit.settings["user"], "-d", kit.settings["dbname"],
                           "--data-only", "--exit-on-error", stdin=handle)
    assert done.returncode == 0, done.stderr.decode()[-500:]
    assert live.execute("SELECT * FROM v3_identity.role ORDER BY 1").fetchall() == roles


def test_what_the_listener_gathered_comes_back_from_a_small_backup(kit, capsys):
    """It can only be gathered as it happens, so it is in the nightly backup.
    It goes into a database that has every table, the rows of migration 030's
    own table among them, with nothing but pg_restore."""
    conninfo = kit.galaxy.conninfo
    body = ("INSERT INTO v3_observe.body_flag_sighting (system_id64, body_id, walked, source_record_ts, observed_at) "
            "VALUES (%s, 1, true, now(), now())")
    with psycopg.connect(conninfo) as live:
        for system in (11, 12):
            live.execute(body, (system,))
        live.execute("INSERT INTO v3_observe.codex_sighting (system_id64, body_id, origin, species_code, "
                     "source_record_ts, observed_at) VALUES (11, 1, 'sampled', 'Stratum_07_K', now(), now())")
        live.execute("INSERT INTO v3_observe.body_signal_sighting (system_id64, body_id, origin, biological_count, "
                     "genera, source_record_ts, observed_at) VALUES (11, 1, 'surface_map', 1, '{Stratum}', now(), now())")
    before = {name: rows for name, rows in row_counts(conninfo).items() if name.startswith("v3_observe.")}
    assert before["v3_observe.body_flag_sighting"] >= 2 and len(before) == 8
    code, said = kit.run("small", capsys)
    assert code == 0, said
    (name,) = kit.names("small")

    fresh = "backup_restore_" + uuid4().hex
    migrations = Path(__file__).resolve().parents[1] / "sql" / "v3" / "migrations"
    with psycopg.connect(DSN, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(fresh)))
        try:
            target = make_conninfo(DSN, dbname=fresh)
            with psycopg.connect(target, autocommit=True) as empty:
                for number in ("001", "024", "030", "034", "042", "048", "055", "061", "062", "070"):
                    (path,) = migrations.glob(number + "_*.sql")
                    empty.execute(path.read_text(encoding="utf-8"))
            with open(kit.directory / "small" / name / "sightings.dump", "rb") as handle:
                done = kit.program("pg_restore", "-U", kit.settings["user"], "-d", fresh,
                                   "--data-only", "--exit-on-error", stdin=handle)
            assert done.returncode == 0, done.stderr.decode()[-500:]
            after = {name: rows for name, rows in row_counts(target).items() if name.startswith("v3_observe.")}
            assert after == before
        finally:
            admin.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(fresh)))


def test_a_sightings_schema_that_is_not_there_is_said_and_can_be_switched_off(kit, capsys, monkeypatch):
    monkeypatch.setenv("EDFINDER_BACKUP_SIGHTINGS_SCHEMAS", "v3_gone")
    code, said = kit.run("small", capsys)
    assert code == 1 and "pg_dump stopped with an error" in said and "v3_gone" in said
    assert kit.names("small") == []
    code, said = kit.run("check", capsys)
    assert code == 1 and "the database has no tables in v3_gone" in said
    monkeypatch.setenv("EDFINDER_BACKUP_SIGHTINGS_SCHEMAS", "")
    code, said = kit.run("small", capsys)
    assert code == 0, said
    (name,) = kit.names("small")
    assert not (kit.directory / "small" / name / "sightings.dump").exists()


def test_a_single_table_that_is_not_there_yet_is_said_and_left_out(kit, capsys, monkeypatch):
    """A Pi whose migrations are older than its scripts still gets its backup."""
    monkeypatch.setenv("EDFINDER_BACKUP_TABLES", "v3_state.faction_reading v3_state.not_yet")
    code, said = kit.run("small", capsys)
    assert code == 0 and "Note: the database has no v3_state.not_yet yet, so it is left out." in said
    assert "Left out, because the database has no such table yet: v3_state.not_yet." in kit.run("check", capsys)[1]
    (name,) = kit.names("small")
    assert json.loads((kit.directory / "small" / name / "about.json").read_text())["single_tables"] == ["v3_state.faction_reading"]
    # None at all.
    shutil.rmtree(kit.directory / "small")
    monkeypatch.setenv("EDFINDER_BACKUP_TABLES", "")
    code, said = kit.run("small", capsys)
    assert code == 0 and "0 of history" in said
    (name,) = kit.names("small")
    assert not (kit.directory / "small" / name / "history.dump").exists()


def test_the_default_settings_to_copy_hold_no_password_or_key():
    """The nightly backup once copied the whole of /etc/edfinder onto a drive
    that is not locked. What it copies by default must stay outside every
    folder where passwords and keys are kept."""
    for item in tool.DEFAULTS["EDFINDER_BACKUP_SETTINGS"].split():
        for folder in (tool.DEFAULTS["EDFINDER_BACKUP_SECRETS_DIR"], *tool.ALWAYS_SECRET):
            assert not tool.inside(Path(item), Path(folder)), "%s is inside %s" % (item, folder)
    assert tool.DEFAULTS["EDFINDER_BACKUP_SECRETS_DIR"] == "/etc/edfinder"
    assert "/etc/edfinder-keys" in tool.ALWAYS_SECRET


@pytest.mark.parametrize("named", [
    "{secrets}", "{secrets}/api.env", "{secrets}/report/backup-small.url",
    "{secrets}/../{secrets_name}/api.env", "/etc/edfinder-keys", "/etc/edfinder-keys/frontier_token.key",
])
def test_the_backup_refuses_to_copy_a_folder_of_passwords_or_keys(kit, capsys, monkeypatch, named):
    path = named.format(secrets=kit.secrets_dir, secrets_name=kit.secrets_dir.name)
    monkeypatch.setenv("EDFINDER_BACKUP_SETTINGS", "%s %s" % (kit.settings_paths[1], path))
    for command in ("small", "check"):
        code, said = kit.run(command, capsys)
        assert code == 1 and "is where passwords and keys are kept" in said, said
        assert kit.secret not in said and kit.password not in said
    assert kit.names("small") == []


def test_a_folder_that_only_starts_with_the_same_letters_is_not_a_secrets_folder(kit, capsys, monkeypatch):
    neighbour = kit.secrets_dir.parent / (kit.secrets_dir.name + "-extra")
    neighbour.mkdir()
    (neighbour / "network.conf").write_text("NETWORK=edfinder\n")
    monkeypatch.setenv("EDFINDER_BACKUP_SETTINGS", str(neighbour))
    code, said = kit.run("small", capsys)
    assert code == 0, said


def test_the_check_says_what_is_never_copied(kit, capsys):
    code, said = kit.run("check", capsys)
    assert "Never copied (passwords and keys): /etc/edfinder-keys, %s" % kit.secrets_dir in said, said
    assert kit.secret not in said and kit.password not in said


def test_a_small_backup_with_no_secrets_folder_still_works(kit, capsys, monkeypatch):
    monkeypatch.setenv("EDFINDER_BACKUP_SECRETS_DIR", "")
    code, said = kit.run("small", capsys)
    assert code == 0, said
    (name,) = kit.names("small")
    about = json.loads((kit.directory / "small" / name / "about.json").read_text())
    assert about["not_copied"] == {}
    monkeypatch.setenv("EDFINDER_BACKUP_SECRETS_DIR", str(kit.secrets_dir.parent / "not-there"))
    kit.stamps("20261201T000000Z")
    code, said = kit.run("small", capsys)
    assert code == 0, said
    about = json.loads((kit.directory / "small" / "edfinder-small-20261201T000000Z" / "about.json").read_text())
    assert about["not_copied"] == {"folder": str(kit.secrets_dir.parent / "not-there"), "found": False}


def test_a_small_backup_fails_when_a_settings_file_or_a_schema_is_missing(kit, capsys, monkeypatch):
    monkeypatch.setenv("EDFINDER_BACKUP_SETTINGS", "%s /nowhere/api.env" % kit.settings_paths[0])
    code, said = kit.run("small", capsys)
    assert code == 1 and "names what is not there: /nowhere/api.env" in said
    assert kit.names("small") == []
    monkeypatch.setenv("EDFINDER_BACKUP_SETTINGS", str(kit.settings_paths[0]))
    monkeypatch.setenv("EDFINDER_BACKUP_SCHEMAS", "v3_identity v3_gone")
    code, said = kit.run("small", capsys)
    assert code == 1 and "pg_dump stopped with an error" in said and "v3_gone" in said
    assert kit.names("small") == []


# -- read back to the last byte ----------------------------------------------------


def damaged(how: str, data: bytes) -> bytes:
    if how == "cut short":
        return data[:-1000]
    if how == "more at its end":  # which pg_restore never looks at
        return data + bytes(1000)
    changed = bytearray(data)
    changed[-1000] ^= 0xFF
    return bytes(changed)


@pytest.mark.parametrize("kind", ["full", "small"])
@pytest.mark.parametrize("how", ["cut short", "one byte changed", "more at its end"])
def test_a_backup_that_is_not_what_was_written_is_no_backup(kit, capsys, monkeypatch, kind, how):
    """The drive has something else than what it was given. The list of contents,
    which was all that was read until December 2026, is at the front of the file
    and does not notice."""
    really, noticed = tool.dump, []

    def dump_to_a_bad_drive(settings, target, *more, **named):
        whole = really(settings, target, *more, **named)
        listed = tool.tables_in_file(settings, target)
        target.write_bytes(damaged(how, target.read_bytes()))
        noticed.append(tool.tables_in_file(settings, target) != listed)
        return whole

    monkeypatch.setattr(tool, "dump", dump_to_a_bad_drive)
    code, said = kit.run(kind, capsys)
    refusals = ["FAILED: the backup does not read back"]
    if (how, kind) == ("one byte changed", "small"):
        # A small backup's tables are counted as it is read. Where the changed byte lies,
        # which moves with every new table, decides whether one of them is missing from
        # that count or the file cannot be read: either is a right refusal.
        refusals.append("FAILED: the backup holds 49 tables, and the database has 50 there")
    assert code == 1 and any(one in said for one in refusals), said
    assert noticed and not any(noticed)
    assert kit.names(kind) == []


@pytest.mark.parametrize("kind", ["full", "small"])
def test_a_dump_that_ends_early_without_an_error_is_no_backup(kit, capsys, monkeypatch, kind):
    """The connection to the container ends early and nobody says so: what is on
    the drive is what was sent, and still not a whole backup."""
    really = tool.dump

    def cut_on_the_way(settings, target, *more, **named):
        really(settings, target, *more)
        target.write_bytes(damaged("cut short", target.read_bytes()))
        return tool.fingerprint(target)

    monkeypatch.setattr(tool, "dump", cut_on_the_way)
    code, said = kit.run(kind, capsys)
    assert code == 1 and "FAILED: the backup does not read back" in said, said
    assert kit.names(kind) == []


def test_a_full_drive_is_said_in_words_and_leaves_nothing(kit, capsys, monkeypatch):
    def full_drive(handle):
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(tool, "settle", full_drive)
    for kind in ("small", "full"):
        code, said = kit.run(kind, capsys)
        assert code == 1 and "No space left on device" in said and "FAILED" in said
        assert kit.names(kind) == []


# -- a full backup that was cut off ------------------------------------------------


def test_a_full_backup_that_was_cut_off_is_started_again(kit, capsys, monkeypatch):
    # Cut off by a power cut: only its unfinished file is there.
    folder = kit.directory / "full"
    folder.mkdir(parents=True)
    now = datetime.now(timezone.utc)
    (folder / ("edfinder-full-%s.dump.partial" % now.strftime(tool.STAMP))).write_text("half")
    code, said = kit.run("again", capsys)
    assert code == 0 and "No full backup has come to its end since it was last due" in said
    assert kit.log.read_text().splitlines() == ["systemctl start --no-block edfinder-backup-full.service"]
    # A whole one from the week before does not count, one since then does.
    due = tool.last_due(now)
    (folder / ("edfinder-full-%s.dump" % (due - timedelta(seconds=1)).strftime(tool.STAMP))).write_text("whole")
    assert kit.run("again", capsys)[0] == 0
    assert len(kit.log.read_text().splitlines()) == 2
    (folder / ("edfinder-full-%s.dump" % due.strftime(tool.STAMP))).write_text("whole")
    code, said = kit.run("again", capsys)
    assert code == 0 and "Nothing to do" in said and len(kit.log.read_text().splitlines()) == 2
    # systemd refusing is said, and the run fails.
    (folder / ("edfinder-full-%s.dump" % due.strftime(tool.STAMP))).unlink()
    monkeypatch.setenv("FAKE_SYSTEMCTL_REFUSES", "1")
    code, said = kit.run("again", capsys)
    assert code == 1 and "systemd would not start it: Failed to start it" in said


@pytest.mark.parametrize("now, due", [
    ("2026-12-20 06:59", "2026-12-13"),  # a Sunday, just before
    ("2026-12-20 07:00", "2026-12-20"),
    ("2026-12-21 07:00", "2026-12-20"),  # Monday, when it is first looked at
    ("2026-12-26 23:59", "2026-12-20"),  # Saturday
    ("2027-01-02 07:00", "2026-12-27"),
])
def test_a_full_backup_is_due_on_sundays(now, due):
    found = tool.last_due(datetime.strptime(now, "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc))
    assert found == datetime.strptime(due, "%Y-%m-%d").replace(hour=7, tzinfo=timezone.utc)


# -- what is kept, and what is left alone ------------------------------------------


def test_only_the_newest_are_kept_and_nothing_else_is_touched(kit, capsys, monkeypatch):
    monkeypatch.setenv("EDFINDER_BACKUP_KEEP_SMALL", "2")
    monkeypatch.setenv("EDFINDER_BACKUP_KEEP_FULL", "1")
    kit.directory.mkdir()
    # What the owner has put in the same folder is not this tool's to remove.
    (kit.directory / "from-server").mkdir()
    (kit.directory / "from-server" / "users.dump").write_text("kept")
    for kind in ("small", "full"):
        (kit.directory / kind).mkdir()
        (kit.directory / kind / "edfinder-notes.txt").write_text("kept")
        (kit.directory / kind / "edfinder-small-2026.dump").write_text("kept: not one of this tool's names")
    kit.stamps("20261110T023000Z", "20261111T023000Z", "20261112T023000Z", "20261108T070000Z", "20261115T070000Z")
    for _ in range(3):
        assert kit.run("small", capsys)[0] == 0
    for _ in range(2):
        code, said = kit.run("full", capsys)
        assert code == 0, said
    assert "Removing the oldest: edfinder-full-20261108T070000Z.dump" in said
    assert kit.names("small") == sorted(["edfinder-notes.txt", "edfinder-small-20261111T023000Z",
                                         "edfinder-small-20261112T023000Z", "edfinder-small-2026.dump"])
    assert kit.names("full") == sorted(["edfinder-full-20261115T070000Z.dump",
                                        "edfinder-full-20261115T070000Z.dump.json",
                                        "edfinder-notes.txt", "edfinder-small-2026.dump"])
    assert (kit.directory / "from-server" / "users.dump").read_text() == "kept"


def test_a_dump_that_fails_leaves_no_backup_and_keeps_the_old_ones(kit, capsys, monkeypatch):
    kit.stamps("20261110T023000Z", "20261108T070000Z", "20261111T023000Z", "20261115T070000Z",
               "20261112T023000Z", "20261122T070000Z")
    assert kit.run("small", capsys)[0] == 0 and kit.run("full", capsys)[0] == 0
    before = {kind: kit.names(kind) for kind in ("small", "full")}
    monkeypatch.setenv("FAKE_DOCKER_FAIL", "pg_dump")
    for kind in ("small", "full"):
        code, said = kit.run(kind, capsys)
        assert code == 1 and "FAILED: pg_dump stopped with an error" in said
        assert "connection to server was lost" in said
    # No half-written file under any name, and the earlier backups untouched.
    assert {kind: kit.names(kind) for kind in ("small", "full")} == before
    # A backup that does not read back is no backup either.
    monkeypatch.setenv("FAKE_DOCKER_FAIL", "pg_restore")
    for kind in ("small", "full"):
        code, said = kit.run(kind, capsys)
        assert code == 1 and "does not read back" in said
    assert {kind: kit.names(kind) for kind in ("small", "full")} == before


def test_an_unfinished_backup_from_before_is_cleared_away(kit, capsys):
    for kind in ("small", "full"):
        (kit.directory / kind).mkdir(parents=True)
    half_small = kit.directory / "small" / "edfinder-small-20261101T023000Z.partial"
    half_small.mkdir()
    (half_small / "users.dump").write_text("half")
    half_full = kit.directory / "full" / "edfinder-full-20261101T070000Z.dump.partial"
    half_full.write_text("half")
    code, said = kit.run("status", capsys)
    assert code == 0 and "none yet" in said, "an unfinished one is not counted as a backup"
    assert kit.run("small", capsys)[0] == 0 and kit.run("full", capsys)[0] == 0
    assert not half_small.exists() and not half_full.exists()
    assert len(kit.names("small")) == 1 and len(kit.names("full")) == 2


def test_two_backups_of_one_kind_cannot_run_at_once(kit, capsys):
    kit.directory.mkdir()
    for kind in ("small", "full"):
        with open(kit.directory / (".lock-" + kind), "w") as held:
            fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
            code, said = kit.run(kind, capsys)
            assert code == 1 and "another %s backup is already running" % kind in said
        assert kit.names(kind) == []
        assert kit.run(kind, capsys)[0] == 0, "and once the other has finished, it runs"


def test_the_nightly_small_backup_runs_while_a_full_one_is_going(kit, capsys):
    """Seen on the Pi on 13 November 2026: the first full backup was running,
    and a small one refused to start. A full backup takes hours; the small
    one runs every night and must not fail for that."""
    kit.directory.mkdir()
    for kind in ("small", "full"):
        (kit.directory / kind).mkdir()
    # A full backup part-way through: its lock held, its unfinished file there.
    half_full = kit.directory / "full" / "edfinder-full-20261113T222526Z.dump.partial"
    half_full.write_text("half")
    with open(kit.directory / ".lock-full", "w") as held:
        fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
        code, said = kit.run("small", capsys)
        assert code == 0, said
        assert len(kit.names("small")) == 1
        assert half_full.exists(), "the small backup leaves the full one's unfinished file alone"
        # ...and the other way round.
        held_small = open(kit.directory / ".lock-small", "w")
        fcntl.flock(held_small, fcntl.LOCK_EX | fcntl.LOCK_NB)
    try:
        half_small = kit.directory / "small" / "edfinder-small-20261114T023000Z.partial"
        half_small.mkdir()
        assert kit.run("full", capsys)[0] == 0
        assert half_small.exists() and not half_full.exists()
    finally:
        held_small.close()


# -- where backups may go ---------------------------------------------------------


def test_backups_are_refused_on_the_databases_own_drive(kit, capsys, monkeypatch, tmp_path):
    database_drive = tmp_path / "srv-data"
    database_drive.mkdir()
    monkeypatch.setenv("EDFINDER_BACKUP_DATA_DIR", str(database_drive))
    for command in ("small", "full", "check"):
        code, said = kit.run(command, capsys)
        assert code == 1 and "is on the same drive as the database" in said, command
    assert not kit.directory.exists(), "nothing was written"
    # A folder that is not there cannot be compared, so that is refused too.
    monkeypatch.setenv("EDFINDER_BACKUP_DATA_DIR", str(tmp_path / "not-there"))
    code, said = kit.run("small", capsys)
    assert code == 1 and "is not there" in said
    # Another drive is fine. /dev/shm is one on Linux.
    other = Path("/dev/shm")
    if other.is_dir() and os.stat(other).st_dev != os.stat(tmp_path).st_dev:
        monkeypatch.setenv("EDFINDER_BACKUP_DATA_DIR", str(other))
        code, said = kit.run("check", capsys)
        assert code == 0 and "That is a different drive from the database's" in said and "READY." in said
        assert kit.run("small", capsys)[0] == 0


# A Raspberry Pi's list of drives. The last line is the Pi's own line for its
# 12 TB backup drive (24 November 2026), with the drive's id and the folder
# replaced; the lines above it are the usual ones, written for this test.
PI_FSTAB = """proc            /proc           proc    defaults          0       0
PARTUUID=aaaaaaaa-01  /boot/firmware  vfat    defaults          0       2
PARTUUID=aaaaaaaa-02  /               ext4    defaults,noatime  0       1
# the database's drive
LABEL=edfdata   /srv/data       ext4    defaults,noatime  0       2
UUID=bbbbbbbb-cccc-dddd-eeee-ffffffffffff %(place)s ext4 defaults,noatime,nofail,x-systemd.device-timeout=30 0 2
"""


def test_backups_are_refused_while_the_backup_drive_is_not_attached(kit, capsys, monkeypatch, tmp_path):
    """On the Pi the drive's power button was pressed by accident on
    14 November 2026. The folder it is attached at was still there, on the
    drive the Pi starts from, and ten days of backups went to it unnoticed."""
    place = tmp_path / "mnt-backup"
    place.mkdir()
    fstab = tmp_path / "fstab"
    fstab.write_text(PI_FSTAB % {"place": place})
    monkeypatch.setenv("EDFINDER_BACKUP_DIR", str(place / "edfinder"))
    monkeypatch.setenv("EDFINDER_BACKUP_FSTAB", str(fstab))

    for command in ("small", "full", "check", "status"):
        code, said = kit.run(command, capsys)
        assert code == 1 and "the backup drive is not attached" in said, (command, said)
        assert "says a drive belongs at %s, and none is attached there" % place in said
    assert list(place.iterdir()) == [], "nothing was written"
    assert kit.log.read_text().count("pg_dump") == 0

    # With a drive attached there, they run.
    really = os.path.ismount
    monkeypatch.setattr(tool.os.path, "ismount", lambda path: Path(path) == place or really(path))
    code, said = kit.run("check", capsys)
    assert code == 0 and "The drive %s lists at %s is attached." % (fstab, place) in said, said
    assert kit.run("small", capsys)[0] == 0 and kit.run("status", capsys)[0] == 0
    assert (place / "edfinder" / "small").is_dir()


def test_the_list_of_drives_is_read_for_the_backup_folder_only(tmp_path):
    fstab = tmp_path / "fstab"
    fstab.write_text(
        "# /mnt/commented ext4\n"
        "\n"
        "LABEL=a /mnt ext4 defaults 0 2\n"
        "LABEL=b /mnt/backup ext4 defaults,nofail 0 2   # the deepest wins\n"
        "LABEL=c /mnt/backup-other ext4 defaults 0 2\n"
        "LABEL=d /mnt/with\\040space ext4 defaults 0 2\n"
        "LABEL=e none swap sw 0 0\n"
        "PARTUUID=x / ext4 defaults 0 1\n")
    listed = tool.listed_drive
    assert listed(Path("/mnt/backup/edfinder"), fstab) == Path("/mnt/backup")
    assert listed(Path("/mnt/backup"), fstab) == Path("/mnt/backup")
    assert listed(Path("/mnt/backup-other/edfinder"), fstab) == Path("/mnt/backup-other")
    assert listed(Path("/mnt/elsewhere"), fstab) == Path("/mnt")
    assert listed(Path("/mnt/with space/edfinder"), fstab) == Path("/mnt/with space")
    # On the drive the machine starts from: no drive to wait for.
    assert listed(Path("/var/backups/edfinder"), fstab) is None
    assert listed(Path("/mnt/commented/edfinder"), fstab) == Path("/mnt")
    # A machine with no such list is not checked.
    assert listed(Path("/mnt/backup/edfinder"), tmp_path / "no-such-file") is None


# -- looking ----------------------------------------------------------------------


def test_check_and_status_change_nothing_and_say_what_is_there(kit, capsys):
    code, said = kit.run("check", capsys)
    assert code == 0, said
    assert "The small backup: 50 tables (v3_identity, v3_private)." in said and "READY." in said
    assert "And in it, what the listener has gathered: 7 tables (v3_observe)." in said
    assert "Not checked: whether that is the database's own drive" in said
    code, said = kit.run("status", capsys)
    assert code == 0 and said.count("none yet") == 2
    assert not kit.directory.exists(), "looking makes nothing"
    assert kit.log.read_text().count("pg_dump") == 0

    kit.stamps("20200101T023000Z", "20200105T070000Z")
    assert kit.run("small", capsys)[0] == 0 and kit.run("full", capsys)[0] == 0
    code, said = kit.run("status", capsys)
    assert code == 0
    assert "Newest edfinder-small-20200101T023000Z" in said and "Newest edfinder-full-20200105T070000Z.dump" in said
    assert said.count("That is older than it should be") == 2
    assert kit.secret not in said


def test_settings_that_make_no_sense_are_refused(kit, capsys, monkeypatch):
    for key, value, words in (
            ("EDFINDER_DB_CONTAINER", "db; rm -rf /", "is not a plain name"),
            ("EDFINDER_BACKUP_SCHEMAS", "v3_identity;drop", "is not a plain name"),
            ("EDFINDER_BACKUP_TABLES", "v3_state", "is not a schema and a table"),
            ("EDFINDER_BACKUP_TABLES", "v3_state.a');drop", "is not a schema and a table"),
            ("EDFINDER_BACKUP_DIR", "backups", "is not a full path"),
            ("EDFINDER_BACKUP_KEEP_FULL", "0", "must be 1 or more"),
            ("EDFINDER_BACKUP_COMPRESS", "zstd:3 --file=/etc/passwd", "is not a way pg_dump squeezes a file"),
            ("EDFINDER_BACKUP_NOT_DURING", "a.service;b", "is not a unit's name")):
        with monkeypatch.context() as patch:
            patch.setenv(key, value)
            code, said = kit.run("small", capsys)
            assert code == 1 and words in said, key
    assert kit.log.read_text() == "" and not kit.directory.exists()


# -- the timers -------------------------------------------------------------------


def unit(name: str) -> dict[str, list[str]]:
    lines = [line for line in (ROOT / "deploy" / name).read_text().splitlines()
             if line and not line.startswith(("#", "["))]
    found: dict[str, list[str]] = {}
    for line in lines:
        key, _, value = line.partition("=")
        found.setdefault(key, []).append(value)
    return found


def test_no_two_of_our_services_wait_for_each_other():
    """systemd refuses to start a job that waits, through After=, for itself:
    on 22 November 2026 the full backup and the galaxy update each waited
    for the other, and the Sunday backup never started."""
    names = sorted(path.name for path in (ROOT / "deploy").glob("edfinder-*.service"))
    after = {name: [other for line in unit(name).get("After", []) for other in line.split()
                    if other in names] for name in names}
    assert after["edfinder-galaxy-update.service"], "the test reads the units' orders"

    def loop_from(name: str, path: tuple[str, ...]) -> tuple[str, ...] | None:
        if name in path:
            return path[path.index(name):] + (name,)
        for other in after[name]:
            found = loop_from(other, path + (name,))
            if found:
                return found
        return None

    for name in names:
        assert loop_from(name, ()) is None, " waits for ".join(loop_from(name, ()) or ())


def test_the_full_backup_still_has_12_hours_after_the_longest_wait():
    """systemd's time limit counts the wait for a nightly job too: until
    22 November 2026 a long wait left the backup as little as 4 hours."""
    (limit,) = unit("edfinder-backup-full.service")["TimeoutStartSec"]
    assert limit.endswith("h"), limit
    assert int(limit[:-1]) * 3600 >= tool.WAIT_FOR_JOBS_SECONDS + 12 * 3600


def test_the_timers_run_each_backup_at_a_time_no_nightly_job_starts():
    assert unit("edfinder-backup-small.service")["ExecStart"] == ["/usr/bin/python3 /opt/edfinder/backup.py small"]
    assert unit("edfinder-backup-full.service")["ExecStart"] == ["/usr/bin/python3 /opt/edfinder/backup.py full"]
    assert unit("edfinder-backup-small.timer")["OnCalendar"] == ["*-*-* 02:30:00 UTC"]
    assert unit("edfinder-backup-full.timer")["OnCalendar"] == ["Sun *-*-* 07:00:00 UTC"]
    assert (tool.FULL_DUE_WEEKDAY, tool.FULL_DUE_HOUR) == (6, 7), "as the timer has it"
    # On every other day at that time, one that was cut off is started again,
    # through its own service.
    assert unit("edfinder-backup-again.timer")["OnCalendar"] == ["Mon..Sat *-*-* 07:00:00 UTC"]
    assert unit("edfinder-backup-again.service")["ExecStart"] == ["/usr/bin/python3 /opt/edfinder/backup.py again"]
    assert "ExecStopPost" not in unit("edfinder-backup-again.service")
    assert tool.FULL_SERVICE == "edfinder-backup-full.service"
    # The nightly jobs start at 03:30, and at 04:30 and 16:30: the full backup
    # has from 07:00 to 16:30 to itself.
    assert unit("edfinder-state-refresh.timer")["OnCalendar"] == ["*-*-* 03:30:00 UTC"]
    assert unit("edfinder-galaxy-update.timer")["OnCalendar"] == ["*-*-* 04,16:30:00 UTC"]
    # If they ever meet, the nightly jobs wait for the backup (systemd), and
    # the backup waits for them in backup.py: not in systemd, which would be
    # a loop (see the next test).
    nightly = ("edfinder-state-refresh.service", "edfinder-galaxy-update.service")
    assert unit("edfinder-backup-full.service")["After"] == ["docker.service"]
    for name in nightly:
        assert "edfinder-backup-full.service" in unit(name)["After"][0].split()
    assert tool.DEFAULTS["EDFINDER_BACKUP_NOT_DURING"].split() == sorted(nightly)
    # Both report in when they end, and a report can never fail the backup.
    assert unit("edfinder-backup-small.service")["ExecStopPost"] == ["-/usr/bin/python3 /opt/edfinder/report_in.py backup-small"]
    assert unit("edfinder-backup-full.service")["ExecStopPost"] == ["-/usr/bin/python3 /opt/edfinder/report_in.py backup-full"]
