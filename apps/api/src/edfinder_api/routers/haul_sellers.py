"""Where to buy what a build needs. "Haul: design", step 6.

``GET /api/v1/haul/builds/{market_id}/sellers``: where to buy what one of the
member's builds still needs, and the fewest stops that cover it, from the markets
the Pi keeps each night and what players have seen since
(``edfinder_api.haul.sellers``, ``edfinder_api.haul.markets``).

``GET /api/v1/haul/sellers``: the same for the builds the member counts, together.

``GET /api/v1/haul/sellers/goods``: the same search for a list of goods and
tonnes, for a build that is only planned: the page knows what it takes, and
there is no site of it yet to ask about.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Literal, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api.auth import get_request_user
from edfinder_api.deps import get_pool
from edfinder_api.haul import builds, sellers
from edfinder_api.routers.haul import COUNTED_PATTERN, NOT_READY, SystemPlace
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/haul", tags=["haul"])

# A list of goods to buy, "steel:4000,titanium:300": at most 60 of them (there
# are 55 building goods, and a search for all of them at once is what was
# measured on the Pi), each of 1 t to 99,999,999 t.
GOODS_PATTERN = r"^[a-z0-9_]{1,64}:[1-9][0-9]{0,7}(,[a-z0-9_]{1,64}:[1-9][0-9]{0,7}){0,59}$"


class HaulOffer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    market_id: int
    station_name: str
    station_type: Optional[str] = None
    system_id64: str
    system_name: Optional[str] = None
    distance_ly: float
    distance_to_arrival_ls: Optional[float] = None
    # The largest landing pad, L, M or S; empty when not known.
    largest_pad: Optional[str] = None
    # When a player last reported this market.
    market_updated_at: datetime
    # Not reported for over 30 days.
    old: bool
    # A player looked since the night's markets were read, so the time is to the minute.
    live: bool = False


class HaulSeller(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station: HaulOffer
    price: int
    supply: int
    # Enough in stock for all that is still to buy of the good.
    enough: bool


class HaulGoodSellers(BaseModel):
    model_config = ConfigDict(extra="forbid")

    symbol: str
    name: Optional[str] = None
    to_buy: int
    sellers: list[HaulSeller]


class HaulStopGood(BaseModel):
    model_config = ConfigDict(extra="forbid")

    symbol: str
    name: Optional[str] = None
    tonnes: int
    # Less in stock than was still to buy of it.
    short: bool


class HaulStop(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station: HaulOffer
    tonnes: int
    goods: list[HaulStopGood]


class HaulShorterFlights(BaseModel):
    """Stops that cover as much of every good with no flight in from the star longer than max_arrival_ls:
    one more of them, or as many but further away. "arrival" of that much finds them."""
    model_config = ConfigDict(extra="forbid")

    max_arrival_ls: int
    stops: int
    # The furthest of them, in light years.
    furthest_ly: float


class HaulFewerStops(BaseModel):
    """Fewer stations than the stops that leave no more of any good, where the way there is not as good."""
    model_config = ConfigDict(extra="forbid")

    # Nearest first.
    stations: list[HaulOffer]
    # Why they are not the stops: "further" away; a longer "flight" in from the star; or more of the markets
    # are "old", not reported for over 30 days.
    but: Literal["further", "flight", "old"]


class HaulElsewhere(BaseModel):
    """Where the rest of a good can be had, when the stops do not cover it."""
    model_config = ConfigDict(extra="forbid")

    symbol: str
    name: Optional[str] = None
    # Tonnes of it the stops leave uncovered.
    tonnes: int
    # The reach its sellers were found in, in light years: the one searched, or a wider one (150, then
    # 500). Empty when no station within 500 ly sells it.
    within_ly: Optional[int] = None
    # Up to three, the best first; "enough" is for the tonnes left.
    sellers: list[HaulSeller]


class HaulStationGood(BaseModel):
    model_config = ConfigDict(extra="forbid")

    symbol: str
    name: Optional[str] = None
    price: int
    supply: int
    # Still to buy of the good for the build.
    to_buy: int
    # Enough in stock for all that is still to buy of the good.
    enough: bool
    # What the station can supply towards it: the stock, or what is still to buy if that is less.
    tonnes: int


class HaulStation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    station: HaulOffer
    # The goods it has enough of for all that is still to buy of them.
    matches: int
    # The goods it has some of, but not enough.
    partial: int
    # Tonnes it can supply towards what is still to buy, all its goods together.
    covered_t: int
    # Enough goods first, then the most tonnes.
    goods: list[HaulStationGood]


class HaulSellersAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The build asked about; empty when it was the builds the member counts, together.
    market_id: Optional[int] = None
    system_name: Optional[str] = None
    radius_ly: int
    pad: str
    cheapest_first: bool
    hide_old: bool
    # Only stations with enough of a good for all that is still to buy of it.
    only_enough: bool
    # No ports or settlements on a body's surface.
    no_surface: bool
    # The furthest a station may be from its arrival star, in light seconds; empty for no limit.
    max_arrival_ls: Optional[int] = None
    # The system distances are measured from, when the member named one other than the build's.
    near_id64: Optional[str] = None
    near_name: Optional[str] = None
    # When the nightly markets were last read whole; empty before the first time.
    markets_as_of: Optional[datetime] = None
    # False when the build's system is not in the galaxy data, so nothing could be looked up.
    position_known: bool
    goods: list[HaulGoodSellers]
    # Up to five stations that cover the most tonnes, nearest first from where the search looked. The page puts
    # them in the order of the shortest way (shortest-way.ts).
    stops: list[HaulStop]
    # Set when a stop is a very long flight from its star (over 50,000 ls) and other stops, one more at most, would avoid it.
    shorter_flights: Optional[HaulShorterFlights] = None
    # Set when fewer stations would do, but further away or with a longer flight in: the member decides.
    fewer_stops: Optional[HaulFewerStops] = None
    # Tonnes still to buy that the stops do not cover.
    not_covered: list[HaulStopGood]
    # One for each good in not_covered, in the same order: where the rest of it can be had.
    elsewhere: list[HaulElsewhere] = []
    # Up to 60 stations: the ones with the most matches first (or the cheapest of those, when asked).
    stations: list[HaulStation]
    # The system of the build, or of the newest of the builds counted; empty when it is not known.
    system_id64: Optional[str] = None
    # Where each system of the answer is, by its number, so that the map can show the stations without
    # asking again: the stations' own, the build's, and the one distances are measured from. A system the
    # galaxy data does not have is left out.
    places: dict[str, SystemPlace] = Field(default_factory=dict)
    # The systems of the answer that the member has claimed: the ports there are theirs.
    own_systems: list[str] = Field(default_factory=list)


def _offer(offer: sellers.Offer, old: bool, names: dict[int, str]) -> HaulOffer:
    return HaulOffer(market_id=offer.market_id, station_name=offer.station_name, station_type=offer.station_type,
                     system_id64=str(offer.system_id64), system_name=names.get(offer.system_id64),
                     distance_ly=round(offer.distance_ly, 2),
                     distance_to_arrival_ls=None if offer.distance_to_arrival_ls is None
                     else round(offer.distance_to_arrival_ls),
                     largest_pad=offer.largest_pad, market_updated_at=offer.market_updated_at, old=old,
                     live=offer.live)


@dataclass
class SellersAsk:
    """What the member narrowed the search to, as both addresses take it."""
    reach: int
    pad: str
    order: str
    old: str
    enough: str
    surface: str
    arrival: Optional[int]
    near: Optional[str]


def sellers_ask(
    reach: int = Query(50, description="Light years from the build's system: 50 or 150"),
    pad: Literal["S", "M", "L"] = Query("L", description="The ship's pad size; bigger pads count too"),
    order: Literal["nearest", "cheapest"] = Query("nearest"),
    old: Literal["show", "hide"] = Query("show", description="Markets not reported for over 30 days"),
    enough: Literal["any", "only"] = Query("any", description="Only stations with enough for all of a good"),
    surface: Literal["show", "hide"] = Query("show", description="Ports and settlements on a body's surface"),
    arrival: Optional[int] = Query(None, ge=1, le=sellers.MAX_ARRIVAL_LS,
                                   description="The furthest from the arrival star, in light seconds"),
    near: Optional[str] = Query(None, pattern=r"^[1-9][0-9]{0,18}$",
                                description="A system's id64 to measure distances from, instead of the build's"),
) -> SellersAsk:
    return SellersAsk(reach, pad, order, old, enough, surface, arrival, near)


async def sellers_answer(request: Request, pool: asyncpg.Pool, ask: SellersAsk, market_id: Optional[int],
                         counted: Optional[set[int]] = None,
                         listed: Optional[sellers.Listed] = None) -> HaulSellersAnswer:
    if ask.reach not in sellers.RADII:
        raise HTTPException(422, "reach must be 50 or 150")
    near_id64 = None if ask.near is None else int(ask.near)
    if near_id64 is not None and near_id64 >= 2 ** 63:
        raise HTTPException(422, "near is not a system's id64")
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    galaxy = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        if not await builds.ready(conn) or not await sellers.ready(conn):
            raise HTTPException(503, NOT_READY)
        try:
            found = await sellers.load(conn, user.account_id, market_id, galaxy, radius_ly=ask.reach, pad=ask.pad,
                                       cheapest_first=ask.order == "cheapest", hide_old=ask.old == "hide",
                                       only_enough=ask.enough == "only", no_surface=ask.surface == "hide",
                                       max_arrival_ls=ask.arrival, near_id64=near_id64, counted=counted,
                                       listed=listed)
        except sellers.NoSuchBuild:
            raise HTTPException(404, "No unfinished build of yours at that site") from None
    return sellers_said(found)


def sellers_said(found: sellers.Sellers) -> HaulSellersAnswer:
    """What was found, as the address says it."""
    names = found.system_names
    return HaulSellersAnswer(
        market_id=found.market_id, system_name=found.system_name, radius_ly=found.radius_ly, pad=found.pad,
        cheapest_first=found.cheapest_first, hide_old=found.hide_old, only_enough=found.only_enough,
        no_surface=found.no_surface, max_arrival_ls=found.max_arrival_ls,
        near_id64=None if found.near_id64 is None else str(found.near_id64), near_name=found.near_name,
        markets_as_of=found.markets_as_of,
        position_known=found.position_known,
        goods=[HaulGoodSellers(symbol=good.symbol, name=good.name, to_buy=good.to_buy,
                               sellers=[HaulSeller(station=_offer(seller.offer, seller.old, names),
                                                   price=seller.offer.price, supply=seller.offer.supply,
                                                   enough=seller.enough)
                                        for seller in good.sellers])
               for good in found.goods],
        stops=[HaulStop(station=_offer(stop.offer, stop.old, names), tonnes=stop.tonnes,
                        goods=[HaulStopGood(symbol=good.symbol, name=good.name, tonnes=good.tonnes, short=good.short)
                               for good in stop.goods])
               for stop in found.stops],
        shorter_flights=None if found.shorter_flights is None else HaulShorterFlights(
            max_arrival_ls=found.shorter_flights.max_arrival_ls, stops=found.shorter_flights.stops,
            furthest_ly=round(found.shorter_flights.furthest_ly, 2)),
        fewer_stops=None if found.fewer_stops is None else HaulFewerStops(
            stations=[_offer(stop.offer, stop.old, names) for stop in found.fewer_stops.stops],
            but=found.fewer_stops.but),
        not_covered=[HaulStopGood(symbol=good.symbol, name=good.name, tonnes=good.tonnes, short=good.short)
                     for good in found.not_covered],
        elsewhere=[HaulElsewhere(symbol=one.symbol, name=one.name, tonnes=one.tonnes, within_ly=one.within_ly,
                                 sellers=[HaulSeller(station=_offer(seller.offer, seller.old, names),
                                                     price=seller.offer.price, supply=seller.offer.supply,
                                                     enough=seller.enough)
                                          for seller in one.sellers])
                   for one in found.elsewhere],
        stations=[HaulStation(station=_offer(station.offer, station.old, names), matches=station.matches,
                              partial=station.partial, covered_t=station.covered_t,
                              goods=[HaulStationGood(symbol=good.symbol, name=good.name, price=good.price,
                                                     supply=good.supply, to_buy=good.to_buy, enough=good.enough,
                                                     tonnes=good.tonnes)
                                     for good in station.goods])
                  for station in found.stations],
        system_id64=None if found.system_id64 is None else str(found.system_id64),
        places={str(id64): SystemPlace(x=x, y=y, z=z) for id64, (x, y, z) in found.places.items()},
        own_systems=[str(id64) for id64 in found.own_systems])


@router.get("/builds/{market_id}/sellers", response_model=HaulSellersAnswer, operation_id="getHaulSellers")
async def get_sellers(
    request: Request,
    market_id: int,
    ask: SellersAsk = Depends(sellers_ask),
    pool: asyncpg.Pool = Depends(get_pool),
) -> HaulSellersAnswer:
    return await sellers_answer(request, pool, ask, market_id)


@router.get("/sellers", response_model=HaulSellersAnswer, operation_id="getHaulSellersTogether")
async def get_sellers_together(
    request: Request,
    counted: Optional[str] = Query(
        None, max_length=8000, pattern=COUNTED_PATTERN,
        description="Market ids of the builds to buy for together, comma separated, as the Haul page's total "
                    "adds them up. Absent: all of them. Empty: none."),
    ask: SellersAsk = Depends(sellers_ask),
    pool: asyncpg.Pool = Depends(get_pool),
) -> HaulSellersAnswer:
    only = None if counted is None else {int(one) for one in counted.split(",") if one}
    return await sellers_answer(request, pool, ask, None, only)


@router.get("/sellers/goods", response_model=HaulSellersAnswer, operation_id="getHaulSellersOfGoods")
async def get_sellers_of_goods(
    request: Request,
    goods: str = Query(max_length=4500, pattern=GOODS_PATTERN,
                       description="The goods to buy and the tonnes of each: 'steel:4000,titanium:300'"),
    system: Optional[str] = Query(None, pattern=r"^[1-9][0-9]{0,18}$",
                                  description="The system's number the goods are for"),
    ask: SellersAsk = Depends(sellers_ask),
    pool: asyncpg.Pool = Depends(get_pool),
) -> HaulSellersAnswer:
    """Where to buy a list of goods, for builds that are only planned. The same search with the same
    limits as for a real build, the member's own new ports looked in too. No build of theirs is read,
    and nothing is kept."""
    to_buy = [(symbol, int(tonnes)) for symbol, tonnes in (one.split(":") for one in goods.split(","))]
    if len(dict(to_buy)) != len(to_buy):
        raise HTTPException(422, "Each good may be given once.")
    if system is not None and int(system) >= 1 << 63:
        raise HTTPException(422, "system is not a system's id64")
    return await sellers_answer(request, pool, ask, None, listed=sellers.Listed(
        dict(to_buy), None if system is None else int(system)))
