"""``GET /api/v1/exobiology/unreported``: systems near a place that nobody has
reported, box by box. Worked out when it is asked, within the limits in
``edfinder_api.exobiology.unreported``, which also says how they are known.

Signed-in members only, and limited as Find's searches are.
"""
from __future__ import annotations

import time
from typing import Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict

from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter, log, settings
from edfinder_api.deps import get_pool, log_slow
from edfinder_api.exobiology import targets, unreported
from edfinder_api.routers.exobiology import NOT_READY, PRIVATE, TOO_SLOW, ExobiologyPlace
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/exobiology", tags=["exobiology"])


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ExobiologyUnreportedBox(_Model):
    # What the names in it begin with: "Eol Prou IL-N c7".
    name: str
    # To the middle of the box. A system is up to ``give_or_take_ly`` from that
    # along each axis.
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


class ExobiologyUnreported(_Model):
    start: ExobiologyPlace
    radius_ly: int
    give_or_take_ly: int
    # The best to go to first.
    boxes: list[ExobiologyUnreportedBox]


def answer(start: ExobiologyPlace, radius_ly: int, found: list[unreported.Unreported]) -> ExobiologyUnreported:
    return ExobiologyUnreported(
        start=start, radius_ly=radius_ly, give_or_take_ly=unreported.GIVE_OR_TAKE_LY,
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
            found = await unreported.read(connection, schema, (start["x_ly"], start["y_ly"], start["z_ly"]),
                                          radius_ly, user.account_id)
    except asyncpg.exceptions.QueryCanceledError as error:
        log.warning("exobiology: a search for systems not reported was ended after %s ms", targets.STATEMENT_TIMEOUT_MS)
        raise HTTPException(503, TOO_SLOW, headers={**PRIVATE, "Retry-After": "30"}) from error
    log_slow("exobiology_unreported", (time.monotonic() - started) * 1000)
    return answer(ExobiologyPlace(id64=str(start["id64"]), name=start["name"]), radius_ly, found)
