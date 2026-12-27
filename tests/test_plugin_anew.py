"""A journal that the game begins anew in the middle of a session, under the same name and without
a line that says whose it is (the plugin's edfinder_follow.py, _journal.py and _missed.py). And the
order of journal files, of which those from before March 2022 have names that sort after the rest.

What must hold: what is written after it is sent, as the same commander and with where they were
docked, though the file is shorter than what was taken of it; what still waited from before goes
too; where nobody can be named that is said, once; and an old file in the folder does not end the
sending of what was flown while EDMC was closed.

That the game does this was described by another player in December 2026, with no commander's line
in the new file; no such file of our own is at hand. The lines are the real journal's of
tests/fixtures/journal.
"""
from __future__ import annotations

import json
import os

import pytest

from tests.test_edmc_plugin import MY_FID, OTHER_FID, Clock, Site, docked_at, loaded, plugin, sender, sent_lines, write
from tests.test_plugin_missed import ALL, DAY, FLOWN, JOURNAL, TICKED, Pc, on

ROWS = JOURNAL.split(b"\r\n")
HEAD, WHO, REST = ROWS[0], ROWS[1], [row for row in ROWS[2:] if row]
HALF = len(REST) // 2


def lines(*rows: bytes) -> bytes:
    return b"".join(row + b"\r\n" for row in rows)


@pytest.fixture
def pc(tmp_path) -> Pc:
    one = Pc(tmp_path)
    one.start(0.8)
    one.path = tmp_path / ("Journal.%sT190000.01.log" % FLOWN)
    return one


def goes_on(pc, data: bytes, how: str = "ab") -> list[dict]:
    """The game writes this; what went for it."""
    before = len(pc.went())
    with pc.path.open(how) as file:
        file.write(data)
    os.utime(pc.path, (pc.now, pc.now))
    pc.follower.look()
    for _ in range(20):
        pc.sender.one_round()
        pc.clock.now += plugin.EXPLORE_EVERY_SECONDS
    return pc.went()[before:]


def of(*rows: bytes) -> int:
    return len(plugin.ExplorationFile("x").read_all(lines(HEAD, WHO, *rows)))


@pytest.mark.parametrize("names", [False, True], ids=["names nobody", "names the commander"])
def test_what_is_written_after_it_is_sent_as_the_same_commander(pc, names):
    assert len(goes_on(pc, lines(HEAD, WHO, *REST[:HALF]))) == of(*REST[:HALF])
    went = goes_on(pc, lines(HEAD, *([WHO] if names else []), REST[HALF]), "wb")
    for row in REST[HALF + 1:]:
        went += goes_on(pc, lines(row))
    assert len(went) == of(*REST[HALF:]) and {body["fid"] for _, body, _ in pc.site.posted} == {"F1000001"}
    assert any(text.startswith("The game began its journal anew at ") for text in pc.told) and not pc.unread.text()
    # Their places are those in the new file, and how far it was taken is of that one: nothing is sent again.
    assert min(one["source_offset"] for one in went) < 300
    size = pc.path.stat().st_size
    assert json.loads(pc.config.get_str(plugin.TAKEN_SETTING))["files"][pc.path.name]["to"] <= size
    assert pc.start(4) == [] and pc.start(5) == []


def test_what_still_waited_from_before_goes_and_does_not_count_for_the_new_file(pc):
    with pc.path.open("wb") as file:
        file.write(lines(HEAD, WHO, *REST[:HALF]))
    os.utime(pc.path, (pc.now, pc.now))
    pc.follower.look()
    waiting = len(pc.sender.explored)
    assert waiting == of(*REST[:HALF])
    went = goes_on(pc, lines(HEAD, REST[HALF]), "wb")
    assert len(went) == waiting + of(REST[HALF])
    # Else these, whose places in the file come before what was taken of the other, would be left out.
    assert len(goes_on(pc, lines(*REST[HALF + 1:]))) == of(*REST[HALF + 1:])


def test_builds_go_on_with_where_they_were_docked_and_a_new_commander_is_a_new_one(tmp_path):
    sent, path = sent_lines(), tmp_path / "Journal.2025-04-11T070000.01.log"
    write(path, loaded(MY_FID), docked_at(sent[3]["MarketID"]), sent[0])
    out, told = sender(Site())
    follower = plugin.Follower(lambda: tmp_path, out, clock=Clock(path.stat().st_mtime))
    assert follower.look() == 3
    path.unlink()
    write(path, {"event": "Fileheader", "timestamp": "2025-04-11T07:30:00Z"}, sent[1])
    assert follower.look() == 1
    assert [(fid, event["event"], docked["MarketID"]) for _, fid, event, docked in list(out.items)[-1:]] == [
        (MY_FID, sent[1]["event"], sent[3]["MarketID"])]
    path.unlink()
    write(path, loaded(OTHER_FID))
    assert follower.look() == 1 and out.items[-1][1] == OTHER_FID
    write(path, sent[2])
    assert follower.look() == 1 and out.items[-1][1] == OTHER_FID


