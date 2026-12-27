"""A year of a member's own, or a month of it: how far they flew, what they found,
the life they sampled, the best day and the farthest place. The page "Your 2026".

It is worked out when it is asked, from the member's own journals, by the rules the
flight log and its trips have (journal/flight_log.py, journal/trips.py): so its
jumps, its light years and those a carrier carried them are what the days of the log
say together.

**What is read.** One commander's lines of those days once, by
``journal_event_commander_time_idx`` (the account, the commander, the time), a
month at a time: each month is a statement of its own with the time limit of the
flight log's, and no connection is held between two. An evening of exploring writes
some hundreds of the lines read here, so a busy year is about 100,000.
Of a scan only two answers leave the database. After that a few small looks by the
keys of what they ask: the planets they stood on, the systems they sampled in, and
the bodies of the first month that seemed new.

**It is kept for the day**, in memory alone, for each commander and each year or
month. Where the member's journals have grown since it is read again, once an hour
at most: while they fly there are new lines every two minutes. Where they have a day
in it that they had not, it is read again at once: so what they upload is there when
they come back. One is read at a time, for the whole site.

- A body scanned twice is one, and a first discovery when the game said that nobody
  had found it (journal/firsts.py, ``nobody_had_found``). One of the first month that this commander had scanned before is
  not: until its scan is sold the game says the same at every visit.
- "First to walk on" is a planet of which their own first scan says that nobody had
  walked there (exobiology/before_them.py) and on which they then stood. In the lines
  of before 2026 the game does not say, so such planets are counted apart.
- A sample is worth what My samples would say of it, sold since or not. Where the game
  did not say whether the first-time bonus is there, as in all of 2025, that is the
  least it pays.
- The best day is one of samples or of light years they flew. What a carrier carried
  them makes no day the best.
- The route is a line for each stretch that is whole in the journals, seen from
  above, with no more bends than can be seen.

What was built is Haul's to say (haul/builds.py): the member's builds that were
finished in those days, and who lives in those systems now.
"""
from __future__ import annotations

import asyncio
from collections import Counter, OrderedDict
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
import datetime as dt
import json
import math
import time
from typing import Any, Final, NamedTuple, Optional
import uuid

import asyncpg

from edfinder_api import changes, factions
from edfinder_api.exobiology import before_them, codex, codex_pictures, my_samples
from edfinder_api.exobiology.my_samples import SALES, Read, Sample, sale_income
from edfinder_api.haul import builds, claims
from edfinder_api.journal import flight_log
from edfinder_api.journal.firsts import JUMPS, NOBODY_HAD_FOUND_SQL
from edfinder_api.journal.flight_log import NotTheirs, Stop

KINDS: Final = (*JUMPS, "Scan", "SAAScanComplete", "ScanOrganic", "Disembark", *SALES)
# Far more lines than a month has: one every 20 seconds, day and night.
MONTH_MAX: Final = 130_000
# Of these the bodies looked up at once.
LOOKED_UP: Final = 2_000
# How many points the lines of one commander have at most, and how fine they are:
# a bend of less than this part of the whole width cannot be seen.
POINTS_MAX: Final = 4_000
FINE: Final = 1 / 700

KEPT_MOST: Final = 24
KEPT_FOR: Final = 24 * 3_600.0
# Where new lines came in since.
KEPT_WHILE_FLYING: Final = 3_600.0

