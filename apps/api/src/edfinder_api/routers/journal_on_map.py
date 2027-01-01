"""``GET /api/v1/journal/on-map``: where one of the signed-in member's commanders went in some days and what they left
there, for the map's Exploring view. See edfinder_api/journal/on_map.py.
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.journal import on_map, trips
from edfinder_api.journal.flight_log import NotTheirs
from edfinder_api.my_route import Fid
from edfinder_api.routers.rare_stars import RareOfKind
from edfinder_api.routers.v3_journal import NOT_YOUR_COMMANDER, TimeZone

router = APIRouter(prefix="/api/v1/journal", tags=["v3-journal"])

PRIVATE = {"Cache-Control": "private, no-store"}
TOO_SLOW = "Your journals could not be read right now. Please try again."
TOO_LONG = "One month of these days has more lines than ED-Finder reads at once."
NO_TRIP = "You have no trip of that number."


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class OnMapPlace(_Model):
    name: str | None
    x: float
    y: float
    z: float
    # The class of the star they arrive at, by the game's word, where a scan says it.
    star: str | None


class OnMapFirst(_Model):
    system_id64: str
    # So many of its bodies nobody had found before.
    bodies: int = Field(ge=1)


class OnMapFirsts(_Model):
    systems: int = Field(ge=0)
    bodies: int = Field(ge=0)
    # Set for more days than the site looks up: a body found before these days and scanned again after this, before the
    # scan was sold, is counted here as well.
    looked_up_to: datetime | None = None
    # The newest first.
    shown: list[OnMapFirst]


class OnMapLeft(_Model):
    system_id64: str
    # The stars and planets the game counted, and how many of them are in none of the member's scans.
    bodies: int = Field(ge=1)
    left: int = Field(ge=1)


class OnMapUnfinished(_Model):
    systems: int = Field(ge=0)
    # They began these too, and no journal says how many bodies there are.
    not_counted: int = Field(ge=0)
    # Older ones than were looked up.
    not_looked_up: int = Field(ge=0)
    shown: list[OnMapLeft]


class OnMapWorth(_Model):
    system_id64: str
    body_name: str | None
    # The game's own word: "Water world".
    planet_class: str
    terraformable: bool
    # What the map pays more than the scan, by the site's sum for it.
    adds_cr: int = Field(ge=0)


class OnMapWorths(_Model):
    planets: int = Field(ge=0)
    # The best paid first.
    shown: list[OnMapWorth]


class OnMapRareSystem(_Model):
    system_id64: str
    # By what they scanned, or the class their jump there gives.
    kinds: list[RareOfKind] = Field(min_length=1)


class OnMapRare(_Model):
    systems: int = Field(ge=0)
    # The one they were in last first.
    shown: list[OnMapRareSystem]


class OnMapFound(_Model):
    first_day: date
    last_day: date
    # Later than ``first_day`` where there was more than is read at once: the days before it are left out.
    from_day: date
    # The newest line of these days.
    read_to: datetime | None
    jumps: int = Field(ge=0)
    # Of the jumps those a carrier made with them aboard. How far they flew is without these.
    carrier_jumps: int = Field(ge=0)
    light_years: int = Field(ge=0)
    # So many times part of the way is not in the journals.
    gaps: int = Field(ge=0)
    # A line for each stretch that is whole: x, y, z in light years, and when they were there in seconds since 1970.
    way: list[list[tuple[float, float, float, int]]]
    # By system. One that is not here: the journals do not say where it is.
    places: dict[str, OnMapPlace]
    first: OnMapFirsts
    unfinished: OnMapUnfinished
    worth: OnMapWorths
    # Systems with a rare star or an earth-like world that their own journals of these days name.
    rare: OnMapRare


class OnMapTrip(_Model):
    trip_id: str
    name: str
    first_day: date
    last_day: date | None


class JournalOnMap(_Model):
    span: str
    # Whose it is, by the Frontier ID. None: no commander of the member's is known.
    commander: str | None
    # The years of this commander's journals and their trips, the newest first.
    years: list[int]
    trips: list[OnMapTrip]
    found: OnMapFound | None


@router.get("/on-map", response_model=JournalOnMap, operation_id="getJournalOnMap")
@limiter.limit("30/minute")
async def get_journal_on_map(
    request: Request, response: Response,
    span: Annotated[str, Query(pattern=f"^({on_map.SPANS.pattern})$",
                               description='"30-days", a year, or the number of one of the member\'s trips')] = on_map.THIRTY,
    commander: Annotated[Optional[Fid], Query(description="One of the member's commanders, by the Frontier ID")] = None,
    time_zone: TimeZone = "UTC",
    pool: asyncpg.Pool = Depends(get_pool),
) -> JournalOnMap:
    """Where a commander went in these days, what they found first, and what they left to do there."""
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required", headers=PRIVATE)
    response.headers.update(PRIVATE)
    try:
        return JournalOnMap(**await on_map.on_map(pool, user.account_id, span, commander, time_zone))
    except trips.NoSuchTrip as exc:
        raise HTTPException(404, NO_TRIP, headers=PRIVATE) from exc
    except NotTheirs as exc:
        raise HTTPException(404, NOT_YOUR_COMMANDER, headers=PRIVATE) from exc
    except on_map.TooLong as exc:
        raise HTTPException(422, TOO_LONG, headers=PRIVATE) from exc
    except (TimeoutError, asyncpg.QueryCanceledError) as exc:
        raise HTTPException(503, TOO_SLOW, headers=PRIVATE) from exc
