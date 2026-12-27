"""The lists that stand behind what EDMC shows a commander, who has one next stop at a
time (my_route.py).

**A list that waits.** Stops to buy at take the place of a trip that is on its way in EDMC,
whether it is one the member has planned or a claim to buy and its system alone. And an
errand takes the place of stops to buy at: systems that a page puts next (a claim, a place to
sell samples), and no trip of the member's. What was there is set aside as it is. Once the
last stop of the other list is behind the commander, or they take that off, it is back
exactly as it was: its stops with their words, what was put among them, how many are behind,
and its number, by which the plugin knows what was bought already. As everywhere on the site,
EDMC has what was sent. A planned trip that is changed or deleted on its page meanwhile alters
nothing in it; the page offers to send the changes.

- One list waits at a time. Where a trip waits already, an errand takes the place of the
  shopping before it for good, and the trip is back after the errand.
- An errand in the middle of a trip is put among its stops by the page, and sets nothing aside.
- One of the member's planned trips takes the place of what is there and of what waits.
- It waits for ``WAITS`` at most. After that the other list simply ends.

**The list that has just ended.** When one comes back after a move, the list that ended
is kept for ``CAN_UNDO``. The next move, if it is one back, has that list there again at the
stop it was left at, and the other waits as before: whoever pressed Next by mistake has not
lost it. After any other move, new stops, or taking the list off, it is gone. One that
came back at its very first stop has nothing behind it to go back to, so there neither
EDMC nor the page offers Back.

Both are in ``v3_private.route_aside`` (migration 066), one row of each at most for a
commander. Until it is applied nothing waits: what is sent takes the place of what was there.

Nothing of it is worked out by the plugin, which is told what is there after each move: an
older one shows the trip too. What is read are the member's own rows, by the table's key,
and their planned trips (``trips_ahead.TRIPS_MAX`` at most) for the name of one that waits.
"""
from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import timedelta
from typing import Any, Final, Literal, Optional
import uuid

from pydantic import BaseModel, ConfigDict, Field

from edfinder_api import my_route, trips_ahead
from edfinder_api.my_route import ASIDE_TABLE, BUYING, NOBODY, TRIP, Kept, MyRoute, RouteMove, RouteStop, RouteToSend
from edfinder_api.trips_ahead import TripAhead

WAITS: Final = timedelta(days=14)
CAN_UNDO: Final = timedelta(minutes=30)
WAITING, ENDED = "waits", "ended"


class TripWaiting(BaseModel):
    """What the page says of it."""

    model_config = ConfigDict(extra="forbid")

    # Whose it is; none where that was not said.
    commander: Optional[str] = None
    # A trip, or stops to buy at.
    kind: Literal["buying", "trip"] = "trip"
    # Which of the member's planned trips it is, if it is one of them.
    trip_id: Optional[uuid.UUID] = None
    name: Optional[str] = None
    # How many stops are behind them, and how many there are.
    done: int
    stops: int
    # The systems of those that are behind.
    behind: list[str] = Field(default_factory=list)


def _on_its_way(route: MyRoute) -> bool:
    return route.done < len(route.stops)


def _errand(route: RouteToSend) -> bool:
    """Only what a page puts next, and no stop of a trip."""
    return route.kind == TRIP and all(stop.put_in for stop in route.stops)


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


async def _planned(conn: Any, account_id: uuid.UUID) -> list[TripAhead]:
    return await trips_ahead.load(conn, account_id) if await trips_ahead.ready(conn) else []


async def _put(conn: Any, account_id: uuid.UUID, fid: str, why: str, route: MyRoute, done: int) -> None:
    await conn.execute(
        f"""
        INSERT INTO {ASIDE_TABLE} (owner_account_id, journal_fid, why, route_id, kind, stops, stops_done, aside_at)
        VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, now())
        ON CONFLICT (owner_account_id, journal_fid, why) DO UPDATE
           SET route_id = excluded.route_id, kind = excluded.kind, stops = excluded.stops,
               stops_done = excluded.stops_done, aside_at = excluded.aside_at
        """, account_id, fid, why, route.route_id, route.kind,
        [stop.model_dump(exclude_defaults=True) for stop in route.stops], done)


async def _take(conn: Any, account_id: uuid.UUID, fid: Optional[str], why: str, lasts: timedelta) -> Optional[MyRoute]:
    """What is kept for the commander, or else for nobody in particular; it is there no more.
    None where there is nothing, or it was kept for too long."""
    row = await conn.fetchrow(
        f"""
        DELETE FROM {ASIDE_TABLE}
         WHERE owner_account_id = $1 AND why = $2 AND journal_fid = (
               SELECT max(journal_fid) FROM {ASIDE_TABLE}
                WHERE owner_account_id = $1 AND why = $2 AND journal_fid = ANY($3::text[]))
        RETURNING journal_fid, route_id, kind, stops, stops_done, aside_at AS sent_at, aside_at > now() - $4::interval AS lasts
        """, account_id, why, [fid or NOBODY, NOBODY], lasts)
    return my_route.of_row(row) if row is not None and row["lasts"] else None


async def _show(conn: Any, where: Kept, account_id: uuid.UUID, fid: Optional[str], route: MyRoute) -> None:
    """It is the commander's list again, as it was."""
    await my_route.send(conn, where, account_id, RouteToSend(kind=route.kind, done=route.done, stops=route.stops),
                        fid or NOBODY, route.route_id)


