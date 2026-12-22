"""Whether a species is likely on a planet, from facts the galaxy tables hold.

Every number is in ``rules.json``, with where it is from. This module only
says how they are put together. It reads no database.

The order, for one planet:

  1. The kind of planet, a thin atmosphere, and the coldest it can be. This
     comes before any chance is looked up: a colder planet has no figure.
  2. Conditions that are never landable, and a record since Odyssey that says
     the planet cannot be landed on.
  3. The deciding star: the brightest of the stars the planet goes round.
     One of a class the species is never under rules the planet out. A star
     that cannot be told is kept, and said.
  4. The chance: from the genera a surface map listed; otherwise from the
     number of biological signals; otherwise from the gravity.
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import datetime
import json
from pathlib import Path
import re
from typing import Any, Final

RULES: Final[dict[str, Any]] = json.loads(Path(__file__).with_name("rules.json").read_text(encoding="utf-8"))
VERSION: Final[str] = RULES["version"]
SPECIES: Final[dict[str, dict[str, Any]]] = {one["id"]: one for one in RULES["species"]}
ODYSSEY: Final[datetime] = datetime.fromisoformat(RULES["odyssey_released"]["at"])

# Star classes the measured rule covers when they are not blocked: main
# sequence and brown dwarfs. Any other (carbon stars, white dwarfs, neutron
# stars, ...) is "not sure", and the planet is kept.
_COVERED_CLASSES: Final = frozenset("OBAFGKMLTY")
_CLASS = re.compile(r"([A-Za-z]+)")

STAR_FITS, STAR_UNKNOWN, STAR_BLOCKED = "fits", "unknown", "blocked"
LANDING_YES, LANDING_OLD_RECORD = "yes", "old_record"
BASIS_GENUS, BASIS_SIGNALS, BASIS_GRAVITY = "genus_list", "signals", "gravity"


@dataclass(frozen=True)
class Planet:
    """One planet, as the galaxy tables have it."""

    body_pk: int
    system_id64: int
    name: str
    body_class: str | None
    atmosphere: str | None
    is_landable: bool | None
    gravity_g: float | None
    temperature_k: float | None
    # As stored: read it through shared_contracts/surface_pressure.py.
    stored_pressure: float | None
    distance_from_arrival_ls: float | None
    updated_at: datetime | None
    # Counts by kind of signal ("Biological", ...), and when they were seen.
    signals: Mapping[str, int] = field(default_factory=dict)
    signals_at: datetime | None = None
    genera: frozenset[str] = frozenset()


@dataclass(frozen=True)
class Neighbour:
    """A body of the same system: what the star rule and the "someone was
    here lately" sign are read from."""

    body_pk: int
    parent_pk: int | None
    # "star", "planet", "barycentre" or "belt_cluster".
    kind: str | None
    star_class: str | None
    radius_km: float | None
    temperature_k: float | None
    updated_at: datetime | None


@dataclass(frozen=True)
class Star:
    """What the star rule says, and the class of the star that decides."""

    state: str
    star_class: str | None


@dataclass(frozen=True)
class Likely:
    """A planet the species may be on."""

    chance: float
    basis: str
    biological_signals: int | None
    star: Star
    landing: str


def is_thin(atmosphere: str | None) -> bool:
    """Whether the game calls the atmosphere thin ("Thin Ammonia", "Hot thin
    Carbon dioxide")."""
    return atmosphere is not None and atmosphere.casefold().startswith(("thin ", "hot thin "))


# -- the deciding star ----------------------------------------------------------------


def star_letter(star_class: str | None) -> str | None:
    """"G2" and "G (White-Yellow) Star" are "G"; "DA4" is "DA"."""
    found = _CLASS.match(star_class or "")
    return found.group(1).upper() if found else None


def _state(star: Neighbour, blocked: Iterable[str]) -> str:
    letter = star_letter(star.star_class)
    if letter not in _COVERED_CLASSES:
        return STAR_UNKNOWN
    return STAR_BLOCKED if letter in blocked else STAR_FITS


def _brightness(star: Neighbour) -> float | None:
    if not star.radius_km or not star.temperature_k:
        return None
    return star.radius_km ** 2 * star.temperature_k ** 4


def _stars_circled(body_pk: int, bodies: Mapping[int, Neighbour]) -> tuple[list[Neighbour], bool]:
    """The stars a body goes round, and whether the way up to them is known.

    Up from the body, each star passed counts. A centre point met before any
    star is what a pair of stars and the body all go round, so the stars under
    it count. Past the first star a centre point adds nothing: it is what that
    star and a distant companion share.
    """
    stars: list[Neighbour] = []
    seen = {body_pk}
    here = bodies[body_pk].parent_pk if body_pk in bodies else None
    known = here is not None
    while here is not None:
        if here in seen or here not in bodies:
            return stars, bool(stars)
        seen.add(here)
        body = bodies[here]
        if body.kind == "star":
            stars.append(body)
        elif body.kind == "barycentre" and not stars:
            stars.extend(_stars_under(here, bodies))
        here = body.parent_pk
    return stars, known and bool(stars)


