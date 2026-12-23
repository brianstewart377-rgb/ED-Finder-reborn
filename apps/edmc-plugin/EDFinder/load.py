"""ED-Finder's plugin for EDMC (Elite Dangerous Market Connector).

It sends the journal events ED-Finder's Haul page uses to the member's
ED-Finder account, and shows the construction site you are docked at in
EDMC's main window: how far along it is, what it still needs, as the game
itself writes it, and how many trips that is in the ship you are flying.
It also says, of each planet you scan that has an atmosphere and can be landed
on, whether anyone has walked there, from the game's own line for the scan.
The main window also has "Send past journals", which sends what is already
on this PC, the newest first, and says when it is done; and "Open Haul page".

Set up: make a key on ED-Finder's Account page, open EDMC's settings, the
"ED-Finder" tab, and paste the key there. "Test connection" says whether it
works.

The plugin reads the game's journal folder itself and follows every journal
file the game is writing. EDMC follows only the game started last, so with
two games running at once on one PC (two commanders hauling together) EDMC
alone would see only one of them; this way both are sent, each with its own
commander. EDMC's own journal feed is used only for the window.

What is sent, and nothing else: the journal events listed in ``KINDS``, each cut
down to the fields named for it in ``SLIM`` (so never your credits, or your
carrier's bank balance), and, when EDMC's "Enable Fleetcarrier CAPI Queries"
option is on, the goods Frontier lists on your fleet carrier (one
``CapiFleetCarrier`` line each time EDMC fetches them), with
your commander's Frontier ID so the site can check the commander is linked to
your account, and the last station you docked at, so a construction site can
be named. Nothing is sent from the game's beta.

And only if you tick "Tell ED-Finder which system I'm in" in the settings (it
is not ticked to start with): the system and the time after each jump, after a
fleet carrier's jump with you aboard, and at the start of a session. The site
keeps the latest for each commander and nothing older, for you alone; untick
the box and it is told to forget them.

And only if you tick "Tell ED-Finder where my fleet carrier is" in the settings
(it is not ticked to start with): the lines listed in ``CARRIER_WHERE``, cut down
to the carrier's number, the system and the times. They say which system your
carrier is in, when the game starts and when the carrier arrives, and which jump
you have asked for or called off. The site keeps the latest for each carrier, for
you alone.

And only if you tick "Send my exploration to ED-Finder" in the settings (it is
not ticked to start with): the lines listed in ``EXPLORED``, which are your
jumps, scans, mapping, samples, sales of scans and samples, and deaths. Of each
line the fields named there are sent, with the time, the name of the journal
file, the line's place in it and fingerprints of both. The site keeps them with
the journals you upload, for you alone. The Account page's upload makes the same
fingerprint of a line, so a line that comes both ways counts once. If you ticked
the box in version 0.6.0, whose words left deaths out, no death is sent until you
press OK beside the line about it in EDMC's window.

And only if you tick "Show my next exobiology target" as well (it is not ticked
to start with): the system you are in, how far your ship jumps, how far away to
look and the systems you have been to or skipped, when a new target is needed
and at most once a minute. The site answers with the best few and keeps nothing
of it. While a trip you sent has stops left none is shown or asked for: the trip
says where to go next. When you press Skip: that system and the numbers of its
planets, which the site keeps as it does Skip on its Exobiology page, for you
alone.

And only while its window is open, or its lines are drawn over the game:
tracker.py, a small window to have beside the game with what your builds still
need, and over_game.py, a few lines of it for those who have an overlay plugin.
It asks the site for the builds you chose there, with your commander's Frontier
ID, when something has changed, and once a minute while they are the ones you
ticked on the Haul page; what is in your ship stays on this PC.

And once a minute while the game runs, every five minutes otherwise: whether you
have sent stops from the Haul page or a trip from the Map page (route.py). It is
asked with your key and the Frontier ID of the commander who is flying, since each
has stops of their own, and nothing else. When you leave a stop, or press Next or Back, the site is told
which stop is next, so that the page shows the same; not what you bought there.

The reading and the sending happen on background threads, as EDMC's rules
for plugins require; the window is only ever changed from EDMC's main thread.

ED-Finder's own code ("Haul — design", step 3). The way of sending (one
thread, a queue, batches, a key) follows the pattern of techno314/carrier-ops;
no code was copied. MIT licence: see LICENSE.
"""
from __future__ import annotations

import hashlib
import json
import logging
import math
import os
import queue
import re
import sys
import threading
import time
from collections import deque
from itertools import islice
from pathlib import Path
from typing import Any, Callable, Optional

VERSION = "0.12.0"
PLUGIN_NAME = "ED-Finder"
DEFAULT_SITE = "https://ed-finder.app"
ADDRESS = "/api/v1/plugin/events"
PLACE_ADDRESS = "/api/v1/plugin/position"
FORGET_ADDRESS = PLACE_ADDRESS + "/forget"
JOURNAL_ADDRESS = "/api/v1/plugin/journal"
TARGETS_ADDRESS = "/api/v1/plugin/targets"
SKIP_ADDRESS = "/api/v1/plugin/targets/skip"
KEY_SETTING = "edfinder_plugin_key"
SITE_SETTING = "edfinder_plugin_site"
# Whether the member has ticked "Tell ED-Finder which system I'm in": YES, or
# anything else (nothing, to start with) for no.
PLACE_SETTING = "edfinder_plugin_tell_system"
# Whether the site may still hold a system this plugin sent: YES from the
# moment the box is ticked until the site has said that it has forgotten.
PLACE_HELD_SETTING = "edfinder_plugin_system_held"
# Whether the member has ticked "Tell ED-Finder where my fleet carrier is": YES,
# or anything else (nothing, to start with) for no.
CARRIER_SETTING = "edfinder_plugin_tell_carrier"
# Whether the member has ticked "Send my exploration to ED-Finder": YES, or
# anything else (nothing, to start with) for no.
EXPLORE_SETTING = "edfinder_plugin_send_exploration"
# Whether the member knows that the same box sends their deaths: YES once they
# have ticked it beside words that say so, or pressed OK on the line about it.
DEATHS_SETTING = "edfinder_plugin_send_deaths"
# Whether the member has ticked "Show my next exobiology target": YES, or
# anything else (nothing, to start with) for no. Then how far they jump and how
# far away to look, as they typed them; nothing for the plugin's own choice.
TARGET_SETTING = "edfinder_plugin_next_target"
RANGE_SETTING = "edfinder_plugin_jump_range"
DISTANCE_SETTING = "edfinder_plugin_target_distance"
YES = "yes"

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
# (apps/api/src/edfinder_api/journal/event_contract.py), but for DEATHS; a test
# checks it. The reader's number goes up with every field or kind added.
EXPLORATION_READER = "edmc-plugin-exploration-v5"
EXPLORED = {
    "FSDJump": ("StarSystem", "SystemAddress", "StarPos", "StarClass", "JumpDist", "FuelUsed", "FuelLevel"),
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
    "SellOrganicData": ("MarketID", "BioData"),
    "SellExplorationData": ("Systems", "Discovered", "BaseValue", "Bonus", "TotalEarnings"),
    "MultiSellExplorationData": ("Discovered", "BaseValue", "Bonus", "TotalEarnings"),
    # That it happened, and whether the ship was kept. Who did it, which can be
    # another player's name, and what coming back cost stay on this PC.
    "Died": (),
    "Resurrect": ("Option",),
}
DEATHS = frozenset({"Died", "Resurrect"})
# These carry the game's version too, from the lines that start a session.
WITH_GAME_VERSION = frozenset({"FSSDiscoveryScan", "FSSAllBodiesFound", "FSSBodySignals", "Scan",
                               "SAAScanComplete", "SAASignalsFound", "ScanOrganic", "SellOrganicData"})
# Exploration goes in batches, not line by line: at most this often while you
# play, sooner when this many lines are waiting, and at once when the game closes.
EXPLORE_EVERY_SECONDS = 120.0
EXPLORE_MANY = 200
# The time between two batches when there are more waiting (past journals).
EXPLORE_PAUSE_SECONDS = 2.0
EXPLORE_FILES_MAX = 50
BATCH_MAX = 500
# The web server in front of ED-Finder takes at most 1 MB a request, and 500
# construction-site lists come to about 1.4 MB, so a batch is also cut at
# this many bytes of events.
BATCH_BYTES = 400_000
SEND_EVERY_SECONDS = 5.0
# How often the journal folder is looked at for new lines.
FOLLOW_EVERY_SECONDS = 2.0
# Journal files written to this recently when the plugin starts are read from
# their start (a game started before EDMC); older ones are left to "Send past
# journals". A file not written to for this long is looked at only every
# FOLLOW_IDLE_EVERY_SECONDS: a game left open overnight, or a PC that slept,
# writes to the same file when it wakes, and that must still be read.
FOLLOW_RECENT_SECONDS = 2 * 60 * 60
FOLLOW_IDLE_EVERY_SECONDS = 60.0
QUEUE_MAX = 20_000
# The past-journals thread waits while this many events are queued, so that the
# oldest are not pushed out of the queue before they are sent.
PAST_JOURNALS_ROOM = QUEUE_MAX // 2
# Past journals go newest first, so that the last days are there soon. So many
# files at a time, each lot in its own order: the lines of many go in one batch.
PAST_FILES_TOGETHER = 20
# The site puts these on top of what it has, so one that comes after a newer one
# would be lost. They go last, the oldest first, with the lines that say where the
# ship was.
IN_ORDER = frozenset({"CargoTransfer", "ColonisationSystemClaimRelease"})
SENT_IN_ORDER = IN_ORDER | {"Docked", "Location", "LoadGame"}
RETRY_SECONDS = (5, 15, 60, 300)
# The statuses after which a batch is kept and sent again: the site or the
# connection to it is not ready (a Cloudflare tunnel with the Pi down answers
# 530, a busy server 429 or 503), never a refusal of the batch itself.
RETRY_STATUSES = frozenset({408, 425, 429})
# When the site says how long to wait before trying again (a Retry-After
# header, in seconds), it is waited at least that long, but never longer than
# this: a mistaken or hostile figure must not stop the sending for a day.
RETRY_AFTER_MAX_SECONDS = 15 * 60
# An ED-Finder from before the plugin could say which system you are in has no
# such address: it is asked again after this long.
NO_SUCH_ADDRESS_SECONDS = 60 * 60
# What the window says while events wait and none can be sent.
NO_KEY = "Not sending: paste your key in Settings and press OK"
NOT_HTTPS = ("Not sending: ED-Finder's address must start with https://. "
             "Check it in Settings and press OK")
KEY_REFUSED = "Not sending: ED-Finder did not accept the key. Check it in Settings and press OK"
FID = re.compile(r"F[1-9][0-9]{0,19}\Z")
JOURNAL_TIME = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ")
JOURNAL_FILE = re.compile(r"Journal\.[0-9T.\-]+\.log\Z")

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)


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


# -- what is shown about the planets scanned -------------------------------------------

BIOLOGICAL = "$SAA_SignalType_Biological;"
# The game counts a body's signals when the system is scanned, and again when
# its surface is mapped.
COUNTED = ("FSSBodySignals", "SAASignalsFound")
ARRIVED = ("FSDJump", "CarrierJump", "Location")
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


def _words(value: Any) -> Optional[str]:
    return value.strip(JS_SPACE) or None if isinstance(value, str) else None


class ExplorationFile:
    """One journal file read for exploration: whose it is, and its fingerprint
    so far. It is always read from its start and in order, or the fingerprint
    would not be the file's. Reading sends nothing."""

    def __init__(self, name: str):
        self.name = name
        self.fid: Optional[str] = None
        # A file that names two commanders, or one that cannot be read: the
        # upload leaves such a file out, and so does the plugin from there on.
        self.unclear = False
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
        event = self._event(entry, text, start)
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
            if not isinstance(fid, str) or not FID.fullmatch(fid) or self.fid not in (None, fid):
                self.unclear = True
            else:
                self.fid = fid
            return None
        self.over = kind == "Shutdown"
        fields = EXPLORED.get(kind) if isinstance(kind, str) else None
        at = entry.get("timestamp")
        if (fields is None or self.fid is None or self.unclear
                or not isinstance(at, str) or not JOURNAL_TIME.fullmatch(at)):
            return None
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


