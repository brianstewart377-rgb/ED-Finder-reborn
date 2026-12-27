"""The layout as a model of whole-number decisions, built from the engine's
own numbers.

The decisions are how many of each facility to build on each body, in orbit
or on the ground; which port, if any, to found where a body has none; and the
order of the big ports, whose cost rises with each one. The rows keep to what
Plan checks: free slots, prerequisites, enough points at every step that
spends them, and the plan's length. Each watched port's market is a sum of
the engine's numbers over those decisions, so the model's figure and Plan's
figure for the finished plan are the same number.

Bodies that no watched port is at are all alike to the model: a facility on
any of them sends the same weak links, earns the same points and costs the
same. They are counted together (``ANYWHERE``), which keeps the model small
and quick, and the counts are shared out over those bodies afterwards.

Kept simple on purpose, so that every sum stays exact:

- a new port is founded only where it leads (a body with no port, or the
  ground of a body whose only ports are in orbit), at most one in orbit and
  one on the ground per body. No port already there ever changes its part;
- a small port may also be put beside a port that leads it ("nested"), when
  that is allowed. It then counts as a sender, like a facility.

The method is EDCPS's (github.com/gaborauth/ed-colonisation-planner, GPL-3.0:
read for the idea, nothing copied): a mixed-integer model over facility
counts. What differs is that the port is a decision in the model and each
market is added up exactly.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace

from edfinder_api.cpe import Body, Site, place_of
from edfinder_api.cpe.cargo import facility_cargo
from edfinder_api.cpe.catalogue import planner_facilities, prerequisites_for
from edfinder_api.cpe.goods import CLOSED_AT_FIRST, market_openers
from edfinder_api.mechanics import cp_rules

from .demolish import blocked_points, candidates, must_stay, spare_points
from .engine import KINDS, MAX_SITES, ORBITAL, SURFACE, Kept, Probes, economy_names, is_big_port, plan_stats
from .problem import BadRequest, Disagreement, Floor, Options, Problem, Target, second_lead

CONTRABAND = "Contraband"
# What the aim is made of, in hundredths of strength. A target's first
# economy counts in full, its second for half, and every other economy at
# that port counts against it for a quarter (a purer market). Each hundredth
# by which an asked-for lead is missed costs far more than any of those can
# win, so the order comes first and strength second.
SECOND_WEIGHT = 0.5
OTHERS_WEIGHT = 0.25
ORDER_WEIGHT = 20.0
# A stat asked for ("at least 20") is a floor: each hundredth of a point by
# which it is missed costs as much as a hundredth of a lead. Only where no
# market is asked for do the stats asked for count towards the aim as well,
# so that there is a range from just enough to the most there can be: a point
# is worth ten hundredths of strength, or 2,000 tonnes at the usual rate.
STAT_WEIGHT = 0.1
# What a build takes is Plan's own figure for it, in tonnes of cargo
# (cpe/cargo.py). 200 tonnes have to win a hundredth of strength to be worth
# hauling.
TONNE_WEIGHT = 0.005
# Taking down a build that stands has to win this many hundredths of strength
# (as much as one Tier 1 strong link gives), and what its goods are worth.
DEMOLISH_WEIGHT = 40.0
# A build on ground slots whose count is a prediction is a guess: it has to
# be worth half a hundredth more than the same build on counted slots.
GUESS_WEIGHT = 0.5

# In place of a body: any of the bodies that no watched port is at.
ANYWHERE = ""

Terms = dict[int, float]


class Lp:
    """Columns that are whole numbers from 0 up (unless said otherwise), and
    rows that bound sums of them."""

    def __init__(self) -> None:
        self.upper: list[float] = []
        self.whole: list[bool] = []
        self.rows: list[tuple[Terms, float, float]] = []

    def column(self, upper: float, *, whole: bool = True) -> int:
        self.upper.append(upper)
        self.whole.append(whole)
        return len(self.upper) - 1

    def row(self, terms: Mapping[int, float], least: float = -math.inf, most: float = math.inf) -> None:
        self.rows.append(({column: value for column, value in terms.items() if value}, least, most))


@dataclass
class Linear:
    """A sum over columns plus a constant, in whole hundredths or points."""

    terms: dict[int, int] = field(default_factory=dict)
    constant: int = 0

    def add(self, terms: Mapping[int, int], times: int = 1) -> Linear:
        for column, value in terms.items():
            self.terms[column] = self.terms.get(column, 0) + times * value
        return self

    def copy(self) -> Linear:
        return Linear(dict(self.terms), self.constant)

    def fixed(self) -> bool:
        """Nothing the solver decides changes it."""
        return not any(self.terms.values())

    def value(self, values: Sequence[int]) -> int:
        return self.constant + sum(value * values[column] for column, value in self.terms.items())


@dataclass(frozen=True)
class Build:
    """One kind of new site: a facility at a body, in orbit or on the ground.
    ``role``: ``port`` for a port that will lead there, ``nested_port`` for a
    small port beside one that leads it, else ``facility``. ``guess``: it
    goes on ground slots whose count is a prediction."""

    facility_id: str
    body_ref: str
    kind: str
    role: str = "facility"
    guess: bool = False


@dataclass(frozen=True)
class Asked:
    """A target, with the port it means worked out: the body, which of its
    ports (``main`` only where the body has no port yet), and the kept port's
    site id where there is one. ``body_ref`` is the star for its belt, whose
    builds count there; ``built_at``: where a port that is not there yet is to
    stand, the star or the belt that was asked for."""

    target: Target
    body_ref: str
    port: str
    site_id: str | None
    built_at: str | None = None


@dataclass
class Watched:
    """A port whose market the model adds up: a target, or a port that is
    only protected (``asked`` is None)."""

    body_ref: str
    port: str
    site_id: str | None
    economies: dict[str, Linear]
    asked: Asked | None = None
    # For a protected port: the economies that are kept ahead.
    ahead: tuple[str, ...] = ()


@dataclass
class FloorRow:
    """A stat that must come to at least so much: the asked-for floor, and
    the least its new builds must add, in hundredths, to reach it. ``short``
    is the column that holds how far that is missed; None where nothing the
    solver decides changes the stat."""

    floor: Floor
    least: int
    short: int | None


@dataclass
class Model:
    lp: Lp
    columns: dict[Build, int]
    gain: Terms
    # The gain before any cargo is counted against it.
    aim: Terms
    # Each asked-for lead that may be missed: the column that holds how far
    # it is missed (None where nothing the solver decides changes it), and the
    # row that says so (its terms, and the least they must come to with that
    # column).
    misses: list[tuple[int | None, Terms, float]]
    # The system's stats after the plan, and the ones that have a floor.
    stats: dict[str, Linear]
    floors: list[FloorRow]
    watched: list[Watched]
    # Big ports: (points class, place in the order) -> column.
    places: dict[tuple[tuple[int, int, int], int], int]
    t2: Linear
    t3: Linear
    tonnes: dict[int, int]
    # For sharing out what is built ``ANYWHERE``: by kind, and by whether
    # the slot counts are predictions, those bodies and their free slots.
    shared: dict[tuple[str, bool], list[tuple[str, int]]]
    body_order: dict[str, int]
    # What may be taken down: a yes/no column for each such build. Its tonnes
    # are those hauled into it, which are lost.
    removals: dict[int, Site]

    def chosen(self, values: Sequence[int]) -> list[tuple[Build, int]]:
        """The new sites of a solution, one entry each with its column, body
        by body. What was counted for ``ANYWHERE`` is given its bodies here:
        each is filled before the next is begun."""
        found = [(build, column) for build, column in self.columns.items()
                 if build.body_ref != ANYWHERE for _ in range(values[column])]
        taken = Counter((build.body_ref, build.kind) for build, _ in found)
        for (kind, guess), bodies in self.shared.items():
            waiting = [(build, column) for build, column in self.columns.items()
                       if (build.body_ref, build.kind, build.guess) == (ANYWHERE, kind, guess)
                       for _ in range(values[column])]
            for ref, room in bodies:
                share = max(0, room - taken[(ref, kind)])
                found.extend((replace(build, body_ref=ref), column) for build, column in waiting[:share])
                del waiting[:share]
            if waiting:
                raise Disagreement(f"{len(waiting)} {kind} builds were left with no body to go to.")
        return sorted(found, key=lambda pair: (self.body_order[pair[0].body_ref], pair[0].kind,
                                               pair[0].role, pair[0].facility_id))

    def going(self, values: Sequence[int]) -> dict[str, int]:
        """The builds a solution takes down, by site, each with its column."""
        return {site.site_id: column for column, site in self.removals.items() if values[column]}

    def gain_at(self, weight: float) -> Terms:
        """The aim, with each tonne of cargo counting ``weight`` hundredths
        of strength against its build."""
        gain = dict(self.aim)
        for column, tonnes in self.tonnes.items():
            gain[column] = gain.get(column, 0.0) - weight * tonnes
        return gain

    def missed(self, values: Sequence[int]) -> int:
        """How far the asked-for leads that new builds can change are missed
        in all, in hundredths."""
        return sum(
            max(0, round(least - sum(value * values[column] for column, value in terms.items())))
            for short, terms, least in self.misses if short is not None)

    @property
    def missed_whatever(self) -> int:
        """The same for those no build changes."""
        return sum(max(0, round(least)) for short, _, least in self.misses if short is None)

    def missed_floors(self, values: Sequence[int]) -> int:
        """How far the asked-for stats that new builds can change are missed
        in all, in hundredths of a point."""
        return sum(
            max(0, row.least - (self.stats[row.floor.stat].value(values) - self.stats[row.floor.stat].constant))
            for row in self.floors if row.short is not None)

    def big_port_order(self, values: Sequence[int]) -> list[Build]:
        """The new big ports in the order the model paid for them."""
        waiting: dict[tuple[int, int, int], list[Build]] = defaultdict(list)
        for build, _ in self.chosen(values):
            if is_big_port(build.facility_id):
                waiting[_points_class(build.facility_id)].append(build)
        ordered = sorted((place, group) for (group, place), column in self.places.items() if values[column])
        return [waiting[group].pop(0) for _, group in ordered]


def _points_class(facility_id: str) -> tuple[int, int, int]:
    """Big ports that the points rules cannot tell apart: tier, and the
    points one gives."""
    template = planner_facilities()[facility_id]
    return (cp_rules.escalating_port_tier(template), template.yellow_cp_generated,
            template.green_cp_generated)


def resolve_targets(problem: Problem, options: Options, kept: Kept) -> list[Asked]:
    """Work out which port each target means, and refuse what cannot be
    asked."""
    bodies = {body.body_ref for body in problem.bodies}
    at = place_of(problem.economy_bodies)
    sites = {site.site_id: site for site in kept.sites}
    set_aside = {site.site_id for site in problem.sites} - set(sites)
    asked: list[Asked] = []
    for target in options.targets:
        if target.site_id is not None:
            site = sites.get(target.site_id)
            if site is None:
                reason = ("is a planned site that was set aside: keep planned sites, or name its body"
                          if target.site_id in set_aside else "is not in the plan")
                raise BadRequest(f"Target port {target.site_id!r} {reason}.")
            if not planner_facilities()[site.facility_id].is_port:
                raise BadRequest(f"Target {target.site_id!r} is not a port.")
            home = at.get(site.body_ref, site.body_ref)
            if kept.top.get((home, site.slot_kind)) != site.site_id:
                raise BadRequest(
                    f"Target port {target.site_id!r} does not lead at its body, so nothing built "
                    "can change its market. Name the port that leads there.")
            asked.append(Asked(target, home, site.slot_kind, site.site_id))
            continue
        ref = target.body_ref
        if ref not in bodies:
            raise BadRequest(f"Target body {ref!r} is not in the plan.")
        built_at, ref = ref, at.get(ref, ref)
        orbital, surface = kept.top.get((ref, ORBITAL)), kept.top.get((ref, SURFACE))
        if target.port == "main":
            if orbital is not None:
                asked.append(Asked(target, ref, ORBITAL, orbital))
            elif surface is not None:
                asked.append(Asked(target, ref, SURFACE, surface))
            else:
                asked.append(Asked(target, ref, "main", None, built_at))
        elif target.port == ORBITAL:
            if orbital is None and surface is not None:
                raise BadRequest(
                    f"Body {ref!r} has a ground port and no orbital one. A new orbital port would "
                    "take over as its main port, which the solver does not plan. Name the ground port.")
            asked.append(Asked(target, ref, ORBITAL, orbital, built_at))
        else:
            asked.append(Asked(target, ref, SURFACE, surface, built_at))
    seen: dict[str, set[str]] = defaultdict(set)
    for item in asked:
        if item.port in seen[item.body_ref]:
            raise BadRequest(f"Two targets name the same port at body {item.body_ref!r}.")
        seen[item.body_ref].add(item.port)
    for ref, ports in seen.items():
        if "main" in ports and len(ports) > 1:
            raise BadRequest(
                f"Body {ref!r} has no port yet and more than one target. Say which is the orbital "
                "port and which the ground port.")
    return asked


class _Builder:
    """Builds one model, a part at a time (``build_model`` gives the order)."""

    def __init__(self, problem: Problem, options: Options, kept: Kept, probes: Probes,
                 asked: Sequence[Asked]) -> None:
        self.problem, self.options, self.kept, self.probes, self.asked = problem, options, kept, probes, asked
        self.catalogue = planner_facilities()
        self.at_star = place_of(problem.economy_bodies)
        self.belts: dict[str, list[str]] = defaultdict(list)
        for belt, star in self.at_star.items():
            self.belts[star].append(belt)
        self.lp = Lp()
        self.columns: dict[Build, int] = {}
        self.gain: Terms = defaultdict(float)
        self.misses: list[tuple[int | None, Terms, float]] = []
        self.names = economy_names()
        self.weak = probes.weak()
        self.bodies: dict[str, Body] = {body.body_ref: body for body in problem.bodies}
        # Where a ground port is asked for and no orbital one, none is put
        # in orbit: it would take the orbital links away from the one asked for.
        ports_asked = defaultdict(set)
        for item in asked:
            ports_asked[item.body_ref].add(item.port)
        self.orbit_stays_empty = {ref for ref, ports in ports_asked.items() if ports == {SURFACE}}
        self.orbit_is_asked = {ref for ref, ports in ports_asked.items() if ORBITAL in ports}
        self.removals: dict[int, Site] = {
            self.lp.column(1): site for site in candidates(problem, options, kept.sites, kept.blocked)}
        # What each of them sends its body's port now, and where they stand.
        self.lost_links = {column: probes.link(site.facility_id, site.body_ref, site.slot_kind)
                           for column, site in self.removals.items()}
        self.gone: dict[tuple[str, str], list[int]] = defaultdict(list)
        for column, site in self.removals.items():
            self.gone[(site.body_ref, site.slot_kind)].append(column)

    def home(self, ref: str) -> str:
        """The body whose port and links a build at this place belongs to: the
        star, for its belt. Slots alone go by the place itself."""
        return self.at_star.get(ref, ref)

    # -- what may be built where ------------------------------------------------

    def capacity(self) -> dict[tuple[str, str], int]:
        free = {}
        for body in self.problem.bodies:
            if self.options.only_body not in (None, body.body_ref):
                continue
            for kind, slots in ((ORBITAL, body.orbital_slots), (SURFACE, body.surface_slots)):
                if slots is None:
                    continue
                if kind == SURFACE and (body.is_landable is not True or (
                        body.body_ref in self.problem.predicted_surface
                        and not self.options.use_predicted_slots)):
                    continue
                room = (slots - self.kept.occupied.get((body.body_ref, kind), 0)
                        - self.options.keep_free.get((body.body_ref, kind), 0))
                # Room there could be, once what may go there has gone.
                room = max(0, room) + len(self.gone.get((body.body_ref, kind), ()))
                if room > 0:
                    free[(body.body_ref, kind)] = room
        return free

    def allowed(self, facility_id: str) -> bool:
        template = self.catalogue[facility_id]
        if facility_id in self.options.forbid:
            return False
        if template.economy == CONTRABAND and not self.options.criminal:
            return False
        return self.options.big_ports or not is_big_port(facility_id)

    def fits(self, facility_id: str, body: Body, kind: str) -> bool:
        template = self.catalogue[facility_id]
        if not (template.can_go_orbital if kind == ORBITAL else template.can_go_surface):
            return False
        if template.needs_ringed_body:
            return body.is_ringed is True
        # A star's asteroid belt takes only an asteroid base.
        return not body.is_belt

    def has_port(self, ref: str, kind: str | None = None) -> bool:
        ref = self.home(ref)
        if kind is not None:
            return (ref, kind) in self.kept.top
        return (ref, ORBITAL) in self.kept.top or (ref, SURFACE) in self.kept.top

    def add_columns(self) -> None:
        self.free = self.capacity()
        candidates = [facility_id for facility_id in sorted(self.catalogue) if self.allowed(facility_id)]
        # The bodies a watched port is at, or will be: targets, and the
        # ports that are protected. Every other body is like every other.
        watched = {item.body_ref for item in self.asked}
        if self.options.protect_other_ports:
            watched.update(ref for ref, _ in self.kept.top)
        watched.update(self.home(ref) for ref, _ in self.gone)
        self.shared: dict[tuple[str, bool], list[tuple[str, int]]] = defaultdict(list)
        for (ref, kind), room in self.free.items():
            if ref not in watched and not self.bodies[ref].is_belt:
                self.shared[(kind, self.guessed(ref, kind))].append((ref, room))
        for (kind, guess), bodies in self.shared.items():
            room = sum(count for _, count in bodies)
            for facility_id in candidates:
                template = self.catalogue[facility_id]
                if (not template.is_port and not template.needs_ringed_body
                        and (template.can_go_orbital if kind == ORBITAL else template.can_go_surface)):
                    self.columns[Build(facility_id, ANYWHERE, kind, guess=guess)] = self.lp.column(room)
        together = {(ref, kind) for (kind, _), bodies in self.shared.items() for ref, _ in bodies}
        self.leads: dict[tuple[str, str], list[int]] = defaultdict(list)
        for (ref, kind), room in self.free.items():
            body, guess, home = self.bodies[ref], self.guessed(ref, kind), self.home(ref)
            may_lead = (not self.has_port(ref) and home not in self.orbit_stays_empty
                        if kind == ORBITAL else not self.has_port(ref, SURFACE))
            for facility_id in candidates:
                template = self.catalogue[facility_id]
                if not self.fits(facility_id, body, kind):
                    continue
                if not template.is_port:
                    if (ref, kind) not in together or template.needs_ringed_body:
                        self.columns[Build(facility_id, ref, kind, guess=guess)] = self.lp.column(room)
                elif may_lead:
                    column = self.lp.column(1)
                    self.columns[Build(facility_id, ref, kind, "port", guess)] = column
                    self.leads[(home, kind)].append(column)
        if self.options.nested_ports:
            for (ref, kind), room in self.free.items():
                if not (self.has_port(ref, kind) or self.leads.get((self.home(ref), kind))):
                    continue
                for facility_id in candidates:
                    if (self.catalogue[facility_id].is_port and not is_big_port(facility_id)
                            and self.fits(facility_id, self.bodies[ref], kind)):
                        self.columns[Build(facility_id, ref, kind, "nested_port", self.guessed(ref, kind))] = (
                            self.lp.column(room))
        self.by_facility: dict[str, dict[int, int]] = defaultdict(dict)
        self.at: dict[tuple[str, str], list[int]] = defaultdict(list)
        # What each new sender sends its body's port, by economy. For one
        # counted ANYWHERE only the economies matter (its weak links): no
        # watched port is where it will be.
        self.sends: dict[int, Mapping[str, int]] = {}
        for build, column in self.columns.items():
            self.by_facility[build.facility_id][column] = 1
            if build.body_ref != ANYWHERE:
                self.at[(build.body_ref, build.kind)].append(column)
            if build.role != "port":
                ref = (build.body_ref if build.body_ref != ANYWHERE
                       else self.shared[(build.kind, build.guess)][0][0])
                self.sends[column] = self.probes.link(build.facility_id, ref, build.kind)
            if build.guess:
                self.gain[column] -= GUESS_WEIGHT

    def guessed(self, ref: str, kind: str) -> bool:
        """Whether the slot count there is a prediction."""
        return kind == SURFACE and ref in self.problem.predicted_surface

    # -- the rows Plan checks ---------------------------------------------------

    def add_slot_rows(self) -> None:
        for place, room in self.free.items():
            gone = self.gone.get(place, ())
            self.lp.row({**{column: 1 for column in self.at[place]}, **{column: -1 for column in gone}},
                        most=room - len(gone))
            leads = self.leads.get((self.home(place[0]), place[1]), [])
            nested = [column for build, column in self.columns.items()
                      if build.role == "nested_port" and (build.body_ref, build.kind) == place]
            if nested and not self.has_port(*place):
                # A nested port needs the port that leads it.
                self.lp.row({**{column: 1 for column in nested}, **{column: -room for column in leads}}, most=0)
        for leads in self.leads.values():
            # One port leads at a body: a star and its belts have one together.
            self.lp.row({column: 1 for column in leads}, most=1)
        for (kind, guess), bodies in self.shared.items():
            # What is counted ANYWHERE, with whatever else goes on those
            # bodies, fits their free slots taken together.
            columns = [*(column for build, column in self.columns.items()
                         if (build.body_ref, build.kind, build.guess) == (ANYWHERE, kind, guess)),
                       *(column for ref, _ in bodies for column in self.at.get((ref, kind), ()))]
            self.lp.row({column: 1 for column in columns}, most=sum(count for _, count in bodies))
        self.lp.row({column: 1 for column in self.columns.values()},
                    most=max(0, MAX_SITES - len(self.kept.sites)))

    def add_prerequisite_rows(self) -> None:
        now = {site.facility_id for site in self.kept.standing()}
        may_go = {site.site_id for site in self.removals.values()}
        stays = {site.facility_id for site in self.kept.standing(may_go)}
        for facility_id, wanted in self.by_facility.items():
            for group in prerequisites_for(facility_id):
                there = [] if group & stays else [
                    column for column, site in self.removals.items() if site.facility_id in group]
                if group & now and not there:
                    continue
                # None of this facility unless one of those it needs is built.
                most = min(MAX_SITES, sum(self.lp.upper[column] for column in wanted))
                row = dict(wanted)
                for needed in group:
                    for column in self.by_facility.get(needed, ()):
                        row[column] = row.get(column, 0) - most
                # What is there now does as well, as long as it stays.
                row.update(dict.fromkeys(there, most))
                self.lp.row(row, most=most * len(there))

    def add_point_rows(self) -> None:
        """Points, in the order the plan will be built: first every step
        that costs nothing, then the facilities that spend, then the big
        ports one by one at their rising cost. Plan only blocks a step that
        spends, so a balance below zero stops nothing else."""
        yellow, green = Linear(constant=self.kept.t2), Linear(constant=self.kept.t3)
        spenders: dict[int, int] = {}
        for build, column in self.columns.items():
            if is_big_port(build.facility_id):
                continue
            template = self.catalogue[build.facility_id]
            if template.green_cp_cost or (template.yellow_cp_cost and template.yellow_cp_generated):
                raise Disagreement(
                    f"The solver's points do not cover {build.facility_id}: a facility that spends "
                    "T3 points, or that spends and earns T2 points.")
            yellow.add({column: template.yellow_cp_generated - template.yellow_cp_cost})
            green.add({column: template.green_cp_generated})
            if template.yellow_cp_cost:
                spenders[column] = 1
        if self.removals:
            self.add_removal_rows(yellow, green)
        # A row that only binds when something is built is switched by a
        # number just large enough to cover how far below its bound the
        # balance can otherwise be: tight switches are solved faster.
        if spenders and self.kept.t2 >= 0:
            self.lp.row(yellow.terms, least=-yellow.constant)
        elif spenders:
            spends = self.lp.column(1)
            self.lp.row({**spenders, spends: -sum(self.lp.upper[column] for column in spenders)}, most=0)
            self.lp.row({**yellow.terms, spends: self.kept.t2}, least=-yellow.constant + self.kept.t2)

        groups: dict[tuple[int, int, int], dict[int, int]] = defaultdict(dict)
        for build, column in self.columns.items():
            if is_big_port(build.facility_id):
                groups[_points_class(build.facility_id)][column] = 1
        big_places = {(build.body_ref, build.kind) for build in self.columns if is_big_port(build.facility_id)}
        last = min(self.options.max_big_ports, len(big_places))
        self.places: dict[tuple[tuple[int, int, int], int], int] = {}
        for group, columns in sorted(groups.items()):
            row = dict(columns)
            for place in range(1, last + 1):
                self.places[(group, place)] = self.lp.column(1)
                row[self.places[(group, place)]] = -1
            self.lp.row(row, least=0, most=0)
        # The least each balance can be before a place: what the facilities
        # leave (never below zero once one spends T2; T3 is only earned),
        # less every big port before it at its dearest.
        lowest = {2: min(0, self.kept.t2), 3: min(0, self.kept.t3)}
        for place in range(1, last + 1):
            number = self.kept.big_ports + place
            costs = {2: cp_rules.t2_port_yellow_cost(number), 3: cp_rules.t3_port_green_cost(number)}
            here = {group: self.places[(group, place)] for group in groups}
            self.lp.row({column: 1 for column in here.values()}, most=1)
            if place > 1:
                self.lp.row({**{column: 1 for column in here.values()},
                             **{self.places[(group, place - 1)]: -1 for group in groups}}, most=0)
            for balance, tier in ((yellow, 2), (green, 3)):
                switch = -lowest[tier]
                spending = {column: -(switch + costs[tier]) for group, column in here.items()
                            if (2 if group[0] == 2 else 3) == tier}
                if spending:
                    # Where a port of this tier takes this place, the balance
                    # before it covers its cost.
                    self.lp.row({**balance.terms, **spending}, least=-balance.constant - switch)
                lowest[tier] -= costs[tier]
            for group, column in here.items():
                yellow.add({column: group[1] - (costs[2] if group[0] == 2 else 0)})
                green.add({column: group[2] - (costs[3] if group[0] != 2 else 0)})
        self.t2, self.t3 = yellow, green

    def add_removal_rows(self, yellow: Linear, green: Linear) -> None:
        """What goes takes its points along and gives back what it cost. The
        rules are demolish.py's."""
        sites = self.kept.sites
        lost: list[dict[int, int]] = [{}, {}]
        for column, site in self.removals.items():
            template = self.catalogue[site.facility_id]
            lost[0][column] = template.yellow_cp_generated - template.yellow_cp_cost
            lost[1][column] = template.green_cp_generated - template.green_cp_cost
        for balance, now, gone, spare, free in zip(
                (yellow, green), (self.kept.t2, self.kept.t3), lost, spare_points(self.problem, sites),
                blocked_points(self.problem, sites, self.kept.blocked), strict=True):
            balance.add(gone, -1)
            self.lp.row(balance.terms, least=min(0, now) - balance.constant)
            if spare < math.inf:
                self.lp.row(gone, most=spare)
            back = {column: -net for column, net in gone.items() if net < 0}
            if back and free < math.inf:
                self.lp.row(back, most=free)
        column_of = {site.site_id: column for column, site in self.removals.items()}
        for ids, user in must_stay(self.problem, sites, tuple(self.removals.values()), self.kept.blocked):
            row = {column_of[site_id]: 1 for site_id in ids}
            if user is not None:
                row[column_of[user]] = row.get(column_of[user], 0) - 1
            self.lp.row(row, most=len(ids) - 1)

    def add_market_rows(self) -> None:
        """A port founded for a market asked for has one. Three outposts have
        none until something opens it (cpe/goods.py), so one of those is
        founded only where such a build stands or is built too. (It is never
        the system's first port, which is always kept.)"""
        openers = market_openers()
        for item in self.asked:
            if item.site_id is not None:
                continue
            here = self.leads.get((item.body_ref, ORBITAL), ())
            closed = {column: 1 for build, column in self.columns.items()
                      if column in here and build.facility_id in CLOSED_AT_FIRST}
            if not closed:
                continue

            def opens(facility_id: str, ref: str | None, at: str = item.body_ref) -> bool:
                return facility_id in openers["system"] or (
                    facility_id in openers["linked"] and ref is not None and self.home(ref) == at)

            # (As closed_markets counts them: every build of the plan that is not demolished.)
            there = [site.site_id for site in self.kept.sites
                     if site.status != "demolished" and opens(site.facility_id, site.body_ref)]
            goes = [column for column, site in self.removals.items() if site.site_id in there]
            if len(there) > len(goes):
                continue
            built = [column for build, column in self.columns.items() if opens(build.facility_id, build.body_ref)]
            self.lp.row({**closed, **dict.fromkeys(built, -1), **dict.fromkeys(goes, 1)}, most=len(goes))

    # -- the markets ------------------------------------------------------------

    def local(self, ref: str, kinds: Sequence[str], economy: str) -> dict[int, int]:
        """What the new senders at this body, or in its belts, send its port."""
        places = (ref, *self.belts.get(ref, ()))
        return {**{column: self.sends[column][economy]
                   for place in places for kind in kinds for column in self.at.get((place, kind), ())
                   if column in self.sends and economy in self.sends[column]},
                **{column: -self.lost_links[column][economy]
                   for place in places for kind in kinds for column in self.gone.get((place, kind), ())
                   if economy in self.lost_links[column]}}

    def weak_links(self, ref: str, economy: str) -> Linear:
        """The weak links from every other body: those already sent, and one
        from each new sender there."""
        already = sum(count for (body, name), count in self.kept.weak_senders.items()
                      if name == economy and body != ref)
        return Linear({**{column: self.weak for build, column in self.columns.items()
                          if self.home(build.body_ref) != ref and economy in self.sends.get(column, ())},
                       **{column: -self.weak for column, site in self.removals.items()
                          if self.home(site.body_ref) != ref and economy in self.lost_links[column]}},
                      self.weak * already)

    def kept_links(self, ref: str, kinds: Sequence[str], economy: str) -> int:
        """What the facilities already at a body will send a port founded
        there."""
        return sum(self.probes.link(facility_id, ref, kind).get(economy, 0)
                   for body, kind, facility_id in self.kept.facility_senders
                   if body == ref and kind in kinds)

    def founded(self, ref: str, kind: str, numbers: Callable[[str], Mapping[str, int]],
                economy: str) -> dict[int, int]:
        """A sum over the ports that may be founded at a place: for each, the
        engine's number for this economy (``numbers`` gives them by port type)."""
        return {column: numbers(build.facility_id).get(economy, 0)
                for build, column in self.columns.items()
                if build.role == "port" and (self.home(build.body_ref), build.kind) == (ref, kind)}

    def market(self, ref: str, port: str, site_id: str | None) -> dict[str, Linear]:
        """One port's economies after the plan, each as a sum of the
        engine's numbers."""
        orbit_above = self.has_port(ref, ORBITAL) or ref in self.orbit_is_asked
        found = {}
        for economy in self.names:
            total = self.weak_links(ref, economy)
            if site_id is not None:
                total.constant = self.kept.strength[site_id].get(economy, 0)
                if port == ORBITAL:
                    total.add(self.local(ref, KINDS, economy))
                    # A ground port founded below sends its own link up.
                    total.add(self.founded(ref, SURFACE, lambda q: self.probes.planetary(q, ref), economy))
                else:
                    # Below an orbital port only the ground links reach it.
                    total.add(self.local(ref, (SURFACE,) if self.has_port(ref, ORBITAL) else KINDS, economy))
            elif port == ORBITAL:
                total.constant += self.kept_links(ref, KINDS, economy)
                total.add(self.founded(ref, ORBITAL, lambda p: self.probes.own(p, ref, ORBITAL), economy))
                total.add(self.founded(ref, SURFACE, lambda q: self.probes.planetary(q, ref), economy))
                total.add(self.local(ref, KINDS, economy))
            elif port == SURFACE:
                reach = (SURFACE,) if orbit_above else KINDS
                total.constant += self.kept_links(ref, reach, economy)
                total.add(self.founded(ref, SURFACE, lambda q: self.probes.own(q, ref, SURFACE), economy))
                total.add(self.local(ref, reach, economy))
            else:
                # The main port of a body with none yet: the orbital one if
                # one is founded, else the ground one. Either way every
                # sender there reaches it.
                total.constant += self.kept_links(ref, KINDS, economy)
                total.add(self.founded(ref, ORBITAL, lambda p: self.probes.own(p, ref, ORBITAL), economy))
                total.add(self.local(ref, KINDS, economy))
                for build, column in self.columns.items():
                    if build.role == "port" and (self.home(build.body_ref), build.kind) == (ref, SURFACE):
                        own = self.probes.own(build.facility_id, ref, SURFACE).get(economy, 0)
                        below = self.below_orbit(ref, column)
                        total.add({column: own})
                        if below is not None:
                            total.add({below: self.probes.planetary(build.facility_id, ref).get(economy, 0) - own})
            found[economy] = total
        return found

    def below_orbit(self, ref: str, ground: int) -> int | None:
        """The yes/no column "this ground port and an orbital port are both
        founded here", which makes the ground port the planetary port."""
        orbital = self.leads.get((ref, ORBITAL), [])
        if not orbital:
            return None
        if ground not in self._below:
            both = self.lp.column(1)
            self.lp.row({both: 1, ground: -1}, most=0)
            self.lp.row({both: 1, **{column: -1 for column in orbital}}, most=0)
            self.lp.row({both: -1, ground: 1, **{column: 1 for column in orbital}}, most=1)
            self._below[ground] = both
        return self._below[ground]

    def add_targets(self) -> list[Watched]:
        self._below: dict[int, int] = {}
        watched = []
        for item in self.asked:
            ref = item.body_ref
            if item.site_id is None:
                kinds = KINDS if item.port == "main" else (item.port,)
                wanted = [column for build, column in self.columns.items() if build.role == "port"
                          and build.kind in kinds and build.body_ref == item.built_at]
                if not wanted:
                    raise BadRequest(
                        f"No port can be built at body {item.built_at!r} for a target: it has no free slot "
                        "of a known count that a port may take.")
                self.lp.row({column: 1 for column in wanted}, least=1)
            port = Watched(ref, item.port, item.site_id, self.market(ref, item.port, item.site_id), item)
            watched.append(port)
            self.add_order(port)
        return watched

    def add_order(self, port: Watched) -> None:
        target = port.asked.target
        first, second = target.first, target.second
        lead = round(100 * (self.options.lead if target.lead is None else target.lead))
        others = [name for name in self.names if name not in (first, second)]

        def among_the_first_two() -> None:
            """One economy, whichever, may be ahead of the first: a yes/no
            column for each says which."""
            may_lead = {name: self.lp.column(1) for name in others}
            self.lp.row(dict.fromkeys(may_lead.values(), 1), most=1)
            for name, leads in may_lead.items():
                difference = port.economies[first].copy().add(port.economies[name].terms, -1)
                least = lead - (difference.constant - port.economies[name].constant)
                # As far as it can be behind: enough to let that row go.
                worst = least - sum(min(0, value) * self.lp.upper[column]
                                    for column, value in difference.terms.items())
                short = self.lp.column(1e7, whole=False)
                terms = {**difference.terms, leads: max(0, worst)}
                self.lp.row({**terms, short: 1}, least=least)
                self.misses.append((short, terms, least))
                self.gain[short] -= ORDER_WEIGHT

        def ahead(front: str, gap: int, behind: Sequence[str]) -> None:
            # Economies that cannot differ are held back by one row, not one each.
            distinct = {(tuple(sorted(port.economies[name].terms.items())), port.economies[name].constant): name
                        for name in behind}
            for name in distinct.values():
                difference = port.economies[front].copy().add(port.economies[name].terms, -1)
                least = gap - (difference.constant - port.economies[name].constant)
                if difference.fixed():
                    # No build changes it, so the solver has no part in it: a
                    # miss is only counted.
                    self.misses.append((None, {}, least))
                    continue
                short = self.lp.column(1e7, whole=False)
                self.lp.row({**difference.terms, short: 1}, least=least)
                self.misses.append((short, dict(difference.terms), least))
                self.gain[short] -= ORDER_WEIGHT

        if target.second_will_do:
            among_the_first_two()
        elif second is None:
            ahead(first, lead, others)
        else:
            ahead(first, lead, [second])
            ahead(second, second_lead(lead), others)
        for name, weight in ((first, 1.0), (second, SECOND_WEIGHT), *((other, -OTHERS_WEIGHT) for other in others)):
            if name is not None:
                for column, value in port.economies[name].terms.items():
                    self.gain[column] += weight * value

    def add_protected(self, watched: list[Watched]) -> None:
        """A port that is not a target keeps its strongest economy ahead of
        every other, and its second ahead of the rest: those two decide what
        it sells. By the lead, or by what they lead by now where that is less;
        an economy that is level with others now has no place to keep."""
        taken = {(port.body_ref, port.port) for port in watched}
        lead = round(100 * self.options.lead)
        for (ref, kind), site_id in sorted(self.kept.top.items()):
            if (ref, kind) in taken or not self.kept.strength[site_id]:
                continue
            now = self.kept.strength[site_id]
            ranked = sorted((name for name in now if now[name] > 0), key=lambda name: (-now[name], name))
            port = Watched(ref, kind, site_id, self.market(ref, kind, site_id), ahead=tuple(ranked[:2]))
            for place, front in enumerate(ranked[:2]):
                for name in self.names:
                    gap = now[front] - now.get(name, 0)
                    if name in ranked[:place + 1] or gap <= 0:
                        continue
                    difference = port.economies[front].copy().add(port.economies[name].terms, -1)
                    if not difference.fixed():
                        self.lp.row(difference.terms, least=min(gap, lead) - gap)
            watched.append(port)

    # -- the system's stats ------------------------------------------------------

    def add_stats(self) -> tuple[dict[str, Linear], list[FloorRow]]:
        """The system's stats after the plan, each a sum of the engine's
        numbers, and a row for each one with a floor. It may be missed, at a
        price, as an asked-for lead may."""
        weighted = self.options.weighted_stats
        stats = {name: Linear(constant=value)
                 for name, value in plan_stats(self.kept.sites, weighted).items()}
        for facility_id, columns in self.by_facility.items():
            for name, value in self.probes.stats(facility_id, weighted).items():
                if value:
                    stats[name].add(columns, value)
        for column, site in self.removals.items():
            for name, value in self.probes.stats(site.facility_id, weighted).items():
                if value:
                    stats[name].add({column: 1}, -value)
        floors = []
        for floor in self.options.floors:
            found = stats[floor.stat]
            # A floor between two hundredths is the higher one.
            least = math.ceil(round(100 * floor.at_least, 6)) - found.constant
            if found.fixed():
                floors.append(FloorRow(floor, least, None))
                continue
            # It can be missed by no more than this. (HiGHS can run past its
            # time limit on a column with a bound far above what it can hold.)
            worst = least - sum(value * self.lp.upper[column] for column, value in found.terms.items() if value < 0)
            short = self.lp.column(max(0, worst), whole=False)
            self.lp.row({**found.terms, short: 1}, least=least)
            self.gain[short] -= ORDER_WEIGHT
            floors.append(FloorRow(floor, least, short))
            if not self.asked:
                for column, value in found.terms.items():
                    self.gain[column] += STAT_WEIGHT * value
        return stats, floors

    # -- cargo, and the aim -----------------------------------------------------

    def add_cargo(self) -> dict[int, int]:
        """Each build's tonnes of cargo count against it, and all of them
        together keep to the budget. None of these is a system's first port
        (that one is always kept), so none takes the first port's figure."""
        tonnes = {column: facility_cargo(build.facility_id).cargo.tonnes
                  for build, column in self.columns.items()}
        weight = TONNE_WEIGHT if self.options.cost_weight is None else self.options.cost_weight
        for column, value in tonnes.items():
            self.gain[column] -= weight * value
        if self.options.budget is not None:
            self.lp.row(dict(tonnes), most=self.options.budget)
        for column, value in self.lost_cargo().items():
            self.gain[column] -= weight * value
            tonnes[column] = value
        return tonnes

    def lost_cargo(self) -> dict[int, int]:
        """The goods hauled into each build that may go."""
        return {column: facility_cargo(site.facility_id).cargo.tonnes for column, site in self.removals.items()}


def build_model(problem: Problem, options: Options, kept: Kept, probes: Probes,
                asked: Sequence[Asked]) -> Model:
    builder = _Builder(problem, options, kept, probes, asked)
    builder.add_columns()
    builder.add_slot_rows()
    builder.add_prerequisite_rows()
    builder.add_point_rows()
    builder.add_market_rows()
    watched = builder.add_targets()
    if options.protect_other_ports:
        builder.add_protected(watched)
    stats, floors = builder.add_stats()
    for column, tonnes_lost in builder.lost_cargo().items():
        # Also where cargo is not weighed, nothing goes for little.
        builder.gain[column] -= DEMOLISH_WEIGHT + TONNE_WEIGHT * tonnes_lost
    aim = dict(builder.gain)
    tonnes = builder.add_cargo()
    return Model(builder.lp, builder.columns, dict(builder.gain), aim, builder.misses, stats, floors, watched,
                 builder.places, builder.t2, builder.t3, tonnes, builder.shared,
                 {body.body_ref: number for number, body in enumerate(problem.bodies)}, builder.removals)
