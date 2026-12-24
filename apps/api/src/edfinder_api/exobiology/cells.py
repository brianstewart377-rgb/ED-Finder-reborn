"""The other high-value species: on which planets they grow, and how often.

Every number is in ``species_cells.json``, with where it is from. A planet
"fits" a species when it is of a kind the species grows on: the right kind of
planet and atmosphere, a weight, temperature and volcanism that are right for
it, and for a species bound to some of the galaxy's regions, in one of those.
How often one is there has been measured for most of these kinds (``measured``);
how that is read is in rules.py. For the few others only the finds of players
say that the species can grow there. This module reads no database.
"""
from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
import json
from pathlib import Path
import re
from typing import Any, Final

from shared_contracts.surface_pressure import true_atmospheres

TABLE: Final[dict[str, Any]] = json.loads(Path(__file__).with_name("species_cells.json").read_text(encoding="utf-8"))
SPECIES: Final[dict[str, dict[str, Any]]] = {one["id"]: one for one in TABLE["species"]}
_LOOKED_FOR_FROM_CR: Final[int] = TABLE["looked_for_from_cr"]

_THIN = re.compile(r"(?:hot )?thin (.+)")
NO_VOLCANISM: Final = "none"
_VOLCANIC: Final = ("water", "metallic", "rocky", "silicate", "carbon dioxide", "ammonia", "methane", "nitrogen")


def thin_gas(atmosphere: str | None) -> str | None:
    """"Hot thin Sulphur dioxide" is "sulphur dioxide"; None where the
    atmosphere is not thin."""
    found = _THIN.fullmatch((atmosphere or "").casefold())
    return found.group(1) if found else None


def volcanism_kind(volcanism: str | None) -> str:
    """"Major Silicate Vapour Geysers" is "silicate". A record that says
    nothing counts as none, as it did where the ranges were made."""
    text = (volcanism or "").casefold()
    if text in ("", "no volcanism"):
        return NO_VOLCANISM
    return next((kind for kind in _VOLCANIC if kind in text), "other")


def _within(value: float | None, span: Sequence[float]) -> bool:
    return value is not None and span[0] <= value <= span[1]


def fits(cell: Mapping[str, Any], planet: Any) -> bool:
    """Whether the planet (``rules.Planet``) is one of the kind the cell
    describes. A pressure that is not known does not rule it out; a gravity,
    temperature, sulphur dioxide share or distance that is needed does."""
    pressure = true_atmospheres(planet.stored_pressure) if "pressure_atm" in cell else None
    return (thin_gas(planet.atmosphere) in cell["atmosphere"]
            and planet.body_class in cell["body_classes"]
            and _within(planet.gravity_g, cell["gravity_g"])
            and _within(planet.temperature_k, cell["temperature_k"])
            and (pressure is None or _within(pressure, cell["pressure_atm"]))
            and ("volcanism" not in cell or volcanism_kind(planet.volcanism) in cell["volcanism"])
            and (planet.sulphur_dioxide_pct or 0.0) >= cell.get("min_sulphur_dioxide_pct", 0.0)
            and (planet.distance_from_arrival_ls or 0.0) >= cell.get("min_ls_from_its_star", 0.0))


def homes(species: Mapping[str, Any], planet: Any) -> list[Mapping[str, Any]]:
    """The kinds of planet it is among those the species grows on: none where it
    is of no such kind, or in no region the species is found in; more than one
    where the star or the distance from it decides between them (rules.py)."""
    if "regions" in species and planet.region not in species["regions"]:
        return []
    return [cell for cell in species["grows"] if fits(cell, planet)]


def measured(cell: Mapping[str, Any]) -> bool:
    """Whether it has been measured how often the species is on such a planet."""
    return "chance_by_signals" in cell


def share_of_genus(cell: Mapping[str, Any]) -> float | None:
    """How often the species is the one, where its genus is on such a planet;
    None where that has not been measured."""
    this_one, all_of_them = cell.get("of_genus", (1, 1) if measured(cell) else (0, 0))
    return this_one / all_of_them if all_of_them else None


def looked_for(species: Mapping[str, Any]) -> bool:
    """Whether it is paid well enough to be searched for. One that is not is
    named on a planet that is listed for another."""
    return species["value_cr"] >= _LOOKED_FOR_FROM_CR


def that_can_be_within(species: Sequence[Mapping[str, Any]], regions: Collection[str]) -> list[Mapping[str, Any]]:
    """The species, less those that are found in none of these regions."""
    return [one for one in species if "regions" not in one or not set(one["regions"]).isdisjoint(regions)]
