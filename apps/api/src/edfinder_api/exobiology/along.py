"""What is worth a stop on the way: the targets near the line of a planned trip.

The Exobiology page's own search (targets.py) with the systems chosen another
way: not round one system but along the straight lines from stop to stop, at
most ``REACH_LY`` to each side. What may live on a planet, what it pays and
what the member has done there are targets.py's answers, and so are the limits.

Asked for by hand, one piece of the way at a time, so that no question is big:

  * a piece is at most ``PIECE_LY`` of the way, and at most ``LEGS_MAX`` of the
    lines it is made of. That is some 1,400 of the 10 ly cells at most; the
    widest search round one system asks for 5,300;
  * the systems are looked at in the order they are passed, at most
    ``targets.SYSTEMS_MAX`` of them, and at most ``targets.PLANETS_MAX`` planets
    are taken from them;
  * each statement is ended after ``targets.STATEMENT_TIMEOUT_MS``.

A system belongs to the point of the line nearest to it, so the next piece has
none of those of the last. Where a limit cuts a piece short, the answer says how
far along it came, and the next piece goes on from there: nothing is left out
for good.

Planets the member flew past and never sampled are among them, with the day:
that is from their own journals (flown_past.py), and from nobody else's.
"""
from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from itertools import pairwise
import math
from typing import Any, Final, NamedTuple
import uuid

import asyncpg

from edfinder_api.exobiology import flown_past, regions, targets

REACH_LY: Final = 20
PIECE_LY: Final = 500
LEGS_MAX: Final = 20
# Where so much is in one place that the limits are reached on the spot, the
# next piece begins this much further on all the same.
STEP_MIN_LY: Final = 10

_STEP_LY: Final = 10

Place = tuple[float, float, float]


class Leg(NamedTuple):
    """The straight line from one stop to the next."""

    start: Place
    # One light year of it.
    ahead: Place
    ly: float
    # How far along the whole way it begins.
    begins_ly: float


@dataclass(frozen=True)
class Piece:
    # Those it is on, each whole.
    legs: Sequence[Leg]
    from_ly: float
    to_ly: float
    # All of the way, from its first place to its last.
    way_ly: float


@dataclass(frozen=True)
class Along:
    """What was read for one piece. In ``found`` a system's distance is that
    from the line."""

    found: targets.Found
    piece: Piece
    # Everything up to here was looked at, unless ``complete`` is False.
    to_ly: float
    complete: bool
    # When the member's own journals last show a planet with life they never
    # sampled, by planet.
    passed_at: Mapping[int, datetime]


def piece(way: Sequence[Place], from_ly: float) -> Piece:
    """The next piece of a way through these places. Without ``legs`` where
    there is nothing left of it."""
    legs: list[Leg] = []
    whole, to_ly = 0.0, from_ly
    for here, there in pairwise(way):
        begins, ly = whole, math.dist(here, there)
        whole += ly
        ends = min(whole, from_ly + PIECE_LY)
        if ends > max(begins, from_ly) and len(legs) < LEGS_MAX:
            ahead = (there[0] - here[0]) / ly, (there[1] - here[1]) / ly, (there[2] - here[2]) / ly
            legs.append(Leg(here, ahead, ly, begins))
            to_ly = ends
    return Piece(legs, from_ly, to_ly, whole)


def _spheres(asked: Piece) -> Iterator[tuple[Place, float]]:
    """Spheres along the piece that hold everything within ``REACH_LY`` of it."""
    for start, ahead, ly, begins in asked.legs:
        first, last = max(asked.from_ly - begins, 0.0), min(asked.to_ly - begins, ly)
        steps = max(1, math.ceil((last - first) / _STEP_LY))
        for step in range(steps + 1):
            far = first + (last - first) * step / steps
            yield ((start[0] + ahead[0] * far, start[1] + ahead[1] * far, start[2] + ahead[2] * far),
                   math.hypot(REACH_LY, _STEP_LY / 2))


def grid_keys_along(asked: Piece) -> list[int]:
    """Every 10 ly cell that comes within reach of the piece, and a few more."""
    return sorted({key for centre, radius in _spheres(asked) for key in targets.grid_keys_within(centre, radius)})


def regions_along(asked: Piece) -> frozenset[str]:
    return frozenset[str]().union(*(regions.within(centre, radius) for centre, radius in _spheres(asked)))


