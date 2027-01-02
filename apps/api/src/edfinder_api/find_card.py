"""Find's card for one system, worked out again from the galaxy tables.

Ratings rebuild ("Ratings rebuild — design"), build step 6. The facts table
stores only where each system's best body stands in Find's orders. What a
card shows is not stored: for the systems of the page it is answering, the
search reads their bodies and works the card out here, by the code the
nightly scoring used for the stored numbers (``find_inputs.py``,
``cpe/body_facts.py``), which is the Plan page's own engine.

A card names the body to build on and gives, for each economy asked for, the
two game numbers (what each facility there adds to the port, and what the
port starts with) and the ground part that can be added up. Every number
comes with the engine's own items: its base, each bonus and penalty that
applied, and the rules cited, so that the page can say why.

Nothing here guesses. What is not known (reserves, signals, volcanism, tidal
lock, bodies not found yet) counts as absent in the numbers, as it does in
the order, and is named on the card as not known. Reserves are the one
exception: with no level on record they count as pristine, as every real
colony without one has shown (RB-0018), and the card gives the numbers with
the worst reserves beside that.

With no economy asked for, a card shows the system's two strongest
economies. That is defined here (the design left it open, second review,
row 15): the two economies whose best body stands highest in the Strongest
order, compared as that order compares bodies. Economies that stand level
are level; they are listed in the order of ``ECONOMIES``, and the card says
which others are level with the last one shown.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import replace
from functools import cache
from typing import Any, Final

from edfinder_api.cpe.body_facts import (
    ECONOMIES,
    GROUND,
    ORBIT,
    BodyFacts,
    BodyReasons,
    best_facilities,
    best_for_pair,
    body_facts,
    body_reasons,
    pair_key,
    purest,
    purest_key,
    strongest,
    strongest_key,
)
from edfinder_api.cpe.economy import EconomyItem
from edfinder_api.cpe.rules import rule
from edfinder_api.find_inputs import (
    PlannerInputs,
    SystemRows,
    facts_for,
    known_bodies,
    landable,
    planner_inputs,
    system_ground_slots,
    with_counts,
)
from edfinder_api.find_numbers import PAIR_STEPS, PUREST_STEPS, STRONGEST_STEPS, PackError, pack
from edfinder_api.find_room import MIN_BODIES, orbital_range

ORDER_STRONGEST: Final = "strongest"
ORDER_PUREST: Final = "purest"
ORDER_PAIR: Final = "pair"
# The slot rule never gives a body more ground slots than this
# (ingest/slot_prediction.py); the guide says up to 10 are possible, though
# more than 7 is very rare (p. 67). A card shows it as "7 or more".
GROUND_SLOTS_LIMIT: Final = 7
# How many economies a card shows where none was asked for, besides those
# that stand level with the last of them.
STRONGEST_SHOWN: Final = 2

# -- the guide's notes that are not rules of the rulebook ---------------------------
#
# Mega Guide 2.3.0, by page, for what a card says beside its numbers.
GUIDE_PAGES: Final[Mapping[str, tuple[int, ...]]] = {
    # What each kind of body gives a port, and what rings, organics and
    # geologicals add (the rulebook's RB-0011 names no page for the second).
    "body_economies": (49,),
    # A specialised outpost (Industrial, Scientific, Military) starts with
    # its own economy at any body.
    "specialised_port": (48,),
    # The top two economies of a port always tolerate each other.
    "top_two": (69, 71),
    # How economies in third place or lower get on with the others.
    "third_economies": (72,),
    # The guide's "pure" market recommendations.
    "pure_market": (51, 52),
    # The first port's place is fixed by the game: the flag in the system map.
    "first_port": (65,),
    # Large planets have more slots: up to 10, more than 7 very rare.
    "ground_slots": (67,),
    # A small port nested beside a bigger one passes its economies on.
    "nested_port": (96,),
    # More people, more goods: the square root of population.
    "population": (79,),
    # Bug: orbital sites that move away and cannot be reached.
    "orbit_drift": (93,),
    # Farm ports on a planet's surface that lack farm goods: all of them, by
    # the guide's day; since December 2026 about half lack grain and the
    # like, and all lack meat and fish (docs/development/what-ports-sell.md).
    # Ports in orbit lack none.
    "planetary_farm_port_bug": (88, 93),
}

# The guide's table of bonuses and penalties runs over three pages, an economy
# after another: Agriculture on p. 55 (its last line, organics, on p. 56);
# Extraction, High Tech, Industrial with Refinery, and Tourism on p. 56;
# Tourism's last line, a neutron star, on p. 57. The rocky-ice penalty on
# farms is from the guide's farm case study (p. 88), added to ED-Finder's
# rulebook by the owner's decision.
_CONDITION_PAGES: Final[Mapping[str, tuple[int, ...]]] = {
    "Agriculture": (55,), "Extraction": (56,), "HighTech": (56,), "Industrial": (56,),
    "Refinery": (56,), "Tourism": (56,),
}
_CONDITION_PAGES_APART: Final[Mapping[tuple[str, str], tuple[int, ...]]] = {
    ("Agriculture", "on_or_orbiting_body_with_organics"): (55, 56),
    ("Agriculture", "on_or_orbiting_rocky_ice_body"): (88,),
    ("Tourism", "system_with_neutron_star"): (57,),
}


def condition_pages(economy: str, condition: str) -> tuple[int, ...]:
    """The guide's page for one bonus or penalty on one economy."""
    return _CONDITION_PAGES_APART.get((economy, condition), _CONDITION_PAGES.get(economy, ()))

