"""The next exobiology target, for the EDMC plugin's window
(``POST /api/v1/plugin/targets``), and its Skip (``.../targets/skip``). Only for members who have ticked both "Tell
ED-Finder which system I'm in" and "Show my next exobiology target" in its
settings (both off to start with).

It is the Exobiology page's own search and its own order
(``edfinder_api.exobiology.targets``), for the species that page opens with,
and it answers the best few systems instead of the whole list. What the member
has sampled is left out, as on the page, and so is what they marked done or
skipped there (``edfinder_api.member_marks``), so the window and the page name
the same next target. Nothing that is asked is kept.

Skip in the window is Skip on the page: the plugin sends the system and the
game's numbers of the planets it named there, which are looked up and marked
for the member. One that is marked already stays as it is. The plugin also
sends the systems it has passed with each question, for a site that could not
keep it.

The search is the heavy part, and this is asked by a program and not by a
person who is waiting. So one runs at a time: another is told to come back in a
minute. The plugin asks when it needs a new target, at most once a minute.

The plugin signs in with the member's key (routers/plugin_events.py).
"""
from __future__ import annotations

import asyncio
from collections.abc import Collection, Mapping, Sequence
from dataclasses import replace
from datetime import datetime, timezone
import time
from typing import Annotated, Final, Optional

import asyncpg
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api import member_marks
from edfinder_api.config import limiter, log
from edfinder_api.deps import get_pool, log_slow
from edfinder_api.exobiology import rules, targets
from edfinder_api.haul import keys
from edfinder_api.routers.plugin_events import key_from
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/plugin", tags=["plugin"])

# What the Exobiology page looks for unless told otherwise. Its chance has been
# measured, so the window can always say one.
SPECIES: Final = rules.CHOICES[rules.STRATUM].species
STOPS_MAX: Final = 5
LEAVE_OUT_MAX: Final = 200
NOT_READY = "ED-Finder cannot look for targets yet."
LATER = {"Retry-After": "60"}
_searching = asyncio.Lock()

SystemNumber = Annotated[int, Field(strict=True, ge=1, le=targets.BIGGEST_ID)]


class PluginTargetsAsked(BaseModel):
    # Nothing else is taken, so nothing else can be sent by mistake.
    model_config = ConfigDict(extra="forbid")

    # The system the commander is in, by its number.
    system: SystemNumber
    jump_range_ly: float = Field(ge=targets.JUMP_RANGE_MIN_LY, le=targets.JUMP_RANGE_MAX_LY, allow_inf_nan=False)
    radius_ly: int = Field(default=targets.RADIUS_DEFAULT_LY, ge=1, le=targets.RADIUS_MAX_LY)
    # Systems skipped, or been to already.
    leave_out: list[SystemNumber] = Field(default_factory=list, max_length=LEAVE_OUT_MAX)


