"""Stat floors in Plan's layout solver (roadmap S4): "standard of living at
least 20", with or without a market asked for.

A stat is what the Summary says it is (cpe/stats.py), plain or with the
weighting of the first port and of later builds. What must hold: every layout
of the range reaches each stat asked for, or, where none can, comes as near as
any layout does and says by how much; the cheapest one takes the least cargo
that does it; and nothing changes for a request that asks for no stat.

The least and the most are checked against every layout there is, on small
random systems made up here, using Plan's engine and nothing of the solver's.
The other plans are the two real systems of test_layout_solver.py.

Needs no database.
"""
from __future__ import annotations

import itertools
import json
import random
from dataclasses import replace

import pytest

from edfinder_api.cpe import Body, EconomyBody, EconomySystem, Plan, Site, evaluate_economies, evaluate_plan
from edfinder_api.cpe.cargo import facility_cargo
from edfinder_api.cpe.catalogue import planner_facilities, prerequisites_for
from edfinder_api.cpe.stats import STATS, system_stats, weighted_system_stats
from edfinder_api.layout_solver import (
    BadRequest,
    Disagreement,
    Floor,
    Options,
    Problem,
    Target,
    options_from_json,
    solution_to_json,
    solve,
    solve_stops,
    stops_to_json,
)
from edfinder_api.layout_solver import __main__ as command
from edfinder_api.layout_solver import engine, highs
from tests.test_layout_solver import CATALOGUE, HR_W, PRAEA, confirm, hr_w_targets, real, request

SOL, SEC = "standard_of_living", "security"


def summary(sites, weighted: bool = False) -> dict[str, float]:
    """The five stats with the whole plan built, as the Summary shows them."""
    found = (weighted_system_stats if weighted else system_stats)(sites, "after_plan")
    return {name: getattr(found, name) for name in STATS}


def checked(problem, found, options: Options) -> None:
    """Every stop confirmed by Plan's engine alone, its stats the Summary's,
    and every stop as short of what was asked as the others."""
    short = set()
    for stop in found.stops:
        solution = stop.solution
        confirm(problem, solution)
        after = summary(solution.sites, options.weighted_stats)
        assert dict(solution.stats_after) == after
        kept = [site for site in problem.sites if site.site_id not in solution.set_aside]
        assert dict(solution.stats_before) == summary(kept, options.weighted_stats)
        for name in STATS:
            added = sum(step.stats.get(name, 0) for step in solution.new_sites)
            assert round(solution.stats_before[name] + added, 2) == after[name]
        assert [result.floor for result in solution.floors] == list(options.floors)
        for result in solution.floors:
            assert result.reached == after[result.floor.stat]
            assert result.short_by == round(max(0.0, result.floor.at_least - result.reached), 2)
        short.add(round(sum(result.short_by for result in solution.floors), 2))
    assert short == {found.missed_floors}


# -- against every layout there is ---------------------------------------------------

KINDS = ("other_star", "rocky_body", "icy_body", "high_metal_content_world", "gas_giant")
FACILITIES = sorted(facility_id for facility_id, template in CATALOGUE.items()
                    if not template.is_port and template.economy != "Contraband")
SMALL_PORTS = {"orbital": "orbital_outpost_commercial", "surface": "surface_planetary_port_outpost_scientific"}