class ExplorationBatch:
    """The first lines waiting: one commander's, from at most
    ``EXPLORE_FILES_MAX`` files, ``BATCH_MAX`` lines and about ``BATCH_BYTES``."""

    def __init__(self, waiting: "list[Exploration]"):
        self.fid = str(waiting[0].file.fid)
        self.events: list[dict] = []
        # The last line of each file, whose fingerprint covers those before it.
        self.files: dict[str, Exploration] = {}
        size = 0
        for one in waiting[:BATCH_MAX]:
            weight = len(json.dumps(one.event, separators=(",", ":"))) + 1
            known = self.files.get(one.file.name)
            if (one.file.fid != self.fid or (self.events and size + weight > BATCH_BYTES)
                    or (known is None and len(self.files) >= EXPLORE_FILES_MAX)
                    # A file read again from its start is not the same reading.
                    or (known is not None and known.file is not one.file)):
                break
            self.files[one.file.name] = one
            self.events.append(one.event)
            size += weight

    def body(self) -> dict:
        files = []
        for one in self.files.values():
            manifest = dict(one.manifest)
            if one.file.told and one.file.told != manifest["content_sha256"]:
                manifest["grew_from"] = one.file.told
            files.append(manifest)
        return {"fid": self.fid, "plugin_version": VERSION, "reader": EXPLORATION_READER,
                "files": files, "events": self.events}

    def taken(self) -> None:
        for one in self.files.values():
            one.file.told = one.manifest["content_sha256"]


class ExploreChoice:
    """The member's choice to send their exploration, as EDMC keeps it on this
    PC, for every commander played on it. Off until the box is ticked.

    The box covers deaths since version 0.7.0. A member who ticked it before
    that agreed to words that left them out, so theirs are kept back, and the
    window says so, until they press OK there."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config

    def on(self) -> bool:
        return self.config().get_str(EXPLORE_SETTING) == YES

    def deaths(self) -> bool:
        return self.on() and self.config().get_str(DEATHS_SETTING) == YES

    def choose(self, on: bool) -> None:
        """Keep the choice. Called when the settings are saved. A box that was
        ticked already says nothing new about deaths: OK may have been pressed
        for something else in the settings."""
        config = self.config()
        if not on:
            config.set(DEATHS_SETTING, "")
        elif not self.on():
            config.set(DEATHS_SETTING, YES)
        config.set(EXPLORE_SETTING, YES if on else "")

    def must_say(self) -> bool:
        """Whether the member is still to be told that the box covers deaths."""
        return self.on() and not self.deaths()

    def agree(self) -> None:
        if self.on():
            self.config().set(DEATHS_SETTING, YES)


# -- sending ------------------------------------------------------------------------


class Batch:
    """Up to ``BATCH_MAX`` events of one commander, with the last station they
    docked at before the first of them."""

    def __init__(self, fid: str, docked: Optional[dict]):
        self.fid = fid
        self.docked = docked
        self.events: list[dict] = []
        self.last = 0
        # Whether ``docked`` is that of a journal line. Frontier's list of the
        # carrier's goods is not one: it is made by EDMC's hook, which cannot say
        # where the ship is docked.
        self.placed = False
        # The time of its last journal line.
        self.until = ""

    def body(self) -> dict:
        body = {"fid": self.fid, "plugin_version": VERSION, "events": self.events}
        if self.docked is not None:
            body["docked"] = self.docked
        return body


def batches(items: list[tuple[int, str, dict, Optional[dict]]]) -> list[Batch]:
    """Group queued (number, fid, event, docked-before) items into batches, in
    order, one commander, at most ``BATCH_MAX`` events and about
    ``BATCH_BYTES`` bytes of events each. The site takes a batch by its lines'
    times, so where they go back in time (past journals) another one starts:
    ``docked`` is true only of what comes after it."""
    out: list[Batch] = []
    size = 0
    for number, fid, event, docked in items:
        weight = len(json.dumps(event, separators=(",", ":"))) + 1
        from_journal = event.get("event") != CAPI_CARRIER
        at = str(event.get("timestamp") or "")
        if (not out or out[-1].fid != fid or len(out[-1].events) >= BATCH_MAX
                or (out[-1].events and (size + weight > BATCH_BYTES or (from_journal and at < out[-1].until)))):
            out.append(Batch(fid, docked))
            out[-1].placed = from_journal
            size = 0
        elif from_journal and not out[-1].placed:
            # The batch began with the carrier's list; where the ship was docked
            # before its first journal line is what the site needs.
            out[-1].docked = docked
            out[-1].placed = True
        out[-1].events.append(event)
        out[-1].last = number
        if from_journal:
            out[-1].until = at
        size += weight
    return out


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


def a_number(value: Any) -> Optional[float]:
    """A JSON number, or None for anything else."""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return None
    return float(value)


def three_numbers(value: Any) -> "Optional[tuple[float, ...]]":
    found = [a_number(one) for one in value] if isinstance(value, list) and len(value) == 3 else [None]
    return None if None in found else tuple(one for one in found if one is not None)


class PlaceChoice:
    """The member's choice to tell ED-Finder which system they are in, as EDMC
    keeps it on this PC. It is one choice for every commander played on the PC.
    Off until the box is ticked."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config

    def on(self) -> bool:
        return self.config().get_str(PLACE_SETTING) == YES

    def choose(self, on: bool) -> None:
        """Keep the choice. Called when the settings are saved."""
        config = self.config()
        if on or self.on():
            config.set(PLACE_HELD_SETTING, YES)
        config.set(PLACE_SETTING, YES if on else "")

    def must_forget(self) -> bool:
        """Whether the site is still to be told to forget."""
        config = self.config()
        return config.get_str(PLACE_SETTING) != YES and config.get_str(PLACE_HELD_SETTING) == YES

    def forgotten(self) -> None:
        """The site has forgotten. Asked again first: the box may have been
        ticked while the site was answering."""
        if not self.on():
            self.config().set(PLACE_HELD_SETTING, "")


def about_my_carrier(entry: dict) -> bool:
    """A line that says where the member's own fleet carrier is or is to go. The
    game writes the same lines for a squadron's carrier, which is not theirs."""
    return entry.get("event") in CARRIER_WHERE and entry.get("CarrierType", "FleetCarrier") == "FleetCarrier"


