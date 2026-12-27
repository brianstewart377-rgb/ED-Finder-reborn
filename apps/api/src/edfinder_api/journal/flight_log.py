"""The flight log: a commander's own travels, a day at a time, from the member's
own journals; or those of all the member's commanders together, each stop with
whose it is. The Map page's "Flight log".

Two questions: which days have anything in them, and what happened on one.

- A day is a day where the member is. The game writes UTC, so the page names
  its time zone and PostgreSQL works out the days, clock changes and all.
- The list of days steps from each day to the one before it by
  journal_event_commander_time_idx, so it reads about one line a day, however
  long the record is. One day reads that day's lines by the same index.
- A stop is a system the member came to, or did something in. What was done
  there is what follows in the journal until the next jump.
- The route joins two stops only where the jump's own length agrees with how
  far apart they are. Where it does not, some of the journals are missing (or
  a carrier moved while the member was away), and no line is drawn. Where it is
  sure that a time of play is missing (journal/holes.py), the log says from when
  to when, also over a night. Where a carrier may have moved them, it says so
  only when a sale of samples never seen here proves that lines are missing, and
  calls it likely.
- Light years are those the member flew. What a carrier carried them is a sum of its
  own: the game counts such a jump among a commander's jumps, and not one light
  year of it.
- A body counts as the member's first discovery when the game said nobody had
  found it (journal/firsts.py, ``nobody_had_found``) and this commander had not
  scanned it on an earlier day: until the scans are sold, the game says the same
  at every visit.
- A death is told where the member was, with what went unsold with it where
  the journals say (exobiology/my_samples.py). Who did it is not read, and
  neither is what coming back cost: members were told that ED-Finder is sent
  that they died and whether they kept their ship, and no more.
- The table keeps only the first of two equal lines about a mapped planet or a
  sample (journal/identity.py), so doing either again does not show.
"""
from __future__ import annotations

import datetime as dt
import math
import uuid
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from functools import partial
from typing import Any

import asyncpg

from edfinder_api.exobiology.my_samples import SALES, Lost, lost_in, proven, sale_income
from edfinder_api.journal.commanders import verified_commanders
from edfinder_api.journal.firsts import JUMPS, QUERY_TIMEOUT_SECONDS, nobody_had_found
from edfinder_api.journal.holes import LONGEST_CARRIER_JUMP_LY, SAME_LENGTH_LY, Hole, Position, holes_in, position_of

UTC_ZONE = 'UTC'
# What puts a day in the log.
_EVENT_TYPES = (*JUMPS, 'Scan', 'SAAScanComplete', 'ScanOrganic', *SALES, 'Died')
# More days than the game is old, by far, and more lines than one day has.
MAX_DAYS = 10_000
MAX_EVENTS = 20_000
BIGGEST_ID = (1 << 63) - 1
SOL_ID64 = 10477373803

# Where the clocks change at midnight, a day starts twice or not at all. So the
# index is asked for an hour more, and the date itself decides.
DAYS_SQL = '''
    WITH RECURSIVE days AS (
        (SELECT (e.event_timestamp AT TIME ZONE $4::text)::date AS day
           FROM v3_private.journal_event e
          WHERE e.owner_account_id = $1
            AND e.owner_commander_id = $2
            AND e.event_type = ANY($3::text[])
          ORDER BY e.event_timestamp DESC
          LIMIT 1)
        UNION ALL
        SELECT earlier.day
          FROM days
         CROSS JOIN LATERAL (
            SELECT (e.event_timestamp AT TIME ZONE $4::text)::date AS day
              FROM v3_private.journal_event e
             WHERE e.owner_account_id = $1
               AND e.owner_commander_id = $2
               AND e.event_type = ANY($3::text[])
               AND e.event_timestamp < (days.day::timestamp AT TIME ZONE $4::text) + interval '1 hour'
               AND (e.event_timestamp AT TIME ZONE $4::text)::date < days.day
             ORDER BY e.event_timestamp DESC
             LIMIT 1
         ) earlier
    )
    SELECT day FROM days LIMIT $5
'''

