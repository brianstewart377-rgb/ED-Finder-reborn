"""What the EDMC plugin's tracker window shows (Haul, step 10): the builds the
member chose, added up as the Haul page adds them up.

The sums are ``builds.load``'s own. This only picks which of them the window
asked for, and counts trips at the ship of the commander who is flying.

An answer is kept for a few seconds for the member it is for, since a window may
ask more often than anything changes. It is thrown away the moment that member's
plugin sends something the site keeps (``changed``, called by
routers/plugin_events.py), which is when the window asks, or ticks a build on
the page (routers/member_marks.py). What changes another
way (a figure typed on the page, Frontier's own list) is seen when the few
seconds are over. The API is one process, so one list is enough.
"""
from __future__ import annotations

import time
import uuid
from collections.abc import Callable, Collection, Hashable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Optional, Union

from edfinder_api import member_marks

from . import builds, readings

LAST, ALL, TICKED = "last", "all", "ticked"
# A build nobody has ticked or unticked, and that is not a port, counts for as
# long as its list is no older than this: STALE_AFTER_DAYS of the page
# (features/haul/haul.ts).
COUNTS_FOR = timedelta(days=14)


@dataclass(frozen=True)
class Ticks:
    """The builds ticked in Haul, by the page's own rule (``countedIds``, and one
    file of cases holds both to it): the member's tick where there is one, else
    every port, and every other build whose list is not old. A finished one only
    when they have put it back, and one shared with them when they have ticked
    it."""
    ticks: Mapping[str, str]
    put_back: Collection[str]
    now: datetime

    def __call__(self, build: builds.Build) -> bool:
        if build.told is not None and not build.told.mine:
            return build.told.helping
        market = str(build.market_id)
        if build.standing_at is not None and market not in self.put_back:
            return False
        tick = self.ticks.get(market)
        if tick is not None:
            return tick == "on"
        return build.becomes_port is True or self.now - build.read_at <= COUNTS_FOR


Asked = Union[str, tuple[int, ...], Ticks]


async def ticks_of(conn: Any, account_id: uuid.UUID) -> Ticks:
    """What the member has ticked. Before migration 057 that is known only in
    their browser: then it is as if they had ticked nothing."""
    marks = await member_marks.load(conn, account_id, ["build", "finished"]) if await member_marks.ready(conn) else {}
    return Ticks(marks.get("build", {}), marks.get("finished", {}), datetime.now(timezone.utc))


@dataclass(frozen=True)
class Chosen:
    """The builds counted, what they need between them, and how far along they are."""
    counted: frozenset[int]
    table: builds.Table
    progress: float
    hold_size_t: Optional[int]
    trips: Optional[int]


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


def chosen(found: builds.Haul, asked: Asked, fid: Optional[str]) -> Chosen:
    """``found`` was loaded counting the builds in ``asked``, or all of them.
    When none of those asked for is still being built, or for LAST, it is the
    one the member docked at last."""
    listed = {one.market_id: one for one in (*listed_in(found), *back_in(found, asked))}
    if isinstance(asked, Ticks):
        counted = frozenset(market for market, one in listed.items() if asked(one))
    else:
        counted = frozenset(listed) if asked == ALL else frozenset(listed) & frozenset(() if asked == LAST else asked)
    table = found.together
    if not counted and listed:
        first = last_of(listed.values())
        counted, table = frozenset({first.market_id}), first.table
    only = listed[next(iter(counted))] if len(counted) == 1 else None
    hold = hold_of(found, fid)
    return Chosen(counted, table, only.progress if only is not None else progress_of(table), hold,
                  builds.trips(table.left_t, hold))


class Kept:
    """Each member's last few answers, for a moment."""

    SECONDS = 30.0
    EACH = 8

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self.clock = clock
        self.members: dict[uuid.UUID, dict[Hashable, tuple[float, Any]]] = {}

    def of(self, account: uuid.UUID) -> dict[Hashable, tuple[float, Any]]:
        """The member's own answers. Take this before reading the database and
        ``put`` into it after: if something changed meanwhile it has been let go
        of, and the answer that missed the change is kept nowhere."""
        return self.members.setdefault(account, {})

    def get(self, mine: dict[Hashable, tuple[float, Any]], question: Hashable) -> Optional[Any]:
        until, answer = mine.get(question, (0.0, None))
        return answer if self.clock() < until else None

    def put(self, mine: dict[Hashable, tuple[float, Any]], question: Hashable, answer: Any) -> None:
        if len(mine) >= self.EACH:
            mine.clear()
        mine[question] = (self.clock() + self.SECONDS, answer)

    def changed(self, account: uuid.UUID) -> None:
        self.members.pop(account, None)

    def changed_for_all(self) -> None:
        self.members.clear()


kept = Kept()
changed = kept.changed
changed_for_all = kept.changed_for_all
