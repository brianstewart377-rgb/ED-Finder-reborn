"""What the ports of a system really are (``GET /api/v1/systems/{id}/ports``,
routers/ports_seen.py and edfinder_api/ports_seen.py).

What must hold: each fixed station of a system comes once, with its economies
and their day, its services, pads and stock; the newer of the live feed and the
nightly file counts, and the feed's figures stand where the file names the same
economies; the file has no figures, and none are made up for it; nothing said
of a building site is said of the port it became, whether the port kept the
site's market number (on a surface) or got another (in orbit); a carrier or a
megaship that was once here is not listed; and it is one system's rows only,
found by their indexes, each with a limit.

The data is real: Spansh's record of one real colony (tests/fixtures/
ratings_v4_sources), whose figures for its ports came from dockings there, and
eight real dockings (tests/fixtures/eddn_dockings). Station names are never
printed, and the web's fixture has "Test Port 1" and so on in their place.

The database tests need RATINGS_V4_VALIDATION_DATABASE_URL (CI).
"""
from __future__ import annotations

import asyncio
import csv
import json
import os
import sys
import zipfile
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import FastAPI
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://ports-test.invalid")
ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "apps/eddn_v3/src") not in sys.path:
    sys.path.insert(0, str(ROOT / "apps/eddn_v3/src"))

import spansh_system_state as state  # noqa: E402
from edfinder_observe.eddn_docked import normalise_docked, parse_timestamp  # noqa: E402
from edfinder_observe.sightings import build_sighting, configure_observer_session, record_sightings  # noqa: E402
from edfinder_api import ports_seen  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_readonly_pool  # noqa: E402
from edfinder_api.ports_seen import Economy, Reading  # noqa: E402
from edfinder_api.routers import ports_seen as route  # noqa: E402
from spansh_delta import commodities, haul_markets  # noqa: E402
from tests.helpers.finder_seed import _prepared, plan_nodes  # noqa: E402
from tests.test_haul_page import database, the_apis_own_pool  # noqa: E402,F401
from tests.test_haul_sellers import construction, markets, record_of, symbols  # noqa: E402,F401
from tests.test_plugin_events import SITE_SYSTEM, events_database  # noqa: E402,F401
from v3_spansh.adapter import VOCABULARY, SpanshAdapter  # noqa: E402
from v3_spansh.contracts import COPY_COLUMNS  # noqa: E402
from v3_spansh.pipeline import SpanshV3Pipeline  # noqa: E402

STORY = ROOT / "apps/web/cypress/fixtures/journeys/ports/system-ports.json"
DOCKINGS = ROOT / "tests/fixtures/eddn_dockings/dockings.jsonl"
# The colony's ports with a market, in orbit and on the ground, by market number.
DODEC, GROUND_PORT = 4351760899, 4362983939
OUTPOST, GROUND_OUTPOST = 4356416515, 4372815875
# As the game's journal writes two of them.
FEED_NAMES = {"Agriculture": "Agri", "High Tech": "HighTech"}
FEED_SERVICES = {"Shipyard": "shipyard", "Outfitting": "outfitting", "Vista Genomics": "vistagenomics",
                 "Universal Cartographics": "exploration", "System Colonisation": "registeringcolonisation"}
NOBODY_THERE = 6131166483162  # LP 634-1
NOON = datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc)
DAY = timedelta(days=1)


def dockings() -> dict:
    found = {}
    for line in map(json.loads, DOCKINGS.read_text(encoding="utf-8").splitlines()):
        found[line["why"]] = normalise_docked(
            line, received_at=parse_timestamp(line["header"]["gatewayTimestamp"]),
            max_event_age=DAY, max_clock_skew=timedelta(minutes=5))
    return found


def as_a_row(one) -> dict:
    """A sighting as the table gives it back."""
    return {"market_id": one.market_id, "station_name": one.station_name, "station_type": one.station_type,
            "economies": one.economies_json(), "services": list(one.services),
            "landing_pads": one.landing_pads_json(), "source_record_ts": one.source_record_ts}


def stations() -> dict[int, dict]:
    return {one["id"]: one for one in haul_markets.listed_stations(record_of(SITE_SYSTEM))}


