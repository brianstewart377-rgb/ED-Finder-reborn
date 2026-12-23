"""Which reading of a station's market counts (edfinder_api/haul/markets.py,
migration 061): Spansh's file of the night, or what a player saw since.

What must hold: the newer one, and whole. A good the newer one has not got is
sold out, whatever the older one says; an empty shelf is a shelf; a station the
file has nothing of counts only when somebody saw it after the file was made;
the same rule at Where to buy, in "Sells" on the System page and for a
carrier's fuel; and before 061, or with nothing in its table, every answer is
as it was. The nightly work clears what its file knows as well, and nothing else.

The markets are the real ones of the twelve real Spansh records, as the nightly
work keeps them. What a player saw since is made from them by moving a market's
time and taking goods off the shelf. Station names are never printed.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from edfinder_api.haul import carrier_fuel, markets as readings
from spansh_delta import commodities, haul_markets
from tests.test_haul_page import database, session  # noqa: F401
from tests.test_haul_sellers import MADE, answered, ask, construction, markets, position, record_of, records, sellers_of  # noqa: F401
from tests.test_plugin_events import SITE_SYSTEM, events_database  # noqa: F401
from tests.test_ports_seen import ask as ask_for_ports, colony, limiter  # noqa: F401

NOW = datetime.now(timezone.utc).replace(microsecond=0)
MINUTE, HOUR, DAY = timedelta(minutes=1), timedelta(hours=1), timedelta(days=1)
SOL = 10477373803

pytestmark = pytest.mark.db


def held(system: int | None = None) -> dict[int, haul_markets.Station]:
    """The real stations the nightly work keeps, by number."""
    (fuel,) = [good.commodity_id for good in commodities.read() if good.symbol == commodities.FUEL]
    return {station.market_id: station for record in records() if system in (None, record["id64"])
            for station in haul_markets.stations_of(record, construction() | {fuel}) if station.goods}


@pytest.fixture
def shelves(markets):  # noqa: F811
    markets.execute("DELETE FROM v3_observe.market_seen")
    yield markets
    markets.execute("DELETE FROM v3_observe.market_seen")


def looked(connection, station, at, goods, *, market_id=None) -> None:
    """A player saw these goods at the station, as the listener keeps it."""
    connection.execute(
        "INSERT INTO v3_observe.market_seen (market_id, system_id64, market_at, station_name, station_type, largest_pad, "
        "distance_to_arrival_ls, goods, buy_prices, stock) VALUES (%s, %s, %s, 'Test Port 1', 'Outpost', 'L', 7, %s, %s, %s)",
        (market_id or station.market_id, station.system_id64, at, *([good[part] for good in goods] for part in range(3))))


def every_market(connection, live: bool) -> dict[tuple[int, int], tuple]:
    rows = connection.execute(
        "WITH near AS (SELECT system_id64 FROM v3_state.reach_anchor), wanted AS (SELECT commodity_id FROM v3_vocab.commodity "
        "WHERE construction OR symbol = 'tritium')" + readings.sql(live, "wanted.commodity_id") +
        " SELECT market_id, commodity_id, buy_price, supply, market_updated_at, live, station_type FROM market").fetchall()
    found = {(row[0], row[1]): tuple(row[2:]) for row in rows}
    assert len(found) == len(rows)
    return found


def test_the_newer_reading_counts_whole_at_every_real_station(shelves):
    stations = held()
    systems = {record["id64"] for record in records() if record.get("population")}
    expected = {}
    for number, (market_id, station) in enumerate(sorted(stations.items())):
        if station.system_id64 not in systems:
            continue
        what, goods, at = number % 6, station.goods, station.market_updated_at
        fewer = tuple((good, price + 1, stock) for good, price, stock in goods[1:])
        if what == 1:
            goods, at = fewer, at + MINUTE           # one good sold out, the prices moved
        elif what == 2:
            goods, at = (), NOW                      # nothing left
        elif what == 3:
            looked(shelves, station, at - MINUTE, fewer)  # older: it says nothing
        elif what == 4:
            looked(shelves, station, at, fewer)      # of the same second: the file's stands
        elif what == 5:
            goods, at = (*fewer, (goods[0][0], 1, 1)), NOW
        if what in (1, 2, 5):
            looked(shelves, station, at, goods)
        for good, price, stock in goods:
            expected[market_id, good] = (price, stock, at, what in (1, 5), station.station_type)
    # Stations the file has nothing of: seen since it was made, in its last hour, and before that.
    one = next(station for station in stations.values() if station.system_id64 in systems)
    for market_id, at in ((901, MADE + DAY), (902, MADE - 59 * MINUTE), (903, MADE - 61 * MINUTE), (904, MADE - 90 * DAY)):
        looked(shelves, one, at, one.goods, market_id=market_id)
        if market_id < 903:
            expected.update({(market_id, good): (price, stock, at, True, "Outpost") for good, price, stock in one.goods})
    found = every_market(shelves, True)
    assert len(expected) > 300 and {key[0] for key in found} == {key[0] for key in expected}
    assert found == expected


def test_a_station_the_file_has_nothing_of_counts_while_no_file_was_read_whole(shelves):
    one = next(iter(held(SOL).values()))
    looked(shelves, one, MADE - 90 * DAY, one.goods, market_id=901)
    assert not any(market == 901 for market, _ in every_market(shelves, True))
    with shelves.transaction(force_rollback=True):
        shelves.execute("UPDATE v3_state.haul_market_fill SET finished_at = NULL")
        assert any(market == 901 for market, _ in every_market(shelves, True))


def test_before_061_and_with_nothing_seen_every_answer_is_as_it_was(shelves):
    _, _, scenario = ask(each=[{}, {"pad": "S", "order": "cheapest"}, {"reach": 150}])
    empty = [answered(response) for response in session(shelves, scenario)]
    assert every_market(shelves, True) == every_market(shelves, False)
    shelves.execute("ALTER TABLE v3_observe.market_seen RENAME TO market_seen_away")
    try:
        assert [answered(response) for response in session(shelves, scenario)] == empty
    finally:
        shelves.execute("ALTER TABLE v3_observe.market_seen_away RENAME TO market_seen")
    assert any(sellers_of(empty[0]).values())
    assert not any(seller["station"]["live"] for good in empty[0]["goods"] for seller in good["sellers"])


def test_where_to_buy_and_its_stops_leave_out_a_good_that_sold_out_since_the_nights_file(shelves):
    _, _, scenario = ask(each=[{"pad": "M"}])
    before = answered(session(shelves, scenario)[0])
    symbols = {good.commodity_id: good.symbol for good in commodities.read()}
    # The first stop, and the good it is there for.
    stop = before["stops"][0]
    market_id, sold_out = stop["station"]["market_id"], stop["goods"][0]["symbol"]
    station = held()[market_id]
    left = tuple(good for good in station.goods if symbols[good[0]] != sold_out)
    assert len(left) == len(station.goods) - 1 and any(symbols[good[0]] in sellers_of(before) for good in left)
    looked(shelves, station, NOW - 12 * MINUTE, left)
    after = answered(session(shelves, scenario)[0])
    assert market_id in sellers_of(before)[sold_out] and market_id not in sellers_of(after)[sold_out]
    assert not any(good["symbol"] == sold_out for one in after["stops"] if one["station"]["market_id"] == market_id
                   for good in one["goods"])
    here = [one for one in after["stations"] if one["station"]["market_id"] == market_id]
    assert [(one["station"]["live"], one["station"]["old"], datetime.fromisoformat(one["station"]["market_updated_at"]))
            for one in here] == [(True, False, NOW - 12 * MINUTE)]
    # Nothing left at all: it is not named anywhere.
    shelves.execute("UPDATE v3_observe.market_seen SET goods = '{}', buy_prices = '{}', stock = '{}'")
    gone = answered(session(shelves, scenario)[0])
    assert market_id not in {one["station"]["market_id"] for one in gone["stations"]}
    assert not any(market_id in found for found in sellers_of(gone).values())


def test_a_new_port_is_a_place_to_buy_from_the_first_time_somebody_looks(shelves):
    _, _, scenario = ask(each=[{}])
    port = next(iter(held(SITE_SYSTEM).values()))
    looked(shelves, port, NOW - 3 * MINUTE, port.goods, market_id=901)
    answer = answered(session(shelves, scenario)[0])
    assert {901} <= {one["station"]["market_id"] for one in answer["stations"] if one["station"]["live"]}


def test_sells_on_the_system_page_goes_by_the_same_reading(colony):  # noqa: F811
    def sells() -> dict[int, tuple]:
        limiter.reset()
        (answer,) = ask_for_ports(colony, SITE_SYSTEM)
        return {int(port["market_id"]): (port["market_live"], port["market_at"], len(port["goods"]))
                for port in answer.json()["ports"] if port["market_id"]}
    colony.execute("DELETE FROM v3_observe.market_seen")
    before = sells()
    names = {good.commodity_id for good in commodities.read() if good.symbol in commodities.construction_goods()}
    first, second = [station for number, station in sorted(held(SITE_SYSTEM).items())
                     if sum(good[0] in names for good in station.goods) > 1][:2]
    building = [good for good in first.goods if good[0] in names]
    looked(colony, first, NOW, building[1:])
    looked(colony, second, NOW, ())
    after = sells()
    colony.execute("DELETE FROM v3_observe.market_seen")
    assert not before[first.market_id][0] and before[first.market_id][2] == len(building)
    assert after[first.market_id] == (True, NOW.isoformat().replace("+00:00", "Z"), len(building) - 1)
    # Sold out: a port with nothing to say of its market, as one that never had any.
    assert after[second.market_id] == (False, None, 0)
    others = before.keys() - {first.market_id, second.market_id}
    assert {number: after[number] for number in others} == {number: before[number] for number in others}


def test_a_carriers_fuel_is_not_looked_for_where_it_has_run_out(shelves):
    import asyncio

    from tests.test_haul_page import the_apis_own_pool

    async def nearest():
        pool = await the_apis_own_pool(shelves)
        try:
            async with pool.acquire() as conn:
                return await carrier_fuel.nearest(conn, position(record_of(SOL)))
        finally:
            await pool.close()
    before = asyncio.run(nearest())
    (fuel,) = [good.commodity_id for good in commodities.read() if good.symbol == commodities.FUEL]
    station = held()[before.market_id]
    looked(shelves, station, NOW, tuple(good for good in station.goods if good[0] != fuel))
    after = asyncio.run(nearest())
    assert not before.live and after is not None and after.market_id != before.market_id
    shelves.execute("DELETE FROM v3_observe.market_seen")
    looked(shelves, station, NOW, ((fuel, 40_000, 5_000),))
    again = asyncio.run(nearest())
    assert (again.market_id, again.live, again.supply, again.market_updated_at) == (before.market_id, True, 5_000, NOW)


def test_at_the_pis_sizes_neither_reading_is_compared_row_by_row_with_the_other(shelves):
    """Made-up rows, for how PostgreSQL goes about it and no answer. It guesses that few systems are in
    reach; with a common table between the two readings it then took minutes at the Pi's sizes."""
    from edfinder_api.haul import sellers
    from tests.helpers.finder_seed import run_statement

    with shelves.transaction(force_rollback=True):
        shelves.execute("SET LOCAL session_replication_role = replica")
        shelves.execute("INSERT INTO v3_state.reach_anchor (system_id64, position) SELECT 5000000000000 + n, cube(array["
                        "20 * sin(n), 20 * cos(n), 20 * sin(n / 7.0)]::float8[]) FROM generate_series(1, 20000) n")
        shelves.execute("INSERT INTO v3_state.haul_market_station (market_id, system_id64, station_name, largest_pad, "
                        "market_updated_at, seen_fill_id) SELECT 6000000000000 + n, 5000000000001 + n % 20000, 'Made up', 'L', "
                        "now() - interval '2 days', 1 FROM generate_series(1, 50000) n")
        shelves.execute("INSERT INTO v3_state.haul_market (market_id, commodity_id, buy_price, supply) SELECT 6000000000000 + n, "
                        "commodity_id, 5, 9 FROM generate_series(1, 50000) n, v3_vocab.commodity WHERE symbol IN ('steel', 'titanium')")
        shelves.execute("INSERT INTO v3_observe.market_seen (market_id, system_id64, market_at, station_name, largest_pad, goods, "
                        "buy_prices, stock) SELECT 6000000000000 + 4 * n, 5000000000001 + 4 * n % 20000, now(), 'Made up', 'L', "
                        "(SELECT array_agg(commodity_id::int) FROM v3_vocab.commodity WHERE symbol IN ('steel', 'titanium')), "
                        "'{5,5}', '{8,8}' FROM generate_series(1, 12000) n")
        shelves.execute("ANALYZE v3_state.reach_anchor, v3_state.haul_market_station, v3_state.haul_market, v3_observe.market_seen")
        shelves.execute("SET LOCAL statement_timeout = '8s'")
        for text, most in ((sellers.offers_sql(True), 50), (sellers.stations_sql(True), 60)):
            assert run_statement(shelves, text, [
                0.0, 0.0, 0.0, ["steel", "titanium"], [100, 100], 50.0, ["L"], True, False, False, most, False, False, None,
                ["%planetary%", "%settlement%"], [], [], [], []])


