"""What the solver reads from Plan's own engine.

Every number the solver adds up is one Plan's engine gave it. Small test
plans ("probes") are worked out by ``evaluate_economies`` and their items read
back: what a port starts with, what a facility sends its port, what a
planetary port sends the port above it, and what one weak link is worth.
Points, port costs and which sites count come from ``evaluate_plan``, and what
a build adds to the system's stats from the Summary's own sums (cpe/stats.py).
Nothing here holds a rule's value, so a change to the rulebook or to the
engine needs no change here.

All strengths and stats are whole hundredths, as the engine keeps them.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from functools import cache

from edfinder_api.cpe import (
    Body,
    EconomyBody,
    EconomySystem,
    Plan,
    Site,
    evaluate_economies,
    place_of,
    evaluate_plan,
)
from edfinder_api.cpe.catalogue import planner_facilities
from edfinder_api.cpe.rules import rule
from edfinder_api.cpe.stats import STATS, system_stats, weighted_system_stats
from edfinder_api.mechanics import cp_rules

ORBITAL, SURFACE = "orbital", "surface"
KINDS = (ORBITAL, SURFACE)
# Plan's own limit on a plan's length (cpe/plan.py).
MAX_SITES = 300


def hundredths(value: float) -> int:
    """The engine's strengths are exact hundredths; keep them whole."""
    return round(value * 100)


def plan_stats(sites: Sequence[Site], weighted: bool) -> dict[str, int]:
    """The five system stats with the whole plan built, as the Summary counts
    them: plain sums, or with the weighting of the first port and of later
    builds (RB-0030) where the member has that on."""
    found = (weighted_system_stats if weighted else system_stats)(sites, "after_plan")
    return {name: hundredths(getattr(found, name)) for name in STATS}


@cache
def economy_names() -> tuple[str, ...]:
    """Every economy a port can have: those a body gives a colony port
    (RB-0010, RB-0011) and those the catalogue's facilities and specialised
    ports carry."""
    names = {name for group in ("RB-0010", "RB-0011")
             for found in rule(group).value["economies"].values() for name in found}
    for template in planner_facilities().values():
        if template.economy and not template.is_colony_port:
            names.add(template.economy)
    return tuple(sorted(names))


def is_big_port(facility_id: str) -> bool:
    """A port whose cost rises with each one built (Coriolis and larger)."""
    return cp_rules.escalating_port_tier(planner_facilities()[facility_id]) is not None


class Probes:
    """The engine's own numbers for one system, each from a small test plan."""

    def __init__(self, bodies: Sequence[EconomyBody], system: EconomySystem) -> None:
        self._bodies = tuple(bodies)
        self._system = system
        self._found: dict[tuple, Mapping[str, int]] = {}
        small_ports = sorted(
            (template.can_go_surface, facility_id)
            for facility_id, template in planner_facilities().items()
            if template.is_port and not is_big_port(facility_id) and not template.needs_ringed_body)
        # Any small port will do as the port a probe's sender links to.
        self._port = {
            ORBITAL: next(facility_id for on_ground, facility_id in small_ports if not on_ground),
            SURFACE: next(facility_id for on_ground, facility_id in small_ports if on_ground),
        }

    def _ports(self, *sites: Site):
        return evaluate_economies(sites, self._bodies, self._system, "after_plan").ports

    def _items(self, port, wanted: str, source: str | None = None) -> Mapping[str, int]:
        found: Counter[str] = Counter()
        for economy in port.economies:
            for item in economy.items:
                if item.kind == wanted and (source is None or source in item.source_site_ids):
                    found[economy.name] += hundredths(item.value)
        return dict(found)

    def own(self, port_id: str, body_ref: str, kind: str) -> Mapping[str, int]:
        """What a port of this type starts with at this body, by economy."""
        key = ("own", port_id, body_ref, kind)
        if key not in self._found:
            (port,) = self._ports(Site("port", port_id, body_ref, kind, "complete"))
            self._found[key] = self._items(port, "own")
        return self._found[key]

    def link(self, facility_id: str, body_ref: str, kind: str) -> Mapping[str, int]:
        """What one facility here sends the body's port, by economy: its
        strong link. For a small port, what it sends when it stands beside a
        port that leads it (a "nested" port: one link for each economy it
        starts with). Empty for a facility with no economy."""
        key = ("link", facility_id, body_ref, kind)
        if key not in self._found:
            # A nested ground port has to stand beside a ground port: beside
            # an orbital one it would be the body's planetary port instead.
            nested_on_ground = planner_facilities()[facility_id].is_port and kind == SURFACE
            beside = SURFACE if nested_on_ground else ORBITAL
            ports = self._ports(
                Site("port", self._port[beside], body_ref, beside, "complete"),
                Site("sender", facility_id, body_ref, kind, "complete"))
            leading = next(port for port in ports if port.site_id == "port")
            self._found[key] = self._items(leading, "strong_link", "sender")
        return self._found[key]

    def planetary(self, port_id: str, body_ref: str) -> Mapping[str, int]:
        """What a ground port here sends the orbital port above it, by
        economy (the planetary port's own link, RB-0029)."""
        key = ("planetary", port_id, body_ref)
        if key not in self._found:
            ports = self._ports(
                Site("port", self._port[ORBITAL], body_ref, ORBITAL, "complete"),
                Site("ground", port_id, body_ref, SURFACE, "complete"))
            leading = next(port for port in ports if port.site_id == "port")
            self._found[key] = self._items(leading, "planetary_port_link")
        return self._found[key]

    def stats(self, facility_id: str, weighted: bool) -> Mapping[str, int]:
        """What one more build of this type adds to the system's stats. It is
        never the first build counted: that is the system's first port, which
        is always kept."""
        key = ("stats", facility_id, weighted)
        if key not in self._found:
            first = Site("first", self._port[ORBITAL], None, ORBITAL, "complete")
            before = plan_stats((first,), weighted)
            after = plan_stats((first, Site("next", facility_id, None, ORBITAL, "complete")), weighted)
            self._found[key] = {name: after[name] - before[name] for name in STATS}
        return self._found[key]

    def weak(self) -> int:
        """What one weak link is worth. 0 where the system has one body, or a
        star and its belts alone: no link can cross between bodies there."""
        key = ("weak",)
        if key not in self._found:
            # Two bodies that do not count at one place, whatever their order.
            at = place_of(self._bodies)
            apart: dict[str, str] = {}
            for body in self._bodies:
                apart.setdefault(at.get(body.body_ref, body.body_ref), body.body_ref)
            refs = list(apart.values())[:2]
            catalogue = planner_facilities()
            sender = min(facility_id for facility_id, template in catalogue.items()
                         if template.economy and not template.is_port)
            value = 0
            if len(refs) == 2:
                (port,) = self._ports(
                    Site("port", self._port[ORBITAL], refs[0], ORBITAL, "complete"),
                    Site("sender", sender, refs[1],
                         SURFACE if catalogue[sender].needs_surface else ORBITAL, "complete"))
                value = sum(self._items(port, "weak_links").values())
            self._found[key] = {"weak": value}
        return self._found[key]["weak"]


