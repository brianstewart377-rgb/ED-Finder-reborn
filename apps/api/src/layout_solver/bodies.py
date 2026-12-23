"""What one body could have: the solver asked for that body alone, with every
other build of the plan, built or planned, kept as it is.

For each economy a player builds for, the best layout for the body's port
there: the strongest its cargo is worth (as a single ``solve`` weighs it),
founding a port where the body has none. Where the economy can only be second
there, second will do, as a port sells what its two strongest make
(docs/development/what-ports-sell.md). An economy no layout gives the port a
place for is left out, and economies that come to the same builds are one
choice.

Only the body's own few slots are open, so each solve is small; there are two
for an economy at most.
"""

from __future__ import annotations

import time
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Literal

from edfinder_api.cpe import Site, evaluate_economies
from edfinder_api.cpe.body_facts import ECONOMIES
from edfinder_api.cpe.goods import CLOSED_AT_FIRST, closed_markets, goods_of, market_openers

from .engine import KINDS, ORBITAL
from .problem import BadRequest, NoPlan, Options, Problem, Target
from .solving import Solution, solution_to_json, solve

Why = Literal["no_room", "kept_free", "not_counted", "nothing_better"]


@dataclass(frozen=True)
class Choice:
    """``economies``: what it is the best for. ``sells``: the goods the
    body's port is then sure to sell, and ``more``: those of them it does not
    sell now. ``market``: whether that port has a market at all. ``lost``:
    by port, the goods a port of the plan, this one too, sells now and would
    no longer be sure of."""

    economies: tuple[str, ...]
    solution: Solution
    market: bool
    sells: tuple[str, ...]
    more: tuple[str, ...]
    lost: Mapping[str, tuple[str, ...]]


@dataclass(frozen=True)
class Choices:
    """Most new goods first, then least cargo. ``why``: why there is none. ``complete``: False when
    the time ran out before every economy was tried."""

    choices: tuple[Choice, ...]
    why: Why | None
    complete: bool
    seconds: float


def _sold(problem: Problem, sites: Sequence[Site]) -> tuple[dict[str, frozenset[str]], frozenset[str]]:
    """What each port of a plan is sure to sell, and the ports with no
    market, which sell nothing."""
    ports = evaluate_economies(sites, problem.economy_bodies, problem.system, "after_plan").ports
    kinds = {site.site_id: site.slot_kind for site in sites}
    closed = closed_markets([site for site in sites if site.status != "demolished"], ports)
    return ({port.site_id: frozenset() if port.site_id in closed
             else frozenset(goods_of(port, kinds[port.site_id]).having("sells")) for port in ports}, closed)


def _room(problem: Problem, body_ref: str, options: Options) -> Why | None:
    """Why nothing can be built there, where nothing can."""
    body = next((body for body in problem.bodies if body.body_ref == body_ref), None)
    if body is None:
        raise BadRequest(f"Body {body_ref!r} is not in the plan.")
    taken = Counter(site.slot_kind for site in problem.sites
                    if site.body_ref == body_ref and site.status != "demolished")
    slots = {kind: body.orbital_slots if kind == ORBITAL else body.surface_slots if body.is_landable else 0
             for kind in KINDS}
    if body_ref in problem.predicted_surface and not options.use_predicted_slots:
        slots["surface"] = None
    free = {kind: count - taken[kind] for kind, count in slots.items() if count is not None}
    if any(count > options.keep_free.get((body_ref, kind), 0) for kind, count in free.items()):
        return None
    if any(count > 0 for count in free.values()):
        return "kept_free"
    return "not_counted" if None in slots.values() else "no_room"


def _best(problem: Problem, target: Target, options: Options) -> Solution | None:
    """The best layout that has the economy decide what the port sells; None
    where there is none."""
    try:
        solution = solve(problem, replace(options, targets=(target,)))
        (port,) = solution.targets
        if not port.short_by:
            return solution
        ranked = list(port.economies)
        if len(ranked) < 2 or ranked[1] != target.first:
            return None
        solution = solve(problem, replace(options, targets=(replace(target, behind=ranked[0]),)))
        return None if solution.targets[0].short_by else solution
    except NoPlan:
        return None


def body_choices(problem: Problem, body_ref: str, options: Options) -> Choices:
    """What the body could have. ``options.time_limit`` is for all of it; the
    options' targets and floors are not used. Raises ``BadRequest`` for a
    plan or body that cannot be asked about."""
    started = time.perf_counter()
    why = _room(problem, body_ref, options)
    if why is not None:
        return Choices((), why, True, round(time.perf_counter() - started, 3))
    now, _ = _sold(problem, problem.sites)
    # A port that would open with no market is no answer to what to sell,
    # unless something in the plan opens it.
    opened = any(site.facility_id in market_openers()["system"]
                 for site in problem.sites if site.status != "demolished")
    options = replace(options, floors=(), keep_planned=True, fill=False, only_body=body_ref,
                      forbid=options.forbid | (frozenset() if opened else CLOSED_AT_FIRST))
    limit = options.time_limit
    found: dict[frozenset, tuple[list[str], Solution]] = {}
    complete = True
    for number, economy in enumerate(ECONOMIES):
        left = limit - (time.perf_counter() - started)
        if left <= 0:
            complete = False
            break
        share = replace(options, time_limit=max(0.1, left / (len(ECONOMIES) - number) / 2))
        solution = _best(problem, Target(economy, body_ref=body_ref), share)
        if solution is None or not solution.new_sites:
            continue
        builds = frozenset(Counter((step.site.facility_id, step.site.slot_kind)
                                   for step in solution.new_sites).items())
        same, first = found.get(builds, ([], solution))
        if first.targets[0].target.behind and not solution.targets[0].target.behind:
            # The strongest there is named first, and nothing is then second to it.
            found[builds] = ([economy, *same], solution)
        else:
            found[builds] = ([*same, economy], first)
    choices = []
    for economies, solution in found.values():
        port = solution.targets[0].site_id
        sold, closed = _sold(problem, solution.sites)
        choices.append(Choice(
            tuple(economies), solution, port not in closed, tuple(sorted(sold[port])),
            tuple(sorted(sold[port] - now.get(port, frozenset()))),
            {site_id: tuple(sorted(goods - sold[site_id])) for site_id, goods in now.items()
             if goods - sold[site_id]}))
    choices.sort(key=lambda choice: (not choice.market, -len(choice.more), choice.solution.tonnes))
    return Choices(tuple(choices), None if choices else "nothing_better", complete,
                   round(time.perf_counter() - started, 3))


def choices_to_json(found: Choices) -> dict:
    """The choices as plain data; each is a solution as ``solve`` gives it,
    with what it is good for."""
    return {
        "why": found.why, "complete": found.complete, "seconds": found.seconds,
        "choices": [{
            **solution_to_json(choice.solution), "best_for": list(choice.economies), "market": choice.market,
            "sells": list(choice.sells), "more": list(choice.more),
            "lost": [{"site_id": site_id, "goods": list(goods)} for site_id, goods in choice.lost.items()],
        } for choice in found.choices],
    }
