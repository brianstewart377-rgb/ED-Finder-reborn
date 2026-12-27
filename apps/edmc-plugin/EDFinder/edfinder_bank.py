"""How long the bank of your fleet carrier lasts, in EDMC's main window alone. This PC works it out
from the game's own lines and tells nobody: no line of what is sent has a place for the money
(edfinder_journal.py, ``SLIM``).

The game writes what is in the bank, and which services the carrier has, when Carrier Management
is opened (``CarrierStats``), and what is in it after money was put in or taken out
(``CarrierBankTransfer``). What each costs a week is the game's own price list, as the wiki has it:
https://elite-dangerous.fandom.com/wiki/Drake-Class_Carrier and, for those it knows, the same at
https://roguey.co.uk/elite-dangerous/fleet-carriers/cost/ (read 27 December 2026). It is taken on
Thursdays. Each jump puts 100,000 credits on top of the next payment. It is said beside the weekly cost and
not counted: this PC does not hear of the jumps asked for on another one. Nor is what the carrier earns, so it
says "about".

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import json
import logging
import os
import threading
import time
from typing import Any, Callable, NamedTuple, Optional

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


# What the game last said of each carrier, and of how many.
SETTING = "edfinder_carrier_banks"
CARRIERS_KEPT = 8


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
        # The little on top: 55.05 divided by 18.35 is 2.9999999999999996 here.
        return first + int(max(0.0, self.held) / self.weekly + 1e-6) * WEEK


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


def paid_in(entry: dict, before: Optional[Bank]) -> Optional[Bank]:
    """The game's line when money is put in or taken out: what is in the bank after it."""
    at, held = seconds_of(entry.get("timestamp")), entry.get("CarrierBalance")
    if before is None or at is None or isinstance(held, bool) or not isinstance(held, (int, float)):
        return None
    return Bank(at, held / 1e6, before.weekly)


class Banks:
    """Told by the thread that reads the journals; asked by EDMC's window. What the game last said of
    each is kept in EDMC's settings: weeks later, when the bank runs out, that is still the newest."""

    def __init__(self, config: Callable[[], Any], now: Callable[[], float] = time.time):
        self.config = config
        self.now = now
        # Held for a moment at a time.
        self.lock = threading.Lock()
        # By the carrier's number, with its call sign. None: not read yet.
        self.each: "Optional[dict[str, tuple[str, Bank]]]" = None

    def line(self, entry: dict) -> None:
        if entry.get("event") not in ("CarrierStats", "CarrierBankTransfer", "CarrierDecommission"):
            return
        try:
            with self.lock:
                self._line(str(entry["event"]), str(entry.get("CarrierID")), entry)
        except Exception:  # noqa: BLE001 - it must never stop what is sent
            logger.exception("ED-Finder: a line about the carrier's bank could not be read")

    def _line(self, kind: str, carrier: str, entry: dict) -> None:
        each = self._all()
        sign, before = each.get(carrier, ("", None))
        if kind == "CarrierDecommission":
            # A journal is read from its start when EDMC is started: this may be older than the rest.
            if before is None or (seconds_of(entry.get("timestamp")) or 0) < before.at:
                return
            del each[carrier]
        else:
            bank = bank_of(entry) if kind == "CarrierStats" else paid_in(entry, before)
            if bank is None or (before is not None and bank.at < before.at):
                return
            each.pop(carrier, None)
            each[carrier] = str(entry.get("Callsign") or sign), bank
        newest = dict(list(each.items())[-CARRIERS_KEPT:])
        self.each = newest
        self.config().set(SETTING, json.dumps({one: [sign, *bank] for one, (sign, bank) in newest.items()}, separators=(",", ":")) if newest else "")

    def _all(self) -> "dict[str, tuple[str, Bank]]":
        if self.each is None:
            self.each = {}
            try:
                for carrier, (sign, *bank) in json.loads(self.config().get_str(SETTING) or "{}").items():
                    at, held, weekly = map(float, bank)
                    if weekly > 0:
                        self.each[str(carrier)] = str(sign), Bank(at, held, weekly)
            except (ValueError, TypeError, AttributeError):
                pass  # not by this plugin
        return self.each

    def lines(self) -> "list[str]":
        with self.lock:
            each = list(self._all().values())
        out = []
        for sign, bank in each:
            left = bank.until() - self.now()
            if abs(left) >= SAID_WITHIN_WEEKS * WEEK:
                continue
            who = "Carrier %s's bank" % sign if len(each) > 1 and sign else "Your carrier's bank"
            out.append("%s %s about %s%s. It held %.0f M on %s, and the carrier costs %.0f M a week, and 0.1 M for each jump" % (
                who, "lasts until" if left > 0 else "ran out", day(bank.until()), "" if left > 0 else ", unless you paid in since",
                bank.held, day(bank.at), bank.weekly))
        return out
