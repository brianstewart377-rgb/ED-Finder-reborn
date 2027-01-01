"""The rare stars round a place, for the map's Exploring view (edfinder_api/rare_stars.py, ``GET /api/v1/rare-stars``).

The systems are real, the sixteen of tests/test_can_claim.py: Thaile HW-V e2-7 is a neutron star with an earth-like world,
Maia has a black hole a long way in, LP 634-1 is a white dwarf, and Sol, Achenar, Alioth and Deriv-Dar have earth-likes. The
nightly work's own code gives them their facts, and what the site answers must be what the same records give when they are
read here. What is not on record is never told as "none".

The last part looks only at how PostgreSQL goes about it at the Pi's sizes, on made-up rows. The parts marked "db" need
RATINGS_V4_VALIDATION_DATABASE_URL.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from functools import cache
import json
import math
import os
from pathlib import Path

from psycopg.conninfo import conninfo_to_dict
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://rare-stars-test.invalid")

from edfinder_api import find_cells, rare_stars  # noqa: E402
from edfinder_api.find_numbers import VERSION  # noqa: E402
from edfinder_api.routers import rare_stars as route  # noqa: E402
from tests.helpers.finder_seed import plan_nodes  # noqa: E402
from tests.test_can_claim import place, records as the_sixteen  # noqa: E402
from tests.test_find_economy import crowded_cells, pi_plan, production_sized, reach_database  # noqa: E402, F401
from tests.test_galaxy_scores import template  # noqa: E402, F401
from tests.test_galaxy_update import run  # noqa: E402
from tests.test_reach import copy_of, inhabit, waiting, work_out  # noqa: E402

SOL, MAIA, THAILE, WHITE_DWARF, DERIV_DAR = 10477373803, 8216113749, 31639717276, 6131166483162, 2037701937507
# Made up: somebody lives near the neutron star, so that it is within 500 ly of people.
COLONY, COLONY_AT = 99, (10_200.0, -339.0, 4_700.0)
ETA_CARINAE = (7_320.0, -110.0, 2_300.0)
FIXTURE = Path(__file__).resolve().parents[1] / "apps/web/cypress/fixtures/journeys/rare-stars.json"
WORDS = {"neutron": ("Neutron Star",), "black-hole": ("Black Hole", "Supermassive Black Hole"), "earth-like": ("Earth-like world",)}


@cache
def records() -> dict[int, dict]:
    return the_sixteen()


def of_kind(record: dict, kind: str) -> list[dict]:
    return [body for body in record["bodies"] if (str(body.get("subType")).startswith("White Dwarf") if kind == "white-dwarf"
                                                  else body.get("subType") in WORDS[kind])]


def told(here: tuple[float, float, float], people: list[tuple[float, float, float]] | None = None) -> dict:
    """What the records come to, read one by one."""
    people = people if people is not None else [place(one) for one in records().values() if one.get("population")] + [COLONY_AT]
    near = sorted((math.dist(here, place(one)), id64) for id64, one in records().items() if math.dist(here, place(one)) <= 50)
    shown = []
    for ly, id64 in near:
        record = records()[id64]
        main, = [body for body in record["bodies"] if body.get("mainStar")]
        kinds = [{"kind": kind, "many": len(found), "arrival": main in found}
                 for kind in sorted(rare_stars.KINDS) if (found := of_kind(record, kind))]
        if kinds:
            x, y, z = place(record)
            shown.append({"system_id64": str(id64), "name": record["name"], "x": x, "y": y, "z": z, "distance_ly": round(ly, 1),
                          "star": main["subType"], "kinds": kinds})
    return {"kept": True, "updating": False, "band_ly": 500, "people_ly": round(min(math.dist(here, one) for one in people), 1),
            "searched_ly": 50, "systems": len(near), "not_known": 0,
            "totals": [{"kind": kind, "systems": many} for kind in rare_stars.KINDS
                       if (many := sum(kind in {each["kind"] for each in one["kinds"]} for one in shown))],
            "shown": shown}


# -- without a database -------------------------------------------------------------------------


@pytest.mark.parametrize("star_class, kind", [
    ("N", "neutron"), ("Neutron Star", "neutron"), ("H", "black-hole"), ("Black Hole", "black-hole"),
    ("SupermassiveBlackHole", "black-hole"), ("Supermassive Black Hole", "black-hole"), ("DA", "white-dwarf"), ("D", "white-dwarf"),
    ("White Dwarf (DC) Star", "white-dwarf"), ("M", None), ("M (Red dwarf) Star", None), ("L (Brown dwarf) Star", None),
    ("K", None), ("", None), (None, None)])
def test_which_stars_are_rare(star_class, kind):
    assert rare_stars.kind_of_star(star_class) == kind


def test_how_far_a_cell_is():
    here = (1.0, -2.0, 3.0)
    assert rare_stars.how_far(find_cells.cell_of(*here), here) == 0
    assert rare_stars.how_far(find_cells.cell_of(40, -2, 3), here) == 31
    assert rare_stars.how_far(find_cells.cell_of(-40, -2, 3), here) == 33
    assert rare_stars.how_far(find_cells.cell_of(40, 40, 3), here) == math.hypot(31, 34)
    # Every cell that is read is within the distance.
    assert max(rare_stars.how_far(one, here) for one in find_cells.cells_within(*here, rare_stars.AROUND_LY)) <= rare_stars.AROUND_LY


def test_no_more_rows_than_the_limit_are_read_and_then_the_distance_is_less(monkeypatch):
    here = (16.0, 16.0, 16.0)
    cells = {find_cells.cell_of(16, 16, 16): 400, find_cells.cell_of(48, 16, 16): 300, find_cells.cell_of(16, 80, 16): 200}
    assert rare_stars.within_reach(cells, here) == (list(cells), 50.0)
    monkeypatch.setattr(rare_stars, "ROWS_MAX", 700)
    assert rare_stars.within_reach(cells, here) == (list(cells)[:2], 48.0)
    monkeypatch.setattr(rare_stars, "ROWS_MAX", 399)
    assert rare_stars.within_reach(cells, here) == ([], 0.0)


def test_whether_it_is_the_star_they_arrive_at_is_told_only_where_that_is_known():
    row = {"system_id64": 1, "x_ly": 0.0, "y_ly": 0.0, "z_ly": 0.0, "ly": 3.0, "many": 1, "of_kind": 1}
    for star, arrival in (("Neutron Star", True), ("K (Yellow-Orange) Star", False), (None, None)):
        _, (one,) = rare_stars.near_from([{**row, "kind": "neutron"}], {1: {"name": "x", "main_star_class": star}})
        assert one.kinds[0].arrival is arrival
    _, (one,) = rare_stars.near_from([{**row, "kind": "neutron"}], {})
    assert (one.name, one.kinds[0].arrival) == (None, None)


def recorded() -> dict:
    """Round Sol, and round Eta Carinae, which is further out than the list goes."""
    outside = {**told(ETA_CARINAE), "searched_ly": 0}
    return {"near": route.RareStars(**told((0.0, 0.0, 0.0))).model_dump(mode="json"),
            "outside": route.RareStars(**outside).model_dump(mode="json")}


def test_the_pages_fixture_is_what_the_records_hold():
    """To record it again: PYTHONPATH=apps/api/src:apps/importer/src python -m tests.test_rare_stars, then Prettier."""
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == recorded()
    assert [one["name"] for one in recorded()["near"]["shown"]] == ["Sol", "LP 634-1"]


# -- through the address ------------------------------------------------------------------------


@pytest.fixture(scope="module")
def around(template, tmp_path_factory):  # noqa: F811
    """The galaxy after a night's work on all of them."""
    with copy_of(template) as galaxy:
        for id64, record in records().items():
            if record.get("population"):
                inhabit(galaxy, id64, *place(record), population=record["population"])
        inhabit(galaxy, COLONY, *COLONY_AT)
        work_out(galaxy)
        run(galaxy, tmp_path_factory.mktemp("rare-stars"), list(records().values()),
            made_at=datetime(2026, 12, 27, 15, 20, tzinfo=timezone.utc))
        waiting(galaxy)
        yield galaxy


