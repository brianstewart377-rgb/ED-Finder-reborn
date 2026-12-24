"""Who of a member's commanders is playing now, and on which PC.

Known from the plugin, and by no box: once a minute while the game runs it asks
whether there are stops for the commander who is flying (routers/my_route.py), at
once when that is another one, and every five minutes with the game shut. A PC is
known by its plugin key. Whoever enters the game there has taken the place of the
one before.

From 0.14.0 the plugin says with that question whether the game runs, and asks at
once when it is started and shut: then it is exact. Of an older one two questions
close together say it, or lines of the game from just now; with the game shut its
questions are too far apart, and it is known some minutes late.

It is held in memory and nowhere else (the API is one process, haul/tracker.py):
the commander's Frontier ID, since when, and the last time heard. After a start of
the API every plugin has asked again within some minutes. Until then it is "not
known" of a commander, which is not the same as not playing: a page stays as it is.

What a page makes of it is one rule, in the web's ``last-seen.ts``.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Optional
import uuid

# Without another word they play for so long: a question that got lost, and the one
# after it a minute later, may be missing. A PC that sleeps is known by it.
HOLDS = timedelta(minutes=3)
# Closer together than this an older plugin asks only while the game runs.
CLOSE = timedelta(seconds=100)
# Lines of the game from longer ago than this are of the past.
JUST_NOW = timedelta(minutes=5)
# With the game shut it asks every five minutes, and after two failures it waits as
# long: by then every plugin has been heard.
ALL_HEARD = timedelta(minutes=6)


@dataclass(frozen=True)
class Plays:
    """Of one commander."""
    now: bool
    # Since when they play, or do not.
    since: datetime
    # The PC they play on, by its key.
    pc: Optional[uuid.UUID] = None


@dataclass
class _Seat:
    """One commander at one PC."""
    account: uuid.UUID
    since: datetime
    # They play until then, unless something more is heard, or did until then. None:
    # not known yet.
    until: Optional[datetime] = None
    # When the plugin asked for them last, and whether that says if the game runs.
    asked: Optional[datetime] = None
    says: bool = False

    def plays(self, now: datetime) -> bool:
        return self.until is not None and self.until > now

    def on(self, now: datetime, until: datetime) -> None:
        if not self.plays(now):
            self.since = now
        self.until = max(until, self.until or until)

    def off(self, now: datetime) -> None:
        self.until = min(now, self.until or now)


# By the PC and the commander: some for each PC.
_seats: dict[tuple[uuid.UUID, str], _Seat] = {}
# Whom the plugin on this PC asked for last.
_flying: dict[uuid.UUID, str] = {}
_started = datetime.now(timezone.utc)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def asked(key: uuid.UUID, account: uuid.UUID, fid: Optional[str], runs: Optional[bool], by_itself: bool = True) -> None:
    """The plugin on this PC has asked for the stops of this commander; none: nobody
    has entered the game since EDMC was started. ``runs``: the game, where it says so.
    ``by_itself``: nobody has pressed anything for it."""
    now = _now()
    before = _flying.get(key)
    another = before is not None and before != fid
    if before is not None and another and (fid is not None or runs is False):
        # Whoever enters the game has taken the other one's place.
        left = _seats[key, before]
        left.off(now)
        left.says = False
    if fid is None:
        return
    _flying[key] = fid
    seat = _seats.setdefault((key, fid), _Seat(account, now))
    seat.says = runs is not None
    if runs is False:
        seat.off(now)
    elif runs or another or (by_itself and seat.asked is not None and now - seat.asked < CLOSE):
        seat.on(now, now + HOLDS)
    elif by_itself and seat.asked is not None and seat.until is None:
        seat.off(now)
    if by_itself or seat.asked is None:
        seat.asked = now


def told(key: uuid.UUID, account: uuid.UUID, fid: str, newest: Optional[datetime]) -> None:
    """Lines of the game have come from this PC, the newest from then. It can be the
    other one of two games on one PC, of which the plugin does not ask. Where it says
    whether the game runs that is believed: the last lines come after the game is shut."""
    now = _now()
    if newest is None or now - newest > JUST_NOW:
        return
    seat = _seats.setdefault((key, fid), _Seat(account, now))
    late = seat.until is not None and not seat.plays(now) and newest <= seat.until
    if seat.plays(now) or not (seat.says or late):
        seat.on(now, newest + JUST_NOW)


def forget(key: uuid.UUID) -> None:
    """The key was cancelled."""
    _flying.pop(key, None)
    for mine in [one for one in _seats if one[0] == key]:
        del _seats[mine]


def of(account: uuid.UUID, fid: str) -> Optional[Plays]:
    """None while it is not known."""
    now = _now()
    mine = [(key, seat) for (key, whose), seat in _seats.items() if whose == fid and seat.account == account]
    playing = [Plays(True, seat.since, key) for key, seat in mine if seat.plays(now)]
    if playing:
        return max(playing, key=lambda one: one.since)
    if any(seat.until is None and seat.asked is not None and now - seat.asked < ALL_HEARD for _, seat in mine) or (
            not mine and now - _started < ALL_HEARD):
        return None
    return Plays(False, max((seat.until or seat.since for _, seat in mine), default=_started))


def is_on(account: uuid.UUID, fid: str) -> bool:
    plays = of(account, fid)
    return plays is not None and plays.now


def on(key: uuid.UUID) -> list[str]:
    """Who plays on this PC now, by their Frontier IDs."""
    now = _now()
    return [fid for (pc, fid), seat in _seats.items() if pc == key and seat.plays(now)]


def who(account: uuid.UUID) -> str:
    """Another text whenever another of the member's commanders plays, or one plays no
    more: also when that is only known by time going on. For a page that asks whether
    anything has changed. Empty: nobody plays."""
    now = _now()
    return " ".join(sorted("%s@%d" % (fid, seat.since.timestamp()) for (_, fid), seat in _seats.items()
                           if seat.account == account and seat.plays(now)))
