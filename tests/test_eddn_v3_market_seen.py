"""What each station has in stock, as of the last player who looked
(apps/eddn_v3 market_seen.py, migration 061).

What must hold: a market is taken whole or not at all, so that a good that is
not in it is sold out and nothing else ever reads as that; one row for each
station, written over with what is newer, once for the same shelf from two
tools, at most once in a quarter of an hour unless the shelf changed; no fleet
carrier, building site or megaship, however it is named; and nothing that goes
wrong here, the table missing least of all, costs a sighting.

The markets are real (tests/fixtures/eddn_markets), and so are the dockings.
The database tests need PostgreSQL 18 (CI).
"""
from __future__ import annotations

import csv
import json
import os
from dataclasses import replace
from datetime import datetime, timedelta, timezone

import pytest

from spansh_delta import commodities
from tests import test_eddn_v3_station_sightings_pg18 as pg18
from tests.test_eddn_v3_worker import REAL, WINDOW, compress
from tests.test_haul_page import database  # noqa: F401
from tests.test_haul_sellers import markets  # noqa: F401
from tests.test_plugin_events import events_database  # noqa: F401

from edfinder_observe.config import WorkerConfig
from edfinder_observe.eddn_docked import Filtered, normalise_docked, parse_timestamp
from edfinder_observe.market_seen import MOVED, REFRESH, Market, MarketSeen, Place, normalise_market, place_of, worth_writing
from edfinder_observe.metrics import Metrics
from edfinder_observe.sightings import OBSERVER_ROLE, SightingRejected, WriteResult, configure_observer_session
from edfinder_observe.station_seen import StationSeen
from edfinder_observe.worker import PostgresWriter, Worker

MIGRATION = pg18.ROOT / "sql/v3/migrations/061_v3_observe_market_seen.sql"
REAL_MARKETS = {line["why"]: line for line in map(json.loads, (
    pg18.ROOT / "tests/fixtures/eddn_markets/markets.jsonl").read_text(encoding="utf-8").splitlines())}
FRONTIERS = "a starport, by Frontier's list"
THE_GAMES = "the same shelf, by the game itself"
LATER = "a quarter of an hour later at most, a good gone"
NAMED_CARRIER = "a carrier with a name like a station"
PORT = 128000004
AT = datetime(2026, 12, 21, 12, 0, tzinfo=timezone.utc)
MINUTE = timedelta(minutes=1)


def the_sites_list() -> dict[str, int]:
    """The goods Haul keeps, from the files the nightly work fills the table with."""
    kept = commodities.construction_goods() | {commodities.FUEL}
    with commodities.FILE.open(encoding="utf-8", newline="") as handle:
        return {row["symbol"]: int(row["commodity_id"]) for row in csv.DictReader(handle) if row["symbol"] in kept}


NUMBERS = the_sites_list()


def sent_at(frame: dict) -> datetime:
    return parse_timestamp(frame["header"]["gatewayTimestamp"])


def changed(why: str = FRONTIERS, **message) -> dict:
    return {**REAL_MARKETS[why], "message": {**REAL_MARKETS[why]["message"], **message}}


def read(frame: dict) -> Market:
    return normalise_market(frame, NUMBERS, received_at=sent_at(frame), **WINDOW)


def shelf(why: str) -> dict[int, tuple[int, int]]:
    """The building goods in stock, read off the message the plain way."""
    return {NUMBERS[good["name"].lower()]: (good["buyPrice"], good["stock"])
            for good in REAL_MARKETS[why]["message"]["commodities"] if good["name"].lower() in NUMBERS and good["stock"]}


# -- what a market says ---------------------------------------------------------------------------


