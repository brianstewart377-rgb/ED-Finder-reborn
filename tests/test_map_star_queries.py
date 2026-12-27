"""The map's star query looks up a star's class only for the systems it returns,
and the address gives no wider a box than the site needs (GET /api/map/systems).

The query chooses the systems in a box, cuts them to a limit, and gives each
one the class of its main star from the galaxy's `bodies` table. It used to
look the class up before the cut, so a box holding 55,775 systems made 55,775
lookups to return 5,001 rows; on the Raspberry Pi that took 4.5 seconds, and
the map's stars arrived late or not at all. Now the cut comes first.

And it finds the systems by the number of the 10 light year cell they are in,
where it went by the cell's place on x, y and z: only the number has an index
in every galaxy.

These tests hold three things, on 33 real systems within 60 light years of Eta
Carinae: the rows and their order are the same as the old query gave, for boxes
whose sides run through a system or along a cell's border too; the number of
visits to `bodies` is the number of rows returned, not the number of systems in
the box; and the site's boxes touch few cells. That PostgreSQL goes by the
index, at the Pi's sizes, is in tests/test_exobiology_database.py.

Runs on PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

import asyncio
from dataclasses import replace
import json
import math
import os
from pathlib import Path
import re

import pytest
from psycopg.conninfo import conninfo_to_dict

os.environ.setdefault("CORS_ORIGINS", "https://map-stars-test.invalid")

from edfinder_api.routers import map as route  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402
from v3_spansh.contracts import macro_grid_key  # noqa: E402
from tests.test_galaxy_update import Galaxy, galaxy, run, template  # noqa: E402,F401

# The widest box the address gives, over most of those systems.
WIDE = (7284.0, 7384.0, -131.0, -31.0, 2301.0, 2379.0)
# The half of it on this side of y = -100, where one cell ends and the next begins.
# One of the systems lies exactly there.
ON_THE_BORDER = "Bleia Eork VJ-P b39-1"
BORDER_LY = -100.0
BEYOND = (7284.0, 7384.0, -131.0, BORDER_LY, 2301.0, 2379.0)
BEFORE = (7284.0, 7384.0, BORDER_LY, -31.0, 2301.0, 2379.0)
# As close as two places in the game's galaxy can be.
STEP_LY = 1 / 32


@pytest.fixture
def around_eta(galaxy, tmp_path) -> Galaxy:  # noqa: F811
    """The fixture galaxy with those systems, written by the nightly update."""
    records = real.records()
    run(galaxy, tmp_path, records.values())
    return replace(galaxy, records=records)


def old_close_up(schema: str) -> str:
    """The close-up query as it was: by the cell's place on x, y and z, and the
    class looked up before the cut."""
    return f"""
        SELECT s.id64, s.name, s.x_ly AS x, s.y_ly AS y, s.z_ly AS z,
               s.galaxy_region_id,
               FALSE AS populated,
               body.spectral_class AS main_star_type
          FROM {schema}.systems s
          LEFT JOIN LATERAL (
            SELECT b.spectral_class
              FROM {schema}.bodies b
             WHERE b.system_id64 = s.id64
               AND b.is_main_star
             ORDER BY b.body_pk
             LIMIT 1
          ) body ON TRUE
         WHERE s.grid_x BETWEEN $1 AND $2
           AND s.grid_y BETWEEN $3 AND $4
           AND s.grid_z BETWEEN $5 AND $6
           AND s.x_ly BETWEEN $7 AND $8
           AND s.y_ly BETWEEN $9 AND $10
           AND s.z_ly BETWEEN $11 AND $12
         ORDER BY s.id64
         LIMIT $13
    """


def old_values(box: tuple[float, ...], rows: int) -> tuple:
    """What the route sent for it: the 10 light year grid cells the box
    touches, then the box itself, then the row count."""
    lo_x, hi_x, lo_y, hi_y, lo_z, hi_z = box
    return (
        math.floor(lo_x / 10), math.floor(hi_x / 10),
        math.floor(lo_y / 10), math.floor(hi_y / 10),
        math.floor(lo_z / 10), math.floor(hi_z / 10),
        lo_x, hi_x, lo_y, hi_y, lo_z, hi_z, rows)


def on_the_database(galaxy: Galaxy, work):  # noqa: F811
    """Run `work(connection)` on a real asyncpg connection, as the app does."""
    import asyncpg

    settings = conninfo_to_dict(galaxy.conninfo)

    async def scenario():
        connection = await asyncpg.connect(
            host=settings.get("host"), port=int(settings.get("port", 5432)), user=settings.get("user"),
            password=settings.get("password"), database=settings.get("dbname"),
            statement_cache_size=0)
        try:
            return await work(connection)
        finally:
            await connection.close()

    return asyncio.run(scenario())


def rows_of(galaxy: Galaxy, query: str, parameters: tuple) -> list[tuple]:  # noqa: F811
    """Every row the query gives, in the order it gives them."""
    async def work(connection):
        return [tuple(row.values()) for row in await connection.fetch(query, *parameters)]

    return on_the_database(galaxy, work)


def visits_to_bodies(galaxy: Galaxy, query: str, parameters: tuple) -> int:  # noqa: F811
    """How many times the database went into the `bodies` table to run the
    query, read from its own account of the run."""
    async def work(connection):
        return await connection.fetchval("EXPLAIN (ANALYZE, FORMAT JSON) " + query, *parameters)

    plan = json.loads(on_the_database(galaxy, work))[0]["Plan"]
    visits: list[int] = []

    def walk(node: dict) -> None:
        if node.get("Relation Name") == "bodies":
            visits.append(int(node["Actual Loops"]))
        for child in node.get("Plans", []):
            walk(child)

    walk(plan)
    assert visits, "the query never read the bodies table, so no star has a class"
    return max(visits)


def main_star_class(record: dict) -> str | None:
    """The class of a system's main star, read from its real Spansh record."""
    stars = [body for body in record["bodies"] if body.get("mainStar")]
    return stars[0].get("spectralClass") if stars else None


