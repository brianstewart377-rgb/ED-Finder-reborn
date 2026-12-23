"""Facts for one body, and which body suits an economy or a pair best.

"Ratings rebuild — design", build step 3: Find shows, for each body and each
economy, what a port there starts with and what each facility there adds;
this module works both out with the Plan page's own engine (economy.py), so
Find and the Plan page cannot disagree. Build step 4 stores where each
system's best bodies stand in these orders (spansh_delta.economy_facts).

Every number is the engine's: a port's own economies, and the strong link of
the best facility that is not a port, with the rulebook's bonuses and
penalties. Unknowns count as absent (no guessed signals or reserves).
"""

from __future__ import annotations

from collections.abc import Callable, Collection, Mapping, Sequence
from dataclasses import dataclass
from functools import cache
import itertools

from .catalogue import planner_facilities
from .economy import EconomyBody, EconomyItem, EconomySystem, _Evaluation, _Item
from .plan import Site

# The seven economies a player builds for. Contraband and Terraforming are
# not offered: no body gives or boosts Contraband, and no facility builds
# Terraforming.
ECONOMIES = ('Agriculture', 'Extraction', 'HighTech', 'Industrial', 'Military', 'Refinery', 'Tourism')
PAIRS = tuple(itertools.combinations(ECONOMIES, 2))
# A small port nested beside a bigger one at the same body passes its own
# economies on as a tier 1 link (guide p. 96). Counted only for these two,
# where it is the only way into orbit: the Industrial Outpost at any body;
# for Refinery, a colony outpost at a body that gives Refinery.
NESTED_LINK = 40


@cache
def best_tiers() -> Mapping[str, Mapping[str, int]]:
    """Per economy, the biggest strong link (hundredths) a facility that is
    not a port gives, in orbit and on the ground."""
    out = {name: {'orbital': 0, 'surface': 0} for name in ECONOMIES}
    for template in planner_facilities().values():
        if template.is_port or template.economy not in out:
            continue
        base = round(template.strong_link_value * 100)
        if template.can_go_orbital:
            out[template.economy]['orbital'] = max(out[template.economy]['orbital'], base)
        if template.can_go_surface:
            out[template.economy]['surface'] = max(out[template.economy]['surface'], base)
    return out


@cache
def best_facilities() -> Mapping[str, Mapping[str, tuple[str, ...]]]:
    """Per economy, the facilities that are not ports and give the biggest
    strong link (``best_tiers``), in orbit and on the ground: their ids in
    the planner's catalogue, in order."""
    tiers = best_tiers()
    out: dict[str, dict[str, list[str]]] = {name: {'orbital': [], 'surface': []} for name in ECONOMIES}
    for facility_id, template in sorted(planner_facilities().items()):
        if template.is_port or template.economy not in out:
            continue
        base = round(template.strong_link_value * 100)
        if template.can_go_orbital and base == tiers[template.economy]['orbital']:
            out[template.economy]['orbital'].append(facility_id)
        if template.can_go_surface and base == tiers[template.economy]['surface']:
            out[template.economy]['surface'].append(facility_id)
    return {name: {place: tuple(ids) for place, ids in places.items()} for name, places in out.items()}


