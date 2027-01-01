"""What is sent of the game's journal, and nothing else: which kinds of line, and
which fields of each. And the one line that is not the game's: the goods on your
fleet carrier, from EDMC's copy of Frontier's list.

This only cuts down what it is given. edfinder_follow.py and edfinder_past.py read
the files, and edfinder_sending.py sends: the exploration only if the member has
chosen that (edfinder_choices.py).

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import calendar
import hashlib
import json
import logging
import math
import os
import re
import time
from typing import Any, Optional

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)

# The kinds of journal event sent: those ED-Finder does something with. Its own
# list (apps/api/src/edfinder_api/haul/readings.py) has five more, which plugins
# before 0.8.1 sent and nothing there reads; a test checks both.
DEPOT = "ColonisationConstructionDepot"
KINDS = frozenset({
    DEPOT, "Docked",
    # Written when a session starts (the game writes no Docked line for a ship that starts docked).
    "Location",
    "ColonisationSystemClaim", "ColonisationSystemClaimRelease", "Loadout", "CargoTransfer", "CarrierStats",
    # Of these only that they happened: signs that a carrier's goods may have changed.
    "CarrierBuy", "MarketBuy", "LoadGame",
    # Not a journal line: made here from EDMC's copy of Frontier's list of the goods on your carrier.
    "CapiFleetCarrier",
})
CAPI_CARRIER = "CapiFleetCarrier"
# These go to the same address, but only when the member has chosen that. The
# site's list has them too.
CARRIER_WHERE = frozenset({"CarrierLocation", "CarrierJumpRequest", "CarrierJumpCancelled"})

# The exploration lines, sent only when the member has chosen that, and the
# fields sent of each. The same fields as the Account page's upload sends
# (apps/api/src/edfinder_api/journal/event_contract.py), but for SENT_IN_PART and BOOSTED; a test
# checks it. The reader's number goes up with every field or kind added.
EXPLORATION_READER = "edmc-plugin-exploration-v8"
CODEX = "CodexEntry"
# The line the game writes at each start, with all it counts of a commander: their money,
# fines, crimes, trade, kills. Three of its numbers are sent, and nothing else of it is read:
# how many samples they have ever sold, what those paid, and how many ships they have lost.
# ED-Finder sees from them what was sold or lost on a PC that sends nothing. Each is inside
# a part of the line; they are sent side by side, under their own names.
STATISTICS = "Statistics"
COUNTED_IN = {"Organic_Data": "Exobiology", "Organic_Data_Profits": "Exobiology", "Insurance_Claims": "Bank_Account"}
# The game's own note in the line of a jump that the jump was boosted: with materials, or by a star.
# The page's upload does not send it. ED-Finder leaves such a jump out of how far the ship jumps.
BOOSTED = "BoostUsed"
EXPLORED = {
    "FSDJump": ("StarSystem", "SystemAddress", "StarPos", "StarClass", "JumpDist", "FuelUsed", "FuelLevel", BOOSTED),
    "CarrierJump": ("StarSystem", "SystemAddress", "StarPos", "Body", "BodyID", "BodyType", "Docked",
                    "StationName", "MarketID"),
    "FSSDiscoveryScan": ("StarSystem", "SystemAddress", "Progress", "BodyCount", "NonBodyCount"),
    "FSSAllBodiesFound": ("StarSystem", "SystemAddress", "Count"),
    "FSSBodySignals": ("StarSystem", "SystemAddress", "BodyName", "BodyID", "Signals"),
    "Scan": (
        "ScanType", "StarSystem", "SystemAddress", "BodyName", "BodyID", "DistanceFromArrivalLS", "StarType",
        "Subclass", "StellarMass", "Radius", "AbsoluteMagnitude", "Age_MY", "SurfaceTemperature", "Luminosity",
        "SemiMajorAxis", "Eccentricity", "OrbitalInclination", "Periapsis", "OrbitalPeriod", "RotationPeriod",
        "AxialTilt", "Rings", "Parents", "PlanetClass", "Atmosphere", "AtmosphereType", "AtmosphereComposition",
        "Volcanism", "MassEM", "SurfaceGravity", "SurfacePressure", "Landable", "Materials", "Composition",
        "ReserveLevel", "TerraformState", "WasDiscovered", "WasMapped", "WasFootfalled", "TidalLock"),
    "SAAScanComplete": ("StarSystem", "SystemName", "SystemAddress", "BodyName", "BodyID", "ProbesUsed",
                        "EfficiencyTarget"),
    "SAASignalsFound": ("StarSystem", "SystemAddress", "BodyName", "BodyID", "Signals", "Genuses"),
    "ScanOrganic": (
        "ScanType", "Genus", "Genus_Localised", "Species", "Species_Localised", "Variant", "Variant_Localised",
        "StarSystem", "SystemName", "SystemAddress", "Body", "BodyID", "BodyName", "WasLogged"),
    # An entry in the game's codex: what was found and where. The place on the planet is part of
    # what tells one find from another (journal/identity.py), so without it a line that the page
    # sends too would count twice. What it paid and the plant's traits stay on this PC.
    CODEX: ("EntryID", "Name", "Name_Localised", "SubCategory", "Category", "Region", "System", "SystemAddress",
            "BodyID", "Latitude", "Longitude", "IsNewEntry"),
    "SellOrganicData": ("MarketID", "BioData"),
    "SellExplorationData": ("Systems", "Discovered", "BaseValue", "Bonus", "TotalEarnings"),
    "MultiSellExplorationData": ("Discovered", "BaseValue", "Bonus", "TotalEarnings"),
    # That it happened, and whether the ship was kept. Who did it, which can be
    # another player's name, and what coming back cost stay on this PC.
    "Died": (),
    "Resurrect": ("Option",),
    STATISTICS: tuple(COUNTED_IN),
}
DEATHS = frozenset({"Died", "Resurrect"})
# Of these the page's upload sends more than the plugin.
SENT_IN_PART = DEATHS | {CODEX}
# After these something is on board no longer, and what ED-Finder's pages say would be
# lost by dying is wrong until they are sent: they do not wait for the next batch.
OFF_THE_SHIP = frozenset({"SellOrganicData", "SellExplorationData", "MultiSellExplorationData", *DEATHS})
# These carry the game's version too, from the lines that start a session.
WITH_GAME_VERSION = frozenset({"FSSDiscoveryScan", "FSSAllBodiesFound", "FSSBodySignals", "Scan",
                               "SAAScanComplete", "SAASignalsFound", CODEX, "ScanOrganic", "SellOrganicData"})

FID = re.compile(r"F[1-9][0-9]{0,19}\Z")
JOURNAL_TIME = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ")



def begun(name: str) -> str:
    """For putting journal files in the order in which they were begun. The game calls them
    "Journal.2026-12-26T113627.01.log"; until March 2022 it was "Journal.220301120000.01.log",
    and by their letters those come after all the newer ones."""
    digits = re.sub(r"\D", "", name)
    return digits if len(digits) > 14 else "20" + digits


# The lines that say which system the commander is in.
ARRIVED = ("FSDJump", "CarrierJump", "Location")


# What is sent of each kind of line: the fields the site reads, and no others. A
# field with a list beside it is cut down too, to the fields in that list. The
# game's own lines hold much more: what you bought and what you paid, your
# credits and loans, your carrier's bank balance and crew, a station's factions
# and services. None of that leaves this PC, and the site never kept it when it
# did. A test holds this list to what the site reads.
_WHEN = ("timestamp", "event")
SLIM: "dict[str, tuple]" = {
    DEPOT: (*_WHEN, "MarketID", "ConstructionProgress", "ConstructionComplete", "ConstructionFailed",
            ("ResourcesRequired", ("Name", "RequiredAmount", "ProvidedAmount", "Payment"))),
    "Docked": (*_WHEN, "StationName", "StationType", "MarketID", "StarSystem", "SystemAddress"),
    "Location": (*_WHEN, "Docked", "StationName", "StationType", "MarketID", "SystemAddress"),
    "ColonisationSystemClaim": (*_WHEN, "StarSystem", "SystemAddress"),
    "ColonisationSystemClaimRelease": (*_WHEN, "StarSystem", "SystemAddress"),
    "Loadout": (*_WHEN, "CargoCapacity"),
    "CargoTransfer": (*_WHEN, ("Transfers", ("Type", "Count", "Direction"))),
    "CarrierStats": (*_WHEN, "CarrierID", "Callsign", "FuelLevel", ("SpaceUsage", ("Cargo", "FreeSpace"))),
    "CarrierBuy": _WHEN,
    "MarketBuy": _WHEN,
    "LoadGame": _WHEN,
    "CapiFleetCarrier": (*_WHEN, "Callsign", ("Cargo", ("Name", "Count"))),
    "CarrierLocation": (*_WHEN, "CarrierID", "StarSystem", "SystemAddress"),
    "CarrierJumpRequest": (*_WHEN, "CarrierID", "SystemName", "SystemAddress", "DepartureTime"),
    "CarrierJumpCancelled": (*_WHEN, "CarrierID"),
}
# A ship that is not docked: that alone, and not which system it is in, which is
# for the member to choose (PlaceChoice).
SLIM_NOT_DOCKED = (*_WHEN, "Docked")


def _cut(value: Any, keep: tuple) -> Any:
    """A record with only the fields in ``keep``, and a list with each of its
    records cut so. Nothing is left of anything else."""
    if isinstance(value, list):
        return [_cut(one, keep) for one in value]
    if not isinstance(value, dict):
        return None
    out = {}
    for field in keep:
        name, inside = field if isinstance(field, tuple) else (field, None)
        if name in value:
            out[name] = value[name] if inside is None else _cut(value[name], inside)
    return out


def slim(entry: dict) -> dict:
    """The entry as it is sent: only the fields ``SLIM`` names for its kind, and
    of a kind it does not name only what it is and when."""
    keep = SLIM.get(str(entry.get("event")), _WHEN)
    if entry.get("event") == "Location" and entry.get("Docked") is not True:
        keep = SLIM_NOT_DOCKED
    return _cut(entry, keep)


class Place:
    """Which system a commander is in, and the time of the game's line for it.
    The name, and where that is in the galaxy, are for EDMC's window alone and
    are not sent."""

    def __init__(self, system: int, at: str, name: str, spot: "Optional[tuple[float, ...]]" = None):
        self.system = system
        self.at = at
        self.name = name
        self.spot = spot


def place_of(entry: dict) -> Optional[Place]:
    """Where an arrival (a jump, a carrier's jump with the commander aboard, or
    the start of a session) puts the commander; None for any other line."""
    if entry.get("event") not in ARRIVED:
        return None
    system, at, name = entry.get("SystemAddress"), entry.get("timestamp"), entry.get("StarSystem")
    if isinstance(system, bool) or not isinstance(system, int) or system <= 0:
        return None
    if not isinstance(at, str) or not JOURNAL_TIME.fullmatch(at):
        return None
    return Place(system, at, name if isinstance(name, str) and name else "system %d" % system,
                 three_numbers(entry.get("StarPos")))


def seconds_of(value: Any) -> Optional[float]:
    """A time as the game writes it, or as ED-Finder does ("2026-12-25T20:00:00+00:00")."""
    text = value.replace("+00:00", "Z") if isinstance(value, str) else ""
    if not JOURNAL_TIME.fullmatch(text):
        return None
    try:
        return float(calendar.timegm(time.strptime(text, "%Y-%m-%dT%H:%M:%SZ")))
    except ValueError:
        return None


def a_number(value: Any) -> Optional[float]:
    """A JSON number, or None for anything else."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return None
    return float(value)