# -- the nightly work ------------------------------------------------------------------------------


def test_the_night_clears_what_its_file_knows_and_keeps_what_is_newer(shelves, monkeypatch):
    monkeypatch.setattr(haul_markets, "CLEAR_BATCH", 2)
    behind, level = sorted(held().values(), key=lambda station: station.market_id)[:2]
    # The file is behind a player here, though it was made since: the player's stays.
    looked(shelves, behind, behind.market_updated_at + MINUTE, ())
    looked(shelves, level, level.market_updated_at, level.goods)
    for market_id, at in ((901, MADE - 61 * MINUTE), (902, MADE - 59 * MINUTE), (903, MADE + DAY), (904, MADE - DAY)):
        looked(shelves, behind, at, (), market_id=market_id)

    def night(**options) -> tuple[int, set[int]]:
        report = haul_markets.keep(shelves, Path("unused"), MADE, progress=False, systems=records(), **options)
        left = {row[0] for row in shelves.execute("SELECT market_id FROM v3_observe.market_seen").fetchall()}
        assert report.as_dict()["seen_cleared"] == report.seen_cleared
        return report.seen_cleared, left
    everything = {behind.market_id, level.market_id, 901, 902, 903, 904}
    # A night that stops early has not read what it would clear by.
    assert night(minutes=0) == (0, everything)
    assert night() == (3, {behind.market_id, 902, 903})
    assert night() == (0, {behind.market_id, 902, 903})
    shelves.execute("ALTER TABLE v3_observe.market_seen RENAME TO market_seen_away")
    try:
        assert haul_markets.keep(shelves, Path("unused"), MADE, progress=False, systems=records()).seen_cleared == 0
    finally:
        shelves.execute("ALTER TABLE v3_observe.market_seen_away RENAME TO market_seen")


def test_the_night_and_the_site_allow_the_file_the_same_time_to_be_made(markets):  # noqa: F811
    assert markets.execute("SELECT %s::interval", (readings.FILE_TAKES,)).fetchone() == (haul_markets.FILE_TAKES,)
