"""What one body could have (``POST /api/v1/plan/body``,
layout_solver/bodies.py): the best the solver finds for each economy a body
can really reach, with everything else in the plan kept.

What must hold: put into the plan as the page puts it in, every choice passes
the Plan page's own check, builds on that body alone, and has its port sell
what the choice says, gain what it says, and take from other ports what it
says; a body with nothing to offer says why; and the route has the same fence
as the range of layouts.

The plans are the two real systems of the solver's own tests
(tests/fixtures/layout_solver/README.md). Needs no database.
"""
from __future__ import annotations

import asyncio
import copy
import itertools
from collections import Counter
from dataclasses import replace

import pytest
from test_plan_propose import CHECK, HR_W, PRAEA, PROPOSE, a_member, hr_w, real, session  # noqa: F401

from edfinder_api.config import settings
from edfinder_api.cpe import Plan, Site, evaluate_economies, evaluate_plan
from edfinder_api.cpe.body_facts import ECONOMIES
from edfinder_api.cpe.catalogue import planner_facilities
from edfinder_api.cpe.goods import CLOSED_AT_FIRST, closed_markets, market_openers
from edfinder_api.layout_solver import Options, Target, body_choices, problem_from_json, solve
from edfinder_api.routers import plan_propose as propose_route

BODY = "/api/v1/plan/body"


def about(asking: dict, body_ref: str) -> dict:
    return {**asking, "body_ref": body_ref}


async def sold(client, plan: dict) -> tuple[dict, dict]:
    """Plan's own check of a plan: the whole answer, and what each port is
    sure to sell (nothing, where it has no market)."""
    answer = await client.post(CHECK, json=plan)
    assert answer.status_code == 200, answer.text
    check = answer.json()
    return check, {port["site_id"]: set(port["sells"]) if port["market"] else set()
                   for port in check["goods"]["after_plan"]}


# A body with a port already, one with a port and one free slot, a moon with
# nothing, a star, and a landable world with five free slots.
@pytest.mark.parametrize(("system", "body"), [(HR_W, "15 b"), (HR_W, "10 b"), (HR_W, "8 f"), (HR_W, "14 b"),
                                              (PRAEA, "3"), (PRAEA, "11 c"), (PRAEA, "15"), (PRAEA, "14 c a")])
def test_every_choice_is_what_plans_own_check_makes_of_it(system, body):
    asking, ref = real(system)
    plan = asking["plan"]

    async def scenario(client):
        answer = await client.post(BODY, json=about(asking, ref[body]))
        assert answer.status_code == 200, answer.text
        found = answer.json()
        checks = []
        for choice in found["choices"]:
            new = [{"site_id": f"new-{at}", "facility_id": build["facility_id"], "body_ref": build["body_ref"],
                    "slot_kind": build["slot_kind"], "status": "planned"} for at, build in enumerate(choice["builds"])]
            checks.append((choice, new, *await sold(client, dict(plan, sites=plan["sites"] + new))))
        return found, checks, *await sold(client, plan)

    found, checks, before, now = session(scenario)
    assert found["why"] is None and found["complete"] is True and 2 <= len(found["choices"]) <= 7
    standing = {step["site_id"]: step["result"] for step in before["steps"]}
    asked_twice = Counter(economy for choice in found["choices"] for economy in choice["best_for"])
    assert set(asked_twice.values()) == {1}
    for choice, new, check, then in checks:
        assert new and {site["body_ref"] for site in new} == {ref[body]}
        # Nothing that was in the plan is worse off for it, and every new build can be built.
        steps = {step["site_id"]: step["result"] for step in check["steps"]}
        assert {site_id: steps[site_id] for site_id in standing} == standing
        assert all(steps[site["site_id"]] == "OK" for site in new)
        assert choice["t2"] == check["after_plan"]["t2"] - before["after_plan"]["t2"]
        assert choice["t3"] == check["after_plan"]["t3"] - before["after_plan"]["t3"]
        # The body's port: the new one, or the one that stands.
        (port,) = [port for port in check["economies"]["after_plan"]
                   if port["body_ref"] == ref[body] and port["role"] in ("main", "remaining_planetary")]
        assert choice["founds"] == (port["site_id"] not in now)
        deciding = [economy["name"] for economy in port["economies"][:2]]
        assert set(choice["best_for"]) <= set(deciding)
        # Second only where another really is ahead of it, not where the two are level.
        strength = {economy["name"]: economy["strength"] for economy in port["economies"]}
        level = strength[deciding[0]] == strength[choice["best_for"][0]]
        assert choice["second_to"] == (None if level else deciding[0])
        assert set(choice["sells"]) == then[port["site_id"]] and choice["market"] is bool(choice["sells"])
        assert choice["market"] or not choice["founds"]
        assert set(choice["more"]) == then[port["site_id"]] - now.get(port["site_id"], set())
        assert {lost["site_id"]: set(lost["goods"]) for lost in choice["lost"]} == {
            site_id: goods - then[site_id] for site_id, goods in now.items() if goods - then[site_id]}
    new_goods = [len(choice["more"]) for choice in found["choices"] if choice["market"]]
    assert new_goods == sorted(new_goods, reverse=True)


