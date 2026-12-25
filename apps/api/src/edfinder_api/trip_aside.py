"""A planned trip that waits while its commander does something else: stops to
buy at take the trip's place in EDMC (my_route.py: a commander has one next stop at
a time), and so does an errand of a system or two. How far they were is kept here,
and once the last of those stops is behind them, or they take them off, the trip is
back at the stop it was at.

- Only a trip the member has planned (trips_ahead.py) can wait: its stops are kept
  there, and not again here. So a trip that is changed meanwhile comes back as it
  is then, at the system that was next; where that is no longer in it, at the count
  it had. One that was deleted does not come back.
- A stop or two put among those that are left (a place to sell at, a claim to buy) are
  no other list: the trip goes along in it, and nothing waits.
- Another planned trip takes its place for good, as it always has.
- It waits for ``WAITS`` at most. After that the shopping simply ends.
- It comes back once: taken off then, nothing is left.

It is a mark of the member's (``v3_private.member_mark``, migration 057) of the
kind ``trip_aside``, which no page is given: as its thing the commander's Frontier
ID, the trip's number and the next system's, and marked with how many stops were
behind them. One for each commander. Nothing of it is worked out by the plugin,
which is told what is there after each move: an older one shows the trip too.

What is read: while a trip is next in EDMC, or waits, the member's own marks of this
kind by the table's key and their planned trips (``trips_ahead.TRIPS_MAX``, 20).
"""
from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import timedelta
import re
from typing import Any, Final, NamedTuple, Optional
import uuid

from pydantic import BaseModel, ConfigDict

from edfinder_api import member_marks, my_route, trips_ahead
from edfinder_api.my_route import NOBODY, TRIP, Kept, MyRoute, RouteStop, RouteToSend
from edfinder_api.trips_ahead import TripAhead

WAITS: Final = timedelta(days=14)
_THING: Final = re.compile(r"(F[1-9][0-9]{0,19})?:([0-9a-f-]{36}):([1-9][0-9]{0,18})\Z")


class TripWaiting(BaseModel):
    """What the page says of it."""

    model_config = ConfigDict(extra="forbid")

    # Whose it is; none where that was not said.
    commander: Optional[str] = None
    trip_id: uuid.UUID
    name: str
    # How many stops are behind them, and how many there are.
    done: int
    stops: int


class Aside(NamedTuple):
    fid: str
    trip_id: uuid.UUID
    next_system: str
    done: int

    @property
    def thing(self) -> str:
        return f"{self.fid}:{self.trip_id}:{self.next_system}"

    def place_in(self, trip: TripAhead) -> int:
        """The stop it comes back to: never past the end."""
        place = next((at for at, stop in enumerate(trip.stops) if stop.system_id64 == self.next_system), self.done)
        return min(place, len(trip.stops) - 1)


def _unfinished(route: Optional[MyRoute]) -> bool:
    return route is not None and route.done < len(route.stops)


def planned(stops: Sequence[RouteStop], trips: Iterable[TripAhead]) -> Optional[TripAhead]:
    """Which planned trip these stops are: the one with the most in common, if all of it is
    among them, whatever else is; or, where it was changed since, more than half of either.
    Of two with as much, the one that ends last: what is put in goes before the rest."""
    place = {stop.system_id64: at for at, stop in enumerate(stops)}
    best, most = None, (0, -1)
    for trip in trips:
        shared = [place[stop.system_id64] for stop in trip.stops if stop.system_id64 in place]
        much = (len(shared), max(shared, default=-1))
        if much > most and (len(shared) == len(trip.stops) or 2 * len(shared) > max(len(place), len(trip.stops))):
            best, most = trip, much
    return best


def goes_along(now: MyRoute, new: Sequence[RouteStop]) -> bool:
    """Whether every stop that is still ahead in a list is in the new one too."""
    return {stop.system_id64 for stop in now.stops[now.done:]} <= {stop.system_id64 for stop in new}


def to_keep(route: MyRoute, trips: Iterable[TripAhead], fid: str) -> Optional[Aside]:
    """How far a list that is a planned trip is; None for any other, and for one that
    has nothing of the trip left."""
    if route.kind != TRIP or (trip := planned(route.stops, trips)) is None:
        return None
    place = {stop.system_id64: at for at, stop in enumerate(trip.stops)}
    following = next((stop.system_id64 for stop in route.stops[route.done:] if stop.system_id64 in place), None)
    return None if following is None else Aside(fid, trip.trip_id, following, place[following])


async def ready(conn: Any) -> bool:
    return await member_marks.ready(conn) and await trips_ahead.ready(conn)


