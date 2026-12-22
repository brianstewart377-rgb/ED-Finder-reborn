"""PROOF, first commit only: what the review of 22 December said about the
backups, tried for the first time. Each of these fails on the code as it is."""
from __future__ import annotations

import subprocess

import pytest

from tests.helpers import member_rows
from tests.helpers.new_pi import NewPi, readme_commands
from tests.test_backup import CONTAINER, Kit, _REASON, row_counts, tool, unit
from tests.test_galaxy_scores import galaxy, template  # noqa: F401

pytestmark = pytest.mark.skipif(bool(_REASON) or not CONTAINER, reason=_REASON or "needs Docker")


@pytest.fixture(scope="module")
def pi(tmp_path_factory):
    image = subprocess.run(["docker", "inspect", "--format", "{{.Config.Image}}", CONTAINER],
                           capture_output=True, text=True, check=True).stdout.strip()
    made = NewPi(tmp_path_factory.mktemp("pi"), image)
    yield made
    made.remove()


@pytest.fixture
def kit(galaxy, tmp_path, monkeypatch):  # noqa: F811
    member_rows.fill(galaxy.conninfo)
    return Kit(galaxy, tmp_path, monkeypatch)


def as_written(pi, kit, holding: str) -> None:
    for block in readme_commands("## Backups", holding=holding):
        for command in block.splitlines():
            command = command.replace("/var/backups/edfinder", str(kit.directory))
            for kind, suffix in (("small", ""), ("full", ".dump")):
                names = [name for name in kit.names(kind) if name.endswith(suffix) and not name.endswith(".json")]
                if names:
                    command = command.replace("edfinder-%s-<date>%s" % (kind, suffix), names[-1])
            done = pi.run(command, kit.directory)
            assert done.returncode == 0, "%s\n%s" % (command, done.stderr[-1500:])


def test_1_the_small_backup_comes_back_as_the_readme_says(pi, kit, capsys):
    code, said = kit.run("small", capsys)
    assert code == 0, said
    pi.empty()
    pi.migrate()
    pi.sql("DELETE FROM v3_identity.role")
    as_written(pi, kit, "users.dump")
    live = {name: rows for name, rows in row_counts(kit.galaxy.conninfo).items() if name.startswith(("v3_identity", "v3_private"))}
    assert {name: pi.counts()[name] for name in live} == live


def test_1b_and_its_rows_would_be_refused_in_the_right_order_too(pi, kit, capsys):
    """With the accounts and commanders put in first, the journals are still
    refused: they point at records the backup leaves out."""
    assert kit.run("small", capsys)[0] == 0
    (name,) = kit.names("small")
    pi.empty()
    pi.migrate()
    pi.sql("DELETE FROM v3_identity.role")
    dump = kit.directory / "small" / name / "users.dump"
    for table in ("account", "commander", "account_commander_access", "private_import"):
        with open(dump, "rb") as handle:
            done = subprocess.run([pi.real, "exec", "-i", pi.name, "pg_restore", "-U", "edfinder_v3", "-d",
                                   "edfinder_v3_phase4c_full_20260827_r5", "--data-only", "--exit-on-error", "-t", table],
                                  stdin=handle, capture_output=True, text=True)
        assert done.returncode == 0, table + ": " + done.stderr[-800:]


def test_2_a_full_backup_comes_back_on_a_new_pi_as_the_readme_says(pi, kit, capsys):
    code, said = kit.run("full", capsys)
    assert code == 0, said
    pi.empty()
    as_written(pi, kit, "edfinder-full-<date>.dump")
    assert pi.counts("edfinder_restored") == row_counts(kit.galaxy.conninfo)


@pytest.mark.parametrize("how", ["cut short", "one byte changed"])
def test_3_a_damaged_backup_is_not_taken_for_a_whole_one(kit, capsys, monkeypatch, how):
    dump = tool.dump

    def damaged(settings, target, *more, **also):
        dump(settings, target, *more, **also)
        data = bytearray(target.read_bytes())
        if how == "cut short":
            data = data[:len(data) * 7 // 10]
        else:
            data[len(data) * 7 // 10] ^= 0xFF
        target.write_bytes(data)

    monkeypatch.setattr(tool, "dump", damaged)
    code, said = kit.run("full", capsys)
    assert code == 1, said


def test_4_a_full_backup_that_was_cut_off_is_tried_again_the_next_day():
    days = [when for name in ("edfinder-backup-full.timer", "edfinder-backup-again.timer")
            for when in unit(name)["OnCalendar"]]
    assert any(not when.startswith("Sun ") for when in days), days


def test_every_migration_can_be_applied_to_an_empty_database(pi):
    pi.empty()
    pi.migrate()
    assert len(pi.counts()) > 100
