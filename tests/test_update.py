"""The Pi's updater (deploy/update.py): what can be held to without a machine that
runs. tests/test_update_docker.py has the rest.

The most important one: each migration's own way of being seen is tried. It must say no
before the migration and yes after it, and still yes when every later one is in.
"""
from __future__ import annotations

import io
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
from types import SimpleNamespace
from uuid import uuid4

import psycopg
from psycopg import sql
from psycopg.conninfo import make_conninfo
import pytest

from tests.helpers.a_pi import ROOT, archive, files_here, update

DSN = os.environ.get("RATINGS_V4_VALIDATION_DATABASE_URL", "")
if not DSN and os.environ.get("EDF_DB_TESTS_REQUIRED") == "1":
    raise RuntimeError("the database tests are required and there is no database")
needs_database = pytest.mark.skipif(not DSN, reason="needs RATINGS_V4_VALIDATION_DATABASE_URL")

HOW = """

%s: give it the lines that say how it is seen in the database, at the end of its heading:

-- Seen by:
--   to_regclass('v3_private.the_new_table') IS NOT NULL

Any question that the database answers with yes once the migration is in, and with no
before. One that only changes a function reads the function (see 052 in deploy/update.py)."""


def a_release() -> "update.Release":
    return update.Release("a" * 40, "", files_here(), {}, 0)


def test_every_migration_says_how_it_is_seen():
    for path, text in files_here().items():
        match = update.MIGRATION.match(path)
        if match and int(match.group(1)) >= update.FIRST_MIGRATION and match.group(1) not in update.EARLIER:
            assert update.SEEN_BY.search(text.decode()), HOW % path
    found = update.migrations_of(a_release())
    assert [one.number for one in found] == sorted({one.number for one in found}) and len(found) >= len(update.EARLIER)
    assert all(one.title and "\n" not in one.title and not one.title.endswith(".") for one in found)


def test_every_migration_is_one_transaction_that_gives_up_when_a_table_is_in_use():
    """So that it is there or it is not, also when the power goes."""
    for one in update.migrations_of(a_release()):
        code = re.sub(r"--.*", "", files_here()[one.path].decode()).split()
        assert code[0] == "BEGIN;" and code[-1] == "COMMIT;", one.path
        assert "lock_timeout" in code, one.path


@needs_database
def test_each_migration_is_seen_only_once_it_is_in():
    looks = {one.number: one for one in update.migrations_of(a_release())}
    name = "update_looks_" + uuid4().hex
    with psycopg.connect(DSN, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        try:
            with psycopg.connect(make_conninfo(DSN, dbname=name), autocommit=True) as database:
                def seen(question: str) -> bool:
                    with database.transaction():
                        database.execute("SET TRANSACTION READ ONLY")
                        return database.execute("SELECT (%s)" % question).fetchone()[0]

                for path in sorted((ROOT / "sql/v3/migrations").glob("[0-9]*.sql")):
                    number = path.name[:3]
                    question = update.BEFORE_IT[1] if number == update.BEFORE_IT[0] else (
                        looks[number].seen_by if number in looks else "true")
                    if number in looks or number == update.BEFORE_IT[0]:
                        assert seen(question) is False, "%s is seen before it is in: %s" % (path.name, question)
                    database.execute(path.read_text(encoding="utf-8"))
                    assert seen(question) is True, "%s is in and is not seen: %s" % (path.name, question)
                for one in looks.values():
                    assert seen(one.seen_by), ("%s is not seen any more once later ones are in. Widen its question, so that it "
                                               "says yes for what the later one made of it" % one.path)
        finally:
            admin.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))


# What was on the Pi by 22 December 2026. Anything newer says so itself.
THERE_BEFORE = {
    "backup.py", "compose.yml", "eddn_check.py", "edfinder-backup-full.service", "edfinder-backup-full.timer",
    "edfinder-backup-small.service", "edfinder-backup-small.timer", "edfinder-eddn-check.service",
    "edfinder-eddn-check.timer", "edfinder-find-warmup.service", "edfinder-galaxy-update.service",
    "edfinder-galaxy-update.timer", "edfinder-network-check.service", "edfinder-state-refresh.service",
    "edfinder-state-refresh.timer", "edfinder_deploy.py", "galaxy_update.py", "network_check.py", "pi_report.py",
    "report_in.py", "state_refresh.py", "cleanup-settings.sql", "eddn.yml"}