EVENTS_SQL = '''
    SELECT e.event_type, e.event_timestamp,
           e.event_key->>'SystemAddress' AS system_id64,
           e.event_key->>'BodyID' AS body_id,
           CASE WHEN e.event_type = 'Died' THEN '{}'::jsonb ELSE e.event_payload END AS payload
      FROM v3_private.journal_event e
     WHERE e.owner_account_id = $1
       AND e.owner_commander_id = $2
       AND e.event_type = ANY($3::text[])
       AND e.event_timestamp >= ($4::date::timestamp AT TIME ZONE $5::text) - interval '1 hour'
       AND e.event_timestamp < (($4::date + 1)::timestamp AT TIME ZONE $5::text) + interval '1 hour'
       AND (e.event_timestamp AT TIME ZONE $5::text)::date = $4::date
     ORDER BY e.event_timestamp, e.source_offset, e.journal_event_id
     LIMIT $6
'''

# Where the day began: the last jump before its first line.
BEFORE_SQL = '''
    SELECT e.event_type, e.event_timestamp,
           e.event_key->>'SystemAddress' AS system_id64,
           NULL::text AS body_id,
           e.event_payload AS payload
      FROM v3_private.journal_event e
     WHERE e.owner_account_id = $1
       AND e.owner_commander_id = $2
       AND e.event_type = ANY($3::text[])
       AND e.event_timestamp < $4::timestamptz
     ORDER BY e.event_timestamp DESC
     LIMIT 1
'''

# Of these bodies, the ones this commander had scanned before.
SCANNED_BEFORE_SQL = '''
    SELECT asked.system_id64, asked.body_id
      FROM unnest($3::text[], $4::text[]) AS asked(system_id64, body_id)
     CROSS JOIN LATERAL (
        SELECT 1
          FROM v3_private.journal_event e
         WHERE e.owner_account_id = $1
           AND e.owner_commander_id = $2
           AND e.event_type = 'Scan'
           AND e.event_key->>'SystemAddress' = asked.system_id64
           AND e.event_key->>'BodyID' = asked.body_id
           AND e.event_timestamp < $5::timestamptz
         LIMIT 1
     ) earlier
'''


def systems_sql(schema: str) -> str:
    """What the galaxy says of the systems. ``schema`` is checked by
    v3_schema.current_generation_schema."""
    return f'''
        SELECT s.id64, s.name, s.x_ly, s.y_ly, s.z_ly, star.spectral_class
          FROM {schema}.systems s
          LEFT JOIN LATERAL (
            SELECT b.spectral_class
              FROM {schema}.bodies b
             WHERE b.system_id64 = s.id64
               AND b.is_main_star
             ORDER BY b.body_pk
             LIMIT 1
          ) star ON TRUE
         WHERE s.id64 = ANY($1::bigint[])
    '''


Row = Mapping[str, Any]


@dataclass
class Stop:
    """One system on one visit. ``at`` is the arrival, or the first thing done
    there when the journals have no arrival that day. None: nothing was done
    there, it is only where the day began."""

    system_id64: str | None
    system_name: str | None
    at: dt.datetime | None
    came_by: str | None = None
    distance_ly: float | None = None
    position: Position | None = None
    star_class: str | None = None
    # Whether the route comes here from the stop before it.
    joined: bool = False
    scanned: set[str] = field(default_factory=set)
    mapped: set[str] = field(default_factory=set)
    discovered: set[str] = field(default_factory=set)
    # The species finished here, by planet and species.
    samples: dict[tuple[str | None, str | None], str] = field(default_factory=dict)
    sold_samples_cr: int = 0
    sold_scans_cr: int = 0
    # Each death here, and what it took; None where that is not known.
    deaths: dict[dt.datetime, Lost | None] = field(default_factory=dict)
    # A time of play that is not in the journals, before they were here or after.
    hole_before: Hole | None = None
    hole_after: Hole | None = None

    def add_sample(self, body: str | None, line: Mapping[str, Any]) -> None:
        """The third scan of three: the sample is whole. One lost with a death and taken
        again on the same planet is still one."""
        self.samples[body, _text(line.get('Species'))] = _text(line.get('Species_Localised')) or 'A species with no name'

    @property
    def flown_ly(self) -> float:
        """How far they flew to come here, in a ship."""
        return self.distance_ly or 0.0 if self.came_by == 'jump' else 0.0

    @property
    def carried_ly(self) -> float:
        """How far a carrier carried them, where that is known."""
        return self.distance_ly or 0.0 if self.came_by == 'carrier' else 0.0


def _text(value: object) -> str | None:
    return value.strip() or None if isinstance(value, str) else None


def _length(value: object) -> float | None:
    return float(value) if type(value) in (int, float) and 0 <= value < 100_000 else None  # type: ignore[operator]


