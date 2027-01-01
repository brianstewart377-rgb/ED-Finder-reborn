"""What stations pay for mined goods and how much they want, kept each night (spansh_delta/mining_markets.py) in the table
of migration 070, on the way through the file that Haul's markets are read from.

What must hold: a station gets a row exactly when it stands still, is in a system where some power is at work, wants one of
the goods and was looked at in the last 180 days; a demand of exactly 1 is no demand; a second night writes nothing; a newer
market replaces the row and an older one never does; a station leaves when the file says so, and one that is gone from the
file only after a night that read all of it; a night cut short, one that knows of no power, and one where the table breaks
empty nothing; and Haul's own markets are kept the same whatever happens here, before the migration and after it.

The stations are those of the twelve real Spansh records. Later markets are made from them by moving a market's time and
changing a demand. Names are never printed. The parts marked "db" need RATINGS_V4_VALIDATION_DATABASE_URL.
"""
from __future__ import annotations

import copy
from datetime import timedelta
import importlib.util
from pathlib import Path
import re
import sys

import psycopg
import pytest

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "apps/eddn_v3/src") not in sys.path:
    sys.path.insert(0, str(ROOT / "apps/eddn_v3/src"))

from edfinder_observe import market_seen  # noqa: E402
from shared_contracts import mined_goods  # noqa: E402
import spansh_system_state as state  # noqa: E402
from spansh_delta import commodities, haul_markets, mining_markets  # noqa: E402
from tests.test_galaxy_scores import template  # noqa: E402, F401
from tests.test_haul_sellers import records as real_records  # noqa: E402
from tests.test_haul_markets import MADE, construction_ids, every_station, fuel_id, held as hauls, later, moving, run  # noqa: E402
from tests.test_reach import pi  # noqa: E402, F401
from v3_spansh import adapter  # noqa: E402

MIGRATION = ROOT / "sql/v3/migrations/070_v3_mining_market.sql"
NUMBERS = {good.symbol: good.commodity_id for good in commodities.read() if good.symbol in mined_goods.MINED}
# Drops what 070 adds: a database from before it.
BEFORE_070 = """
DROP TABLE v3_state.mining_market;
ALTER TABLE v3_observe.market_seen DROP CONSTRAINT market_seen_wanted_ck, DROP COLUMN wanted, DROP COLUMN sell_prices,
    DROP COLUMN demand
"""


def with_a_power(record: dict) -> bool:
    return bool(record.get("powers") or record.get("controllingPower"))


def powers_known(connection, records) -> None:
    """Who holds each system, as the state refresh loads it just before."""
    connection.execute("DELETE FROM v3_state.system_state")
    with connection.transaction():
        connection.execute("TRUNCATE v3_state.system_stage")
        with connection.cursor() as cursor, cursor.copy(
                f"COPY v3_state.system_stage ({', '.join(state.STAGE_COLUMNS)}) FROM STDIN") as into:
            for number, row in enumerate(filter(None, map(state.system_row, records)), start=1):
                into.write(state.copy_line(number, row))
        connection.execute("SELECT * FROM v3_state.apply_stage(false, 'test')")


def wanted(station: dict) -> dict[int, tuple[int, int]]:
    """What a real station wants of the mined goods, read off its record the plain way."""
    return {good["commodityId"]: (good["sellPrice"], good["demand"]) for good in (station.get("market") or {}).get("commodities") or []
            if good["commodityId"] in NUMBERS.values() and good["demand"] >= 2 and good["sellPrice"] > 0}


def expected(records, made=MADE) -> dict[int, tuple]:
    found = {}
    for record in records:
        for station in every_station(record) if with_a_power(record) else []:
            goods = wanted(station)
            if goods and not moving(station) and haul_markets._time(station["market"]["updateTime"]) >= made - timedelta(days=180):
                found[station["id"]] = (record["id64"], haul_markets._time(station["market"]["updateTime"]), goods)
    return found


def kept(connection) -> dict[int, tuple]:
    return {row[0]: (row[1], row[2], {good: (price, tonnes) for good, price, tonnes in zip(*row[3:], strict=True)})
            for row in connection.execute("SELECT market_id, system_id64, market_updated_at, goods, sell_prices, demand "
                                          "FROM v3_state.mining_market").fetchall()}