# $1 the cells, $2 the reach squared, $6 the member, $7 one more than the most
# systems looked at; the lines, column by column (``Leg``): $3 to $5 where each
# starts, $8 to $10 one light year of it, $11 its length and $12 how far along
# it begins; $13 and $14 from where to where. A system is where the point of the
# lines nearest to it is.
SYSTEMS_SQL = f"""
SELECT s.id64, s.name, sqrt(line.squared) AS distance, line.along, s.x_ly, s.y_ly, s.z_ly
  FROM {{schema}}.systems s
 CROSS JOIN LATERAL (
    SELECT leg.begins + foot.ly AS along,
           (s.x_ly - leg.x - leg.dx * foot.ly) ^ 2 + (s.y_ly - leg.y - leg.dy * foot.ly) ^ 2
           + (s.z_ly - leg.z - leg.dz * foot.ly) ^ 2 AS squared
      FROM unnest($3::float8[], $4::float8[], $5::float8[], $8::float8[], $9::float8[], $10::float8[],
                  $11::float8[], $12::float8[]) AS leg(x, y, z, dx, dy, dz, ly, begins)
     CROSS JOIN LATERAL (
        SELECT least(greatest((s.x_ly - leg.x) * leg.dx + (s.y_ly - leg.y) * leg.dy + (s.z_ly - leg.z) * leg.dz,
                              0), leg.ly) AS ly) foot
     ORDER BY squared, along
     LIMIT 1
 ) line
 WHERE s.macro_grid_key = ANY($1::bigint[])
   AND line.squared <= $2
   AND line.along BETWEEN $13 AND $14
   AND {targets.WORTH_LOOKING_AT}
 ORDER BY line.along, s.id64
 LIMIT $7
"""


def values(asked: Piece, account_id: uuid.UUID) -> list[Any]:
    """What ``SYSTEMS_SQL`` is asked with."""
    starts = [[leg.start[axis] for leg in asked.legs] for axis in range(3)]
    ahead = [[leg.ahead[axis] for leg in asked.legs] for axis in range(3)]
    return [grid_keys_along(asked), float(REACH_LY ** 2), *starts, account_id, targets.SYSTEMS_MAX + 1, *ahead,
            [leg.ly for leg in asked.legs], [leg.begins_ly for leg in asked.legs], asked.from_ly, asked.to_ly]


async def read(connection: asyncpg.Connection, schema: str, species: Sequence[Mapping[str, Any]], asked: Piece,
               account_id: uuid.UUID) -> Along:
    """One piece of the way, in one read-only picture of the database."""
    async with connection.transaction(isolation="repeatable_read", readonly=True):
        await connection.execute("SET LOCAL jit = off")
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(targets.STATEMENT_TIMEOUT_MS))
        rows = await connection.fetch(SYSTEMS_SQL.format(schema=schema), *values(asked, account_id))
        along = {row["id64"]: float(row["along"]) for row in rows}
        reached = asked.to_ly
        if len(rows) > targets.SYSTEMS_MAX:
            reached, rows = along[rows[targets.SYSTEMS_MAX]["id64"]], rows[:targets.SYSTEMS_MAX]
        systems = targets.systems_from(rows)
        atmospheres, volcanism, quiet = await targets.words(connection)
        planets, left_out = await targets.planets_in(connection, schema, species, systems, regions_along(asked),
                                                     atmospheres, quiet, account_id)
        if left_out is not None:
            reached = along[left_out]
        own = await flown_past.passed_in(connection, account_id, sorted({row["system_id64"] for row in planets}))
        parts = await targets.about(connection, schema, species, planets, systems, atmospheres, volcanism, account_id,
                                    flown_past.own_life(own))
    to_ly = min(asked.to_ly, max(reached, asked.from_ly + STEP_MIN_LY))
    found = targets.Found(centre=asked.legs[0].start, systems_looked_at=len(systems), searched_ly=to_ly,
                          systems=systems, **parts)
    return Along(found, asked, to_ly, to_ly <= reached, never_sampled(own, found))


def never_sampled(own: Sequence[flown_past.Passed], found: targets.Found) -> dict[int, datetime]:
    """Of the planets their own lines count life on, those with no finished
    sample of theirs, and when they last saw each."""
    seen_at = {(one.system_id64, one.body_id): one.seen_at for one in own}
    return {one.body_pk: seen_at[place] for one in found.planets
            if (place := (one.system_id64, one.frontier_body_id)) in seen_at and one.body_pk not in found.sampled}
