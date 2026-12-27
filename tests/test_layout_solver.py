"""Plan's layout solver (apps/api/src/edfinder_api/layout_solver), on two real systems.

The systems are real, colonised ones in the shape of the Plan page's own
request (tests/fixtures/layout_solver/README.md says where every fact comes
from). Every solve is checked here a second time with Plan's engine alone,
without anything of the solver's: each new step passes ``evaluate_plan`` in
the order given, the points left are as reported, and each target's economies
are ``evaluate_economies``'s for the finished plan.

Needs no database.
"""
from __future__ import annotations

import itertools
import json
from collections import Counter
from dataclasses import replace
from pathlib import Path

import pytest

from edfinder_api.cpe import EconomyBody, EconomySystem, Plan, Site, evaluate_economies, evaluate_plan
from edfinder_api.cpe.cargo import facility_cargo
from edfinder_api.cpe.catalogue import planner_facilities, prerequisites_for
from edfinder_api.cpe.goods import all_goods, closed_markets, goods_of
from edfinder_api.layout_solver import (
    BadRequest,
    Disagreement,
    NoPlan,
    Options,
    Target,
    options_from_json,
    problem_from_json,
    solution_to_json,
    solve,
    solve_stops,
    stops_to_json,
)
from edfinder_api.layout_solver import __main__ as command
from edfinder_api.layout_solver import highs, solving
from edfinder_api.layout_solver import stops as stops_module
from edfinder_api.layout_solver.engine import Probes, is_big_port

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "layout_solver"
HR_W, PRAEA = "cats-paw-sector-hr-w-d1-4", "praea-euq-wv-w-b2-2"
CATALOGUE = planner_facilities()


def request(name: str) -> dict:
    """A fixture as a solver request (without its table of predictions)."""
    data = json.loads((FIXTURES / f"{name}.json").read_text(encoding="utf-8"))
    return {key: data[key] for key in ("plan", "predicted_surface_slots", "body_names")}


def real(name: str):
    """A real system, and its bodies' references by short name."""
    problem = problem_from_json(request(name))
    return problem, {label: ref for ref, label in problem.body_names.items()}


def without_ports_at_the_star():
    """Praea, whose star has two belts, with nothing built at that star."""
    problem, ref = real(PRAEA)
    return replace(problem, sites=tuple(site for site in problem.sites if site.body_ref != ref["star"])), ref


def hr_w_targets(ref) -> tuple[Target, ...]:
    """The markets asked for in most of these tests: world 3's port sells
    refined goods first and mined goods second; worlds 4 and 2 are for mining."""
    return (Target("Refinery", "Extraction", body_ref=ref["3"]),
            Target("Extraction", body_ref=ref["4"]),
            Target("Extraction", body_ref=ref["2"]))


def confirm(problem, solution):
    """Plan's own engine on the finished plan, with nothing of the solver's."""
    evaluation = evaluate_plan(Plan(problem.system_id64, problem.bodies, solution.sites))
    steps = {step.site_id: step for step in evaluation.steps}
    new = [step.site for step in solution.new_sites]
    for site in new:
        assert steps[site.site_id].result == "OK", (site, steps[site.site_id].reasons)
    assert (evaluation.after_plan.t2, evaluation.after_plan.t3) == solution.points_after
    # The member's own sites come first, untouched, and the new ones after.
    kept = [site for site in problem.sites if site.site_id not in solution.set_aside]
    assert list(solution.sites) == kept + new
    assert len({site.site_id for site in solution.sites}) == len(solution.sites) <= 300
    assert all(site.status == "planned" for site in new)
    ports = {port.site_id: port for port in evaluate_economies(
        solution.sites, problem.economy_bodies, problem.system, "after_plan").ports}
    for target in solution.targets:
        port = ports[target.site_id]
        assert port.role in ("main", "remaining_planetary") and port.body_ref == target.body_ref
        assert {economy.name: economy.strength for economy in port.economies} == dict(target.economies)
        # What comes by weak links is Plan's own items for them, and each
        # weak link is a twentieth.
        weak = {economy.name: [item for item in economy.items if item.kind == "weak_links"]
                for economy in port.economies}
        assert dict(target.weak) == {
            name: round(sum(item.value for item in items), 2) for name, items in weak.items() if items}
        assert all(target.weak[name] == round(0.05 * sum(item.count for item in items), 2)
                   and 0 < target.weak[name] <= target.economies[name] for name, items in weak.items() if items)
    return steps, ports


def strongest_first(result, first: str, second: str | None = None) -> bool:
    order = list(result.economies)
    return order[0] == first and (second is None or order[1] == second)


# -- the fixtures themselves -----------------------------------------------------


@pytest.mark.parametrize(("name", "built", "building_done", "whole_plan", "blocked"), [
    (HR_W, (3, 1), (7, 1), (4, 32), 0),
    (PRAEA, (1, -12), (3, -9), (5, 6), 6),
])
def test_plan_gives_each_real_system_the_points_it_is_known_to_have(name, built, building_done, whole_plan, blocked):
    problem, _ = real(name)
    whole = evaluate_plan(Plan(problem.system_id64, problem.bodies, problem.sites))
    assert ((whole.now.t2, whole.now.t3), (whole.after_plan.t2, whole.after_plan.t3)) == (built, whole_plan)
    assert whole.summary["BLOCKED"] == blocked
    standing = tuple(site for site in problem.sites if site.status != "planned")
    after = evaluate_plan(Plan(problem.system_id64, problem.bodies, standing)).after_plan
    assert (after.t2, after.t3) == building_done


# -- markets ---------------------------------------------------------------------


def test_the_markets_asked_for_are_reached_and_plan_confirms_every_step():
    problem, ref = real(HR_W)
    solution = solve(problem, Options(targets=hr_w_targets(ref)))
    _, ports = confirm(problem, solution)

    assert solution.proven and solution.new_sites
    world_3, world_4, world_2 = solution.targets
    assert all(not result.short_by for result in solution.targets)
    assert strongest_first(world_3, "Refinery", "Extraction")
    assert world_3.economies["Refinery"] - world_3.economies["Extraction"] >= 0.5
    assert strongest_first(world_4, "Extraction") and strongest_first(world_2, "Extraction")
    # Every economy the engine gives the port is in the answer, not only the
    # seven a player builds for: world 3 has organics, so Terraforming too.
    assert world_3.economies["Terraforming"] == 1.0
    # World 2 had no port: the solver founds one, and it leads there.
    founded = {step.site.site_id for step in solution.new_sites
               if step.role == "port" and step.site.body_ref == ref["2"]}
    assert world_2.site_id in founded and ports[world_2.site_id].role == "main"
    # What is built or being built is kept; the 39 planned sites are set aside.
    assert solution.points_before == (7, 1)
    assert sorted(solution.set_aside) == sorted(
        site.site_id for site in problem.sites if site.status == "planned")
    # Nothing criminal, and no port beside another, unless asked for.
    assert not any(CATALOGUE[step.site.facility_id].economy == "Contraband" for step in solution.new_sites)
    assert not any(step.role == "nested_port" for step in solution.new_sites)


