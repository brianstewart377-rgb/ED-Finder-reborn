"""Plan proposes what to build (``POST /api/v1/plan/propose``,
routers/plan_propose.py): the layout solver behind a route. Roadmap S5.

What must hold: a signed-in member is given the range of layouts for the
plan the page sends, from the cheapest to the strongest, and every one of
them passes the Plan page's own check when it is put back; nobody else is
given anything; one range is worked out at a time; the time limit and the
processor thread are the server's, never the asker's; the route can be
switched off; what cannot be solved is refused in plain words; a layout Plan
does not confirm is never given; and starting the API loads none of the
solver.

The plans are the two real systems of the solver's own tests
(tests/fixtures/layout_solver/README.md says where every fact comes from).

Needs no database.
"""
from __future__ import annotations

import asyncio
import copy
import json
import os
import subprocess
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI

os.environ.setdefault("CORS_ORIGINS", "https://plan-propose-test.invalid")

import edfinder_api.layout_solver as solver  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.routers import plan as plan_route  # noqa: E402
from edfinder_api.routers import plan_propose as propose_route  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests" / "fixtures" / "layout_solver"
HR_W, PRAEA = "cats-paw-sector-hr-w-d1-4", "praea-euq-wv-w-b2-2"
PROPOSE, CHECK = "/api/v1/plan/propose", "/api/v1/plan/evaluate"


def real(name: str) -> tuple[dict, dict[str, str]]:
    """A real system as the page would send it, and its bodies' references
    by short name."""
    data = json.loads((FIXTURES / f"{name}.json").read_text(encoding="utf-8"))
    asking = {"plan": data["plan"], "predicted_surface_slots": data["predicted_surface_slots"]}
    return asking, {label: ref for ref, label in data["body_names"].items()}


def hr_w() -> dict:
    """World 3's port sells refined goods first and mined goods second;
    worlds 4 and 2 are for mining."""
    asking, ref = real(HR_W)
    asking["targets"] = [{"body_ref": ref["3"], "first": "Refinery", "second": "Extraction"},
                         {"body_ref": ref["4"], "first": "Extraction"},
                         {"body_ref": ref["2"], "first": "Extraction"}]
    return asking


@pytest.fixture(autouse=True)
def a_member(monkeypatch):
    """Whoever sends ``X-Test-Member: yes`` is a signed-in member; nobody
    else is."""
    async def who_is_asking(request):
        if request.headers.get("X-Test-Member") != "yes":
            return None
        return AuthenticatedUser(account_id=uuid.uuid4(), commander_name=None, is_owner=False,
                                 recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    monkeypatch.setattr(propose_route, "get_request_user", who_is_asking)
    monkeypatch.setattr(propose_route, "_running", None)
    limiter.reset()


def session(scenario):
    """Run ``scenario(client)`` against Plan's routes, as a member unless a
    request says otherwise."""
    async def run():
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(plan_route.router)
        app.include_router(propose_route.router)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://plan.test",
                                     headers={"X-Test-Member": "yes"}) as client:
            return await scenario(client)
    return asyncio.run(run())


def ask(body: dict, **given) -> httpx.Response:
    return session(lambda client: client.post(PROPOSE, json=body, **given))


