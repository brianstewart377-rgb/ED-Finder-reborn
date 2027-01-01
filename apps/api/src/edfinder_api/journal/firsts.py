"""One system by the member's own journals: when they were there, what they did
at each body, and who was there first.

A ``Scan`` says how a body stood at that moment: ``WasDiscovered``,
``WasMapped`` and, since the game began writing it, ``WasFootfalled``. For each
of the three, the member's earliest scan that says anything is the one that
counts: once the member has sold their own data, a later scan of the same body
says "already" because of them.

Of the systems people have lived in since the game began it writes "not
discovered". A planet there is "not discovered, yet mapped", so somebody had found
it. A star cannot be mapped, and what a navigation beacon says of one is no
discovery either (``nobody_had_found``). The flight log, a trip and the year count
by the same rule.

Three answers, and a fourth that is no answer:

- ``already``: it had been done when the member scanned it.
- ``first``: nobody had, and the member then did it.
- ``nobody_yet``: nobody had, and the journals do not show the member doing it.
- None: not known. The line has no such field, or the member was there before
  the first line that says "already", so it may have been them.

What the member did is only ever a yes: a line that is not there may be in a
journal that was never uploaded. Many systems at once are in history.py.

Of a planet that nobody had mapped, and they have not since, it says too what its map alone
pays where that is worth a detour (exobiology/scan_worth.py), by their newest scan of it.

Where the account has more than one commander, the visits are each one's as well
(``by_commander``). Everything else is about the system, whoever flew.
"""
from __future__ import annotations

import uuid
from collections.abc import Iterable, Mapping
from typing import Any

import asyncpg

from edfinder_api.exobiology.scan_worth import ToMap, worth_mapping
from edfinder_api.journal.commanders import verified_commanders

QUERY_TIMEOUT_SECONDS = 5.0
JUMPS = ('FSDJump', 'CarrierJump')
# A Location line says the member was there, but not that they came again.
TRAVEL = (*JUMPS, 'Location')
# The event types read here. Far more lines than one member has of one system.
_EVENT_TYPES = (*TRAVEL, 'FSSAllBodiesFound', 'Scan', 'SAAScanComplete', 'Touchdown', 'Disembark', 'ScanOrganic')
MAX_EVENTS = 20_000

# The member's own lines about one system, by journal_event_system_idx.
_SYSTEM_SQL = '''
    SELECT event_type, event_timestamp, owner_commander_id AS commander_id,
           event_key->>'BodyID' AS body_id,
           event_payload->>'BodyName' AS body_name,
           event_payload->'WasDiscovered' AS discovered,
           event_payload->'WasMapped' AS mapped,
           event_payload->'WasFootfalled' AS walked,
           event_payload->'OnPlanet' AS on_planet,
           event_payload->'OnStation' AS on_station,
           event_payload->>'ScanType' AS scan_type,
           coalesce(event_payload->>'Species_Localised', event_payload->>'Species') AS species,
           event_payload->'StarType' AS star_type, event_payload->'PlanetClass' AS planet_class,
           event_payload->'TerraformState' AS terraform_state, event_payload->'MassEM' AS earth_masses,
           event_payload->'DistanceFromArrivalLS' AS arrival_ls
      FROM v3_private.journal_event
     WHERE owner_account_id = $1
       AND event_type = ANY($2::text[])
       AND event_key->>'SystemAddress' = $3
     ORDER BY event_timestamp, journal_event_id
     LIMIT $4
'''


BEACON = 'NavBeaconDetail'

# ``nobody_had_found`` of a ``Scan`` line ``e``, for the statements.
NOBODY_HAD_FOUND_SQL = f'''(e.event_payload->>'WasDiscovered' = 'false'
               AND e.event_payload->>'WasMapped' IS DISTINCT FROM 'true'
               AND e.event_payload->>'ScanType' IS DISTINCT FROM '{BEACON}')'''


def nobody_had_found(discovered: object, mapped: object, scan_type: object) -> bool:
    """Whether a scan that says this is of a body nobody had found. Of an old system
    the game says "not discovered", and then a planet is mapped all the same; of a
    star there only the beacon's own list says so."""
    return discovered is False and mapped is not True and scan_type != BEACON


