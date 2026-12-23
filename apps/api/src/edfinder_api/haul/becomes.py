"""Whether a building site will be a port, by the goods it asks for.

The game never says what a site is building, but its list of goods says it:
each facility has figures of its own (cpe/data/cargo.json), and a port's list
and an installation's are never near each other (62 per cent apart at the
least, where a real site is 2 or 3 per cent off its own figures).

It matters because a finished port leaves Haul by itself, once anybody has
docked there (standing.py), and an installation never does. So a member who was
away for some weeks finds the port they were hauling to still counted
(``still_on``), and the installation not.
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping
from datetime import datetime, timedelta
from functools import cache
from typing import Any, Optional

from edfinder_api.cpe.cargo import facility_cargo
from edfinder_api.cpe.catalogue import planner_facilities

# How far a site's list may be from a facility's figures and still be taken for
# it, as a share of the tonnes: the page's own rule for which step of a plan a
# site is (ALIKE in apps/web/src/lib/features/plan/new-site.ts).
ALIKE = 0.05
# A build nobody has ticked or unticked counts for as long as its list is no
# older than this: STALE_AFTER_DAYS of the page (features/haul/haul.ts).
COUNTS_FOR = timedelta(days=14)


@cache
def _lists() -> tuple[tuple[bool, Mapping[str, int]], ...]:
    """Each list of goods a site may have, with whether it is a port's."""
    found = []
    for facility_id, template in planner_facilities().items():
        figure = facility_cargo(facility_id)
        found += [(template.is_port, one.goods) for one in (figure.cargo, figure.as_first_port) if one]
    return tuple(found)


def apart(asked: Mapping[str, int], figures: Mapping[str, int]) -> float:
    """How far a list is from a facility's figures, as a share of the tonnes."""
    off = sum(abs(asked.get(good, 0) - figures.get(good, 0)) for good in asked.keys() | figures.keys())
    return off / sum(figures.values())


def becomes_port(needs: Iterable[Mapping[str, Any]]) -> Optional[bool]:
    """Whether the site that asks for these goods will be a port. None when its
    list is near no facility's figures."""
    asked = {need["symbol"]: int(need["required"]) for need in needs}
    near = min(((apart(asked, figures), port) for port, figures in _lists()), default=None)
    return near[1] if near is not None and near[0] <= ALIKE else None


def still_on(port: Optional[bool], read_at: datetime, last_read_at: datetime, claim_over: bool = False) -> bool:
    """Whether a build goes on counting however old its list is: a port the
    member was at in the fortnight before they last hauled anything anywhere. One
    left alone while they built elsewhere is not: a member's list keeps ports
    they gave up months ago, whose systems nobody has docked in since. Nor is a
    system's first port once its claim must have run out (``first_port.claim_over``)."""
    return port is True and not claim_over and last_read_at - read_at <= COUNTS_FOR
