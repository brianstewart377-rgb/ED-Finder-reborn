"""What Find's card says of a port from day one (explore/port-from-day-one.ts), held to
the planner itself: a port there starts with what the card says, each build on the
ground adds to its own economy what the card says and nothing to any other, and so the
economy is ahead from the build on that the page's sum gives, and not one sooner."""
from __future__ import annotations

from itertools import product
from math import floor

from edfinder_api.cpe.body_facts import ECONOMIES, GROUND, best_facilities, body_facts
from edfinder_api.cpe.economy import EconomyBody, EconomySystem, evaluate_economies
from edfinder_api.cpe.plan import Site

SLOTS = 7
KINDS = ("icy_body", "rocky_ice_body", "rocky_body", "high_metal_content_world", "metal_rich_body")


def strengths(body: EconomyBody, system: EconomySystem, economy: str, builds: int) -> dict[str, float]:
    """Every economy of a port there, with so many builds for that one on the ground."""
    facility = best_facilities()[economy][GROUND][0]
    sites = [Site("port", "coriolis_station", body.body_ref, "orbital", "complete"),
             *(Site(f"build-{n}", facility, body.body_ref, "surface", "complete") for n in range(builds))]
    (port,) = [one for one in evaluate_economies(sites, [body], system, "now").ports if one.site_id == "port"]
    return {one.name: round(one.strength, 2) for one in port.economies}


def builds_to_lead(starts: float, adds: float, others: list[float]) -> int:
    """As the page has it (buildsToLead)."""
    ahead = max([0.0, *others])
    if starts > ahead:
        return 0
    return floor(round((ahead - starts) * 100) / round(adds * 100) + 1e-9) + 1


def test_the_page_says_from_which_build_on_the_planner_has_the_economy_ahead():
    seen = set()
    for kind, life, geology, reserve, economy in product(
            KINDS, (False, True), (False, True), ("pristine", "depleted"), ECONOMIES):
        body = EconomyBody("body", kind=kind, biological_signals=int(life), geological_signals=int(geology), volcanism=geology)
        system = EconomySystem(reserve=reserve)
        (facts,) = body_facts([body], system, {"body": SLOTS}, {"body": True})
        others = {name: value for name, value in facts.starts.items() if name != economy}
        starts, adds = facts.starts.get(economy, 0.0), facts.ground_adds[economy]
        count = builds_to_lead(starts, adds, list(others.values()))
        for builds in range(count + 2):
            port = strengths(body, system, economy, builds)
            assert port.get(economy, 0.0) == round(starts + builds * adds, 2)
            assert {name: value for name, value in port.items() if name != economy} == others
            assert (port.get(economy, 0.0) > max([0.0, *others.values()])) == (builds >= count), (kind, economy, builds)
        seen.add(count)
    assert {0, 1, 2} <= seen
