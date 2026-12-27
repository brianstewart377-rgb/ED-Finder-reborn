"""Systems near a place that nobody has reported: numbers missing from the
galaxy data, in boxes where a higher number is known.

The game cuts space into boxes and numbers the systems of each from 0. A name
such as "Eol Prou IL-N c7-131" says which box: the sector, the box in it, the
size of the box ("c": 40 ly to a side), and the number. The id64 says the same,
so the name and the id64 of any number can be worked out, and whether the
galaxy has it is one look by the key of its systems. Where 131 is known and 130
is not, 130 is almost surely there in the game: of the numbers below the highest
known one in three boxes beside Sol, where players have been everywhere, 1 in
200 is not used. Of names worked out so, five were looked up in the game's
galaxy map on 24 December 2026, and all five were there.

"Not reported" is all that this says. Somebody may have been there without
sending it. And the place is known only to the box.

What is offered:

  * boxes of size c only. Of the reported systems with planets on record, a planet
    the page would list for Stratum Tectonicas was in 119 of 1,446 with a c in the
    name: about 1 in 12 (7 to 10 %). With a d it was 106 of 1,389, with a b 95 of
    1,958, with an a 1 of 165 and with an e 1 of 61. By the star they arrive at: 96
    of 1,072 in a c system with a K star, 67 of 602 in a d system with an F or K
    star, and about 1 in 20 in the others. Counted on Spansh, 24 December 2026, in
    60 blocks of space: six places 5,000 to 16,000 ly from Sol, ten heights in each
    up to 1,000 ly above and below. A d box is 80 ly to a side, so nobody could say
    where in it a system is;
  * not a box where somebody gave the sector a name of its own ("Col 285
    Sector ..."): its systems count otherwise, and their names cannot be worked
    out;
  * not a box that is nearly full (``LEAST_MISSING``): the few numbers that
    nobody has reported there may well not be used.

It is worked out when it is asked, within limits (docs/ARCHITECTURE.md, "The
scale"): ``NUMBERS`` looks by key into ``systems`` for each box whose middle is
within the distance, about 500 in all for 50 ly and never more than
``LOOKS_MAX``; then, for the systems that would be named and no others (at most
``BOXES_NAMED`` times ``NAMED``), whether the listener or the member's own
journals have come across them since, and for each box named how near people live
(people.py). Each statement is ended after
``targets.STATEMENT_TIMEOUT_MS``.
"""
from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, replace
from itertools import product
import math
import re
from typing import Final
import uuid

import asyncpg

from edfinder_api.exobiology import people, sightings, targets
from edfinder_api.journal.firsts import TRAVEL

# The corner of the galaxy that the game counts from.
CORNER: Final = (-49985, -40985, -24105)
# How many sectors there are room for in an id64, along x, y and z.
SECTORS: Final = (128, 64, 128)
# Size c: 40 ly to a side, 32 boxes along each side of a sector.
LETTER, SIZE, EDGE_LY, ALONG, BITS = "c", 2, 40, 32, 5

# So many numbers of each box are looked at, from 0. Far out few boxes have a
# known number above 30, and near the core there are more than enough below 64.
NUMBERS: Final = 64
# There are never more boxes with their middle within 100 ly than this.
BOXES_MAX: Final = 81
LOOKS_MAX: Final = BOXES_MAX * NUMBERS
# Named in an answer: boxes, and systems of each.
BOXES_NAMED: Final = 12
NAMED: Final = 30
# Below this share the numbers not reported may well not be used.
LEAST_MISSING: Final = 0.25
# A system is somewhere in its box, so distances closer to each other than this
# are no reason to put one box before another.
GIVE_OR_TAKE_LY: Final = EDGE_LY // 2
# What the page says of it: "give or take 25". A corner of the box is 35 ly
# from its middle, so half the edge is too little: of places and boxes within
# 100 ly of each other, taken at random, a system was within 20 ly of the
# distance to the middle 93 times in 100, and within 25 ly 99 times.
SAID_GIVE_OR_TAKE_LY: Final = 25

# "... IL-N c7-131": the end of a name that the game made up.
_NUMBERED = re.compile(r" [A-Z]{2}-[A-Z] [a-h][0-9]+(-[0-9]+)?$")


def _middle(at: tuple[int, int, int]) -> tuple[float, float, float]:
    x, y, z = (corner + (one + 0.5) * EDGE_LY for one, corner in zip(at, CORNER, strict=True))
    return x, y, z


