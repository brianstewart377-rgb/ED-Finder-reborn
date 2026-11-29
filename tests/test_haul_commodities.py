"""Haul's commodity list (apps/importer/src/spansh_delta/commodities.py and
commodities.csv), "Haul — design", step 4.

The list is made from EDDI's table of the game's goods (Apache-2.0), and
which of them construction sites ask for from BGS-Tally's table of what each
facility costs (MIT). What must hold: every good a real construction site
asked for is in it, under the name the game itself gives, and marked for
construction; each nightly scoring run brings the table up to date from it,
writing only what differs; a good that leaves the list is marked not active
rather than removed; a symbol that moves to another number does not stop the
run; and where migration 034 is not applied, nothing is done and the run says
so.

The depot lines are EDDI's published samples (tests/fixtures/haul). Runs on
PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

import json
import os
import zipfile
from pathlib import Path

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://haul-commodities-test.invalid")

from spansh_delta import commodities  # noqa: E402
from tests.test_galaxy_scores import template  # noqa: E402,F401
from tests.test_reach import SOL, inhabit, pi, waiting, work_out  # noqa: E402,F401

ROOT = Path(__file__).resolve().parents[1]
SAMPLES = ROOT / "tests" / "fixtures" / "haul" / "eddi-colonisation-samples.jsonl"
SPANSH = ROOT / "tests" / "fixtures" / "ratings_v4_sources" / "spansh-system-dumps.zip"


def depot_goods() -> dict[str, str]:
    """Each good the real depot samples ask for: symbol and the game's name."""
    goods = {}
    for line in SAMPLES.read_text(encoding="utf-8").splitlines():
        event = json.loads(line)
        if event["event"] == "ColonisationConstructionDepot":
            for good in event["ResourcesRequired"]:
                goods[good["Name"][1:-len("_name;")].lower()] = good["Name_Localised"]
    return goods


def table(pi) -> dict[int, tuple]:
    return {row[0]: row[1:] for row in pi.all(
        "SELECT commodity_id, symbol, display_name, category, active, construction FROM v3_vocab.commodity")}


def test_every_good_a_real_site_asked_for_is_listed_by_the_games_own_name():
    listed = {good.symbol: good.name for good in commodities.read()}
    asked = depot_goods()
    assert len(asked) >= 19
    assert {symbol: listed.get(symbol) for symbol in asked} == asked


def test_every_good_a_real_site_asks_for_is_on_the_construction_list():
    building = commodities.construction_goods()
    assert len(building) == 55
    assert set(depot_goods()) <= building
    # And every good a real construction site's market lists in the twelve
    # real Spansh records.
    with zipfile.ZipFile(SPANSH) as archive:
        sites = [station for name in archive.namelist() if name.endswith(".json")
                 for station in json.loads(archive.read(name))["system"].get("stations") or []
                 if "Construction" in (station.get("type") or "")]
    asked = {good["symbol"].lower() for site in sites for good in (site.get("market") or {}).get("commodities") or []}
    assert asked and asked <= building


def test_a_construction_list_with_a_good_the_list_of_goods_lacks_is_refused(pi, tmp_path):
    bad = tmp_path / "construction_goods.txt"
    bad.write_text("steel\nnot_a_good\n")
    report = commodities.keep(pi.connection, construction_path=bad)
    assert report.skipped == "the construction list names goods the list of goods does not have: not_a_good"


def test_the_list_holds_the_games_goods_once_each():
    goods = commodities.read()
    assert len(goods) == 444
    by_id = {good.commodity_id: good for good in goods}
    # Numbers the game's market files use, as Spansh's file has them.
    assert (by_id[128049176].symbol, by_id[128049176].name) == ("aluminium", "Aluminium")
    assert (by_id[128673856].symbol, by_id[128673856].category) == ("cmmcomposite", "Industrial Materials")


def test_a_file_that_is_not_a_list_of_goods_is_refused(tmp_path):
    bad = tmp_path / "commodities.csv"
    bad.write_text("commodity_id,symbol,name,category\n128049176,Aluminium,Aluminium,Metals\n")
    with pytest.raises(ValueError):
        commodities.read(bad)
    bad.write_text("commodity_id,symbol,name,category\n1,steel,Steel,Metals\n2,steel,Steel,Metals\n")
    with pytest.raises(ValueError):
        commodities.read(bad)


def test_the_table_is_brought_up_to_date_writing_only_what_differs(pi):
    connection = pi.connection
    report = commodities.keep(connection)
    assert (report.skipped, report.in_file, report.construction, report.added, report.changed,
            report.no_longer_listed) == (None, 444, 55, 444, 0, 0)
    first = table(pi)
    # Aluminium is a construction good; gold is not.
    assert first[128049176] == ("aluminium", "Aluminium", "Metals", True, True)
    assert first[128049154][3:] == (True, False)
    assert pi.one("SELECT count(*) FROM v3_vocab.commodity WHERE construction") == (55,)

    # Again: nothing to write.
    again = commodities.keep(connection)
    assert (again.added, again.changed, again.no_longer_listed) == (0, 0, 0)

    # A name, or a construction mark, that changed is written again.
    connection.execute("UPDATE v3_vocab.commodity SET display_name = 'Old name', construction = false "
                       "WHERE commodity_id = 128049176")
    # A good that left the list is marked not active, not removed.
    connection.execute("INSERT INTO v3_vocab.commodity (commodity_id, symbol, display_name, category) "
                       "VALUES (999999999, 'gone', 'Gone', 'Metals')")
    later = commodities.keep(connection)
    assert (later.added, later.changed, later.no_longer_listed) == (0, 1, 1)
    now = table(pi)
    assert now[128049176] == ("aluminium", "Aluminium", "Metals", True, True)
    assert now[999999999] == ("gone", "Gone", "Metals", False, False)
    assert "444 goods in the file (55 for construction), 0 added, 1 changed, 1 no longer listed" in later.lines()[0]


def test_a_symbol_that_moved_to_another_number_does_not_stop_the_run(pi):
    connection = pi.connection
    connection.execute("INSERT INTO v3_vocab.commodity (commodity_id, symbol, display_name, category) "
                       "VALUES (999999998, 'steel', 'Steel', 'Metals')")
    report = commodities.keep(connection)
    assert report.skipped is None and report.added == 444
    now = table(pi)
    assert now[129031238][:2] == ("steel", "Steel")
    assert now[999999998][0] == "old_999999998" and now[999999998][3] is False


def test_each_scoring_run_keeps_the_list(pi):
    inhabit(pi, SOL, 0, 0, 0)
    work_out(pi)
    report = waiting(pi)
    assert report.commodities.as_dict() == {"in_file": 444, "construction": 55, "added": 444, "changed": 0,
                                            "no_longer_listed": 0}
    assert report.as_dict()["commodities"]["added"] == 444
    assert any(line.startswith("Haul's commodity list: 444 goods") for line in report.lines())
    assert pi.one("SELECT count(*) FROM v3_vocab.commodity WHERE active") == (444,)


def test_nothing_is_done_where_migration_034_is_not_applied(pi, monkeypatch):
    monkeypatch.setattr(commodities, "TABLE", "v3_vocab.no_such_table")
    report = commodities.keep(pi.connection)
    assert report.skipped == commodities.NOT_KEPT
    assert report.lines() == ["Haul's commodity list: " + commodities.NOT_KEPT]
    assert pi.one("SELECT count(*) FROM v3_vocab.commodity") == (0,)
