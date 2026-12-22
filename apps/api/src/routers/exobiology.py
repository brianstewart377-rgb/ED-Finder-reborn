"""The Exobiology page's data: where a valuable species is likely, near
wherever the pilot is.

``GET /api/v1/exobiology/targets``: the ranked list near a system, for one
species. Worked out when it is asked, within the limits in
``edfinder_api.exobiology.targets``.

``GET /api/v1/exobiology/last-seen``: the newest system the member's own
journals or plugin put them in, to start the search from.

Signed-in members only. The first is limited as Find's searches are.
"""
from __future__ import annotations

from datetime import datetime, timezone
import time
from typing import Literal, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict

from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter, log, settings
from edfinder_api.deps import get_pool, log_slow
from edfinder_api.exobiology import ranking, rules, targets
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/exobiology", tags=["exobiology"])

NOT_READY = "The galaxy is not ready on this site yet."
TOO_SLOW = "That search took too long. Try a smaller distance, or try again in a minute."
STRATUM = "stratum-tectonicas"


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ExobiologySpecies(_Model):
    id: str
    name: str
    # What it pays, and what it pays with the first-time bonus.
    value_cr: int
    value_with_bonus_cr: int
    sample_spacing_m: int


class ExobiologyPlace(_Model):
    # A system's number does not fit a JavaScript number, so it is text.
    id64: str
    name: str


class ExobiologyChance(_Model):
    # From 0 to 1, and what it is from: the genera a surface map listed, the
    # number of biological signals, or the gravity.
    chance: float
    basis: Literal["genus_list", "signals", "gravity"]
    # None where they have not been counted.
    biological_signals: Optional[int] = None


class ExobiologyWalked(_Model):
    # Whether anyone has walked on the planet, and when that was seen. Unknown
    # until the site keeps a record of it.
    state: Literal["yes", "no", "unknown"]
    seen_at: Optional[datetime] = None


class ExobiologyBonus(_Model):
    # The chance, from 0 to 1, that the first-time bonus is still there.
    chance: float
    basis: Literal["walked_on", "not_walked_on", "genus_list", "signals", "recent_upload", "nothing_recent"]
    # Of ``measured`` planets with the same signs, ``measured_walked`` had been
    # walked on. None where a record says walked or not.
    measured_walked: Optional[int] = None
    measured: Optional[int] = None


class ExobiologyStar(_Model):
    # "unknown": which star decides, or its class, cannot be told.
    state: Literal["fits", "unknown"]
    star_class: Optional[str] = None


class ExobiologyTarget(_Model):
    rank: int
    system: ExobiologyPlace
    distance_ly: float
    # The fewest, in a straight line.
    jumps: int
    planets_known: int
    # Other targets on the list in the same system.
    also_here: int
    body_id: str
    body_name: str
    distance_to_arrival_ls: Optional[float] = None
    species: ExobiologyChance
    walked: ExobiologyWalked
    bonus: ExobiologyBonus
    # Estimates: the pay to expect, all chances counted, and the time.
    expected_cr: int
    minutes: float
    cr_per_hour: int
    gravity_g: float
    temperature_k: float
    atmosphere: str
    pressure_atm: Optional[float] = None
    star: ExobiologyStar
    # "old_record": from before Odyssey, when no planet with an atmosphere
    # could be landed on, so the record does not say.
    landing: Literal["yes", "old_record"]
    record_at: Optional[datetime] = None
    record_before_odyssey: bool


class ExobiologyTargets(_Model):
    species: ExobiologySpecies
    start: ExobiologyPlace
    radius_ly: int
    jump_range_ly: float
    systems_looked_at: int
    # Everything out to here was looked at; less than the radius where a
    # limit was reached.
    searched_ly: float
    # How many targets there are; the list holds the best of them.
    total: int
    targets: list[ExobiologyTarget]


class ExobiologyLastSeen(_Model):
    # None where nothing the member has sent says where they are.
    system: Optional[ExobiologyPlace] = None
    seen_at: Optional[datetime] = None
    # An uploaded journal, or a construction site the plugin saw them docked at.
    source: Optional[Literal["journal", "construction_site"]] = None


def answer(species: dict, start: ExobiologyPlace, radius_ly: int, jump_range_ly: float,
           found: targets.Found, now: datetime) -> ExobiologyTargets:
    """The answer, from what was read."""
    ranked = targets.ranked(species, found, jump_range_ly, now)
    return ExobiologyTargets(
        species=ExobiologySpecies(
            id=species["id"], name=species["name"], value_cr=species["value_cr"],
            value_with_bonus_cr=ranking.with_bonus(species["value_cr"]),
            sample_spacing_m=species["sample_spacing_m"]),
        start=start, radius_ly=radius_ly, jump_range_ly=jump_range_ly,
        systems_looked_at=found.systems_looked_at, searched_ly=round(found.searched_ly, 1),
        total=len(ranked),
        targets=[_target(place, one) for place, one in enumerate(ranked[:targets.TARGETS_MAX], start=1)])