def three_numbers(value: Any) -> "Optional[tuple[float, ...]]":
    found = [a_number(one) for one in value] if isinstance(value, list) and len(value) == 3 else [None]
    return None if None in found else tuple(one for one in found if one is not None)


def about_my_carrier(entry: dict) -> bool:
    """A line that says where the member's own fleet carrier is or is to go. The
    game writes the same lines for a squadron's carrier, which is not theirs."""
    return entry.get("event") in CARRIER_WHERE and entry.get("CarrierType", "FleetCarrier") == "FleetCarrier"


# -- exploration, for members who choose to send it --------------------------------------

# What JavaScript's trim() takes off a line: the page's upload makes a line's
# fingerprint from what is left.
JS_SPACE = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"


def as_the_page_writes(value: Any, key: str = "") -> Any:
    """A value of a journal line as the page's upload sends it: the numbers of
    systems, bodies and markets as text, since JavaScript cannot hold them all."""
    if isinstance(value, bool):
        return value
    if isinstance(value, float) and value.is_integer() and abs(value) < 2 ** 53:
        value = int(value)
    if isinstance(value, int) and (key == "id64" or key.endswith(("ID", "Id", "Address"))):
        return str(value)
    if isinstance(value, list):
        return [as_the_page_writes(one) for one in value]
    if isinstance(value, dict):
        return {name: as_the_page_writes(one, name) for name, one in value.items()}
    return value


