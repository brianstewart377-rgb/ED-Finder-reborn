"""Can these systems be claimed, and from where (``POST /api/v1/can-claim``);
and for one of them every place in reach, with who runs it
(``GET /api/v1/can-claim/{system_id64}/sellers``), and which systems a claim on
it opens (``GET /api/v1/can-claim/{system_id64}/opens``).

One question for all the systems on a page: Find's results, Compare, the saved
systems, or the one a page is about. Whoever claimed a system is never said.
Nothing in the answer is about the member who asks, but one thing: who runs a
system on their own list is said as of the last player there, and to nobody
else. See edfinder_api/can_claim.py, edfinder_api/whose_colony.py and
edfinder_api/claim_opens.py.
"""
from __future__ import annotations

import asyncio
from datetime import datetime
from typing import Annotated, Literal, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from edfinder_api import failures
from edfinder_api import can_claim, claim_opens, factions, whose_colony
from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter, log
from edfinder_api.deps import get_pool, get_readonly_pool
from edfinder_api.models_economy import EconomyName
from edfinder_api.routers.haul import SystemPlace
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1", tags=["can-claim"])

READ_TIMEOUT_SECONDS = 5.0
NOT_NOW = "Whether these systems can be claimed could not be read just now."
NOTHING_KEPT = "What a claim here opens is not known: it is over 500 ly from where people live."
_BIGGEST = 9_223_372_036_854_775_807

SystemInPath = Annotated[int, Path(ge=1, le=_BIGGEST)]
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
    # Where its system is.
    place: Optional[SystemPlace] = None


class SeenSignal(BaseModel):
    model_config = ConfigDict(extra="forbid")

    signal: Literal["Human", "Thargoid"]
    # When it was last seen; null where the galaxy file does not say.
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
    # Kinds of signal on its bodies that no colony has been made beside:
    # Guardian, Other, and Thargoid seen since players could first claim.
    # Looked up only for a system in reach, as the two below are.
    special_signals: list[str]
    # Signals that do not stop a claim: Human, and Thargoid from the war.
    seen_signals: list[SeenSignal] = Field(default_factory=list)
    # What the game itself put there, in one of the systems known to have such
    # a site. Nobody has a colony in any of them.
    placed_site: Optional[Literal["inra_base", "abandoned_settlement", "generation_ship"]] = None


class CanClaimAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # How far a claim reaches, in light years.
    reach_ly: int
    # In the order asked. One the galaxy does not have is left out.
    systems: list[SystemClaimState]


class ClaimPlace(BaseModel):
    """A station that sells the claim. Who runs it and who runs its system are
    two facts, and only the first says whose colony it will be."""

    model_config = ConfigDict(extra="forbid")

    seller: ClaimSeller
    run_by: Optional[str] = None
    # When somebody last docked there and saw it.
    run_by_seen_at: Optional[datetime] = None
    system_run_by: Optional[str] = None


