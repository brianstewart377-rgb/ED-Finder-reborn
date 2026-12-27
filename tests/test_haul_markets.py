"""Haul's station markets, kept each night (apps/importer/src/spansh_delta/
haul_markets.py). "Haul — design", step 5.

What must hold: each fixed station that sells a construction good is kept,
in orbit or on a body's surface (Spansh lists those in two places), with
exactly the construction goods it has in stock, at its price and stock;
fleet carriers and megaships never are; a second run over the same file
writes nothing; a newer market replaces that station's goods and an older one
never does; a station with nothing left in stock is dropped, and one gone
from the file is removed, but only after a run that read the whole file; a
run cut short keeps what it wrote and the next run carries on; a change to
the construction list writes every station again; the file is read as Spansh
writes it; and where migration 034 is not applied nothing is done.

The stations are the real ones in the twelve real Spansh records
(tests/fixtures/ratings_v4_sources), the same records the test galaxy holds.
Later markets are made from them by moving a market's time and taking a
good out of stock. Station and system names are never printed: they are
compared in helpers that give back true or false.

Runs on PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

import copy
import csv
import gzip
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from spansh_delta import commodities, haul_markets
from tests.test_galaxy_scores import template  # noqa: F401
from tests.test_reach import pi  # noqa: F401

MADE = datetime(2026, 11, 29, 2, 10, tzinfo=timezone.utc)


def construction_ids() -> set[int]:
    """The game's numbers of the goods on the construction list."""
    building = commodities.construction_goods()
    with commodities.FILE.open(encoding="utf-8", newline="") as handle:
        return {int(row["commodity_id"]) for row in csv.DictReader(handle) if row["symbol"] in building}


def fuel_id() -> int:
    """Tritium's number: a carrier's fuel, kept beside the goods for builds."""
    (found,) = [good.commodity_id for good in commodities.read() if good.symbol == commodities.FUEL]
    return found


def every_station(record: dict) -> list[dict]:
    """A record's stations, wherever Spansh lists them: the system's own list
    (the ones it has not placed at a body), then each body's (every port and
    settlement on a surface is there)."""
    return list(record.get("stations") or []) + [
        station for body in record.get("bodies") or [] for station in body.get("stations") or []]


def moving(station: dict) -> bool:
    kind = station.get("type") or ""
    return "Carrier" in kind or "Mega ship" in kind


def expected(records) -> dict[int, dict[int, tuple[int, int]]]:
    """Worked out here the plain way: for each fixed station with a market,
    the construction goods and the tritium it has in stock, at price and stock."""
    wanted = construction_ids() | {fuel_id()}
    found = {}
    for record in records:
        for station in every_station(record):
            market = station.get("market")
            if moving(station) or not market:
                continue
            goods = {good["commodityId"]: (good["buyPrice"], good["supply"])
                     for good in market.get("commodities") or []
                     if good["commodityId"] in wanted and (good.get("supply") or 0) > 0}
            if goods:
                found[station["id"]] = goods
    return found


def held(pi) -> dict[int, dict[int, tuple[int, int]]]:
    found: dict[int, dict[int, tuple[int, int]]] = {}
    for market_id, commodity_id, price, supply in pi.all(
            "SELECT market_id, commodity_id, buy_price, supply FROM v3_state.haul_market"):
        found.setdefault(market_id, {})[commodity_id] = (price, supply)
    return found


def stations(pi) -> dict[int, tuple]:
    return {row[0]: row[1:] for row in pi.all(
        "SELECT market_id, system_id64, station_name, largest_pad, market_updated_at, xmin::text "
        "FROM v3_state.haul_market_station")}


def run(pi, records, **options) -> haul_markets.MarketsReport:
    return haul_markets.keep(pi.connection, Path("unused"), MADE, progress=False,
                             systems=list(records), **options)


def a_seller(records) -> tuple[dict, dict]:
    """The first fixed station that sells more than one construction good,
    and its record."""
    wanted = construction_ids()
    for record in records:
        for station in every_station(record):
            market = station.get("market") or {}
            selling = [good for good in market.get("commodities") or []
                       if good["commodityId"] in wanted and (good.get("supply") or 0) > 0]
            if not moving(station) and len(selling) > 1:
                return record, station
    raise AssertionError("no station in the fixture sells two construction goods")


def later(station: dict, days: int) -> None:
    """Move the station's market time by ``days``."""
    when = datetime.fromisoformat(station["market"]["updateTime"]) + timedelta(days=days)
    station["market"]["updateTime"] = when.isoformat(sep=" ")