@pytest.mark.parametrize("why", [FRONTIERS, THE_GAMES, LATER, NAMED_CARRIER, "a settlement with none of them"])
def test_a_real_market_gives_the_building_goods_on_its_shelf_and_no_others(why):
    one = read(REAL_MARKETS[why])
    assert {number: (price, stock) for number, price, stock in one.goods} == shelf(why)
    assert (one.market_id, one.at) == (REAL_MARKETS[why]["message"]["marketId"],
                                       parse_timestamp(REAL_MARKETS[why]["message"]["timestamp"]))
    # Nothing else is taken: not the name, not who sent it.
    assert set(one.__slots__) == {"market_id", "at", "goods"}


def test_the_real_shelf_is_the_same_from_both_tools_and_then_two_goods_are_gone():
    assert len(shelf(FRONTIERS)) == 30 and read(REAL_MARKETS[FRONTIERS]).goods == read(REAL_MARKETS[THE_GAMES]).goods
    gone = shelf(THE_GAMES).keys() - shelf(LATER).keys()
    assert gone == {NUMBERS["resonatingseparators"], NUMBERS["evacuationshelter"]}
    assert not shelf(LATER).keys() - shelf(THE_GAMES).keys()


@pytest.mark.parametrize("frame, reason", [
    (REAL_MARKETS["a carrier, not said to be one"], "carrier"),
    (changed(stationType="FleetCarrier"), "carrier"),
    (REAL_MARKETS["a building site"], "no_station"),
    (changed(stationName="$EXT_PANEL_ColonisationShip; Test"), "no_station"),
    (changed(marketId=127000256), "no_station"),
    ({**changed(), "header": {**changed()["header"], "gameversion": "CAPI-Legacy-market"}}, "legacy")])
def test_what_is_no_station_to_buy_at_is_left_out(frame, reason):
    with pytest.raises(Filtered, match=reason):
        read(frame)


def with_one(**odd) -> dict:
    """The real market with the first building good on its shelf made odd."""
    goods = [dict(good) for good in REAL_MARKETS[FRONTIERS]["message"]["commodities"]]
    first = next(good for good in goods if good["name"].lower() in NUMBERS and good["stock"])
    first.update(odd)
    return changed(commodities=goods)


@pytest.mark.parametrize("frame", [
    with_one(stock=None), with_one(stock="12"), with_one(stock=-1), with_one(stock=1.5), with_one(stock=True),
    with_one(buyPrice=None), with_one(buyPrice=3_000_000_000), with_one(name=None),
    changed(commodities=None), changed(commodities={}), changed(commodities=["steel"]), changed(marketId=None),
    changed(marketId="1"), changed(stationName=None), changed(timestamp="2026-12-01T00:00:00Z"),
    {**changed(), "message": "a market"}])
def test_a_market_with_one_odd_figure_is_left_out_whole_and_never_read_as_sold_out(frame):
    with pytest.raises(SightingRejected):
        read(frame)
    metrics = Metrics()
    seen = ready(metrics)
    seen.offer(frame, sent_at(frame))
    assert metrics.markets_total["rejected"] == 1 and not seen._waiting


def test_a_good_listed_twice_counts_once_by_the_line_that_has_stock():
    goods = REAL_MARKETS[FRONTIERS]["message"]["commodities"]
    first = next(good for good in goods if good["name"].lower() in NUMBERS and good["stock"])
    wanted_too = {**first, "stock": 0, "buyPrice": 0}
    for both in ([wanted_too, *goods], [*goods, wanted_too]):
        assert read(changed(commodities=both)).goods == read(REAL_MARKETS[FRONTIERS]).goods


# -- when it is worth a write ---------------------------------------------------------------------

HELD = Market(1, AT, ((10, 5, 1000), (11, 6, 200)))


@pytest.mark.parametrize("minutes, goods, write", [
    (1, HELD.goods, False),
    (14, ((10, 5, 900), (11, 7, 190)), False),
    (15, HELD.goods, True),
    # Sold out, come in, or moved by over a quarter: at once.
    (1, HELD.goods[:1], True), (1, (), True), (1, (*HELD.goods, (12, 1, 1)), True),
    (1, ((10, 5, 700), (11, 6, 200)), True), (1, ((10, 5, 1400), (11, 6, 200)), True),
    # Never back.
    (0, (), False), (-1, (), False), (-60, ((10, 5, 1),), False)])