def made_up(chance: random.Random) -> tuple[Problem, frozenset[str]]:
    """A small system: a star and two bodies, a first port, a few builds that
    stand, two to four free slots, and seven or eight things that may be
    built."""
    bodies, facts, sites = [], [], []
    for number, ref in enumerate(("star", "one", "two")):
        landable = number > 0 and chance.random() < 0.8
        bodies.append(Body(ref, chance.randint(0, 2), chance.randint(0, 2) if landable else 0, landable, False))
        facts.append(EconomyBody(ref, kind="other_star" if number == 0 else chance.choice(KINDS[1:]),
                                 parent_ref=None if number == 0 else "star"))
    sites.append(Site("first", chance.choice(("orbital_outpost_civilian", "coriolis_station", "orbital_outpost_military")),
                      "one", "orbital", chance.choice(("complete", "building", "planned"))))
    for number in range(chance.randint(0, 3)):
        facility_id = chance.choice(FACILITIES)
        ground = CATALOGUE[facility_id].can_go_surface
        sites.append(Site(f"stands-{number}", facility_id, chance.choice(("one", "two")),
                          "surface" if ground else "orbital", chance.choice(("complete", "complete", "building"))))
    # Room for what stands, and the free slots drawn above beside it.
    for number, body in enumerate(bodies):
        used = {kind: sum((site.body_ref, site.slot_kind) == (body.body_ref, kind) for site in sites)
                for kind in ("orbital", "surface")}
        bodies[number] = Body(body.body_ref, body.orbital_slots + used["orbital"],
                              body.surface_slots + used["surface"], body.is_landable, False)
    free = sum((body.orbital_slots or 0) + (body.surface_slots or 0) for body in bodies) - len(sites)
    if not 2 <= free <= 4:
        return made_up(chance)
    allowed = set(chance.sample(FACILITIES, 6))
    if chance.random() < 0.5:
        allowed.update(SMALL_PORTS.values())
    if chance.random() < 0.3:
        allowed.add("coriolis_station")
    return (Problem(chance.randint(1, 10**9), tuple(bodies), tuple(facts), EconomySystem(), tuple(sites)),
            frozenset(CATALOGUE) - allowed)


def every_layout(problem: Problem, allowed: set[str]):
    """Every layout the solver may give, by its own stated limits: any
    facility in any free slot, and a new port only where it leads (on the
    ground where there is none there, in orbit where the body has none at
    all), one for each. Only those whose every step passes Plan's check."""
    standing = {(site.body_ref, site.slot_kind) for site in problem.sites if CATALOGUE[site.facility_id].is_port}
    places = []
    for body in problem.bodies:
        for kind, slots in (("orbital", body.orbital_slots), ("surface", body.surface_slots)):
            room = slots - sum((site.body_ref, site.slot_kind) == (body.body_ref, kind) for site in problem.sites)
            if room <= 0:
                continue
            may_lead = ((body.body_ref, kind) not in standing
                        and (kind == "surface" or (body.body_ref, "surface") not in standing))
            here = [facility_id for facility_id in sorted(allowed)
                    if (CATALOGUE[facility_id].can_go_orbital if kind == "orbital"
                        else CATALOGUE[facility_id].can_go_surface)
                    and (may_lead or not CATALOGUE[facility_id].is_port)]
            choices = [chosen for count in range(room + 1)
                       for chosen in itertools.combinations_with_replacement(here, count)
                       if sum(CATALOGUE[facility_id].is_port for facility_id in chosen) <= 1]
            places.append([[(facility_id, body.body_ref, kind) for facility_id in chosen] for chosen in choices])
    for picked in itertools.product(*places):
        builds = [build for place in picked for build in place]
        # One order is enough to try: first whatever costs no points, then what
        # spends them, each once what it needs is there; the big port last.
        waiting = sorted(builds, key=lambda build: (build[0] == "coriolis_station",
                                                    CATALOGUE[build[0]].yellow_cp_cost > 0))
        have = {site.facility_id for site in problem.sites}
        order = []
        while ready := next((build for build in waiting
                             if all(group & have for group in prerequisites_for(build[0]))), None):
            waiting.remove(ready)
            order.append(ready)
            have.add(ready[0])
        if waiting:
            continue
        new = tuple(Site(f"new-{number}", *build, "planned") for number, build in enumerate(order))
        steps = evaluate_plan(Plan(problem.system_id64, problem.bodies, problem.sites + new)).steps
        if all(step.result == "OK" for step in steps[len(problem.sites):]):
            yield new


