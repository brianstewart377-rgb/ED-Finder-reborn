"""Where to mine and where to sell it for a power's merits (edfinder_api/mining_places.py, ``GET /api/v1/mining/places``).

The systems, rings, hotspots, stations, prices and powers are those of the twelve real Spansh records, loaded with the nightly
work's own programs. What the site answers is compared with the same read off the records here, the plain way, for every power
there is among them. The one free system in them is far from any other: where the tests need it near a power's own, it is moved
and given that power, and the test says so. Names are never printed.

The last part looks only at how PostgreSQL goes about it at the Pi's sizes, on made-up rows. The parts marked "db" need
RATINGS_V4_VALIDATION_DATABASE_URL.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import json
import math
import os
import time
import uuid

from psycopg import sql
from psycopg.conninfo import conninfo_to_dict
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://mining-test.invalid")

from edfinder_api import mining_places  # noqa: E402
from edfinder_api.routers import mining as route  # noqa: E402
from shared_contracts.mined_goods import CORE, HOTSPOTS, LASER, MINED  # noqa: E402
from spansh_delta import haul_markets  # noqa: E402
from tests.helpers.finder_seed import _prepared, as_if_it_held, plan_nodes  # noqa: E402
from tests.test_can_claim import MODES, PI_PLANNER_SETTINGS, rows_read  # noqa: E402
from tests.test_galaxy_scores import template  # noqa: E402, F401
from tests.test_galaxy_update import run as nightly_update  # noqa: E402
from tests.test_haul_markets import MADE, every_station, moving  # noqa: E402
from tests.test_haul_sellers import position, records as real_records  # noqa: E402
from tests.test_mining_markets import BEFORE_070, NUMBERS, powers_known, wanted, with_a_power  # noqa: E402
from tests.test_reach import copy_of, work_out  # noqa: E402

SOL = 10477373803
SYMBOLS = {number: symbol for symbol, number in NUMBERS.items()}
HELD = [record for record in real_records() if record.get("controllingPower")]
FREE, = [record for record in real_records() if record.get("powerState") == "Unoccupied"]
POWERS = sorted({record["controllingPower"] for record in HELD})
SAME = ("held", "with_buyer", "with_ring")


# -- read off the records, the plain way --------------------------------------------------------


def rings_of(record: dict) -> dict[str, dict]:
    return {ring["name"]: {
        "name": ring["name"], "body": body["name"], "type": ring["type"], "reserve": ring.get("reserveLevel") or body.get("reserveLevel"),
        "arrival_ls": pytest.approx(body["distanceToArrival"]), "mapped": isinstance(ring.get("signals"), dict),
        "hotspots": sorted(({"good": good.lower(), "count": many} for good, many in ((ring.get("signals") or {}).get("signals") or {}).items()
                            if many and good.lower() in HOTSPOTS), key=lambda one: one["good"])}
        for body in record["bodies"] for ring in body.get("rings") or []}


PADS = {"S": ("S", "M", "L", None), "M": ("M", "L"), "L": ("L",)}


def ports_of(record: dict, pad: str, how: tuple[str, ...] = MINED) -> dict[str, dict]:
    found = {}
    for station in every_station(record) if with_a_power(record) else []:
        seen = haul_markets._time((station.get("market") or {}).get("updateTime"))
        largest = haul_markets.largest_pad(station.get("landingPads"))
        if moving(station) or not wanted(station) or seen < MADE - timedelta(days=180) or largest not in PADS[pad]:
            continue
        if not {SYMBOLS[number] for number in wanted(station)} & set(how):
            continue
        found[str(station["id"])] = {
            "market_id": str(station["id"]), "name": station["name"], "type": station["type"], "pad": largest,
            "arrival_ls": pytest.approx(station["distanceToArrival"]), "settlement": "Settlement" in station["type"], "seen_at": seen,
            "goods": {SYMBOLS[number]: both for number, both in wanted(station).items()}}
    return found


def nearest_first(here: dict, records: list[dict], reach: float) -> list[dict]:
    return [one for one in records if math.dist(position(here), position(one)) <= reach]


def same_port(said: dict, real: dict) -> bool:
    return {**said, "seen_at": datetime.fromisoformat(said["seen_at"]),
            "goods": {good["good"]: (good["sell_price"], good["demand"]) for good in said["goods"]}} == real


def worth(port: dict, hold: int, how: tuple[str, ...] = MINED) -> int:
    return max(price * min(tonnes, hold) for good, (price, tonnes) in port["goods"].items() if good in how)


# -- which rings and mines are given, without a database ----------------------------------------


def a_ring(name: str, *spots: str, arrival: float = 100.0) -> mining_places.Ring:
    return mining_places.Ring({"name": name, "arrival_ls": arrival}, dict.fromkeys(spots, 1))


WANTS = [mining_places.Port({}, tuple(mining_places.Good(good, good, 1_000, 500) for good in ("platinum", "monazite", "musgravite")))]
CORE_RINGS = [a_ring(f"Test {number} A Ring", "monazite", "musgravite") for number in range(mining_places.RINGS)]


def test_the_ring_for_the_members_way_of_mining_is_not_cut_off_for_eight_of_the_other():
    """Nine rings, and eight are given: the one with platinum is the furthest out and has one kind of hotspot, not two."""
    platinum = a_ring("Test 9 A Ring", "platinum", arrival=9_000.0)
    rings = [*CORE_RINGS, platinum]
    assert mining_places.best_rings(rings, WANTS, "laser") == (platinum, *CORE_RINGS[:-1])
    assert mining_places.best_rings(rings, WANTS, "core")[0] == CORE_RINGS[0] and platinum not in mining_places.best_rings(rings, WANTS, "core")
    # What else is wanted comes before what nobody wants, and that before none on record.
    other, bare = a_ring("Test 10 A Ring", "tritium", arrival=1.0), a_ring("Test 11 A Ring", arrival=0.5)
    assert mining_places.best_rings([bare, other, CORE_RINGS[0], platinum], WANTS, "laser") == (platinum, CORE_RINGS[0], other, bare)


def test_the_mine_for_the_members_way_of_mining_is_not_cut_off_for_three_nearer_ones_of_the_other():
    near = [mining_places.Mine({"name": "Test"}, (CORE_RINGS[number],), 2.0 + number) for number in range(mining_places.MINES)]
    bare = mining_places.Mine({"name": "Test"}, (a_ring("Test 11 A Ring"),), 1.0)
    platinum = mining_places.Mine({"name": "Test"}, (a_ring("Test 9 A Ring", "platinum"),), 19.0)
    assert mining_places.best_mines([bare, *near, platinum], WANTS, "laser") == (platinum, *near[:2])
    assert mining_places.best_mines([bare, *near, platinum], WANTS, "core") == (near[0], near[1], near[2])


# -- the site -----------------------------------------------------------------------------------


def prepare(galaxy, directory, records) -> None:
    """A night's work on all of them: the galaxy, who holds what, the markets, and where people live."""
    nightly_update(galaxy, directory, records)
    powers_known(galaxy.connection, records)
    assert haul_markets.keep(galaxy.connection, directory, MADE, progress=False, systems=records).mining.at_work
    work_out(galaxy)


