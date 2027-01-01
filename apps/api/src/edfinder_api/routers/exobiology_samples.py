"""A member's samples and scans: what they carry, what they sold, and where to sell.

``GET /api/v1/exobiology/my-samples``: what the member has not sold yet, and
what they have sold, month by month, from the journals they uploaded
(``edfinder_api.exobiology.my_samples``).

``POST /api/v1/exobiology/nothing-on-board``: the member says that one of their
commanders has nothing on board any more, or takes that back.

``GET /api/v1/exobiology/where-to-sell``: the nearest stations that buy samples
and scans, from where the member was last seen
(``edfinder_api.exobiology.to_sell``), and their own fleet carrier where that does
(``edfinder_api.exobiology.own_carrier``).

Signed-in members only, and limited as Find's searches are.
"""
from __future__ import annotations

from datetime import datetime
import time
from typing import Literal, Optional
import uuid

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response

from edfinder_api import failures
from edfinder_api import changes, member_marks
from edfinder_api.auth import require_same_origin
from edfinder_api.config import limiter, log, settings
from edfinder_api.cpu_work import CpuWorkBusy, run_cpu_bound
from edfinder_api.deps import get_pool, log_slow
from edfinder_api.exobiology import my_samples, on_map, own_carrier, ranking, targets, to_sell
from edfinder_api.haul import claims
from edfinder_api.journal.commanders import verified_commanders
from edfinder_api.my_route import Fid
from edfinder_api.routers.exobiology import (
    NOT_READ, PRIVATE, TOO_SLOW, ExobiologyCoords, ExobiologyLastSeen, ExobiologyPlace, _galaxy, _member, _Model, _place,
    _whose, coords, last_seen_answer)

router = APIRouter(prefix="/api/v1/exobiology", tags=["exobiology"])


class ExobiologySellingStation(_Model):
    """A station that buys what the member carries."""

    name: str
    # "Coriolis Starport". None where the record does not say.
    kind: Optional[str] = None
    system: ExobiologyPlace
    # Where that is, for the map.
    place: Optional[ExobiologyCoords] = None
    # In a straight line, from where the member was last seen.
    distance_ly: float
    distance_to_arrival_ls: Optional[float] = None
    # None where it is not known.
    largest_pad: Optional[Literal["S", "M", "L"]] = None
    # When a player last reported the station with this service.
    seen_at: datetime
    # The faction that runs the station itself, as somebody docking there last
    # saw it, and when. None where nobody has: who runs the system is not said.
    run_by: Optional[str] = None
    run_by_seen_at: Optional[datetime] = None


class ExobiologyCarrierJump(_Model):
    system: ExobiologyPlace
    # Once that has passed, nothing has said since that it was made or called off.
    leaves_at: datetime


class ExobiologySellingCarrier(_Model):
    """The member's own fleet carrier, where they have sold what they carry before."""

    # A carrier's number, as text like every number of the game's here.
    carrier_id: str
    callsign: str
    # Whose it is, by the Frontier ID, for a member with more than one commander.
    journal_fid: Optional[str] = None
    # Where to fly to: where it is, or where it was to jump once that time has passed.
    system: ExobiologyPlace
    place: Optional[ExobiologyCoords] = None
    distance_ly: float
    # When it was last known to be there. None where it is only taken to be there by now.
    seen_at: Optional[datetime] = None
    # When the member last sold there: that is how ED-Finder knows that it buys.
    sold_at: datetime
    jump: Optional[ExobiologyCarrierJump] = None


class ExobiologySellingPlaces(_Model):
    # None: ED-Finder knows of none as far out as it looked.
    nearest: Optional[ExobiologySellingStation] = None
    # The nearest known to have a large pad, where the nearest is not.
    large_pad: Optional[ExobiologySellingStation] = None
    # The nearest in a system the member has claimed; it may be the nearest of
    # all. None: none of theirs is known to have the service.
    own: Optional[ExobiologySellingStation] = None
    # The nearest of their own fleet carriers where they have sold it in the last year. It
    # pays as every station does, and has large pads.
    carrier: Optional[ExobiologySellingCarrier] = None


