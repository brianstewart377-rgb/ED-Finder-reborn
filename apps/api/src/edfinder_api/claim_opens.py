"""What a claim opens: the systems nobody can claim today that could be claimed
from here, once a port stands in this one.

A claim reaches ``claim_rule.CLAIM_REACH_LY`` from a system with a station that
sells one. So a new colony brings systems within reach that no place reached
before. This says how many those are for one system, and for each economy which
of them suits it best.

Counted is a system, by the rules Find's "Only what I can claim now" has and no
others (``claim_rule``, ``can_claim``, ``fake_systems``, ``feed_news``):

* that lies within a claim's reach of the one asked about;
* that no place known to sell claims reaches now;
* that nobody has taken, by the nightly file and by the live feed since;
* that is real, and where nothing known stops a claim (``can_claim``: its
  signals, and the systems where the game put a site of its own).

What it cannot say: what nobody has reported, whether the game would refuse one,
and who builds what near by in the meantime. It is a fact beside the others:
nothing is put in order by it.

What is read, for the one system asked about: its place; of
``v3_state.economy_facts`` the cells of 32 ly its reach touches, 1 to 8 of them, by
``economy_facts_cell_idx``; then for each system in reach the places that sell, by
``claim_seller_position``, and for the few that are left their own rows by their
number. Nothing is worked out ahead and nothing is kept. All SQL is parameterised.

The facts are kept only within 500 ly of where people live, so of a system
further out than that nothing can be said. How strong an economy can get is Find's
own number for the system's best body (``find_numbers.read_strongest``).
"""
from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final, Optional

from fastapi import HTTPException

from edfinder_api import can_claim, feed_news, find_cells, find_economy
from edfinder_api.claim_rule import CLAIM_REACH_LY, not_claimed_sql
from edfinder_api.cpe.body_facts import ECONOMIES
from edfinder_api.fake_systems import not_fake_sql
from edfinder_api.find_numbers import read_strongest

FACTS: Final[str] = find_economy.FACTS
NOT_YET: Final[str] = "The places that sell claims are not written down yet: the nightly work does it."
PLACE_SQL: Final[str] = f"SELECT x_ly, y_ly, z_ly FROM {FACTS} WHERE system_id64 = $1"


@dataclass(frozen=True)
class Best:
    """Of the systems it opens, the one an economy can get strongest in."""

    economy: str
    # Find's "up to": what the port starts with, and a facility on each ground slot.
    up_to: float
    system_id64: int
    system_name: Optional[str]
    # From the system asked about.
    distance_ly: float


@dataclass(frozen=True)
class Opens:
    systems: int
    # Of these, how many no body is known of: they can suit anything or nothing.
    nothing_known: int
    # The strongest first; an economy that suits none of them is left out.
    best: tuple[Best, ...]


def opens_sql(schema: str, news: bool) -> str:
    """The systems it opens. ``schema`` is checked by
    v3_schema.current_generation_schema; ``news``: the live feed is kept here.
    $1 the cells, $2 to $4 the place, $5 the reach, $6 the system itself.

    Three levels kept apart by ``OFFSET 0``, as Find's own page has them
    (``find_economy.page_query``): the systems round it; whether each passes the
    rules, as a column, so that a rule is always looked up for one system at a time
    and the next one only where the one before it holds; and those that do."""
    squared = "(f.x_ly - $2) ^ 2 + (f.y_ly - $3) ^ 2 + (f.z_ly - $4) ^ 2"
    rules = [f"NOT {can_claim.in_reach_of_a_seller_sql('c.')}", not_fake_sql("c.system_id64"),
             not_claimed_sql("c.system_id64"), can_claim.no_special_signals_sql(schema, "c.system_id64"),
             *([feed_news.not_taken_sql("c.system_id64")] if news else [])]
    return f"""
SELECT k.system_id64, place.name, k.ly, k.bodies_known, k.strongest
  FROM (
    SELECT c.*, ({" AND ".join(rules)}) AS kept
      FROM (
        SELECT f.system_id64, f.x_ly, f.y_ly, f.z_ly, f.bodies_known, f.strongest, sqrt({squared}) AS ly
          FROM {FACTS} f
         WHERE f.cell = ANY($1::bigint[]) AND {squared} <= $5::float8 ^ 2 AND f.system_id64 <> $6
        OFFSET 0
      ) c
    OFFSET 0
  ) k
  LEFT JOIN {schema}.systems place ON place.id64 = k.system_id64
 WHERE k.kept
"""


def opens_from(rows: Sequence[Mapping[str, Any]]) -> Opens:
    """What the rows come to. Of two systems an economy does as well in, the one
    with more known bodies is taken, then the nearer: Find's own order."""
    best = []
    for at, economy in enumerate(ECONOMIES):
        suited = [row for row in rows if row["strongest"] is not None and row["strongest"][at] > 0]
        if suited:
            row = min(suited, key=lambda one: (
                -one["strongest"][at], -one["bodies_known"], one["ly"], one["system_id64"]))
            best.append(Best(economy, read_strongest(row["strongest"][at])["ground_part"], int(row["system_id64"]),
                             row["name"], float(row["ly"])))
    return Opens(len(rows), sum(row["bodies_known"] == 0 for row in rows),
                 tuple(sorted(best, key=lambda one: -one.up_to)))


async def load(conn: Any, schema: str, system_id64: int) -> Optional[Opens]:
    """What a claim on this system opens; None where nothing can be said, because
    Find keeps no facts there."""
    if not await can_claim.sellers_kept(conn):
        raise HTTPException(503, NOT_YET)
    await find_economy.facts_state(conn)
    place = await conn.fetchrow(PLACE_SQL, system_id64)
    if place is None:
        return None
    here = (float(place["x_ly"]), float(place["y_ly"]), float(place["z_ly"]))
    cells = find_cells.cells_within(*here, CLAIM_REACH_LY)
    news = bool(await conn.fetchval(feed_news.READY_SQL))
    return opens_from(await conn.fetch(opens_sql(schema, news), cells, *here, float(CLAIM_REACH_LY), system_id64))


__all__ = ["Best", "Opens", "load", "opens_from", "opens_sql"]
