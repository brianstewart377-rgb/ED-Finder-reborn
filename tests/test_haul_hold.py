"""What is in a member's hold, from the game's ``Cargo`` line
(edfinder_api/haul/readings.py), through the plugin's address.

The lines are real (tests/fixtures/haul/hold-journal-samples.jsonl): one that
lists the goods, one that gives only the count, and one for an empty hold. The
second one's list is the game's own ``Cargo.json`` of the same moment
(hold-cargo-file.json), which the plugin puts into the line.

What must hold: the newest line is kept, whatever order lines come in; an
empty hold is kept as empty; a line that gives only a count takes away what an
older line gave and nothing a newer one gave; the SRV's line says nothing of
the hold; and a line that is not what the game writes is refused.

Needs RATINGS_V4_VALIDATION_DATABASE_URL. CI sets EDF_DB_TESTS_REQUIRED=1 so
it cannot be skipped there.
"""
from __future__ import annotations

import copy
import json
from datetime import datetime
from pathlib import Path

import pytest

from tests.test_plugin_events import (  # noqa: F401  (events_database is a fixture)
    MINE, events_database, limiter, send, through_the_address)

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "haul"
LISTED, COUNT_ONLY, EMPTY = (
    json.loads(line) for line in (FIXTURES / "hold-journal-samples.jsonl").read_text(encoding="utf-8").splitlines())
CARGO_FILE = json.loads((FIXTURES / "hold-cargo-file.json").read_text(encoding="utf-8"))


def at(line: dict) -> datetime:
    return datetime.fromisoformat(line["timestamp"].replace("Z", "+00:00"))


@pytest.fixture
def database(events_database):
    for table in ("haul_ship", "haul_site_reading"):
        events_database.execute("DELETE FROM v3_private.%s" % table)
    events_database.execute("DELETE FROM v3_identity.plugin_key")
    limiter.reset()
    return events_database


def the_hold(database):
    """The goods kept and their time; None when the member has no ship row."""
    return database.execute(
        "SELECT hold, hold_at FROM v3_private.haul_ship WHERE owner_account_id = %s", (MINE,)).fetchone()


def run(database, *batches):
    """Send each batch in turn; the receipts' bodies."""
    database.execute("DELETE FROM v3_identity.plugin_key")

    async def scenario(client, pool, key):
        return [(await send(client, key, batch)) for batch in batches]

    answers = through_the_address(database, scenario)
    assert [answer.status_code for answer in answers] == [200] * len(batches), [a.text for a in answers]
    return [answer.json() for answer in answers]


def counts(receipt: dict) -> tuple:
    return tuple(receipt[key] for key in ("kept", "repeated", "left_for_later", "refused"))


def test_the_real_lines_are_what_this_rests_on():
    assert [line["event"] for line in (LISTED, COUNT_ONLY, EMPTY)] == ["Cargo"] * 3
    assert [line["Vessel"] for line in (LISTED, COUNT_ONLY, EMPTY)] == ["Ship"] * 3
    assert sum(item["Count"] for item in LISTED["Inventory"]) == LISTED["Count"] == 1168
    assert "Inventory" not in COUNT_ONLY and COUNT_ONLY["Count"] == 1232
    assert "Inventory" not in EMPTY and EMPTY["Count"] == 0
    assert at(LISTED) < at(COUNT_ONLY) < at(EMPTY)
    # The game's file of the same moment as the count-only line holds its list.
    assert (CARGO_FILE["timestamp"], CARGO_FILE["Count"]) == (COUNT_ONLY["timestamp"], COUNT_ONLY["Count"])


def test_a_line_that_lists_the_goods_gives_what_is_in_the_hold(database):
    first, again = run(database, [LISTED], [LISTED])
    assert counts(first) == (1, 0, 0, 0)
    assert the_hold(database) == (
        [{"symbol": "copper", "tonnes": 242}, {"symbol": "titanium", "tonnes": 926}], at(LISTED))
    # The same line again changes nothing.
    assert counts(again) == (0, 1, 0, 0)


def test_an_empty_hold_is_kept_as_empty_not_as_unknown(database):
    run(database, [LISTED], [EMPTY])
    assert the_hold(database) == ([], at(EMPTY))


