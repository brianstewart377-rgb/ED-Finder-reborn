"""Construction-point port classification and Mega Guide cost rules."""
from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from edfinder_api.domain.facilities import FacilityTemplate


ESCALATING_PORT_TIER_BY_ID = {
    'coriolis_station': 2,
    'asteroid_base': 2,
    'orbis_t3': 3,
    'ocellus_station': 3,
    # Treat Dodecahedron as T3 like Orbis/Ocellus; guide v2.3.0 does not name it.
    'dodecahedron_t3': 3,
    'planetary_port': 3,
}

# T1 orbital/planetary outposts and T2 settlements pay their catalogue costs
# and never advance the shared T2/T3 port escalation count. Keep these explicit
# exclusions as a guard; settlements are support facilities, not ports.
NON_ESCALATING_PORT_IDS = frozenset({
    'orbital_outpost_civilian',
    'orbital_outpost_commercial',
    'orbital_outpost_criminal',
    'orbital_outpost_industrial',
    'orbital_outpost_military',
    'orbital_outpost_scientific',
    'surface_planetary_port_outpost_civilian',
    'surface_planetary_port_outpost_industrial',
    'surface_planetary_port_outpost_scientific',
    'surface_settlement_agriculture_t2_l',
    'surface_settlement_extraction_t2_l',
    'surface_settlement_industrial_t2_l',
    'surface_settlement_military_t2_l',
    'surface_settlement_research_bio_t2_l',
    'surface_settlement_tourism_t2_l',
})

T2_PORT_MIN_YELLOW_COST = 3
T3_PORT_GREEN_INCREMENT = 6


def escalating_port_tier(facility: FacilityTemplate) -> int | None:
    """Classify catalogue ports, with a tier fallback for synthetic templates."""
    if facility.id in NON_ESCALATING_PORT_IDS:
        return None
    if facility.id in ESCALATING_PORT_TIER_BY_ID:
        return ESCALATING_PORT_TIER_BY_ID[facility.id]
    if facility.is_port and facility.tier in {2, 3}:
        return facility.tier
    return None


def t2_port_yellow_cost(counted_port_number: int) -> int:
    """Yellow cost of a T2 port at the shared 1-based counted port number:
    3, 3, 5, 7, 9, then 12, 14, 16, 18, 21 (RB-0003).

    The base cost of 3, and three-quarters of it more for each counted port
    after the second, rounded down. Every source gives the first five (Mega
    Guide v2.3.0 PDF p27-28). From the sixth they differ and nothing read in
    the game settles it: the guide's own formula, 3+(n-2)*2, goes on 11, 13,
    15; the three-quarters rule is the one Raven Colonial counts by. The
    higher figure is used, so that a plan is never told it can afford a port
    the game refuses.
    """
    # The p28 T3,T3,T2,T2 example totals 16 yellow; the table gives 5+7=12.
    # Keep the table from the third counted port onward: not verified in-game.
    after_second = max(0, counted_port_number - 2)
    return T2_PORT_MIN_YELLOW_COST + (3 * T2_PORT_MIN_YELLOW_COST * after_second) // 4


def t3_port_green_cost(counted_port_number: int) -> int:
    """Green cost of a T3 port at the shared 1-based counted port number.

    Mega Guide v2.3.0 PDF p27-28; CRE CL-0013..CL-0024, CR-0010..CR-0012.
    """
    return T3_PORT_GREEN_INCREMENT * max(1, counted_port_number - 1)
