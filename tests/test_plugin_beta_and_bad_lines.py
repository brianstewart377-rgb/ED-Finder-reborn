"""The game's beta is kept out by what its journal says, and one line that cannot be read costs only
itself (apps/edmc-plugin/EDFinder: edfinder_follow.py, edfinder_journal.py, edfinder_past.py).

What must hold: a journal whose Fileheader or LoadGame line gives a beta or an alpha as the game's
version has nothing queued from it, whatever its file is called: not while the game writes it, not
with "Send past journals", not as what was flown while EDMC was closed, and not for the planets in
EDMC's window. Where EDMC itself says that a line is of a beta, nothing more of that commander's
newest journal is queued. The window says it once. An ordinary journal beside it is sent as before.
And a line that makes the plugin stumble is left out by itself: the lines after it are read, and
EDMC's log gets its kind once and nothing that it holds.

The journals are real (tests/fixtures/journal/both-ways.txt, tests/fixtures/haul), with the game's
version changed to one of a beta. The line that cannot be read is MADE UP: no line the game writes
is known to do it.
"""
from __future__ import annotations

import json
import logging
import os
from pathlib import Path

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://plugin-beta-test.invalid")

from tests.test_edmc_plugin import (  # noqa: E402
    MY_FID, OTHER_FID, Clock, FakeConfig, Site, docked_at, loaded, plugin, sender, sent_lines, write)

REAL = (Path(__file__).resolve().parent / "fixtures/journal/both-ways.txt").read_bytes()
# The same session, as a beta of the game writes its first line. Frontier's own example in its
# journal manual is "2.2 (Beta 2)".
BETA = REAL.replace(b'"gameversion":"4.2.0.0"', b'"gameversion":"4.3.0.0 (Beta 1)"')
ORDINARY_NAME = "Journal.2026-11-15T180000.01.log"
HEAD = {"timestamp": "2025-04-11T06:59:59Z", "event": "Fileheader", "part": 1, "language": "English/UK", "Odyssey": True,
        "gameversion": "4.2.0.0", "build": "r312744/r0 "}
BETA_HEAD = {**HEAD, "gameversion": "4.3.0.0 (Beta 1)"}
# MADE UP: a line whose kind is a list. Its other field stands for what must never reach the log.
BAD = {"timestamp": "2025-04-11T07:00:30Z", "event": [], "StarSystem": "Achenar"}


@pytest.fixture(autouse=True)
def nothing_said_yet():
    plugin._not_read.clear()
    yield
    plugin._not_read.clear()


def exploring(told=None):
    """A sender of a member who has ticked "Send my exploration"."""
    config = FakeConfig(**{plugin.KEY_SETTING: "edfp_key", plugin.EXPLORE_SETTING: "yes"})
    told = told if told is not None else []
    return plugin.Sender(Site().post, lambda: ("edfp_key", "https://ed-finder.test/"), told.append,
                         explore=plugin.ExploreChoice(lambda: config))


def test_the_fixture_is_a_beta_only_by_its_first_line():
    assert BETA != REAL and BETA.count(b"Beta") == 1 and BETA.splitlines()[0].startswith(b'{ "timestamp"')
    assert len(plugin.ExplorationFile(ORDINARY_NAME).read_all(REAL)) > 5


@pytest.mark.parametrize("version, beta", [
    ("4.3.0.0 (Beta 1)", True), ("2.2 (Beta 2)", True), ("4.0.0.0 alpha 3", True), ("BETA", True),
    ("4.2.0.0", False), ("3.8.0.404", False), ("", False), (None, False), (4, False)])
def test_a_beta_is_known_by_the_version_the_journal_gives_as_edmc_knows_it(version, beta):
    for kind in ("Fileheader", "LoadGame"):
        assert plugin.from_a_beta({"event": kind, "gameversion": version}) is beta
    # Only the two lines that say which game it is: the word in another line means nothing.
    assert plugin.from_a_beta({"event": "ReceiveText", "gameversion": "4.3.0.0 (Beta 1)"}) is False