# The guide's "Summary table of compatibilities" (p. 72): how two economies
# get on at one port when one of them sits in third place or lower. It is a
# table of coloured cells with no words in them, so it is not in the text the
# rulebook cites; it was read cell by cell from the guide's own document
# (version 2.3.0) on 2 December 2026. The guide calls the colours its
# authors' best assessment, and its Appendix D (p. 100 on) lists the goods
# behind each. Rows and columns in the guide's order; "-" is an economy
# with itself.
COMPATIBILITY_ORDER: Final = (
    "Agriculture", "Extraction", "Refinery", "Industrial", "HighTech", "Tourism", "Military",
    "Terraforming", "Service",
)
COMPATIBILITY_ROWS: Final = (
    "-RRRRRRRG",
    "R-YRRGOGY",
    "RY-RRGRRY",
    "RRR-RRRRY",
    "RRRR-RRRY",
    "RGGRR-OGO",
    "RORRRO-OO",
    "RGRRRGO-O",
    "GYYYYOOO-",
)
# The guide's legend: green is highly compatible (significant boosted
# overlap, minimal cannibalization); yellow is compatible (some or minimal
# boosted overlap, little cannibalization); orange is somewhat incompatible
# (some cannibalization); red is incompatible (significant cannibalization).
COMPATIBILITY_COLOURS: Final = {"G": "green", "Y": "yellow", "O": "orange", "R": "red"}


def compatibility(first: str, second: str) -> str | None:
    """The guide's colour for two economies at one port, one of them in third
    place or lower. None for an economy with itself, or one not in the table."""
    if first == second or first not in COMPATIBILITY_ORDER or second not in COMPATIBILITY_ORDER:
        return None
    letter = COMPATIBILITY_ROWS[COMPATIBILITY_ORDER.index(first)][COMPATIBILITY_ORDER.index(second)]
    return COMPATIBILITY_COLOURS[letter]


# -- what a number rests on -----------------------------------------------------------

# What has to be known about a body or its system to settle each bonus or
# penalty of the rulebook (RB-0018). Where it is not known, the bonus or
# penalty is left out of the numbers (reserves count as pristine), and the
# card says so.
_NEEDS: Final[Mapping[str, str]] = {
    "system_major_or_pristine_resources": "reserve",
    "system_low_or_depleted_resources": "reserve",
    "on_or_orbiting_body_with_volcanism": "volcanism",
    "on_or_orbiting_planet_tidally_locked_to_star": "tidal_lock",
    "on_or_orbiting_body_with_organics": "signals",
    "on_or_orbiting_body_with_geologicals": "signals",
}
# Reserves stand for the worst and the best a system can have.
_RESERVE_LOW: Final = "depleted"
_RESERVE_HIGH: Final = "pristine"
# The stars the guide calls non-main-sequence.
_DRIFTING_KINDS: Final = frozenset({"white_dwarf", "neutron_star", "black_hole"})
# The kinds where how many people a port holds can decide what to build: the
# page says so there, and why it matters is RB-0023.
_POPULATION_KINDS: Final = frozenset({"earth_like_world", "water_world"})
# The kinds of body that are stars (as cpe/economy.py has them), and the kinds
# with no ground for volcanism: nothing is "not known" about it there.
STAR_KINDS: Final = frozenset({"black_hole", "neutron_star", "white_dwarf", "brown_dwarf", "other_star"})
_NO_VOLCANISM_KINDS: Final = STAR_KINDS | {"gas_giant", "water_giant"}


