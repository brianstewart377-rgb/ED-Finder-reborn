"""The smallest change that has a port sell one good.

"I want it to sell power generators": the builds to add, on the port's own
body (strong links; for a base in a star's belt that is the star, where the
engine counts it) or on others (weak links), each way worked out by the
planner's own engine and points before it is given, with what it hauls, what
it costs and earns, and which other goods come or go at any port of the plan.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from typing import Literal

from .budget import evaluate_plan
from .cargo import facility_cargo
from .catalogue import planner_facilities
from .economy import EconomyBody, EconomyResult, EconomySystem, evaluate_economies, place_of
from .goods import SURE, Good, GoodAt, PortGoods, all_goods, closed_markets, goods_of
from .plan import Body, Plan, Site

# At most this many builds are tried in one way, and this many ways given.
MOST_HERE, MOST_ELSEWHERE, MOST_WAYS = 6, 8, 3
# How many bodies are weighed up for builds elsewhere.
BODIES_TRIED = 6

Where = Literal['here', 'elsewhere']
Reason = Literal[
    'only_on_ground', 'only_in_orbit', 'passes_its_goods_on', 'not_placed', 'no_room', 'not_enough_room',
    # As many builds as are tried do not do it, and there is room for more.
    'too_many_builds']


@dataclass(frozen=True)
class Build:
    facility_id: str
    body_ref: str
    slot_kind: Literal['orbital', 'surface']


@dataclass(frozen=True)
class PortChange:
    """The goods a port would then sell and does not now (``gains``), and the
    other way round (``losses``)."""

    site_id: str
    gains: tuple[str, ...]
    losses: tuple[str, ...]


@dataclass(frozen=True)
class SellWay:
    """``builds``: one entry for each, in order. ``cost_*`` and ``earn_*``:
    their points; ``*_after``: what the whole plan is left with. ``reasons``:
    why Plan would block one of them, or what it does not know. ``before``
    and ``after``: the port's economies, strongest first."""

    where: Where
    builds: tuple[Build, ...]
    tonnes: int
    cost_t2: int
    cost_t3: int
    earn_t2: int
    earn_t3: int
    t2_after: int
    t3_after: int
    blocked: bool
    reasons: tuple[str, ...]
    good: GoodAt
    lead: int | None
    before: tuple[tuple[str, float], ...]
    after: tuple[tuple[str, float], ...]
    ports: tuple[PortChange, ...]


@dataclass(frozen=True)
class SellAnswer:
    """``now``: how the good stands at the port with the whole plan built.
    ``already``: it does as well as any port can. ``sold_at``: the other
    ports of the plan that sell it. ``cannot``: why there is no way here, or
    elsewhere."""

    now: GoodAt
    already: bool
    sold_at: tuple[str, ...]
    ways: tuple[SellWay, ...]
    cannot: Mapping[Where, Reason]