@pytest.mark.parametrize("head, said_by", [(BETA_HEAD, "Fileheader"), (HEAD, "LoadGame")])
def test_a_beta_with_the_ordinary_file_name_has_nothing_queued_while_the_game_writes_it(tmp_path, head, said_by):
    lines = sent_lines()
    path = tmp_path / "Journal.2025-04-11T070000.01.log"
    load = {**loaded(MY_FID), **({"gameversion": "4.3.0.0 (Beta 1)"} if said_by == "LoadGame" else {})}
    write(path, head, load, docked_at(lines[3]["MarketID"]), lines[3])
    told: list[str] = []
    out, _ = sender(Site(), told=told)
    arrived: list = []
    out.arrived = lambda fid, place: arrived.append(place)  # type: ignore[method-assign]
    follower = plugin.Follower(lambda: tmp_path, out, clock=Clock(path.stat().st_mtime + 5))
    assert follower.look() == 0 and not out.items and not arrived
    write(path, lines[4])
    assert follower.look() == 0 and not out.items
    # Said once, and not again at each look.
    assert told == [plugin.BETA]
    # The same lines under an ordinary version are queued: it is the version that keeps them out.
    other = tmp_path / "Journal.2025-04-11T070100.01.log"
    write(other, HEAD, loaded(OTHER_FID), docked_at(lines[3]["MarketID"]), lines[3])
    assert follower.look() == 3 and {item[1] for item in out.items} == {OTHER_FID}


def test_a_betas_exploration_is_not_queued_while_the_game_writes_it(tmp_path):
    (tmp_path / ORDINARY_NAME).write_bytes(BETA)
    out = exploring()
    follower = plugin.Follower(lambda: tmp_path, out, clock=Clock((tmp_path / ORDINARY_NAME).stat().st_mtime + 5))
    follower.look()
    assert not out.explored and not out.items
    (tmp_path / "Journal.2026-11-15T190000.01.log").write_bytes(REAL)
    follower.look()
    assert out.explored and {one.event["source_file"] for one in out.explored} == {"Journal.2026-11-15T190000.01.log"}


def test_send_past_journals_leaves_a_beta_out_whatever_its_file_is_called(tmp_path):
    lines = sent_lines()
    write(tmp_path / "Journal.2025-04-11T070000.01.log", BETA_HEAD, loaded(MY_FID), docked_at(lines[3]["MarketID"]), *lines)
    write(tmp_path / "Journal.2025-04-12T070000.01.log", HEAD, loaded(OTHER_FID), lines[3])
    (tmp_path / ORDINARY_NAME).write_bytes(BETA)
    out = exploring()
    assert plugin.queue_past_journals(tmp_path, out, lambda text: None) == 2
    assert {item[1] for item in out.items} == {OTHER_FID} and not out.explored
    # The same session under its real version goes.
    (tmp_path / ORDINARY_NAME).write_bytes(REAL)
    plugin.queue_past_journals(tmp_path, out, lambda text: None)
    assert out.explored


def test_what_was_flown_in_a_beta_while_edmc_was_closed_is_not_sent(tmp_path):
    from tests.test_plugin_missed import ALL, FLOWN, Pc, on
    pc = Pc(tmp_path)
    pc.flies(0, on(FLOWN, BETA))
    assert pc.start(8) == []
    real = pc.flies(3)
    went = pc.start(9)
    assert len(went) == ALL and {one["source_file"] for one in went} == {real}


def test_the_planets_in_the_window_take_nothing_from_a_beta_of_the_evening_before(tmp_path):
    (tmp_path / ORDINARY_NAME).write_bytes(BETA)
    real = tmp_path / "Journal.2026-11-14T180000.01.log"
    real.write_bytes(REAL)
    now = real.stat().st_mtime + plugin.FOLLOW_RECENT_SECONDS + 600
    out, _ = sender(Site())

    class Life:
        seen: list = []

        def before(self, fid, entry):
            self.seen.append(entry["gameversion"] if entry.get("event") == "Fileheader" else entry.get("event"))
    out.life = Life()
    plugin.Follower(lambda: tmp_path, out, clock=Clock(now)).look()
    assert Life.seen and "FSDJump" in Life.seen
    # Two files were read for it, and every line that came through is of the real one.
    assert Life.seen.count("FSDJump") == REAL.count(b'"event":"FSDJump"')


