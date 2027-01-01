"""The Exobiology page's data: where a valuable species is likely, near
wherever the pilot is.

``GET /api/v1/exobiology/targets``: the ranked list near a system, for one
species or for all the high-value ones, one entry for each system. Worked out when it is asked, within the limits in
``edfinder_api.exobiology.targets``.

``GET /api/v1/exobiology/on-the-way``: the same for the systems near the line
of a planned trip, best paid first, one piece of the way at a time
(``edfinder_api.exobiology.along``).

``GET /api/v1/exobiology/last-seen``: the newest system the member's own
journals or plugin put them in, up to when they are known to have been there, to
start the search from, and how far they jumped lately
(``edfinder_api.exobiology.jump_range``), and whether they are playing now and on
which PC (``edfinder_api.playing``). With more than one commander, the same of each.
A page that is open asks it every minute.

What the member carries, what they sold and where to sell it has a file of its own,
``routers/exobiology_samples.py``.

``GET /api/v1/exobiology/flown-past``: planets in the member's own journals
with life they never sampled (``edfinder_api.exobiology.flown_past``).

Signed-in members only. All but ``last-seen`` are limited as Find's searches are.
"""
from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import replace
from datetime import datetime, timezone
import time
from typing import Any, Literal, Optional
import uuid

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from edfinder_api import playing
from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter, log, settings
from edfinder_api.deps import get_pool, log_slow
from edfinder_api.exobiology import (
    all_life, along, cells, codex, codex_marks, flown_past, in_system, jump_range, my_samples, position, ranking, rules,
    targets, unsold_now)
from edfinder_api.haul import heard, keys
from edfinder_api.journal.commanders import verified_commanders
from edfinder_api.journal.flight_log import SOL_ID64
from edfinder_api.my_route import Fid, SystemNumber
from edfinder_api.trips_ahead import STOPS_MAX
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(prefix="/api/v1/exobiology", tags=["exobiology"])

NOT_READY = "The galaxy is not ready on this site yet."
NOT_READ = "Your journals could not be read right now. Please try again."
NO_CODEX = "Your codex could not be read right now. Please try again."
TOO_SLOW = "That search took too long. Try a smaller distance, or try again in a minute."
WAY_TOO_SLOW = "That took too long. Try again: a second time is often quicker."
NO_WAY = "ED-Finder does not know where two of these systems are, so there is no way to look along."
PAST_THE_END = "The way ends before that."
PRIVATE = {"Cache-Control": "private, no-store"}
NO_MARKS = codex_marks.Marks()
Marked = Callable[[Sequence[Mapping[str, Any]], targets.System, rules.Planet], "list[ExobiologyNew]"]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ExobiologySpecies(_Model):
    id: str
    name: str
    # What it pays, and what it pays with the first-time bonus.
    value_cr: int
    value_with_bonus_cr: int


class ExobiologyLookingFor(_Model):
    # One species, or "high-value": all of those in ``species``.
    id: str
    name: str
    species: list[ExobiologySpecies]


class ExobiologyPlace(_Model):
    # A system's number does not fit a JavaScript number, so it is text.
    id64: str
    name: str


class ExobiologyWalked(_Model):
    # Whether anyone has walked on the planet: first seen walked on, or last
    # seen free (right to within a week).
    state: Literal["yes", "no", "unknown"]
    seen_at: Optional[datetime] = None
    # Seen free, but someone has mapped it or logged life there since.
    visited_since: bool = False


class ExobiologyBonus(_Model):
    # The chance, from 0 to 1, that the first-time bonus is still there.
    chance: float
    basis: Literal["walked_on", "not_walked_on", "mapped", "genus_list", "signals", "recent_upload",
                   "nothing_recent"]
    # Of ``measured`` planets with the same sign, ``measured_walked`` had been
    # walked on. None where a record says it was walked on, or where there is only
    # ``walked_share``.
    measured_walked: Optional[int] = None
    measured: Optional[int] = None
    # How far away the nearest people live, where that is known.
    people_ly: Optional[float] = None
    # From 0 to 1, how many planets like it had been walked on, where that is an
    # estimate: by its weight, its signals of life, the age of its record and how
    # near people live, as far as each is known and counts for its kind.
    walked_share: Optional[float] = None


class ExobiologyStar(_Model):
    # "unknown": which star decides, or its class, cannot be told.
    # "blocked" only where the species was seen there all the same.
    state: Literal["fits", "unknown", "blocked"]
    star_class: Optional[str] = None


class ExobiologyNewColour(_Model):
    name: str
    hue: Optional[codex.Hue] = None


class ExobiologyNew(_Model):
    """What would be new in the member's own codex, in the region of the system."""

    # Whose, by their number in the game's journals; None for all of the
    # member's commanders together.
    commander: Optional[str] = None
    # The species, or only its colour.
    what: Literal["species", "colour"]
    # The one it probably has there; None where that cannot be told.
    colour: Optional[ExobiologyNewColour] = None