@pytest.fixture(scope="module")
def site(template, tmp_path_factory):  # noqa: F811
    with copy_of(template) as galaxy:
        prepare(galaxy, tmp_path_factory.mktemp("mining"), list(galaxy.records.values()))
        yield galaxy


@pytest.fixture
def own_site(template, tmp_path):  # noqa: F811
    """One for a test that changes it."""
    with copy_of(template) as galaxy:
        prepare(galaxy, tmp_path, list(galaxy.records.values()))
        yield galaxy


def asked(galaxy, *questions: dict, signed_in: bool = True) -> list:
    import asyncpg
    from fastapi import FastAPI
    import httpx

    from edfinder_api.config import limiter
    from edfinder_api.deps import get_readonly_pool

    async def who(_):
        return object() if signed_in else None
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
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://mining.test") as client:
                return [await client.get("/api/v1/mining/places", params=one) for one in questions]
        finally:
            await pool.close()
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(route, "get_request_user", who)
        return asyncio.run(scenario())


def ask(galaxy, power: str, near: dict | int = SOL, **more) -> dict:
    answer, = asked(galaxy, {"power": power, "near": str(near["id64"] if isinstance(near, dict) else near), "how": "all", **more})
    assert answer.status_code == 200
    assert answer.headers["cache-control"] == "private, no-store"
    return answer.json()


