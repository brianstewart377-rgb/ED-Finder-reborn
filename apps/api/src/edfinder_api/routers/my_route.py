"""The stops a member has sent to EDMC, for the page (``/api/v1/route``) and for
the plugin (``POST /api/v1/plugin/route``). See edfinder_api/my_route.py.

- ``GET``: the stops of each of their commanders, and how many are behind them.
- ``PUT``: send these to a commander, in the place of any sent to them before.
  With ``starts``, a planned trip is started in that commander's flight log as
  well, unless one of theirs is still going (journal/trips.py).
- ``POST /move``: on to the next, or back.
- ``DELETE``: take a list off.

A trip whose place stops to buy at take waits, and so do stops to buy at behind a claim or a
place to sell. It is there again, as it was, after a move past the last of the others, by the
page or the plugin, and after those are taken off. The first move back from there has those
stops back (trip_aside.py).

Where what was bought is for one of the member's own carriers, that stop is in the system the
carrier is in now, and not where it was when the list was sent.

Each answers what is there then. The plugin signs in with the member's key and
has one address: it says who is flying, whether the game runs (playing.py) and whether
its PC sends exploration (haul/heard.py), asks for their stops, or moves on and is told what is there now, with what has sold out at
the next stop, and which plugin the site gives out and which targets were marked on
the page, and which of the member's carriers is about to jump. Where it asks, also what the samples that
the commander who is flying has not sold are worth (exobiology/unsold_now.py) and the nearest place to
sell them (exobiology/sell_now.py), with what they sampled before in the system they are in and what became
of it (``unsold_now.before_here``), and what another PC of the member's sends (haul/sent_elsewhere.py). When it does not say who is flying it is given the list sent last, and
whose that is. Only the member's own, always. Nothing is here unless they pressed
"Send to EDMC".
"""
from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping
from datetime import datetime, timezone
import math
from typing import Any, Literal, Optional
import uuid

import asyncpg
from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api import changes, my_route, playing, trip_aside
from edfinder_api.auth import AuthenticatedUser, get_request_user, require_same_origin
from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.exobiology import my_samples, own_carrier, sell_now, targets, to_sell, unsold_now
from edfinder_api.haul import carrier_place, heard, keys, markets, sent_elsewhere
from edfinder_api.journal import trips
from edfinder_api.journal.commanders import verified_commanders
from edfinder_api.my_route import Fid, Kept, MyRoute, RouteMove, RouteStop, RouteToSend
from edfinder_api.routers.haul import HaulCommander
from edfinder_api.routers.plugin_download import given_out
from edfinder_api.routers.plugin_events import key_from
from edfinder_api.routers.plugin_targets import PluginMarked, marked_lately
from edfinder_api.trip_aside import TripWaiting

router = APIRouter(tags=["route"])

NOT_READY = "Sending stops to EDMC is not ready on this site yet."
NOT_YOURS = "That is not one of your commanders."
PRIVATE = {"Cache-Control": "private, no-store"}
# A site without the table is asked again after this long, in seconds.
LATER = {"Retry-After": "3600"}
LONG_AGO = datetime(2014, 12, 16, tzinfo=timezone.utc)


class RouteSoldOut(BaseModel):
    """A good to buy at a stop that is still ahead, gone from the shelf when a player last looked."""
    model_config = ConfigDict(extra="forbid")

    market_id: int
    symbol: str
    seen_at: datetime


class RouteAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False until the site's database has a place for it.
    ready: bool
    # One at most for each commander, the one sent last first.
    routes: list[MyRoute] = Field(default_factory=list)
    # Whom stops can be sent to: who is playing now first, then the one who flew last. None before the
    # site keeps a list for each.
    commanders: list[HaulCommander] = Field(default_factory=list)
    # Of the stops still ahead, in any of the lists. Empty until migration 061.
    sold_out: list[RouteSoldOut] = Field(default_factory=list)
    # The lists that are back once the stops in their place are done or taken off.
    waiting: list[TripWaiting] = Field(default_factory=list)
    # The lists, by number, that would wait like that: a trip if stops to buy at took its place,
    # and stops to buy at if a claim or a place to sell did.
    can_wait: list[uuid.UUID] = Field(default_factory=list)


class RouteCarrierJump(BaseModel):
    """A jump that one of the member's own carriers was asked to make."""
    model_config = ConfigDict(extra="forbid")

    carrier_id: str
    callsign: str
    system_name: Optional[str] = None
    leaves_at: datetime