def versions(connection) -> dict[int, str]:
    return dict(connection.execute("SELECT market_id, xmin::text FROM v3_state.mining_market").fetchall())


def a_buyer(records) -> dict:
    """A real station that wants several mined goods."""
    goes = expected(records)
    return next(station for record in records for station in every_station(record)
                if station["id"] in goes and len(goes[station["id"]][2]) > 2)


@pytest.fixture
def night(pi):
    powers_known(pi.connection, pi.records.values())
    return pi


# -- without a database -------------------------------------------------------------------------


def test_the_goods_are_the_twenty_and_every_program_goes_by_the_same():
    assert len(NUMBERS) == len(mined_goods.MINED) == len(set(mined_goods.MINED)) == 20
    assert (market_seen.MINED, market_seen.NO_DEMAND) == (mined_goods.MINED, mined_goods.NO_DEMAND)
    # The hotspots' numbers are the galaxy importer's own.
    signals = adapter.VOCABULARY["signal_type"]
    assert mined_goods.SIGNAL_TYPES == {number: token for token, (number, _) in signals.items() if 101 <= number <= 113}


def test_a_demand_of_one_is_no_demand():
    """The real records have over a hundred of them, and nine in ten are goods the station sells itself."""
    ones = [(station, good) for record in real_records() for station in every_station(record)
            for good in (station.get("market") or {}).get("commodities") or []
            if good["commodityId"] in NUMBERS.values() and good["demand"] == 1 and not moving(station)]
    assert len(ones) > 100
    for record in real_records():
        for station in haul_markets.stations_of(record, frozenset(), frozenset(NUMBERS.values())):
            assert all(price > 0 and tonnes > 1 for _, price, tonnes in station.wants)
    selling = sum(good["supply"] > 0 for _, good in ones)
    assert selling > len(ones) * 0.85


def test_what_a_station_sells_and_wants_is_read_apart():
    good = {"commodityId": 1, "sellPrice": 10, "demand": 5, "buyPrice": 0, "supply": 0}
    both = {"commodityId": 2, "sellPrice": 30, "demand": 2, "buyPrice": 20, "supply": 7}
    odd = [{**good, "commodityId": 3, "demand": 1}, {**good, "commodityId": 4, "sellPrice": 0}, {**good, "commodityId": 5, "demand": None},
           {**good, "commodityId": 6, "sellPrice": "9"}, {**good, "commodityId": 7, "demand": True}, {**good, "commodityId": 8, "demand": -4},
           {**good, "commodityId": 99}]
    system = {"id64": 10, "stations": [{"id": 5, "name": "Test Port 1", "market": {
        "updateTime": "2026-11-01T00:00:00Z", "commodities": [both, good, *odd]}}]}
    (one,) = haul_markets.stations_of(system, frozenset({2}), frozenset(range(1, 9)))
    assert (one.goods, one.wants) == (((2, 20, 7),), ((1, 10, 5), (2, 30, 2)))
    # As before where nobody asks what it pays.
    (one,) = haul_markets.stations_of(system, frozenset({2}))
    assert (one.goods, one.wants) == (((2, 20, 7),), ())


# -- a night, and the next ----------------------------------------------------------------------


@pytest.mark.db
def test_every_station_that_buys_where_a_power_is_at_work_is_kept_with_exactly_what_it_wants(night, monkeypatch):
    monkeypatch.setattr(haul_markets, "BATCH_STATIONS", 7)
    records = list(night.records.values())
    report = run(night, records)
    want = expected(records)
    assert len(want) > 100 and kept(night.connection) == want
    assert (report.mining.written, report.mining.dropped, report.mining.removed) == (len(want), 0, 0)
    # Each of the reasons to leave one out leaves some out.
    others = [(record, station) for record in records for station in every_station(record) if station["id"] not in want and wanted(station)]
    assert any(moving(station) for _, station in others)
    assert any(not with_a_power(record) for record, _ in others)
    assert any(with_a_power(record) and not moving(station) for record, station in others)  # not looked at for 180 days
    # Free systems are among them: that is where goods are sold to take one.
    assert {record["id64"] for record in records if record.get("powerState") == "Unoccupied"} & {row[0] for row in want.values()}
    # A station that sells none of Haul's goods is among them too.
    assert set(want) - set(hauls(night))
    by_id = {station["id"]: station for record in records for station in every_station(record)}
    for market_id, name, kind, pad, far in night.all(
            "SELECT market_id, station_name, station_type, largest_pad, distance_to_arrival_ls FROM v3_state.mining_market"):
        real = by_id[market_id]
        same = (name, kind, pad) == (real["name"], real["type"], haul_markets.largest_pad(real.get("landingPads")))
        assert same and far == pytest.approx(real["distanceToArrival"])
    text = "\n".join(report.lines())
    assert "want mined goods" in text and report.as_dict()["mining"] == {"written": len(want), "dropped": 0, "removed": 0}


