"""How far the member jumps, to fill in the Exobiology page's box: the longest
of their last jumps, by their own journals.

The game's own figure (``Loadout``, MaxJumpRange) is not kept by the site: it
keeps the hold size and nothing else of that line. The longest jump lately is
close to it, and the box says that this is what it is.

With two commanders each has a ship of their own, one in a hauler and one in an
explorer, so it is worked out for one of them (``commander_id``).

A jump from a neutron star or a white dwarf can go up to four times as far, so
one that began where the member scanned such a star is left out. One made longer
with materials cannot be told apart. Bounded: the newest ``JUMPS_MAX`` jumps of
the last ``LATELY``.
"""
from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from itertools import pairwise
import math
from typing import Any, Final
import uuid

import asyncpg

JUMPS_MAX: Final = 200
LATELY: Final = timedelta(days=30)
LEAST_LY, MOST_LY = 5.0, 500.0

# By journal_event_owner_time_idx, from the newest line back.
JUMPS_SQL = """
SELECT e.owner_commander_id AS commander_id, e.event_timestamp AS jumped_at,
       e.event_key->>'SystemAddress' AS system_id64, e.event_payload->>'JumpDist' AS jump_ly
  FROM v3_private.journal_event e
 WHERE e.owner_account_id = $1 AND e.event_type = 'FSDJump'
 ORDER BY e.event_timestamp DESC
 LIMIT $2
"""
# The same of one of the member's commanders, by journal_event_commander_time_idx.
JUMPS_OF_ONE_SQL = JUMPS_SQL.replace("e.owner_account_id = $1",
                                     "e.owner_account_id = $1 AND e.owner_commander_id = $3")
# By journal_event_system_idx.
BOOSTING_SQL = """
SELECT DISTINCT e.event_key->>'SystemAddress' AS system_id64
  FROM v3_private.journal_event e
 WHERE e.owner_account_id = $1
   AND e.event_type = 'Scan'
   AND e.event_key->>'SystemAddress' = ANY($2::text[])
   AND (e.event_payload->>'StarType' = 'N' OR e.event_payload->>'StarType' LIKE 'D%')
"""


@dataclass(frozen=True)
class LongestJump:
    ly: float
    at: datetime


def _length(text: str | None) -> float | None:
    try:
        value = float(text or "")
    except ValueError:
        return None
    # Never more than it was: a range that is too long gives too few jumps.
    return math.floor(value * 10) / 10 if LEAST_LY <= value <= MOST_LY else None


def lately(rows: Sequence[Mapping[str, Any]]) -> list[tuple[Mapping[str, Any], str]]:
    """The jumps to go by, newest first, each with the system it began in: the
    ones of the commander who jumped last. ``rows`` are newest first."""
    mine = [row for row in rows if row["commander_id"] == rows[0]["commander_id"]]
    return [(row, before["system_id64"]) for row, before in pairwise(mine)
            if rows[0]["jumped_at"] - row["jumped_at"] <= LATELY and before["system_id64"]]


def longest(jumps: Sequence[tuple[Mapping[str, Any], str]], boosting: Collection[str]) -> LongestJump | None:
    """The longest of them that no star helped along; the newest of several."""
    best = None
    for row, began in jumps:
        length = None if began in boosting else _length(row["jump_ly"])
        if length is not None and (best is None or length > best.ly):
            best = LongestJump(length, row["jumped_at"])
    return best


async def read(connection: asyncpg.Connection, account_id: uuid.UUID,
               commander_id: uuid.UUID | None = None) -> LongestJump | None:
    """The member's own, inside the caller's transaction: that of the commander
    who jumped last, or of the one that is named."""
    if commander_id is None:
        rows = await connection.fetch(JUMPS_SQL, account_id, JUMPS_MAX + 1)
    else:
        rows = await connection.fetch(JUMPS_OF_ONE_SQL, account_id, JUMPS_MAX + 1, commander_id)
    jumps = lately(rows) if rows else []
    if not jumps:
        return None
    boosting = {row["system_id64"] for row in await connection.fetch(
        BOOSTING_SQL, account_id, sorted({began for _, began in jumps}))}
    return longest(jumps, boosting)