def test_every_file_in_deploy_has_a_place_and_a_new_one_says_that_it_is_new():
    class Settings:
        tools, units = Path("/opt/edfinder"), Path("/etc/systemd/system")

    for source, data in files_here().items():
        if update.MIGRATION.match(source) or source in update.OWN_STEP or source in update.NOT_LOOKED_AT:
            continue
        where = update.target_of(Settings, source)
        assert where, "deploy/update.py does not know where %s belongs on the Pi" % source
        assert (where[0].name in {*THERE_BEFORE, *update.ALSO_NEW}) != bool(update.NEW_FOR_THE_PI.search(data)), (
            "%s is not on the Pi yet. Without a line in it that says \"# New for the Pi: <date>.\", an update leaves it "
            "out" % source)
    assert update.target_of(Settings, "deploy/restore.py") == (Path("/opt/edfinder/restore.py"), 0o755)
    assert update.target_of(Settings, "deploy/edfinder-backup-full.timer")[1] == 0o644


def test_every_job_and_timer_it_looks_out_for_is_one_of_ours():
    units = {path.name for path in (ROOT / "deploy").glob("edfinder-*")}
    transient = {"edfinder-backup-test.service", "edfinder-restore-full.service"}
    assert set(update.JOBS) - transient <= units and set(update.TIMERS) <= units
    assert update.LISTENER_CHECK + ".timer" in units
    # Every job that takes long, and every script that runs all the time.
    for name in units:
        text = (ROOT / "deploy" / name).read_text()
        if name.endswith(".service") and re.search(r"^Type=simple", text, re.MULTILINE):
            assert update.LONG_RUNNING[name] in files_here(), name


def test_the_fingerprint_is_the_same_from_github_from_git_and_from_this_checkout(tmp_path):
    """The one in the owner's command is worked out in one place and tried in another."""
    if subprocess.run(["git", "-C", str(ROOT), "status", "--porcelain", "deploy", "sql"], capture_output=True, text=True).stdout:
        pytest.skip("this checkout has changes that are not committed")
    digests = {"api": "sha256:1", "web": "sha256:2", "eddn": "sha256:3"}
    commit = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
    packed = subprocess.run(["git", "-C", str(ROOT), "archive", "--format=tar.gz", "--prefix=x/", commit],
                            capture_output=True, check=True).stdout
    files, made = update.unpack(packed, commit)
    ours = update.unpack(archive(commit, files_here(), 7), commit)[0]
    assert files == ours == files_here() and made > 1_700_000_000
    text = update.describe(commit, files, digests)
    assert text.splitlines()[:3] == ["ed-finder release 1", "commit " + commit, "image api sha256:1"]
    assert "deploy/backup.py" in text and "sql/v3/migrations/001_v3_baseline.sql" in text and "README" not in text
    with pytest.raises(update.UpdateError, match="another commit"):
        update.unpack(packed, "b" * 40)


def test_an_archive_with_something_odd_in_it_is_refused():
    def packed(name: str, kind: bytes = tarfile.REGTYPE) -> bytes:
        out = io.BytesIO()
        with tarfile.open(fileobj=out, mode="w:gz") as made:
            item = tarfile.TarInfo(name)
            item.type, item.linkname = kind, "/etc/passwd"
            made.addfile(item, io.BytesIO())
        return out.getvalue()

    for odd in (packed("x/deploy/../../etc/passwd"), packed("x/deploy/backup.py", tarfile.SYMTYPE)):
        with pytest.raises(update.UpdateError, match="does not belong in it"):
            update.unpack(odd, "a" * 40)
    with pytest.raises(update.UpdateError, match="from before this script"):
        update.unpack(packed("x/deploy/backup.py"), "a" * 40)
    with pytest.raises(update.UpdateError, match="not a whole archive"):
        update.unpack(archive("a" * 40, files_here(), 7)[:-2000], "a" * 40)


def test_the_database_is_asked_about_every_migration_in_one_call(monkeypatch):
    """Each call starts a program in the database's container, and there are more migrations every week."""
    settings, calls = SimpleNamespace(db_container="a-database", db_user="a-user", db_name="a-name"), []

    def answers(text: str) -> None:
        monkeypatch.setattr(update, "run", lambda command, **_: calls.append(command) or (0, text, ""))

    answers("t\nf\nt")
    assert update.are_so(settings, ["one", "two", "three"]) == [True, False, True]
    (call,) = calls
    assert [part for part in call if part.startswith(("BEGIN", "SELECT", "ROLLBACK"))] == [
        "BEGIN READ ONLY", "SELECT (one)", "SELECT (two)", "SELECT (three)", "ROLLBACK"]
    assert update.are_so(settings, []) == [] and len(calls) == 1
    # An answer that is missing or is neither is never taken for another question's.
    with pytest.raises(update.UpdateError, match="3 answers to 2 questions"):
        update.are_so(settings, ["one", "two"])
    answers("t\n\nt")
    with pytest.raises(update.UpdateError, match="no yes or no to: two"):
        update.are_so(settings, ["one", "two", "three"])


