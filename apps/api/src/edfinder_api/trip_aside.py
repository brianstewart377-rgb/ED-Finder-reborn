"""The lists that stand behind what EDMC shows a commander, who has one next stop at a
time (my_route.py).

**A planned trip that waits.** Stops to buy at take the trip's place in EDMC, and so does
an errand of a system or two. The trip is kept here as it was in EDMC, and once the last
of those stops is behind the commander, or they take them off, it is back at the stop it
was at.

- Only a trip the member has planned (trips_ahead.py) can wait. One that is changed
  meanwhile comes back as it is then, at the system that was next; where that is no
  longer in it, at the next that is, or else at the count it had. Never past that count:
  what was put in front of it, or came there in another order, has not been flown. One
  that was deleted does not come back.
- What was put among its stops, a claim to buy, its system, a place to sell at, comes back
  with it while it was still ahead: before the same stop of the trip, and at once where it
  was next. A claim lasts 24 hours, so none of these is ever left out or put behind.
- A stop or two put among those that are left are no other list: the trip goes along in
  it, and nothing waits.
- Another planned trip takes its place for good, as it always has.
- It waits for ``WAITS`` at most. After that the shopping simply ends.
- It comes back once: taken off then, nothing is left.

**The list that has just ended.** When a trip comes back after a move, the list that ended
is kept for ``CAN_UNDO``. The next move, if it is one back, has that list there again at
the stop it was left at, under the number it had, and the trip waits as before: whoever
pressed Next by mistake has lost nothing. Any other move, new stops, or taking the trip
off, and it is gone. A trip that came back at its very first stop has nothing behind it to
go back to, so there neither EDMC nor the page offers Back.

Both are in ``v3_private.route_aside`` (migration 066), one row of each at most for a
commander. Until it is applied there is only a mark of the member's
(``v3_private.member_mark``, migration 057) of the kind ``trip_aside``, which no page is
given: as its thing the commander's Frontier ID, the trip's number and the next system's,
and marked with how many stops were behind them. Then what was put in is not kept, and
nothing can be undone. A mark that is there when the table comes still brings its trip back.

Nothing of it is worked out by the plugin, which is told what is there after each move: an
older one shows the trip too.

What is read: the member's own rows here, by the key; while a trip is next in EDMC, or
waits, also their marks of this kind and their planned trips (``trips_ahead.TRIPS_MAX``, 20).
"""
from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import datetime, timedelta
import json
import re
from typing import Any, Final, NamedTuple, Optional
import uuid

from pydantic import BaseModel, ConfigDict, TypeAdapter, ValidationError

from edfinder_api import member_marks, my_route, trips_ahead
from edfinder_api.my_route import ASIDE_TABLE, NOBODY, STOPS_MAX, TRIP, Kept, MyRoute, RouteMove, RouteStop, RouteToSend
from edfinder_api.trips_ahead import TripAhead

WAITS: Final = timedelta(days=14)
CAN_UNDO: Final = timedelta(minutes=30)
WAITING, ENDED = "waits", "ended"
_THING: Final = re.compile(r"(F[1-9][0-9]{0,19})?:([0-9a-f-]{36}):([1-9][0-9]{0,18})\Z")
# How the words begin of what the pages put among a trip's stops: a place to sell at
# (exobiology/selling.ts), a claim to buy and its system (claims/go-and-claim.ts).
PUT_IN: Final = ("Sell ", "Buy the claim at ", "Place the beacon within ")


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


class StopAside(RouteStop):
    # Not a stop of the trip itself: it was put among them.
    put_in: bool = False


_STOPS: Final[TypeAdapter[list[StopAside]]] = TypeAdapter(list[StopAside])


