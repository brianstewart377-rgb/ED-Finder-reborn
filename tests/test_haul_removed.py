"""Removing a build from a member's Haul list (edfinder_api/haul/removed.py,
migration 041), at the page's own addresses.

The game writes nothing when a construction site is demolished, so a site put
down by mistake stays in the list at its last reading. The member removes it.

What must hold: a removed build is out of the list, the sum, the sites and
Where to buy; "send past journals" (the same readings again) does not bring it
back; a list the game writes after the removal does; removing needs a sign-in
and the site's own origin, and touches only the member's own builds; nothing
is deleted; and a build from before migration 041 still answers.

The table's own checks are with the other Haul tables', in
tests/test_haul_tables.py.

Needs RATINGS_V4_VALIDATION_DATABASE_URL. CI sets EDF_DB_TESTS_REQUIRED=1 so
it cannot be skipped there.
"""
from __future__ import annotations

import copy
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from edfinder_api.haul import removed
from tests.test_haul_page import (  # noqa: F401  (database, events_database are fixtures)
    HAUL, database, events_database, haul, on_the_site, send, session)
from tests.test_plugin_events import MINE, depot_lists, docked_at, the_site

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "sql" / "v3" / "migrations" / "041_v3_haul_build_removed.sql"
ORIGIN = os.environ.get("CORS_ORIGINS", "http://localhost:5173").split(",")[0].strip()
MINE_HEADERS = {"X-Test-Account": "mine", "Origin": ORIGIN}
OTHER_MARKET = 3999000001


@pytest.fixture
def builds_database(database):
    database.execute("DELETE FROM v3_private.haul_build_removed")
    return database


def two_sites():
    """The real site, docked at and read at 10:00, and the game's other real
    list, read at 11:00 at another market."""
    site = the_site()
    first, second = depot_lists()
    other = copy.deepcopy(second)
    other["MarketID"], other["timestamp"] = OTHER_MARKET, "2025-04-11T11:00:00Z"
    lines = [docked_at(site, "2025-04-11T09:59:00Z"), on_the_site(first, site, "2025-04-11T10:00:00Z"), other]
    return site, first, lines


def listed(answer: dict) -> list[int]:
    return sorted(build["market_id"] for build in answer["builds"])


def test_a_removed_build_leaves_the_list_and_the_sum_and_stays_out_when_past_journals_are_sent_again(
        builds_database):
    site, first, lines = two_sites()
    address = "%s/builds/%d" % (HAUL, site["id"])

    async def scenario(client, key):
        await send(client, key, lines)
        before = (await haul(client)).json()
        gone = await client.delete(address, headers=MINE_HEADERS)
        after = (await haul(client)).json()
        sites = (await client.get(HAUL + "/sites", headers={"X-Test-Account": "mine"})).json()
        where = await client.get(address + "/sellers", headers={"X-Test-Account": "mine"})
        # "Send past journals": every line again.
        await send(client, key, lines)
        resent = (await haul(client)).json()
        # Pressing it twice is no mistake: it is removed as of the later press.
        again = await client.delete(address, headers=MINE_HEADERS)
        return before, gone, after, sites, where, resent, again

    before, gone, after, sites, where, resent, again = session(builds_database, scenario)
    assert listed(before) == sorted([site["id"], OTHER_MARKET])
    assert gone.status_code == 200 and gone.json()["market_id"] == site["id"]
    assert listed(after) == [OTHER_MARKET] == listed(resent)
    # The sum is the other build's alone.
    left = {build["market_id"]: build["needs"]["left_t"] for build in before["builds"]}
    assert before["together"]["left_t"] == sum(left.values())
    assert after["together"]["left_t"] == left[OTHER_MARKET]
    assert [one["market_id"] for one in sites["sites"]] == [OTHER_MARKET]
    # Where to buy has no such build to shop for.
    assert where.status_code == 404
    assert again.status_code == 200 and again.json()["removed_at"] >= gone.json()["removed_at"]
    # Nothing was deleted: the readings are all still there.
    assert builds_database.execute(
        "SELECT count(*) FROM v3_private.haul_site_reading WHERE market_id = %s", (site["id"],)).fetchone() == (1,)
    assert builds_database.execute(
        "SELECT owner_account_id, market_id FROM v3_private.haul_build_removed").fetchall() == [(MINE, site["id"])]