class ExobiologyWhereToSell(_Model):
    # Where the distances are from. Without a system, nothing was looked for.
    last_seen: ExobiologyLastSeen
    # Vista Genomics, and Universal Cartographics.
    samples: ExobiologySellingPlaces
    scans: ExobiologySellingPlaces
    # Every inhabited system out to here was looked in. None where nothing was
    # looked for.
    looked_to_ly: Optional[float] = None


class ExobiologySample(_Model):
    """One sample not sold yet."""

    name: str
    # A system's number does not fit a JavaScript number, so it is text.
    system_id64: str
    # None where the member's journals do not say what it is called.
    system_name: Optional[str] = None
    body_name: Optional[str] = None
    # Of three.
    scans: int
    # The game has written it down as done: only then can it be sold. Of one that is not
    # all three may be taken, and the last seconds of the analysis be missing.
    finished: bool
    scanned_at: datetime
    # Without the first-time bonus, and with it. None where the price is not
    # known.
    value_cr: Optional[int] = None
    value_with_bonus_cr: Optional[int] = None
    # "yes": the game said nobody had logged the species there, and not that
    # somebody had walked there before the member; "no": somebody had logged it,
    # or people live in the system; "unknown": somebody had walked there before
    # them, or the line does not say.
    bonus: Literal["yes", "no", "unknown"]
    # What it adds to the sum: with the bonus only where that is "yes".
    worth_cr: int
    # Whose it is, for a member with more than one commander.
    commander: Optional[str] = None


class ExobiologyUnsoldScans(_Model):
    """The scans not sold yet. The worth is an estimate."""

    systems: int
    bodies: int
    mapped: int
    worth_cr: int
    # False where there are more than were added up.
    complete: bool


class ExobiologyDeath(_Model):
    at: datetime
    # False where the member was on foot or in an SRV, and kept the scans.
    ship_lost: bool


class ExobiologyIncome(_Model):
    # "2026-01", by the game's clock.
    month: str
    samples_cr: int
    scans_cr: int


class ExobiologyOlder(_Model):
    """What one commander has that may be sold or lost already, so it is in no
    sum. ``why``: "hole", it was on board before a time of play that never reached
    the site; "not_in_sale", it was not in their sale at ``at``, and a sale is of
    everything; "sold_elsewhere", the game's own count at its start at ``at`` says
    that ``sold`` of these were sold in no sale that is here."""

    # For a member with more than one.
    commander: Optional[str] = None
    why: Literal["hole", "not_in_sale", "sold_elsewhere"] = "hole"
    # From the last line before the hole to the first after it. Only for "hole".
    hole_from: Optional[datetime] = None
    hole_to: Optional[datetime] = None
    at: Optional[datetime] = None
    sold: Optional[int] = None
    # The best paid of them, and how many there are.
    samples: list[ExobiologySample]
    samples_total: int
    bodies: int
    worth_cr: int


class ExobiologyUnseen(_Model):
    """A sale with samples in it that are not in the journals here: some of
    their play never reached the site."""

    # For a member with more than one.
    commander: Optional[str] = None
    sold_at: datetime
    # The least there can be.
    samples: int
    # When that was, probably. None where it cannot be told.
    hole_from: Optional[datetime] = None
    hole_to: Optional[datetime] = None


class ExobiologyElsewhere(_Model):
    """The game's own count, at its start at ``at``, said that the samples this
    commander had on board here were sold or lost before it, on a PC that sent
    nothing of it. They are off the board."""

    # For a member with more than one.
    commander: Optional[str] = None
    at: datetime
    # How many were on board here.
    samples: int
    # How many the game counted as sold that are in no sale here, and what they
    # paid, where it said.
    sold: int
    paid_cr: Optional[int] = None
    # A ship was lost there, and what was on board with it.
    ship_lost: bool


class ExobiologyLostSample(ExobiologySample):
    # They have finished it again since, so it is not there to be taken any more.
    taken_again: bool = False


