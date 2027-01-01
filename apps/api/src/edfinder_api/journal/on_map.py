"""Where one commander went in some days, for the map's Exploring view: the way they flew, what they found first, the
systems they began to scan and left unfinished, and the planets worth a map.

Worked out when it is asked, from the member's own journals, by the rules of the year page (journal/year.py) and of a
system's own history (journal/firsts.py): the same jumps and light years as there, and a first discovery is the same thing.

**What each thing means.**

- *Found first*: the game said that nobody had found the body (``nobody_had_found``), and they had not scanned it before.
- *Not finished*: they opened the full spectrum scanner there (a scan the game calls "Detailed", of anything but the star they arrived at; the game
  writes one more of each planet within seconds of its mapping with probes, which is no use of the scanner), the game said how many
  stars and planets there are (``FSSDiscoveryScan``), and by all of the member's journals some are still unscanned and no
  line says that every body was found. So there is something to do there: open the scanner once more. A system where they
  only fuelled is not one, whatever the ship scanned by itself on arriving.
- *Rare stars*: a neutron star, black hole or white dwarf they scanned, or came to by the class the jump gives, and an
  earth-like world they scanned. By the class alone (``rare_stars.kind_of_star``), found by whomever.
- *Worth a map*: by exobiology/scan_worth.py, the site's one sum. Mapped by nobody at their newest scan in those days, and
  by the member never.

What was done at another time counts for the last two: who came back and finished the system has nothing left there.

**What is read.** One commander's lines of those days once, by ``journal_event_commander_time_idx``, a month at a time as
the year page does, the newest month first. Where there are more than ``JUMPS_MAX`` jumps, or it takes longer than
``ENOUGH_SECONDS``, it stops at a whole month and says from which day on it is: the newest part of a long time is better
than none of it. Then the lines of at most ``ASKED_MAX`` systems for each of the last two, by ``journal_event_system_idx``.
The whole is ended after ``ALL_SECONDS``.
It is kept in memory for the day (five minutes where it was cut for taking too long), as the year page's is; with new lines since, five minutes for a short time and an hour
for a long one. One is read at a time, for the whole site.

Nothing is stored, and nothing is said of what is not in the journals: the way has a gap there (``gaps``).
"""
from __future__ import annotations

import asyncio
from collections import OrderedDict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
import datetime as dt
from functools import partial
import math
import re
import time
from typing import Any, Final, NamedTuple
import uuid

import asyncpg

from edfinder_api import changes, rare_stars
from edfinder_api.exobiology import scan_worth
from edfinder_api.journal import flight_log, trips
from edfinder_api.journal.commanders import verified_commanders
from edfinder_api.journal.firsts import JUMPS, NOBODY_HAD_FOUND_SQL
from edfinder_api.journal.flight_log import NotTheirs, Stop
from edfinder_api.journal.year import LOOKED_UP, MONTH_MAX, Days, Place, months