@pytest.mark.db
@pytest.mark.parametrize("goal", ["ours", "weaken"])
@pytest.mark.parametrize("pad", ["S", "M", "L"])
def test_for_every_power_the_systems_it_or_another_holds_with_their_rings_and_the_ports_that_buy(site, goal, pad):
    shown = 0
    for power in POWERS:
        for here in HELD:
            answer = ask(site, power, here, goal=goal, pad=pad, reach=100, hold=200)
            near = [one for one in nearest_first(here, HELD, 100) if (one["controllingPower"] == power) is (goal == "ours")]
            buying = [one for one in near if ports_of(one, pad)]
            both = {str(one["id64"]): one for one in buying if rings_of(one)}
            assert [answer["counts"][name] for name in SAME] == [len(near), len(buying), len(both)]
            assert (answer["ready"], answer["more"], answer["free"], answer["near"]["id64"]) == (True, False, [], str(here["id64"]))
            assert {place["system"]["id64"] for place in answer["held"]} == set(both)
            for place in answer["held"]:
                record = both[place["system"]["id64"]]
                shown += 1
                assert (place["state"], place["power"], place["control_progress"], place["reinforcement"], place["undermining"]) == (
                    record["powerState"], record["controllingPower"], record["powerStateControlProgress"],
                    record["powerStateReinforcement"], record["powerStateUndermining"])
                assert datetime.fromisoformat(place["power_seen_at"]) == datetime.fromisoformat(record["timestamps"]["powerState"])
                assert place["distance_ly"] == round(math.dist(position(here), position(record)), 1)
                assert tuple(place["system"][axis] for axis in "xyz") == position(record)
                rings, ports = rings_of(record), ports_of(record, pad)
                # Rings and no belts, none twice, and as the record has them.
                assert len(place["rings"]) == min(len(rings), mining_places.RINGS)
                assert all(ring == rings[ring["name"]] for ring in place["rings"])
                # No ring with hotspots is left out for one without.
                spots = [bool(ring["hotspots"]) for ring in place["rings"]]
                assert spots == sorted(spots, reverse=True)
                # The best ports, in their order, each as the record has it.
                order = sorted(ports.values(), key=lambda port: (
                    port["settlement"] or port["arrival_ls"].expected > mining_places.FAR_LS, -worth(port, 200), int(port["market_id"])))
                assert [port["market_id"] for port in place["ports"]] == [port["market_id"] for port in order[:mining_places.PORTS]]
                same = all(same_port(port, ports[port["market_id"]]) for port in place["ports"])
                assert same
                assert all(good["name"] and good["demand"] > 1 for port in place["ports"] for good in port["goods"])
    assert shown > 4


@pytest.mark.db
def test_a_stronghold_carrier_of_another_power_is_said_and_its_system_comes_last(own_site):
    """Three of the twelve real Strongholds have one on record, each among the stations of its system."""
    carriers = {str(one["id64"]): port["seen_at"] for one in HELD for port in ports_of(one, "S").values()
                if port["name"] == "Stronghold Carrier" and rings_of(one)}
    said = {}
    for power in POWERS:
        for here in HELD:
            places = ask(own_site, power, here, goal="weaken", pad="S", reach=100)["held"]
            seen = [place["carrier_seen_at"] for place in places]
            assert seen == sorted(seen, key=lambda at: at is not None)
            said |= {place["system"]["id64"]: at for place, at in zip(places, seen, strict=True) if at}
            # Of the power's own it is no matter, and not said.
            assert all(place["carrier_seen_at"] is None for place in ask(own_site, power, here, pad="S", reach=100)["held"])
    assert carriers and {id64: datetime.fromisoformat(at) for id64, at in said.items()} == {
        id64: at for id64, at in carriers.items() if id64 in said}
    # CHANGED: a player was there since, and the live feed has it.
    (id64, at), later = next(iter(carriers.items())), MADE + timedelta(days=1)
    record = next(one for one in HELD if str(one["id64"]) == id64)
    own_site.connection.execute(
        "INSERT INTO v3_observe.market_seen (market_id, system_id64, market_at, station_name, station_type, goods, buy_prices, stock) "
        "VALUES (902, %s, %s, 'Stronghold Carrier', 'Planetary Outpost', '{}', '{}', '{}')", (int(id64), later))
    place = next(one for one in ask(own_site, "Another Power", record, goal="weaken", pad="S")["held"] if one["system"]["id64"] == id64)
    assert at < later == datetime.fromisoformat(place["carrier_seen_at"])