# -- the first run, and the next ------------------------------------------------------


def test_each_fixed_station_selling_a_construction_good_is_kept_with_exactly_those_goods(pi, monkeypatch):
    monkeypatch.setattr(haul_markets, "BATCH_STATIONS", 7)
    records = list(pi.records.values())
    report = run(pi, records)
    want = expected(records)
    assert len(want) >= 10
    assert held(pi) == want
    assert (report.whole_file, report.stations_written, report.stations_removed) == (True, len(want), 0)
    assert report.construction_goods == 55
    # No carrier or megaship, though the records have many.
    movers = {station["id"] for record in records for station in every_station(record)
              if moving(station)}
    assert len(movers) > 50 and not movers & set(stations(pi))
    # Each station's own facts, from its record.
    by_id = {station["id"]: (record, station) for record in records
             for station in every_station(record)}
    for market_id, (system_id64, name, pad, updated, _) in stations(pi).items():
        record, station = by_id[market_id]
        pads = station.get("landingPads") or {}
        # The name is compared first and only the answer asserted, so that a
        # failing test never prints a station's name.
        same_name = name == station["name"]
        assert system_id64 == record["id64"] and same_name
        assert pad == ("L" if pads.get("large") else "M" if pads.get("medium") else "S" if pads.get("small") else None)
        assert updated == datetime.fromisoformat(station["market"]["updateTime"])
    fill = pi.one("SELECT stations_read, stations_written, finished_at IS NOT NULL FROM v3_state.haul_market_fill "
                  "WHERE fill_id = %s", report.fill_id)
    assert fill == (report.stations_read, len(want), True)


def test_a_second_run_over_the_same_file_writes_nothing(pi):
    records = list(pi.records.values())
    run(pi, records)
    before = stations(pi)
    again = run(pi, records)
    assert (again.stations_written, again.stations_dropped, again.goods_written, again.stations_removed) == (0, 0, 0, 0)
    assert stations(pi) == before


def test_a_newer_market_replaces_that_stations_goods_and_an_older_one_never_does(pi):
    records = copy.deepcopy(list(pi.records.values()))
    run(pi, records)
    _, station = a_seller(records)
    wanted = construction_ids()
    out = next(good for good in station["market"]["commodities"]
               if good["commodityId"] in wanted and good["supply"] > 0)
    later(station, 1)
    out["supply"] = 0
    report = run(pi, records)
    assert (report.stations_written, report.goods_written) == (1, len(held(pi)[station["id"]]))
    assert out["commodityId"] not in held(pi)[station["id"]]
    assert held(pi) == expected(records)

    # An older reading of the same market changes nothing.
    older = copy.deepcopy(records)
    _, again = a_seller(older)
    later(again, -2)
    out_again = next(good for good in again["market"]["commodities"] if good["commodityId"] == out["commodityId"])
    out_again["supply"] = 500
    assert run(pi, older).stations_written == 0
    assert held(pi) == expected(records)


def test_a_station_with_nothing_left_is_dropped_and_one_gone_from_the_file_is_removed(pi):
    records = copy.deepcopy(list(pi.records.values()))
    run(pi, records)
    record, station = a_seller(records)
    later(station, 1)
    for good in station["market"]["commodities"]:
        good["supply"] = 0
    gone = next(market_id for market_id in expected(records) if market_id != station["id"])
    for each in records:
        each["stations"] = [item for item in each.get("stations") or [] if item["id"] != gone]
        for body in each.get("bodies") or []:
            if body.get("stations"):
                body["stations"] = [item for item in body["stations"] if item["id"] != gone]
    report = run(pi, records)
    assert (report.stations_dropped, report.stations_removed) == (1, 1)
    assert station["id"] not in stations(pi) and gone not in stations(pi)
    assert held(pi) == expected(records)


