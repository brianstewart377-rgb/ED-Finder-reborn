"""A member's named trips (``/api/v1/journal/trips``): "Trips" in the Map
page's flight log. See edfinder_api/journal/trips.py.

- ``GET``: the member's trips, the newest first; with ``?commander_id=``, one
  commander's.
- ``POST``: name one. ``PUT /{trip}``: another name or other days.
  ``DELETE /{trip}``: forget it; the journals are not touched.
- ``GET /{trip}``: its route and its sums, worked out from the journals now.

Only the signed-in member's own, always. Until migration 046 has been applied
the list says that it is not ready, and the rest answers 503.
"""
from __future__ import annotations

from datetime import date
from typing import Annotated, Any
import uuid

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StringConstraints, model_validator

from edfinder_api.auth import AuthenticatedUser, get_request_user, require_same_origin
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.journal import trips
from edfinder_api.journal.flight_log import NotTheirs
from edfinder_api.routers.v3_journal import NOT_YOUR_COMMANDER, JournalFlightPosition, TimeZone

router = APIRouter(prefix="/api/v1/journal/trips", tags=["v3-journal"])

PRIVATE = {"Cache-Control": "private, no-store"}
NOT_READY = "Trips are not ready on this site yet."
NO_SUCH_TRIP = "You have no such trip."
TOO_MANY = f"You have {trips.MAX_TRIPS} trips, which is the most. Delete one first."
TOO_LONG = "This trip has too many jumps to add up. Give it a later first day."
TOO_SLOW = "Your trip could not be added up right now. Please try again."



def _as_kept(text: Any) -> Any:
    """Without the spaces round it. Half an emoji, as cutting a text off can
    leave, becomes the sign for a character that could not be read: it cannot be
    kept as it is."""
    return text.strip().encode("utf-8", "surrogatepass").decode("utf-8", "replace") if isinstance(text, str) else text


# A name is one line of text. \x00 and its like cannot be kept or read.
TripName = Annotated[str, BeforeValidator(_as_kept), StringConstraints(
    min_length=1, max_length=trips.MAX_NAME, pattern=r"^[^\x00-\x1f\x7f]*$")]
# The game came out in December 2014.
TripDay = Annotated[date, Field(ge=date(2014, 1, 1), le=date(2200, 1, 1))]