class _Asked:
    def __init__(self, plan: Plan, bodies: Sequence[EconomyBody], system: EconomySystem,
                 port: Site, good: Good, keep_free: Mapping[tuple[str, str], int]) -> None:
        self.plan, self.bodies, self.system, self.port, self.good = plan, bodies, system, port, good
        self.rule = good.rule(port.slot_kind)
        self.places = {site.site_id: site.slot_kind for site in plan.sites}
        self.base = self.economies(())
        self.goods_now = self.all_ports(self.base, ())
        taken = Counter((site.body_ref, site.slot_kind) for site in plan.sites if site.status != 'demolished')
        # Free slots by body and kind; None where nobody has counted them.
        self.free: dict[tuple[str, str], int | None] = {}
        for body in plan.bodies:
            for kind, slots in (('orbital', body.orbital_slots), ('surface', body.surface_slots)):
                if body.is_belt or (kind == 'surface' and body.is_landable is not True):
                    slots = 0
                self.free[body.body_ref, kind] = (
                    None if slots is None else max(0, slots - taken[body.body_ref, kind]
                                                   - keep_free.get((body.body_ref, kind), 0)))
        # A base in a star's belt counts at the star, as the engine has it:
        # the builds that are its own go there, and the star is not another body.
        self.at = {belt: star for belt, star in place_of(bodies).items() if (star, 'orbital') in self.free}
        self.home = self.at.get(port.body_ref, port.body_ref)

    def sites(self, builds: Iterable[Build]) -> tuple[Site, ...]:
        return (*self.plan.sites, *(
            Site(f'+{number}', build.facility_id, build.body_ref, build.slot_kind, 'planned')
            for number, build in enumerate(builds)))

    def economies(self, builds: Sequence[Build]) -> EconomyResult:
        return evaluate_economies(self.sites(builds), self.bodies, self.system, 'after_plan')

    def here(self, result: EconomyResult) -> PortGoods:
        """The one good at the one port."""
        port = next(port for port in result.ports if port.site_id == self.port.site_id)
        return goods_of(port, self.port.slot_kind, {self.good.symbol: self.good})

    def all_ports(self, result: EconomyResult, builds: Sequence[Build]) -> dict[str, frozenset[str]]:
        """What each port of the plan sells, once its market is open."""
        counted = [site for site in self.sites(builds) if site.status != 'demolished']
        closed = closed_markets(counted, result.ports, self.plan.sites[0].site_id)
        return {port.site_id: frozenset() if port.site_id in closed
                else frozenset(goods_of(port, self.places[port.site_id]).having('sells'))
                for port in result.ports}

    def done(self, found: PortGoods) -> bool:
        """The good stands as well here as it does at any real port."""
        word = found.goods[self.good.symbol].word
        if word == 'sells':
            return True
        if self.rule.surest >= SURE and not self.good.only_under:
            return False
        best = [name for name, seen in self.rule.made_by.items() if seen.share == self.rule.surest]
        return word == 'perhaps' and any(name in found.deciding for name in best)

    def way(self, where: Where, builds: Sequence[Build]) -> SellWay:
        result = self.economies(builds)
        found, goods = self.here(result), self.all_ports(result, builds)
        budget = evaluate_plan(Plan(self.plan.system_id64, self.plan.bodies, self.sites(builds)))
        steps = budget.steps[len(self.plan.sites):]

        def ranked(of: EconomyResult) -> tuple[tuple[str, float], ...]:
            port = next(port for port in of.ports if port.site_id == self.port.site_id)
            return tuple((economy.name, economy.strength) for economy in port.economies if economy.strength > 0)

        changes = []
        for site_id, before in self.goods_now.items():
            gains, losses = goods[site_id] - before, before - goods[site_id]
            if gains or losses:
                changes.append(PortChange(site_id, tuple(sorted(gains)), tuple(sorted(losses))))
        return SellWay(
            where, tuple(builds), sum(facility_cargo(build.facility_id).cargo.tonnes for build in builds),
            sum(step.cost_t2 for step in steps), sum(step.cost_t3 for step in steps),
            sum(step.reward_t2 for step in steps), sum(step.reward_t3 for step in steps),
            budget.after_plan.t2, budget.after_plan.t3,
            any(step.result == 'BLOCKED' for step in steps),
            tuple(dict.fromkeys(reason for step in steps for reason in step.reasons)),
            found.goods[self.good.symbol], found.lead, ranked(self.base), ranked(result), tuple(changes),
        )


def _order(way: SellWay) -> tuple[bool, int, int, int]:
    """The best first: one that can be built, then one that takes no good
    away, then the fewest builds, then the least to haul."""
    return way.blocked, sum(len(port.losses) for port in way.ports), len(way.builds), way.tonnes


def _kinds(good: Good, place: str) -> dict[tuple[str, int, str], list[str]]:
    """The facilities that are not ports and give an economy that makes the
    good, by (economy, tier, where they go): those of one kind give a port
    the same links, and differ in cargo and points."""
    rule = good.orbital if place == 'orbital' else good.surface
    makers = {name for name, seen in rule.made_by.items() if seen.share == rule.surest or seen.share >= SURE}
    found: dict[tuple[str, int, str], list[str]] = {}
    for facility_id, template in sorted(planner_facilities().items()):
        if template.is_port or template.economy not in makers:
            continue
        for kind, can in (('orbital', template.can_go_orbital), ('surface', template.can_go_surface)):
            if can:
                found.setdefault((template.economy, template.tier, kind), []).append(facility_id)
    return found


def _tonnes(facility_id: str) -> int:
    return facility_cargo(facility_id).cargo.tonnes


