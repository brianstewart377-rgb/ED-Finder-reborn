"""Whether a species is likely on a planet, from facts the galaxy tables hold
and what the listener has seen on the game's public feed.

Every number is in ``rules.json`` or ``species_cells.json``, with where it is
from. This module only says how they are put together. It reads no database.

Stratum Tectonicas has its own order (``likely``, below). The others go by the
kinds of planet in ``species_cells.json`` (``can_grow``). Where it has been
measured how often one is there, it has a chance: from a map that lists its
genus, otherwise from the number of signals, otherwise from the year of the
record; and a star it is never under rules it out, unless a map lists the genus.
Where it has not, it never gets one: a sighting or a map that lists the genus
says it is there, life signals that have been counted say it is possible, and a
count of none says no.

The order for Stratum Tectonicas, on one planet:

  1. The kind of planet, a thin atmosphere, and the coldest it can be; then the
     hottest and the heaviest. This comes before any chance is looked up: a
     planet past one of them has no figure.
  2. Conditions that are never landable, and a record since 29 November 2022
     that says the planet cannot be landed on. Where the feed or the member's
     own journals show that it can, they win.
  3. The deciding star: the brightest of the stars the planet goes round.
     One of a class the species is never under rules the planet out. A star
     that cannot be told is kept, and said.
  4. The chance: from the genera a surface map listed; otherwise from the
     number of biological signals; otherwise from the gravity and the year of
     the record. The figure by gravity is for planets whose life nobody has
     counted, so it is never used for one with signals. Both go by the air and
     the warmth too: the first line that fits counts. One under
     ``least_chance`` is not listed.

One that somebody has already logged on the planet is there, whatever 2 and 3
say of planets like it, or how hot or heavy it is; and a surface map that lists
the genus is not overruled by the last two either. And where as many kinds of
life have been logged as the planet has signals of life, there is no other
(``all_logged``).
"""
from __future__ import annotations

from collections.abc import Collection, Iterator, Mapping
from dataclasses import dataclass, field, replace
from datetime import datetime
import json
from pathlib import Path
import re
from typing import Any, Final

from edfinder_api.exobiology import cells

RULES: Final[dict[str, Any]] = json.loads(Path(__file__).with_name("rules.json").read_text(encoding="utf-8"))
VERSION: Final[str] = RULES["version"]
SPECIES: Final[dict[str, dict[str, Any]]] = {**{one["id"]: one for one in RULES["species"]}, **cells.SPECIES}


@dataclass(frozen=True)
class Choice:
    """What a member can look for: one species or several."""

    id: str
    name: str
    # Those looked for, and those only named on a planet that is listed for one of
    # them (``cells.looked_for``).
    species: tuple[Mapping[str, Any], ...]


STRATUM: Final = "stratum-tectonicas"
HIGH_VALUE: Final = "high-value"
CHOICES: Final[dict[str, Choice]] = {one.id: one for one in (
    Choice(STRATUM, "Stratum Tectonicas", (SPECIES[STRATUM],)),
    Choice(HIGH_VALUE, "All high-value species", tuple(SPECIES.values())),
)}
ODYSSEY: Final[datetime] = datetime.fromisoformat(RULES["odyssey_released"]["at"])
# From when on a record's "cannot be landed on" is believed.
LANDABLE_TOLD_RIGHT: Final[datetime] = datetime.fromisoformat(RULES["landable_told_right"]["since"])
_LEAST_CHANCE: Final[float] = RULES["least_chance"]
_LAND_FROM_CHANCE: Final[float] = RULES["land_from_chance"]

# Star classes the measured rule covers when they are not blocked: main
# sequence, brown dwarfs and T Tauri stars. Any other (carbon stars, white
# dwarfs, ...) is "not sure", and the planet is kept.
_COVERED_CLASSES: Final = frozenset((*"OBAFGKMLTY", "TTS"))
# How the game's own names begin for each genus that came with Odyssey, as EDDI lists them
# (species_prices.json has the source). A planet has one species of each at most, and a signal for
# each. The older kinds are left out: of those it can have several under names of their own.
ODYSSEY_GENERA: Final = frozenset((
    "aleoids", "bacterial", "cactoid", "clypeus", "conchas", "electricae", "fonticulus", "fumerolas", "fungoids",
    "osseus", "recepta", "shrubs", "stratum", "tubus", "tussocks"))
