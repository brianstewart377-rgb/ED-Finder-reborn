"""What the second panel over the game goes by: whether its place on the screen is free, whether they
explore or haul, and what they sampled this evening. The panel says where next and what they carry; the
one beside it, what to do where they are. What it looks like is in edfinder_panels.py, and over_game.py draws it.

**Its place is free** (``Seat``) unless the game's Status.json says that they are on foot or in an SRV, or that one
of the game's own panels or maps is open. EDMC hands that file over each time the game has written it. The
words for it are EDMC's own (edmc_data.py) and Frontier's journal manual's, Status File: ``Flags`` bit 26 "In SRV",
``Flags2`` bit 0 "On foot" (both read by edfinder_srv.py too), and ``GuiFocus``, where 0 is "no focus" and every
other number a panel, a map, a station's services, a scanner or the codex. It is gone at once, and comes back a
second after the last of them: from one of the game's panels to the next it does not blink. Before the file has
said anything the place counts as free.

**Exploring or hauling** (``Evenings.hauls``) goes by what they did last that nobody does in passing. Hauling: a
delivery or the goods' list at a building site, goods moved to a carrier or, docked, from one, or bought at a market. (The
game writes the same line, ``CargoTransfer``, for what goes into the SRV and out of it: that is no hauling.)
Exploring: the full spectrum scanner on a body, a planet's map, a sample; the same that route.py goes by, where
a list of stops to buy at waits while they explore. A jump, a docking or a planet passed changes nothing. So it
can change once for a thing they did, and not with each system.

**This evening** is from the first line of play after four hours without any, by the game's own times of the lines,
for each commander by themselves. What the game writes while nobody does anything (``BY_ITSELF``) is no play. It is
worked out from the journals on this PC alone, and again when EDMC is started (edfinder_follow.py reads what is
needed), so nothing of it is kept on disk. What a death took with it is out of it; what was sold stays, at what
Vista Genomics paid for it. What they sampled on another PC is not in it.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import threading
import time
from typing import Any, Callable, Optional

from edfinder_journal import seconds_of
from edfinder_life import LOST, SOLD, code_of, millions
from edfinder_srv import IN_SRV, ON_FOOT

# From one of the game's panels to the next there is a moment with none.
BACK_SECONDS = 1.0


class Seat:
    """Told Status.json on EDMC's main thread; asked by the thread that draws. ``changed`` is called when
    the place is free or taken, so that it is drawn at once."""

    def __init__(self, changed: Callable[[], None] = lambda: None, clock: Callable[[], float] = time.monotonic):
        self.changed = changed
        self.clock = clock
        self.taken = False
        self.free_from = float("-inf")

    def status(self, entry: Any) -> None:
        if not isinstance(entry, dict):
            return
        flags, flags2, focus = (one if isinstance(one, int) else 0 for one in (entry.get("Flags"), entry.get("Flags2"), entry.get("GuiFocus")))
        taken = bool(flags & IN_SRV or flags2 & ON_FOOT or focus)
        if taken == self.taken:
            return
        self.free_from = self.clock() + BACK_SECONDS
        self.taken = taken
        self.changed()

    def free(self) -> bool:
        return not self.taken and self.clock() >= self.free_from


# An evening ends with so long without play.
GAP_SECONDS = 4 * 60 * 60
# What the game writes with nobody at the keys: a ship left standing overnight is not being played.
# The list of a building site is written every 15 seconds while a ship stands there.
BY_ITSELF = frozenset({"ColonisationConstructionDepot", "Music", "ReceiveText", "Friends", "FSSSignalDiscovered", "ReservoirReplenished", "CarrierLocation", "CarrierJump"})
HAULS = frozenset({"ColonisationContribution", "ColonisationConstructionDepot", "MarketBuy"})
# As route.py has them; and a scan that the game calls "Detailed".
EXPLORES = frozenset({"SAAScanComplete", "SAASignalsFound", "ScanOrganic"})
# Of so many samples, sold or not, the newest are kept.
SAMPLES_KEPT = 500


class Finished:
    """One sample that is finished. ``key``: a journal can be read twice. ``worth``: None where no price is known."""

    def __init__(self, key: Any, at: float, species: Optional[str], worth: Optional[int]):
        self.key, self.at, self.species, self.worth = key, at, species, worth
        self.became = ""


class OfOne:
    """Of one commander."""

    def __init__(self) -> None:
        self.began = 0.0
        self.played = float("-inf")
        self.samples: "list[Finished]" = []
        # The times of the sales that were counted.
        self.sales: "set[float]" = set()
        # What they did last, and when. None: neither.
        self.hauling: Optional[bool] = None
        self.did_at = float("-inf")
        self.docked = False


class Evenings:
    """Told every line of the journals by the thread that reads them; asked by the one that draws."""

    def __init__(self, now: Callable[[], float] = time.time):
        self.now = now
        # Held for a moment at a time.
        self.lock = threading.Lock()
        self.each: "dict[str, OfOne]" = {}

    def line(self, fid: str, entry: dict, worth: int) -> None:
        """``worth``: what the sample that this line finished pays; 0 where that is not known, and for any other line."""
        kind, at = entry.get("event"), seconds_of(entry.get("timestamp"))
        if at is None:
            return
        with self.lock:
            one = self.each.setdefault(fid, OfOne())
            if kind not in BY_ITSELF:
                if at - one.played >= GAP_SECONDS:
                    one.began = at
                one.played = max(one.played, at)
            if kind in ("Docked", "Undocked", "Location", "FSDJump", "Died"):
                one.docked = kind == "Docked" or entry.get("Docked") is True
            hauls, explores = kind in HAULS or (kind == "CargoTransfer" and with_a_carrier(entry, one.docked)), kind in EXPLORES or (kind == "Scan" and entry.get("ScanType") == "Detailed")
            if (hauls or explores) and at >= one.did_at:
                one.hauling, one.did_at = hauls, at
            if kind == "ScanOrganic" and entry.get("ScanType") == "Analyse":
                key = (at, entry.get("SystemAddress"), entry.get("Body"), entry.get("Genus"))
                if all(key != sample.key for sample in one.samples):
                    one.samples = [*one.samples, Finished(key, at, code_of(entry.get("Species")), worth or None)][-SAMPLES_KEPT:]
            elif kind == "Died":
                for sample in one.samples:
                    if sample.at <= at and not sample.became:
                        sample.became = LOST
            elif kind == "SellOrganicData" and at not in one.sales and isinstance(entry.get("BioData"), list):
                one.sales.add(at)
                for sold in entry["BioData"]:
                    self._sold(one, sold, at)

    @staticmethod
    def _sold(one: OfOne, sold: Any, at: float) -> None:
        """A sale names the species and not where it was: the oldest of it went."""
        species = code_of(sold.get("Species")) if isinstance(sold, dict) else None
        sample = next((sample for sample in one.samples if species and sample.species == species and sample.at <= at and not sample.became), None)
        if sample is None:
            return
        sample.became = SOLD
        paid = [sold.get("Value"), sold.get("Bonus")]
        if all(isinstance(part, int) and not isinstance(part, bool) for part in paid):
            sample.worth = sum(paid)

    def said(self, fid: Optional[str]) -> "Optional[tuple[str, str]]":
        """"This evening: 4 samples" and "214 M". None before the first of the evening, and once it is over.
        Without a sum where the price of one of them is not known."""
        with self.lock:
            one = self.each.get(fid or "")
            if one is None or self.now() - one.played >= GAP_SECONDS:
                return None
            found = [sample.worth for sample in one.samples if sample.at >= one.began and sample.became != LOST]
        if not found:
            return None
        known = [worth for worth in found if worth is not None]
        return "This evening: %s" % samples(len(found)), "%s M" % millions(sum(known)) if len(known) == len(found) else ""

    def began(self, fid: str) -> float:
        """When this evening began; for ever from now where it is over, or nothing is known."""
        with self.lock:
            one = self.each.get(fid)
            return one.began if one is not None and self.now() - one.played < GAP_SECONDS else float("inf")

    def hauls(self, fid: Optional[str]) -> Optional[bool]:
        """None: they have done neither, as far as the journals here go back."""
        with self.lock:
            one = self.each.get(fid or "")
            return one.hauling if one is not None else None


def with_a_carrier(entry: dict, docked: bool) -> bool:
    """Whether goods went to a carrier, or to the ship where it is docked; not between the ship and its SRV."""
    moved = entry.get("Transfers")
    ways = {one.get("Direction") for one in moved if isinstance(one, dict)} if isinstance(moved, list) else set()
    return "tocarrier" in ways or (docked and "toship" in ways)


def samples(number: int) -> str:
    return "%d sample%s" % (number, "" if number == 1 else "s")
