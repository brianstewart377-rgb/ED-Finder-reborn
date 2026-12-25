"""Who runs a system, and how the member's own systems stand.

- ``GET /api/v1/systems/{system}/factions``: the factions of any system, from
  the night's picture. Works signed out. A member who has the system on their
  own list gets what a player saw of it since, where that is newer.
- ``GET /api/v1/my-factions``: the member's own systems with their factions,
  each with an earlier reading to measure a change from, and after them the ones
  that a faction they follow is in. Which they follow is a mark
  (routers/member_marks.py).
- ``GET /api/v1/my-factions/{system}/history``: the last weeks of one of them.
- ``GET /api/v1/my-factions/{system}/population``: how many people live in one of
  them, and how many did on the first day that was counted for the member.
- ``GET /api/v1/my-factions/population``: the same of all their own systems in one
  answer, for the list on Build.

The first says only what the game shows everybody. History is given only to a
member who has the system as their own, or follows a faction that is in it, and
only from when that was so: see
edfinder_api/factions.py for why. For any other system the answer is that it is
not theirs, whether or not the site keeps its history for somebody else.
"""
from __future__ import annotations

from datetime import datetime
from typing import Annotated, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from pydantic import BaseModel, ConfigDict

from edfinder_api import factions as kept
from edfinder_api.auth import AuthenticatedUser, get_request_user
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool, get_readonly_pool
from edfinder_api.journal.commanders import verified_commanders
from edfinder_api.routers.haul import HaulCommander, _to_choose

router = APIRouter(prefix="/api/v1", tags=["factions"])

PRIVATE = {"Cache-Control": "private, no-store"}
SystemInPath = Annotated[int, Path(ge=1, le=9223372036854775807)]


class SystemFaction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    allegiance: Optional[str] = None
    government: Optional[str] = None
    # Its share of the system's influence: 0.42 is 42%.
    influence: Optional[float] = None
    controlling: bool
    # The states it is in, the ones on their way, and the ones wearing off.
    active: list[str]
    coming: list[str]
    ending: list[str]


class SystemFactions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system_id64: str
    population: int
    # When a player's game last read them. Empty when that is not known.
    read_at: Optional[datetime] = None
    # The largest share first; none where nobody lives.
    factions: list[SystemFaction]


class FactionReading(BaseModel):
    """The factions of a system at an earlier time."""
    model_config = ConfigDict(extra="forbid")

    read_at: datetime
    controlling: Optional[str] = None
    # Each faction's share by its name: 0.42 is 42%.
    shares: dict[str, float]


class MySystemFactions(SystemFactions):
    system_name: str
    # What makes it the member's own. None of the three: it is not, and a
    # faction they follow is in it.
    claimed: bool
    planned: bool
    bookmarked: bool
    # The commander who claimed it, when known.
    journal_fid: Optional[str] = None
    # To measure a change from: about a week older, or the last one before.
    before: Optional[FactionReading] = None


class FollowedFaction(BaseModel):
    """A faction the member follows, in every system it is in."""
    model_config = ConfigDict(extra="forbid")

    name: str
    systems: int
    # How many of them it is in control of.
    runs: int


class MyFactions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False until the site's database has a place for the history.
    ready: bool
    # The factions the member follows, two at most.
    followed: list[FollowedFaction]
    systems: list[MySystemFactions]
    # How many more of the member's systems there are than are listed.
    left_out: int
    # How many have no factions, because nobody lives there yet.
    without_factions: int
    my_commanders: list[HaulCommander]


