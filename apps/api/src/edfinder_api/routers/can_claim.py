"""Can these systems be claimed, and from where (``POST /api/v1/can-claim``).

One question for all the systems on a page: Find's results, Compare, the saved
systems, or the one a page is about. Whoever claimed a system is never said.
Nothing in the answer is about the member who asks. See
edfinder_api/can_claim.py.
"""
from __future__ import annotations

import asyncio
from datetime import datetime
from typing import Annotated, Literal, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from edfinder_api import can_claim
from edfinder_api.config import limiter, log
from edfinder_api.deps import get_readonly_pool
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1", tags=["can-claim"])

READ_TIMEOUT_SECONDS = 5.0
NOT_NOW = "Whether these systems can be claimed could not be read just now."
_BIGGEST = 9_223_372_036_854_775_807

SystemNumber = Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{0,18}$")]


class CanClaimAsked(BaseModel):
    model_config = ConfigDict(extra="forbid")

    systems: list[SystemNumber] = Field(min_length=1, max_length=can_claim.MAX_SYSTEMS)


class ClaimSeller(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station_name: str
    station_type: Optional[str] = None
    system_id64: str
    system_name: Optional[str] = None
    # Between the two systems, in light years.
    distance_ly: float
    distance_to_arrival_ls: Optional[float] = None
    # When anybody last sent in what the station offers.
    seen_at: Optional[datetime] = None


class SystemClaimState(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system_id64: str
    status: Literal["free", "inhabited", "being_claimed", "claim_ended_unknown"]
    # A colonisation ship or a building site is there.
    building: bool
    station_seen_at: Optional[datetime] = None
    # The three below are only for a system that is not taken.
    # The nearest place known to sell claims.
    seller: Optional[ClaimSeller] = None
    # How far the nearest inhabited system is, whether it sells claims or not.
    inhabited_ly: Optional[float] = None
    # Claims in a row, at the very least. 1: it is in reach now. Null: no
    # place that sells one is known, though somebody lives within reach.
    claims: Optional[int] = None
    # Signals on its bodies that players report a claim is refused for; looked
    # up only for a system in reach.
    special_signals: list[str]


class CanClaimAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # How far a claim reaches, in light years.
    reach_ly: int
    # In the order asked. One the galaxy does not have is left out.
    systems: list[SystemClaimState]


def _seller(one: can_claim.Seller) -> ClaimSeller:
    return ClaimSeller(
        station_name=one.station_name, station_type=one.station_type, system_id64=str(one.system_id64),
        system_name=one.system_name, distance_ly=one.distance_ly,
        distance_to_arrival_ls=one.distance_to_arrival_ls, seen_at=one.seen_at)


def answer_of(states: list[can_claim.ClaimState]) -> CanClaimAnswer:
    return CanClaimAnswer(reach_ly=can_claim.CLAIM_REACH_LY, systems=[SystemClaimState(
        system_id64=str(one.system_id64), status=one.status, building=one.building,
        station_seen_at=one.station_seen_at, seller=_seller(one.seller) if one.seller else None,
        inhabited_ly=one.inhabited_ly, claims=one.claims, special_signals=list(one.special_signals),
    ) for one in states])


@router.post("/can-claim", response_model=CanClaimAnswer, operation_id="getCanClaim")
@limiter.limit("60/minute")
async def get_can_claim(
    request: Request,
    body: CanClaimAsked,
    pool: asyncpg.Pool = Depends(get_readonly_pool),
) -> CanClaimAnswer:
    """How up to 200 systems stand, and where a claim on each is sold."""
    systems = [int(one) for one in body.systems]
    if any(one > _BIGGEST for one in systems):
        raise HTTPException(422, "a system's number is too large")

    async def work() -> list[can_claim.ClaimState]:
        schema = await current_generation_schema(pool)
        if schema is None:
            raise HTTPException(503, NOT_NOW)
        # One picture for all the questions, though the nightly work may be on.
        async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read", readonly=True):
            return await can_claim.load(conn, schema, systems)

    try:
        return answer_of(await asyncio.wait_for(work(), timeout=READ_TIMEOUT_SECONDS))
    except (TimeoutError, asyncpg.PostgresError) as exc:
        log.warning("can-claim could not be read: %s", type(exc).__name__)
        raise HTTPException(503, NOT_NOW) from exc
