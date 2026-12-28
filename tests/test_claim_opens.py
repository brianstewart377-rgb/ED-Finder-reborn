"""What a claim opens (edfinder_api/claim_opens.py,
``GET /api/v1/can-claim/{system_id64}/opens``).

The systems are real: the sixteen of tests/test_can_claim.py and the eighteen of
tests/fixtures/claim_opens/README.md. The nightly work's own code puts them in the
galaxy, gives them their facts and writes down who sells claims. What the site
answers must be what the same records give when they are read here, the slow way;
and how strong an economy can get in a system must be what the system's own page
says of it.

The web app's own tests and journeys read apps/web/src/lib/features/opens/
__fixtures__/claim-opens.json, which is what the site answers here.

The last part looks only at how PostgreSQL goes about it at the Pi's sizes, on
made-up rows.

The database parts run on PostgreSQL 18 with every migration applied; they need
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from functools import cache
import json
import math
import os
from pathlib import Path
import zipfile

from psycopg.conninfo import conninfo_to_dict
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://claim-opens-test.invalid")

from edfinder_api import can_claim, claim_opens, feed_news, find_cells, find_economy, find_numbers  # noqa: E402
from edfinder_api.claim_rule import CLAIM_REACH_LY  # noqa: E402
from edfinder_api.cpe.body_facts import ECONOMIES  # noqa: E402
from edfinder_api.fake_systems import not_fake_sql  # noqa: E402
from edfinder_api.routers import can_claim as route  # noqa: E402
from tests.helpers.finder_seed import as_if_it_held, plan_nodes  # noqa: E402
from tests.test_can_claim import (  # noqa: E402
    FIXTURES, GUARDIANS, IN_REACH, OUTPOST_NEAR_THEM, place, records as the_sixteen, stopping, that_sell)
from tests.test_feed_news import NOW, SHIP, seen  # noqa: E402
from tests.test_find_economy import (  # noqa: E402, F401
    crowded_cells, pi_plan, production_sized, reach_database, under_a_subplan)
from tests.test_galaxy_scores import template  # noqa: E402, F401
from tests.test_galaxy_update import run  # noqa: E402
from tests.test_reach import copy_of, inhabit, waiting, work_out  # noqa: E402

# Round Wregoe ZN-X c28-29, which is IN_REACH: see the fixture's own page.
JUST_OUT, ONE_BODY, SOME_BODIES, FULL, BESIDE_THE_OUTPOST = (
    634011030266, 11669023696369, 13868315321849, 16067070207473, 18266093397489)
OUTPOST, IN_REACH_ALREADY, TOO_FAR = 16067070141937, 11669023630833, 13868046951921
# Far from everybody: all that is known around it is out of reach.
HD_52057 = 168288845
# Col 132 Sector UG-H b25-0, 7 ly from it.
BESIDE_HD_52057 = 688670057665
WEB = Path(__file__).resolve().parents[1] / "apps/web/src/lib/features/opens/__fixtures__/claim-opens.json"


@cache
def records() -> dict[int, dict]:
    found = the_sixteen()
    with zipfile.ZipFile(FIXTURES / "claim_opens" / "spansh-system-dumps.zip") as held:
        for name in held.namelist():
            system = json.loads(held.read(name))["system"]
            found[system["id64"]] = system
    return found


def apart(one: int, other: int) -> float:
    everything = records()
    return math.dist(place(everything[one]), place(everything[other]))


def selling() -> set[int]:
    return {id64 for id64, record in records().items() if record.get("population") and that_sell(record)}


def opened(here: int, sellers: set[int]) -> dict[int, float]:
    """From the records alone, one by one: how far each system it opens is."""
    return {id64: ly for id64, record in records().items() if id64 != here
            and (ly := apart(here, id64)) <= CLAIM_REACH_LY and not record.get("population")
            and all(apart(id64, one) > CLAIM_REACH_LY for one in sellers)
            and not stopping(record) and id64 not in can_claim.PLACED_SITES}


# -- without a database -------------------------------------------------------------------------


def test_the_real_systems_give_what_a_person_would_read_in_their_records():
    """Read by eye, once, off the table in the fixture's own page."""
    assert OUTPOST in selling()
    assert set(opened(IN_REACH, selling())) == {JUST_OUT, ONE_BODY, SOME_BODIES, FULL}
    assert set(opened(IN_REACH, selling() - {OUTPOST})) == {JUST_OUT, ONE_BODY, SOME_BODIES, FULL, BESIDE_THE_OUTPOST}


def number(up_to: float) -> int:
    return find_numbers.pack((up_to, 1.0, 0, 1.0, (3, False)), find_numbers.STRONGEST_STEPS)


