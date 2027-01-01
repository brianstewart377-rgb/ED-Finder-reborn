"""The member's own fleet carrier as a place to sell (edfinder_api/exobiology/own_carrier.py),
and what EDMC is told of it (routers/my_route.py), without a database.

The carrier and its commanders are made up. What PostgreSQL chooses is checked in
tests/test_exobiology_database.py.
"""
from __future__ import annotations

import asyncio
from dataclasses import replace
from datetime import datetime, timedelta, timezone
import os
import uuid

import asyncpg
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://exobiology-test.invalid")

from edfinder_api.exobiology import own_carrier, targets, to_sell  # noqa: E402
from edfinder_api.haul.carrier_place import CarrierRow  # noqa: E402
from edfinder_api.routers import exobiology_samples as route  # noqa: E402
from edfinder_api.routers import my_route  # noqa: E402

NOON = datetime(2026, 12, 26, 12, tzinfo=timezone.utc)
CARRIER, OTHER = 3700000007, 3700000008
ONE, TWO = uuid.UUID(int=1), uuid.UUID(int=2)


def minutes(number: float) -> timedelta:
    return timedelta(minutes=number)


def sale(at: datetime, who: uuid.UUID = ONE, where: int = CARRIER) -> dict:
    return {"market_id": str(where), "commander_id": who, "sold_at": at}


def scans(at: datetime, who: uuid.UUID = ONE) -> dict:
    return {"commander_id": who, "sold_at": at}


def test_the_last_sale_at_each_carrier_counts():
    told = own_carrier.sold_at([sale(NOON), sale(NOON - minutes(9000)), sale(NOON - minutes(5), TWO, OTHER)], [])
    assert told == {CARRIER: own_carrier.Sold(NOON), OTHER: own_carrier.Sold(NOON - minutes(5))}


def test_scans_count_only_where_they_were_sold_on_one_visit_with_samples():
    sold = lambda *lines: own_carrier.sold_at([sale(NOON)], lines)[CARRIER].scans  # noqa: E731
    assert sold(scans(NOON + minutes(2))) == NOON + minutes(2)
    assert sold(scans(NOON - minutes(30)), scans(NOON - minutes(3))) == NOON - minutes(3)
    # Half an hour and a bit later they can be somewhere else, and so can the other commander.
    assert sold(scans(NOON + minutes(31))) is None and sold(scans(NOON, TWO)) is None
    # Sold there once, and at the next visit only samples: it still buys them.
    before = NOON - minutes(3000)
    told = own_carrier.sold_at([sale(NOON), sale(before)], [scans(before)])
    assert told == {CARRIER: own_carrier.Sold(NOON, before)}


def row(**fields) -> CarrierRow:
    return CarrierRow(**{"carrier_id": CARRIER, "callsign": "AAA-000", "journal_fid": "F1000001", "system_id64": 7,
                         "system_name": "Here", "seen_at": NOON - minutes(200), **fields})


def test_where_it_is_and_where_it_is_taken_to_be_once_a_jump_should_be_made():
    there = own_carrier.there
    assert there(row(), NOON) == own_carrier.There(7, "Here", NOON - minutes(200), None)
    assert there(row(system_id64=None, system_name=None, seen_at=None), NOON) is None
    asked = {"jump_system_id64": 8, "jump_system_name": "There", "jump_told_at": NOON - minutes(20)}
    ahead = own_carrier.Jump(8, "There", NOON + minutes(12))
    assert there(row(**asked, jump_leaves_at=ahead.leaves_at), NOON) == own_carrier.There(
        7, "Here", NOON - minutes(200), ahead)
    made = own_carrier.Jump(8, "There", NOON)
    assert there(row(**asked, jump_leaves_at=NOON), NOON) == own_carrier.There(8, "There", None, made)
    # Never seen anywhere, and asked to jump: that is all there is to go by.
    unseen = row(**asked, jump_leaves_at=ahead.leaves_at, system_id64=None, system_name=None, seen_at=None)
    assert there(unseen, NOON) == own_carrier.There(8, "There", None, ahead)


