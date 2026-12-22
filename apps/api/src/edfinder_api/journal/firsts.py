"""One system by the member's own journals: when they were there, what they did
at each body, and who was there first.

A ``Scan`` says how a body stood at that moment: ``WasDiscovered``,
``WasMapped`` and, since the game began writing it, ``WasFootfalled``. For each
of the three, the member's earliest scan that says anything is the one that
counts: once the member has sold their own data, a later scan of the same body
says "already" because of them.

Three answers, and a fourth that is no answer:

- ``already``: it had been done when the member scanned it.
- ``first``: nobody had, and the member then did it.
- ``nobody_yet``: nobody had, and the journals do not show the member doing it.
- None: not known. The line has no such field, or the member was there before
  the first line that says "already", so it may have been them.

What the member did is only ever a yes: a line that is not there may be in a
journal that was never uploaded. Many systems at once are in history.py.
"""
from __future__ import annotations

import uuid
from collections.abc import Iterable, Mapping
from typing import Any

import asyncpg

QUERY_TIMEOUT_SECONDS = 5.0
JUMPS = ('FSDJump', 'CarrierJump')
# A Location line says the member was there, but not that they came again.
TRAVEL = (*JUMPS, 'Location')
# The event types read here. Far more lines than one member has of one system.
_EVENT_TYPES = (*TRAVEL, 'FSSAllBodiesFound', 'Scan', 'SAAScanComplete', 'Touchdown', 'Disembark', 'ScanOrganic')
MAX_EVENTS = 20_000

# The member's own lines about one system, by journal_event_system_idx.
_SYSTEM_SQL = '''
    SELECT event_type, event_timestamp,
           event_key->>'BodyID' AS body_id,
           event_payload->>'BodyName' AS body_name,
           event_payload->'WasDiscovered' AS discovered,
           event_payload->'WasMapped' AS mapped,
           event_payload->'WasFootfalled' AS walked,
           event_payload->'OnPlanet' AS on_planet,
           event_payload->'OnStation' AS on_station,
           event_payload->>'ScanType' AS scan_type,
           coalesce(event_payload->>'Species_Localised', event_payload->>'Species') AS species
      FROM v3_private.journal_event
     WHERE owner_account_id = $1
       AND event_type = ANY($2::text[])
       AND event_key->>'SystemAddress' = $3
     ORDER BY event_timestamp, journal_event_id
     LIMIT $4
'''


async def system_firsts(pool: asyncpg.Pool, account_id: uuid.UUID, system_id64: str) -> dict[str, Any]:
    """The member's visits to the system, and every body of it that their
    journals mention."""
    rows = await pool.fetch(
        _SYSTEM_SQL, account_id, list(_EVENT_TYPES), system_id64, MAX_EVENTS,
        timeout=QUERY_TIMEOUT_SECONDS,
    )
    return {**visits_from(rows), 'bodies': bodies_from(rows)}


def visits_from(rows: Iterable[Mapping[str, Any]]) -> dict[str, Any]:
    """How often and when the member was in the system, from the rows, oldest
    first. Visits are arrivals. Any other line still proves one visit."""
    rows = list(rows)
    travel = [row for row in rows if row['event_type'] in TRAVEL] or rows
    return {
        'visits': max(sum(row['event_type'] in JUMPS for row in rows), 1 if rows else 0),
        'first_visited_at': travel[0]['event_timestamp'].isoformat() if travel else None,
        'last_visited_at': travel[-1]['event_timestamp'].isoformat() if travel else None,
        'every_body_scanned': any(row['event_type'] == 'FSSAllBodiesFound' for row in rows),
    }


def bodies_from(rows: Iterable[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """The rows, oldest first, as one answer for each body."""
    bodies: dict[str, list[Mapping[str, Any]]] = {}
    for row in rows:
        if row['body_id'] is not None:
            bodies.setdefault(row['body_id'], []).append(row)
    answers = []
    for body_id, lines in bodies.items():
        scans = [line for line in lines if line['event_type'] == 'Scan']
        mapped = [line for line in lines if line['event_type'] == 'SAAScanComplete']
        # Only stepping out onto the ground is a footfall. A landing alone is
        # not one, but the member may have stepped out then all the same.
        walked = [line for line in lines if line['event_type'] == 'Disembark'
                  and line['on_planet'] is True and line['on_station'] is not True]
        landed = [line for line in lines if line['event_type'] in ('Touchdown', 'Disembark')]
        answers.append({
            'frontier_body_id': body_id,
            'body_name': next((line['body_name'] for line in lines if line['body_name']), None),
            'discovered': _how_it_stood(scans, 'discovered', did_it=scans, may_have=scans),
            'mapped': _how_it_stood(scans, 'mapped', did_it=mapped, may_have=mapped),
            'walked': _how_it_stood(scans, 'walked', did_it=walked, may_have=landed),
            'done': {
                'scanned': bool(scans),
                'mapped': bool(mapped),
                # Stepping out onto the ground counts: a taxi or a friend's
                # ship may have landed. Stepping out in a port in orbit does not.
                'landed': any(line['event_type'] == 'Touchdown' or line['on_planet'] is True for line in landed),
                # A sample is the third scan of a species: the game's "Analyse".
                'sampled': sorted({line['species'] for line in lines if line['event_type'] == 'ScanOrganic'
                                   and line['scan_type'] == 'Analyse' and line['species']}),
            },
        })
    return answers


def _how_it_stood(scans: list, field: str, *, did_it: list, may_have: list) -> dict[str, Any] | None:
    # Anything but a plain true or false is not known.
    scan = next((scan for scan in scans if isinstance(scan[field], bool)), None)
    if scan is None:
        return None
    when = scan['event_timestamp']
    if scan[field]:
        if any(line['event_timestamp'] < when for line in may_have):
            return None
        state = 'already'
    else:
        state = 'first' if did_it else 'nobody_yet'
    return {'state': state, 'scanned_at': when.isoformat()}