class ExobiologyFind(_Model):
    """One species on one planet."""

    species_id: str
    name: str
    genus: str
    value_cr: int
    value_with_bonus_cr: int
    sample_spacing_m: int
    # The kind of place it is tied to, where it is: the vents of a geological
    # site.
    grows_on: Optional[Literal["fumaroles"]] = None
    # From 0 to 1. None where how often it is there has not been measured.
    chance: Optional[float] = None
    # What says it may be there: it was logged there; a surface map lists its
    # genus; life signals were counted; the planet's gravity; or only that it
    # can grow on such a planet.
    basis: Literal["seen", "genus_list", "signals", "gravity", "not_counted"]
    # On how many planets of this kind players have logged it: only where its
    # chance has not been measured.
    sightings: Optional[int] = None
    # On how many mapped planets of this kind its chance was measured.
    measured_on: Optional[int] = None
    seen_at: Optional[datetime] = None
    # Whether it is in the planet's worth.
    counted: bool
    # When the member sampled it there, by the journals they uploaded.
    sampled_at: Optional[datetime] = None
    new_for_codex: list[ExobiologyNew] = []


class ExobiologyKind(_Model):
    """A kind of life that is in a planet's worth. A planet has one species of it at
    most, so where several could be it, one of them is."""

    genus: str
    # The likeliest first.
    species: list[str]
    # From 0 to 1, how likely one of them is there: 1 where it is known to be, or where
    # it has not been measured and is counted as if it were.
    chance: float
    # Where that holds whichever of them it is.
    new_for_codex: list[ExobiologyNew] = []


class ExobiologyAllLife(_Model):
    """What all the life on a planet pays, as the plugin says it: from and to, the same twice
    where it can be no other sum."""

    least_cr: int
    most_cr: int
    least_with_bonus_cr: int
    most_with_bonus_cr: int


class ExobiologyTarget(_Model):
    """A planet."""

    body_id: str
    body_name: str
    distance_to_arrival_ls: Optional[float] = None
    # "known": there, or with a measured chance; "possible": something can
    # grow there and it has life; "not_counted": nobody has counted its life.
    evidence: Literal["known", "possible", "not_counted"]
    # Those in its worth first.
    finds: list[ExobiologyFind]
    kinds: list[ExobiologyKind]
    # None where they have not been counted.
    biological_signals: Optional[int] = None
    geological_signals: Optional[int] = None
    # Where the first of ``finds`` goes by how many signals of life there are: from how many on it
    # is nearly sure to be there, and how likely it is with one fewer (None: that is no life).
    land_from_signals: Optional[int] = None
    chance_with_one_fewer: Optional[float] = None
    walked: ExobiologyWalked
    bonus: ExobiologyBonus
    # The pay to expect, all chances counted; or, where nothing is known to be
    # there, the pay if the best species that can grow there is.
    pay_cr: int
    # The pay if all that counts is there, the bonus's odds counted.
    pay_if_there_cr: int
    # All of its life, also what is not looked for, with none of the odds in it. None where
    # nobody has counted its life, or nothing is known of planets like it.
    all_life: Optional[ExobiologyAllLife] = None
    # Its part of the stop's minutes, by how likely it is that they land; and where only a map
    # can tell, what that takes as often as they then do not.
    minutes: float
    # What the flight to a planet this far from the star adds to the stop's
    # minutes: once for all its far planets, as often as something is there.
    # None where it is not far.
    far_minutes: Optional[float] = None
    gravity_g: float
    temperature_k: float
    atmosphere: str
    pressure_atm: Optional[float] = None
    # Only where a species asks for it.
    star: Optional[ExobiologyStar] = None
    # "old_record": from before 29 November 2022, when the old version of the
    # game still said that no planet with an atmosphere can be landed on.
    landing: Literal["yes", "old_record"]
    record_at: Optional[datetime] = None
    record_before_odyssey: bool
    # When the member had sampled everything that counts there: nothing is
    # left to do. None while something is.
    sampled_at: Optional[datetime] = None


class ExobiologyKindHere(_Model):
    """One kind of life on a planet."""

    # The species where it is known or nearly certain ("Stratum Tectonicas"), else its genus.
    name: str
    # A map or a sample told it. Otherwise nearly every planet like it had it.
    known: bool


class ExobiologySampledKind(_Model):
    """A species the member finished on a planet, and what became of the sample."""

    name: str
    # "on_board"; "sold"; "lost": they died with it unsold, so it is there to be sampled again;
    # "gone": it is off the board and no line says how (my_samples.Before).
    fate: Literal["on_board", "sold", "lost", "gone"]
    # Whose it is, by name and by the Frontier ID, for a member with more than one commander.
    commander: str | None = None
    journal_fid: str | None = None


class ExobiologyPlanetLife(_Model):
    """What lives on one planet of a system."""

    # The number the system's own page has for it.
    body_id: str
    body_name: str
    # None where nobody has counted its life.
    biological_signals: Optional[int] = None
    # The best paid first. Without those that are only possible.
    kinds: list[ExobiologyKindHere]
    all_life: Optional[ExobiologyAllLife] = None
    walked: ExobiologyWalked
    bonus: ExobiologyBonus
    # The same planet as the target list has it, where a well paid species may be there.
    target: Optional[ExobiologyTarget] = None
    # How many kinds the member has sampled there, and whether that is all of them.
    sampled: int
    done: bool
    # Each of those, and what became of it, with what a death took beside them; empty where that
    # could not be worked out in a moment.
    sampled_kinds: list[ExobiologySampledKind] = Field(default_factory=list)