class Aside(NamedTuple):
    """A planned trip that waits."""

    fid: str
    trip_id: uuid.UUID
    # Of the trip's own: the one that was next, if any was left, and how many were behind.
    next_system: Optional[str]
    done: int
    # What was still ahead, in order. Nothing in one that a mark has kept.
    ahead: Sequence[StopAside] = ()

    @property
    def thing(self) -> str:
        return f"{self.fid}:{self.trip_id}:{self.next_system}"

    @property
    def put_in(self) -> list[StopAside]:
        return [stop for stop in self.ahead if stop.put_in]

    def place_in(self, trip: TripAhead) -> int:
        """The stop it comes back to: where the next one of its own is now, but never past
        as many as were behind them. Whatever was put before that one meanwhile, or came there
        when the rest was put in another order, is still to be flown."""
        places = {stop.system_id64: at for at, stop in enumerate(trip.stops)}
        own = [self.next_system, *(stop.system_id64 for stop in self.ahead if not stop.put_in)]
        place = min(next((places[system] for system in own if system in places), self.done), self.done)
        # A stop that something put in has the place of was not behind them.
        taken = {stop.system_id64 for stop in self.put_in}
        while 0 < place <= len(trip.stops) and trip.stops[place - 1].system_id64 in taken:
            place -= 1
        # Past the end only with nothing but what was put in still ahead.
        return min(place, len(trip.stops) - (self.next_system is not None))

    def back_in(self, trip: TripAhead) -> RouteToSend:
        """The trip as it is now, with what was put in and still ahead."""
        place = self.place_in(trip)
        places = {stop.system_id64: at for at, stop in enumerate(trip.stops)}
        before: dict[int, list[RouteStop]] = {}
        held: list[RouteStop] = []
        # What was next is next, also where the stop it was put before is gone.
        then = place
        for stop in self.ahead:
            if stop.put_in:
                held.append(RouteStop(**stop.model_dump(exclude={"put_in"})))
            elif stop.system_id64 in places:
                # No later than it was, where the trip has another order now.
                before.setdefault(then if then == place else max(places[stop.system_id64], place), []).extend(held)
                held, then = [], len(trip.stops)
        before.setdefault(then, []).extend(held)
        taken = {stop.system_id64 for stop in self.put_in}
        ahead: list[RouteStop] = []
        for at in range(place, len(trip.stops) + 1):
            ahead += before.get(at, [])
            ahead += [_own(stop) for stop in trip.stops[at:at + 1] if stop.system_id64 not in taken]
        # The oldest go where there are too many.
        ahead = ahead[:STOPS_MAX]
        behind = [_own(stop) for stop in trip.stops[:place]][max(0, place + len(ahead) - STOPS_MAX):]
        return RouteToSend(kind=TRIP, done=len(behind), stops=[*behind, *ahead])


def _own(stop: Any) -> RouteStop:
    return RouteStop(system_id64=stop.system_id64, system=stop.system, words=stop.words)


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
    """What is left of a list that is a planned trip; None for any other, and for one with
    nothing left."""
    if route.kind != TRIP or (trip := planned(route.stops, trips)) is None:
        return None
    place = {stop.system_id64: at for at, stop in enumerate(trip.stops)}
    # A list that was sent after the last change of the trip: whatever is not in the trip was
    # put in. Otherwise the member may have taken it off the trip, and then only the words tell.
    as_it_is = trip.changed_at <= route.sent_at

    def put_in(stop: RouteStop) -> bool:
        own = stop.system_id64 in place and stop.words == trip.stops[place[stop.system_id64]].words
        return not own and (as_it_is or (stop.words or "").startswith(PUT_IN))
    left = [StopAside(**stop.model_dump(), put_in=put_in(stop)) for stop in route.stops[route.done:]]
    ahead = [stop for stop in left if stop.put_in or stop.system_id64 in place]
    if not ahead:
        return None
    following = next((stop.system_id64 for stop in ahead if not stop.put_in), None)
    return Aside(fid, trip.trip_id, following, len(trip.stops) if following is None else place[following], ahead)


async def ready(conn: Any) -> bool:
    return await member_marks.ready(conn) and await trips_ahead.ready(conn)


async def _rows(conn: Any, account_id: uuid.UUID, why: str, lasts: timedelta) -> list[Any]:
    return await conn.fetch(
        f"SELECT journal_fid, trip_id, route_id, kind, stops, stops_done, aside_at FROM {ASIDE_TABLE} "
        "WHERE owner_account_id = $1 AND why = $2 AND aside_at > now() - $3::interval", account_id, why, lasts)


def _stops(row: Any) -> list[StopAside]:
    return _STOPS.validate_python(json.loads(row["stops"]) if isinstance(row["stops"], str) else row["stops"])


