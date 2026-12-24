"""The Pi's updater (deploy/update.py), run against a database, a site and a listener
that are really there (tests/helpers/a_pi.py says what is real and what stands in).

What must hold: a look changes nothing and says everything; "go" does all of it in the
one right order; and nothing is touched when the fingerprint is not the build's, when a nightly
job runs or is near, or when there is no young full backup. What happens when it stops
half way is in tests/test_update_stops_docker.py and tests/test_update_cut_off_docker.py.

Needs Docker and RATINGS_V4_VALIDATION_DATABASE_URL. Skipped without them, unless
REQUIRE_DOCKER_TESTS=1 is set (CI sets it).
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
import time

import pytest

from tests.helpers.a_pi import NEW, OLD, SAME, APi, Store, archive, update
from tests.helpers.new_pi import CONTAINER as DATABASE_CONTAINER
from tests.helpers.new_pi import NewPi
from tests.test_backup import CONTAINER, REQUIRED, _REASON

if REQUIRED and not CONTAINER:
    raise RuntimeError("Docker tests are required but cannot run: the test database is in no container")
pytestmark = pytest.mark.skipif(bool(_REASON) or not CONTAINER, reason=_REASON or "the test database is in no container")


@pytest.fixture(scope="module")
def database(tmp_path_factory):
    image = subprocess.run(["docker", "inspect", "--format", "{{.Config.Image}}", CONTAINER],
                           capture_output=True, text=True, check=True).stdout.strip()
    made = NewPi(tmp_path_factory.mktemp("database"), image)
    yield made
    made.remove()


@pytest.fixture(scope="module")
def store(tmp_path_factory):
    made = Store(tmp_path_factory.mktemp("store"))
    yield made
    made.close()


@pytest.fixture
def pi(tmp_path, database, store):
    made = APi(tmp_path, database, store)
    yield made
    made.remove()


def missing(pi) -> list[str]:
    """The numbers of the migrations that are not in the database."""
    known = update.migrations_of(update.Release(NEW, "", pi.release_files(), {}, 0))
    there = pi.database.sql("".join("SELECT (%s);\n" % one.seen_by for one in known)).splitlines()
    return [one.number for one, answer in zip(known, there, strict=True) if answer != "t"]


def everything_is_there(pi, commit: str = NEW, fingerprint: str = "") -> None:
    assert missing(pi) == []
    for source, data in pi.release_files().items():
        where = update.target_of(pi, source)
        if where and where[0].name != "pi_report.py":
            assert where[0].read_bytes() == data, source
    assert (pi.tools / "backup.py").stat().st_mode & 0o777 == 0o755
    assert (pi.units / "edfinder-backup-again.timer").stat().st_mode & 0o777 == 0o644
    assert pi.serving() == commit and pi.listener_build() is not None
    asked = pi.calls()
    assert "enable --now edfinder-backup-again.timer" in asked
    assert "daemon-reload" in asked[:asked.index("enable --now edfinder-backup-again.timer")]
    assert not any(any(json.loads(line).values()) for line in [(pi.own / "pending.json").read_text()])
    if fingerprint:
        done = pi.script("look", commit, fingerprint)
        assert "Nothing is new. This machine has all of this build." in done.stdout, done.stdout


def in_order(said: str, *words: str) -> None:
    places = [said.find(word) for word in words]
    assert -1 not in places and places == sorted(places), list(zip(words, places, strict=True))


# -- all goes well -----------------------------------------------------------------


def test_a_look_says_all_that_is_new_and_changes_nothing_and_go_does_it(pi):
    fingerprint = pi.publish(NEW)
    before = pi.everything()
    looked = pi.script("look", NEW, fingerprint)
    assert looked.returncode == 0, looked.stdout
    assert pi.everything() == before
    in_order(looked.stdout, "Build %s, made on" % NEW[:8], "1. Fetch the images", "2. A fresh small backup",
             "3. Migration 046: where each of a member's own fleet carriers is, and a member's named trips",
             "4. Migration 047:", "5. Migration 048:", "6. Migration 049:", "Migration 052:",
             "The listener (it runs build %s)" % OLD[:8],
             "The site (it runs build %s), with a new edfinder_deploy.py" % OLD[:8], "Scripts and units: ",
             "Switch on, or start afresh: edfinder-backup-again.timer, edfinder-find-warmup.timer, edfinder-eddn-check.timer, "
             "edfinder-network-check.service",
             "Migrations that are there already: 040, 041, 042, 043, 044, 045.",
             "Not on this machine and not marked as new, so left alone: pi_report.py.", "Only you can do these:",
             "Keep your colony plans on your account", "Nothing was changed.", "Ready.")
    for name in ("backup.py,", "update.py", "restore.py (new)", "edfinder-backup-again.timer (new)", "edfinder-backup-full.service"):
        assert name in looked.stdout, name
    assert "postgres.yml" not in looked.stdout and "setting" not in looked.stdout, "only a comment in it is different"
    assert looked.stdout.splitlines()[-1] == "sudo python3 /opt/edfinder/update.py go %s %s" % (NEW, fingerprint)

    went = pi.script("go", NEW, fingerprint)
    assert went.returncode == 0, went.stdout
    in_order(went.stdout, "Started in the background.", "Update to build %s" % NEW[:8],
             "This script is another one in this build. That one goes on.", "Fetching the API image", "Migration 046", "Migration 052",
             "The listener", "It is well: ok, program two", "The site", "passed: page, health", "Scripts and units",
             "edfinder-backup-again.timer is on.", "Only you can do these:",
             "DONE. Everything of build %s is on this machine, and the site runs it." % NEW[:8])
    everything_is_there(pi, NEW, fingerprint)
    assert pi.listener_build() == NEW
    assert len(list((pi.backups / "small").iterdir())) == 1
    assert set(pi.calls()) == {
        "start edfinder-backup-small.service", "daemon-reload", "enable --now edfinder-backup-again.timer",
        "enable --now edfinder-find-warmup.timer",
        "try-restart edfinder-eddn-check.timer", "try-restart edfinder-network-check.service"}
    assert (pi.own / "before" / NEW[:8] / "backup.py").read_bytes().endswith(b"# an older one\n")
    # Its database container and the tunnel's file were left as they were.
    after = pi.everything()
    assert after["containers"][pi.database.name] == before["containers"][pi.database.name]

    # Once more: nothing moves.
    again = pi.script("go", NEW, fingerprint)
    assert again.returncode == 0 and "Nothing is new. This machine has all of this build." in again.stdout
    assert pi.everything() == after
    # A site that answers with the build, but was cut off before the deploy tool's
    # last checks had passed, is not taken for done.
    record = pi.folder / "deploys" / "state.json"
    held = json.loads(record.read_text())
    held["current"]["sha"] = OLD
    record.write_text(json.dumps(held))
    assert "2. The site (it runs build %s)" % NEW[:8] in pi.script("look", NEW, fingerprint).stdout


def test_a_listener_that_is_the_same_program_is_left_running(pi):
    assert pi.script("go", NEW, pi.publish(NEW)).returncode == 0
    listener = pi.everything()["containers"][pi.listener]
    fingerprint = pi.publish(SAME)
    went = pi.script("go", SAME, fingerprint)
    assert went.returncode == 0, went.stdout
    assert "It is the same program under another number. Left running." in went.stdout
    assert pi.everything()["containers"][pi.listener] == listener
    everything_is_there(pi, SAME, fingerprint)


def test_a_listener_that_was_stopped_is_left_alone(pi):
    subprocess.run(["docker", "stop", pi.listener], check=True, capture_output=True)
    went = pi.script("go", NEW, pi.publish(NEW))
    assert went.returncode == 0 and "The listener (" not in went.stdout
    looked = pi.script("look", NEW, pi.publish(NEW)).stdout
    assert "The listener is not running here (it is exited), so it is left alone." in looked


def test_the_window_can_be_closed(pi):
    fingerprint = pi.publish(NEW)
    assert pi.cut_off(4, 0.5, "go", NEW, fingerprint) is not None  # the window, not the update
    said = pi.script("result").stdout
    assert "Still going. Look again in a few minutes." in said
    # Asked for once more meanwhile, it shows the one that runs.
    assert "An update is running already." in pi.script("go", NEW, fingerprint).stdout
    done = pi.script("result")
    assert done.returncode == 0 and "DONE. Everything of build" in done.stdout
    everything_is_there(pi, NEW, fingerprint)


# -- not now, or not this -------------------------------------------------------------------


def test_it_does_not_start_at_a_bad_time_or_with_another_build(pi):
    fingerprint = pi.publish(NEW)
    before = pi.everything()

    def less_backups(everything: dict) -> dict:
        return {**everything, "files": {name: data for name, data in everything["files"].items()
                                        if not name.startswith(str(pi.backups))}}

    def refused(words: str, *arguments: str) -> None:
        for command in ("look", "go"):
            said = pi.script(command, *(arguments or (NEW, fingerprint)), *(["--here"] if command == "go" else [])).stdout
            assert words in said, said
            assert command == "look" or "STOPPED" in said and "DONE" not in said

    wrong = fingerprint[:-1] + ("0" if fingerprint[-1] != "0" else "1")
    refused("the fingerprint is not that of this build", NEW, wrong)
    refused("the command is not whole", NEW[:-1], fingerprint)
    refused("the command is not whole", NEW, fingerprint + "a")
    refused("GitHub has no commit", "9" * 40, fingerprint)
    pi.systemd_says(running=("edfinder-galaxy-update.service",))
    refused("edfinder-galaxy-update.service is running now. Wait until it has finished")
    pi.systemd_says(next_={"edfinder-state-refresh.timer": time.time() + 30 * 60, "edfinder-backup-full.timer": time.time() + 9e4})
    refused("edfinder-state-refresh.timer starts its job at ")
    pi.systemd_says(next_={"edfinder-state-refresh.timer": time.time() + 60 * 60})
    pi.a_full_backup(days=9)
    refused("the newest full backup is 9 days old. Make a full backup first")
    (path,) = (pi.backups / "full").iterdir()
    path.unlink()
    refused("there is no full backup in ")
    assert pi.script("check").returncode == 1
    pi.a_full_backup(days=2)
    refused("the fingerprint is not that of this build", NEW, wrong)  # also once the right one is here
    assert less_backups(pi.everything()) == less_backups(before)
    checked = pi.script("check")
    assert checked.returncode == 0 and "READY. Nothing was changed." in checked.stdout, checked.stdout


def test_an_older_build_is_only_put_back_when_told_to(pi):
    assert pi.script("go", NEW, pi.publish(NEW)).returncode == 0
    fingerprint = pi.publish(OLD)
    went = pi.script("go", OLD, fingerprint)
    assert went.returncode == 1 and "this build is older than the one that is here (%s)" % NEW[:8] in went.stdout
    assert pi.serving() == NEW
    went = pi.script("go", OLD, fingerprint, "--older")
    assert went.returncode == 0, went.stdout
    assert pi.serving() == OLD


def test_a_build_with_no_images_yet_is_said(pi, store):
    commit = "8" * 40
    store.archives[commit] = archive(commit, pi.release_files(), 1_766_400_000)
    said = pi.script("look", commit, "0" * 64).stdout
    assert "there is no finished build of 88888888 yet" in said


# -- what is a step of its own ------------------------------------------------------------------


def test_a_database_setting_is_said_with_its_command_and_never_made(pi):
    text = (pi.tools / "postgres.yml").read_text()
    without = re.sub(r"      - -c\n      - log_parameter_max_length=0\n", "", text)
    assert without != text
    (pi.tools / "postgres.yml").write_text(without.replace("shm_size: 1gb", "shm_size: 64mb"))
    fingerprint = pi.publish(NEW)
    looked = pi.script("look", NEW, fingerprint).stdout
    in_order(looked, "Not part of an update, each a step of its own:", "log_parameter_max_length should be 0 and is -1")
    (command,) = [line for line in looked.splitlines() if line.startswith("docker exec") and "log_parameter" in line]
    assert "The database's start-up file has changed in something else than a setting." in looked
    assert "The database's setting shared_buffers should be" in looked and "needs a restart of the database" in looked
    done = subprocess.run(["bash", "-c", command], env=pi.environ, capture_output=True, text=True)
    assert done.stdout.splitlines() == ["ALTER SYSTEM", "t"], done.stderr
    time.sleep(1)
    assert "log_parameter_max_length" not in pi.script("look", NEW, fingerprint).stdout
    pi.database.sql("ALTER SYSTEM RESET log_parameter_max_length")
    pi.database.sql("SELECT pg_reload_conf()")
    assert DATABASE_CONTAINER in command


def test_the_clean_up_settings_are_made_again_when_they_change(pi):
    text = b"BEGIN;\nALTER TABLE v3_private.system_note SET (autovacuum_vacuum_threshold = 123);\nCOMMIT;\n"
    fingerprint = pi.publish(NEW, {update.CLEANUP: text})
    went = pi.script("go", NEW, fingerprint)
    assert went.returncode == 0, went.stdout
    in_order(went.stdout, "Migration 052", "The clean-up settings of the big tables", "The listener")
    assert pi.database.sql("SELECT reloptions FROM pg_class WHERE oid = 'v3_private.system_note'::regclass") == (
        "{autovacuum_vacuum_threshold=123}")
    assert (pi.tools / "cleanup-settings.sql").read_bytes() == text


def test_the_two_commands_are_the_ones_the_pi_takes(pi):
    fingerprint = pi.publish(NEW)
    said = subprocess.run([sys.executable, str(pi.tools / "update.py"), "commands", NEW], env=pi.environ,
                          capture_output=True, text=True).stdout.splitlines()
    assert said[1] == "sudo python3 /opt/edfinder/update.py look %s %s" % (NEW, fingerprint)
    assert said[3] == "sudo python3 /opt/edfinder/update.py go %s %s" % (NEW, fingerprint)