def _stop(row: Row) -> Stop:
    line, jump = row['payload'], row['event_type'] in JUMPS
    return Stop(
        row['system_id64'], _text(line.get('StarSystem')) or _text(line.get('SystemName')), row['event_timestamp'],
        came_by={'FSDJump': 'jump', 'CarrierJump': 'carrier'}.get(row['event_type']),
        distance_ly=_length(line.get('JumpDist')) if jump else None,
        position=position_of(line.get('StarPos')) if jump else None,
        star_class=_text(line.get('StarClass')) if jump else None)


def stops_from(rows: Iterable[Row], before: Row | None = None) -> list[Stop]:
    """The day's lines, oldest first, as the places the member was in.
    ``before`` is the last jump before them: where the day began."""
    stops = []
    if before is not None:
        stops.append(_stop(before))
        stops[0].at = stops[0].came_by = stops[0].distance_ly = None
    for row in rows:
        kind, line = row['event_type'], row['payload']
        if kind in JUMPS:
            stops.append(_stop(row))
            continue
        # A sale names no system: it was made where the member was.
        where = row['system_id64']
        finished = kind == 'ScanOrganic' and line.get('ScanType') == 'Analyse'
        if finished and stops and where != stops[-1].system_id64:
            # The game writes the last line of a sample when the tool is next in the hand, which can
            # be in the next system. They were not back where the plant is: it is a sample of that stop.
            place = next((number for number in reversed(range(len(stops))) if stops[number].system_id64 == where), None)
            if place is None:
                # No other line has them there. It was before they came to where they are.
                place = len(stops) - 1
                stops.insert(place, _stop(row))
                stops[place].at = None
            # They are in the system they are in at that moment, if no line of the day has said so yet.
            stops[-1].at = stops[-1].at or row['event_timestamp']
            stops[place].at = stops[place].at or stops[place + 1].at or row['event_timestamp']
            stops[place].add_sample(row['body_id'], line)
            continue
        if not stops or (where is not None and where != stops[-1].system_id64):
            stops.append(_stop(row))
        stop = stops[-1]
        stop.at = stop.at or row['event_timestamp']
        body = row['body_id']
        if kind == 'Scan' and body is not None and ('StarType' in line or 'PlanetClass' in line):
            stop.scanned.add(body)
            if nobody_had_found(line.get('WasDiscovered'), line.get('WasMapped'), line.get('ScanType')):
                stop.discovered.add(body)
            if line.get('DistanceFromArrivalLS') == 0:
                stop.star_class = _text(line.get('StarType')) or stop.star_class
        elif kind == 'SAAScanComplete' and body is not None:
            stop.mapped.add(body)
        elif finished:
            stop.add_sample(body, line)
        elif kind == 'SellOrganicData':
            stop.sold_samples_cr += sale_income(kind, line)
        elif kind in SALES:
            stop.sold_scans_cr += sale_income(kind, line)
        elif kind == 'Died':
            stop.deaths[row['event_timestamp']] = None
        stop.system_name = stop.system_name or _text(line.get('StarSystem'))
    return stops


def tell_what_was_lost(stops: Iterable[Stop], losses: Mapping[dt.datetime, Lost | None]) -> None:
    for stop in stops:
        stop.deaths = {at: losses.get(at) for at in stop.deaths}


def tell_the_holes(stops: Sequence[Stop], holes: Iterable[Hole]) -> None:
    """Puts each hole before the first stop after it; one the day ended in,
    after the last."""
    timed = [stop for stop in stops if stop.at is not None]
    for hole in holes:
        after = next((stop for stop in timed if stop.at is not None and stop.at >= hole.end), None)
        if after is not None:
            after.hole_before = hole
        elif timed:
            timed[-1].hole_after = hole


def only_first_scans(stops: Sequence[Stop], before: frozenset[tuple[str, str]]) -> None:
    """Takes away the discoveries that were made at an earlier stop, or on an
    earlier day (``before``)."""
    known = set(before)
    for stop in stops:
        mine = {(stop.system_id64 or '', body) for body in stop.discovered}
        stop.discovered = {body for system, body in mine - known}
        known |= {(stop.system_id64 or '', body) for body in stop.scanned}


def join(stops: Sequence[Stop]) -> None:
    """Which stops the route joins, and how far a carrier went."""
    for before, stop in zip(stops, stops[1:], strict=False):
        if stop.position is None or before.position is None or stop.came_by is None:
            # Nothing was flown to a stop with no arrival.
            continue
        apart = math.dist(before.position, stop.position)
        if stop.came_by == 'carrier':
            stop.joined = apart <= LONGEST_CARRIER_JUMP_LY
            stop.distance_ly = round(apart, 2) if stop.joined else None
        else:
            stop.joined = stop.distance_ly is not None and abs(apart - stop.distance_ly) <= SAME_LENGTH_LY


