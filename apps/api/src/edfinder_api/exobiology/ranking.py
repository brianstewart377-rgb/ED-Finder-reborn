"""What a target is worth and how long it takes, from the figures in
``rules.json``.

Whether anyone has walked on the planet is one input of its own (``Walked``):
yes, no or unknown, and when that was seen. It comes from what the listener
keeps (sightings.py); where that says nothing it is unknown, and the chance
comes from what the public records say and from how near people live (people.py).
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
import math
from typing import Any, Final

from edfinder_api.exobiology.rules import RULES, Neighbour, Planet, signals_fit

_BONUS: Final = RULES["bonus"]
_SHARES: Final = _BONUS["walked_shares"]
_TIME: Final = RULES["time"]
FAR_MINUTES: Final[float] = _TIME["far"]["minutes"]
RECENT: Final = timedelta(days=365.25 * _BONUS["recent_years"])

YES, NO, UNKNOWN = "yes", "no", "unknown"
BASIS_WALKED, BASIS_NOT_WALKED = "walked_on", "not_walked_on"


@dataclass(frozen=True)
class Walked:
    """Has anyone walked on the planet: yes, no or unknown, and when that
    was seen: first seen walked on, or last seen free."""

    state: str = UNKNOWN
    seen_at: datetime | None = None
    # Seen free, but someone has mapped it or logged life there since.
    visited_since: bool = False


@dataclass(frozen=True)
class Bonus:
    """The chance that the first-time bonus is still there, and the sign it goes
    by. ``walked`` of ``of`` planets with that sign had been walked on, for a kind of
    planet where only that was counted."""

    chance: float
    basis: str
    walked: int | None = None
    of: int | None = None
    # How far away the nearest people live, where that is known.
    people_ly: float | None = None
    # The share of planets like it that had been walked on, where that is an estimate
    # and not simply ``walked`` of ``of``.
    walked_share: float | None = None


def sign(planet: Planet, neighbours: Iterable[Neighbour], now: datetime) -> str:
    """Which measured group the planet is in: the strongest sign first. That
    somebody has discovered it is no sign at all: the site knows of hardly a
    planet that nobody has."""
    if planet.mapped:
        return "mapped"
    if planet.genera or planet.seen:
        return "genus_list"
    if planet.signals.get("Biological"):
        return "signals"
    if any(body.kind == "planet" and body.body_pk != planet.body_pk and body.updated_at is not None
           and body.updated_at >= now - RECENT for body in neighbours):
        return "recent_upload"
    return "nothing_recent"


def told_lately(planet: Planet, now: datetime) -> bool:
    """Whether its own record is a recent one."""
    return planet.updated_at is not None and planet.updated_at >= now - RECENT


def _band(edges_ly: Sequence[float], people_ly: float) -> int:
    return sum(people_ly > edge for edge in edges_ly)


def _share(planet: Planet, mapped: bool, younger: bool, people_ly: float | None) -> float | None:
    """How many planets like this one had been walked on, by its weight, its signals of
    life, the age of its record and how near people live; None for a kind of planet
    where that was not counted."""
    if planet.gravity_g is None or planet.body_class not in _SHARES["body_classes"]:
        return None
    signals = planet.signals.get("Biological") or 0
    line = next(one for one in _SHARES["lines"] if one["mapped"] == mapped and one["younger"] == younger
                and planet.gravity_g <= one.get("max_gravity_g", math.inf)
                and ("signals" not in one or signals_fit(one, signals)))
    return line["any"] if people_ly is None else line["shares"][_band(_SHARES["people_ly"], people_ly)]


def bonus(walked: Walked, group: str, now: datetime, planet: Planet | None = None,
          people_ly: float | None = None, younger: bool = False) -> Bonus:
    """The chance the bonus is still there. A walk before yours lowers it but
    does not end it: the bonus goes to the first to sell the species from the
    planet. "Nobody had walked there" is worth less the older it is
    ("free_fades" in rules.json). ``people_ly``: how far away the nearest people
    live, where that is known. ``younger``: the planet's own record is a recent one."""
    if_walked = _BONUS["if_walked"]
    if walked.state == YES:
        return Bonus(if_walked, BASIS_WALKED)
    fades, basis = 1.0, group
    if walked.state == NO:
        # Somebody was there to see it.
        group, younger = "recent_upload" if group == "nothing_recent" else group, True
        basis = BASIS_NOT_WALKED
        if walked.seen_at is not None and not walked.visited_since:
            fades = min(1.0, max(0.0, (now - walked.seen_at) / RECENT))
    counts: Mapping[str, Any] = {}
    share = None if planet is None else _share(planet, group in ("mapped", "genus_list"), younger, people_ly)
    been = share
    if been is None:
        counts = _BONUS["walked"][group]
        been = (counts["walked"] + 1) / (counts["of"] + 2)
        if people_ly is not None:
            near = _BONUS["near_people"]
            odds = been / (1 - been) * near["odds"][_band(near["up_to_ly"], people_ly)]
            been = share = odds / (1 + odds)
    been *= fades
    return Bonus((1 - been) + been * if_walked, basis, counts.get("walked"), counts.get("of"), people_ly, share)