_CLASS = re.compile(r"([A-Za-z]+)")

STAR_FITS, STAR_UNKNOWN, STAR_BLOCKED = "fits", "unknown", "blocked"
LANDING_YES, LANDING_OLD_RECORD = "yes", "old_record"
BASIS_SEEN, BASIS_GENUS, BASIS_SIGNALS, BASIS_GRAVITY, BASIS_NOT_COUNTED = (
    "seen", "genus_list", "signals", "gravity", "not_counted")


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
    volcanism: str | None = None
    sulphur_dioxide_pct: float | None = None
    # Whether there is water vapour in the atmosphere; None where that was not read.
    water_in_air: bool | None = None
    # The game's own number for the body in its system: how the listener's
    # sightings (v3_observe) name it.
    frontier_body_id: int | None = None
    # The species players logged there, by the game's name ("Stratum_07_K"),
    # and when each was first seen.
    seen: Mapping[str, datetime] = field(default_factory=dict)
    # Whether the game has said that someone had mapped it (v3_observe). False
    # where it has not: "not mapped" was true on that day and no longer, so it
    # is not used.
    mapped: bool = False
    # How many geological signals the galaxy's record has: 0 where it lists
    # others and none of these, None where nobody has counted any.
    geological_signals: int | None = None
    # Which of the galaxy's regions its system is in (regions.py).
    region: str | None = None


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
    # The game's own number for it, as in ``Planet``.
    frontier_body_id: int | None = None
    distance_from_arrival_ls: float | None = None


@dataclass(frozen=True)
class Star:
    """What the star rule says, and the class of the star that decides."""

    state: str
    star_class: str | None


@dataclass(frozen=True)
class Likely:
    """A planet the species may be on."""

    # None where how often it is there has not been measured.
    chance: float | None
    basis: str
    biological_signals: int | None
    # None for a species whose star is not looked at.
    star: Star | None
    landing: str
    # On how many planets of this kind players have logged it (can_grow).
    sightings: int | None = None
    seen_at: datetime | None = None
    # On how many mapped planets of this kind the chance was measured (can_grow).
    measured_on: int | None = None

    @property
    def known(self) -> bool:
        """There is a figure for it: a measured chance, or it is there."""
        return self.chance is not None or self.basis in (BASIS_SEEN, BASIS_GENUS)

    @property
    def weight(self) -> float:
        """How much of its pay is counted where it is ``known``."""
        return 1.0 if self.chance is None else self.chance


def is_thin(atmosphere: str | None) -> bool:
    """Whether the game calls the atmosphere thin ("Thin Ammonia", "Hot thin
    Carbon dioxide")."""
    return atmosphere is not None and atmosphere.casefold().startswith(("thin ", "hot thin "))


# -- the deciding star ----------------------------------------------------------------


def star_letter(star_class: str | None) -> str | None:
    """"G2" and "G (White-Yellow) Star" are "G"; "DA4" is "DA". A "T Tauri Star" is a
    young star, "TTS" for short, and not one of the brown dwarfs called T. A "Neutron
    Star" is "N"."""
    said = (star_class or "").casefold()
    if said.startswith(("t tauri", "neutron")):
        return "TTS" if said.startswith("t") else "N"
    found = _CLASS.match(star_class or "")
    return found.group(1).upper() if found else None


def _state(star: Neighbour, blocked: Collection[str], alone: Collection[str]) -> str:
    letter = star_letter(star.star_class)
    if letter in alone:
        return STAR_BLOCKED
    if letter not in _COVERED_CLASSES:
        return STAR_UNKNOWN
    return STAR_BLOCKED if letter in blocked else STAR_FITS


def _brightness(star: Neighbour) -> float | None:
    if not star.radius_km or not star.temperature_k:
        return None
    return star.radius_km ** 2 * star.temperature_k ** 4


def way_up(body_pk: int, bodies: Mapping[int, Neighbour]) -> Iterator[Neighbour]:
    """What a body goes round, the nearest first, as far as that is known."""
    seen, here = {body_pk}, bodies[body_pk].parent_pk if body_pk in bodies else None
    while here is not None and here in bodies and here not in seen:
        seen.add(here)
        yield bodies[here]
        here = bodies[here].parent_pk


