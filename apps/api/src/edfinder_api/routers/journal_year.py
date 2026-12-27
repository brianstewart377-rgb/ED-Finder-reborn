"""``GET /api/v1/journal/year/{period}``: a year or a month of the signed-in
member's own, for the page "Your 2026". See edfinder_api/journal/year.py.
"""
from __future__ import annotations

from datetime import date, datetime
from typing import Annotated
import uuid

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.journal import year
from edfinder_api.journal.flight_log import NotTheirs
from edfinder_api.routers.exobiology_codex_pictures import CodexPicture, said
from edfinder_api.routers.v3_journal import NOT_YOUR_COMMANDER, TimeZone
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/journal/year", tags=["v3-journal"])

PRIVATE = {"Cache-Control": "private, no-store"}
TOO_SLOW = "Your journals could not be added up right now. Please try again."
TOO_LONG = "One of these months has more lines than ED-Finder adds up at once."


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class YearCommander(_Model):
    commander_id: str
    # The commander's number in the game's journals (their FID).
    journal_fid: str | None
    name: str


class YearBestDay(_Model):
    day: date
    samples: int = Field(ge=0)
    # What those pay, sold since or not.
    worth_cr: int = Field(ge=0)
    # Of one of them the bonus or the price is not known: they may pay more.
    worth_is_least: bool
    # In a ship, and not on a carrier.
    light_years: int = Field(ge=0)
    jumps: int = Field(ge=0)


class YearFarthest(_Model):
    system_id64: str
    system_name: str
    day: date
    # From Sol; and where that is, seen from above.
    light_years: int = Field(ge=0)
    x: int
    z: int


class YearSpecies(_Model):
    name: str
    samples: int = Field(ge=1)


class YearLife(_Model):
    # The kind of life: "Stratum".
    name: str
    samples: int = Field(ge=1)
    worth_cr: int = Field(ge=0)
    # The most first.
    species: list[YearSpecies]
    # Of the species there was most of, where the site has one.
    picture: CodexPicture | None


class YearRoute(_Model):
    commander_id: str
    # Each is a stretch that is whole in the journals: x and z in light years from Sol.
    lines: list[list[tuple[int, int]]]


class YearSystem(_Model):
    system_id64: str
    system_name: str | None
    # Finished in these days.
    builds: int = Field(ge=1)
    ports: int = Field(ge=0)
    names: list[str]
    # Who lives there now. None: not known.
    people: int | None = Field(ge=0)


class YearBuilt(_Model):
    builds: int = Field(ge=0)
    ports: int = Field(ge=0)
    # What the finished ones took, whoever brought it.
    tonnes: int = Field(ge=0)
    people: int = Field(ge=0)
    # The one with the most people first.
    systems: list[YearSystem]


class JournalYear(_Model):
    # "2026", or "2026-12" for a month of it.
    period: str
    time_zone: str
    # The years and months there is anything of, the newest first.
    periods: list[str]
    commanders: list[YearCommander]
    # None: all of them together.
    commander_id: str | None
    # Of the days that are in the journals, the first and the last.
    first_day: date | None
    last_day: date | None
    days_flown: int = Field(ge=0)
    read_to: datetime | None
    # All of them, as the game counts; and how far they flew in a ship.
    jumps: int = Field(ge=0)
    light_years: int = Field(ge=0)
    # Of the jumps those a carrier made with them aboard, and how far that was.
    carrier_jumps: int = Field(ge=0)
    carried_ly: int = Field(ge=0)
    systems: int = Field(ge=0)
    bodies: int = Field(ge=0)
    mapped: int = Field(ge=0)
    first_discoveries: int = Field(ge=0)
    # The planets they stood on; of those the ones nobody had walked on before, and
    # the ones of which the game did not say.
    walked: int = Field(ge=0)
    walked_first: int = Field(ge=0)
    walked_unknown: int = Field(ge=0)
    samples: int = Field(ge=0)
    # The planets those are from. (``walked`` has the others they stood on too.)
    sampled_on: int = Field(ge=0)
    sampled_cr: int = Field(ge=0)
    sold_samples_cr: int = Field(ge=0)
    sold_scans_cr: int = Field(ge=0)
    # The kind with the most samples first.
    life: list[YearLife]
    best_day: YearBestDay | None
    farthest: YearFarthest | None
    routes: list[YearRoute]
    # None: this site has no Haul.
    built: YearBuilt | None


@router.get("/{period}", response_model=JournalYear, operation_id="getJournalYear")
@limiter.limit("30/minute")
async def get_journal_year(
    request: Request, response: Response,
    period: Annotated[str, Path(pattern=r"^20[1-9][0-9](-(0[1-9]|1[0-2]))?$")],
    commander_id: uuid.UUID | None = None, time_zone: TimeZone = "UTC",
    pool: asyncpg.Pool = Depends(get_pool),
) -> JournalYear:
    """Where the member went in a year or a month of it, and what came of it."""
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required", headers=PRIVATE)
    response.headers.update(PRIVATE)
    try:
        found = await year.year(pool, user.account_id, period, commander_id, time_zone,
                                await current_generation_schema(pool))
    except NotTheirs as exc:
        raise HTTPException(404, NOT_YOUR_COMMANDER, headers=PRIVATE) from exc
    except year.TooLong as exc:
        raise HTTPException(422, TOO_LONG, headers=PRIVATE) from exc
    except (TimeoutError, asyncpg.QueryCanceledError) as exc:
        raise HTTPException(503, TOO_SLOW, headers=PRIVATE) from exc
    return JournalYear(**{**found, "life": [{**one, "picture": said(one["picture"])} for one in found["life"]]})
