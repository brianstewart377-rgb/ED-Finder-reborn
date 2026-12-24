"""Which carriers a member has now, and what is on each of them
(``carrier.mine_now`` in edfinder_api/haul/carrier.py), at the Haul page's own
addresses.

What must hold: a carrier a commander had before is not counted once they have
another, in any part of the page; one the member says they no longer have is
not counted either, nothing of it is deleted, and it counts again when they
put it back or when the game says something newer of it; a squadron's carrier
and one of a commander who has left the account are nobody's here; figures
typed go to the carrier they were typed for and to no other member's; and a
carrier with more aboard than Haul knows of has only the room that is left.

The carriers and the figures are made up; the status lines are EDDI's real one,
CHANGED. The last part needs RATINGS_V4_VALIDATION_DATABASE_URL.
"""
from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timedelta, timezone
import os

import pytest

from edfinder_api.haul import builds, carrier
from tests.test_carrier_place import stats
from tests.test_haul_carrier import docked_at_a_carrier, the_games_list, transfer
from tests.test_haul_page import (  # noqa: F401  (database, events_database are fixtures)
    HAUL, database, depot_lists, events_database, haul, left_of, on_the_site, send, session)
from tests.test_plugin_events import MINE, MY_FID, SECOND_FID, THEIRS, docked_at, the_site, two_commanders  # noqa: F401

ORIGIN = os.environ["CORS_ORIGINS"].split(",")[0].strip()
MINE_HEADERS = {"X-Test-Account": "mine", "Origin": ORIGIN}
THEIR_HEADERS = {"X-Test-Account": "theirs", "Origin": ORIGIN}
SOLD, NOW, SECONDS, SQUADRON = 3700000031, 3700000032, 3700000033, 3700000034
NOON = datetime(2026, 12, 20, 12, tzinfo=timezone.utc)


# -- how much is on a carrier in all ---------------------------------------------------------------


def one(**fields) -> carrier.Mine:
    return replace(carrier.Mine(NOW, "ABC-032", MY_FID, 25_000, 15_000, NOON, None), **fields)


@pytest.mark.parametrize("fields, aboard", [
    # 300 t typed, of the 15,000 t the game says are there.
    ({}, 15_000),
    ({"total_t": 200}, 300), ({"total_t": None, "total_at": None}, 300),
    # The game's whole list, taken after the total was seen, is all there is.
    ({"listed_at": NOON + timedelta(hours=1)}, 300),
    ({"listed_at": NOON - timedelta(hours=1)}, 15_000)])
def test_what_is_aboard_is_the_games_total_unless_its_own_list_is_newer(fields, aboard):
    assert builds.aboard(one(**fields), 300) == aboard


# -- in the database -------------------------------------------------------------------------------


@pytest.fixture
def garage(two_commanders):  # noqa: F811
    """The member's site with something to buy, and nothing taken off yet."""
    two_commanders.execute("DELETE FROM v3_private.haul_build_removed")
    return two_commanders


def know(database, number: int, fid: str | None, seen: datetime = NOON, *, callsign: str | None = "", total: int = 0,
         who=MINE, room: int = 25_000, **typed: int) -> None:  # noqa: F811
    database.execute(
        "INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id, callsign, journal_fid, total_cargo_t, "
        "total_seen_at, cargo_capacity_t, cargo_capacity_at) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
        (who, number, "ABC-%03d" % (number % 1000) if callsign == "" else callsign, fid, total, seen, room, seen))
    for symbol, tonnes in typed.items():
        database.execute(
            "INSERT INTO v3_private.haul_carrier_stock (owner_account_id, carrier_id, symbol, tonnes, source, "
            "source_at) VALUES (%s, %s, %s, %s, 'typed', %s)", (who, number, symbol, tonnes, seen))


async def the_build(client, key) -> str:
    """A build to buy for; the good it needs most."""
    site, (first, _) = the_site(), depot_lists()
    await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"), on_the_site(first, site, "2025-04-11T10:00:00Z")])
    left = left_of(first)
    return max(left, key=lambda symbol: (left[symbol], symbol))


async def page(client, who="mine") -> dict:
    return (await haul(client, who)).json()