def asked(galaxy, *places, signed_in: bool = True, monkeypatch) -> list:
    import asyncpg
    from fastapi import FastAPI
    import httpx

    from edfinder_api.config import limiter
    from edfinder_api.deps import get_readonly_pool

    async def who(_):
        return object() if signed_in else None
    monkeypatch.setattr(route, "get_request_user", who)
    settings = conninfo_to_dict(galaxy.conninfo)
    limiter.reset()

    async def scenario():
        pool = await asyncpg.create_pool(
            host=settings.get("host"), port=int(settings.get("port", 5432)), user=settings.get("user"),
            password=settings.get("password"), database=settings.get("dbname"), min_size=1, max_size=2)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(route.router)
        app.dependency_overrides[get_readonly_pool] = lambda: pool
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://rare.test") as client:
                return [await client.get("/api/v1/rare-stars", params=dict(zip("xyz", one, strict=True))) for one in places]
        finally:
            await pool.close()
    return asyncio.run(scenario())


@pytest.fixture
def ask(around, monkeypatch):
    def one(here) -> dict:
        answer, = asked(around, here, monkeypatch=monkeypatch)
        assert answer.status_code == 200, answer.text
        assert answer.headers["cache-control"] == "private, no-store"
        return answer.json()
    return one


@pytest.mark.db
@pytest.mark.parametrize("system", [SOL, MAIA, THAILE, WHITE_DWARF, DERIV_DAR])
def test_the_site_answers_what_the_records_hold(ask, system):
    here = place(records()[system])
    answer = ask(here)
    assert answer == told(here) and answer["shown"]
    assert {one["kind"]: one["arrival"] for one in answer["shown"][0]["kinds"]} == {
        SOL: {"earth-like": False}, MAIA: {"black-hole": False}, THAILE: {"neutron": True, "earth-like": False},
        WHITE_DWARF: {"white-dwarf": True}, DERIV_DAR: {"earth-like": False}}[system]


