"""What stands in a member's colony, build by build: for Plan's "Start from
what stands here" ("Plan" on the page asks for what nobody knows).

Four places know a part of it, and this puts them side by side for one system:

* **the member's own building sites** (haul/builds.py): the name, finished or
  still being built, and the game's own list of goods, which most kinds of
  build have to themselves. They are the only ones that know an installation:
  it has no market and nobody can dock at it;
* **the nightly galaxy file and the live feed** (ports_seen.py): every port and
  settlement, whoever built it, with its type, its economies and, on the
  ground, its planet;
* **players coming near one on the ground** (``v3_observe.station_seen``, by
  ``station_seen_system_idx``): the game names the planet then, of a building
  site too, by its market number. That is known, not likely, unless the
  member's own journals say another planet: then neither is taken;
* **how far each is from the star** (``PLACES_SQL``, ``DISTANCES_SQL``) and
  **the member's own uploaded journals**, which say or narrow down the body of
  the others (which_body.py). Of a build in orbit that was seen at a known
  time, the likely bodies are those that were that far from the star then,
  worked out from their orbits (``by_the_orbits``; the sum is orbits.py, which
  the system map uses too). Each time it was seen has to fit, so a station
  seen on two days is seldom left with more than one.

A site and the port it became are one build: by the market number where the
port kept it (on the ground it does), or by the name, when only one site and
one port have it (standing.py says why). Nothing is guessed here: a body the
others only leave as the likely one is said to be that. Where nobody
says the body or the type, the answer is empty and the page asks. So it is with
a finished colonisation ship the game gave no name: which port it became cannot
be known, both are listed, and the page asks.

**The order** is the day each was finished, as far as that is known. The game
hands out market numbers counting up, so a port with no day goes before the
first dated one with a higher number. What is still being built comes last.

Only a system the member has claimed, or, while no claim of theirs is known,
one they have a site in; anybody else's is not theirs to plan. Each question is
for one system, by its index, with a limit. All SQL is parameterised; the
galaxy schema's name is checked by v3_schema.current_generation_schema.
"""
from __future__ import annotations

import asyncio
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Optional
import uuid

from edfinder_api import ports_seen
from edfinder_api.haul import builds, claims, removed, which_body
from edfinder_api.haul.standing import plain
from edfinder_api.haul.which_body import GROUND, ORBIT, place_of
from edfinder_api.orbits import Orbits

# The page opens without the journals' word rather than wait longer for it.
JOURNALS_SECONDS = 3.0

PLACES_SQL = """
SELECT station.market_id, station.distance_from_arrival_ls AS ls, body.name AS body,
       station.source_updated_at AS at
  FROM {schema}.stations station
  LEFT JOIN {schema}.station_placement placement USING (station_pk, system_id64)
  LEFT JOIN {schema}.bodies body ON body.body_pk = placement.body_pk
 WHERE station.system_id64 = $1 AND NOT station.is_fleet_carrier AND station.lifecycle_state = 'ACTIVE'
   AND station.market_id IS NOT NULL
 ORDER BY station.station_pk
 LIMIT {limit}
"""

# The newest rows of the system. Of each station the newest distance, and the
# least and the most it was: its body moves. And the newest ``MOMENTS`` of them
# each with its time: where every body was at those times can be worked out.
MOMENTS = 12
DISTANCES_SQL = f"""
SELECT market_id, (array_agg(distance_ls ORDER BY source_record_ts DESC, sighting_id DESC))[1] AS ls,
       min(distance_ls) AS least, max(distance_ls) AS most,
       (array_agg(distance_ls ORDER BY source_record_ts DESC, sighting_id DESC))[1:{MOMENTS}] AS each_ls,
       (array_agg(source_record_ts ORDER BY source_record_ts DESC, sighting_id DESC))[1:{MOMENTS}] AS each_at
  FROM (SELECT sighting_id, market_id, distance_ls, source_record_ts
          FROM v3_observe.station_sighting
         WHERE system_id64 = $1 AND source = 'eddn' AND distance_ls IS NOT NULL
         ORDER BY source_record_ts DESC
         LIMIT {ports_seen.MOST_SIGHTINGS}) AS newest
 GROUP BY market_id
"""