class CarrierChoice:
    """The member's choice to tell ED-Finder where their fleet carrier is, as
    EDMC keeps it on this PC, for every commander played on it. Off until the
    box is ticked."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config

    def on(self) -> bool:
        return self.config().get_str(CARRIER_SETTING) == YES

    def choose(self, on: bool) -> None:
        self.config().set(CARRIER_SETTING, YES if on else "")


NOT_LINKED = "one commander is not linked to your ED-Finder account"


class Sender:
    """Sends queued events to ED-Finder on its own thread.

    ``post(url, body, key)`` returns the HTTP status (and raises on a network
    failure); for a 200 it may return ``(200, receipt)`` instead, the receipt
    being the site's JSON answer, which says how many events it refused.
    ``tell(text)`` reports a status line to the window. Both are given in, so
    the sending can be tested without EDMC or the network.

    It also says which system each commander is in, on the same thread with the
    same key, but only while ``choice`` says so; with no ``choice`` it never
    does. Only the newest system of each commander waits to be sent, since the
    site keeps no other, so these never fill the queue or hold up its events.

    Exploration goes the same way, only while ``explore`` says so; with no
    ``explore`` it never does. It has a queue of its own, one batch a round,
    so that a member's whole past never holds up Haul's events.

    Where the member's carrier is goes with Haul's events, but only while
    ``carrier`` says so; with no ``carrier`` it never does.
    """

    def __init__(self, post: Callable[[str, dict, str], Any], settings: Callable[[], tuple[str, str]],
                 tell: Callable[[str], None], choice: Optional[PlaceChoice] = None,
                 clock: Callable[[], float] = time.monotonic, explore: Optional[ExploreChoice] = None,
                 carrier: Optional[CarrierChoice] = None):
        self.carrier = carrier
        self.post = post
        self.settings = settings
        self.tell = tell
        self.choice = choice
        self.clock = clock
        # Where each commander is, by Frontier ID, and the line's time that the
        # site has been told (or would not take).
        self.places: dict[str, Place] = {}
        self.places_told: dict[str, str] = {}
        self.place_failures = 0
        self.place_not_before = 0.0
        self.place_problem: Optional[str] = None
        self.explore = explore
        # What shows the next exobiology target, told each new line of the game.
        self.target: "Optional[NextTarget]" = None
        self.explored: "deque[Exploration]" = deque()
        # A batch on its way: sent again as it was until the site has answered.
        self.explore_batch: Optional[ExplorationBatch] = None
        self.explore_sent = 0
        self.explore_last: Optional[float] = None
        # Send what is waiting now: the game has closed, or it is of the past.
        self.explore_hurry = False
        self.explore_failures = 0
        self.explore_not_before = 0.0
        self.explore_problem: Optional[str] = None
        # How long the next round is waited for, unless something wakes it.
        self.pause = SEND_EVERY_SECONDS
        # An ED-Finder that has no address for exploration yet.
        self.explore_no_address = False
        self.items: deque = deque()
        self.numbered = 0
        self.lock = threading.Lock()
        self.wake = threading.Event()
        self.stopping = threading.Event()
        self.key_refused = False
        self.dropped = 0
        self.sent = 0
        self.refused = 0
        self.failures = 0
        # "Send past journals": whether they are being read, the last of what was
        # queued once they are, how many lines were new to the site, and what
        # it would not take.
        self.reading_past = False
        self.past_last: "Optional[tuple[int, Optional[Exploration]]]" = None
        self.past_new = 0
        self.past_refusal = ""
        # Why nothing is being sent, as last said in the window.
        self.held: Optional[str] = None
        self.thread: Optional[threading.Thread] = None

    # Called from EDMC's main thread, or from the past-journals thread.
    def add(self, fid: str, event: dict, docked: Optional[dict]) -> None:
        with self.lock:
            if len(self.items) >= QUEUE_MAX:
                self.items.popleft()
                self.dropped += 1
                if self.dropped == 1 or self.dropped % 1000 == 0:
                    logger.warning("ED-Finder: %d events have been dropped, the oldest first, because "
                                   "too many were waiting to be sent", self.dropped)
            self.numbered += 1
            self.items.append((self.numbered, fid, event, docked))
            # Something else may have been said since: say it again.
            self.held = None

    def settings_changed(self) -> None:
        self.key_refused = False
        self.place_not_before = 0.0
        self.place_problem = None
        # A commander or key that was refused may be right now.
        self.places_told = {}
        self.explore_not_before = 0.0
        self.explore_problem = None
        self.explore_no_address = False
        self.exploring()
        self.telling_carrier()
        self.wake.set()

    def telling_carrier(self) -> bool:
        """Whether the member has chosen to tell where their carrier is. When
        not, what was waiting to say so is thrown away."""
        if self.carrier is not None and self.carrier.on():
            return True
        with self.lock:
            if any(item[2].get("event") in CARRIER_WHERE for item in self.items):
                self.items = deque(item for item in self.items if item[2].get("event") not in CARRIER_WHERE)
        return False

    def exploring(self) -> bool:
        """Whether the member has chosen to send their exploration. When not,
        what was waiting is thrown away: it must not go if the box is ticked
        again later."""
        if self.explore is not None and self.explore.on():
            return True
        with self.lock:
            self.explored.clear()
            self.explore_batch = None
            self.explore_hurry = False
        return False

    # Called from the journals' thread, or from the past-journals thread.
    def add_exploration(self, lines: "list[Exploration]", hurry: bool = False) -> None:
        if not self.exploring():
            return
        if self.explore is None or not self.explore.deaths():
            lines = [one for one in lines if one.event["event_type"] not in DEATHS]
        with self.lock:
            self.explored.extend(lines)
            while len(self.explored) > QUEUE_MAX:
                self.explored.popleft()
            if hurry and self.explored:
                self.explore_hurry = True
        if hurry:
            self.wake.set()

    # Called from the journals' thread.
    def arrived(self, fid: str, place: Place) -> None:
        """A commander is in a system. Kept on this PC; whether it is sent is
        the member's choice, asked when it would be."""
        known = self.places.get(fid)
        if known is None or known.at <= place.at:
            self.places[fid] = place
            self.wake.set()

    def wait_for_room(self, room: int) -> None:
        """Wait until at most ``room`` events are queued. For the thread that
        queues past journals, so that it does not push the oldest events out of
        a full queue before they are sent."""
        while len(self.items) > room and not self.stopping.wait(1.0):
            pass

    def past_begins(self) -> None:
        self.reading_past, self.past_last = True, None
        self.past_new, self.past_refusal = 0, ""

    def past_is_read(self) -> None:
        """All of the past is queued. What is queued after this is new."""
        with self.lock:
            self.past_last = (self.numbered, self.explored[-1] if self.explored else None)
        self.reading_past = False
        self.wake.set()

    def past_is_sent(self) -> None:
        """Say so, once the last line of the past is on its way no more."""
        with self.lock:
            if self.past_last is None:
                return
            number, line = self.past_last
            if (self.items and self.items[0][0] <= number) or any(one is line for one in self.explored):
                return
            self.past_last = None
        text = "Done: %s new line%s sent" % ("{:,}".format(self.past_new), "" if self.past_new == 1 else "s")
        if self.past_new == 0:
            text = "Done: ED-Finder has all of it already"
        if self.past_refusal:
            text += " · " + self.past_refusal
        self.tell(self.with_refused(text))

    def answered(self, batch: Any, receipt: Any, refused: int) -> int:
        """How many of the batch's lines were sent, for the window. How many of
        those were new to the site is added up too."""
        kept = receipt.get("kept") if isinstance(receipt, dict) else None
        sent = len(batch.events) - refused
        self.past_new += kept if isinstance(kept, int) and not isinstance(kept, bool) else sent
        return sent

    def start(self) -> None:
        self.thread = threading.Thread(target=self.run, name="ED-Finder sender", daemon=True)
        self.thread.start()

    def stop(self) -> None:
        self.stopping.set()
        self.wake.set()

    def run(self) -> None:
        while not self.stopping.is_set():
            self.wake.wait(self.pause)
            self.wake.clear()
            if not self.stopping.is_set():
                self.one_round()

    def one_round(self) -> None:
        """One round of sending. Whatever goes wrong in it is said and
        written to EDMC's log, and the next round tries again: the sending
        must never stop without a word."""
        self.pause = SEND_EVERY_SECONDS
        try:
            self.send_waiting()
            self.past_is_sent()
            left = self.exploration_wait()
            if left is not None:
                self.pause = min(SEND_EVERY_SECONDS, max(left, EXPLORE_PAUSE_SECONDS))
        except Exception as failure:  # noqa: BLE001 - see the docstring
            logger.exception("ED-Finder: sending failed")
            self.failures += 1
            self.held = None
            self.tell("Not sending: an error (%s), see EDMC's log; will try again" % type(failure).__name__)
            self.wait_before_retry()

    def send_waiting(self) -> None:
        """Send everything queued, batch by batch. Keeps a batch that could not
        be sent for the next try; drops one the site refused as malformed."""
        key, site = self.settings()
        with self.lock:
            waiting = list(self.items)
        if not waiting and not self.places_waiting() and not self.exploration_due():
            return
        if not key or self.key_refused or not safe_address(site):
            # Kept until the key (or the address) is put right, and said, so
            # the window never looks as if all is well while nothing goes.
            reason = NO_KEY if not key else KEY_REFUSED if self.key_refused else NOT_HTTPS
            if reason != self.held:
                self.held = reason
                self.tell(reason)
            return
        self.held = None
        if self.send_events(waiting, key, site):
            self.send_places(key, site)
            self.send_exploration(key, site)

    def exploration_wait(self) -> Optional[float]:
        """The seconds until a batch of exploration is to go; None when there
        is none to send. However much waits, there is a pause between two."""
        if not self.explored or not self.exploring():
            return None
        at = self.explore_not_before
        if self.explore_last is not None:
            soon = self.explore_hurry or self.explore_batch is not None or len(self.explored) >= EXPLORE_MANY
            at = max(at, self.explore_last + (EXPLORE_PAUSE_SECONDS if soon else EXPLORE_EVERY_SECONDS))
        return max(0.0, at - self.clock())

    def exploration_due(self) -> bool:
        return self.exploration_wait() == 0

    def send_exploration(self, key: str, site: str) -> None:
        """Send one batch of exploration, if one is due."""
        if self.key_refused or self.stopping.is_set() or not self.exploration_due():
            return
        with self.lock:
            if self.explore_batch is None and self.explored:
                self.explore_batch = ExplorationBatch(list(islice(self.explored, BATCH_MAX)))
            batch = self.explore_batch
        if batch is None:
            return
        try:
            answer = self.post(site.rstrip("/") + JOURNAL_ADDRESS, batch.body(), key)
        except Exception as failure:  # noqa: BLE001 - any network failure means "try later"
            logger.info("ED-Finder: sending exploration failed: %s", failure)
            self.exploration_later("ED-Finder can't be reached; will try again")
            return
        status, receipt = answer if isinstance(answer, tuple) else (answer, None)
        if status == 401:
            self.key_refused = True
            self.tell("ED-Finder did not accept the key: check it in Settings")
            return
        if status in (404, 405):
            self.explore_no_address = True
            self.exploration_later("This ED-Finder cannot take your exploration yet", NO_SUCH_ADDRESS_SECONDS)
            return
        if status in RETRY_STATUSES or status >= 500:
            self.exploration_later("ED-Finder cannot take your exploration now; will try again",
                                   min(receipt, RETRY_AFTER_MAX_SECONDS) if isinstance(receipt, int) else 0)
            return
        self.explore_failures = 0
        self.explore_problem = None
        self.explore_no_address = False
        self.explore_last = self.clock()
        with self.lock:
            # Unless they were thrown away meanwhile, or pushed out by newer ones.
            gone = {id(event) for event in batch.events}
            while self.explored and id(self.explored[0].event) in gone:
                self.explored.popleft()
            self.explore_batch = None
            if not self.explored:
                self.explore_hurry = False
        if status == 200:
            batch.taken()
            refused = self.refused_in(batch, receipt)
            self.explore_sent += self.answered(batch, receipt, refused)
            self.refused += refused
            self.tell(self.with_refused("Sent %s line%s of exploration · %s" % (
                "{:,}".format(self.explore_sent), "" if self.explore_sent == 1 else "s", time.strftime("%H:%M"))))
        elif status == 403:
            self.not_taken("This commander is not linked to your ED-Finder account", NOT_LINKED)
        else:
            self.not_taken("ED-Finder refused some of your exploration (%d)" % status)

    def exploration_later(self, problem: str, at_least: int = 0) -> None:
        self.explore_failures += 1
        delay = RETRY_SECONDS[min(self.explore_failures, len(RETRY_SECONDS)) - 1]
        self.explore_not_before = self.clock() + max(delay, at_least)
        # Said once, so that it does not hide what else is said.
        if problem != self.explore_problem:
            self.explore_problem = problem
            self.tell(problem)

    def places_waiting(self) -> bool:
        """Whether there is anything to tell the site, or to have it forget."""
        if self.choice is None or self.clock() < self.place_not_before:
            return False
        if not self.choice.on():
            return self.choice.must_forget()
        return any(self.places_told.get(fid) != place.at for fid, place in list(self.places.items()))

    def send_places(self, key: str, site: str) -> None:
        """Tell the site which system each commander is in, if the member has
        chosen that; if they have stopped, have it forget."""
        if self.choice is None or self.clock() < self.place_not_before:
            return
        for fid, place in list(self.places.items()):
            # Asked again before each: unticking the box stops the very next one.
            if self.stopping.is_set() or not self.choice.on():
                break
            if self.places_told.get(fid) == place.at:
                continue
            status = self.post_place(site.rstrip("/") + PLACE_ADDRESS,
                                     {"fid": fid, "system": place.system, "at": place.at}, key)
            if status is None:
                return
            self.places_told[fid] = place.at
            if status == 200:
                self.tell(self.with_refused("Sent: you are in %s · %s" % (
                    place.name, time.strftime("%H:%M"))))
            elif status == 403:
                self.tell("This commander is not linked to your ED-Finder account")
            else:
                self.tell("ED-Finder refused the system you are in (%d)" % status)
        if not self.choice.must_forget():
            return
        status = self.post_place(site.rstrip("/") + FORGET_ADDRESS, {}, key)
        if status == 200:
            self.choice.forgotten()
            self.places_told = {}
            self.tell("ED-Finder has forgotten which system you are in")
        elif status is not None:
            self.place_later("ED-Finder would not forget which system you are in (%d); will try again" % status)

    def post_place(self, url: str, body: dict, key: str) -> Optional[int]:
        """The site's answer, or None when it could not be had now: then this
        is left alone for a while, and events go on being sent meanwhile."""
        try:
            answer = self.post(url, body, key)
        except Exception as failure:  # noqa: BLE001 - any network failure means "try later"
            logger.info("ED-Finder: sending which system you are in failed: %s", failure)
            self.place_later("ED-Finder can't be reached; will try again")
            return None
        status, asked = answer if isinstance(answer, tuple) else (answer, None)
        if status == 401:
            self.key_refused = True
            self.tell("ED-Finder did not accept the key: check it in Settings")
            return None
        if status in (404, 405):
            self.place_later("This ED-Finder cannot be told which system you are in yet", NO_SUCH_ADDRESS_SECONDS)
            return None
        if status in RETRY_STATUSES or status >= 500:
            self.place_later("ED-Finder cannot take which system you are in yet; will try again",
                             min(asked, RETRY_AFTER_MAX_SECONDS) if isinstance(asked, int) else 0)
            return None
        self.place_failures = 0
        self.place_problem = None
        return status

    def place_later(self, problem: str, at_least: int = 0) -> None:
        self.place_failures += 1
        delay = RETRY_SECONDS[min(self.place_failures, len(RETRY_SECONDS)) - 1]
        self.place_not_before = self.clock() + max(delay, at_least)
        # Said once, so that it does not hide what else is said.
        if problem != self.place_problem:
            self.place_problem = problem
            self.tell(problem)

    def with_refused(self, text: str) -> str:
        """With the running total of events the site refused, if any, added: the
        window keeps only the last line, and "send past journals" is many
        batches, so a note about one batch would be gone with the next."""
        return text + " · %d refused, see EDMC's log" % self.refused if self.refused else text

    def send_events(self, waiting: list, key: str, site: str) -> bool:
        """Send these events. False when the site could not take them now."""
        for batch in batches(waiting):
            try:
                answer = self.post(site.rstrip("/") + ADDRESS, batch.body(), key)
            except Exception as failure:  # noqa: BLE001 - any network failure means "try later"
                self.failures += 1
                self.tell("ED-Finder can't be reached; will try again")
                logger.info("ED-Finder: sending failed: %s", failure)
                self.wait_before_retry()
                return False
            status, receipt = answer if isinstance(answer, tuple) else (answer, None)
            if status in RETRY_STATUSES or status >= 500:
                self.failures += 1
                self.tell("ED-Finder is busy or not ready; will try again")
                # With such a status the second part is not a receipt but the
                # seconds the site asked to be left alone for, if it said.
                self.wait_before_retry(receipt if isinstance(receipt, int) else None)
                return False
            self.failures = 0
            if status == 401:
                # Kept: sent again once the key is put right.
                self.key_refused = True
                self.tell("ED-Finder did not accept the key: check it in Settings")
                return False
            self.forget(batch.last)
            if status == 200:
                refused = self.refused_in(batch, receipt)
                self.sent += self.answered(batch, receipt, refused)
                self.refused += refused
                self.tell(self.with_refused("Sent %s events · %s" % (
                    "{:,}".format(self.sent), time.strftime("%H:%M"))))
            elif status == 403:
                self.not_taken("This commander is not linked to your ED-Finder account", NOT_LINKED)
            elif status == 413:
                self.not_taken("ED-Finder found some events too big to take (413)")
            else:
                self.not_taken("ED-Finder refused some events (%d)" % status)
        return True

    def not_taken(self, text: str, at_the_end: str = "") -> None:
        """A batch that the site will not have: said now, and again when the
        past is sent, since the next batch's line takes this one's place."""
        self.past_refusal = at_the_end or text
        self.tell(text)

    def refused_in(self, batch: Any, receipt: Any) -> int:
        """How many of the batch's events the site refused, from its receipt
        (0 when the answer has no such count, as with an older site). The
        reasons it gave go to EDMC's log: a refused event is never sent again,
        so without this a PC whose clock is days fast, or an event the site
        cannot read, would lose events behind a window that says "Sent"."""
        if not isinstance(receipt, dict):
            return 0
        refused = receipt.get("refused")
        if not isinstance(refused, int) or isinstance(refused, bool) or refused <= 0:
            return 0
        refused = min(refused, len(batch.events))
        reasons = receipt.get("reasons")
        said = "; ".join(str(one)[:160] for one in reasons[:3]) if isinstance(reasons, list) else ""
        logger.warning("ED-Finder: the site refused %d of %d events: %s",
                       refused, len(batch.events), said or "no reason given")
        return refused

    def forget(self, last: int) -> None:
        """Take sent items off the queue: everything up to item ``last``."""
        with self.lock:
            while self.items and self.items[0][0] <= last:
                self.items.popleft()

    def wait_before_retry(self, asked: Optional[int] = None) -> None:
        """Wait before the next try: longer after each failure in a row, and
        at least as long as the site asked for (``asked``, in seconds), up to
        RETRY_AFTER_MAX_SECONDS."""
        delay = RETRY_SECONDS[min(self.failures, len(RETRY_SECONDS)) - 1]
        if asked is not None:
            delay = max(delay, min(asked, RETRY_AFTER_MAX_SECONDS))
        self.stopping.wait(delay)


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

    def entry(self, entry: dict, is_beta: bool = False) -> bool:
        """True when what is shown changed."""
        if is_beta or not isinstance(entry, dict):
            return False
        kind = entry.get("event")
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