async def _kept(conn: Any, account_id: uuid.UUID) -> list[Aside]:
    found = []
    for row in await conn.fetch(
            f"SELECT thing, mark FROM {member_marks.TABLE} "
            "WHERE owner_account_id = $1 AND kind = $2 AND changed_at > now() - $3::interval ORDER BY changed_at DESC",
            account_id, member_marks.TRIP_ASIDE, WAITS):
        read = _THING.match(row["thing"])
        if read is not None and row["mark"].isdecimal():
            found.append(Aside(read[1] or NOBODY, uuid.UUID(read[2]), read[3], int(row["mark"])))
    return found


async def _forget(conn: Any, account_id: uuid.UUID, fid: str) -> None:
    await conn.execute(f"DELETE FROM {member_marks.TABLE} WHERE owner_account_id = $1 AND kind = $2 "
                       "AND split_part(thing, ':', 1) = $3", account_id, member_marks.TRIP_ASIDE, fid)


async def before_sending(conn: Any, where: Kept, account_id: uuid.UUID, route: RouteToSend, fid: str) -> None:
    """These stops are about to take the place of what the commander has. Call it in the
    transaction that sends them, first."""
    if not where.each or not await ready(conn):
        return
    trips = await trips_ahead.load(conn, account_id)
    if route.kind == TRIP and planned(route.stops, trips) is not None:
        await _forget(conn, account_id, fid)
        return
    lists = await my_route.load(conn, where, account_id)
    now = next((one for whose in (fid or None, None) for one in lists if one.commander == whose), None)
    if now is None or not _unfinished(now) or (route.kind == TRIP and goes_along(now, route.stops)):
        return
    kept = to_keep(now, trips, fid)
    if kept is not None:
        await _forget(conn, account_id, fid)
        await conn.execute(
            f"INSERT INTO {member_marks.TABLE} (owner_account_id, kind, thing, mark, changed_at) "
            "VALUES ($1, $2, $3, $4, now())", account_id, member_marks.TRIP_ASIDE, kept.thing, str(kept.done))


async def bring_back(conn: Any, where: Kept, account_id: uuid.UUID, fid: Optional[str]) -> bool:
    """The commander's trip that waits is their list again, if it is still there. Call it
    in the transaction that ended the list before it."""
    if not where.each or not await ready(conn):
        return False
    aside = next((one for one in await _kept(conn, account_id) if one.fid in (fid or NOBODY, NOBODY)), None)
    if aside is None:
        return False
    await _forget(conn, account_id, aside.fid)
    trip = next((one for one in await trips_ahead.load(conn, account_id) if one.trip_id == aside.trip_id), None)
    if trip is None or not trip.stops:
        return False
    await my_route.send(conn, where, account_id, RouteToSend(
        kind=TRIP, done=aside.place_in(trip),
        stops=[RouteStop(system_id64=stop.system_id64, system=stop.system, words=stop.words) for stop in trip.stops],
    ), fid or NOBODY)
    return True


async def after_a_move(conn: Any, where: Kept, account_id: uuid.UUID, route_id: uuid.UUID) -> bool:
    """A list has been moved on: with its last stop behind them, the trip that waits is back."""
    ended = next((one for one in await my_route.load(conn, where, account_id) if one.route_id == route_id), None)
    if ended is None or _unfinished(ended):
        return False
    return await bring_back(conn, where, account_id, ended.commander)


async def take_off(conn: Any, where: Kept, account_id: uuid.UUID, route_id: uuid.UUID) -> bool:
    """Take a list off. True when the trip that waited behind it is there now."""
    gone = next((one for one in await my_route.load(conn, where, account_id) if one.route_id == route_id), None)
    if gone is None:
        return False
    await my_route.take_off(conn, where, account_id, route_id)
    return await bring_back(conn, where, account_id, gone.commander)


async def waiting(conn: Any, where: Kept, account_id: uuid.UUID, routes: Iterable[MyRoute],
                  ) -> tuple[list[TripWaiting], list[uuid.UUID]]:
    """The trips that wait, and which of the lists would wait if others took their place."""
    trips_next = [one for one in routes if one.kind == TRIP and _unfinished(one)]
    if not where.each or not await ready(conn):
        return [], []
    kept = await _kept(conn, account_id)
    if not kept and not trips_next:
        return [], []
    trips = await trips_ahead.load(conn, account_id)
    known = {trip.trip_id: trip for trip in trips if trip.stops}
    return ([TripWaiting(commander=one.fid or None, trip_id=one.trip_id, name=known[one.trip_id].name,
                         done=one.place_in(known[one.trip_id]), stops=len(known[one.trip_id].stops))
             for one in kept if one.trip_id in known],
            [one.route_id for one in trips_next if to_keep(one, trips, NOBODY) is not None])