@pytest.mark.db
def test_where_the_list_ends_it_says_how_far_people_are_and_looks_no_further(ask, around, monkeypatch):
    assert ask(ETA_CARINAE) == {**told(ETA_CARINAE), "searched_ly": 0}
    # At the edge it still looks: part of what is round them is on the list.
    x, y, z = COLONY_AT
    edge = ask((x + 540, y, z))
    assert (edge["people_ly"], edge["searched_ly"], edge["systems"]) == (540, 50, 0)


@pytest.mark.db
def test_a_system_with_no_star_on_record_is_not_known_and_not_none(ask, around):
    here, connection = place(records()[WHITE_DWARF]), around.connection
    before = ask(here)
    with connection.transaction(force_rollback=False):
        connection.execute("CREATE TABLE public.kept_facts AS SELECT * FROM v3_state.economy_facts WHERE system_id64 = %s", (WHITE_DWARF,))
    try:
        for counts in ("NULL", "0"):
            connection.execute(f"UPDATE v3_state.economy_facts SET neutron_count = {counts}, black_hole_count = {counts}, "  # noqa: S608
                               f"white_dwarf_count = {counts}, other_star_count = {counts} WHERE system_id64 = %s", (WHITE_DWARF,))
            answer = ask(here)
            assert (answer["systems"], answer["not_known"]) == (before["systems"], 1)
            assert str(WHITE_DWARF) not in {one["system_id64"] for one in answer["shown"]}
    finally:
        connection.execute("UPDATE v3_state.economy_facts f SET neutron_count = k.neutron_count, black_hole_count = k.black_hole_count, "
                           "white_dwarf_count = k.white_dwarf_count, other_star_count = k.other_star_count "
                           "FROM public.kept_facts k WHERE k.system_id64 = f.system_id64")
        connection.execute("DROP TABLE public.kept_facts")
    assert ask(here) == before


@pytest.mark.db
def test_while_the_list_is_written_again_it_says_so_and_reads_no_row_of_an_older_layout(ask, around):
    connection, here = around.connection, place(records()[THAILE])
    before = ask(here)
    assert before["kept"] and not before["updating"]
    # The same layout by newer rules, as since 28 December: the rows before it stand.
    connection.execute("INSERT INTO v3_state.economy_facts_fill (version, systems) VALUES (%s, 1)", ("newer/" + VERSION.rsplit("/", 1)[1],))
    try:
        assert ask(here) == {**before, "updating": True}
        # Only rows of another layout: nothing is known, and not that there is none.
        connection.execute("UPDATE v3_state.economy_facts_fill SET version = version || 'x'")
        answer = ask(here)
        assert (answer["kept"], answer["systems"], answer["shown"], answer["people_ly"]) == (False, 0, [], None)
    finally:
        connection.execute("UPDATE v3_state.economy_facts_fill SET version = rtrim(version, 'x')")
        connection.execute("DELETE FROM v3_state.economy_facts_fill WHERE version LIKE 'newer/%'")
    assert ask(here) == before