def leads_kept(problem: Problem, new: tuple[Site, ...], leads: dict[str, dict[str, float]]) -> bool:
    """Whether the two economies that decide what a port sells still decide
    it, at every port that stands: the strongest ahead of all the others and
    the second ahead of the rest, each by 0.05 or by what it led by before."""
    if not new:
        return True
    ports = {port.site_id: {economy.name: economy.strength for economy in port.economies}
             for port in evaluate_economies(problem.sites + new, problem.economy_bodies, problem.system,
                                            "after_plan").ports}
    for site_id, before in leads.items():
        ahead = sorted(before, key=lambda name: (-before[name], name))[:2]
        for place, first in enumerate(ahead):
            for name in {*before, *ports[site_id]} - set(ahead[:place + 1]):
                gap = round(before[first] - before.get(name, 0), 2)
                if gap > 0 and round(ports[site_id][first] - ports[site_id].get(name, 0), 2) < min(gap, 0.05):
                    return False
    return True


def standing_leads(problem: Problem) -> dict[str, dict[str, float]]:
    return {port.site_id: {economy.name: economy.strength for economy in port.economies}
            for port in evaluate_economies(problem.sites, problem.economy_bodies, problem.system, "after_plan").ports
            if port.role in ("main", "remaining_planetary")}


def test_on_small_systems_no_layout_at_all_does_better():
    chance = random.Random(22122026)
    reached = missed = ranged = founded = 0
    for _ in range(250):
        problem, forbid = made_up(chance)
        weighted, protect = chance.random() < 0.5, chance.random() < 0.5
        floors = tuple(Floor(name, chance.choice((-3, 0, 4, 7.5, 12, 18, 30)))
                       for name in chance.sample(STATS, chance.choice((1, 1, 2))))
        options = Options(floors=floors, weighted_stats=weighted, protect_other_ports=protect, forbid=forbid)
        found = solve_stops(problem, options)
        assert found.complete and all(stop.solution.proven for stop in found.stops)
        checked(problem, found, options)

        leads = standing_leads(problem)
        layouts = []
        for new in every_layout(problem, set(CATALOGUE) - forbid):
            if protect and not leads_kept(problem, new, leads):
                continue
            after = summary(problem.sites + new, weighted)
            layouts.append((round(sum(max(0.0, floor.at_least - after[floor.stat]) for floor in floors), 2),
                            sum(facility_cargo(site.facility_id).cargo.tonnes for site in new),
                            round(sum(after[floor.stat] for floor in floors), 2)))
        nearest = min(short for short, _, _ in layouts)
        assert found.missed_floors == nearest, (problem, options)
        near = [(tonnes, value) for short, tonnes, value in layouts if short == nearest]

        def worth(stop) -> float:
            return round(sum(result.reached for result in stop.solution.floors), 2)

        # Two stats added up with their weights are proven to within a point;
        # anything else exactly.
        def is_most(stop, values) -> bool:
            most = max(values)
            return worth(stop) == most or (weighted and len(floors) > 1 and most - 1 < worth(stop) <= most)

        # The strongest: the most the stats asked for can come to.
        last = found.stops[-1]
        assert last.strongest and is_most(last, [value for _, value in near]), (problem, options)
        # Between: nothing takes less cargo and does as much, to within what
        # is no choice; and nothing with that cargo does more.
        for stop in found.stops[1:-1]:
            assert is_most(stop, [value for tonnes, value in near if tonnes <= stop.solution.tonnes])
        # The cheapest: the least cargo, and the most that much can give.
        least = min(tonnes for tonnes, _ in near)
        first = found.stops[0]
        if first.cheapest:
            assert first.solution.tonnes == least
            assert is_most(first, [value for tonnes, value in near if tonnes == least])
        else:
            assert found.left_out and least >= 0.99 * first.solution.tonnes
        reached += not nearest
        missed += nearest > 0
        ranged += len(found.stops) > 1
        founded += any(step.role == "port" for stop in found.stops for step in stop.solution.new_sites)
    # The draw covers all of it: stats reached and not, ranges, new ports.
    assert min(reached, missed, ranged, founded) >= 40, (reached, missed, ranged, founded)


