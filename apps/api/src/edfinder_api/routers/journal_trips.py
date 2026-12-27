"""A member's named trips (``/api/v1/journal/trips``): "Trips" in the Map
page's flight log. See edfinder_api/journal/trips.py.

- ``GET``: the member's trips, the newest first; with ``?commander_id=``, one
  commander's.
- ``POST``: name one; with ``planned``, as the flying of that planned trip.
  ``PUT /{trip}``: another name or other days. ``POST /{trip}/end``: end it in
  a system, on the last day they did something there. ``DELETE /{trip}``: forget
  it; the journals are not touched.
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

from edfinder_api import changes
from edfinder_api.auth import AuthenticatedUser, get_request_user, require_same_origin
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.journal import trips
from edfinder_api.journal.flight_log import NotTheirs
from edfinder_api.my_route import SystemNumber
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
# "Europe/London", as the page has it. Which ones there are is PostgreSQL's to say.
Zone = Annotated[str, StringConstraints(pattern=r"^[A-Za-z][A-Za-z0-9_+/-]{0,63}$")]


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
    # The planned trip it is the flying of.
    planned: uuid.UUID | None = None


class JournalTripEnd(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The last stop.
    system_id64: SystemNumber
    time_zone: Zone = "UTC"


class JournalTrip(BaseModel):
    model_config = ConfigDict(extra="forbid")

    trip_id: str
    commander_id: str
    # The commander's number in the game's journals (their FID).
    journal_fid: str | None
    name: str
    first_day: date
    last_day: date | None
    # The planned trip it is the flying of, while there is such a one.
    planned: str | None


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
    # All of them, as the game counts; and how far they flew in a ship.
    jumps: int = Field(ge=0)
    light_years: float = Field(ge=0)
    # Of the jumps those a carrier made with them aboard, and how far that was.
    carrier_jumps: int = Field(ge=0)
    carried_ly: float = Field(ge=0)
    # Different systems jumped to.
    systems: int = Field(ge=0)
    # Each body once, however often it was scanned.
    bodies_scanned: int = Field(ge=0)
    first_discoveries: int = Field(ge=0)
    # Finished ones.
    samples: int = Field(ge=0)
    # What those pay, sold since or not; one with no known price is not in it.
    sampled_cr: int = Field(ge=0)
    # Of one of them the bonus or the price is not known: they may pay more.
    sampled_is_least: bool
    earned_cr: int = Field(ge=0)
    # The stops of the planned trip it was. None: it was not one, or it is not
    # known any more how that one was.
    stops_planned: int | None = Field(ge=0)
    # How many of them the commander was at. None too where the journals of
    # these days are not here.
    stops_visited: int | None = Field(ge=0)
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
    return JournalTrip(trip_id=str(trip.trip_id), commander_id=str(trip.commander_id), journal_fid=trip.journal_fid,
                       name=trip.name, first_day=trip.first_day, last_day=trip.last_day,
                       planned=str(trip.planned) if trip.planned else None)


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
@changes.says(changes.NOTES)
async def add_journal_trip(
    request: Request, response: Response, body: JournalTripNew, pool: asyncpg.Pool = Depends(get_pool),
) -> JournalTrip:
    """Name a trip."""
    user = await _member(request, response)
    require_same_origin(request)
    trip = trips.Trip(uuid.uuid4(), body.commander_id, body.name, body.first_day, body.last_day, planned=body.planned)
    async with pool.acquire() as conn:
        await _ready(conn)
        try:
            async with conn.transaction():
                trip = await trips.add(conn, user.account_id, trip)
        except NotTheirs as exc:
            raise HTTPException(404, NOT_YOUR_COMMANDER, headers=PRIVATE) from exc
        except trips.TooMany as exc:
            raise HTTPException(409, TOO_MANY, headers=PRIVATE) from exc
    return _shown(trip)


@router.put("/{trip_id}", response_model=JournalTrip, operation_id="changeJournalTrip")
@limiter.limit("60/minute")
@changes.says(changes.NOTES)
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


@router.post("/{trip_id}/end", response_model=JournalTrip, operation_id="endJournalTrip")
@limiter.limit("60/minute")
@changes.says(changes.NOTES)
async def end_journal_trip(
    request: Request, response: Response, trip_id: uuid.UUID, body: JournalTripEnd,
    pool: asyncpg.Pool = Depends(get_pool),
) -> JournalTrip:
    """End a trip in the system of its last stop: on the last day its commander
    did something there, or today where the journals do not say."""
    user = await _member(request, response)
    require_same_origin(request)
    async with pool.acquire() as conn:
        await _ready(conn)
        try:
            return _shown(await trips.end(conn, user.account_id, trip_id, body.system_id64, body.time_zone))
        except trips.NoSuchTrip as exc:
            raise HTTPException(404, NO_SUCH_TRIP, headers=PRIVATE) from exc
        except (TimeoutError, asyncpg.QueryCanceledError) as exc:
            raise HTTPException(503, TOO_SLOW, headers=PRIVATE) from exc


@router.delete("/{trip_id}", status_code=204, operation_id="removeJournalTrip")
@limiter.limit("60/minute")
@changes.says(changes.NOTES)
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
