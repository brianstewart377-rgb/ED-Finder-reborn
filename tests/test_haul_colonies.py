"""The member's colonies on the map (``GET /api/v1/haul/colonies``,
edfinder_api/haul/colonies.py).

What must hold: every system the member has claimed is one colony, whether it
has no site yet, one or several; a build under way, a finished one and the
tonnes left are counted by the site's newest reading; another commander's
site is left out once a claim is known, and listed with a warning before; of
those being built the ones that count in Haul are added up, and the others are
said apart; a
system the galaxy does not have has no place, and never Sol's; and no member
sees another's.

The claim line, the sites and the depot lists are the real ones
tests/test_haul_claims.py uses. The counting is checked without a database.
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from edfinder_api.haul.builds import Site
from edfinder_api.haul import tracker
from edfinder_api.haul.colonies import colonies_from as added_up
from tests.test_haul_claims import CLAIM, CLAIMED, claim_at, claimed, two_builds  # noqa: F401
from tests.test_haul_page import database, left_of, send, session  # noqa: F401
from tests.test_plugin_events import (  # noqa: F401
    MINE, MY_FID, THEIR_FID, THEIRS, depot_lists, events_database, the_site)

COLONIES = "/api/v1/haul/colonies"
CASES = Path(__file__).parents[1] / "apps/web/src/lib/features/haul/__fixtures__/which-builds-count.json"
DAY = datetime(2026, 12, 1, tzinfo=timezone.utc)


# -- the counting, with no database ---------------------------------------------------------


def claim(system: int, name: str = "A claimed system", at: datetime = DAY, by: str | None = None) -> dict:
    return {"system_id64": system, "system_name": name, "claimed_at": at, "journal_fid": by}


def site(system: int | None, state: str, left_t: int = 0, by: str | None = None, *, market: int = 1,
         read_at: datetime = DAY, still_on: bool = False) -> Site:
    return Site(market, read_at, system, None, None, None, 0.5, state, left_t, by, still_on=still_on)


def colonies_from(claimed_ones, sites, ticks: dict[str, str] | None = None):
    """With these ticks, the day after ``DAY``."""
    return added_up(claimed_ones, sites, tracker.Ticks(ticks or {}, (), DAY + timedelta(days=1)))


def test_several_sites_in_one_system_are_one_colony():
    (one,) = colonies_from([claim(7)], [
        site(7, "building", 300), site(7, "building", 20), site(7, "complete"), site(7, "failed", 9_000)])
    assert (one.building, one.complete, one.left_t) == (2, 1, 320)


def test_only_the_builds_that_count_in_haul_are_added_up_and_the_others_are_said_apart():
    old = DAY - timedelta(days=14)
    sites = [site(7, "building", 1, market=1), site(7, "building", 20, market=2, read_at=old),
             # A port they were hauling to when they went away, however old its list is.
             site(7, "building", 300, market=3, read_at=old, still_on=True),
             site(7, "building", 4_000, market=4), site(7, "complete", market=5, read_at=old)]
    (one,) = colonies_from([claim(7)], sites)
    assert (one.building, one.left_t, one.may_be_finished, one.unticked, one.complete) == (3, 4_301, 1, 0, 1)
    # The member's own tick wins, both ways.
    (one,) = colonies_from([claim(7)], sites, {"2": "on", "3": "off", "4": "off"})
    assert (one.building, one.left_t, one.may_be_finished, one.unticked) == (2, 21, 0, 2)
    (one,) = colonies_from([claim(7)], sites, {"2": "off"})
    assert (one.building, one.may_be_finished, one.unticked) == (3, 1, 0)


def test_the_same_builds_count_as_in_edmcs_window_and_on_the_page():
    """One file of cases holds all three to one rule (tests/test_plugin_tracker.py, haul.test.ts)."""
    cases = json.loads(CASES.read_text(encoding="utf-8"))
    for case in cases:
        (one,) = added_up([claim(7)], [site(7, "building", 5, read_at=DAY - timedelta(days=case["days"]),
                                            still_on=case["still_on"])],
                          tracker.Ticks({"1": case["tick"]} if case["tick"] else {}, (), DAY))
        assert (one.building, one.left_t) == ((1, 5) if case["counts"] else (0, 0)), case["build"]
        assert one.building + one.may_be_finished + one.unticked == 1
    assert len(cases) > 5


def test_a_claim_with_no_site_yet_is_a_colony():
    (one,) = colonies_from([claim(7)], [])
    assert (one.system_id64, one.building, one.complete, one.left_t) == (7, 0, 0, 0)


def test_a_site_in_a_system_that_is_not_claimed_is_left_out_only_once_a_claim_is_known():
    sites = [site(8, "building", 50), site(None, "building", 60)]
    assert [one.system_id64 for one in colonies_from([claim(7)], sites)] == [7]
    assert [one.system_id64 for one in colonies_from([], sites)] == [8]


def test_the_one_with_most_to_deliver_comes_first_then_the_newest_claim():
    later = datetime(2026, 12, 5, tzinfo=timezone.utc)
    found = colonies_from([claim(1), claim(2, at=later), claim(3)], [site(3, "building", 5)])
    assert [one.system_id64 for one in found] == [3, 2, 1]


def test_a_claimed_colony_is_the_claimers_whoever_docks_there():
    found = colonies_from([claim(7, by="F1"), claim(8)], [site(7, "building", 5, by="F2"), site(8, "building", 1, by="F2")])
    assert {one.system_id64: one.journal_fids for one in found} == {7: ["F1"], 8: []}


def test_with_no_claim_known_a_colony_is_listed_under_everyone_who_docked_there():
    (one,) = colonies_from([], [site(7, "building", by="F2"), site(7, "building", by="F1"),
                                site(7, "complete", by="F2"), site(7, "building")])
    assert one.journal_fids == ["F2", "F1"]


# -- through the address --------------------------------------------------------------------


async def colonies(client, who="mine", **asked):
    return await client.get(COLONIES, params=asked, headers={"X-Test-Account": who} if who else {})


def test_a_visitor_who_is_not_signed_in_is_told_nothing(claimed):  # noqa: F811
    async def scenario(client, key):
        return await colonies(client, None)
    assert session(claimed, scenario).status_code == 401


def test_a_member_sees_their_own_colonies_and_nobody_elses(claimed):  # noqa: F811
    events, _, _ = two_builds()

    async def scenario(client, key):
        await send(client, key, [claim_at("2026-11-14T01:51:22Z"), *events])
        return (await colonies(client)).json(), (await colonies(client, "theirs")).json()

    claimed.execute("DELETE FROM v3_private.member_mark")
    mine, theirs = session(claimed, scenario)
    assert mine == {"claims_known": True, "planned": [], "colonies": [{
        # The twelve systems of the test's galaxy do not hold this one.
        "system_id64": str(CLAIMED), "system_name": CLAIM["StarSystem"], "place": None,
        "claimed_at": "2026-11-14T01:51:22Z", "building": 0, "complete": 0, "left_t": 0,
        # The site's list is of 20 November and its claim has run out since: it does not count in Haul.
        "may_be_finished": 1, "unticked": 0,
        # No night has written down yet who sells claims.
        "sells_claims": None, "journal_fids": [MY_FID]}], "my_commanders": [
            {"journal_fid": MY_FID, "commander_name": "Verified commander " + MY_FID}]}
    assert theirs == {"claims_known": False, "planned": [], "colonies": [], "my_commanders": [
        {"journal_fid": THEIR_FID, "commander_name": "Verified commander " + THEIR_FID}]}


def test_a_build_the_member_has_ticked_in_haul_is_added_up_however_old_its_list_is(claimed):  # noqa: F811
    events, ship, _ = two_builds()
    claimed.execute("DELETE FROM v3_private.member_mark")

    async def scenario(client, key):
        await send(client, key, [claim_at("2026-11-14T01:51:22Z"), *events])
        before = (await colonies(client)).json()["colonies"][0]
        # Another member's tick changes nothing.
        for account in (THEIRS, MINE):
            claimed.execute("INSERT INTO v3_private.member_mark (owner_account_id, kind, thing, mark, changed_at) "
                            "VALUES (%s, 'build', %s, 'on', now())", (account, str(ship)))
            after = (await colonies(client)).json()["colonies"][0]
            if account == THEIRS:
                assert after == before
        haul = (await client.get("/api/v1/haul", params={"counted": str(ship)},
                                 headers={"X-Test-Account": "mine"})).json()
        return before, after, haul

    before, after, haul = session(claimed, scenario)
    left = sum(left_of(depot_lists()[1]).values())
    assert (before["building"], before["left_t"], before["may_be_finished"]) == (0, 0, 1)
    assert (after["building"], after["left_t"], after["may_be_finished"]) == (1, left, 0) and left > 0
    # The tonnes are Haul's own for the same build.
    assert haul["together"]["left_t"] == left
    claimed.execute("DELETE FROM v3_private.member_mark")


def test_with_no_claim_known_every_system_docked_in_is_listed_and_the_page_is_told(claimed):  # noqa: F811
    events, _, _ = two_builds()

    async def scenario(client, key):
        await send(client, key, events)
        return (await colonies(client)).json()

    answer = session(claimed, scenario)
    assert answer["claims_known"] is False
    assert {one["system_id64"] for one in answer["colonies"]} == {str(CLAIMED), str(the_site()["system_id64"])}
    assert {one["claimed_at"] for one in answer["colonies"]} == {None}


def test_a_system_is_placed_where_the_galaxy_has_it(claimed):  # noqa: F811
    """A claimed one, and one that only a plan in the browser names."""
    schema = claimed.execute(
        "SELECT relation_schema FROM v3_meta.current_canonical_generation JOIN v3_meta.canonical_generation "
        "USING (generation_id)").fetchone()[0]
    (first, *at), (second, *_) = claimed.execute(
        f"SELECT id64, name, x_ly, y_ly, z_ly FROM {schema}.systems ORDER BY id64 LIMIT 2").fetchall()

    async def scenario(client, key):
        await send(client, key, [claim_at("2026-11-14T01:51:22Z", SystemAddress=first)])
        return (await colonies(client, planned=f"{second},{CLAIMED},{second}")).json()

    answer = session(claimed, scenario)
    (one,) = answer["colonies"]
    assert [one["system_name"], *one["place"].values()] == at
    # The one the galaxy does not have is not made up.
    assert [planned["system_id64"] for planned in answer["planned"]] == [str(second)]


def test_which_of_their_systems_sell_claims_is_what_the_nightly_list_has(claimed):  # noqa: F811
    async def scenario(client, key):
        await send(client, key, [claim_at("2026-11-14T01:51:22Z"), claim_at("2026-11-20T01:51:22Z", SystemAddress=77)])
        before = (await colonies(client)).json()["colonies"]
        # Somebody else's system sells too: there is a list, and none of theirs is on it.
        claimed.execute("INSERT INTO v3_state.claim_seller (system_id64, position) VALUES (1, cube(array[0, 0, 0]::float8[]))")
        none = (await colonies(client)).json()["colonies"]
        claimed.execute("INSERT INTO v3_state.claim_seller (system_id64, position) VALUES (77, cube(array[0, 0, 0]::float8[]))")
        return before, none, (await colonies(client)).json()["colonies"]

    try:
        told = [{one["system_id64"]: one["sells_claims"] for one in answer} for answer in session(claimed, scenario)]
    finally:
        claimed.execute("DELETE FROM v3_state.claim_seller WHERE system_id64 IN (1, 77)")
    assert told == [{str(CLAIMED): None, "77": None}, {str(CLAIMED): False, "77": False},
                    {str(CLAIMED): False, "77": True}]


@pytest.mark.parametrize("planned", ["0", "1,", "1;2", "x", ",".join(["1"] * 201), "1" * 20])
def test_only_a_list_of_systems_numbers_is_taken(claimed, planned):  # noqa: F811
    async def scenario(client, key):
        return await colonies(client, planned=planned)
    assert session(claimed, scenario).status_code == 422