class ExobiologySystemLife(_Model):
    system: ExobiologyPlace
    # People live in it, or there is a station or a building site: no first-time bonus is counted.
    lived_in: bool
    # Of those: nobody lives there yet. Whether the bonus still pays there is not known.
    nobody_lives_yet: bool = False
    # Those with thin air that can be landed on, the nearest to the star first; not those that
    # were found to have no life.
    planets: list[ExobiologyPlanetLife]


class ExobiologyCoords(_Model):
    x: float
    y: float
    z: float


def coords(at: Sequence[float], id64: int) -> ExobiologyCoords | None:
    """A place that is not known is kept in the galaxy as Sol's."""
    return ExobiologyCoords(x=at[0], y=at[1], z=at[2]) if any(at) or id64 == SOL_ID64 else None


class ExobiologyStop(_Model):
    """A system, and the targets in it as one trip."""

    rank: int
    system: ExobiologyPlace
    # The class of the star they arrive at. None where it is not on record.
    main_star: Optional[str] = None
    distance_ly: float
    # The fewest, in a straight line.
    jumps: int
    planets_known: int
    # That of its best target. Only targets as sure as that are in the worth.
    evidence: Literal["known", "possible", "not_counted"]
    # Estimates, for the trip as a whole.
    pay_cr: int
    # If all that counts is there, on every planet.
    pay_if_there_cr: int
    minutes: float
    # What it takes longer where none of it is there: in ``minutes`` as often as
    # that happens.
    minutes_if_nothing: float
    cr_per_hour: int
    targets: list[ExobiologyTarget]


class ExobiologyTargets(_Model):
    looking_for: ExobiologyLookingFor
    start: ExobiologyPlace
    radius_ly: int
    jump_range_ly: float
    systems_looked_at: int
    # Everything out to here was looked at; less than the radius where a
    # limit was reached.
    searched_ly: float
    # Whether the site keeps a record of who has walked where.
    walks_recorded: bool
    # The list is only of what would be new in the member's codex, as was asked.
    only_new: bool = False
    # On how many planets of all that were found something would be: of all the
    # member's commanders together, or of the one that was named. None where their
    # codex was not read.
    new_for_codex: Optional[int] = None
    # How many targets and systems there are, less what the member has sampled;
    # the list holds the best, and then those they have sampled.
    total: int
    total_stops: int
    stops: list[ExobiologyStop]
    # Where the start and each stop is, by the system's number: for the map,
    # and for the order to fly them in.
    places: dict[str, ExobiologyCoords]


class ExobiologyOnTheWay(_Model):
    """What is worth a stop on one piece of a trip."""

    # The whole way in a straight line from stop to stop, and the piece of it
    # that was looked at.
    way_ly: float
    from_ly: float
    to_ly: float
    # False where there is so much in one place that some was left out.
    complete: bool
    systems_looked_at: int
    # Whether the site keeps a record of who has walked where.
    walks_recorded: bool
    # How many planets and systems there are, less what the member has sampled;
    # the list holds the best paid.
    total: int
    total_stops: int
    # The distance of each is that from the line. It has no jumps, and its
    # minutes are those spent there.
    stops: list[ExobiologyStop]
    # Where each stop is, by the system's number.
    places: dict[str, ExobiologyCoords]
    # The planets the member flew past and never sampled, by their number, and
    # when their own journals last show each.
    passed_at: dict[str, datetime]


class ExobiologyLongestJump(_Model):
    """The longest of the member's last jumps, less those a star helped along."""

    ly: float
    at: datetime


class ExobiologyLastSeen(_Model):
    # None where nothing the member has sent says where they are.
    system: Optional[ExobiologyPlace] = None
    # Up to when they are known to have been there: not only the jump, but the last
    # scan, sample or landing too.
    seen_at: Optional[datetime] = None
    # The plugin, for a member who has it say which system they are in; an
    # uploaded journal; or a construction site the plugin saw them docked at.
    source: Optional[Literal["plugin", "journal", "construction_site"]] = None
    # None where the member's journals have no jump that says how far they go.
    longest_jump: Optional[ExobiologyLongestJump] = None


class ExobiologyPlays(_Model):
    """Whether a commander is in the game (edfinder_api/playing.py)."""

    now: bool
    # Since when they play, or do not.
    since: datetime
    # The PC they play on, by the name of its plugin key.
    pc: Optional[str] = None


class ExobiologyLastSeenThere(ExobiologyLastSeen):
    # Where the system is; none where neither the galaxy data nor the member's own jump says it.
    place: Optional[ExobiologyCoords] = None
    # None while it is not known: the site has only just started.
    plays: Optional[ExobiologyPlays] = None
    # When they last mapped, sampled or found all of a system, if that was in the
    # last twelve hours: a page is then about that, and not about hauling.
    explored_at: Optional[datetime] = None
    # Only where no system of theirs can be named: when the plugin last said one. The
    # box for it was ticked then, on the PC that said it, and the system is one that
    # nobody has reported and no line of their own names. None where it has said none.
    told_at: Optional[datetime] = None


class ExobiologyCommanderSeen(ExobiologyLastSeenThere):
    """Where one of the member's commanders was last seen, and how far that one
    jumped lately."""

    commander: str
    # Their Frontier ID, as the choice of a commander is kept by.
    journal_fid: str