class FactionHistory(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ready: bool
    # Whether the system is one of the member's own. If not, nothing is said.
    mine: bool
    # The oldest first.
    readings: list[FactionReading]


class PopulationSince(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ready: bool
    # Whether the system is one of the member's own. If not, nothing is said.
    mine: bool
    # As last read in the game, and when.
    population: Optional[int] = None
    read_at: Optional[datetime] = None
    # The first day that is counted for the member, and how many there were.
    # Empty until the first night.
    since: Optional[datetime] = None
    population_then: Optional[int] = None


class SystemPeople(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system_id64: str
    population: int
    since: Optional[datetime] = None
    population_then: Optional[int] = None


class MyPopulation(BaseModel):
    """The member's own systems that somebody lives in."""
    model_config = ConfigDict(extra="forbid")

    systems: list[SystemPeople]


async def _member(request: Request) -> AuthenticatedUser:
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    return user


def _factions(picture: kept.Picture) -> list[SystemFaction]:
    return [SystemFaction(name=one.name, allegiance=one.allegiance, government=one.government,
                          influence=one.influence, controlling=one.is_controlling,
                          active=one.active, coming=one.coming, ending=one.ending) for one in picture.factions]


@router.get("/systems/{system_id64}/factions", response_model=SystemFactions, operation_id="getSystemFactions")
@limiter.limit("120/minute")
async def get_system_factions(
    request: Request, response: Response, system_id64: SystemInPath,
    pool: asyncpg.Pool = Depends(get_pool), readonly: asyncpg.Pool = Depends(get_readonly_pool),
) -> SystemFactions:
    """The factions of a system, as last read in the game."""
    user = await get_request_user(request)
    if user is not None:
        response.headers.update(PRIVATE)
    async with (readonly if user is None else pool).acquire() as conn:
        found = (await kept.pictures(conn, [system_id64], user.account_id if user else None)).get(system_id64)
    if found is None:
        return SystemFactions(system_id64=str(system_id64), population=0, factions=[])
    return SystemFactions(system_id64=str(system_id64), population=found.population, read_at=found.read_at,
                          factions=_factions(found))


@router.get("/my-factions", response_model=MyFactions, operation_id="getMyFactions")
@limiter.limit("60/minute")
async def get_my_factions(
    request: Request, response: Response, pool: asyncpg.Pool = Depends(get_pool),
) -> MyFactions:
    """The member's own systems and who runs them, and the systems of the factions
    they follow. Which systems are theirs is told to nobody else."""
    user = await _member(request)
    response.headers.update(PRIVATE)
    async with pool.acquire() as conn:
        mine, left_out, without = await kept.own_systems(conn, user.account_id)
        now = await kept.pictures(conn, [one.system_id64 for one in mine], user.account_id) if mine else {}
        followed = await kept.followed(conn, user.account_id)
        ready = await kept.ready(conn)
        before = await kept.before(conn, user.account_id, list(now.values())) if ready and now else {}
        commanders = await _to_choose(conn, await verified_commanders(conn, user.account_id))
    systems = []
    for one in mine:
        picture, earlier = now.get(one.system_id64), before.get(one.system_id64)
        if picture is None:
            continue
        systems.append(MySystemFactions(
            system_id64=str(one.system_id64), system_name=picture.name, population=picture.population,
            read_at=picture.read_at, factions=_factions(picture),
            claimed=one.claimed, planned=one.planned, bookmarked=one.bookmarked, journal_fid=one.journal_fid,
            before=FactionReading(read_at=earlier.read_at, controlling=earlier.controlling,
                                  shares=_rounded(earlier.shares)) if earlier else None))
    return MyFactions(ready=ready, systems=systems,
                      followed=[FollowedFaction(name=one.name, systems=one.systems, runs=one.runs) for one in followed],
                      left_out=left_out, without_factions=without,
                      my_commanders=commanders)


@router.get("/my-factions/{system_id64}/history", response_model=FactionHistory, operation_id="getFactionHistory")
@limiter.limit("120/minute")
async def get_faction_history(
    request: Request, response: Response, system_id64: SystemInPath, pool: asyncpg.Pool = Depends(get_pool),
) -> FactionHistory:
    """The last weeks of a system the member has as their own."""
    user = await _member(request)
    response.headers.update(PRIVATE)
    async with pool.acquire() as conn:
        ready = await kept.ready(conn)
        mine = await kept.is_own(conn, user.account_id, system_id64)
        rows = await kept.readings(conn, user.account_id, system_id64) if ready and mine else []
    found: dict[datetime, FactionReading] = {}
    for row in rows:
        one = found.setdefault(row.read_at, FactionReading(read_at=row.read_at, shares={}))
        one.shares[row.faction_name] = round(row.influence, 6)
        if row.is_controlling:
            one.controlling = row.faction_name
    return FactionHistory(ready=ready, mine=mine, readings=list(found.values()))


@router.get("/my-factions/population", response_model=MyPopulation, operation_id="getMyPopulation")
@limiter.limit("60/minute")
async def get_my_population(
    request: Request, response: Response, pool: asyncpg.Pool = Depends(get_pool),
) -> MyPopulation:
    """How the member's own systems have grown: ``MAX_SYSTEMS`` at most, and not
    those that only a faction they follow is in."""
    user = await _member(request)
    response.headers.update(PRIVATE)
    async with pool.acquire() as conn:
        listed, _, _ = await kept.own_systems(conn, user.account_id)
        mine = [one.system_id64 for one in listed if one.claimed or one.planned or one.bookmarked]
        now = await kept.people_now(conn, user.account_id, mine) if mine else {}
        then = await kept.people_then(conn, user.account_id, mine) if mine and await kept.people_ready(conn) else {}
    return MyPopulation(systems=[SystemPeople(
        system_id64=str(system), population=now[system][0],
        since=then[system].since if system in then else None,
        population_then=then[system].population if system in then else None,
    ) for system in mine if system in now and now[system][0] > 0])


@router.get("/my-factions/{system_id64}/population", response_model=PopulationSince, operation_id="getPopulationSince")
@limiter.limit("120/minute")
async def get_population_since(
    request: Request, response: Response, system_id64: SystemInPath, pool: asyncpg.Pool = Depends(get_pool),
) -> PopulationSince:
    """How a system the member has as their own has grown."""
    user = await _member(request)
    response.headers.update(PRIVATE)
    async with pool.acquire() as conn:
        ready = await kept.people_ready(conn)
        mine = await kept.is_own(conn, user.account_id, system_id64)
        if not (ready and mine):
            return PopulationSince(ready=ready, mine=mine)
        population, read_at = (await kept.people_now(conn, user.account_id, [system_id64])).get(system_id64, (None, None))
        then = (await kept.people_then(conn, user.account_id, [system_id64])).get(system_id64)
    return PopulationSince(
        ready=True, mine=True, population=population, read_at=read_at,
        since=then.since if then else None, population_then=then.population if then else None)


def _rounded(shares: dict[str, float]) -> dict[str, float]:
    """The table keeps a share to seven figures; Spansh gives six."""
    return {name: round(share, 6) for name, share in shares.items()}
