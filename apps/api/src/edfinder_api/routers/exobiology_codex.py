"""``GET /api/v1/exobiology/codex``: what the member has found, in which colour
and region, and what other players have reported
(``edfinder_api.exobiology.codex``). The page counts by itself.

``GET /api/v1/exobiology/codex/places``: a few systems where players have reported
one entry, the nearest to the member first (``edfinder_api.exobiology.codex_places``).

Signed-in members only, their own finds only, and limited as Find's searches are.
"""
from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
import time
from typing import Any, Literal, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict

from edfinder_api import failures
from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter, log, settings
from edfinder_api.deps import get_pool, log_slow
from edfinder_api.exobiology import codex, codex_pictures, codex_places, regions
from edfinder_api.my_route import Fid
from edfinder_api.routers.exobiology import NOT_READ, NOT_READY, PRIVATE, _whose
from edfinder_api.routers.exobiology_codex_pictures import CodexPicture, said
from edfinder_api.v3_schema import current_generation_schema

CODE = "^[a-z0-9_]{1,128}$"
PLACES_NOT_READ = "The reports could not be read right now. Please try again."

router = APIRouter(prefix="/api/v1/exobiology", tags=["exobiology"])


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CodexCommander(_Model):
    # The commander's number in the game's journals.
    fid: str
    name: str


class CodexRegion(_Model):
    # The game's own number for it, 1 to 42.
    id: int
    name: str


class CodexColour(_Model):
    # The last part of the variant's name: "k", "tellurium".
    code: str
    name: str
    # The colour to paint it in, and what decides it ("K star"). None where the
    # catalogue does not say.
    hue: Optional[codex.Hue] = None
    because: Optional[str] = None
    # A player's, of this colour. None where there is none, or not yet.
    picture: Optional[CodexPicture] = None


Kind = Literal["life", "geology", "stars", "planets", "guardian", "thargoid"]


class CodexSpecies(_Model):
    """One entry: a species, or a kind of star, planet, vent or ruin."""

    code: str
    kind: Kind
    # What the page puts it under.
    genus: str
    name: str
    # What a sample pays without the first-time bonus; None where nobody buys it.
    value_cr: Optional[int] = None
    # It floats in space, and is on no planet.
    in_space: bool = False
    # Of a species that has one colour only, what to paint it in.
    hue: Optional[codex.Hue] = None
    # Empty where it has one look only.
    colours: list[CodexColour]
    # Of the species itself, or else that of the first of its colours that has one.
    picture: Optional[CodexPicture] = None


class CodexFind(_Model):
    """One entry in one colour in one region, found by one commander."""

    # Each is in ``species``. No colour: the species has none, or an old line
    # does not say it.
    species: str
    colour: Optional[str] = None
    # None where nothing says where the system is.
    region_id: Optional[int] = None
    commander_fid: str
    # The first time, and where that was.
    first_at: datetime
    system_id64: str
    system_name: Optional[str] = None
    # None in space, and where their journals do not name it.
    body_name: Optional[str] = None
    # On how many different bodies, that one with them.
    times: int


class CodexReported(_Model):
    species: str
    colour: Optional[str] = None
    # All that it was reported in, by their numbers.
    region_ids: list[int]


class ExobiologyCodex(_Model):
    commanders: list[CodexCommander]
    # The newest line of their journals.
    read_to: Optional[datetime] = None
    # The region they were last seen in.
    here: Optional[CodexRegion] = None
    regions: list[CodexRegion]
    species: list[CodexSpecies]
    # The newest first.
    finds: list[CodexFind]
    # False: their scans were too many to read in time, so stars and planets are
    # those of their codex entries alone.
    scans_read: bool
    # By players, the member among them; never all there is. From Canonn's files of
    # codex entries, and from the public feed since December 2026.
    reported: list[CodexReported]
    # The kinds of which that is known at all. Of the others nothing is known, which
    # does not mean that nobody has reported any.
    reported_kinds: list[Kind]


class CodexPlace(_Model):
    system_id64: str
    system_name: str
    # The planet, where the report named it.
    body_name: Optional[str] = None
    # Where on the planet, in degrees, where the report had it: both or neither.
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    region_id: int
    # When that was reported.
    seen_at: datetime
    distance_ly: Optional[float] = None


class ExobiologyCodexPlaces(_Model):
    # Where the member was last seen, which the distances are from.
    near: Optional[str] = None
    # Those in the region that was asked for, or in others where it has none.
    places: list[CodexPlace]
    # None found so far, and not all has been read since the site was started: ask
    # again in a few seconds.
    still_reading: bool


def _region(number: int) -> CodexRegion:
    return CodexRegion(id=number, name=regions.NAMES[number] or "")


