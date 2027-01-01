"""What a scan pays, and which planet is worth a map for the map's own pay. One sum for the whole site: My samples,
a death in the flight log, a system's card on the map and the map's Exploring view, and EDMC's plugin has the same
(edfinder_maps.py there; tests/test_plugin_maps.py holds the two together).

The figures are players' own and not Frontier's (scan_values.json says whose), so all of it is an estimate.
"""
from __future__ import annotations

from collections.abc import Mapping
import json
from pathlib import Path
from typing import Any, Final, NamedTuple

SCANS: Final[dict[str, Any]] = json.loads(Path(__file__).with_name("scan_values.json").read_text(encoding="utf-8"))

# The rule of the plugin's line "Worth mapping", at its usual limit: these kinds and whatever can be terraformed, as
# near as this to where they arrive, where the map alone adds this much.
TERRAFORMABLE: Final = "Terraformable"
WORLDS: Final = ("earthlike body", "water world", "ammonia world")
NEAR_LS: Final = 10_000
WORTH_IT_CR: Final = 2_000_000


def _number(value: object) -> float | None:
    return float(value) if type(value) in (int, float) and 0 <= value < 1e9 else None  # type: ignore[operator]


def scan_worth(scan: Mapping[str, Any], mapped: bool = False, few_probes: bool = False) -> float | None:
    """About what one body's scan pays; None for what is neither star nor
    planet, or has no mass on its line."""
    if isinstance(scan["star_type"], str):
        mass, rule, kind = _number(scan["solar_masses"]), SCANS["stars"], scan["star_type"]
        if mass is None:
            return None
        k = (rule["k_black_hole_or_neutron"] if kind in ("H", "N")
             else rule["k_white_dwarf"] if kind.startswith("D") else rule["k_other"])
        return k + mass * k / rule["divider"]
    mass, rule = _number(scan["earth_masses"]), SCANS["planets"]
    if mass is None or not isinstance(scan["planet_class"], str):
        return None
    kind = scan["planet_class"].strip().casefold()
    k = rule["k"].get(kind, rule["k_other"])
    if scan["terraform_state"] in ("Terraformable", "Terraformed"):
        k += rule["k_terraformable"].get(kind, rule["k_terraformable_other"])
    # Not known counts as somebody else: rather too little than too much.
    discovered, first_map = scan["was_discovered"] is False, scan["was_mapped"] is False
    # Not discovered, yet mapped: a body near where people have always lived,
    # which pays neither extra.
    old_bubble = discovered and not first_map
    times = 1.0
    if mapped:
        times = rule["mapped_first_and_discovered"] if discovered and first_map else (
            rule["mapped_first"] if first_map else rule["mapped"])
    worth = max(rule["least"], (k + k * rule["q"] * mass ** rule["mass_power"]) * times)
    if mapped:
        if not old_bubble:
            worth += max(worth * rule["mapped_extra"], rule["mapped_extra_least"])
        if few_probes:
            worth *= rule["mapped_with_few_probes"]
    return worth * rule["first_discovery"] if discovered and not old_bubble else worth


class ToMap(NamedTuple):
    """A planet worth a map: the game's word for its kind, whether it can be terraformed, and what the map adds to
    what the scan pays."""

    planet_class: str
    terraformable: bool
    adds_cr: int


def worth_mapping(scan: Mapping[str, Any]) -> ToMap | None:
    """By one scan, of a planet the game said nobody had mapped. None for any other, and for one whose map adds less."""
    kind, far = scan["planet_class"], _number(scan["arrival_ls"])
    terraformable = scan["terraform_state"] == TERRAFORMABLE
    if not isinstance(kind, str) or not (terraformable or kind.strip().casefold() in WORLDS) \
            or scan["was_mapped"] is not False or (far is not None and far > NEAR_LS):
        return None
    with_map, without = scan_worth(scan, mapped=True), scan_worth(scan)
    if with_map is None or without is None or with_map - without < WORTH_IT_CR:
        return None
    return ToMap(kind, terraformable, round(with_map - without))
