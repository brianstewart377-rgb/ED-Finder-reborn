"""What the member has done in each of many systems, from their own journals.

The Map page asks it of the stars around a chosen system and of Find's
results, and Find of the results it shows: one question for all of them.
(One system, body by body, is in firsts.py.)

A system the journals do not mention is left out of the answer. That is not
"never visited": the journal of that day may not have been uploaded.
"Every body scanned" is the game's own line for it (FSSAllBodiesFound), never
a count that happens to match.

Each system asked about is looked up by itself, by journal_event_system_idx,
so the size of the member's whole record does not matter. The same lines are
grouped twice, once as a whole and once by commander: where the account has more
than one, the visits are said of each (``by_commander``).
"""
from __future__ import annotations

import uuid
from collections.abc import Sequence
from typing import Any

import asyncpg

from edfinder_api.find_inputs import known_bodies_sql
from edfinder_api.journal.firsts import JUMPS, QUERY_TIMEOUT_SECONDS, TRAVEL, names_to_tell_apart

MAX_SYSTEMS = 500
_EVENT_TYPES = (*TRAVEL, 'FSSAllBodiesFound', 'Scan')

# Scans of belts and rings are left out of the count: only a star's scan has a
# StarType, and only a planet's a PlanetClass.
HISTORY_SQL = '''
    SELECT asked.id AS system_id64, found.*
      FROM unnest($2::text[]) AS asked(id)
     CROSS JOIN LATERAL (
        SELECT grouping(owner_commander_id) = 1 AS whole, owner_commander_id AS commander_id,
               count(*) AS lines,
               count(*) FILTER (WHERE event_type = ANY($4::text[])) AS jumps,
               coalesce(min(event_timestamp) FILTER (WHERE event_type = ANY($5::text[])),
                        min(event_timestamp)) AS first_at,
               coalesce(max(event_timestamp) FILTER (WHERE event_type = ANY($5::text[])),
                        max(event_timestamp)) AS last_at,
               count(DISTINCT event_key->>'BodyID') FILTER (
                   WHERE event_type = 'Scan' AND event_payload ?| ARRAY['StarType', 'PlanetClass']) AS bodies_scanned,
               count(*) FILTER (WHERE event_type = 'FSSAllBodiesFound') AS all_found
          FROM v3_private.journal_event
         WHERE owner_account_id = $1
           AND event_type = ANY($3::text[])
           AND event_key->>'SystemAddress' = asked.id
         GROUP BY GROUPING SETS ((), (owner_commander_id))
     ) found
     WHERE found.lines > 0
'''


def bodies_on_record_sql(schema: str) -> str:
    """The stars and planets the site has of each system, to stand beside those the
    member scanned."""
    return (f"SELECT s.id64, {known_bodies_sql(schema, 's.id64')} AS bodies "
            f"FROM {schema}.systems s WHERE s.id64 = ANY($1::bigint[])")


def history_values(account_id: uuid.UUID, systems: Sequence[str]) -> list[Any]:
    return [account_id, list(dict.fromkeys(systems)), list(_EVENT_TYPES), list(JUMPS), list(TRAVEL)]


async def systems_history(
    pool: asyncpg.Pool, account_id: uuid.UUID, systems: Sequence[str], galaxy_schema: str | None,
) -> dict[str, Any]:
    """The systems asked about that the member's journals mention, and how many
    bodies the site knows of in each one asked about."""
    rows = await pool.fetch(HISTORY_SQL, *history_values(account_id, systems), timeout=QUERY_TIMEOUT_SECONDS)
    names = await names_to_tell_apart(pool, account_id) if rows else {}
    theirs: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        if names and not row['whole']:
            theirs.setdefault(row['system_id64'], []).append(
                {'name': names.get(str(row['commander_id'])), **_visits(row)})
    # The galaxy's numbers are signed: a larger one is no system of ours.
    numbers = [number for number in map(int, systems) if number < 1 << 63]
    known = await pool.fetch(bodies_on_record_sql(galaxy_schema), numbers,
                             timeout=QUERY_TIMEOUT_SECONDS) if galaxy_schema else []
    return {
        'systems': [{
            'system_id64': row['system_id64'],
            **_visits(row),
            'by_commander': theirs.get(row['system_id64'], []),
            'bodies_scanned': int(row['bodies_scanned']),
            'every_body_scanned': row['all_found'] > 0,
        } for row in rows if row['whole']],
        'bodies_on_record': {str(row['id64']): int(row['bodies']) for row in known},
    }


def _visits(row: Any) -> dict[str, Any]:
    return {
        'visits': max(int(row['jumps']), 1),
        'first_visited_at': row['first_at'].isoformat(),
        'last_visited_at': row['last_at'].isoformat(),
    }
