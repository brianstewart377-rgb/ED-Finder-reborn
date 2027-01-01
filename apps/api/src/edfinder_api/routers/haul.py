"""The Haul page's data. "Haul — design", steps 4 and 6.

``GET /api/v1/haul`` (step 4):

A signed-in member's unfinished builds, each with what it still needs, what
is already on their carriers, and so what is still to buy; and all of them
added up. A build is private until its owner shares it; what others
share with the member comes apart from their own (``edfinder_api.haul.sharing``
says who can see what; ``routers/haul_sharing.py`` has the addresses).

``GET /api/v1/haul/sites``: every construction site the member has a reading
of, finished ones too, for Plan to list beside a system's plan; and every system
they have claimed, with how its first port stands (``edfinder_api.haul.first_port``).

``GET /api/v1/haul/builds/{market_id}/pace``: the deliveries of the last weeks to
one of those builds, from its older readings (``edfinder_api.haul.pace``).

``GET /api/v1/haul/colonies``: every system the member has claimed, where it
is, and how its builds stand, for the Map page (``edfinder_api.haul.colonies``).

``GET /api/v1/haul/carriers``: the member's own fleet carriers, where each is
and when that was seen (``edfinder_api.haul.carrier_place``), for the Haul page
and the map; and its fuel, with the nearest place to buy some when a system it is
to go to is named (``edfinder_api.haul.carrier_fuel``).

``PUT /api/v1/haul/carrier/stock`` (step 7): what the member types for what
one of their own carriers holds, good by good. The journal gives only
transfers, so this is the starting figure they add to.

``PUT /api/v1/haul/carriers/{carrier_id}``: the member no longer has that
carrier, which the game never says, or has it after all
(``edfinder_api.haul.carrier.give_up``). Nothing is deleted.

Where to buy what the builds need has a file of its own, ``routers/haul_sellers.py``.

``DELETE /api/v1/haul/builds/{market_id}``: remove one of the member's builds
from their list, for a site demolished in the game, which the journal never
says (``edfinder_api.haul.removed``, migration 041). Nothing is deleted, and
the build comes back if the game writes a newer list for it.

Until migration 034 has been applied the addresses answer 503.
"""
from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime, timezone
import math
from typing import Any, Literal, Optional

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api import can_claim, changes
from edfinder_api.auth import get_request_user, require_same_origin
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.haul import (
    builds, carrier, carrier_fuel, carrier_place, claims, colonies, first_port, pace, removed, sharing)
from edfinder_api.journal.commanders import verified_commanders
from edfinder_api.journal.flight_log import SOL_ID64
from edfinder_api.routers.haul_sharing import HaulBringing, HaulSharing
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/haul", tags=["haul"])

NOT_READY = "Haul is not ready on this site yet."

# The market ids of a "counted" list: numbers separated by commas, each of at most
# 18 digits so that it is a market id that exists (they have ten) and fits any
# number the code turns it into. (A string of over 4,300 digits cannot be turned
# into a number at all: Python refuses, and that was an error page, not a 422.)
COUNTED_PATTERN = r"^([0-9]{1,18}(,[0-9]{1,18})*)?$"


class HaulCommander(BaseModel):
    """One of the member's own commanders, to choose whose builds are shown."""
    model_config = ConfigDict(extra="forbid")

    journal_fid: str
    commander_name: str


def _in_order(linked: list[dict]) -> list[dict]:
    """The member's commanders by name: the same order each time, whoever
    signed in last."""
    return sorted(linked, key=lambda c: ((c["commander_name"] or "").casefold(), c["journal_fid"]))


async def _to_choose(conn: asyncpg.Connection, linked: list[dict]) -> list[HaulCommander]:
    """The commanders whose builds can be told apart: none before migration
    044, when nothing says whose a build is."""
    if not linked or not await claims.has_commander(conn):
        return []
    return [HaulCommander(journal_fid=c["journal_fid"], commander_name=c["commander_name"])
            for c in _in_order(linked)]


class HaulGood(BaseModel):
    model_config = ConfigDict(extra="forbid")

    symbol: str
    # The good's name, once the nightly work has filled the commodity list.
    name: Optional[str] = None
    required: int
    provided: int
    left: int
    # Empty until a carrier's figures are known (step 7).
    carrier: Optional[int] = None
    to_buy: int
    # What each counted carrier holds of this good, keyed by the carrier's
    # number as text. Splits "carrier" up; empty when no carrier is counted.
    by_carrier: dict[str, int] = Field(default_factory=dict)