# The planets the feed has for the system's stations on the ground.
PLANETS_SQL = f"""
SELECT market_id, planet
  FROM v3_observe.station_seen
 WHERE system_id64 = $1 AND planet IS NOT NULL
 ORDER BY market_id
 LIMIT {ports_seen.MOST_STATIONS}
"""


@dataclass
class Build:
    """One build that stands, or is being built."""
    # The member's own site, for the link: its market number.
    site_id: Optional[int]
    # The port's own number, once there is one.
    port_id: Optional[int]
    name: Optional[str]
    finished: bool
    # "orbital" or "surface"; None when nobody says.
    place: Optional[str]
    # The type in the file's or the feed's own word, of a finished one.
    kind: Optional[str] = None
    # The planet or star it is at, by its whole name.
    body: Optional[str] = None
    # The feed says the body, and the nightly file does not.
    only_heard: bool = False
    # Where nobody says it: the bodies it can be at, the likeliest first.
    likely: list[str] = field(default_factory=list)
    distance_ls: Optional[float] = None
    # The system's first port, built from its colonisation ship.
    first: bool = False
    # The game's list for the site: tonnes of each good, from the start.
    asked: dict[str, int] = field(default_factory=dict)
    # The strongest first.
    economies: list[str] = field(default_factory=list)
    pads: Optional[tuple[int, int, int]] = None
    # The day it was finished, or first seen so, where that is known.
    finished_at: Optional[datetime] = None


def together(sites: Iterable[Mapping[str, Any]], ports: Sequence[ports_seen.Port],
             bodies: Mapping[int, Optional[str]], distances: Mapping[int, float]) -> list[Build]:
    """The member's sites and everybody's ports as one list, in order."""
    sites = list(sites)
    names = Counter(plain(site["site_name"]) for site in sites)
    left = {id(port): port for port in ports if not _no_build(port)}
    found = []
    for site in sites:
        name = plain(site["site_name"])
        same = [port for port in left.values() if port.market_id == site["market_id"]]
        own = [port for port in same if not port.building]
        if not own and name and names[name] == 1:
            own = [port for port in left.values() if not port.building and plain(port.name) == name]
        # Of two ports of the name neither is taken: nobody can say which.
        port = own[0] if len(own) == 1 else same[0] if same else None
        for one in (*same, *([port] if port is not None else [])):
            left.pop(id(one), None)
        found.append(_own(site, port, bodies, distances))
    found += [_seen(port, bodies, distances) for port in left.values()]
    return in_order(found)


def _no_build(port: ports_seen.Port) -> bool:
    """A megaship, or the colonisation ship itself: nobody built it here."""
    return ports_seen.is_megaship(port.kind) or plain(port.name) in (plain(builds.OLD_SHIP_NAME), "")


def _own(site: Mapping[str, Any], port: Optional[ports_seen.Port], bodies: Mapping[int, Optional[str]],
         distances: Mapping[int, float]) -> Build:
    name, kind = builds.shown_site(site["site_name"], site["site_type"])
    if plain(name) == plain(builds.OLD_SHIP_NAME):
        # What the game called every one of them once: no name of its own.
        name, kind = None, builds.COLONISATION_SHIP_TYPE
    standing = port if port is not None and not port.building else None
    finished = bool(site["complete"]) or standing is not None
    one = Build(site["market_id"], None, name, finished, place_of(kind), first=kind == builds.COLONISATION_SHIP_TYPE,
                asked={need["symbol"]: int(need["required"]) for need in builds._json(site["needs"])
                       if int(need["required"]) > 0},
                distance_ls=distances.get(site["market_id"]), body=bodies.get(site["market_id"]))
    if site["complete"]:
        one.finished_at = site.get("standing_at") or site["read_at"]
    if port is not None:
        _add_the_port(one, port, bodies, distances)
    return one


