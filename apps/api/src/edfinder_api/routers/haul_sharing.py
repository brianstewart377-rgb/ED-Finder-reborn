"""Sharing a Haul build with other members (migration 050). Who can see what is
written down in ``edfinder_api.haul.sharing``.

``PUT /api/v1/haul/builds/{market_id}/share``: one change to who sees one of
the member's own builds: all members, one commander more, or one fewer.

``DELETE`` on the same address: share it with nobody.

``PUT /api/v1/haul/shared/{market_id}/ticked``: tick or untick a build another
member shares.

``PUT /api/v1/haul/builds/{market_id}/bringing``: how much of one good the
member is bringing to a shared build, their own or another's. ``POST`` to the
same address: of several goods at once, as they are in the stops they have just
sent to EDMC.

What there is to see comes with ``GET /api/v1/haul``. There is no address that
lists members, or anybody's builds: a commander is named by typing the name,
and a build that is not shared with the member answers as one that does not
exist. Until migration 050 is applied all of these answer 503.
"""
from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Optional
from uuid import UUID

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Path, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

from edfinder_api import changes
from edfinder_api.auth import get_request_user, require_same_origin
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.haul import builds, sharing
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/haul", tags=["haul"])

NOT_READY = "Sharing a build is not set up on the site yet."
MARKET = Path(gt=0, le=9223372036854775807)


class HaulSharing(BaseModel):
    """Who a build of the member's is shared with."""
    model_config = ConfigDict(extra="forbid")

    everyone: bool
    # The commanders named, when it is not for all members.
    names: list[str]


class HaulBringing(BaseModel):
    model_config = ConfigDict(extra="forbid")

    symbol: str
    # The commander who is bringing it; empty when it is the member.
    who: Optional[str] = None
    # What is left of it to bring.
    tonnes: int
    # When it goes by itself.
    until: datetime


class HaulShareChange(BaseModel):
    """One change: exactly one of these."""
    model_config = ConfigDict(extra="forbid")

    everyone: bool = False
    # A commander's name, as the member types it.
    add: Optional[str] = Field(None, min_length=1, max_length=128)
    remove: Optional[str] = Field(None, min_length=1, max_length=128)

    @model_validator(mode="after")
    def one_change(self) -> HaulShareChange:
        if [self.everyone, self.add is not None, self.remove is not None].count(True) != 1:
            raise ValueError("give one of everyone, add and remove")
        return self


class HaulTicked(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ticked: bool


class HaulBringingSaid(BaseModel):
    model_config = ConfigDict(extra="forbid")

    symbol: str = Field(pattern=r"^[a-z0-9_]{1,80}$")
    # Nothing: no longer bringing it.
    tonnes: int = Field(ge=0, le=1_000_000)


class HaulBringingAll(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The building goods are about 55.
    goods: list[HaulBringingSaid] = Field(min_length=1, max_length=60)

    @model_validator(mode="after")
    def some_of_each(self) -> HaulBringingAll:
        if any(one.tonnes == 0 for one in self.goods) or len({one.symbol for one in self.goods}) < len(self.goods):
            raise ValueError("give some of each good, and each good once")
        return self


@asynccontextmanager
async def _asking(
    request: Request, pool: asyncpg.Pool,
) -> AsyncIterator[tuple[asyncpg.Connection, UUID, Optional[str]]]:
    """A transaction, the signed-in member who asks from the site itself, and
    the published galaxy's schema."""
    require_same_origin(request)
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    galaxy = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        if not await builds.ready(conn) or not await sharing.ready(conn):
            raise HTTPException(503, NOT_READY)
        try:
            async with conn.transaction():
                yield conn, user.account_id, galaxy
        except sharing.Refused as refused:
            raise HTTPException(refused.status, str(refused)) from None


@router.put("/builds/{market_id}/share", response_model=HaulSharing, operation_id="shareHaulBuild")
@limiter.limit("60/hour")
@changes.says(changes.HAUL, everybody=True)
async def share_haul_build(
    request: Request, change: HaulShareChange, market_id: int = MARKET, pool: asyncpg.Pool = Depends(get_pool),
) -> HaulSharing:
    """Let all members see one of the member's builds, or one commander more or
    one fewer. All members and names do not go together: the newest replaces
    the other."""
    async with _asking(request, pool) as (conn, account_id, galaxy):
        if change.everyone:
            await sharing.share_with_all(conn, account_id, market_id, galaxy)
        elif change.add is not None:
            await sharing.share_with(conn, account_id, market_id, change.add, galaxy)
        else:
            await sharing.unshare_with(conn, account_id, market_id, change.remove or "")
        now = await sharing.audience(conn, account_id, market_id)
    return HaulSharing(everyone=now.everyone, names=now.names)


@router.delete("/builds/{market_id}/share", status_code=204, operation_id="stopSharingHaulBuild")
@limiter.limit("300/hour")
@changes.says(changes.HAUL, everybody=True)
async def stop_sharing_haul_build(
    request: Request, market_id: int = MARKET, pool: asyncpg.Pool = Depends(get_pool),
) -> None:
    """Share it with nobody, from this moment."""
    async with _asking(request, pool) as (conn, account_id, galaxy):
        await sharing.stop(conn, account_id, market_id)


@router.put("/shared/{market_id}/ticked", status_code=204, operation_id="tickSharedHaulBuild")
@limiter.limit("300/hour")
@changes.says(changes.HAUL, everybody=True)
async def tick_shared_haul_build(
    request: Request, body: HaulTicked, market_id: int = MARKET, pool: asyncpg.Pool = Depends(get_pool),
) -> None:
    """Count a build another member shares in the member's own sums, and use
    the member's dockings there for all who see it; or stop both."""
    async with _asking(request, pool) as (conn, account_id, galaxy):
        await sharing.tick(conn, account_id, market_id, body.ticked, galaxy)


@router.put("/builds/{market_id}/bringing", status_code=204, operation_id="bringToHaulBuild")
@limiter.limit("300/hour")
@changes.says(changes.HAUL, everybody=True)
async def bring_to_haul_build(
    request: Request, body: HaulBringingSaid, market_id: int = MARKET, pool: asyncpg.Pool = Depends(get_pool),
) -> None:
    """Tell those who see a shared build how much of a good the member is
    bringing. It ticks the build, if it is another member's."""
    async with _asking(request, pool) as (conn, account_id, galaxy):
        await sharing.bring(
            conn, account_id, market_id, body.symbol, body.tonnes, datetime.now(timezone.utc), galaxy)


@router.post("/builds/{market_id}/bringing", status_code=204, operation_id="bringAllToHaulBuild")
@limiter.limit("60/hour")
@changes.says(changes.HAUL, everybody=True)
async def bring_all_to_haul_build(
    request: Request, body: HaulBringingAll, market_id: int = MARKET, pool: asyncpg.Pool = Depends(get_pool),
) -> None:
    """The same for several goods at once: in one transaction, so all of it is
    kept or nothing. A good the site needs no more of is left out."""
    async with _asking(request, pool) as (conn, account_id, galaxy):
        await sharing.bring_all(
            conn, account_id, market_id, {one.symbol: one.tonnes for one in body.goods}, datetime.now(timezone.utc),
            galaxy)