def test_each_step_says_what_it_adds_and_what_it_earns():
    problem, ref = real(HR_W)
    solution = solve(problem, Options(targets=hr_w_targets(ref)))
    steps, ports = confirm(problem, solution)
    world_3 = solution.targets[0].site_id
    hubs = [step for step in solution.new_sites
            if step.site.facility_id == "refinery" and step.site.body_ref == ref["3"]]
    assert hubs
    for hub in hubs:
        (strong,) = [item for item in hub.adds if item.port_site_id == world_3 and item.link == "strong"]
        # The engine's own item for that hub at that port.
        refinery = next(economy for economy in ports[world_3].economies if economy.name == "Refinery")
        (item,) = [item for item in refinery.items if hub.site.site_id in item.source_site_ids]
        assert (strong.economy, strong.strength) == ("Refinery", item.value)
        # A Refinery Hub takes 9,919 t of cargo, by Plan's figure for one.
        assert (hub.t2, hub.t3, hub.tonnes) == (-1, 1, 9919)
    for step in solution.new_sites:
        result = steps[step.site.site_id]
        assert (step.t2, step.t3) == (result.reward_t2 - result.cost_t2, result.reward_t3 - result.cost_t3)
        assert step.tonnes == facility_cargo(step.site.facility_id).cargo.tonnes
    assert solution.tonnes == sum(step.tonnes for step in solution.new_sites)


def test_a_port_can_be_named_by_its_site_or_by_its_body():
    problem, ref = real(PRAEA)
    by_body = solve(problem, Options(targets=(Target("HighTech", body_ref=ref["4"]),), fill=True))
    by_site = solve(problem, Options(targets=(Target("HighTech", site_id=by_body.targets[0].site_id),), fill=True))
    confirm(problem, by_body)
    assert by_site.targets[0].site_id == by_body.targets[0].site_id
    assert by_site.targets[0].economies == by_body.targets[0].economies


def test_the_ground_port_below_an_orbital_one_can_be_a_target():
    problem, ref = real(PRAEA)
    # Body 2 has no port. Asked for both, the solver founds one in orbit and
    # one on the ground; the ground one is then the planetary port.
    solution = solve(problem, Options(targets=(
        Target("Industrial", body_ref=ref["2"], port="orbital"),
        Target("Refinery", body_ref=ref["2"], port="surface"))))
    _, ports = confirm(problem, solution)
    orbital, ground = solution.targets
    assert (ports[orbital.site_id].role, ports[ground.site_id].role) == ("main", "remaining_planetary")
    assert strongest_first(orbital, "Industrial") and strongest_first(ground, "Refinery")
    # Asked for the ground port alone, nothing is put in orbit above it.
    alone = solve(problem, Options(targets=(Target("Refinery", body_ref=ref["2"], port="surface"),)))
    _, ports = confirm(problem, alone)
    assert ports[alone.targets[0].site_id].role == "main"
    assert not any(step.role == "port" and step.site.slot_kind == "orbital" and step.site.body_ref == ref["2"]
                   for step in alone.new_sites)


def test_an_asteroid_belt_takes_only_an_asteroid_base():
    problem, ref = without_ports_at_the_star()
    solution = solve(problem, Options(targets=(Target("Extraction", body_ref=ref["A Belt"]),)))
    confirm(problem, solution)
    at_belt = [step for step in solution.new_sites if step.site.body_ref == ref["A Belt"]]
    assert [(step.site.facility_id, step.role) for step in at_belt] == [("asteroid_base", "port")]
    assert strongest_first(solution.targets[0], "Extraction")


def test_a_belts_base_has_the_strong_links_of_what_is_built_at_its_star():
    problem, ref = without_ports_at_the_star()
    solution = solve(problem, Options(targets=(Target("Extraction", body_ref=ref["A Belt"]),)))
    _, ports = confirm(problem, solution)
    at_the_star = {step.site.site_id for step in solution.new_sites if step.site.body_ref == ref["star"]}
    linked = {source for economy in ports[solution.targets[0].site_id].economies for item in economy.items
              if item.kind == "strong_link" for source in item.source_site_ids}
    assert at_the_star and linked == at_the_star


def test_the_order_of_the_bodies_does_not_matter_to_a_star_and_its_belts():
    problem, ref = without_ports_at_the_star()
    star, belts = ref["star"], (ref["A Belt"], ref["B Belt"])
    options = Options(targets=(Target("Extraction", body_ref=ref["A Belt"]),))

    def answer(first: tuple[str, ...]):
        """The same task with these bodies at the front of the list."""
        def order(body):
            return first.index(body.body_ref) if body.body_ref in first else len(first)

        turned = replace(problem, bodies=tuple(sorted(problem.bodies, key=order)),
                         economy_bodies=tuple(sorted(problem.economy_bodies, key=order)))
        assert tuple(body.body_ref for body in turned.economy_bodies[:len(first)]) == first
        solution = solve(turned, options)
        confirm(turned, solution)
        return solution.tonnes, solution.points_after, dict(solution.targets[0].economies), dict(solution.targets[0].weak)

    as_sent = answer(())
    assert as_sent[3]
    assert answer((star, *belts)) == answer((*belts, star)) == answer(belts) == as_sent


def test_a_weak_link_is_worth_the_same_wherever_the_belts_stand_in_the_list():
    star, world = EconomyBody("star", kind="other_star"), EconomyBody("world", "star", kind="rocky_body")
    belts = [EconomyBody(name, "star", has_rings=True, counts_at="star") for name in ("a", "b")]
    for bodies in itertools.permutations((star, world, *belts)):
        assert Probes(bodies, EconomySystem("pristine")).weak() == 5
    # A star and its belts are one place: no weak link can be there.
    assert Probes((star, *belts), EconomySystem("pristine")).weak() == 0


def test_a_star_and_its_belts_have_one_leading_port():
    problem, ref = real(PRAEA)
    # The star has a port, so what is asked of its belt is asked of that port,
    # and no base is put in the belt to take its place.
    solution = solve(problem, Options(targets=(Target("Extraction", body_ref=ref["A Belt"]),), fill=True))
    confirm(problem, solution)
    belts = {ref["A Belt"], ref["B Belt"]}
    assert (solution.targets[0].site_id, solution.targets[0].body_ref) == ("site-02", ref["star"])
    assert not any(step.site.body_ref in belts for step in solution.new_sites)
    # With none there yet, one belt gets a base and the other stays empty.
    problem, ref = without_ports_at_the_star()
    solution = solve(problem, Options(fill=True))
    confirm(problem, solution)
    assert [step.site.facility_id for step in solution.new_sites if step.site.body_ref in belts] == ["asteroid_base"]


@pytest.mark.parametrize("base", [True, False])
@pytest.mark.parametrize("beside", [None, "orbital_outpost_military", "coriolis_station", "orbis_t3"])
@pytest.mark.parametrize("nested", [True, False])
def test_the_solver_and_plan_agree_on_a_star_with_a_base_in_its_belt(base, beside, nested):
    """Whatever stands at the star and in its belt, with room for more at both:
    ``solve`` gives no answer that Plan's engine does not confirm."""
    problem, ref = without_ports_at_the_star()
    standing = [Site("base", "asteroid_base", ref["A Belt"], "orbital", "complete")] if base else []
    standing += [Site("beside", beside, ref["star"], "orbital", "complete")] if beside else []
    standing.append(Site("farm", "orbital_installation_space_farm", ref["star"], "orbital", "complete"))
    problem = replace(problem, sites=(*problem.sites, *standing), bodies=tuple(
        replace(body, orbital_slots=5) if body.body_ref == ref["star"] else body for body in problem.bodies))
    for place, may_demolish in (("star", False), ("A Belt", True)):
        solution = solve(problem, Options(targets=(Target("Agriculture", body_ref=ref[place]),),
                                          nested_ports=nested, may_demolish=may_demolish))
        _, ports = confirm(problem, solution) if not may_demolish else (None, {port.site_id: port for port in (
            evaluate_economies(solution.sites, problem.economy_bodies, problem.system, "after_plan").ports)})
        # The farm is a strong link for the one that leads, wherever that stands.
        leads = ports[solution.targets[0].site_id]
        assert leads.role == "main" and leads.body_ref in (ref["star"], ref["A Belt"])
        assert sum(port.role == "main" and port.body_ref in (ref["star"], ref["A Belt"], ref["B Belt"])
                   for port in ports.values()) == 1