@cache
def needs_of(economy: str) -> frozenset[str]:
    """What the bonuses and penalties on one economy's links depend on."""
    conditions = rule("RB-0018").value["economies"].get(economy, {})
    return frozenset(
        _NEEDS[condition["condition"]]
        for direction in ("boosts", "decreases")
        for condition in conditions.get(direction, ())
        if condition["status"] != "Disputed" and condition["condition"] in _NEEDS
    )


@cache
def _kinds_without_signals() -> frozenset[str]:
    """Bodies that cannot carry geological or biological signals (RB-0027)."""
    return frozenset(rule("RB-0027").value["bodies_without_geological_or_biological_overrides"])


def explain(rule_id: str) -> dict[str, Any]:
    """A rule in words, with every guide page its sources name."""
    item = rule(rule_id)
    return {"id": item.id, "title": item.title, "status": item.status, "statement": item.statement,
            "quote": item.quote, "page": item.page, "pages": list(item.pages)}


def _item(item: EconomyItem, economy: str) -> dict[str, Any]:
    return {
        "value": item.value,
        "base": item.base,
        "modifiers": [{"condition": condition, "delta": delta,
                       "pages": list(condition_pages(economy, condition))}
                      for condition, delta in item.modifiers],
        "floored": item.floored,
        "rule_ids": list(item.rule_ids),
    }


def _ways(reasons: BodyReasons, economy: str) -> list[dict[str, Any]]:
    """Each way a facility at the body adds to the port's economy; the best
    of them is what "each facility adds" quotes."""
    ways = reasons.adds.get(economy, ())
    top = max((item.value for _, item in ways), default=0.0)
    facilities = best_facilities()[economy]
    return [{
        "where": where,
        **_item(item, economy),
        "best": item.value == top,
        # The facilities that give this link; none named for a nested port.
        "facility_ids": list(facilities[where]) if where in (ORBIT, GROUND) else [],
    } for where, item in ways]


def _tidal_lock_not_known(body: Any, bodies: Mapping[str, Any]) -> bool:
    """Whether the farm penalty for a planet locked to its star could apply and
    cannot be settled, as the engine reads it (cpe/economy.py). A star has no
    such penalty, and a moon has none since rulebook release edfinder.4."""
    parent = bodies.get(body.parent_ref)
    return parent is not None and parent.kind in STAR_KINDS and body.tidally_locked is None


def _unknowns(economies: Sequence[str], inputs: PlannerInputs, body_ref: str) -> list[str]:
    """What is not known that the numbers of these economies at this body
    depend on, in a fixed order. Only what could apply to the body: a star
    has no volcanism to scan for, and no tidal lock that bears on farms."""
    bodies = {item.body_ref: item for item in inputs.bodies}
    body = bodies[body_ref]
    row = inputs.rows[body_ref]
    needs = frozenset().union(*(needs_of(economy) for economy in economies))
    found = []
    if "reserve" in needs and inputs.system.reserve is None:
        found.append("reserve")
    # Signals also add economies to what the port starts with (RB-0011),
    # whatever was asked for. "No signals recorded" is all the galaxy file
    # says: a body scanned and found to have none looks the same in it as
    # one nobody has scanned (``signals_recorded`` on the body).
    if (row["is_landable"] is True and row["signals_complete"] is not True
            and body.kind not in _kinds_without_signals()):
        found.append("signals")
    if "volcanism" in needs and body.volcanism is None and body.kind not in _NO_VOLCANISM_KINDS:
        found.append("volcanism")
    if "tidal_lock" in needs and _tidal_lock_not_known(body, bodies):
        found.append("tidal_lock")
    return found


def _ground_parts(body: BodyFacts, economies: Sequence[str]) -> tuple[dict[str, float], dict[str, int] | None]:
    """Each economy's ground part and, for a pair, how the ground slots are
    shared out between the two."""
    if len(economies) == 1:
        return {economies[0]: body.total(economies[0])}, None
    first, second = economies
    share, one, two = body.pair_split(first, second)
    return {first: one, second: two}, {first: share, second: body.ground_slots - share}