def test_a_member_is_given_the_range_and_plans_own_check_passes_every_layout():
    asking = hr_w()

    async def scenario(client):
        answer = await client.post(PROPOSE, json=asking)
        assert answer.status_code == 200, answer.text
        found = answer.json()
        checks = []
        for stop in found["stops"]:
            # What the page does to take a layout: the sites that were not
            # set aside, then the new ones, each as a planned site.
            kept = [site for site in asking["plan"]["sites"] if site["site_id"] not in found["set_aside"]]
            new = [{"site_id": site["site_id"], "facility_id": site["facility_id"], "body_ref": site["body_ref"],
                    "slot_kind": site["slot_kind"], "status": "planned"} for site in stop["new_sites"]]
            checks.append((await client.post(CHECK, json=dict(asking["plan"], sites=kept + new)), new, stop))
        return found, checks

    found, checks = session(scenario)
    assert set(found) == {"complete", "seconds", "missed", "missed_floors", "left_out", "points_before", "set_aside",
                          "blocked_kept", "stops"}
    assert (found["complete"], found["missed"], found["left_out"], found["points_before"]) == (
        True, 0, 0, {"t2": 7, "t3": 1})
    # The 39 planned sites are set aside: only what is built or being built is kept.
    planned = [site["site_id"] for site in asking["plan"]["sites"][1:] if site["status"] == "planned"]
    assert found["set_aside"] == planned and len(planned) == 39 and found["blocked_kept"] == []

    stops = found["stops"]
    assert len(stops) >= 5 and [stop["tonnes"] for stop in stops] == sorted({stop["tonnes"] for stop in stops})
    first, last = stops[0], stops[-1]
    assert (first["cheapest"], first["strongest"], first["tonnes"]) == (True, False, 41_153)
    assert (last["cheapest"], last["strongest"], last["tonnes"]) == (False, True, 1_130_004)
    for answer, new, stop in checks:
        assert answer.status_code == 200, answer.text
        check = answer.json()
        steps = {step["site_id"]: step for step in check["steps"]}
        assert all(steps[site["site_id"]]["result"] == "OK" for site in new)
        assert check["after_plan"] == stop["points_after"] and stop["proven"] is True
        assert sum(site["tonnes"] for site in stop["new_sites"]) == stop["tonnes"]
        # Each port asked about is, in Plan's own check, what the layout says.
        ports = {port["site_id"]: port for port in check["economies"]["after_plan"]}
        for target in stop["targets"]:
            assert target["short_by"] == []
            assert [(economy["name"], economy["strength"]) for economy in target["economies"]] == [
                (economy["name"], economy["strength"]) for economy in ports[target["site_id"]]["economies"]]
            assert target["economies"][0]["name"] == target["first"]
            # And what comes by weak links is what Plan's check lists as weak links.
            assert [economy["weak"] for economy in target["economies"]] == [
                round(sum(item["value"] for item in economy["items"] if item["kind"] == "weak_links"), 2)
                for economy in ports[target["site_id"]]["economies"]]
    # At the cheapest layout world 3's Refinery owes weak links nothing, and its Military is all theirs.
    assert [(economy["name"], economy["strength"], economy["weak"]) for economy in first["targets"][0]["economies"]
            if economy["name"] in ("Refinery", "Extraction", "Military")] == [
        ("Refinery", 2.4, 0.0), ("Extraction", 1.8, 0.0), ("Military", 0.15, 0.15)]
    # A step says what it adds, and to which port: a refinery hub on world 3
    # sends its strong link to the port asked about there.
    world_3 = stops[-1]["targets"][0]
    hub = next(site for site in stops[-1]["new_sites"]
               if site["facility_id"] == "refinery" and site["body_ref"] == world_3["body_ref"])
    assert set(hub) == {"site_id", "facility_id", "body_ref", "slot_kind", "role", "on_predicted_slots",
                        "t2", "t3", "tonnes", "adds", "stats"}
    # Each layout counts its builds by how they reach the ports asked about.
    # The cheapest is the new port on world 2, two builds with a strong link
    # and one with a weak one; the strongest builds on every slot, and most of those only reach
    # the three ports by weak links.
    assert first["links"] == {"ports": 1, "strong": 2, "weak_only": 1, "none": 0}
    # With cargo weighed at nothing the solver may also place a build that
    # adds to none of the three: here (since release edfinder.2 changed which
    # of its equal layouts it picks) a planetary Scientific outpost that is a
    # port itself, so it sends no weak links.
    assert (last["links"]["ports"], last["links"]["none"]) == (1, 1)
    assert last["links"]["weak_only"] > last["links"]["strong"] >= 3
    for stop in stops:
        asked = {target["site_id"] for target in stop["targets"]}
        others = [site for site in stop["new_sites"] if site["site_id"] not in asked]
        direct = [site for site in others if any(
            add["port_site_id"] in asked and add["link"] in ("own", "strong", "planetary") for add in site["adds"])]
        nothing = [site for site in others if not any(add["port_site_id"] in asked for add in site["adds"])]
        assert stop["links"] == {"ports": len(stop["new_sites"]) - len(others), "strong": len(direct),
                                 "weak_only": len(others) - len(direct) - len(nothing), "none": len(nothing)}
    assert (hub["tonnes"], hub["role"], hub["slot_kind"]) == (9_919, "facility", "surface")
    assert any((add["port_site_id"], add["economy"], add["link"]) == (world_3["site_id"], "Refinery", "strong")
               and add["strength"] > 0 for add in hub["adds"])


