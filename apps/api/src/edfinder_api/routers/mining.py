"""``GET /api/v1/mining/places``: where to mine and where to sell it for a power's merits. See edfinder_api/mining_places.py."""
from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api import mining_places
from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter
from edfinder_api.deps import get_readonly_pool
from edfinder_api.routers.v3 import current_canonical_generation

router = APIRouter(prefix="/api/v1/mining", tags=["mining"])

PRIVATE = {"Cache-Control": "private, no-store"}
TOO_SLOW = "The places to mine and sell could not be read right now. Please try again."
NO_SUCH_SYSTEM = "No such system"
# The longest number the database takes.
MOST = 9_223_372_036_854_775_807

Pad = Literal["S", "M", "L"]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class MiningNear(_Model):
    id64: str
    name: str


class MiningSystem(MiningNear):
    x: float
    y: float
    z: float


class MiningHotspot(_Model):
    # The good's own short name in the game.
    good: str
    count: int = Field(ge=1)


class MiningRing(_Model):
    name: str
    body: str
    # "Icy", "Metal Rich", "Metallic" or "Rocky". None: not known.
    type: str | None
    reserve: str | None
    # Its planet's, from the star they arrive at.
    arrival_ls: float | None
    # False: nobody has mapped it, so that what hotspots it has is not known.
    mapped: bool
    hotspots: list[MiningHotspot]


class MiningGood(_Model):
    good: str
    name: str
    # Credits for a tonne.
    sell_price: int = Field(ge=1)
    # Tonnes it wants. Goods of which it wants none are left out, and so are those with a demand of 1, which the game
    # gives to what the station sells itself.
    demand: int = Field(ge=2)


class MiningPort(_Model):
    market_id: str
    name: str
    type: str | None
    pad: Pad | None
    arrival_ls: float | None
    settlement: bool
    # When somebody last saw these prices.
    seen_at: datetime
    goods: list[MiningGood] = Field(min_length=1)


class _MiningState(_Model):
    system: MiningSystem
    distance_ly: float
    # When somebody last saw who holds it and how strongly: not before the week's change, perhaps.
    power_seen_at: datetime | None


class _MiningHeld(_MiningState):
    state: Literal["Stronghold", "Fortified", "Exploited"]
    power: str
    control_progress: float | None
    reinforcement: int | None
    undermining: int | None
    rings: list[MiningRing] = Field(min_length=1)


class MiningPlace(_MiningHeld):
    """Mined and sold in the same system."""

    # When a Stronghold Carrier was last seen there. Only said of another power's systems (``weaken``); null where none is on
    # record, which is no proof that none is there.
    carrier_seen_at: datetime | None = None
    ports: list[MiningPort] = Field(min_length=1)


class MiningSource(_MiningHeld):
    """A system of the power's own to mine in for a free one."""

    # To the free system.
    to_ly: float


class MiningOther(_Model):
    power: str
    progress: float | None


class MiningFreePlace(_MiningState):
    """A system nobody holds: sold here, mined in one of ``mines``."""

    state: Literal["Unoccupied"]
    # How far the power asked about is with it.
    progress: float | None
    others: list[MiningOther]
    ports: list[MiningPort] = Field(min_length=1)
    mines: list[MiningSource] = Field(min_length=1)


class MiningCounts(_Model):
    """Each is a part of the one before. Of what was looked at: where ``more`` is true there can be more."""

    held: int
    with_buyer: int
    with_ring: int
    free: int
    free_with_buyer: int
    free_with_mine: int


class MiningPlaces(_Model):
    # False: what stations pay is not kept in this database yet.
    ready: bool
    # When the nightly work last began to go over the stations. None: it has kept none yet.
    filled_at: datetime | None
    near: MiningNear
    power: str
    goal: mining_places.Goal
    how: mining_places.How
    reach_ly: int
    counts: MiningCounts
    # A limit was met: there are more than are given here.
    more: bool
    held: list[MiningPlace]
    free: list[MiningFreePlace]


def _time(text: str | None) -> datetime | None:
    try:
        when = datetime.fromisoformat(text) if text else None
    except ValueError:
        return None
    return when if when is not None and when.tzinfo is not None else None