@dataclass(frozen=True)
class BodyFacts:
    """What Find shows for one body.

    ``starts``: what a colony port there (Coriolis, Orbis and the like)
    starts with, by economy. ``adds``: what each facility there adds, by
    economy, in orbit or on the ground; 0 where none can go. ``ground_adds``:
    the same on the ground only. ``ground_slots``: predicted ground slots
    where facilities can go (0 when not landable or not predicted).
    ``ringed``: rings or an asteroid belt, room for an asteroid base.
    """

    body_ref: str
    kind: str
    starts: Mapping[str, float]
    adds: Mapping[str, float]
    ground_adds: Mapping[str, float]
    ground_slots: int
    ringed: bool

    def total(self, economy: str) -> float:
        """What the port starts with, plus one facility on every ground slot:
        the ground part, which can be added up ("up to"). Orbit can't: its
        slots are only known in game."""
        return round(self.starts.get(economy, 0.0)
                     + self.ground_slots * self.ground_adds.get(economy, 0.0), 2)

    def pair_split(self, first: str, second: str) -> tuple[int, float, float]:
        """The ground slots shared out between two economies as best helps
        the weaker: how many go to the first, and each one's ground part."""
        best, split = None, (0, 0.0, 0.0)
        for share in range(self.ground_slots + 1):
            one = self.starts.get(first, 0.0) + share * self.ground_adds.get(first, 0.0)
            two = self.starts.get(second, 0.0) + (self.ground_slots - share) * self.ground_adds.get(second, 0.0)
            totals = (round(min(one, two), 2), round(max(one, two), 2))
            # Of shares that do equally well, the one giving the first economy
            # the fewest slots is kept.
            if best is None or totals > best:
                best, split = totals, (share, round(one, 2), round(two, 2))
        return split

    def pair_totals(self, first: str, second: str) -> tuple[float, float]:
        """The weaker and the stronger of the two economies' ground parts,
        with the ground slots shared out between them as best helps the
        weaker."""
        _, one, two = self.pair_split(first, second)
        return min(one, two), max(one, two)

    def third_economies(self, *chosen: str) -> int:
        """How many economies the port there would have beyond the two at the
        top, once the chosen ones are built: a second economy is harmless,
        the top two tolerate each other (guide p. 69, 71)."""
        return max(0, len(set(self.starts) | set(chosen)) - 2)

    def room(self, *chosen: str) -> tuple[int, bool]:
        """Room, which only orders bodies the rules call equal: ground slots,
        then, for Extraction, rings or a belt (an asteroid base)."""
        return self.ground_slots, 'Extraction' in chosen and self.ringed


# Where a facility that adds to a port can be: in orbit, on the ground, or a
# small port nested in orbit beside a bigger one.
ORBIT, GROUND, NESTED = 'orbital', 'surface', 'nested'
# The rules a facility's strong link rests on beside its bonuses (which
# ``modified_item`` cites itself), and a nested port's.
_LINK_RULES = ('RB-0015', 'RB-0017')
_NESTED_RULES = ('RB-0015', 'RB-0017', 'RB-0020')


def _body_items(
    evaluation: _Evaluation, body: EconomyBody, on_ground: bool,
) -> tuple[dict[str, _Item], dict[str, list[tuple[str, _Item]]]]:
    """The engine's own items for one body: what a colony port there starts
    with, by economy; and, by economy, each way a facility there adds to it
    (where it is, and its strong link)."""
    tiers = best_tiers()
    orbital = Site('port', 'coriolis_station', body.body_ref, 'orbital', 'complete')
    ground = Site('hub', 'refinery', body.body_ref, 'surface', 'complete')
    own = evaluation.own_economies(orbital)
    links: dict[str, list[tuple[str, _Item]]] = {}
    for name in ECONOMIES:
        ways = []
        for place, site in ((ORBIT, orbital), (GROUND, ground)):
            base = tiers[name][place]
            if base == 0 or (place == GROUND and not on_ground):
                continue
            ways.append((place, evaluation.modified_item(site, name, 'strong_link', base, _LINK_RULES)))
        if name == 'Industrial' or (name == 'Refinery' and 'Refinery' in own):
            ways.append((NESTED, evaluation.modified_item(
                orbital, name, 'strong_link', NESTED_LINK, _NESTED_RULES)))
        links[name] = ways
    return own, links


def _on_ground(body_ref: str, ground_slots: Mapping[str, int | None],
               landable: Mapping[str, bool]) -> bool:
    """Whether facilities can go on the body's ground."""
    slots = ground_slots.get(body_ref)
    return landable.get(body_ref) is True and (slots is None or slots > 0)


def body_facts(
    bodies: Sequence[EconomyBody],
    system: EconomySystem,
    ground_slots: Mapping[str, int | None],
    landable: Mapping[str, bool],
    only: Collection[str] | None = None,
) -> list[BodyFacts]:
    """The facts for every body a port could go at (its kind is known).

    ``ground_slots``: each body's predicted ground slots (None: none made);
    ``landable``: whether each body can be landed on. ``only``: the bodies to
    give facts for, where not all are wanted (the others still count as
    parents).
    """
    evaluation = _Evaluation([], bodies, system)
    found = []
    for body in bodies:
        if body.kind is None or (only is not None and body.body_ref not in only):
            continue
        slots = ground_slots.get(body.body_ref)
        on_ground = _on_ground(body.body_ref, ground_slots, landable)
        own, links = _body_items(evaluation, body, on_ground)
        starts = {name: item.value / 100 for name, item in own.items()}
        adds, ground_adds = {}, {}
        for name, ways in links.items():
            best = 0.0
            for place, item in ways:
                best = max(best, item.value / 100)
                if place == GROUND:
                    ground_adds[name] = item.value / 100
            adds[name] = round(best, 2)
        found.append(BodyFacts(
            body.body_ref, body.kind, starts, adds, ground_adds,
            (slots or 0) if on_ground else 0, body.has_rings,
        ))
    return found


