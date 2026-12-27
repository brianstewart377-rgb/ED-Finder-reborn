"""Solve a layout, then have Plan's own engine confirm it.

Nothing is given back that Plan has not confirmed: every new step has to
pass ``evaluate_plan`` in the order given, the points left have to be the
model's, every watched port's economies have to be, to the hundredth, what
``evaluate_economies`` works out for the finished plan, and the system's
stats what the Summary's own sums make of it (cpe/stats.py). If any of that
fails the solve fails (``Disagreement``); it never returns a plan anyway.
"""

from __future__ import annotations

import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from typing import Any

from edfinder_api.cpe import Plan, Site, evaluate_economies, evaluate_plan, place_of
from edfinder_api.cpe.goods import closed_markets, goods_of
from edfinder_api.cpe.plan import PlanInvalid

from . import highs
from .engine import ORBITAL, SURFACE, Kept, Probes, economy_names, hundredths, plan_stats, read_kept
from .model import Build, Model, Watched, build_model, resolve_targets
from .order import build_order
from .problem import (
    BadRequest,
    Disagreement,
    Floor,
    NoPlan,
    Options,
    Problem,
    Target,
    check_options,
    second_lead,
)

_LINKS = {"own": "own", "strong_link": "strong", "passed_on_link": "strong",
          "planetary_port_link": "planetary", "weak_links": "weak"}


@dataclass(frozen=True)
class Adds:
    """What one new site adds to a port's economy, and how: the port's
    ``own`` start, a ``strong`` link, the ``planetary`` port's link, or a
    ``weak`` link. The port is a target, or a protected port whose strongest
    economy the site helps to keep ahead."""

    port_site_id: str
    economy: str
    strength: float
    link: str


@dataclass(frozen=True)
class NewSite:
    """One proposed step. ``role``: ``port`` (it will lead at its body),
    ``nested_port`` or ``facility``. ``on_predicted_slots``: the body's
    ground-slot count is a prediction, so the step is a guess until the
    count is read in the game. ``t2``, ``t3``: the points the step earns,
    less what it spends. ``tonnes``: the cargo it takes, by Plan's figure for
    that kind of facility. ``adds``: what it does for the targets. ``stats``:
    what it adds to the system's stats (those it does not change are left
    out)."""

    site: Site
    role: str
    on_predicted_slots: bool
    t2: int
    t3: int
    tonnes: int
    adds: tuple[Adds, ...]
    stats: Mapping[str, float]


@dataclass(frozen=True)
class TakenDown:
    """A build that stands and has to go first, with what goes with it: the
    ``tonnes`` hauled into it; what the points change by (``t2``, ``t3``: what
    it cost comes back, what it gave goes); what it does now for the ports
    (``adds``); and what the system's stats change by (``stats``)."""

    site: Site
    tonnes: int
    t2: int
    t3: int
    adds: tuple[Adds, ...]
    stats: Mapping[str, float]


@dataclass(frozen=True)
class FloorResult:
    """A stat asked for: what it comes to with the whole plan built, in the
    Summary's own figures, and by how much it falls short (0: reached)."""

    floor: Floor
    reached: float
    short_by: float


@dataclass(frozen=True)
class TargetResult:
    """A target's port after the plan, in Plan's own figures, strongest
    economy first. ``short_by``: each asked-for lead that is not reached, and
    by how much. ``second_to``: where second place will do and is what the
    port has here, the economy ahead of the one asked for. ``weak``: how much of an economy's strength there comes by
    weak links, from every site in the plan (an economy with none is left
    out)."""

    target: Target
    site_id: str
    body_ref: str
    economies: Mapping[str, float]
    short_by: Mapping[str, float]
    second_to: str | None
    weak: Mapping[str, float]