def journal_files(folder: Path) -> list[Path]:
    """The game's journal files in a folder, oldest first (their names sort by time)."""
    if not folder.is_dir():
        return []
    return sorted(path for path in folder.iterdir() if JOURNAL_FILE.fullmatch(path.name))


class Reader:
    """Reads one journal file's lines in order, knowing whose file it is (its
    Commander or LoadGame line) and where that commander last docked, and
    queues the events ED-Finder takes. ``live`` for a file the game is
    writing: only there does a jump say where the commander is now. ``wants``
    leaves out kinds of lines."""

    def __init__(self, sender: Sender, live: bool = False, wants: Callable[[str], bool] = lambda kind: True):
        self.sender = sender
        self.wants = wants
        self.live = live
        self.fid: Optional[str] = None
        self.docked: Optional[dict] = None

    def line(self, text: str) -> bool:
        """One line of the file. True when an event was queued."""
        try:
            entry = json.loads(text)
        except ValueError:
            return False
        if not isinstance(entry, dict):
            return False
        kind = entry.get("event")
        if kind in ("Commander", "LoadGame") and isinstance(entry.get("FID"), str):
            self.fid = entry["FID"]
        queued = False
        wanted = kind in KINDS or (about_my_carrier(entry) and self.sender.telling_carrier())
        if wanted and self.wants(str(kind)) and self.fid and FID.fullmatch(self.fid):
            self.sender.add(self.fid, slim(entry), self.docked)
            queued = True
        if self.live and self.fid and FID.fullmatch(self.fid):
            place = place_of(entry)
            if place is not None:
                self.sender.arrived(self.fid, place)
            if self.sender.target is not None:
                self.sender.target.line(self.fid, entry, place)
        if kind == "Docked":
            self.docked = slim(entry)
        elif kind == "Location":
            # The first line of a session that starts at a station says so, in place of a Docked line.
            self.docked = slim(entry) if entry.get("Docked") is True else None
        elif kind == "Undocked":
            self.docked = None
        return queued


def newest_first(files: list[Path]) -> list[Path]:
    """The files in lots, the newest lot first, each lot in its own order."""
    lots = [files[max(0, end - PAST_FILES_TOGETHER):end] for end in range(len(files), 0, -PAST_FILES_TOGETHER)]
    return [path for lot in lots for path in lot]


def queue_past_journals(folder: Path, sender: Sender, tell: Callable[[str], None]) -> int:
    """Queue the events ED-Finder takes from every journal file in the folder,
    each with the commander and docking of its own file, and then the
    exploration in them. The newest go first. Returns how many events."""
    sender.past_begins()
    try:
        files = journal_files(folder)
        in_order: list[Path] = []
        count = _queue_files(newest_first(files), sender, tell, lambda kind: kind not in IN_ORDER, in_order)
        count += _queue_files(sorted(in_order), sender, None, lambda kind: kind in SENT_IN_ORDER)
        tell("Past journals queued: %s events from %d files" % ("{:,}".format(count), len(files)))
        sender.wake.set()
        queue_past_exploration(files, sender, tell)
        return count
    finally:
        sender.past_is_read()


def _queue_files(files: list[Path], sender: Sender, tell: Optional[Callable[[str], None]],
                 wants: Callable[[str], bool], in_order: Optional[list[Path]] = None) -> int:
    """Queue these files' events of the kinds that ``wants`` says. The files
    that hold any of IN_ORDER are added to ``in_order``."""
    count = 0
    for number, path in enumerate(files, start=1):
        sender.wait_for_room(PAST_JOURNALS_ROOM)
        reader = Reader(sender, wants=wants)
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError as failure:
            logger.info("ED-Finder: could not read %s: %s", path.name, failure)
            continue
        count += sum(1 for line in text.splitlines() if reader.line(line))
        if in_order is not None and any('"%s"' % kind in text for kind in IN_ORDER):
            in_order.append(path)
        if tell is not None and number % 20 == 0:
            tell("Reading past journals: %d of %d files" % (number, len(files)))
    return count


def queue_past_exploration(files: list[Path], sender: Sender, tell: Callable[[str], None]) -> int:
    """Queue the exploration in these journal files, if the member has chosen to
    send it, the newest first. After Haul's events, and stopped by nothing of
    theirs. Returns how many lines."""
    count = 0
    if not sender.exploring():
        return count
    for number, path in enumerate(reversed(files), start=1):
        while len(sender.explored) > PAST_JOURNALS_ROOM and sender.exploring():
            if sender.explore_no_address:
                # It may be hours before it can: nothing is left waiting for that.
                tell("This ED-Finder cannot take your exploration yet: press Send past journals again later")
                return count
            if sender.stopping.wait(1.0):
                return count
        if not sender.exploring():
            return count
        try:
            data = path.read_bytes()
        except OSError as failure:
            logger.info("ED-Finder: could not read %s: %s", path.name, failure)
            continue
        lines = ExplorationFile(path.name).read_all(data)
        sender.add_exploration(lines, hurry=True)
        count += len(lines)
        if number % 20 == 0:
            tell("Reading past exploration: %d of %d files" % (number, len(files)))
    tell("Past exploration queued: %s lines" % "{:,}".format(count))
    return count


class Followed:
    """How far one journal file has been read."""

    def __init__(self, sender: Sender, offset: int, changed_at: float, name: str):
        self.sender = sender
        self.reader = Reader(sender, live=True)
        self.exploration = ExplorationFile(name)
        self.offset = offset
        self.changed_at = changed_at
        # Not written to for a long while: looked at only now and then.
        self.done = False
        self.looked_at = 0.0
        # Whether the reader has read the file from its start, and so knows whose
        # it is and where he is docked.
        self.from_start = offset == 0


def measure(path: Path) -> tuple[int, float]:
    """How long a journal file is and when it was last written to, asked of
    the open file and not of its name. While the game holds a journal open,
    Windows can go on answering a question about the name with the length the
    file had some time ago, so new lines would be seen late or not at all;
    asked of the open file it answers with what is there now. (EDMC reads the
    journal through an open file too.) Raises OSError when the file cannot be
    measured either way."""
    try:
        with path.open("rb") as handle:
            found = os.fstat(handle.fileno())
    except OSError:
        found = path.stat()
    return found.st_size, found.st_mtime


def safe_address(site: str) -> bool:
    """Whether the key may be sent to this address. The key goes with every
    batch, so the address must be an https one: over plain http anybody on the
    way could read the key and send events as the member. A site on this same
    PC (localhost), as a developer runs one, is let through."""
    from urllib.parse import urlsplit

    try:
        parts = urlsplit(site.strip())
        host = (parts.hostname or "").lower()
    except ValueError:
        return False
    if not host:
        return False
    if parts.scheme.lower() == "https":
        return True
    local = host in ("localhost", "127.0.0.1", "::1") or host.endswith(".localhost")
    return parts.scheme.lower() == "http" and local


def asked_to_wait(value: Any) -> Optional[int]:
    """The seconds a Retry-After header asks for, when it is a whole number
    of seconds (its other form, a date, is not read); else None."""
    text = str(value).strip() if value is not None else ""
    if not text.isdigit() or len(text) > 9:
        return None
    return int(text)