# -- points and order --------------------------------------------------------------


def test_points_below_zero_stop_only_the_steps_that_spend_them():
    problem, ref = real(PRAEA)
    # At body 14 b the standing planetary Industrial outpost reads 0.9 with the
    # system's pristine reserves (rulebook release edfinder.2: a specialised
    # port's own economy takes the reserve boost), so a Refinery lead of 1.0
    # is out of reach there: the most the plan's links give is 0.95.
    targets = (Target("Refinery", "Industrial", body_ref=ref["14 b"], lead=0.9),
               Target("Tourism", "Agriculture", body_ref=ref["7"]),
               Target("Agriculture", "Tourism", body_ref=ref["6"]))
    solution = solve(problem, Options(targets=targets))
    steps, _ = confirm(problem, solution)
    # Its standing sites earn fewer T3 points than its big ports cost, so T3
    # starts below zero.
    assert solution.points_before == (3, -9)
    below_zero = [step for step in solution.new_sites if steps[step.site.site_id].t3_before < 0]
    assert below_zero and all(steps[step.site.site_id].cost_t3 == 0 for step in below_zero)
    assert all(not result.short_by for result in solution.targets)


def test_big_ports_are_paid_for_in_order_at_their_rising_cost():
    problem, ref = without_ports_at_the_star()
    # A port at the belt and one in orbit of world 14 e, and no small ones: the belt takes
    # only an asteroid base. Three big ports stand already.
    small = frozenset(facility_id for facility_id, template in CATALOGUE.items()
                      if template.is_port and not is_big_port(facility_id))
    solution = solve(problem, Options(fill=True, max_big_ports=2, forbid=small, targets=(
        Target("Extraction", body_ref=ref["A Belt"]), Target("Industrial", body_ref=ref["14 e"], port="orbital"))))
    steps, _ = confirm(problem, solution)
    big = [step.site for step in solution.new_sites if is_big_port(step.site.facility_id)]
    assert sorted(site.body_ref for site in big) == sorted([ref["A Belt"], ref["14 e"]])
    assert [(steps[site.site_id].counted_port_number, steps[site.site_id].cost_t2) for site in big] == [(4, 7), (5, 9)]
    # They come last, after everything that earns the points they cost.
    assert [step.site for step in solution.new_sites[-2:]] == big
    # Every free slot whose count is known is used, 45 in orbit and 37 on the
    # ground, but the other belt's.
    assert len(solution.new_sites) == 82 and solution.proven


def test_with_big_ports_off_none_is_built():
    problem, ref = real(PRAEA)
    solution = solve(problem, Options(fill=True, big_ports=False))
    confirm(problem, solution)
    assert not any(is_big_port(step.site.facility_id) for step in solution.new_sites)
    # The two belt slots stay empty: nothing else may go there.
    assert len(solution.new_sites) == 79


def test_a_build_comes_after_what_it_needs():
    problem, ref = real(HR_W)
    # The primary port, a scientific outpost, has two free slots in orbit. In
    # orbit only a Military Installation or a Security Station adds Military,
    # and each needs something else built first.
    solution = solve(problem, Options(targets=(Target("Military", body_ref=ref["15 b"]),)))
    confirm(problem, solution)
    assert strongest_first(solution.targets[0], "Military") and not solution.targets[0].short_by
    built = [step.site.facility_id for step in solution.new_sites]
    assert {"orbital_installation_military", "orbital_installation_security_station"} & set(built)
    have = {site.facility_id for site in solution.sites if site.status in ("complete", "building")}
    for facility_id in built:
        assert all(group & have for group in prerequisites_for(facility_id)), facility_id
        have.add(facility_id)
    # Steps that cost nothing come first: they earn what the others spend.
    spends = [bool(CATALOGUE[facility_id].yellow_cp_cost) for facility_id in built
              if not is_big_port(facility_id)]
    assert spends == sorted(spends)


def test_a_wrong_order_is_refused_and_no_plan_is_given(monkeypatch):
    problem, ref = real(HR_W)
    in_order = solving.build_order
    monkeypatch.setattr(solving, "build_order", lambda *given: in_order(*given)[::-1])
    # Backwards, the facilities that spend T2 points come before those that
    # earn them, and Plan blocks one: the solver must not pass that on.
    with pytest.raises(Disagreement, match="Plan does not pass the step"):
        solve(problem, Options(targets=hr_w_targets(ref)))


# -- what is kept ------------------------------------------------------------------


def test_planned_sites_are_kept_when_asked_and_built_around():
    problem, ref = real(PRAEA)
    targets = (Target("Tourism", "Agriculture", body_ref=ref["7"]), Target("HighTech", body_ref=ref["4"]))
    solution = solve(problem, Options(targets=targets, keep_planned=True))
    steps, _ = confirm(problem, solution)
    assert solution.set_aside == () and solution.sites[:len(problem.sites)] == problem.sites
    # Six of the member's own steps are blocked in Plan. They are left as
    # they are, and nothing new is put in the slots they mean to take.
    assert len(solution.blocked_kept) == 6
    assert all(steps[site_id].result == "BLOCKED" for site_id in solution.blocked_kept)
    taken = Counter((site.body_ref, site.slot_kind) for site in solution.sites if site.status != "demolished")
    slots = {(body.body_ref, kind): count for body in problem.bodies
             for kind, count in (("orbital", body.orbital_slots), ("surface", body.surface_slots))}
    for step in solution.new_sites:
        place = (step.site.body_ref, step.site.slot_kind)
        assert taken[place] <= slots[place], place
    assert solution.points_before == (5, 6)


# -- options -----------------------------------------------------------------------


def test_ground_slots_that_are_predictions_are_used_as_guesses_or_left():
    data = json.loads((FIXTURES / f"{HR_W}.json").read_text(encoding="utf-8"))
    # As if no ground count had been read in the game: the page then sends
    # its own prediction for every body that can be landed on.
    for body in data["plan"]["bodies"]:
        if body["body_ref"] in data["surface_predictions"]:
            body["surface_slots"] = data["surface_predictions"][body["body_ref"]]
    data["predicted_surface_slots"] = sorted(data["surface_predictions"])
    problem = problem_from_json({key: data[key] for key in ("plan", "predicted_surface_slots", "body_names")})
    ref = {label: found for found, label in problem.body_names.items()}

    guessing = solve(problem, Options(targets=hr_w_targets(ref)))
    confirm(problem, guessing)
    on_ground = [step for step in guessing.new_sites if step.site.slot_kind == "surface"]
    assert on_ground and all(step.on_predicted_slots for step in on_ground)
    assert not any(step.on_predicted_slots for step in guessing.new_sites if step.site.slot_kind == "orbital")

    careful = solve(problem, Options(targets=hr_w_targets(ref), use_predicted_slots=False))
    confirm(problem, careful)
    assert careful.new_sites and all(step.site.slot_kind == "orbital" for step in careful.new_sites)


