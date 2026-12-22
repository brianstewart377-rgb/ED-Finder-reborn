"""What a target is worth and how long it takes, from the figures in
``rules.json``.

Whether anyone has walked on the planet is one input of its own
(``Walked``): yes, no or unknown, and when that was seen. The site keeps no
record of it yet, so today it is always unknown and the chance comes from
what the public records say. When there is a record, only ``Walked`` changes.
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
import math
from typing import Any, Final

from edfinder_api.exobiology.rules import RULES, Neighbour, Planet

_BONUS: Final = RULES["bonus"]
_TIME: Final = RULES["time"]
RECENT: Final = timedelta(days=365.25 * _BONUS["recent_years"])

YES, NO, UNKNOWN = "yes", "no", "unknown"
BASIS_WALKED, BASIS_NOT_WALKED = "walked_on", "not_walked_on"


@dataclass(frozen=True)
class Walked:
    """Has anyone walked on the planet: yes, no or unknown, and when that
    was seen."""

    state: str = UNKNOWN
    seen_at: datetime | None = None


@dataclass(frozen=True)
class Bonus:
    """The chance that the first-time bonus is still there, and the measured
    group it comes from (none where a record says walked or not)."""

    chance: float
    basis: str
    walked: int | None = None
    of: int | None = None


@dataclass(frozen=True)
class Worth:
    expected_cr: int
    minutes: float
    cr_per_hour: int


def sign(planet: Planet, neighbours: Iterable[Neighbour], now: datetime) -> str:
    """Which measured group the planet is in: the strongest sign first."""
    if planet.genera:
        return "genus_list"
    if planet.signals.get("Biological"):
        return "signals"
    if any(body.kind == "planet" and body.body_pk != planet.body_pk and body.updated_at is not None
           and body.updated_at >= now - RECENT for body in neighbours):
        return "recent_upload"
    return "nothing_recent"


def bonus(walked: Walked, group: str) -> Bonus:
    """The chance the bonus is still there. A walk before yours lowers it but
    does not end it: the bonus goes to the first to sell the species from the
    planet."""
    if_walked = _BONUS["if_walked"]
    if walked.state == NO:
        return Bonus(1.0, BASIS_NOT_WALKED)
    if walked.state == YES:
        return Bonus(if_walked, BASIS_WALKED)
    counts: Mapping[str, Any] = _BONUS["walked"][group]
    been = (counts["walked"] + 1) / (counts["of"] + 2)
    return Bonus((1 - been) + been * if_walked, group, counts["walked"], counts["of"])


def jumps(distance_ly: float, jump_range_ly: float) -> int:
    """The fewest jumps, in a straight line."""
    return math.ceil(distance_ly / jump_range_ly - 1e-9) if distance_ly > 0 else 0


def worth(value_cr: int, chance: float, still_there: Bonus, jump_count: int, planets: int) -> Worth:
    """The pay to expect and the minutes it costs. The ordinary pay is always
    paid; the time of a landing counts as often as the species is there."""
    times = 1 + (_BONUS["multiplier"] - 1) * still_there.chance
    expected = chance * value_cr * times
    minutes = (_TIME["minutes_per_jump"] * jump_count + _TIME["minutes_to_scan_system"]
               + _TIME["minutes_per_planet"] * planets + _TIME["minutes_per_landing"] * chance)
    return Worth(round(expected), round(minutes, 1), round(expected / minutes * 60))


def with_bonus(value_cr: int) -> int:
    return value_cr * _BONUS["multiplier"]