# -- on the real systems ---------------------------------------------------------------


@pytest.mark.parametrize(("name", "weighted", "keep_planned"), [
    (HR_W, False, False), (HR_W, True, True), (PRAEA, True, False), (PRAEA, False, True)])
def test_a_stat_asked_for_is_reached_with_the_least_cargo(name, weighted, keep_planned):
    problem, _ = real(name)
    standing = [site for number, site in enumerate(problem.sites)
                if number == 0 or keep_planned or site.status != "planned"]
    now = summary(standing, weighted)
    options = Options(floors=(Floor(SOL, now[SOL] + 20), Floor(SEC, now[SEC] + 10)),
                      weighted_stats=weighted, keep_planned=keep_planned)
    found = solve_stops(problem, options)
    assert found.complete and found.missed_floors == 0 and len(found.stops) >= 3
    checked(problem, found, options)
    cargo = [stop.solution.tonnes for stop in found.stops]
    worth = [sum(result.reached for result in stop.solution.floors) for stop in found.stops]
    assert cargo == sorted(set(cargo)) and worth == sorted(set(worth))
    cheapest = found.stops[0]
    assert cheapest.cheapest and all(result.short_by == 0 for result in cheapest.solution.floors)
    # The next ones take no more than 2, 4, 8 and 16 times as much.
    for times, tonnes in zip((2, 4, 8, 16), cargo[1:-1], strict=False):
        assert tonnes <= times * cargo[0]
    # With one tonne less a single solve cannot reach both.
    under = solve(problem, replace(options, budget=cheapest.solution.tonnes - 1))
    assert any(result.short_by for result in under.floors)


def test_a_market_and_a_stat_can_be_asked_for_together():
    problem, ref = real(HR_W)
    targets = hr_w_targets(ref)
    plain = solve_stops(problem, Options(targets=targets))
    # The cheapest way to those markets leaves the standard of living at -3.
    assert plain.stops[0].solution.stats_after[SOL] == -3.0
    options = Options(targets=targets, floors=(Floor(SOL, 20),))
    found = solve_stops(problem, options)
    checked(problem, found, options)
    assert found.missed == 0 and found.missed_floors == 0
    for stop in found.stops:
        assert not any(result.short_by for result in stop.solution.targets)
        assert stop.solution.stats_after[SOL] >= 20
    # It takes more cargo than the markets alone, and the least that will do.
    assert found.stops[0].solution.tonnes > plain.stops[0].solution.tonnes
    under = solve(problem, replace(options, budget=found.stops[0].solution.tonnes - 1))
    assert under.floors[0].short_by or any(result.short_by for result in under.targets)


def test_a_stat_no_layout_reaches_is_come_as_near_as_can_be_and_said():
    problem, ref = real(PRAEA)
    options = Options(floors=(Floor(SOL, 2000),))
    found = solve_stops(problem, options)
    checked(problem, found, options)
    # One layout: every one that comes as near does the same for it.
    (only,) = found.stops
    assert found.missed_floors > 1000 and only.cheapest and only.strongest
    words = command.stops_in_words(problem, found, None)
    assert words[1] == (f"NOT REACHED by any layout: the stats asked for are missed by {found.missed_floors:g} "
                        "points in all. Every stop comes as near them as a layout can.")
    assert any("NOT REACHED: short by" in line for line in words[2:])
    # A market asked for beside it comes first: it is still reached.
    options = Options(targets=(Target("HighTech", body_ref=ref["4"]),), floors=(Floor(SOL, 2000),))
    found = solve_stops(problem, options)
    checked(problem, found, options)
    assert found.missed == 0 and found.missed_floors > 1000