class HaulTable(BaseModel):
    model_config = ConfigDict(extra="forbid")

    goods: list[HaulGood]
    left_t: int
    to_buy_t: int
    # Empty when the hold size is not known yet.
    trips: Optional[int] = None
    # Goods the site already has all of; never counted in the figures above.
    delivered: list[HaulGood] = Field(default_factory=list)


class HaulBuild(BaseModel):
    model_config = ConfigDict(extra="forbid")

    market_id: int
    # When the game wrote the list this is from.
    read_at: datetime
    # A system's number does not fit a JavaScript number, so it is text.
    system_id64: Optional[str] = None
    system_name: Optional[str] = None
    site_name: Optional[str] = None
    site_type: Optional[str] = None
    # The game's own share done, from 0 to 1.
    progress: float
    needs: HaulTable
    # The member's commander it is listed under: who claimed the system, or
    # with no claim known who docked there. Empty when not known, and for
    # another member's build.
    journal_fid: Optional[str] = None
    # Who the member shares it with; empty when with nobody.
    sharing: Optional[HaulSharing] = None
    # The commander whose docking the list is from, when it was not the member's own.
    read_by: Optional[str] = None
    # What is being brought to it, by the member or others who see it.
    bringing: list[HaulBringing] = Field(default_factory=list)
    # Whether it will be a port, by the goods it asks for: a port leaves the list by itself
    # once it stands, an installation does not. Empty when its goods do not say.
    becomes_port: Optional[bool] = None
    # It counts however old its list is: a port the member was at in the fortnight before
    # they last hauled anything.
    still_on: bool = False
    # A system's first port, and more than four weeks since its list was read: by now it is
    # finished or the claim has run out.
    claim_over: bool = False


class HaulSharedBuild(HaulBuild):
    """A build another member shares with this one."""

    owner_name: str
    # Ticked: it counts in "together", and the member's dockings there are used for all who see it.
    helping: bool


class HaulFinishedBuild(HaulBuild):
    """A build no longer listed, because its port has been seen standing since the member last read
    the site: with its last list, for a member who knows better."""

    # When it was seen, in the nightly galaxy file or by somebody docking there.
    standing_at: datetime


class HaulClaim(BaseModel):
    """A system the member has claimed, and how its first port stands."""
    model_config = ConfigDict(extra="forbid")

    system_id64: str
    # The member's commander who claimed it; empty when not known.
    journal_fid: Optional[str] = None
    system_name: Optional[str] = None
    claimed_at: Optional[datetime] = None
    # "waiting": the site has read no construction site there since the claim.
    first_port: Literal["waiting", "building", "finished", "failed"] = "finished"
    # Four weeks after the claim, which is players' count and not Frontier's;
    # empty once the first port is finished or has failed.
    due_at: Optional[datetime] = None


def _claim(one: first_port.FirstPort) -> HaulClaim:
    return HaulClaim(system_id64=str(one.system_id64), journal_fid=one.journal_fid, system_name=one.system_name,
                     claimed_at=one.claimed_at, first_port=one.standing, due_at=one.due_at)