def test_slots_counted_in_the_game_are_used_before_guesses():
    data = json.loads((FIXTURES / f"{HR_W}.json").read_text(encoding="utf-8"))
    # Worlds 10 to 16 and world 1 have moons that can be landed on; say that
    # only their ground counts are predictions (15 b, where the primary port
    # is, keeps its count).
    guessed = sorted(ref for ref in data["surface_predictions"]
                     if data["body_names"][ref].startswith("1") and data["body_names"][ref] != "15 b")
    assert len(guessed) == 27
    for body in data["plan"]["bodies"]:
        if body["body_ref"] in guessed:
            body["surface_slots"] = data["surface_predictions"][body["body_ref"]]
    data["predicted_surface_slots"] = guessed
    problem = problem_from_json({key: data[key] for key in ("plan", "predicted_surface_slots", "body_names")})
    ref = {label: found for found, label in problem.body_names.items()}
    solution = solve(problem, Options(targets=hr_w_targets(ref)))
    confirm(problem, solution)
    # There is room enough on counted slots for all that is worth building.
    assert solution.new_sites and not any(step.on_predicted_slots for step in solution.new_sites)
    assert not {step.site.body_ref for step in solution.new_sites if step.site.slot_kind == "surface"} & set(guessed)
    # Only when every slot is to be filled are the guessed ones used.
    filled = solve(problem, Options(targets=hr_w_targets(ref), fill=True))
    confirm(problem, filled)
    on_guesses = [step for step in filled.new_sites if step.on_predicted_slots]
    assert on_guesses and {step.site.body_ref for step in on_guesses} <= set(guessed)
    assert all(step.site.slot_kind == "surface" for step in on_guesses)


def test_a_port_that_is_not_a_target_keeps_its_strongest_economy_ahead():
    problem, ref = real(HR_W)
    standing = tuple(site for site in problem.sites if site.status != "planned")

    def leads(sites) -> dict[str, tuple[str, float]]:
        """Each leading port's strongest economy, and how far ahead it is."""
        found = {}
        for port in evaluate_economies(sites, problem.economy_bodies, problem.system, "after_plan").ports:
            if port.role in ("main", "remaining_planetary"):
                first, *rest = port.economies
                found[port.site_id] = (first.name, round(first.strength - (rest[0].strength if rest else 0), 2))
        return found

    before = leads(standing)
    solution = solve(problem, Options(targets=hr_w_targets(ref)))
    confirm(problem, solution)
    after = leads(solution.sites)
    targets = {result.site_id for result in solution.targets}
    others = [site_id for site_id in before if site_id not in targets]
    assert len(others) == 3
    for site_id in others:
        name, gap = before[site_id]
        assert after[site_id][0] == name and after[site_id][1] >= min(gap, 0.05), site_id
    # Left unprotected, the same aim is met by weak links that eat into a
    # port's lead: here the primary port's High Tech.
    loose = solve(problem, Options(targets=hr_w_targets(ref), protect_other_ports=False))
    confirm(problem, loose)
    eaten = leads(loose.sites)
    assert any(eaten[site_id][1] < min(before[site_id][1], 0.05) or eaten[site_id][0] != before[site_id][0]
               for site_id in others)


# -- how far ahead is enough: what real ports sell (docs/development/what-ports-sell.md) ---


def what_ports_sell(problem, sites) -> dict[str, tuple[tuple[str, ...], frozenset[str]]]:
    """For each port of a finished plan, the economies that decide what it
    sells and the goods it is sure to sell, by Plan's own table of them."""
    kinds = {site.site_id: site.slot_kind for site in sites}
    found = {}
    for port in evaluate_economies(sites, problem.economy_bodies, problem.system, "after_plan").ports:
        goods = goods_of(port, kinds[port.site_id])
        found[port.site_id] = (goods.deciding, frozenset(goods.having("sells")))
    return found


@pytest.mark.parametrize(("body", "economy", "found_before", "builds"), [
    # What a lead of 50 points could not find, and now is there.
    ("10 a", "Agriculture", False, 44),
    ("6", "Military", False, 11),
    # And what it hauled far more for.
    ("14 b", "Industrial", True, 7),
    ("6", "HighTech", True, 6),
    ("3", "Agriculture", True, 3),
])
def test_a_clear_lead_is_enough_and_the_port_sells_the_same(body, economy, found_before, builds):
    problem, ref = real(PRAEA)
    target = (Target(economy, body_ref=ref[body]),)
    before, after = (solve_stops(problem, Options(targets=target, lead=lead)) for lead in (0.5, 0.05))
    cheapest = after.stops[0].solution
    confirm(problem, cheapest)
    assert after.missed == 0 and len(cheapest.new_sites) == builds
    decide, sells = what_ports_sell(problem, cheapest.sites)[cheapest.targets[0].site_id]
    assert decide[0] == economy
    assert (before.missed == 0) == found_before
    if not found_before:
        return
    dear = before.stops[0].solution
    assert len(dear.new_sites) > builds and dear.tonnes > cheapest.tonnes
    # Every good that economy makes there is on sale either way.
    kind = next(site.slot_kind for site in cheapest.sites if site.site_id == cheapest.targets[0].site_id)
    made = {symbol for symbol, good in all_goods().items() if economy in good.rule(kind).made_by}
    dearer = what_ports_sell(problem, dear.sites)[dear.targets[0].site_id][1]
    assert dearer & made <= sells and sells & made


def test_where_it_cannot_be_the_strongest_the_second_place_will_do():
    problem, ref = real(PRAEA)
    # The port at the star starts with High Tech, which nothing else passes.
    found = solve_stops(problem, Options(targets=(Target("Tourism", body_ref=ref["star"]),)))
    assert found.complete and found.missed == 0
    for stop in found.stops:
        confirm(problem, stop.solution)
        (port,) = stop.solution.targets
        assert port.target.second_will_do and port.second_to == "HighTech" and not port.short_by
        assert strongest_first(port, "HighTech", "Tourism")
        assert what_ports_sell(problem, stop.solution.sites)[port.site_id][0] == ("HighTech", "Tourism")
    # Coming as near as can be to first place took 45 builds and 203,439 t,
    # for no more goods.
    first = found.stops[0].solution
    assert (len(first.new_sites), first.tonnes) == (25, 78_309)
    assert stops_to_json(found)["stops"][0]["targets"][0]["second_to"] == "HighTech"
    # Where it cannot be even that, the range comes as near as it can to first.
    found = solve_stops(problem, Options(targets=(Target("Tourism", body_ref=ref["4"]),)))
    (port,) = found.stops[0].solution.targets
    assert found.missed > 0 and port.short_by and port.second_to is None and not port.target.second_will_do


def test_a_miss_that_no_build_changes_is_counted_too():
    problem, ref = real(HR_W)
    # Every slot is to stay empty: the port on world 3 keeps what it has.
    empty = {(body.body_ref, kind): 99 for body in problem.bodies for kind in ("orbital", "surface")}
    found = solve_stops(problem, Options(targets=(Target("Military", body_ref=ref["3"]),), keep_free=empty))
    (stop,) = found.stops
    assert stop.solution.new_sites == () and stop.solution.targets[0].short_by
    assert found.missed > 0


@pytest.mark.parametrize("economy", ["HighTech", "Military", "Agriculture"])
def test_a_port_founded_for_a_market_has_one(economy):
    """A Scientific, Military or criminal outpost that is not the system's
    first port may open with no market. Nothing in this system opens one yet,
    so where one is founded, what opens it is built too."""
    problem, ref = real(HR_W)
    options = Options(targets=(Target(economy, body_ref=ref["2"]),))
    solutions = [solve(problem, options), *(stop.solution for stop in solve_stops(problem, options).stops)]
    for solution in solutions:
        confirm(problem, solution)
        ports = evaluate_economies(solution.sites, problem.economy_bodies, problem.system, "after_plan").ports
        counted = [site for site in solution.sites if site.status != "demolished"]
        assert solution.targets[0].site_id not in closed_markets(counted, ports, problem.sites[0].site_id)
        assert not solution.targets[0].short_by