@dataclass(frozen=True)
class Solution:
    """A layout Plan has confirmed.

    ``proven``: no better layout exists for what was asked; False when the
    time ran out and this is the best found. ``sites``: the whole plan, the
    kept sites first and then the new ones in the order to build them.
    ``set_aside``: the member's planned sites that were not kept.
    ``blocked_kept``: kept planned steps that Plan blocks (they are left as
    they are). ``notes``: the engine's notes on the new sites. ``tonnes``:
    the cargo the new sites take together. ``taken_down``: the builds that
    stand and have to go first, and ``lost_goods``: where there are any, by
    port, the goods it sells now and would no longer be sure of (they are
    "demolished" in ``sites``). ``stats_before``, ``stats_after``:
    the system's five stats with the kept sites alone and with the whole
    plan, weighted or not as the options say. ``floors``: the stats asked for.
    """

    proven: bool
    sites: tuple[Site, ...]
    new_sites: tuple[NewSite, ...]
    set_aside: tuple[str, ...]
    targets: tuple[TargetResult, ...]
    points_before: tuple[int, int]
    points_after: tuple[int, int]
    stats_before: Mapping[str, float]
    stats_after: Mapping[str, float]
    floors: tuple[FloorResult, ...]
    tonnes: int
    blocked_kept: tuple[str, ...]
    notes: tuple[Mapping[str, str | None], ...]
    seconds: float
    decisions: int
    rows: int
    taken_down: tuple[TakenDown, ...] = ()
    lost_goods: Mapping[str, tuple[str, ...]] = field(default_factory=dict)

    @property
    def hauled(self) -> int:
        """The cargo it takes, and what is lost with the builds that go."""
        return self.tonnes + sum(gone.tonnes for gone in self.taken_down)


def prepare(problem: Problem, options: Options) -> tuple[Kept, Model]:
    """Read the plan as it stands, and build the model of what may be added
    to it. Raises ``BadRequest`` for a request that cannot be solved as
    given."""
    check_options(options)
    kept_sites = tuple(site for number, site in enumerate(problem.sites)
                       if number == 0 or options.keep_planned or site.status != "planned")
    probes = Probes(problem.economy_bodies, problem.system)
    try:
        kept = read_kept(problem.system_id64, problem.bodies, problem.economy_bodies,
                         problem.system, kept_sites, probes)
    except PlanInvalid as error:
        raise BadRequest("Plan refuses this plan: " + "; ".join(
            issue.message for issue in error.issues)) from error
    except ValueError as error:
        raise BadRequest(f"Plan's economy rules refuse this plan: {error}") from error
    return kept, build_model(problem, options, kept, probes, resolve_targets(problem, options, kept))


def solve(problem: Problem, options: Options) -> Solution:
    """Propose what to build where. Raises ``BadRequest`` for a request that
    cannot be solved as given, ``NoPlan`` when nothing meets it, and
    ``Disagreement`` if Plan's engine does not confirm the result."""
    started = time.perf_counter()
    kept, model = prepare(problem, options)

    def time_left() -> float:
        return max(0.1, options.time_limit - (time.perf_counter() - started))

    proven = True
    if options.fill:
        # First how many slots can be used at all; then the best layout
        # among those that use that many.
        every_build = {**dict.fromkeys(model.columns.values(), 1.0), **dict.fromkeys(model.removals, -1.0)}
        outcome, values = _run(model, every_build, time_left(), options)
        proven = outcome == highs.BEST
        model.lp.row(every_build, least=sum(values[column] for column in every_build))
    outcome, values = _run(model, model.gain, time_left(), options)
    proven = proven and outcome == highs.BEST
    return laid_out(problem, options, kept, model, values, proven, time.perf_counter() - started)


def laid_out(problem: Problem, options: Options, kept: Kept, model: Model, values: Sequence[int],
             proven: bool, seconds: float) -> Solution:
    """The layout a set of values stands for: its new sites in the order to
    build them, confirmed by Plan's engine (``Disagreement`` if it is not)."""
    chosen = model.chosen(values)
    column_of = dict(chosen)
    # What is taken down is no longer there for what comes after it to need.
    there = {site.facility_id for site in kept.standing(model.going(values))}
    ordered = build_order([build for build, _ in chosen], model.big_port_order(values), there)
    taken = {site.site_id for site in problem.sites}
    new: list[Site] = []
    number = 0
    for build in ordered:
        number += 1
        while f"solver-{number}" in taken:
            number += 1
        new.append(Site(f"solver-{number}", build.facility_id, build.body_ref, build.kind, "planned"))
    return _confirmed(problem, options, kept, model, values, ordered, new, column_of, proven, seconds)