@pytest.mark.parametrize("which", ["the same list again", "a list that has changed"])
def test_a_list_the_game_writes_after_the_removal_brings_the_build_back(builds_database, which):
    """The member docked there again, so the site still stands: it was removed
    by mistake, and nothing has to be undone. The game's list there may say
    just what it said before (nothing delivered since), and such a list is not
    kept as a new reading: the build comes back all the same."""
    site, first, lines = two_sites()
    _, second = depot_lists()
    soon = (datetime.now(timezone.utc) + timedelta(minutes=5)).strftime("%Y-%m-%dT%H:%M:%SZ")
    later = on_the_site(first if which == "the same list again" else second, site, soon)

    async def scenario(client, key):
        await send(client, key, lines)
        await client.delete("%s/builds/%d" % (HAUL, site["id"]), headers=MINE_HEADERS)
        out = (await haul(client)).json()
        await send(client, key, [later])
        back = (await haul(client)).json()
        # And it stays back when the past journals are sent again.
        await send(client, key, lines)
        return out, back, (await haul(client)).json()

    out, back, still = session(builds_database, scenario)
    assert listed(out) == [OTHER_MARKET]
    assert listed(back) == sorted([site["id"], OTHER_MARKET]) == listed(still)
    assert builds_database.execute("SELECT count(*) FROM v3_private.haul_build_removed").fetchone() == (0,)


def test_a_reading_timed_ahead_of_the_sites_clock_does_not_bring_a_removed_build_straight_back(builds_database):
    """The time kept is never earlier than the site's newest reading."""
    site, first, lines = two_sites()
    _, second = depot_lists()
    ahead = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(minutes=3)
    # A list that differs from the one before it, so it is kept as a reading.
    newest = on_the_site(second, site, ahead.strftime("%Y-%m-%dT%H:%M:%SZ"))

    async def scenario(client, key):
        await send(client, key, [*lines, newest])
        gone = await client.delete("%s/builds/%d" % (HAUL, site["id"]), headers=MINE_HEADERS)
        out = (await haul(client)).json()
        # The plugin sends that same list once more: it is not newer than the removal.
        await send(client, key, [newest])
        return gone, out, (await haul(client)).json()

    gone, out, after = session(builds_database, scenario)
    assert datetime.fromisoformat(gone.json()["removed_at"].replace("Z", "+00:00")) == ahead
    assert listed(out) == [OTHER_MARKET] == listed(after)


def test_removing_needs_a_sign_in_and_the_sites_own_origin_and_one_of_the_members_own_builds(builds_database):
    site, first, lines = two_sites()
    address = "%s/builds/%d" % (HAUL, site["id"])

    async def scenario(client, key):
        await send(client, key, lines)
        refused = {
            "nobody": await client.delete(address, headers={"Origin": ORIGIN}),
            "elsewhere": await client.delete(address, headers={
                "X-Test-Account": "mine", "Origin": "https://elsewhere.invalid"}),
            "no origin": await client.delete(address, headers={"X-Test-Account": "mine"}),
            # Another member has no reading of this site: it is not theirs to remove.
            "not theirs": await client.delete(address, headers={"X-Test-Account": "theirs", "Origin": ORIGIN}),
            "no such build": await client.delete(HAUL + "/builds/4999000009", headers=MINE_HEADERS),
            "not a number": await client.delete(HAUL + "/builds/0", headers=MINE_HEADERS),
            "too big": await client.delete(HAUL + "/builds/99999999999999999999", headers=MINE_HEADERS),
        }
        return refused, (await haul(client)).json()

    refused, after = session(builds_database, scenario)
    assert {name: answer.status_code for name, answer in refused.items()} == {
        "nobody": 401, "elsewhere": 403, "no origin": 403, "not theirs": 404, "no such build": 404,
        "not a number": 422, "too big": 422}
    assert listed(after) == sorted([site["id"], OTHER_MARKET])
    assert builds_database.execute("SELECT count(*) FROM v3_private.haul_build_removed").fetchone() == (0,)


def test_a_build_from_before_migration_041_still_answers_and_says_removing_is_not_set_up(builds_database):
    site, first, lines = two_sites()
    builds_database.execute("DROP TABLE v3_private.haul_build_removed")
    try:
        async def scenario(client, key):
            await send(client, key, lines)
            gone = await client.delete("%s/builds/%d" % (HAUL, site["id"]), headers=MINE_HEADERS)
            sites = await client.get(HAUL + "/sites", headers={"X-Test-Account": "mine"})
            return gone, await haul(client), sites

        gone, answer, sites = session(builds_database, scenario)
    finally:
        builds_database.execute(MIGRATION.read_text(encoding="utf-8"))
    assert gone.status_code == 503
    assert answer.status_code == 200 and listed(answer.json()) == sorted([site["id"], OTHER_MARKET])
    assert sites.status_code == 200 and len(sites.json()["sites"]) == 2


def test_only_readings_newer_than_the_removal_are_listed():
    at = datetime(2026, 12, 10, 12, 0, tzinfo=timezone.utc)
    rows = [{"market_id": 1, "read_at": at - timedelta(days=2)}, {"market_id": 2, "read_at": at},
            {"market_id": 3, "read_at": at + timedelta(seconds=1)}, {"market_id": 4, "read_at": at - timedelta(days=9)}]
    gone = {1: at, 2: at, 3: at}
    assert [row["market_id"] for row in removed.still_listed(rows, gone)] == [3, 4]
    assert removed.still_listed(rows, {}) == rows