class PluginTargetSkipped(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system: SystemNumber
    # The planets the window named there, by the game's own numbers in the system.
    planets: list[Annotated[int, Field(strict=True, ge=0, le=100_000)]] = Field(min_length=1, max_length=100)
    # In whole minutes, when it could not be sent at once.
    minutes_ago: int = Field(default=0, ge=0, le=60 * 24 * 7)


class PluginSkipKept(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False where ED-Finder does not have those planets, or no place for marks yet.
    kept: bool


class PluginTargetPlanet(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # "A 4", as the game's system map has it.
    name: str
    # The game's own number for it in its system, as journal lines give it.
    number: Optional[int] = None
    # What is likely there, and the beginning of the game's own name for each
    # kind ("Stratum"): a planet has one species of a kind.
    species: list[str]
    genera: list[str]
    # From 0 to 1.
    chance: float
    # Whether players have logged it there.
    seen: bool


class PluginTargetStop(BaseModel):
    """A system, and the planets in it where the member has something to do."""

    model_config = ConfigDict(extra="forbid")

    # A system's number does not fit a JavaScript number, so it is text.
    id64: str
    name: str
    # So that the plugin can say how many jumps are left without asking again.
    x_ly: float
    y_ly: float
    z_ly: float
    # The pay to expect, all chances counted.
    pay_cr: int
    planets: list[PluginTargetPlanet]


class PluginTargets(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False where ED-Finder does not have the system the commander is in.
    known: bool
    # The system they are in, when it is a target itself.
    here: Optional[PluginTargetStop] = None
    # The best others, best first.
    stops: list[PluginTargetStop]


def left_to_do(stop: targets.Stop, marked: Collection[int]) -> Optional[targets.Stop]:
    """The stop with only the planets that are neither sampled nor marked, and
    what those are worth; None where there is none."""
    left = [one for one in stop.targets if one.sampled_at is None and one.planet.body_pk not in marked]
    if not left:
        return None
    # The surest come first, and only those as sure as they are count.
    return replace(stop, targets=left, pay_cr=sum(one.pay_cr for one in left if one.evidence == left[0].evidence))


def chosen(stops: Sequence[targets.Stop], system: int, leave_out: Collection[int],
           marked: Collection[int] = ()) -> list[targets.Stop]:
    """The system they are in, where it is a target, and the best few others."""
    open_ones = [left for one in stops if (left := left_to_do(one, marked)) is not None]
    here = [one for one in open_ones if one.system.id64 == system]
    others = [one for one in open_ones if one.system.id64 != system and one.system.id64 not in leave_out]
    return here + others[:STOPS_MAX]


def _stop(one: targets.Stop, places: Mapping[int, tuple[float, float, float]]) -> PluginTargetStop:
    name = one.system.name
    x, y, z = places[one.system.id64]
    return PluginTargetStop(
        id64=str(one.system.id64), name=name, x_ly=x, y_ly=y, z_ly=z, pay_cr=round(one.pay_cr),
        planets=[_planet(target, name) for target in one.targets])


def _planet(target: targets.Target, system: str) -> PluginTargetPlanet:
    counted = [find for find in target.finds if find.counted]
    first, name = counted[0].likely, target.planet.name
    return PluginTargetPlanet(
        name=name[len(system) + 1:] if name.startswith(system + " ") else name,
        number=target.planet.frontier_body_id,
        species=[find.species["name"] for find in counted],
        genera=sorted({find.species["genus_code"] for find in counted}),
        chance=first.weight, seen=first.basis == rules.BASIS_SEEN)


@router.post("/targets", response_model=PluginTargets, operation_id="askPluginTargets")
@limiter.limit("10/minute")
async def ask_plugin_targets(
    request: Request, body: PluginTargetsAsked, authorization: Optional[str] = Header(default=None),
    pool: asyncpg.Pool = Depends(get_pool),
) -> PluginTargets:
    secret = key_from(authorization)
    if secret is None:
        raise HTTPException(401, "A plugin key is needed", headers={"WWW-Authenticate": "Bearer"})
    async with pool.acquire() as conn:
        if not await keys.ready(conn):
            raise HTTPException(503, NOT_READY, headers=LATER)
        account = await keys.account_for_key(conn, secret)
        marked = await member_marks.planets(conn, account) if account else frozenset()
    if account is None:
        raise HTTPException(401, "This plugin key is not accepted", headers={"WWW-Authenticate": "Bearer"})
    schema = await current_generation_schema(pool)
    if schema is None or _searching.locked():
        raise HTTPException(503, NOT_READY, headers=LATER)
    started = time.monotonic()
    async with _searching:
        try:
            async with pool.acquire() as conn:
                start = await targets.start_system(conn, schema, body.system)
                if start is None:
                    return PluginTargets(known=False, stops=[])
                found = await targets.read(conn, schema, SPECIES, (start["x_ly"], start["y_ly"], start["z_ly"]),
                                           body.radius_ly, account)
                best = chosen(targets.ranked(SPECIES, found, body.jump_range_ly, datetime.now(timezone.utc)),
                              body.system, frozenset(body.leave_out), marked)
                places = await targets.places(conn, schema, [one.system.id64 for one in best])
        except asyncpg.exceptions.QueryCanceledError as error:
            log.warning("exobiology: the plugin's search of %s ly was ended after %s ms",
                        body.radius_ly, targets.STATEMENT_TIMEOUT_MS)
            raise HTTPException(503, "That search took too long.", headers=LATER) from error
    log_slow("plugin_targets", (time.monotonic() - started) * 1000)
    stops = [_stop(one, places) for one in best if one.system.id64 in places]
    here = next((one for one in stops if one.id64 == str(body.system)), None)
    return PluginTargets(known=True, here=here, stops=[one for one in stops if one is not here])


# The unique index on these two columns finds each at once.
BODIES_SQL: Final = "SELECT body_pk FROM {schema}.bodies WHERE system_id64 = $1 AND frontier_body_id = ANY($2::bigint[])"


@router.post("/targets/skip", response_model=PluginSkipKept, operation_id="skipPluginTarget")
@limiter.limit("60/minute")
async def skip_plugin_target(
    request: Request, body: PluginTargetSkipped, authorization: Optional[str] = Header(default=None),
    pool: asyncpg.Pool = Depends(get_pool),
) -> PluginSkipKept:
    secret = key_from(authorization)
    if secret is None:
        raise HTTPException(401, "A plugin key is needed", headers={"WWW-Authenticate": "Bearer"})
    schema = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        if schema is None or not await keys.ready(conn):
            raise HTTPException(503, NOT_READY, headers=LATER)
        account = await keys.account_for_key(conn, secret)
        if account is None:
            raise HTTPException(401, "This plugin key is not accepted", headers={"WWW-Authenticate": "Bearer"})
        if not await member_marks.ready(conn):
            return PluginSkipKept(kept=False)
        # The schema name is checked by v3_schema.current_generation_schema.
        found = await conn.fetch(BODIES_SQL.format(schema=schema), body.system, sorted(set(body.planets)))
        if found:
            async with conn.transaction():
                # Only where the page says nothing of the planet: Done there stays Done.
                await member_marks.change(conn, account, [
                    member_marks.Change(member_marks.PLANET, str(row["body_pk"]), "skip", body.minutes_ago)
                    for row in found], from_before=True)
        return PluginSkipKept(kept=bool(found))