def docked(market_id: int):
    """The docking that Spansh's figures for one of the colony's ports came from."""
    one = stations()[market_id]
    when = datetime.fromisoformat(one["updateTime"])
    return build_sighting(
        source="eddn", market_id=market_id, system_id64=SITE_SYSTEM, station_name=one["name"],
        station_type="Dodec" if market_id == DODEC else "CraterPort",
        economies=[(FEED_NAMES.get(name, name), figure / 100) for name, figure in one["economies"].items()],
        services=["dock", *(FEED_SERVICES[name] for name in one["services"] if name in FEED_SERVICES)],
        landing_pads=one["landingPads"], source_record_ts=when, observed_at=when)


def code(vocabulary: str, name: str | None) -> str | None:
    """The database's code for one of Spansh's words."""
    if name is None:
        return None
    assert name.casefold() in VOCABULARY[vocabulary]
    return name.casefold().replace("-", " ").replace(" ", "_")


def from_the_file(one: dict) -> Reading:
    """The nightly file's reading of a station, as the look-up makes it."""
    return ports_seen.file_reading(
        {"name": one["name"], "station_type": code("station_type", one.get("type")),
         "services_complete": isinstance(one.get("services"), list),
         "source_updated_at": datetime.fromisoformat(one["updateTime"])},
        [{"public_code": code("economy", name), "is_primary": name == one.get("primaryEconomy"),
          "is_secondary": name == one.get("secondaryEconomy")} for name in one.get("economies") or {}],
        [code("station_service", name) for name in one.get("services") or []])


def nameless(answer: dict) -> dict:
    """The answer with "Test Port 1" and so on for the names, in the order of their market numbers."""
    ports = sorted(answer["ports"], key=lambda port: int(port["market_id"]))
    return {**answer, "ports": [{**port, "name": f"Test Port {number}"} for number, port in enumerate(ports, 1)]}


def display_names() -> dict[str, str]:
    with commodities.FILE.open(encoding="utf-8", newline="") as handle:
        return {row["symbol"]: row["name"] for row in csv.DictReader(handle)}


def the_story() -> dict:
    """What the site answers for the colony, with dockings kept at two of its four ports."""
    record, named = record_of(SITE_SYSTEM), symbols()
    feeds = {number: ports_seen.feed_reading(as_a_row(docked(number))) for number in (DODEC, GROUND_PORT)}
    ports = {number: ports_seen.port_of(number, feeds.get(number), from_the_file(one))
             for number, one in stations().items()}
    names = display_names()
    ports_seen.with_markets(ports, [
        {"market_id": one.market_id, "station_name": one.name, "station_type": one.station_type,
         "largest_pad": one.largest_pad, "market_updated_at": one.market_updated_at, "live": False,
         "symbol": named[commodity], "display_name": names[named[commodity]], "supply": supply}
        for one in haul_markets.stations_of(record, construction())
        for commodity, _, supply in sorted(one.goods, key=lambda good: (-good[2], named[good[0]]))])
    lives = state.system_row(record)
    found = ports_seen.SystemPorts(
        lives["population"], lives["security"], datetime.fromisoformat(lives["system_updated_at"]), len(construction()),
        ports_seen.still_there(list(ports.values())))
    return nameless(route.ports_said(SITE_SYSTEM, found).model_dump(mode="json"))


def test_the_webs_story_is_what_the_site_answers():
    """After a change to the answer, write it again:
    python3 -c "from tests.test_ports_seen import *; STORY.write_text(json.dumps(the_story(), indent=2) + chr(10))"
    """
    # Compared without printing a name.
    same = json.loads(STORY.read_text(encoding="utf-8")) == the_story()
    assert same


def port(answer: dict, market_id: int) -> dict:
    return next(one for one in answer["ports"] if one["market_id"] == str(market_id))


