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

import math
import threading
import time
from typing import Any, Callable, Optional

from edfinder_journal import about_my_carrier, seconds_of
from edfinder_panels import QUIET, Clock, Note

# From the time to leave: the jump itself, where no line says that it has landed, and
# until the next can be asked for.
JUMP_SECONDS = 60
AGAIN_SECONDS = 5 * 60
# "It can jump again" is said for so long.
SAID_SECONDS = 5 * 60
# A jump is asked for at least so long before, for how much of the wait is over where this
# PC did not hear it asked for.
ASKED_SECONDS = 15 * 60
# The note at the top of the screen comes so long before it leaves.
SOON_SECONDS = 60


def _wait(seconds: float) -> str:
    minutes = max(1, math.ceil(seconds / 60))
    hours, rest = divmod(minutes, 60)
    return "%d min" % minutes if not hours else "%d h" % hours if not rest else "%d h %d min" % (hours, rest)


def _counted(seconds: float) -> str:
    """"6:12", or "1:06:12"."""
    minutes, rest = divmod(max(0, math.ceil(seconds)), 60)
    hours, minutes = divmod(minutes, 60)
    return "%d:%02d:%02d" % (hours, minutes, rest) if hours else "%d:%02d" % (minutes, rest)


class Jump:
    def __init__(self, leaves: float, system: str, here: bool, asked: Optional[float] = None):
        self.leaves = leaves
        self.asked = leaves - ASKED_SECONDS if asked is None or asked >= leaves else asked
        # Which of its two notes have been given.
        self.noted: "set[str]" = set()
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
        number, at = str(entry.get("MarketID" if kind == "CarrierJump" else "CarrierID")), seconds_of(entry.get("timestamp"))
        if at is None:
            return
        with self.lock:
            jump = self.jumps.get(number)
            if kind == "CarrierJumpRequest":
                leaves = seconds_of(entry.get("DepartureTime"))
                if leaves is not None:
                    self.jumps[number] = Jump(leaves, str(entry.get("SystemName") or ""), True, at)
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
                number, leaves = (str(one.get("carrier_id")), seconds_of(one.get("leaves_at"))) if isinstance(one, dict) else ("", None)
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

    def _all(self) -> "list[tuple[str, Jump, str]]":
        """The soonest first, each with how it is called."""
        several = len({*self.names, *self.jumps}) > 1
        return [(number, jump, self._who(number, several))
                for number, jump in sorted(self.jumps.items(), key=lambda one: one[1].leaves)]

    def _who(self, number: str, several: bool) -> str:
        name = self.names.get(number, "")
        return "Carrier %s" % name if several and name else "Your carrier"

    def clocks(self) -> "list[Clock]":
        """The same as ``lines`` for a panel over the game, to the second."""
        out = []
        with self.lock:
            now = self.now()
            for _, jump, who in self._all():
                again = jump.leaves + AGAIN_SECONDS
                if now < jump.leaves:
                    out.append(Clock("%s leaves%s" % (who, " for %s" % jump.system if jump.system else ""), _counted(jump.leaves - now),
                                     (now - jump.asked) / (jump.leaves - jump.asked)))
                elif not jump.landed and now < jump.leaves + JUMP_SECONDS:
                    out.append(Clock("%s is jumping" % who, "", None))
                elif now < again:
                    out.append(Clock("%s can jump again" % who, _counted(again - now), (now - jump.leaves) / AGAIN_SECONDS))
                elif now < again + SAID_SECONDS:
                    out.append(Clock("%s can jump again" % who, "now", None))
        return out

    def notes(self) -> "list[Note]":
        """What has just come near: that it leaves in a minute, and that it can jump again. Each
        is given once, and not when its moment was long ago."""
        out = []
        with self.lock:
            now = self.now()
            for _, jump, who in self._all():
                again = jump.leaves + AGAIN_SECONDS
                if jump.leaves - SOON_SECONDS <= now < jump.leaves and "soon" not in jump.noted:
                    jump.noted.add("soon")
                    out.append(Note("%s leaves in a minute" % who, "For %s" % jump.system if jump.system else "", QUIET))
                if again <= now < again + SOON_SECONDS and "again" not in jump.noted:
                    jump.noted.add("again")
                    out.append(Note("%s can jump again" % who, "It is in %s" % jump.system if jump.system else "", QUIET))
        return out

    def _said(self, number: str, jump: Jump, now: float, several: bool) -> str:
        who = self._who(number, several)
        if now < jump.leaves:
            return "%s leaves in %s%s" % (who, _wait(jump.leaves - now), " for %s" % jump.system if jump.system else "")
        if not jump.landed and now < jump.leaves + JUMP_SECONDS:
            return "%s is jumping%s" % (who, " to %s" % jump.system if jump.system else "")
        again = jump.leaves + AGAIN_SECONDS
        if now < again:
            return "%s can jump again in about %s" % (who, _wait(again - now))
        return "%s can jump again" % who if now < again + SAID_SECONDS else ""