def _hole(hole: Hole | None) -> dict[str, Any] | None:
    return hole and {'from_at': hole.start.isoformat(), 'to_at': hole.end.isoformat(), 'sure': hole.sure}


def how_far(stops: Sequence[Stop]) -> dict[str, float]:
    """The jumps, as the game counts them, with how many of them were a carrier's; and
    how far they flew, and were carried."""
    return {
        'jumps': sum(stop.came_by is not None for stop in stops),
        'light_years': round(sum(stop.flown_ly for stop in stops), 1),
        'carrier_jumps': sum(stop.came_by == 'carrier' for stop in stops),
        'carried_ly': round(sum(stop.carried_ly for stop in stops), 1),
    }


def day_from(stops: list[Stop], commander_id: uuid.UUID) -> dict[str, Any]:
    """One commander's stops as the page gets them, with the day's totals."""
    join(stops)
    # Where the day began, if nothing was done there and no line starts there.
    if stops and stops[0].at is None and not (len(stops) > 1 and stops[1].joined):
        stops = stops[1:]
    return {
        **how_far(stops),
        'bodies_scanned': len({(stop.system_id64, body) for stop in stops for body in stop.scanned}),
        'earned_cr': sum(stop.sold_samples_cr + stop.sold_scans_cr for stop in stops),
        'stops': [{
            'commander_id': str(commander_id),
            'system_id64': stop.system_id64,
            'system_name': stop.system_name,
            'at': stop.at.isoformat() if stop.at else None,
            'came_by': stop.came_by,
            'distance_ly': stop.distance_ly,
            'position': dict(zip('xyz', stop.position, strict=True)) if stop.position else None,
            'star_class': stop.star_class,
            'joined': stop.joined,
            'first_discoveries': len(stop.discovered),
            'bodies_scanned': len(stop.scanned),
            'bodies_mapped': len(stop.mapped),
            'samples': list(stop.samples.values()),
            'sold_samples_cr': stop.sold_samples_cr,
            'sold_scans_cr': stop.sold_scans_cr,
            'deaths': [{
                'at': at.isoformat(),
                'lost': took and {'samples': took.samples, 'bodies': took.bodies, 'worth_cr': took.worth_cr,
                                  'older': took.older},
            } for at, took in stop.deaths.items()],
            'hole_before': _hole(stop.hole_before),
            'hole_after': _hole(stop.hole_after),
        } for stop in stops],
    }