@pytest.mark.parametrize("name", [HR_W, PRAEA])
def test_the_two_economies_that_decide_at_every_other_port_stay(name):
    problem, ref = real(name)
    standing = tuple(site for number, site in enumerate(problem.sites) if number == 0 or site.status != "planned")
    before = what_ports_sell(problem, standing)
    leading = {port.site_id for port in evaluate_economies(
        standing, problem.economy_bodies, problem.system, "after_plan").ports
        if port.role in ("main", "remaining_planetary")}
    body = "3" if name == HR_W else "7"
    for economy in ("Refinery", "Agriculture", "Industrial"):
        for fill in (False, True):
            solution = solve(problem, Options(targets=(Target(economy, body_ref=ref[body]),), fill=fill))
            after = what_ports_sell(problem, solution.sites)
            for site_id in leading - {solution.targets[0].site_id}:
                # (Two that are level now have no place to keep.)
                assert set(before[site_id][0]) <= set(after[site_id][0]), (economy, fill, site_id)


def test_cargo_counts_against_a_build_and_a_budget_in_tonnes_is_kept_to():
    problem, ref = real(HR_W)
    free = solve(problem, Options(targets=hr_w_targets(ref)))
    confirm(problem, free)
    # Left to itself it founds world 2's port as a small outpost (18,473 t).
    # A planetary port there would be stronger, at 216,030 t: not worth it.
    assert free.tonnes > 150_000
    assert not any(is_big_port(step.site.facility_id) for step in free.new_sites)
    tight = solve(problem, Options(targets=hr_w_targets(ref), budget=150_000))
    confirm(problem, tight)
    assert tight.new_sites and tight.tonnes <= 150_000
    assert all(not result.short_by for result in tight.targets)
    # With cargo weighed ten times as heavily, less is worth hauling.
    dear = solve(problem, Options(targets=hr_w_targets(ref), cost_weight=0.05))
    confirm(problem, dear)
    assert dear.tonnes < free.tonnes
    # And weighed at nothing, strength is all that counts: more is hauled.
    cheap = solve(problem, Options(targets=hr_w_targets(ref), cost_weight=0.0))
    confirm(problem, cheap)
    assert cheap.tonnes > free.tonnes
    assert cheap.targets[0].economies["Extraction"] >= free.targets[0].economies["Extraction"]
    # World 2 has no port, and none can be founded for nothing.
    with pytest.raises(NoPlan, match="No layout meets everything asked for"):
        solve(problem, Options(targets=hr_w_targets(ref), budget=0))


def test_forbidden_and_criminal_facilities():
    problem, ref = real(PRAEA)
    target = (Target("Contraband", body_ref=ref["9"]),)
    lawful = solve(problem, Options(targets=target))
    confirm(problem, lawful)
    assert not lawful.new_sites and lawful.targets[0].short_by
    criminal = solve(problem, Options(targets=target, criminal=True, protect_other_ports=False))
    confirm(problem, criminal)
    assert {step.site.facility_id for step in criminal.new_sites} >= {"orbital_installation_pirate_base"}
    assert strongest_first(criminal.targets[0], "Contraband") and not criminal.targets[0].short_by
    without = solve(problem, Options(targets=target, criminal=True, forbid=frozenset({"orbital_installation_pirate_base"})))
    confirm(problem, without)
    assert "orbital_installation_pirate_base" not in {step.site.facility_id for step in without.new_sites}


def test_a_small_port_beside_another_only_when_allowed():
    problem, ref = real(PRAEA)
    # Body 9's port is an industrial outpost in orbit. No facility adds
    # Industrial from orbit; an industrial outpost nested beside it does.
    target = (Target("Industrial", body_ref=ref["9"]),)
    # An outpost takes 18,473 t, which what it adds here is not worth: with
    # cargo at its usual weight none is built, even when allowed.
    weighed = solve(problem, Options(targets=target, nested_ports=True))
    confirm(problem, weighed)
    assert not any(step.role == "nested_port" for step in weighed.new_sites)
    # So ask for strength whatever it takes to haul.
    plain = solve(problem, Options(targets=target, cost_weight=0.0))
    nested = solve(problem, Options(targets=target, cost_weight=0.0, nested_ports=True))
    _, ports = confirm(problem, nested)
    beside = [step for step in nested.new_sites if step.role == "nested_port"]
    assert beside and all(ports[step.site.site_id].role == "converted" for step in beside)
    assert ("orbital_outpost_industrial", ref["9"]) in {(step.site.facility_id, step.site.body_ref) for step in beside}
    assert nested.targets[0].economies["Industrial"] > plain.targets[0].economies["Industrial"]
    # What a second port in orbit sends has been measured in the game (EV-0009);
    # the solution passes on a note against those on the ground only.
    noted = {note["site_id"] for note in nested.notes if note["code"] == "converted_port_links_not_measured"}
    assert not noted & {step.site.site_id for step in beside if step.site.slot_kind == "orbital"}
    assert not any(step.role == "nested_port" for step in plain.new_sites)


def test_filling_uses_every_free_slot_and_still_serves_the_targets():
    problem, ref = real(HR_W)
    solution = solve(problem, Options(targets=hr_w_targets(ref), fill=True))
    confirm(problem, solution)
    # 65 free slots in orbit and 92 on the ground.
    assert len(solution.new_sites) == 157 and solution.proven
    assert all(not result.short_by for result in solution.targets)


def test_the_same_request_gives_the_same_answer():
    problem, ref = real(HR_W)
    options = Options(targets=hr_w_targets(ref))
    first, second = (solution_to_json(solve(problem, options)) for _ in range(2))
    del first["seconds"], second["seconds"]
    assert first == second


def test_when_the_time_runs_out_the_best_found_so_far_is_given(monkeypatch):
    problem, ref = real(HR_W)
    really = highs.run
    monkeypatch.setattr(solving.highs, "run", lambda *given: (highs.TIME_LIMIT, really(*given)[1]))
    solution = solve(problem, Options(targets=hr_w_targets(ref)))
    confirm(problem, solution)
    assert solution.new_sites and solution.proven is False
    monkeypatch.setattr(solving.highs, "run", lambda *given: (highs.NOTHING_FOUND, []))
    with pytest.raises(NoPlan, match="within the time limit of 60 s"):
        solve(problem, Options(targets=hr_w_targets(ref)))


# -- the range of layouts, from the cheapest to the strongest (stops.py) ------------


def worth(solution) -> float:
    """What a layout is worth by the solver's aim, from Plan's own figures
    for its targets: the first economy in full, the second for half, and
    every other economy at that port against it for a quarter."""
    total = 0.0
    for result in solution.targets:
        for name, strength in result.economies.items():
            total += strength * (1.0 if name == result.target.first
                                 else 0.5 if name == result.target.second else -0.25)
    return round(total, 4)


def checked_range(problem, found):
    """Every stop confirmed by Plan's engine alone; least cargo first, each
    stop taking more cargo and worth more than the one before it, and
    saving at least a hundredth of the cargo of the one after it; and the
    two ends marked (the first is the cheapest unless a cheaper stop was
    left out for saving less than that)."""
    for stop in found.stops:
        confirm(problem, stop.solution)
    cargo = [stop.solution.tonnes for stop in found.stops]
    value = [worth(stop.solution) for stop in found.stops]
    assert cargo == sorted(set(cargo)) and value == sorted(set(value)), (cargo, value)
    assert all(later - earlier >= 0.01 * later for earlier, later in itertools.pairwise(cargo)), cargo
    first, last = found.stops[0], found.stops[-1]
    assert last.strongest and (first.cheapest or found.left_out)
    assert not any(stop.cheapest or stop.strongest for stop in found.stops[1:-1])
    assert all((stop.tonnes_a_hundredth is None) == (stop.cheapest or stop.strongest) for stop in found.stops)
    return first.solution, last.solution