class ExobiologyWhereSeen(ExobiologyLastSeenThere):
    # For a member with more than one: each of them, the one seen last first.
    # What stands beside this list is of whoever was seen last.
    commanders: list[ExobiologyCommanderSeen] = []


class ExobiologyPassed(_Model):
    """A planet the member counted life on and never sampled."""

    system: ExobiologyPlace
    # From where they were last seen. None where that is not known.
    distance_ly: Optional[float] = None
    # Where it is, for the map, and the class of the star they arrive at (None: not on record).
    place: Optional[ExobiologyCoords] = None
    main_star: Optional[str] = None
    # When their journals last show it.
    passed_at: datetime
    target: ExobiologyTarget


class ExobiologyFlownPast(_Model):
    # The newest line of the member's journals. None where there are none.
    read_to: Optional[datetime] = None
    # Where the distances are from.
    last_seen: ExobiologyLastSeen
    # Planets with life in their journals and no sample of theirs, whatever
    # may live there.
    with_life: int
    # Of those, the ones where a high-value species may be; and how many of
    # them are near where the member was last seen, None where that is not known.
    total: int
    within_100_ly: Optional[int] = None
    within_1000_ly: Optional[int] = None
    # The best paid of them and the nearest, the best paid first: by either
    # order the first ``listed`` are the first of them all.
    planets: list[ExobiologyPassed]
    listed: int
    # False where there are more in the journals than were looked at.
    complete: bool


def answer(choice: rules.Choice, start: ExobiologyPlace, radius_ly: int, jump_range_ly: float,
           found: targets.Found, now: datetime, marks: codex_marks.Marks = NO_MARKS,
           only_new: bool = False, whose: str | None = None) -> ExobiologyTargets:
    """The answer, from what was read. ``only_new``: of all that was found, before the
    list is cut to the best, only what would be new in the member's codex; in that of
    ``whose`` commander, or of all of them together."""
    stops, marked = targets.ranked(choice.species, found, jump_range_ly, now), _marked(marks, found)
    if len(marks.commanders) < 2:
        whose = None

    def new(one: targets.Target, system: targets.System) -> bool:
        return one.sampled_at is None and any(
            mark.commander == whose for kind in one.kinds for mark in marked(kind.species, system, one.planet))
    fresh = {stop.system.id64: [one for one in stop.targets if new(one, stop.system)] for stop in stops}
    if only_new:
        stops = targets.in_order([targets.with_only(stop, fresh[stop.system.id64]) for stop in stops
                                  if fresh[stop.system.id64]])
    kept = targets.listed(stops)
    return ExobiologyTargets(
        looking_for=ExobiologyLookingFor(id=choice.id, name=choice.name, species=[
            ExobiologySpecies(id=one["id"], name=one["name"], value_cr=one["value_cr"],
                              value_with_bonus_cr=ranking.with_bonus(one["value_cr"]))
            for one in filter(cells.looked_for, choice.species)]),
        start=start, radius_ly=radius_ly, jump_range_ly=jump_range_ly,
        systems_looked_at=found.systems_looked_at, searched_ly=round(found.searched_ly, 1),
        walks_recorded=found.walks_recorded, only_new=only_new,
        new_for_codex=sum(map(len, fresh.values())) if marks.commanders else None,
        total=sum(target.sampled_at is None for one in stops for target in one.targets),
        total_stops=sum(not one.sampled for one in stops),
        stops=[_stop(place, one, marked, found) for place, one in enumerate(kept, start=1)],
        places={id64: ExobiologyCoords(x=x, y=y, z=z) for id64, (x, y, z) in (
            (start.id64, found.centre), *((str(one.system.id64), one.system.at) for one in kept))})


def on_the_way_answer(read: along.Along, now: datetime, marks: codex_marks.Marks = NO_MARKS) -> ExobiologyOnTheWay:
    """The answer, from what was read."""
    stops = targets.best_paid(flown_past.SPECIES, read.found, now)
    kept, marked = targets.listed(stops), _marked(marks, read.found)
    planets = {target.planet.body_pk for one in kept for target in one.targets}
    return ExobiologyOnTheWay(
        way_ly=read.piece.way_ly, from_ly=read.piece.from_ly, to_ly=read.to_ly, complete=read.complete,
        systems_looked_at=read.found.systems_looked_at, walks_recorded=read.found.walks_recorded,
        total=sum(target.sampled_at is None for one in stops for target in one.targets), total_stops=len(stops),
        stops=[_stop(place, one, marked, read.found) for place, one in enumerate(kept, start=1)],
        places={str(one.system.id64): ExobiologyCoords(x=one.system.at[0], y=one.system.at[1], z=one.system.at[2])
                for one in kept},
        passed_at={str(body): when for body, when in read.passed_at.items() if body in planets})


def _stop(rank: int, one: targets.Stop, marked: Marked, found: targets.Found) -> ExobiologyStop:
    return ExobiologyStop(
        rank=rank, system=ExobiologyPlace(id64=str(one.system.id64), name=one.system.name),
        main_star=found.main_star(one.system.id64),
        distance_ly=round(one.system.distance_ly, 1), jumps=one.jumps, planets_known=one.planets_known,
        evidence=one.evidence, pay_cr=round(one.pay_cr), pay_if_there_cr=round(one.pay_if_there_cr),
        minutes=round(one.minutes, 1), minutes_if_nothing=round(ranking.minutes_if_nothing(one.planets_known), 2),
        cr_per_hour=round(one.cr_per_hour), targets=[_target(target, one.system, marked) for target in one.targets])