def test_what_edmc_calls_a_beta_is_not_queued_from_there_on_whatever_the_file_says(tmp_path, monkeypatch):
    """EDMC's own is_beta, for a journal that does not give itself away."""
    lines = sent_lines()
    mine, theirs = tmp_path / "Journal.2025-04-11T070000.01.log", tmp_path / "Journal.2025-04-11T070100.01.log"
    write(mine, HEAD, loaded(MY_FID))
    write(theirs, HEAD, loaded(OTHER_FID))
    told: list[str] = []
    out, _ = sender(Site(), told=told)
    follower = plugin.Follower(lambda: tmp_path, out, clock=Clock(mine.stat().st_mtime + 5))
    assert follower.look() == 2
    monkeypatch.setattr(plugin.wiring, "_follower", follower)
    monkeypatch.setattr(plugin.wiring, "_watcher", plugin.Watcher())
    for name in ("_sender", "_target", "_tracker", "_route", "_srv", "_life", "_over"):
        monkeypatch.setattr(plugin.wiring, name, None)
    for name in ("site", "not_sent", "newer"):
        monkeypatch.setitem(plugin._ui, name, None)
    # A line that EDMC does not call a beta changes nothing.
    plugin.journal_entry("Test Commander One", False, "Sol", None, {"event": "Music"}, {"FID": MY_FID})
    write(mine, lines[3])
    assert follower.look() == 1
    plugin.journal_entry("Test Commander One", True, "Sol", None, {"event": "Music"}, {"FID": MY_FID})
    write(mine, lines[4])
    write(theirs, lines[4])
    # The other commander's game, on the same PC, is sent as before.
    assert follower.look() == 1 and out.items[-1][1] == OTHER_FID
    assert told == [plugin.BETA]


def test_a_journal_that_the_game_begins_anew_stays_a_beta(tmp_path):
    lines = sent_lines()
    path = tmp_path / "Journal.2025-04-11T070000.01.log"
    write(path, BETA_HEAD, loaded(MY_FID), docked_at(lines[3]["MarketID"]), lines[3])
    out, _ = sender(Site())
    follower = plugin.Follower(lambda: tmp_path, out, clock=Clock(path.stat().st_mtime + 5))
    assert follower.look() == 0
    # Written anew under the same name, shorter, and without the line that gave the version.
    path.write_text(json.dumps(lines[4]) + "\n", encoding="utf-8")
    assert follower.look() == 0 and not out.items


def test_the_exploration_of_a_beta_begun_anew_is_not_queued_either(tmp_path):
    path = tmp_path / ORDINARY_NAME
    path.write_bytes(BETA)
    out = exploring()
    follower = plugin.Follower(lambda: tmp_path, out, clock=Clock(path.stat().st_mtime + 5))
    follower.look()
    # Anew, without its first line: the real session from its Commander line on.
    path.write_bytes(REAL.split(b"\n", 1)[1])
    follower.look()
    assert follower.files[ORDINARY_NAME].offset == len(REAL.split(b"\n", 1)[1]) and not out.explored
    # Control: a real session begun anew the same way is queued.
    other = tmp_path / "Journal.2026-11-15T190000.01.log"
    other.write_bytes(REAL)
    follower.look()
    other.write_bytes(REAL.split(b"\n", 1)[1])
    follower.look()
    assert out.explored


# -- a line that cannot be read ------------------------------------------------------------------