def test_a_choice_is_the_layout_the_solver_gives_when_every_other_body_is_full():
    asking, ref = real(PRAEA)
    problem = problem_from_json(asking)
    taken = Counter((site.body_ref, site.slot_kind) for site in problem.sites if site.status != "demolished")
    full = replace(problem, bodies=tuple(
        body if body.body_ref == ref["11 c"] else replace(
            body, orbital_slots=taken[body.body_ref, "orbital"], surface_slots=taken[body.body_ref, "surface"])
        for body in problem.bodies))
    found = {economy: choice.solution for choice in body_choices(problem, ref["11 c"], Options()).choices
             for economy in choice.economies}
    for economy in ("HighTech", "Industrial"):
        alone = solve(full, Options(targets=(Target(economy, body_ref=ref["11 c"]),), keep_planned=True))
        assert alone.proven and alone.tonnes == found[economy].tonnes
        assert [step.site.facility_id for step in alone.new_sites] == [
            step.site.facility_id for step in found[economy].new_sites]


def test_no_economy_the_body_could_have_is_left_out():
    """A moon with one slot in orbit and one on the ground: every plan there
    is, one by one, by Plan's own engine. Whatever comes out as one of the
    port's two strongest economies in any of them has its card."""
    asking, ref = real(HR_W)
    problem = problem_from_json(asking)
    moon = ref["8 f"]
    catalogue = planner_facilities()
    grounds = [None, *(facility_id for facility_id, one in catalogue.items() if one.can_go_surface
                       and not one.is_port and one.economy and one.economy != "Contraband")]
    can = set()
    for port_id, ground in itertools.product(
            [facility_id for facility_id, one in catalogue.items() if one.is_port and one.can_go_orbital], grounds):
        new = (Site("new-port", port_id, moon, "orbital", "planned"),
               *([Site("new-ground", ground, moon, "surface", "planned")] if ground else []))
        steps = evaluate_plan(Plan(problem.system_id64, problem.bodies, problem.sites + new)).steps
        if any(step.result != "OK" for step in steps if step.site_id.startswith("new-")):
            continue
        ports = evaluate_economies(
            problem.sites + new, problem.economy_bodies, problem.system, "after_plan").ports
        if "new-port" in closed_markets(
                [site for site in problem.sites + new if site.status != "demolished"], ports, problem.sites[0].site_id):
            continue
        (port,) = [port for port in ports if port.site_id == "new-port"]
        third = port.economies[2].strength if len(port.economies) > 2 else 0
        can |= {economy.name for economy in port.economies[:2] if economy.strength - third >= 0.05}
    listed = {economy for choice in body_choices(problem, moon, Options()).choices for economy in choice.economies}
    assert can & set(ECONOMIES) <= listed and "Agriculture" in can


