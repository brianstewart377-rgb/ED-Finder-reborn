"""What all the life on a planet pays: one pair of figures, "21 M, or 104 M with the bonus",
the same here as in ED-Finder's plugin for EDMC.

The rest of Exobiology goes by the well paid species it looks for, each by its chance. What a
planet pays once everything on it has been sampled is another question, and the plugin answers
it for every planet it hears of. So this is the plugin's own way (edfinder_life.py, ``worth_of``
and ``could_be``) with the plugin's own tables, likely_worth.json and species_where.json: both
say what they were counted from, and tests/test_all_life.py holds the files and the answers to
the plugin's.

Three things are known here that the plugin can not know before a sample, and they come first:
the kinds a surface map listed, the species players have logged there, and that as many of them
were logged as the planet has signals of life.

The figures are without the first-time bonus. This module reads no database.
"""
from __future__ import annotations

from collections.abc import Collection, Mapping
from functools import lru_cache
import json
from pathlib import Path
from typing import Any, Final, NamedTuple

from edfinder_api.exobiology import cells, ranking, rules


def _read(name: str, part: str) -> Any:
    return json.loads(Path(__file__).with_name(name).read_text(encoding="utf-8"))[part]


_SPECIES: Final[dict[str, Mapping[str, Any]]] = {
    code.casefold(): one for code, one in _read("species_prices.json", "species").items()}
PRICES: Final[dict[str, int]] = {code: int(one["value_cr"]) for code, one in _SPECIES.items()}
# "Frutexa" is "shrubs" in the game's own names: a species' code begins with it, and a map the
# listener or the member has says "Shrubs". Only of the kinds that came with Odyssey: a planet
# has one species of each.
FAMILY_OF: Final[dict[str, str]] = {**{one.capitalize(): one for one in rules.ODYSSEY_GENERA}, **{
    str(one["name"]).split(" ")[0]: family for code, one in _SPECIES.items()
    if (family := code.split("_")[0]) in rules.ODYSSEY_GENERA}}
_WORTH: Final[dict[str, Any]] = _read("likely_worth.json", "worth")
_GROWS: Final[dict[str, dict[str, dict[str, list[float]]]]] = _read("species_where.json", "grows")
# As in edfinder_life.py: a species is taken for the one where so many of a hundred finds on such
# planets were that one, of so many finds at least; and so much outside of what was found is
# still taken, in kelvin and in g.
_SURE_SHARE, _SURE_FINDS = 0.95, 10
_WARMTH_ROOM, _WEIGHT_ROOM = 1.5, 0.01
_LIKELY: Final = 900
_VOLCANISMS: Final = ("water", "nitrogen", "silicate", "metallic", "carbon dioxide", "methane", "ammonia", "rocky")
# The galaxy tables' words for the kinds of planet, and the journal's.
_CLASSES: Final = {"High metal content world": "High metal content body", "Rocky Ice world": "Rocky ice body"}
PAIR: Final = "pair"


class AllLife(NamedTuple):
    """What it pays in credits, without the bonus: nine in ten such planets paid from ``least_cr``
    to ``most_cr``. The same twice where it can be no other sum."""

    least_cr: int
    most_cr: int

    @property
    def with_bonus(self) -> "AllLife":
        return AllLife(ranking.with_bonus(self.least_cr), ranking.with_bonus(self.most_cr))


def kind_of(planet: rules.Planet) -> str | None:
    """"High metal content body|CarbonDioxideRich", as the tables have it; None where its air is
    not thin or is not known."""
    gas = cells.thin_gas(planet.atmosphere)
    if gas is None or planet.body_class is None:
        return None
    air = "".join(word[:1].upper() + word[1:] for word in gas.replace("-", " ").split())
    return f"{_CLASSES.get(planet.body_class, planet.body_class)}|{air}"


def _eruption(planet: rules.Planet) -> str:
    said = (planet.volcanism or "").casefold()
    return "" if said == "no volcanism" else next((one for one in _VOLCANISMS if one in said), "")