def counts_of(entry: dict) -> Optional[dict]:
    """The three numbers of a ``Statistics`` line; None where it does not say how many samples
    were sold, as then it says nothing that ED-Finder uses."""
    out = {}
    for name, part in COUNTED_IN.items():
        inside = entry.get(part)
        value = inside.get(name) if isinstance(inside, dict) else None
        if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
            out[name] = value
    return out if "Organic_Data" in out else None


def _words(value: Any) -> Optional[str]:
    return value.strip(JS_SPACE) or None if isinstance(value, str) else None


# The game's own word for a test version, in the version its journal gives: EDMC goes by the same two.
TEST_VERSIONS = ("alpha", "beta")


def from_a_beta(entry: dict) -> bool:
    """Whether this line says that its journal is of the game's beta, whatever the file is called."""
    version = entry.get("gameversion")
    return (entry.get("event") in ("Fileheader", "LoadGame") and isinstance(version, str)
            and any(word in version.lower() for word in TEST_VERSIONS))


# A line that could not be read is said once for its kind, and for so many kinds at most.
EVENT_NAME = re.compile(r"[A-Za-z][A-Za-z0-9_]{0,39}\Z")
NOT_READ_MOST = 50
_not_read: "set[tuple[str, str]]" = set()


def not_read(entry: Any, failure: BaseException) -> None:
    """A line of the journal made the plugin stumble. Its kind and what kind of mistake go in EDMC's log,
    once; nothing the line holds does."""
    kind = entry.get("event") if isinstance(entry, dict) else None
    name = kind if isinstance(kind, str) and EVENT_NAME.fullmatch(kind) else "with no name of its own"
    said = (name, type(failure).__name__)
    if said in _not_read or len(_not_read) >= NOT_READ_MOST:
        return
    _not_read.add(said)
    logger.warning("ED-Finder: a journal line %s could not be read (%s). It is left out; the lines after it are read", *said)


