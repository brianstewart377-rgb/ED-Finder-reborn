"""Builds that stand and may be taken down (``may_demolish``;
layout_solver/demolish.py says what the game allows and what the solver leaves
alone).

What must hold, on the two real systems of the solver's own tests: nothing is
taken down unless it was allowed; then every layout, with those builds marked
as demolished and the new ones added, passes Plan's own check, and what it says
is lost is what that check says; never a port, never a planned step, never what
another build needs or what opens a market; a kept planned step stays as it
was; and a layout is only cheaper for it. Needs no database.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import replace

import pytest
from test_plan_propose import CHECK, HR_W, PRAEA, PROPOSE, a_member, real, session  # noqa: F401

from edfinder_api.cpe import evaluate_economies
from edfinder_api.cpe.cargo import facility_cargo
from edfinder_api.cpe.catalogue import planner_facilities, prerequisites_for
from edfinder_api.cpe.goods import closed_markets, market_openers
from edfinder_api.layout_solver import Floor, Options, Target, demolish, problem_from_json, solve_stops
from edfinder_api.layout_solver.solving import prepare

STANDS = ("complete", "building")


async def check(client, plan: dict) -> dict:
    answer = await client.post(CHECK, json=plan)
    assert answer.status_code == 200, answer.text
    return answer.json()


def sells(checked: dict) -> dict[str, set[str]]:
    return {port["site_id"]: set(port["sells"]) if port["market"] else set() for port in checked["goods"]["after_plan"]}


def deciding(checked: dict) -> dict[str, list[tuple[str, float]]]:
    return {port["site_id"]: [(economy["name"], economy["strength"]) for economy in port["economies"][:2]]
            for port in checked["economies"]["after_plan"] if port["role"] in ("main", "remaining_planetary")}


@pytest.mark.parametrize(("body", "economy", "keep", "least_before", "least_after"), [
    # The cheapest layout's cargo without and with it; the second has a refinery hub go.
    ("14 b", "Military", False, 109_047, 8_526),
    ("9", "Refinery", False, 55_273, 39_676),
    ("14 b", "Industrial", True, 19_915, None),
])
def test_what_is_taken_down_is_named_and_plans_own_check_agrees(body, economy, keep, least_before, least_after):
    asking, ref = real(PRAEA)
    asking |= {"targets": [{"body_ref": ref[body], "first": economy}], "keep_planned": keep}
    plan = asking["plan"]
    standing = {site["site_id"]: site for site in plan["sites"]}

    async def scenario(client):
        without = (await client.post(PROPOSE, json=asking)).json()
        answer = await client.post(PROPOSE, json={**asking, "may_demolish": True})
        assert answer.status_code == 200, answer.text
        found = answer.json()
        base = dict(plan, sites=[site for site in plan["sites"] if site["site_id"] not in found["set_aside"]])
        checks = []
        for stop in found["stops"]:
            down = {gone["site_id"] for gone in stop["taken_down"]}
            new = [{key: site[key] for key in ("site_id", "facility_id", "body_ref", "slot_kind")} | {"status": "planned"}
                   for site in stop["new_sites"]]
            sites = [{**site, "status": "demolished"} if site["site_id"] in down else site for site in base["sites"]]
            checks.append((stop, down, await check(client, dict(base, sites=sites + new))))
        return without, found, await check(client, base), checks

    without, found, before, checks = session(scenario)
    # Not allowed, nothing goes, and it says so.
    assert all(stop["taken_down"] == stop["lost_goods"] == [] for stop in without["stops"])
    assert without["stops"][0]["tonnes"] == least_before
    if least_after is None:
        # Steps wait there for one more point: nothing that gives one back may go.
        assert not any(down for _, down, _ in checks)
        return
    assert found["stops"][0]["tonnes"] == least_after and checks[0][1]
    lost_cargo = sum(gone["tonnes"] for gone in found["stops"][0]["taken_down"])
    assert found["stops"][0]["tonnes"] + lost_cargo < least_before
    assert found["missed"] <= without["missed"]

    was, then_before = {step["site_id"]: step["result"] for step in before["steps"]}, sells(before)
    leads = deciding(before)
    target = found["stops"][0]["targets"][0]["site_id"]
    for stop, down, checked in checks:
        for gone in stop["taken_down"]:
            site = standing[gone["site_id"]]
            assert site["status"] in STANDS and site != plan["sites"][0]
            assert not planner_facilities()[site["facility_id"]].is_port
            assert gone["tonnes"] == facility_cargo(site["facility_id"]).cargo.tonnes
        steps = {step["site_id"]: step["result"] for step in checked["steps"]}
        assert all(steps[site["site_id"]] == "OK" for site in stop["new_sites"])
        assert {site_id: steps[site_id] for site_id in was if site_id not in down} == {
            site_id: result for site_id, result in was.items() if site_id not in down}
        # The points and the stats: the new builds' and what goes, no more and no less.
        assert checked["after_plan"] == stop["points_after"]
        for tier in ("t2", "t3"):
            assert (before["after_plan"][tier] + sum(site[tier] for site in stop["new_sites"])
                    + sum(gone[tier] for gone in stop["taken_down"])) == checked["after_plan"][tier]
        assert checked["stats"]["after_plan"] == pytest.approx(stop["stats"])
        # The goods, port by port.
        now = sells(checked)
        assert {lost["site_id"]: set(lost["goods"]) for lost in stop["lost_goods"]} == ({
            site_id: goods - now[site_id] for site_id, goods in then_before.items() if goods - now[site_id]} if down else {})
        # Every other port still sells by the same two economies.
        after = deciding(checked)
        for port, two in leads.items():
            if port != target and len(two) == 2 and two[0][1] > two[1][1]:
                assert after[port][0][0] == two[0][0], port
        # Nothing that stands has lost what it needs.
        left = Counter(site["facility_id"] for site in standing.values()
                       if site["status"] in STANDS and site["site_id"] not in down)
        for facility_id in left:
            assert all(any(left[one] for one in wanted) for wanted in prerequisites_for(facility_id)
                       if any(site["facility_id"] in wanted for site in standing.values() if site["status"] in STANDS))


def test_what_is_built_again_comes_before_what_needs_it():
    """The full moon has the only military settlement and the only extraction
    settlement of its system. Where one goes and another is built instead, the
    new one is no help until it stands: what needs it comes after it."""
    asking, _ = real("col-359-sector-ba-x-c2-7")
    problem = problem_from_json(asking)
    found = solve_stops(problem, Options(floors=(Floor("wealth", 31),), fill=True, may_demolish=True))
    assert found.missed_floors == 0
    again = False
    for stop in found.stops:
        down = {gone.site.facility_id for gone in stop.solution.taken_down}
        have = {site.facility_id for site in problem.sites} - down
        for step in stop.solution.new_sites:
            assert all(wanted & have for wanted in prerequisites_for(step.site.facility_id))
            again = again or any(wanted & down for wanted in prerequisites_for(step.site.facility_id))
            have.add(step.site.facility_id)
    assert again


def test_only_these_builds_may_ever_go():
    asking, _ = real(PRAEA)
    problem = problem_from_json(asking)
    kept, model = prepare(problem, Options(may_demolish=True, targets=(Target("Military", site_id="site-08"),)))
    removable = tuple(model.removals.values())
    catalogue = planner_facilities()
    assert {site.site_id for site in removable} == {
        site.site_id for number, site in enumerate(kept.sites)
        if number and site.status in STANDS and not catalogue[site.facility_id].is_port}
    def groups(keep: bool) -> set:
        kept, model = prepare(problem, Options(may_demolish=True, keep_planned=keep,
                                               targets=(Target("Military", site_id="site-08"),)))
        named = {site.site_id: site.facility_id for site in kept.sites}
        return {(tuple(named[one] for one in ids), user and named[user]) for ids, user in demolish.must_stay(
            problem, kept.sites, tuple(model.removals.values()), kept.blocked)}

    # The relay station the security stations need, unless they go too; and
    # the satellite, only where the planned step that needs it is kept.
    relay = (("orbital_installation_relay_station",), "orbital_installation_security_station")
    satellite = (("orbital_installation_satellite",), None)
    assert relay in groups(False) and satellite not in groups(False)
    assert {relay, satellite} <= groups(True)
    assert not prepare(problem, Options(targets=(Target("Military", site_id="site-08"),)))[1].removals


def test_the_last_build_that_opens_a_market_stays():
    """The plan of the other system as it will stand once it is all built."""
    asking, ref = real(HR_W)
    for site in asking["plan"]["sites"]:
        site["status"] = "complete"
    # The first port has its market from the start. With another one before it,
    # the scientific outpost there is a later one.
    asking["plan"]["sites"].insert(0, {
        "site_id": "before", "facility_id": "orbital_outpost_civilian", "body_ref": ref["16 b"],
        "slot_kind": "orbital", "status": "complete", "name": None})
    problem = problem_from_json(asking)
    kept, model = prepare(problem, Options(may_demolish=True, targets=(Target("Refinery", site_id="site-01"),)))
    openers = {one for ids in market_openers().values() for one in ids}
    by_id = {site.site_id: site for site in kept.sites}
    groups = [ids for ids, user in demolish.must_stay(problem, kept.sites, tuple(model.removals.values()), kept.blocked)
              if user is None and {by_id[one].facility_id for one in ids} <= openers]

    def shut(gone: set[str]) -> frozenset[str]:
        sites = [replace(site, status="demolished") if site.site_id in gone else site for site in kept.sites]
        ports = evaluate_economies(sites, problem.economy_bodies, problem.system, "after_plan").ports
        return closed_markets([site for site in sites if site.status != "demolished"], ports, sites[0].site_id)

    # Some ports there have no market whatever goes; these ones have one now.
    already = shut(set())
    assert groups
    for ids in groups:
        assert shut(set(ids)) > already
        assert all(shut(set(ids) - {one}) == already for one in ids)


def test_a_body_with_slots_left_empty_is_left_alone():
    asking, ref = real(PRAEA)
    problem = problem_from_json(asking)
    options = Options(may_demolish=True, targets=(Target("Military", body_ref=ref["14 b"]),))

    def on_its_ground(asked: Options) -> bool:
        return any((gone.site.body_ref, gone.site.slot_kind) == (ref["14 b"], "surface")
                   for stop in solve_stops(problem, asked).stops for gone in stop.solution.taken_down)

    assert on_its_ground(options)
    assert not on_its_ground(replace(options, keep_free={(ref["14 b"], "surface"): 1}))


def test_it_is_not_done_for_next_to_nothing():
    """World 7's Refinery misses its lead by 1.2 at best. Three builds fewer
    would make that 1.1: that is not worth them."""
    asking, ref = real(PRAEA)
    options = Options(targets=(Target("Refinery", body_ref=ref["7"]),))
    problem = problem_from_json(asking)
    assert solve_stops(problem, options).missed == solve_stops(problem, replace(options, may_demolish=True)).missed == 1.2


def test_the_other_real_system_takes_nothing_down_it_does_not_need_to():
    asking, ref = real(HR_W)
    problem = problem_from_json(asking)
    for economy in ("Refinery", "Industrial"):
        options = Options(targets=(Target(economy, body_ref=ref["15 b"]),))
        plain, allowed = solve_stops(problem, options), solve_stops(problem, replace(options, may_demolish=True))
        assert [stop.solution.tonnes for stop in plain.stops] == [stop.solution.tonnes for stop in allowed.stops]
        assert not any(stop.solution.taken_down for stop in allowed.stops)
