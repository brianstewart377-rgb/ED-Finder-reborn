"""What the EDMC plugin's tracker window shows (Haul, step 10): the builds the
member chose, added up as the Haul page adds them up.

The sums are ``builds.load``'s own. This only picks which of them the window
asked for, and counts trips at the ship of the commander who is flying. For the
ones ticked on the page the planned builds ticked there are added
(haul/planned.py): an estimate, and said to be one.

An answer is kept for a few seconds for the member it is for, since a window may
ask more often than anything changes. It is kept beside the member's counters
(``counted``, changes.py) as they stood before it was worked out, so one from
before a delivery, a tick or a figure typed on the page is not given again. The API
is one process, so one list is enough.
"""
from __future__ import annotations

import time
import uuid
from collections.abc import Callable, Collection, Hashable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Optional, Union

from edfinder_api import changes, member_marks

from . import builds, planned, readings
from .becomes import COUNTS_FOR

LAST, ALL, TICKED = "last", "all", "ticked"


@dataclass(frozen=True)
class Ticks:
    """The builds ticked in Haul, by the page's own rule (``countedIds``, and one
    file of cases holds both to it): the member's tick where there is one, else
    every build whose list is not old, or that is ``still_on``. A finished one only
    when they have put it back, and one shared with them when they have ticked
    it."""
    ticks: Mapping[str, str]
    put_back: Collection[str]
    now: datetime
    # The planned steps, by their ids. None of them is ticked by itself.
    planned: Collection[str] = ()

    def __call__(self, build: builds.Build) -> bool:
        if build.told is not None and not build.told.mine:
            return build.told.helping
        if build.standing_at is not None and str(build.market_id) not in self.put_back:
            return False
        return self.on(build.market_id, build.read_at, build.still_on)

    def on(self, market_id: int, read_at: datetime, still_on: bool) -> bool:
        """Whether one of the member's own that is still being built counts."""
        tick = self.ticks.get(str(market_id))
        return tick == "on" if tick is not None else not self.forgotten(read_at, still_on)

    def forgotten(self, read_at: datetime, still_on: bool) -> bool:
        """Whether a build has been left so long that it may well be finished
        (``isForgotten`` on the page)."""
        return not still_on and self.now - read_at > COUNTS_FOR


Asked = Union[str, tuple[int, ...], Ticks]


async def ticks_of(conn: Any, account_id: uuid.UUID) -> Ticks:
    """What the member has ticked. Before migration 057 that is known only in
    their browser: then it is as if they had ticked nothing."""
    kinds = ["build", "finished", "planned"]
    marks = await member_marks.load(conn, account_id, kinds) if await member_marks.ready(conn) else {}
    return Ticks(marks.get("build", {}), marks.get("finished", {}), datetime.now(timezone.utc),
                 frozenset(marks.get("planned", {})))


@dataclass(frozen=True)
class Chosen:
    """The builds counted, what they need between them, and how far along they are."""
    counted: frozenset[int]
    table: builds.Table
    progress: float
    hold_size_t: Optional[int]
    trips: Optional[int]
    # The planned ones among them.
    steps: Sequence[planned.Step] = ()


def hold_of(found: builds.Haul, fid: Optional[str]) -> Optional[int]:
    """The hold trips are counted at: the commander's own hauler, else the
    member's. As on the page, a ship too small to haul with is no measure."""
    own = next((one.hold_size_t for one in found.commanders if one.journal_fid == fid), None)
    return own if own is not None and own >= readings.HAULER_HOLD_T else found.hold_size_t


def progress_of(table: builds.Table) -> float:
    """The share of the tonnes delivered: how the game works out a site's own."""
    required = sum(good.required for good in (*table.goods, *table.delivered))
    return (required - table.left_t) / required if required else 0.0


def listed_in(found: builds.Haul) -> list[builds.Build]:
    """The builds the window can show: the member's own, then the ones shared
    with them that they have ticked."""
    return [*found.builds, *(one for one in found.shared if one.told.helping)]


def back_in(found: builds.Haul, asked: Asked) -> list[builds.Build]:
    """The finished builds that are ticked: the member has put them back."""
    return [one for one in found.finished if asked(one)] if isinstance(asked, Ticks) else []


def last_of(listed: Collection[builds.Build]) -> builds.Build:
    """The one the member docked at last. One shared with them has the newest
    list anybody read: it is by their own docking only where it says so, and a
    friend's is no reason to show another build than their own."""
    own = [one for one in listed if one.told is None or one.told.mine or one.told.read_by is None]
    return max(own or listed, key=lambda one: one.read_at)


def chosen(found: builds.Haul, asked: Asked, fid: Optional[str], steps: Sequence[planned.Step] = ()) -> Chosen:
    """``found`` was loaded counting the builds in ``asked``, or all of them.
    When none of those asked for is still being built, or for LAST, it is the
    one the member docked at last. ``steps``: the planned ones that count too."""
    listed = {one.market_id: one for one in (*listed_in(found), *back_in(found, asked))}
    if isinstance(asked, Ticks):
        counted = frozenset(market for market, one in listed.items() if asked(one))
    else:
        counted = frozenset(listed) if asked == ALL else frozenset(listed) & frozenset(() if asked == LAST else asked)
    table = found.together
    if not counted and listed and not steps:
        first = last_of(listed.values())
        counted, table = frozenset({first.market_id}), first.table
    if steps:
        table = planned.added(found, table, steps)
    only = listed[next(iter(counted))] if len(counted) == 1 and not steps else None
    hold = hold_of(found, fid)
    return Chosen(counted, table, only.progress if only is not None else progress_of(table), hold,
                  builds.trips(table.left_t, hold), tuple(steps))


def counted(account: uuid.UUID) -> tuple[int, ...]:
    """How often what these sums are made of has changed for the member."""
    counts = changes.of(account).counts
    return tuple(counts.get(kind, 0) for kind in (changes.HAUL, changes.CARRIERS, changes.MARKS, changes.PLANS))


class Kept:
    """Each member's last few answers, for a moment."""

    SECONDS = 30.0
    EACH = 8

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self.clock = clock
        self.members: dict[uuid.UUID, dict[Hashable, tuple[float, Any]]] = {}

    def of(self, account: uuid.UUID) -> dict[Hashable, tuple[float, Any]]:
        """The member's own answers. ``counted`` is part of each question, taken
        before the database is read: an answer that missed a change is kept as
        what it is, one from before it."""
        return self.members.setdefault(account, {})

    def get(self, mine: dict[Hashable, tuple[float, Any]], question: Hashable) -> Optional[Any]:
        until, answer = mine.get(question, (0.0, None))
        return answer if self.clock() < until else None

    def put(self, mine: dict[Hashable, tuple[float, Any]], question: Hashable, answer: Any) -> None:
        if len(mine) >= self.EACH:
            mine.clear()
        mine[question] = (self.clock() + self.SECONDS, answer)


kept = Kept()
