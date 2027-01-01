"""The rare stars round a place, for the map's Exploring view (``GET /api/v1/rare-stars``): the systems within
``AROUND_LY`` that have a neutron star, a black hole, a white dwarf or an earth-like world.

They are read from Find's facts (``v3_state.economy_facts``), which have those four counts on each system's row. Those are
kept within ``BAND_LY`` of where people live and nowhere else, so the answer says how far that is from here, and the page
says where the list ends. Further out only the member's own scans name any: ``journal/on_map.py``.

**What is not known is never "none".**

* A row with no star on record, or with no counts (a system known by name only), is counted in ``not_known``.
* While a new fill of the facts is under way (``updating``) a system can be missing that should be there. The rows of the
  fill before it have the same counts, so they stand.
* Where no fill of the layout this build reads has finished, no row is read at all (``kept``): docs/ARCHITECTURE.md, "nothing
  reads a row written the old way".

**What is read**, in one read-only picture, over after ``SECONDS``:

1. how many rows each cell of 32 ly has that the distance touches, about 50 and never over 125, by ``economy_facts_cell_idx``;
2. those rows, by the same index, the nearest cells first and no more than ``ROWS_MAX``. Where there are more, the answer is
   of a smaller distance and says so (``searched_ly``);
3. for the ``SHOWN_EACH`` nearest of each kind, the name and the main star from the system's search row, by its number.

Nothing is stored, and nobody's own things are read.
"""
from __future__ import annotations

import asyncio
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
import math
from typing import Any, Final

import asyncpg
from fastapi import HTTPException

from edfinder_api import find_cells, find_economy
from edfinder_api.exobiology import people
from edfinder_api.find_generation import CURRENT_GENERATION_PIN
from edfinder_api.reach_rule import REACH_FAR_LY

AROUND_LY: Final = 50.0
# Find's facts end this far from the nearest people.
BAND_LY: Final = float(REACH_FAR_LY)
ROWS_MAX: Final = 150_000
SHOWN_EACH: Final = 50
SECONDS: Final = 5.0

# Each kind, with the count of it on a facts row.
KINDS: Final[Mapping[str, str]] = {
    "neutron": "neutron_count", "black-hole": "black_hole_count", "white-dwarf": "white_dwarf_count",
    "earth-like": "elw_count"}
_STARS: Final = ("neutron_count", "black_hole_count", "white_dwarf_count", "other_star_count")

FACTS: Final = find_economy.FACTS
Here = tuple[float, float, float]

CELLS_SQL: Final = f"SELECT f.cell, count(*) AS systems FROM {FACTS} f WHERE f.cell = ANY($1::bigint[]) GROUP BY f.cell"

_SQUARED: Final = "(f.x_ly - $2::float8) ^ 2 + (f.y_ly - $3::float8) ^ 2 + (f.z_ly - $4::float8) ^ 2"
# $1 the cells, $2 to $4 the place, $5 how far, $6 how many of each kind. A system that is
# among those of one kind has all its kinds. At least one row, also where there is none.
NEAR_SQL: Final = f"""
WITH near AS MATERIALIZED (
    SELECT f.system_id64, f.x_ly, f.y_ly, f.z_ly, sqrt({_SQUARED}) AS ly, {", ".join(f"f.{one}" for one in KINDS.values())},
           {" + ".join(f"COALESCE(f.{one}, 0)::integer" for one in _STARS)} AS stars
      FROM {FACTS} f
     WHERE f.cell = ANY($1::bigint[]) AND {_SQUARED} <= $5::float8 ^ 2
), rare AS (
    SELECT near.system_id64, near.x_ly, near.y_ly, near.z_ly, near.ly, kind.name AS kind, kind.many,
           row_number() OVER (PARTITION BY kind.name ORDER BY near.ly, near.system_id64) AS place,
           count(*) OVER (PARTITION BY kind.name) AS of_kind
      FROM near
     CROSS JOIN LATERAL (VALUES {", ".join(f"('{kind}', near.{column})" for kind, column in KINDS.items())}) AS kind(name, many)
     WHERE kind.many > 0
), shown AS (
    SELECT rare.*, min(rare.place) OVER (PARTITION BY rare.system_id64) AS best FROM rare
)
SELECT looked.systems, looked.not_known, shown.*
  FROM (SELECT count(*) AS systems, count(*) FILTER (WHERE near.stars = 0) AS not_known FROM near) looked
  LEFT JOIN shown ON shown.best <= $6::integer
 ORDER BY shown.ly, shown.system_id64, shown.kind
"""
NAMES_SQL: Final = f"""
SELECT s.system_id64, s.name, s.main_star_class
  FROM v3_app.system_search s
 WHERE s.derived_generation_id = {CURRENT_GENERATION_PIN} AND s.system_id64 = ANY($1::bigint[])
"""