class HaulCarrier(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The carrier's number is text, like a system's, for JavaScript's sake;
    # "by_carrier" on each good is keyed by it.
    carrier_id: str
    callsign: Optional[str] = None
    # The commander it belongs to, when known.
    commander_name: Optional[str] = None
    # What Haul counts aboard, in tonnes.
    counted_t: int
    # What the carrier can hold, when known.
    capacity_t: Optional[int] = None
    # What is on it in all, as far as is known. More than what Haul counts
    # where only some of the goods were typed.
    aboard_t: Optional[int] = None
    # What Haul counts aboard, good by good, for the builds that are only
    # planned: the page works out for itself what is still to buy for those.
    goods: dict[str, int] = Field(default_factory=dict)
    # When that was so. "carrier_at" is the oldest of all the carriers.
    read_at: Optional[datetime] = None


class HaulMyCarrier(BaseModel):
    """One of the member's own fleet carriers, whether or not Haul knows what is on it."""
    model_config = ConfigDict(extra="forbid")

    carrier_id: str
    callsign: str
    # The commander it belongs to, when known.
    commander_name: Optional[str] = None
    # What it can hold in all, when known: the game's own figure for it, with
    # its services aboard.
    capacity_t: Optional[int] = None
    # Its cargo by its newest status line, and when that was. "carrier_total_t"
    # is of all of them together, and says nothing of any one.
    total_t: Optional[int] = None
    total_at: Optional[datetime] = None


class HaulCommanderHold(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The commander's name, when it is known.
    commander_name: Optional[str] = None
    # The hold size of the commander's newest ship with a cargo hold, in
    # tonnes, and when that ship was seen.
    hold_size_t: int
    hold_size_at: datetime


class HaulAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    hold_size_t: Optional[int] = None
    hold_size_at: Optional[datetime] = None
    carrier_at: Optional[datetime] = None
    builds: list[HaulBuild]
    # The ones whose port has been seen standing: no longer in "builds", nor in "together".
    finished: list[HaulFinishedBuild] = Field(default_factory=list)
    together: HaulTable
    carrier_total_t: Optional[int] = None
    carrier_total_at: Optional[datetime] = None
    carrier_counted_t: Optional[int] = None
    # Whether any system the member has claimed is known. When true, only the
    # builds in those systems are listed; when false, every build is.
    claims_known: bool = False
    # When the member's plugin last reached the site; None if it never has.
    plugin_seen_at: Optional[datetime] = None
    # The carriers Haul counts, so the page can show one column each.
    carriers: list[HaulCarrier] = Field(default_factory=list)
    # The carriers the member has now, one for each commander, to say which one
    # typed figures are for.
    my_carriers: list[HaulMyCarrier] = Field(default_factory=list)
    # Each of the member's commanders that has a hold size of their own, in
    # the order of their names (the same each time, whoever signed in last), so
    # the page can count trips at each.
    commanders: list[HaulCommanderHold] = Field(default_factory=list)
    # The member's commanders, by name, to show one's builds alone. Empty until
    # the site keeps whose each build is (migration 044).
    my_commanders: list[HaulCommander] = Field(default_factory=list)
    # The claims whose first port is not finished yet, as far as the site
    # knows, the newest first.
    first_ports: list[HaulClaim] = Field(default_factory=list)
    # False until the site's database has room for what is shared (migration 050).
    sharing_ready: bool = False
    # The builds other members share with this one: never among "builds".
    shared: list[HaulSharedBuild] = Field(default_factory=list)


def _good(good: builds.Good) -> HaulGood:
    return HaulGood(symbol=good.symbol, name=good.name, required=good.required, provided=good.provided,
                    left=good.left, carrier=good.carrier, to_buy=good.to_buy,
                    by_carrier={str(number): tonnes for number, tonnes in good.by_carrier.items()})


def _table(found: builds.Table) -> HaulTable:
    return HaulTable(
        goods=[_good(good) for good in found.goods],
        left_t=found.left_t, to_buy_t=found.to_buy_t, trips=found.trips,
        delivered=[_good(good) for good in found.delivered])


def _said(build: builds.Build) -> dict:
    """A build's fields, as the answer has them."""
    told = build.told
    return {
        "market_id": build.market_id, "read_at": build.read_at,
        "system_id64": None if build.system_id64 is None else str(build.system_id64),
        "system_name": build.system_name, "site_name": build.site_name, "site_type": build.site_type,
        "progress": build.progress, "needs": _table(build.table), "journal_fid": build.journal_fid,
        "sharing": HaulSharing(everyone=told.audience.everyone, names=told.audience.names)
        if told and told.audience else None,
        "read_by": told.read_by if told else None,
        "bringing": [HaulBringing(symbol=one.symbol, who=one.who, tonnes=one.tonnes, until=one.until)
                     for one in told.bringing] if told else [],
        "becomes_port": build.becomes_port, "still_on": build.still_on, "claim_over": build.claim_over}


@router.get("", response_model=HaulAnswer, operation_id="getHaul")
async def get_haul(
    request: Request,
    counted: Optional[str] = Query(
        None, max_length=8000, pattern=COUNTED_PATTERN,
        description="Market ids of the builds that 'together' adds up, comma separated. "
                    "Absent: all of the member's own, and those shared with them that they "
                    "have ticked. Empty: none. A finished one counts when it is named."),
    pool: asyncpg.Pool = Depends(get_pool),
) -> HaulAnswer:
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    only = None if counted is None else {int(one) for one in counted.split(",") if one}
    galaxy = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        if not await builds.ready(conn):
            raise HTTPException(503, NOT_READY)
        found = await builds.load(conn, user.account_id, galaxy, only)
        linked = await verified_commanders(conn, user.account_id)
        my_commanders = await _to_choose(conn, linked)
    names = {c["journal_fid"]: c["commander_name"] for c in linked}
    holds = {one.journal_fid: one for one in found.commanders}
    return HaulAnswer(
        hold_size_t=found.hold_size_t, hold_size_at=found.hold_size_at,
        carrier_at=found.carrier_at,
        carrier_total_t=found.carrier_total_t, carrier_total_at=found.carrier_total_at,
        carrier_counted_t=found.carrier_counted_t,
        builds=[HaulBuild(**_said(one)) for one in found.builds],
        finished=[HaulFinishedBuild(**_said(one), standing_at=one.standing_at) for one in found.finished],
        together=_table(found.together), claims_known=found.claims_known,
        plugin_seen_at=found.plugin_seen_at,
        carriers=[HaulCarrier(carrier_id=str(one.carrier_id), callsign=one.callsign,
                              commander_name=names.get(one.journal_fid) if one.journal_fid else None,
                              counted_t=one.counted_t, capacity_t=one.capacity_t, aboard_t=one.aboard_t,
                              goods={symbol: held for symbol, held in one.goods.items() if held},
                              read_at=one.read_at)
                  for one in found.carriers],
        my_carriers=[HaulMyCarrier(carrier_id=str(one.carrier_id), callsign=one.callsign,
                                   commander_name=names.get(one.journal_fid) if one.journal_fid else None,
                                   capacity_t=one.capacity_t, total_t=one.total_t, total_at=one.total_at)
                     for one in found.my_carriers],
        commanders=[HaulCommanderHold(commander_name=c["commander_name"],
                                      hold_size_t=holds[c["journal_fid"]].hold_size_t,
                                      hold_size_at=holds[c["journal_fid"]].hold_size_at)
                    for c in _in_order(linked) if c["journal_fid"] in holds],
        my_commanders=my_commanders, first_ports=[_claim(one) for one in found.first_ports],
        sharing_ready=found.sharing_ready,
        shared=[HaulSharedBuild(**_said(build), owner_name=build.told.owner_name, helping=build.told.helping)
                for build in found.shared])


class HaulSite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    market_id: int
    # When the game wrote the list this is from.
    read_at: datetime
    # A system's number does not fit a JavaScript number, so it is text.
    system_id64: Optional[str] = None
    system_name: Optional[str] = None
    site_name: Optional[str] = None
    site_type: Optional[str] = None
    # The game's own share done, from 0 to 1.
    progress: float
    # "complete" by the game's own list, or because the port has been seen standing since.
    state: Literal["building", "complete", "failed"]
    # When a complete one was read so (then it is read_at) or, where the member has not
    # been back, when a player first docked at the finished port.
    finished_at: Optional[datetime] = None
    # Tonnes still to deliver, by the game's own figures.
    left_t: int
    # The member's commander it is listed under: who claimed the system, or
    # with no claim of it known who docked there. Empty when not known.
    journal_fid: Optional[str] = None
    # Whether it is or will be a port, by its goods. Empty when they do not say.
    becomes_port: Optional[bool] = None
    # As for a build in Haul: it counts however old its list is, and its claim must have run out.
    still_on: bool = False
    claim_over: bool = False


class HaulSitesAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sites: list[HaulSite]
    # The systems the member has claimed: a plan can be for one with no site yet.
    claims: list[HaulClaim] = Field(default_factory=list)
    # The member's commanders, by name, to show one's systems alone. Empty
    # until the site keeps whose each is (migration 044).
    my_commanders: list[HaulCommander] = Field(default_factory=list)


@router.get("/sites", response_model=HaulSitesAnswer, operation_id="getHaulSites")
async def get_haul_sites(request: Request, pool: asyncpg.Pool = Depends(get_pool)) -> HaulSitesAnswer:
    """Every construction site the member has a reading of, newest first.
    Only the member's own."""
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    galaxy = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        if not await builds.ready(conn):
            raise HTTPException(503, NOT_READY)
        readings = await builds.newest_readings(conn, user.account_id, galaxy)
        found = await builds.sites(conn, user.account_id, galaxy, readings)
        claimed = await first_port.load(conn, user.account_id, readings)
        my_commanders = await _to_choose(conn, await verified_commanders(conn, user.account_id))
    return HaulSitesAnswer(sites=[
        HaulSite(market_id=site.market_id, read_at=site.read_at,
                 system_id64=None if site.system_id64 is None else str(site.system_id64),
                 system_name=site.system_name, site_name=site.site_name, site_type=site.site_type,
                 progress=site.progress, state=site.state, left_t=site.left_t, journal_fid=site.journal_fid,
                 finished_at=site.finished_at, becomes_port=site.becomes_port, still_on=site.still_on,
                 claim_over=site.claim_over)
        for site in found],
        claims=[_claim(one) for one in claimed],
        my_commanders=my_commanders)


class SystemPlace(BaseModel):
    model_config = ConfigDict(extra="forbid")

    x: float
    y: float
    z: float


class HaulColony(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # A system's number does not fit a JavaScript number, so it is text.
    system_id64: str
    system_name: Optional[str] = None
    # Empty when the galaxy data does not have the system.
    place: Optional[SystemPlace] = None
    # Empty while no claim of the member's is known.
    claimed_at: Optional[datetime] = None
    # Those being built that count in Haul, by the member's ticks and by the same rule.
    building: int
    complete: int
    # Tonnes still to deliver to the builds in "building", by the game's figures.
    left_t: int
    # Builds that do not count in Haul: not read for a fortnight, so that they may be finished, and ones the
    # member has unticked.
    may_be_finished: int = 0
    unticked: int = 0
    # Whether a station there sells claims, by the list of last night; empty where there
    # is no such list. A port finished since then is not on it yet.
    sells_claims: Optional[bool] = None
    # The member's commanders it is listed under: the one who claimed it, or
    # with no claim known those who docked there. Empty when not known.
    journal_fids: list[str] = Field(default_factory=list)


class PlannedSystem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    system_id64: str
    system_name: str
    place: SystemPlace


class HaulColoniesAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    colonies: list[HaulColony]
    # When false, every system with a site the member has docked at is listed,
    # other commanders' too.
    claims_known: bool
    # Where the systems named in "planned" are, for the ones the galaxy has.
    planned: list[PlannedSystem]
    # The member's commanders, by name, to show one's colonies alone. Empty
    # until the site keeps whose each is (migration 044).
    my_commanders: list[HaulCommander] = Field(default_factory=list)


# Up to 200 systems' numbers, separated by commas.
PLANNED_PATTERN = r"^([1-9][0-9]{0,18}(,[1-9][0-9]{0,18}){0,199})?$"


@router.get("/colonies", response_model=HaulColoniesAnswer, operation_id="getHaulColonies")
async def get_haul_colonies(
    request: Request,
    planned: str = Query("", max_length=4000, pattern=PLANNED_PATTERN,
                         description="Systems the browser keeps a plan for, comma separated: "
                                     "only looked up, never kept."),
    pool: asyncpg.Pool = Depends(get_pool),
) -> HaulColoniesAnswer:
    """The systems the member has claimed, with their builds. Only the member's own."""
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    wanted = [number for number in map(int, filter(None, planned.split(","))) if number < 1 << 63]
    galaxy = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        if not await builds.ready(conn):
            raise HTTPException(503, NOT_READY)
        found, claims_known = await colonies.load(conn, user.account_id, galaxy)
        where = await colonies.places(conn, galaxy, [*wanted, *(one.system_id64 for one in found)])
        selling = await can_claim.that_sell(conn, [one.system_id64 for one in found])
        my_commanders = await _to_choose(conn, await verified_commanders(conn, user.account_id))

    def place_of(system: int) -> Optional[SystemPlace]:
        place = where.get(system)
        return SystemPlace(x=place.x, y=place.y, z=place.z) if place else None

    return HaulColoniesAnswer(
        colonies=[HaulColony(
            system_id64=str(one.system_id64),
            system_name=where[one.system_id64].name if one.system_id64 in where else one.system_name,
            place=place_of(one.system_id64), claimed_at=one.claimed_at,
            building=one.building, complete=one.complete, left_t=one.left_t,
            may_be_finished=one.may_be_finished, unticked=one.unticked,
            sells_claims=None if selling is None else one.system_id64 in selling, journal_fids=one.journal_fids) for one in found],
        claims_known=claims_known, my_commanders=my_commanders,
        planned=[PlannedSystem(system_id64=str(one), system_name=where[one].name, place=place_of(one))
                 for one in dict.fromkeys(wanted) if one in where])


class HaulCarrierJump(BaseModel):
    """A jump that was asked for. Not that it was made."""
    model_config = ConfigDict(extra="forbid")

    system_id64: str
    system_name: Optional[str] = None
    leaves_at: datetime
    # Empty when the galaxy data does not have the system.
    place: Optional[SystemPlace] = None


class HaulTritium(BaseModel):
    """The nearest place to buy a carrier's fuel."""
    model_config = ConfigDict(extra="forbid")

    station_name: str
    system_id64: str
    system_name: Optional[str] = None
    # From the carrier.
    distance_ly: float
    # The largest landing pad, L, M or S; empty when not known.
    largest_pad: Optional[str] = None
    supply: int
    # When a player last reported this market, and whether that is over 30 days ago.
    market_updated_at: datetime
    old: bool
    # A player looked since the night's markets were read.
    live: bool = False


class HaulCarrierPlace(BaseModel):
    model_config = ConfigDict(extra="forbid")

    carrier_id: str
    callsign: str
    # The commander it belongs to, when known.
    commander_name: Optional[str] = None
    # Where it was last seen, and when. Empty until a line of the game's says.
    system_id64: Optional[str] = None
    system_name: Optional[str] = None
    seen_at: Optional[datetime] = None
    # Empty when the galaxy data does not have the system.
    place: Optional[SystemPlace] = None
    # To the system asked about, when both places are known.
    distance_ly: Optional[float] = None
    # Gone once a line places the carrier after it was to leave.
    jump: Optional[HaulCarrierJump] = None
    # When it left on the jump that brought it there, for ten minutes after: it can
    # jump again five minutes from then.
    left_at: Optional[datetime] = None
    # The tritium in its tank by its newest status line, and in its hold; and
    # how much of its 25,000 t is taken, which decides what a jump costs. Each
    # empty until known.
    fuel_t: Optional[int] = None
    fuel_at: Optional[datetime] = None
    tritium_t: Optional[int] = None
    used_t: Optional[int] = None
    # Only when a system is asked about that it is not in.
    tritium_near: Optional[HaulTritium] = None


class HaulCarriersAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False until the site's database has room for where carriers are.
    ready: bool
    # One for each commander of the member's who is known to own one.
    carriers: list[HaulCarrierPlace]


@router.get("/carriers", response_model=HaulCarriersAnswer, operation_id="getHaulCarriers")
async def get_haul_carriers(
    request: Request, response: Response,
    to: Optional[str] = Query(None, pattern=r"^[1-9][0-9]{0,18}$",
                              description="A system's number, to say how far each carrier is from it"),
    pool: asyncpg.Pool = Depends(get_pool),
) -> HaulCarriersAnswer:
    """Where the member's own fleet carriers are. Only the member's own."""
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    response.headers["Cache-Control"] = "private, no-store"
    goal = int(to) if to is not None and int(to) < 1 << 63 else None
    galaxy = await current_generation_schema(pool)
    async with pool.acquire() as conn:
        if not await carrier_place.ready(conn):
            return HaulCarriersAnswer(ready=False, carriers=[])
        names = {c["journal_fid"]: c["commander_name"] for c in await verified_commanders(conn, user.account_id)}
        found = await carrier_place.load(conn, user.account_id, names)
        where = await colonies.places(conn, galaxy, [
            number for one in found for number in (one.system_id64, one.jump_system_id64) if number is not None
        ] + ([goal] if goal is not None else []))
        fuel = await carrier_fuel.load(conn, user.account_id)
        carriers = [_carrier_place(one, names, where, goal, fuel.get(one.carrier_id, carrier_fuel.Fuel()))
                    for one in found]
        # Two carriers often stand in one system.
        sellers: dict[str, Optional[HaulTritium]] = {}
        for shown in carriers:
            if shown.place is not None and shown.system_id64 is not None and shown.distance_ly:
                if shown.system_id64 not in sellers:
                    sellers[shown.system_id64] = await _tritium(conn, galaxy, shown.place)
                shown.tritium_near = sellers[shown.system_id64]
    return HaulCarriersAnswer(ready=True, carriers=carriers)


async def _tritium(conn: Any, galaxy: Optional[str], place: SystemPlace) -> Optional[HaulTritium]:
    one = await carrier_fuel.nearest(conn, (place.x, place.y, place.z))
    if one is None:
        return None
    named = await colonies.places(conn, galaxy, [one.system_id64])
    return HaulTritium(
        station_name=one.station_name, system_id64=str(one.system_id64),
        system_name=named[one.system_id64].name if one.system_id64 in named else None,
        distance_ly=round(one.distance_ly, 1), largest_pad=one.largest_pad, supply=one.supply,
        market_updated_at=one.market_updated_at, old=one.old, live=one.live)


def _carrier_place(one: carrier_place.CarrierRow, names: Mapping[str, Optional[str]],
                   where: Mapping[int, colonies.Place], goal: Optional[int],
                   fuel: carrier_fuel.Fuel) -> HaulCarrierPlace:
    def placed(system: Optional[int]) -> Optional[tuple[float, float, float]]:
        found = where.get(system) if system is not None else None
        # A place that is not known is kept as Sol's.
        if found is None or not (found.x or found.y or found.z or system == SOL_ID64):
            return None
        return found.x, found.y, found.z

    here, there, next_ = placed(one.system_id64), placed(goal), placed(one.jump_system_id64)

    def name(system: Optional[int], said: Optional[str]) -> Optional[str]:
        return where[system].name if system is not None and system in where else said

    return HaulCarrierPlace(
        carrier_id=str(one.carrier_id), callsign=one.callsign,
        commander_name=names.get(one.journal_fid) if one.journal_fid else None,
        system_id64=None if one.system_id64 is None else str(one.system_id64),
        system_name=name(one.system_id64, one.system_name), seen_at=one.seen_at,
        place=SystemPlace(x=here[0], y=here[1], z=here[2]) if here else None,
        distance_ly=round(math.dist(here, there), 2) if here and there else None,
        jump=HaulCarrierJump(system_id64=str(one.jump_system_id64), leaves_at=one.jump_leaves_at,
                             system_name=name(one.jump_system_id64, one.jump_system_name),
                             place=SystemPlace(x=next_[0], y=next_[1], z=next_[2]) if next_ else None)
        if one.jump_system_id64 is not None and one.jump_leaves_at is not None else None,
        left_at=one.left_at if one.left_at is not None
        and one.left_at > datetime.now(timezone.utc) - carrier_place.JUST_LEFT else None,
        fuel_t=fuel.tank_t, fuel_at=fuel.tank_at, tritium_t=fuel.hold_t, used_t=fuel.used_t)


class CarrierFigure(BaseModel):
    model_config = ConfigDict(extra="forbid")

    symbol: str = Field(pattern=r"^[a-z0-9_]{1,64}$")
    # What the carrier's cargo screen shows for the good: never more than a carrier can hold.
    tonnes: int = Field(ge=0, le=carrier.CARRIER_CAPACITY_T)


class CarrierFigures(BaseModel):
    model_config = ConfigDict(extra="forbid")

    goods: list[CarrierFigure] = Field(min_length=1, max_length=200)
    # Whose they are, by the carrier's number. A page from before it was asked
    # for does not say, which is enough for a member with one carrier.
    carrier_id: Optional[str] = Field(None, pattern=r"^[1-9][0-9]{0,17}$")


class CarrierFiguresSaved(BaseModel):
    model_config = ConfigDict(extra="forbid")

    saved: int
    at: datetime


class HaulBuildRemoved(BaseModel):
    model_config = ConfigDict(extra="forbid")

    market_id: int
    # The build stays out of the list unless the game writes a list for it after this.
    removed_at: datetime


@router.delete("/builds/{market_id}", response_model=HaulBuildRemoved, operation_id="deleteHaulBuild")
@limiter.limit("60/hour")
@changes.says(changes.HAUL, everybody=True)
async def delete_haul_build(
    request: Request, market_id: int = Path(gt=0, le=9223372036854775807), pool: asyncpg.Pool = Depends(get_pool),
) -> HaulBuildRemoved:
    """Remove one of the member's builds from their Haul list: for a site
    demolished in the game, which the journal never says. Nothing is deleted.
    The build comes back if the game writes a newer list for it, that is, if
    the member docks there again."""
    require_same_origin(request)
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    async with pool.acquire() as conn:
        if not await builds.ready(conn):
            raise HTTPException(503, NOT_READY)
        if not await removed.ready(conn):
            raise HTTPException(503, "Removing a build is not set up on the site yet.")
        async with conn.transaction():
            when = await removed.remove(conn, user.account_id, market_id, datetime.now(timezone.utc))
            # Off the member's list is off everybody's.
            if when is not None and await sharing.ready(conn):
                await sharing.stop(conn, user.account_id, market_id)
    if when is None:
        raise HTTPException(404, "That is not one of your builds.")
    return HaulBuildRemoved(market_id=market_id, removed_at=when)


class HaulDelivery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    at: datetime
    # The rise of the game's own share done, from 0 to 1.
    share: float


class HaulPace(BaseModel):
    model_config = ConfigDict(extra="forbid")

    market_id: int
    # Whoever brought them, oldest first. None for a build that is not the
    # member's.
    deliveries: list[HaulDelivery]


@router.get("/builds/{market_id}/pace", response_model=HaulPace, operation_id="getHaulPace")
async def get_haul_pace(
    request: Request, market_id: int = Path(gt=0, le=9223372036854775807), pool: asyncpg.Pool = Depends(get_pool),
) -> HaulPace:
    """The deliveries of the last weeks to one of the member's builds."""
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    async with pool.acquire() as conn:
        if not await builds.ready(conn):
            raise HTTPException(503, NOT_READY)
        found = await pace.load(conn, user.account_id, market_id)
    return HaulPace(market_id=market_id, deliveries=[HaulDelivery(at=one.at, share=one.share) for one in found])


@router.put("/carrier/stock", response_model=CarrierFiguresSaved, operation_id="putHaulCarrierStock")
@limiter.limit("60/hour")
@changes.says(changes.HAUL)
async def put_carrier_stock(
    request: Request, body: CarrierFigures, pool: asyncpg.Pool = Depends(get_pool),
) -> CarrierFiguresSaved:
    """Keep what the member says one of their own carriers holds, good by good. The
    journal gives each transfer but never what was aboard before, so this is
    the figure the journal's later transfers are added to."""
    require_same_origin(request)
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    symbols = [one.symbol for one in body.goods]
    if len(set(symbols)) != len(symbols):
        raise HTTPException(422, "Each good may be given once.")
    async with pool.acquire() as conn:
        if not await builds.ready(conn):
            raise HTTPException(503, NOT_READY)
        async with conn.transaction():
            mine = [one.carrier_id for one in await carrier.mine_now(conn, user.account_id)]
            if not mine:
                raise HTTPException(
                    409, "Your carrier has not been seen yet. Press Send past journals in the plugin first.")
            if body.carrier_id is None and len(mine) > 1:
                raise HTTPException(409, "You have more than one carrier. Load the page again to say which one it is.")
            carrier_id = mine[0] if body.carrier_id is None else int(body.carrier_id)
            if carrier_id not in mine:
                raise HTTPException(404, "That is not one of your carriers.")
            moment = datetime.now(timezone.utc)
            saved = await carrier.set_typed(
                conn, user.account_id, carrier_id, [(one.symbol, one.tonnes) for one in body.goods], moment)
    return CarrierFiguresSaved(saved=saved, at=moment)


class CarrierKept(BaseModel):
    """Whether the member has the carrier."""
    model_config = ConfigDict(extra="forbid")

    mine: bool


@router.put("/carriers/{carrier_id}", response_model=CarrierKept, operation_id="putHaulCarrier")
@limiter.limit("60/hour")
@changes.says(changes.HAUL, changes.CARRIERS)
async def put_haul_carrier(
    request: Request, body: CarrierKept, carrier_id: int = Path(gt=0, le=9223372036854775807),
    pool: asyncpg.Pool = Depends(get_pool),
) -> CarrierKept:
    """The member no longer has this carrier: the game writes nothing when one
    is sold or scrapped, and Haul would count what was on it for good. Nothing
    is deleted, and it counts again when they say they have it after all, or
    when the game says something newer of it."""
    require_same_origin(request)
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    async with pool.acquire() as conn:
        if not await builds.ready(conn) or not await removed.ready(conn):
            raise HTTPException(503, NOT_READY)
        known = await (carrier.take_back(conn, user.account_id, carrier_id) if body.mine else
                       carrier.give_up(conn, user.account_id, datetime.now(timezone.utc), carrier_id=carrier_id))
    if not known:
        raise HTTPException(404, "That is not one of your carriers.")
    return body