def test_the_ports_and_settlements_on_a_bodys_surface_are_kept_as_the_ones_in_orbit_are(pi):
    """Spansh lists a station it has placed at a body in that body's list, not
    the system's own, and every surface port and settlement is placed. Reading
    only the system's list kept none of them, so a good only surface ports
    sell (CMM Composite) was never found by Where to buy."""
    records = list(pi.records.values())
    on_bodies = {station["id"]: station for record in records for body in record.get("bodies") or []
                 for station in body.get("stations") or []}
    own = {station["id"] for record in records for station in record.get("stations") or []}
    assert len(on_bodies) > 200 and not set(on_bodies) & own
    run(pi, records)
    kept = held(pi)
    want = expected(records)
    kept_on_bodies = set(kept) & set(on_bodies)
    assert kept_on_bodies == set(want) & set(on_bodies) and len(kept_on_bodies) > 150
    kinds = {on_bodies[market_id]["type"] for market_id in kept_on_bodies}
    assert {"Planetary Port", "Planetary Outpost", "Settlement"} <= kinds
    # CMM Composite: nearly every station that sells it is on the ground.
    with commodities.FILE.open(encoding="utf-8", newline="") as handle:
        cmm = next(int(row["commodity_id"]) for row in csv.DictReader(handle) if row["symbol"] == "cmmcomposite")
    selling = {market_id for market_id, goods in kept.items() if cmm in goods}
    assert len(selling & set(on_bodies)) >= 4 and len(selling - set(on_bodies)) <= 1
    # Their own facts are read the same way as an orbital station's.
    for market_id in sorted(selling & set(on_bodies)):
        pads = on_bodies[market_id].get("landingPads") or {}
        assert stations(pi)[market_id][2] == ("L" if pads.get("large") else "M" if pads.get("medium") else "S")


def test_a_records_stations_are_listed_from_the_system_and_from_each_body_whatever_shape_it_is_in():
    listed = haul_markets.listed_stations
    assert list(listed({"stations": [1, 2], "bodies": [{"stations": [3]}, {"name": "no stations"}, {"stations": [4, 5]}]})) \
        == [1, 2, 3, 4, 5]
    assert list(listed({})) == [] and list(listed({"stations": None, "bodies": None})) == []
    # A record that is not shaped as Spansh shapes it gives what it can and never stops the night's run.
    assert list(listed({"stations": "none", "bodies": ["a body", {"stations": "none"}, {"stations": [6]}]})) == [6]
    assert list(listed({"stations": [7], "bodies": {"stations": [8]}})) == [7]


# -- cut short, and carried on ------------------------------------------------------


def test_a_run_cut_short_keeps_what_it_wrote_removes_nothing_and_the_next_carries_on(pi, monkeypatch):
    records = list(pi.records.values())
    run(pi, records)
    # A station the file no longer has stays until a run reads the whole file.
    pi.connection.execute(
        "INSERT INTO v3_state.haul_market_station (market_id, system_id64, station_name, market_updated_at, "
        "seen_fill_id) SELECT 1, system_id64, station_name, market_updated_at, seen_fill_id "
        "FROM v3_state.haul_market_station LIMIT 1")
    pi.connection.execute("DELETE FROM v3_state.haul_market")
    pi.connection.execute("DELETE FROM v3_state.haul_market_station WHERE market_id <> 1")

    clock = iter(range(0, 10_000))
    monkeypatch.setattr(haul_markets.time, "monotonic", lambda: float(next(clock)))
    monkeypatch.setattr(haul_markets, "BATCH_STATIONS", 3)
    short = run(pi, records, minutes=5 / 60)
    assert short.stopped_at_time_limit and not short.whole_file and short.stations_removed == 0
    assert 0 < short.stations_written < len(expected(records))
    assert 1 in stations(pi)
    assert pi.one("SELECT finished_at FROM v3_state.haul_market_fill WHERE fill_id = %s", short.fill_id) == (None,)

    monkeypatch.undo()
    rest = run(pi, records)
    assert rest.whole_file and rest.stations_written == len(expected(records)) - short.stations_written
    assert rest.stations_removed == 1 and held(pi) == expected(records)


def test_the_launcher_counts_the_nights_since_a_run_read_the_whole_file(pi):
    """deploy/galaxy_update.py asks it after each run: the third night in a row is a failure."""
    from tests.test_galaxy_update_launcher import tool

    def night(day: int, hour: int, whole: bool) -> tuple:
        pi.connection.execute(
            "INSERT INTO v3_state.haul_market_fill (file_modified_at, started_at, finished_at) "
            "VALUES (%(at)s, %(at)s, CASE WHEN %(whole)s THEN %(at)s::timestamptz + interval '20 minutes' END)",
            {"at": datetime(2026, 12, day, hour, tzinfo=timezone.utc), "whole": whole})
        return pi.one(tool.MARKETS_CUT_SQL)

    pi.connection.execute("DELETE FROM v3_state.haul_market_fill")
    assert pi.one(tool.MARKETS_CUT_SQL) == (0, "")
    assert [night(1, 4, False), night(2, 4, False)] == [(1, ""), (2, "")]
    assert night(3, 4, True) == (0, "2026-12-03")
    # Twice on one day is one night.
    assert [night(4, 4, False), night(4, 9, False), night(5, 4, False)] == [
        (1, "2026-12-03"), (1, "2026-12-03"), (2, "2026-12-03")]