def _seen(port: ports_seen.Port, bodies: Mapping[int, Optional[str]], distances: Mapping[int, float]) -> Build:
    one = Build(port.market_id if port.building else None, None, ports_seen.shown_name(port.name),
                not port.building, None)
    _add_the_port(one, port, bodies, distances)
    return one


def _add_the_port(one: Build, port: ports_seen.Port, bodies: Mapping[int, Optional[str]],
                  distances: Mapping[int, float]) -> None:
    number = port.market_id
    one.place = one.place or place_of(port.kind)
    one.body = port.planet or (bodies.get(number) if number is not None else None) or one.body
    one.distance_ls = distances.get(number, one.distance_ls) if number is not None else one.distance_ls
    if port.building:
        return
    one.port_id, one.kind, one.pads = number, port.kind, port.pads
    one.economies = [economy.name for economy in port.economies]
    # The first docking at the finished port may be before the member's own last look.
    days = [day for day in (one.finished_at, port.finished_at) if day is not None]
    one.finished_at = min(days) if days else None


def in_order(found: Sequence[Build]) -> list[Build]:
    """The first port, then the finished ones by their day, then the rest."""
    def number(one: Build) -> int:
        return one.port_id or one.site_id or 0

    def whole(one: Build) -> tuple[int, str]:
        return number(one), plain(one.name)
    finished = [one for one in found if one.finished]
    dated = sorted((one for one in finished if one.finished_at is not None),
                   key=lambda one: (one.finished_at, *whole(one)))
    for one in sorted((one for one in finished if one.finished_at is None), key=whole, reverse=True):
        # Only a finished port's number was handed out in the same count.
        at = next((place for place, other in enumerate(dated)
                   if one.port_id is None or (other.port_id or 0) > one.port_id), len(dated))
        dated.insert(at, one)
    building = sorted((one for one in found if not one.finished), key=whole)
    return sorted([*dated, *building], key=lambda one: not one.first)


async def load(conn: Any, account_id: uuid.UUID, system_id64: int,
               galaxy_schema: Optional[str]) -> Optional[list[Build]]:
    """What stands there, or None where the system is not the member's own."""
    readings = [row for row in await builds.newest_readings(conn, account_id, galaxy_schema)
                if row["system_id64"] == system_id64 and not row["failed"]]
    claimed = await claims.claimed(conn, account_id)
    mine = bool(readings) if claimed is None else system_id64 in claimed
    if not mine:
        return None
    ports = (await ports_seen.load(conn, system_id64, galaxy_schema)).ports
    # One the member took off their list was demolished: a port on the ground keeps the site's number.
    gone = await removed.removed(conn, account_id)
    listed = {row["market_id"] for row in readings}
    ports = [port for port in ports if port.market_id not in gone or port.market_id in listed]
    bodies: dict[int, Optional[str]] = {}
    distances: dict[int, float] = {}
    spans: dict[int, list[tuple[float, float]]] = {}
    # How far each was from the star, and when.
    moments: dict[int, list[tuple[float, datetime]]] = {}
    if galaxy_schema:
        for row in await conn.fetch(PLACES_SQL.format(schema=galaxy_schema, limit=ports_seen.MOST_STATIONS),
                                    system_id64):
            bodies[int(row["market_id"])] = row["body"]
            if row["ls"] is not None:
                distances[int(row["market_id"])] = float(row["ls"])
                spans.setdefault(int(row["market_id"]), []).append((float(row["ls"]), float(row["ls"])))
                if row["at"] is not None:
                    moments.setdefault(int(row["market_id"]), []).append((float(row["ls"]), row["at"]))
    if await conn.fetchval("SELECT to_regclass('v3_observe.station_sighting') IS NOT NULL"):
        for row in await conn.fetch(DISTANCES_SQL, system_id64):
            # The newer of the two: a docking says how far it was that day.
            distances[int(row["market_id"])] = float(row["ls"])
            spans.setdefault(int(row["market_id"]), []).append((float(row["least"]), float(row["most"])))
            moments.setdefault(int(row["market_id"]), []).extend(
                (float(ls), at) for ls, at in zip(row["each_ls"], row["each_at"], strict=True))
    found = together(readings, ports, bodies, distances)
    if await conn.fetchval("SELECT to_regclass('v3_observe.station_seen') IS NOT NULL"):
        planets = {int(row["market_id"]): row["planet"] for row in await conn.fetch(PLANETS_SQL, system_id64)}
        by_the_feed(found, planets, bodies)
    if galaxy_schema:
        await say_where(conn, account_id, system_id64, galaxy_schema, found, spans, moments)
    return found


