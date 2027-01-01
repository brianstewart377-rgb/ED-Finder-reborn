"""What was flown while EDMC was closed (apps/edmc-plugin/EDFinder/edfinder_missed.py).

What must hold: at its next start, days later too, the plugin sends the exploration that
ED-Finder has not taken, and no line that it has; nothing from before the box was ticked, or
flown while it was empty, or older than 60 days; nothing at all with the box empty. What was
refused is tried at two more starts and then left out, and said. The codex entries of files
that were sent without them go once the member has said yes to them, and nothing else of those. A folder of thousands of
files is listed once and only those that can hold something are opened. And who had the
plugin before is told once what is new in what is sent.

The journal is a real one, tests/fixtures/journal/both-ways.txt, with its days moved.
"""
from __future__ import annotations

import calendar
import json
import os
from pathlib import Path
import re
import time

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://plugin-missed-test.invalid")

from tests.test_edmc_plugin import Clock, FakeConfig, Site, plugin  # noqa: E402

FLOWN = "2026-11-15"


def on(day: str, data: bytes) -> bytes:
    """The same session, all of it on that day."""
    return re.sub(rb'("timestamp": ?")[0-9-]{10}', rb"\g<1>" + day.encode(), data)


JOURNAL = on(FLOWN, (Path(__file__).resolve().parent / "fixtures/journal/both-ways.txt").read_bytes())
DAY = 24 * 60 * 60.0
# The moment the box was ticked: that day, as it began.
TICKED = float(calendar.timegm(time.strptime(FLOWN, "%Y-%m-%d")))
RECENT = plugin.FOLLOW_RECENT_SECONDS
ALL = len(plugin.ExplorationFile("x").read_all(JOURNAL))


class Pc:
    """One PC: its journal folder, EDMC's settings on it, and EDMC started again and again."""

    def __init__(self, folder: Path, ticked: bool = True):
        self.folder, self.config, self.now = folder, FakeConfig(**{plugin.KEY_SETTING: "edfp_key"}), TICKED
        self.site = Site()
        if ticked:
            self.tick(True)

    def tick(self, on: bool) -> None:
        plugin.ExploreChoice(lambda: self.config).choose(on)
        if on:
            self.config.set(plugin.TAKEN_SETTING, plugin.taken_from(self.now))

    def flies(self, day: int = 0, data: bytes | None = None) -> str:
        """A session of that many days after the first, written while EDMC may be closed."""
        name = "Journal.%s.01.log" % plugin.utc(TICKED + day * DAY + 3600).replace(":", "").rstrip("Z")
        text = on(plugin.utc(TICKED + day * DAY)[:10], data or JOURNAL)
        (self.folder / name).write_bytes(text)
        at = TICKED + day * DAY + 20 * 3600
        os.utime(self.folder / name, (at, at))
        return name

    def start(self, day: float, *answers, rounds: int = 30) -> list[dict]:
        """EDMC is started that many days after the first; the lines that went."""
        self.now = TICKED + day * DAY
        self.site, self.told, self.clock = Site(*answers), [], Clock(1000.0)
        self.taken = plugin.Taken(lambda: self.config)
        self.unread = plugin.Unread(lambda: self.config)
        self.sender = plugin.Sender(self.site.post, lambda: ("edfp_key", "https://ed-finder.test/"), self.told.append,
                                    clock=self.clock, explore=plugin.ExploreChoice(lambda: self.config),
                                    unread=self.unread, kept=self.taken)
        self.sender.stopping.wait = lambda seconds: self.sender.one_round() or self.later() or False  # type: ignore[method-assign]
        self.follower = plugin.Follower(lambda: self.folder, self.sender, clock=lambda: self.now)
        if self.sender.exploring():
            self.taken.begin(self.now)
        plugin.send_the_missed(self.folder, self.sender, self.taken, self.now, RECENT, self.told.append, self.unread)
        for _ in range(rounds):
            self.sender.one_round()
            self.later()
        return self.went()

    def later(self) -> None:
        self.clock.now += plugin.EXPLORE_PAUSE_SECONDS

    def went(self) -> list[dict]:
        return [event for _, body, _ in self.site.posted for event in body["events"]]