def _run(model: Model, gain: Mapping[int, float], seconds: float, options: Options) -> tuple[str, list[int]]:
    outcome, values = highs.run(model.lp, gain, seconds, options.threads)
    if outcome == highs.IMPOSSIBLE:
        raise NoPlan(
            "No layout meets everything asked for. A target at a body with no port needs a port "
            "founded there, within the points, the budget and the free slots.")
    if outcome == highs.NOTHING_FOUND:
        raise NoPlan(f"No layout was found within the time limit of {options.time_limit:g} s. Allow more time.")
    return outcome, values or [0] * len(model.lp.upper)


def _confirmed(problem: Problem, options: Options, kept: Kept, model: Model, values: Sequence[int],
               ordered: Sequence[Build], new: Sequence[Site], column_of: Mapping[Build, int],
               proven: bool, seconds: float) -> Solution:
    going = model.going(values)
    sites = tuple(replace(site, status="demolished") if site.site_id in going else site
                  for site in kept.sites) + tuple(new)
    evaluation = evaluate_plan(Plan(problem.system_id64, problem.bodies, sites))
    steps = {step.site_id: step for step in evaluation.steps}
    for site in new:
        step = steps[site.site_id]
        if step.result != "OK":
            raise Disagreement(
                f"Plan does not pass the step {site.facility_id} at {site.body_ref} "
                f"({site.slot_kind}): {step.result} {', '.join(step.reasons)}.")
    points = (evaluation.after_plan.t2, evaluation.after_plan.t3)
    if points != (model.t2.value(values), model.t3.value(values)):
        raise Disagreement(
            f"Plan leaves {points} points; the solver counted "
            f"{(model.t2.value(values), model.t3.value(values))}.")

    stats = plan_stats(sites, options.weighted_stats)
    counted = {name: total.value(values) for name, total in model.stats.items()}
    if stats != counted:
        raise Disagreement(f"Plan's stats come to {stats}; the solver counted {counted}.")

    economies = evaluate_economies(sites, problem.economy_bodies, problem.system, "after_plan")
    ports = {port.site_id: port for port in economies.ports}
    founded: dict[tuple[str, str], str] = {}
    at = place_of(problem.economy_bodies)
    for build, site in zip(ordered, new, strict=True):
        role = ports[site.site_id].role if site.site_id in ports else None
        if build.role == "port":
            founded[(at.get(build.body_ref, build.body_ref), build.kind)] = site.site_id
        if (build.role == "port" and role not in ("main", "remaining_planetary")) or (
                build.role == "nested_port" and role != "converted"):
            raise Disagreement(f"Plan gives the new port {site.site_id} the part {role!r}.")

    names = economy_names()
    results: list[TargetResult] = []
    for watched in model.watched:
        site_id = _port_of(watched, founded)
        port = ports[site_id]
        leads = port.role == "main" if watched.port != SURFACE else port.role in ("main", "remaining_planetary")
        engine = {economy.name: hundredths(economy.strength) for economy in port.economies}
        ours = {name: watched.economies[name].value(values) for name in names}
        if not leads or {name: value for name, value in ours.items() if value} != engine:
            raise Disagreement(
                f"Port {site_id} at {watched.body_ref}: Plan works out {engine} ({port.role}); "
                f"the solver added up {ours}.")
        if watched.asked is not None:
            short = short_by(watched.asked.target, engine, options)
            results.append(TargetResult(
                watched.asked.target, site_id, port.body_ref,
                {economy.name: economy.strength for economy in port.economies},
                short, None if short else _second_to(watched.asked.target, engine),
                {economy.name: by_weak_links for economy in port.economies
                 if (by_weak_links := round(sum(
                     item.value for item in economy.items if item.kind == "weak_links"), 2))}))

    # What each new site does: for a target, everything it adds; for a
    # protected port, only what it adds to the economy kept ahead there
    # (a build can be there just to hold that lead).
    adds: dict[str, list[Adds]] = {site.site_id: [] for site in new}
    for watched in model.watched:
        site_id = _port_of(watched, founded)
        for economy in ports[site_id].economies:
            if watched.asked is None and economy.name not in watched.ahead:
                continue
            for item in economy.items:
                if watched.asked is None and item.kind == "weak_links":
                    continue
                each = item.value / item.count if item.kind == "weak_links" else item.value
                for source in item.source_site_ids:
                    if source in adds:
                        adds[source].append(Adds(site_id, economy.name, round(each, 2), _LINKS[item.kind]))
    new_sites = tuple(
        NewSite(
            site, build.role, build.guess,
            steps[site.site_id].reward_t2 - steps[site.site_id].cost_t2,
            steps[site.site_id].reward_t3 - steps[site.site_id].cost_t3,
            model.tonnes[column_of[build]], tuple(adds[site.site_id]),
            {name: total.terms[column_of[build]] / 100 for name, total in model.stats.items()
             if total.terms.get(column_of[build])})
        for build, site in zip(ordered, new, strict=True))
    new_ids = set(adds)
    return Solution(
        proven=proven,
        sites=sites,
        new_sites=new_sites,
        set_aside=tuple(site.site_id for site in problem.sites if site not in kept.sites),
        targets=tuple(results),
        points_before=(kept.t2, kept.t3),
        points_after=points,
        stats_before={name: total.constant / 100 for name, total in model.stats.items()},
        stats_after={name: value / 100 for name, value in stats.items()},
        floors=tuple(FloorResult(
            row.floor, stats[row.floor.stat] / 100,
            max(0, row.least + model.stats[row.floor.stat].constant - stats[row.floor.stat]) / 100)
            for row in model.floors),
        tonnes=sum(step.tonnes for step in new_sites),
        blocked_kept=kept.blocked,
        notes=tuple({"code": note.code, "site_id": note.site_id, "body_ref": note.body_ref,
                     "message": note.message} for note in economies.notes if note.site_id in new_ids),
        seconds=round(seconds, 3),
        decisions=len(model.lp.upper),
        rows=len(model.lp.rows),
        **_what_goes(problem, kept, model, going, sites),
    )


