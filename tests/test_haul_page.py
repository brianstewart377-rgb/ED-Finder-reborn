"""The Haul page's data (``GET /api/v1/haul``, routers/haul.py and
edfinder_api/haul/builds.py). "Haul — design", step 4.

What must hold: a member sees only their own builds, each from their newest
reading of the site, newest first, with the system's name; what is left of a
good is the game's needed minus delivered, never a sum of deliveries; a build
the game marks complete drops off; the carrier and the hold are taken off
what is still to buy, once in "all builds together", and their columns stay
empty until they are known; trips are the tonnes left at the hold size of the
ship flown now; and the address answers 401 without a sign-in and 503 until
migration 034 is applied.

The lists are real: EDDI's published depot samples, sent through the
plugin's address as the plugin would, one of them on the real construction
site among the twelve real Spansh records (tests/test_plugin_events.py). The
hold size is from a real Loadout line. The carrier's and the hold's figures
are written straight into their tables, as step 7 will; their tonnes are the
real depot's own amounts. Names are never printed: they are compared in
helpers that give back true or false.
"""
from __future__ import annotations

import asyncio
import copy
import json
import math
import os
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI

os.environ.setdefault("CORS_ORIGINS", "https://haul-page-test.invalid")

from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.haul import builds, keys, readings  # noqa: E402
from edfinder_api.routers import haul as haul_route  # noqa: E402
from edfinder_api.routers import plugin_events as events_route  # noqa: E402
from spansh_delta import commodities  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402
from tests.test_plugin_events import (  # noqa: E402,F401
    ADDRESS, MIGRATION_040, MINE, MY_FID, SECOND_FID, THEIR_FID, THEIRS, depot_lists, docked_at, events_database,
    link_another_commander, loadouts, on_the_site, the_site, two_commanders)

