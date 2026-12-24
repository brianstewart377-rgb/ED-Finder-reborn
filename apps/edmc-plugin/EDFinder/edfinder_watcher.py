"""What EDMC's window shows of the game: the construction site you are docked at,
and whether anyone has walked on the planets you scan. From the game's own lines
alone, as EDMC hands them on: nothing here is sent, and no site is asked.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import re
from typing import Any, Optional

from edfinder_journal import ARRIVED, DEPOT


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
    first = "%s: %d%% done, %s t still to deliver" % (where, int(progress * 100), "{:,}".format(total))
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

DOCKING = ("DockingRequested", "DockingGranted")
DOCKING_IS_OVER = ("Docked", "DockingCancelled", "DockingDenied", "DockingTimeout", "Undocked", "SupercruiseEntry",
                   "StartJump", "FSDJump", "Died", "Resurrect", "LoadGame", "Location", "Shutdown", "ShutDown")


# -- what is shown about the planets scanned -------------------------------------------

BIOLOGICAL = "$SAA_SignalType_Biological;"
# The game counts a body's signals when the system is scanned, and again when
# its surface is mapped.
COUNTED = ("FSSBodySignals", "SAASignalsFound")
PLANETS_SHOWN = 4


class Planet:
    """What the game has said, in this system, of one body."""

    def __init__(self) -> None:
        self.name = ""
        # Whether anyone has walked there. None: the game has not said.
        self.walked: Optional[bool] = None
        # Its biological signals. None: they have not been counted.
        self.life: Optional[int] = None
        # Its place among the scans: a later one is higher.
        self.scanned = 0

    def worth(self) -> int:
        """How much it is worth showing, lowest first: life where nobody has
        walked, then life not counted, then the same where someone has."""
        if self.life == 0:
            return 4
        return (2 if self.walked else 0) + (1 if self.life is None else 0)

    def line(self) -> str:
        text = "%s: %s" % (self.name, "already walked on" if self.walked else "nobody has walked here")
        if self.life is None:
            return text
        count = str(self.life) if self.life else "no"
        return "%s · %s biological signal%s" % (text, count, "" if self.life == 1 else "s")


def can_be_walked_on(scan: dict) -> bool:
    """A planet that can be landed on and has an atmosphere: the life worth
    sampling needs both. The game gives the atmosphere as a kind and in words;
    an airless planet has "None" and "" there."""
    if scan.get("Landable") is not True:
        return False
    return any(isinstance(scan.get(key), str)
               and scan[key].strip().lower() not in ("", "none", "no atmosphere")
               for key in ("AtmosphereType", "Atmosphere"))


class Planets:
    """The planets scanned in the system the commander is in, from the
    game's own lines alone: no site and no account are asked."""

    def __init__(self) -> None:
        self.system: Any = None
        self.bodies: dict[Any, Planet] = {}
        self.scans = 0

    def entry(self, entry: dict) -> bool:
        """Take one journal line. True when it was about planets."""
        kind = entry.get("event")
        if kind in ARRIVED:
            # A session that starts where the last one ended keeps its planets.
            return self._now_in(entry.get("SystemAddress"), kind != "Location")
        if kind != "Scan" and kind not in COUNTED:
            return False
        number = entry.get("BodyID")
        if isinstance(number, bool) or not isinstance(number, int):
            return False
        if entry.get("SystemAddress") is not None:
            self._now_in(entry["SystemAddress"], False)
        if kind == "Scan":
            return self._scanned(number, entry)
        signals = entry.get("Signals")
        if not isinstance(signals, list):
            return False
        counts = [one.get("Count") for one in signals if isinstance(one, dict) and one.get("Type") == BIOLOGICAL]
        if any(isinstance(count, bool) or not isinstance(count, int) for count in counts):
            return False
        self.bodies.setdefault(number, Planet()).life = sum(counts)
        return True

    def _now_in(self, system: Any, jumped: bool) -> bool:
        if system == self.system and not jumped:
            return False
        self.system = system
        self.bodies = {}
        return True

    def _scanned(self, number: int, scan: dict) -> bool:
        walked, name = scan.get("WasFootfalled"), scan.get("BodyName")
        # A line that does not say whether anyone has walked there claims nothing.
        if not isinstance(walked, bool) or not isinstance(name, str) or not can_be_walked_on(scan):
            return False
        planet = self.bodies.setdefault(number, Planet())
        system = scan.get("StarSystem")
        # "A 4", as the game's system map has it, not the system's name again.
        planet.name = name[len(system) + 1:] if isinstance(system, str) and name.startswith(system + " ") else name
        # Walked on is final: one kind of scan has been seen to say yes and another no.
        planet.walked = walked or bool(planet.walked)
        self.scans += 1
        planet.scanned = self.scans
        return True

    def lines(self) -> list[str]:
        """The planets most worth it, the newest scan first."""
        known = [planet for planet in self.bodies.values() if planet.walked is not None]
        best = sorted(known, key=lambda planet: (planet.worth(), -planet.scanned))[:PLANETS_SHOWN]
        out = [planet.line() for planet in sorted(best, key=lambda planet: -planet.scanned)]
        if len(known) > len(best):
            out.append("and %d more" % (len(known) - len(best)))
        return out


class Watcher:
    """Keeps what EDMC's window shows about the construction site you are
    docked at and the planets you have scanned, from EDMC's own journal feed.
    Sending is the Follower's."""

    def __init__(self) -> None:
        self.docked: Optional[dict] = None
        self.depot: Optional[dict] = None
        # The hold size of the ship being flown, from the game's Loadout line.
        self.hold: Optional[int] = None
        self.site_lines: tuple[str, str] = ("", "")
        self.planets = Planets()
        # On the way in to a station: nothing new comes into the window meanwhile.
        self.docking = False

    def entry(self, entry: dict, is_beta: bool = False) -> bool:
        """True when what is shown changed."""
        if not isinstance(entry, dict):
            return False
        kind = entry.get("event")
        if kind in DOCKING or kind in DOCKING_IS_OVER:
            self.docking = kind in DOCKING
        if is_beta:
            return False
        changed = self.planets.entry(entry)
        if kind == "Docked":
            self.docked = dict(entry)
            if "ConstructionDepot" not in str(entry.get("StationType") or ""):
                self.depot = None
                changed = self.site_lines != ("", "")
                self.site_lines = ("", "")
        elif kind == "Undocked":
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
