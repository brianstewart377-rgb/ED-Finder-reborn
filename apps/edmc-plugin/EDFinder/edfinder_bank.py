"""How long the bank of your fleet carrier lasts, in EDMC's main window alone. This PC works it out
from the game's own lines and tells nobody: no line of what is sent has a place for the money
(edfinder_journal.py, ``SLIM``).

The game writes what is in the bank, and which services the carrier has, when Carrier Management
is opened (``CarrierStats``). What each costs a week is the game's own price list, as the wiki has it:
https://elite-dangerous.fandom.com/wiki/Drake-Class_Carrier and, for those it knows, the same at
https://roguey.co.uk/elite-dangerous/fleet-carriers/cost/ (read 27 December 2026). It is taken on
Thursdays. What a jump costs and what the carrier earns is not in it, so it says "about".

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import logging
import os
import threading
import time
from typing import Callable, NamedTuple, Optional

from edfinder_journal import seconds_of

# In millions a week, with the service open and with it suspended.
CORE = 5.0
SERVICES = {
    "Refuel": (1.5, 0.75), "Repair": (1.5, 0.75), "Rearm": (1.5, 0.75), "VoucherRedemption": (1.85, 0.85),
    "Shipyard": (6.5, 1.8), "Outfitting": (5.0, 1.5), "BlackMarket": (2.0, 1.25), "Exploration": (1.85, 0.7),
    "Bartender": (1.75, 1.25), "VistaGenomics": (1.5, 0.7), "PioneerSupplies": (5.0, 1.5)}
# These come with the carrier.
WITH_THE_CARRIER = {"Captain", "Commodities", "CarrierFuel"}
WEEK = 7 * 24 * 60 * 60
# Nothing is said while it lasts longer.
SAID_WITHIN_WEEKS = 8
# The payment is taken on a Thursday at 7:00, by the game's clock; the first of all Thursdays was
# the first day that computers count from.
THURSDAY = 7 * 60 * 60
MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)


def day(at: float) -> str:
    """"26 December", whatever language the PC speaks."""
    then = time.gmtime(at)
    return "%d %s" % (then.tm_mday, MONTHS[then.tm_mon - 1])


class Bank(NamedTuple):
    at: float
    held: float
    weekly: float

    def until(self) -> float:
        """The first Thursday whose payment it cannot make."""
        first = self.at + (THURSDAY - self.at) % WEEK
        return first + int(max(0.0, self.held) / self.weekly) * WEEK


def bank_of(entry: dict) -> Optional[Bank]:
    """None where it is not the member's own carrier, or a price is not known."""
    at, money, crew = seconds_of(entry.get("timestamp")), entry.get("Finance"), entry.get("Crew")
    if entry.get("CarrierType", "FleetCarrier") != "FleetCarrier" or at is None or not isinstance(money, dict) or not isinstance(crew, list):
        return None
    held = money.get("CarrierBalance")
    if isinstance(held, bool) or not isinstance(held, (int, float)):
        return None
    weekly = CORE
    for one in crew:
        role = one.get("CrewRole") if isinstance(one, dict) else None
        if not isinstance(role, str) or role in WITH_THE_CARRIER or one.get("Activated") is not True:
            continue
        if role not in SERVICES:
            return None
        weekly += SERVICES[role][0 if one.get("Enabled") is not False else 1]
    return Bank(at, held / 1e6, weekly)


class Banks:
    """Told by the thread that reads the journals; asked by EDMC's window."""

    def __init__(self, now: Callable[[], float] = time.time):
        self.now = now
        # Held for a moment at a time.
        self.lock = threading.Lock()
        # By the carrier's number, with its call sign.
        self.each: "dict[str, tuple[str, Bank]]" = {}

    def line(self, entry: dict) -> None:
        if entry.get("event") != "CarrierStats":
            return
        try:
            bank = bank_of(entry)
        except Exception:  # noqa: BLE001 - it must never stop what is sent
            logger.exception("ED-Finder: a line about the carrier's bank could not be read")
            return
        if bank is not None:
            with self.lock:
                self.each[str(entry.get("CarrierID"))] = str(entry.get("Callsign") or ""), bank

    def lines(self) -> "list[str]":
        with self.lock:
            each = list(self.each.values())
        out = []
        for sign, bank in each:
            if bank.until() - self.now() < SAID_WITHIN_WEEKS * WEEK:
                who = "Carrier %s's bank" % sign if len(each) > 1 and sign else "Your carrier's bank"
                out.append("%s lasts until about %s: %.0f M on %s, %.0f M a week" % (
                    who, day(bank.until()), bank.held, day(bank.at), bank.weekly))
        return out