async def _put(conn: Any, account_id: uuid.UUID, fid: str, why: str, route: MyRoute, stops: Sequence[RouteStop], done: int,
               trip_id: Optional[uuid.UUID] = None) -> None:
    await conn.execute(
        f"""
        INSERT INTO {ASIDE_TABLE} (owner_account_id, journal_fid, why, trip_id, route_id, kind, stops, stops_done, aside_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, now())
        ON CONFLICT (owner_account_id, journal_fid, why) DO UPDATE
           SET trip_id = excluded.trip_id, route_id = excluded.route_id, kind = excluded.kind, stops = excluded.stops,
               stops_done = excluded.stops_done, aside_at = excluded.aside_at
        """, account_id, fid, why, trip_id, route.route_id, route.kind,
        [stop.model_dump(exclude_defaults=True) for stop in stops], done)


async def _kept(conn: Any, where: Kept, account_id: uuid.UUID) -> list[Aside]:
    """The trips that wait: one for each commander, the newest."""
    found: list[tuple[datetime, Aside]] = []
    for row in await conn.fetch(
            f"SELECT thing, mark, changed_at FROM {member_marks.TABLE} "
            "WHERE owner_account_id = $1 AND kind = $2 AND changed_at > now() - $3::interval",
            account_id, member_marks.TRIP_ASIDE, WAITS):
        read = _THING.match(row["thing"])
        if read is not None and row["mark"].isdecimal():
            found.append((row["changed_at"], Aside(read[1] or NOBODY, uuid.UUID(read[2]), read[3], int(row["mark"]))))
    for row in await _rows(conn, account_id, WAITING, WAITS) if where.aside else ():
        try:
            ahead = _stops(row)
        except ValidationError:  # as a later build has made it
            continue
        following = next((stop.system_id64 for stop in ahead if not stop.put_in), None)
        found.append((row["aside_at"], Aside(row["journal_fid"], row["trip_id"], following, row["stops_done"], ahead)))
    newest: dict[str, Aside] = {}
    for _, one in sorted(found, key=lambda one: one[0], reverse=True):
        newest.setdefault(one.fid, one)
    return list(newest.values())


async def _forget(conn: Any, where: Kept, account_id: uuid.UUID, fid: str) -> None:
    """The trip that waits for this commander."""
    await conn.execute(f"DELETE FROM {member_marks.TABLE} WHERE owner_account_id = $1 AND kind = $2 "
                       "AND split_part(thing, ':', 1) = $3", account_id, member_marks.TRIP_ASIDE, fid)
    if where.aside:
        await conn.execute(f"DELETE FROM {ASIDE_TABLE} WHERE owner_account_id = $1 AND journal_fid = $2 AND why = $3",
                           account_id, fid, WAITING)


async def _no_way_back(conn: Any, where: Kept, account_id: uuid.UUID, fid: Optional[str]) -> None:
    """Something else has happened since the last list ended."""
    if where.aside:
        await conn.execute(f"DELETE FROM {ASIDE_TABLE} "
                           "WHERE owner_account_id = $1 AND journal_fid = ANY($2::text[]) AND why = $3", account_id, [fid or NOBODY, NOBODY], ENDED)


async def _set_aside(conn: Any, where: Kept, account_id: uuid.UUID, now: MyRoute, kept: Aside) -> None:
    if not where.aside and kept.next_system is None:
        return
    await _forget(conn, where, account_id, kept.fid)
    if where.aside:
        await _put(conn, account_id, kept.fid, WAITING, now, kept.ahead, kept.done, kept.trip_id)
    else:
        await conn.execute(
            f"INSERT INTO {member_marks.TABLE} (owner_account_id, kind, thing, mark, changed_at) "
            "VALUES ($1, $2, $3, $4, now())", account_id, member_marks.TRIP_ASIDE, kept.thing, str(kept.done))


async def before_sending(conn: Any, where: Kept, account_id: uuid.UUID, route: RouteToSend, fid: str) -> None:
    """These stops are about to take the place of what the commander has. Call it in the
    transaction that sends them, first."""
    if not where.each or not await ready(conn):
        return
    await _no_way_back(conn, where, account_id, fid)
    trips = await trips_ahead.load(conn, account_id)
    if route.kind == TRIP and planned(route.stops, trips) is not None:
        await _forget(conn, where, account_id, fid)
        return
    lists = await my_route.load(conn, where, account_id)
    now = next((one for whose in (fid or None, None) for one in lists if one.commander == whose), None)
    if now is None or not _unfinished(now) or (route.kind == TRIP and goes_along(now, route.stops)):
        return
    kept = to_keep(now, trips, fid)
    if kept is not None:
        await _set_aside(conn, where, account_id, now, kept)