@pytest.mark.db
@pytest.mark.parametrize("how, goods", [("laser", LASER), ("core", CORE)])
def test_only_what_the_members_way_of_mining_brings_decides_which_ports_are_best(site, how, goods):
    differs = 0
    for record in HELD:
        ports, every = ports_of(record, "S", goods), ports_of(record, "S")
        place = next((one for one in ask(site, record["controllingPower"], record, pad="S", hold=256, how=how)["held"]
                      if one["system"]["id64"] == str(record["id64"])), None)
        if not rings_of(record) or not ports:
            assert place is None
            continue

        def best(of: dict, counted: tuple[str, ...]) -> list[str]:
            return [port["market_id"] for port in sorted(of.values(), key=lambda port: (
                port["settlement"] or port["arrival_ls"].expected > mining_places.FAR_LS, -worth(port, 256, counted),
                int(port["market_id"])))[:mining_places.PORTS]]
        assert [port["market_id"] for port in place["ports"]] == best(ports, goods)
        # What else the port wants is said all the same.
        same = all(same_port(port, every[port["market_id"]]) for port in place["ports"])
        assert same
        differs += best(ports, goods) != best(every, MINED)
    assert differs


@pytest.mark.db
def test_the_hold_decides_which_port_is_best_and_a_price_of_the_last_days_comes_before_an_old_one(own_site):
    connection = own_site.connection
    power = next(record["controllingPower"] for record in HELD if record["id64"] == SOL)
    place, = ask(own_site, power, hold=1)["held"]
    # By the price alone for one tonne; by what it takes for a full hold.
    ports = ports_of(next(record for record in HELD if record["id64"] == SOL), "L")
    for hold in (1, 2_000):
        place, = ask(own_site, power, hold=hold)["held"]
        near = {market: port for market, port in ports.items() if not port["settlement"] and port["arrival_ls"].expected <= mining_places.FAR_LS}
        assert worth(ports[place["ports"][0]["market_id"]], hold) == max(worth(port, hold) for port in near.values())
    last = place["ports"][-1]["market_id"]
    connection.execute("UPDATE v3_state.mining_market SET market_updated_at = now() - interval '6 days' WHERE market_id = %s", (int(last),))
    assert ask(own_site, power, hold=2_000)["held"][0]["ports"][0]["market_id"] == last


@pytest.mark.db
def test_a_port_whose_pads_are_not_known_is_named_only_for_a_small_one(own_site):
    """CHANGED: the best port of a real system has no pads on record."""
    power = next(record["controllingPower"] for record in HELD if record["id64"] == SOL)
    best = ask(own_site, power)["held"][0]["ports"][0]["market_id"]
    own_site.connection.execute("UPDATE v3_state.mining_market SET largest_pad = NULL WHERE market_id = %s", (int(best),))
    named = {pad: {port["market_id"]: port["pad"] for port in ask(own_site, power, pad=pad)["held"][0]["ports"]} for pad in "SML"}
    assert best not in named["L"] and best not in named["M"] and named["S"].get(best, "no") is None


@pytest.mark.db
def test_the_newer_of_the_nights_file_and_the_live_feed_counts_and_counts_whole(own_site):
    connection = own_site.connection
    record = next(one for one in HELD if one["id64"] == SOL)
    power = record["controllingPower"]
    first = ask(own_site, power)["held"][0]["ports"][0]
    market_id, seen = int(first["market_id"]), datetime.fromisoformat(first["seen_at"])

    def player_saw(at, goods, market=market_id) -> None:
        connection.execute("DELETE FROM v3_observe.market_seen")
        lists = (None, None, None) if goods is None else tuple([good[part] for good in goods] for part in range(3))
        connection.execute(
            "INSERT INTO v3_observe.market_seen (market_id, system_id64, market_at, station_name, station_type, largest_pad, "
            "distance_to_arrival_ls, goods, buy_prices, stock, wanted, sell_prices, demand) VALUES (%s, %s, %s, 'Test Port 1', "
            "'Coriolis Starport', 'L', 5, '{}', '{}', '{}', %s, %s, %s)", (market, SOL, at, *lists))

    def ports() -> dict[str, dict]:
        return {port["market_id"]: port for port in ask(own_site, power)["held"][0]["ports"]}
    platinum = [(NUMBERS["platinum"], 9_999_999, 5_000)]
    # Newer: it stands, with the name the file has for the station, and nothing of the older one beside it.
    player_saw(seen + timedelta(minutes=5), platinum)
    port = ports()[first["market_id"]]
    same = port["name"] == first["name"]
    assert same and datetime.fromisoformat(port["seen_at"]) == seen + timedelta(minutes=5)
    assert [(good["good"], good["sell_price"], good["demand"]) for good in port["goods"]] == [("platinum", 9_999_999, 5_000)]
    # Newer, and wanting nothing any more: the port is not named.
    player_saw(seen + timedelta(minutes=5), [])
    assert first["market_id"] not in ports()
    # Older, of the same second, or written by a listener that says nothing of mined goods: the file's stands.
    for at, goods in ((seen - timedelta(minutes=5), platinum), (seen, platinum), (MADE + timedelta(days=1), None)):
        player_saw(at, goods)
        assert ports()[first["market_id"]] == first
    # A station the file has nothing of: only when somebody saw it after the file was made.
    player_saw(MADE + timedelta(days=1), platinum, market=901)
    assert ports()["901"]["goods"][0]["good"] == "platinum"
    player_saw(MADE - timedelta(days=1), platinum, market=901)
    assert "901" not in ports()