class Follower:
    """Follows every journal file the game is writing, as the game writes it.

    Each look (``look``) reads the new whole lines of each file written to
    lately; a line the game has not finished writing waits for the next look.
    Files already there when the plugin starts are read from their start if
    written to in the last ``FOLLOW_RECENT_SECONDS``, else left alone until the
    game writes to them. A file not written to for that long is looked at only
    every ``FOLLOW_IDLE_EVERY_SECONDS``, and read again the moment it grows.
    A file's length is asked of the open file (``measure``)."""

    def __init__(self, folder: Callable[[], Optional[Path]], sender: Sender,
                 clock: Callable[[], float] = time.time):
        self.folder = folder
        self.sender = sender
        self.clock = clock
        self.started = clock()
        self.files: dict[str, Followed] = {}
        self.thread: Optional[threading.Thread] = None
        self.stopping = threading.Event()

    def look(self) -> int:
        """Read what is new; return how many events were queued."""
        now = self.clock()
        queued = 0
        folder = self.folder()
        if folder is None:
            return 0
        for path in journal_files(folder):
            followed = self.files.get(path.name)
            if followed is not None and followed.done and now - followed.looked_at < FOLLOW_IDLE_EVERY_SECONDS:
                continue
            try:
                size, changed_at = measure(path)
            except OSError:
                continue
            if followed is None:
                old = changed_at < self.started - FOLLOW_RECENT_SECONDS
                followed = Followed(self.sender, size if old else 0, changed_at, path.name)
                followed.done = old
                followed.looked_at = now
                self.files[path.name] = followed
                if old:
                    continue
            if followed.done:
                followed.looked_at = now
                if size <= followed.offset:
                    continue
                # The game has come back to a file it had left alone for hours (a game
                # left open overnight, a PC that slept). It is read again from here on.
                followed.done = False
                if not followed.from_start:
                    # This plugin never read the file from its start, so it does not know
                    # whose it is or where he is docked: read it all (the site takes each
                    # event once).
                    followed.offset = 0
                    followed.reader = Reader(self.sender, live=True)
                    followed.exploration = ExplorationFile(path.name)
                    followed.from_start = True
            if size < followed.offset:
                # The file is shorter than what was read: read it again.
                followed.offset = 0
                followed.reader = Reader(self.sender, live=True)
                followed.exploration = ExplorationFile(path.name)
                followed.from_start = True
            if size > followed.offset:
                # A file already read up to here has grown since the last look,
                # whatever time the file itself gives: Windows can be as late with
                # a file's time as with its length. (A file read from its start
                # may have been written long ago, so there the file's time stands.)
                grew = followed.offset > 0
                queued += self._read_new(path, followed)
                followed.changed_at = max(changed_at, now) if grew else changed_at
            elif now - followed.changed_at > FOLLOW_RECENT_SECONDS:
                followed.done = True
                followed.looked_at = now
        if queued:
            self.sender.wake.set()
        return queued

    @staticmethod
    def _read_new(path: Path, followed: Followed) -> int:
        try:
            with path.open("rb") as handle:
                handle.seek(followed.offset)
                data = handle.read()
        except OSError as failure:
            logger.info("ED-Finder: could not read %s: %s", path.name, failure)
            return 0
        end = data.rfind(b"\n")
        if end < 0:
            return 0
        followed.offset += end + 1
        # Read whatever the member has chosen, so that the file's fingerprint is
        # right if they choose it later; the sender takes it only if they have.
        explored = followed.exploration.read(data[:end + 1])
        if explored or followed.exploration.over:
            followed.sender.add_exploration(explored, hurry=followed.exploration.over)
        text = data[:end].decode("utf-8", errors="replace")
        return sum(1 for line in text.splitlines() if line.strip() and followed.reader.line(line))

    def start(self) -> None:
        self.thread = threading.Thread(target=self.run, name="ED-Finder journals", daemon=True)
        self.thread.start()

    def stop(self) -> None:
        self.stopping.set()

    def run(self) -> None:
        while not self.stopping.wait(FOLLOW_EVERY_SECONDS):
            try:
                self.look()
            except Exception as failure:  # noqa: BLE001 - keep following whatever one look meets
                logger.warning("ED-Finder: reading the journals failed: %s", failure)


# -- the next exobiology target, for members who choose it ------------------------------

# The jump ranges the site takes.
JUMP_RANGE_MIN, JUMP_RANGE_MAX = 5.0, 500.0
# Until the game has said what the ship can do, and the member has not either.
JUMP_RANGE_USUAL = 50.0
DISTANCE_USUAL, DISTANCE_MAX = 50, 100
# The site is asked at most this often, and after a failure less.
ASK_EVERY_SECONDS = 60
ASK_AGAIN_SECONDS = (60, 300, 900)
# How long to let the journals be read first: at the start of EDMC, or after a
# quick run of jumps, only the newest system matters.
SETTLE_SECONDS = 3.0
# A search can take longer than the time EDMC gives a request.
ANSWER_WITHIN_SECONDS = 30
# The systems been to or skipped that are remembered, the newest.
PASSED_MAX = 200
# The presses of Skip that wait for the site, the newest, and how old one may say it is.
SKIPS_MAX = 50
SKIP_AGE_MAX_MINUTES = 7 * 24 * 60
SPECIES_LINE = re.compile(r"\$Codex_Ent_(\w+?)_Name;?", re.IGNORECASE)


def as_typed(text: Any, least: float, most: float) -> Optional[float]:
    """A number a member typed ("52.5" or "52,5"); None when it is not one
    between the two."""
    try:
        value = float(str(text or "").strip().replace(",", "."))
    except ValueError:
        return None
    return value if least <= value <= most else None


class TargetChoice:
    """The member's choice to be shown their next target, as EDMC keeps it on
    this PC, with how far they jump and how far away to look. Off until the box
    is ticked."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config

    def on(self) -> bool:
        return self.config().get_str(TARGET_SETTING) == YES

    def typed(self, setting: str) -> str:
        return self.config().get_str(setting) or ""

    def jump_range(self) -> Optional[float]:
        """None: go by the ship."""
        return as_typed(self.typed(RANGE_SETTING), JUMP_RANGE_MIN, JUMP_RANGE_MAX)

    def distance(self) -> int:
        return int(as_typed(self.typed(DISTANCE_SETTING), 1, DISTANCE_MAX) or DISTANCE_USUAL)

    def choose(self, on: bool, jump_range: str, distance: str) -> None:
        """Keep the choice. A number that cannot be used is not kept, so that
        the settings show an empty box for it and not a promise."""
        config = self.config()
        config.set(TARGET_SETTING, YES if on else "")
        for setting, text, least, most in ((RANGE_SETTING, jump_range, JUMP_RANGE_MIN, JUMP_RANGE_MAX),
                                           (DISTANCE_SETTING, distance, 1, DISTANCE_MAX)):
            config.set(setting, text.strip() if as_typed(text, least, most) is not None else "")


class Stop:
    """A system with targets, as the site answered it. Raises when that is
    not what this plugin knows how to read."""

    def __init__(self, answer: dict):
        self.system = int(answer["id64"])
        self.name = str(answer["name"])
        self.spot = (float(answer["x_ly"]), float(answer["y_ly"]), float(answer["z_ly"]))
        self.pay = float(answer["pay_cr"])
        self.planets = [{
            "name": str(planet["name"]), "number": planet["number"],
            "species": [str(one) for one in planet["species"]], "genera": [str(one) for one in planet["genera"]],
            "chance": float(planet["chance"]), "seen": bool(planet["seen"]),
        } for planet in answer["planets"]]

    def life(self, planets: "list[dict]") -> str:
        species = list(dict.fromkeys(one for planet in planets for one in planet["species"]))
        return "%s on %s" % (in_words(species), in_words([planet["name"] for planet in planets]))

    def chance(self) -> str:
        """The best of its planets'. Never certain: the site has not looked."""
        if any(planet["seen"] for planet in self.planets):
            return "seen there"
        best = max((planet["chance"] for planet in self.planets), default=0.0)
        return "chance %d%%" % min(99, int(best * 100 + 0.5))


def in_words(names: "list[str]") -> str:
    return " and ".join([", ".join(names[:-1]), names[-1]] if len(names) > 1 else names)


class TargetView:
    """What the window shows: the lines, and the system its buttons are for."""

    def __init__(self, lines: "list[str]", stop: Optional[Stop] = None):
        self.lines = lines
        self.system = stop.system if stop is not None else None
        self.name = stop.name if stop is not None else None