class JournalTripDays(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: TripName
    first_day: TripDay
    # The last day is part of the trip. None: it is still going.
    last_day: TripDay | None = None

    @model_validator(mode="after")
    def _in_order(self) -> "JournalTripDays":
        if self.last_day is not None and self.last_day < self.first_day:
            raise ValueError("the last day is before the first")
        return self


class JournalTripNew(JournalTripDays):
    commander_id: uuid.UUID


class JournalTrip(BaseModel):
    model_config = ConfigDict(extra="forbid")

    trip_id: str
    commander_id: str
    name: str
    first_day: date
    last_day: date | None


class JournalTrips(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False until the site's database has a place for them.
    ready: bool
    # The newest first.
    trips: list[JournalTrip]


class JournalTripStop(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system_id64: str | None
    system_name: str | None
    # The arrival. None for where the trip set out from.
    at: str | None
    position: JournalFlightPosition | None
    # Whether the way here from the stop before it is all in the journals.
    joined: bool


class JournalTripFlown(BaseModel):
    model_config = ConfigDict(extra="forbid")

    trip: JournalTrip
    time_zone: str
    jumps: int = Field(ge=0)
    light_years: float = Field(ge=0)
    # Different systems jumped to.
    systems: int = Field(ge=0)
    # Each body once, however often it was scanned.
    bodies_scanned: int = Field(ge=0)
    first_discoveries: int = Field(ge=0)
    # Finished ones.
    samples: int = Field(ge=0)
    earned_cr: int = Field(ge=0)
    # For the map, in the order they were flown.
    route: list[JournalTripStop]
    # The route has one stop in this many: 1 is all of them.
    one_in: int = Field(ge=1)


async def _member(request: Request, response: Response) -> AuthenticatedUser:
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required", headers=PRIVATE)
    response.headers.update(PRIVATE)
    return user


async def _ready(conn: Any) -> None:
    if not await trips.ready(conn):
        raise HTTPException(503, NOT_READY, headers=PRIVATE)


def _shown(trip: trips.Trip) -> JournalTrip:
    return JournalTrip(trip_id=str(trip.trip_id), commander_id=str(trip.commander_id), name=trip.name,
                       first_day=trip.first_day, last_day=trip.last_day)


@router.get("", response_model=JournalTrips, operation_id="getJournalTrips")
@limiter.limit("120/minute")
async def get_journal_trips(
    request: Request, response: Response, commander_id: uuid.UUID | None = None,
    pool: asyncpg.Pool = Depends(get_pool),
) -> JournalTrips:
    """The trips the member has named, for all of their commanders or for one."""
    user = await _member(request, response)
    async with pool.acquire() as conn:
        if not await trips.ready(conn):
            return JournalTrips(ready=False, trips=[])
        try:
            found = await trips.listed(conn, user.account_id, commander_id)
        except NotTheirs as exc:
            raise HTTPException(404, NOT_YOUR_COMMANDER, headers=PRIVATE) from exc
    return JournalTrips(ready=True, trips=[_shown(one) for one in found])


@router.post("", response_model=JournalTrip, status_code=201, operation_id="addJournalTrip")
@limiter.limit("60/minute")
async def add_journal_trip(
    request: Request, response: Response, body: JournalTripNew, pool: asyncpg.Pool = Depends(get_pool),
) -> JournalTrip:
    """Name a trip."""
    user = await _member(request, response)
    require_same_origin(request)
    trip = trips.Trip(uuid.uuid4(), body.commander_id, body.name, body.first_day, body.last_day)
    async with pool.acquire() as conn:
        await _ready(conn)
        try:
            async with conn.transaction():
                await trips.add(conn, user.account_id, trip)
        except NotTheirs as exc:
            raise HTTPException(404, NOT_YOUR_COMMANDER, headers=PRIVATE) from exc
        except trips.TooMany as exc:
            raise HTTPException(409, TOO_MANY, headers=PRIVATE) from exc
    return _shown(trip)


@router.put("/{trip_id}", response_model=JournalTrip, operation_id="changeJournalTrip")
@limiter.limit("60/minute")
async def change_journal_trip(
    request: Request, response: Response, trip_id: uuid.UUID, body: JournalTripDays,
    pool: asyncpg.Pool = Depends(get_pool),
) -> JournalTrip:
    """Give a trip another name or other days."""
    user = await _member(request, response)
    require_same_origin(request)
    async with pool.acquire() as conn:
        await _ready(conn)
        try:
            return _shown(await trips.change(
                conn, user.account_id, trip_id, body.name, body.first_day, body.last_day))
        except trips.NoSuchTrip as exc:
            raise HTTPException(404, NO_SUCH_TRIP, headers=PRIVATE) from exc


@router.delete("/{trip_id}", status_code=204, operation_id="removeJournalTrip")
@limiter.limit("60/minute")
async def remove_journal_trip(
    request: Request, response: Response, trip_id: uuid.UUID, pool: asyncpg.Pool = Depends(get_pool),
) -> None:
    """Forget a trip. Nothing of the member's journals goes with it."""
    user = await _member(request, response)
    require_same_origin(request)
    async with pool.acquire() as conn:
        await _ready(conn)
        try:
            await trips.remove(conn, user.account_id, trip_id)
        except trips.NoSuchTrip as exc:
            raise HTTPException(404, NO_SUCH_TRIP, headers=PRIVATE) from exc


@router.get("/{trip_id}", response_model=JournalTripFlown, operation_id="getJournalTrip")
@limiter.limit("60/minute")
async def get_journal_trip(
    request: Request, response: Response, trip_id: uuid.UUID, time_zone: TimeZone = "UTC",
    pool: asyncpg.Pool = Depends(get_pool),
) -> JournalTripFlown:
    """Where one of the member's trips went, and what was done on it."""
    user = await _member(request, response)
    async with pool.acquire() as conn:
        await _ready(conn)
    try:
        found = await trips.one_trip(pool, user.account_id, trip_id, time_zone)
    except (trips.NoSuchTrip, NotTheirs) as exc:
        raise HTTPException(404, NO_SUCH_TRIP, headers=PRIVATE) from exc
    except trips.TooLong as exc:
        raise HTTPException(422, TOO_LONG, headers=PRIVATE) from exc
    except (TimeoutError, asyncpg.QueryCanceledError) as exc:
        raise HTTPException(503, TOO_SLOW, headers=PRIVATE) from exc
    return JournalTripFlown(**{**found, "trip": _shown(found["trip"])})