def test_a_port_somebody_docked_at_has_the_games_own_figures_and_one_nobody_did_has_none():
    story = the_story()
    dodec = port(story, DODEC)
    assert dodec["economies_from"] == "docking" and dodec["economies_at"] == "2026-07-09T19:41:35Z"
    assert [(one["name"], one["share"], one["rank"]) for one in dodec["economies"]] == [
        ("Extraction", 6.95, 1), ("Refinery", 3.65, 2), ("Industrial", 3.15, 3), ("Military", 1.0, 4),
        ("HighTech", 0.2, 5), ("Agriculture", 0.1, 6)]
    assert dodec["pads"] == {"small": 8, "medium": 11, "large": 5} and dodec["largest_pad"] == "L"

    outpost = port(story, OUTPOST)
    assert outpost["economies_from"] == "nightly" and outpost["pads"] is None
    # The file says which leads, and no more: Extraction has no place given.
    assert outpost["economies"] == [{"name": "Military", "share": None, "rank": 1},
                                    {"name": "Extraction", "share": None, "rank": None}]
    assert story["population"] == record_of(SITE_SYSTEM)["population"] and story["security"] == "High"


def test_the_stock_is_the_building_goods_only_the_most_first():
    wanted, named = construction(), symbols()
    sold = {one.market_id: {named[good]: supply for good, _, supply in one.goods}
            for one in haul_markets.stations_of(record_of(SITE_SYSTEM), wanted)}
    story = the_story()
    assert story["building_goods"] == len(wanted) and any(sold.values())
    for one in story["ports"]:
        tonnes = [good["stock_t"] for good in one["goods"]]
        assert {good["symbol"]: good["stock_t"] for good in one["goods"]} == sold.get(int(one["market_id"]), {})
        assert tonnes == sorted(tonnes, reverse=True) and (one["market_at"] is None) == (not tonnes)


# -- which reading counts --------------------------------------------------------------


def reading(days: float, *economies, name="Test Port", kind="Coriolis", **more) -> Reading:
    return Reading(name, kind, NOON + days * DAY, tuple(
        Economy(what, share, rank) for rank, (what, share) in enumerate(economies, 1)), more.pop("services", None), **more)


def filed(days: float, *names, main=None, second=None, **more) -> Reading:
    return replace(reading(days, **more), economies=tuple(
        Economy(name, None, 1 if name == main else 2 if name == second else None) for name in names))


STRONG = (("Refinery", 1.55), ("Industrial", 0.4))


def seen(feed, file) -> tuple:
    found = ports_seen.port_of(1, feed, file)
    return found.economies_from, [(one.name, one.share) for one in found.economies], found.economies_at


def test_the_newer_reading_counts():
    assert seen(reading(1, *STRONG), filed(0, "Tourism", main="Tourism")) == ("docking", list(STRONG), NOON + DAY)
    assert seen(reading(0, *STRONG), filed(1, "Refinery", "Tourism", main="Refinery")) == (
        "nightly", [("Refinery", None), ("Tourism", None)], NOON + DAY)
    # Another one leads now: the old figures would be wrong.
    assert seen(reading(0, *STRONG), filed(1, "Industrial", "Refinery", main="Industrial"))[0] == "nightly"


def test_the_feeds_figures_stand_where_a_newer_file_names_the_same_economies_and_keep_their_own_day():
    feed = reading(0, *STRONG)
    found = ports_seen.port_of(1, feed, filed(9, "Industrial", "Refinery", main="Refinery"))
    assert (found.economies, found.economies_at) == (feed.economies, NOON)
    assert found.last_seen_at == NOON + 9 * DAY
    level = reading(0, ("Extraction", 1.0), ("Refinery", 1.0))
    assert seen(level, filed(9, "Extraction", "Refinery", main="Refinery"))[0] == "docking"


def test_a_docking_whose_economies_were_not_kept_leaves_the_files():
    """The listener wrote none before migration 052 took shares over 100%."""
    assert seen(reading(9), filed(0, "Refinery", main="Refinery")) == ("nightly", [("Refinery", None)], NOON)
    assert seen(reading(9), None) == (None, [], None)


@pytest.mark.parametrize(("name", "kind"), [
    ("Orbital Construction Site: Test Port", "SpaceConstructionDepot"),
    ("Planetary Construction Site: Test Port", "PlanetaryConstructionDepot"),
    ("$EXT_PANEL_ColonisationShip; Test Port", "SurfaceStation"), ("System Colonisation Ship", "planetary_outpost"),
    ("Test Port", "space_construction_depot")])