def a_row(id64: int, ly: float, bodies: int, **economies: float) -> dict:
    return {"system_id64": id64, "name": f"System {id64}", "ly": ly, "bodies_known": bodies,
            "strongest": [number(economies[one]) if one in economies else 0 for one in ECONOMIES] if bodies else None}


def test_each_economy_is_given_the_system_that_suits_it_best():
    found = claim_opens.opens_from([
        a_row(1, 14.0, 9, Refinery=4.2, Tourism=1.0), a_row(2, 9.0, 9, Refinery=4.2, Industrial=5.5),
        a_row(3, 3.0, 2, Refinery=4.2), a_row(4, 2.0, 0)])
    assert (found.systems, found.nothing_known) == (4, 1)
    # Of three as good for Refinery those with more known bodies come first, then the nearer.
    assert [(one.economy, one.up_to, one.system_id64, one.distance_ly) for one in found.best] == [
        ("Industrial", 5.5, 2, 9.0), ("Refinery", 4.2, 2, 9.0), ("Tourism", 1.0, 1, 14.0)]
    assert claim_opens.opens_from([]) == claim_opens.Opens(0, 0, ())


def test_a_system_that_is_not_real_is_never_counted():
    assert not_fake_sql("c.system_id64") in claim_opens.opens_sql("v3_gen_x", False)


def test_the_live_feed_is_asked_only_where_it_is_kept():
    for news in (True, False):
        assert claim_opens.opens_sql("v3_gen_x", news).count("v3_observe.station_sighting") == news


# -- through the address ------------------------------------------------------------------------


@pytest.fixture(scope="module")
def around(template, tmp_path_factory):  # noqa: F811
    """The galaxy after a night's work on all of them."""
    with copy_of(template) as galaxy:
        for id64, record in records().items():
            if record.get("population"):
                inhabit(galaxy, id64, *place(record), population=record["population"])
        work_out(galaxy)
        run(galaxy, tmp_path_factory.mktemp("claim-opens"), list(records().values()),
            made_at=datetime(2026, 12, 27, 15, 20, tzinfo=timezone.utc))
        report = waiting(galaxy)
        assert report.sellers.sellers == len(selling())
        yield galaxy


@pytest.fixture
def put_back(around):
    """For a test that changes a row or two: they are as before afterwards."""
    kept = around.all("SELECT system_id64, position::text FROM v3_state.claim_seller")
    yield around
    connection = around.connection
    connection.execute("TRUNCATE v3_state.claim_seller")
    with connection.cursor() as cursor:
        cursor.executemany("INSERT INTO v3_state.claim_seller (system_id64, position) VALUES (%s, %s::cube)", kept)


def ask(galaxy, *systems, page: bool = False) -> list:
    """The address's own answers, on a pool like the API's; or what the systems'
    own pages say of their economies."""
    import asyncpg
    from fastapi import FastAPI
    import httpx

    from edfinder_api.config import limiter
    from edfinder_api.deps import get_readonly_pool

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
            if page:
                return [await find_economy.system_answer(one, pool) for one in systems]
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://claim.test") as client:
                return [await client.get(f"/api/v1/can-claim/{one}/opens") for one in systems]
        finally:
            await pool.close()

    return asyncio.run(scenario())


def opens(galaxy, system: int = IN_REACH) -> dict:
    (answer,) = ask(galaxy, system)
    assert answer.status_code == 200, answer.text
    return answer.json()


def up_to(galaxy, systems) -> dict[int, dict[str, float]]:
    """How strong each economy can get in each system, by its own page."""
    return {one: {pick["economies"][0]: pick["numbers"][0]["ground_part"] for pick in page["card"]["picks"]}
            for one, page in zip(systems, ask(galaxy, *systems, page=True), strict=True)}


def test_the_address_refuses_what_is_no_system():
    from fastapi.routing import APIRoute
    (address,) = [one for one in route.router.routes if isinstance(one, APIRoute) and one.path.endswith("/opens")]
    assert address.methods == {"GET"} and address.operation_id == "getClaimOpens"


@pytest.mark.db
@pytest.mark.parametrize("without", [set(), {OUTPOST}], ids=["as it is", "without the outpost beyond"])
def test_the_site_answers_what_the_records_hold(put_back, without):
    for one in without:
        put_back.connection.execute("DELETE FROM v3_state.claim_seller WHERE system_id64 = %s", (one,))
    expected = opened(IN_REACH, selling() - without)
    answer = opens(put_back)
    assert (answer["reach_ly"], answer["systems"], answer["nothing_known"]) == (15, len(expected), 0)
    assert len(expected) == 4 + len(without)
    said = up_to(put_back, sorted(expected))
    assert {one["economy"] for one in answer["best"]} == {economy for page in said.values() for economy in page}
    for one in answer["best"]:
        id64 = int(one["system_id64"])
        assert (one["system_name"], round(one["distance_ly"], 6)) == (records()[id64]["name"], round(expected[id64], 6))
        # The same figure as on that system's own page, and none of the others has more.
        assert one["up_to"] == said[id64][one["economy"]] == max(page.get(one["economy"], 0) for page in said.values())
    strongest_first = [one["up_to"] for one in answer["best"]]
    assert strongest_first == sorted(strongest_first, reverse=True) and strongest_first