class ExobiologyTaken(_Model):
    """What one commander lost unsold when they died: the samples that were on
    board for sure, which are there to be sampled again. Told for two weeks of
    play after the death, and while one of them is still to be taken again. Who
    died again before that has one of these for each death, the last five at most."""

    # For a member with more than one; and whose it is, by the Frontier ID.
    commander: Optional[str] = None
    journal_fid: Optional[str] = None
    at: datetime
    # False where they were on foot or in an SRV, and kept the scans.
    ship_lost: bool
    # The best paid of them, and how many there are.
    samples: list[ExobiologyLostSample]
    samples_total: int
    # How many of all of them they have finished again since, be it that they lost
    # them once more: then those are with that death.
    taken_again: int
    # What all of them would have paid, by the rules of what is on board; at least
    # that where the bonus or the price of one is not known.
    worth_cr: int
    at_least: bool
    # Samples from before a time that is missing from their journals, not among
    # those: they may have been sold in it.
    older: int = 0


class ExobiologyNotKnown(_Model):
    """A death of which what it took could not be worked out in the time there is for
    an answer. It is tried again when this is asked for again."""

    # For a member with more than one; and whose it is, by the Frontier ID.
    commander: Optional[str] = None
    journal_fid: Optional[str] = None
    at: datetime


class ExobiologyHolding(_Model):
    """What one commander has, or all of the member's together."""

    # Both None for all of them together. The second is the commander's number
    # in the game's journals (their FID).
    commander: Optional[str] = None
    journal_fid: Optional[str] = None
    # The newest line of their journals: what they did after it is not in here.
    read_to: Optional[datetime] = None
    # Of one commander: whether the plugin sent that line, so that it sends
    # their exploration as they play; and when the plugin last saw them play,
    # which can be later.
    by_plugin: bool = False
    seen_at: Optional[datetime] = None
    # Of one commander: when the member said that nothing was on board any
    # more, while they can take it back. What is from before that is not in here.
    said_empty_at: Optional[datetime] = None
    # The best paid of them, and how many there are.
    samples: list[ExobiologySample]
    samples_total: int
    samples_cr: int
    # When the oldest of them was finished: what the commander did after that on a PC that
    # sends no exploration (``PluginCommander.silent_until``) may have been to sell it.
    samples_since: Optional[datetime] = None
    # Samples that are counted with the bonus, and those whose bonus is not
    # known; and those whose price is not known, which are not in the sum.
    samples_with_bonus: int
    samples_bonus_unknown: int
    samples_without_price: int
    # Begun and not finished: one for each commander at most.
    unfinished: list[ExobiologySample]
    # None where they could not be added up in time.
    scans: Optional[ExobiologyUnsoldScans] = None
    # The samples and the scans.
    total_cr: int
    # Not in any figure above.
    older: list[ExobiologyOlder] = []
    # Told for two weeks.
    elsewhere: list[ExobiologyElsewhere] = []
    # The newest such sale of each commander, for two weeks of play after it.
    unseen: list[ExobiologyUnseen] = []
    last_death: Optional[ExobiologyDeath] = None
    # What each death took, while that is told, the newest first.
    taken: list[ExobiologyTaken] = []
    # The deaths that are not among those because there was no time to work them out, the
    # newest first.
    taken_not_known: list[ExobiologyNotKnown] = []
    # There was no time to look whether part of the journals is missing since the oldest of
    # what is on board: some of it may be sold or lost already.
    not_checked: bool = False
    # Only months with a sale, oldest first.
    income: list[ExobiologyIncome]


class ExobiologyMapPlace(ExobiologyCoords):
    """A system on the map."""

    name: str
    # The class of its main star. None where the galaxy does not have it.
    star: Optional[str] = None


class ExobiologySoldThere(_Model):
    """The systems where one commander sampled and has sold it."""

    journal_fid: str
    # By their numbers, the newest first, and how many there are in all.
    systems: list[str]
    systems_total: int


