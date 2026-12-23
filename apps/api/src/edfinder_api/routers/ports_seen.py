"""What the ports of a system really are: ``GET /api/v1/systems/{system}/ports``.

Each fixed station there with its economies, services, pads and the goods
construction sites ask for that it has in stock, each with the day it was seen;
and how many people live in the system. Only what the game shows everybody, so
it works signed out. The look-up is in edfinder_api/ports_seen.py.
"""
from __future__ import annotations

import asyncio
from datetime import datetime
from typing import Annotated, Literal, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from pydantic import BaseModel, ConfigDict

from edfinder_api import ports_seen
from edfinder_api.config import limiter
from edfinder_api.deps import get_readonly_pool
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1", tags=["ports"])

SystemInPath = Annotated[int, Path(ge=1, le=9223372036854775807)]
TIMEOUT_SECONDS = 5.0

Service = Literal["shipyard", "outfitting", "vista_genomics", "universal_cartographics", "system_colonisation"]


class SeenEconomy(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # As Plan names them: "HighTech".
    name: str
    # The game's own figure: 1.55 is 155%. Empty where only its place is known.
    share: Optional[float] = None
    # 1 for the port's main economy, 2 for its second. Empty where that is not known.
    rank: Optional[int] = None


class SeenGood(BaseModel):
    model_config = ConfigDict(extra="forbid")

    symbol: str
    name: str
    stock_t: int


class SeenPads(BaseModel):
    model_config = ConfigDict(extra="forbid")

    small: int
    medium: int
    large: int


class SeenPort(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Empty where the galaxy data has no number for it.
    market_id: Optional[str] = None
    # Without the "Orbital Construction Site: " a building site has in front.
    name: str
    # A building site, not a port yet.
    building: bool
    # Those with a rank first, in order.
    economies: list[SeenEconomy]
    economies_at: Optional[datetime] = None
    # "docking": a player's game said so as they docked. "nightly": Spansh's file.
    economies_from: Optional[Literal["docking", "nightly"]] = None
    # Those of the five that matter to a builder. Empty when not known.
    services: Optional[list[Service]] = None
    pads: Optional[SeenPads] = None
    # The largest, where only that is known.
    largest_pad: Optional[Literal["S", "M", "L"]] = None
    # When a player last docked at it: its economies stood so then. Where nobody
    # is known to have, when one came near. Empty until migration 055.
    docked_at: Optional[datetime] = None
    # The planet of a port on the ground, by its whole name, where a docking said.
    planet: Optional[str] = None
    run_by: Optional[str] = None
    # The game called it damaged at the last docking.
    damaged: bool = False
    # When a player first docked at it finished. Only where the live feed knew
    # it as a building site before.
    finished_at: Optional[datetime] = None
    # The newest time anything of it was reported.
    last_seen_at: Optional[datetime] = None
    # The goods construction sites ask for that it had in stock, the most first.
    goods: list[SeenGood]
    market_at: Optional[datetime] = None
    # A player looked since the night's markets were read, so the time is to the minute.
    market_live: bool = False


class SystemPorts(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system_id64: str
    # Empty where nothing is known of who lives there.
    population: Optional[int] = None
    security: Optional[str] = None
    state_at: Optional[datetime] = None
    # How many goods construction sites ask for, in all; 0 when not known.
    building_goods: int
    ports: list[SeenPort]


def ports_said(system_id64: int, found: ports_seen.SystemPorts) -> SystemPorts:
    """What was found, as the address says it."""
    return SystemPorts(
        system_id64=str(system_id64), population=found.population, security=found.security, state_at=found.state_at,
        building_goods=found.building_goods,
        ports=[SeenPort(
            market_id=None if port.market_id is None else str(port.market_id),
            name=ports_seen.shown_name(port.name), building=port.building,
            economies=[SeenEconomy(name=one.name, share=one.share, rank=one.rank) for one in port.economies],
            economies_at=port.economies_at, economies_from=port.economies_from,
            services=None if port.services is None else list(port.services),
            pads=None if port.pads is None else SeenPads(small=port.pads[0], medium=port.pads[1], large=port.pads[2]),
            largest_pad=port.largest_pad, docked_at=port.docked_at, planet=port.planet,
            run_by=port.run_by, damaged=port.damaged, finished_at=port.finished_at, last_seen_at=port.last_seen_at,
            goods=[SeenGood(symbol=good.symbol, name=good.name, stock_t=good.stock_t) for good in port.goods],
            market_at=port.market_at, market_live=port.market_live) for port in found.ports])


@router.get("/systems/{system_id64}/ports", response_model=SystemPorts, operation_id="getSystemPorts")
@limiter.limit("120/minute")
async def get_system_ports(
    request: Request, response: Response, system_id64: SystemInPath,
    pool: asyncpg.Pool = Depends(get_readonly_pool),
) -> SystemPorts:
    """The ports of a system, as players last saw them."""
    async def found() -> ports_seen.SystemPorts:
        galaxy = await current_generation_schema(pool)
        async with pool.acquire() as conn:
            return await ports_seen.load(conn, system_id64, galaxy)
    try:
        return ports_said(system_id64, await asyncio.wait_for(found(), timeout=TIMEOUT_SECONDS))
    except TimeoutError:
        raise HTTPException(503, "The ports took too long to read; please try again") from None
