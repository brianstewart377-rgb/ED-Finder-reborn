"""The layout solver on the twelve real fixture systems: whatever is asked of
it, its sums and Plan's engine come out the same.

The two systems of tests/test_layout_solver.py have counts read in the game
for every slot. These twelve have none, so they are solved as a member finds
a system nobody has surveyed: only the ground slots are known, from the Plan
page's own prediction, and every step on them is a guess. Their inputs are
made from the galaxy tables the way the Plan page makes them
(spansh_delta/speed_trial.py).

``solve`` refuses to return a plan Plan's engine does not confirm, so a
difference between the two fails here as ``Disagreement``; each answer is
then checked again with the engine alone (``confirm``).

Runs on PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

import os
import random
import sys
from pathlib import Path

os.environ.setdefault("CORS_ORIGINS", "https://layout-solver-test.invalid")

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "apps" / "importer" / "src"))

from edfinder_api.cpe import Body, Site  # noqa: E402
from edfinder_api.cpe.body_facts import ECONOMIES  # noqa: E402
from edfinder_api.layout_solver import Options, Problem, Target, solve  # noqa: E402
from spansh_delta import speed_trial  # noqa: E402
from tests.test_galaxy_scores import galaxy, template  # noqa: E402,F401
from tests.test_galaxy_update import SOL, fill_classes  # noqa: E402
from tests.test_layout_solver import confirm  # noqa: E402
from tests.test_reach import pi  # noqa: E402,F401


def as_found(inputs) -> Problem:
    """A system nobody has surveyed: no slot counted in the game, the Plan
    page's ground-slot predictions, and a first port at its main star."""
    star = next(ref for ref, row in inputs.rows.items() if row["is_main_star"])
    return Problem(
        system_id64=inputs.rows[star]["system_id64"],
        bodies=tuple(Body(body.body_ref, None, inputs.slots[body.body_ref],
                          inputs.rows[body.body_ref]["is_landable"], None) for body in inputs.bodies),
        economy_bodies=inputs.bodies,
        system=inputs.system,
        sites=(Site("first-port", "orbital_outpost_civilian", star, "orbital", "complete"),),
        predicted_surface=frozenset(ref for ref, slots in inputs.slots.items() if slots is not None),
    )


def test_on_every_real_system_the_solver_and_plan_agree(pi):  # noqa: F811
    # Every body on the Pi has its class (the copy filled them in).
    fill_classes(pi.connection, pi.schema, pi.records.values())
    chance = random.Random(8122026)
    solved = built = guesses = 0
    kinds = set()
    for system_id, rows in speed_trial.read(pi.connection, pi.schema, sorted(pi.records)).items():
        inputs = speed_trial.planner_inputs(rows)
        problem = as_found(inputs)
        with_ground = [body.body_ref for body in problem.bodies
                       if body.is_landable is True and (body.surface_slots or 0) >= 2]
        if not with_ground:
            continue
        kinds.update(body.kind for body in inputs.bodies if body.body_ref in with_ground)
        for _ in range(4):
            targets = []
            for ref in chance.sample(with_ground, min(len(with_ground), chance.randint(1, 3))):
                first, second = chance.sample(ECONOMIES, 2)
                targets.append(Target(first, second if chance.random() < 0.5 else None, body_ref=ref,
                                      lead=chance.choice((None, 0.0, 1.0))))
            options = Options(
                targets=tuple(targets),
                nested_ports=chance.random() < 0.5, big_ports=chance.random() < 0.7,
                criminal=chance.random() < 0.3, protect_other_ports=chance.random() < 0.7,
                fill=chance.random() < 0.25, max_big_ports=chance.randint(0, 4))
            solution = solve(problem, options)
            confirm(problem, solution)
            assert len(solution.targets) == len(targets), system_id
            solved += 1
            built += len(solution.new_sites)
            guesses += sum(step.on_predicted_slots for step in solution.new_sites)
        # Told not to build on guesses, there is nowhere to build at all.
        careful = solve(problem, Options(fill=True, use_predicted_slots=False))
        assert not careful.new_sites, system_id
    # Ten of the twelve have a body with two or more ground slots to build on.
    assert solved == 40 and built > 400 and guesses == built
    assert kinds == {"high_metal_content_world", "metal_rich_body", "rocky_body", "rocky_ice_body", "icy_body"}


def test_at_sol_s_best_refinery_body_each_hub_adds_what_find_says(pi):  # noqa: F811
    # "Refinery: strongest is Persephone (5 ground slots, up to 4.0)"
    # (tests/test_planner_rules_on_real_systems.py). Find counts a hub on
    # every ground slot below a port in orbit. Here no orbital slot is known,
    # so the port itself takes one of the five, and four hubs fit.
    fill_classes(pi.connection, pi.schema, pi.records.values())
    rows = speed_trial.read(pi.connection, pi.schema, [SOL])[SOL]
    inputs = speed_trial.planner_inputs(rows)
    problem = as_found(inputs)
    persephone = next(str(body["body_pk"]) for body in rows.bodies if body["name"] == "Persephone")
    find = next(body for body in speed_trial.facts_for(inputs) if body.body_ref == persephone)
    assert (find.ground_slots, find.ground_adds["Refinery"]) == (5, 0.8)

    solution = solve(problem, Options(targets=(Target("Refinery", body_ref=persephone),)))
    confirm(problem, solution)
    there = [step for step in solution.new_sites if step.site.body_ref == persephone]
    hubs = [step for step in there if step.site.facility_id == "refinery"]
    assert len(there) == 5 and len(hubs) == 4 and sum(step.role == "port" for step in there) == 1
    (target,) = solution.targets
    for hub in hubs:
        assert [(item.economy, item.strength, item.link) for item in hub.adds
                if item.port_site_id == target.site_id] == [("Refinery", find.ground_adds["Refinery"], "strong")]
    assert list(target.economies)[0] == "Refinery" and target.economies["Refinery"] >= 4 * find.ground_adds["Refinery"]
    assert not target.short_by