class ExobiologySamplesOnMap(_Model):
    """Where the samples are. For the Map page, which asks for it."""

    # By the systems' numbers: those of what is on board, of what was lost and is still to be taken
    # again, and of ``sold``. One that is not here has no known place, or is past the limit.
    places: dict[str, ExobiologyMapPlace]
    sold: list[ExobiologySoldThere]


class ExobiologyMySamples(_Model):
    # All of the member's commanders together, then each apart. One alone is
    # just that one; none where no commander is linked.
    holdings: list[ExobiologyHolding]
    # When the member's plugin last reached the site, whichever commander it was,
    # and whether it has ever sent any of their exploration.
    plugin_heard_at: Optional[datetime] = None
    plugin_sends: bool = False
    # Only where it was asked for, and could be read in time.
    on_map: Optional[ExobiologySamplesOnMap] = None


class ExobiologyNothingOnBoard(_Model):
    """What the member says of one of their commanders."""

    # The commander's number in the game's journals (their FID).
    journal_fid: Fid
    # That nothing is on board any more; or that this was not so.
    nothing: bool


def my_samples_answer(read: my_samples.Read, there: on_map.OnMap | None = None) -> ExobiologyMySamples:
    """The answer, from what was read."""
    return ExobiologyMySamples(holdings=[_holding(one) for one in my_samples.views(read)],
                               plugin_heard_at=read.plugin_heard_at, plugin_sends=read.plugin_sends,
                               on_map=there and _on_map(read, there))


def _on_map(read: my_samples.Read, there: on_map.OnMap) -> ExobiologySamplesOnMap:
    return ExobiologySamplesOnMap(
        places={id64: ExobiologyMapPlace(x=one.at[0], y=one.at[1], z=one.at[2], name=one.name, star=one.star_class)
                for id64, one in there.places.items()},
        sold=[ExobiologySoldThere(journal_fid=read.fids[whose], systems=list(systems), systems_total=total)
              for whose, (systems, total) in there.sold.items() if total and whose in read.fids])


def _holding(view: my_samples.View) -> ExobiologyHolding:
    priced = [one for one in view.samples if one.value_cr is not None]
    return ExobiologyHolding(
        commander=view.commander, journal_fid=view.journal_fid, read_to=view.read_to,
        by_plugin=view.seen.by_plugin, seen_at=view.seen.at, said_empty_at=view.said_at,
        samples=[_sample(one) for one in view.samples[:my_samples.LISTED_MAX]],
        samples_total=len(view.samples), samples_cr=view.samples_cr, samples_since=view.samples_since,
        samples_with_bonus=sum(one.bonus == my_samples.BONUS_YES for one in priced),
        samples_bonus_unknown=sum(one.bonus == my_samples.BONUS_UNKNOWN for one in priced),
        samples_without_price=len(view.samples) - len(priced),
        unfinished=[_sample(one) for one in view.unfinished],
        scans=view.scans and ExobiologyUnsoldScans(
            systems=view.scans.systems, bodies=view.scans.bodies, mapped=view.scans.mapped,
            worth_cr=view.scans.worth_cr, complete=view.scans.complete),
        total_cr=view.total_cr,
        older=[ExobiologyOlder(
            commander=one.commander, why=one.why, hole_from=one.hole and one.hole.start,
            hole_to=one.hole and one.hole.end, at=one.at, sold=one.sold,
            samples=[_sample(sample) for sample in one.samples[:my_samples.LISTED_MAX]],
            samples_total=len(one.samples), bodies=one.bodies, worth_cr=one.worth_cr) for one in view.older],
        unseen=[ExobiologyUnseen(
            commander=one.commander, sold_at=one.sold_at, samples=one.samples,
            hole_from=one.hole and one.hole.start, hole_to=one.hole and one.hole.end) for one in view.unseen],
        elsewhere=[ExobiologyElsewhere(
            commander=one.commander, at=one.at, samples=one.samples, sold=one.sold, paid_cr=one.paid_cr,
            ship_lost=one.ship_lost) for one in view.elsewhere],
        last_death=view.last_death and ExobiologyDeath(at=view.last_death.at, ship_lost=view.last_death.ship_lost),
        taken=[ExobiologyTaken(
            commander=one.commander, journal_fid=one.journal_fid, at=one.death.at, ship_lost=one.death.ship_lost,
            samples=[ExobiologyLostSample(**_sample(sample).model_dump(), taken_again=again)
                     for sample, again in one.samples[:my_samples.LISTED_MAX]],
            samples_total=len(one.samples), taken_again=sum(again for _, again in one.samples),
            worth_cr=one.worth_cr, at_least=one.at_least, older=one.older) for one in view.taken],
        taken_not_known=[ExobiologyNotKnown(commander=one.commander, journal_fid=one.journal_fid, at=one.at)
                         for one in view.not_known],
        not_checked=view.not_checked,
        income=[ExobiologyIncome(month=month, samples_cr=samples, scans_cr=scans)
                for month, (samples, scans) in view.months.items()])