@pytest.mark.db
def test_only_the_nearest_of_each_kind_are_shown_and_all_are_counted(ask, monkeypatch):
    here = (0.0, 20.0, -40.0)
    both = told(here)
    assert [one["name"] for one in both["shown"]] == ["Deriv-Dar", "Sol"]
    monkeypatch.setattr(rare_stars, "SHOWN_EACH", 1)
    answer = ask(here)
    assert answer["totals"] == both["totals"] == [{"kind": "earth-like", "systems": 2}]
    assert answer["shown"] == both["shown"][:1]


@pytest.mark.db
def test_a_system_shown_for_one_kind_has_all_its_kinds(ask, around, monkeypatch):
    """LP 634-1 is the nearest white dwarf to Sol. CHANGED to have an earth-like world: of those Sol has the nearest."""
    monkeypatch.setattr(rare_stars, "SHOWN_EACH", 1)
    say = "UPDATE v3_state.economy_facts SET elw_count = %s WHERE system_id64 = %s"
    around.connection.execute(say, (1, WHITE_DWARF))
    try:
        answer = ask((0.0, 0.0, 0.0))
    finally:
        around.connection.execute(say, (0, WHITE_DWARF))
    assert [[one["kind"] for one in system["kinds"]] for system in answer["shown"]] == [["earth-like"], ["earth-like", "white-dwarf"]]


@pytest.mark.db
def test_it_is_for_members_and_for_places_in_the_galaxy(around, monkeypatch):
    nobody, = asked(around, (0, 0, 0), signed_in=False, monkeypatch=monkeypatch)
    assert nobody.status_code == 401
    assert [one.status_code for one in asked(around, (200_000, 0, 0), ("nan", 0, 0), monkeypatch=monkeypatch)] == [422, 422]


@pytest.mark.db
def test_one_that_takes_too_long_is_ended(around, monkeypatch):
    monkeypatch.setattr(rare_stars, "SECONDS", 0.0)
    answer, = asked(around, (0, 0, 0), monkeypatch=monkeypatch)
    assert answer.status_code == 503


# -- how the database is asked to do it ---------------------------------------------------------


@pytest.mark.db
@pytest.mark.parametrize("crowded", [False, True], ids=["sparse", "crowded"])
@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
def test_at_the_pis_sizes_only_the_cells_round_the_place_are_read(production_sized, mode, crowded):  # noqa: F811
    """41 million rows of facts: by the cell index, and the names by the systems' numbers."""
    connection = production_sized
    crowded_cells(connection, crowded)
    here = connection.execute("SELECT x_ly, y_ly, z_ly FROM v3_state.economy_facts LIMIT 1").fetchone()
    cells = find_cells.cells_within(*here, rare_stars.AROUND_LY)
    assert len(cells) <= 125
    names = [row[0] for row in connection.execute("SELECT system_id64 FROM v3_state.economy_facts LIMIT 200")]
    for statement, values in ((rare_stars.CELLS_SQL, [cells]),
                              (rare_stars.NEAR_SQL, [cells, *here, rare_stars.AROUND_LY, rare_stars.SHOWN_EACH])):
        steps = list(plan_nodes(pi_plan(connection, statement, values, mode)))
        assert [step for step in steps if step["Node Type"] == "Seq Scan"] == []
        assert {step["Index Name"] for step in steps if "Index Name" in step} == {"economy_facts_cell_idx"}
    steps = list(plan_nodes(pi_plan(connection, rare_stars.NAMES_SQL, [names], mode)))
    assert [step["Relation Name"] for step in steps if step["Node Type"] == "Seq Scan" and "system_search" in step["Relation Name"]] == []


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(recorded(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