def test_the_range_runs_from_the_cheapest_to_the_strongest_and_plan_confirms_every_stop():
    problem, ref = real(HR_W)
    targets = hr_w_targets(ref)
    found = solve_stops(problem, Options(targets=targets))
    assert found.complete and found.missed == 0 and len(found.stops) >= 5
    cheapest, strongest = checked_range(problem, found)
    for stop in found.stops:
        world_3, world_4, world_2 = stop.solution.targets
        assert stop.solution.proven and not (world_3.short_by or world_4.short_by or world_2.short_by)
        assert strongest_first(world_3, "Refinery", "Extraction")
        assert strongest_first(world_4, "Extraction") and strongest_first(world_2, "Extraction")

    # The cheapest is exact. A single solve that may spend one tonne less
    # cannot give every port its market.
    assert cheapest.tonnes == 41_153
    # What weak links give a port is told apart from the rest. At the
    # cheapest stop world 3's Refinery and Extraction owe them nothing, and its
    # Military is all theirs.
    world_3 = cheapest.targets[0]
    assert (world_3.economies["Refinery"], world_3.economies["Extraction"], world_3.economies["Military"]) == (
        2.4, 1.8, 0.15)
    assert dict(world_3.weak) == {"Military": 0.15}
    # At the strongest, with every slot in the system built on, weak links
    # are a large part of a mining port's figure, and add to all three.
    assert [result.weak[result.target.first] for result in strongest.targets] == [0.15, 3.85, 4.0]
    under = solve(problem, Options(targets=targets, budget=cheapest.tonnes - 1))
    assert any(result.short_by for result in under.targets)
    # So is the strongest. A single solve with cargo weighed at nothing is
    # worth exactly as much, and one tonne less buys a weaker layout.
    assert strongest.tonnes == 1_130_004
    assert worth(solve(problem, Options(targets=targets, cost_weight=0.0))) == worth(strongest)
    assert worth(solve(problem, Options(targets=targets, cost_weight=0.0,
                                        budget=strongest.tonnes - 1))) < worth(strongest)
    # The stop at the usual rate is what a single solve gives.
    single = solve(problem, Options(targets=targets))
    usual = next(stop.solution for stop in found.stops if stop.tonnes_a_hundredth == 200)
    assert (usual.tonnes, worth(usual)) == (single.tonnes, worth(single))


def test_with_fill_every_stop_uses_every_slot_that_can_be_used():
    problem, ref = real(HR_W)
    targets = hr_w_targets(ref)
    found = solve_stops(problem, Options(targets=targets, fill=True))
    assert found.complete and found.missed == 0 and len(found.stops) >= 3
    cheapest, strongest = checked_range(problem, found)
    for stop in found.stops:
        # 65 free slots in orbit and 92 on the ground, as a single solve fills.
        assert len(stop.solution.new_sites) == 157 and stop.solution.proven
        assert all(not result.short_by for result in stop.solution.targets)
    # The least cargo that fills the system and gives every port its market:
    # with one tonne less, a single solve leaves a slot empty or misses one.
    assert cheapest.tonnes == 724_133
    under = solve(problem, Options(targets=targets, fill=True, budget=cheapest.tonnes - 1))
    assert len(under.new_sites) < 157 or any(result.short_by for result in under.targets)
    # Here the strongest layout there is fills the system anyway.
    assert strongest.tonnes == 1_130_004
    assert strongest.tonnes == solve_stops(problem, Options(targets=targets)).stops[-1].solution.tonnes


def test_the_range_on_the_second_real_system():
    problem, ref = real(PRAEA)
    # (A Refinery lead of 1.0 at 14 b is out of reach since release
    # edfinder.2: see test_points_below_zero_stop_only_the_steps_that_spend_them.)
    targets = (Target("Refinery", "Industrial", body_ref=ref["14 b"], lead=0.9),
               Target("Tourism", "Agriculture", body_ref=ref["7"]),
               Target("Agriculture", "Tourism", body_ref=ref["6"]),
               Target("HighTech", body_ref=ref["4"]))
    for fill in (False, True):
        found = solve_stops(problem, Options(targets=targets, fill=fill))
        assert found.complete and found.missed == 0 and len(found.stops) >= 3
        checked_range(problem, found)
        assert all(not result.short_by for stop in found.stops for result in stop.solution.targets)
        assert len({len(stop.solution.new_sites) for stop in found.stops}) == 1 or not fill


def test_where_a_market_cannot_be_reached_every_stop_says_so_and_comes_as_near_as_can_be():
    problem, ref = real(HR_W)
    # World 3's Refinery cannot lead its Extraction by 20.
    targets = (Target("Refinery", "Extraction", body_ref=ref["3"], lead=20.0),)
    found = solve_stops(problem, Options(targets=targets))
    assert found.complete and found.missed > 0
    for stop in found.stops:
        confirm(problem, stop.solution)
        (world_3,) = stop.solution.targets
        assert "Refinery over Extraction" in world_3.short_by
    assert command.stops_in_words(problem, found, None)[1].startswith(
        "NOT REACHED by any layout: the markets asked for are missed by ")
    nearest = min(stop.solution.targets[0].short_by["Refinery over Extraction"] for stop in found.stops)
    # A single solve with cargo weighed at nothing comes no nearer.
    single = solve(problem, Options(targets=targets, cost_weight=0.0))
    assert single.targets[0].short_by["Refinery over Extraction"] >= nearest


def test_a_budget_holds_for_every_stop_and_none_left_means_one_stop():
    problem, ref = real(HR_W)
    found = solve_stops(problem, Options(targets=hr_w_targets(ref), budget=150_000))
    cheapest, strongest = checked_range(problem, found)
    assert cheapest.tonnes == 41_153 and 41_153 < strongest.tonnes <= 150_000
    assert all(not result.short_by for stop in found.stops for result in stop.solution.targets)

    # Praea's world 4 already sells High Tech first. With nothing to spend,
    # the only layout is to build nothing: one stop, which is both ends.
    problem, ref = real(PRAEA)
    found = solve_stops(problem, Options(targets=(Target("HighTech", body_ref=ref["4"]),), budget=0))
    (only,) = found.stops
    assert only.cheapest and only.strongest and only.solution.new_sites == () and only.solution.tonnes == 0
    confirm(problem, only.solution)
    words = command.stops_in_words(problem, found, None)
    assert words[0].startswith("1 stop: the cheapest layout is also the strongest, worked out in ")
    assert words[1] == "Stop 1, the cheapest and the strongest: 0 new builds, 0 t of cargo to haul."


