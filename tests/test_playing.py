"""Who of a member's commanders is playing: edfinder_api/playing.py, with a clock of
its own. No database: nothing of it is written down.

What must hold: whoever enters the game on a PC takes the place of the one before, at
once; two PCs are two; the game shut, a PC asleep or a plugin gone is known within
minutes; after a start of the site it is "not known", never "not playing", until every
plugin has asked; past journals and lines that come late make nobody play; and an
older plugin is understood by how often it asks.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import itertools
import uuid

import pytest

from edfinder_api import playing

ME, THEM = uuid.uuid4(), uuid.uuid4()
PC, LAPTOP = uuid.uuid4(), uuid.uuid4()
ONE, TWO = "F1000061", "F1000062"
START = datetime(2026, 12, 24, 20, tzinfo=timezone.utc)
YES, NO, UNKNOWN = "plays", "does not", "not known"


class Clock:
    def __init__(self, monkeypatch):
        self.now = START
        self.patch = monkeypatch
        monkeypatch.setattr(playing, "_now", lambda: self.now)
        self.the_site_starts()

    def the_site_starts(self):
        self.patch.setattr(playing, "_seats", {})
        self.patch.setattr(playing, "_flying", {})
        self.patch.setattr(playing, "_started", self.now)

    def later(self, minutes: float = 0, seconds: float = 0):
        self.now += timedelta(minutes=minutes, seconds=seconds)


@pytest.fixture
def clock(monkeypatch):
    return Clock(monkeypatch)


@pytest.fixture
def long_up(clock):
    """A site that has been up for an hour."""
    clock.later(60)
    return clock


def each(account=ME) -> tuple[str, str]:
    """Of One and of Two."""
    known = [playing.of(account, fid) for fid in (ONE, TWO)]
    return tuple(UNKNOWN if one is None else YES if one.now else NO for one in known)


def asks(clock, minutes: int, *who: tuple, every: int = 60):
    """The plugins ask, for so many minutes."""
    for _ in range(minutes * 60 // every):
        clock.later(seconds=every)
        for key, fid, runs in who:
            playing.asked(key, ME, fid, runs)


def test_one_pc_and_a_change_of_commander(long_up):
    playing.asked(PC, ME, ONE, True)
    assert each() == (YES, NO)
    since = playing.of(ME, ONE).since
    asks(long_up, 30, (PC, ONE, True))
    assert playing.of(ME, ONE) == playing.Plays(True, since, PC) and playing.on(PC) == [ONE]
    before = playing.who(ME)
    playing.asked(PC, ME, TWO, True)
    assert each() == (NO, YES) and playing.on(PC) == [TWO] and playing.who(ME) != before
    assert playing.of(ME, ONE).since == long_up.now
    # The last lines of the one who has left come after it.
    playing.told(PC, ME, ONE, long_up.now - timedelta(seconds=90))
    assert each() == (NO, YES)
    long_up.later(1)
    playing.asked(PC, ME, ONE, True)
    assert each() == (YES, NO)
    # Nobody else's.
    assert each(THEM) == (NO, NO) and playing.who(THEM) == ""


def test_two_pcs_are_two(long_up):
    asks(long_up, 30, (PC, ONE, True), (LAPTOP, TWO, True))
    assert each() == (YES, YES) and playing.of(ME, TWO).pc == LAPTOP
    # Two goes on where One has just stopped.
    playing.asked(LAPTOP, ME, TWO, False)
    playing.asked(PC, ME, TWO, True)
    assert each() == (NO, YES) and playing.of(ME, TWO).pc == PC


def test_the_game_shut_is_known_at_once_and_since_when_does_not_move(long_up):
    asks(long_up, 5, (PC, ONE, True))
    playing.asked(PC, ME, ONE, False)
    shut = long_up.now
    assert each() == (NO, NO) and playing.who(ME) == "" and playing.on(PC) == []
    # Its last lines are sent after it.
    playing.told(PC, ME, ONE, shut - timedelta(seconds=1))
    asks(long_up, 30, (PC, ONE, False), every=300)
    assert playing.of(ME, ONE) == playing.Plays(False, shut)
    # EDMC is started again, and nobody has entered the game.
    playing.asked(PC, ME, None, False)
    assert each() == (NO, NO)


def test_a_pc_asleep_is_known_by_its_silence_and_a_lost_question_is_not(long_up):
    asks(long_up, 5, (PC, ONE, True), (LAPTOP, TWO, True))
    # One question of One's gets lost, and the next one comes.
    long_up.later(1)
    playing.asked(LAPTOP, ME, TWO, True)
    long_up.later(1)
    playing.asked(PC, ME, ONE, True)
    assert each() == (YES, YES)
    asks(long_up, 4, (LAPTOP, TWO, True))
    assert each() == (NO, YES)
    asleep = playing.of(ME, ONE)
    asks(long_up, 60, (LAPTOP, TWO, True))
    assert playing.of(ME, ONE) == asleep
    playing.asked(PC, ME, ONE, True)
    assert each() == (YES, YES) and playing.of(ME, ONE).since == long_up.now


def test_after_a_start_of_the_site_nobody_has_stopped_before_all_were_heard(long_up):
    asks(long_up, 5, (PC, ONE, True), (LAPTOP, TWO, True))
    long_up.the_site_starts()
    assert each() == (UNKNOWN, UNKNOWN)
    playing.asked(LAPTOP, ME, TWO, True)
    assert each() == (UNKNOWN, YES)
    long_up.later(0.5)
    playing.asked(PC, ME, ONE, True)
    assert each() == (YES, YES)
    # And where One is not in the game, that is known some minutes later.
    long_up.the_site_starts()
    asks(long_up, 5, (LAPTOP, TWO, True))
    assert each() == (UNKNOWN, YES)
    asks(long_up, 2, (LAPTOP, TWO, True))
    assert each() == (NO, YES)


def test_an_older_plugin_is_understood_by_how_often_it_asks(long_up):
    playing.asked(PC, ME, ONE, None)
    assert each() == (UNKNOWN, NO)
    asks(long_up, 1, (PC, ONE, None))
    assert each() == (YES, NO)
    asks(long_up, 30, (PC, ONE, None))
    assert each() == (YES, NO)
    # Another one enters the game there, and it asks at once.
    long_up.later(seconds=20)
    playing.asked(PC, ME, TWO, None)
    assert each() == (NO, YES)
    asks(long_up, 5, (PC, TWO, None))
    # The game is shut.
    asks(long_up, 5, (PC, TWO, None), every=300)
    stopped = playing.of(ME, TWO)
    assert each() == (NO, NO)
    # Next is pressed in EDMC, twice, with the game shut.
    for _ in range(2):
        long_up.later(seconds=5)
        playing.asked(PC, ME, TWO, None, by_itself=False)
    asks(long_up, 30, (PC, TWO, None), every=300)
    assert playing.of(ME, TWO) == stopped
    # It has only ever asked with the game shut, since the site was started.
    long_up.the_site_starts()
    playing.asked(PC, ME, TWO, None)
    assert each() == (UNKNOWN, UNKNOWN)
    asks(long_up, 10, (PC, TWO, None), every=300)
    assert each() == (NO, NO)


def test_lines_of_the_game_from_just_now_say_it_too_and_past_journals_do_not(long_up):
    playing.told(PC, ME, ONE, long_up.now - timedelta(days=30))
    playing.told(PC, ME, ONE, None)
    assert each() == (NO, NO)
    playing.told(PC, ME, ONE, long_up.now - timedelta(minutes=1))
    assert each() == (YES, NO)
    long_up.later(3)
    assert each() == (YES, NO)
    long_up.later(2)
    assert each() == (NO, NO)


def test_two_games_on_one_pc_are_both_played(long_up):
    """EDMC follows the one that was started last; the plugin sends the lines of both."""
    for _ in range(10):
        asks(long_up, 1, (PC, TWO, True))
        playing.told(PC, ME, ONE, long_up.now)
        assert each() == (YES, YES)
    assert sorted(playing.on(PC)) == [ONE, TWO]


def test_a_cancelled_key_is_nobodys_seat(long_up):
    asks(long_up, 2, (PC, ONE, True))
    playing.forget(PC)
    assert each() == (NO, NO) and playing.who(ME) == ""


def test_whatever_happens_who_entered_the_game_last_plays_and_nobody_is_left_behind(long_up):
    """Every order of four things on one PC, with either plugin."""
    def enters(fid, says):
        playing.asked(PC, ME, fid, True if says else None)

    def shut(says):
        fid = playing._flying.get(PC)
        long_up.later(0 if says else 5)
        playing.asked(PC, ME, fid, False if says else None)

    def lines():
        fid = playing._flying.get(PC)
        if fid:
            playing.told(PC, ME, fid, long_up.now - timedelta(seconds=30))

    for says in (True, False):
        things = {"one": lambda: enters(ONE, says), "two": lambda: enters(TWO, says), "shut": lambda: shut(says), "lines": lines}
        for order in itertools.product(things, repeat=4):
            long_up.the_site_starts()
            long_up.later(60)
            for thing in order:
                long_up.later(seconds=61)
                things[thing]()
                assert len(playing.on(PC)) <= 1, (says, order)
            changed = [thing for thing in order if thing != "lines"]
            if says and changed:
                assert playing.on(PC) == {"one": [ONE], "two": [TWO], "shut": []}[changed[-1]], order