@pytest.mark.db
def test_haul_keeps_the_same_with_it_without_it_and_when_it_breaks(night):
    """The new build on the old tables, and on new ones that refuse a row."""
    records, connection = list(night.records.values()), night.connection
    with connection.transaction(force_rollback=True):
        connection.execute(BEFORE_070)
        report = run(night, records)
        before = everything_of_hauls(connection)
        assert report.mining.skipped == mining_markets.NOT_KEPT and report.whole_file and before
        assert any(mining_markets.NOT_KEPT in line for line in report.lines())
    with connection.transaction(force_rollback=True):
        connection.execute("ALTER TABLE v3_state.mining_market ADD CHECK (market_id < 0)")
        report = run(night, records)
        assert "violates check constraint" in report.mining.failed and report.whole_file and not kept(connection)
        assert everything_of_hauls(connection) == before
        assert any("stopped for tonight" in line for line in report.lines())
    report = run(night, records)
    assert everything_of_hauls(connection) == before and report.mining.at_work and kept(connection)


def everything_of_hauls(connection) -> list[tuple]:
    return connection.execute("SELECT s.market_id, s.market_updated_at, m.commodity_id, m.buy_price, m.supply FROM v3_state.haul_market_station s "
                              "JOIN v3_state.haul_market m USING (market_id) ORDER BY 1, 3").fetchall()


@pytest.mark.db
def test_a_second_night_over_the_same_file_writes_nothing(night):
    records = list(night.records.values())
    run(night, records)
    before = versions(night.connection)
    again = run(night, records).mining
    assert (again.written, again.dropped, again.removed) == (0, 0, 0) and versions(night.connection) == before


@pytest.mark.db
def test_a_newer_market_replaces_the_row_and_an_older_one_never_does(night):
    records = copy.deepcopy(list(night.records.values()))
    run(night, records)
    station = a_buyer(records)
    good = next(each for each in station["market"]["commodities"] if each["commodityId"] in wanted(station))
    later(station, 1)
    good["demand"] += 1_000
    assert run(night, records).mining.written == 1 and kept(night.connection) == expected(records)
    after = kept(night.connection)
    later(station, -2)
    good["demand"] = 7
    assert run(night, records).mining.written == 0 and kept(night.connection) == after
    # Not one in which it wanted nothing, either.
    for good in station["market"]["commodities"]:
        good["demand"] = 0
    assert run(night, records).mining.dropped == 0 and kept(night.connection) == after


@pytest.mark.db
def test_a_station_leaves_when_the_file_says_so(night):
    """It wants nothing any more, its market grew old, no power is at work there, or it is gone."""
    records = copy.deepcopy(list(night.records.values()))
    run(night, records)
    whole = expected(records)
    station = a_buyer(records)
    later(station, 1)
    for good in station["market"]["commodities"]:
        good["demand"] = 1
    report = run(night, records)
    assert (report.mining.dropped, report.mining.removed) == (1, 0)
    assert kept(night.connection) == expected(records) and set(whole) - set(kept(night.connection)) == {station["id"]}
    # No power in one of the systems any more.
    quiet = next(record for record in records if record["id64"] in {row[0] for row in expected(records).values()})
    there = {market for market, row in expected(records).items() if row[0] == quiet["id64"]}
    quiet.update(powers=None, controllingPower=None, powerState=None, powerConflictProgress=None)
    powers_known(night.connection, records)
    assert run(night, records).mining.dropped == len(there) and kept(night.connection) == expected(records)
    # Gone from the file.
    gone = a_buyer(records)["id"]
    for record in records:
        for holder in (record, *(record.get("bodies") or [])):
            if holder.get("stations"):
                holder["stations"] = [one for one in holder["stations"] if one["id"] != gone]
    assert run(night, records).mining.removed == 1 and gone not in kept(night.connection)
    # And a file made half a year later, with nobody having looked since.
    report = haul_markets.keep(night.connection, Path("unused"), MADE + timedelta(days=200), progress=False, systems=records)
    assert report.mining.dropped == len(expected(records)) and kept(night.connection) == {}