def _stars_circled(body_pk: int, bodies: Mapping[int, Neighbour]) -> tuple[list[Neighbour], list[Neighbour]]:
    """The stars a body goes round, and those of them that it comes to first: one star,
    or those of a pair. None where the way up to them is not known.

    Up from the body, each star passed counts. A centre point met before any
    star is what a pair of stars and the body all go round, so the stars under
    it count. Past the first star a centre point adds nothing: it is what that
    star and a distant companion share.
    """
    stars: list[Neighbour] = []
    first: list[Neighbour] = []
    for body in way_up(body_pk, bodies):
        if body.kind == "star":
            stars.append(body)
        elif body.kind == "barycentre" and not stars:
            stars.extend(_stars_under(body.body_pk, bodies))
        first = first or list(stars)
    return stars, first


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


def deciding_star(body_pk: int, bodies: Mapping[int, Neighbour], blocked: Collection[str],
                  blocked_when_alone: Collection[str] = ()) -> Star:
    """The brightest star the planet goes round, and what the species makes
    of it. Where the way up to the star is not known, every star of the
    system is taken: if they all say the same, that is the answer. A class of
    ``blocked_when_alone`` counts only where the planet goes round no other star."""
    stars, _ = _stars_circled(body_pk, bodies)
    known = bool(stars)
    if not known:
        stars = _all_stars(bodies)
    if not stars:
        return Star(STAR_UNKNOWN, None)
    alone = blocked_when_alone if len(stars) == 1 else ()
    states = {_state(star, blocked, alone) for star in stars}
    letters = sorted({letter for star in stars if (letter := star_letter(star.star_class))})
    light = [_brightness(star) for star in stars]
    if known and (len(stars) == 1 or None not in light):
        decider = stars[light.index(max(light))] if len(stars) > 1 else stars[0]  # type: ignore[type-var]
        return Star(_state(decider, blocked, alone), star_letter(decider.star_class))
    if len(states) == 1:
        return Star(states.pop(), " or ".join(letters) or None)
    return Star(STAR_UNKNOWN, " or ".join(letters) or None)


def _all_stars(bodies: Mapping[int, Neighbour]) -> list[Neighbour]:
    return [body for body in bodies.values() if body.kind == "star"]


def _from_its_star(planet: Planet, bodies: Mapping[int, Neighbour]) -> float:
    """How far a planet is from its own star, in light seconds: the first one on the way up,
    and not the brightest. Round a brown dwarf that goes round a brighter star it is the
    brown dwarf. Of a pair of stars it is the brighter one.

    Only how far each is from the star they arrive at is known, so it is the difference of
    the two. Where the way up is not known, the star of the system for which that is least."""
    far = planet.distance_from_arrival_ls or 0.0
    _, first = _stars_circled(planet.body_pk, bodies)
    if first:
        its_own = max(first, key=lambda star: _brightness(star) or 0.0).distance_from_arrival_ls
        # Where its star's own place is not known, as if it went round the one they arrive at.
        return far if its_own is None else abs(far - its_own)
    return min((abs(far - star.distance_from_arrival_ls) for star in _all_stars(bodies)
                if star.distance_from_arrival_ls is not None), default=far)


# -- the chance -----------------------------------------------------------------------


def _landing(planet: Planet) -> str | None:
    """Whether the planet can be landed on; None where it cannot."""
    if planet.is_landable:
        return LANDING_YES
    # Before Odyssey the game let nobody land on a planet with an atmosphere, and
    # its old version said so until 29 November 2022: no answer. A sighting or the
    # member's own scan that says otherwise is in ``is_landable`` (sightings.py).
    if planet.updated_at is not None and planet.updated_at < LANDABLE_TOLD_RIGHT:
        return LANDING_OLD_RECORD
    return None


def can_be_landed_on(planet: Planet) -> bool:
    """Whether it can, as far as its record says or could say."""
    return _landing(planet) is not None


def _never_landable(species: Mapping[str, Any], planet: Planet) -> bool:
    """Where nothing says that it can be landed on."""
    return not planet.is_landable and any(
        rule["atmosphere_contains"] in (planet.atmosphere or "").casefold()
        and planet.gravity_g <= rule.get("max_gravity_g", float("inf"))  # type: ignore[operator]
        and planet.temperature_k > rule["above_temperature_k"]  # type: ignore[operator]
        and (planet.water_in_air is True or not rule.get("with_water"))
        for rule in species["never_landable"])


