"""``GET /api/v1/rare-stars``: the neutron stars, black holes, white dwarfs and earth-like worlds near a place, for the
map's Exploring view. See edfinder_api/rare_stars.py.
"""
from __future__ import annotations

from typing import Annotated, Literal

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api import rare_stars
from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter
from edfinder_api.deps import get_readonly_pool
from edfinder_api.find_cells import LIMIT_LY

router = APIRouter(prefix="/api/v1", tags=["rare-stars"])

PRIVATE = {"Cache-Control": "private, no-store"}
TOO_SLOW = "The stars near this place could not be read right now. Please try again."

# An axis of the game's coordinates, in light years.
Axis = Annotated[float, Query(ge=-LIMIT_LY, lt=LIMIT_LY, allow_inf_nan=False)]
RareKind = Literal["neutron", "black-hole", "white-dwarf", "earth-like"]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RareOfKind(_Model):
    kind: RareKind
    # So many of it in the system.
    many: int = Field(ge=1)
    # Whether it is the star they arrive at. None: that is not known.
    arrival: bool | None


class RareSystem(_Model):
    system_id64: str
    name: str | None
    x: float
    y: float
    z: float
    distance_ly: float
    # The class of the star they arrive at, in the galaxy's words.
    star: str | None
    kinds: list[RareOfKind] = Field(min_length=1)


class RareTotal(_Model):
    kind: RareKind
    systems: int = Field(ge=1)


class RareStars(_Model):
    # False: ED-Finder's list is being written and cannot be read, so nothing of the rest is known.
    kept: bool
    # A new writing of the list is under way: a system can be missing from it.
    updating: bool
    # How far from the nearest people the list goes, and how far this place is from them (None: not known).
    band_ly: float
    people_ly: float | None
    # Every system on the list was looked at from here out to this far; 0 where the list ends before this place.
    searched_ly: float = Field(ge=0)
    systems: int = Field(ge=0)
    # Of these no star is on record: there may be anything.
    not_known: int = Field(ge=0)
    totals: list[RareTotal]
    # The nearest of each kind, the nearest first.
    shown: list[RareSystem]


def answer(near: rare_stars.Near) -> RareStars:
    return RareStars(
        kept=near.kept, updating=near.updating, band_ly=rare_stars.BAND_LY,
        people_ly=None if near.people_ly is None else round(near.people_ly, 1), searched_ly=round(near.searched_ly, 1),
        systems=near.systems, not_known=near.not_known,
        totals=[RareTotal(kind=kind, systems=near.of_kind[kind]) for kind in rare_stars.KINDS if kind in near.of_kind],
        shown=[RareSystem(
            system_id64=str(one.system_id64), name=one.name, x=one.at[0], y=one.at[1], z=one.at[2],
            distance_ly=round(one.ly, 1), star=one.star,
            kinds=[RareOfKind(kind=each.kind, many=each.many, arrival=each.arrival) for each in one.kinds])
            for one in near.shown])


@router.get("/rare-stars", response_model=RareStars, operation_id="getRareStars")
@limiter.limit("60/minute")
async def get_rare_stars(request: Request, response: Response, x: Axis, y: Axis, z: Axis,
                         pool: asyncpg.Pool = Depends(get_readonly_pool)) -> RareStars:
    """The rare stars and earth-like worlds within 50 ly of a place, as far as ED-Finder's list has them."""
    if await get_request_user(request) is None:
        raise HTTPException(401, "Sign-in required", headers=PRIVATE)
    response.headers.update(PRIVATE)
    try:
        return answer(await rare_stars.read(pool, (x, y, z)))
    except (TimeoutError, asyncpg.QueryCanceledError) as exc:
        raise HTTPException(503, TOO_SLOW, headers=PRIVATE) from exc