def _if_reserve(economies: Sequence[str], inputs: PlannerInputs, body_ref: str,
                slots_used: Mapping[str, int]) -> dict[str, dict[str, dict[str, float]]]:
    """Where the system's reserves are not known: each economy's numbers at
    this body with the worst reserves and with the best. Only for economies
    whose links reserves bear on (Extraction, Industrial and Refinery).

    The ground slots stay shared out as the card shows them
    (``slots_used``), so that the range is of the number shown: reserves
    change what a facility adds, not which slots the card gave it.
    """
    touched = [economy for economy in economies if "reserve" in needs_of(economy)]
    if inputs.system.reserve is not None or not touched:
        return {}
    out: dict[str, dict[str, dict[str, float]]] = {economy: {} for economy in touched}
    for label, level in (("low", _RESERVE_LOW), ("high", _RESERVE_HIGH)):
        (variant,) = body_facts(inputs.bodies, replace(inputs.system, reserve=level),
                                inputs.slots, landable(inputs), only={body_ref})
        for economy in touched:
            starts = variant.starts.get(economy, 0.0)
            out[economy][label] = {
                "each_facility_adds": variant.adds[economy],
                "port_starts_with": starts,
                "ground_part": round(
                    starts + slots_used[economy] * variant.ground_adds.get(economy, 0.0), 2),
            }
    return out


def _also_at_that_port(reasons: BodyReasons, economies: Sequence[str]) -> list[dict[str, Any]]:
    """The other economies a colony port at the body starts with, strongest
    first, and where each would sit once the asked-for ones are built up.

    The top two economies of a port tolerate each other, whatever they are
    (RB-0021; guide p. 69, 71). So with one economy asked for, the strongest
    of the others sits second and does no harm: it gets no mark. The rest
    sit third or lower, where the guide's table (p. 72) says how each gets
    on with the top two: the ones asked for, and the one sitting second
    where that is known. Where several are equally strong at the top of the
    others, one of them will sit second and the rest lower; which is not
    known (the guide presumes the order of the alphabet), so each is marked
    for the case that it does not.
    """
    others = sorted(((name, item) for name, item in reasons.starts.items() if name not in economies),
                    key=lambda found: (-found[1].value, found[0]))
    strongest_other = others[0][1].value if others else None
    level_at_the_top = [name for name, item in others if item.value == strongest_other]
    pair = len(economies) > 1
    # The port's top two, as far as they are known.
    top = list(economies) if pair or len(level_at_the_top) != 1 else [*economies, level_at_the_top[0]]
    out = []
    for name, item in others:
        if pair or item.value != strongest_other:
            place = "third_or_lower"
        else:
            place = "second" if len(level_at_the_top) == 1 else "second_or_lower"
        out.append({
            "economy": name,
            **_item(item, name),
            "place": place,
            "marks": [] if place == "second" else [
                {"against": other, "colour": compatibility(name, other)} for other in top if other != name],
        })
    return out


def _at_limit(inputs: PlannerInputs, ref: str) -> bool:
    """Whether a body may have more ground slots than the rule can predict. A
    count is what there is, and no more."""
    return (inputs.rows[ref]["is_landable"] is True and ref not in inputs.counted
            and (inputs.slots.get(ref) or 0) >= GROUND_SLOTS_LIMIT)


def _body(inputs: PlannerInputs, body: BodyFacts) -> dict[str, Any]:
    row = inputs.rows[body.body_ref]
    can_land = row["is_landable"]
    slots = inputs.slots.get(body.body_ref) if can_land is True else None
    return {
        "id": body.body_ref,
        "name": row["name"],
        "kind": body.kind,
        "body_class": row["body_class"],
        "is_main_star": row["is_main_star"],
        "is_landable": can_land,
        # Today's rule and not its record, which is from before planets with
        # thin air could be landed on (shared_contracts/landable.py).
        "landable_by_todays_rules": row["landable_by_todays_rules"],
        "source_updated_at": row["source_updated_at"].isoformat() if row["source_updated_at"] else None,
        "radius_km": row["radius_km"],
        "gravity_g": row["surface_gravity_g"],
        "distance_from_arrival_ls": row["distance_from_arrival_ls"],
        # Predicted, or the member's own count where the card is made with one,
        # on a body that can be landed on; None where no prediction could be
        # made, or the body cannot be landed on.
        "ground_slots": slots,
        "ground_slots_at_limit": _at_limit(inputs, body.body_ref),
        # Rings or an asteroid belt: room for an asteroid base.
        "has_rings": body.ringed,
        # The galaxy file has signals for it. Without them, either it has
        # none or nobody has scanned it: the file does not say which.
        "signals_recorded": row["signals_complete"] is True,
    }


