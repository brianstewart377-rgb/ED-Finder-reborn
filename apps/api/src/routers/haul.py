"""The Haul page's data (``GET /api/v1/haul``). "Haul — design", step 4.

A signed-in member's unfinished builds, each with what it still needs, what
is already on their carrier and in their hold, and so what is still to buy;
and all of them added up. Only the member's own readings are read: a build
is private until a later step lets a member share one.

Until migration 034 has been applied the address answers 503.
"""
from __future__ import annotations

from datetime import datetime
from typing import Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict

from edfinder_api.auth import get_request_user
from edfinder_api.deps import get_pool
from edfinder_api.haul import builds
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/haul", tags=["haul"])

NOT_READY = "Haul is not ready on this site yet."


class HaulGood(BaseModel):
    model_config = ConfigDict(extra="forbid")

    symbol: str
    # The good's name, once the nightly work has filled the commodity list.
    name: Optional[str] = None
    required: int
    provided: int
    left: int
    # Empty until the carrier's and the hold's figures are known (step 7).
    carrier: Optional[int] = None
    hold: Optional[int] = None
    to_buy: int


class HaulTable(BaseModel):
    model_config = ConfigDict(extra="forbid")

    goods: list[HaulGood]
    left_t: int
    to_buy_t: int
    # Empty when the hold size is not known yet.
    trips: Optional[int] = None


class HaulBuild(BaseModel):
    model_config = ConfigDict(extra="forbid")

    market_id: int
    # When the game wrote the list this is from.
    read_at: datetime
    # A system's number does not fit a JavaScript number, so it is text.
    system_id64: Optional[str] = None
    system_name: Optional[str] = None
    site_name: Optional[str] = None
    site_type: Optional[str] = None
    # The game's own share done, from 0 to 1.
    progress: float
    needs: HaulTable


class HaulAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    hold_size_t: Optional[int] = None
    hold_size_at: Optional[datetime] = None
    hold_at: Optional[datetime] = None
    carrier_at: Optional[datetime] = None
    builds: list[HaulBuild]
    together: HaulTable


def _table(found: builds.Table) -> HaulTable:
    return HaulTable(
        goods=[HaulGood(symbol=good.symbol, name=good.name, required=good.required, provided=good.provided,
                        left=good.left, carrier=good.carrier, hold=good.hold, to_buy=good.to_buy)
               for good in found.goods],
        left_t=found.left_t, to_buy_t=found.to_buy_t, trips=found.trips)


@router.get("", response_model=HaulAnswer, operation_id="getHaul")
async def get_haul(request: Request, pool: asyncpg.Pool = Depends(get_pool)) -> HaulAnswer:
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    galaxy = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        if not await builds.ready(conn):
            raise HTTPException(503, NOT_READY)
        found = await builds.load(conn, user.account_id, galaxy)
    return HaulAnswer(
        hold_size_t=found.hold_size_t, hold_size_at=found.hold_size_at, hold_at=found.hold_at,
        carrier_at=found.carrier_at,
        builds=[HaulBuild(market_id=build.market_id, read_at=build.read_at,
                          system_id64=None if build.system_id64 is None else str(build.system_id64),
                          system_name=build.system_name, site_name=build.site_name, site_type=build.site_type,
                          progress=build.progress, needs=_table(build.table))
                for build in found.builds],
        together=_table(found.together))
