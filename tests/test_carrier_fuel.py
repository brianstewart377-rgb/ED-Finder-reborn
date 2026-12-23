"""A fleet carrier's fuel (edfinder_api/haul/carrier_fuel.py, migration 058),
from its status line to ``GET /api/v1/haul/carriers``.

What must hold: what is in the tank is what the newest status line says, however
the journals arrive, and a line without it changes nothing; how full the carrier
is counts its crew and services too; tritium in the hold is said only where the
goods aboard are known; the seller named is the nearest one a large ship can fill
up at by a market read lately; nothing is looked for when the carrier is there;
no member sees another's; and a build that is live before the migration works.

The status lines are real (tests/fixtures/haul/carrier-journal-samples.jsonl:
one jump is between the second and the third, 290 t before it and 187 t after),
and so are the markets, of twelve real Spansh records. The page's sum is checked in
apps/web/src/lib/features/haul/carrier-fuel.test.ts.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import math
from pathlib import Path

import pytest

from edfinder_api.haul import carrier, carrier_answer, carrier_fuel
from tests.helpers.finder_seed import _prepared, plan_nodes
from tests.test_carrier_place import LOCATED, changed, mine, stats
from tests.test_haul_carrier import CARRIER, lines
from tests.test_haul_page import database, send, session  # noqa: F401
from tests.test_haul_sellers import markets, position, record_of, records  # noqa: F401
from tests.test_plugin_events import MINE, events_database  # noqa: F401

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "sql/v3/migrations/058_v3_haul_carrier_fuel.sql"
STATUS = [line for line in lines() if line["event"] == "CarrierStats"]
BEFORE, _, AFTER = STATUS
SOL, LHS_3447 = 10477373803, 5070611621289
TRITIUM_ID = 128961249
NOW = datetime(2026, 12, 23, tzinfo=timezone.utc)


# -- without a database ----------------------------------------------------------------------


def test_the_real_status_lines_say_what_is_in_the_tank():
    assert [carrier.stats_of(line).fuel_t for line in STATUS] == [290, 290, 187]
    for odd in (None, "290", 290.5, -1, True, 10_001):
        assert carrier.stats_of({**BEFORE, "FuelLevel": odd}).fuel_t is None
    without = {key: value for key, value in BEFORE.items() if key != "FuelLevel"}
    # As every plugin before 0.10.0 sends it: the rest of the line is read as before.
    assert carrier.stats_of(without) == carrier.Stats(CARRIER, "AAA-000", 18_777, 20_480)


def row(market_id: int, distance: float, **fields) -> dict:
    return {"market_id": market_id, "station_name": "A port", "system_id64": 1, "distance": distance,
            "distance_to_arrival_ls": 100.0, "largest_pad": "L", "supply": 9_000,
            "market_updated_at": NOW - timedelta(days=1), "live": False, **fields}


def test_the_seller_named_is_the_nearest_a_large_ship_can_use():
    def best(*rows):
        found = carrier_fuel.best(rows, NOW)
        return found and found.market_id
    assert best() is None
    assert best(row(1, 9.0), row(2, 8.0)) == 2
    assert best(row(1, 9.0), row(2, 8.0, largest_pad="M"), row(3, 7.0, largest_pad=None)) == 1
    assert best(row(1, 9.0), row(2, 8.0, market_updated_at=NOW - timedelta(days=31))) == 1
    # In one system the shorter flight from the star.
    assert best(row(1, 8.0, distance_to_arrival_ls=None), row(2, 8.0, distance_to_arrival_ls=2e5), row(3, 8.0)) == 3
    # None of them suits: the nearest all the same.
    assert best(row(1, 9.0, largest_pad="M"), row(2, 8.0, largest_pad="S")) == 2


def test_frontiers_own_answer_says_what_is_in_the_tank():
    """``fuel``, by the community's description of it: tonnes, at most 1,000.
    Whose is read is in tests/test_carrier_runner.py."""
    assert [carrier_answer.tank_of({"fuel": said}) for said in ("640", 640, 640.0, "0", 1_000)] == [640, 640, 640, 0, 1_000]
    for odd in (None, "", "lots", "6.4e2", -1, 1_001, True, 3.5, [640], {"t": 640}):
        assert carrier_answer.tank_of({"fuel": odd}) is None
    assert carrier_answer.tank_of({}) is None and carrier_answer.tank_of([]) is None
    # It is not put in the goods' line, which goes the way of the plugin's.
    event = carrier_answer.list_event({"name": {"callsign": "ABC-123"}, "cargo": [], "fuel": "640"}, "2026-12-23T12:00:00Z")
    assert set(event) == {"timestamp", "event", "Callsign", "Cargo"}


def test_the_migration_only_adds_two_columns():
    text = MIGRATION.read_text(encoding="utf-8")
    assert "\nBEGIN;\nSET LOCAL lock_timeout = '5s';\n" in text and text.rstrip().endswith("COMMIT;")
    body = text[text.index("BEGIN;"):]
    assert body.count("ADD COLUMN IF NOT EXISTS") == 2
    assert not any(word in body for word in ("DEFAULT", "UPDATE", "INSERT", "INDEX", "CREATE", "DROP"))
    assert b"\r\n" not in MIGRATION.read_bytes()


# -- through the addresses ----------------------------------------------------------------------


def at(system: int, when: str = "2026-12-20T10:00:00Z") -> dict:
    """The game's line that places the carrier, CHANGED to one of the test's systems."""
    return changed(LOCATED, when, SystemAddress=system, StarSystem="Somewhere")


def apart(one: int, other: int) -> float:
    return math.dist(position(record_of(one)), position(record_of(other)))


def plain_sellers(system: int) -> dict[int, float]:
    """Worked out here the plain way: every fixed station of the records with 500 t of it or more, and
    how far its system is."""
    found = {}
    for record in records():
        whole = [*(record.get("stations") or []), *(
            one for body in record.get("bodies") or [] for one in body.get("stations") or [])]
        for station in whole:
            kind = station.get("type") or ""
            goods = (station.get("market") or {}).get("commodities") or []
            supply = max((good["supply"] for good in goods if good["commodityId"] == TRITIUM_ID), default=0)
            if record.get("population") and supply >= 500 and "Carrier" not in kind and "Mega" not in kind:
                found[station["id"]] = apart(system, record["id64"])
    return found


@pytest.mark.db
def test_the_tank_the_hold_and_how_full_it_is_come_with_where_it_is(database):  # noqa: F811
    goods = {"timestamp": "2026-11-08T10:30:00Z", "event": "CapiFleetCarrier", "Callsign": "AAA-000",
             "Cargo": [{"Name": "tritium", "Count": 500}, {"Name": "steel", "Count": 18_277}]}

    async def scenario(client, key):
        # The newest first: an older line sent after it changes nothing.
        await send(client, key, [AFTER, at(SOL)])
        await send(client, key, [BEFORE])
        no_list = await mine(client)
        await send(client, key, [goods])
        listed = await mine(client)
        # A line from a plugin that does not send it leaves the tank as it was.
        without = {key: value for key, value in changed(AFTER, "2026-11-09T10:00:00Z").items() if key != "FuelLevel"}
        await send(client, key, [without])
        return no_list, listed, await mine(client)
    (no_list,), (listed,), (after,) = session(database, scenario)
    said = {key: no_list[key] for key in ("fuel_t", "fuel_at", "tritium_t", "used_t", "tritium_near")}
    # Of 25,000 t its status line has 1,703 t free: 18,777 t of cargo and 4,520 t of crew and services.
    assert said == {"fuel_t": 187, "fuel_at": "2026-11-08T10:02:43Z", "tritium_t": None, "used_t": 25_000 - 1_703,
                    "tritium_near": None}
    assert (listed["tritium_t"], listed["used_t"], listed["fuel_t"]) == (500, 25_000 - 1_703, 187)
    assert (after["fuel_t"], after["fuel_at"]) == (187, "2026-11-08T10:02:43Z")


@pytest.mark.db
def test_the_same_journals_sent_again_by_a_plugin_that_sends_it_fill_the_tank_in(database):  # noqa: F811
    without = {key: value for key, value in AFTER.items() if key != "FuelLevel"}

    async def scenario(client, key):
        first = await send(client, key, [without, at(SOL)])
        empty = await mine(client)
        again = await send(client, key, [AFTER])
        third = await send(client, key, [AFTER])
        return first, empty, again, third, await mine(client)
    first, (empty,), again, third, (filled,) = session(database, scenario)
    assert (empty["fuel_t"], empty["used_t"]) == (None, 23_297)
    assert (again["kept"], third["kept"]) == (1, 0)
    assert filled["fuel_t"] == 187 and first["refused"] == 0


@pytest.mark.db
def test_the_nearest_seller_is_named_when_there_is_a_way_to_go_and_only_to_its_owner(markets):  # noqa: F811
    async def scenario(client, key):
        await send(client, key, [stats("2026-12-20T09:00:00Z"), at(LHS_3447)])
        way, there, nowhere = [await mine(client, **asked) for asked in (
            {"to": str(SOL)}, {"to": str(LHS_3447)}, {})]
        theirs = (await client.get("/api/v1/haul/carriers", params={"to": str(SOL)},
                                   headers={"X-Test-Account": "theirs"})).json()
        return way, there, nowhere, theirs
    (way,), (there,), (nowhere,), theirs = session(markets, scenario)
    assert there["tritium_near"] is None and nowhere["tritium_near"] is None and theirs["carriers"] == []
    near = way["tritium_near"]
    sellers = plain_sellers(LHS_3447)
    assert len(sellers) > 8
    # The records' markets are months old, so none was read lately, and the nearest of all is named.
    assert near["old"] is True and near["supply"] >= 500
    assert abs(near["distance_ly"] - min(sellers.values())) < 0.06


@pytest.mark.db
def test_the_look_up_goes_by_the_indexes_and_stops(markets):  # noqa: F811
    with markets.transaction(force_rollback=True):
        # As many stations that sell it as there are far from here: reading them all would cost more
        # than looking into the systems near the carrier one by one.
        markets.execute(
            "INSERT INTO v3_state.haul_market_station (market_id, system_id64, station_name, market_updated_at, seen_fill_id) "
            "SELECT 9000000000000 + n, 9000000000000 + n, 'Plan Probe', now(), (SELECT max(fill_id) FROM v3_state.haul_market_fill) "
            "FROM generate_series(1, 20000) n")
        markets.execute("INSERT INTO v3_state.haul_market (market_id, commodity_id, buy_price, supply) "
                        "SELECT 9000000000000 + n, %s, 50000, 900 FROM generate_series(1, 20000) n", (TRITIUM_ID,))
        markets.execute("ANALYZE v3_state.haul_market_station, v3_state.haul_market, v3_state.reach_anchor")
        markets.execute("SET LOCAL enable_seqscan = off")
        markets.execute("SET LOCAL enable_sort = off")
        found = _prepared(markets, carrier_fuel.nearest_sql(True), [0.0, 0.0, 0.0, "tritium", 500], "EXPLAIN (FORMAT JSON) ")[0][0]
    nodes = list(plan_nodes(found[0]["Plan"]))
    assert {"reach_anchor_position", "haul_market_station_system_idx"} <= {node.get("Index Name") for node in nodes}
    assert sum(node["Node Type"] == "Limit" for node in nodes) >= 2


@pytest.mark.db
def test_a_build_that_is_live_before_058_says_nothing_of_the_tank_and_takes_it_up(database, monkeypatch):  # noqa: F811
    monkeypatch.setattr(carrier, "_FUEL", False)
    for column in ("fuel_at", "fuel_t"):
        database.execute("ALTER TABLE v3_private.haul_carrier DROP COLUMN %s" % column)

    async def scenario(client, key):
        early = await send(client, key, [AFTER, at(SOL)])
        before = await mine(client)
        for _ in range(2):
            database.execute(MIGRATION.read_text(encoding="utf-8"))
        await send(client, key, [AFTER])
        return early, before, await mine(client)
    early, (before,), (after,) = session(database, scenario)
    assert early["refused"] == 0 and (before["fuel_t"], before["used_t"]) == (None, 23_297)
    assert after["fuel_t"] == 187
    assert database.execute("SELECT count(*) FROM v3_private.haul_carrier WHERE owner_account_id <> %s",
                            (MINE,)).fetchone() == (0,)