def warnings_of(economies: Sequence[str], body: BodyFacts, inputs: PlannerInputs) -> list[str]:
    """The guide's bugs that bear on building for these economies at a body."""
    galaxy_body = next(item for item in inputs.bodies if item.body_ref == body.body_ref)
    warnings = []
    # The guide's bug list (p. 93): orbital sites can move out of reach
    # around non-main-sequence stars, and around binary bodies close to each
    # other. It also names large stars and closely orbiting moons, which
    # nothing here can tell.
    if body.kind in _DRIFTING_KINDS:
        warnings.append("orbit_drift_star")
    if galaxy_body.in_binary_pair:
        warnings.append("orbit_drift_pair")
    # The bug is in farm ports on a planet's surface, not in farms: named
    # where such a port could be built, that is, where the body has ground.
    if "Agriculture" in economies and "Agriculture" in body.ground_adds:
        warnings.append("planetary_farm_port_bug")
    return warnings


def pick(economies: Sequence[str], inputs: PlannerInputs, body: BodyFacts) -> dict[str, Any]:
    """One body, for one economy or for a pair."""
    reasons = body_reasons(inputs.bodies, inputs.system, inputs.slots, landable(inputs), body.body_ref)
    parts, shares = _ground_parts(body, economies)
    slots_used = {economy: body.ground_slots if shares is None else shares[economy] for economy in economies}
    if_reserve = _if_reserve(economies, inputs, body.body_ref, slots_used)
    numbers = []
    for economy in economies:
        start = reasons.starts.get(economy)
        numbers.append({
            "economy": economy,
            # The best of the ways below: a facility that is not a port, in
            # orbit or on the ground, or (Industrial and Refinery) a small
            # port nested in orbit.
            "each_facility_adds": body.adds[economy],
            "ways": _ways(reasons, economy),
            # A colony port (Coriolis, Orbis and the like); 0 where the body
            # does not give the economy.
            "port_starts_with": body.starts.get(economy, 0.0),
            "port_start": _item(start, economy) if start is not None else None,
            # What one facility on the ground adds; None where none can go.
            "ground_adds": body.ground_adds.get(economy),
            # "Up to": what the port starts with, plus a facility on every
            # ground slot this economy is given.
            "ground_part": parts[economy],
            "ground_slots_used": slots_used[economy],
            "if_reserve": if_reserve.get(economy),
        })
    return {
        "economies": list(economies),
        "body": _body(inputs, body),
        "numbers": numbers,
        "also_at_that_port": _also_at_that_port(reasons, economies),
        # How many economies the port would have beyond its top two.
        "third_economies": body.third_economies(*economies),
        # Empty since release edfinder.3 retired RB-0024: the page has the
        # figures itself (docs/development/population.md). The field stays for
        # a page opened before that.
        "population": [],
        "warnings": warnings_of(economies, body, inputs),
        "unknowns": _unknowns(economies, inputs, body.body_ref),
        # Only with no economy asked for (``build_card``).
        "level_with_previous": None,
        # Only of a search for one economy (``build_card``).
        "system_page": None,
    }


def _room(inputs: PlannerInputs | None, rows: SystemRows, known: int, bodies_total: int | None) -> dict[str, Any]:
    active = [body for body in rows.bodies if body["lifecycle_state"] == "ACTIVE"]
    kinds = {} if inputs is None else {body.body_ref: body.kind for body in inputs.bodies}
    can_land = [body for body in active if body["is_landable"] is True]
    span = orbital_range(known)
    return {
        "bodies_known": known,
        # As the game counts the system's bodies, where that is recorded.
        "bodies_total": bodies_total,
        "landable_bodies": len(can_land),
        # Predicted, all the system's bodies together; and whether any body
        # is at the rule's limit of 7, so that the sum is "or more".
        "ground_slots": 0 if inputs is None else system_ground_slots(inputs),
        "ground_slots_at_limit": inputs is not None and any(_at_limit(inputs, ref) for ref in inputs.slots),
        # Of the whole system, for the bodies known; None under
        # ``orbital_min_bodies``: too uncertain.
        "orbital_slots": None if span is None else {"low": span[0], "high": span[1]},
        "orbital_min_bodies": MIN_BODIES,
        # Bodies that can be landed on with no signals recorded: either
        # they have none or nobody has scanned them (``signals_recorded``).
        "landable_without_signals_recorded": sum(
            1 for body in can_land
            if body["signals_complete"] is not True
            and kinds.get(str(body["body_pk"])) not in _kinds_without_signals()),
    }