def test_nothing_said_of_the_building_site_is_said_of_the_port(name, kind):
    site = replace(reading(0, ("Colony", 1.0), services=("shipyard",), pads=(1, 2, 3)), name=name, kind=kind)
    # On a surface the port keeps the site's number: the file has the port, the feed's last row is the site's.
    found = ports_seen.port_of(1, site, filed(1, "Colony", main="Colony"))
    assert not found.building and found.economies_from == "nightly"
    assert found.economies[0].share is None and found.services is None and found.pads is None
    # Until somebody reports the port, it is still the site.
    assert ports_seen.port_of(1, site, None).building
    # In orbit it gets another number: the site goes from the list once the port is known by its name.
    there = [ports_seen.port_of(1, site, None), ports_seen.port_of(2, reading(1, *STRONG), None)]
    assert [one.market_id for one in ports_seen.still_there(there)] == [2]
    assert [one.market_id for one in ports_seen.still_there(there[:1])] == [1]


def test_the_ship_a_real_colony_began_with_goes_from_the_list_once_a_port_stands():
    """Spansh keeps the ship's record for good, as a "Planetary Outpost" with an economy and services. One from
    before the game gave the ships names shares none with its port."""
    with zipfile.ZipFile(ROOT / "tests/fixtures/can_claim/spansh-system-dumps.zip") as held:
        record = json.loads(held.read("13869925672329.json"))["system"]
    ship, outpost = sorted((ports_seen.port_of(one["id"], None, from_the_file(one)) for body in (
        record, *record["bodies"]) for one in body.get("stations") or []), key=lambda one: one.market_id)
    assert (ship.name, ship.building, outpost.building) == ("System Colonisation Ship", True, False)
    assert ports_seen.still_there([ship, outpost]) == [outpost]
    # Until then it is there, whatever else passes by.
    passing = replace(outpost, name="Test Vessel", kind="megaship")
    assert ports_seen.still_there([ship]) == [ship] and ship in ports_seen.still_there([ship, passing])


def test_real_dockings_are_read_as_the_game_gave_them():
    read = {why: ports_seen.feed_reading(as_a_row(one)) for why, one in dockings().items()}
    assert [(one.name, one.share) for one in read["over_one_in_orbit"].economies[:2]] == [
        ("Refinery", 3.75), ("Industrial", 3.4)]
    assert read["over_one_in_orbit"].services == (
        "shipyard", "outfitting", "vista_genomics", "universal_cartographics", "system_colonisation")
    # One economy named twice is one economy: a list with it twice would break the page.
    assert read["named_twice_parts"].economies == (Economy("Extraction", 1.0, 1),)
    assert read["named_twice_level"].economies == (Economy("Agriculture", 2.0, 1),)
    assert read["no_pads"].pads is None and read["no_economies"].economies == ()


def test_a_criminal_outposts_economy_has_plans_name_from_both_sources():
    """The game and Spansh call it "Service". Plan calls it Contraband, and compares names."""
    row = {**as_a_row(dockings()["largest_share"]), "economies": [{"name": "Service", "proportion": 1.0}]}
    assert ports_seen.feed_reading(row).economies == (Economy("Contraband", 1.0, 1),)
    station = {"name": "Test Port", "station_type": "outpost", "source_updated_at": NOON, "services_complete": False}
    file = ports_seen.file_reading(station, [{"public_code": "service", "is_primary": True, "is_secondary": False}], [])
    assert file.economies == (Economy("Contraband", None, 1),)
    # So the feed's own figure stands when a newer file names the same one.
    assert seen(ports_seen.feed_reading({**row, "source_record_ts": NOON - DAY}), file)[0] == "docking"


def test_a_megaship_the_feed_once_saw_here_is_not_listed():
    assert ports_seen._moves(ports_seen.feed_reading(as_a_row(dockings()["no_economies"])))
    assert not ports_seen._moves(ports_seen.feed_reading(as_a_row(dockings()["largest_share"])))


# -- the address, on the test database ----------------------------------------------------


def ask(connection, *systems: object) -> list[httpx.Response]:
    async def run():
        pool = await the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(route.router)
        app.dependency_overrides[get_readonly_pool] = lambda: pool
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://ports.test") as client:
                return [await client.get(f"/api/v1/systems/{system}/ports") for system in systems]
        finally:
            await pool.close()
    return asyncio.run(run())