def _stars_under(centre: int, bodies: Mapping[int, Neighbour]) -> list[Neighbour]:
    """The stars that go round a centre point, through further centre points."""
    found, look, seen = [], [centre], {centre}
    while look:
        point = look.pop()
        for body in bodies.values():
            if body.parent_pk != point or body.body_pk in seen:
                continue
            seen.add(body.body_pk)
            if body.kind == "star":
                found.append(body)
            elif body.kind == "barycentre":
                look.append(body.body_pk)
    return found


def deciding_star(body_pk: int, bodies: Mapping[int, Neighbour], blocked: Iterable[str]) -> Star:
    """The brightest star the planet goes round, and what the species makes
    of it. Where the way up to the star is not known, every star of the
    system is taken: if they all say the same, that is the answer."""
    stars, known = _stars_circled(body_pk, bodies)
    if not known:
        stars = [body for body in bodies.values() if body.kind == "star"]
    if not stars:
        return Star(STAR_UNKNOWN, None)
    states = {_state(star, blocked) for star in stars}
    letters = sorted({letter for star in stars if (letter := star_letter(star.star_class))})
    light = [_brightness(star) for star in stars]
    if known and None not in light:
        decider = stars[light.index(max(light))]  # type: ignore[type-var]
        return Star(_state(decider, blocked), star_letter(decider.star_class))
    if len(states) == 1:
        return Star(states.pop(), " or ".join(letters) or None)
    return Star(STAR_UNKNOWN, " or ".join(letters) or None)


# -- the chance -----------------------------------------------------------------------


def _landing(planet: Planet) -> str | None:
    """Whether the planet can be landed on; None where it cannot."""
    if planet.is_landable:
        return LANDING_YES
    # Before Odyssey the game let nobody land on a planet with an atmosphere,
    # so such a record's "not landable" is no answer.
    if planet.updated_at is not None and planet.updated_at < ODYSSEY:
        return LANDING_OLD_RECORD
    return None


def _never_landable(species: Mapping[str, Any], planet: Planet) -> bool:
    return any(rule["atmosphere_contains"] in (planet.atmosphere or "").casefold()
               and planet.gravity_g <= rule["max_gravity_g"]  # type: ignore[operator]
               and planet.temperature_k > rule["above_temperature_k"]  # type: ignore[operator]
               for rule in species["never_landable"])


def _chance(species: Mapping[str, Any], planet: Planet) -> tuple[float, str, int | None] | None:
    """(chance, what it is from, biological signals), or None for no figure."""
    counted = planet.signals_at is not None and planet.signals_at >= ODYSSEY and bool(planet.signals)
    signals = planet.signals.get("Biological", 0) if counted else None
    if planet.genera:
        if species["genus"] not in planet.genera:
            return None
        return species["chance_if_genus_listed"], BASIS_GENUS, signals
    if signals == 0:
        # Its signals were counted, and none is life.
        return None
    for band in species["chance_by_signals"] if signals else ():
        fits = signals >= band["signals"] if band.get("or_more") else signals == band["signals"]
        if fits and planet.gravity_g <= band.get("max_gravity_g", float("inf")):  # type: ignore[operator]
            return band["chance"], BASIS_SIGNALS, signals
    for band in species["chance_by_gravity"]:
        if planet.gravity_g <= band["max_gravity_g"]:  # type: ignore[operator]
            return band["chance"], BASIS_GRAVITY, signals
    return None


def likely(species: Mapping[str, Any], planet: Planet, bodies: Mapping[int, Neighbour]) -> Likely | None:
    """How likely the species is on the planet, or None where a rule rules it
    out or there is no figure for a planet like it."""
    if (planet.body_class not in species["body_classes"] or not is_thin(planet.atmosphere)
            or planet.gravity_g is None or planet.temperature_k is None
            or planet.temperature_k < species["min_temperature_k"]):
        return None
    landing = _landing(planet)
    if landing is None or _never_landable(species, planet):
        return None
    star = deciding_star(planet.body_pk, bodies, species["blocked_star_classes"])
    if star.state == STAR_BLOCKED:
        return None
    found = _chance(species, planet)
    if found is None:
        return None
    chance, basis, signals = found
    return Likely(chance, basis, signals, star, landing)