class PluginSellAt(BaseModel):
    """A station that buys samples, by last night's file; or the member's own fleet carrier, as
    "your carrier AAA-000", with "(leaves in 12 min)" behind it when it is about to jump."""
    model_config = ConfigDict(extra="forbid")

    station: str
    system: str
    # From the system the commander was last seen in.
    distance_ly: float
    distance_to_arrival_ls: Optional[float] = None
    # "S", "M" or "L"; None where it is not known.
    largest_pad: Optional[str] = None


class PluginSampled(BaseModel):
    """One kind of life that the commander who is flying has sampled on a planet, on any PC, and
    not sold or lost: finished, or begun."""
    model_config = ConfigDict(extra="forbid")

    # The system's number, as text, and the game's own number of the planet in it.
    system: str
    body: int
    # The game's own word for the kind, and what their game calls it.
    genus: str
    genus_name: Optional[str] = None
    # The species as the price list has it ("stratum_07"), and what their game calls it.
    species: str
    name: Optional[str] = None
    # Whether the game said that it had been logged there before; None: it did not say.
    logged: Optional[bool] = None
    # Of three, and whether the game has written it down as done. One that is not is the one in
    # the tool: all three of it may be taken, with the last seconds of the analysis missing.
    scans: int
    finished: bool = True


class PluginSampledBefore(BaseModel):
    """A sample the commander who is flying finished before in the system they are in, on any PC of
    theirs, and what became of it."""
    model_config = ConfigDict(extra="forbid")

    # The system's number, as text, the game's own number of the planet in it, and what their
    # journals call the planet.
    system: str
    body: int
    body_name: Optional[str] = None
    # As in ``PluginSampled``.
    genus: str
    genus_name: Optional[str] = None
    species: str
    name: Optional[str] = None
    logged: Optional[bool] = None
    # "on_board"; "sold": a sale names it; "lost": they died with it unsold, so it is there to be
    # sampled again; "gone": it is off the board and no line says how (my_samples.Before).
    fate: Literal["on_board", "sold", "lost", "gone"]


class PluginUnsold(BaseModel):
    """The samples that the commander who is flying has not sold, as the Exobiology page counts
    them: finished ones, with the bonus where it is known to be there. No scans, and none from
    before a hole in the journals."""
    model_config = ConfigDict(extra="forbid")

    worth_cr: int
    samples: int
    # Their newest line on the site, or an older time after which it has nothing that changes
    # this. The plugin adds what its own game wrote after it.
    as_of: Optional[datetime] = None
    # The member's PCs, by the names of their keys, on which this commander has played since the
    # oldest of these was taken, and which did not send what they did there: some may be sold.
    not_sent_from: list[str] = Field(default_factory=list)
    # Only where it was asked for and they are worth saying (``sell_now.WORTH_SAYING``): the nearest
    # station that buys them, and the nearest known to have a large pad where that one is not. The
    # member's own carrier, where it buys them, is one of these like the others: alone when it is
    # the nearest of all, and else the large pad when it is nearer than that one.
    sell_at: Optional[PluginSellAt] = None
    sell_at_large_pad: Optional[PluginSellAt] = None
    # The number of the system that ``distance_ly`` is from. The plugin may be one jump further.
    sell_from: Optional[str] = None
    # What they have on board from the system where they sampled last, and what is begun there:
    # a plugin from 0.25.0 on marks it in its window, so that a planet begun on one PC is not
    # begun anew on the other. Nothing where that cannot be read as numbers.
    sampled: list[PluginSampled] = Field(default_factory=list)
    # The system the site last saw them in, by its number, and every sample they finished there
    # before, from every PC, with what became of it: a plugin from 0.25.2 on marks those too, sold
    # or lost as they are. And on how many other planets there their journals count life that they
    # never sampled. Nothing where the site does not know where they are.
    before_in: Optional[str] = None
    before: list[PluginSampledBefore] = Field(default_factory=list)
    left_before: int = 0


def _word(said: object) -> Optional[str]:
    return said[:120] if isinstance(said, str) and said else None


def _sampled(found: Iterable[my_samples.Sample]) -> list[PluginSampled]:
    return [PluginSampled(system=one.system_id64, body=int(one.body_id), genus=one.genus, genus_name=_word(one.genus_called),
                          species=one.species, name=_word(one.called), logged=one.was_logged, scans=one.scans,
                          finished=one.finished)
            for one in found if one.system_id64.isascii() and one.system_id64.isdigit()
            and one.body_id.isascii() and one.body_id.isdigit()]