def systems_in(records: dict[int, dict], box: tuple[float, ...]) -> list[int]:
    """The systems whose place, in their real records, is in the box."""
    return sorted(id64 for id64, record in records.items() if all(
        low <= record["coords"][axis] <= high for axis, low, high in zip("xyz", box[::2], box[1::2], strict=True)))


def test_the_systems_can_tell_the_ways_apart():
    """The tests below need more systems than they ask for, some on both sides
    of a cell's border and one on it, and stars that have a class to look up."""
    records = real.records()
    wide, beyond, before = (systems_in(records, box) for box in (WIDE, BEYOND, BEFORE))
    (on_it,) = (id64 for id64, record in records.items() if record["name"] == ON_THE_BORDER)
    assert records[on_it]["coords"]["y"] == BORDER_LY and BORDER_LY % route.GRID_LY == 0
    assert set(beyond) & set(before) == {on_it} and set(beyond) | set(before) == set(wide)
    assert len(wide) >= 30 and min(len(beyond), len(before)) >= 8
    assert sum(main_star_class(records[id64]) is not None for id64 in wide) >= 6


@pytest.mark.parametrize("box", [WIDE, BEYOND, BEFORE], ids=["wide", "beyond the border", "before the border"])
def test_close_up_gives_the_rows_it_gave_before(around_eta: Galaxy, box):
    expected = systems_in(around_eta.records, box)
    for rows in (1, 4, len(expected), len(expected) + 1, 10_001):
        before = rows_of(around_eta, old_close_up(around_eta.schema), old_values(box, rows))
        after = rows_of(around_eta, route.close_up_stars_sql(around_eta.schema), route.close_up_values(box, rows))
        assert after == before
        assert [row[0] for row in after] == expected[:rows]


def boxes_with_a_system_on_their_side() -> list[tuple[float, ...]]:
    """For each system: boxes that begin exactly at it and boxes that end there, a
    step more and a step less, of the site's own size and of the widest."""
    found = []
    for record in real.records().values():
        at = [record["coords"][axis] for axis in "xyz"]
        for side in (0.0, 32.0, 100.0):
            for step in (-STEP_LY, 0.0, STEP_LY):
                begins = [(value + step, value + step + side) for value in at]
                ends = [(value + step - side, value + step) for value in at]
                found += [tuple(edge for pair in box for edge in pair) for box in (begins, ends)]
    return found


def boxes_along_the_borders() -> list[tuple[float, ...]]:
    """Each cell from the first to the last system on x and y, alone and with a
    step into the next, over the whole depth."""
    found = []
    for x in range(7280, 7390, 10):
        for y in range(-140, -30, 10):
            for less, more in ((0.0, 0.0), (0.0, STEP_LY), (STEP_LY, 0.0)):
                found.append((x - less, x + 10.0 + more, y - less, y + 10.0 + more, 2300.0, 2380.0))
    return found


@pytest.mark.parametrize("boxes", [boxes_with_a_system_on_their_side, boxes_along_the_borders],
                         ids=lambda boxes: boxes.__name__.replace("_", " "))
def test_the_answer_is_the_same_on_the_sides_of_a_box_and_across_the_cells_borders(around_eta: Galaxy, boxes):
    every_box = boxes()

    async def work(connection):
        return [[[tuple(row.values()) for row in await connection.fetch(query, *values)] for query, values in (
            (old_close_up(around_eta.schema), old_values(box, 10_001)),
            (route.close_up_stars_sql(around_eta.schema), route.close_up_values(box, 10_001)))] for box in every_box]

    held = 0
    for box, (before, after) in zip(every_box, on_the_database(around_eta, work), strict=True):
        assert after == before, box
        assert [row[0] for row in after] == systems_in(around_eta.records, box), box
        held += len(after)
    # Each system in three of them at the least: no comparison of nothing with nothing.
    assert held >= 3 * len(around_eta.records)