LINES_SQL: Final = f"""
    SELECT e.event_type, e.event_timestamp,
           (e.event_timestamp AT TIME ZONE $6::text)::date AS day,
           e.event_key->>'SystemAddress' AS system_id64,
           e.event_key->>'BodyID' AS body_id,
           e.event_payload ? 'StarType' OR e.event_payload ? 'PlanetClass' AS body,
           {NOBODY_HAD_FOUND_SQL} AS new,
           CASE WHEN e.event_type IN ('Scan', 'SAAScanComplete') THEN NULL ELSE e.event_payload END AS payload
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

Place = tuple[str, str]


class TooLong(ValueError):
    """More lines in a month than the site reads at once."""


class Days(NamedTuple):
    first: dt.date
    last: dt.date


def days_of(period: str) -> Days:
    """The days of "2026", or of "2026-12"."""
    if len(period) == 4:
        return Days(dt.date(int(period), 1, 1), dt.date(int(period), 12, 31))
    first = dt.date.fromisoformat(f"{period}-01")
    return Days(first, (first + dt.timedelta(days=31)).replace(day=1) - dt.timedelta(days=1))


def months(days: Days) -> Iterator[Days]:
    first = days.first
    while first <= days.last:
        following = (first.replace(day=1) + dt.timedelta(days=31)).replace(day=1)
        yield Days(first, min(days.last, following - dt.timedelta(days=1)))
        first = following


@dataclass
class Day:
    """What one day came to: the samples, and what they flew in a ship."""

    worth_cr: int = 0
    # Whether that is the least they pay.
    is_least: bool = False
    samples: int = 0
    light_years: float = 0.0
    jumps: int = 0

    def add(self, other: "Day") -> None:
        self.worth_cr += other.worth_cr
        self.is_least = self.is_least or other.is_least
        self.samples += other.samples
        self.light_years += other.light_years
        self.jumps += other.jumps


@dataclass(frozen=True)
class Far:
    system_id64: str
    system_name: str
    day: dt.date
    # From Sol; and where that is, seen from above.
    light_years: float
    x: float
    z: float


@dataclass
class Part:
    """What one commander's lines of those days come to."""

    jumps: int = 0
    # Flown in a ship; and how many of the jumps were a carrier's, and how far those were.
    light_years: float = 0.0
    carrier_jumps: int = 0
    carried_ly: float = 0.0
    systems: set[str] = field(default_factory=set)
    bodies: int = 0
    mapped: int = 0
    first_discoveries: set[Place] = field(default_factory=set)
    # The planets they stood on, by system and body: those nobody had walked on
    # before, and those of which the game did not say.
    walked: set[Place] = field(default_factory=set)
    walked_first: set[Place] = field(default_factory=set)
    walked_unknown: set[Place] = field(default_factory=set)
    # Of each sample the species, its colour, what the game called it and its worth.
    samples: list[tuple[str, str, str | None, int]] = field(default_factory=list)
    # The planets those are from, by system and body.
    sampled_on: set[Place] = field(default_factory=set)
    sold_samples_cr: int = 0
    sold_scans_cr: int = 0
    days: dict[dt.date, Day] = field(default_factory=dict)
    farthest: Far | None = None
    # Lines from above: x and z in light years from Sol.
    lines: list[list[tuple[int, int]]] = field(default_factory=list)
    read_to: dt.datetime | None = None


@dataclass
class Lines:
    """One commander's lines, taken in month by month."""

    jumps: list[Mapping[str, Any]] = field(default_factory=list)
    organic: list[Mapping[str, Any]] = field(default_factory=list)
    scanned: set[Place] = field(default_factory=set)
    mapped: set[Place] = field(default_factory=set)
    new: set[Place] = field(default_factory=set)
    stood: set[Place] = field(default_factory=set)
    sold_samples_cr: int = 0
    sold_scans_cr: int = 0
    read_to: dt.datetime | None = None

    def take(self, rows: Iterable[Mapping[str, Any]]) -> None:
        for row in rows:
            kind, place = row["event_type"], (row["system_id64"], row["body_id"])
            self.read_to = row["event_timestamp"]
            if kind == "Scan":
                if row["body"] and None not in place:
                    self.scanned.add(place)
                    if row["new"]:
                        self.new.add(place)
            elif kind in JUMPS:
                self.jumps.append(row)
            elif kind == "ScanOrganic":
                self.organic.append(row)
                self._was_on(place)
            elif kind == "SAAScanComplete":
                self.mapped.add(place)
            elif kind == "Disembark":
                # Out of the ship in a port is no walk on a planet.
                if row["payload"].get("OnPlanet") is True and row["payload"].get("OnStation") is not True:
                    self._was_on(place)
            elif kind == "SellOrganicData":
                self.sold_samples_cr += sale_income(kind, row["payload"])
            else:
                self.sold_scans_cr += sale_income(kind, row["payload"])

    def _was_on(self, place: Place) -> None:
        if None not in place:
            self.stood.add(place)


# -- from the lines to the figures ------------------------------------------------------------