class NextTarget:
    """Which system to go to next for exobiology, from ED-Finder's own list.

    The site is asked only while the member has chosen both this and to say
    which system they are in; only when there is no target to show, on arriving
    at one, or when it has become too far away, which all come with a jump, or
    once every target it gave has been skipped; and at most once a minute. A
    target stays until then, so it does not change on the way there.

    While the member is on a trip they sent (``on_trip``), the trip's next stop is
    the one system to go to: no other is named beside it, and none is asked for.
    What there is still to sample where they are stays.

    Skip is told to the site at once, or as soon as it answers again, so that the
    Exobiology page skips the same planets.

    It has a thread and a connection of its own: a slow search holds up neither
    the sending of anything else nor EDMC's window. Nothing it meets goes to the
    window's status line, only to its own lines."""

    def __init__(self, post: Callable[[str, dict, str], Any], settings: Callable[[], tuple[str, str]],
                 changed: Callable[[], None], tells: PlaceChoice, choice: TargetChoice,
                 clock: Callable[[], float] = time.monotonic, on_trip: Callable[[], bool] = lambda: False):
        self.post = post
        self.settings = settings
        self.on_trip = on_trip
        self.changed = changed
        self.tells = tells
        self.choice = choice
        self.clock = clock
        # Held for a moment at a time, and never while the site is asked.
        self.lock = threading.Lock()
        # The commander EDMC follows; where each commander is and how far their ship jumps.
        self.fid: Optional[str] = None
        self.places: dict[str, Place] = {}
        self.ranges: dict[str, float] = {}
        # Whole samples taken: the system, the body, and the species by the game's name.
        self.sampled: set[tuple[int, int, str]] = set()
        # Those each commander has aboard, unsold, the oldest first. A dict keeps their order.
        self.aboard: dict[str, dict[tuple[int, int, str], bool]] = {}
        # Systems been to or skipped, until EDMC is closed. A dict keeps their order.
        self.passed: dict[int, bool] = {}
        self.forget()
        self.not_before = 0.0
        self.failures = 0
        self.skip_not_before = 0.0
        self.skip_failures = 0
        self.wake = threading.Event()
        self.stopping = threading.Event()
        self.thread: Optional[threading.Thread] = None

    def forget(self) -> None:
        """Start again: nothing asked and nothing known."""
        # Skipped here, and not told to the site yet: the system, its planets' numbers and when.
        self.skips: "list[tuple[int, list[int], float]]" = []
        self.stops: list[Stop] = []
        self.here: Optional[Stop] = None
        # The commander and system the site last answered for.
        self.answered: Optional[tuple[str, int]] = None
        self.known = True
        # Ask although there is something to show, or although the site has
        # answered for this system.
        self.arrived = False
        self.used_up = False
        self.refused = False
        self.problem: Optional[str] = None

    # -- what the game says; called from the journals' thread and EDMC's main thread

    def follow(self, fid: str) -> None:
        with self.lock:
            if fid == self.fid:
                return
            self.fid = fid
            self._moved()
        self._say()

    def line(self, fid: str, entry: dict, place: Optional[Place]) -> None:
        kind = entry.get("event")
        with self.lock:
            if place is not None:
                known = self.places.get(fid)
                if known is not None and known.at > place.at:
                    return
                self.places[fid] = place
                self._moved()
            elif kind == "Loadout":
                reach = a_number(entry.get("MaxJumpRange"))
                if reach is None or reach <= 0:
                    return
                self.ranges[fid] = min(max(reach, JUMP_RANGE_MIN), JUMP_RANGE_MAX)
            elif kind == "ScanOrganic" and entry.get("ScanType") == "Analyse":
                system, body, species = entry.get("SystemAddress"), entry.get("Body"), entry.get("Species")
                code = SPECIES_LINE.fullmatch(species) if isinstance(species, str) else None
                if not isinstance(system, int) or not isinstance(body, int) or code is None:
                    return
                sample = (system, body, code.group(1).casefold())
                self.sampled.add(sample)
                self.aboard.setdefault(fid, {})[sample] = True
            elif kind == "SellOrganicData":
                self._sold(fid, entry.get("BioData"))
                return
            elif kind == "Died":
                if not self._lost(fid):
                    return
            else:
                return
        self._say()

    def _sold(self, fid: str, sold: Any) -> None:
        """A sale names the species, not the planet: the oldest of it went."""
        aboard = self.aboard.get(fid, {})
        for one in sold if isinstance(sold, list) else ():
            species = one.get("Species") if isinstance(one, dict) else None
            code = SPECIES_LINE.fullmatch(species) if isinstance(species, str) else None
            alike = [sample for sample in aboard if code is not None and sample[2] == code.group(1).casefold()]
            if alike:
                del aboard[alike[0]]

    def _lost(self, fid: str) -> bool:
        """The commander died: what they had not sold is there to be sampled
        again, so its systems may be offered again. False: there was nothing."""
        lost = self.aboard.pop(fid, {})
        for sample in lost:
            self.sampled.discard(sample)
            self.passed.pop(sample[0], None)
        return bool(lost)

    def _say(self) -> None:
        if self.choice.on():
            self.wake.set()
            self.changed()

    def _place(self) -> Optional[tuple[str, Place]]:
        """The commander shown, and where they are: the one EDMC follows, or
        until it has said, the one who moved last."""
        fid = self.fid
        if fid is None and self.places:
            fid = max(self.places, key=lambda one: self.places[one].at)
        place = self.places.get(fid) if fid is not None else None
        return (fid, place) if fid is not None and place is not None else None

    def _moved(self) -> None:
        """See whether the commander has arrived at a target, or left one."""
        now = self._place()
        if now is None or (self.here is not None and self.here.system == now[1].system):
            return
        self.here = next((stop for stop in self.stops if stop.system == now[1].system), None)
        if self.here is not None:
            self._pass(self.here.system)
            self.arrived = True

    def _pass(self, system: int) -> None:
        self.passed.pop(system, None)
        self.passed[system] = True
        while len(self.passed) > PASSED_MAX:
            del self.passed[next(iter(self.passed))]

    # -- what the member does; called from EDMC's main thread

    def skip(self, system: int) -> None:
        with self.lock:
            planets = [planet["number"] for stop in self.stops if stop.system == system for planet in stop.planets
                       if isinstance(planet["number"], int)]
            if planets:
                self.skips = [*self.skips, (system, planets, self.clock())][-SKIPS_MAX:]
            self._pass(system)
            self.used_up = self._next() is None
        self._say()

    def settings_changed(self) -> None:
        with self.lock:
            self.forget()
            self.failures = 0
            # An hour's wait may have been for another address.
            self.not_before = min(self.not_before, self.clock() + ASK_EVERY_SECONDS)
            self.skip_failures, self.skip_not_before = 0, 0.0
        self.wake.set()
        self.changed()

    # -- what is shown

    def _reach(self, fid: str) -> float:
        return self.choice.jump_range() or self.ranges.get(fid) or JUMP_RANGE_USUAL

    def _far(self, stop: Stop) -> Optional[float]:
        now = self._place()
        return None if now is None or now[1].spot is None else math.dist(now[1].spot, stop.spot)

    def _next(self) -> Optional[Stop]:
        """The best of those the site gave that is not passed and still near."""
        reach = self.choice.distance()
        for stop in self.stops:
            far = self._far(stop)
            if stop.system not in self.passed and (far is None or far <= reach):
                return stop
        return None

    def _left(self, stop: Stop) -> "list[dict]":
        """The planets of a system with something still to sample. A planet has
        one species of a kind, so one of that kind sampled there is all."""
        def done(planet: dict, genus: str) -> bool:
            return any(system == stop.system and body == planet["number"] and code.startswith(genus.casefold() + "_")
                       for system, body, code in self.sampled)
        return [planet for planet in stop.planets if not all(done(planet, genus) for genus in planet["genera"])]

    def view(self) -> TargetView:
        if not self.choice.on():
            return TargetView([])
        on_trip = self.on_trip()
        if not self.tells.on() and not on_trip:
            return TargetView(["Next target: tick \"%s\" in Settings too" % TELL_PLACE])
        with self.lock:
            lines, now = [], self._place()
            left = self._left(self.here) if self.here is not None else []
            if self.here is not None and left:
                lines.append("Here: %s" % self.here.life(left))
            if on_trip:
                return TargetView(lines)
            # On arriving, the old list waits for the new one, unless none comes.
            stop = self._next() if self.problem is not None or not self.arrived else None
            if stop is None or now is None:
                return TargetView([*lines, "Next target: %s" % self._why_none(now)])
            words = []
            far = self._far(stop)
            if far is not None:
                jumps = max(1, math.ceil(far / self._reach(now[0]) - 1e-9))
                words.append("%d jump%s" % (jumps, "" if jumps == 1 else "s"))
            words += ["worth about %.0f M" % (stop.pay / 1e6), stop.chance()]
            return TargetView([*lines, "Next target: %s" % stop.name, stop.life(stop.planets), " · ".join(words)], stop)

    def _why_none(self, now: Optional[tuple[str, Place]]) -> str:
        if self.problem is not None:
            return self.problem
        if now is None:
            return "after your next jump"
        if self.arrived or self.used_up or self.answered != (now[0], now[1].system):
            return "looking…"
        if not self.known:
            return "ED-Finder does not have this system. It looks again after your next jump"
        return "none known within %d ly. It looks again after your next jump" % self.choice.distance()

    # -- asking the site; on this class's own thread

    def _question(self) -> Optional[tuple[str, dict]]:
        """What to ask now, and for whom; None when there is nothing to ask."""
        if self.refused or not self.choice.on() or not self.tells.on():
            return None
        now = self._place()
        if now is None or not (self.arrived or self._next() is None):
            return None
        # Back where it was asked last, from a target nothing was asked at: that answer has gone by.
        if self.answered == (now[0], now[1].system) and not self.used_up and not self.arrived:
            return None
        return now[0], {"system": now[1].system, "jump_range_ly": round(self._reach(now[0]), 2),
                        "radius_ly": self.choice.distance(), "leave_out": list(self.passed)}

    def one_round(self) -> Optional[float]:
        """Tell the site what was skipped, and ask, if there is something to ask
        and it is time. How long to wait for the next round; None until something
        happens."""
        waits = [wait for wait in (self._tell_skips(), self._ask()) if wait is not None]
        return min(waits, default=None)

    def _tell_skips(self) -> Optional[float]:
        """The oldest first. How long to wait before trying again; None when all
        are told, or the site will not take them: they are skipped here all the same."""
        while True:
            with self.lock:
                first = self.skips[0] if self.skips and self.choice.on() and self.tells.on() else None
            key, site = self.settings()
            if first is None or self.refused or not key or not safe_address(site):
                return None
            now = self.clock()
            if now < self.skip_not_before:
                return self.skip_not_before - now
            system, planets, at = first
            try:
                answer = self.post(site.rstrip("/") + SKIP_ADDRESS, {
                    "system": system, "planets": planets,
                    "minutes_ago": min(int((now - at) / 60), SKIP_AGE_MAX_MINUTES)}, key)
            except Exception as failure:  # noqa: BLE001 - any failure means "try later"
                logger.info("ED-Finder: telling of a skipped target failed: %s", failure)
                answer = 0
            status, more = answer if isinstance(answer, tuple) else (answer, None)
            if status in (200, 401, 404, 405, 422):
                with self.lock:
                    # An ED-Finder from before this, or a key it does not take, will not take the others either.
                    self.skips = [one for one in self.skips if one is not first] if status == 200 else []
                self.skip_failures = 0
                continue
            self.skip_failures += 1
            wait = max(ASK_AGAIN_SECONDS[min(self.skip_failures, len(ASK_AGAIN_SECONDS)) - 1],
                       min(more if isinstance(more, int) else 0, NO_SUCH_ADDRESS_SECONDS))
            self.skip_not_before = self.clock() + wait
            return float(wait)

    def _ask(self) -> Optional[float]:
        if self.on_trip():
            return None
        with self.lock:
            question = self._question()
        if question is None:
            return None
        if self.clock() < self.not_before:
            return self.not_before - self.clock()
        key, site = self.settings()
        if not key or not safe_address(site):
            self._failed("add your key in Settings", stop=True)
            self.changed()
            return None
        fid, body = question
        self.not_before = self.clock() + ASK_EVERY_SECONDS
        try:
            answer = self.post(site.rstrip("/") + TARGETS_ADDRESS, body, key)
            status, more = answer if isinstance(answer, tuple) else (answer, None)
            if status == 200:
                self._take(fid, body["system"], more)
        except Exception as failure:  # noqa: BLE001 - any failure means "try later"
            logger.info("ED-Finder: asking for the next target failed: %s", failure)
            self._failed("no answer from ED-Finder")
        else:
            if status == 401:
                self._failed("ED-Finder did not accept the key: check it in Settings", stop=True)
            elif status in (404, 405, 422):
                self._failed("this ED-Finder cannot say", NO_SUCH_ADDRESS_SECONDS)
            elif status != 200:
                self._failed("no answer from ED-Finder", more if isinstance(more, int) else 0)
        self.changed()
        return max(0.0, self.not_before - self.clock())

    def _take(self, fid: str, system: int, answer: Any) -> None:
        stops, known = [Stop(one) for one in answer["stops"]], bool(answer["known"])
        here = Stop(answer["here"]) if answer.get("here") else None
        with self.lock:
            now = self._place()
            if now is None or now[0] != fid:
                # The other commander's game is the one shown now.
                return
            self.stops = stops
            self.known = known
            self.answered = (fid, system)
            self.arrived = self.used_up = False
            self.failures = 0
            self.problem = None
            if now[1].system != system:
                # They jumped on while the site was looking.
                self._moved()
            elif here is not None:
                self.here = here
                self._pass(system)

    def _failed(self, problem: str, at_least: int = 0, stop: bool = False) -> None:
        with self.lock:
            self.problem = problem
            self.refused = stop
            self.failures += 1
            delay = ASK_AGAIN_SECONDS[min(self.failures, len(ASK_AGAIN_SECONDS)) - 1]
        self.not_before = self.clock() + max(delay, min(at_least, NO_SUCH_ADDRESS_SECONDS))

    def start(self) -> None:
        self.thread = threading.Thread(target=self.run, name="ED-Finder next target", daemon=True)
        self.thread.start()

    def stop(self) -> None:
        self.stopping.set()
        self.wake.set()

    def run(self) -> None:
        pause: Optional[float] = None
        while not self.stopping.is_set():
            self.wake.wait(pause)
            self.wake.clear()
            if self.stopping.wait(SETTLE_SECONDS):
                return
            self.wake.clear()
            try:
                pause = self.one_round()
            except Exception:  # noqa: BLE001 - it must never stop without a word
                logger.exception("ED-Finder: the next target failed")
                pause = float(ASK_EVERY_SECONDS)


# -- EDMC's hooks ------------------------------------------------------------------------
# Everything below needs EDMC; everything above can be tested without it.

_sender: Optional[Sender] = None
_watcher: Optional[Watcher] = None
_follower: Optional[Follower] = None
_target: Optional[NextTarget] = None
_status: "queue.Queue[str]" = queue.Queue()
_ui: dict = {}
_session: Any = None
_target_session: Any = None
_tracker_session: Any = None
_route_session: Any = None


def _own_file(name: str) -> Any:
    """Another file of this plugin. It is loaded from this folder under a name of
    its own, since all of EDMC's plugins share one list of names and another may
    have a ``tracker`` too. None when it is missing or broken: the plugin then
    works without it."""
    import importlib.util
    full = "edfinder_plugin_%s" % name
    try:
        spec = importlib.util.spec_from_file_location(full, Path(__file__).resolve().with_name(name + ".py"))
        if spec is None or spec.loader is None:
            raise ImportError("no such file")
        module = importlib.util.module_from_spec(spec)
        sys.modules[full] = module
        spec.loader.exec_module(module)
        return module
    except Exception:  # noqa: BLE001 - see the docstring
        sys.modules.pop(full, None)
        logger.exception("ED-Finder: could not load %s.py: put the whole EDFinder folder in place again", name)
        return None


tracker = _own_file("tracker")
over_game = _own_file("over_game")
route = _own_file("route")
_tracker: Any = None
_route: Any = None


def _config():
    from config import config  # EDMC's own; only for this plugin's settings
    return config


def _settings() -> tuple[str, str]:
    config = _config()
    key = (config.get_str(KEY_SETTING) or "").strip()
    site = (config.get_str(SITE_SETTING) or "").strip() or DEFAULT_SITE
    return key, site


def _choice() -> PlaceChoice:
    return PlaceChoice(_config)


def _explore_choice() -> ExploreChoice:
    return ExploreChoice(_config)


def _carrier_choice() -> CarrierChoice:
    return CarrierChoice(_config)


def _target_choice() -> TargetChoice:
    return TargetChoice(_config)