@dataclass(frozen=True)
class BodyReasons:
    """Where one body's numbers come from, as the engine's own items: each has
    its base, the bonuses and penalties that applied, and the rules cited.

    ``starts``: by economy, what a colony port there starts with. ``adds``:
    by economy, each way a facility there adds to the port, as (where, item);
    where is ``ORBIT``, ``GROUND`` or ``NESTED``.
    """

    starts: Mapping[str, EconomyItem]
    adds: Mapping[str, tuple[tuple[str, EconomyItem], ...]]


def body_reasons(
    bodies: Sequence[EconomyBody],
    system: EconomySystem,
    ground_slots: Mapping[str, int | None],
    landable: Mapping[str, bool],
    body_ref: str,
) -> BodyReasons:
    """The items behind one body's facts (``body_facts`` gives the same
    numbers: both are made by ``_body_items``)."""
    body = next(item for item in bodies if item.body_ref == body_ref)
    evaluation = _Evaluation([], bodies, system)
    own, links = _body_items(evaluation, body, _on_ground(body_ref, ground_slots, landable))
    return BodyReasons(
        {name: item.public() for name, item in own.items()},
        {name: tuple((place, item.public()) for place, item in ways) for name, ways in links.items()},
    )


def _first(candidates: Sequence[BodyFacts], key: Callable[[BodyFacts], tuple]) -> BodyFacts | None:
    """The body with the biggest key; on a tie, the first one given."""
    if not candidates:
        return None
    return max(enumerate(candidates), key=lambda pair: (key(pair[1]), -pair[0]))[1]


def strongest_key(body: BodyFacts, economy: str) -> tuple:
    """Where a body stands in Find's default order for one economy: the
    biggest ground part (decision 8), then what each facility adds, then
    fewer third economies, then what the port starts with, then room."""
    return (body.total(economy), body.adds[economy], -body.third_economies(economy),
            body.starts.get(economy, 0.0), body.room(economy))


def purest_key(body: BodyFacts, economy: str) -> tuple:
    """Where a body stands in the guide's "pure market" order (p. 51-52):
    fewest third economies once it is built, a second one being harmless
    (second review, rows 3 and 4), then a port that starts with it, then the
    ground part, what each facility adds and room."""
    return (-body.third_economies(economy), economy in body.starts,
            body.total(economy), body.adds[economy], body.room(economy))


def pair_key(body: BodyFacts, first: str, second: str) -> tuple:
    """Where a body stands for a pair: fewest third economies first (decision
    7), then the weaker and the stronger ground part with the ground slots
    shared out (decision 8), then the weaker and the stronger of what each
    facility adds, then what the port starts with for the two, then room."""
    adds = (body.adds[first], body.adds[second])
    return (-body.third_economies(first, second), body.pair_totals(first, second),
            min(adds), max(adds),
            round(body.starts.get(first, 0.0) + body.starts.get(second, 0.0), 2),
            body.room(first, second))


def strongest(facts: Sequence[BodyFacts], economy: str) -> BodyFacts | None:
    """Find's default for one economy (``strongest_key``). Only bodies where a
    facility can add it."""
    return _first([body for body in facts if body.adds[economy] > 0],
                  lambda body: strongest_key(body, economy))


def purest(facts: Sequence[BodyFacts], economy: str) -> BodyFacts | None:
    """The guide's "pure market" choice (``purest_key``)."""
    return _first([body for body in facts if body.adds[economy] > 0],
                  lambda body: purest_key(body, economy))


def best_for_pair(facts: Sequence[BodyFacts], first: str, second: str) -> BodyFacts | None:
    """The one body that suits both (``pair_key``)."""
    return _first([body for body in facts if body.adds[first] > 0 and body.adds[second] > 0],
                  lambda body: pair_key(body, first, second))