def test_each_star_has_the_class_of_its_record(around_eta: Galaxy):
    """The comparisons above would pass with every class missing on both sides."""
    close_up = rows_of(around_eta, route.close_up_stars_sql(around_eta.schema), route.close_up_values(WIDE, 10_001))
    assert {row[0]: row[-1] for row in close_up} == {
        id64: main_star_class(around_eta.records[id64]) for id64 in systems_in(around_eta.records, WIDE)}


def test_close_up_visits_bodies_once_for_each_row_it_returns(around_eta: Galaxy):
    # The old way went in once for every system in the box.
    everywhere = len(systems_in(around_eta.records, WIDE))
    assert visits_to_bodies(around_eta, old_close_up(around_eta.schema), old_values(WIDE, 4)) == everywhere
    assert visits_to_bodies(around_eta, route.close_up_stars_sql(around_eta.schema), route.close_up_values(WIDE, 4)) == 4


# -- the cells a box touches --------------------------------------------------------------


@pytest.mark.parametrize("side, most", [(2 * 16, 125), (route.MAX_BOX_LY, 1_331)])
def test_a_box_touches_few_cells_wherever_it_lies(side, most):
    counts = {len(route.cells_touched((low, low + side) * 3)) for low in (-105.0, -100.0, -0.5, 0.0, 9.0, 9.96875)}
    assert max(counts) == most


def test_a_box_touches_each_cell_with_a_system_in_it():
    for record in real.records().values():
        x, y, z = (record["coords"][axis] for axis in "xyz")
        cell = macro_grid_key(*(math.floor(value / 10) for value in (x, y, z)))
        assert route.cells_touched((x, x, y, y, z, z)) == [cell]
        assert cell in route.cells_touched((x - 7, x, y, y + 7, z - 3, z + 3))


# -- the address itself: what it refuses ------------------------------------------------


def ask(box: dict, limit: int | None = None) -> tuple[int, dict, list]:
    """Ask the address through the API, with a database that only notes what it
    is asked and holds no systems."""
    import httpx

    from edfinder_api.main import app

    asked: list = []

    class Pool:
        def acquire(self):
            return self

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def fetchval(self, sql, *values):
            return None

        async def fetchrow(self, sql, *values):
            return None

        async def fetch(self, sql, *values):
            asked.append(values)
            return []

    async def scenario():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://map.test") as client:
            return await client.get("/api/map/systems", params={**box, **({"limit": limit} if limit else {})})

    app.dependency_overrides[route.get_pool] = Pool
    app.dependency_overrides[route.get_redis] = lambda: None
    try:
        answer = asyncio.run(scenario())
    finally:
        app.dependency_overrides.clear()
    return answer.status_code, answer.json(), asked


def a_box(side: float, *, centre: float = 0.0, **edges) -> dict:
    low, high = centre - side / 2, centre + side / 2
    return {"min_x": low, "max_x": high, "min_y": low, "max_y": high, "min_z": low, "max_z": high, **edges}


def test_a_box_the_site_asks_for_is_answered(monkeypatch):
    from edfinder_api.config import limiter
    monkeypatch.setattr(limiter, "enabled", False)
    content = (Path(__file__).resolve().parents[1] / "apps/web/src/lib/galaxy-map/map-content.ts").read_text()
    range_ly = int(re.search(r"export const RANGE_LY = (\d+);", content)[1])
    stars = int(re.search(r"export const STARS_ASKED_FOR = ([\d_]+);", content)[1].replace("_", ""))
    # Widened to whole light years on both sides (boxAround).
    widest = 2 * (range_ly + 1)
    assert widest * 2 <= route.MAX_BOX_LY and stars <= route.MAX_STARS, "leave the page some room"
    for side in (widest, route.MAX_BOX_LY):
        status, body, asked = ask(a_box(side), stars)
        assert (status, body, len(asked)) == (200, {"systems": [], "truncated": False}, 1)


@pytest.mark.parametrize("box, limit", [
    (a_box(100.5), None),
    # Wide on one side only, and with the edges the wrong way round.
    (a_box(30, max_z=200), None),
    (a_box(30, min_x=20_000, max_x=-20_000), None),
    # What used to be the sample of the whole galaxy.
    (a_box(100_000), None),
    (a_box(30, min_y="nan"), None),
    (a_box(30, max_y="inf"), None),
    (a_box(30, centre=1e300), None),
    (a_box(30), 10_001),
])
def test_a_wider_box_or_more_stars_are_refused_before_the_database(monkeypatch, box, limit):
    from edfinder_api.config import limiter

    monkeypatch.setattr(limiter, "enabled", False)
    status, _, asked = ask(box, limit)
    assert (status, asked) == (422, [])