def ways_to_sell(
    plan: Plan, bodies: Sequence[EconomyBody], system: EconomySystem, site_id: str, symbol: str,
    keep_free: Mapping[tuple[str, str], int] | None = None,
) -> SellAnswer:
    """The smallest changes that have the port ``site_id`` sell the good, with
    the whole plan built. ``keep_free``: by body and kind, how many free slots
    nothing is to be built in. Raises KeyError for an unknown port or good."""
    port = {site.site_id: site for site in plan.sites}[site_id]
    if port.status == 'demolished' or not planner_facilities()[port.facility_id].is_port:
        raise KeyError(site_id)
    good = all_goods()[symbol]
    asked = _Asked(plan, bodies, system, port, good, keep_free or {})
    now = asked.here(asked.base)
    sold_at = tuple(other for other, goods in asked.goods_now.items() if other != site_id and symbol in goods)
    role = next(item.role for item in asked.base.ports if item.site_id == site_id)

    def none(reason: Reason) -> SellAnswer:
        return SellAnswer(now.goods[symbol], False, sold_at, (), {'here': reason})

    if asked.done(now):
        return SellAnswer(now.goods[symbol], True, sold_at, (), {})
    if not asked.rule.made_by:
        return none('only_on_ground' if port.slot_kind == 'orbital' else 'only_in_orbit')
    if role == 'unplaced':
        return none('not_placed')
    if role == 'converted':
        return none('passes_its_goods_on')

    kinds = _kinds(good, port.slot_kind)
    cannot: dict[Where, Reason] = {}
    ways: list[SellWay] = []

    here: list[SellWay] = []
    room = more = False
    for (_, _, kind), facilities in kinds.items():
        free = asked.free[asked.home, kind]
        most = MOST_HERE if free is None else min(free, MOST_HERE)
        room, more = room or most > 0, more or free is None or free > most
        for number in range(1, most + 1):
            builds = [Build(facilities[0], asked.home, kind)] * number
            if asked.done(asked.here(asked.economies(builds))):
                here += [asked.way('here', [Build(facility_id, asked.home, kind)] * number)
                         for facility_id in facilities]
                break
    if here:
        first = min(here, key=_order)
        ways.append(first)
        lighter = min(here, key=lambda way: (way.blocked, way.tonnes))
        if lighter.tonnes < first.tonnes and lighter.blocked <= first.blocked:
            ways.append(lighter)
    else:
        cannot['here'] = 'too_many_builds' if more else 'not_enough_room' if room else 'no_room'

    elsewhere = _elsewhere(asked, kinds)
    if isinstance(elsewhere, str):
        cannot['elsewhere'] = elsewhere
    else:
        ways.append(elsewhere)
    ways.sort(key=_order)
    return SellAnswer(now.goods[symbol], False, sold_at, tuple(ways[:MOST_WAYS]), cannot)


def _elsewhere(asked: _Asked, kinds: Mapping[tuple[str, int, str], Sequence[str]]) -> SellWay | Reason:
    """The fewest weak links that do it: 5 points each, whatever is built.
    Where there is no such way, why."""
    ports_at = {asked.at.get(site.body_ref, site.body_ref) for site in asked.plan.sites
                if site.status != 'demolished' and planner_facilities()[site.facility_id].is_port}

    def slots(kind: str) -> list[tuple[Body, int]]:
        """Bodies with slots known to be free, those with no port first: a
        build beside another port gives that one a strong link."""
        found = [(body, asked.free[body.body_ref, kind] or 0) for body in asked.plan.bodies
                 if asked.at.get(body.body_ref, body.body_ref) != asked.home]
        return sorted(((body, free) for body, free in found if free > 0),
                      key=lambda item: (item[0].body_ref in ports_at, -item[1]))

    best: SellWay | None = None
    more = False
    tried: set[tuple[str, str]] = set()
    for (economy, _, kind), facilities in sorted(kinds.items(), key=lambda item: min(map(_tonnes, item[1]))):
        # Any tier gives the same weak link, so the lightest does.
        if (economy, kind) in tried:
            continue
        tried.add((economy, kind))
        facility_id = min(facilities, key=_tonnes)
        there = slots(kind)
        spots = [body.body_ref for body, free in there for _ in range(free)]
        more = more or len(spots) > MOST_ELSEWHERE
        for number in range(1, min(len(spots), MOST_ELSEWHERE) + 1):
            if not asked.done(asked.here(asked.economies(
                    [Build(facility_id, body_ref, kind) for body_ref in spots[:number]]))):
                continue
            for start in range(min(len(there), BODIES_TRIED)):
                turned = [body.body_ref for body, free in (*there[start:], *there[:start]) for _ in range(free)]
                way = asked.way('elsewhere', [Build(facility_id, ref, kind) for ref in turned[:number]])
                if best is None or _order(way) < _order(best):
                    best = way
            break
    return best or ('too_many_builds' if more else 'not_enough_room')