@pytest.mark.db
def test_it_is_right_for_every_real_system_there_is(around):
    """Also for one that nobody can claim today itself: it does not open itself."""
    answers = {one: answer for one, answer in zip(records(), ask(around, *records()), strict=True)}
    counted = {one: answer.json()["systems"] for one, answer in answers.items() if answer.status_code == 200}
    assert {answer.status_code for answer in answers.values()} <= {200, 404}
    assert counted == {one: len(opened(one, selling())) for one in counted}
    assert counted.keys() >= {JUST_OUT, ONE_BODY, SOME_BODIES, FULL, IN_REACH, HD_52057, BESIDE_HD_52057}
    # HD 52057 has one Human signal, of September 2024: a claim beside it opens it.
    assert HD_52057 in opened(BESIDE_HD_52057, selling())


@pytest.mark.db
def test_the_web_apps_fixture_is_what_the_site_answers(around):
    """To write it again, take it from what this says when it fails."""
    answers = {str(one): answer.json() for one, answer in zip((IN_REACH, HD_52057), ask(around, IN_REACH, HD_52057), strict=True)}
    assert answers[str(HD_52057)]["systems"] == len(opened(HD_52057, selling())) == 8
    kept = json.loads(WEB.read_text(encoding="utf-8")) if WEB.exists() else {}
    assert kept == answers, "THE ANSWERS " + json.dumps(answers)


@pytest.mark.db
def test_what_sells_claims_itself_opens_nothing(around):
    assert opens(around, OUTPOST) == {"reach_ly": 15, "systems": 0, "nothing_known": 0, "best": []}


@pytest.mark.db
def test_what_somebody_has_started_on_since_is_not_counted(put_back):
    """The nightly file has one, and an hour ago the live feed had another. A station
    seen 45 days ago says neither."""
    connection, everything = put_back.connection, records()
    before = opens(put_back)["systems"]
    for id64, days in ((JUST_OUT, 3), (ONE_BODY, 45)):
        connection.execute(
            "INSERT INTO v3_state.system_state (system_id64, name, x_ly, y_ly, z_ly, station_count, system_updated_at, "
            "stations_updated_at, content_hash, source) VALUES (%s, %s, %s, %s, %s, 1, now(), "
            "now() - make_interval(days => %s), 'test', 'test')", (id64, everything[id64]["name"], *place(everything[id64]), days))
    try:
        assert opens(put_back)["systems"] == before - 1
        seen(connection, 4400000101, FULL, SHIP, "SurfaceStation", NOW - timedelta(hours=1))
        assert opens(put_back)["systems"] == before - 2
    finally:
        connection.execute("DELETE FROM v3_state.system_state WHERE system_id64 = ANY(%s)", ([JUST_OUT, ONE_BODY],))
        forget_sightings(connection)


def forget_sightings(connection) -> None:
    from tests.test_feed_news import forget
    forget(connection)


@pytest.mark.db
def test_where_the_feed_is_not_kept_it_works_without_it(put_back, monkeypatch):
    seen(put_back.connection, 4400000102, FULL, SHIP, "SurfaceStation", NOW - timedelta(hours=1))
    try:
        fewer = opens(put_back)["systems"]
        monkeypatch.setattr(feed_news, "READY_SQL", "SELECT false")
        assert opens(put_back)["systems"] == fewer + 1
    finally:
        forget_sightings(put_back.connection)


@pytest.mark.db
def test_what_players_report_the_game_refuses_is_not_counted(put_back):
    """Synuefe XR-H d11-102 has Guardian ruins. With its neighbour selling nothing it
    is out of reach, and a claim there would not open it. Its Human signals stay
    when the ruins are forgotten, and they stop nothing."""
    connection = put_back.connection
    connection.execute("DELETE FROM v3_state.claim_seller WHERE system_id64 = %s", (OUTPOST_NEAR_THEM,))
    assert apart(OUTPOST_NEAR_THEM, GUARDIANS) < 2
    assert opens(put_back, OUTPOST_NEAR_THEM)["systems"] == 0
    ruins, human = (
        f"body_pk IN (SELECT body_pk FROM {put_back.schema}.bodies WHERE system_id64 = {GUARDIANS}) AND "
        f"signal_type_id = (SELECT signal_type_id FROM v3_vocab.signal_type WHERE display_name = '{kind}')"
        for kind in ("Guardian", "Human"))
    with_them = f"{put_back.schema}.body_signal_current"
    connection.execute(f"CREATE TEMP TABLE the_ruins AS SELECT * FROM {with_them} WHERE {ruins}")  # noqa: S608
    connection.execute(f"DELETE FROM {with_them} WHERE {ruins}")  # noqa: S608
    try:
        assert opens(put_back, OUTPOST_NEAR_THEM)["systems"] == 1
        assert connection.execute(f"SELECT count(*) FROM {with_them} WHERE {human}").fetchone()[0] >= 1  # noqa: S608
    finally:
        connection.execute(f"INSERT INTO {with_them} SELECT * FROM the_ruins")  # noqa: S608
        connection.execute("DROP TABLE the_ruins")