async def before_sending(conn: Any, where: Kept, account_id: uuid.UUID, route: RouteToSend, fid: str) -> None:
    """These stops are about to take the place of what the commander has. Call it in the
    transaction that sends them, first."""
    if not where.aside:
        return
    await _take(conn, account_id, fid, ENDED, CAN_UNDO)
    errand = _errand(route)
    if route.kind == TRIP and not errand:
        if planned(route.stops, await _planned(conn, account_id)) is not None:
            await _take(conn, account_id, fid, WAITING, WAITS)
        return
    lists = [one for one in await my_route.load(conn, where, account_id) if _on_its_way(one)]
    now = next((one for whose in (fid or None, None) for one in lists if one.commander == whose), None)
    # Shopping lets a trip wait, and an errand the shopping, unless something waits behind that.
    if now is not None and now.kind == (BUYING if errand else TRIP) \
            and not (errand and await _something_waits(conn, account_id, fid)):
        await _put(conn, account_id, fid, WAITING, now, now.done)


async def _something_waits(conn: Any, account_id: uuid.UUID, fid: str) -> bool:
    return await conn.fetchval(
        f"SELECT EXISTS (SELECT 1 FROM {ASIDE_TABLE} WHERE owner_account_id = $1 AND why = $2 "
        "AND journal_fid = ANY($3::text[]) AND aside_at > now() - $4::interval)",
        account_id, WAITING, [fid, NOBODY], WAITS)


async def _bring_back(conn: Any, where: Kept, account_id: uuid.UUID, fid: Optional[str]) -> bool:
    waited = await _take(conn, account_id, fid, WAITING, WAITS)
    if waited is not None:
        await _show(conn, where, account_id, fid, waited)
    return waited is not None


async def _there(conn: Any, where: Kept, account_id: uuid.UUID, route_id: uuid.UUID) -> Optional[MyRoute]:
    return next((one for one in await my_route.load(conn, where, account_id) if one.route_id == route_id), None)


async def after_a_move(conn: Any, where: Kept, account_id: uuid.UUID, asked: RouteMove) -> None:
    """A list has been moved: with its last stop behind them, the one that waits is back.
    Call it in the transaction that moved it."""
    moved = await _there(conn, where, account_id, asked.route_id) if where.aside else None
    if moved is None:
        return
    await _take(conn, account_id, moved.commander, ENDED, CAN_UNDO)
    if moved.done == len(moved.stops) and await _bring_back(conn, where, account_id, moved.commander):
        await _put(conn, account_id, moved.commander or NOBODY, ENDED, moved, asked.was)


async def undo(conn: Any, where: Kept, account_id: uuid.UUID, asked: RouteMove) -> bool:
    """One back, straight after a list has ended and the other came back: that list is there
    again where it was, and the other waits. False for any other move, with that one as it is."""
    now = await _there(conn, where, account_id, asked.route_id) if where.aside and asked.done == asked.was - 1 else None
    if now is None or now.done != asked.was or not _on_its_way(now):
        return False
    ended = await _take(conn, account_id, now.commander, ENDED, CAN_UNDO)
    if ended is None:
        return False
    await _put(conn, account_id, now.commander or NOBODY, WAITING, now, now.done)
    await _show(conn, where, account_id, now.commander, ended)
    return True


async def take_off(conn: Any, where: Kept, account_id: uuid.UUID, route_id: uuid.UUID) -> None:
    """Take a list off. The one that waited behind it is there then."""
    gone = await _there(conn, where, account_id, route_id)
    await my_route.take_off(conn, where, account_id, route_id)
    if gone is not None and where.aside:
        await _take(conn, account_id, gone.commander, ENDED, CAN_UNDO)
        await _bring_back(conn, where, account_id, gone.commander)


async def waiting(conn: Any, where: Kept, account_id: uuid.UUID, routes: Iterable[MyRoute],
                  ) -> tuple[list[TripWaiting], list[uuid.UUID]]:
    """The lists that wait, and which of those that are shown would: a trip if stops to buy at took
    its place, and stops to buy at if an errand did."""
    if not where.aside:
        return [], []
    kept = [one for row in await conn.fetch(
        f"SELECT journal_fid, route_id, kind, stops, stops_done, aside_at AS sent_at FROM {ASIDE_TABLE} "
        "WHERE owner_account_id = $1 AND why = $2 AND aside_at > now() - $3::interval ORDER BY journal_fid",
        account_id, WAITING, WAITS) if (one := my_route.of_row(row)) is not None]
    trips = await _planned(conn, account_id) if any(one.kind == TRIP for one in kept) else []
    found = []
    for one in kept:
        trip = planned(one.stops, trips) if one.kind == TRIP else None
        found.append(TripWaiting(commander=one.commander, kind=one.kind, trip_id=trip and trip.trip_id, name=trip and trip.name,
                                 done=one.done, stops=len(one.stops),
                                 behind=[stop.system_id64 for stop in one.stops[:one.done]]))
    taken = {one.commander for one in kept}
    return found, [one.route_id for one in routes if _on_its_way(one)
                   and (one.kind == TRIP or not taken & {one.commander, None})]