def test_a_line_with_only_a_count_takes_away_an_older_list(database):
    """The hold has changed to something the line does not say: goods that may
    have been delivered since are not shown as still aboard."""
    run(database, [LISTED])
    (receipt,) = run(database, [COUNT_ONLY])
    assert counts(receipt) == (1, 0, 0, 0)
    assert the_hold(database) == (None, None)
    # With no hold kept there is nothing to take away.
    (receipt,) = run(database, [COUNT_ONLY])
    assert counts(receipt) == (0, 1, 0, 0)


def test_a_line_with_only_a_count_takes_nothing_newer_away(database):
    run(database, [EMPTY])
    (receipt,) = run(database, [COUNT_ONLY])
    assert counts(receipt) == (0, 1, 0, 0)
    assert the_hold(database) == ([], at(EMPTY))


def test_with_the_games_list_put_in_by_the_plugin_the_count_only_line_gives_the_goods(database):
    as_sent = dict(COUNT_ONLY, Inventory=[{"Name": item["Name"], "Count": item["Count"]}
                                          for item in CARGO_FILE["Inventory"]])
    run(database, [LISTED], [as_sent])
    assert the_hold(database) == ([{"symbol": "cmmcomposite", "tonnes": 1232}], at(COUNT_ONLY))


def test_only_the_newest_line_counts_whatever_order_they_come_in(database):
    # One batch, newest first: the batch's newest is kept and the others are spent.
    (receipt,) = run(database, [EMPTY, LISTED])
    assert counts(receipt) == (1, 1, 0, 0)
    assert the_hold(database) == ([], at(EMPTY))
    # An older list sent later ("send past journals") replaces nothing.
    (receipt,) = run(database, [LISTED])
    assert counts(receipt) == (0, 1, 0, 0)
    assert the_hold(database) == ([], at(EMPTY))


def test_a_good_listed_twice_is_added_up_and_a_good_with_none_is_left_out(database):
    twice = copy.deepcopy(LISTED)
    twice["Inventory"] += [{"Name": "titanium", "Count": 10, "Stolen": 0, "MissionID": 1},
                           {"Name": "$Steel_name;", "Count": 0, "Stolen": 0}]
    run(database, [twice])
    assert the_hold(database)[0] == [{"symbol": "copper", "tonnes": 242}, {"symbol": "titanium", "tonnes": 936}]


def test_the_srvs_line_says_nothing_of_the_hold(database):
    run(database, [LISTED])
    (receipt,) = run(database, [dict(EMPTY, Vessel="SRV")])
    assert counts(receipt) == (0, 0, 1, 0)
    assert the_hold(database)[1] == at(LISTED)


@pytest.mark.parametrize("change", [
    {"Inventory": "titanium"},
    {"Inventory": [["titanium", 5]]},
    {"Inventory": [{"Name": "titanium", "Count": -1}]},
    {"Inventory": [{"Name": "titanium", "Count": 1.5}]},
    {"Inventory": [{"Name": "not a good!", "Count": 1}]},
    {"Inventory": [{"Name": "titanium", "Count": 60000}, {"Name": "copper", "Count": 60000}]},
    {"Inventory": [{"Name": "titanium", "Count": 1}] * 201},
    {"Count": -5},
    {"Count": "many"},
])
def test_a_line_that_is_not_what_the_game_writes_is_refused(database, change):
    line = {key: value for key, value in LISTED.items() if key != "Inventory" or "Inventory" in change}
    line.update(change)
    (receipt,) = run(database, [line])
    assert counts(receipt) == (0, 0, 0, 1), receipt
    assert the_hold(database) is None


def test_the_hold_and_the_hold_size_are_kept_side_by_side(database):
    loadout = {"timestamp": "2026-11-27T19:40:00Z", "event": "Loadout", "CargoCapacity": 1168}
    run(database, [loadout, LISTED])
    size = "SELECT hold_size_t FROM v3_private.haul_ship WHERE owner_account_id = %s"
    assert database.execute(size, (MINE,)).fetchone() == (1168,)
    assert the_hold(database)[1] == at(LISTED)
    # Taking the hold's goods away leaves the size.
    run(database, [COUNT_ONLY])
    assert the_hold(database) == (None, None)
    assert database.execute(size, (MINE,)).fetchone() == (1168,)
    # And a hold is kept for a member whose ship row has only a size, and the other way round.
    run(database, [EMPTY])
    assert the_hold(database) == ([], at(EMPTY))
    assert database.execute(size, (MINE,)).fetchone() == (1168,)