@dataclass(frozen=True)
class Kept:
    """The sites the solver builds around, as Plan's engine sees them.

    ``t2``, ``t3``: the points left once every kept step that counts is paid
    for and credited. ``big_ports``: how many ports have already raised the
    price of the next. ``occupied``: slots taken, by body and kind. ``top``: by
    body and kind, the port that leads there (the body's main port, or the
    planetary port below an orbital one). ``strength``: each such port's
    economies. ``weak_senders``: how many weak links each body sends, by
    economy. ``facility_senders``: the facilities that send a link, as (body,
    kind, facility). ``blocked``: kept planned steps that Plan blocks.
    """

    sites: tuple[Site, ...]
    t2: int
    t3: int
    big_ports: int
    occupied: Mapping[tuple[str, str], int]
    top: Mapping[tuple[str, str], str]
    strength: Mapping[str, Mapping[str, int]]
    weak_senders: Mapping[tuple[str, str], int]
    facility_senders: tuple[tuple[str, str, str], ...]
    blocked: tuple[str, ...]

    def standing(self, gone: Collection[str] = ()) -> tuple[Site, ...]:
        """The sites that count, for what another build needs, once those
        named in ``gone`` are taken down."""
        return tuple(site for site in self.sites if site.status != "demolished"
                     and site.site_id not in self.blocked and site.site_id not in gone)


def read_kept(
    system_id64: int,
    bodies: Sequence[Body],
    economy_bodies: Sequence[EconomyBody],
    system: EconomySystem,
    sites: Sequence[Site],
    probes: Probes,
) -> Kept:
    """Work the kept sites out with Plan's engine. Raises ``PlanInvalid`` (its
    own error) for a plan Plan refuses."""
    sites = tuple(sites)
    evaluation = evaluate_plan(Plan(system_id64, tuple(bodies), sites))
    counts = [step for step in evaluation.steps if step.result in ("COUNTED", "OK", "NEEDS_INFO")]
    by_id = {site.site_id: site for site in sites}
    # A blocked step takes no slot in Plan's count, but it is still in the
    # member's plan: nothing new is put where it means to go.
    occupied = Counter((site.body_ref, site.slot_kind) for site in sites
                       if site.status != "demolished" and site.body_ref is not None)

    catalogue = planner_facilities()
    # A build in a star's belt counts at the star.
    at = place_of(economy_bodies)
    top: dict[tuple[str, str], str] = {}
    strength: dict[str, dict[str, int]] = {}
    weak_senders: Counter[tuple[str, str]] = Counter()
    facility_senders: list[tuple[str, str, str]] = []
    economies = evaluate_economies(sites, tuple(economy_bodies), system, "after_plan")
    for port in economies.ports:
        site = by_id[port.site_id]
        if port.role in ("main", "remaining_planetary"):
            top[(at.get(site.body_ref, site.body_ref), site.slot_kind)] = site.site_id
            strength[site.site_id] = {economy.name: hundredths(economy.strength)
                                      for economy in port.economies}
        elif port.role == "converted":
            # A port that another leads sends one weak link for each economy
            # it starts with (all it has).
            for economy in port.economies:
                weak_senders[(at.get(site.body_ref, site.body_ref), economy.name)] += 1
    for site in sites:
        if site.status == "demolished" or site.body_ref is None or catalogue[site.facility_id].is_port:
            continue
        sent = probes.link(site.facility_id, site.body_ref, site.slot_kind)
        if sent:
            here = at.get(site.body_ref, site.body_ref)
            facility_senders.append((here, site.slot_kind, site.facility_id))
            for economy in sent:
                weak_senders[(here, economy)] += 1
    return Kept(
        sites=sites,
        t2=evaluation.after_plan.t2,
        t3=evaluation.after_plan.t3,
        big_ports=sum(step.counted_port_number is not None for step in counts),
        occupied=dict(occupied),
        top=top,
        strength=strength,
        weak_senders=dict(weak_senders),
        facility_senders=tuple(facility_senders),
        blocked=tuple(step.site_id for step in evaluation.steps if step.result == "BLOCKED"),
    )