def _marked(marks: codex_marks.Marks, found: targets.Found | None) -> Marked:
    """What is new of these species on a planet, as the page gets it."""
    around = found.neighbours if found else {}

    def new(species: Sequence[Mapping[str, Any]], system: targets.System, planet: rules.Planet) -> list[ExobiologyNew]:
        return [ExobiologyNew(commander=one.commander, what=one.what, colour=one.colour and ExobiologyNewColour(
            name=one.colour["name"], hue=one.colour["hue"])) for one in marks.of(
                species, system, planet, around.get(system.id64, {}))]
    return new


def _walked(one: ranking.Walked) -> ExobiologyWalked:
    return ExobiologyWalked(state=one.state, seen_at=one.seen_at, visited_since=one.visited_since)


def _bonus(one: ranking.Bonus) -> ExobiologyBonus:
    return ExobiologyBonus(chance=round(one.chance, 3), basis=one.basis, measured_walked=one.walked, measured=one.of,
                           people_ly=None if one.people_ly is None else round(one.people_ly, 1),
                           walked_share=None if one.walked_share is None else round(one.walked_share, 3))


def _all_life(one: all_life.AllLife | None) -> ExobiologyAllLife | None:
    return one and ExobiologyAllLife(least_cr=one.least_cr, most_cr=one.most_cr,
                                     least_with_bonus_cr=one.with_bonus.least_cr,
                                     most_with_bonus_cr=one.with_bonus.most_cr)


def _target(one: targets.Target, system: targets.System, marked: Marked) -> ExobiologyTarget:
    planet, first = one.planet, one.finds[0].likely
    land_from, one_fewer = rules.signals_to_land(one.finds[0].species, planet) or (None, None)
    star = next((find.likely.star for find in one.finds if find.likely.star is not None), None)
    return ExobiologyTarget(
        body_id=str(planet.body_pk), body_name=planet.name,
        distance_to_arrival_ls=planet.distance_from_arrival_ls, evidence=one.evidence,
        finds=[ExobiologyFind(
            species_id=find.species["id"], name=find.species["name"], genus=find.species["genus"],
            value_cr=find.species["value_cr"], value_with_bonus_cr=ranking.with_bonus(find.species["value_cr"]),
            sample_spacing_m=find.species["sample_spacing_m"], grows_on=find.species.get("grows_on"),
            chance=find.likely.chance, basis=find.likely.basis, sightings=find.likely.sightings,
            measured_on=find.likely.measured_on,
            seen_at=find.likely.seen_at, counted=find.counted, sampled_at=find.sampled_at,
            new_for_codex=marked([find.species], system, planet)) for find in one.finds],
        kinds=[ExobiologyKind(genus=kind.genus, species=[species["name"] for species in kind.species],
                              chance=round(kind.chance, 4),
                              new_for_codex=marked(kind.species, system, planet)) for kind in one.kinds],
        biological_signals=first.biological_signals, geological_signals=planet.geological_signals,
        land_from_signals=land_from, chance_with_one_fewer=one_fewer,
        walked=_walked(one.walked), bonus=_bonus(one.bonus),
        pay_cr=round(one.pay_cr), pay_if_there_cr=round(one.pay_if_there_cr), all_life=_all_life(one.all_life),
        minutes=round(one.landing_minutes, 2), far_minutes=ranking.FAR_MINUTES if one.far else None,
        gravity_g=planet.gravity_g, temperature_k=planet.temperature_k,
        atmosphere=planet.atmosphere, pressure_atm=one.pressure_atm,
        star=star and ExobiologyStar(state=star.state, star_class=star.star_class),
        landing=first.landing, record_at=planet.updated_at,
        record_before_odyssey=planet.updated_at is not None and planet.updated_at < rules.ODYSSEY,
        sampled_at=one.sampled_at)