def move_the_free_one(galaxy, source: dict, ly: float, state: str) -> str:
    """CHANGED: the real free system stands ``ly`` from ``source``, whose power works on it, and ``source`` is in ``state``."""
    x, y, z = position(source)
    run, power = galaxy.connection.execute, source["controllingPower"]
    run("UPDATE v3_state.system_state SET x_ly = %s, y_ly = %s, z_ly = %s WHERE system_id64 = %s", (x + ly, y, z, FREE["id64"]))
    run("UPDATE v3_state.reach_anchor SET position = cube(array[%s, %s, %s]::float8[]) WHERE system_id64 = %s", (x + ly, y, z, FREE["id64"]))
    run("UPDATE v3_state.system_state SET power_state = %s WHERE system_id64 = %s", (state, source["id64"]))
    run("DELETE FROM v3_state.system_power WHERE system_id64 = %s", (FREE["id64"],))
    run("INSERT INTO v3_state.system_power (system_id64, power_name, is_controlling, conflict_progress) VALUES (%s, %s, false, 0.4), "
        "(%s, 'Another Power', false, 0.7)", (FREE["id64"], power, FREE["id64"]))
    return power


@pytest.mark.db
def test_a_free_system_is_named_with_a_mine_of_the_powers_own_near_enough(own_site):
    source = next(record for record in HELD if record["name"] == "Borann")
    for state, ly, reaches in (("Fortified", 19.9, True), ("Fortified", 20.1, False), ("Stronghold", 29.9, True), ("Stronghold", 30.1, False),
                               ("Exploited", 1.0, False)):
        power = move_the_free_one(own_site, source, ly, state)
        answer = ask(own_site, power, source, pad="S")
        counts = answer["counts"]
        assert (counts["free"], counts["free_with_buyer"], counts["free_with_mine"]) == (1, 1, int(reaches))
        assert len(answer["free"]) == int(reaches)
        if not reaches:
            continue
        place, = answer["free"]
        mine, = place["mines"]
        assert (place["system"]["id64"], place["state"], place["progress"], place["others"]) == (
            str(FREE["id64"]), "Unoccupied", 0.4, [{"power": "Another Power", "progress": 0.7}])
        assert (mine["system"]["id64"], mine["state"], mine["to_ly"], mine["distance_ly"]) == (str(source["id64"]), state, ly, 0)
        rings, ports = rings_of(source), ports_of(FREE, "S")
        same = all(ring == rings[ring["name"]] for ring in mine["rings"]) and all(
            same_port(port, ports[port["market_id"]]) for port in place["ports"])
        assert same and mine["rings"] and place["ports"]
        # The power's own system is among those it holds as well.
        assert str(source["id64"]) in {one["system"]["id64"] for one in answer["held"]}
        # Nobody else is told of it, and it is nobody's to weaken.
        other = next(one for one in POWERS if one != power)
        assert ask(own_site, other, source, pad="S")["counts"]["free"] == 0
        assert ask(own_site, other, source, pad="S", goal="weaken")["counts"]["free"] == 0


@pytest.mark.db
def test_a_mine_may_lie_outside_the_reach_and_one_without_a_ring_is_none(own_site):
    source = next(record for record in HELD if record["name"] == "Borann")
    power = move_the_free_one(own_site, source, 19.0, "Fortified")
    # Asked from a place 45 ly further on: the free system is within 50 ly, and its mine is not.
    here = next(record for record in own_site.records.values() if record["name"] == "Thaile HW-V e2-7")
    x, y, z = position(source)
    own_site.connection.execute(sql.SQL("UPDATE {}.systems SET x_ly = %s, y_ly = %s, z_ly = %s WHERE id64 = %s").format(
        sql.Identifier(own_site.schema)), (x + 64, y, z, here["id64"]))
    answer = ask(own_site, power, here, pad="S")
    assert (answer["counts"]["held"], answer["counts"]["free_with_mine"]) == (0, 1)
    assert answer["free"][0]["mines"][0]["distance_ly"] == 64 and answer["free"][0]["distance_ly"] == 45
    # A ring that is gone is no ring, in the free system's mine and in a held one.
    own_site.connection.execute(sql.SQL("UPDATE {}.rings SET lifecycle_state = 'RETIRED', retired_at = now() WHERE system_id64 = %s").format(
        sql.Identifier(own_site.schema)), (source["id64"],))
    answer = ask(own_site, power, source, pad="S")
    assert (answer["counts"]["with_buyer"], answer["counts"]["with_ring"], answer["counts"]["free_with_buyer"],
            answer["counts"]["free_with_mine"]) == (1, 0, 1, 0)