def everybodys(days: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """The same day of several commanders as one: the totals are the sums, and
    the stops are in the order of the clock. Whether the route comes to a stop
    is still said of the stop before it of the same commander."""
    timed = []
    for whose, day in enumerate(days):
        stops = day['stops']
        for place, stop in enumerate(stops):
            # Where the day began has no time: it goes before what came next.
            at = stop['at'] or next((one['at'] for one in stops[place:] if one['at']), '')
            timed.append(((at, whose, place), stop))
    return {
        **{key: sum(day[key] for day in days) for key in ('jumps', 'carrier_jumps', 'bodies_scanned', 'earned_cr')},
        **{key: round(sum(day[key] for day in days), 1) for key in ('light_years', 'carried_ly')},
        'stops': [stop for _, stop in sorted(timed, key=lambda one: one[0])],
    }


# -- reading ------------------------------------------------------------------------------


class NotTheirs(LookupError):
    """The commander asked about is not one of the member's."""


async def _in_zone(
    conn: asyncpg.Connection, zone: str, statement: str, values: Callable[[str], list[Any]],
) -> tuple[str, list[Any]]:
    """Runs a statement in the member's time zone, and says which it was: a
    browser can name one PostgreSQL does not know, and then it is UTC."""
    try:
        return zone, await conn.fetch(statement, *values(zone), timeout=QUERY_TIMEOUT_SECONDS)
    except asyncpg.InvalidParameterValueError:
        return UTC_ZONE, await conn.fetch(statement, *values(UTC_ZONE), timeout=QUERY_TIMEOUT_SECONDS)


def days_values(account_id: uuid.UUID, commander_id: uuid.UUID, zone: str) -> list[Any]:
    return [account_id, commander_id, list(_EVENT_TYPES), zone, MAX_DAYS]


def events_values(account_id: uuid.UUID, commander_id: uuid.UUID, day: dt.date, zone: str) -> list[Any]:
    return [account_id, commander_id, list(_EVENT_TYPES), day, zone, MAX_EVENTS]


async def days(pool: asyncpg.Pool, account_id: uuid.UUID, zone: str) -> dict[str, Any]:
    """The member's commanders, each with the days they have something on,
    newest first."""
    found = []
    async with pool.acquire() as conn:
        for one in await verified_commanders(conn, account_id):
            zone, rows = await _in_zone(conn, zone, DAYS_SQL, partial(days_values, account_id, one['commander_id']))
            found.append({'commander_id': str(one['commander_id']), 'journal_fid': one['journal_fid'],
                          'name': one['commander_name'], 'days': [row['day'].isoformat() for row in rows]})
    return {'commanders': found, 'time_zone': zone}


async def _stops_of(
    conn: asyncpg.Connection, account_id: uuid.UUID, commander_id: uuid.UUID, day: dt.date, zone: str,
) -> tuple[str, list[Stop]]:
    """Where one commander was on one day, by their journals; and the zone."""
    zone, rows = await _in_zone(conn, zone, EVENTS_SQL, partial(events_values, account_id, commander_id, day))
    if not rows:
        return zone, []
    first_at = rows[0]['event_timestamp']
    before = await conn.fetchrow(
        BEFORE_SQL, account_id, commander_id, list(JUMPS), first_at, timeout=QUERY_TIMEOUT_SECONDS)
    stops = stops_from(rows, before)
    new = sorted({(stop.system_id64, body) for stop in stops for body in stop.discovered if stop.system_id64})
    seen = await conn.fetch(
        SCANNED_BEFORE_SQL, account_id, commander_id, [one[0] for one in new], [one[1] for one in new],
        first_at, timeout=QUERY_TIMEOUT_SECONDS) if new else []
    only_first_scans(stops, frozenset((row['system_id64'], row['body_id']) for row in seen))
    # Few days have one, so few days ask for more than their own lines.
    if deaths := [at for stop in stops for at in stop.deaths]:
        tell_what_was_lost(stops, await lost_in(conn, account_id, commander_id, deaths))
    try:
        holes = await proven(conn, account_id, commander_id, await holes_in(
            conn, account_id, commander_id, first_at, rows[-1]['event_timestamp']))
    except (asyncpg.QueryCanceledError, TimeoutError):
        # The day is what was asked for: it is shown without.
        holes = []
    tell_the_holes(stops, holes)
    return zone, stops


async def one_day(
    pool: asyncpg.Pool, account_id: uuid.UUID, commander_id: uuid.UUID | None, day: dt.date, zone: str,
    galaxy_schema: str | None,
) -> dict[str, Any]:
    """What one of the member's commanders did on one day; with none named, all
    of them."""
    async with pool.acquire() as conn:
        whose = [one['commander_id'] for one in await verified_commanders(conn, account_id)]
        if commander_id is not None:
            if commander_id not in whose:
                raise NotTheirs
            whose = [commander_id]
        flown: list[tuple[uuid.UUID, list[Stop]]] = []
        for one in whose:
            zone, stops = await _stops_of(conn, account_id, one, day, zone)
            flown.append((one, stops))
        every = [stop for _, stops in flown for stop in stops]
        numbers = sorted({int(stop.system_id64) for stop in every if stop.system_id64})
        known = await conn.fetch(
            systems_sql(galaxy_schema), [one for one in numbers if one <= BIGGEST_ID],
            timeout=QUERY_TIMEOUT_SECONDS) if galaxy_schema and numbers else []
    fill_in(every, known)
    return {'commander_id': str(commander_id) if commander_id else None, 'time_zone': zone, 'day': day.isoformat(),
            **everybodys([day_from(stops, one) for one, stops in flown])}


def fill_in(stops: Iterable[Stop], known: Iterable[Row]) -> None:
    """What the journals left out and the galaxy knows. The journals' own word
    comes first."""
    systems = {str(row['id64']): row for row in known}
    for stop in stops:
        row = systems.get(stop.system_id64 or '')
        if row is None:
            continue
        stop.system_name = stop.system_name or row['name']
        stop.star_class = stop.star_class or row['spectral_class']
        place = (float(row['x_ly']), float(row['y_ly']), float(row['z_ly']))
        # A place that is not known is kept as Sol's.
        if stop.position is None and (any(place) or row['id64'] == SOL_ID64):
            stop.position = place