THIRTY: Final = "30-days"
SPANS: Final = re.compile(r"30-days|20[1-9][0-9]|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
KINDS: Final = (*JUMPS, "Scan", "SAAScanComplete", "FSSDiscoveryScan", "FSSAllBodiesFound")
JUMPS_MAX: Final = 40_000
# Longer ago than this in reading, and with something read, no older month is begun.
ENOUGH_SECONDS: Final = 12.0
# And all of it, with what is looked up after, is over by then.
ALL_SECONDS: Final = 25.0
ASKED_MAX: Final = 1_000
# So many signs of a kind the map is given: the newest, and of the planets the best paid.
SHOWN_MAX: Final = 300
# The bends of the way: more cannot be seen, and are drawn again with every move of the map.
POINTS_MAX: Final = 1_500
FINE: Final = 1 / 700
TRIPS_MAX: Final = 50

KEPT_MOST: Final = 24
KEPT_FOR: Final = 24 * 3_600.0
# With new lines since: of so many days, or of more.
SHORT_DAYS: Final = 62
KEPT_WHILE_FLYING: Final = (300.0, 3_600.0)

LINES_SQL: Final = f"""
    SELECT e.event_type, e.event_timestamp,
           e.event_key->>'SystemAddress' AS system_id64,
           e.event_key->>'BodyID' AS body_id,
           CASE WHEN e.event_type = ANY('{{FSDJump,CarrierJump}}'::text[]) THEN jsonb_build_object(
               'StarSystem', e.event_payload->'StarSystem', 'StarPos', e.event_payload->'StarPos',
               'JumpDist', e.event_payload->'JumpDist', 'StarClass', e.event_payload->'StarClass') END AS payload,
           e.event_payload ? 'StarType' OR e.event_payload ? 'PlanetClass' AS body,
           {NOBODY_HAD_FOUND_SQL} AS new,
           e.event_payload->>'ScanType' = 'Detailed'
               AND (e.event_payload->'DistanceFromArrivalLS') IS DISTINCT FROM '0'::jsonb AS detailed,
           CASE WHEN e.event_payload->'DistanceFromArrivalLS' = '0'::jsonb
                THEN e.event_payload->>'StarType' END AS star,
           CASE WHEN e.event_type = 'Scan' THEN e.event_payload->>'StarType' END AS star_type,
           CASE WHEN e.event_type = 'Scan' AND (e.event_payload->>'TerraformState' = '{scan_worth.TERRAFORMABLE}'
                     OR lower(btrim(e.event_payload->>'PlanetClass')) = ANY($8::text[])) THEN jsonb_build_object(
               'name', e.event_payload->'BodyName', 'planet_class', e.event_payload->'PlanetClass',
               'terraform_state', e.event_payload->'TerraformState', 'earth_masses', e.event_payload->'MassEM',
               'was_discovered', e.event_payload->'WasDiscovered', 'was_mapped', e.event_payload->'WasMapped',
               'arrival_ls', e.event_payload->'DistanceFromArrivalLS') END AS world
      FROM v3_private.journal_event e
     WHERE e.owner_account_id = $1
       AND e.owner_commander_id = $2
       AND e.event_type = ANY($3::text[])
       AND e.event_timestamp >= ($4::date::timestamp AT TIME ZONE $6::text) - interval '1 hour'
       AND e.event_timestamp < (($5::date + 1)::timestamp AT TIME ZONE $6::text) + interval '1 hour'
       AND (e.event_timestamp AT TIME ZONE $6::text)::date BETWEEN $4::date AND $5::date
     ORDER BY e.event_timestamp, e.source_offset, e.journal_event_id
     LIMIT $7
"""

# All the member ever did in these systems, whichever of their commanders, a line for each thing and body.
EVER_SQL: Final = """
    SELECT asked.system_id64, done.event_type, done.body_id, done.mapped, done.bodies
      FROM unnest($2::text[]) AS asked(system_id64)
     CROSS JOIN LATERAL (
        SELECT e.event_type, e.event_key->>'BodyID' AS body_id,
               bool_or(e.event_payload->>'WasMapped' = 'true') AS mapped,
               max(CASE WHEN jsonb_typeof(e.event_payload->'BodyCount') = 'number'
                        THEN (e.event_payload->>'BodyCount')::numeric END)::integer AS bodies
          FROM v3_private.journal_event e
         WHERE e.owner_account_id = $1
           AND e.event_type = ANY($3::text[])
           AND e.event_key->>'SystemAddress' = asked.system_id64
           AND (e.event_type <> 'Scan' OR e.event_payload ? 'StarType' OR e.event_payload ? 'PlanetClass')
         GROUP BY 1, 2
     ) done
"""
DONE: Final = ("Scan", "SAAScanComplete", "FSSDiscoveryScan", "FSSAllBodiesFound")

# The day it is for the member, and the first and the last day of this commander's journals.
WHEN_SQL: Final = """
    SELECT (now() AT TIME ZONE $3::text)::date AS today,
           (SELECT (e.event_timestamp AT TIME ZONE $3::text)::date FROM v3_private.journal_event e
             WHERE e.owner_account_id = $1 AND e.owner_commander_id = $2
             ORDER BY e.event_timestamp LIMIT 1) AS first_day,
           (SELECT (e.event_timestamp AT TIME ZONE $3::text)::date FROM v3_private.journal_event e
             WHERE e.owner_account_id = $1 AND e.owner_commander_id = $2
             ORDER BY e.event_timestamp DESC LIMIT 1) AS last_day
"""


EARTH_LIKE: Final = "earth-like"


def is_earth_like(planet_class: Any) -> bool:
    return isinstance(planet_class, str) and planet_class.strip().casefold() == "earthlike body"


class TooLong(ValueError):
    """The newest month alone has more lines than the site reads at once."""


@dataclass
class Here:
    """What those days have of one system."""

    scanned: set[str] = field(default_factory=set)
    new: set[str] = field(default_factory=set)
    star: str | None = None
    # The bodies the game calls "Detailed" scanned, with the first time of each.
    detailed: dict[str, dt.datetime] = field(default_factory=dict)
    all_found: bool = False
    at: dt.datetime | None = None


@dataclass
class Rare:
    """The stars of one rare kind in a system, or its earth-like worlds, as far as they scanned them."""

    bodies: set[str] = field(default_factory=set)
    # It is the star they arrive at.
    arrival: bool = False


@dataclass
class World:
    """A planet of a kind that can be worth a map, by the newest scan of it."""

    scan: Mapping[str, Any]
    at: dt.datetime


@dataclass
class Lines:
    """One commander's lines, oldest first."""

    jumps: list[Mapping[str, Any]] = field(default_factory=list)
    systems: dict[str, Here] = field(default_factory=dict)
    worlds: dict[Place, World] = field(default_factory=dict)
    # With the first time of each.
    mapped: dict[Place, dt.datetime] = field(default_factory=dict)
    # By system, the one they were in last at the end.
    rare: dict[str, dict[str, Rare]] = field(default_factory=dict)
    read_to: dt.datetime | None = None

    def take(self, rows: Iterable[Mapping[str, Any]]) -> None:
        for row in rows:
            kind, system, body = row["event_type"], row["system_id64"], row["body_id"]
            self.read_to = row["event_timestamp"]
            if kind in JUMPS:
                self.jumps.append(row)
                if system is not None and (rare := rare_stars.kind_of_star((row["payload"] or {}).get("StarClass"))):
                    self._rare(system, rare).arrival = True
                continue
            if system is None:
                continue
            here = self.systems.setdefault(system, Here())
            here.at = row["event_timestamp"]
            if kind == "FSSAllBodiesFound":
                here.all_found = True
            elif kind == "SAAScanComplete" and body is not None:
                self.mapped.setdefault((system, body), row["event_timestamp"])
            elif kind == "Scan" and body is not None and row["body"]:
                here.scanned.add(body)
                if row["new"]:
                    here.new.add(body)
                here.star = here.star or row["star"]
                rare = EARTH_LIKE if row["world"] is not None and is_earth_like(row["world"]["planet_class"]) \
                    else rare_stars.kind_of_star(row["star_type"])
                if rare:
                    one = self._rare(system, rare)
                    one.bodies.add(body)
                    one.arrival = one.arrival or row["star"] is not None
                if row["detailed"]:
                    here.detailed.setdefault(body, row["event_timestamp"])
                if row["world"] is not None:
                    self.worlds[system, body] = World(row["world"], row["event_timestamp"])

    def _rare(self, system: str, kind: str) -> Rare:
        kinds = self.rare.pop(system, {})
        self.rare[system] = kinds
        return kinds.setdefault(kind, Rare())

    def by_scanner(self, system: str) -> bool:
        """Whether they opened the full spectrum scanner there: it found a body before that was mapped."""
        return any((system, body) not in self.mapped or at < self.mapped[system, body]
                   for body, at in self.systems[system].detailed.items())


@dataclass
class Ever:
    """All the member ever did in one of the systems asked about."""

    scanned: set[str] = field(default_factory=set)
    mapped: set[str] = field(default_factory=set)
    bodies: int | None = None
    all_found: bool = False


def ever_from(rows: Iterable[Mapping[str, Any]]) -> dict[str, Ever]:
    found: dict[str, Ever] = {}
    for row in rows:
        one, kind, body = found.setdefault(row["system_id64"], Ever()), row["event_type"], row["body_id"]
        if kind == "FSSAllBodiesFound":
            one.all_found = True
        elif kind == "FSSDiscoveryScan":
            one.bodies = row["bodies"]
        elif body is not None:
            if kind == "Scan":
                one.scanned.add(body)
            # Somebody had, when any scan of theirs was made; or they did.
            if kind == "SAAScanComplete" or row["mapped"]:
                one.mapped.add(body)
    return found


class ToFinish(NamedTuple):
    """The systems where the scanner was opened and not every body is known to be found, the newest first."""

    asked: list[str]
    # More than were looked up.
    others: int


def to_finish(lines: Lines) -> ToFinish:
    begun = sorted((one for one, here in lines.systems.items() if not here.all_found and lines.by_scanner(one)),
                   key=lambda one: (lines.systems[one].at, one), reverse=True)
    return ToFinish(begun[:ASKED_MAX], max(0, len(begun) - ASKED_MAX))


def to_map(lines: Lines) -> list[tuple[Place, scan_worth.ToMap]]:
    """The planets worth a map that they did not map in those days, the best paid first."""
    found = [(place, worth) for place, world in lines.worlds.items() if place not in lines.mapped
             and (worth := scan_worth.worth_mapping({"star_type": None, "solar_masses": None, **world.scan}))]
    return sorted(found, key=lambda one: (-one[1].adds_cr, one[0]))


def way(stops: Sequence[Stop]) -> list[list[list[float]]]:
    """The way they flew: a line for each stretch that is whole in the journals, each point with where it is and when
    they came there, in seconds since 1970."""
    whole: list[list[list[float]]] = []
    for place, stop in enumerate(stops):
        if stop.position is None:
            continue
        # Where they set out from has no time: it is that of the first jump.
        at = stop.at or next((one.at for one in stops[place + 1:] if one.at), None)
        point = [*(round(axis, 1) for axis in stop.position), round(at.timestamp()) if at else 0]
        if stop.joined and whole:
            whole[-1].append(point)
        else:
            whole.append([point])
    points = [point for line in whole for point in line]
    if not points:
        return []
    across = max(max(one[axis] for one in points) - min(one[axis] for one in points) for axis in range(3))
    fine = max(1.0, across * FINE)
    while True:
        lines = [_with_fewer_bends(line, fine) for line in whole]
        if sum(map(len, lines)) <= POINTS_MAX:
            return lines
        fine *= 1.5
        if fine > across:
            # Thousands of short stretches: the newest of them.
            return lines[-(POINTS_MAX // 2):]


def _with_fewer_bends(line: Sequence[list[float]], fine: float) -> list[list[float]]:
    """Without the points that are next to the one before them. The last is always there."""
    kept = [line[0]]
    for point in line[1:-1]:
        if math.dist(point[:3], kept[-1][:3]) >= fine:
            kept.append(point)
    return [*kept, line[-1]] if len(line) > 1 else kept


@dataclass(frozen=True)
class Found:
    """What those days come to, as the page is given it."""

    from_day: dt.date
    answer: Mapping[str, Any]
    # It was cut because it took too long just then: another time there may be more.
    hurried: bool = False


def found_from(lines: Lines, before: Mapping[str, Any] | None, known_before: Iterable[Place],
               ever: Mapping[str, Ever], looked_up_to: dt.datetime | None = None) -> dict[str, Any]:
    """``before``: the last jump before those days. ``known_before``: those of the new bodies that were scanned before
    them. ``ever``: of the systems of ``to_finish`` and ``to_map``. ``looked_up_to``: a new body they scanned after it
    was not looked up, so it may have been known before."""
    stops = flight_log.stops_from(lines.jumps, before)
    flight_log.join(stops)
    flown = [stop for stop in stops if stop.came_by]
    # Where they set out from is on the picture only if the way starts there.
    on_the_way = stops[1:] if stops and stops[0].at is None and not (len(stops) > 1 and stops[1].joined) else stops
    lines_of = way(on_the_way)
    known = set(known_before)
    first = {system: len(new) for system, here in lines.systems.items()
             if (new := {body for body in here.new if (system, body) not in known})}
    newest = sorted(first, key=lambda one: (lines.systems[one].at, one), reverse=True)

    left, not_counted, others = [], 0, to_finish(lines)
    for system in others.asked:
        done = ever.get(system, Ever())
        if done.all_found:
            continue
        if done.bodies is None:
            not_counted += 1
        elif (more := done.bodies - len(done.scanned)) > 0:
            left.append({"system_id64": system, "bodies": done.bodies, "left": more})
    worth = [{"system_id64": system, "body_name": lines.worlds[system, body].scan.get("name"), **one._asdict()}
             for (system, body), one in to_map(lines)[:ASKED_MAX] if body not in ever.get(system, Ever()).mapped]

    rare = [{"system_id64": system, "kinds": [
        {"kind": kind, "many": max(1, len(one.bodies)), "arrival": one.arrival} for kind, one in kinds.items()]}
        for system, kinds in reversed(lines.rare.items())]

    places: dict[str, dict[str, Any]] = {}
    wanted = {*newest[:SHOWN_MAX], *(one["system_id64"] for one in rare[:SHOWN_MAX]), *(one["system_id64"] for one in (*left[:SHOWN_MAX], *worth[:SHOWN_MAX]))}
    for stop in stops:
        if stop.system_id64 in wanted and stop.position and stop.system_id64 not in places:
            places[stop.system_id64] = {
                "name": stop.system_name, **dict(zip("xyz", stop.position, strict=True)),
                "star": here.star if (here := lines.systems.get(stop.system_id64)) else None}
    return {
        "read_to": lines.read_to,
        "jumps": len(flown),
        "carrier_jumps": sum(stop.came_by == "carrier" for stop in flown),
        "light_years": round(sum(stop.flown_ly for stop in flown)),
        "gaps": max(0, len(lines_of) - 1),
        "way": lines_of,
        "places": places,
        "first": {"systems": len(first), "bodies": sum(first.values()), "looked_up_to": looked_up_to,
                  "shown": [{"system_id64": one, "bodies": first[one]} for one in newest[:SHOWN_MAX]]},
        "unfinished": {"systems": len(left), "not_counted": not_counted, "not_looked_up": others.others,
                       "shown": left[:SHOWN_MAX]},
        "worth": {"planets": len(worth), "shown": worth[:SHOWN_MAX]},
        "rare": {"systems": len(rare), "shown": rare[:SHOWN_MAX]},
    }


# -- reading ------------------------------------------------------------------------------------


class Held(NamedTuple):
    at: float
    # The member's count of new journal lines then.
    count: int
    found: Found


Key = tuple[uuid.UUID, uuid.UUID, Days, str]
_kept: OrderedDict[Key, Held] = OrderedDict()
_reading = asyncio.Lock()


def _still_good(key: Key) -> Found | None:
    held = _kept.get(key)
    if held is None:
        return None
    days = key[2]
    flying = KEPT_WHILE_FLYING[(days.last - days.first).days >= SHORT_DAYS]
    if held.found.hurried:
        flying = KEPT_WHILE_FLYING[0]
    unchanged = changes.count(key[0], changes.FLOWN) == held.count and not held.found.hurried
    return held.found if time.monotonic() - held.at < (KEPT_FOR if unchanged else flying) else None


async def _found(pool: asyncpg.Pool, key: Key) -> Found:
    if (good := _still_good(key)) is not None:
        return good
    async with _reading:
        # Two tabs ask at once: the second finds it here.
        if (good := _still_good(key)) is not None:
            return good
        count = changes.count(key[0], changes.FLOWN)
        async with asyncio.timeout(ALL_SECONDS):
            found = await _read(pool, *key)
        _kept[key] = Held(time.monotonic(), count, found)
        _kept.move_to_end(key)
        while len(_kept) > KEPT_MOST:
            _kept.popitem(last=False)
        return found


async def _read(pool: asyncpg.Pool, account_id: uuid.UUID, commander_id: uuid.UUID, days: Days, zone: str) -> Found:
    limit, begun = flight_log.QUERY_TIMEOUT_SECONDS, time.monotonic()
    read: list[Sequence[Mapping[str, Any]]] = []
    from_day, jumps, hurried = days.first, 0, False
    # No connection is held between two months.
    for month in reversed(list(months(days))):
        try:
            if read and time.monotonic() - begun > ENOUGH_SECONDS:
                raise TimeoutError
            async with pool.acquire() as conn:
                rows = await conn.fetch(
                    LINES_SQL, account_id, commander_id, list(KINDS), month.first, month.last, zone, MONTH_MAX + 1,
                    list(scan_worth.WORLDS), timeout=limit)
            if len(rows) > MONTH_MAX:
                raise TooLong
        except (TimeoutError, asyncpg.QueryCanceledError, TooLong) as error:
            if not any(read):
                raise
            hurried = not isinstance(error, TooLong)
            break
        more = sum(row["event_type"] in JUMPS for row in rows)
        if any(read) and jumps + more > JUMPS_MAX:
            break
        jumps += more
        read.append(rows)
        from_day = month.first
    lines = Lines()

    def taken() -> None:
        for rows in reversed(read):
            lines.take(rows)
    # Thousands of lines take the processor a while: not on the thread that answers everybody else.
    await asyncio.to_thread(taken)
    started = next((rows[0]["event_timestamp"] for rows in reversed(read) if rows), None)
    async with pool.acquire() as conn:
        # With no jump in those days it is where they were all the while.
        before = await conn.fetchrow(
            flight_log.BEFORE_SQL, account_id, commander_id, list(JUMPS),
            lines.jumps[0]["event_timestamp"] if lines.jumps else started, timeout=limit) if started else None
        # Until a scan is sold the game says at every visit that nobody had found the body. So all that is new in the
        # first ``SHORT_DAYS`` is looked up, which is all of it but for a year or a long trip.
        all_new = [row for rows in read for row in rows
                   if row["new"] and row["body"] and row["system_id64"] and row["body_id"]]
        surely = started + dt.timedelta(days=SHORT_DAYS) if started else None
        new = sorted({(row["system_id64"], row["body_id"]) for row in all_new if surely and row["event_timestamp"] < surely})
        looked_up = set(new)
        looked_up_to = surely if any((row["system_id64"], row["body_id"]) not in looked_up for row in all_new) else None
        known_before: set[Place] = set()
        for start in range(0, len(new), LOOKED_UP):
            some = new[start:start + LOOKED_UP]
            known_before.update((row["system_id64"], row["body_id"]) for row in await conn.fetch(
                flight_log.SCANNED_BEFORE_SQL, account_id, commander_id, [one[0] for one in some], [one[1] for one in some],
                started, timeout=limit))
        asked = sorted({*to_finish(lines).asked, *(system for (system, _), _ in to_map(lines)[:ASKED_MAX])})
        ever = ever_from(await conn.fetch(EVER_SQL, account_id, asked, list(DONE), timeout=limit)) if asked else {}
    return Found(from_day, await asyncio.to_thread(found_from, lines, before, known_before, ever, looked_up_to), hurried)


def days_of(span: str, today: dt.date, trip: trips.Trip | None) -> Days:
    """The days of the last thirty, of a year, or of a trip; none of them after tomorrow."""
    if trip is not None:
        first, last = trip.first_day, trip.last_day or today
    elif span == THIRTY:
        first, last = today - dt.timedelta(days=29), today
    else:
        first, last = dt.date(int(span), 1, 1), dt.date(int(span), 12, 31)
    last = min(last, today + dt.timedelta(days=1))
    return Days(min(first, last), last)


async def on_map(pool: asyncpg.Pool, account_id: uuid.UUID, span: str, commander: str | None, zone: str) -> dict[str, Any]:
    """Of one commander, by their Frontier ID; with none named, of the first. Of a trip it is whoever flew it.
    ``span``: "30-days", a year, or the number of one of the member's trips."""
    async with pool.acquire() as conn:
        mine = await verified_commanders(conn, account_id)
        theirs = await trips.listed(conn, account_id) if await trips.ready(conn) else []
        trip = None
        if span != THIRTY and len(span) > 4:
            trip = next((one for one in theirs if str(one.trip_id) == span), None)
            if trip is None:
                raise trips.NoSuchTrip
        who = next((one for one in mine if (
            one["commander_id"] == trip.commander_id if trip else commander in (None, one["journal_fid"]))), None)
        if who is None:
            if commander is not None or trip is not None:
                raise NotTheirs
            return {"span": span, "commander": None, "years": [], "trips": [], "found": None}
        zone, (when,) = await flight_log._in_zone(
            conn, zone, WHEN_SQL, partial(_when_values, account_id, who["commander_id"]))
    days = days_of(span, when["today"], trip)
    found = await _found(pool, (account_id, who["commander_id"], days, zone))
    return {
        "span": span,
        "commander": who["journal_fid"],
        "years": list(range(when["last_day"].year, when["first_day"].year - 1, -1)) if when["first_day"] else [],
        "trips": [{"trip_id": str(one.trip_id), "name": one.name, "first_day": one.first_day, "last_day": one.last_day}
                  for one in theirs if one.commander_id == who["commander_id"]][:TRIPS_MAX],
        "found": {"first_day": days.first, "last_day": days.last, "from_day": found.from_day, **found.answer},
    }


def _when_values(account_id: uuid.UUID, commander_id: uuid.UUID, zone: str) -> list[Any]:
    return [account_id, commander_id, zone]