def by_the_feed(found: Sequence[Build], planets: Mapping[int, str], bodies: Mapping[int, Optional[str]]) -> None:
    """The planet of each build the feed has one for, by its number."""
    for one in found:
        said = next((planets[number] for number in _numbers(one) if number in planets), None)
        if said is not None:
            one.body, one.only_heard = said, all(bodies.get(number) != said for number in _numbers(one))


async def say_where(conn: Any, account_id: uuid.UUID, system_id64: int, galaxy_schema: str, found: Sequence[Build],
                    spans: Mapping[int, Sequence[tuple[float, float]]],
                    moments: Mapping[int, Sequence[tuple[float, datetime]]]) -> None:
    """Fills in the body, or the likely ones, of each build whose body no
    station's record says, and asks the member's journals about each that only
    the feed says."""
    open_ones = [one for one in found if one.body is None or one.only_heard]
    if not open_ones:
        return
    bodies = await conn.fetch(
        which_body.BODIES_SQL.format(schema=galaxy_schema, limit=which_body.MOST_BODIES), system_id64)
    everywhere = which_body.places(bodies)
    ground = [number for one in open_ones if one.place == GROUND for number in _numbers(one)]
    try:
        journeys = await asyncio.wait_for(
            which_body.journeys_of(conn, account_id, system_id64, ground), JOURNALS_SECONDS)
    except TimeoutError:
        journeys = which_body.Journeys()
    find_each(found, spans, journeys, everywhere)
    by_the_orbits(found, moments, everywhere, Orbits(bodies))


def by_the_orbits(found: Sequence[Build], moments: Mapping[int, Sequence[tuple[float, datetime]]],
                  everywhere: Sequence[which_body.Place], orbits: Orbits) -> None:
    """Of each build in orbit whose body nobody says: the bodies that were as
    far from the star as it was, each time it was seen (which_body.by_orbit).
    They are the likely ones, the best first, in place of all that can ever be
    that far. Where that leaves none, or the times are not known, as it was."""
    for one in found:
        seen = [moment for number in _numbers(one) for moment in moments.get(number, ())]
        if one.body is not None or one.place != ORBIT or not seen:
            continue
        left = which_body.by_orbit(seen, everywhere, orbits, ring="asteroid" in (one.kind or "").lower())
        if 0 < len(left) <= which_body.MOST_LIKELY:
            one.likely = [place.name for place in left]


def find_each(found: Sequence[Build], spans: Mapping[int, Sequence[tuple[float, float]]],
              journeys: which_body.Journeys, everywhere: Sequence[which_body.Place]) -> None:
    names = Counter(plain(one.name) for one in found)
    for one in found:
        numbers = _numbers(one)
        if one.body is not None:
            flown = which_body.on_the_ground(numbers, one.name if names[plain(one.name)] == 1 else None,
                                             journeys) if one.only_heard else None
            if flown and one.body not in flown:
                one.likely, one.body = [one.body, *sorted(flown)][:which_body.MOST_LIKELY], None
            continue
        seen = [span for number in numbers for span in
                (*spans.get(number, ()), *([journeys.distances[number]] if number in journeys.distances else ()))]
        if one.distance_ls is None and seen:
            one.distance_ls = sum(seen[0]) / 2
        where = which_body.find(numbers, one.name if names[plain(one.name)] == 1 else None, one.place == GROUND, seen,
                                journeys, everywhere)
        one.body, one.likely = where.body, where.likely


def _numbers(one: Build) -> list[int]:
    return list(dict.fromkeys(number for number in (one.site_id, one.port_id) if number is not None))