def test_where_there_is_nothing_it_says_why():
    asking, ref = real(HR_W)
    praea, at = real(PRAEA)
    uncounted = copy.deepcopy(asking)
    body = next(body for body in uncounted["plan"]["bodies"] if body["body_ref"] == ref["10 b"])
    body["orbital_slots"] = body["surface_slots"] = None

    async def scenario(client):
        async def why(given, body_ref):
            answer = await client.post(BODY, json=about(given, body_ref))
            assert answer.status_code == 200, answer.text
            assert answer.json()["choices"] == []
            return answer.json()["why"]
        return (await why(asking, ref["3"]), await why(uncounted, ref["10 b"]), await why(praea, at["A Belt"]),
                await client.post(BODY, json=about(asking, "nowhere")),
                await client.post(BODY, json=about({**asking, "plan": {**asking["plan"], "sites": []}}, ref["3"])))

    full, not_counted, nothing, nowhere, no_plan = session(scenario)
    assert (full, not_counted, nothing) == ("no_room", "not_counted", "nothing_better")
    assert nowhere.status_code == 400 and "not in the plan" in nowhere.json()["message"]
    assert no_plan.status_code == 422


def test_a_port_with_no_market_sells_nothing_and_goes_last():
    """The system's second port here is a scientific outpost, which may open
    with no market; a relay station among the builds opens it. Elsewhere such a
    port is only founded with what opens it."""
    asking, ref = real(HR_W)
    outpost = asking["plan"]["sites"][0]
    assert outpost["facility_id"] in CLOSED_AT_FIRST and outpost["body_ref"] == ref["15 b"]
    # As the first port it has its market from the start.
    asking["plan"]["sites"] = [outpost]
    alone = session(lambda client: client.post(BODY, json=about(asking, ref["15 b"]))).json()["choices"]
    assert alone and all(choice["market"] and choice["sells"] for choice in alone)
    asking["plan"]["sites"] = [
        {**outpost, "site_id": "before", "facility_id": "orbital_outpost_civilian", "body_ref": ref["16 b"]}, outpost]
    choices, elsewhere = (session(lambda client, at=at: client.post(BODY, json=about(asking, ref[at]))).json()["choices"]
                          for at in ("15 b", "3"))
    assert len(elsewhere) >= 5 and all(choice["founds"] and choice["market"] for choice in elsewhere)
    for choice in elsewhere:
        built = {build["facility_id"] for build in choice["builds"]}
        assert not built & CLOSED_AT_FIRST or built & {one for ids in market_openers().values() for one in ids}
    opened = [choice["market"] for choice in choices]
    assert True in opened and False in opened and opened == sorted(opened, reverse=True)
    for choice in choices:
        assert choice["founds"] is False and choice["sells"] == choice["more"]
        assert bool(choice["sells"]) == choice["market"]


def test_only_a_member_may_ask_one_at_a_time_and_only_where_it_is_on(monkeypatch):
    asking, ref = real(PRAEA)
    body = about(asking, ref["11 c"])

    async def scenario(client):
        stranger = await client.post(BODY, json=body, headers={"X-Test-Member": "no"})
        # A range of layouts being worked out keeps this waiting too.
        ranged = asyncio.create_task(client.post(PROPOSE, json=hr_w()))
        while propose_route._running is None:
            await asyncio.sleep(0.01)
        busy = await client.post(BODY, json=body)
        await ranged
        after = await client.post(BODY, json=body)
        monkeypatch.setattr(settings, "plan_solver_seconds", 0)
        return stranger, busy, after, await client.post(BODY, json=body)

    stranger, busy, after, off = session(scenario)
    assert stranger.status_code == 401
    assert (busy.status_code, busy.json()["detail"], busy.headers["Retry-After"]) == (503, propose_route.BUSY, "5")
    assert after.status_code == 200 and off.status_code == 503 and off.json()["detail"] == propose_route.SWITCHED_OFF


def test_when_the_time_runs_out_it_says_so():
    asking, ref = real(PRAEA)
    found = body_choices(problem_from_json(asking), ref["11 c"], Options(time_limit=0.0001))
    assert found.complete is False and len(found.choices) < 7