def sold(problem: Problem, sites: Sequence[Site]) -> tuple[dict[str, frozenset[str]], frozenset[str]]:
    """What each port of a plan is sure to sell, and the ports with no
    market, which sell nothing."""
    ports = evaluate_economies(sites, problem.economy_bodies, problem.system, "after_plan").ports
    kinds = {site.site_id: site.slot_kind for site in sites}
    closed = closed_markets([site for site in sites if site.status != "demolished"], ports, problem.sites[0].site_id)
    return ({port.site_id: frozenset() if port.site_id in closed
             else frozenset(goods_of(port, kinds[port.site_id]).having("sells")) for port in ports}, closed)


def _what_goes(problem: Problem, kept: Kept, model: Model, going: Mapping[str, int],
               sites: Sequence[Site]) -> dict[str, Any]:
    """The builds that have to go, and what is lost with them."""
    if not going:
        return {}
    does: dict[str, list[Adds]] = {site_id: [] for site_id in going}
    for port in evaluate_economies(kept.sites, problem.economy_bodies, problem.system, "after_plan").ports:
        for economy in port.economies:
            for item in economy.items:
                each = item.value / item.count if item.kind == "weak_links" else item.value
                for source in item.source_site_ids:
                    if source in does:
                        does[source].append(Adds(port.site_id, economy.name, round(each, 2), _LINKS[item.kind]))
    now, after = sold(problem, kept.sites)[0], sold(problem, sites)[0]
    return {
        "taken_down": tuple(TakenDown(
            site, model.tonnes[going[site.site_id]], model.t2.terms.get(going[site.site_id], 0),
            model.t3.terms.get(going[site.site_id], 0), tuple(does[site.site_id]),
            {name: total.terms[going[site.site_id]] / 100 for name, total in model.stats.items()
             if total.terms.get(going[site.site_id])}) for site in kept.sites if site.site_id in going),
        "lost_goods": {site_id: tuple(sorted(goods - after[site_id])) for site_id, goods in now.items()
                       if goods - after[site_id]},
    }


def _port_of(watched: Watched, founded: Mapping[tuple[str, str], str]) -> str:
    """The site that is the watched port once the plan is built."""
    if watched.site_id is not None:
        return watched.site_id
    ref = watched.body_ref
    if watched.port == "main":
        return founded.get((ref, ORBITAL)) or founded[(ref, SURFACE)]
    return founded[(ref, watched.port)]