def _past_a_limit(species: Mapping[str, Any], planet: Planet) -> bool:
    """Whether it is hotter or heavier than any planet the species was found on."""
    return (planet.gravity_g > species["max_gravity_g"]  # type: ignore[operator]
            or planet.temperature_k > species["max_temperature_k"])  # type: ignore[operator]


def life_signals(planet: Planet) -> int | None:
    """How many biological signals it has; None where nobody has counted them
    since Odyssey."""
    counted = planet.signals_at is not None and planet.signals_at >= ODYSSEY and bool(planet.signals)
    return planet.signals.get("Biological", 0) if counted else None


def logged(species: Mapping[str, Any], seen: Mapping[str, datetime]) -> tuple[bool, datetime | None]:
    """Whether something of the species' genus is among what was logged on a
    planet, and when the species itself was. A planet has one species of a genus, so
    another one of the same genus means this one is not there."""
    genus, code = f"{species['genus_code']}_".casefold(), species["species_code"].casefold()
    of_genus = {name.casefold(): when for name, when in seen.items() if name.casefold().startswith(genus)}
    times = [when for name, when in of_genus.items() if name == code or name.startswith(f"{code}_")]
    return bool(of_genus), min(times, default=None)


def all_logged(planet: Planet, seen: Mapping[str, datetime]) -> bool:
    """Whether as many kinds of life were logged on the planet as it has signals
    of life. ``seen`` is what was logged: by anyone, or by the member. A map
    that lists the genera says more, and is gone by instead."""
    signals = life_signals(planet)
    kinds = {name.casefold().split("_", 1)[0] for name in seen} & ODYSSEY_GENERA
    return not planet.genera and signals is not None and 0 < signals <= len(kinds)


def _like_it(band: Mapping[str, Any], planet: Planet) -> bool:
    """Whether a line of the measured tables is about planets like this one."""
    return (("atmosphere" not in band or cells.thin_gas(planet.atmosphere) in band["atmosphere"])
            and planet.gravity_g <= band.get("max_gravity_g", float("inf"))  # type: ignore[operator]
            and planet.temperature_k < band.get("below_temperature_k", float("inf")))  # type: ignore[operator]


def _going_by_the_record(band: Mapping[str, Any], planet: Planet) -> float:
    """The chance where no life was told, by the year of the planet's record: a
    new one would have told of it."""
    years = band.get("silent_since", {})
    since = [year for year in years if planet.updated_at is not None and planet.updated_at.year >= int(year)]
    return years[max(since)] if since else band["chance"]


def signals_fit(line: Mapping[str, Any], signals: int) -> bool:
    """Whether a line of the measured tables is about this many signals of life."""
    return signals >= line["signals"] if line.get("or_more") else signals == line["signals"]


def _by_signals(bands: Collection[Mapping[str, Any]], planet: Planet, signals: int) -> float | None:
    """The chance for a planet with this many signals of life, None for no figure."""
    return next((one["chance"] for one in bands if _like_it(one, planet) and signals_fit(one, signals)), None)


# With so many signals or more the last line of each table is the one that fits.
_MOST_SIGNALS: Final = 9


def signals_to_land(species: Mapping[str, Any], planet: Planet) -> tuple[int, float | None] | None:
    """For a planet whose life nobody has counted: from how many signals of life on the species is
    nearly sure to be there, and how likely it is with one fewer (None: that is no life at all).
    None where no count makes it so, or the species goes by no such table."""
    bands = species.get("chance_by_signals", ())
    chances = [_by_signals(bands, planet, signals) or 0.0 for signals in range(1, _MOST_SIGNALS + 1)]
    least = _MOST_SIGNALS + 1
    while least > 1 and chances[least - 2] >= _LAND_FROM_CHANCE:
        least -= 1
    if least > _MOST_SIGNALS:
        return None
    return least, chances[least - 2] if least > 1 else None


def _chance(species: Mapping[str, Any], planet: Planet) -> tuple[float, str, int | None] | None:
    """(chance, what it is from, biological signals), or None for no figure, or
    one too low to go there for."""
    signals = life_signals(planet)
    if planet.genera:
        if species["genus"] not in planet.genera:
            return None
        return species["chance_if_genus_listed"], BASIS_GENUS, signals
    if signals == 0 or _past_a_limit(species, planet):
        # Its signals were counted, and none is life; or it is too hot or heavy.
        return None
    if signals:
        chance, basis = _by_signals(species["chance_by_signals"], planet, signals), BASIS_SIGNALS
    else:
        band = next((one for one in species["chance_by_gravity"] if _like_it(one, planet)), None)
        chance, basis = band and _going_by_the_record(band, planet), BASIS_GRAVITY
    return None if chance is None or chance < _LEAST_CHANCE else (chance, basis, signals)