def _state(row: mining_places.Row) -> dict[str, Any]:
    return {"system": MiningSystem(id64=str(row["system_id64"]), name=row["name"], x=row["x_ly"], y=row["y_ly"], z=row["z_ly"]),
            "distance_ly": round(row["ly"], 1), "state": row["power_state"], "power_seen_at": _time(row["power_seen_at"])}


def _held(row: mining_places.Row, rings: tuple[mining_places.Ring, ...]) -> dict[str, Any]:
    return {**_state(row), "power": row["controlling_power"],
            **{name: row[name] for name in ("control_progress", "reinforcement", "undermining")},
            "rings": [MiningRing(
                **{name: ring.row[name] for name in ("name", "body", "type", "reserve", "arrival_ls")},
                mapped=bool(ring.row["mapped"]),
                hotspots=[MiningHotspot(good=good, count=count) for good, count in ring.hotspots.items()]) for ring in rings]}


def _ports(ports: tuple[mining_places.Port, ...]) -> list[MiningPort]:
    return [MiningPort(
        market_id=str(port.row["market_id"]), name=port.row["station_name"], type=port.row["station_type"],
        pad=port.row["largest_pad"], arrival_ls=port.row["distance_to_arrival_ls"],
        settlement="settlement" in (port.row["station_type"] or "").lower(), seen_at=port.row["market_updated_at"],
        goods=[MiningGood(good=one.symbol, name=one.name, sell_price=one.sell_price, demand=one.demand) for one in port.goods])
        for port in ports]


def _free(place: mining_places.Place, power: str) -> MiningFreePlace:
    progress = {row["power_name"]: row["conflict_progress"] for row in place.powers}
    return MiningFreePlace(
        **_state(place.system), progress=progress.get(power), ports=_ports(place.ports),
        others=[MiningOther(power=name, progress=far) for name, far in progress.items() if name != power],
        mines=[MiningSource(**_held(mine.system, mine.rings), to_ly=round(mine.to_ly, 1)) for mine in place.mines])


@router.get("/places", response_model=MiningPlaces, operation_id="getMiningPlaces")
@limiter.limit("30/minute")
async def get_mining_places(
    request: Request, response: Response,
    power: Annotated[str, Query(min_length=1, max_length=60)],
    # A system's number, as text: it is too long for a number in a browser.
    near: Annotated[str, Query(pattern=r"^[0-9]{1,19}$")],
    # 50 or 100 ly.
    reach: Annotated[int, Query(ge=50, le=100, multiple_of=50)] = 50,
    pad: Pad = "L",
    hold: Annotated[int, Query(ge=1, le=2_000)] = 256,
    goal: mining_places.Goal = "ours",
    how: mining_places.How = "laser",
    pool: asyncpg.Pool = Depends(get_readonly_pool),
) -> MiningPlaces:
    """Systems near a place with a ring to mine in and a station that pays for it, for one power."""
    if await get_request_user(request) is None:
        raise HTTPException(401, "Sign-in required", headers=PRIVATE)
    response.headers.update(PRIVATE)
    if int(near) > MOST:
        raise HTTPException(404, NO_SUCH_SYSTEM, headers=PRIVATE)
    schema, _ = await current_canonical_generation(pool)
    try:
        found = await mining_places.read(
            pool, schema, near=int(near), power=power, goal=goal, reach=reach, pad=pad, hold=hold, how=how)
    except mining_places.NoSuchSystem as exc:
        raise HTTPException(404, NO_SUCH_SYSTEM, headers=PRIVATE) from exc
    except (TimeoutError, asyncpg.QueryCanceledError) as exc:
        raise HTTPException(503, TOO_SLOW, headers=PRIVATE) from exc
    return MiningPlaces(
        ready=found.ready, filled_at=found.filled_at, near=MiningNear(id64=str(int(near)), name=found.near or ""), power=power,
        goal=goal, how=how, reach_ly=reach, counts=MiningCounts(**found.counts), more=found.more,
        held=[MiningPlace(**_held(place.system, place.rings), ports=_ports(place.ports), carrier_seen_at=place.carrier_seen_at)
              for place in found.held],
        free=[_free(place, power) for place in found.free])