def test_an_exploration_file_takes_another_commander_only_before_its_first_line():
    first, second = plugin.ExplorationFile("x"), plugin.ExplorationFile("x")
    first.read(lines(HEAD, WHO))
    second.carry_on(first)
    other = WHO.replace(b"F1000001", b"F1000002")
    second.read(lines(HEAD, other))
    assert second.fid == "F1000002" and not second.unclear and first.replaced
    third = plugin.ExplorationFile("x")
    third.carry_on(first)
    third.read(lines(HEAD, REST[0], other))
    assert third.unclear


def test_a_file_that_names_nobody_says_so_once_until_it_does(tmp_path, pc):
    pc.path.write_bytes(lines(HEAD))
    pc.follower.look()
    assert not pc.unread.text()
    assert goes_on(pc, lines(REST[0])) == [] and "does not say which commander is playing" in pc.unread.text()
    pc.unread.read()
    goes_on(pc, lines(REST[1]))
    assert not pc.unread.text() and pc.told.count("Not sending: the journal names no commander") == 1
    goes_on(pc, lines(REST[2], REST[3]))
    # Said again to who has not pressed OK, and gone by itself once somebody is named.
    pc.unread.say("nobody", "x")
    assert goes_on(pc, lines(WHO, REST[4]))
    assert not pc.unread.text() and "Sending again: the journal names the commander" in pc.told


@pytest.mark.parametrize("edmc_was_closed", [False, True])
def test_the_next_journal_that_names_somebody_ends_it_too(tmp_path, pc, edmc_was_closed):
    """The game is closed and started again: a new file, which says whose it is from its first lines."""
    pc.path.write_bytes(lines(HEAD, REST[0]))
    pc.follower.look()
    assert "does not say which commander is playing" in pc.unread.text()
    if edmc_was_closed:
        pc.start(0.8)
        pc.unread.say("nobody", "x")
        pc.path.unlink()
    told = pc.told.count("Sending again: the journal names the commander")
    pc.path = tmp_path / pc.path.name.replace("190000", "210000")
    assert goes_on(pc, lines(HEAD, WHO, *REST[:4]))
    assert not pc.unread.text()
    # What nobody was told since EDMC was started is not said to be over.
    assert pc.told.count("Sending again: the journal names the commander") == told + (not edmc_was_closed)
    # A file that named somebody long ago says nothing of one that names nobody now.
    pc.unread.say("nobody", "x")
    goes_on(pc, lines(REST[4]))
    assert pc.unread.text() == "x"


# -- names from before March 2022 ------------------------------------------------------------------

OLD = "Journal.220301120000.01.log"


def test_files_are_in_the_order_they_were_begun(tmp_path):
    names = ["Journal.2024-01-01T000000.01.log", OLD, "Journal.2026-12-26T113627.02.log", "Journal.2026-12-26T113627.01.log"]
    for name in names:
        (tmp_path / name).write_bytes(b"")
    assert [path.name for path in plugin.journal_files(tmp_path)] == [names[1], names[0], names[3], names[2]]


@pytest.mark.parametrize("spoiled", [False, True], ids=["from now on", "a PC that had stopped sending"])
def test_an_old_file_does_not_end_the_sending_of_what_is_flown_with_edmc_closed(tmp_path, spoiled):
    """Its name comes after all newer ones by its letters: once all was taken and nothing was flown
    for two days, the files up to it counted as done with, and so did every one after that."""
    pc = Pc(tmp_path)
    (tmp_path / OLD).write_bytes(on("2022-03-01", JOURNAL))
    os.utime(tmp_path / OLD, (TICKED - 1700 * DAY,) * 2)
    pc.flies(1)
    assert len(pc.start(2)) == ALL
    assert pc.start(9) == []
    if spoiled:
        held = json.loads(pc.config.get_str(plugin.TAKEN_SETTING))
        pc.config.set(plugin.TAKEN_SETTING, json.dumps({**held, "through": OLD, "files": {}}))
    pc.flies(10)
    # Where it had stopped, the one before goes once more: ED-Finder counts a line once.
    assert len(pc.start(12)) == ALL * (1 + spoiled)


def test_only_the_newest_files_are_looked_at_again(tmp_path, monkeypatch):
    for number in range(60):
        path = tmp_path / ("Journal.2024-01-01T%06d.01.log" % number)
        path.write_bytes(b"{}\n")
        os.utime(path, (1.7e9, 1.7e9))
    looked, measure = [], plugin.measure
    monkeypatch.setattr(plugin, "measure", lambda path: looked.append(path.name) or measure(path))
    clock = Clock(1.8e9)
    follower = plugin.Follower(lambda: tmp_path, sender(Site())[0], clock=clock)
    follower.look()
    assert len(looked) == 60
    looked.clear()
    clock.now += plugin.FOLLOW_IDLE_EVERY_SECONDS
    follower.look()
    assert looked == ["Journal.2024-01-01T%06d.01.log" % number for number in range(40, 60)]