@pytest.mark.parametrize(("weighted", "counted"), [(False, "stats"), (True, "stats_weighted")])
def test_a_stat_can_be_asked_for_and_the_summary_shows_the_figure_given(weighted, counted):
    # The owner's own words were "standard of living is awful": -49 with the
    # whole plan built. Ask for 30 more, and keep the plan as it is.
    asking, _ = real(HR_W)

    async def scenario(client):
        before = (await client.post(CHECK, json=asking["plan"])).json()[counted]["after_plan"]
        wanted = before["standard_of_living"] + 30
        answer = await client.post(PROPOSE, json=dict(
            asking, floors=[{"stat": "standard_of_living", "at_least": wanted}],
            weighted_stats=weighted, keep_planned=True))
        assert answer.status_code == 200, answer.text
        checks = []
        for stop in answer.json()["stops"]:
            new = [{"site_id": site["site_id"], "facility_id": site["facility_id"], "body_ref": site["body_ref"],
                    "slot_kind": site["slot_kind"], "status": "planned"} for site in stop["new_sites"]]
            taken = dict(asking["plan"], sites=asking["plan"]["sites"] + new)
            checks.append((await client.post(CHECK, json=taken)).json())
        return before, wanted, answer.json(), checks

    before, wanted, found, checks = session(scenario)
    assert before["standard_of_living"] == (-39.2 if weighted else -49)
    assert found["complete"] and found["missed_floors"] == 0 and found["set_aside"] == []
    first, *_, last = found["stops"]
    assert first["cheapest"] and last["strongest"]
    for stop, check in zip(found["stops"], checks, strict=True):
        # What the Summary will show once the layout is in the plan.
        assert stop["stats"] == check[counted]["after_plan"] and stop["points_after"] == check["after_plan"]
        assert stop["targets"] == [] and stop["proven"] is True
        assert stop["floors"] == [{"stat": "standard_of_living", "at_least": wanted,
                                   "reached": stop["stats"]["standard_of_living"], "short_by": 0}]
        for name, value in stop["stats"].items():
            assert round(before[name] + sum(site["stats"][name] for site in stop["new_sites"]), 2) == value


def test_a_stat_no_layout_reaches_says_by_how_much_and_nothing_asked_for_is_refused():
    asking, _ = real(PRAEA)
    found = ask(dict(asking, floors=[{"stat": "security", "at_least": 5_000}], keep_planned=True)).json()
    assert found["missed_floors"] > 4_000 and found["missed"] == 0
    assert {stop["floors"][0]["short_by"] for stop in found["stops"]} == {found["missed_floors"]}
    for wrong in ({}, {"floors": []}, {"floors": [{"stat": "happiness", "at_least": 1}]},
                  {"floors": [{"stat": "security", "at_least": 1_000_000}]}, {"floors": [{"stat": "security"}]},
                  {"floors": [{"stat": "security", "at_least": 1}], "weighted_stats": "yes"}):
        assert ask(dict(asking, **wrong)).status_code == 422, wrong
    twice = ask(dict(asking, floors=[{"stat": "security", "at_least": 1}, {"stat": "security", "at_least": 2}]))
    assert (twice.status_code, twice.json()) == (400, {
        "error": "bad_request", "message": "The stat 'security' is asked for twice."})


def test_with_fill_every_layout_uses_every_slot_and_planned_sites_can_be_kept():
    found = ask(dict(hr_w(), fill=True)).json()
    assert len(found["stops"]) >= 3 and {len(stop["new_sites"]) for stop in found["stops"]} == {157}
    assert (found["stops"][0]["tonnes"], found["stops"][-1]["tonnes"]) == (724_133, 1_130_004)
    # The cheapest way to fill the system puts a build that adds nothing to
    # the ports asked about in many of its slots, and the count says so.
    assert found["stops"][0]["links"]["none"] > 0 and sum(found["stops"][0]["links"].values()) == 157

    asking, ref = real(PRAEA)
    asking["targets"] = [{"body_ref": ref["7"], "first": "Tourism", "second": "Agriculture"},
                         {"body_ref": ref["4"], "first": "HighTech"}]
    found = ask(dict(asking, keep_planned=True)).json()
    # Nothing of the member's is set aside. Six of their own steps are
    # blocked in Plan, and are left as they are.
    assert found["set_aside"] == [] and len(found["blocked_kept"]) == 6
    assert found["points_before"] == {"t2": 5, "t3": 6} and found["stops"][0]["cheapest"]
    own = {site["site_id"] for site in asking["plan"]["sites"]}
    assert all(site["site_id"] not in own for stop in found["stops"] for site in stop["new_sites"])


def test_a_layout_that_saves_next_to_nothing_is_left_out_and_counted():
    # Praea's world 14 b asked to sell mined goods first, every slot filled:
    # the cheapest layout saves 49 t of the strongest's 390,884 t.
    asking, ref = real(PRAEA)
    asking["targets"] = [{"body_ref": ref["14 b"], "first": "Extraction"}]
    found = ask(dict(asking, fill=True)).json()
    (only,) = found["stops"]
    assert found["left_out"] == 1
    # Nothing can be built on that port's own world: every build reaches it
    # by a weak link or not at all.
    assert (only["links"]["ports"], only["links"]["strong"]) == (0, 0)
    assert only["links"]["weak_only"] > only["links"]["none"] > 0
    assert only["links"]["weak_only"] + only["links"]["none"] == 79
    assert (only["cheapest"], only["strongest"], only["tonnes"], len(only["new_sites"])) == (False, True, 390_884, 79)