def _post(url: str, body: dict, key: str) -> Any:
    """The HTTP status; for a 200 whose body is a JSON object, ``(200, that
    object)``, the site's receipt, which says how many events it refused; for
    another status that came with a Retry-After header in seconds, ``(status,
    those seconds)``."""
    global _session
    if _session is None:
        import timeout_session  # EDMC's: requests with a time limit and EDMC's user agent
        _session = timeout_session.new_session()
    return _answer(_session, url, body, key)


def _ask(url: str, body: dict, key: str) -> Any:
    """The same, on a connection of its own: for the thread that asks for targets."""
    global _target_session
    if _target_session is None:
        import timeout_session
        _target_session = timeout_session.new_session()
    return _answer(_target_session, url, body, key, timeout=ANSWER_WITHIN_SECONDS)


def _ask_tracker(url: str, body: dict, key: str) -> Any:
    """The same again, for the thread of the tracker window."""
    global _tracker_session
    if _tracker_session is None:
        import timeout_session
        _tracker_session = timeout_session.new_session()
    return _answer(_tracker_session, url, body, key)


def _ask_route(url: str, body: dict, key: str) -> Any:
    """And again, for the thread of the stops sent from the Haul page."""
    global _route_session
    if _route_session is None:
        import timeout_session
        _route_session = timeout_session.new_session()
    return _answer(_route_session, url, body, key)


def _game_running() -> bool:
    return over_game.game_running() if over_game is not None else True


def _answer(session: Any, url: str, body: dict, key: str, **more: Any) -> Any:
    answer = session.post(url, json=body, headers={"Authorization": "Bearer %s" % key}, **more)
    status = int(answer.status_code)
    if status != 200:
        asked = asked_to_wait(getattr(answer, "headers", {}).get("Retry-After"))
        return status if asked is None else (status, asked)
    try:
        receipt = answer.json()
    except Exception:  # noqa: BLE001 - not JSON: the status alone is what we know
        return status
    return (status, receipt) if isinstance(receipt, dict) else status


def _tell(text: str) -> None:
    """Report a status line from any thread; the window shows it on EDMC's main thread."""
    _status.put(text)
    _wake_window("<<EDFinderStatus>>")


def _target_changed() -> None:
    """From any thread: what is shown about the next target has changed."""
    _wake_window("<<EDFinderTarget>>")


def _wake_window(event: str) -> None:
    frame = _ui.get("frame")
    if frame is not None and not _config().shutting_down:
        try:
            frame.event_generate(event, when="tail")
        except Exception as failure:  # noqa: BLE001 - the window may be closing
            logger.debug("ED-Finder: could not update the window: %s", failure)


def _show_status(_event: Any = None) -> None:
    text = None
    while not _status.empty():
        text = _status.get_nowait()
    if text is not None and _ui.get("status") is not None:
        _ui["status"]["text"] = text


def _show_site() -> None:
    if _watcher is None or _ui.get("site") is None:
        return
    first, second = _watcher.site_lines
    _ui["site"]["text"] = first
    _ui["goods"]["text"] = second
    planets = _watcher.planets.lines()
    _ui["planets"]["text"] = "\n".join(planets)
    # No empty line in the window while there is nothing to say.
    if planets:
        _ui["planets"].grid()
    else:
        _ui["planets"].grid_remove()


def _show_or_hide(name: str, shown: bool) -> None:
    if shown:
        _ui[name].grid()
    else:
        _ui[name].grid_remove()


def _show_deaths_line() -> None:
    if _ui.get("deaths") is not None:
        _show_or_hide("deaths", _explore_choice().must_say())


def _agree_to_deaths() -> None:
    _explore_choice().agree()
    _show_deaths_line()
    _tell("Deaths go too from now on. Send past journals adds old ones")


def _show_target(_event: Any = None) -> None:
    if _target is None or _ui.get("target") is None:
        return
    seen = _target.view()
    _show_or_hide("target", bool(seen.lines))
    _ui["target_text"]["text"] = "\n".join(seen.lines)
    _show_or_hide("target_buttons", seen.system is not None)
    if seen.system != _ui.get("target_system"):
        _ui["target_copy"]["text"] = COPY
    _ui["target_system"], _ui["target_name"] = seen.system, seen.name


def _stops_changed() -> None:
    """On EDMC's main thread: a trip may have begun or ended, and with it the next
    target goes or comes back."""
    _show_target()
    if _target is not None:
        _target.wake.set()


def _copy_target() -> None:
    frame, name = _ui.get("frame"), _ui.get("target_name")
    if frame is None or not name:
        return
    frame.clipboard_clear()
    frame.clipboard_append(name)
    _ui["target_copy"]["text"] = COPIED


def _skip_target() -> None:
    # The one the member was looking at, whatever has come in since.
    if _target is not None and _ui.get("target_system") is not None:
        _target.skip(_ui["target_system"])


def _journal_folder() -> Optional[Path]:
    """The game's journal folder as EDMC knows it; None when EDMC does not."""
    config = _config()
    folder = config.get_str("journaldir") or config.default_journal_dir
    return Path(folder) if folder else None


def plugin_start3(plugin_dir: str) -> str:
    global _sender, _watcher, _follower, _target, _tracker, _route
    if route is not None:
        _route = route.Route(_ask_route, _settings, safe_address, _config, _game_running)
        _route.on_change = _stops_changed
    if tracker is not None:
        _tracker = tracker.Tracker(_ask_tracker, _settings, safe_address, _journal_folder, tracker.Choices(_config),
                                   running=_game_running)
        if over_game is not None:
            _tracker.over = over_game.OverGame(_tracker)
        _tracker.route = _route
    _sender = Sender(_tracker.listening(_post) if _tracker is not None else _post, _settings, _tell, _choice(), explore=_explore_choice(),
                     carrier=_carrier_choice())
    _watcher = Watcher()
    _follower = Follower(_journal_folder, _sender)
    _target = NextTarget(_ask, _settings, _target_changed, _choice(), _target_choice(),
                         on_trip=_route.on_trip if _route is not None else lambda: False)
    _sender.target = _target
    _sender.start()
    _target.start()
    _follower.start()
    if _tracker is not None:
        _tracker.start()
    if _route is not None:
        _route.start()
    return PLUGIN_NAME


def plugin_stop() -> None:
    if _follower is not None:
        _follower.stop()
    if _sender is not None:
        _sender.stop()
    if _target is not None:
        _target.stop()
    if _tracker is not None:
        _tracker.stop()
    if _route is not None:
        _route.stop()


def haul_page(site: str) -> str:
    """The address of the Haul page on the member's ED-Finder."""
    return (site.strip() or DEFAULT_SITE).rstrip("/") + "/haul"


def _open_haul_page() -> None:
    import webbrowser
    webbrowser.open(haul_page(_settings()[1]))


def plugin_app(parent: Any) -> Any:
    import tkinter as tk
    frame = tk.Frame(parent)
    frame.columnconfigure(1, weight=1)
    tk.Label(frame, text="ED-Finder:").grid(row=0, column=0, sticky=tk.W)
    _ui["status"] = tk.Label(frame, text="Waiting for the game" if _settings()[0] else "Add your key in Settings",
                             anchor=tk.W)
    _ui["status"].grid(row=0, column=1, sticky=tk.EW)
    _ui["site"] = tk.Label(frame, text="", anchor=tk.W, justify=tk.LEFT)
    _ui["site"].grid(row=1, column=0, columnspan=2, sticky=tk.EW)
    _ui["goods"] = tk.Label(frame, text="", anchor=tk.W, justify=tk.LEFT, wraplength=320)
    _ui["goods"].grid(row=2, column=0, columnspan=2, sticky=tk.EW)
    if _route is not None:
        _route.attach(frame, 3)
    _ui["planets"] = tk.Label(frame, text="", anchor=tk.W, justify=tk.LEFT, wraplength=420)
    _ui["planets"].grid(row=4, column=0, columnspan=2, sticky=tk.EW)
    _ui["planets"].grid_remove()
    _ui["target"] = tk.Frame(frame)
    _ui["target"].grid(row=5, column=0, columnspan=2, sticky=tk.EW)
    _ui["target_text"] = tk.Label(_ui["target"], text="", anchor=tk.W, justify=tk.LEFT, wraplength=420)
    _ui["target_text"].grid(row=0, column=0, sticky=tk.W)
    _ui["target_buttons"] = tk.Frame(_ui["target"])
    _ui["target_buttons"].grid(row=1, column=0, sticky=tk.W)
    _ui["target_copy"] = tk.Button(_ui["target_buttons"], text=COPY, command=_copy_target)
    _ui["target_copy"].grid(row=0, column=0, sticky=tk.W)
    tk.Button(_ui["target_buttons"], text="Skip", command=_skip_target).grid(row=0, column=1, sticky=tk.W, padx=(6, 0))
    _ui["deaths"] = tk.Frame(frame)
    _ui["deaths"].grid(row=6, column=0, columnspan=2, sticky=tk.EW)
    tk.Label(_ui["deaths"], text=DEATHS_LINE, anchor=tk.W, justify=tk.LEFT, wraplength=420).grid(
        row=0, column=0, sticky=tk.W)
    tk.Button(_ui["deaths"], text="OK, send deaths too", command=_agree_to_deaths).grid(row=1, column=0, sticky=tk.W)
    buttons = tk.Frame(frame)
    buttons.grid(row=7, column=0, columnspan=2, sticky=tk.W)
    tk.Button(buttons, text="Send past journals", command=_send_past_journals_now).grid(row=0, column=0, sticky=tk.W)
    tk.Button(buttons, text="Open Haul page", command=_open_haul_page).grid(row=0, column=1, sticky=tk.W, padx=(6, 0))
    if _tracker is not None:
        show = tk.Button(buttons)
        show.grid(row=0, column=2, sticky=tk.W, padx=(6, 0))
        _tracker.attach(show, _ui["status"])
    _ui["frame"] = frame
    frame.bind("<<EDFinderStatus>>", _show_status)
    frame.bind("<<EDFinderTarget>>", _show_target)
    # An event from a thread is lost while the window is not on the screen yet.
    frame.bind("<Map>", _show_target)
    _show_target()
    _show_deaths_line()
    return frame


# What goes with none of the boxes ticked. The guide says the same, line by line.
ALWAYS_SENT = (
    "Sent as you play, with the time and your commander's Frontier ID: the stations you dock at and their systems; a "
    "construction site's list of goods; the systems you claim and give up; your ship's cargo space; your fleet carrier's number, "
    "call sign, cargo, free space and fuel, and the goods you move to or from it. And that you started the game, bought "
    "something at a market or bought a carrier: only that, not what or for how much. Once a minute it asks whether there "
    "are stops for you, also with that ID, and if you have sent stops from the Haul page, or a trip, it says which of "
    "them is next. Your credits and your carrier's bank balance are never sent.")
TELL_PLACE = "Tell ED-Finder which system I'm in"
TELL_PLACE_MEANS = (
    "After each jump, sends the system and the time, for every commander you play on this PC, so that "
    "ED-Finder's Exobiology page can start from there. Only you can see it. To stop, untick this and press OK: "
    "ED-Finder then forgets it.")
TELL_CARRIER = "Tell ED-Finder where my fleet carrier is"
TELL_CARRIER_MEANS = (
    "Sends which system your fleet carrier is in, when the game starts and when the carrier arrives somewhere, and the "
    "jumps you ask for or call off, for every commander you play on this PC. ED-Finder's Haul page and map show it. It "
    "keeps the latest only, and only you can see it. For where it is now, press OK and then \"Send past journals\". To "
    "stop, untick this and press OK: nothing more is sent, and the last place stays. Without this, ED-Finder knows "
    "only where the carrier was when you last docked at it.")