def test_a_station_is_written_for_news_and_otherwise_every_quarter_of_an_hour_and_never_back(minutes, goods, write):
    assert worth_writing(HELD, Market(1, AT + minutes * MINUTE, goods)) is write
    assert worth_writing(None, Market(1, AT, goods)) and REFRESH == 15 * MINUTE and MOVED == 0.25


@pytest.mark.parametrize("kind, name, pads, place", [
    ("Coriolis", "Test Port 1", {"Small": 0}, Place(10, "Test Port 1", "Coriolis Starport", None, 4.5)),
    ("CraterOutpost", "Test Port 1", '{"small": 2, "medium": 1, "large": 0}', Place(10, "Test Port 1", "Planetary Outpost", "M", 4.5)),
    ("Outpost", "Test Port 1", {"small": 1, "medium": 1, "large": 1}, Place(10, "Test Port 1", "Outpost", "L", 4.5)),
    ("NewInTheGame", "Test Port 1", None, Place(10, "Test Port 1", "NewInTheGame", None, 4.5)),
    ("MegaShip", "Test Port 1", None, None), ("SpaceConstructionDepot", "Orbital Construction Site: Test Port 1", None, None),
    ("PlanetaryConstructionDepot", "Test Port 1", None, None), ("SurfaceStation", "$EXT_PANEL_ColonisationShip;", None, None)])
def test_a_station_is_what_its_docking_said_in_the_words_of_the_nightly_file(kind, name, pads, place):
    assert place_of((10, name, kind, pads, 4.5)) == place


# -- it cannot cost a sighting --------------------------------------------------------------------


def ready(metrics: Metrics) -> MarketSeen:
    """As after its first batch with the table there."""
    seen = MarketSeen(metrics)
    seen._numbers = dict(NUMBERS)
    return seen


def test_only_the_newest_market_of_a_station_waits_and_the_same_from_a_second_tool_does_not():
    metrics = Metrics()
    seen = ready(metrics)
    for why in (LATER, FRONTIERS, THE_GAMES, LATER):
        seen.offer(REAL_MARKETS[why], sent_at(REAL_MARKETS[LATER]))
    assert list(seen._waiting.values()) == [read(REAL_MARKETS[LATER])]
    assert metrics.markets_total == {"read": 4, "not_yet": 0, "carrier": 0, "no_station": 0, "legacy": 0, "rejected": 0}


def test_until_the_table_is_there_a_market_costs_nothing_and_the_health_line_says_what_is_missing():
    metrics = Metrics()
    seen = MarketSeen(metrics)
    seen.offer(REAL_MARKETS[FRONTIERS], sent_at(REAL_MARKETS[FRONTIERS]))
    assert metrics.markets_total["not_yet"] == 1 and not seen._waiting
    metrics.markets_saved(None, 0)
    assert metrics.stations().endswith("waiting for migration 061.")
    metrics.markets_saved(2, 1)
    assert "061" not in metrics.stations()
    said = metrics.render()
    assert 'edfinder_eddn_v3_markets_total{result="not_yet"} 1' in said
    assert "edfinder_eddn_v3_market_rows_written_total 2" in said and "edfinder_eddn_v3_markets_unknown_total 1" in said


class Broken:
    def __init__(self, sqlstate=None):
        self.sqlstate = sqlstate

    def transaction(self):
        error = RuntimeError("no connection, with a secret in it")
        error.sqlstate = self.sqlstate
        raise error


def test_what_goes_wrong_is_counted_and_only_a_refused_row_is_given_up(caplog):
    metrics = Metrics()
    seen = ready(metrics)
    seen.offer(REAL_MARKETS[FRONTIERS], sent_at(REAL_MARKETS[FRONTIERS]))
    seen.record(Broken(), [])
    assert metrics.market_failures_total == 1 and len(seen._waiting) == 1 and "secret" not in caplog.text
    seen.record(Broken("23514"), [])
    assert metrics.market_failures_total == 2 and not seen._waiting