def _sample(one: my_samples.Unsold) -> ExobiologySample:
    return ExobiologySample(
        name=one.name, system_id64=one.sample.system_id64, system_name=one.system_name, body_name=one.body_name,
        scans=one.sample.scans, finished=one.sample.finished, scanned_at=one.sample.at, value_cr=one.value_cr,
        value_with_bonus_cr=None if one.value_cr is None else ranking.with_bonus(one.value_cr),
        bonus=one.bonus, worth_cr=one.worth_cr, commander=one.commander)


def _selling(places: to_sell.Places) -> ExobiologySellingPlaces:
    def station(one: to_sell.Station | None) -> ExobiologySellingStation | None:
        return one and ExobiologySellingStation(
            name=one.name, kind=one.kind,
            system=ExobiologyPlace(id64=str(one.system_id64), name=one.system_name),
            place=one.place and coords(one.place, one.system_id64),
            distance_ly=round(one.distance_ly, 1), distance_to_arrival_ls=one.distance_to_arrival_ls,
            largest_pad=one.largest_pad, seen_at=one.seen_at, run_by=one.run_by, run_by_seen_at=one.run_by_seen_at)
    def system(id64: int, name: str) -> ExobiologyPlace:
        return ExobiologyPlace(id64=str(id64), name=name)
    mine = places.carrier
    return ExobiologySellingPlaces(
        nearest=station(places.nearest), large_pad=station(places.large_pad), own=station(places.own),
        carrier=mine and ExobiologySellingCarrier(
            carrier_id=str(mine.carrier_id), callsign=mine.callsign, journal_fid=mine.journal_fid,
            system=system(mine.system_id64, mine.system_name),
            place=mine.place and coords(mine.place, mine.system_id64), distance_ly=round(mine.distance_ly, 1),
            seen_at=mine.seen_at, sold_at=mine.sold_at,
            jump=mine.jump and ExobiologyCarrierJump(
                system=system(mine.jump.system_id64, mine.jump.system_name), leaves_at=mine.jump.leaves_at)))


def where_to_sell_answer(seen: targets.LastSeen | None, found: to_sell.Nearest) -> ExobiologyWhereToSell:
    """The answer, from what was read."""
    return ExobiologyWhereToSell(
        last_seen=last_seen_answer(seen), samples=_selling(found.samples), scans=_selling(found.scans),
        looked_to_ly=None if found.looked_to_ly is None else round(found.looked_to_ly, 1))