async def bring_back(conn: Any, where: Kept, account_id: uuid.UUID, fid: Optional[str]) -> bool:
    """The commander's trip that waits is their list again, if it is still there. Call it
    in the transaction that ended the list before it."""
    if not where.each or not await ready(conn):
        return False
    waits = {one.fid: one for one in await _kept(conn, where, account_id)}
    aside = waits.get(fid or NOBODY) or waits.get(NOBODY)
    if aside is None:
        return False
    await _forget(conn, where, account_id, aside.fid)
    trip = next((one for one in await trips_ahead.load(conn, account_id) if one.trip_id == aside.trip_id), None)
    if trip is None or not trip.stops:
        return False
    await my_route.send(conn, where, account_id, aside.back_in(trip), fid or NOBODY)
    return True


async def after_a_move(conn: Any, where: Kept, account_id: uuid.UUID, asked: RouteMove) -> bool:
    """A list has been moved: with its last stop behind them, the trip that waits is back."""
    moved = next((one for one in await my_route.load(conn, where, account_id) if one.route_id == asked.route_id), None)
    if moved is None:
        return False
    await _no_way_back(conn, where, account_id, moved.commander)
    if _unfinished(moved) or not await bring_back(conn, where, account_id, moved.commander):
        return False
    if where.aside:
        await _put(conn, account_id, moved.commander or NOBODY, ENDED, moved, moved.stops, asked.was)
    return True


async def undo(conn: Any, where: Kept, account_id: uuid.UUID, asked: RouteMove) -> bool:
    """One back, straight after a list has ended and the trip came back: that list is there
    again where it was, and the trip waits. False for any other move, with nothing changed."""
    if not where.aside or asked.done != asked.was - 1 or not await ready(conn):
        return False
    ended = {row["journal_fid"]: row for row in await _rows(conn, account_id, ENDED, CAN_UNDO)}
    now = next((one for one in await my_route.load(conn, where, account_id)
                if one.route_id == asked.route_id and one.done == asked.was), None) if ended else None
    if now is None:
        return False
    fid = now.commander or NOBODY
    row = ended.get(fid) or ended.get(NOBODY)
    kept = to_keep(now, await trips_ahead.load(conn, account_id), fid)
    if row is None or kept is None:
        return False
    try:
        before = RouteToSend(kind=row["kind"], done=row["stops_done"],
                             stops=[RouteStop(**stop.model_dump(exclude={"put_in"})) for stop in _stops(row)])
    except ValidationError:
        return False
    await _no_way_back(conn, where, account_id, fid)
    await _set_aside(conn, where, account_id, now, kept)
    await my_route.send(conn, where, account_id, before, fid, row["route_id"])
    return True


async def take_off(conn: Any, where: Kept, account_id: uuid.UUID, route_id: uuid.UUID) -> bool:
    """Take a list off. True when the trip that waited behind it is there now."""
    gone = next((one for one in await my_route.load(conn, where, account_id) if one.route_id == route_id), None)
    if gone is None:
        return False
    await _no_way_back(conn, where, account_id, gone.commander)
    await my_route.take_off(conn, where, account_id, route_id)
    return await bring_back(conn, where, account_id, gone.commander)


async def waiting(conn: Any, where: Kept, account_id: uuid.UUID, routes: Iterable[MyRoute],
                  ) -> tuple[list[TripWaiting], list[uuid.UUID]]:
    """The trips that wait, and which of the lists would wait if others took their place."""
    trips_next = [one for one in routes if one.kind == TRIP and _unfinished(one)]
    if not where.each or not await ready(conn):
        return [], []
    kept = await _kept(conn, where, account_id)
    if not kept and not trips_next:
        return [], []
    trips = await trips_ahead.load(conn, account_id)
    known = {trip.trip_id: trip for trip in trips if trip.stops}
    would = [(one.route_id, to_keep(one, trips, NOBODY)) for one in trips_next]
    return ([TripWaiting(commander=one.fid or None, trip_id=one.trip_id, name=known[one.trip_id].name,
                         done=min(one.place_in(known[one.trip_id]), len(known[one.trip_id].stops) - 1),
                         stops=len(known[one.trip_id].stops))
             for one in kept if one.trip_id in known],
            # A mark alone does not keep one with nothing but what was put in left.
            [number for number, one in would if one is not None and (where.aside or one.next_system is not None)])