def test_only_a_safe_address_is_asked():
    with pytest.raises(update.UpdateError, match="not a safe address"):
        update.fetch("http://example.invalid/x")


@pytest.mark.parametrize("one, unit, other, same", [
    ("4GB", "8kB", "524288", True), ("1GB", "kB", "1048576", True), ("15min", "s", "900", True), ("2000", "ms", "2000", True),
    ("0", "B", "-1", False), ("1.1", "", "1.1", True), ("lz4", "", "lz4", True), ("lz4", "", "off", False),
    ("200", "", "16", False), ("8GB", "MB", "1024", False)])
def test_a_database_setting_is_compared_by_what_it_means(one, unit, other, same):
    assert (update.amount(one, unit) == update.amount(other, unit)) is same


def test_what_only_the_owner_can_do_is_read():
    steps = {name: (title, done, words) for name, title, done, words in a_release().by_hand()}
    title, done, words = steps["keep-my-plans"]
    assert title == "Keep your colony plans on your account" and done.startswith("EXISTS (") and "press" in words
    assert "Done when" not in words


def test_the_real_systemd_understands_the_questions():
    if shutil.which("systemctl") is None or subprocess.run(
            ["systemctl", "is-system-running"], capture_output=True, text=True).stdout.strip() not in ("running", "degraded", "starting"):
        pytest.skip("no systemd runs here")
    listed = subprocess.run(["systemctl", "list-timers", "--no-legend", "--plain"], capture_output=True, text=True).stdout
    names = re.findall(r"(\S+\.timer)", listed)
    times = [when for when in map(update.next_time, names) if when]
    assert times and all(when > 1_700_000_000 for when in times), (names, times)
    assert update.next_time("edfinder-no-such.timer") is None and not update.running("edfinder-no-such.service")


def test_ci_gives_the_two_commands_for_every_build():
    text = (ROOT / ".github/workflows/images.yml").read_text()
    job = text[text.index("\n  pi-commands:"):]
    assert "needs: publish" in job and 'python3 deploy/update.py commands "$GITHUB_SHA"' in job


def a_listener_that_says(monkeypatch, answers, states=("running",)):
    """start_listener with a clock of its own. Each look takes two seconds, as on the
    Pi; the last answer and the last state stay."""
    clock = SimpleNamespace(now=0.0, looks=0)
    monkeypatch.setattr(update.time, "monotonic", lambda: clock.now)
    monkeypatch.setattr(update.time, "sleep", lambda seconds: setattr(clock, "now", clock.now + seconds))
    monkeypatch.setattr(update, "must", lambda *_, **__: "")
    monkeypatch.setattr(update, "inspect", lambda *_: states[min(clock.looks, len(states)) - 1])

    def says(_settings):
        clock.now, clock.looks = clock.now + 2, clock.looks + 1
        return answers[min(clock.looks, len(answers)) - 1]
    monkeypatch.setattr(update, "listener_says", says)
    settings = SimpleNamespace(tools=Path("/nowhere"), listener="a-listener", steady_seconds=45.0)
    return clock, lambda: update.start_listener(settings)


STARTING, WELL = (False, ""), (True, "ok")


@pytest.mark.parametrize("answers", [[WELL], [STARTING, WELL], [STARTING] * 6 + [WELL], [WELL, STARTING, STARTING, WELL]])
def test_a_listener_that_needs_a_while_to_start_is_well_in_the_end(monkeypatch, answers):
    """On 23 December 2026 the first look on the Pi came before it had started, and no
    number of good ones after that was enough."""
    clock, start = a_listener_that_says(monkeypatch, answers)
    assert start() == "ok"
    first_well = max((number for number, one in enumerate(answers) if one is STARTING), default=-1) + 1
    assert 45 <= clock.now - 5 * first_well < 60


@pytest.mark.parametrize("answers, states", [
    ([STARTING], ["running 1"]),
    ([WELL, WELL, WELL, STARTING] * 30, ["running 1"]),
    # It says that it is well, and is started afresh time and again.
    ([WELL], ["running %d" % (number // 4) for number in range(200)]),
])
def test_a_listener_that_does_not_stay_well_is_not_taken_for_well(monkeypatch, answers, states):
    clock, start = a_listener_that_says(monkeypatch, answers, states)
    with pytest.raises(update.UpdateError, match="was not well for 45 seconds in a row"):
        start()
    assert clock.now >= 180