async def _whose(connection: asyncpg.Connection, account_id: uuid.UUID, fid: str | None) -> targets.Whose | None:
    """The one of the member's commanders with this Frontier ID. One who is not
    theirs, or no longer, is as if nobody had been named."""
    return next((targets.Whose(one["commander_id"], one["journal_fid"])
                 for one in await verified_commanders(connection, account_id)
                 if one["journal_fid"] == fid), None) if fid else None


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
    species: str = Query(rules.HIGH_VALUE, max_length=60),
    only_new: bool = Query(False, description="Only planets with something that is not in the member's codex yet "
                                              "in that region: chosen before the list is cut to the best."),
    commander: Optional[Fid] = Query(None, description="Whose codex that goes by, by the Frontier ID; all of "
                                                       "the member's commanders together without one."),
    pool: asyncpg.Pool = Depends(get_pool),
) -> ExobiologyTargets:
    user = await _member(request)
    chosen = rules.CHOICES.get(species)
    if chosen is None:
        raise HTTPException(422, f"Unknown species. Valid values: {list(rules.CHOICES)}")
    id64 = int(system)
    if id64 > targets.BIGGEST_ID:
        raise HTTPException(422, "system is not a system's number.")
    started = time.monotonic()
    schema = await _galaxy(pool)
    try:
        async with pool.acquire() as connection:
            start = await targets.start_system(connection, schema, id64, user.account_id)
            if start is None:
                raise HTTPException(404, "ED-Finder does not have that system.")
            # A system is left behind by the commander who sampled there: the one it is asked for, where one is named.
            whose = await _whose(connection, user.account_id, commander)
            found = await targets.read(connection, schema, chosen.species,
                                       (start["x_ly"], start["y_ly"], start["z_ly"]), radius_ly, user.account_id,
                                       targets.Asked(whose=[whose.commander_id] if whose else None))
            marks = await codex_marks.read(connection, schema, user.account_id, chosen.species, found)
    except asyncpg.exceptions.QueryCanceledError as error:
        log.warning("exobiology: a search of %s ly was ended after %s ms", radius_ly, targets.STATEMENT_TIMEOUT_MS)
        raise HTTPException(503, TOO_SLOW, headers={"Retry-After": "30"}) from error
    if only_new and found.planets and not marks.commanders:
        raise HTTPException(503, NO_CODEX, headers={"Retry-After": "30"})
    result = answer(chosen, ExobiologyPlace(id64=str(start["id64"]), name=start["name"]),
                    radius_ly, jump_range_ly, found, datetime.now(timezone.utc), marks, only_new, commander)
    log_slow("exobiology_targets", (time.monotonic() - started) * 1000)
    return result


def _sampled_kinds(before: Sequence[my_samples.Before], names: Mapping[uuid.UUID, Mapping[str, Any]]) -> list[ExobiologySampledKind]:
    def whose(one: my_samples.Before) -> Mapping[str, Any]:
        return names.get(one.commander_id, {}) if one.commander_id else {}
    return [ExobiologySampledKind(
        name=str(my_samples.PRICES.get(one.sample.species, {}).get("name") or one.sample.called or one.sample.species)[:120],
        fate=one.fate,  # type: ignore[arg-type]
        commander=whose(one).get("commander_name"), journal_fid=whose(one).get("journal_fid")) for one in before]


def system_answer(start: ExobiologyPlace, found: targets.Found, population: int | None, now: datetime,
                  marks: codex_marks.Marks = NO_MARKS,
                  before: Mapping[str, Sequence[my_samples.Before]] | None = None,
                  commanders: Sequence[Mapping[str, Any]] = ()) -> ExobiologySystemLife:
    """The answer, from what was read. ``before``: what the member sampled there, by the game's number
    of the planet (``unsold_now.before_in``). ``commanders``: the member's; with one, nobody is named."""
    names = {one["commander_id"]: one for one in commanders} if len(commanders) > 1 else {}
    marked = _marked(marks, found)
    return ExobiologySystemLife(system=start, lived_in=population is not None, nobody_lives_yet=population == 0,
                                planets=[ExobiologyPlanetLife(
        body_id=str(one.planet.body_pk), body_name=one.planet.name, biological_signals=one.signals,
        kinds=[ExobiologyKindHere(name=kind.name, known=kind.known) for kind in one.kinds], all_life=_all_life(one.all_life),
        walked=_walked(one.walked), bonus=_bonus(one.bonus),
        target=one.target and _target(one.target, found.systems[one.planet.system_id64], marked),
        sampled=len(one.sampled), done=one.done,
        sampled_kinds=_sampled_kinds((before or {}).get(str(one.planet.frontier_body_id), ()), names))
        for one in in_system.planets(found, now)])


@router.get("/system/{system}", response_model=ExobiologySystemLife, operation_id="getExobiologySystem")
@limiter.limit(settings.rate_limit_search)
async def exobiology_system(request: Request, response: Response,
                            system: str = Path(pattern=r"^[0-9]{1,19}$", description="The system, by its id64."),
                            pool: asyncpg.Pool = Depends(get_pool)) -> ExobiologySystemLife:
    """What lives in one system, planet by planet."""
    user = await _member(request)
    response.headers.update(PRIVATE)
    id64 = int(system)
    if id64 > targets.BIGGEST_ID:
        raise HTTPException(422, "system is not a system's number.")
    schema = await _galaxy(pool)
    started = time.monotonic()
    try:
        async with pool.acquire() as connection:
            start = await targets.start_system(connection, schema, id64)
            if start is None:
                raise HTTPException(404, "ED-Finder does not have that system.", headers=PRIVATE)
            found, population = await in_system.read(connection, schema, user.account_id, start)
            marks = await codex_marks.read(connection, schema, user.account_id, in_system.SPECIES, found)
            # Only where they have sampled on one of these planets, and then mostly from memory.
            commanders = await verified_commanders(connection, user.account_id) if found.sampled or found.lost else []
            before = await unsold_now.before_in(
                connection, user.account_id, [one["commander_id"] for one in commanders], id64) if commanders else {}
    except asyncpg.exceptions.QueryCanceledError as error:
        log.warning("exobiology: the life of a system could not be read in time")
        raise HTTPException(503, WAY_TOO_SLOW, headers=PRIVATE) from error
    result = system_answer(ExobiologyPlace(id64=str(start["id64"]), name=start["name"]), found, population,
                           datetime.now(timezone.utc), marks, before, commanders)
    log_slow("exobiology_system", (time.monotonic() - started) * 1000)
    return result


