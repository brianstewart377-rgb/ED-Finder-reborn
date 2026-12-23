"""What a plan's builds add to the system's statistics: security, tech level,
wealth, standard of living and development level.

Each facility's figures are from the Stats tab of DaftMav's "Colonization
Construction" sheet (THIRD_PARTY_NOTICES.md), as the bundled catalogue holds
them (``stat_effects``); a figure the sheet leaves empty is 0.

``system_stats`` adds up the figures of the sites counted, and nothing else.
``weighted_system_stats`` is an experimental second answer beside it, with
Frontier's weighting of the first starport and of later facilities (RB-0030)
applied to each site's figures first. Frontier's notes do not say which build
is the "initial Starport", so it is taken, unconfirmed, to be the first site
counted, whatever its kind. Population and the system score are not in the
catalogue at all.

Sites are counted as the port economies count them (``evaluate_economies``):
"now" is the complete sites; "after_plan" is the complete, building and
planned ones. A demolished site is never counted. A planned site whose check
is BLOCKED is still counted, as it is for the economies.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal
from functools import cache

from .catalogue import planner_facilities
from .economy import View
from .plan import Site
from .rules import rule

STATS = ('security', 'tech_level', 'wealth', 'standard_of_living', 'development_level')


@dataclass(frozen=True)
class SystemStats:
    security: float = 0.0
    tech_level: float = 0.0
    wealth: float = 0.0
    standard_of_living: float = 0.0
    development_level: float = 0.0


@cache
def _figures() -> dict[str, tuple[Decimal, ...]]:
    return {
        facility_id: tuple(
            Decimal(str(template.stat_effects.get(name) or 0)) for name in STATS
        )
        for facility_id, template in planner_facilities().items()
    }


def _stats(figures: Sequence[Decimal]) -> SystemStats:
    return SystemStats(**{name: float(value) for name, value in zip(STATS, figures, strict=True)})


def facility_stats(facility_id: str) -> SystemStats:
    """One facility's own figures; KeyError for a facility Plan cannot build."""
    return _stats(_figures()[facility_id])


def counted_sites(sites: Sequence[Site], view: View) -> tuple[Site, ...]:
    """The sites a view counts, by the economy engine's own rule."""
    if view not in ('now', 'after_plan'):
        raise ValueError('Stats view must be now or after_plan.')
    return tuple(site for site in sites if site.status == 'complete' or (
        view == 'after_plan' and site.status in ('planned', 'building')
    ))


def system_stats(sites: Sequence[Site], view: View) -> SystemStats:
    """Each counted site's figures, added up. Sums are exact (the sheet's
    figures are read as decimals), so 0.1 + 0.2 is 0.3."""
    figures = _figures()
    totals = [Decimal(0)] * len(STATS)
    for site in counted_sites(sites, view):
        for index, value in enumerate(figures[site.facility_id]):
            totals[index] += value
    return _stats(totals)


@cache
def _weights() -> tuple[tuple[Decimal, ...], tuple[Decimal, ...]]:
    """What the first site's figures, and every later site's, are multiplied
    by: the percentages of RB-0030, in the order of ``STATS``."""
    value = rule('RB-0030').value or {}
    first, later = (
        tuple(1 + Decimal(str(value[kind][name])) / 100 for name in STATS)
        for kind in ('initial_starport', 'later_facilities')
    )
    return first, later


def weighted_system_stats(sites: Sequence[Site], view: View) -> SystemStats:
    """Each counted site's figures, weighted by RB-0030, then added up; exact,
    as the plain sums are. The first site the view counts, in the plan's
    order, has the first starport's weight and every other one the later
    facilities'. A figure below 0 is weighted like any other: -2 with +40%
    is -2.8."""
    figures = _figures()
    first, later = _weights()
    totals = [Decimal(0)] * len(STATS)
    for position, site in enumerate(counted_sites(sites, view)):
        weights = later if position else first
        for index, value in enumerate(figures[site.facility_id]):
            totals[index] += value * weights[index]
    return _stats(totals)
