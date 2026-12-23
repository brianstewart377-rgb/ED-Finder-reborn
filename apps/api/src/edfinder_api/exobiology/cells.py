"""The other high-value species: on which planets they can grow.

Every number is in ``species_cells.json``, with where it is from. A planet
"fits" a species when players have logged the species on planets like it: the
same kind of planet and atmosphere, and a weight, temperature, pressure and
volcanism within what was seen, and for a species bound to some of the galaxy's
regions, in one of those. It says the species can grow there, and nothing about
how often it does: that has not been measured, but for one of them where a
surface map lists its genus (``share_of_genus``). This module reads no database.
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
    pressure = true_atmospheres(planet.stored_pressure)
    return (thin_gas(planet.atmosphere) == cell["atmosphere"].casefold()
            and planet.body_class in cell["body_classes"]
            and _within(planet.gravity_g, cell["gravity_g"])
            and _within(planet.temperature_k, cell["temperature_k"])
            and (pressure is None or _within(pressure, cell["pressure_atm"]))
            and volcanism_kind(planet.volcanism) in cell["volcanism"]
            and (planet.sulphur_dioxide_pct or 0.0) >= cell.get("min_sulphur_dioxide_pct", 0.0)
            and (planet.distance_from_arrival_ls or 0.0) >= cell.get("min_distance_ls", 0.0))


def home(species: Mapping[str, Any], planet: Any) -> Mapping[str, Any] | None:
    """The kind of planet it is among those the species was seen on, or None
    where it is none of them, or in no region the species is found in."""
    if "regions" in species and planet.region not in species["regions"]:
        return None
    return next((cell for cell in species["grows"] if fits(cell, planet)), None)


def share_of_genus(cell: Mapping[str, Any]) -> float | None:
    """How often the species is the one, where its genus is on such a planet;
    None where that has not been measured."""
    this_one, all_of_them = cell.get("of_genus", (0, 0))
    return this_one / all_of_them if all_of_them else None


def that_can_be_within(species: Sequence[Mapping[str, Any]], regions: Collection[str]) -> list[Mapping[str, Any]]:
    """The species, less those that are found in none of these regions."""
    return [one for one in species if "regions" not in one or not set(one["regions"]).isdisjoint(regions)]