def test_a_stop_that_saves_next_to_nothing_is_left_out(monkeypatch):
    # Praea's world 14 b, its port asked to sell mined goods first, with
    # every slot filled. (No layout gets it the full lead: every stop says so.)
    problem, ref = real(PRAEA)
    options = Options(targets=(Target("Extraction", body_ref=ref["14 b"]),), fill=True)
    found = solve_stops(problem, options)
    (only,) = found.stops
    assert found.left_out == 1 and only.strongest and not only.cheapest
    assert (only.solution.tonnes, len(only.solution.new_sites)) == (390_884, 79)
    confirm(problem, only.solution)
    words = command.stops_in_words(problem, found, None)
    assert words[0].startswith("1 stop: the strongest layout, worked out in ")
    assert words[1] == "1 cheaper stop is left out: it saved under 1% of the cargo of the next stronger one."
    assert stops_to_json(found)["left_out"] == 1

    # The stop left out is the cheapest way to fill the system: 49 t less, of
    # 390,884 t, for a weaker layout. With the rule off it is there, and the
    # strongest is the layout it was.
    monkeypatch.setattr(stops_module, "WORTH_SHOWING", 0.0)
    both = solve_stops(problem, options)
    cheapest, strongest = both.stops
    assert both.left_out == 0 and cheapest.cheapest and strongest.strongest
    assert (cheapest.solution.tonnes, strongest.solution.tonnes) == (390_835, 390_884)
    assert worth(cheapest.solution) < worth(strongest.solution) == worth(only.solution)
    assert command.stops_in_words(problem, both, None)[0].startswith("2 stops from the cheapest to the strongest")


def test_when_the_time_runs_out_the_stops_found_so_far_are_given(monkeypatch):
    problem, ref = real(HR_W)
    options = Options(targets=hr_w_targets(ref))
    really, runs = highs.run, []

    def three_runs_then_nothing(*given):
        runs.append(given)
        return really(*given) if len(runs) <= 3 else (highs.NOTHING_FOUND, [])

    # The first run finds how near the markets can be come; the next two
    # find the strongest layout, which is worked out first.
    monkeypatch.setattr(solving.highs, "run", three_runs_then_nothing)
    found = solve_stops(problem, options)
    assert found.complete is False and [stop.strongest for stop in found.stops] == [True]
    confirm(problem, found.stops[0].solution)
    assert command.stops_in_words(problem, found, None)[1] == (
        "The time ran out: these are the stops worked out before it did.")

    # A run that stopped at the time limit gives the best it found, not proven.
    monkeypatch.setattr(solving.highs, "run", lambda *given: (highs.TIME_LIMIT, really(*given)[1]))
    found = solve_stops(problem, options)
    assert found.stops and all(stop.solution.proven is False for stop in found.stops)
    for stop in found.stops:
        confirm(problem, stop.solution)
    assert command.stops_in_words(problem, found, None)[1].endswith(
        " (The time ran out on this one: the best found so far.)")

    monkeypatch.setattr(solving.highs, "run", lambda *given: (highs.NOTHING_FOUND, []))
    with pytest.raises(NoPlan, match="within the time limit of 60 s"):
        solve_stops(problem, options)


def test_the_range_refuses_what_it_cannot_take():
    problem, ref = real(HR_W)
    with pytest.raises(BadRequest, match="name at least one target"):
        solve_stops(problem, Options(fill=True))
    with pytest.raises(BadRequest, match="sets cost_weight itself"):
        solve_stops(problem, Options(targets=hr_w_targets(ref), cost_weight=0.01))
    with pytest.raises(BadRequest, match="Unknown economy 'Gold'"):
        solve_stops(problem, Options(targets=(Target("Gold", body_ref=ref["4"]),)))
    # World 2 has no port, and none can be founded for nothing.
    with pytest.raises(NoPlan, match="No layout meets everything asked for"):
        solve_stops(problem, Options(targets=hr_w_targets(ref), budget=0))


# -- what is refused ---------------------------------------------------------------


def test_requests_that_cannot_be_solved_are_refused_in_plain_words():
    problem, ref = real(PRAEA)
    barycentre = next(body.body_ref for body in problem.bodies if body.body_ref not in problem.body_names
                      or problem.body_names[body.body_ref].startswith("barycentre"))
    refused = [
        (Options(), "Nothing was asked for"),
        (Options(targets=(Target("Gold", body_ref=ref["4"]),)), "Unknown economy 'Gold'"),
        (Options(targets=(Target("Refinery", "Refinery", body_ref=ref["4"]),)), "must differ"),
        (Options(targets=(Target("Refinery"),)), "by site_id or by body_ref"),
        (Options(targets=(Target("Refinery", body_ref="nowhere"),)), "is not in the plan"),
        (Options(targets=(Target("Refinery", site_id="nothing"),)), "is not in the plan"),
        # site-03 is an outpost led by another port at its body; site-26 is planned.
        (Options(targets=(Target("HighTech", site_id="site-03"),)), "does not lead at its body"),
        (Options(targets=(Target("HighTech", site_id="site-26"),)), "was set aside"),
        (Options(targets=(Target("HighTech", body_ref=ref["4"]), Target("Military", body_ref=ref["4"]))),
         "Two targets name the same port"),
        (Options(targets=(Target("Refinery", body_ref=ref["2"]), Target("Industrial", body_ref=ref["2"], port="orbital"))),
         "has no port yet and more than one target"),
        # 14 b has a ground port only.
        (Options(targets=(Target("Refinery", body_ref=ref["14 b"], port="orbital"),)), "would take over"),
        (Options(targets=(Target("Refinery", body_ref=barycentre),)), "No port can be built"),
        (Options(fill=True, forbid=frozenset({"refinary"})), "Unknown facility in forbid: refinary"),
        (Options(fill=True, budget=-1), "cannot be below 0"),
    ]
    for options, words in refused:
        with pytest.raises(BadRequest, match=words):
            solve(problem, options)
    # A plan Plan itself refuses: no primary port.
    with pytest.raises(BadRequest, match="Plan refuses this plan: .*Primary Port"):
        solve(replace(problem, sites=()), Options(fill=True))


def test_a_request_is_read_strictly():
    good = request(PRAEA)
    problem = problem_from_json(good)
    assert problem.system_id64 == 5076786292249 and len(problem.sites) == 50
    assert [body.body_ref for body in problem.bodies] == [body.body_ref for body in problem.economy_bodies]
    for change, words in [
        ({"plan": None}, "plan must be an object"),
        ({"plan": {**good["plan"], "system_id64": "HR-W"}}, "must be the system's id64"),
        ({"plan": {**good["plan"], "bodies": [{"body_ref": "a", "orbital_slots": "two"}]}}, "must be a whole number"),
        ({"plan": {**good["plan"], "bodies": [{"body_ref": "a", "economy": {"tidally_locked": "yes"}}]}},
         "must be true or false"),
        ({"plan": {**good["plan"], "sites": [{"site_id": "x", "colour": "red"}]}}, "unknown field"),
        ({"predicted_surface_slots": ["nowhere"]}, "not in the plan"),
        ({"comment": "hello"}, "unknown field"),
    ]:
        with pytest.raises(BadRequest, match=words):
            problem_from_json({**good, **change})

    options = options_from_json({
        "targets": [{"body_ref": "b", "first": "Refinery", "second": "Extraction", "lead": 1}],
        "keep_planned": True, "budget": 150000, "cost_weight": 0.01, "forbid": ["asteroid_base"],
        "time_limit": 5, "threads": 2,
    })
    assert options == Options(
        targets=(Target("Refinery", "Extraction", body_ref="b", lead=1),), keep_planned=True, budget=150000,
        cost_weight=0.01, forbid=frozenset({"asteroid_base"}), time_limit=5, threads=2)
    # The defaults the owner chose on 8 December 2026, but for the lead: 5
    # points since 23 December, by what real ports sell.
    assert (Options().keep_planned, Options().lead, Options().use_predicted_slots) == (False, 0.05, True)
    assert options_from_json(None) == Options()
    for given, words in [
        ({"keep_planed": True}, "unknown field"),
        # Cargo is Plan's own figure for each facility; none is handed in.
        ({"costs": {"refinery": 9900}}, "unknown field"),
        ({"budget": -1}, "0 or more"),
        ({"fill": "yes"}, "true or false"),
        ({"targets": [{"first": "Refinery", "port": "sideways"}]}, "main, orbital or surface"),
        ({"time_limit": 0}, "0.1 or more"),
        ({"threads": 0}, "1 or more"),
    ]:
        with pytest.raises(BadRequest, match=words):
            options_from_json(given)