def test_one_line_that_cannot_be_read_costs_only_itself_while_the_game_writes(tmp_path, caplog):
    lines = sent_lines()
    path = tmp_path / "Journal.2025-04-11T070000.01.log"
    write(path, HEAD, loaded(MY_FID), docked_at(lines[3]["MarketID"]), BAD, lines[3], BAD, lines[4])
    out, _ = sender(Site())
    follower = plugin.Follower(lambda: tmp_path, out, clock=Clock(path.stat().st_mtime + 5))
    with caplog.at_level(logging.WARNING):
        assert follower.look() == 4
    assert [item[2]["event"] for item in out.items] == ["LoadGame", "Docked", lines[3]["event"], lines[4]["event"]]
    # The docking is still the one that the lines after it go with.
    assert out.items[-1][3]["MarketID"] == lines[3]["MarketID"]
    # Nothing is read a second time, and nothing was left behind.
    assert follower.look() == 0
    said = [record.getMessage() for record in caplog.records if "could not be read" in record.getMessage()]
    assert said == ["ED-Finder: a journal line with no name of its own could not be read (TypeError). "
                    "It is left out; the lines after it are read"]
    assert "Achenar" not in caplog.text and "2025-04-11T07:00:30Z" not in caplog.text


def test_one_line_that_cannot_be_read_costs_only_itself_in_send_past_journals(tmp_path):
    lines = sent_lines()
    write(tmp_path / "Journal.2025-04-11T070000.01.log", HEAD, loaded(MY_FID), BAD, lines[3], lines[4])
    out, _ = sender(Site())
    assert plugin.queue_past_journals(tmp_path, out, lambda text: None) == 3
    assert [item[2]["event"] for item in out.items] == ["LoadGame", lines[3]["event"], lines[4]["event"]]


def test_a_line_of_exploration_that_cannot_be_read_costs_only_itself_and_the_files_fingerprint_stays(monkeypatch, caplog):
    whole = plugin.ExplorationFile(ORDINARY_NAME).read_all(REAL)
    stumble_at = whole[2].event["source_offset"]
    as_before = plugin.ExplorationFile._event

    def stumbling(self, entry, text, start):
        if start == stumble_at:
            raise KeyError("what the line holds: %s" % text)
        return as_before(self, entry, text, start)
    monkeypatch.setattr(plugin.ExplorationFile, "_event", stumbling)
    file = plugin.ExplorationFile(ORDINARY_NAME)
    with caplog.at_level(logging.WARNING):
        read = file.read_all(REAL)
    assert [one.event["source_offset"] for one in read] == [one.event["source_offset"] for one in whole if one is not whole[2]]
    # The file is the same file: its fingerprint, length and lines are those of all of it.
    was, now = whole[-1].manifest, read[-1].manifest
    assert {**now, "event_count": 0} == {**was, "event_count": 0} and now["event_count"] == was["event_count"] - 1
    kind = whole[2].event["event_type"]
    assert "a journal line %s could not be read (KeyError)" % kind in caplog.text
    assert "what the line holds" not in caplog.text and "StarSystem" not in caplog.text


def test_a_line_that_the_planets_cannot_read_costs_only_itself(tmp_path):
    real = tmp_path / "Journal.2026-11-14T180000.01.log"
    real.write_bytes(REAL)
    out, _ = sender(Site())

    class Life:
        seen = 0

        def before(self, fid, entry):
            if entry.get("event") == "FSDJump":
                raise ValueError("no")
            Life.seen += 1
    out.life = Life()
    plugin.Follower(lambda: tmp_path, out, clock=Clock(real.stat().st_mtime + plugin.FOLLOW_RECENT_SECONDS + 600)).look()
    # Everything after the Commander line but the jumps.
    lines = [json.loads(line) for line in REAL.splitlines() if line.strip()]
    assert Life.seen == len(lines) - 1 - sum(1 for line in lines if line["event"] == "FSDJump") > 5


def test_a_kind_of_line_is_said_once_and_the_log_cannot_be_filled(caplog):
    with caplog.at_level(logging.WARNING):
        for _ in range(500):
            plugin.not_read({"event": "NewKind", "Name": "Test Commander One"}, ValueError("Test Commander One"))
        for number in range(500):
            plugin.not_read({"event": "Kind%d" % number}, ValueError())
        # A name that is not a kind's is not written either.
        plugin.not_read({"event": "Test Commander One said hello"}, ValueError())
        plugin.not_read(None, ValueError())
    said = [record.getMessage() for record in caplog.records]
    assert sum("NewKind" in one for one in said) == 1 and len(said) == plugin.NOT_READ_MOST
    assert "Test Commander One" not in caplog.text
