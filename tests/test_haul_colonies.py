"""The member's colonies on the map (``GET /api/v1/haul/colonies``,
edfinder_api/haul/colonies.py).

What must hold: every system the member has claimed is one colony, whether it
has no site yet, one or several; a build under way, a finished one and the
tonnes left are counted by the site's newest reading; another commander's
site is left out once a claim is known, and listed with a warning before; a
system the galaxy does not have has no place, and never Sol's; and no member
sees another's.

The claim line, the sites and the depot lists are the real ones
tests/test_haul_claims.py uses. The counting is checked without a database.
"""
from __future__ import annotations

from datetime import datetime, timezone

import pytest

from edfinder_api.haul.builds import Site
from edfinder_api.haul.colonies import colonies_from
from tests.test_haul_claims import CLAIM, CLAIMED, claim_at, claimed, two_builds  # noqa: F401
from tests.test_haul_page import database, left_of, send, session  # noqa: F401
from tests.test_plugin_events import MY_FID, THEIR_FID, depot_lists, events_database, the_site  # noqa: F401

COLONIES = "/api/v1/haul/colonies"
DAY = datetime(2026, 12, 1, tzinfo=timezone.utc)


# -- the counting, with no database ---------------------------------------------------------


def claim(system: int, name: str = "A claimed system", at: datetime = DAY, by: str | None = None) -> dict:
    return {"system_id64": system, "system_name": name, "claimed_at": at, "journal_fid": by}


def site(system: int | None, state: str, left_t: int = 0, by: str | None = None) -> Site:
    return Site(1, DAY, system, None, None, None, 0.5, state, left_t, by)


def test_several_sites_in_one_system_are_one_colony():
    (one,) = colonies_from([claim(7)], [
        site(7, "building", 300), site(7, "building", 20), site(7, "complete"), site(7, "failed", 9_000)])
    assert (one.building, one.complete, one.left_t) == (2, 1, 320)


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

    mine, theirs = session(claimed, scenario)
    left = sum(left_of(depot_lists()[1]).values())
    assert mine == {"claims_known": True, "planned": [], "colonies": [{
        # The twelve systems of the test's galaxy do not hold this one.
        "system_id64": str(CLAIMED), "system_name": CLAIM["StarSystem"], "place": None,
        "claimed_at": "2026-11-14T01:51:22Z", "building": 1, "complete": 0, "left_t": left,
        "journal_fids": [MY_FID]}], "my_commanders": [
            {"journal_fid": MY_FID, "commander_name": "Verified commander " + MY_FID}]}
    assert left > 0
    assert theirs == {"claims_known": False, "planned": [], "colonies": [], "my_commanders": [
        {"journal_fid": THEIR_FID, "commander_name": "Verified commander " + THEIR_FID}]}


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


@pytest.mark.parametrize("planned", ["0", "1,", "1;2", "x", ",".join(["1"] * 201), "1" * 20])
def test_only_a_list_of_systems_numbers_is_taken(claimed, planned):  # noqa: F811
    async def scenario(client, key):
        return await colonies(client, planned=planned)
    assert session(claimed, scenario).status_code == 422