def _target(rank: int, one: targets.Target) -> ExobiologyTarget:
    planet = one.planet
    return ExobiologyTarget(
        rank=rank, system=ExobiologyPlace(id64=str(one.system.id64), name=one.system.name),
        distance_ly=round(one.system.distance_ly, 1), jumps=one.jumps, planets_known=one.planets_known,
        also_here=one.also_here, body_id=str(planet.body_pk), body_name=planet.name,
        distance_to_arrival_ls=planet.distance_from_arrival_ls,
        species=ExobiologyChance(chance=one.likely.chance, basis=one.likely.basis,
                                 biological_signals=one.likely.biological_signals),
        walked=ExobiologyWalked(state=one.walked.state, seen_at=one.walked.seen_at),
        bonus=ExobiologyBonus(chance=round(one.bonus.chance, 3), basis=one.bonus.basis,
                              measured_walked=one.bonus.walked, measured=one.bonus.of),
        expected_cr=one.worth.expected_cr, minutes=one.worth.minutes, cr_per_hour=one.worth.cr_per_hour,
        gravity_g=planet.gravity_g, temperature_k=planet.temperature_k, atmosphere=planet.atmosphere,
        pressure_atm=one.pressure_atm,
        star=ExobiologyStar(state=one.likely.star.state, star_class=one.likely.star.star_class),
        landing=one.likely.landing, record_at=planet.updated_at,
        record_before_odyssey=planet.updated_at is not None and planet.updated_at < rules.ODYSSEY)


async def _member(request: Request):
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    return user


async def _galaxy(pool: asyncpg.Pool) -> str:
    schema = await current_generation_schema(pool)
    if schema is None:
        raise HTTPException(503, NOT_READY)
    return schema


@router.get("/targets", response_model=ExobiologyTargets, operation_id="getExobiologyTargets")
@limiter.limit(settings.rate_limit_search)
async def exobiology_targets(
    request: Request,
    system: str = Query(pattern=r"^[0-9]{1,19}$", description="The system to search around, by its id64."),
    radius_ly: int = Query(targets.RADIUS_DEFAULT_LY, ge=1, le=targets.RADIUS_MAX_LY),
    jump_range_ly: float = Query(ge=targets.JUMP_RANGE_MIN_LY, le=targets.JUMP_RANGE_MAX_LY,
                                 allow_inf_nan=False),
    species: str = Query(STRATUM, max_length=60),
    pool: asyncpg.Pool = Depends(get_pool),
) -> ExobiologyTargets:
    user = await _member(request)
    chosen = rules.SPECIES.get(species)
    if chosen is None:
        raise HTTPException(422, f"Unknown species. Valid values: {list(rules.SPECIES)}")
    id64 = int(system)
    if id64 > targets.BIGGEST_ID:
        raise HTTPException(422, "system is not a system's number.")
    started = time.monotonic()
    schema = await _galaxy(pool)
    try:
        async with pool.acquire() as connection:
            start = await targets.start_system(connection, schema, id64)
            if start is None:
                raise HTTPException(404, "ED-Finder does not have that system.")
            found = await targets.read(connection, schema, chosen,
                                       (start["x_ly"], start["y_ly"], start["z_ly"]), radius_ly, user.account_id)
    except asyncpg.exceptions.QueryCanceledError as error:
        log.warning("exobiology: a search of %s ly was ended after %s ms", radius_ly, targets.STATEMENT_TIMEOUT_MS)
        raise HTTPException(503, TOO_SLOW, headers={"Retry-After": "30"}) from error
    result = answer(chosen, ExobiologyPlace(id64=str(start["id64"]), name=start["name"]),
                    radius_ly, jump_range_ly, found, datetime.now(timezone.utc))
    log_slow("exobiology_targets", (time.monotonic() - started) * 1000)
    return result


@router.get("/last-seen", response_model=ExobiologyLastSeen, operation_id="getExobiologyLastSeen")
async def exobiology_last_seen(request: Request, pool: asyncpg.Pool = Depends(get_pool)) -> ExobiologyLastSeen:
    """The newest system the member's own journals or plugin put them in."""
    user = await _member(request)
    schema = await _galaxy(pool)
    async with pool.acquire() as connection:
        seen = await targets.last_seen(connection, schema, user.account_id)
    if seen is None:
        return ExobiologyLastSeen()
    return ExobiologyLastSeen(system=ExobiologyPlace(id64=str(seen.id64), name=seen.name),
                              seen_at=seen.seen_at, source=seen.source)