def _number(key: tuple, steps: Sequence[tuple[int, int, int]]) -> int | None:
    try:
        return pack(key, steps)
    except PackError:
        return None


def _best(order: str, economies: Sequence[str], facts: Sequence[BodyFacts]) -> tuple[BodyFacts | None, int | None]:
    """The system's best body in the asked order, and the number that stands
    for it (``spansh_delta.economy_facts`` stores the same)."""
    if order == ORDER_PAIR:
        found = best_for_pair(facts, *economies)
        return found, None if found is None else _number(pair_key(found, *economies), PAIR_STEPS)
    if order == ORDER_PUREST:
        found = purest(facts, economies[0])
        return found, None if found is None else _number(purest_key(found, economies[0]), PUREST_STEPS)
    found = strongest(facts, economies[0])
    return found, None if found is None else _number(strongest_key(found, economies[0]), STRONGEST_STEPS)


def _ranked_economies(facts: Sequence[BodyFacts]) -> list[tuple[tuple, str, BodyFacts]]:
    """Every economy a body of the system suits, strongest first, as the
    Strongest order compares bodies: (its best body's key, the economy, that
    body)."""
    ranked = []
    for economy in ECONOMIES:
        found = strongest(facts, economy)
        if found is not None:
            ranked.append((strongest_key(found, economy), economy, found))
    # Stable: economies that stand level stay in the order of ECONOMIES,
    # which is the order the game puts them in (guide p. 71).
    ranked.sort(key=lambda entry: entry[0], reverse=True)
    return ranked


def _with_level(shown: Sequence[tuple[tuple, str, BodyFacts]]) -> tuple[list[tuple[str, BodyFacts]], list[bool]]:
    level = [position > 0 and key == shown[position - 1][0] for position, (key, _, _) in enumerate(shown)]
    return [(economy, found) for _, economy, found in shown], level


def strongest_economies(facts: Sequence[BodyFacts]) -> tuple[list[tuple[str, BodyFacts]], list[bool]]:
    """A system's strongest economies, as the Strongest order compares
    bodies: the first ``STRONGEST_SHOWN`` and every other that stands level
    with the last of those, each with its best body; and, for each one,
    whether it stands level with the one before it."""
    ranked = _ranked_economies(facts)
    shown = ranked[:STRONGEST_SHOWN]
    # One level with the last shown is shown too: nothing Find can measure
    # puts it below.
    shown += [entry for entry in ranked[STRONGEST_SHOWN:] if entry[0] == shown[-1][0]]
    return _with_level(shown)


def every_economy(facts: Sequence[BodyFacts]) -> tuple[list[tuple[str, BodyFacts]], list[bool]]:
    """Every economy a body of the system suits, strongest first, each with
    its best body; and, for each one, whether it stands level with the one
    before it. The first two are ``strongest_economies``'s."""
    return _with_level(_ranked_economies(facts))


def _system_page(economies: Sequence[str], inputs: PlannerInputs, facts: Sequence[BodyFacts],
                 body: BodyFacts) -> dict[str, Any] | None:
    """The body the system's own page names first for the economy, where it is
    another one than the search's, and why: the search's orders are stored and
    compare otherwise (``where_to_build``)."""
    # where_to_build takes this module's own parts.
    from edfinder_api.where_to_build import ranked, why_first

    if len(economies) != 1:
        return None
    first = next(iter(ranked(facts, economies[0])), body)
    if first.body_ref == body.body_ref:
        return None
    return {
        "name": inputs.rows[first.body_ref]["name"],
        "ground_slots": first.ground_slots,
        "ground_slots_at_limit": _at_limit(inputs, first.body_ref),
        "why": why_first(first, body, economies[0]),
    }