def told(answer: dict, good: str) -> tuple:
    """The carriers counted, the good aboard, all aboard and in all, and the carriers the member has."""
    found = next(one for one in answer["together"]["goods"] if one["symbol"] == good)
    assert found["to_buy"] == max(0, found["left"] - (found["carrier"] or 0))
    assert set(found["by_carrier"]) == {one["carrier_id"] for one in answer["carriers"]}
    return ([int(one["carrier_id"]) for one in answer["carriers"]], found["carrier"],
            answer["carrier_counted_t"], answer["carrier_total_t"], [int(one["carrier_id"]) for one in answer["my_carriers"]])


async def where(client) -> list[int]:
    found = (await client.get(HAUL + "/carriers", headers=MINE_HEADERS)).json()["carriers"]
    return sorted(int(one["carrier_id"]) for one in found)


@pytest.mark.db
def test_a_carrier_whose_list_was_empty_counts_all_the_while_it_is_loaded(garage):
    async def scenario(client, key):
        good = await the_build(client, key)
        know(garage, NOW, MY_FID, callsign="AAA-000")
        await send(client, key, [the_games_list("2026-12-20T18:00:00Z", {})])
        found = [told(await page(client), good)]
        await send(client, key, [docked_at_a_carrier(NOW, "2026-12-20T18:05:00Z"),
                                 transfer("2026-12-20T18:06:00Z", good, 700)])
        answer = await page(client)
        (mine,) = answer["carriers"]
        return [*found, told(answer, good)], mine["goods"] == {good: 700}, mine["aboard_t"]
    found, only_that, aboard = session(garage, scenario)
    assert found == [([NOW], 0, 0, 0, [NOW]), ([NOW], 700, 700, 0, [NOW])]
    assert only_that and aboard == 700


@pytest.mark.db
def test_only_the_carrier_each_commander_has_now_counts_and_never_a_squadrons(garage):
    good = max(left_of(depot_lists()[0]).items(), key=lambda item: (item[1], item[0]))[0]
    know(garage, SOLD, MY_FID, NOON - timedelta(days=30), total=900, **{good: 900})
    know(garage, NOW, MY_FID, total=40, **{good: 40})
    know(garage, SECONDS, SECOND_FID, NOON - timedelta(days=60), total=7, **{good: 7})
    know(garage, SQUADRON, MY_FID, NOON + timedelta(days=1), callsign=None, total=20_000, **{good: 500})

    async def scenario(client, key):
        assert await the_build(client, key) == good
        return await page(client), await where(client)

    answer, places = session(garage, scenario)
    assert told(answer, good) == ([NOW, SECONDS], 47, 47, 47, [NOW, SECONDS])
    # The two parts of the page agree.
    assert places == [NOW, SECONDS]
    # What each holds in all is its own, and as old as its own status line: they fly on two PCs.
    assert [(int(one["carrier_id"]), one["total_t"], datetime.fromisoformat(one["total_at"]))
            for one in answer["my_carriers"]] == [(NOW, 40, NOON), (SECONDS, 7, NOON - timedelta(days=60))]


@pytest.mark.db
def test_a_carrier_of_a_commander_who_has_left_the_account_is_not_counted(garage):
    good = max(left_of(depot_lists()[0]).items(), key=lambda item: (item[1], item[0]))[0]
    know(garage, NOW, MY_FID, total=40, **{good: 40})
    know(garage, SECONDS, "F1000099", total=7, **{good: 7})

    async def scenario(client, key):
        await the_build(client, key)
        return await page(client)

    assert told(session(garage, scenario), good) == ([NOW], 40, 40, 40, [NOW])