MINE = own_carrier.OwnCarrier(CARRIER, "AAA-000", "F1000001", 10477373803, "Sol", 14.36, NOON, NOON)
SMALL = to_sell.Station("Test Outpost", "Outpost", 1, "Achenar", 10.0, 25_940.2, "M", NOON)
LARGE = to_sell.Station("Abraham Lincoln", "Orbis Starport", 2, "Sol", 20.0, None, "L", NOON)


def test_the_nearest_of_two_is_named():
    further = replace(MINE, callsign="AAA-001", distance_ly=15.0)
    assert own_carrier.nearest_of([further, MINE]) == MINE and own_carrier.nearest_of([]) is None


def told(nearest=None, large=None, mine=None, now=NOON) -> list[tuple]:
    return [one and (one.station, one.distance_ly, one.largest_pad)
            for one in my_route._where_to_sell(to_sell.Places(nearest, large, None, mine), now)]


def test_where_the_carriers_take_too_long_the_stations_are_said_all_the_same(monkeypatch):
    async def ready(_):
        return True

    class Slow:
        def transaction(self, **_):
            raise asyncpg.QueryCanceledError("canceling statement due to statement timeout")
    monkeypatch.setattr(own_carrier.carrier_place, "ready", ready)
    told = asyncio.run(own_carrier.nearest(Slow(), "galaxy", ONE, (0, 0, 0), NOON))
    assert told == own_carrier.OwnCarriers()


def test_edmc_is_told_of_the_carrier_where_it_is_the_nearer_one():
    carrier, small, large = ("your carrier AAA-000", 14.4, "L"), ("Test Outpost", 10.0, "M"), ("Abraham Lincoln", 20.0, "L")
    # By itself: it has large pads, and there is nothing to choose.
    assert told(LARGE, mine=MINE) == [carrier, None] and told(mine=MINE) == [carrier, None]
    assert told(replace(SMALL, distance_ly=3118.5), replace(LARGE, distance_ly=3120.0), MINE) == [carrier, None]
    # A port is nearer: the carrier takes the place of a large pad further out than it.
    assert told(SMALL, LARGE, MINE) == [small, carrier] and told(SMALL, None, MINE) == [small, carrier]
    assert told(SMALL, replace(LARGE, distance_ly=12.0), MINE) == [small, ("Abraham Lincoln", 12.0, "L")]
    assert told(replace(LARGE, distance_ly=5.0), None, MINE) == [("Abraham Lincoln", 5.0, "L"), None]
    # Without one it is as it was.
    assert told(SMALL, LARGE) == [small, large] and told() == [None, None]


@pytest.mark.parametrize(("leaves", "seen_at", "words"), [
    (11.5, NOON, " (leaves in 12 min)"), (0, None, " (not seen there yet)"), (-30, None, " (not seen there yet)")])
def test_edmc_is_told_when_the_carrier_is_about_to_leave(leaves, seen_at, words):
    mine = replace(MINE, seen_at=seen_at, jump=own_carrier.Jump(8, "There", NOON + minutes(leaves)))
    assert told(mine=mine)[0][0] == f"your carrier AAA-000{words}"


def test_the_page_is_told_all_it_needs():
    seen = targets.LastSeen(5, "Far Out", NOON, "plugin")
    mine = replace(MINE, jump=own_carrier.Jump(8, "There", NOON), place=(0.0, 0.0, 0.0))
    found = to_sell.with_carriers(to_sell.Nearest(to_sell.Places(LARGE)), own_carrier.OwnCarriers(mine))
    answer = route.where_to_sell_answer(seen, found).model_dump(mode="json")
    assert answer["samples"]["carrier"] == {
        "carrier_id": "3700000007", "callsign": "AAA-000", "journal_fid": "F1000001",
        "system": {"id64": "10477373803", "name": "Sol"}, "place": {"x": 0.0, "y": 0.0, "z": 0.0}, "distance_ly": 14.4, "seen_at": "2026-12-26T12:00:00Z",
        "sold_at": "2026-12-26T12:00:00Z",
        "jump": {"system": {"id64": "8", "name": "There"}, "leaves_at": "2026-12-26T12:00:00Z"}}
    assert answer["samples"]["nearest"]["name"] == "Abraham Lincoln" and answer["scans"]["carrier"] is None


def test_the_faction_of_a_station_does_not_take_the_carrier_away():
    assert to_sell.with_who_runs_them(to_sell.Places(LARGE, carrier=MINE), []).carrier == MINE