@dataclass(frozen=True)
class Box:
    # Which one it is, counted from ``CORNER`` along x, y and z.
    at: tuple[int, int, int]
    # From the place that was asked about to its middle.
    distance_ly: float

    @property
    def middle(self) -> tuple[float, float, float]:
        return _middle(self.at)

    @property
    def sector(self) -> tuple[int, ...]:
        return tuple(one // ALONG for one in self.at)

    def id64(self, number: int) -> int:
        """The id64 of the system with this number."""
        x, y, z = self.at
        found = number
        for one, bits in ((x, 7), (y, 6), (z, 7)):
            found = (found << bits | one // ALONG) << BITS | one % ALONG
        return found << 3 | SIZE

    def suffix(self, number: int) -> str:
        """The end of its name: "IL-N c7-131"."""
        x, y, z = (one % ALONG for one in self.at)
        place = x + y * 128 + z * 128 * 128
        letters = [chr(ord("A") + place // 26 ** at % 26) for at in range(3)]
        more = place // 26 ** 3
        return f"{letters[0]}{letters[1]}-{letters[2]} {LETTER}{f'{more}-' if more else ''}{number}"


@dataclass(frozen=True)
class Unreported:
    """A box, and the systems of it that nobody has reported."""

    box: Box
    # "Eol Prou IL-N c7": what the names begin with.
    name: str
    # The highest number that is known, and how many of those below it are.
    highest: int
    known: int
    # The first ``NAMED`` of those that are not, by number.
    systems: Mapping[int, str]
    # From its middle to the nearest inhabited system, where that is known.
    people_ly: float | None = None

    @property
    def missing(self) -> int:
        return self.highest - self.known


def boxes_near(place: Sequence[float], radius_ly: float) -> list[Box]:
    """The boxes with their middle within the distance, nearest first."""
    spans = []
    for value, corner, sectors in zip(place, CORNER, SECTORS, strict=True):
        middle = (value - corner) / EDGE_LY - 0.5
        reach = radius_ly / EDGE_LY
        spans.append(range(max(0, math.ceil(middle - reach)), min(sectors * ALONG, math.floor(middle + reach) + 1)))
    found = [Box(at, math.dist(place, _middle(at))) for at in product(*spans)]
    return sorted((one for one in found if one.distance_ly <= radius_ly), key=lambda one: (one.distance_ly, one.at))


def looks(boxes: Sequence[Box]) -> list[int]:
    """The id64s that are looked for."""
    return [box.id64(number) for box in boxes for number in range(NUMBERS)]


def unreported(boxes: Sequence[Box], names: Mapping[int, str]) -> list[Unreported]:
    """The boxes with systems that nobody has reported, the best to go to first:
    the nearest, and of those about as near the one where most is missing.
    ``names``: those of ``looks`` that the galaxy has."""
    known = {box: {number: name for number in range(NUMBERS) if (name := names.get(box.id64(number))) is not None}
             for box in boxes}
    sectors: dict[tuple[int, ...], str] = {}
    named_by_hand = set()
    for box, there in known.items():
        for number, name in there.items():
            if name.endswith(suffix := f" {box.suffix(number)}"):
                sectors[box.sector] = name.removesuffix(suffix)
            elif _NUMBERED.search(name):
                named_by_hand.add(box)
    found = []
    for box, there in known.items():
        if not there or box in named_by_hand or box.sector not in sectors:
            continue
        highest = max(there)
        missing = [number for number in range(highest) if number not in there]
        if len(missing) < max(1, LEAST_MISSING * (highest + 1)):
            continue
        sector = sectors[box.sector]
        found.append(Unreported(
            box, f"{sector} {box.suffix(0)}".removesuffix("0").removesuffix("-"), highest, len(there) - 1,
            {box.id64(number): f"{sector} {box.suffix(number)}" for number in missing[:NAMED]}))
    return sorted(found, key=lambda one: (one.box.distance_ly // GIVE_OR_TAKE_LY,
                                          -one.missing / (one.highest + 1), one.box.distance_ly))[:BOXES_NAMED]


def without(found: Sequence[Unreported], heard: Collection[int]) -> list[Unreported]:
    """The same without those that somebody has come across since."""
    left = [replace(one, known=one.known + len(one.systems.keys() & heard),
                    systems={id64: name for id64, name in one.systems.items() if id64 not in heard}) for one in found]
    return [one for one in left if one.systems]


# -- the statements -------------------------------------------------------------------

# By the key of the table. One that was taken out of the galaxy is known too.
NAMES_SQL = "SELECT id64, name FROM {schema}.systems WHERE id64 = ANY($1::bigint[])"

# What the listener has seen since the galaxy was last brought up to date, by
# the column every index of these tables begins with (sightings.py).
HEARD_SQL = """
SELECT system_id64 FROM v3_observe.body_signal_sighting WHERE system_id64 = ANY($1::bigint[])
 UNION
SELECT system_id64 FROM v3_observe.body_flag_sighting WHERE system_id64 = ANY($1::bigint[])
 UNION
SELECT system_id64 FROM v3_observe.codex_sighting WHERE system_id64 = ANY($1::bigint[])
"""

# The member's own lines, one look for each system (journal_event_system_idx).
BEEN_SQL = """
SELECT asked.id
  FROM unnest($2::text[]) AS asked(id)
 CROSS JOIN LATERAL (
    SELECT 1 FROM v3_private.journal_event mine
     WHERE mine.owner_account_id = $1
       AND mine.event_type = ANY($3::text[])
       AND mine.event_key->>'SystemAddress' = asked.id
     LIMIT 1
 ) been
"""
BEEN_THERE: Final = (*TRAVEL, "Scan")


async def read(connection: asyncpg.Connection, schema: str, place: Sequence[float], radius_ly: float,
               account_id: uuid.UUID) -> list[Unreported]:
    boxes = boxes_near(place, radius_ly)
    async with connection.transaction(readonly=True):
        await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(targets.STATEMENT_TIMEOUT_MS))
        rows = await connection.fetch(NAMES_SQL.format(schema=schema), looks(boxes))
        found = unreported(boxes, {row["id64"]: row["name"] for row in rows})
        named = [id64 for one in found for id64 in one.systems]
        if not named:
            return found
        been = await connection.fetch(BEEN_SQL, account_id, list(map(str, named)), list(BEEN_THERE))
        heard = await connection.fetch(HEARD_SQL, named) if await sightings.ready(connection) else []
        near = await people.nearest(connection, {number: one.box.middle for number, one in enumerate(found)})
    found = [replace(one, people_ly=near.get(number)) for number, one in enumerate(found)]
    return without(found, {int(row["id"]) for row in been} | {row["system_id64"] for row in heard})