class ClaimPlaces(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Nearest first: one station for each faction, and where it is not known
    # who runs them one for each system.
    places: list[ClaimPlace]
    # More factions, or systems, that are not listed.
    more: int


class OpenedForEconomy(BaseModel):
    """Of the systems a claim opens, the one an economy can get strongest in."""

    model_config = ConfigDict(extra="forbid")

    economy: EconomyName
    # The same "up to" as Find's and the system's own page.
    up_to: float
    system_id64: str
    system_name: Optional[str] = None
    # From the system asked about, in light years.
    distance_ly: float


class ClaimOpens(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # How far a claim reaches, in light years.
    reach_ly: int
    # How many systems nobody can claim today could be claimed from here.
    systems: int
    # Of these, how many no body is known of.
    nothing_known: int
    # The strongest first; an economy that suits none of them is left out.
    best: list[OpenedForEconomy]


def _seller(one: can_claim.Seller) -> ClaimSeller:
    return ClaimSeller(
        station_name=one.station_name, station_type=one.station_type, system_id64=str(one.system_id64),
        system_name=one.system_name, distance_ly=one.distance_ly,
        distance_to_arrival_ls=one.distance_to_arrival_ls, seen_at=one.seen_at,
        place=SystemPlace(x=one.place[0], y=one.place[1], z=one.place[2]) if one.place else None)


def answer_of(states: list[can_claim.ClaimState]) -> CanClaimAnswer:
    return CanClaimAnswer(reach_ly=can_claim.CLAIM_REACH_LY, systems=[SystemClaimState(
        system_id64=str(one.system_id64), status=one.status, building=one.building,
        station_seen_at=one.station_seen_at, seller=_seller(one.seller) if one.seller else None,
        inhabited_ly=one.inhabited_ly, claims=one.claims, special_signals=list(one.special_signals),
        seen_signals=[SeenSignal(signal=kind, seen_at=seen_at) for kind, seen_at in one.seen_signals],
        placed_site=one.placed_site,
    ) for one in states])


def places_of(found: whose_colony.Places) -> ClaimPlaces:
    return ClaimPlaces(more=found.more, places=[
        ClaimPlace(seller=_seller(one.seller), run_by=one.run_by, run_by_seen_at=one.run_by_seen_at,
                   system_run_by=one.system_run_by) for one in found.listed])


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
        log.warning("can-claim could not be read: %s", failures.where(exc))
        raise HTTPException(503, NOT_NOW) from exc


@router.get("/can-claim/{system_id64}/sellers", response_model=ClaimPlaces, operation_id="getClaimPlaces")
@limiter.limit("60/minute")
async def get_claim_places(
    request: Request,
    response: Response,
    system_id64: SystemInPath,
    pool: asyncpg.Pool = Depends(get_readonly_pool),
    members: asyncpg.Pool = Depends(get_pool),
) -> ClaimPlaces:
    """Every place in reach that sells a claim on one system, and who runs it."""
    async def work() -> Optional[whose_colony.Places]:
        schema = await current_generation_schema(pool)
        if schema is None:
            raise HTTPException(503, NOT_NOW)
        async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read", readonly=True):
            return await whose_colony.load(conn, schema, system_id64)

    try:
        found = await asyncio.wait_for(work(), timeout=READ_TIMEOUT_SECONDS)
    except (TimeoutError, asyncpg.PostgresError) as exc:
        log.warning("the places that sell a claim could not be read: %s", failures.where(exc))
        raise HTTPException(503, NOT_NOW) from exc
    if found is None:
        raise HTTPException(404, "No such system.")
    user = await get_request_user(request)
    if user is not None:
        response.headers["Cache-Control"] = "private, no-store"
        async with members.acquire() as conn:
            found = whose_colony.with_who_runs_the_system(found, await factions.seen_since(
                conn, user.account_id, (one.seller.system_id64 for one in found.listed)))
    return places_of(found)


@router.get("/can-claim/{system_id64}/opens", response_model=ClaimOpens, operation_id="getClaimOpens")
@limiter.limit("60/minute")
async def get_claim_opens(
    request: Request,
    system_id64: SystemInPath,
    pool: asyncpg.Pool = Depends(get_readonly_pool),
) -> ClaimOpens:
    """Which systems nobody can claim today could be claimed from this one, once
    a port stands there."""
    async def work() -> Optional[claim_opens.Opens]:
        schema = await current_generation_schema(pool)
        if schema is None:
            raise HTTPException(503, NOT_NOW)
        async with pool.acquire() as conn, conn.transaction(isolation="repeatable_read", readonly=True):
            return await claim_opens.load(conn, schema, system_id64)

    try:
        found = await asyncio.wait_for(work(), timeout=READ_TIMEOUT_SECONDS)
    except (TimeoutError, asyncpg.PostgresError) as exc:
        log.warning("what a claim opens could not be read: %s", failures.where(exc))
        raise HTTPException(503, NOT_NOW) from exc
    if found is None:
        raise HTTPException(404, NOTHING_KEPT)
    return ClaimOpens(
        reach_ly=can_claim.CLAIM_REACH_LY, systems=found.systems, nothing_known=found.nothing_known,
        best=[OpenedForEconomy(economy=one.economy, up_to=one.up_to, system_id64=str(one.system_id64),
                               system_name=one.system_name, distance_ly=one.distance_ly) for one in found.best])