def kind_of_star(star_class: str | None) -> str | None:
    """Which of the kinds a star is, by its class: the game's ("N", "DA", "H") or the galaxy's words for it ("Neutron
    Star", "White Dwarf (DA) Star", "Black Hole")."""
    if not star_class:
        return None
    words = star_class.strip().lower()
    if star_class == "N" or words == "neutron star":
        return "neutron"
    if star_class in ("H", "SupermassiveBlackHole") or "black hole" in words:
        return "black-hole"
    # Every class of the game that begins with a D is one: "D", "DA", "DAZ".
    return "white-dwarf" if star_class.startswith("D") or words.startswith("white dwarf") else None


@dataclass(frozen=True)
class OfKind:
    kind: str
    many: int
    # Whether it is the star they arrive at. None: that is not known. An earth-like world never is.
    arrival: bool | None


@dataclass(frozen=True)
class System:
    system_id64: int
    name: str | None
    at: Here
    ly: float
    # The class of the star they arrive at.
    star: str | None
    kinds: tuple[OfKind, ...]


@dataclass(frozen=True)
class Near:
    """What the list has round a place."""

    # False: the list is not there to be read just now, and nothing below is known.
    kept: bool
    updating: bool = False
    # To the nearest people. None: not known.
    people_ly: float | None = None
    # Every row out to here was looked at; 0 where the list has nothing so far out.
    searched_ly: float = 0.0
    systems: int = 0
    not_known: int = 0
    # How many systems there are of each kind, and the nearest of them, the nearest first.
    of_kind: Mapping[str, int] = field(default_factory=dict)
    shown: Sequence[System] = ()


def how_far(cell: int, here: Here) -> float:
    """From a place to the nearest point of a cell (``find_cells``), in light years."""
    size, half = find_cells.CELL_LY, find_cells.LIMIT_LY
    low = [((cell >> shift) & 0x1FFF) * size - half for shift in (0, 13, 26)]
    return math.hypot(*(max(start - value, 0.0, value - (start + size)) for start, value in zip(low, here, strict=True)))


def within_reach(systems_in: Mapping[int, int], here: Here) -> tuple[list[int], float]:
    """The cells to read, the nearest first and with no more than ``ROWS_MAX`` rows in all, and how far out nothing is
    missing then."""
    cells, rows = [], 0
    for cell in sorted(systems_in, key=lambda one: (how_far(one, here), one)):
        rows += systems_in[cell]
        if rows > ROWS_MAX:
            return cells, min(AROUND_LY, how_far(cell, here))
        cells.append(cell)
    return cells, AROUND_LY


def near_from(rows: Sequence[Mapping[str, Any]], named: Mapping[int, Mapping[str, Any]]) -> tuple[dict[str, int], list[System]]:
    """How many of each kind, and the systems, each once with all its kinds, the nearest first."""
    of_kind: dict[str, int] = {}
    found: dict[int, System] = {}
    for row in rows:
        kind, id64 = row["kind"], row["system_id64"]
        if kind is None:
            continue
        of_kind[kind] = row["of_kind"]
        about = named.get(id64)
        star = about["main_star_class"] if about else None
        arrival = False if kind == "earth-like" else kind_of_star(star) == kind if star else None
        before = found.get(id64)
        found[id64] = System(id64, about["name"] if about else None, (row["x_ly"], row["y_ly"], row["z_ly"]), row["ly"], star,
                             (*(before.kinds if before else ()), OfKind(kind, row["many"], arrival)))
    return of_kind, list(found.values())


async def read(pool: asyncpg.Pool, here: Here) -> Near:
    """What the list has round this place. ``TimeoutError`` or ``QueryCanceledError`` where it took too long."""
    async with asyncio.timeout(SECONDS), pool.acquire() as connection:
        async with connection.transaction(isolation="repeatable_read", readonly=True):
            await connection.execute("SET LOCAL jit = off")
            await connection.execute("SELECT set_config('statement_timeout', $1, true)", str(round(SECONDS * 1_000)))
            try:
                state = await find_economy.facts_state(connection)
            except HTTPException:
                return Near(False)
            # The list ends where nobody lives within its reach.
            people_ly = (await people.nearest(connection, {0: here})).get(0)
            if people_ly is not None and people_ly - AROUND_LY > BAND_LY:
                return Near(True, state["updating"], people_ly)
            counted = await connection.fetch(CELLS_SQL, find_cells.cells_within(*here, AROUND_LY))
            cells, far = within_reach({row["cell"]: row["systems"] for row in counted}, here)
            rows = await connection.fetch(NEAR_SQL, cells, *here, far, SHOWN_EACH)
            wanted = sorted({row["system_id64"] for row in rows if row["kind"] is not None})
            named = {row["system_id64"]: row for row in await connection.fetch(NAMES_SQL, wanted)} if wanted else {}
    of_kind, shown = near_from(rows, named)
    return Near(True, state["updating"], people_ly, far, rows[0]["systems"], rows[0]["not_known"], of_kind, shown)