async def _places(connection: asyncpg.Connection, schema: str, systems: list[int]) -> dict[int, along.Place]:
    """Where these systems are. A place that is not known is kept as Sol's."""
    return {id64: where for id64, where in (await targets.places(connection, schema, systems)).items()
            if any(where) or id64 == SOL_ID64}


async def _place(connection: asyncpg.Connection, schema: str, id64: int) -> along.Place | None:
    return (await _places(connection, schema, [id64])).get(id64)


@router.get("/on-the-way", response_model=ExobiologyOnTheWay, operation_id="getExobiologyOnTheWay")
@limiter.limit(settings.rate_limit_search)
async def exobiology_on_the_way(
    request: Request, response: Response,
    way: list[SystemNumber] = Query(min_length=2, max_length=STOPS_MAX + 1,
                                    description="The systems of the trip, in order, by their id64s."),
    from_ly: float = Query(0, ge=0, allow_inf_nan=False,
                           description="How far along the way to begin: where the last answer ended."),
    pool: asyncpg.Pool = Depends(get_pool),
) -> ExobiologyOnTheWay:
    """What is worth a stop near the next piece of a trip."""
    user = await _member(request)
    private = {"Cache-Control": "private, no-store"}
    response.headers.update(private)
    systems = [int(one) for one in way if int(one) <= targets.BIGGEST_ID]
    schema = await _galaxy(pool)
    started = time.monotonic()
    try:
        async with pool.acquire() as connection:
            where = await _places(connection, schema, systems)
            if systems and systems[0] not in where:
                # Where they are now may be a system that nobody has reported yet.
                own = await targets.start_system(connection, schema, systems[0], user.account_id)
                if own is not None and (at := targets.placed(own)) is not None:
                    where[systems[0]] = at
            places = [where[one] for one in systems if one in where]
            if len(set(places)) < 2:
                raise HTTPException(422, NO_WAY)
            asked = along.piece(places, from_ly)
            if not asked.legs:
                raise HTTPException(422, PAST_THE_END)
            read = await along.read(connection, schema, flown_past.SPECIES, asked, user.account_id)
            marks = await codex_marks.read(connection, schema, user.account_id, flown_past.SPECIES, read.found)
    except asyncpg.exceptions.QueryCanceledError as error:
        log.warning("exobiology: a search along a trip was ended after %s ms", targets.STATEMENT_TIMEOUT_MS)
        raise HTTPException(503, WAY_TOO_SLOW, headers={**private, "Retry-After": "30"}) from error
    result = on_the_way_answer(read, datetime.now(timezone.utc), marks)
    log_slow("exobiology_on_the_way", (time.monotonic() - started) * 1000)
    return result


@router.get("/last-seen", response_model=ExobiologyWhereSeen, operation_id="getExobiologyLastSeen")
async def exobiology_last_seen(request: Request, response: Response,
                               pool: asyncpg.Pool = Depends(get_pool)) -> ExobiologyWhereSeen:
    """The newest system the member's own journals or plugin put them in, and
    the same of each of their commanders where they have more than one."""
    user = await _member(request)
    response.headers.update({"Cache-Control": "private, no-store"})
    schema = await _galaxy(pool)
    async with pool.acquire() as connection:
        theirs = await verified_commanders(connection, user.account_id)
        lines = await heard.newest(connection, user.account_id)
        newest = await targets.last_seen(connection, schema, user.account_id)
        plays = await _who_plays(connection, user.account_id, [one["journal_fid"] for one in theirs])
        if len(theirs) < 2:
            mine = theirs[0]["journal_fid"] if theirs else ""
            newest = _still(newest, lines, mine)
            whose = targets.Whose(theirs[0]["commander_id"], mine) if theirs else None
            return ExobiologyWhereSeen(
                **await _there(connection, user.account_id, newest), plays=plays.get(mine),
                explored_at=await targets.explored(connection, user.account_id, whose) if whose else None)
        found = []
        for one in theirs:
            whose = targets.Whose(one["commander_id"], one["journal_fid"])
            seen = _still(await targets.last_seen(connection, schema, user.account_id, whose), lines, whose.journal_fid)
            found.append((seen, ExobiologyCommanderSeen(
                commander=one["commander_name"], journal_fid=whose.journal_fid, plays=plays[whose.journal_fid],
                explored_at=await targets.explored(connection, user.account_id, whose),
                **await _there(connection, user.account_id, seen, whose))))
        found.sort(key=lambda one: one[0].seen_at.timestamp() if one[0] else 0, reverse=True)
        # Whoever was seen last: the jump beside it is theirs too. Where it is not
        # said which of them it was, that of the one who jumped last.
        last = next((each for seen, each in found if newest and seen and seen.seen_at >= newest.seen_at), None)
        there = dict(last) if last else await _there(connection, user.account_id, newest)
    return ExobiologyWhereSeen(
        **{name: there.get(name) for name in ExobiologyLastSeenThere.model_fields},
        commanders=[each for _, each in found])