def test_with_no_free_slot_the_answer_is_to_build_nothing_and_says_what_is_missed():
    problem, _ = real(PRAEA)
    full = replace(problem, bodies=tuple(replace(body, orbital_slots=0, surface_slots=0) for body in problem.bodies),
                   sites=tuple(site for site in problem.sites if site.status != "planned"))
    options = Options(floors=(Floor(SOL, 100),))
    found = solve_stops(full, options)
    (only,) = found.stops
    now = summary(full.sites)[SOL]
    assert only.solution.new_sites == () and found.missed_floors == 100 - now == only.solution.floors[0].short_by


def test_filling_every_slot_never_costs_a_stat_its_figure():
    problem, _ = real(HR_W)
    options = Options(floors=(Floor(SOL, 20), Floor(SEC, 20)), fill=True)
    found = solve_stops(problem, options)
    checked(problem, found, options)
    assert found.missed_floors == 0
    assert {len(stop.solution.new_sites) for stop in found.stops} == {157}


def test_a_request_with_no_stat_is_answered_as_before_and_still_told_its_stats():
    problem, ref = real(HR_W)
    options = Options(targets=hr_w_targets(ref))
    solution = solve(problem, options)
    assert solution.floors == ()
    assert dict(solution.stats_after) == summary(solution.sites)
    # The weighting changes how the stats are counted and nothing else.
    weighted = solution_to_json(solve(problem, Options(targets=hr_w_targets(ref), weighted_stats=True)))
    plain = solution_to_json(solution)
    assert weighted["stats_after"] == summary(solution.sites, weighted=True) != plain["stats_after"]
    for answer in (weighted, plain):
        for name in ("seconds", "stats_before", "stats_after"):
            del answer[name]
        for step in answer["new_sites"]:
            del step["stats"]
    assert weighted == plain


def test_a_layout_whose_stats_plan_counts_otherwise_is_refused(monkeypatch):
    problem, _ = real(HR_W)
    really = engine.Probes.stats
    monkeypatch.setattr(engine.Probes, "stats", lambda self, facility_id, weighted: {
        name: value + (100 if name == SOL else 0) for name, value in really(self, facility_id, weighted).items()})
    with pytest.raises(Disagreement, match="Plan's stats come to"):
        solve(problem, Options(floors=(Floor(SOL, 20),)))


def test_every_facility_adds_a_whole_number_of_hundredths():
    # The solver counts in whole hundredths; a figure or a percentage that
    # needs finer ones would be rounded, and Plan would then not confirm it.
    first = Site("first", "orbital_outpost_civilian", None, "orbital", "complete")
    for facility_id in planner_facilities():
        for weighted in (False, True):
            both = summary((first, Site("next", facility_id, None, "orbital", "complete")), weighted)
            assert all(round(value * 100, 6).is_integer() for value in both.values()), facility_id


def test_a_proof_that_runs_out_of_time_costs_no_other_stop(monkeypatch):
    problem, ref = real(HR_W)
    really, limits, nothing = highs.run, [], {7, 8}

    def slow(lp, gain, limit, threads, within):
        # Every solve finds something and proves nothing, except some that find
        # nothing at all.
        limits.append(limit)
        outcome, values = really(lp, gain, 60, threads, within)
        return (highs.NOTHING_FOUND, []) if len(limits) in nothing else (highs.TIME_LIMIT, values)

    monkeypatch.setattr(highs, "run", slow)
    for options in (Options(floors=(Floor(SOL, 14),), time_limit=20),
                    Options(floors=(Floor(SOL, 14),), targets=hr_w_targets(ref), time_limit=20)):
        limits.clear()
        found = solve_stops(problem, options)
        # Every solve has a share of the time, and the stops that were found
        # are given: still confirmed by Plan, and not called proven.
        assert max(limits) <= 7 and found.complete is False and len(found.stops) >= 2
        assert found.stops[0].cheapest and found.stops[-1].strongest
        assert not any(stop.solution.proven for stop in found.stops)
        checked(problem, found, options)
        assert found.missed_floors == 0

    # Where even the cheapest finds nothing, the layout found on the way to it
    # is given; and the strongest missing does not take the rest with it.
    limits.clear()
    nothing = {3, 4, 5}
    found = solve_stops(problem, Options(floors=(Floor(SOL, 14),), targets=hr_w_targets(ref), time_limit=20))
    assert found.stops[0].cheapest and len(found.stops) >= 2 and not any(stop.strongest for stop in found.stops)
    tonnes = [stop.solution.tonnes for stop in found.stops]
    assert tonnes == sorted(tonnes) and not any(stop.cheapest for stop in found.stops[1:])
    checked(problem, found, Options(floors=(Floor(SOL, 14),)))