async def system_firsts(pool: asyncpg.Pool, account_id: uuid.UUID, system_id64: str) -> dict[str, Any]:
    """The member's visits to the system, and every body of it that their
    journals mention."""
    rows = await pool.fetch(
        _SYSTEM_SQL, account_id, list(_EVENT_TYPES), system_id64, MAX_EVENTS,
        timeout=QUERY_TIMEOUT_SECONDS,
    )
    names = await names_to_tell_apart(pool, account_id) if rows else {}
    return {**visits_from(rows), 'by_commander': visits_by_commander(rows, names), 'bodies': bodies_from(rows)}


async def names_to_tell_apart(pool: asyncpg.Pool, account_id: uuid.UUID) -> dict[str, str]:
    """The names of the account's commanders. None where it has one: nothing has
    to be told apart then."""
    names = {str(one['commander_id']): one['commander_name'] for one in await verified_commanders(pool, account_id)}
    return names if len(names) > 1 else {}


def visits_by_commander(rows: Iterable[Mapping[str, Any]], names: Mapping[str, str]) -> list[dict[str, Any]]:
    """The same of each commander who was there. No name for the lines from before
    the journals were kept by commander."""
    if not names:
        return []
    theirs: dict[str | None, list[Mapping[str, Any]]] = {}
    for row in rows:
        whose = row['commander_id'] and str(row['commander_id'])
        theirs.setdefault(whose if whose in names else None, []).append(row)
    found = [(whose, visits_from(lines)) for whose, lines in theirs.items()]
    return [{'name': names[whose] if whose else None,
             **{key: visits[key] for key in ('visits', 'first_visited_at', 'last_visited_at')}}
            for whose, visits in found]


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
        # not one, but the member may have stepped out then all the same. And
        # they stood there to take a sample: the plugin sends that, and no landing.
        walked = [line for line in lines if line['event_type'] == 'ScanOrganic' or (
                  line['event_type'] == 'Disembark' and line['on_planet'] is True and line['on_station'] is not True)]
        landed = [line for line in lines if line['event_type'] in ('Touchdown', 'Disembark', 'ScanOrganic')]
        answers.append({
            'frontier_body_id': body_id,
            'body_name': next((line['body_name'] for line in lines if line['body_name']), None),
            # Not a belt: that has a number too, and neither class.
            'star_or_planet': any(scan['star_type'] or scan['planet_class'] for scan in scans),
            'discovered': _how_it_stood([{**scan, 'discovered': _was_found(scan)} for scan in scans], 'discovered',
                                        did_it=scans, may_have=scans),
            'mapped': _how_it_stood(scans, 'mapped', did_it=mapped, may_have=mapped),
            'walked': _how_it_stood(scans, 'walked', did_it=walked, may_have=landed),
            'done': {
                'scanned': bool(scans),
                'mapped': bool(mapped),
                # Stepping out onto the ground counts: a taxi or a friend's
                # ship may have landed. Stepping out in a port in orbit does not.
                'landed': any(line['event_type'] in ('Touchdown', 'ScanOrganic') or line['on_planet'] is True
                              for line in landed),
                # A sample is the third scan of a species: the game's "Analyse".
                'sampled': sorted({line['species'] for line in lines if line['event_type'] == 'ScanOrganic'
                                   and line['scan_type'] == 'Analyse' and line['species']}),
            },
            'worth_mapping': _to_map(scans) if not mapped else None,
        })
    return answers


def _to_map(scans: list[Mapping[str, Any]]) -> dict[str, Any] | None:
    """What their newest scan that says so says of a map of it."""
    newest = next((scan for scan in reversed(scans) if isinstance(scan['mapped'], bool)), None)
    found: ToMap | None = worth_mapping({**newest, 'was_discovered': newest['discovered'],
                                         'was_mapped': newest['mapped']}) if newest and newest['planet_class'] else None
    return found and found._asdict()


def _was_found(scan: Mapping[str, Any]) -> Any:
    """What a scan says of who had found the body: with "not discovered" for a planet
    that was mapped, somebody had; by a beacon it is not known."""
    if scan['discovered'] is not False or nobody_had_found(False, scan['mapped'], scan['scan_type']):
        return scan['discovered']
    return True if scan['mapped'] is True else None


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