def test_the_listener_hands_a_market_on_and_goes_on_whatever_comes():
    metrics, batches = Metrics(), []
    seen = ready(metrics)
    worker = Worker(WorkerConfig(database_url="postgresql://x"), subscriber_factory=lambda url: None,
                    writer=lambda batch: batches.append(batch) or WriteResult(1), metrics=metrics,
                    wall_clock=lambda: sent_at(REAL_MARKETS[FRONTIERS]), markets=seen)
    for frame in (REAL_MARKETS[FRONTIERS], with_one(stock="many"), changed(commodities=7)):
        worker.handle(compress(frame))
    assert metrics.markets_total["read"] == 1 and metrics.markets_total["rejected"] == 2
    assert not worker.buffer and metrics.filtered_total["schema"] == 3


# -- on a database --------------------------------------------------------------------------------


def docking(market_id: int = PORT, minutes: int = 0, **fields):
    frame = REAL["nine_economies"]
    one = normalise_docked(frame, received_at=sent_at(frame), **WINDOW)
    at = one.source_record_ts + minutes * MINUTE
    return replace(one, market_id=market_id, source_record_ts=at, observed_at=at, gateway_ts=at, **fields)


ROW = ("SELECT system_id64, market_at, station_name, station_type, largest_pad, distance_to_arrival_ls, goods, buy_prices, "
       "stock FROM v3_observe.market_seen WHERE market_id = %s")


def row_of(why: str) -> tuple:
    one, home = read(REAL_MARKETS[why]), docking()
    return (home.system_id64, one.at, "Test Port 4", "Coriolis Starport", "L", pytest.approx(home.distance_ls),
            *([good[part] for good in one.goods] for part in range(3)))


@pytest.mark.db
def test_a_station_gets_one_row_that_is_written_over_with_what_is_newer(markets):  # noqa: F811
    from psycopg.conninfo import make_conninfo

    markets.execute("DROP TABLE v3_observe.market_seen")
    markets.execute("REVOKE SELECT ON v3_vocab.commodity FROM v3_station_observer")
    metrics = Metrics()
    seen = MarketSeen(metrics)
    writer = PostgresWriter(make_conninfo(os.environ["RATINGS_V4_VALIDATION_DATABASE_URL"], dbname=markets.info.dbname),
                            last_seen=StationSeen(metrics), markets=seen)

    def offer(why, **message):
        frame = changed(why, **message)
        seen.offer(frame, sent_at(frame))

    try:
        # Before the migration: nothing is read, and the docking is saved.
        offer(FRONTIERS)
        assert writer([docking()]).inserted == 1 and metrics.markets_no_table
        markets.execute(MIGRATION.read_text(encoding="utf-8"))
        writer([docking(minutes=1)])
        assert not metrics.markets_no_table and seen._numbers == NUMBERS
        # The same shelf from two tools is one row, with the station as its docking had it.
        offer(FRONTIERS)
        writer([docking(minutes=2)])
        assert markets.execute(ROW, (PORT,)).fetchone() == row_of(FRONTIERS)
        offer(THE_GAMES)
        writer([docking(minutes=3)])
        assert metrics.market_rows_written_total == 1
        offer(LATER)
        writer([docking(minutes=4)])
        assert markets.execute(ROW, (PORT,)).fetchone() == row_of(LATER)
        # An older one sent late changes nothing.
        offer(FRONTIERS)
        writer([docking(minutes=5)])
        assert markets.execute(ROW, (PORT,)).fetchone() == row_of(LATER)
        # Nothing left on the shelf is a row that says so.
        offer(LATER, commodities=[], timestamp="2026-12-21T15:53:35Z")
        writer([docking(minutes=6)])
        assert markets.execute(ROW, (PORT,)).fetchone()[6:] == ([], [], [])
        # A carrier by another name, a place nobody docked at, a building site under a station's number, a megaship.
        offer(NAMED_CARRIER)
        offer("a settlement with none of them")
        offer(FRONTIERS, marketId=PORT + 1)
        offer(FRONTIERS, marketId=PORT + 2)
        writer([docking(PORT + 1, station_type="PlanetaryConstructionDepot"), docking(PORT + 2, station_type="MegaShip")])
        assert metrics.markets_unknown_total == 4 and metrics.market_failures_total == 0
        assert markets.execute("SELECT count(*) FROM v3_observe.market_seen").fetchone() == (1,)
    finally:
        writer.close()


