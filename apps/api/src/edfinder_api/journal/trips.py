"""A member's named trips (``v3_private.trip``, migration 046): "Trips" in the
Map page's flight log.

A trip is a name and two days, of one commander. It may have no last day yet:
it is still going. Trips may overlap, so that a week away can stand inside a
long expedition. Days are the ones the flight log has (journal/flight_log.py):
the member's own computer's, and the last one is part of the trip.

Nothing of what was done on a trip is kept. Its route and its sums are worked
out from the member's journals each time they are asked for, by the flight
log's own rules:

- Its jumps are read and made into stops by the flight log's own code, so its
  light years, and where the route is broken, are what its days say.
- A body is counted once however often it was scanned, and it is a first
  discovery when the game said nobody had found it and this commander had not
  scanned it before the trip.
- A trip can be months long. Of its jumps only the few fields the route needs
  are read, and the scans are counted by PostgreSQL and never leave it. Each
  question has the time limit the flight log's have.
- The route the map gets has at most ``MAX_ROUTE_STOPS`` stops. A longer one is
  thinned to every second, third... stop, and the answer says so. The sums are
  always of all of it.

Every statement names the account. Until migration 046 has been applied
``ready`` says no.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from functools import partial
from typing import Any

import asyncpg

from edfinder_api.exobiology.my_samples import SALES, sale_income
from edfinder_api.journal import flight_log
from edfinder_api.journal.commanders import verified_commanders
from edfinder_api.journal.firsts import JUMPS
from edfinder_api.journal.flight_log import NotTheirs, Stop

# More trips than anyone will name.
MAX_TRIPS = 200
MAX_NAME = 80
# Years of travel. A trip with more is not added up, and the answer says so.
MAX_JUMPS = 40_000
MAX_SALES = 5_000
# The most stops the map is given: a line through this many looks the same.
MAX_ROUTE_STOPS = 2_000
# Stands for the last day of a trip that is still going.
STILL_GOING = dt.date(9999, 1, 1)

# The lines of some days, as the flight log chooses a day's.
_ON_THE_TRIP = '''
          e.owner_account_id = $1
      AND e.owner_commander_id = $2
      AND e.event_type = ANY($3::text[])
      AND e.event_timestamp >= ($4::date::timestamp AT TIME ZONE $6::text) - interval '1 hour'
      AND e.event_timestamp < (($5::date + 1)::timestamp AT TIME ZONE $6::text) + interval '1 hour'
      AND (e.event_timestamp AT TIME ZONE $6::text)::date BETWEEN $4::date AND $5::date
'''

JUMPS_SQL = f'''
    SELECT e.event_type, e.event_timestamp,
           e.event_key->>'SystemAddress' AS system_id64,
           NULL::text AS body_id,
           jsonb_build_object(
               'StarSystem', e.event_payload->'StarSystem', 'StarPos', e.event_payload->'StarPos',
               'JumpDist', e.event_payload->'JumpDist') AS payload
      FROM v3_private.journal_event e
     WHERE {_ON_THE_TRIP}
     ORDER BY e.event_timestamp, e.source_offset, e.journal_event_id
     LIMIT $7
'''

SALES_SQL = f'''
    SELECT e.event_type, e.event_payload AS payload
      FROM v3_private.journal_event e
     WHERE {_ON_THE_TRIP}
     LIMIT $7
'''

SAMPLES_SQL = f'''
    SELECT count(*) AS samples
      FROM v3_private.journal_event e
     WHERE {_ON_THE_TRIP}
       AND e.event_payload->>'ScanType' = 'Analyse'
'''

# A body with no WasDiscovered was scanned before the game said so.
SCANS_SQL = f'''
    SELECT count(*) AS bodies_scanned,
           count(*) FILTER (WHERE body.new AND earlier.found IS NULL) AS first_discoveries
      FROM (
        SELECT e.event_key->>'SystemAddress' AS system_id64,
               e.event_key->>'BodyID' AS body_id,
               bool_or(e.event_payload->>'WasDiscovered' = 'false'
                       AND e.event_payload->>'WasMapped' IS DISTINCT FROM 'true') AS new,
               min(e.event_timestamp) AS first_at
          FROM v3_private.journal_event e
         WHERE {_ON_THE_TRIP}
           AND e.event_key->>'BodyID' IS NOT NULL
           AND (e.event_payload ? 'StarType' OR e.event_payload ? 'PlanetClass')
         GROUP BY 1, 2
      ) body
      LEFT JOIN LATERAL (
        SELECT true AS found
          FROM v3_private.journal_event b
         WHERE body.new
           AND b.owner_account_id = $1
           AND b.owner_commander_id = $2
           AND b.event_type = 'Scan'
           AND b.event_key->>'SystemAddress' = body.system_id64
           AND b.event_key->>'BodyID' = body.body_id
           AND b.event_timestamp < body.first_at
         LIMIT 1
      ) earlier ON TRUE
'''


class NoSuchTrip(LookupError):
    """The member has no trip of that number."""


class TooLong(ValueError):
    """The trip has more jumps than the site reads at once."""


class TooMany(ValueError):
    """The member has as many trips as the site keeps."""


@dataclass(frozen=True)
class Trip:
    trip_id: uuid.UUID
    commander_id: uuid.UUID
    name: str
    first_day: dt.date
    last_day: dt.date | None


# -- the trips themselves -----------------------------------------------------------------

async def ready(conn: Any) -> bool:
    """Whether migration 046 has made the table."""
    return bool(await conn.fetchval("SELECT to_regclass('v3_private.trip') IS NOT NULL"))


async def _is_mine(conn: Any, account_id: uuid.UUID, commander_id: uuid.UUID) -> None:
    if commander_id not in [one['commander_id'] for one in await verified_commanders(conn, account_id)]:
        raise NotTheirs


async def listed(conn: Any, account_id: uuid.UUID, commander_id: uuid.UUID | None = None) -> list[Trip]:
    """One commander's trips, or with none named every one of the member's, the
    newest first."""
    if commander_id is not None:
        await _is_mine(conn, account_id, commander_id)
    whose = [commander_id] if commander_id else [
        one['commander_id'] for one in await verified_commanders(conn, account_id)]
    return [Trip(*row.values()) for row in await conn.fetch(
        '''SELECT trip_id, commander_id, name, first_day, last_day
             FROM v3_private.trip
            WHERE owner_account_id = $1 AND commander_id = ANY($2::uuid[])
            ORDER BY first_day DESC, last_day DESC NULLS FIRST, name, trip_id''',
        account_id, whose)]


async def add(conn: Any, account_id: uuid.UUID, trip: Trip) -> None:
    """Keep a new trip. Run inside a transaction."""
    await _is_mine(conn, account_id, trip.commander_id)
    # Two at once must not both be the last there is room for.
    await conn.execute("SELECT pg_advisory_xact_lock(hashtext('trip:' || $1::text)::bigint)", str(account_id))
    if await conn.fetchval(
            'SELECT count(*) FROM v3_private.trip WHERE owner_account_id = $1', account_id) >= MAX_TRIPS:
        raise TooMany
    await conn.execute(
        '''INSERT INTO v3_private.trip (trip_id, owner_account_id, commander_id, name, first_day, last_day)
           VALUES ($1, $2, $3, $4, $5, $6)''',
        trip.trip_id, account_id, trip.commander_id, trip.name, trip.first_day, trip.last_day)


async def change(conn: Any, account_id: uuid.UUID, trip_id: uuid.UUID, name: str, first_day: dt.date,
                 last_day: dt.date | None) -> Trip:
    """Give a trip another name or other days."""
    row = await conn.fetchrow(
        '''UPDATE v3_private.trip SET name = $3, first_day = $4, last_day = $5
            WHERE owner_account_id = $1 AND trip_id = $2
        RETURNING trip_id, commander_id, name, first_day, last_day''',
        account_id, trip_id, name, first_day, last_day)
    if row is None:
        raise NoSuchTrip
    return Trip(*row.values())


async def remove(conn: Any, account_id: uuid.UUID, trip_id: uuid.UUID) -> None:
    """Forget a trip: its name and its days. The journals are not touched."""
    if not await conn.fetchval(
            'DELETE FROM v3_private.trip WHERE owner_account_id = $1 AND trip_id = $2 RETURNING true',
            account_id, trip_id):
        raise NoSuchTrip


# -- what was done on one -----------------------------------------------------------------

def route_from(stops: Sequence[Stop], most: int = MAX_ROUTE_STOPS) -> tuple[list[dict[str, Any]], int]:
    """The stops for the map, and of how many each is one: 1 for all of them.
    A stop is joined to the one before it here only when the whole way between
    them is in the journals. The last stop is always there."""
    every = max(1, -(-len(stops) // most))
    kept: list[dict[str, Any]] = []
    whole = True
    for place, stop in enumerate(stops):
        whole = whole and stop.joined
        if place % every and place != len(stops) - 1:
            continue
        kept.append({
            'system_id64': stop.system_id64,
            'system_name': stop.system_name,
            'at': stop.at.isoformat() if stop.at else None,
            'position': dict(zip('xyz', stop.position, strict=True)) if stop.position else None,
            'joined': whole and place > 0,
        })
        whole = True
    return kept, every


def trip_values(account_id: uuid.UUID, commander_id: uuid.UUID, kinds: Sequence[str], first_day: dt.date,
                last_day: dt.date | None, *more: Any, zone: str) -> list[Any]:
    return [account_id, commander_id, list(kinds), first_day, last_day or STILL_GOING, zone, *more]


async def one_trip(pool: asyncpg.Pool, account_id: uuid.UUID, trip_id: uuid.UUID, zone: str) -> dict[str, Any]:
    """One of the member's trips: its route and its sums."""
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            '''SELECT trip_id, commander_id, name, first_day, last_day FROM v3_private.trip
                WHERE owner_account_id = $1 AND trip_id = $2''', account_id, trip_id)
        if row is None:
            raise NoSuchTrip
        trip = Trip(*row.values())
        await _is_mine(conn, account_id, trip.commander_id)

        def values(kinds: Sequence[str], *more: Any) -> Any:
            return partial(_values, account_id, trip, kinds, more)

        ask = partial(flight_log._in_zone, conn)
        zone, jumps = await ask(zone, JUMPS_SQL, values(JUMPS, MAX_JUMPS + 1))
        if len(jumps) > MAX_JUMPS:
            raise TooLong
        _, scans = await ask(zone, SCANS_SQL, values(['Scan']))
        _, samples = await ask(zone, SAMPLES_SQL, values(['ScanOrganic']))
        _, sales = await ask(zone, SALES_SQL, values(SALES, MAX_SALES))
        before = await conn.fetchrow(
            flight_log.BEFORE_SQL, account_id, trip.commander_id, list(JUMPS), jumps[0]['event_timestamp'],
            timeout=flight_log.QUERY_TIMEOUT_SECONDS) if jumps else None
    return {
        'trip': trip,
        'time_zone': zone,
        # A long trip takes the processor a while: not on the thread that answers
        # everybody else.
        **await asyncio.to_thread(sums_from, jumps, before),
        'bodies_scanned': scans[0]['bodies_scanned'],
        'first_discoveries': scans[0]['first_discoveries'],
        'samples': samples[0]['samples'],
        'earned_cr': sum(sale_income(one['event_type'], one['payload']) for one in sales),
    }


def _values(account_id: uuid.UUID, trip: Trip, kinds: Sequence[str], more: Sequence[Any], zone: str) -> list[Any]:
    return trip_values(account_id, trip.commander_id, kinds, trip.first_day, trip.last_day, *more, zone=zone)


def sums_from(jumps: Sequence[Any], before: Any) -> dict[str, Any]:
    """The jumps as the page gets them, by the flight log's rules. ``before``
    is the last jump before the trip: where it set out from."""
    stops = flight_log.stops_from(jumps, before)
    flight_log.join(stops)
    flown = [stop for stop in stops if stop.came_by]
    # Where the trip set out from is on the map only if a line starts there.
    if stops and stops[0].at is None and not (len(stops) > 1 and stops[1].joined):
        stops = stops[1:]
    route, every = route_from(stops)
    return {
        'jumps': len(flown),
        'light_years': round(sum(stop.distance_ly or 0 for stop in flown), 1),
        'systems': len({stop.system_id64 for stop in flown}),
        'route': route,
        'one_in': every,
    }