def galaxy_schema(connection) -> str:
    return connection.execute("SELECT relation_schema FROM v3_meta.current_canonical_generation JOIN "
                              "v3_meta.canonical_generation USING (generation_id)").fetchone()[0]


def put_the_stations_in(connection, record: dict) -> None:
    """The test galaxy has systems and bodies only: the colony's stations, as the nightly importer
    itself turns Spansh's record into rows."""
    schema = galaxy_schema(connection)
    with connection.transaction(), connection.cursor() as cursor:
        SpanshV3Pipeline._seed_vocab(None, cursor)
        source, run = cursor.execute(f"SELECT source_id, source_run_id FROM {schema}.systems WHERE id64 = %s",
                                     (record["id64"],)).fetchone()
        batch = SpanshAdapter(source_id=source, source_run_id=run).adapt_system(record)
        for table in ("station_service_current", "station_economy_current", "station_placement", "stations"):
            cursor.execute(f"DELETE FROM {schema}.{table}")
        for table in ("stations", "station_service_current", "station_economy_current"):
            columns = COPY_COLUMNS[table]
            cursor.executemany(f"INSERT INTO {schema}.{table} ({', '.join(columns)}) "
                               f"VALUES ({', '.join(['%s'] * len(columns))})", batch.rows[table])


@pytest.fixture
def colony(markets):
    """The colony as the nightly work and the listener keep it, and eight dockings in Sol."""
    record = record_of(SITE_SYSTEM)
    put_the_stations_in(markets, record)
    markets.execute("DELETE FROM v3_state.system_state")
    with markets.transaction():
        markets.execute("TRUNCATE v3_state.system_stage")
        with markets.cursor() as cursor, cursor.copy(
                f"COPY v3_state.system_stage ({', '.join(state.STAGE_COLUMNS)}) FROM STDIN") as copy:
            copy.write(state.copy_line(1, state.system_row(record)))
        markets.execute("SELECT * FROM v3_state.apply_stage(false, 'test')")
    kept = [docked(DODEC), docked(GROUND_PORT), *dockings().values()]
    configure_observer_session(markets)
    try:
        record_sightings(markets, kept)
    finally:
        for setting in ("ROLE", "lock_timeout", "statement_timeout"):
            markets.execute(f"RESET {setting}")
    return markets


@pytest.mark.db
def test_the_address_answers_the_story_to_anybody(colony):
    limiter.reset()
    answer, sol, nowhere, odd = ask(colony, SITE_SYSTEM, 10477373803, NOBODY_THERE, "sol")
    assert [one.status_code for one in (answer, sol, nowhere, odd)] == [200, 200, 200, 422]
    # What the web app's own tests are given is what the site answers.
    same = nameless(answer.json()) == json.loads(STORY.read_text(encoding="utf-8"))
    assert same
    ports = {one["name"]: one for one in sol.json()["ports"]}
    assert ports["Test Port 1"]["economies"][0] == {"name": "Refinery", "share": 3.75, "rank": 1}
    assert "Test Port 8" not in ports  # the megaship
    assert nowhere.json() == json.loads((STORY.parents[1] / "lp-634-1/ports.json").read_text(encoding="utf-8"))


@pytest.mark.db
def test_the_tables_that_are_not_there_are_left_out(colony, monkeypatch):
    limiter.reset()
    monkeypatch.setattr(ports_seen, "READY_SQL", "SELECT false AS feed, false AS markets, false AS state, false AS docked")
    (answer,) = ask(colony, SITE_SYSTEM)
    found = answer.json()
    assert found["population"] is None and found["building_goods"] == 0
    assert {one["economies_from"] for one in found["ports"]} == {"nightly"}
    assert not any(one["goods"] for one in found["ports"])