@pytest.mark.db
def test_an_empty_list_of_goods_does_not_read_every_shelf_as_empty(markets):  # noqa: F811
    metrics = Metrics()
    seen = MarketSeen(metrics)
    with markets.transaction(force_rollback=True):
        markets.execute("UPDATE v3_vocab.commodity SET active = false")
        seen.record(markets, [])
        seen.offer(REAL_MARKETS[FRONTIERS], sent_at(REAL_MARKETS[FRONTIERS]))
    assert metrics.markets_total["not_yet"] == 1 and metrics.market_failures_total == 0


@pytest.mark.db
def test_the_listeners_role_can_add_and_write_over_and_never_remove_and_no_column_holds_a_sender(markets):  # noqa: F811
    import psycopg

    sql = MIGRATION.read_text(encoding="utf-8")
    markets.execute("DELETE FROM v3_observe.market_seen")
    markets.execute("INSERT INTO v3_observe.market_seen (market_id, system_id64, market_at, station_name, goods, buy_prices, "
                    "stock) VALUES (1, 2, now(), 'Test Port 1', '{}', '{}', '{}')")
    # Run again, it leaves what is there alone.
    markets.execute(sql)
    assert markets.execute("SELECT count(*) FROM v3_observe.market_seen").fetchone() == (1,)
    may = {right: markets.execute("SELECT has_table_privilege(%s, 'v3_observe.market_seen', %s)",
                                  (OBSERVER_ROLE, right)).fetchone()[0]
           for right in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE")}
    assert may == {"SELECT": True, "INSERT": True, "UPDATE": True, "DELETE": False, "TRUNCATE": False}
    # Of the site's own words it may read the goods and nothing else, and write none.
    assert markets.execute(
        "SELECT relname FROM pg_class WHERE relnamespace = 'v3_vocab'::regnamespace AND relkind IN ('r', 'v', 'p') "
        "AND has_table_privilege(%s, oid, 'SELECT')", (OBSERVER_ROLE,)).fetchall() == [("commodity",)]
    assert not markets.execute("SELECT has_table_privilege(%s, 'v3_vocab.commodity', 'UPDATE')", (OBSERVER_ROLE,)).fetchone()[0]
    columns = {row[0] for row in markets.execute(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = 'v3_observe' "
        "AND table_name = 'market_seen'").fetchall()}
    assert columns == {"market_id", "system_id64", "market_at", "station_name", "station_type", "largest_pad",
                       "distance_to_arrival_ls", "goods", "buy_prices", "stock"}
    with markets.transaction(force_rollback=True):
        configure_observer_session(markets)
        with pytest.raises(psycopg.errors.InsufficientPrivilege), markets.transaction():
            markets.execute("DELETE FROM v3_observe.market_seen")
    for odd in ("'{1}', '{}', '{1}'", "'{1}', '{5}', '{0}'", "'{1}', '{-5}', '{1}'"):
        with pytest.raises(psycopg.errors.CheckViolation):
            markets.execute("INSERT INTO v3_observe.market_seen (market_id, system_id64, market_at, station_name, goods, "
                            "buy_prices, stock) VALUES (3, 2, now(), 'Test Port 1', %s)" % odd)