def test_a_market_alone_has_all_the_time_as_before(monkeypatch):
    problem, ref = real(HR_W)
    really, limits = highs.run, []
    monkeypatch.setattr(highs, "run", lambda *given: limits.append(given[2]) or really(*given))
    solve_stops(problem, Options(targets=hr_w_targets(ref), time_limit=600))
    assert min(limits) > 300


# -- asked for as JSON, and from the command line ----------------------------------------


def test_stats_are_read_strictly_and_refused_in_plain_words():
    problem, _ = real(HR_W)
    options = options_from_json({"floors": [{"stat": SOL, "at_least": -12.5}], "weighted_stats": True})
    assert options == Options(floors=(Floor(SOL, -12.5),), weighted_stats=True)
    for given, words in [
        ({"floors": {"stat": SOL}}, "must be a list"),
        ({"floors": [{"stat": SOL}]}, r"floors\[0\].at_least must be a number"),
        ({"floors": [{"stat": SOL, "at_least": "lots"}]}, "must be a number"),
        ({"floors": [{"stat": SOL, "at_least": float("nan")}]}, "must be a number"),
        ({"floors": [{"stat": SOL, "more": 1}]}, "unknown field"),
        ({"weighted_stats": 1}, "true or false"),
    ]:
        with pytest.raises(BadRequest, match=words):
            options_from_json(given)
    for floors, words in [
        ((Floor("happiness", 1),), "Unknown stat 'happiness'. The stats are: security, "),
        ((Floor(SOL, 1), Floor(SOL, 2)), "asked for twice"),
        ((Floor(SOL, float("inf")),), "no further than 100,000 from 0"),
    ]:
        with pytest.raises(BadRequest, match=words):
            solve_stops(problem, Options(floors=floors))


def test_the_range_as_json_and_from_the_command(tmp_path, capfd):
    asking = request(HR_W)
    asking["options"] = {"floors": [{"stat": SOL, "at_least": 14}, {"stat": SEC, "at_least": 10}]}
    path = tmp_path / "request.json"
    path.write_text(json.dumps(asking), encoding="utf-8")
    assert command.main(["stops", str(path), "--plan", "1"]) == 0
    printed = capfd.readouterr().out
    problem, _ = real(HR_W)
    found = solve_stops(problem, options_from_json(asking["options"]))
    first = found.stops[0].solution
    assert f"    standard of living: {first.stats_after[SOL]:g}, asked for 14 or more\n" in printed
    assert "All five stats, before and after: security 9 to " in printed and "NOT REACHED" not in printed

    answer = json.loads(json.dumps(stops_to_json(found)))
    assert answer["missed_floors"] == 0
    stop = answer["stops"][0]
    assert stop["floors"] == [
        {"stat": SOL, "at_least": 14, "reached": first.stats_after[SOL], "short_by": 0},
        {"stat": SEC, "at_least": 10, "reached": first.stats_after[SEC], "short_by": 0}]
    assert set(stop["stats_before"]) == set(stop["stats_after"]) == set(STATS)
    # A step says what it adds to the stats, and nothing about those it leaves.
    assert all(step["stats"] and 0 not in step["stats"].values() for step in stop["new_sites"])
