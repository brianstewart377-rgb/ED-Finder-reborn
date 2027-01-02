"""A member's own mining runs and their own rates, for the Mining page (edfinder_api/mining_sales.py):

- ``GET /api/v1/mining/my-runs``: what each run was sold for and gave, the newest first;
- ``GET /api/v1/mining/my-rates``: their credits for one merit, in each system and in all that are alike;
- ``DELETE /api/v1/mining/my-runs``: delete all of it.

For the member who is signed in, and of theirs alone.
"""
from __future__ import annotations

import asyncio
from datetime import datetime
from typing import Annotated, Any, Literal, Optional
import uuid

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from edfinder_api import changes, mining_sales
from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool, get_readonly_pool
from edfinder_api.routers.v3 import current_canonical_generation

router = APIRouter(prefix="/api/v1/mining", tags=["mining"])

PRIVATE = {"Cache-Control": "private, no-store"}
TOO_SLOW = "Your runs could not be read right now. Please try again."


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class MinedIn(_Model):
    id64: str
    # None: the galaxy has no name for it.
    name: str | None


class MiningSale(_Model):
    at: datetime
    good: str
    name: str
    tons: int = Field(ge=1)
    credits: int = Field(ge=1)
    # Credits a ton.
    price: int
    # "mined": all of it in ``mined_in``. Otherwise why that is not known: it was on a carrier or in another ship, or it is of
    # several places, some of it bought perhaps.
    came_from: Literal["mined", "mixed", "carrier", "other-ship", "not-known"]
    mined_in: MinedIn | None
    # 0: nothing came. None: some came at that moment, and whether for this sale is not known.
    merits: int | None


class MiningRun(_Model):
    """What one commander sold in one docking."""

    docked_at: datetime
    # By the journal's number, and by name; None where the site has none for them.
    journal_fid: str
    commander: str | None
    system: MinedIn
    market_id: str
    station: str
    power: str
    rank: int | None
    # Whose system it was when they arrived: of the power they were pledged to, nobody's, or another power's. And the game's own figures.
    stood: mining_sales.Stood
    holder: str | None
    state: str | None
    done_for: int | None
    done_against: int | None
    # From its level to the next, 1 for all of it; below 0 it was short of its level. None: not known.
    progress: float | None
    tons: int
    credits: int
    # Of the sales of which it is known.
    merits: int
    # Of the sales that gave merits; None where none did.
    credits_a_merit: int | None
    sales: list[MiningSale] = Field(min_length=1)


class MiningTotals(_Model):
    runs: int
    sales: int
    tons: int
    credits: int
    merits: int
    # Of so many sales it is not known what they gave: ``merits`` is then the least.
    merits_not_known: int = 0


class MyMiningRuns(_Model):
    # False: they cannot be kept in this database yet.
    ready: bool
    # Of all there are, not of the runs below alone.
    all: MiningTotals
    runs: list[MiningRun]
    # Ask again with this as ``before`` for the older ones. None: these are the last.
    older: datetime | None


class MiningRate(_Model):
    # The power they were pledged to: a rate learnt under one says nothing of another.
    power: str
    # Of a system of their own power: near its level, the same by a member of rank 85 and more, or far past it by such a member. Runs
    # that fit none of these are in ``here`` alone.
    stood: mining_sales.Alike
    # The middle one of the newest runs, and the least and the most of them.
    credits_a_merit: int = Field(ge=0)
    least: int = Field(ge=0)
    most: int = Field(ge=0)
    runs: int = Field(ge=1)
    newest_at: datetime


class MiningRateHere(_Model):
    system_id64: str
    power: str
    stood: mining_sales.Stood
    credits_a_merit: int = Field(ge=0)
    least: int = Field(ge=0)
    most: int = Field(ge=0)
    runs: int = Field(ge=1)
    newest_at: datetime


class MiningRank(_Model):
    power: str
    journal_fid: str
    rank: int = Field(ge=0)
    at: datetime


class MyMiningRates(_Model):
    ready: bool
    # By the power and which systems are alike. One that is not here they have no sure sale of.
    rates: list[MiningRate]
    # The same in each system they sold in, the newest first: it goes before the one above there.
    here: list[MiningRateHere]
    # The newest rank that their sales say, of each commander in each power.
    ranks: list[MiningRank]


async def _member(request: Request) -> uuid.UUID:
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required", headers=PRIVATE)
    return user.account_id