SEND_EXPLORATION = "Send my exploration to ED-Finder"
SEND_EXPLORATION_MEANS = (
    "Sends your jumps, scans, mapping, samples, your sales of scans and samples, and your deaths, every couple of "
    "minutes, for every commander you play on this PC. Of a death it sends that it happened and whether you kept your "
    "ship, not who did it. ED-Finder keeps them with the journals you upload. Only you can see "
    "them. To send older ones, press OK and then \"Send past journals\". To stop, untick this and press OK: what "
    "was already sent stays.")
# For those who ticked the box when its words left deaths out.
DEATHS_LINE = (
    "\"Send my exploration to ED-Finder\" now covers your deaths too: that you died, and whether you kept your ship, "
    "not who did it. What you carry unsold is then right. None is sent until you press OK. To send nothing at all, "
    "untick the box in Settings.")
SHOW_TARGET = "Show my next exobiology target"
SHOW_TARGET_MEANS = (
    "In EDMC's main window: the best system near you to look for Stratum Tectonicas, from ED-Finder's own list. Needs "
    "\"Tell ED-Finder which system I'm in\" ticked too. When you need a new one it sends your system, your jump range, "
    "the distance below and the systems you have been to or skipped, at most once a minute. ED-Finder keeps none of it. "
    "While a trip you sent has stops left, only the trip's next stop is shown and nothing is asked. "
    "When you press Skip it sends that system and its planets, and they are skipped on ED-Finder's Exobiology page too, "
    "for all your commanders, until you put them back there.")
COPY, COPIED = "Copy name", "Copied"


def plugin_prefs(parent: Any, cmdr: str, is_beta: bool) -> Any:
    import tkinter as tk
    import myNotebook as nb  # EDMC's
    frame = nb.Frame(parent)
    frame.columnconfigure(1, weight=1)
    key, site = _settings()
    _ui["key_var"] = tk.StringVar(value=key)
    _ui["site_var"] = tk.StringVar(value=site)
    nb.Label(frame, text="ED-Finder %s: sends your construction sites' lists to your ED-Finder account."
             % VERSION).grid(row=0, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(10, 4))
    nb.Label(frame, text="Key (from ED-Finder's Account page)").grid(row=1, column=0, sticky=tk.W, padx=10)
    nb.EntryMenu(frame, textvariable=_ui["key_var"], show="*").grid(row=1, column=1, sticky=tk.EW, padx=10)
    nb.Label(frame, text="ED-Finder's address").grid(row=2, column=0, sticky=tk.W, padx=10)
    nb.EntryMenu(frame, textvariable=_ui["site_var"]).grid(row=2, column=1, sticky=tk.EW, padx=10)
    nb.Label(frame, text=ALWAYS_SENT, justify=tk.LEFT, wraplength=520).grid(
        row=3, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(6, 0))
    _ui["place_var"] = tk.IntVar(value=1 if _choice().on() else 0)
    nb.Checkbutton(frame, text=TELL_PLACE, variable=_ui["place_var"]).grid(
        row=4, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(10, 0))
    nb.Label(frame, text=TELL_PLACE_MEANS, justify=tk.LEFT, wraplength=520).grid(
        row=5, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(0, 6))
    _ui["carrier_var"] = tk.IntVar(value=1 if _carrier_choice().on() else 0)
    nb.Checkbutton(frame, text=TELL_CARRIER, variable=_ui["carrier_var"]).grid(
        row=6, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(6, 0))
    nb.Label(frame, text=TELL_CARRIER_MEANS, justify=tk.LEFT, wraplength=520).grid(
        row=7, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(0, 6))
    _ui["explore_var"] = tk.IntVar(value=1 if _explore_choice().on() else 0)
    nb.Checkbutton(frame, text=SEND_EXPLORATION, variable=_ui["explore_var"]).grid(
        row=8, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(6, 0))
    nb.Label(frame, text=SEND_EXPLORATION_MEANS, justify=tk.LEFT, wraplength=520).grid(
        row=9, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(0, 6))
    target = _target_choice()
    _ui["target_var"] = tk.IntVar(value=1 if target.on() else 0)
    _ui["range_var"] = tk.StringVar(value=target.typed(RANGE_SETTING))
    _ui["distance_var"] = tk.StringVar(value=target.typed(DISTANCE_SETTING))
    nb.Checkbutton(frame, text=SHOW_TARGET, variable=_ui["target_var"]).grid(
        row=10, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(6, 0))
    nb.Label(frame, text=SHOW_TARGET_MEANS, justify=tk.LEFT, wraplength=520).grid(
        row=11, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(0, 6))
    nb.Label(frame, text="Jump range, ly (empty: your ship's)").grid(row=12, column=0, sticky=tk.W, padx=10)
    nb.EntryMenu(frame, textvariable=_ui["range_var"]).grid(row=12, column=1, sticky=tk.EW, padx=10)
    nb.Label(frame, text="Look within, ly (empty: %d, at most %d)" % (DISTANCE_USUAL, DISTANCE_MAX)).grid(
        row=13, column=0, sticky=tk.W, padx=10)
    nb.EntryMenu(frame, textvariable=_ui["distance_var"]).grid(row=13, column=1, sticky=tk.EW, padx=10)
    _ui["prefs_status"] = nb.Label(frame, text="")
    nb.Button(frame, text="Test connection", command=lambda: _test_connection(cmdr)).grid(
        row=14, column=0, sticky=tk.W, padx=10, pady=6)
    nb.Button(frame, text="Send past journals", command=_send_past_journals).grid(
        row=14, column=1, sticky=tk.W, padx=10, pady=6)
    _ui["prefs_status"].grid(row=15, column=0, columnspan=2, sticky=tk.W, padx=10)
    nb.Label(frame, text="\"Send past journals\" and \"Open Haul page\" are also in EDMC's main window.").grid(
        row=16, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(0, 10))
    return frame


def _save_settings() -> None:
    """Save the key and address as typed in the ED-Finder tab. EDMC saves a
    plugin's settings only on OK; the tab's buttons save them too, so that the
    key tested, and the key past journals go with, is the key that is used."""
    config = _config()
    if _ui.get("key_var") is not None:
        config.set(KEY_SETTING, _ui["key_var"].get().strip())
        config.set(SITE_SETTING, _ui["site_var"].get().strip() or DEFAULT_SITE)
    if _sender is not None:
        _sender.settings_changed()
    if _target is not None:
        _target.settings_changed()
    if _tracker is not None:
        _tracker.settings_changed()
    if _route is not None:
        _route.settings_changed()


def prefs_changed(cmdr: str, is_beta: bool) -> None:
    """OK was pressed. Only this changes whether ED-Finder is told which
    system you are in and where your carrier is, is sent your exploration and is
    asked for your next target; the tab's buttons leave all four as they were."""
    if _ui.get("place_var") is not None:
        _choice().choose(bool(_ui["place_var"].get()))
    if _ui.get("carrier_var") is not None:
        _carrier_choice().choose(bool(_ui["carrier_var"].get()))
    if _ui.get("explore_var") is not None:
        _explore_choice().choose(bool(_ui["explore_var"].get()))
        _show_deaths_line()
    if _ui.get("target_var") is not None:
        _target_choice().choose(bool(_ui["target_var"].get()), _ui["range_var"].get(), _ui["distance_var"].get())
    _save_settings()


def _say_in_prefs(text: str) -> None:
    label = _ui.get("prefs_status")
    if label is not None:
        try:
            label["text"] = text
        except Exception:  # noqa: BLE001 - the settings window has been closed
            _ui.pop("prefs_status", None)


def _test_connection(cmdr: str) -> None:
    _save_settings()
    key, site = _settings()
    fid = _last_fid.get("fid")
    if not key:
        _say_in_prefs("Paste your key first.")
        return
    if not fid:
        _say_in_prefs("Start the game first, so the plugin knows your commander.")
        return
    if not safe_address(site):
        _say_in_prefs("The address must start with https://, so the key is not sent in the open.")
        return
    _say_in_prefs("Testing…")

    def run() -> None:
        try:
            answer = _post(site.rstrip("/") + ADDRESS, {"fid": fid, "plugin_version": VERSION, "events": []}, key)
        except Exception as failure:  # noqa: BLE001
            logger.info("ED-Finder: test failed: %s", failure)
            _tell("ED-Finder can't be reached")
            return
        # A 200 whose body is a JSON object (the receipt, which an empty batch also gets)
        # comes as (200, receipt): only the status matters here.
        status = answer[0] if isinstance(answer, tuple) else answer
        _tell({200: "Connected to ED-Finder", 401: "ED-Finder did not accept the key",
               403: "This commander is not linked to your ED-Finder account",
               503: "ED-Finder is not ready for the plugin yet"}.get(status, "ED-Finder answered %d" % status))

    threading.Thread(target=run, name="ED-Finder test", daemon=True).start()
    _say_in_prefs("Testing… the answer appears in EDMC's main window.")


def _send_past_journals() -> None:
    """The settings tab's button: the key typed there is saved first, so
    that the journals go with it."""
    if _sender is None:
        return
    _save_settings()
    if _queue_past_journals(_say_in_prefs):
        _say_in_prefs("Reading past journals… progress appears in EDMC's main window.")


def _send_past_journals_now() -> None:
    """The main window's button: the key saved already. Anything typed in a
    settings tab closed without OK is not saved by this."""
    _queue_past_journals(_tell)


def _queue_past_journals(say: Callable[[str], None]) -> bool:
    if _sender is None:
        return False
    if _sender.reading_past:
        say("Your past journals are being read already.")
        return False
    folder = _journal_folder()
    if folder is None:
        say("EDMC does not know where the game's journals are: set the folder in EDMC's Configuration tab.")
        return False
    _sender.reading_past = True
    _tell("Reading past journals…")
    threading.Thread(target=queue_past_journals, args=(folder, _sender, _tell),
                     name="ED-Finder past journals", daemon=True).start()
    return True


_last_fid: dict = {}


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


def capi_fleetcarrier(data: Any) -> Optional[str]:
    """EDMC has just fetched Frontier's data for your fleet carrier (only when
    "Enable Fleetcarrier CAPI Queries" is on in EDMC's settings; EDMC asks when
    Carrier Management is opened, goods are moved or EDMC starts, at most every
    15 minutes). Send the goods it lists, as the commander EDMC follows."""
    if _sender is None:
        return None
    try:
        fid = _last_fid.get("fid")
        cmdr = _last_fid.get("cmdr")
        if "pts-companion" in str(getattr(data, "source_host", None) or ""):
            return None  # the game's beta, which is never sent
        asked_for = getattr(data, "request_cmdr", None)
        if asked_for and cmdr and asked_for != cmdr:
            return None  # not the commander the plugin has been hearing from
        event = fleet_carrier_event(data, _capi_time(data))
        if event is None or not fid:
            return None
        _sender.add(fid, event, None)
        _tell("Carrier goods read %s · %s" % ("{:,}".format(len(event["Cargo"])), time.strftime("%H:%M")))
    except Exception:  # noqa: BLE001 - EDMC must never see a plugin fail on this
        logger.exception("ED-Finder: could not read the carrier's goods")
    return None


def journal_entry(cmdr: str, is_beta: bool, system: Optional[str], station: Optional[str],
                  entry: dict, state: dict) -> Optional[str]:
    if _watcher is None:
        return None
    fid = state.get("FID") if isinstance(state, dict) else None
    if fid:
        _last_fid["fid"] = fid
        _last_fid["cmdr"] = cmdr
        if _target is not None:
            _target.follow(fid)
    if _tracker is not None:
        _tracker.entry(entry, state, is_beta)
    if _route is not None:
        _route.entry(entry, state, is_beta)
    if _watcher.entry(entry, is_beta):
        _show_site()
    return None


def cmdr_data(data: Any, is_beta: bool) -> Optional[str]:
    """EDMC has just fetched Frontier's data on the station you are docked at.
    The tracker window marks what its market sells; none of it is sent."""
    if _tracker is not None:
        _tracker.frontiers_list(data, is_beta)
    return None
