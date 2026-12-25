"""How a planet stood before the member came: the one rule for it, used by the
target list (own_visits.py) and by what is on board (my_samples.py).

The first ``Scan`` by any of their commanders that says true or false is the word
that counts. "Yes" from a scan made after they had been down themself, or had
mapped the planet, says nothing: that may have been them.
"""
from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Any, Final
import uuid

import asyncpg


def first_word(field: str, name: str) -> str:
    """Of a planet's lines ``e``, what the first scan that says true or false of
    ``field`` says, as ``name``, and when, as ``name``_at."""
    says = f"e.event_type = 'Scan' AND e.event_payload->>'{field}' IN ('true', 'false')"
    return f"""(array_agg(e.event_payload->>'{field}' = 'true' ORDER BY e.event_timestamp)
            FILTER (WHERE {says}))[1] AS {name},
       min(e.event_timestamp) FILTER (WHERE {says}) AS {name}_at"""


# When they first landed, stepped out or took a sample.
BEEN_DOWN: Final = """min(e.event_timestamp) FILTER (WHERE e.event_type IN ('ScanOrganic', 'Touchdown')
                                         OR e.event_type = 'Disembark' AND e.event_payload->>'OnPlanet' = 'true'
                                      ) AS been_down_at"""


def stood(said: bool | None, at: datetime | None, theirs: datetime | None) -> bool | None:
    """What the scan at ``at`` says of the time before them."""
    return None if said and theirs is not None and at is not None and theirs < at else said


# One planet after the other, by journal_event_body_idx.
WALKED_SQL: Final = f"""
SELECT wanted.system_id64, wanted.body_id, planet.*
  FROM unnest($2::text[], $3::text[]) AS wanted(system_id64, body_id)
 CROSS JOIN LATERAL (
    SELECT {first_word("WasFootfalled", "was_walked")},
           {BEEN_DOWN}
      FROM v3_private.journal_event e
     WHERE e.owner_account_id = $1
       AND e.event_type IN ('Scan', 'ScanOrganic', 'Touchdown', 'Disembark')
       AND e.event_key->>'SystemAddress' = wanted.system_id64
       AND e.event_key->>'BodyID' = wanted.body_id
 ) planet
"""


def walked_from(rows: Sequence[Mapping[str, Any]]) -> frozenset[tuple[str, str]]:
    return frozenset((row["system_id64"], row["body_id"]) for row in rows
                     if stood(row["was_walked"], row["was_walked_at"], row["been_down_at"]))


async def walked_on(connection: asyncpg.Connection, account_id: uuid.UUID,
                    planets: Sequence[tuple[str, str]], timeout: float | None = None) -> frozenset[tuple[str, str]]:
    """Of these planets, by system and body, those that somebody else had walked
    on before the member did, by the member's own lines."""
    if not planets:
        return frozenset()
    return walked_from(await connection.fetch(
        WALKED_SQL, account_id, [one[0] for one in planets], [one[1] for one in planets], timeout=timeout))