def likely(species: Mapping[str, Any], planet: Planet, bodies: Mapping[int, Neighbour]) -> Likely | None:
    """How likely the species is on the planet, or None where a rule rules it
    out or there is no figure for a planet like it."""
    if (planet.body_class not in species["body_classes"] or not is_thin(planet.atmosphere)
            or planet.gravity_g is None or planet.temperature_k is None
            or planet.temperature_k < species["min_temperature_k"]):
        return None
    landing = _landing(planet)
    if landing is None:
        return None
    star = deciding_star(planet.body_pk, bodies, species["blocked_star_classes"], species["blocked_when_alone"])
    genus_seen, seen_at = logged(species, planet.seen)
    if seen_at is not None:
        return Likely(1.0, BASIS_SEEN, life_signals(planet), star, landing, seen_at=seen_at)
    if genus_seen or _never_landable(species, planet):
        return None
    if star.state == STAR_BLOCKED:
        return None
    found = _chance(species, planet)
    if found is None:
        return None
    chance, basis, signals = found
    return Likely(chance, basis, signals, star, landing)


def _the_right_star(cell: Mapping[str, Any], planet: Planet,
                    bodies: Mapping[int, Neighbour]) -> tuple[bool, Star | None]:
    """Whether the star the planet goes round, and how far off it is, are right for
    this line, and the star itself where the line asks for one."""
    blocked, alone = cell.get("blocked_star_classes", ()), cell.get("blocked_when_alone", ())
    star = deciding_star(planet.body_pk, bodies, blocked, alone)
    right = (cell.get("min_ls_from_its_star", 0.0) <= _from_its_star(planet, bodies)
             < cell.get("max_ls_from_its_star", float("inf"))
             and star.star_class in cell.get("star_classes", (star.star_class,))
             # A map that lists the genus knows better than the star.
             and (star.state != STAR_BLOCKED or bool(planet.genera)))
    if star.star_class == "N" and star.state == STAR_UNKNOWN:
        # Neutron stars are among the measured ones here.
        star = replace(star, state=STAR_FITS)
    return right, star if blocked or alone or "star_classes" in cell else None


def can_grow(species: Mapping[str, Any], planet: Planet, bodies: Mapping[int, Neighbour]) -> Likely | None:
    """What is known of a species of ``species_cells.json`` on the planet; None
    where it cannot be there, something says it is not, or it is too unlikely."""
    landing, kinds = _landing(planet), cells.homes(species, planet)
    if landing is None or not kinds:
        return None
    signals = life_signals(planet)
    genus_seen, seen_at = logged(species, planet.seen)
    if seen_at is not None:
        return Likely(None, BASIS_SEEN, signals, None, landing, kinds[0].get("sightings"), seen_at)
    if genus_seen or signals == 0 or (planet.genera and species["genus"] not in planet.genera):
        return None
    for cell in kinds:
        right, star = _the_right_star(cell, planet, bodies) if cells.measured(cell) else (True, None)
        if right:
            break
    else:
        return None
    if planet.genera:
        basis, chance = BASIS_GENUS, cells.share_of_genus(cell)
    elif signals is not None:
        basis, chance = BASIS_SIGNALS, _by_signals(cell.get("chance_by_signals", ()), planet, signals)
    elif "chance" in cell:
        basis, chance = BASIS_GRAVITY, _going_by_the_record(cell, planet)
    else:
        basis, chance = BASIS_NOT_COUNTED, None
    if chance is not None and chance < _LEAST_CHANCE:
        return None
    return Likely(chance, basis, signals, star, landing, cell.get("sightings"),
                  measured_on=cell["measured"][1] if "measured" in cell else None)


def judge(species: Mapping[str, Any], planet: Planet, bodies: Mapping[int, Neighbour]) -> Likely | None:
    """What is known of one species on one planet."""
    return can_grow(species, planet, bodies) if "grows" in species else likely(species, planet, bodies)