class ExplorationFile:
    """One journal file read for exploration: whose it is, and its fingerprint
    so far. It is always read from its start and in order, or the fingerprint
    would not be the file's. Reading sends nothing."""

    def __init__(self, name: str):
        self.name = name
        self.fid: Optional[str] = None
        # That it is theirs is taken from the file before it (``carry_on``).
        self.assumed = False
        # The game has written another file over it: nothing is remembered of this one.
        self.replaced = False
        # A file that names two commanders, or one that cannot be read: the
        # upload leaves such a file out, and so does the plugin from there on.
        self.unclear = False
        # The game's beta, by what the file says of itself or by what EDMC says: nothing of it is sent.
        self.beta = False
        self.version: Optional[str] = None
        self.build: Optional[str] = None
        self.hash = hashlib.sha256()
        self.size = 0
        self.lines = 0
        self.count = 0
        # The game has closed.
        self.over = False
        # The file's fingerprint when the site last took some of it.
        self.told: Optional[str] = None

    def carry_on(self, before: "ExplorationFile") -> None:
        """The game writes this file in the place of that one, in the middle of a session, and
        need not say again whose it is."""
        self.fid, self.assumed, before.replaced = before.fid, before.fid is not None, True
        self.beta = before.beta

    def read(self, data: bytes) -> "list[Exploration]":
        """Read the next whole lines of the file; what they hold to send."""
        out = []
        for raw in data.split(b"\n")[:-1]:
            out += self._line(raw, raw + b"\n")
        return out

    def read_all(self, data: bytes) -> "list[Exploration]":
        """Read a finished file. Every line goes with the fingerprint of the
        whole file, as from the page."""
        rows = data.split(b"\n")
        out = []
        for raw in rows[:-1]:
            out += self._line(raw, raw + b"\n")
        if rows[-1]:
            out += self._line(rows[-1], rows[-1])
        for one in out:
            one.manifest = self.manifest()
        return out

    def manifest(self) -> dict:
        """The file as far as it has been read. Never called complete: the
        plugin leaves out kinds of line that the upload sends."""
        return {"name": self.name, "content_sha256": self.hash.hexdigest(), "size_bytes": self.size,
                "line_count": self.lines, "event_count": self.count, "complete": False}

    def _line(self, raw: bytes, whole: bytes) -> "list[Exploration]":
        start = self.size
        self.hash.update(whole)
        self.size += len(whole)
        self.lines += 1
        text = raw.decode("utf-8", errors="replace").strip(JS_SPACE)
        try:
            entry = json.loads(text)
        except ValueError:
            return []
        if not isinstance(entry, dict):
            return []
        self.beta = self.beta or from_a_beta(entry)
        try:
            event = self._event(entry, text, start)
        except Exception as failure:  # noqa: BLE001 - one line, whatever it is: the rest of the file is still read
            not_read(entry, failure)
            event = None
        # After, as the page does: a line is dressed with what came before it.
        self.version = _words(entry.get("gameversion")) or self.version
        self.build = _words(entry.get("build")) or _words(entry.get("gamebuild")) or self.build
        if event is None:
            return []
        self.count += 1
        return [Exploration(self, event, self.manifest())]

    def _event(self, entry: dict, text: str, start: int) -> Optional[dict]:
        kind = entry.get("event")
        if kind in ("Commander", "LoadGame"):
            fid = entry.get("FID")
            other = self.fid not in (None, fid) and not (self.assumed and self.count == 0)
            if not isinstance(fid, str) or not FID.fullmatch(fid) or other:
                self.unclear = True
            else:
                self.fid, self.assumed = fid, False
            return None
        self.over = kind == "Shutdown"
        fields = EXPLORED.get(kind) if isinstance(kind, str) else None
        at = entry.get("timestamp")
        if (fields is None or self.fid is None or self.unclear or self.beta
                or not isinstance(at, str) or not JOURNAL_TIME.fullmatch(at)):
            return None
        if kind == STATISTICS:
            payload = counts_of(entry)
            if payload is None:
                return None
        else:
            payload = {name: as_the_page_writes(entry[name], name) for name in fields if entry.get(name) is not None}
        if kind in WITH_GAME_VERSION:
            if self.version:
                payload["GameVersion"] = self.version
            if self.build:
                payload["GameBuild"] = self.build
        return {"event_type": kind, "event_timestamp": at,
                "source_record_hash": hashlib.sha256(text.encode("utf-8")).hexdigest(),
                "source_file": self.name, "source_offset": start, "payload": payload}