def _second_to(target: Target, strengths: Mapping[str, int]) -> str | None:
    """The economy that is ahead of the one asked for, where one is."""
    ahead = [name for name, strength in strengths.items() if strength > strengths.get(target.first, 0)]
    return max(ahead, key=lambda name: strengths[name], default=None)


def short_by(target: Target, strengths: Mapping[str, int], options: Options) -> dict[str, float]:
    """Each lead the target asked for that Plan's figures do not reach, and
    by how much. A lead over economies the port does not have is one entry,
    "over the rest": it only says the economy in front is itself too weak."""
    lead = round(100 * (options.lead if target.lead is None else target.lead))
    others = [name for name in economy_names() if name not in (target.first, target.second)]
    # The one that may be ahead: where it may be any, the strongest.
    excused = max(others, key=lambda name: strengths.get(name, 0)) if target.second_will_do else None
    wanted = ([(target.first, name, lead) for name in others if name != excused] if target.second is None else
              [(target.first, target.second, lead),
               *((target.second, name, second_lead(lead)) for name in others)])
    short: dict[str, float] = {}
    for front, behind, gap in wanted:
        missing = gap - (strengths.get(front, 0) - strengths.get(behind, 0))
        if missing > 0:
            label = f"{front} over {behind}" if strengths.get(behind, 0) else f"{front} over the rest"
            short[label] = max(short.get(label, 0.0), missing / 100)
    return short


def solution_to_json(solution: Solution) -> dict:
    """The solution as plain data. ``plan_sites`` is the whole plan in the
    shape the Plan page's evaluation takes its sites."""
    return {
        "proven": solution.proven,
        "seconds": solution.seconds,
        "decisions": solution.decisions,
        "rows": solution.rows,
        "points_before": dict(zip(("t2", "t3"), solution.points_before, strict=True)),
        "points_after": dict(zip(("t2", "t3"), solution.points_after, strict=True)),
        "stats_before": dict(solution.stats_before),
        "stats_after": dict(solution.stats_after),
        "floors": [{"stat": result.floor.stat, "at_least": result.floor.at_least,
                    "reached": result.reached, "short_by": result.short_by} for result in solution.floors],
        "tonnes": solution.tonnes,
        "new_sites": [{
            "site_id": step.site.site_id, "facility_id": step.site.facility_id,
            "body_ref": step.site.body_ref, "slot_kind": step.site.slot_kind, "role": step.role,
            "on_predicted_slots": step.on_predicted_slots, "t2": step.t2, "t3": step.t3, "tonnes": step.tonnes,
            "adds": [{"port_site_id": item.port_site_id, "economy": item.economy,
                      "strength": item.strength, "link": item.link} for item in step.adds],
            "stats": dict(step.stats),
        } for step in solution.new_sites],
        "targets": [{
            "site_id": result.site_id, "body_ref": result.body_ref, "first": result.target.first,
            "second": result.target.second, "second_to": result.second_to, "economies": dict(result.economies),
            "short_by": dict(result.short_by), "weak": dict(result.weak),
        } for result in solution.targets],
        "taken_down": [{
            "site_id": gone.site.site_id, "facility_id": gone.site.facility_id, "body_ref": gone.site.body_ref,
            "tonnes": gone.tonnes, "t2": gone.t2, "t3": gone.t3, "stats": dict(gone.stats),
            "adds": [{"port_site_id": item.port_site_id, "economy": item.economy,
                      "strength": item.strength, "link": item.link} for item in gone.adds],
        } for gone in solution.taken_down],
        "lost_goods": [{"site_id": site_id, "goods": list(goods)} for site_id, goods in solution.lost_goods.items()],
        "set_aside": list(solution.set_aside),
        "blocked_kept": list(solution.blocked_kept),
        "notes": [dict(note) for note in solution.notes],
        "plan_sites": [{
            "site_id": site.site_id, "facility_id": site.facility_id, "body_ref": site.body_ref,
            "slot_kind": site.slot_kind, "status": site.status, "name": site.name,
        } for site in solution.sites],
    }
