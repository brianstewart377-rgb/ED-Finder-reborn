"""Which of the member's builds the solver may take down, where it is allowed to
(``Options.may_demolish``), and the rules that go with it.

What the game allows. Since 29 September 2025 an architect can demolish what is
finished and cancel what is being built (Frontier's notes on the Type-11
Prospector update). It is gone at the next weekly maintenance, and the goods
hauled into it are lost. Frontier's notes of 1 July 2026 say its construction
points are refunded, so Plan counts it as never built. The first port can never
go (rule RB-0008, from the Mega Guide). Players report that a build others need
cannot go before they do. Not known: whether the game lets points go below zero
that way in every case, and whether other ports have limits of their own.

So the solver keeps to the safe side of all of that:

- only installations, settlements and hubs: never a port, which other builds
  and other players use;
- never one that a build still standing needs, unless another like it stands;
- never the last build that opens a port's market;
- the points left never go below zero for it, nor lower than they were;
- a planned step that is kept stays as it was, buildable or blocked (so where
  one is blocked for want of points, little that gives points back may go);
- nothing where the member leaves slots of that kind empty.
"""

from __future__ import annotations

from collections.abc import Iterator, Sequence

from edfinder_api.cpe import Plan, Site, evaluate_economies, evaluate_plan
from edfinder_api.cpe.catalogue import planner_facilities, prerequisites_for
from edfinder_api.cpe.goods import CLOSED_AT_FIRST, market_openers

from .problem import Options, Problem

STANDS = ("complete", "building")


def candidates(problem: Problem, options: Options, sites: Sequence[Site], blocked: Sequence[str]) -> tuple[Site, ...]:
    """The builds that may be taken down at all."""
    if not options.may_demolish:
        return ()
    catalogue = planner_facilities()
    slots = {(body.body_ref, kind): count for body in problem.bodies
             for kind, count in (("orbital", body.orbital_slots), ("surface", body.surface_slots))}
    used: dict[tuple[str | None, str], int] = {}
    for site in sites:
        if site.status != "demolished":
            used[site.body_ref, site.slot_kind] = used.get((site.body_ref, site.slot_kind), 0) + 1
    # A blocked step that waits for a slot must not find one.
    waiting = {(site.body_ref, site.slot_kind) for site in sites if site.site_id in blocked}
    found = []
    for number, site in enumerate(sites):
        place = (site.body_ref, site.slot_kind)
        count = slots.get(place)
        if (number > 0 and site.status in STANDS and site.body_ref is not None
                and not catalogue[site.facility_id].is_port and place not in waiting
                and not options.keep_free.get(place, 0) and (count is None or used[place] <= count)):
            found.append(site)
    return tuple(found)


def must_stay(problem: Problem, sites: Sequence[Site], removable: Sequence[Site],
              blocked: Sequence[str]) -> Iterator[tuple[tuple[str, ...], str | None]]:
    """Groups of which one build must stay, by site: what a standing build
    needs (with that build, where it may go itself: then they may all go), and
    what opens a port's market."""
    may_go = {site.site_id for site in removable}
    order = [site for site in sites if site.status in STANDS] + [site for site in sites if site.status == "planned"]
    seen: set[tuple[tuple[str, ...], str | None]] = set()

    def group(ids: Sequence[str], user: str | None) -> Iterator[tuple[tuple[str, ...], str | None]]:
        found = (tuple(ids), user)
        if ids and may_go.issuperset(ids) and found not in seen:
            seen.add(found)
            yield found

    for number, site in enumerate(order):
        if site.site_id in blocked:
            continue
        # A planned step has what comes before it; the rest stand together.
        others = order[:number] if site.status == "planned" else [
            other for other in order if other is not site and other.status in STANDS]
        others = [other for other in others if other.site_id not in blocked]
        for wanted in prerequisites_for(site.facility_id):
            yield from group([other.site_id for other in others if other.facility_id in wanted],
                             site.site_id if site.site_id in may_go else None)

    openers = market_openers()
    counted = [site for site in order if site.site_id not in blocked]
    ports = evaluate_economies(sites, problem.economy_bodies, problem.system, "after_plan").ports
    facility = {site.site_id: site for site in order}
    if any(one.facility_id in CLOSED_AT_FIRST for one in counted):
        everywhere = [site.site_id for site in counted if site.facility_id in openers["system"]]
        for port in ports:
            here = facility[port.site_id]
            # The system's first port has its market from the start.
            if here.facility_id in CLOSED_AT_FIRST and here.site_id != problem.sites[0].site_id:
                linked = [site.site_id for site in counted if site.facility_id in openers["linked"]
                          and site.body_ref == here.body_ref] if port.role == "main" else []
                yield from group(sorted({*everywhere, *linked}), None)


def blocked_points(problem: Problem, sites: Sequence[Site], blocked: Sequence[str]) -> tuple[float, float]:
    """How many T2 and T3 points may come free before a blocked planned step
    could be built after all, which would change every sum after it."""
    steps = evaluate_plan(Plan(problem.system_id64, problem.bodies, tuple(sites))).steps
    room = [float("inf"), float("inf")]
    for step in steps:
        if step.site_id in blocked:
            for tier, (cost, before) in enumerate(((step.cost_t2, step.t2_before), (step.cost_t3, step.t3_before))):
                if before < cost:
                    room[tier] = min(room[tier], cost - before - 1)
    return room[0], room[1]


def spare_points(problem: Problem, sites: Sequence[Site]) -> tuple[float, float]:
    """How many T2 and T3 points the kept planned steps that spend can do
    without, before the first of them could not be built."""
    steps = evaluate_plan(Plan(problem.system_id64, problem.bodies, tuple(sites))).steps
    spare = [float("inf"), float("inf")]
    for step in steps:
        if step.view == "after_plan" and step.result != "BLOCKED":
            for tier, (cost, before) in enumerate(((step.cost_t2, step.t2_before), (step.cost_t3, step.t3_before))):
                if cost:
                    spare[tier] = min(spare[tier], before - cost)
    return spare[0], spare[1]