@router.get("/where-to-sell", response_model=ExobiologyWhereToSell, operation_id="getExobiologyWhereToSell")
@limiter.limit(settings.rate_limit_search)
async def exobiology_where_to_sell(request: Request, response: Response,
                                   near: Optional[str] = Query(
                                       None, pattern=r"^[1-9][0-9]{0,18}$",
                                       description="Look from this system, and not from where they were last seen"),
                                   commander: Optional[Fid] = Query(
                                       None, description="Whose samples they are, by the Frontier ID: look from "
                                                         "where this one of the member's commanders was last seen"),
                                   pool: asyncpg.Pool = Depends(get_pool)) -> ExobiologyWhereToSell:
    """The nearest places to sell samples and scans, from where the member was
    last seen, or one of their commanders, or from a system: the last of a trip
    they are planning."""
    user = await _member(request)
    private = {"Cache-Control": "private, no-store"}
    response.headers.update(private)
    schema = await _galaxy(pool)
    started = time.monotonic()
    found = to_sell.Nearest()
    try:
        async with pool.acquire() as connection:
            seen = await targets.last_seen(connection, schema, user.account_id,
                                           await _whose(connection, user.account_id, commander))
            if near is None:
                here = seen and seen.at
            else:
                here = await _place(connection, schema, int(near)) if 0 < int(near) < 1 << 63 else None
            if here:
                own = await claims.claimed(connection, user.account_id)
                found = to_sell.with_carriers(
                    await to_sell.nearest(connection, schema, here, sorted(own or ())),
                    await own_carrier.nearest(connection, schema, user.account_id, here))
    except asyncpg.exceptions.QueryCanceledError as error:
        log.warning("exobiology: the search for a place to sell was ended")
        raise HTTPException(503, TOO_SLOW, headers={**private, "Retry-After": "30"}) from error
    log_slow("exobiology_where_to_sell", (time.monotonic() - started) * 1000)
    return where_to_sell_answer(seen, found)


@router.get("/my-samples", response_model=ExobiologyMySamples, operation_id="getExobiologyMySamples")
@limiter.limit(settings.rate_limit_search)
async def exobiology_my_samples(request: Request, response: Response,
                                on_map: bool = Query(
                                    False, description="Also where the samples are, and where sold ones were from: "
                                                       "for the Map page"),
                                pool: asyncpg.Pool = Depends(get_pool)) -> ExobiologyMySamples:
    """What the member carries and has not sold, and what they have sold."""
    user = await _member(request)
    response.headers.update(PRIVATE)
    return await _my_samples(pool, user.account_id, await _galaxy(pool) if on_map else None)


async def _my_samples(pool: asyncpg.Pool, account_id: uuid.UUID, galaxy: str | None = None) -> ExobiologyMySamples:
    """``galaxy``: where to look up the places for the map; none, where nobody asked for them."""
    started = time.monotonic()
    try:
        async with pool.acquire() as connection:
            found = await my_samples.read(connection, account_id, where_sold=galaxy is not None)
            there = await on_map.in_time(connection, galaxy, account_id, found) if galaxy else None
        result = await run_cpu_bound(my_samples_answer, found, there)
    except (asyncpg.exceptions.QueryCanceledError, TimeoutError, my_samples.TooManyLines, CpuWorkBusy) as error:
        log.warning("exobiology: a member's samples could not be read: %s", failures.where(error))
        raise HTTPException(503, NOT_READ, headers=PRIVATE) from error
    log_slow("exobiology_my_samples", (time.monotonic() - started) * 1000)
    return result


@router.post("/nothing-on-board", response_model=ExobiologyMySamples, operation_id="sayNothingOnBoard")
@limiter.limit(settings.rate_limit_search)
@changes.says(changes.SOLD)
async def exobiology_nothing_on_board(request: Request, response: Response, body: ExobiologyNothingOnBoard,
                                      pool: asyncpg.Pool = Depends(get_pool)) -> ExobiologyMySamples:
    """Say that one of the member's commanders has nothing on board any more, as
    of now, or take that back; and what the member carries then. Only of their
    own commanders, on their own account."""
    require_same_origin(request)
    user = await _member(request)
    response.headers.update(PRIVATE)
    async with pool.acquire() as connection:
        if not await member_marks.ready(connection):
            raise HTTPException(503, "This cannot be kept on this site yet.", headers=PRIVATE)
        mine = next((one["commander_id"] for one in await verified_commanders(connection, user.account_id)
                     if one["journal_fid"] == body.journal_fid), None)
        if mine is None:
            raise HTTPException(404, "That is not one of your commanders.", headers=PRIVATE)
        async with connection.transaction():
            await (my_samples.say_nothing if body.nothing else my_samples.take_back)(connection, user.account_id, mine)
    return await _my_samples(pool, user.account_id)