@pytest.mark.db
def test_where_nothing_can_be_said_that_is_said(put_back):
    missing, no_number, too_large = ask(put_back, 42, 0, 9_223_372_036_854_775_808)
    assert (missing.status_code, no_number.status_code, too_large.status_code) == (404, 422, 422)
    assert missing.json()["detail"] == route.NOTHING_KEPT
    put_back.connection.execute("TRUNCATE v3_state.claim_seller")
    (nobody_sells,) = ask(put_back, IN_REACH)
    assert (nobody_sells.status_code, nobody_sells.json()["detail"]) == (503, claim_opens.NOT_YET)


# -- how the database is asked to do it ---------------------------------------------------------


@pytest.fixture(scope="module")
def sized(production_sized):  # noqa: F811
    """One made-up system in five sells claims, and every table plans as the Pi's."""
    connection = production_sized
    schema = connection.execute(
        "SELECT relation_schema FROM v3_meta.current_canonical_generation JOIN v3_meta.canonical_generation "
        "USING (generation_id)").fetchone()[0]
    connection.execute("INSERT INTO v3_state.claim_seller (system_id64, position) SELECT system_id64, "
                       "cube(array[x_ly, y_ly, z_ly]) FROM v3_state.economy_facts WHERE mod(system_id64, 5) = 0")
    as_if_it_held(connection, "v3_state", "claim_seller", 150_000)
    as_if_it_held(connection, schema, "systems", 198_500_000)
    as_if_it_held(connection, schema, "bodies", 599_000_000)
    as_if_it_held(connection, schema, "body_signal_current", 100_000_000)
    connection.execute(
        "INSERT INTO v3_observe.station_sighting (source, market_id, system_id64, station_name, station_type, "
        "economies, services, state_sha256, source_record_ts, observed_at) "
        "SELECT 'eddn', n, system_id64, 'Plan Probe', 'Coriolis', '[]', '{}', sha256(n::text::bytea), "
        "now() - make_interval(mins => n::int), now() "
        "FROM (SELECT system_id64, row_number() OVER (ORDER BY system_id64) AS n FROM v3_state.economy_facts) made_up")
    as_if_it_held(connection, "v3_observe", "station_sighting", 5_000_000)
    return connection, schema


@pytest.mark.db
@pytest.mark.parametrize("crowded", [False, True], ids=["sparse", "crowded"])
@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
def test_at_the_pis_sizes_every_rule_is_a_look_up_for_one_system(sized, mode, crowded):
    connection, schema = sized
    crowded_cells(connection, crowded)
    id64, *here = connection.execute("SELECT system_id64, x_ly, y_ly, z_ly FROM v3_state.economy_facts LIMIT 1").fetchone()
    cells = find_cells.cells_within(*here, CLAIM_REACH_LY)
    assert 1 <= len(cells) <= 8
    plan = pi_plan(connection, claim_opens.opens_sql(schema, True), [cells, *here, float(CLAIM_REACH_LY), id64], mode)
    steps = list(plan_nodes(plan))
    assert [step["Relation Name"] for step in steps if step["Node Type"] == "Seq Scan"
            and step["Relation Name"] != "signal_type"] == []
    by = {step["Relation Name"]: step.get("Index Name") for step in steps if "Relation Name" in step}
    assert (by["economy_facts"], by["claim_seller"], by["station_sighting"]) == (
        None if by["economy_facts"] is None else "economy_facts_cell_idx", "claim_seller_position",
        "station_sighting_system_idx")
    if by["economy_facts"] is None:
        assert "economy_facts_cell_idx" in {step.get("Index Name") for step in steps}
    # The names of those that are left, by their number.
    assert by["systems"] == "systems_pk"
    for table in ("claim_seller", "system_state", "bodies", "body_signal_current", "station_sighting"):
        scans = [step for step in steps if step.get("Relation Name") == table]
        assert scans and all(under_a_subplan(plan, step) for step in scans), table
    # Not one long list of who is taken, made ready beforehand.
    assert not [step for step in steps if step["Node Type"].startswith("Hash")]
