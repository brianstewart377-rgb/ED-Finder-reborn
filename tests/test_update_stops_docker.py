"""The Pi's updater, stopped half way: by a step that fails, or cut off at any moment as
by a power cut. The one before it goes on running, and the same command, given again,
carries on to the end (tests/test_update_docker.py has the rest).

Nothing is written down about how far it came, so there is no such note to be wrong.
On 23 December 2026 the first version of the last test here found a listener that was
gone for good: Compose, killed while it replaced a container, leaves the old one under
another name and takes it for the new one the next time.
"""
from __future__ import annotations

import json
import random
import subprocess

import pytest

from tests.helpers.a_pi import BAD, NEW, OLD, SAME, SICK
from tests.helpers.new_pi import DATABASE, USER
from tests.test_update_docker import (  # noqa: F401
    database, everything_is_there, in_order, missing, pi, pytestmark, store)

# ruff: noqa: F811  (a fixture's name is an argument's name)
BROKEN = "sql/v3/migrations/099_v3_broken.sql"


def test_a_migration_the_database_refuses_stops_it_with_nothing_else_touched(pi):
    text = (b"-- 099: one that cannot work.\n--\n-- Seen by:\n--   to_regclass('v3_private.never') IS NOT NULL\n"
            b"BEGIN;\nCREATE TABLE v3_private.never (id int);\nSELECT 1 / 0;\nCOMMIT;\n")
    steps = 2 + len(missing(pi))  # the images and the small backup come before the migrations
    went = pi.script("go", NEW, pi.publish(NEW, {BROKEN: text}))
    assert went.returncode == 1
    in_order(went.stdout, "STOPPED at step %d of %d: Migration 099: one that cannot work" % (steps + 1, steps + 5),
             "Why: the database refused it, and nothing of it is there: ", "division by zero",
             "Done before that: Fetch the images; A fresh small backup; Migration 046", "Not done: Migration 099",
             "The site answers, and runs build %s." % OLD[:8], "Send me everything", "sudo python3 /opt/edfinder/update.py go")
    assert pi.database.sql("SELECT to_regclass('v3_private.never') IS NULL") == "t"
    assert pi.serving() == OLD and pi.listener_build() == OLD and missing(pi) == []
    assert (pi.tools / "backup.py").read_bytes().endswith(b"# an older one\n")
    # Put right in the next build: it goes on from there.
    fingerprint = pi.publish(SAME)
    assert pi.script("go", SAME, fingerprint).returncode == 0
    everything_is_there(pi, SAME, fingerprint)


def test_a_listener_that_is_not_well_is_put_back(pi):
    steps = 2 + len(missing(pi))
    went = pi.script("go", SICK, pi.publish(SICK))
    assert went.returncode == 1
    in_order(went.stdout, "Putting the old one back ...", "STOPPED at step %d of %d: The listener" % (steps + 1, steps + 4),
             "Why: the new listener was not well. The old one is back and well.")
    assert pi.listener_build() == OLD and pi.serving() == OLD
    assert json.loads((pi.own / "pending.json").read_text())["listener"] == []


def test_a_site_that_is_not_well_never_goes_live_and_the_night_keeps_its_scripts(pi):
    steps = 2 + len(missing(pi))
    went = pi.script("go", BAD, pi.publish(BAD))
    assert went.returncode == 1
    in_order(went.stdout, "the test start failed", "STOPPED at step %d of %d: The site" % (steps + 2, steps + 4),
             "Not done: The site",
             "Scripts and units", "The site answers, and runs build %s." % OLD[:8])
    assert pi.serving() == OLD
    assert (pi.tools / "backup.py").read_bytes().endswith(b"# an older one\n")
    assert not any(line.startswith(("enable", "try-restart")) for line in pi.calls())


def test_a_small_backup_that_fails_stops_it_before_the_database_is_changed(pi):
    pi.systemd_says(backup_fails=True)
    before = missing(pi)
    went = pi.script("go", NEW, pi.publish(NEW))
    assert went.returncode == 1 and "the small backup did not come to its end, so the database is not changed" in went.stdout
    assert missing(pi) == before != []


