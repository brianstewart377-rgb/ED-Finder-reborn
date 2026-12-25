"""``GET /api/v1/exobiology/codex``: what the member has found, in which colour
and region, and what other players have reported
(``edfinder_api.exobiology.codex``). The page counts by itself.

Signed-in members only, their own finds only, and limited as Find's searches are.
"""
from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
import time
from typing import Any, Literal, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict

from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter, log, settings
from edfinder_api.deps import get_pool, log_slow
from edfinder_api.exobiology import codex, codex_pictures, regions
from edfinder_api.routers.exobiology import NOT_READ, PRIVATE
from edfinder_api.routers.exobiology_codex_pictures import CodexPicture, said
from edfinder_api.v3_schema import current_generation_schema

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
        log.warning("exobiology: a member's codex could not be read: %s", type(error).__name__)
        raise HTTPException(503, NOT_READ, headers=PRIVATE) from error
    log_slow("exobiology_codex", (time.monotonic() - started) * 1000)
    return answer(found)
