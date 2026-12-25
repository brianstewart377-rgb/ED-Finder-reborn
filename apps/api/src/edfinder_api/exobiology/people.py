"""How near people live to a system: the distance to the nearest inhabited one.

The nearer people live, the likelier somebody has walked on its planets already
(``walked_shares`` and ``near_people`` in rules.json). The inhabited systems are those that reach is
worked out from (``v3_state.reach_anchor``, made afresh once a week). One look for each
system, by the index that gives them in order of distance (``reach_anchor_position``),
and only for the systems that a list is made of: at most ``targets.PLANETS_MAX``.

Where the table is missing or empty, or the look takes too long, nothing is known of
the distance, and everything is as it is without it.
"""
from __future__ import annotations

from collections.abc import Mapping
from typing import Final

import asyncpg

from edfinder_api.config import log

Place = tuple[float, float, float]

READY_SQL: Final = "SELECT to_regclass('v3_state.reach_anchor') IS NOT NULL"

# $1 the systems and $2 to $4 where they are. "<->" is the distance between two
# points; the limit keeps it one step into the index for each system.
NEAREST_SQL: Final = """
SELECT asked.id, home.ly
  FROM unnest($1::bigint[], $2::float8[], $3::float8[], $4::float8[]) AS asked(id, x, y, z)
 CROSS JOIN LATERAL (
    SELECT anchor.position <-> cube(array[asked.x, asked.y, asked.z]) AS ly
      FROM v3_state.reach_anchor anchor
     ORDER BY anchor.position <-> cube(array[asked.x, asked.y, asked.z])
     LIMIT 1
 ) home
"""


async def nearest(connection: asyncpg.Connection, places: Mapping[int, Place]) -> dict[int, float]:
    """How far it is from each of these to the nearest inhabited system, in light
    years. One that is left out is not known. Inside a transaction whose statements
    have a time limit."""
    if not places or not await connection.fetchval(READY_SQL):
        return {}
    try:
        # In a part of its own, so that what was read before it is not lost with it.
        async with connection.transaction():
            rows = await connection.fetch(NEAREST_SQL, list(places), *map(list, zip(*places.values(), strict=True)))
    except asyncpg.exceptions.QueryCanceledError:
        log.warning("exobiology: the look for the nearest inhabited systems took too long, and was left out")
        return {}
    return {row["id"]: float(row["ly"]) for row in rows}