def star_of(body_pk: int, bodies: Mapping[int, rules.Neighbour]) -> str | None:
    """The class of the nearest star the planet goes round, "D" for every white dwarf; "pair"
    where it goes round two together and no star of its own; None where that is not known."""
    here, seen, above = bodies[body_pk].parent_pk if body_pk in bodies else None, {body_pk}, None
    while here is not None and here in bodies and here not in seen:
        seen.add(here)
        body = bodies[here]
        if body.kind == "star":
            return _letter(body)
        if above is None and body.kind != "planet":
            above = body.kind
        here = body.parent_pk
    if above == "barycentre" and here is None:
        return PAIR
    # The way up is not known: it is the one star of its system.
    stars = [one for one in bodies.values() if one.kind == "star"]
    return _letter(stars[0]) if len(stars) == 1 else None


def _letter(star: rules.Neighbour) -> str | None:
    letter = rules.star_letter(star.star_class)
    return "D" if letter and letter.startswith("D") else letter


def _on_planets_like_it(planet: rules.Planet, signals: int, star: str | None) -> list[Any] | None:
    """The answer of likely_worth.json, which says what each is. None where there is no answer, or
    where it hangs on the star and that is not known."""
    told = _WORTH.get(kind_of(planet) or "")
    amounts = {"kelvin": planet.temperature_k, "g": planet.gravity_g, "signals": signals}
    if told is None or None in amounts.values():
        return None
    while isinstance(told[0], str):
        what, limit, yes, no = told
        if what in amounts:
            told = yes if amounts[what] <= limit else no  # type: ignore[operator]
        elif what == "star" and star is None:
            return None
        else:
            told = yes if limit == (star if what == "star" else _eruption(planet)) else no
    return told


@lru_cache(maxsize=None)
def _prices_of(family: str) -> tuple[int, ...]:
    return tuple(sorted(price for code, price in PRICES.items() if code.startswith(f"{family}_")))


def _could_be(family: str, planet: rules.Planet) -> dict[str, int]:
    """The species of a kind that were found on such planets, with how many finds; none where
    there are too few to go by."""
    found = _GROWS.get(family, {}).get(f"{kind_of(planet)}|{_eruption(planet)}", {})
    kelvin, weight = planet.temperature_k or 0.0, planet.gravity_g or 0.0
    fits = {code: times for code, (times, coldest, warmest, heaviest) in found.items()
            if coldest - _WARMTH_ROOM <= kelvin <= warmest + _WARMTH_ROOM and weight <= heaviest + _WEIGHT_ROOM}
    fits = fits or {code: one[0] for code, one in found.items()}
    return fits if sum(fits.values()) >= _SURE_FINDS else {}


def surely(family: str, planet: rules.Planet) -> str | None:
    """The one species of a kind that it nearly certainly is on such a planet: "stratum_07"."""
    fits = _could_be(family, planet)
    best = max(fits, key=lambda code: fits[code], default=None)
    return best if best in PRICES and fits[best] >= _SURE_SHARE * sum(fits.values()) else None  # type: ignore[index]


def can_pay(family: str, planet: rules.Planet) -> tuple[int, int]:
    """What a kind of life on the planet pays, from and to: by its species where that is nearly
    sure, by those that were found on such planets, or by all of its kind."""
    one = surely(family, planet)
    prices = [PRICES[one]] if one else (
        [PRICES[code] for code in _could_be(family, planet) if code in PRICES] or _prices_of(family))
    return min(prices, default=0), max(prices, default=0)


def _codes(seen: Collection[str]) -> set[str]:
    """The species among what was logged, "stratum_07" for "Stratum_07_K"."""
    return {code for name in seen if (code := "_".join(name.casefold().split("_")[:2])) in PRICES
            and code.split("_")[0] in rules.ODYSSEY_GENERA}


def _logged(seen: Collection[str]) -> dict[str, int]:
    """What players logged there, by its kind: the price of the species."""
    return {code.split("_")[0]: PRICES[code] for code in _codes(seen)}