@pytest.mark.db
def test_a_night_cut_short_empties_nothing_and_the_next_carries_on(night, monkeypatch):
    records = list(night.records.values())
    run(night, records)
    full = kept(night.connection)
    # The file is cut off before any station that wants something: nothing was met, and nothing leaves.
    clock = iter(range(0, 10_000))
    monkeypatch.setattr(haul_markets.time, "monotonic", lambda: float(next(clock)))
    nothing = run(night, records, minutes=1 / 60)
    assert nothing.stopped_at_time_limit and nothing.stations_read == 0 and kept(night.connection) == full
    # Cut off on the first night: what was written stays, and the next night writes the rest.
    night.connection.execute("DELETE FROM v3_state.mining_market")
    monkeypatch.setattr(haul_markets, "BATCH_STATIONS", 3)
    short = run(night, records, minutes=5 / 60)
    assert short.stopped_at_time_limit and 0 < short.mining.written < len(full)
    monkeypatch.undo()
    rest = run(night, records)
    assert rest.mining.written == len(full) - short.mining.written and kept(night.connection) == full


@pytest.mark.db
def test_what_was_read_before_the_time_was_up_is_kept(night, monkeypatch):
    """A batch that is not full yet when the time is up."""
    records = list(night.records.values())
    clock = iter(range(0, 10_000))
    monkeypatch.setattr(haul_markets.time, "monotonic", lambda: float(next(clock)))
    short = run(night, records, minutes=4 / 60)
    assert short.stopped_at_time_limit and 0 < short.stations_read < haul_markets.BATCH_STATIONS
    assert kept(night.connection) == expected(records[:short.systems_read]) != {}


@pytest.mark.db
def test_a_file_that_breaks_off_empties_nothing(night, tmp_path):
    import gzip
    import json

    records = list(night.records.values())
    run(night, records)
    full = kept(night.connection)
    path = tmp_path / "galaxy_stations.json.gz"
    with gzip.open(path, "wt", encoding="utf-8") as handle:
        handle.write("[\n" + ",\n".join(json.dumps(record) for record in records) + "\n]\n")
    path.write_bytes(path.read_bytes()[:-4_000])
    with pytest.raises((OSError, ValueError, haul_markets.galaxy.UpdateError)):
        haul_markets.keep(night.connection, path, MADE, progress=False)
    assert kept(night.connection) == full


@pytest.mark.db
def test_with_no_power_known_or_a_good_missing_nothing_is_touched_and_it_is_heard_of(night):
    records, connection = list(night.records.values()), night.connection
    run(night, records)
    before = versions(connection)
    connection.execute("DELETE FROM v3_state.system_power")
    report = run(night, records)
    assert report.mining.failed == mining_markets.NO_POWERS and report.whole_file and versions(connection) == before
    powers_known(connection, records)
    connection.execute("UPDATE v3_vocab.commodity SET active = false WHERE symbol = 'platinum'")
    assert "19 of the 20" in mining_markets.start(connection, MADE).failed
    assert versions(connection) == before


@pytest.mark.db
def test_a_change_to_the_list_of_goods_writes_every_station_again(night, monkeypatch):
    records = list(night.records.values())
    first = run(night, records).mining
    monkeypatch.setattr(mined_goods, "SINCE", haul_markets.datetime.now(haul_markets.timezone.utc) + timedelta(days=1))
    assert run(night, records).mining.written == first.written