def jumps(distance_ly: float, jump_range_ly: float) -> int:
    """The fewest jumps, in a straight line."""
    return math.ceil(distance_ly / jump_range_ly - 1e-9) if distance_ly > 0 else 0


def pay(value_cr: int, still_there: Bonus) -> float:
    """What a sample brings on average, the bonus's odds counted. The ordinary
    pay is always paid."""
    return value_cr * (1 + (_BONUS["multiplier"] - 1) * still_there.chance)


# A planet that is mapped, has nothing to land for and is left.
_MAP_FOR_NOTHING: Final[float] = _TIME["minutes_mapped_and_left"] - _TIME["minutes_looked_at_and_left"]
_NO_MAP_NEEDED: Final[float] = _TIME["no_map_needed_from_chance"]


def landing_minutes(chances: Iterable[float], to_map: bool = False) -> float:
    """The time on one planet, by how likely each of its species is there: a
    whole landing for the likeliest, and for each more what it adds. ``to_map``:
    only a map can tell, which takes its time where none of them is there too."""
    first, *more = sorted(chances, reverse=True)
    for_nothing = _MAP_FOR_NOTHING * none_there([first, *more]) if to_map and first < _NO_MAP_NEEDED else 0.0
    return _TIME["minutes_per_landing"] * first + _TIME["minutes_per_species_more"] * sum(more) + for_nothing


def is_far(distance_ls: float | None) -> bool:
    """Whether a planet is so far from its system's star that the flight to it
    is longer than what a landing has in it. Not where that is not known."""
    return distance_ls is not None and distance_ls >= _TIME["far"]["from_ls"]


def flight_minutes(chances: Iterable[float]) -> float:
    """What the flight to the far planets of a system adds, by how likely each
    species there is: once, as such planets mostly lie together, and as often as
    there is anything to fly out for."""
    return FAR_MINUTES * (1 - none_there(chances))


def trip_minutes(jump_count: int, planets: int) -> float:
    """The way to a system and the scan of it, which every planet there
    shares."""
    return (_TIME["minutes_per_jump"] * jump_count + _TIME["minutes_to_scan_system"]
            + _TIME["minutes_per_planet"] * planets)


def minutes_if_nothing(planets: int) -> float:
    """What a system where none of it is there costs beside the way and the scan."""
    return max(0.0, _TIME["minutes_looked_at_and_left"] - trip_minutes(1, planets))


def none_there(chances: Iterable[float]) -> float:
    """How likely it is that none of these is there. As if each were by itself:
    how far planets of one system go together has not been measured."""
    return math.prod(1 - chance for chance in chances)


def with_bonus(value_cr: int) -> int:
    return value_cr * _BONUS["multiplier"]
