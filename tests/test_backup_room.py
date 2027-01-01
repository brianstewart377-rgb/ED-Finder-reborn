"""The small backup looks at the room on the backup drive before it begins
(deploy/backup.py, room_for_small).

Every night it writes out, whole, everything members have sent and everything the
listener has gathered, and it grows. The weekly full backup has always worked out
the room it needs; the small one did not look, so the first sign of a full drive
would have been a backup cut short on a night of the drive's own choosing. Now it
refuses to begin when less than twice the last one's size is free, says how much
there is and how much it wants, and writes and removes nothing. So the email comes
on a night when there would still have been room for one.

No database is needed here: the refusal comes before anything is asked of it, and
these tests fail if it is asked. That a small backup with room is made and read
back is in tests/test_backup.py, on a real database.
"""
from __future__ import annotations

from collections import namedtuple
import importlib.util
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("edfinder_backup_room", ROOT / "deploy" / "backup.py")
tool = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(tool)

Usage = namedtuple("Usage", "total used free")
OLDER, LAST = "edfinder-small-20261229T023000Z", "edfinder-small-20261230T023000Z"
LAST_BYTES = 3_000_000


@pytest.fixture
def drive(tmp_path, monkeypatch):
    """A backup drive with two small backups on it, and as much free room as a test says."""
    real_settings = tool.Settings

    class Drive:
        folder = tmp_path / "backups"
        free = 10 * LAST_BYTES
        asked: list[str] = []

        def settings(self):
            return real_settings(environ={"EDFINDER_BACKUP_DIR": str(self.folder), "EDFINDER_BACKUP_DATA_DIR": "",
                                          "EDFINDER_BACKUP_FSTAB": "", "EDFINDER_BACKUP_SECRETS_DIR": "",
                                          "EDFINDER_BACKUP_SETTINGS": ""}, conf={})

        def names(self) -> list[str]:
            return sorted(one.name for one in (self.folder / "small").iterdir())

    one = Drive()
    Drive.asked = []
    for name, size in ((OLDER, 1_000_000), (LAST, LAST_BYTES)):
        (one.folder / "small" / name).mkdir(parents=True)
        (one.folder / "small" / name / "users.dump").write_bytes(b"\0" * (size - 500_000))
        (one.folder / "small" / name / "sightings.dump").write_bytes(b"\0" * 500_000)
    monkeypatch.setattr(tool.shutil, "disk_usage", lambda folder: Usage(10**12, 10**12 - one.free, one.free))

    def the_database_is_asked(*args, **more):
        Drive.asked.append("asked")
        raise tool.BackupError("the test has no database")
    for name in ("dump", "query", "tables_in"):
        monkeypatch.setattr(tool, name, the_database_is_asked)
    return one



def test_with_too_little_room_it_stops_before_anything_is_written_and_says_how_much(drive, capsys):
    drive.free = 2 * LAST_BYTES - 1
    with pytest.raises(tool.BackupError) as refused:
        tool.small(drive.settings())
    assert str(refused.value) == (
        "not enough room on the backup drive for a small backup: 6.0 MB free, about 6.0 MB needed (the last one "
        "was 3.0 MB, and room for 2 of that size is asked for, since it grows). 2 small backups are kept in "
        "%s, 4.0 MB in all. To see what is on the drive: sudo python3 %s status. "
        "Nothing was written, and nothing was removed" % (drive.folder / "small", ROOT / "deploy" / "backup.py"))
    assert drive.asked == [], "the database was not asked for anything"
    assert drive.names() == [OLDER, LAST], "nothing was begun and nothing removed"
    assert "Backing up" not in capsys.readouterr().out


def test_with_just_enough_room_it_goes_on_to_the_database(drive):
    drive.free = 2 * LAST_BYTES
    with pytest.raises(tool.BackupError, match="the test has no database"):
        tool.small(drive.settings())
    assert drive.asked == ["asked"]
    assert drive.names() == [OLDER, LAST], "what it had begun is cleared away"


def test_it_goes_by_the_newest_backup_and_not_by_one_left_unfinished(drive):
    # A night that was cut off left its folder; it is cleared away first and counts for nothing.
    unfinished = drive.folder / "small" / ("edfinder-small-20261231T023000Z" + tool.PARTIAL)
    unfinished.mkdir()
    (unfinished / "users.dump").write_bytes(b"\0" * 50_000_000)
    drive.free = 2 * LAST_BYTES
    assert tool.room_for_small(drive.settings()) is None
    drive.free = 2 * LAST_BYTES - 1
    assert "the last one was 3.0 MB" in tool.room_for_small(drive.settings())


def test_the_first_small_backup_of_a_drive_has_nothing_to_go_by(tmp_path, drive):
    drive.folder = tmp_path / "a-new-drive"
    drive.free = 0
    assert tool.room_for_small(drive.settings()) is None
    (drive.folder / "small").mkdir(parents=True)
    assert tool.room_for_small(drive.settings()) is None


def test_the_command_fails_with_the_sentence_so_that_the_job_reports_it(drive, capsys, monkeypatch):
    drive.free = LAST_BYTES
    monkeypatch.setattr(tool, "Settings", drive.settings)
    assert tool.main(["small"]) == 1
    said = capsys.readouterr().out.splitlines()
    assert len(said) == 1 and said[0].startswith("FAILED: not enough room on the backup drive for a small backup: "
                                                 "3.0 MB free, about 6.0 MB needed")
    assert said[0].endswith("Nothing was written, and nothing was removed.")


def test_status_says_so_before_the_night_does(drive, capsys, monkeypatch):
    monkeypatch.setattr(tool, "Settings", drive.settings)
    assert tool.main(["status"]) == 0
    assert "PROBLEM" not in capsys.readouterr().out
    drive.free = LAST_BYTES
    assert tool.main(["status"]) == 1
    said = capsys.readouterr().out
    assert "  Free on that drive: 3.0 MB.\nPROBLEM: not enough room on the backup drive for a small backup: " in said
    assert "Nothing was written" not in said, "status writes nothing, so it does not say so"
    assert drive.names() == [OLDER, LAST] and drive.asked == []