@pytest.fixture
def pc(tmp_path) -> Pc:
    return Pc(tmp_path)


def test_what_was_flown_while_edmc_was_closed_goes_at_its_next_start_and_only_once(pc):
    names = [pc.flies(0), pc.flies(3)]
    went = pc.start(8)
    assert len(went) == 2 * ALL and [one["source_file"] for one in went] == [names[0]] * ALL + [names[1]] * ALL
    assert "Sending what you flew while EDMC was closed: %d lines" % (2 * ALL) in pc.told
    # Nothing is sent again, at the next start or the one after.
    assert pc.start(9) == [] and pc.start(20) == [] and not pc.site.posted
    names.append(pc.flies(21))
    assert {one["source_file"] for one in pc.start(30)} == {names[2]}


def test_a_session_that_edmc_followed_only_at_its_start_is_carried_on(pc):
    half = JOURNAL.index(b"\r\n", len(JOURNAL) // 2) + 2
    name = pc.flies(0, JOURNAL[:half])
    before = pc.start(1)
    pc.flies(0)
    assert (pc.folder / name).stat().st_size == len(JOURNAL)
    after = pc.start(2)
    offsets = [one["source_offset"] for one in before + after]
    assert before and after and offsets == sorted(set(offsets)) and len(offsets) == ALL
    assert pc.start(3) == []


def test_edmc_closed_before_all_of_it_had_gone_sends_the_rest_next_time(pc, monkeypatch):
    monkeypatch.setattr(plugin, "BATCH_MAX", 4)
    pc.flies(0)
    first = pc.start(1, 200, 503, rounds=2)
    assert len(pc.site.posted) == 2
    rest = pc.start(2)
    assert [one["source_offset"] for one in first[:4] + rest] == [
        one.event["source_offset"] for one in plugin.ExplorationFile("x").read_all(JOURNAL)]
    assert pc.start(3) == []


def test_nothing_from_before_the_box_was_ticked_or_flown_while_it_was_empty(pc):
    pc.flies(-2)
    pc.flies(1)
    assert len(pc.start(2)) == ALL
    pc.tick(False)
    pc.flies(3)
    assert pc.start(4) == [] and pc.config.get_str(plugin.TAKEN_SETTING) == ""
    pc.now = TICKED + 5 * DAY
    pc.tick(True)
    assert pc.start(6) == []
    pc.flies(7)
    assert len(pc.start(8)) == ALL


def test_of_a_session_in_which_the_box_was_ticked_only_what_came_after(pc):
    lines = plugin.ExplorationFile("x").read_all(JOURNAL)
    middle = lines[len(lines) // 2].event["event_timestamp"]
    pc.config.set(plugin.TAKEN_SETTING, json.dumps({"since": middle}))
    pc.flies(0)
    went = pc.start(1)
    assert went and len(went) == sum(one.event["event_timestamp"] >= middle for one in lines) < ALL


def test_a_box_ticked_before_the_plugin_remembered_begins_with_that_start(pc):
    pc.config.set(plugin.TAKEN_SETTING, "")
    pc.flies(1)
    assert pc.start(2) == []
    pc.flies(3)
    assert len(pc.start(4)) == ALL


def test_what_is_older_than_sixty_days_is_left_to_the_button(pc):
    pc.flies(1)
    pc.flies(40)
    assert {one["source_file"][8:18] for one in pc.start(90)} == {plugin.utc(TICKED + 40 * DAY)[:10]}


def test_a_refused_part_alone_is_tried_at_two_more_starts_and_then_left_out_and_said(pc, monkeypatch):
    monkeypatch.setattr(plugin, "BATCH_MAX", 4)
    name = pc.flies(0)
    assert len(pc.start(1, 200, 422)) == ALL
    assert "refused 4 lines of your exploration (422)" in pc.unread.text() and "next start EDMC" in pc.unread.text()
    pc.unread.read()
    second = pc.start(2, 422)
    assert len(second) == 4 and second == pc.start(3, 422)
    pc.unread.read()
    assert pc.start(4) == [] and "4 lines of your exploration in %s" % name in pc.unread.text()
    pc.unread.read()
    assert pc.start(5) == [] and not pc.unread.text()


def test_a_refused_part_that_is_taken_later_is_done_with(pc, monkeypatch):
    monkeypatch.setattr(plugin, "BATCH_MAX", 4)
    pc.flies(0)
    pc.start(1, 422)
    monkeypatch.setattr(plugin, "BATCH_MAX", 3)
    assert len(pc.start(2)) == 4 and pc.start(3) == []
    assert "missed" not in pc.config.get_str(plugin.TAKEN_SETTING)


def test_a_part_refused_twice_is_kept_though_what_came_after_it_is_taken(pc):
    """The rest of a long part goes in batches: one can be refused, and the next one taken."""
    name = pc.flies(0)
    lines = plugin.ExplorationFile(name).read_all((pc.folder / name).read_bytes())

    def left() -> list[int]:
        taken = plugin.Taken(lambda: pc.config)
        return [one.start for one in taken.left_in(name, list(lines), len(JOURNAL))[0]]
    starts = [one.start for one in lines]
    taken = plugin.Taken(lambda: pc.config)
    taken.took(lines[:2])
    taken.missed(lines[2:9], refused=True)
    taken.took(lines[9:])
    assert left() == starts[2:9]
    # At the next start of EDMC: refused again, taken, and nothing more heard of the last two.
    again = plugin.Taken(lambda: pc.config)
    again.missed(lines[2:5], refused=True)
    again.took(lines[5:7])
    assert left() == starts[2:5] + starts[7:9]
    again.took(lines[7:9])
    assert left() == starts[2:5]
    again.took(lines[2:5])
    assert left() == [] and "missed" not in pc.config.get_str(plugin.TAKEN_SETTING)


def test_lines_pushed_out_of_a_full_queue_go_at_the_next_start(pc, monkeypatch):
    pc.flies(0)
    monkeypatch.setattr(plugin, "QUEUE_MAX", 5)
    assert len(pc.start(1)) == 5
    monkeypatch.setattr(plugin, "QUEUE_MAX", 20_000)
    assert len(pc.start(2)) == ALL - 5 and pc.start(3) == []


def test_the_button_sends_all_of_it_again_and_what_it_sent_is_not_sent_a_third_time(pc):
    old, name = pc.flies(-30), pc.flies(0)
    pc.start(1)
    plugin.queue_past_exploration([pc.folder / old, pc.folder / name], pc.sender, pc.told.append)
    for _ in range(9):
        pc.sender.one_round()
        pc.later()
    assert len(pc.went()) == 3 * ALL
    # A member's whole past leaves nothing in EDMC's settings.
    assert old not in json.loads(pc.config.get_str(plugin.TAKEN_SETTING))["files"] and pc.start(2) == []


def test_the_follower_sends_no_line_of_a_file_of_today_twice(pc):
    pc.flies(0)
    pc.start(1)
    follower = plugin.Follower(lambda: pc.folder, pc.sender, clock=lambda: TICKED + 21 * 3600)
    follower.look()
    assert not pc.sender.explored


def test_thousands_of_old_files_are_not_opened_and_leave_one_line_in_the_settings(pc, monkeypatch):
    for day in range(1, 40):
        pc.flies(day)
    pc.start(45, rounds=60)
    opened = []
    read = plugin.Path.read_bytes
    monkeypatch.setattr(plugin.Path, "read_bytes", lambda path: opened.append(path.name) or read(path))
    pc.start(46)
    kept = json.loads(pc.config.get_str(plugin.TAKEN_SETTING))
    assert opened == [] and kept["files"] == {} and len(pc.config.get_str(plugin.TAKEN_SETTING)) < 200


def test_another_key_or_address_has_taken_nothing_yet(pc):
    pc.flies(0)
    pc.start(1)
    pc.taken.another_place()
    assert len(pc.start(2)) == ALL


def test_a_broken_memory_is_begun_again(pc):
    for broken in ("{", "[]", '{"since": 5}'):
        pc.config.set(plugin.TAKEN_SETTING, broken)
        pc.flies(1)
        assert pc.start(2) == []
        assert pc.taken.since() == plugin.utc(TICKED + 2 * DAY)


def test_with_the_box_empty_no_file_is_looked_at(tmp_path, monkeypatch):
    pc = Pc(tmp_path, ticked=False)
    pc.flies(0)
    monkeypatch.setattr(os, "scandir", lambda folder: pytest.fail("looked"))
    assert pc.start(1) == [] and not pc.config.get_str(plugin.TAKEN_SETTING)


# -- codex entries, which plugins before 0.17.0 left out ----------------------------------


CODEX = [one.event["source_offset"] for one in plugin.ExplorationFile("x").read_all(JOURNAL)
         if one.event["event_type"] == plugin.CODEX]


def by_an_older_plugin(pc: Pc, monkeypatch, day: float) -> None:
    """A start of 0.16.0, which knew no codex entries, and what it left in EDMC's settings."""
    with monkeypatch.context() as before:
        before.delitem(plugin.EXPLORED, plugin.CODEX)
        assert plugin.CODEX not in {one["event_type"] for one in pc.start(day)}
    held = json.loads(pc.config.get_str(plugin.TAKEN_SETTING))
    held.pop("codex", None)
    pc.config.set(plugin.TAKEN_SETTING, json.dumps(held))
    pc.config.set(plugin.CODEX_SETTING, "")


def says_yes(pc: Pc) -> None:
    """OK in EDMC's settings, with ED-Finder's tab before them."""
    plugin.ExploreChoice(lambda: pc.config).choose(True)


def turns(pc: Pc, monkeypatch, count: int = 1) -> list[dict]:
    """The follower goes round so often while EDMC runs; the lines that went since."""
    before, waits = len(pc.went()), iter([False] * count + [True])
    monkeypatch.setattr(pc.follower.stopping, "wait", lambda seconds: next(waits))
    pc.follower.run()
    for _ in range(9):
        pc.sender.one_round()
        pc.later()
    return pc.went()[before:]


def test_until_they_say_yes_none_goes_and_then_those_of_before_go_at_once(pc, monkeypatch):
    # The last is not yet behind what the plugin remembers file by file.
    old, names = pc.flies(-1), [pc.flies(0), pc.flies(4)]
    by_an_older_plugin(pc, monkeypatch, 5)
    by_an_older_plugin(pc, monkeypatch, 5)
    kept = json.loads(pc.config.get_str(plugin.TAKEN_SETTING))
    assert (kept["through"], list(kept["files"])) == (names[0], [names[1]]) and len(CODEX) == 4
    # This plugin, and no yes: what is new goes without them, and what it says it sends is that.
    names.append(pc.flies(5))
    went = pc.start(6)
    assert len(went) == ALL - 4 and plugin.CODEX not in {one["event_type"] for one in went}
    assert "Sending what you flew while EDMC was closed: %d lines" % (ALL - 4) in pc.told
    assert turns(pc, monkeypatch) == [] and pc.start(7) == [] and not pc.site.posted
    # OK pressed for another tab of the settings is none.
    plugin.ExploreChoice(lambda: pc.config).choose(True, seen=False)
    assert turns(pc, monkeypatch) == []
    says_yes(pc)
    went = turns(pc, monkeypatch, 3)
    assert [(one["source_file"], one["source_offset"]) for one in went] == [(name, at) for name in names for at in CODEX]
    assert "Sending the codex entries of flights sent before: 12 lines" in pc.told and old not in str(went)
    # Once, whatever comes after, and what is flown from now on has them as every other line.
    assert turns(pc, monkeypatch) == [] and pc.start(8) == [] and turns(pc, monkeypatch) == []
    pc.flies(9)
    assert len(pc.start(10)) == ALL


def test_edmc_closed_before_they_were_there_sends_them_at_its_next_start(pc, monkeypatch):
    pc.flies(0)
    by_an_older_plugin(pc, monkeypatch, 1)
    pc.start(2)
    says_yes(pc)
    pc.site.answers = [503] * 50
    turns(pc, monkeypatch)
    assert [one["source_offset"] for one in pc.start(3)] == CODEX
    assert "Sending the codex entries of flights sent before: 4 lines" in pc.told
    assert pc.start(4) == [] and turns(pc, monkeypatch) == []


def test_those_held_back_in_the_flight_of_now_go_too(pc, monkeypatch):
    """They say yes with the game running: its file is read as the game writes it."""
    pc.config.set(plugin.CODEX_SETTING, "")
    pc.config.set(plugin.TAKEN_SETTING, json.dumps({"since": plugin.utc(TICKED)}))
    pc.start(0.5)
    name = pc.flies(0)
    pc.now = TICKED + 21 * 3600
    went = turns(pc, monkeypatch)
    assert len(went) == ALL - 4 and plugin.CODEX not in {one["event_type"] for one in went}
    says_yes(pc)
    assert [(one["source_file"], one["source_offset"]) for one in turns(pc, monkeypatch)] == [(name, at) for at in CODEX]


def test_a_box_that_the_plugin_did_not_remember_ticked_holds_them_back_too(pc, monkeypatch):
    """From before 0.13.0: what it remembers begins now, and codex entries wait for the yes."""
    for setting in (plugin.TAKEN_SETTING, plugin.CODEX_SETTING):
        pc.config.set(setting, "")
    assert pc.start(1) == []
    pc.flies(2)
    assert len(pc.start(3)) == ALL - 4
    says_yes(pc)
    assert [one["source_offset"] for one in turns(pc, monkeypatch)] == CODEX


def test_who_ticks_the_box_today_has_said_yes_by_that_and_there_is_none_to_look_for(tmp_path, monkeypatch):
    pc = Pc(tmp_path)
    assert plugin.ExploreChoice(lambda: pc.config).codex()
    pc.flies(1)
    assert len(pc.start(2)) == ALL
    monkeypatch.setattr(plugin.Path, "read_bytes", lambda path: pytest.fail("looked"))
    assert plugin.Taken(lambda: pc.config).look_for_codex(pc.folder, pc.now) == []
    pc.tick(False)
    assert not plugin.ExploreChoice(lambda: pc.config).codex()
    assert plugin.Taken(lambda: pc.config).look_for_codex(pc.folder, pc.now) == []


# -- the words -----------------------------------------------------------------------------


def test_who_had_the_plugin_before_is_told_once_what_is_new():
    for ticked, key, said in ((True, True, plugin.NEW_LINE + plugin.NEW_LINE_TICKED + "\n" + plugin.NEW_LINE_CODEX + "\n" + plugin.NEW_LINE_BOTH),
                              (False, True, plugin.NEW_LINE), (True, False, "")):
        config = FakeConfig(**{plugin.KEY_SETTING: "edfp_key" if key else "", plugin.EXPLORE_SETTING: "yes" if ticked else ""})
        unread = plugin.Unread(lambda config=config: config)
        plugin.tell_of_the_new(config, unread)
        assert unread.text() == said
        unread.read()
        plugin.tell_of_the_new(config, unread)
        assert unread.text() == ""


def test_who_is_shown_a_next_target_is_told_once_that_it_has_a_choice_now():
    line = plugin.NEW_LINE_LOOK_FOR
    assert plugin.WORDS == "5"
    # Told of the ones before it already, or not; and the box ticked or not.
    for told, ticked, said in (("1", True, line), ("1", False, ""), ("", True, plugin.NEW_LINE + "\n" + line),
                               ("2", True, ""), ("3", True, ""), ("4", True, ""), (plugin.WORDS, True, "")):
        config = FakeConfig(**{plugin.KEY_SETTING: "edfp_key", plugin.WORDS_SETTING: told,
                               plugin.TARGET_SETTING: plugin.YES if ticked else ""})
        unread = plugin.Unread(lambda config=config: config)
        plugin.tell_of_the_new(config, unread)
        assert unread.text() == said
        unread.read()
        plugin.tell_of_the_new(config, unread)
        assert unread.text() == ""


def test_who_ticked_the_box_before_it_covered_codex_entries_is_told_once():
    line = plugin.NEW_LINE_CODEX
    assert line.startswith("ED-Finder can now also keep your codex entries. Open File, Settings, ED-Finder and press Save to send them.")
    line += "\n" + plugin.NEW_LINE_BOTH
    for told, ticked, key, said in (("2", True, True, line), ("2", False, True, ""), ("2", True, False, ""),
                                    ("1", True, True, line), ("3", True, True, line), (plugin.WORDS, True, True, "")):
        config = FakeConfig(**{plugin.KEY_SETTING: "edfp_key" if key else "", plugin.WORDS_SETTING: told,
                               plugin.EXPLORE_SETTING: plugin.YES if ticked else ""})
        unread = plugin.Unread(lambda config=config: config)
        plugin.tell_of_the_new(config, unread)
        assert unread.text() == said
        unread.read()
        plugin.tell_of_the_new(config, unread)
        assert unread.text() == ""


def test_who_ticked_the_box_before_it_covered_the_games_count_is_told_once():
    line = plugin.NEW_LINE_COUNTS
    assert "how many samples you have ever sold, what they paid, and how many ships you have lost" in line
    assert "press Save to send them. Until then they are not sent." in line
    for told, ticked, boosts, said in (("3", True, True, line), ("3", True, False, plugin.NEW_LINE_BOTH), ("3", False, False, ""),
                                       ("2", True, True, line), (plugin.WORDS, True, False, "")):
        config = FakeConfig(**{plugin.KEY_SETTING: "edfp_key", plugin.WORDS_SETTING: told, plugin.CODEX_SETTING: plugin.YES,
                               plugin.BOOSTS_SETTING: plugin.YES if boosts else "",
                               plugin.EXPLORE_SETTING: plugin.YES if ticked else ""})
        unread = plugin.Unread(lambda config=config: config)
        plugin.tell_of_the_new(config, unread)
        assert unread.text() == said
        unread.read()
        plugin.tell_of_the_new(config, unread)
        assert unread.text() == ""


def test_who_ticked_the_box_before_it_covered_a_boosted_jump_is_told_once():
    line = plugin.NEW_LINE_BOOSTS
    assert "press Save to send it. Until then your jumps are sent without it." in line
    for told, ticked, said in (("4", True, line), ("4", False, ""), (plugin.WORDS, True, "")):
        config = FakeConfig(**{plugin.KEY_SETTING: "edfp_key", plugin.WORDS_SETTING: told, plugin.CODEX_SETTING: plugin.YES,
                               plugin.COUNTS_SETTING: plugin.YES, plugin.TARGET_SETTING: plugin.YES,
                               plugin.EXPLORE_SETTING: plugin.YES if ticked else ""})
        unread = plugin.Unread(lambda config=config: config)
        plugin.tell_of_the_new(config, unread)
        assert unread.text() == said
        unread.read()
        plugin.tell_of_the_new(config, unread)
        assert unread.text() == ""


def test_the_settings_the_guide_and_the_page_say_both_new_things():
    root = Path(plugin.__file__).parent
    guide = " ".join((root / "README.md").read_text(encoding="utf-8").split())
    page = (Path(__file__).resolve().parents[1] / "apps/web/src/lib/components/plugin-sent.ts").read_text(encoding="utf-8")
    assert "is ticked on this PC, so that they can say when it is not" in plugin.ALWAYS_SENT
    assert "is ticked on this PC, so that ED-Finder's pages can say when it is not" in guide
    assert "is ticked on that PC, so that they can say when it is not" in page
    for words in (plugin.SEND_EXPLORATION_MEANS, guide, page):
        assert "hat you fly while EDMC is closed" in words and "up to 60 days later" in words
    assert plugin.DAYS == 60