async def _who_plays(connection: asyncpg.Connection, account_id: uuid.UUID, fids: list[str],
                     ) -> dict[str, ExobiologyPlays | None]:
    known = {fid: playing.of(account_id, fid) for fid in fids}
    names = {one["plugin_key_id"]: one["label"] for one in await keys.list_keys(connection, account_id)} if any(
        one is not None and one.pc for one in known.values()) else {}
    return {fid: one and ExobiologyPlays(now=one.now, since=one.since, pc=names.get(one.pc)) for fid, one in known.items()}


def _still(seen: targets.LastSeen | None, lines: list[heard.Newest], journal_fid: str) -> targets.LastSeen | None:
    """The same place, with the last that was heard of them there."""
    until = heard.still_there(lines, journal_fid, seen.seen_at, seen.source == "plugin") if seen else None
    return replace(seen, seen_at=until) if seen and until else seen


async def _there(connection: asyncpg.Connection, account_id: uuid.UUID, seen: targets.LastSeen | None,
                 whose: targets.Whose | None = None) -> dict:
    """What ``ExobiologyLastSeenThere`` says: the system, where it is, and the
    longest jump lately."""
    jump = await _longest_jump(connection, account_id, whose and whose.commander_id)
    where = seen and seen.at
    return {**dict(last_seen_answer(seen, jump)),
            "place": where and ExobiologyCoords(x=where[0], y=where[1], z=where[2]),
            "told_at": None if seen else await position.told(connection, account_id, whose and whose.journal_fid)}


def last_seen_answer(seen: targets.LastSeen | None,
                     jump: jump_range.LongestJump | None = None) -> ExobiologyLastSeen:
    longest = jump and ExobiologyLongestJump(ly=jump.ly, at=jump.at)
    if seen is None:
        return ExobiologyLastSeen(longest_jump=longest)
    return ExobiologyLastSeen(system=ExobiologyPlace(id64=str(seen.id64), name=seen.name),
                              seen_at=seen.seen_at, source=seen.source, longest_jump=longest)


async def _longest_jump(connection: asyncpg.Connection, account_id: uuid.UUID,
                        commander_id: uuid.UUID | None = None) -> jump_range.LongestJump | None:
    """None too where it could not be read in time: the member types it."""
    try:
        async with connection.transaction(readonly=True):
            await connection.execute("SELECT set_config('statement_timeout', $1, true)",
                                     str(targets.STATEMENT_TIMEOUT_MS))
            return await jump_range.read(connection, account_id, commander_id)
    except asyncpg.exceptions.QueryCanceledError:
        return None


def flown_past_answer(seen: targets.LastSeen | None, read: flown_past.FlownPast, now: datetime,
                      marks: codex_marks.Marks = NO_MARKS) -> ExobiologyFlownPast:
    """The answer, from what was read."""
    best, marked = flown_past.best_first(read, now), _marked(marks, read.found)
    near = [sum(flown_past.distance(one, read) <= reach for one in best) if seen else None
            for reach in flown_past.NEAR_LY]
    return ExobiologyFlownPast(
        read_to=read.read_to, last_seen=last_seen_answer(seen), with_life=read.with_life, total=len(best),
        within_100_ly=near[0], within_1000_ly=near[1],
        planets=[_passed(one, seen, read, marked) for one in flown_past.either_order(best, read)],
        listed=flown_past.LISTED_MAX, complete=read.complete)


def _passed(one: targets.Target, seen: targets.LastSeen | None, read: flown_past.FlownPast,
            marked: Marked) -> ExobiologyPassed:
    system = read.found.systems[one.planet.system_id64]
    return ExobiologyPassed(
        system=ExobiologyPlace(id64=str(system.id64), name=system.name),
        distance_ly=round(system.distance_ly, 1) if seen else None, place=coords(system.at, system.id64),
        main_star=read.found.main_star(system.id64), passed_at=read.seen_at[(system.id64, one.planet.frontier_body_id)], target=_target(one, system, marked))


@router.get("/flown-past", response_model=ExobiologyFlownPast, operation_id="getExobiologyFlownPast")
@limiter.limit(settings.rate_limit_search)
async def exobiology_flown_past(request: Request, response: Response,
                                commander: Optional[Fid] = Query(
                                    None, description="How far they are is from where this one of the member's "
                                                      "commanders was last seen, by the Frontier ID"),
                                pool: asyncpg.Pool = Depends(get_pool)) -> ExobiologyFlownPast:
    """Planets with life in the member's own journals that they never sampled,
    whichever of their commanders flew past."""
    user = await _member(request)
    private = {"Cache-Control": "private, no-store"}
    response.headers.update(private)
    schema = await _galaxy(pool)
    started = time.monotonic()
    try:
        async with pool.acquire() as connection:
            seen = await targets.last_seen(connection, schema, user.account_id,
                                           await _whose(connection, user.account_id, commander))
            here = seen and seen.at
            found = await flown_past.read(connection, schema, user.account_id, here)
            marks = await codex_marks.read(connection, schema, user.account_id, flown_past.SPECIES, found.found)
    except asyncpg.exceptions.QueryCanceledError as error:
        log.warning("exobiology: a member's own planets could not be read in time")
        raise HTTPException(503, NOT_READ, headers=private) from error
    result = flown_past_answer(seen, found, datetime.now(timezone.utc), marks)
    log_slow("exobiology_flown_past", (time.monotonic() - started) * 1000)
    return result