def test_a_change_to_the_construction_list_writes_every_station_again(pi, monkeypatch):
    records = list(pi.records.values())
    first = run(pi, records)
    monkeypatch.setattr(commodities, "CONSTRUCTION_LIST_SINCE", datetime.now(timezone.utc) + timedelta(days=1))
    assert run(pi, records).stations_written == first.stations_written


# -- tritium, a carrier's fuel ------------------------------------------------------


def test_tritium_is_no_building_good_wherever_goods_for_builds_are_read():
    assert commodities.FUEL not in commodities.construction_goods()
    # The look-ups for builds ask for goods by name or by the list's own mark, and never for "all that is kept".
    from edfinder_api import ports_seen
    assert "WHERE construction" in ports_seen.BUILDING_GOODS_SQL
    assert all("FROM v3_vocab.commodity WHERE construction" in ports_seen.markets_sql(live) for live in (False, True))


def test_the_stations_held_already_are_given_tritium_and_nothing_else_is_written(pi, monkeypatch):
    """As on the first night: every station is held at the same market time, and none has it."""
    records = list(pi.records.values())
    run(pi, records)
    fuel = fuel_id()
    want = expected(records)
    selling = {market_id for market_id, goods in want.items() if fuel in goods}
    assert len(selling) > 10
    # Before tritium was kept, one that sells nothing else of Haul's had no row at all.
    alone = {market_id for market_id in selling if set(want[market_id]) == {fuel}}
    pi.connection.execute("DELETE FROM v3_state.haul_market WHERE commodity_id = %s", (fuel,))
    pi.connection.execute("DELETE FROM v3_state.haul_market_station WHERE market_id = ANY(%s)", (sorted(alone),))
    before = stations(pi)
    monkeypatch.setattr(haul_markets, "BATCH_STATIONS", 7)
    report = run(pi, records)
    assert (report.fuel_added, report.stations_written) == (len(selling - alone), len(alone))
    assert report.goods_written == len(selling) and held(pi) == want
    # The stations' own rows were not touched, and the next night writes nothing.
    assert {market_id: row for market_id, row in stations(pi).items() if market_id in before} == before
    again = run(pi, records)
    assert (again.fuel_added, again.stations_written, again.goods_written) == (0, 0, 0)


# -- the file, and the database ------------------------------------------------------


def test_the_file_is_read_as_spansh_writes_it(pi, tmp_path):
    records = list(pi.records.values())
    path = tmp_path / "galaxy_stations.json.gz"
    with gzip.open(path, "wt", encoding="utf-8") as handle:
        handle.write("[\n" + ",\n".join(json.dumps(record, separators=(",", ":")) for record in records) + "\n]\n")
    report = haul_markets.keep(pi.connection, path, MADE, progress=False)
    assert report.whole_file and report.systems_read == len(records)
    assert held(pi) == expected(records)
    text = "\n".join(report.lines())
    assert "The whole file was read." in text and "Goods construction sites ask for:" in text
    assert report.as_dict()["stations_written"] == len(expected(records))


def test_nothing_is_done_where_migration_034_is_not_applied(pi, monkeypatch):
    monkeypatch.setattr(haul_markets, "TABLES", haul_markets.TABLES + ("v3_state.no_such_table",))
    report = run(pi, pi.records.values())
    assert report.skipped == haul_markets.NOT_KEPT
    assert report.lines() == ["Haul's markets: " + haul_markets.NOT_KEPT]
    assert pi.one("SELECT count(*) FROM v3_state.haul_market_fill") == (0,)


def test_which_stations_move_and_their_largest_pads():
    assert haul_markets.moves("Drake-Class Carrier") and haul_markets.moves("Mega ship")
    assert not haul_markets.moves("Orbis Starport") and not haul_markets.moves(None)
    assert haul_markets.largest_pad({"large": 0, "medium": 2, "small": 4}) == "M"
    assert haul_markets.largest_pad({}) is None and haul_markets.largest_pad(None) is None


@pytest.mark.parametrize("text", ["2026-09-08 13:21:42+00", "2026-09-08T13:21:42Z"])
def test_spanshs_market_times_are_read_with_their_zone(text):
    assert haul_markets._time(text) == datetime(2026, 9, 8, 13, 21, 42, tzinfo=timezone.utc)
    assert haul_markets._time("2026-09-08 13:21:42") is None
