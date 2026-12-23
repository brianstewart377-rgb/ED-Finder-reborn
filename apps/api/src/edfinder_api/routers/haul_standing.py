"""``GET /api/v1/haul/systems/{system}/standing``: what stands in a colony of
the member's, build by build, for Plan to start from. Only the member's own
systems: see edfinder_api/haul/what_stands.py, which puts it together."""
from __future__ import annotations

import asyncio
from datetime import datetime
from typing import Annotated, Literal, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from pydantic import BaseModel, ConfigDict

from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.haul import builds, what_stands
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/haul", tags=["haul"])

SystemInPath = Annotated[int, Path(ge=1, le=9223372036854775807)]
TIMEOUT_SECONDS = 8.0


class StandingBuild(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The building site's market number, which links it to a step. Empty for a
    # finished port the member never docked at as a site.
    site_id: Optional[int] = None
    # The finished port's own number.
    port_id: Optional[int] = None
    name: Optional[str] = None
    finished: bool
    # In orbit or on the ground; empty when nobody has said.
    place: Optional[Literal["orbital", "surface"]] = None
    # The station's type as the galaxy file ("coriolis_starport") or the live
    # feed ("Coriolis") has it. Empty for an installation, which is no station.
    kind: Optional[str] = None
    # The whole name of the body it is at, where that is known.
    body: Optional[str] = None
    # Where the body is not known: the ones it can be at, by the member's own
    # journals and by how far from the star it was, the likeliest first. One
    # alone is the only one that ever is that far. Empty when nothing says.
    likely: list[str] = []
    # From the arrival star, when last read.
    distance_ls: Optional[float] = None
    # The system's first port.
    first: bool
    # The game's own list for the site: tonnes of each good from the start, by
    # the good's symbol. Empty for one the member has no reading of.
    asked: dict[str, int]
    # As Plan names them, the strongest first.
    economies: list[str]
    # How many large pads, where a docking said.
    large_pads: Optional[int] = None
    finished_at: Optional[datetime] = None


class StandingHere(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system_id64: str
    # Whether the system is the member's own. If not, nothing is listed.
    mine: bool
    # In the order they were built, as far as that is known.
    builds: list[StandingBuild]


def standing_said(system_id64: int, found: Optional[list[what_stands.Build]]) -> StandingHere:
    """What was found, as the address says it."""
    return StandingHere(system_id64=str(system_id64), mine=found is not None, builds=[
        StandingBuild(site_id=one.site_id, port_id=one.port_id, name=one.name, finished=one.finished, place=one.place,
                      kind=one.kind, body=one.body, likely=one.likely, distance_ls=one.distance_ls, first=one.first, asked=one.asked,
                      economies=one.economies, large_pads=None if one.pads is None else one.pads[2],
                      finished_at=one.finished_at) for one in found or []])


@router.get("/systems/{system_id64}/standing", response_model=StandingHere, operation_id="getHaulStanding")
@limiter.limit("60/minute")
async def get_haul_standing(
    request: Request, response: Response, system_id64: SystemInPath, pool: asyncpg.Pool = Depends(get_pool),
) -> StandingHere:
    """What stands in one of the member's own systems."""
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    response.headers["Cache-Control"] = "private, no-store"

    async def found() -> Optional[list[what_stands.Build]]:
        galaxy = await current_generation_schema(pool)
        async with pool.acquire() as conn:
            if not await builds.ready(conn):
                raise HTTPException(503, "Haul is not ready on this site yet.")
            return await what_stands.load(conn, user.account_id, system_id64, galaxy)
    try:
        return standing_said(system_id64, await asyncio.wait_for(found(), timeout=TIMEOUT_SECONDS))
    except TimeoutError:
        raise HTTPException(503, "What stands here took too long to read; please try again") from None