@pytest.mark.db
def test_more_than_the_limits_is_said(site, monkeypatch):
    power = POWERS[0]
    here = next(record for record in HELD if record["controllingPower"] != power)
    whole = ask(site, power, here, goal="weaken", reach=100, pad="S")
    assert len(whole["held"]) > 1 and not whole["more"]
    for limit in ("HELD_SHOWN", "HELD_LOOKED", "SYSTEMS_MAX"):
        with monkeypatch.context() as patch:
            patch.setattr(mining_places, limit, 1)
            answer = ask(site, power, here, goal="weaken", reach=100, pad="S")
            assert answer["more"] and len(answer["held"]) <= 1


# -- before the tables, and questions that cannot be asked ---------------------------------------


@pytest.mark.db
def test_before_the_migration_and_before_the_first_night_it_says_so(own_site):
    connection = own_site.connection
    assert ask(own_site, POWERS[0])["filled_at"] is not None
    connection.execute("DELETE FROM v3_state.mining_market")
    empty = ask(own_site, POWERS[0])
    assert (empty["ready"], empty["filled_at"], empty["counts"]["with_buyer"], empty["held"]) == (True, None, 0, [])
    connection.execute(BEFORE_070)
    before = ask(own_site, POWERS[0])
    assert (before["ready"], before["filled_at"], before["held"], before["free"]) == (False, None, [], [])
    assert set(before["counts"].values()) == {0}


@pytest.mark.db
def test_it_is_for_members_and_for_questions_that_can_be_answered(site):
    good = {"power": POWERS[0], "near": str(SOL)}
    nobody, = asked(site, good, signed_in=False)
    assert nobody.status_code == 401
    wrong = [{**good, "near": "1"}, {**good, "near": "9" * 19}, {**good, "near": "Sol"}, {**good, "reach": 150}, {**good, "reach": 75}, {**good, "pad": "XL"},
             {**good, "hold": 0}, {**good, "hold": 2_001}, {**good, "goal": "all"}, {**good, "how": "surface"}, {**good, "power": ""}, {"power": POWERS[0]}]
    assert [one.status_code for one in asked(site, *wrong)] == [404, 404, *[422] * 10]
    unknown = ask(site, "Nobody'; --")
    assert unknown["held"] == [] and unknown["counts"]["held"] == 0


@pytest.mark.db
def test_one_that_takes_too_long_is_ended(site, monkeypatch):
    monkeypatch.setattr(mining_places, "SECONDS", 0.0)
    answer, = asked(site, {"power": POWERS[0], "near": str(SOL)})
    assert answer.status_code == 503


# -- how PostgreSQL goes about it at the Pi's sizes ---------------------------------------------

SIZED = "v3_gen_sized"
# As many as there are within 100 ly of Sol when they are spread like this: about 9,000 of 60,000.
SYSTEMS, WIDE = 60_000, 300
GALAXY_ROWS = {"systems": 198_500_000, "bodies": 599_000_000, "rings": 94_000_000, "ring_signal_current": 60_000_000}
STATE_ROWS = {"v3_state.reach_anchor": 160_000, "v3_state.system_state": 168_000, "v3_state.system_power": 110_000,
              "v3_state.mining_market": 115_000, "v3_observe.market_seen": 9_000}


