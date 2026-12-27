"""The trips a member is planning (``/api/v1/trips-ahead``). See
edfinder_api/trips_ahead.py.

- ``GET``: all of them, and where their systems are.
- ``POST``: a new one.
- ``PUT /{trip_id}``: its name, its systems and their order, sent with the
  version that was changed. When it has changed since, nothing is written and
  the answer holds what is there now.
- ``DELETE /{trip_id}``: delete it.

Each says whether it has been flown, by the flight log and by what EDMC has.

Only the signed-in member's own, always.
"""
from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime, timezone
from typing import Annotated, Any, Optional
import uuid

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api import changes, my_route, trip_aside, trips_ahead
from edfinder_api.auth import AuthenticatedUser, get_request_user, require_same_origin
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.haul.colonies import places
from edfinder_api.journal import trips as flight_trips
from edfinder_api.journal.flight_log import SOL_ID64
from edfinder_api.trips_ahead import TripAhead, TripAheadPlan
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/trips-ahead", tags=["trips"])

NOT_READY = "Planned trips are not ready on this site yet."
FULL = f"You have {trips_ahead.TRIPS_MAX} planned trips, which is the most. Delete one first."
PRIVATE = {"Cache-Control": "private, no-store"}


class TripPlace(BaseModel):
    model_config = ConfigDict(extra="forbid")

    x: float
    y: float
    z: float


# By the system's number, as text. A system the galaxy data does not place is left out.
Places = Annotated[dict[str, TripPlace], Field(default_factory=dict)]


class TripsAhead(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False until the site's database has a place for them.
    ready: bool
    # The last changed first.
    trips: list[TripAhead] = Field(default_factory=list)
    places: Places


class TripAheadChange(TripAheadPlan):
    # The version this was changed from, as the site last gave it.
    was: int = Field(ge=1)


class TripAheadSaved(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False: it has changed since, or is gone, and nothing was written.
    saved: bool
    # What is kept now; none when it is not there any more.
    now: Optional[TripAhead] = None
    places: Places


async def _member(request: Request) -> AuthenticatedUser:
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    return user


async def _places(conn: Any, galaxy: Optional[str], trips: Iterable[TripAhead]) -> dict[str, TripPlace]:
    # A place that is not known is kept as Sol's.
    found = await places(conn, galaxy, trips_ahead.systems_of(trips))
    return {str(id64): TripPlace(x=one.x, y=one.y, z=one.z) for id64, one in found.items()
            if one.x or one.y or one.z or id64 == SOL_ID64}


async def _with_flown(conn: Any, account_id: uuid.UUID, trips: list[TripAhead]) -> list[TripAhead]:
    where = await my_route.kept(conn)
    done = [one for one in await my_route.load(conn, where, account_id)
            if one.kind == my_route.TRIP and one.done >= len(one.stops)] if where is not None else []
    in_edmc = set()
    for one in done:
        trip, behind = trip_aside.planned(one.stops, trips), {stop.system_id64 for stop in one.stops}
        if trip is not None and behind.issuperset(stop.system_id64 for stop in trip.stops):
            in_edmc.add(trip.trip_id)
    ended = await flight_trips.plans_flown(conn, account_id, datetime.now(timezone.utc).date())
    return trips_ahead.with_flown(trips, ended, in_edmc)


@router.get("", response_model=TripsAhead, operation_id="getTripsAhead")
async def get_trips_ahead(request: Request, response: Response, pool: asyncpg.Pool = Depends(get_pool)) -> TripsAhead:
    user = await _member(request)
    response.headers.update(PRIVATE)
    galaxy = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        if not await trips_ahead.ready(conn):
            return TripsAhead(ready=False)
        trips = await _with_flown(conn, user.account_id, await trips_ahead.load(conn, user.account_id))
        return TripsAhead(ready=True, trips=trips, places=await _places(conn, galaxy, trips))


@router.post("", response_model=TripAheadSaved, operation_id="addTripAhead")
@limiter.limit("30/minute")
@changes.says(changes.NOTES)
async def add_trip_ahead(request: Request, body: TripAheadPlan,
                         pool: asyncpg.Pool = Depends(get_pool)) -> TripAheadSaved:
    require_same_origin(request)
    user = await _member(request)
    galaxy = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        if not await trips_ahead.ready(conn):
            raise HTTPException(503, NOT_READY)
        try:
            async with conn.transaction():
                made = await trips_ahead.add(conn, user.account_id, body)
        except trips_ahead.NoRoom:
            raise HTTPException(409, FULL) from None
        return TripAheadSaved(saved=True, now=made, places=await _places(conn, galaxy, [made]))


@router.put("/{trip_id}", response_model=TripAheadSaved, operation_id="changeTripAhead")
@limiter.limit("120/minute")
@changes.says(changes.NOTES)
async def change_trip_ahead(request: Request, trip_id: uuid.UUID, body: TripAheadChange,
                            pool: asyncpg.Pool = Depends(get_pool)) -> TripAheadSaved:
    require_same_origin(request)
    user = await _member(request)
    galaxy = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        if not await trips_ahead.ready(conn):
            raise HTTPException(503, NOT_READY)
        saved, now = await trips_ahead.change(conn, user.account_id, trip_id, body.was, body)
        if now is not None:
            now, = await _with_flown(conn, user.account_id, [now])
        return TripAheadSaved(saved=saved, now=now, places=await _places(conn, galaxy, [now] if now else []))


@router.delete("/{trip_id}", status_code=204, operation_id="removeTripAhead")
@limiter.limit("30/minute")
@changes.says(changes.NOTES)
async def remove_trip_ahead(request: Request, trip_id: uuid.UUID, pool: asyncpg.Pool = Depends(get_pool)) -> None:
    require_same_origin(request)
    user = await _member(request)
    async with pool.acquire() as conn:
        if not await trips_ahead.ready(conn):
            raise HTTPException(503, NOT_READY)
        await trips_ahead.remove(conn, user.account_id, trip_id)