def test_a_migration_that_does_not_make_what_it_says_stops_it(pi):
    text = b"-- 099: one that does nothing.\n--\n-- Seen by:\n--   to_regclass('v3_private.never') IS NOT NULL\nBEGIN;\nCOMMIT;\n"
    went = pi.script("go", NEW, pi.publish(NEW, {BROKEN: text}))
    assert went.returncode == 1 and pi.serving() == OLD
    assert "Why: it ran without an error, and what it makes is not to be seen in the database." in went.stdout


@pytest.mark.parametrize("what", ["daemon-reload", "enable"])
def test_a_timer_that_is_in_place_and_not_on_yet_is_not_forgotten(pi, what):
    """A look at the files cannot tell that systemd has not read them, or that a new
    timer waits to be switched on. So that is written down before they are put there."""
    pi.systemd_says(fails=(what,))
    fingerprint = pi.publish(NEW)
    went = pi.script("go", NEW, fingerprint)
    assert went.returncode == 1 and "made to fail by the test" in went.stdout
    assert (pi.units / "edfinder-backup-again.timer").is_file()
    pi.systemd_says()
    went = pi.script("go", NEW, fingerprint)
    assert went.returncode == 0, went.stdout
    everything_is_there(pi, NEW, fingerprint)
    assert pi.calls()[-1] == "try-restart edfinder-network-check.service" or pi.calls()[-1].startswith("try-restart")


def test_a_script_this_python_cannot_read_stops_it_before_anything(pi):
    before = pi.everything()
    went = pi.script("go", NEW, pi.publish(NEW, {"deploy/state_refresh.py": b"def ("}))
    assert went.returncode == 1 and "deploy/state_refresh.py cannot be read by this machine's Python" in went.stdout
    assert "STOPPED before anything was changed." in went.stdout
    assert pi.everything() == before


def test_a_table_in_use_is_waited_for(pi):
    """In use until the update has said so, however soon or late it comes to that table."""
    fingerprint, said = pi.publish(NEW), []
    with subprocess.Popen([pi.database.real, "exec", "-i", pi.database.name, "psql", "-X", "-q", "-U", USER, "-d", DATABASE],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as busy:
        busy.stdin.write("BEGIN;\nLOCK TABLE v3_identity.oauth_login_state;\n\\echo in use\n")
        busy.stdin.flush()
        assert busy.stdout.readline() == "in use\n"
        with pi.started("go", NEW, fingerprint) as going:
            for line in going.stdout:
                said.append(line)
                if "A table it needs is in use" in line and not busy.stdin.closed:
                    busy.stdin.close()  # which ends it, and lets go of the table
    assert going.returncode == 0, "".join(said)
    in_order("".join(said), "Migration 049", "A table it needs is in use. Trying again in 20 seconds", "Migration 052", "DONE.")


@pytest.mark.parametrize("seed", [1, 2])
def test_cut_off_at_any_moment_the_same_command_carries_on_to_the_end(pi, seed):
    """Killed with all it had started, a line further each time. The longest step takes
    about three seconds here, and it is killed up to half of that after it was named."""
    moments, fingerprint, cuts = random.Random(seed), pi.publish(NEW), []
    for lines in range(1, 80):
        said = pi.cut_off(lines, moments.random() * 1.5, "go", NEW, fingerprint, "--here")
        if said is None:
            break
        result = pi.script("result")
        # Killed after its last word, before it had quite closed: it had done it all.
        if result.returncode == 0 and "\nDONE. " in result.stdout:
            break
        cuts.append(said.splitlines()[-1])
        # Where it was cut off is said, with the command to carry on.
        assert result.returncode == 1 and result.stdout.rstrip().endswith("go %s %s" % (NEW, fingerprint)), result.stdout
        assert "It was cut off before its end" in result.stdout
    print("cut off at:", *cuts, sep="\n  ")
    assert len(cuts) >= 5, cuts
    everything_is_there(pi, NEW, fingerprint)