@pytest.fixture(scope="module")
def sized(site):
    """Made-up rows with the tables' own columns and indexes, and the sizes the Pi has them in told to PostgreSQL. One system in
    eight is held by the power asked about, half by others, a quarter is free; each has 3 rings with 2 hotspots each and, but
    for one in four, 3 buyers."""
    connection = site.connection
    name = sql.Identifier(SIZED)
    connection.execute(sql.SQL("CREATE SCHEMA {}").format(name))
    for table in GALAXY_ROWS:
        connection.execute(sql.SQL("CREATE TABLE {0}.{1} (LIKE {2}.{1} INCLUDING ALL)").format(
            name, sql.Identifier(table), sql.Identifier(site.schema)))
    someone, now = uuid.UUID(int=1), datetime.now(timezone.utc)
    ours = "source_id, source_run_id, freshness_checked_at"
    x, y, z = ("(mod(n * %d, %d))::float8 * %d / %d - %d" % (step, size, WIDE, size, WIDE // 2)
               for step, size in ((7919, 4001), (104729, 4003), (1299709, 3989)))
    connection.execute(
        f"""INSERT INTO {SIZED}.systems (id64, name, x_ly, y_ly, z_ly, loaded_body_count, grid_x, grid_y, grid_z, macro_grid_key, {ours})
            SELECT n, 'Plan Probe ' || n, {x}, {y}, {z}, 5, 0, 0, 0, 0, 40, %s, %s FROM generate_series(1::bigint, {SYSTEMS}) n""",
        (someone, now))
    connection.execute(
        f"""INSERT INTO {SIZED}.bodies (body_pk, system_id64, name, distance_from_arrival_ls, {ours})
            SELECT n * 10 + b, n, 'Plan Probe', 500, 40, %s, %s FROM generate_series(1::bigint, {SYSTEMS}) n, generate_series(1, 3) b""",
        (someone, now))
    connection.execute(
        f"""INSERT INTO {SIZED}.rings (ring_pk, body_pk, system_id64, kind, name, ring_type_id, reserve_type_id, signals_complete, {ours})
            SELECT body_pk, body_pk, system_id64, 'RING', 'Plan Probe A Ring', 4, 5, true, 40, %s, %s FROM {SIZED}.bodies""", (someone, now))
    connection.execute(
        f"""INSERT INTO {SIZED}.ring_signal_current (ring_pk, signal_type_id, signal_count, source_run_id, observed_at)
            SELECT ring_pk, spot, 2, %s, %s FROM {SIZED}.rings CROSS JOIN unnest(ARRAY[101, 110]) spot""", (someone, now))
    for table in ("v3_observe.market_seen", "v3_state.mining_market", "v3_state.reach_anchor", "v3_state.system_state"):
        connection.execute(f"DELETE FROM {table}")
    connection.execute(
        f"""INSERT INTO v3_state.system_state (system_id64, name, x_ly, y_ly, z_ly, population, controlling_power, power_state,
                                               system_updated_at, content_hash, source)
            SELECT id64, name, x_ly, y_ly, z_ly, 1000,
                   CASE WHEN mod(id64, 8) = 0 THEN 'Asked' WHEN mod(id64, 8) < 5 THEN 'Other ' || mod(id64, 8) END,
                   CASE WHEN mod(id64, 8) < 5 THEN (ARRAY['Stronghold', 'Fortified', 'Exploited', 'Exploited'])[1 + mod(id64 / 8, 4)]
                        WHEN mod(id64, 8) < 7 THEN 'Unoccupied' END, now(), 'test', 'test' FROM {SIZED}.systems""")
    connection.execute("INSERT INTO v3_state.reach_anchor (system_id64, position) "
                       "SELECT system_id64, cube(array[x_ly, y_ly, z_ly]) FROM v3_state.system_state")
    connection.execute(
        "INSERT INTO v3_state.system_power (system_id64, power_name, is_controlling) SELECT system_id64, "
        "coalesce(controlling_power, 'Asked'), controlling_power IS NOT NULL FROM v3_state.system_state WHERE power_state IS NOT NULL")
    lists = f"ARRAY{sorted(NUMBERS.values())[:10]}, ARRAY(SELECT 1000 * generate_series(1, 10)), ARRAY(SELECT 100 * generate_series(1, 10))"
    connection.execute(
        "INSERT INTO v3_state.mining_market (market_id, system_id64, station_name, station_type, largest_pad, distance_to_arrival_ls, "
        f"market_updated_at, goods, sell_prices, demand) SELECT system_id64 * 10 + port, system_id64, 'Test Port', 'Outpost', 'L', 100, now(), {lists} "
        "FROM v3_state.system_state CROSS JOIN generate_series(1, 3) port WHERE power_state IS NOT NULL AND mod(system_id64 / 8, 4) <> 0")
    connection.execute(
        "INSERT INTO v3_observe.market_seen (market_id, system_id64, market_at, station_name, goods, buy_prices, stock, wanted, sell_prices, demand) "
        "SELECT market_id, system_id64, now(), 'Test Port', '{}', '{}', '{}', goods, sell_prices, demand FROM v3_state.mining_market WHERE mod(market_id, 12) = 1")
    for table, rows in GALAXY_ROWS.items():
        as_if_it_held(connection, SIZED, table, rows)
    for table, rows in STATE_ROWS.items():
        as_if_it_held(connection, *table.split("."), rows)
    return site


class Explained:
    """The pool's connection, with every statement run a second time to see how PostgreSQL went about it."""

    def __init__(self, connection, mode: str) -> None:
        self.connection, self.mode = connection, mode
        self.steps: list[dict] = []

    def _look(self, statement: str, values: tuple) -> None:
        with self.connection.transaction(force_rollback=True):
            for setting, value in PI_PLANNER_SETTINGS.items():
                self.connection.execute("SELECT set_config(%s, %s, true)", (setting, value))
            self.connection.execute("SET LOCAL jit = off")
            self.connection.execute("SELECT set_config('plan_cache_mode', %s, true)", (self.mode,))
            found = _prepared(self.connection, statement, list(values), "EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON) ")[0][0]
        self.steps += plan_nodes((json.loads(found) if isinstance(found, str) else found)[0]["Plan"])


@pytest.mark.db
@pytest.mark.parametrize("mode", MODES)
@pytest.mark.parametrize("goal", ["ours", "weaken"])
def test_at_the_pis_sizes_no_table_is_read_whole_and_rings_only_where_somebody_buys(sized, goal, mode, capsys):
    """The whole question, at the busiest place and the widest reach: about 9,000 systems with people within 100 ly."""
    import asyncpg

    seen: list[tuple[str, tuple]] = []
    settings = conninfo_to_dict(sized.conninfo)

    async def scenario():
        connection = await asyncpg.connect(
            host=settings.get("host"), port=int(settings.get("port", 5432)), user=settings.get("user"),
            password=settings.get("password"), database=settings.get("dbname"))

        class Listening:
            def __getattr__(self, name):
                async def said(statement, *values):
                    seen.append((statement, values))
                    return await getattr(connection, name)(statement, *values)
                return said
        try:
            middle = await connection.fetchval(f"SELECT id64 FROM {SIZED}.systems ORDER BY x_ly ^ 2 + y_ly ^ 2 + z_ly ^ 2 LIMIT 1")
            began = time.perf_counter()
            found = await mining_places._read(
                Listening(), SIZED, near=middle, power="Asked", goal=goal, reach=100, pad="L", hold=256, how="all")  # type: ignore[arg-type]
            return found, time.perf_counter() - began
        finally:
            await connection.close()
    found, took = asyncio.run(scenario())
    with capsys.disabled():
        print(f"\n{goal}, {mode}: {found.counts}, {took:.2f} s with everything in memory")
    assert len(found.held) == mining_places.HELD_SHOWN and found.more
    assert len(found.free) == (mining_places.FREE_SHOWN if goal == "ours" else 0)
    assert all(len(place.ports) == 3 and (len(place.rings) == 3 or place.mines) for place in (*found.held, *found.free))
    assert found.counts["held"] > 900

    look = Explained(sized.connection, mode)
    for statement, values in seen:
        look._look(statement, values)
    whole = {one["Relation Name"] for one in look.steps if one["Node Type"] in ("Seq Scan", "Sample Scan") and "Relation Name" in one}
    big = {*GALAXY_ROWS, *(table.split(".")[1] for table in STATE_ROWS)}
    # One row is enough to see that the table has any.
    once = {one["Relation Name"] for one in look.steps if one["Node Type"] == "Seq Scan" and one["Actual Rows"] * one["Actual Loops"] <= 1}
    # The live feed's own table is a day's stations, a few MB: to go through it is as good as 3,000 looks into it.
    assert not (whole - once - {"market_seen"}) & big, whole
    used = {one["Index Name"] for one in look.steps if "Index Name" in one}
    assert {"reach_anchor_position", "mining_market_system_idx"} <= used
    looked_in = mining_places.HELD_LOOKED + (mining_places.MINES_LOOKED if goal == "ours" else 0)
    assert 0 < rows_read(look.steps, "rings") <= looked_in * 3
    assert rows_read(look.steps, "ring_signal_current") <= looked_in * 3 * 2
    assert rows_read(look.steps, "bodies") <= looked_in * 3
    # Who buys: only in the systems that fit, each station once by the file and once by the feed.
    assert rows_read(look.steps, "mining_market") <= 2 * 3 * mining_places.SYSTEMS_MAX
