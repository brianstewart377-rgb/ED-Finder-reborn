"""``GET /api/v1/exobiology/unreported``: systems near a place that nobody has
reported: those that are known by name only, and box by box those whose number is
missing. Worked out when it is asked, within the limits in
``edfinder_api.exobiology.known_by_name`` and ``unreported``, which also say how they are
known.

Signed-in members only, and limited as Find's searches are.
"""
from __future__ import annotations

from collections.abc import Sequence
import time
from typing import Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter, log, settings
from edfinder_api.deps import get_pool, log_slow
from edfinder_api.exobiology import known_by_name, targets, unreported
from edfinder_api.routers.exobiology import NOT_READY, PRIVATE, TOO_SLOW, ExobiologyCoords, ExobiologyPlace
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/exobiology", tags=["exobiology"])


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ExobiologyUnreportedBox(_Model):
    # What the names in it begin with: "Eol Prou IL-N c7".
    name: str
    # To the middle of the box. A system of it is nearly always (99 times in
    # 100) within ``give_or_take_ly`` of that distance.
    distance_ly: float
    # The highest number that is known, how many below it are, and how many are
    # not.
    highest: int
    known: int
    missing: int
    # From the middle of the box to the nearest inhabited system, where that is known.
    people_ly: Optional[float] = None
    # The first of those that are not: every one has a number below the highest.
    systems: list[ExobiologyPlace]


class ExobiologyKnownSystem(ExobiologyPlace):
    distance_ly: float
    # The letter in its name, "c" of "Hypou Aim YF-W c15-15"; none in one from a catalogue.
    letter: Optional[str] = None


class ExobiologyKnownByName(_Model):
    """Systems with a name and a place on record, and no star and no planet."""

    # How far was looked: no further than this list goes, whatever was asked for.
    radius_ly: int
    # Without those that need a permit (``locked``). ``more``: there are more than were counted.
    total: int
    more: bool
    locked: int
    # The best to go to first.
    systems: list[ExobiologyKnownSystem]


class ExobiologyUnreported(_Model):
    start: ExobiologyPlace
    radius_ly: int
    give_or_take_ly: int
    # The best to go to first.
    boxes: list[ExobiologyUnreportedBox]
    # None where it took too long to look.
    by_name: Optional[ExobiologyKnownByName] = None
    # Where the start and the systems of ``by_name`` are, in light years.
    places: dict[str, ExobiologyCoords] = Field(default_factory=dict)


def _by_name(known: known_by_name.KnownByName) -> ExobiologyKnownByName:
    return ExobiologyKnownByName(
        radius_ly=round(known.radius_ly), total=known.total, more=known.more, locked=known.locked,
        systems=[ExobiologyKnownSystem(id64=str(one.id64), name=one.name, distance_ly=round(one.distance_ly, 1),
                                       letter=known_by_name.letter(one.name)) for one in known.systems])


def _coords(at: Sequence[float]) -> ExobiologyCoords:
    x, y, z = at
    return ExobiologyCoords(x=x, y=y, z=z)


def answer(start: ExobiologyPlace, at: Sequence[float], radius_ly: int, found: list[unreported.Unreported],
           known: Optional[known_by_name.KnownByName]) -> ExobiologyUnreported:
    return ExobiologyUnreported(
        start=start, radius_ly=radius_ly, give_or_take_ly=unreported.SAID_GIVE_OR_TAKE_LY,
        by_name=known and _by_name(known),
        places={start.id64: _coords(at), **{str(one.id64): _coords(one.at) for one in (known.systems if known else ())}},
        boxes=[ExobiologyUnreportedBox(
            name=one.name, distance_ly=round(one.box.distance_ly, 1), highest=one.highest, known=one.known,
            missing=one.missing, people_ly=None if one.people_ly is None else round(one.people_ly),
            systems=[ExobiologyPlace(id64=str(id64), name=name) for id64, name in one.systems.items()],
        ) for one in found])


@router.get("/unreported", response_model=ExobiologyUnreported, operation_id="getExobiologyUnreported")
@limiter.limit(settings.rate_limit_search)
async def exobiology_unreported(
    request: Request, response: Response,
    system: str = Query(pattern=r"^[0-9]{1,19}$", description="The system to search around, by its id64."),
    radius_ly: int = Query(targets.RADIUS_DEFAULT_LY, ge=1, le=targets.RADIUS_MAX_LY),
    pool: asyncpg.Pool = Depends(get_pool),
) -> ExobiologyUnreported:
    """Systems near this one that nobody has reported."""
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    # Without those the member's own journals name.
    response.headers.update(PRIVATE)
    id64 = int(system)
    if id64 > targets.BIGGEST_ID:
        raise HTTPException(422, "system is not a system's number.", headers=PRIVATE)
    schema = await current_generation_schema(pool)
    if schema is None:
        raise HTTPException(503, NOT_READY, headers=PRIVATE)
    started = time.monotonic()
    try:
        async with pool.acquire() as connection:
            start = await targets.start_system(connection, schema, id64, user.account_id)
            if start is None:
                raise HTTPException(404, "ED-Finder does not have that system.", headers=PRIVATE)
            at = (start["x_ly"], start["y_ly"], start["z_ly"])
            found = await unreported.read(connection, schema, at, radius_ly, user.account_id)
            known = await known_by_name.read(connection, schema, start["id64"], at, radius_ly, user.account_id)
    except asyncpg.exceptions.QueryCanceledError as error:
        log.warning("exobiology: a search for systems not reported was ended after %s ms", targets.STATEMENT_TIMEOUT_MS)
        raise HTTPException(503, TOO_SLOW, headers={**PRIVATE, "Retry-After": "30"}) from error
    log_slow("exobiology_unreported", (time.monotonic() - started) * 1000)
    return answer(ExobiologyPlace(id64=str(start["id64"]), name=start["name"]), at, radius_ly, found, known)
