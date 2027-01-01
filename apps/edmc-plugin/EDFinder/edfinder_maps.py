"""What mapping a planet with probes pays, for the few kinds where that is worth a detour: worlds that
could be terraformed, Earth-likes, water and ammonia worlds.

The sum is ED-Finder's own for what a scan pays (``scan_worth`` in exobiology/my_samples.py, for planets; a test
holds the two together), with the same figures: scan_values.json is a copy, made from EDDI's figures, Apache
License 2.0, and LICENSE-APACHE is the licence. It is what players worked out and not Frontier's, so it is rough.
What is said is what the map ADDS: the scan is paid without it. The extra for few probes is left out.

Of an Earth-like that sum is too low, by about two thirds: the game's line does not call it terraformable, and it is
nearly always paid as one (MattG's thread on Frontier's forum, which scan_values.json names). So one is
always worth mapping here, and no figure is said of it.

Nothing is sent for it. ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any, NamedTuple, Optional

from edfinder_journal import a_number

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)

EARTH_LIKE, TERRAFORMABLE = "earthlike body", "Terraformable"
# Beside those that can be terraformed: by the game's word for each.
WORLDS = (EARTH_LIKE, "water world", "ammonia world")
# Further out than this, in light seconds, the flight is longer than a map is worth.
NEAR_LS = 10_000


def _rule() -> "dict[str, Any]":
    try:
        return json.loads(Path(__file__).with_name("scan_values.json").read_text(encoding="utf-8"))["planets"]
    except Exception:  # noqa: BLE001 - without it nothing is said to be worth mapping
        logger.exception("ED-Finder: could not read scan_values.json")
        return {}


RULE = _rule()


def planet_worth(scan: "dict[str, Any]", mapped: bool = False) -> Optional[float]:
    """About what Universal Cartographics pays for a planet, by the game's ``Scan`` line, in credits."""
    mass, kind = a_number(scan.get("MassEM")), scan.get("PlanetClass")
    if not RULE or mass is None or mass < 0 or not isinstance(kind, str):
        return None
    kind = kind.strip().casefold()
    k = RULE["k"].get(kind, RULE["k_other"])
    if scan.get("TerraformState") in (TERRAFORMABLE, "Terraformed"):
        k += RULE["k_terraformable"].get(kind, RULE["k_terraformable_other"])
    # Not known counts as somebody else: rather too little than too much.
    discovered, first_map = scan.get("WasDiscovered") is False, scan.get("WasMapped") is False
    # Not discovered, yet mapped: near where people have always lived, which pays neither extra.
    old_bubble, times = discovered and not first_map, 1.0
    if mapped:
        times = RULE["mapped_first_and_discovered"] if discovered and first_map else RULE["mapped_first"] if first_map else RULE["mapped"]
    worth = max(RULE["least"], (k + k * RULE["q"] * mass ** RULE["mass_power"]) * times)
    if mapped and not old_bubble:
        worth += max(worth * RULE["mapped_extra"], RULE["mapped_extra_least"])
    return worth * RULE["first_discovery"] if discovered and not old_bubble else worth


class ToMap(NamedTuple):
    """A planet that nobody has mapped. ``adds``: what its map pays more than its scan; None for an Earth-like."""
    adds: Optional[float]
    far: Optional[float]

    def worth_it(self, least: float) -> bool:
        return self.adds is None or self.adds >= least


def map_of(scan: "dict[str, Any]") -> Optional[ToMap]:
    """None for a planet of another kind, one that is mapped or not said to be unmapped, and one far out."""
    kind = str(scan.get("PlanetClass")).strip().casefold()
    far = a_number(scan.get("DistanceFromArrivalLS"))
    if (kind not in WORLDS and scan.get("TerraformState") != TERRAFORMABLE) or scan.get("WasMapped") is not False or (far is not None and far > NEAR_LS):
        return None
    with_map, without = planet_worth(scan, True), planet_worth(scan)
    if with_map is None or without is None:
        return None
    return ToMap(None if kind == EARTH_LIKE else with_map - without, far)