# -- as JSON, and from a command line ------------------------------------------------


def test_the_answer_as_json_goes_straight_back_into_plan():
    problem, ref = real(HR_W)
    solution = solve(problem, Options(targets=hr_w_targets(ref)))
    answer = json.loads(json.dumps(solution_to_json(solution)))
    assert answer["proven"] is True and answer["points_before"] == {"t2": 7, "t3": 1}
    assert len(answer["new_sites"]) == len(solution.new_sites)
    assert answer["tonnes"] == solution.tonnes == sum(step["tonnes"] for step in answer["new_sites"])
    assert {"site_id", "facility_id", "body_ref", "slot_kind", "role", "on_predicted_slots", "t2", "t3",
            "tonnes", "adds", "stats"} == set(answer["new_sites"][0])
    assert [target["first"] for target in answer["targets"]] == ["Refinery", "Extraction", "Extraction"]
    # Its sites are the page's own shape: put back into the request, Plan
    # evaluates them as the solver said.
    again = request(HR_W)
    again["plan"]["sites"] = answer["plan_sites"]
    evaluation = evaluate_plan(Plan(problem.system_id64, problem.bodies, problem_from_json(again).sites))
    assert {"t2": evaluation.after_plan.t2, "t3": evaluation.after_plan.t3} == answer["points_after"]
    assert evaluation.summary["BLOCKED"] == evaluation.summary["NEEDS_INFO"] == 0


def test_the_command_solves_a_request_and_prints_only_its_own_words(tmp_path, capfd):
    asking = request(HR_W)
    ref = {label: found for found, label in asking["body_names"].items()}
    asking["options"] = {"targets": [{"body_ref": ref["3"], "first": "Refinery", "second": "Extraction"}]}
    path, out = tmp_path / "request.json", tmp_path / "result.json"
    path.write_text(json.dumps(asking), encoding="utf-8")

    assert command.main(["solve", str(path), "--out", str(out)]) == 0
    printed = capfd.readouterr().out
    assert "No better layout exists for what was asked." in printed
    assert "Target at 3 (port site-07), asked for Refinery, then Extraction:" in printed
    assert " t of cargo to haul. " in printed.splitlines()[0]
    assert "Surface - Hub - Refinery at 3 (ground) [-1 T2, +1 T3, 9,919 t]" in printed
    assert printed.rstrip().endswith(f"DONE: the result is also in {out}.")
    # HiGHS's own start-up line goes to the error stream, not into the answer.
    assert "HiGHS" not in printed
    written = json.loads(out.read_text(encoding="utf-8"))

    assert command.main(["solve", str(path), "--json"]) == 0
    as_json = json.loads(capfd.readouterr().out)
    del written["seconds"], as_json["seconds"]
    assert as_json == written and written["new_sites"]


def test_the_range_as_json_and_from_the_command(tmp_path, capfd):
    asking = request(HR_W)
    ref = {label: found for found, label in asking["body_names"].items()}
    asking["options"] = {"targets": [
        {"body_ref": ref["3"], "first": "Refinery", "second": "Extraction"},
        {"body_ref": ref["4"], "first": "Extraction"}, {"body_ref": ref["2"], "first": "Extraction"}]}
    path, out = tmp_path / "request.json", tmp_path / "result.json"
    path.write_text(json.dumps(asking), encoding="utf-8")

    assert command.main(["stops", str(path), "--plan", "1", "--out", str(out)]) == 0
    printed = capfd.readouterr().out
    lines = printed.splitlines()
    written = json.loads(out.read_text(encoding="utf-8"))
    count = len(written["stops"])
    assert lines[0].startswith(f"{count} stops from the cheapest to the strongest, worked out in ")
    assert lines[1] == "Stop 1, the cheapest: 4 new builds, 41,153 t of cargo to haul."
    assert lines[2].startswith("    3: Refinery 2.40, Extraction 1.80")
    assert f"Stop {count}, the strongest: 157 new builds, 1,130,004 t of cargo to haul." in lines
    assert "Stop 1 in full:" in lines and "Build in this order:" in lines
    assert printed.rstrip().endswith(f"DONE: the result is also in {out}.")
    assert "HiGHS" not in printed

    # As plain data: each stop is a solution with its marks, and its sites go
    # straight back into Plan's check.
    assert set(written) == {"complete", "seconds", "missed", "missed_floors", "left_out", "stops"}
    assert written["complete"] is True and written["missed"] == 0 and written["left_out"] == 0
    first, last = written["stops"][0], written["stops"][-1]
    assert (first["cheapest"], first["strongest"], first["tonnes_a_hundredth"]) == (True, False, None)
    assert first["targets"][0]["weak"] == {"Military": 0.15}
    assert (last["cheapest"], last["strongest"], last["tonnes"]) == (False, True, 1_130_004)
    assert [stop["tonnes_a_hundredth"] for stop in written["stops"][1:-1]] == sorted(
        stop["tonnes_a_hundredth"] for stop in written["stops"][1:-1])
    problem, _ = real(HR_W)
    for stop in written["stops"]:
        again = request(HR_W)
        again["plan"]["sites"] = stop["plan_sites"]
        evaluation = evaluate_plan(Plan(problem.system_id64, problem.bodies, problem_from_json(again).sites))
        assert {"t2": evaluation.after_plan.t2, "t3": evaluation.after_plan.t3} == stop["points_after"]
        assert evaluation.summary["BLOCKED"] == evaluation.summary["NEEDS_INFO"] == 0

    # The same request gives the same range: printed as JSON, and asked for directly.
    assert command.main(["stops", str(path), "--json"]) == 0
    as_json = json.loads(capfd.readouterr().out)
    direct = json.loads(json.dumps(stops_to_json(solve_stops(problem, options_from_json(asking["options"])))))
    for answer in (written, as_json, direct):
        del answer["seconds"]
        for stop in answer["stops"]:
            del stop["seconds"]
    assert as_json == written == direct
    assert command.main(["stops", str(path), "--plan", str(count + 1)]) == 2
    assert capfd.readouterr().out == f"FAILED: --plan must be from 1 to {count}, the number of stops.\n"


def test_the_command_says_plainly_what_is_wrong(tmp_path, capfd):
    assert command.main(["solve", str(tmp_path / "missing.json")]) == 2
    assert capfd.readouterr().out.startswith("FAILED: ")
    path = tmp_path / "request.json"
    path.write_text(json.dumps(request(PRAEA)), encoding="utf-8")
    assert command.main(["solve", str(path)]) == 2
    assert capfd.readouterr().out == (
        "FAILED: Nothing was asked for: name at least one target or stat, or ask to fill every slot.\n")
    path.write_text("{", encoding="utf-8")
    assert command.main(["solve", str(path)]) == 2
    assert capfd.readouterr().out.startswith("FAILED: ")


def test_the_check_command_shows_the_solver_works_on_this_machine(capfd):
    assert command.main(["check"]) == 0
    printed = capfd.readouterr().out
    assert printed.startswith("DONE: the layout solver works on this machine. Python 3.")
    assert ", HiGHS 1." in printed and "Plan confirmed it." in printed and printed.count("\n") == 1
