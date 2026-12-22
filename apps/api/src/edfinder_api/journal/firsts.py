"""Who was there first, body by body, from the member's own journals.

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
"""
from __future__ import annotations

import uuid
from collections.abc import Iterable, Mapping
from typing import Any

import asyncpg

QUERY_TIMEOUT_SECONDS = 5.0
# The event types read here. Far more lines than one member has of one system.
_EVENT_TYPES = ('Scan', 'SAAScanComplete', 'Touchdown', 'Disembark')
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
           event_payload->'OnStation' AS on_station
      FROM v3_private.journal_event
     WHERE owner_account_id = $1
       AND event_type = ANY($2::text[])
       AND event_key->>'SystemAddress' = $3
     ORDER BY event_timestamp, journal_event_id
     LIMIT $4
'''


async def system_firsts(pool: asyncpg.Pool, account_id: uuid.UUID, system_id64: str) -> list[dict[str, Any]]:
    """Every body of the system that the account's journals mention."""
    rows = await pool.fetch(
        _SYSTEM_SQL, account_id, list(_EVENT_TYPES), system_id64, MAX_EVENTS,
        timeout=QUERY_TIMEOUT_SECONDS,
    )
    return bodies_from(rows)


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