@pytest.mark.db
def test_each_question_finds_one_system_by_its_index_and_has_a_limit(colony):
    schema = galaxy_schema(colony)
    keys = list(stations())
    for query, given, index in (
            (ports_seen.STATIONS_SQL.format(schema=schema, limit=ports_seen.MOST_STATIONS), [SITE_SYSTEM],
             ("stations_system_idx", "stations_system_station_uidx", "stations_system_station_unique")),
            (ports_seen.ECONOMIES_SQL.format(schema=schema), [keys], ("station_economy_current_pk",)),
            (ports_seen.SERVICES_SQL.format(schema=schema), [keys, list(ports_seen.SERVICE_ORDER)],
             ("station_service_current_pk",)),
            (ports_seen.SIGHTINGS_SQL, [SITE_SYSTEM, keys], ("station_sighting_system_idx",)),
            (ports_seen.SIGHTINGS_SQL, [SITE_SYSTEM, keys], ("station_sighting_current_idx",)),
            (ports_seen.LAST_DOCKED_SQL, [SITE_SYSTEM], ("station_seen_system_idx",)),
            (ports_seen.markets_sql(True), [SITE_SYSTEM], ("haul_market_station_system_idx",)),
            (ports_seen.markets_sql(True), [SITE_SYSTEM], ("market_seen_system_idx",)),
            (ports_seen.STATE_SQL, [SITE_SYSTEM], ("system_state_pkey", "system_state_inhabited"))):
        with colony.transaction(force_rollback=True):
            # A test table is a few rows, which PostgreSQL would rather read whole.
            colony.execute("SET LOCAL enable_seqscan = off")
            # And with a few rows any index costs the same, so chance would choose
            # between them: the two kept by market number get other systems' too.
            colony.execute(
                "INSERT INTO v3_state.haul_market_station (market_id, system_id64, station_name, market_updated_at, "
                "seen_fill_id) SELECT 9000000000000 + n, 9000000000000 + n, 'Plan Probe', now(), "
                "(SELECT max(fill_id) FROM v3_state.haul_market_fill) FROM generate_series(1, 20000) n")
            colony.execute(
                "INSERT INTO v3_observe.station_seen (market_id, system_id64, last_seen_at) "
                "SELECT 9000000000000 + n, 9000000000000 + n, now() FROM generate_series(1, 20000) n")
            colony.execute(
                "INSERT INTO v3_observe.market_seen (market_id, system_id64, market_at, station_name, goods, buy_prices, stock) "
                "SELECT 9000000000000 + n, 9000000000000 + n, now(), 'Plan Probe', '{}', '{}', '{}' "
                "FROM generate_series(1, 20000) n")
            colony.execute("ANALYZE v3_state.haul_market_station, v3_observe.station_seen, v3_observe.market_seen")
            colony.execute("SET LOCAL plan_cache_mode = 'force_generic_plan'")
            text = _prepared(colony, query, given, "EXPLAIN (FORMAT JSON) ")[0][0]
        plan = json.loads(text) if isinstance(text, str) else text
        used = {node.get("Index Name") for node in plan_nodes(plan[0]["Plan"])}
        assert used & set(index), (index, used)
    for query in (ports_seen.STATIONS_SQL, ports_seen.SIGHTINGS_SQL, ports_seen.markets_sql(True)):
        assert "LIMIT" in query


@pytest.mark.db
def test_only_the_newest_of_each_ports_rows_is_read_and_only_so_many(colony, monkeypatch):
    limiter.reset()
    later = replace(docked(DODEC), economies=docked(DODEC).economies[:2],
                    source_record_ts=NOON, observed_at=NOON)
    configure_observer_session(colony)
    try:
        record_sightings(colony, [later])
    finally:
        for setting in ("ROLE", "lock_timeout", "statement_timeout"):
            colony.execute(f"RESET {setting}")
    (answer,) = ask(colony, SITE_SYSTEM)
    dodec = port(answer.json(), DODEC)
    assert dodec["economies_at"] == "2026-12-20T12:00:00Z" and len(dodec["economies"]) == 2


def the_listener_keeps(connection, *sightings) -> None:
    configure_observer_session(connection)
    try:
        for one in sightings:
            record_sightings(connection, [one])
    finally:
        for setting in ("ROLE", "lock_timeout", "statement_timeout"):
            connection.execute(f"RESET {setting}")