class Exploration:
    """One line waiting to be sent, and its file as it stood with that line."""

    def __init__(self, file: ExplorationFile, event: dict, manifest: dict):
        self.file = file
        self.event = event
        self.manifest = manifest
        # Its place in the file, and up to where the file is there once this line is.
        self.start = int(event["source_offset"])
        self.end = int(manifest["size_bytes"])


# -- the goods on your fleet carrier -----------------------------------------------------


def _whole_tonnes(value: Any) -> Optional[int]:
    """A quantity as a whole number of tonnes, or None when it is not one.
    Frontier writes a number; a number in text is taken too."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value if value >= 0 else None
    if isinstance(value, float) and value.is_integer() and value >= 0:
        return int(value)
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return None


def fleet_carrier_event(data: Any, moment: str) -> Optional[dict]:
    """The ``CapiFleetCarrier`` line for what Frontier lists on a carrier, or
    None when the list is not one (no call sign or no list of goods).

    ``data`` is EDMC's copy of the ``/fleetcarrier`` answer: the call sign is in
    ``name``, and ``cargo`` is a list of stacks, each with the good's name
    (``commodity``) and ``qty``. Stacks of one good are added together here, so
    a long-lived carrier's many small stacks stay one line each. ``moment`` is
    Frontier's own time for the list when it gives one, else now."""
    try:
        name = data["name"]
        callsign = name["callsign"]
        stacks = data["cargo"]
    except (KeyError, TypeError):
        return None
    if not isinstance(callsign, str) or not isinstance(stacks, list):
        return None
    totals: dict = {}
    for stack in stacks:
        if not isinstance(stack, dict):
            continue
        good, count = stack.get("commodity"), _whole_tonnes(stack.get("qty"))
        if not isinstance(good, str) or not good.strip() or count is None:
            continue
        totals[good.strip()] = totals.get(good.strip(), 0) + count
    return {"timestamp": moment, "event": CAPI_CARRIER, "Callsign": callsign,
            "Cargo": [{"Name": good, "Count": count} for good, count in sorted(totals.items())]}


def _utc_now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _capi_time(data: Any) -> str:
    """Frontier's time for the list when it is a time EDMC can pass on as one
    (the site wants a UTC time ending in Z), else now."""
    stamp = None
    try:
        stamp = data["timestamp"]
    except (KeyError, TypeError):
        pass
    if isinstance(stamp, str) and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z", stamp):
        return stamp
    return _utc_now()