def lines_of(stops: Sequence[Stop]) -> list[list[tuple[int, int]]]:
    """The route from above: a line for each stretch that is whole."""
    whole: list[list[tuple[float, float]]] = []
    for stop in stops:
        if stop.position is None:
            continue
        point = (stop.position[0], stop.position[2])
        if stop.joined and whole:
            whole[-1].append(point)
        else:
            whole.append([point])
    points = [point for line in whole for point in line]
    if not points:
        return []
    across = max(max(one[axis] for one in points) - min(one[axis] for one in points) for axis in (0, 1))
    fine = max(1.0, across * FINE)
    while True:
        lines = [_with_fewer_bends(line, fine) for line in whole]
        if sum(map(len, lines)) <= POINTS_MAX:
            break
        fine *= 1.5
        if fine > across:
            # Thousands of short stretches: the longest of them.
            lines = sorted(lines, key=len, reverse=True)[:POINTS_MAX // 2]
            break
    return [[(round(x), round(z)) for x, z in line] for line in lines]


def _with_fewer_bends(line: Sequence[tuple[float, float]], fine: float) -> list[tuple[float, float]]:
    """Without the points that are next to the one before them. The last is always there."""
    kept = [line[0]]
    for point in line[1:-1]:
        if math.dist(point, kept[-1]) >= fine:
            kept.append(point)
    return [*kept, line[-1]] if len(line) > 1 else kept


def _day_of(row_days: Mapping[dt.datetime, dt.date], at: dt.datetime | None) -> dt.date | None:
    return row_days.get(at) if at is not None else None


def part_from(lines: Lines, before: Mapping[str, Any] | None, known_before: Iterable[Place],
              samples: Sequence[tuple[Sample, int, bool]], walked: Iterable[Mapping[str, Any]], days: Days) -> Part:
    """``before`` is the last jump before those days, ``known_before`` those of the
    new bodies that were scanned before them, ``samples`` the finished ones with
    what each is worth and whether that is the least it pays, and ``walked`` what before_them.WALKED_SQL says of the planets
    they stood on."""
    stops = flight_log.stops_from(lines.jumps, before)
    flight_log.join(stops)
    day_at = {row["event_timestamp"]: row["day"] for row in (*lines.jumps, *lines.organic)}
    found = Part(bodies=len(lines.scanned), mapped=len(lines.mapped),
                 first_discoveries=lines.new.difference(known_before),
                 sold_samples_cr=lines.sold_samples_cr, sold_scans_cr=lines.sold_scans_cr, read_to=lines.read_to)
    for stop in stops:
        day = _day_of(day_at, stop.at) if stop.came_by else None
        if day is None:
            continue
        found.jumps += 1
        found.light_years += stop.flown_ly
        found.carrier_jumps += stop.came_by == "carrier"
        found.carried_ly += stop.carried_ly
        found.systems.add(stop.system_id64 or "")
        found.days.setdefault(day, Day()).add(Day(light_years=stop.flown_ly, jumps=int(stop.came_by == "jump")))
        if stop.position and stop.system_id64 and stop.system_name:
            away = math.hypot(*stop.position)
            if found.farthest is None or away > found.farthest.light_years:
                found.farthest = Far(stop.system_id64, stop.system_name, day, away, stop.position[0], stop.position[2])
    # Where they set out from is on the picture only if a line starts there.
    found.lines = lines_of(stops[1:] if stops and stops[0].at is None and not (
        len(stops) > 1 and stops[1].joined) else stops)
    for sample, worth_cr, is_least in samples:
        found.samples.append((sample.species, sample.variant, sample.called, worth_cr))
        found.sampled_on.add((sample.system_id64, sample.body_id))
        if (day := _day_of(day_at, sample.at)) is not None:
            found.days.setdefault(day, Day()).add(Day(worth_cr=worth_cr, is_least=is_least, samples=1))
    found.walked = set(lines.stood)
    for row in walked:
        place = (row["system_id64"], row["body_id"])
        stood = before_them.stood(row["was_walked"], row["was_walked_at"], row["been_down_at"])
        if stood is None:
            found.walked_unknown.add(place)
        # Not once more for one they had stood on before those days.
        elif not stood and row["been_down_at"] is not None and row["been_down_at"].date() >= days.first - dt.timedelta(1):
            found.walked_first.add(place)
    return found


def together(parts: Sequence[Part]) -> Part:
    """Several commanders as one. A system both were at is one, and so is a planet both
    stood on and a star that was new to both: side by side the game says so to each. What
    they scanned and mapped is added up."""
    if len(parts) == 1:
        return parts[0]
    whole = Part()
    for part in parts:
        for name in ("jumps", "light_years", "carrier_jumps", "carried_ly", "bodies", "mapped", "sold_samples_cr",
                     "sold_scans_cr"):
            setattr(whole, name, getattr(whole, name) + getattr(part, name))
        for name in ("systems", "first_discoveries", "walked", "walked_first", "walked_unknown", "sampled_on"):
            getattr(whole, name).update(getattr(part, name))
        whole.samples.extend(part.samples)
        for day, came_to in part.days.items():
            whole.days.setdefault(day, Day()).add(came_to)
        if part.farthest and (whole.farthest is None or part.farthest.light_years > whole.farthest.light_years):
            whole.farthest = part.farthest
        whole.read_to = max(filter(None, (whole.read_to, part.read_to)), default=None)
    return whole


def best_day(days: Mapping[dt.date, Day]) -> tuple[dt.date, Day] | None:
    """The one with the most worth of samples; with none, the one they flew farthest. A day
    with neither is no best day: on a carrier they were carried."""
    good = [(day, came_to) for day, came_to in days.items() if came_to.samples or came_to.light_years]
    if not good:
        return None
    return max(good, key=lambda one: (one[1].worth_cr, one[1].samples, one[1].light_years, one[0]))


def life(samples: Iterable[tuple[str, str, str | None, int]],
         pictures: Mapping[str, codex_pictures.Picture]) -> list[dict[str, Any]]:
    """The samples by kind of life, the most first, each kind with its species and
    a player's picture of the one there was most of, where the site has one."""
    kinds: dict[str, dict[str, Any]] = {}
    for species, variant, called, worth_cr in samples:
        known = codex.SPECIES.get(species, {})
        name = known.get("name") or called or "A species with no name"
        kind = kinds.setdefault(known.get("genus") or name.split(" ")[0], {"worth_cr": 0, "species": {}})
        kind["worth_cr"] += worth_cr
        kind["species"].setdefault((species, name), Counter())[variant] += 1
    found = []
    for name, kind in kinds.items():
        each = sorted(kind["species"].items(), key=lambda one: (-one[1].total(), one[0][1]))
        picture = next((one for (species, _), colours in each if (
            one := _picture(pictures, species, [colour for colour, _ in colours.most_common()]))), None)
        found.append({"name": name, "samples": sum(colours.total() for _, colours in each),
                      "worth_cr": kind["worth_cr"], "picture": picture,
                      "species": [{"name": called, "samples": colours.total()} for (_, called), colours in each]})
    return sorted(found, key=lambda one: (-one["samples"], -one["worth_cr"], one["name"]))


def _picture(pictures: Mapping[str, codex_pictures.Picture], species: str,
             variants: Sequence[str]) -> codex_pictures.Picture | None:
    """In the colour they found most, or else in any."""
    return next((pictures[one] for one in (*variants, species, *sorted(
        one for one in pictures if species and one.startswith(f"{species}_"))) if one in pictures), None)


# -- reading ------------------------------------------------------------------------------------


class Held(NamedTuple):
    at: float
    # The member's count of new journal lines then, and the days they had in it.
    count: int
    flown: tuple[str, ...]
    part: Part


_kept: OrderedDict[tuple[uuid.UUID, uuid.UUID, str, str], Held] = OrderedDict()
_reading = asyncio.Lock()


def _still_good(key: tuple[uuid.UUID, uuid.UUID, str, str], flown: tuple[str, ...]) -> Part | None:
    held = _kept.get(key)
    if held is None or held.flown != flown:
        return None
    unchanged = changes.count(key[0], changes.FLOWN) == held.count
    return held.part if time.monotonic() - held.at < (KEPT_FOR if unchanged else KEPT_WHILE_FLYING) else None


async def _part(pool: asyncpg.Pool, account_id: uuid.UUID, commander_id: uuid.UUID, period: str, zone: str,
                flown: tuple[str, ...]) -> Part:
    """What one commander's lines come to, kept or read now. ``flown``: the days they
    have in it, as the flight log says them now."""
    key = (account_id, commander_id, period, zone)
    if (good := _still_good(key, flown)) is not None:
        return good
    async with _reading:
        # Two tabs ask at once: the second finds it here.
        if (good := _still_good(key, flown)) is not None:
            return good
        count = changes.count(account_id, changes.FLOWN)
        part = await _read(pool, account_id, commander_id, days_of(period), zone)
        _kept[key] = Held(time.monotonic(), count, flown, part)
        _kept.move_to_end(key)
        while len(_kept) > KEPT_MOST:
            _kept.popitem(last=False)
        return part


async def _read(pool: asyncpg.Pool, account_id: uuid.UUID, commander_id: uuid.UUID, days: Days, zone: str) -> Part:
    lines, known_before = Lines(), set[Place]()
    started: dt.datetime | None = None
    tomorrow = dt.datetime.now(dt.timezone.utc).date() + dt.timedelta(days=1)
    for month in months(days):
        if month.first > tomorrow:
            break
        async with pool.acquire() as conn:
            rows = await conn.fetch(LINES_SQL, account_id, commander_id, list(KINDS), month.first, month.last, zone,
                                    MONTH_MAX + 1, timeout=flight_log.QUERY_TIMEOUT_SECONDS)
            if len(rows) > MONTH_MAX:
                raise TooLong
            # Thousands of lines take the processor a while: not on the thread that
            # answers everybody else.
            await asyncio.to_thread(lines.take, rows)
            if rows and started is None:
                started = rows[0]["event_timestamp"]
                known_before = await _scanned_before(conn, account_id, commander_id, lines.new, started)
    async with pool.acquire() as conn:
        limit = flight_log.QUERY_TIMEOUT_SECONDS
        before = await conn.fetchrow(
            flight_log.BEFORE_SQL, account_id, commander_id, list(JUMPS), lines.jumps[0]["event_timestamp"],
            timeout=limit) if lines.jumps else None
        planets = sorted(lines.stood)
        walked = await conn.fetch(before_them.WALKED_SQL, account_id, [one[0] for one in planets],
                                  [one[1] for one in planets], timeout=limit) if planets else []
        finished = my_samples.carried(lines.organic).samples
        numbers = sorted({int(one.system_id64) for one in finished
                          if one.system_id64.isdigit() and int(one.system_id64) <= flight_log.BIGGEST_ID})
        lived_in = await conn.fetch(my_samples.LIVED_IN_SQL, numbers, timeout=limit) if numbers else []
    read = Read({}, {}, {}, (), lived_in=frozenset(str(row["system_id64"]) for row in lived_in),
                walked=before_them.walked_from(walked))
    worth = [(one, my_samples.worth_of([one], read), my_samples.is_least([one], read)) for one in finished]
    return await asyncio.to_thread(part_from, lines, before, known_before, worth, walked, days)


async def _scanned_before(conn: Any, account_id: uuid.UUID, commander_id: uuid.UUID, new: Iterable[Place],
                          at: dt.datetime) -> set[Place]:
    """Those of these bodies that the commander had scanned before."""
    asked, found = sorted(new), set[Place]()
    for start in range(0, len(asked), LOOKED_UP):
        some = asked[start:start + LOOKED_UP]
        found.update((row["system_id64"], row["body_id"]) for row in await conn.fetch(
            flight_log.SCANNED_BEFORE_SQL, account_id, commander_id, [one[0] for one in some], [one[1] for one in some],
            at, timeout=flight_log.QUERY_TIMEOUT_SECONDS))
    return found


async def built(conn: Any, account_id: uuid.UUID, galaxy_schema: Optional[str], days: Days,
                journal_fid: Optional[str]) -> Optional[dict[str, Any]]:
    """The member's builds that were finished in those days, by system, and who lives
    there now. By the game's clock: a day begins at midnight UTC. None where Haul is
    not there."""
    if not await builds.ready(conn):
        return None
    readings = await builds.newest_readings(conn, account_id, galaxy_schema)
    claimed = await claims.claimed(conn, account_id)
    took = {row["market_id"]: sum(int(need["required"]) for need in (
        json.loads(row["needs"]) if isinstance(row["needs"], str) else row["needs"])) for row in readings}
    done = [site for site in await builds.sites(conn, account_id, galaxy_schema, readings)
            if site.state == "complete" and site.finished_at and site.system_id64 is not None
            and days.first <= site.finished_at.astimezone(dt.timezone.utc).date() <= days.last
            and (claimed is None or site.system_id64 in claimed)
            and (journal_fid is None or site.journal_fid == journal_fid)]
    systems = sorted({site.system_id64 for site in done if site.system_id64 is not None})
    people = await factions.people_now(conn, account_id, systems) if systems and await factions.ready(conn) else {}
    places = []
    for system in systems:
        here = [site for site in done if site.system_id64 == system]
        places.append({
            "system_id64": str(system), "system_name": next((site.system_name for site in here if site.system_name), None),
            "builds": len(here), "ports": sum(site.becomes_port is True for site in here),
            "names": [site.site_name for site in here if site.site_name],
            "people": people[system][0] if system in people else None})
    places.sort(key=lambda one: (-(one["people"] or 0), -one["builds"], one["system_name"] or ""))
    return {"builds": len(done), "ports": sum(one["ports"] for one in places),
            "tonnes": sum(took.get(site.market_id, 0) for site in done),
            "people": sum(one["people"] or 0 for one in places), "systems": places}


def answer(period: str, zone: str, commanders: Sequence[Mapping[str, Any]], commander_id: uuid.UUID | None,
           parts: Mapping[str, Part], pictures: Mapping[str, codex_pictures.Picture],
           made: Optional[dict[str, Any]]) -> dict[str, Any]:
    """What the page is given. ``commanders`` are all of the member's, each with the
    days they have something on, and ``parts`` what those asked for came to."""
    asked = days_of(period)
    flown = sorted({day for one in commanders if one["commander_id"] in parts for day in one["days"]
                    if asked.first.isoformat() <= day <= asked.last.isoformat()})
    whole = together(list(parts.values())) if parts else Part()
    best = best_day(whole.days)
    every_day = {day for one in commanders for day in one["days"]}
    return {
        "period": period,
        "time_zone": zone,
        "periods": sorted({day[:length] for day in every_day for length in (4, 7)}, reverse=True),
        "commanders": [{key: one[key] for key in ("commander_id", "journal_fid", "name")} for one in commanders],
        "commander_id": commander_id and str(commander_id),
        "first_day": flown[0] if flown else None,
        "last_day": flown[-1] if flown else None,
        "days_flown": len(flown),
        "read_to": whole.read_to,
        "jumps": whole.jumps,
        "light_years": round(whole.light_years),
        "carrier_jumps": whole.carrier_jumps,
        "carried_ly": round(whole.carried_ly),
        "systems": len(whole.systems),
        "bodies": whole.bodies,
        "mapped": whole.mapped,
        "first_discoveries": len(whole.first_discoveries),
        "walked": len(whole.walked),
        "walked_first": len(whole.walked_first),
        "walked_unknown": len(whole.walked_unknown - whole.walked_first),
        "samples": len(whole.samples),
        "sampled_on": len(whole.sampled_on),
        "sampled_cr": sum(one[3] for one in whole.samples),
        "sold_samples_cr": whole.sold_samples_cr,
        "sold_scans_cr": whole.sold_scans_cr,
        "life": life(whole.samples, pictures),
        "best_day": best and {"day": best[0], "samples": best[1].samples, "worth_cr": best[1].worth_cr,
                              "worth_is_least": best[1].is_least,
                              "light_years": round(best[1].light_years), "jumps": best[1].jumps},
        "farthest": whole.farthest and {
            "system_id64": whole.farthest.system_id64, "system_name": whole.farthest.system_name,
            "day": whole.farthest.day, "light_years": round(whole.farthest.light_years),
            "x": round(whole.farthest.x), "z": round(whole.farthest.z)},
        "routes": [{"commander_id": one, "lines": part.lines} for one, part in parts.items() if part.lines],
        "built": made,
    }


async def year(pool: asyncpg.Pool, account_id: uuid.UUID, period: str, commander_id: uuid.UUID | None, zone: str,
               galaxy_schema: Optional[str]) -> dict[str, Any]:
    """A year or a month of the member's, for all of their commanders or for one."""
    log = await flight_log.days(pool, account_id, zone)
    zone, commanders = log["time_zone"], log["commanders"]
    whose = [one for one in commanders if commander_id is None or one["commander_id"] == str(commander_id)]
    if commander_id is not None and not whose:
        raise NotTheirs
    days = days_of(period)
    parts = {}
    for one in whose:
        if flown := tuple(day for day in one["days"] if days.first.isoformat() <= day <= days.last.isoformat()):
            parts[one["commander_id"]] = await _part(
                pool, account_id, uuid.UUID(one["commander_id"]), period, zone, flown)
    async with pool.acquire() as conn:
        pictures = await codex_pictures.listed(conn) if any(part.samples for part in parts.values()) else {}
        made = await built(conn, account_id, galaxy_schema, days, whose[0]["journal_fid"] if commander_id else None)
    return answer(period, zone, commanders, commander_id, parts, pictures, made)