def test_only_a_signed_in_member_is_given_anything(monkeypatch):
    monkeypatch.setattr(solver, "solve_stops", lambda *given: pytest.fail("the solver was run"))
    answer = ask(hr_w(), headers={"X-Test-Member": "no"})
    assert (answer.status_code, answer.json()) == (401, {"detail": "Sign-in required"})


def test_one_range_is_worked_out_at_a_time():
    async def scenario(client):
        both = await asyncio.gather(client.post(PROPOSE, json=hr_w()), client.post(PROPOSE, json=hr_w()))
        after = await client.post(PROPOSE, json=hr_w())
        return both, after

    both, after = session(scenario)
    assert sorted(answer.status_code for answer in both) == [200, 503]
    busy = next(answer for answer in both if answer.status_code == 503)
    assert busy.json() == {"detail": propose_route.BUSY} and busy.headers["Retry-After"] == "5"
    assert after.status_code == 200


def test_the_time_limit_and_the_thread_are_the_servers(monkeypatch):
    really, seen = solver.solve_stops, []

    def watched(problem, options):
        seen.append(options)
        return really(problem, options)

    monkeypatch.setattr(solver, "solve_stops", watched)
    assert ask(hr_w()).status_code == 200
    assert [(options.time_limit, options.threads) for options in seen] == [(settings.plan_solver_seconds, 1)]
    assert settings.plan_solver_seconds == 20
    # An asker cannot hand in a time limit, a budget or anything else the page does not send.
    for extra in ({"time_limit": 600}, {"threads": 8}, {"budget": 1}, {"cost_weight": 0}):
        assert ask(dict(hr_w(), **extra)).status_code == 422, extra
    assert ask(dict(hr_w(), targets=[])).status_code == 422

    # With no time at all, nothing is found, and the answer says so.
    monkeypatch.setattr(settings, "plan_solver_seconds", 0.001)
    answer = ask(hr_w())
    assert (answer.status_code, answer.json()) == (400, {
        "error": "no_layout",
        "message": "No layout was found in the time there is. Asking for less at once may help."})


def test_the_route_can_be_switched_off(monkeypatch):
    monkeypatch.setattr(settings, "plan_solver_seconds", 0)
    monkeypatch.setattr(solver, "solve_stops", lambda *given: pytest.fail("the solver was run"))
    answer = ask(hr_w())
    assert (answer.status_code, answer.json()) == (503, {"detail": propose_route.SWITCHED_OFF})


def test_what_cannot_be_solved_is_refused_in_plain_words():
    asking = hr_w()
    gold = copy.deepcopy(asking)
    gold["targets"][0]["first"] = "Gold"
    answer = ask(gold)
    assert answer.status_code == 400 and answer.json()["error"] == "bad_request"
    assert answer.json()["message"].startswith("Unknown economy 'Gold'. The economies are: ")

    nowhere = dict(asking, targets=[{"body_ref": "no-such-body", "first": "Refinery"}])
    assert ask(nowhere).json() == {"error": "bad_request", "message": "Target body 'no-such-body' is not in the plan."}

    # A plan that Plan itself refuses.
    broken = copy.deepcopy(asking)
    broken["plan"]["sites"][1]["facility_id"] = "no_such_facility"
    answer = ask(broken)
    assert answer.status_code == 400 and answer.json()["error"] == "bad_request"
    assert answer.json()["message"].startswith("Plan refuses this plan: ")

    guess = dict(asking, predicted_surface_slots=["no-such-body"])
    assert ask(guess).json()["message"] == (
        "predicted_surface_slots names a body that is not in the plan: 'no-such-body'.")


def test_a_layout_plan_does_not_confirm_is_never_given(monkeypatch):
    def disagree(problem, options):
        raise solver.Disagreement("Plan leaves (1, 2) points; the solver counted (3, 4).")

    monkeypatch.setattr(solver, "solve_stops", disagree)
    answer = ask(hr_w())
    assert (answer.status_code, answer.json()) == (500, {"detail": propose_route.NOT_CONFIRMED})


def test_starting_the_api_loads_none_of_the_solver():
    # In a process of its own: this one has the solver loaded already.
    script = (
        "import os, sys; import tests.conftest; "
        "os.environ.setdefault('CORS_ORIGINS', 'https://plan-propose-test.invalid'); "
        "import edfinder_api.routers.plan_propose; "
        "print(sorted(name for name in sys.modules if name == 'highspy' or name == 'numpy' "
        "or name.startswith('edfinder_api.layout_solver')))")
    ran = subprocess.run([sys.executable, "-c", script], cwd=ROOT, capture_output=True, text=True, check=False)
    assert (ran.returncode, ran.stdout.strip()) == (0, "[]"), ran.stderr