def _before(here: unsold_now.Here) -> list[PluginSampledBefore]:
    return [PluginSampledBefore(system=one.system_id64, body=int(one.body_id), body_name=_word(here.names.get(one.body_id)),
                                genus=one.genus, genus_name=_word(one.genus_called), species=one.species,
                                name=_word(one.called), logged=one.was_logged, fate=before.fate)  # type: ignore[arg-type]
            for before in here.samples for one in [before.sample]
            if one.genus and one.system_id64.isascii() and one.system_id64.isdigit()
            and one.body_id.isascii() and one.body_id.isdigit()]


class RouteMoved(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # False: it was somewhere else by then, or other stops have been sent, and nothing was moved.
    moved: bool
    # What is there now for the commander who is flying.
    route: Optional[MyRoute] = None
    # Whose that is, by name: only when it was not said who is flying, and the member has more than one.
    commander_name: Optional[str] = None
    # At the stop of it that is next. Empty until migration 061.
    sold_out: list[RouteSoldOut] = Field(default_factory=list)
    # The version of the plugin that this site gives out, so that an older one can
    # say so in EDMC. It is in this answer because no other comes with the game
    # shut too, which is when it can be put in place.
    newest_plugin: Optional[str] = None
    # What the member marked Done or Skip of late, so that EDMC does not go on naming it
    # as the next exobiology target. The plugin need not say what it shows.
    targets_marked: list[PluginMarked] = Field(default_factory=list)
    # The jumps their carriers are about to make, for a clock in EDMC's window: the other PC
    # does not hear of a jump that was asked for on this one. Known only where the member has
    # the plugin tell where the carrier is.
    carrier_jumps: list[RouteCarrierJump] = Field(default_factory=list)
    # Only where it was asked for, of one of the member's own commanders, and could be worked out
    # in a moment. Nothing on board is an answer too.
    unsold: Optional[PluginUnsold] = None
    # Only where it was asked for: what another PC of the member's sends of "place", "carrier" and
    # "exploration", so that this one can say where its box is empty.
    sent_elsewhere: Optional[list[str]] = None


class PluginRouteAsked(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The commander who is flying. A plugin before 0.11.0 does not say it.
    fid: Optional[Fid] = None
    # Whether the game runs there. A plugin before 0.14.0 does not say it, nor one that
    # cannot tell; edfinder_api/playing.py makes of it who is playing.
    playing: Optional[bool] = None
    # Whether "Send my exploration to ED-Finder" is ticked there, and nothing else about
    # it. A plugin before 0.14.1 does not say it (haul/heard.py).
    sends_exploration: Optional[bool] = None
    # Whether the plugin shows what is unsold. One before 0.19.0 does not say it.
    unsold: Optional[bool] = None
    # And where to sell it, and what another PC sends. One before 0.21.0 does not say either.
    sell: Optional[bool] = None
    elsewhere: Optional[bool] = None
    # Empty: only say what is there.
    move: Optional[RouteMove] = None


async def _member(request: Request, changes: bool = False) -> AuthenticatedUser:
    if changes:
        require_same_origin(request)
    user = await get_request_user(request)
    if user is None:
        raise HTTPException(401, "Sign-in required")
    return user


def _sell_at(one: Optional[to_sell.Station]) -> Optional[PluginSellAt]:
    return one and PluginSellAt(station=one.name, system=one.system_name, distance_ly=round(one.distance_ly, 1),
                                distance_to_arrival_ls=one.distance_to_arrival_ls, largest_pad=one.largest_pad)


def _at_carrier(one: own_carrier.OwnCarrier, now: datetime) -> PluginSellAt:
    # Not at what time: the site does not know the PC's zone.
    minutes = math.ceil((one.jump.leaves_at - now).total_seconds() / 60) if one.jump else 0
    besides = f" (leaves in {minutes} min)" if minutes > 0 else " (not seen there yet)" if one.seen_at is None else ""
    return PluginSellAt(station=f"your carrier {one.callsign}{besides}", system=one.system_name,
                        distance_ly=round(one.distance_ly, 1), largest_pad="L")


def _where_to_sell(places: to_sell.Places, now: datetime) -> tuple[Optional[PluginSellAt], Optional[PluginSellAt]]:
    """The nearest place, and the nearest for a large ship where that one may be too small."""
    near, large, mine = places.nearest, places.large_pad, places.carrier
    if mine is None:
        return _sell_at(near), _sell_at(large)
    if near is None or mine.distance_ly <= near.distance_ly:
        return _at_carrier(mine, now), None
    if near.largest_pad != "L" and (large is None or mine.distance_ly <= large.distance_ly):
        return _sell_at(near), _at_carrier(mine, now)
    return _sell_at(near), _sell_at(large)


async def _place(conn: Any) -> Kept:
    where = await my_route.kept(conn)
    if where is None:
        raise HTTPException(503, NOT_READY, headers=LATER)
    return where


async def _move(conn: Any, where: Kept, account_id: uuid.UUID, asked: RouteMove) -> bool:
    async with conn.transaction():
        if await trip_aside.undo(conn, where, account_id, asked):
            return True
        moved = await my_route.move(conn, where, account_id, asked)
        if moved:
            await trip_aside.after_a_move(conn, where, account_id, asked)
    return moved


async def _sold_out(conn: Any, stops: Iterable[RouteStop]) -> list[RouteSoldOut]:
    asked = {(stop.market_id, good.symbol) for stop in stops if stop.market_id is not None for good in stop.goods}
    return [RouteSoldOut(market_id=one.market_id, symbol=one.symbol, seen_at=one.at)
            for one in await markets.sold_out(conn, sorted(asked))]


async def _carriers_now(conn: Any, account_id: uuid.UUID, routes: list[MyRoute],
                        linked: Collection[Mapping[str, Any]]) -> list[MyRoute]:
    """With the stops at the member's own carriers in the system each is in now. Where they are is
    looked up only for a list that goes to one."""
    if not any(my_route.brings(stop) for route in routes for stop in route.stops[route.done:]) \
            or not await carrier_place.ready(conn):
        return routes
    there = {one.carrier_id: one for one in await carrier_place.load(conn, account_id, [one["journal_fid"] for one in linked])}
    return [my_route.at_carriers(route, there) for route in routes]


async def _now(conn: Any, where: Kept, account_id: uuid.UUID) -> RouteAnswer:
    linked = await verified_commanders(conn, account_id)
    routes = await _carriers_now(conn, account_id, await my_route.load(conn, where, account_id), linked)
    sold_out = await _sold_out(conn, (stop for route in routes for stop in route.stops[route.done:]))
    waiting, can_wait = await trip_aside.waiting(conn, where, account_id, routes)
    if not where.each:
        return RouteAnswer(ready=True, routes=routes, sold_out=sold_out)
    seen = await my_route.seen(conn, account_id)
    linked.sort(key=lambda one: one["commander_name"].casefold())
    linked.sort(key=lambda one: seen.get(one["journal_fid"], LONG_AGO), reverse=True)
    linked.sort(key=lambda one: playing.is_on(account_id, one["journal_fid"]), reverse=True)
    return RouteAnswer(ready=True, routes=routes, sold_out=sold_out, waiting=waiting, can_wait=can_wait, commanders=[
        HaulCommander(journal_fid=one["journal_fid"], commander_name=one["commander_name"]) for one in linked])


@router.get("/api/v1/route", response_model=RouteAnswer, operation_id="getMyRoute")
async def get_my_route(request: Request, response: Response, pool: asyncpg.Pool = Depends(get_pool)) -> RouteAnswer:
    user = await _member(request)
    response.headers.update(PRIVATE)
    async with pool.acquire() as conn:
        where = await my_route.kept(conn)
        return RouteAnswer(ready=False) if where is None else await _now(conn, where, user.account_id)


@router.put("/api/v1/route", response_model=RouteAnswer, operation_id="sendMyRoute")
@limiter.limit("30/minute")
@changes.says(changes.STOPS, changes.NOTES)
async def send_my_route(request: Request, body: RouteToSend, pool: asyncpg.Pool = Depends(get_pool)) -> RouteAnswer:
    user = await _member(request, changes=True)
    async with pool.acquire() as conn:
        where = await _place(conn)
        linked = {one["journal_fid"]: one["commander_id"] for one in await verified_commanders(conn, user.account_id)}
        theirs = list(linked)
        if body.commander is not None and body.commander not in theirs:
            raise HTTPException(422, NOT_YOURS)
        whose = body.commander or (theirs[0] if len(theirs) == 1 else my_route.NOBODY)
        async with conn.transaction():
            await trip_aside.before_sending(conn, where, user.account_id, body, whose)
            await my_route.send(conn, where, user.account_id, body, whose)
            if body.starts is not None and whose in linked:
                await trips.start(conn, user.account_id, linked[whose], body.starts.planned, body.starts.first_day)
        return await _now(conn, where, user.account_id)


@router.post("/api/v1/route/move", response_model=RouteAnswer, operation_id="moveMyRoute")
@limiter.limit("60/minute")
@changes.says(changes.STOPS)
async def move_my_route(request: Request, body: RouteMove, pool: asyncpg.Pool = Depends(get_pool)) -> RouteAnswer:
    user = await _member(request, changes=True)
    async with pool.acquire() as conn:
        where = await _place(conn)
        await _move(conn, where, user.account_id, body)
        return await _now(conn, where, user.account_id)


@router.delete("/api/v1/route/{route_id}", response_model=RouteAnswer, operation_id="takeOffMyRoute")
@limiter.limit("30/minute")
@changes.says(changes.STOPS)
async def take_off_my_route(request: Request, route_id: uuid.UUID, pool: asyncpg.Pool = Depends(get_pool)) -> RouteAnswer:
    user = await _member(request, changes=True)
    async with pool.acquire() as conn:
        where = await _place(conn)
        async with conn.transaction():
            await trip_aside.take_off(conn, where, user.account_id, route_id)
        return await _now(conn, where, user.account_id)


@router.post("/api/v1/plugin/route", response_model=RouteMoved, operation_id="askPluginRoute")
@limiter.limit("40/minute")
async def ask_plugin_route(
    request: Request, body: PluginRouteAsked, authorization: Optional[str] = Header(default=None),
    pool: asyncpg.Pool = Depends(get_pool),
) -> RouteMoved:
    secret = key_from(authorization)
    if secret is None:
        raise HTTPException(401, "A plugin key is needed", headers={"WWW-Authenticate": "Bearer"})
    async with pool.acquire() as conn:
        if not await keys.ready(conn):
            raise HTTPException(503, NOT_READY, headers=LATER)
        where = await _place(conn)
        key = await keys.live_key(conn, secret)
        if key is None:
            raise HTTPException(401, "This plugin key is not accepted", headers={"WWW-Authenticate": "Bearer"})
        account = key.account_id
        playing.asked(key.plugin_key_id, account, body.fid, body.playing, by_itself=body.move is None)
        if heard.box_is(key.plugin_key_id, body.sends_exploration) or key.noted:
            changes.tell(account, changes.PCS)

        linked = await verified_commanders(conn, account)

        async def theirs() -> list[str]:
            return [one["journal_fid"] for one in linked]
        jumps = [RouteCarrierJump(carrier_id=str(one.carrier_id), callsign=one.callsign, system_name=one.jump_system_name,
                                  leaves_at=one.jump_leaves_at)
                 for one in await carrier_place.leaving(conn, account, await theirs()) if one.jump_leaves_at is not None]
        moved = body.move is not None and await _move(conn, where, account, body.move)
        if moved:
            changes.tell(account, changes.STOPS)
        shown = await my_route.of_commander(conn, where, account, body.fid, theirs)
        if shown is not None:
            shown, = await _carriers_now(conn, account, [shown], linked)
        marked = await marked_lately(conn, account)
        # Last, as nothing here may wait for it.
        unsold = None
        flying = next((one for one in linked if one["journal_fid"] == body.fid), None) if body.unsold else None
        if flying is not None and (found := await unsold_now.of(conn, account, flying["commander_id"])) is not None:
            unsold = PluginUnsold(worth_cr=found.worth_cr, samples=found.samples, as_of=found.read_to,
                                  not_sent_from=await unsold_now.not_sent_from(conn, account, flying["journal_fid"], found),
                                  sampled=_sampled(found.last))
            here = await unsold_now.before_here(conn, account, targets.Whose(flying["commander_id"], flying["journal_fid"]), found)
            if here is not None:
                unsold.before_in, unsold.before, unsold.left_before = here.system_id64, _before(here), here.left
            if body.sell and found.worth_cr >= sell_now.WORTH_SAYING:
                buys = await sell_now.of(conn, account, targets.Whose(flying["commander_id"], flying["journal_fid"]))
                if buys is not None:
                    unsold.sell_at, unsold.sell_at_large_pad = _where_to_sell(buys.places, datetime.now(timezone.utc))
                    unsold.sell_from = str(buys.from_id64)
        elsewhere = await sent_elsewhere.of(conn, account, key.plugin_key_id) if body.elsewhere else None
        if shown is None:
            return RouteMoved(moved=moved, newest_plugin=given_out(), targets_marked=marked, carrier_jumps=jumps, unsold=unsold,
                              sent_elsewhere=elsewhere)
        name = None
        if body.fid is None and shown.commander is not None:
            name = next((one["commander_name"] for one in linked if one["journal_fid"] == shown.commander), None) \
                if len(linked) > 1 else None
        return RouteMoved(moved=moved, route=shown, commander_name=name, newest_plugin=given_out(), targets_marked=marked,
                          carrier_jumps=jumps, unsold=unsold, sent_elsewhere=elsewhere, sold_out=await _sold_out(conn, shown.stops[shown.done:shown.done + 1]))
