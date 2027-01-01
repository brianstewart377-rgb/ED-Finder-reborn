"""What EDMC's window shows of the construction site you are docked at. From the game's
own lines alone, as EDMC hands them on: nothing here is sent, and no site is asked.
(What it shows of the planets is edfinder_life.py's.)

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import re
from typing import Any, Optional

from edfinder_journal import ARRIVED, DEPOT
from edfinder_panels import percent_done


# -- what is shown about a construction site -----------------------------------------


def good_name(name: Any) -> str:
    """'$aluminium_name;' -> 'aluminium'."""
    text = str(name or "").strip()
    if text.startswith("$") and text.endswith("_name;"):
        text = text[1:-len("_name;")]
    return text


COLONISATION_SHIP = "$EXT_PANEL_ColonisationShip"


def shown_name(name: Optional[str]) -> Optional[str]:
    """A station's name as the game shows it. For a system's colonisation ship
    the journal writes a key first ("$EXT_PANEL_ColonisationShip; Judson
    Depot"); the name is what follows it."""
    if not isinstance(name, str):
        return None
    text = name.strip()
    if text.startswith("$") and ";" in text:
        text = text.split(";", 1)[1].strip()
    # "Orbital Construction Site: Womack Landing" is shown as its name.
    text = re.sub(r"^\w+ Construction Site: +", "", text, count=1).strip()
    return text or None


def site_summary(depot: dict, site_name: Optional[str] = None, top: int = 3,
                 hold: Optional[int] = None) -> tuple[str, str]:
    """Two lines for EDMC's window from the game's own list for a site: how far
    along it is, the tonnes still to deliver and, when the ship's hold size is
    known, how many trips that is; then the goods most needed."""
    goods = []
    for good in depot.get("ResourcesRequired") or []:
        left = int(good.get("RequiredAmount") or 0) - int(good.get("ProvidedAmount") or 0)
        if left > 0:
            label = good.get("Name_Localised") or good_name(good.get("Name"))
            goods.append((left, str(label)))
    goods.sort(key=lambda item: (-item[0], item[1]))
    total = sum(left for left, _ in goods)
    progress = float(depot.get("ConstructionProgress") or 0.0)
    where = shown_name(site_name) or "This site"
    if depot.get("ConstructionComplete"):
        return "%s: finished" % where, ""
    if depot.get("ConstructionFailed"):
        return "%s: failed" % where, ""
    first = "%s: %d%% done, %s t still to deliver" % (where, percent_done(progress), "{:,}".format(total))
    if hold and hold > 0 and total > 0:
        trips = -(-total // hold)
        first += ", %s %s in this ship" % ("{:,}".format(trips), "trip" if trips == 1 else "trips")
    second = " · ".join("%s %s" % (label, "{:,}".format(left)) for left, label in goods[:top])
    return first, second


# -- what the member has to sell ------------------------------------------------------

SOLD_OR_LOST = ("SellOrganicData", "SellExplorationData", "MultiSellExplorationData", "Died")


def changes_what_is_on_board(entry: Any) -> bool:
    """A sample is finished, at its third scan, samples or scans are sold, or the
    member has died: what ED-Finder's page says they carry is wrong without it."""
    if not isinstance(entry, dict):
        return False
    kind = entry.get("event")
    return kind in SOLD_OR_LOST or kind == "ScanOrganic" and entry.get("ScanType") == "Analyse"


# -- whether they are docking -------------------------------------------------------------

# These say so with ``Docked``. EDMC makes the last, when it is started with the game running.
ALSO_DOCKED = ("Location", "CarrierJump", "StartUp")
# Vista Genomics, in the game's list of what a station has.
VISTA = "vistagenomics"
DOCKING = ("DockingRequested", "DockingGranted")
DOCKING_IS_OVER = ("Docked", "DockingCancelled", "DockingDenied", "DockingTimeout", "Undocked", "SupercruiseEntry",
                   "StartJump", "FSDJump", "Died", "Resurrect", "LoadGame", "Location", "Shutdown", "ShutDown")


# -- the game's words for signals ---------------------------------------------------------

BIOLOGICAL = "$SAA_SignalType_Biological;"
# The game counts a body's signals when the system is scanned, and again when
# its surface is mapped.
COUNTED = ("FSSBodySignals", "SAASignalsFound")


class Watcher:
    """Keeps what EDMC's window shows about the construction site you are
    docked at, from EDMC's own journal feed. Sending is the Follower's."""

    def __init__(self) -> None:
        self.docked: Optional[dict] = None
        self.depot: Optional[dict] = None
        # The hold size of the ship being flown, from the game's Loadout line.
        self.hold: Optional[int] = None
        self.site_lines: tuple[str, str] = ("", "")
        # On the way in to a station: nothing new comes into the window meanwhile.
        self.docking = False
        self.in_dock = False
        # Whether they can sell samples where they are docked: a station, or a carrier with that service.
        self.buys_samples = False

    def entry(self, entry: dict, is_beta: bool = False) -> bool:
        """True when what is shown changed."""
        if not isinstance(entry, dict):
            return False
        kind = entry.get("event")
        # A ship that starts docked, or whose carrier has jumped with it, gets no Docked line.
        docked = kind == "Docked" or (kind in ALSO_DOCKED and entry.get("Docked") is True)
        if docked or kind in ("Undocked", *ALSO_DOCKED, *ARRIVED):
            self.in_dock = docked
            services = entry.get("StationServices")
            self.buys_samples = docked and isinstance(services, list) and VISTA in services
        if kind in DOCKING or kind in DOCKING_IS_OVER:
            self.docking = kind in DOCKING
        if is_beta:
            return False
        changed = False
        if docked:
            self.docked = dict(entry)
            if "ConstructionDepot" not in str(entry.get("StationType") or ""):
                self.depot = None
                changed = self.site_lines != ("", "")
                self.site_lines = ("", "")
        elif kind == "Undocked" or (kind in ALSO_DOCKED and entry.get("OnFoot") is not True):
            self.depot = None
            changed = self.site_lines != ("", "")
            self.site_lines = ("", "")
        elif kind == DEPOT:
            self.depot = dict(entry)
            changed = self._summarise()
        elif kind == "Loadout":
            capacity = entry.get("CargoCapacity")
            self.hold = capacity if isinstance(capacity, int) and capacity >= 0 else None
            changed = self.depot is not None and self._summarise()
        return changed

    def _summarise(self) -> bool:
        if self.depot is None:
            return False
        name = None
        if self.docked is not None and self.docked.get("MarketID") == self.depot.get("MarketID"):
            name = self.docked.get("StationName")
        lines = site_summary(self.depot, name, hold=self.hold)
        changed = lines != self.site_lines
        self.site_lines = lines
        return changed