class Kind(NamedTuple):
    """One kind of life on a planet."""

    genus: str
    # The species, where that is known or nearly certain.
    species: str | None
    # Known to be there: a map or a sample told it. Otherwise nearly every such planet had it.
    known: bool

    @property
    def name(self) -> str:
        return self.species or self.genus


# The names players know: FAMILY_OF has them after the game's own.
_GENUS_OF: Final = {family: genus for genus, family in FAMILY_OF.items()}


def kinds(planet: rules.Planet, bodies: Mapping[int, rules.Neighbour], seen: Collection[str]) -> list[Kind]:
    """The kinds of life on the planet: what was logged, what a map lists, and without one what
    nearly every planet like it had. The best paid first."""
    logged = {code.split("_")[0]: code for code in _codes(seen)}
    found = {family: Kind(_GENUS_OF[family], _SPECIES[code]["name"], True) for family, code in logged.items()}

    def add(families: Collection[str], known: bool) -> None:
        for family in families:
            if family in _GENUS_OF and family not in found:
                one = surely(family, planet)
                found[family] = Kind(_GENUS_OF[family], one and _SPECIES[one]["name"], known)
    signals = rules.life_signals(planet)
    if planet.genera:
        add({FAMILY_OF[genus] for genus in planet.genera if genus in FAMILY_OF}, True)
    elif signals and len(logged) < signals:
        told = _on_planets_like_it(planet, signals, star_of(planet.body_pk, bodies))
        add(told[5].split() if told else (), False)
    return [found[family] for family in sorted(found, key=lambda one: (
        -(PRICES[logged[one]] if one in logged else can_pay(one, planet)[1]), one))]


def of(planet: rules.Planet, bodies: Mapping[int, rules.Neighbour], seen: Collection[str]) -> AllLife | None:
    """What all the life on the planet pays. ``seen``: what was logged there, by anyone or by the
    member. None where nobody has counted its life, where there is none, or where nothing is
    known of planets like it."""
    signals, logged = rules.life_signals(planet), _logged(seen)
    if planet.genera:
        families = {FAMILY_OF[genus] for genus in planet.genera if genus in FAMILY_OF} | set(logged)
        if not families:
            return None
        each = [(logged[one],) * 2 if one in logged else can_pay(one, planet) for one in families]
        return AllLife(sum(least for least, _ in each), sum(most for _, most in each))
    if not signals:
        return None
    if signals <= len(logged):
        return AllLife(sum(logged.values()), sum(logged.values()))
    told = _on_planets_like_it(planet, signals, star_of(planet.body_pk, bodies))
    if told is None:
        return None
    _planets, _pays, least, most, good, kinds, *_ = told
    if good >= _LIKELY and len(families := kinds.split()) == signals:
        # Nearly every such planet had these, and there is no room for another.
        each = [can_pay(one, planet) for one in families]
        if all(low == high for low, high in each):
            least = most = sum(low for low, _ in each) / 1e6
    there = sum(logged.values())
    return AllLife(max(round(least * 1e6), there), max(round(most * 1e6), there))


# There is no planet with life that pays less for a kind of it.
_CHEAPEST: Final = min(price for code, price in PRICES.items() if code.split("_")[0] in rules.ODYSSEY_GENERA)


def left(planet: rules.Planet, bodies: Mapping[int, rules.Neighbour], seen: Collection[str],
         mine: Collection[str]) -> AllLife | None:
    """The same less what the member has sampled there (``mine``), as the plugin says what is left on a
    planet. All of it where nothing is."""
    everything, done = of(planet, bodies, {*seen, *mine}), _logged(mine)
    kinds = (rules.life_signals(planet) or len(planet.genera)) - len(done)
    if everything is None or not done or kinds <= 0:
        return everything
    taken = sum(done.values())
    # So many kinds are left, whatever planets like it paid.
    least = max(everything.least_cr - taken, kinds * _CHEAPEST)
    return AllLife(least, max(everything.most_cr - taken, least))
