"""The trips a member is planning (``v3_private.trip_ahead``, migration 059).

A list of systems to visit, in order, with a name. The order is worked out in
the browser, which asks here only where the systems are. A list is flown by
sending it to EDMC as the route (edfinder_api/my_route.py).

Every statement names the member whose list it is. Two devices may have the
same one open: a change says which version it was made to, and is written only
when that is still the one kept; otherwise the caller is given what is there.

Until migration 059 has been applied the table is missing; ``ready`` says so.
"""
from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping
from datetime import date, datetime
import json
from typing import Annotated, Any, NamedTuple, Optional
import uuid

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from edfinder_api.my_route import Name, SystemNumber, Words

TABLE = "v3_private.trip_ahead"
STOPS_MAX = 100
# An evening's flying is a trip, and a flown one stays until the member deletes it.
TRIPS_MAX = 100

TripName = Annotated[str, StringConstraints(min_length=1, max_length=80, strip_whitespace=True,
                                            pattern=r"^[^\x00-\x1f\x7f]+$")]


class TripAheadStop(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system_id64: SystemNumber
    system: Name
    # What to do there, where it came with some words: "Stratum Tectonicas on D 4 and D 6".
    words: Optional[Words] = None


class TripAheadPlan(BaseModel):
    """What the member can change of one."""

    model_config = ConfigDict(extra="forbid")

    name: TripName
    # Each system once.
    stops: list[TripAheadStop] = Field(default_factory=list, max_length=STOPS_MAX)
    # Whether the last stays the last when the others are put in order.
    ends_there: bool = False

    @field_validator("stops")
    @classmethod
    def _each_once(cls, stops: list[TripAheadStop]) -> list[TripAheadStop]:
        if len({stop.system_id64 for stop in stops}) != len(stops):
            raise ValueError("a system is in the list twice")
        return stops


class TripAhead(TripAheadPlan):
    trip_id: uuid.UUID
    version: int
    changed_at: datetime
    # It is behind the member, and nothing was planned in it since: a system for a trip goes into
    # another one (``with_flown``).
    flown: bool = False


class Saved(NamedTuple):
    saved: bool
    # None: it is not there any more.
    now: Optional[TripAhead]


class NoRoom(Exception):
    """The member has as many trips as there may be."""


async def ready(conn: Any) -> bool:
    """Whether migration 059 has made the table."""
    return bool(await conn.fetchval("SELECT to_regclass($1) IS NOT NULL", TABLE))


def _trip(row: Any) -> TripAhead:
    stops = row["stops"]
    return TripAhead(trip_id=row["trip_id"], name=row["name"], ends_there=row["ends_there"], version=row["version"],
                     changed_at=row["changed_at"], stops=json.loads(stops) if isinstance(stops, str) else stops)


def _stops(plan: TripAheadPlan) -> list[dict]:
    return [stop.model_dump(exclude_none=True) for stop in plan.stops]


async def load(conn: Any, account_id: uuid.UUID) -> list[TripAhead]:
    """All of the member's, the last changed first."""
    return [_trip(row) for row in await conn.fetch(
        """
        SELECT trip_id, name, stops, ends_there, version, changed_at
          FROM v3_private.trip_ahead
         WHERE owner_account_id = $1
         ORDER BY changed_at DESC, trip_id
        """,
        account_id)]


async def add(conn: Any, account_id: uuid.UUID, plan: TripAheadPlan) -> TripAhead:
    """A new one. Run inside a transaction."""
    # One at a time for each member, so that two at once cannot pass the limit.
    await conn.execute("SELECT pg_advisory_xact_lock(hashtext($1))", f"trip-ahead:{account_id}")
    if await conn.fetchval("SELECT count(*) FROM v3_private.trip_ahead WHERE owner_account_id = $1",
                           account_id) >= TRIPS_MAX:
        raise NoRoom
    return _trip(await conn.fetchrow(
        """
        INSERT INTO v3_private.trip_ahead (trip_id, owner_account_id, name, stops, ends_there)
        VALUES ($1, $2, $3, $4::jsonb, $5)
        RETURNING trip_id, name, stops, ends_there, version, changed_at
        """,
        uuid.uuid4(), account_id, plan.name, _stops(plan), plan.ends_there))


async def change(conn: Any, account_id: uuid.UUID, trip_id: uuid.UUID, was: int, plan: TripAheadPlan) -> Saved:
    row = await conn.fetchrow(
        """
        UPDATE v3_private.trip_ahead
           SET name = $4, stops = $5::jsonb, ends_there = $6, version = version + 1, changed_at = clock_timestamp()
         WHERE owner_account_id = $1 AND trip_id = $2 AND version = $3
        RETURNING trip_id, name, stops, ends_there, version, changed_at
        """,
        account_id, trip_id, was, plan.name, _stops(plan), plan.ends_there)
    if row is not None:
        return Saved(True, _trip(row))
    row = await conn.fetchrow(
        "SELECT trip_id, name, stops, ends_there, version, changed_at FROM v3_private.trip_ahead "
        " WHERE owner_account_id = $1 AND trip_id = $2", account_id, trip_id)
    return Saved(False, _trip(row) if row is not None else None)


async def remove(conn: Any, account_id: uuid.UUID, trip_id: uuid.UUID) -> None:
    await conn.execute("DELETE FROM v3_private.trip_ahead WHERE owner_account_id = $1 AND trip_id = $2",
                       account_id, trip_id)


def with_flown(trips: Iterable[TripAhead], ended: Mapping[uuid.UUID, Optional[date]],
               in_edmc: Collection[uuid.UUID]) -> list[TripAhead]:
    """Which of them have been flown. ``ended``: those in the flight log, with the last day of the
    last time, or None for one that is still going (journal/trips.plans_flown). ``in_edmc``: those with
    every stop behind them in EDMC's list, which counts where the flight log has none of it. One
    that was changed after its last day is being planned again; on that day itself it stays flown,
    as the flight log keeps days and not hours."""
    def flown(trip: TripAhead) -> bool:
        if not trip.stops:
            return False
        if trip.trip_id not in ended:
            return trip.trip_id in in_edmc
        last = ended[trip.trip_id]
        return last is not None and trip.changed_at.date() <= last
    return [trip.model_copy(update={"flown": True}) if flown(trip) else trip for trip in trips]


def systems_of(trips: Iterable[TripAhead]) -> set[int]:
    """The systems to look up. A number too large to be one is left out."""
    return {number for trip in trips for number in (int(stop.system_id64) for stop in trip.stops) if number < 1 << 63}