@pytest.mark.db
def test_one_port_with_many_rows_does_not_hide_the_others(colony, monkeypatch):
    """A busy starport wrote a row at nearly every docking until 23 December 2026."""
    limiter.reset()
    monkeypatch.setattr(ports_seen, "SIGHTINGS_SQL",
                        ports_seen.SIGHTINGS_SQL.replace(f"LIMIT {ports_seen.MOST_SIGHTINGS}", "LIMIT 3"))
    busy = docked(DODEC)
    the_listener_keeps(colony, *(replace(busy, services=("dock", f"made up {number}"), source_record_ts=NOON + number * DAY / 24,
                                         observed_at=NOON + number * DAY / 24) for number in range(1, 6)))
    (answer,) = ask(colony, SITE_SYSTEM)
    ground = port(answer.json(), GROUND_PORT)
    assert ground["economies_from"] == "docking" and ground["economies"][0]["share"] is not None


@pytest.mark.db
def test_a_mission_ships_old_rows_are_no_port(colony):
    limiter.reset()
    ship = replace(docked(GROUND_PORT), market_id=127000256, station_name="Rescue Ship", station_type="SurfaceStation")
    the_listener_keeps(colony, ship)
    (answer,) = ask(colony, SITE_SYSTEM)
    assert "127000256" not in {one["market_id"] for one in answer.json()["ports"]}


@pytest.mark.db
def test_the_day_a_port_was_first_docked_at_finished_is_said_where_the_feed_knew_its_site(colony):
    limiter.reset()
    port_, earlier = docked(DODEC), 40 * DAY
    kept = lambda market, name, kind, when: replace(  # noqa: E731
        port_, market_id=market, station_name=name, station_type=kind, source_record_ts=when, observed_at=when)
    start = NOON - earlier
    the_listener_keeps(
        colony,
        # On the ground: one number all along. A finished port changes later, and that is not the day.
        kept(4400000001, "Planetary Construction Site: Test Port 21", "PlanetaryConstructionDepot", start),
        kept(4400000001, "Test Port 21", "CraterOutpost", start + 5 * DAY),
        kept(4400000001, "Test Port 21", "CraterPort", start + 9 * DAY),
        # In orbit: a new number, the same name.
        kept(4400000002, "Orbital Construction Site: Test Port 22", "SpaceConstructionDepot", start),
        kept(4400000003, "Test Port 22", "Outpost", start + 7 * DAY),
        # Never seen being built, and still being built.
        kept(4400000004, "Test Port 23", "Outpost", start),
        kept(4400000005, "Orbital Construction Site: Test Port 24", "SpaceConstructionDepot", start))
    (answer,) = ask(colony, SITE_SYSTEM)
    found = {one["name"]: (one["finished_at"], one["building"]) for one in answer.json()["ports"]
             if one["name"].startswith("Test Port 2")}
    day = lambda days: (start + days * DAY).strftime("%Y-%m-%dT%H:%M:%SZ")  # noqa: E731
    assert found == {"Test Port 21": (day(5), False), "Test Port 22": (day(7), False),
                     "Test Port 23": (None, False), "Test Port 24": (None, True)}


@pytest.mark.db
def test_the_last_docking_says_when_the_figures_still_stood_and_where_the_port_is(colony):
    limiter.reset()
    (before,) = ask(colony, SITE_SYSTEM)
    colony.execute(
        "INSERT INTO v3_observe.station_seen (market_id, system_id64, last_seen_at, planet, faction, station_state) VALUES "
        "(%s, %s, %s, 'LP 634-1 3 a', 'Test Faction', 'DamagedHuman'), (4400000009, %s, %s, NULL, NULL, NULL)",
        (GROUND_PORT, SITE_SYSTEM, NOON + 2 * DAY, SITE_SYSTEM, NOON))
    (after,) = ask(colony, SITE_SYSTEM)
    was, now = port(before.json(), GROUND_PORT), port(after.json(), GROUND_PORT)
    assert (was["docked_at"], was["planet"], was["run_by"], was["damaged"]) == (None, None, None, False)
    assert (now["docked_at"], now["planet"], now["run_by"], now["damaged"]) == (
        "2026-12-22T12:00:00Z", "LP 634-1 3 a", "Test Faction", True)
    # The day the figures were first so stays beside it.
    assert now["economies_at"] == was["economies_at"] and now["last_seen_at"] == now["docked_at"]
    # A station only this table names has nothing to show, and is not listed.
    assert len(after.json()["ports"]) == len(before.json()["ports"])