@pytest.mark.db
def test_a_carrier_the_member_no_longer_has_stops_counting_and_can_be_put_back(garage):
    good = max(left_of(depot_lists()[0]).items(), key=lambda item: (item[1], item[0]))[0]
    # The one before it does not come back in its place.
    know(garage, SOLD, MY_FID, NOON - timedelta(days=30), total=900, **{good: 900})
    know(garage, NOW, MY_FID, total=40, **{good: 40})
    know(garage, SECONDS, SECOND_FID, total=7, **{good: 7})
    address = "%s/carriers/%d" % (HAUL, NOW)

    async def scenario(client, key):
        await the_build(client, key)

        async def say(mine: bool, headers=MINE_HEADERS, address=address) -> int:
            return (await client.put(address, json={"mine": mine}, headers=headers)).status_code
        refused = [await say(False, {"Origin": ORIGIN}), await say(False, {"X-Test-Account": "mine"}),
                   await say(False, THEIR_HEADERS), await say(False, address=HAUL + "/carriers/1"),
                   await say(True, THEIR_HEADERS)]
        before = await page(client)
        done = [await say(False), await say(False)]
        gone, places = await page(client), await where(client)
        # The same status line again, with the past journals, is no news.
        await send(client, key, [stats("2026-12-20T12:00:00Z", NOW, Callsign="ABC-032")])
        still = await page(client)
        done.append(await say(True))
        back = await page(client)
        done.append(await say(False))
        # Carrier Management opened on it after that: it is theirs.
        later = (datetime.now(timezone.utc) + timedelta(minutes=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        await send(client, key, [stats(later, NOW, Callsign="ABC-032")])
        return refused, before, done, gone, places, still, back, await page(client)

    refused, before, done, gone, places, still, back, heard = session(garage, scenario)
    assert refused == [401, 403, 404, 404, 404] and done == [200] * 4
    assert told(before, good) == ([NOW, SECONDS], 47, 47, 47, [NOW, SECONDS]) == told(back, good)
    assert told(gone, good) == ([SECONDS], 7, 7, 7, [SECONDS]) == told(still, good) and places == [SECONDS]
    assert told(heard, good)[0] == [NOW, SECONDS] and told(heard, good)[1] == 47
    # Nothing of it was deleted.
    assert garage.execute("SELECT count(*) FROM v3_private.haul_carrier_stock WHERE carrier_id = %s", (NOW,)).fetchone() == (1,)


@pytest.mark.db
def test_typed_figures_go_to_the_carrier_they_are_typed_for(garage):
    good = max(left_of(depot_lists()[0]).items(), key=lambda item: (item[1], item[0]))[0]
    # The second commander opened Carrier Management last.
    know(garage, NOW, MY_FID, NOON - timedelta(days=1), total=5, **{good: 5})
    know(garage, SECONDS, SECOND_FID, NOON, total=7, **{good: 7})
    know(garage, SQUADRON, MY_FID, NOON + timedelta(days=1), callsign=None, total=20_000)
    know(garage, 3700000035, None, who=THEIRS)
    address = HAUL + "/carrier/stock"

    def typed(tonnes: int, **whose) -> dict:
        return {"goods": [{"symbol": good, "tonnes": tonnes}], **whose}

    async def scenario(client, key):
        await the_build(client, key)
        answers = [await client.put(address, json=body, headers=MINE_HEADERS) for body in (
            typed(12, carrier_id=str(NOW)), typed(99, carrier_id="3700000035"), typed(99, carrier_id=str(SQUADRON)),
            typed(99, carrier_id="nought"),
            # A page from before the carrier was asked for: with two, nobody can say which.
            typed(99))]
        both = await page(client)
        garage.execute("DELETE FROM v3_private.haul_carrier WHERE carrier_id = %s", (SECONDS,))
        answers.append(await client.put(address, json=typed(30), headers=MINE_HEADERS))
        return [one.status_code for one in answers], both, await page(client)

    statuses, both, alone = session(garage, scenario)
    assert statuses == [200, 404, 404, 422, 409, 200]
    found = next(one for one in both["together"]["goods"] if one["symbol"] == good)
    assert found["by_carrier"] == {str(NOW): 12, str(SECONDS): 7}
    assert told(alone, good)[:2] == ([NOW], 30)


@pytest.mark.db
def test_the_room_left_is_what_the_games_total_leaves(garage):
    good = max(left_of(depot_lists()[0]).items(), key=lambda item: (item[1], item[0]))[0]
    know(garage, NOW, MY_FID, total=15_000, **{good: 300})

    async def scenario(client, key):
        await the_build(client, key)
        return await page(client)

    answer = session(garage, scenario)
    (found,) = answer["carriers"]
    assert (found["counted_t"], found["aboard_t"], found["capacity_t"]) == (300, 15_000, 25_000)
    # What each of the member's carriers holds in all, for counting loads.
    assert [(int(one["carrier_id"]), one["capacity_t"]) for one in answer["my_carriers"]] == [(NOW, 25_000)]