def _species(one: dict[str, Any], pictures: Mapping[str, codex_pictures.Picture]) -> CodexSpecies:
    code, colours = one["code"], one["colours"]
    return CodexSpecies(
        **{name: one[name] for name in ("code", "kind", "genus", "name", "value_cr")},
        in_space=one.get("in_space", False), hue=one.get("hue"),
        picture=said(codex_pictures.of_species(pictures, code, [colour["code"] for colour in colours])),
        colours=[CodexColour(**{name: colour.get(name) for name in ("code", "name", "hue", "because")},
                             picture=said(pictures.get(f"{code}_{colour['code']}"))) for colour in colours])


def answer(read: codex.Codex) -> ExobiologyCodex:
    """The answer, from what was read."""
    fids = {number: fid for number, fid, _ in read.commanders}
    reported: dict[tuple[str, str | None], list[int]] = {}
    for species, colour, region in read.reported:
        reported.setdefault((species, colour), []).append(region)
    return ExobiologyCodex(
        commanders=[CodexCommander(fid=fid, name=name) for _, fid, name in read.commanders],
        read_to=read.read_to, here=_region(read.here) if read.here else None,
        regions=[_region(number) for number in range(1, len(regions.NAMES))],
        species=[_species(one, read.pictures) for one in codex.catalogue(read)],
        finds=[CodexFind(
            species=one.first.species, colour=one.first.colour, region_id=one.region,
            commander_fid=fids[one.first.commander_id], first_at=one.first.first_at, system_id64=one.first.system_id64,
            system_name=read.systems.get(one.first.system_id64, codex.System()).name,
            body_name=read.bodies.get((one.first.system_id64, one.first.body_id)), times=one.bodies,
        ) for one in read.finds],
        scans_read=read.scans_read, reported_kinds=list(codex.REPORTED_KINDS),
        reported=[CodexReported(species=species, colour=colour, region_ids=sorted(where))
                  for (species, colour), where in sorted(reported.items(), key=lambda one: (one[0][0], one[0][1] or ""))])


def places_answer(found: codex_places.Places) -> ExobiologyCodexPlaces:
    return ExobiologyCodexPlaces(near=found.near, still_reading=found.still_reading, places=[CodexPlace(
        system_id64=str(one.id64), system_name=one.name, body_name=one.body_name, region_id=one.region,
        latitude=one.spot and one.spot[0], longitude=one.spot and one.spot[1], seen_at=one.seen_at,
        distance_ly=one.distance_ly) for one in found.places])


@router.get("/codex", response_model=ExobiologyCodex, operation_id="getExobiologyCodex")
@limiter.limit(settings.rate_limit_search)
async def exobiology_codex(request: Request, response: Response,
                           pool: asyncpg.Pool = Depends(get_pool)) -> ExobiologyCodex:
    """What the member has found, and what other players have reported."""
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    response.headers.update(PRIVATE)
    schema = await current_generation_schema(pool)
    started = time.monotonic()
    try:
        async with pool.acquire() as connection:
            found = await codex.read(connection, schema, user.account_id)
    except (asyncpg.exceptions.QueryCanceledError, codex.TooManyFinds) as error:
        log.warning("exobiology: a member's codex could not be read: %s", failures.where(error))
        raise HTTPException(503, NOT_READ, headers=PRIVATE) from error
    log_slow("exobiology_codex", (time.monotonic() - started) * 1000)
    return answer(found)


@router.get("/codex/places", response_model=ExobiologyCodexPlaces, operation_id="getExobiologyCodexPlaces")
@limiter.limit(settings.rate_limit_search)
async def exobiology_codex_places(
        request: Request, response: Response,
        species: str = Query(pattern=CODE, description="The entry, as the codex has it"),
        colour: Optional[str] = Query(None, pattern=CODE),
        region: Optional[int] = Query(None, ge=1, le=42, description="Where to look first"),
        commander: Optional[Fid] = Query(None, description="How far they are is from where this one of the member's "
                                                           "commanders was last seen, by the Frontier ID"),
        pool: asyncpg.Pool = Depends(get_pool)) -> ExobiologyCodexPlaces:
    """A few systems where other players have reported it since December 2026."""
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    response.headers.update(PRIVATE)
    schema = await current_generation_schema(pool)
    if schema is None:
        raise HTTPException(503, NOT_READY, headers=PRIVATE)
    started = time.monotonic()
    try:
        async with pool.acquire() as connection:
            found = await codex_places.read(connection, schema, user.account_id, species, colour, region,
                                            await _whose(connection, user.account_id, commander))
    except (asyncpg.exceptions.QueryCanceledError, codex_places.NotRead) as error:
        log.warning("exobiology: where a codex entry was reported could not be read: %s", failures.where(error))
        raise HTTPException(503, PLACES_NOT_READ, headers=PRIVATE) from error
    log_slow("exobiology_codex_places", (time.monotonic() - started) * 1000)
    return places_answer(found)
