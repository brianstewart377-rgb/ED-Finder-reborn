"""A clock for the member's own fleet carriers: when one leaves, and when it can jump
again. In EDMC's main window and over the game.

What it goes by: the game's own lines on this PC, of every commander played here (a jump
asked for says when the carrier leaves; one called off ends that); and for a jump that was asked for on another PC what ED-Finder says with its
answer about the stops. Nothing is asked or sent for it. ED-Finder knows of that jump only
if "Tell ED-Finder where my fleet carrier is" is ticked on the other PC.

The game writes no line for the wait after a jump. Measured in December 2026, over 273
jumps and the request after each: the next was asked for 4 minutes 58 seconds after the
time to leave at the earliest. So it is five minutes from then, whatever line comes, and
said with "about". The carrier lands about a minute after it left: a commander aboard has
the game's CarrierJump line then. CarrierLocation is mostly written at the second that it
leaves, and says nothing of the landing.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import calendar
import math
import threading
import time
from typing import Any, Callable, Optional

from edfinder_journal import JOURNAL_TIME, about_my_carrier

# From the time to leave: the jump itself, where no line says that it has landed, and
# until the next can be asked for.
JUMP_SECONDS = 60
AGAIN_SECONDS = 5 * 60
# "It can jump again" is said for so long.
SAID_SECONDS = 5 * 60


def _seconds(value: Any) -> Optional[float]:
    """A time as the game writes it, or as ED-Finder does ("2026-12-25T20:00:00+00:00")."""
    text = value.replace("+00:00", "Z") if isinstance(value, str) else ""
    if not JOURNAL_TIME.fullmatch(text):
        return None
    try:
        return float(calendar.timegm(time.strptime(text, "%Y-%m-%dT%H:%M:%SZ")))
    except ValueError:
        return None


def _wait(seconds: float) -> str:
    minutes = max(1, math.ceil(seconds / 60))
    hours, rest = divmod(minutes, 60)
    return "%d min" % minutes if not hours else "%d h" % hours if not rest else "%d h %d min" % (hours, rest)


class Jump:
    def __init__(self, leaves: float, system: str, here: bool):
        self.leaves = leaves
        self.system = system
        # Whether it was asked for on this PC.
        self.here = here
        self.landed = False


class Carriers:
    """Told by the thread that reads the journals and by the one that asks for the stops;
    ``lines`` is called from any."""

    def __init__(self, now: Callable[[], float] = time.time):
        self.now = now
        self.lock = threading.Lock()
        self.names: "dict[str, str]" = {}
        self.jumps: "dict[str, Jump]" = {}
        # When a jump that was called off here was to leave: ED-Finder may say it once more.
        self.off: "dict[str, float]" = {}

    def line(self, entry: dict) -> None:
        """A line of the game's, of a file that it is writing."""
        kind = entry.get("event")
        if kind == "CarrierStats" and entry.get("CarrierType", "FleetCarrier") == "FleetCarrier" and entry.get("Callsign"):
            with self.lock:
                self.names[str(entry.get("CarrierID"))] = str(entry["Callsign"])
            return
        if kind != "CarrierJump" and not about_my_carrier(entry):
            return
        number, at = str(entry.get("MarketID" if kind == "CarrierJump" else "CarrierID")), _seconds(entry.get("timestamp"))
        if at is None:
            return
        with self.lock:
            jump = self.jumps.get(number)
            if kind == "CarrierJumpRequest":
                leaves = _seconds(entry.get("DepartureTime"))
                if leaves is not None:
                    self.jumps[number] = Jump(leaves, str(entry.get("SystemName") or ""), True)
            elif jump is None:
                return
            elif kind == "CarrierJumpCancelled":
                self.off[number] = jump.leaves
                del self.jumps[number]
            elif kind == "CarrierJump" and at >= jump.leaves:
                jump.landed = True

    def told(self, jumps: Any) -> None:
        """What ED-Finder says of the jumps the member's carriers are about to make. Nothing
        from one that does not say; and what cannot be read is left out."""
        if not isinstance(jumps, list):
            return
        with self.lock:
            named = set()
            for one in jumps:
                number, leaves = (str(one.get("carrier_id")), _seconds(one.get("leaves_at"))) if isinstance(one, dict) else ("", None)
                if leaves is None:
                    continue
                named.add(number)
                if one.get("callsign"):
                    self.names[number] = str(one["callsign"])
                known = self.jumps.get(number)
                if self.off.get(number) != leaves and (known is None or known.leaves < leaves or (
                        not known.here and known.leaves != leaves)):
                    self.jumps[number] = Jump(leaves, str(one.get("system_name") or ""), False)
            for number, jump in list(self.jumps.items()):
                if not jump.here and number not in named and self.now() < jump.leaves:
                    del self.jumps[number]  # called off, on the other PC

    def lines(self) -> "list[str]":
        """One for each carrier that is about to jump or has just jumped, the soonest first."""
        with self.lock:
            now = self.now()
            known = len({*self.names, *self.jumps})
            found = [(jump.leaves, self._said(number, jump, now, known > 1)) for number, jump in self.jumps.items()]
        return [said for _, said in sorted(found) if said]

    def _said(self, number: str, jump: Jump, now: float, several: bool) -> str:
        name = self.names.get(number, "")
        who = "Carrier %s" % name if several and name else "Your carrier"
        if now < jump.leaves:
            return "%s leaves in %s%s" % (who, _wait(jump.leaves - now), " for %s" % jump.system if jump.system else "")
        if not jump.landed and now < jump.leaves + JUMP_SECONDS:
            return "%s is jumping%s" % (who, " to %s" % jump.system if jump.system else "")
        again = jump.leaves + AGAIN_SECONDS
        if now < again:
            return "%s can jump again in about %s" % (who, _wait(again - now))
        return "%s can jump again" % who if now < again + SAID_SECONDS else ""