@pytest.mark.db
def test_what_a_player_saw_of_the_prices_stays_until_the_file_knows_as_much(night):
    """At a station that sells none of Haul's goods, so that only this table has an older reading of it."""
    records, connection = list(night.records.values()), night.connection
    run(night, records)
    market_id = next(market for market in kept(connection) if market not in hauls(night))
    system, seen, _ = kept(connection)[market_id]
    connection.execute(
        "INSERT INTO v3_observe.market_seen (market_id, system_id64, market_at, station_name, goods, buy_prices, stock, wanted, sell_prices, "
        "demand) VALUES (%s, %s, %s, 'Test Port 1', '{}', '{}', '{}', %s, '{9}', '{9}')",
        (market_id, system, seen + timedelta(minutes=5), [NUMBERS["platinum"]]))
    assert run(night, records).seen_cleared == 0
    with connection.transaction(force_rollback=True):
        connection.execute("UPDATE v3_state.mining_market SET market_updated_at = market_updated_at + interval '1 hour'")
        assert haul_markets._clear_seen(connection, MADE) == 1


# -- the migration ------------------------------------------------------------------------------


@pytest.mark.db
def test_the_migration_reads_no_row_can_be_run_again_and_says_how_it_is_seen(pi):
    text, connection = MIGRATION.read_text(encoding="utf-8"), pi.connection
    statements = re.sub(r"--[^\n]*", "", text)
    assert not re.search(r"\b(INSERT|UPDATE|DELETE|SELECT|TRUNCATE|DROP TABLE|DROP COLUMN|DEFAULT '\{)", statements)
    assert "NOT VALID" in statements and "VALIDATE" not in statements
    spec = importlib.util.spec_from_file_location("edfinder_update_070", ROOT / "deploy/update.py")
    update = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(update)
    look = " ".join(line[5:].strip() for line in update.SEEN_BY.search(text).group(1).splitlines())
    assert connection.execute("SELECT " + look).fetchone() == (True,)
    connection.execute(BEFORE_070)
    assert connection.execute("SELECT " + look).fetchone() == (False,)
    row = "INSERT INTO v3_observe.market_seen (market_id, system_id64, market_at, station_name, goods, buy_prices, stock{}) VALUES (1, 2, now(), 'Test Port 1', '{{1}}', '{{2}}', '{{3}}'{})"
    connection.execute(row.format("", ""))
    before = connection.execute("SELECT xmin::text, goods FROM v3_observe.market_seen").fetchall()
    connection.execute(text)
    connection.execute(text)
    assert connection.execute("SELECT xmin::text, goods FROM v3_observe.market_seen").fetchall() == before
    assert connection.execute("SELECT " + look).fetchone() == (True,)
    # The old listener's own words go on working, and say nothing of mined goods.
    connection.execute("DELETE FROM v3_observe.market_seen")
    connection.execute(row.format("", ""))
    assert connection.execute("SELECT wanted, sell_prices, demand FROM v3_observe.market_seen").fetchall() == [(None, None, None)]
    # What no row may say.
    for odd in ("'{1}', '{5}', NULL", "'{1}', '{}', '{5}'", "'{1}', '{5}', '{1}'", "'{1}', '{0}', '{5}'", "NULL, '{5}', '{5}'"):
        with pytest.raises(psycopg.errors.CheckViolation):
            connection.execute(row.format(", wanted, sell_prices, demand", ", " + odd).replace("VALUES (1,", "VALUES (7,"))
    mine = "INSERT INTO v3_state.mining_market (market_id, system_id64, station_name, market_updated_at, goods, sell_prices, demand) VALUES (1, 2, 'Test Port 1', now(), %s)"
    for odd in ("'{}', '{}', '{}'", "'{1}', '{5}', '{1}'", "'{1}', '{0}', '{5}'", "'{1,2}', '{5}', '{5}'"):
        with pytest.raises(psycopg.errors.CheckViolation):
            connection.execute(mine % odd)


def test_haul_goods_and_mined_goods_share_only_the_fuel():
    """Tritium is mined, and a carrier's fuel: what Haul keeps of it is not changed by what is kept here."""
    assert {*construction_ids(), fuel_id()} & set(NUMBERS.values()) == {fuel_id()}