def _run(sales: list[mining_sales.Text], names: dict[int, str]) -> MiningRun:
    first = sales[0]
    paid = [sale for sale in sales if sale["merits"]]
    merits = sum(sale["merits"] for sale in paid)
    return MiningRun(
        docked_at=first["docked_at"], journal_fid=first["journal_fid"], commander=first["commander"],
        system=MinedIn(id64=str(first["system_id64"]), name=names.get(first["system_id64"])),
        market_id=str(first["market_id"]), station=first["station_name"], power=first["power"],
        rank=max((sale["power_rank"] for sale in sales if sale["power_rank"] is not None), default=None),
        stood=mining_sales.stood(first), holder=first["holder"], state=first["power_state"], done_for=first["done_for"],
        done_against=first["done_against"], progress=first["progress"], tons=sum(sale["tons"] for sale in sales), credits=sum(sale["credits"] for sale in sales),
        merits=merits, credits_a_merit=round(sum(sale["credits"] for sale in paid) / merits) if merits else None,
        sales=[MiningSale(
            at=sale["sold_at"], good=sale["good"], name=sale["good_name"] or sale["good"].capitalize(), tons=sale["tons"], credits=sale["credits"],
            price=round(sale["credits"] / sale["tons"]), came_from=sale["came_from"],
            mined_in=None if sale["mined_in"] is None else MinedIn(id64=str(sale["mined_in"]), name=names.get(sale["mined_in"])),
            merits=sale["merits"]) for sale in sales])


async def _in_time[T](pool: asyncpg.Pool, ask: Any, none: T) -> T:
    """What ``ask`` reads in one read-only picture; ``none`` where the table is not there yet."""
    try:
        async with asyncio.timeout(mining_sales.READ_SECONDS), pool.acquire() as conn, conn.transaction(
                isolation="repeatable_read", readonly=True):
            await conn.execute("SELECT set_config('statement_timeout', $1, true)", str(mining_sales.READ_SECONDS * 1_000))
            return await ask(conn) if await mining_sales.ready(conn) else none
    except (TimeoutError, asyncpg.QueryCanceledError) as exc:
        raise HTTPException(503, TOO_SLOW, headers=PRIVATE) from exc


@router.get("/my-runs", response_model=MyMiningRuns, operation_id="getMyMiningRuns")
@limiter.limit("60/minute")
async def get_my_mining_runs(
    request: Request, response: Response,
    # The runs that began before this.
    before: Annotated[Optional[AwareDatetime], Query()] = None,
    most: Annotated[int, Query(ge=1, le=mining_sales.RUNS_MOST)] = 20,
    pool: asyncpg.Pool = Depends(get_readonly_pool),
) -> MyMiningRuns:
    """What the member's own mining runs were sold for and gave in merits, the newest first."""
    account = await _member(request)
    response.headers.update(PRIVATE)
    schema, _ = await current_canonical_generation(pool)

    async def ask(conn: asyncpg.Connection) -> MyMiningRuns:
        found = await mining_sales.my_runs(conn, schema, account, before, most)
        return MyMiningRuns(
            ready=True, all=MiningTotals(**dict(found.all)), runs=[_run(run, dict(found.names)) for run in found.runs],
            older=found.runs[-1][0]["docked_at"] if found.more else None)
    return await _in_time(pool, ask, MyMiningRuns(
        ready=False, all=MiningTotals(runs=0, sales=0, tons=0, credits=0, merits=0), runs=[], older=None))


@router.get("/my-rates", response_model=MyMiningRates, operation_id="getMyMiningRates")
@limiter.limit("60/minute")
async def get_my_mining_rates(request: Request, response: Response,
                              pool: asyncpg.Pool = Depends(get_readonly_pool)) -> MyMiningRates:
    """The member's own credits for one merit, in each system and in all that are alike, from their own sales."""
    account = await _member(request)
    response.headers.update(PRIVATE)

    def said(rate: mining_sales.Rate) -> dict[str, Any]:
        return {"power": rate.power, "stood": rate.stood, "credits_a_merit": rate.credits_a_merit, "least": rate.least, "most": rate.most, "runs": rate.runs,
                "newest_at": rate.newest_at}

    async def ask(conn: asyncpg.Connection) -> MyMiningRates:
        found = await mining_sales.my_rates(conn, account)
        return MyMiningRates(ready=True, rates=[MiningRate(**said(one)) for one in found.rates],
                             here=[MiningRateHere(**said(one.rate), system_id64=str(one.system)) for one in found.here],
                             ranks=[MiningRank(**dict(one)) for one in found.ranks])
    return await _in_time(pool, ask, MyMiningRates(ready=False, rates=[], here=[], ranks=[]))


@router.delete("/my-runs", status_code=204, operation_id="deleteMyMiningRuns")
@limiter.limit("20/minute")
@changes.says(changes.MINED)
async def delete_my_mining_runs(request: Request, pool: asyncpg.Pool = Depends(get_pool)) -> Response:
    """Delete all of the member's runs, and with them their own rates."""
    account = await _member(request)
    async with pool.acquire() as conn:
        if await mining_sales.ready(conn):
            await mining_sales.forget(conn, account)
    return Response(status_code=204, headers=PRIVATE)