def build_card(
    economies: Sequence[str],
    order: str,
    rows: SystemRows,
    *,
    stored_number: int | None = None,
    stored_bodies_known: int | None = None,
    stored_ground_slots: int | None = None,
    bodies_total: int | None = None,
    counts: Mapping[str, int] | None = None,
) -> dict[str, Any]:
    """The card for one system.

    ``economies`` and ``order`` are the search's: one economy with
    "strongest" or "purest", two with "pair", or none (any other order).
    ``stored_number``, ``stored_bodies_known`` and ``stored_ground_slots``
    are what the search's row had, where it had them: ``in_step`` says
    whether this card, worked out from the galaxy tables as they are now,
    gives the same. It does not where the tables have changed since the
    nightly scoring last read the system, or where the row was written
    under another rulebook while a new fill is under way; the system's
    place in the list is then not up to date. ``bodies_total`` is the game's
    count of the system's bodies. ``counts`` are the ground slots a member
    counted in the game, body by body: every number is then worked out with
    them, and the body to build on may be another one.
    """
    known = known_bodies(rows)
    inputs = planner_inputs(rows) if known else None
    # What is stored is as predicted, whatever a member counted.
    ground = 0 if inputs is None else system_ground_slots(inputs)
    if inputs is not None and counts:
        inputs = with_counts(inputs, counts)
    facts = facts_for(inputs) if inputs is not None else []
    picks: list[dict[str, Any]] = []
    number: int | None = None
    if economies:
        found, number = _best(order, economies, facts)
        if found is not None:
            picks.append({**pick(economies, inputs, found),
                          "system_page": _system_page(economies, inputs, facts, found)})
    else:
        shown, level = strongest_economies(facts)
        for (economy, found), is_level in zip(shown, level, strict=True):
            picks.append({**pick((economy,), inputs, found), "level_with_previous": is_level})
        number = None if inputs is None else ground
    in_step = ((stored_bodies_known is None or stored_bodies_known == known)
               and (stored_ground_slots is None or stored_ground_slots == ground)
               and (stored_number is None or stored_number == number))
    return {
        "picks": picks,
        # Empty since 3 December 2026: the economies level with the last
        # shown are now picks themselves. Kept so that a page loaded before
        # still reads the answer.
        "also_level": [],
        "room": _room(inputs, rows, known, bodies_total),
        "in_step": in_step,
    }


def system_card(
    rows: SystemRows,
    *,
    stored_bodies_known: int | None = None,
    stored_ground_slots: int | None = None,
    bodies_total: int | None = None,
    counts: Mapping[str, int] | None = None,
) -> dict[str, Any]:
    """One system for its own page (Inspect) and for Compare: every economy a
    body of it suits, strongest first, each with its best body, as a card
    with no economy asked for shows the first two ("Ratings rebuild —
    design": the system page's table of all seven economies). Economies no
    body suits are left out.

    ``stored_bodies_known`` and ``stored_ground_slots`` are the system's row
    of Find's facts: ``in_step`` says whether the galaxy tables, read now,
    give the same. ``counts`` are a member's own, as for ``build_card``.
    """
    known = known_bodies(rows)
    inputs = planner_inputs(rows) if known else None
    ground = 0 if inputs is None else system_ground_slots(inputs)
    if inputs is not None and counts:
        inputs = with_counts(inputs, counts)
    facts = facts_for(inputs) if inputs is not None else []
    shown, level = every_economy(facts)
    picks = [{**pick((economy,), inputs, found), "level_with_previous": is_level}
             for (economy, found), is_level in zip(shown, level, strict=True)]
    return {
        "picks": picks,
        "also_level": [],
        "room": _room(inputs, rows, known, bodies_total),
        "in_step": ((stored_bodies_known is None or stored_bodies_known == known)
                    and (stored_ground_slots is None or stored_ground_slots == ground)),
    }


def rule_ids_of(card: Mapping[str, Any]) -> set[str]:
    """Every rule a card's numbers cite."""
    cited: set[str] = set()
    for pick in card["picks"]:
        for numbers in pick["numbers"]:
            for way in numbers["ways"]:
                cited.update(way["rule_ids"])
            if numbers["port_start"] is not None:
                cited.update(numbers["port_start"]["rule_ids"])
        for other in pick["also_at_that_port"]:
            cited.update(other["rule_ids"])
        if pick["also_at_that_port"]:
            cited.add("RB-0021")
        if pick["body"]["kind"] in _POPULATION_KINDS:
            cited.add("RB-0023")
    return cited