HAUL = "/api/v1/haul"
ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def database(events_database, monkeypatch):
    """No readings, ship, carrier or keys yet; the commodity list filled as
    the nightly work fills it; "who is asking" read from a header."""
    for table in ("v3_private.haul_site_reading", "v3_private.haul_ship", "v3_private.haul_commander_ship",
                  "v3_private.haul_carrier_stock", "v3_private.haul_carrier", "v3_identity.plugin_key"):
        events_database.execute("DELETE FROM %s" % table)
    commodities.keep(events_database)
    limiter.reset()

    async def who_is_asking(request):
        account = {"mine": MINE, "theirs": THEIRS}.get(request.headers.get("X-Test-Account", ""))
        if account is None:
            return None
        return AuthenticatedUser(account_id=account, commander_name=None, is_owner=False,
                                 recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    monkeypatch.setattr(haul_route, "get_request_user", who_is_asking)
    return events_database


def session(connection, scenario):
    """Run ``scenario(client, key)`` against the plugin's address and the Haul
    page's, with a live plugin key of MINE's."""
    async def run():
        pool = await the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(events_route.router)
        app.include_router(haul_route.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with pool.acquire() as conn, conn.transaction():
                _, key = await keys.make_key(conn, MINE, "gaming PC")
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                         base_url="http://haul.test") as client:
                return await scenario(client, key)
        finally:
            await pool.close()
    return asyncio.run(run())


async def send(client, key, events, docked=None):
    body = {"fid": MY_FID, "plugin_version": "0.1.0", "events": events}
    if docked is not None:
        body["docked"] = docked
    answer = await client.post(ADDRESS, json=body, headers={"Authorization": "Bearer %s" % key})
    assert answer.status_code == 200
    return answer.json()


async def haul(client, who="mine"):
    return await client.get(HAUL, headers={"X-Test-Account": who})


def left_of(depot: dict) -> dict[str, int]:
    """What is left of each good by the game's own figures."""
    return {good["Name"][1:-len("_name;")].lower(): good["RequiredAmount"] - good["ProvidedAmount"]
            for good in depot["ResourcesRequired"]
            if good["RequiredAmount"] > good["ProvidedAmount"]}


def names_of(depot: dict) -> dict[str, str]:
    return {good["Name"][1:-len("_name;")].lower(): good["Name_Localised"] for good in depot["ResourcesRequired"]}


def is_the_site(build: dict, site: dict) -> bool:
    """Whether the build is the real site, named as the page shows it.
    Compared here, and the answer kept in a variable before the assert, so
    that a failing test never prints a name (pytest shows a helper's
    arguments)."""
    return (build["site_name"] == builds.shown_site(site["name"], None)[0]
            and build["system_name"] == site["system_name"]
            and build["system_id64"] == str(site["system_id64"]) and build["market_id"] == site["id"])


def two_builds(database):
    """The real site, docked at and read at 10:00; and EDDI's other depot,
    read at 11:00 with no docking seen; and a Loadout of 257 t."""
    site = the_site()
    first, second = depot_lists()
    _, newer_loadout = loadouts()

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z")])
        other = copy.deepcopy(second)
        other["timestamp"] = "2025-04-11T11:00:00Z"
        await send(client, key, [other, newer_loadout])
        return (await haul(client)).json()
    return site, first, second, session(database, scenario)


# -- the page's answer --------------------------------------------------------------


def test_each_build_shows_what_the_game_says_is_left_newest_first(database):
    site, first, second, answer = two_builds(database)
    assert answer["hold_size_t"] == 257 and answer["carrier_at"] is None and answer["hold_at"] is None
    older, newer = answer["builds"][1], answer["builds"][0]
    # Newest reading first: EDDI's other depot, with no docking seen, so unnamed.
    assert newer["market_id"] == second["MarketID"] and newer["site_name"] is None
    found = is_the_site(older, site)
    assert found
    for build, depot in ((older, first), (newer, second)):
        assert build["progress"] == pytest.approx(depot["ConstructionProgress"], abs=1e-6)
        left = left_of(depot)
        assert {good["symbol"]: good["left"] for good in build["needs"]["goods"]} == left
        assert [good["left"] for good in build["needs"]["goods"]] == sorted(left.values(), reverse=True)
        # Names are the game's own, from the commodity list.
        assert all(good["name"] == names_of(depot)[good["symbol"]] for good in build["needs"]["goods"])
        # Nothing known of the carrier or the hold: nothing taken off.
        assert all(good["carrier"] is None and good["hold"] is None and good["to_buy"] == good["left"]
                   for good in build["needs"]["goods"])
        assert build["needs"]["left_t"] == sum(left.values()) == build["needs"]["to_buy_t"]
        assert build["needs"]["trips"] == math.ceil(sum(left.values()) / 257)
        # A good the game says is all delivered is listed apart, by name, and never counted.
        done = sorted(good["Name"][1:-len("_name;")].lower() for good in depot["ResourcesRequired"]
                      if 0 < good["RequiredAmount"] <= good["ProvidedAmount"])
        assert sorted(good["symbol"] for good in build["needs"]["delivered"]) == done
        assert [good["name"] or good["symbol"] for good in build["needs"]["delivered"]] == sorted(
            good["name"] or good["symbol"] for good in build["needs"]["delivered"])


def test_all_builds_together_adds_up_what_each_has_left(database):
    _, first, second, answer = two_builds(database)
    together = answer["together"]
    summed: dict[str, int] = {}
    for depot in (first, second):
        for symbol, left in left_of(depot).items():
            summed[symbol] = summed.get(symbol, 0) + left
    assert {good["symbol"]: good["left"] for good in together["goods"]} == summed
    assert together["left_t"] == sum(summed.values())
    assert together["trips"] == math.ceil(sum(summed.values()) / 257)


def test_together_adds_up_only_the_builds_the_member_counts(database):
    """A member's list keeps sites docked at long ago, and the game says
    nothing when a site is finished unless they were docked there. So the
    member picks the builds that count: every build stays listed, and only
    "together" changes."""
    site, first, second, _ = two_builds(database)

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z")])
        other = copy.deepcopy(second)
        other["timestamp"] = "2025-04-11T11:00:00Z"
        await send(client, key, [other])
        asked = {}
        # The first list was read on the real site, so its build is the site's.
        for name, counted in (("one", str(site["id"])),
                              ("none", ""),
                              ("both", "%d,%d" % (site["id"], second["MarketID"])),
                              # An id that is not one of the member's builds counts for nothing.
                              ("stranger", "%d,1" % site["id"])):
            asked[name] = (await client.get(HAUL, params={"counted": counted},
                                            headers={"X-Test-Account": "mine"})).json()
        asked["all"] = (await haul(client)).json()
        return asked

    asked = session(database, scenario)
    wanted = left_of(first)
    assert {good["symbol"]: good["left"] for good in asked["one"]["together"]["goods"]} == wanted
    assert asked["one"]["together"]["left_t"] == sum(wanted.values())
    # Every build is still listed, with its own needs, whatever is counted.
    for answer in asked.values():
        assert len(answer["builds"]) == 2
    assert asked["one"]["builds"] == asked["all"]["builds"]
    assert asked["none"]["together"]["goods"] == [] and asked["none"]["together"]["left_t"] == 0
    assert asked["stranger"]["together"] == asked["one"]["together"]
    # Counting both is the same as not saying.
    assert asked["both"]["together"] == asked["all"]["together"]


def test_the_answer_says_when_the_members_plugin_last_reached_the_site(database):
    """The newest use of any live key of the member's, so a plugin that has
    gone quiet shows. Nobody else's key counts."""
    site = the_site()
    first, _ = depot_lists()

    async def scenario(client, key):
        before = (await haul(client)).json()["plugin_seen_at"]
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z")])
        mine = (await haul(client)).json()["plugin_seen_at"]
        theirs = (await haul(client, "theirs")).json()["plugin_seen_at"]
        return before, mine, theirs

    before, mine, theirs = session(database, scenario)
    assert theirs is None
    # A key made a moment ago and not yet used has not reported.
    assert before is None
    # The key was used to send; the figure is its newest use.
    assert mine is not None
    used = datetime.fromisoformat(mine)
    assert abs((datetime.now(timezone.utc) - used).total_seconds()) < 120


def test_the_counted_list_must_be_ids_separated_by_commas(database):
    async def scenario(client, key):
        bad = []
        for counted in ("abc", "1,,2", "1;2", "-5", "1, 2"):
            bad.append((await client.get(HAUL, params={"counted": counted},
                                         headers={"X-Test-Account": "mine"})).status_code)
        return bad

    assert session(database, scenario) == [422] * 5


def test_a_counted_list_with_a_number_too_long_to_be_an_id_is_refused_not_an_error_page(database):
    # 5,000 digits used to get past the pattern and break turning it into a number (an error page).
    async def scenario(client, key):
        return [(await client.get(HAUL, params={"counted": counted}, headers={"X-Test-Account": "mine"})).status_code
                for counted in ("9" * 5000, "1," + "9" * 19, "9" * 19)]

    assert session(database, scenario) == [422] * 3


def test_a_build_the_game_marks_complete_drops_off(database):
    site = the_site()
    first, _ = depot_lists()

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z")])
        before = (await haul(client)).json()
        done = on_the_site(first, site, "2025-04-12T10:00:00Z")
        done["ConstructionComplete"] = True
        await send(client, key, [done])
        return before, (await haul(client)).json()

    before, after = session(database, scenario)
    assert len(before["builds"]) == 1 and after["builds"] == []
    # No Loadout was sent, so there is no hold size to count trips by.
    assert after["together"] == {"goods": [], "left_t": 0, "to_buy_t": 0, "trips": None, "delivered": []}


def test_the_carrier_and_the_hold_are_taken_off_once_and_never_below_nothing(database):
    first, second = depot_lists()
    left = left_of(first)
    biggest, *_, smallest = sorted(left, key=lambda symbol: (-left[symbol], symbol))
    carrier_id = first["MarketID"] + 1
    database.execute("INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id) VALUES (%s, %s)",
                     (MINE, carrier_id))
    # On the carrier: half the biggest need, and more than the smallest.
    database.execute(
        "INSERT INTO v3_private.haul_carrier_stock (owner_account_id, carrier_id, symbol, tonnes, source, source_at) "
        "VALUES (%s, %s, %s, %s, 'market', now()), (%s, %s, %s, %s, 'market', now())",
        (MINE, carrier_id, biggest, left[biggest] // 2, MINE, carrier_id, smallest, left[smallest] + 5))
    # In the hold: the smallest need again.
    database.execute(
        "INSERT INTO v3_private.haul_ship (owner_account_id, hold, hold_at) VALUES (%s, %s, now())",
        (MINE, '[{"symbol": "%s", "tonnes": %d}]' % (smallest, left[smallest])))

    site = the_site()

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z"),
                                 on_the_site(second, {**site, "id": second["MarketID"]}, "2025-04-11T11:00:00Z")])
        return (await haul(client)).json()

    answer = session(database, scenario)
    assert answer["carrier_at"] is not None and answer["hold_at"] is not None and answer["hold_size_t"] is None
    build = next(build for build in answer["builds"] if build["market_id"] == site["id"])
    goods = {good["symbol"]: good for good in build["needs"]["goods"]}
    assert (goods[biggest]["carrier"], goods[biggest]["hold"], goods[biggest]["to_buy"]) == (
        left[biggest] // 2, 0, left[biggest] - left[biggest] // 2)
    assert goods[smallest]["to_buy"] == 0
    others = [good for symbol, good in goods.items() if symbol not in (biggest, smallest)]
    assert all(good["carrier"] == 0 and good["hold"] == 0 and good["to_buy"] == good["left"] for good in others)
    # No hold size yet: no trips.
    assert build["needs"]["trips"] is None
    # Together, the carrier and the hold count once, against the summed need.
    together = {good["symbol"]: good for good in answer["together"]["goods"]}
    assert together[biggest]["to_buy"] == max(
        0, together[biggest]["left"] - left[biggest] // 2)
    assert answer["together"]["to_buy_t"] == sum(good["to_buy"] for good in together.values())


def test_what_the_games_cargo_line_says_is_in_the_hold_is_taken_off_what_is_still_to_buy(database):
    """The whole way: the game's Cargo line, sent as the plugin sends it, is
    the hold the page counts. A later line that gives only a count takes the
    hold away again, and the page then says nothing of it."""
    first, _ = depot_lists()
    left = left_of(first)
    biggest = max(left, key=lambda symbol: (left[symbol], symbol))
    site = the_site()
    aboard = {"timestamp": "2025-04-11T10:05:00Z", "event": "Cargo", "Vessel": "Ship", "Count": 100,
              "Inventory": [{"Name": biggest, "Count": 100, "Stolen": 0}]}
    changed = {"timestamp": "2025-04-11T10:20:00Z", "event": "Cargo", "Vessel": "Ship", "Count": 40}

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z"), aboard])
        with_hold = (await haul(client)).json()
        await send(client, key, [changed])
        return with_hold, (await haul(client)).json()

    with_hold, without = session(database, scenario)
    assert with_hold["hold_at"].startswith("2025-04-11T10:05:00")
    goods = {good["symbol"]: good for good in with_hold["builds"][0]["needs"]["goods"]}
    assert (goods[biggest]["hold"], goods[biggest]["to_buy"]) == (100, left[biggest] - 100)
    assert all(good["hold"] == 0 for symbol, good in goods.items() if symbol != biggest)
    assert without["hold_at"] is None
    assert all(good["hold"] is None and good["to_buy"] == good["left"]
               for good in without["builds"][0]["needs"]["goods"])


def test_each_carrier_has_its_own_figures_and_they_add_up_to_the_one_the_page_counts(database):
    """Two carriers: each good says how much of it each holds, a carrier is
    named by its commander once that is known, a carrier with only added-up
    transfers is not listed, and nobody else's carrier shows."""
    first, _ = depot_lists()
    left = left_of(first)
    steel, titanium, *_ = sorted(left, key=lambda symbol: (-left[symbol], symbol))
    one, two, three, theirs = 3700000011, 3700000012, 3700000013, 3700000014
    for number, fid in ((one, "F1000001"), (two, None), (three, None)):
        database.execute(
            "INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id, callsign, journal_fid, "
            "cargo_capacity_t, cargo_capacity_at) VALUES (%s, %s, %s, %s, %s, %s)",
            (MINE, number, "ABC-%03d" % (number % 1000), fid, 25000 if fid else None,
             "2026-12-13T22:00:00Z" if fid else None))
    database.execute(
        "INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id) VALUES (%s, %s)", (THEIRS, theirs))
    rows = [(MINE, one, steel, 300, "frontier"), (MINE, one, titanium, 40, "market"),
            (MINE, two, steel, 200, "frontier"), (MINE, three, steel, 999, "transfers"),
            (THEIRS, theirs, steel, 7, "frontier")]
    for who, number, symbol, tonnes, source in rows:
        database.execute(
            "INSERT INTO v3_private.haul_carrier_stock (owner_account_id, carrier_id, symbol, tonnes, source, "
            "source_at) VALUES (%s, %s, %s, %s, %s, now())", (who, number, symbol, tonnes, source))
    # F1000001 is a verified commander of MINE's.
    commander = uuid.uuid4()
    database.execute("INSERT INTO v3_identity.commander (commander_id, commander_name) VALUES (%s, 'Test Commander One')",
                     (commander,))
    database.execute(
        "INSERT INTO v3_identity.commander_external_identity (commander_external_identity_id, commander_id, "
        "provider, issuer, subject, verified_at) VALUES (%s, %s, 'frontier', 'https://auth.frontierstore.net', "
        "'F1000001', now())", (uuid.uuid4(), commander))
    database.execute(
        "INSERT INTO v3_identity.account_commander_access (account_id, commander_id, access_role, granted_at) "
        "VALUES (%s, %s, 'OWNER', now())", (MINE, commander))
    site = the_site()

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z")])
        return (await haul(client)).json(), (await haul(client, "theirs")).json()

    mine, other = session(database, scenario)
    assert [(c["carrier_id"], c["commander_name"], c["counted_t"], c["capacity_t"]) for c in mine["carriers"]] == [
        (str(one), "Test Commander One", 340, 25000), (str(two), None, 200, None)]
    assert mine["carriers"][1]["callsign"] == "ABC-012"
    for table in (mine["together"], mine["builds"][0]["needs"]):
        goods = {good["symbol"]: good for good in table["goods"]}
        assert goods[steel]["by_carrier"] == {str(one): 300, str(two): 200}
        assert goods[titanium]["by_carrier"] == {str(one): 40, str(two): 0}
        # The two carriers' figures add up to the one the page counts, good by good.
        assert all(sum(good["by_carrier"].values()) == good["carrier"] for good in goods.values())
    # The other member sees only their own carrier, and none of MINE's.
    assert [c["carrier_id"] for c in other["carriers"]] == [str(theirs)]


def test_the_answer_lists_each_commanders_own_hold_size_by_name_and_signing_in_again_does_not_move_it(
        two_commanders):
    """Each commander of the member that has a hold size of their own is listed with their name, in the
    order of the names; a commander no longer linked, and another member's commander, are not. The order
    stays when a commander signs in with Frontier again, which dates their link afresh."""
    database = two_commanders
    rows = [(MINE, SECOND_FID, 784, "2026-06-06T10:00:00Z"), (MINE, MY_FID, 257, "2026-06-04T18:54:51Z"),
            (MINE, "F1000099", 120, "2026-06-05T10:00:00Z"), (THEIRS, THEIR_FID, 400, "2026-06-05T10:00:00Z")]
    for row in rows:
        database.execute(
            "INSERT INTO v3_private.haul_commander_ship (owner_account_id, journal_fid, hold_size_t, hold_size_at) "
            "VALUES (%s, %s, %s, %s)", row)
    database.execute(
        "INSERT INTO v3_private.haul_ship (owner_account_id, hold_size_t, hold_size_at) VALUES (%s, 784, now())",
        (MINE,))

    async def scenario(client, key):
        return (await haul(client)).json(), (await haul(client, "theirs")).json()

    def named(answer):
        return [(c["commander_name"], c["hold_size_t"], datetime.fromisoformat(c["hold_size_at"]))
                for c in answer["commanders"]]

    mine, other = session(database, scenario)
    # "Test Commander Two" comes before "Verified commander F1000011": neither the order they were
    # linked in (the other way round) nor the order of their numbers (the other way round).
    assert named(mine) == [
        ("Test Commander Two", 784, datetime(2026, 6, 6, 10, 0, tzinfo=timezone.utc)),
        ("Verified commander F1000011", 257, datetime(2026, 6, 4, 18, 54, 51, tzinfo=timezone.utc))]
    # The account's own figure is what it was: the page's old wording still has it.
    assert mine["hold_size_t"] == 784
    assert [c["hold_size_t"] for c in other["commanders"]] == [400]

    # The first commander signs in with Frontier again: their link is dated afresh, the order stays.
    asyncio.run(link_another_commander(database, MY_FID, None))
    again, _ = session(database, scenario)
    assert named(again) == named(mine)


def test_a_commanders_row_under_another_account_is_never_shown_for_the_same_commander(two_commanders):
    """A commander moved from one member to another leaves their row under the first. The second
    member's page shows only the rows under their own account, whatever the FID."""
    database = two_commanders
    rows = [(MINE, MY_FID, 257, "2026-06-04T18:54:51Z"), (MINE, SECOND_FID, 400, "2026-06-05T10:00:00Z"),
            (THEIRS, MY_FID, 784, "2026-06-06T10:00:00Z")]
    for row in rows:
        database.execute(
            "INSERT INTO v3_private.haul_commander_ship (owner_account_id, journal_fid, hold_size_t, hold_size_at) "
            "VALUES (%s, %s, %s, %s)", row)

    async def scenario(client, key):
        return (await haul(client)).json()

    assert sorted(c["hold_size_t"] for c in session(database, scenario)["commanders"]) == [257, 400]


def test_the_answer_has_no_commanders_until_one_has_a_hold_size_of_their_own(database):
    database.execute(
        "INSERT INTO v3_private.haul_ship (owner_account_id, hold_size_t, hold_size_at) VALUES (%s, 257, now())",
        (MINE,))

    async def scenario(client, key):
        return (await haul(client)).json()

    answer = session(database, scenario)
    assert answer["commanders"] == [] and answer["hold_size_t"] == 257


def test_a_build_from_before_migration_040_still_answers_and_has_no_commanders(database, monkeypatch):
    database.execute("DROP TABLE v3_private.haul_commander_ship")
    monkeypatch.setattr(readings, "_COMMANDER_SHIP", False)
    database.execute(
        "INSERT INTO v3_private.haul_ship (owner_account_id, hold_size_t, hold_size_at) VALUES (%s, 257, now())",
        (MINE,))
    try:
        async def scenario(client, key):
            answer = await haul(client)
            return answer.status_code, answer.json()

        status, body = session(database, scenario)
    finally:
        database.execute(MIGRATION_040.read_text(encoding="utf-8"))
    assert status == 200 and body["commanders"] == [] and body["hold_size_t"] == 257


def test_a_good_with_only_added_up_transfers_is_left_out_unless_the_games_list_was_read_for_its_carrier(database):
    """A typed figure starts its own good and no other, so on a carrier the member only typed
    for, a good whose figure is just added-up transfers (a sum that wanders) is not counted.
    The game's list gives every good a starting figure, so on a carrier it was read for the
    transfers that come after it count."""
    first, _ = depot_lists()
    left = left_of(first)
    steel, titanium, *_ = sorted(left, key=lambda symbol: (-left[symbol], symbol))
    typed_only, listed = 3700000021, 3700000022
    for number in (typed_only, listed):
        database.execute(
            "INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id, callsign) VALUES (%s, %s, %s)",
            (MINE, number, "ABC-%03d" % (number % 1000)))
    rows = [(typed_only, steel, 1200, "typed"), (typed_only, titanium, 500, "transfers"),
            (listed, steel, 300, "frontier"), (listed, titanium, 40, "transfers")]
    for number, symbol, tonnes, source in rows:
        database.execute(
            "INSERT INTO v3_private.haul_carrier_stock (owner_account_id, carrier_id, symbol, tonnes, source, "
            "source_at) VALUES (%s, %s, %s, %s, %s, now())", (MINE, number, symbol, tonnes, source))
    site = the_site()

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z")])
        return (await haul(client)).json()

    answer = session(database, scenario)
    # Titanium's 500 t on the typed carrier is not counted; the listed carrier's 40 t is.
    assert [(c["carrier_id"], c["counted_t"]) for c in answer["carriers"]] == [
        (str(typed_only), 1200), (str(listed), 340)]
    for table in (answer["together"], answer["builds"][0]["needs"]):
        goods = {good["symbol"]: good for good in table["goods"]}
        assert goods[steel]["by_carrier"] == {str(typed_only): 1200, str(listed): 300}
        assert goods[titanium]["by_carrier"] == {str(typed_only): 0, str(listed): 40}
        assert goods[titanium]["carrier"] == 40
    assert answer["carrier_counted_t"] == 1540


def test_a_carrier_its_own_status_line_says_is_empty_is_listed_as_holding_nothing(database):
    """A carrier with no figure kept for any good was not listed at all, so
    nothing could be planned for a new or emptied-out one. Its own status line
    saying it holds no cargo is enough to list it, with nothing aboard."""
    first, _ = depot_lists()
    site = the_site()
    empty, unseen, loaded, transfers_only, theirs = 3700000021, 3700000022, 3700000023, 3700000024, 3700000025
    seen = "2026-12-13T22:00:00Z"
    for who, number, total in ((MINE, empty, 0), (MINE, unseen, None), (MINE, loaded, 500),
                               (MINE, transfers_only, 0), (THEIRS, theirs, 0)):
        database.execute(
            "INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id, callsign, total_cargo_t, "
            "total_seen_at, cargo_capacity_t, cargo_capacity_at) VALUES (%s, %s, %s, %s, %s, 1200, %s)",
            (who, number, "ABC-%03d" % (number % 1000), total, None if total is None else seen, seen))
    left = left_of(first)
    steel = max(left, key=lambda symbol: (left[symbol], symbol))
    database.execute(
        "INSERT INTO v3_private.haul_carrier_stock (owner_account_id, carrier_id, symbol, tonnes, source, "
        "source_at) VALUES (%s, %s, %s, 999, 'transfers', now())", (MINE, transfers_only, steel))

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z")])
        return (await haul(client)).json()

    answer = session(database, scenario)
    # Only the one the game says is empty: not one never seen, one with cargo
    # nobody has listed, one with added-up transfers alone, or another member's.
    assert [(c["carrier_id"], c["callsign"], c["counted_t"], c["capacity_t"]) for c in answer["carriers"]] == [
        (str(empty), "ABC-021", 0, 1200)]
    assert answer["carrier_counted_t"] == 0 and answer["carrier_at"].startswith("2026-12-13T22:00:00")
    for table in (answer["together"], answer["builds"][0]["needs"]):
        assert table["goods"] and table["to_buy_t"] == table["left_t"]
        for good in table["goods"]:
            assert (good["carrier"], good["by_carrier"], good["to_buy"]) == (0, {str(empty): 0}, good["left"])

    # Beside a carrier that has figures, it is listed too and changes no figure.
    database.execute(
        "INSERT INTO v3_private.haul_carrier_stock (owner_account_id, carrier_id, symbol, tonnes, source, "
        "source_at) VALUES (%s, %s, %s, 7, 'frontier', '2026-12-14T09:00:00Z')", (MINE, loaded, steel))
    answer = session(database, scenario)
    assert [(c["carrier_id"], c["counted_t"]) for c in answer["carriers"]] == [(str(empty), 0), (str(loaded), 7)]
    assert answer["carrier_counted_t"] == 7 and answer["carrier_at"].startswith("2026-12-14T09:00:00")
    goods = {good["symbol"]: good for good in answer["together"]["goods"]}
    assert goods[steel]["carrier"] == 7 and goods[steel]["by_carrier"] == {str(empty): 0, str(loaded): 7}


def test_a_squadrons_carrier_with_nothing_aboard_is_not_listed_as_a_carrier_of_the_members(database):
    """A squadron's carrier writes the same status line as a member's own
    (tests/fixtures/haul/squadron-carrier-status.jsonl is the game's), and one
    that says it holds no cargo was listed as an empty carrier of the
    commander's: a second column under their name, with no call sign and
    nothing in it. Its call sign is not a fleet carrier's, and that keeps it
    out. The member's own empty carrier, from the same kind of line, stays."""
    first, _ = depot_lists()
    site = the_site()
    squadron = json.loads((ROOT / "tests" / "fixtures" / "haul" / "squadron-carrier-status.jsonl")
                          .read_text(encoding="utf-8"))
    assert (squadron["CarrierType"], squadron["SpaceUsage"]["Cargo"]) == ("SquadronCarrier", 0)
    own = dict(squadron, CarrierID=3700000021, CarrierType="FleetCarrier", Callsign="ABC-021",
               SpaceUsage=dict(squadron["SpaceUsage"], TotalCapacity=25000, FreeSpace=1200))

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z"), squadron])
        alone = (await haul(client)).json()
        await send(client, key, [own])
        return alone, (await haul(client)).json()

    alone, beside = session(database, scenario)
    # The line was taken in (its total is the game's), and nothing is listed for it.
    assert database.execute(
        "SELECT callsign, total_cargo_t FROM v3_private.haul_carrier WHERE carrier_id = %s",
        (squadron["CarrierID"],)).fetchall() == [(None, 0)]
    assert alone["carriers"] == [] and alone["carrier_counted_t"] is None and alone["carrier_at"] is None
    for good in alone["together"]["goods"]:
        assert good["carrier"] is None and good["by_carrier"] in (None, {})
    assert [(c["carrier_id"], c["callsign"], c["counted_t"]) for c in beside["carriers"]] == [
        ("3700000021", "ABC-021", 0)]


def test_the_carriers_own_total_is_given_beside_what_the_journal_accounts_for(database):
    """The journal never lists a carrier's cargo good by good, only its total
    and each transfer, so the page can say how much of the total the added-up
    figures cover."""
    async def mine(client, key):
        return (await haul(client)).json()

    async def theirs(client, key):
        return (await haul(client, "theirs")).json()

    # No carrier known: neither figure.
    answer = session(database, mine)
    assert (answer["carrier_total_t"], answer["carrier_total_at"], answer["carrier_counted_t"]) == (
        None, None, None)

    carrier_id = 3700000007
    database.execute(
        "INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id, total_cargo_t, total_seen_at) "
        "VALUES (%s, %s, 18777, '2026-11-08T10:02:43Z')", (MINE, carrier_id))
    # A status line has been seen, but no transfers: the total alone.
    answer = session(database, mine)
    assert (answer["carrier_total_t"], answer["carrier_counted_t"]) == (18777, None)
    assert answer["carrier_total_at"].startswith("2026-11-08T10:02:43")

    database.execute(
        "INSERT INTO v3_private.haul_carrier_stock (owner_account_id, carrier_id, symbol, tonnes, source, source_at) "
        "VALUES (%s, %s, 'steel', 1000, 'transfers', now()), (%s, %s, 'titanium', 803, 'transfers', now())",
        (MINE, carrier_id, MINE, carrier_id))
    # Figures that are only added-up transfers have no starting figure, and a sum like that wanders
    # (a line the journal never showed moves a good for good): they are not counted, nor taken off.
    answer = session(database, mine)
    assert (answer["carrier_total_t"], answer["carrier_counted_t"], answer["carrier_at"]) == (18777, None, None)
    assert all(good["carrier"] is None
               for build in answer["builds"] for good in build["needs"]["goods"])
    # Once the game's own list (or the member's typed figure) is the start, they count.
    database.execute("UPDATE v3_private.haul_carrier_stock SET source = 'frontier' WHERE symbol = 'steel'")
    answer = session(database, mine)
    assert (answer["carrier_total_t"], answer["carrier_counted_t"]) == (18777, 1803)
    # Nobody else's carrier shows up here.
    assert session(database, theirs)["carrier_total_t"] is None


def test_what_the_member_types_for_their_carrier_is_kept_and_taken_off_what_is_to_buy(database):
    """The member types what the carrier's cargo screen shows. It needs the
    carrier to have been seen, every write needs the site's own origin and a
    sign-in, and it changes nothing of anyone else's."""
    site = the_site()
    first, _ = depot_lists()
    origin = os.environ["CORS_ORIGINS"].split(",")[0].strip()
    wanted = left_of(first)
    goods = sorted(wanted, key=lambda symbol: -wanted[symbol])[:2]
    # Something to type that the depot is not asking for, and the symbol of a good it is.
    put = {"goods": [{"symbol": goods[0], "tonnes": 1200}, {"symbol": goods[1], "tonnes": 0}]}
    address = HAUL + "/carrier/stock"
    mine = {"X-Test-Account": "mine", "Origin": origin}

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z")])
        refused = {
            "nobody": await client.put(address, json=put, headers={"Origin": origin}),
            "elsewhere": await client.put(address, json=put, headers={
                "X-Test-Account": "mine", "Origin": "https://elsewhere.invalid"}),
            "no origin": await client.put(address, json=put, headers={"X-Test-Account": "mine"}),
            "no carrier yet": await client.put(address, json=put, headers=mine),
        }
        database.execute(
            "INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id, total_cargo_t, total_seen_at) "
            "VALUES (%s, 3700000007, 18777, '2026-11-08T10:02:43Z')", (MINE,))
        wrong = [
            await client.put(address, json={"goods": []}, headers=mine),
            await client.put(address, json={"goods": [{"symbol": goods[0], "tonnes": -1}]}, headers=mine),
            await client.put(address, json={"goods": [{"symbol": goods[0], "tonnes": 25_001}]}, headers=mine),
            await client.put(address, json={"goods": [{"symbol": "Not A Symbol", "tonnes": 1}]}, headers=mine),
            await client.put(address, json={"goods": [{"symbol": goods[0], "tonnes": 1},
                                                      {"symbol": goods[0], "tonnes": 2}]}, headers=mine),
            await client.put(address, json={"goods": [{"symbol": goods[0], "tonnes": 1, "more": 1}]}, headers=mine),
        ]
        before = (await haul(client)).json()
        saved = await client.put(address, json=put, headers=mine)
        after = (await haul(client)).json()
        theirs = (await haul(client, "theirs")).json()
        return refused, wrong, before, saved, after, theirs

    refused, wrong, before, saved, after, theirs = session(database, scenario)
    assert {name: answer.status_code for name, answer in refused.items()} == {
        "nobody": 401, "elsewhere": 403, "no origin": 403, "no carrier yet": 409}
    assert [answer.status_code for answer in wrong] == [422] * 6
    # Nothing was kept by any refused write.
    assert before["carrier_counted_t"] is None
    assert saved.status_code == 200 and saved.json()["saved"] == 2
    good = {one["symbol"]: one for one in after["together"]["goods"]}
    assert good[goods[0]]["carrier"] == 1200 and good[goods[1]]["carrier"] == 0
    assert good[goods[0]]["to_buy"] == max(0, wanted[goods[0]] - 1200)
    assert after["carrier_counted_t"] == 1200
    assert database.execute(
        "SELECT symbol, tonnes, source FROM v3_private.haul_carrier_stock ORDER BY symbol").fetchall() == sorted(
            [(goods[0], 1200, "typed"), (goods[1], 0, "typed")])
    assert theirs["builds"] == [] and theirs["carrier_counted_t"] is None


def test_a_colonisation_ship_is_shown_by_its_own_name_and_kind(database):
    """The game names a system's colonisation ship with a key first and
    reports a wrong StationType; the page shows the name and the right kind.
    The Docked line is real (BGS-Tally's tests)."""
    docked = json.loads((ROOT / "tests" / "fixtures" / "haul" / "bgs-tally-colonisation-ship-docked.jsonl")
                        .read_text(encoding="utf-8"))
    docked["timestamp"] = "2025-04-11T09:59:00Z"
    first, _ = depot_lists()

    async def scenario(client, key):
        await send(client, key, [docked, {**first, "MarketID": docked["MarketID"],
                                          "timestamp": "2025-04-11T10:00:00Z"}])
        return (await haul(client)).json()

    (build,) = session(database, scenario)["builds"]
    assert (build["site_name"], build["site_type"]) == ("Judson Depot", "ColonisationShip")
    # What the game wrote is kept as it wrote it.
    assert database.execute("SELECT site_name, site_type FROM v3_private.haul_site_reading").fetchone() == (
        docked["StationName"], "SurfaceStation")


def test_site_names_are_shown_as_the_game_shows_them():
    assert builds.shown_site("$EXT_PANEL_ColonisationShip; Judson Depot", "SurfaceStation") == (
        "Judson Depot", "ColonisationShip")
    # A construction site's kind is said by the page, so its name is what
    # follows it (a real site's name, from BGS-Tally's tests).
    assert builds.shown_site("Orbital Construction Site: Womack Landing", "SpaceConstructionDepot") == (
        "Womack Landing", "SpaceConstructionDepot")
    # A plain name, as another real station in BGS-Tally's test journal has, is kept.
    assert builds.shown_site("Citroen Arsenal", "SurfaceStation") == ("Citroen Arsenal", "SurfaceStation")
    assert builds.shown_site(None, None) == (None, None)


def test_a_member_sees_only_their_own_builds(database):
    first, _ = depot_lists()
    reading = readings.reading_of(first)
    database.execute(
        "INSERT INTO v3_private.haul_site_reading (owner_account_id, market_id, read_at, progress, complete, "
        "failed, needs) VALUES (%s, %s, now(), %s, false, false, %s)",
        (THEIRS, reading.market_id, reading.progress, json.dumps(reading.needs)))

    async def scenario(client, key):
        return (await haul(client, "mine")).json(), (await haul(client, "theirs")).json()

    mine, theirs = session(database, scenario)
    assert mine["builds"] == [] and [build["market_id"] for build in theirs["builds"]] == [first["MarketID"]]


def test_the_page_needs_a_sign_in_and_migration_034(database):
    async def scenario(client, key):
        return (await client.get(HAUL)).status_code

    assert session(database, scenario) == 401
    database.execute("ALTER TABLE v3_private.haul_ship RENAME TO haul_ship_hidden")
    try:
        async def hidden(client, key):
            return await haul(client)
        answer = session(database, hidden)
        assert (answer.status_code, answer.json()["detail"]) == (503, haul_route.NOT_READY)
    finally:
        database.execute("ALTER TABLE v3_private.haul_ship_hidden RENAME TO haul_ship")


# -- every site, for Plan ---------------------------------------------------------------


async def all_sites(client, who="mine"):
    return await client.get(HAUL + "/sites", headers={"X-Test-Account": who})


def test_plan_is_given_every_site_finished_and_failed_ones_too_newest_first(database):
    site = the_site()
    first, second = depot_lists()

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(first, site, "2025-04-11T10:00:00Z")])
        other = copy.deepcopy(second)
        other["timestamp"] = "2025-04-11T11:00:00Z"
        await send(client, key, [other])
        building = (await all_sites(client)).json()
        done = on_the_site(first, site, "2025-04-12T10:00:00Z")
        done["ConstructionComplete"] = True
        gone = copy.deepcopy(second)
        gone["timestamp"] = "2025-04-13T10:00:00Z"
        gone["ConstructionFailed"] = True
        await send(client, key, [done, gone])
        return building, (await all_sites(client)).json(), (await haul(client)).json()

    building, after, page = session(database, scenario)
    # Both being built: the newest reading first, each with the game's own figures.
    newer, older = building["sites"]
    assert (newer["market_id"], newer["state"], newer["site_name"]) == (second["MarketID"], "building", None)
    found = is_the_site(older, site)
    assert found and older["state"] == "building"
    for answer, depot in ((older, first), (newer, second)):
        assert answer["left_t"] == sum(left_of(depot).values())
        assert answer["progress"] == pytest.approx(depot["ConstructionProgress"], abs=1e-6)
    # Finished and failed sites stay on this list, though the Haul page drops them.
    failed, complete = after["sites"]
    assert (failed["market_id"], failed["state"]) == (second["MarketID"], "failed")
    found = is_the_site(complete, site)
    assert found and complete["state"] == "complete"
    assert page["builds"] == []


def test_plan_is_given_only_the_members_own_sites(database):
    first, _ = depot_lists()
    reading = readings.reading_of(first)
    database.execute(
        "INSERT INTO v3_private.haul_site_reading (owner_account_id, market_id, read_at, progress, complete, "
        "failed, needs) VALUES (%s, %s, now(), %s, false, false, %s)",
        (THEIRS, reading.market_id, reading.progress, json.dumps(reading.needs)))

    async def scenario(client, key):
        return (await all_sites(client, "mine")).json(), (await all_sites(client, "theirs")).json()

    mine, theirs = session(database, scenario)
    assert mine == {"sites": []}
    assert [(found["market_id"], found["state"]) for found in theirs["sites"]] == [(first["MarketID"], "building")]


def test_the_list_of_sites_needs_a_sign_in_and_migration_034(database):
    async def scenario(client, key):
        return (await client.get(HAUL + "/sites")).status_code

    assert session(database, scenario) == 401
    database.execute("ALTER TABLE v3_private.haul_ship RENAME TO haul_ship_hidden")
    try:
        async def hidden(client, key):
            return await all_sites(client)
        answer = session(database, hidden)
        assert (answer.status_code, answer.json()["detail"]) == (503, haul_route.NOT_READY)
    finally:
        database.execute("ALTER TABLE v3_private.haul_ship_hidden RENAME TO haul_ship")


def test_a_failed_build_is_failed_whatever_else_the_game_says():
    assert builds.state_of(False, False) == "building"
    assert builds.state_of(True, False) == "complete"
    assert builds.state_of(False, True) == builds.state_of(True, True) == "failed"


# -- the sums on their own ------------------------------------------------------------


def test_a_good_the_site_has_all_of_is_listed_as_delivered_and_never_counted():
    needs = [
        {"symbol": "steel", "required": 100, "provided": 100},
        {"symbol": "aluminium", "required": 50, "provided": 20},
        {"symbol": "copper", "required": 30, "provided": 45},
        {"symbol": "unused", "required": 0, "provided": 0},
    ]
    made = builds.table(needs, {"steel": "Steel", "copper": "Copper"}, {"aluminium": 10}, {}, 100)
    assert [good.symbol for good in made.goods] == ["aluminium"]
    assert [(good.symbol, good.name, good.required, good.left, good.to_buy) for good in made.delivered] == [
        ("copper", "Copper", 30, 0, 0), ("steel", "Steel", 100, 0, 0)]
    assert all(good.carrier is None and good.hold is None for good in made.delivered)
    assert (made.left_t, made.to_buy_t) == (30, 20)


def test_trips_round_up_and_need_a_hold_size():
    assert builds.trips(0, 257) == 0
    assert builds.trips(257, 257) == 1 and builds.trips(258, 257) == 2
    assert builds.trips(500, None) is None and builds.trips(500, 0) is None


def test_the_page_and_the_site_take_the_same_hold_size_to_be_a_haulers():
    """The page says a commander has no hauler seen yet when their size is under the one the site
    keeps haulers apart by. They are two numbers in two languages, so this keeps them the same."""
    page = (Path(__file__).resolve().parents[1] / "apps" / "web" / "src" / "lib" / "features"
            / "haul" / "haul.ts").read_text(encoding="utf-8")
    found = re.search(r"^export const HAULER_HOLD_T = ([0-9_]+);", page, re.MULTILINE)
    assert found, "apps/web/src/lib/features/haul/haul.ts must export HAULER_HOLD_T"
    assert int(found.group(1).replace("_", "")) == readings.HAULER_HOLD_T


def test_a_good_never_counts_more_delivered_than_needed_when_added_up():
    first, second = depot_lists()
    one, two = readings.reading_of(first).needs, readings.reading_of(second).needs
    over = [dict(need, provided=need["required"] + 100) for need in one]
    together = builds.table(builds.added_up([over, two]), {}, None, None, None)
    assert {good.symbol: good.left for good in together.goods} == left_of(second)
