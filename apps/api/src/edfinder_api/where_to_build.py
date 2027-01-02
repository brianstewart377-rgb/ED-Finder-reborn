"""Where to build what, in one system: for each of the seven economies every
body a port could go at, the one to build it on first.

Find's Strongest order answers "how high could the number go": what a port
starts with, plus a facility on every ground slot. By that order the body with
the most slots comes first for nearly every economy, also where a port starts
with four economies at once. This order is the Mega Guide's table of ideal bodies
instead (p. 51, 52), for one system's own page. It is worked out from that system's
bodies by the planner's own code (``cpe/body_facts.py``), and nothing of it is
stored: Find's lists and facts stay as they are.

1. Room for two builds on the ground. A body with less comes after them all.
2. Extraction, Industrial, Military and Refinery: the fewest other economies
   first, as the guide asks for a body without signals. Of two that have as many,
   the one whose others get on better with it (p. 72); not for Military, where the
   guide's own body is an icy one, which that table would put last.
   Agriculture, High Tech and Tourism: the body where each build adds most first,
   as the guide asks for life, geology or ground that can be terraformed; then the
   fewest others.
3. A port that starts with it, then the most the ground could come to.

Held against that table on the real systems of tests/fixtures
(``tests/test_where_to_build.py``): it names a body of the best class there is
for about 87 in 100, and Strongest for 71.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any, Final

from edfinder_api.cpe.body_facts import ECONOMIES, GROUND, BodyFacts, best_facilities, best_tiers, body_reasons
from edfinder_api.find_card import GROUND_SLOTS_LIMIT, STAR_KINDS, compatibility, pick, warnings_of
from edfinder_api.find_inputs import PlannerInputs, facts_for, landable

# Fewer than this is no place for an economy, if there is another.
ENOUGH_ROOM: Final = 2
# A port that does not start with the economy needs more builds to make up for
# it: the guide asks for four on a metal world that is to be a Refinery.
ENOUGH_FROM_NOTHING: Final = 4
SIGNALS_FIRST: Final = frozenset({"Agriculture", "HighTech", "Tourism"})
_COLOURS: Final[Mapping[str | None, int]] = {None: 0, "green": 0, "yellow": 1, "orange": 2, "red": 3}


def others(body: BodyFacts, economy: str) -> list[str]:
    """What else a port there starts with, the strongest first."""
    return sorted((name for name in body.starts if name != economy), key=lambda name: (-body.starts[name], name))


def _at_odds(body: BodyFacts, economy: str) -> int:
    if economy == "Military":
        return 0
    return max((_COLOURS[compatibility(economy, name)] for name in others(body, economy)), default=0)


def order_key(body: BodyFacts, economy: str) -> tuple:
    """The bigger, the sooner it is named. Read the three steps above."""
    clean = (-len(others(body, economy)), -_at_odds(body, economy))
    each = body.ground_adds.get(economy, 0.0)
    return (min(body.ground_slots, ENOUGH_ROOM),
            *((each, *clean) if economy in SIGNALS_FIRST else clean),
            economy in body.starts, body.total(economy), body.adds[economy])


def ranked(facts: Sequence[BodyFacts], economy: str) -> list[BodyFacts]:
    """Every body with ground to build the economy on, the one to take first;
    where the system has no such ground, every body that can have it in orbit."""
    able = [body for body in facts if body.adds[economy] > 0]
    return sorted([body for body in able if body.ground_slots] or able,
                  key=lambda body: order_key(body, economy), reverse=True)


def why_first(first: BodyFacts, body: BodyFacts, economy: str) -> str:
    """What the body this page names first has over the one a search named: two
    pages never name two bodies without saying why. In the words of a search's
    reader, so what they would notice first comes first, and not in the order of
    ``order_key``."""
    if len(others(first, economy)) < len(others(body, economy)):
        return "cleaner" if others(first, economy) else "clean"
    if first.ground_adds.get(economy, 0.0) > body.ground_adds.get(economy, 0.0):
        return "each_build"
    if first.ground_slots > body.ground_slots:
        return "room"
    return "better_company" if _at_odds(first, economy) < _at_odds(body, economy) else "starts_with_it"


def is_good(body: BodyFacts, economy: str) -> bool:
    """Whether the guide would send a player here, and not only the lack of
    anything better: room, and a market with at most one other economy or a
    body that helps each build."""
    if body.ground_slots < ENOUGH_ROOM:
        return False
    if economy in SIGNALS_FIRST:
        return body.ground_adds.get(economy, 0.0) > best_tiers()[economy][GROUND] / 100
    return len(others(body, economy)) <= 1 and (
        economy in body.starts or economy == "Military" or body.ground_slots >= ENOUGH_FROM_NOTHING)


def _in_orbit(economy: str, facts: Sequence[BodyFacts], inputs: PlannerInputs) -> str | None:
    """The guide's own first choice where nothing can stand on the ground: a
    main-sequence star for Military, an ammonia world without rings or life for
    High Tech. How many slots it has in orbit is only known in the game."""
    signals = {body.body_ref: body.biological_signals for body in inputs.bodies}
    for body in facts:
        if economy == "Military" and body.kind == "other_star":
            return body.body_ref
        if (economy == "HighTech" and body.kind == "ammonia_world" and not body.ringed
                and not signals[body.body_ref]):
            return body.body_ref
    return None


def _body(body: BodyFacts, inputs: PlannerInputs) -> dict[str, Any]:
    row = inputs.rows[body.body_ref]
    kinds = {one.body_ref: one.kind for one in inputs.bodies}
    galaxy = next(one for one in inputs.bodies if one.body_ref == body.body_ref)
    return {
        "id": body.body_ref,
        "name": row["name"],
        "kind": body.kind,
        "body_class": row["body_class"],
        # It goes round a planet, and not round a star.
        "is_moon": (above := kinds.get(galaxy.parent_ref)) is not None and above not in STAR_KINDS,
        "ground_slots": body.ground_slots,
        "ground_slots_at_limit": body.body_ref not in inputs.counted and body.ground_slots >= GROUND_SLOTS_LIMIT,
        "starts_with": [{"economy": name, "value": value} for name, value in sorted(
            body.starts.items(), key=lambda one: (-one[1], one[0]))],
        "has_life": bool(galaxy.biological_signals),
    }


def where_to_build(inputs: PlannerInputs | None) -> dict[str, Any]:
    """For one system's page: its bodies, and for each economy the order to
    look at them in."""
    facts = facts_for(inputs) if inputs is not None else []
    if inputs is None or not facts:
        return {"bodies": [], "economies": [], "picks": []}
    can_land = landable(inputs)
    helps = {
        body.body_ref: body_reasons(inputs.bodies, inputs.system, inputs.slots, can_land, body.body_ref).adds
        for body in facts if body.ground_slots
    }

    def helped_by(body: BodyFacts, economy: str) -> list[str]:
        """What adds to each build there, but for the system's reserves, which
        are the same at every body and for three of the economies."""
        return [condition for where, item in helps.get(body.body_ref, {}).get(economy, ()) if where == GROUND
                for condition, delta in item.modifiers if delta > 0 and condition != "system_major_or_pristine_resources"]

    found = {economy: places for economy in ECONOMIES if (places := ranked(facts, economy))}
    # What the system is best for first: a good body, then a clean market, then room.
    found = dict(sorted(found.items(), key=lambda one: (
        not is_good(one[1][0], one[0]), len(others(one[1][0], one[0])), -one[1][0].total(one[0]))))
    return {
        "bodies": [_body(body, inputs) for body in facts],
        "economies": [{
            "economy": economy,
            "places": [{
                "body": body.body_ref,
                "good": is_good(body, economy),
                "up_to": body.total(economy),
                "helped_by": helped_by(body, economy),
                "warnings": warnings_of((economy,), body, inputs),
            } for body in places],
            "in_orbit": _in_orbit(economy, facts, inputs),
            # What goes on every ground slot, in the planner's catalogue.
            "facility": next(iter(best_facilities()[economy][GROUND]), None),
        } for economy, places in found.items()],
        "picks": [pick((economy,), inputs, places[0]) for economy, places in found.items()],
    }
