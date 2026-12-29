"""A warning before an SRV runs out of fuel, and when its shields drop: an SRV without fuel has
no power, its shields go, and it blows up after four or five minutes with whoever sits in it, and with
every sample that was not sold. Docking it with the ship does not fill it; only "SRV Refuel" does,
made in the SRV itself (right panel, Inventory, Synthesis: one sulphur and one phosphorus).

What it goes by, all of it the game's own, on this PC:

- Status.json, which EDMC hands over as it changes (``dashboard_entry``): "In SRV" and "Shields Up"
  of its ``Flags``, "On foot" of ``Flags2``, and ``Fuel``, which in an SRV is the SRV's own tank in
  tonnes;
- the journal: ``LaunchSRV`` with the SRV's type, ``DockSRV``, ``SRVDestroyed``, ``Died``,
  ``Embark`` and ``Disembark`` with ``SRV`` true, ``Synthesis`` of fuel, and ``ShieldState``. That
  line does not say whose shields: it counts while they sit in the SRV, by the two above.

What the game writes nowhere is how much a full tank holds, and what players wrote down differs.
So the fullest reading ever seen for a type of SRV is kept, and a tank is never taken to be smaller
than ``FULL_AT_LEAST``: too large a guess only warns sooner. "Low" is a share of that, the member's
own or ``LOW_USUAL`` of a hundred.

The count runs while they sit in the SRV and waits while they are on foot, as two losses in the
game showed: five minutes in the seat without a break, and four minutes in the seat over twenty
on the clock, in and out. So four minutes are counted, and no more is promised; near its end it
says to get out, since on foot it waits. Whether a count that ran out on foot spares them is not
known, and is not said. It ends when the shields are up again, when the tank's reading goes up,
when the SRV is docked or gone, and with a death.

An SRV that is docked keeps the fuel it had, so one that was put away nearly empty comes out
nearly empty: the first reading after a launch says so. A fresh SRV's shields come up some
minutes after it leaves the ship, with a line that they are up and none before it that they were
down: nothing is made of that.

Nothing of this is sent anywhere. Status.json comes often: a reading that says nothing new is
dropped at once.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import json
import threading
import time
from typing import Any, Callable, NamedTuple, Optional

import edfinder_panels as panels

# Kept by EDMC on this PC: "no" where the member wants no warning, the share they typed, and the
# fullest tank seen of each type of SRV.
ON_SETTING, LOW_SETTING, FULL_SETTING = "edfinder_srv_warn", "edfinder_srv_low", "edfinder_srv_full"
NO = "no"
WARN = "Warn me when my SRV's fuel is low, and when its shields drop"
LOW_USUAL, LOW_LEAST, LOW_MOST = 25, 5, 90
LOW_WORDS = "Fuel is low under, %% of a full tank (empty: %d)" % LOW_USUAL

# Of Status.json's "Flags" and "Flags2", as Frontier's journal manual numbers them.
SHIELDS_UP, IN_SHIP, IN_FIGHTER, IN_SRV = 1 << 3, 1 << 24, 1 << 25, 1 << 26
ON_FOOT = 1 << 0
WATCHED = SHIELDS_UP | IN_SHIP | IN_FIGHTER | IN_SRV

# Tonnes. No tank is taken to be smaller than this; and one reading higher than the one before by
# this much is a tank that was filled, not the last figure of a reading.
FULL_AT_LEAST, RISE = 0.5, 0.01
# A tank that cannot be: a ship's reading that came with an SRV's flag.
TANK_MOST = 5.0
# From the shields' drop to the end, in the seat: the shorter of the two that were seen. With so
# few seconds left it says to get out.
SECONDS, GET_OUT_SECONDS = 240.0, 30.0
# How fast the fuel goes is said only after so long in the seat and so much burnt; and that is low
# too when it leaves fewer minutes than this.
RATE_AFTER_SECONDS, RATE_AFTER_TONNES, LOW_MINUTES = 120.0, 0.004, 10.0

AMBER, ALARM = "#ffd54a", "#ff3d2e"
WHERE = "Right panel > Inventory > Synthesis"
# The name the game gives it there, and what its plainest kind takes.
RECIPE = "SRV Refuel: 1 sulphur and 1 phosphorus"
LOW_TITLE = "SRV fuel low: make fuel"
DOWN_TITLE = "SRV shields down"
EMPTY_TITLE = "SRV fuel has run out"
IF_OUT, MAKE_NOW = "If you're out of fuel, make some now", "Make some now"
GET_OUT = "Get out now: the count waits while you are on foot"
LEFT_WORDS = "about %s of sitting in it left"
NO_TIME = "no time left"
STORED_LOW = "This SRV was put away nearly empty"
IF_OUT_ON_FOOT, MAKE_ON_FOOT = "If it's out of fuel, make some as soon as you get in", "Make some as soon as you get in"
SHIELDS, FUEL = "shields", "fuel"


def clock_words(seconds: float) -> str:
    """"4:32", and "0:00" from the end on."""
    whole = max(0, int(seconds + 0.999))
    return "%d:%02d" % divmod(whole, 60)


def minutes_words(seconds: float) -> str:
    """For a line that is not drawn again each second: "about 4 minutes of sitting in it left"."""
    minutes = max(0, int(seconds + 59) // 60)
    return NO_TIME if seconds <= 0 else LEFT_WORDS % ("%d minute%s" % (minutes, "" if minutes == 1 else "s"))


class Alert(NamedTuple):
    """What to say now. ``red``: the shields are down, or the tank is empty; else the fuel is low.
    ``left``: seconds of the count, and ``waits`` while they are on foot. ``share``: how full the
    tank is, of one; ``minutes``: how long that lasts as it went until now; ``worth``: what the
    samples on board would pay, in words; ``stored``: it left the ship with a tank that was low already."""
    red: bool
    why: str = FUEL
    left: float = 0.0
    waits: bool = False
    share: Optional[float] = None
    minutes: Optional[float] = None
    worth: str = ""
    stored: bool = False

    def title(self) -> str:
        return LOW_TITLE if not self.red else DOWN_TITLE if self.why == SHIELDS else EMPTY_TITLE

    def large(self) -> str:
        """The title with the time left, in the largest letters: what is seen first on getting back in."""
        if not self.red:
            return self.title()
        return "%s: %s" % (self.title(), NO_TIME if self.left <= 0 else "%s left" % clock_words(self.left))

    def hurry(self) -> bool:
        """Sitting in it with the count nearly over."""
        return self.red and not self.waits and self.left <= GET_OUT_SECONDS

    def what(self) -> str:
        """What to do. On foot nothing can be made: it is made in the SRV."""
        if not self.red:
            return WHERE
        if self.hurry():
            return GET_OUT
        if self.why == SHIELDS:
            return IF_OUT_ON_FOOT if self.waits else IF_OUT
        return MAKE_ON_FOOT if self.waits else MAKE_NOW

    def do(self) -> str:
        """The same, with the time left to the second."""
        if not self.red:
            return WHERE
        if self.hurry():
            return GET_OUT
        return "%s: %s" % (self.what(), NO_TIME if self.left <= 0 else LEFT_WORDS % clock_words(self.left))

    def tank(self) -> str:
        """"About 22% of a tank left, some 12 minutes"; nothing where no reading says it."""
        if self.share is None:
            return ""
        if self.red and self.share <= 0:
            return "The tank reads empty"
        said = "About %d%% of a tank left" % round(self.share * 100)
        if self.minutes is not None:
            said += ", some %d minute%s" % (round(self.minutes), "" if round(self.minutes) == 1 else "s")
        return said

    def samples(self) -> str:
        return "Samples on board: %s" % self.worth if self.worth else ""

    def line(self) -> str:
        """One line for EDMC's window, in the member's own words for it."""
        stored = STORED_LOW if self.stored else ""
        if not self.red:
            return ". ".join(filter(None, ("SRV fuel low: make fuel (right panel > Inventory > Synthesis)", stored, self.tank())))
        first = "%s. %s" % (self.title(), GET_OUT if self.hurry() else "%s: %s" % (self.what(), minutes_words(self.left)))
        return ". ".join(filter(None, (first, stored, self.tank(), self.samples())))

    def lines(self) -> "list[tuple[str, str]]":
        """For an overlay that draws plain lines: each with its colour."""
        colour = ALARM if self.red else AMBER
        return [(text, colour) for text in (self.large(), self.do(), "" if self.red else RECIPE, STORED_LOW if self.stored else "",
                                            self.tank(), self.samples()) if text]

    def panel(self) -> "Above":
        """For EDMCModernOverlay: large, with a bar that empties as the count goes."""
        panel = Above(ALARM if self.red else AMBER)
        panel.words(self.large(), panels.RED if self.red else AMBER, size=panels.HUGE)
        panel.y += 40
        for row in panels.wrapped(self.do(), panel.inner, 2, panels.LARGE):
            panel.words(row, panels.WHITE, size=panels.LARGE)
            panel.y += 29
        if self.red:
            panel.bar(self.left / SECONDS, high=8, colour=ALARM, down=2)
            panel.y += 16
        panel.lines(RECIPE if not self.red else "%s > %s" % (WHERE, RECIPE.split(":")[0]), panels.QUIET)
        if self.stored:
            panel.lines(STORED_LOW, panels.WHITE)
        panel.lines(self.tank(), panels.QUIET)
        if self.worth:
            panel.pair("Samples on board", self.worth, panels.QUIET, panels.RED)
        return panel


class Above(panels.Panel):
    """A panel at the top of the screen, in the colour of what it warns of at its edges."""

    def __init__(self, colour: str):
        super().__init__(panels.NOTE_WIDTH)
        self.colour = colour

    def high(self) -> int:
        return self.y + 8

    def drawn(self, prefix: str, left: int, top: int, solid: int = panels.SOLID_USUAL) -> "dict[str, Any]":
        """As every panel, but for the frame and the bar at its left, which say how bad it is. No less
        solid than the strips behind words: it must be read over anything."""
        out = super().drawn(prefix, left, top, max(solid, panels.STRIP_SOLID))
        for number, (name, item) in enumerate(list(out.items())[:2]):
            out[name] = item._replace(colour=self.colour, **({"fill": self.colour, "wide": 6} if number else {}))
        return out


def as_share(text: Any) -> Optional[int]:
    """What a member typed for "low", of a hundred; None when it is no such figure."""
    text = str(text or "").strip().rstrip("%").strip()
    return int(text) if text.isascii() and text.isdigit() and LOW_LEAST <= int(text) <= LOW_MOST else None


class Srv:
    """Told by EDMC's main thread, of Status.json and of the journal; asked by the thread that draws
    over the game. ``changed`` is called, on the thread that told, when there is something else to say."""

    def __init__(self, config: Callable[[], Any], clock: Callable[[], float] = time.monotonic,
                 changed: Callable[[], None] = lambda: None):
        self.config = config
        self.clock = clock
        self.changed = changed
        self.lock = threading.Lock()
        # The member's choices, read once and when they are changed: not at every reading.
        self.wanted = True
        self.low = LOW_USUAL / 100
        self.fullest: "dict[str, float]" = {}
        self.read_choices()
        # What Status.json last said of what counts here: the same again is dropped.
        self.seen: Any = None
        # In the SRV's seat; on foot; and whether the SRV is out of the ship at all.
        self.inside = False
        self.on_foot = False
        self.out = False
        self.kind = ""
        # The tank's last reading, in tonnes; None until one came since the SRV left the ship.
        self.fuel: Optional[float] = None
        # The next reading is of a tank that was filled this moment.
        self.filled = False
        # The next reading is the first since it left the ship; and that one was low already.
        self.fresh = False
        self.stored = False
        # The "Shields Up" of the last reading in this seat; None until one came.
        self.shields: Optional[bool] = None
        # Seconds in the seat, until ``since``, from which they are sitting in it now.
        self.sat = 0.0
        self.since: Optional[float] = None
        # A reading to measure from: its tonnes, and the seconds in the seat then.
        self.mark: "Optional[tuple[float, float]]" = None
        # Why it is red, and the seconds that were left when they last sat down or it began.
        self.why = ""
        self.left = 0.0
        self.said: Any = None

    # -- the member's choices; EDMC's main thread

    def read_choices(self) -> None:
        config = self.config()
        self.wanted = config.get_str(ON_SETTING) != NO
        share = as_share(config.get_str(LOW_SETTING))
        self.low = (LOW_USUAL if share is None else share) / 100
        try:
            kept = json.loads(config.get_str(FULL_SETTING) or "{}")
            self.fullest = {str(kind)[:60]: float(tonnes) for kind, tonnes in kept.items()
                            if isinstance(tonnes, (int, float)) and not isinstance(tonnes, bool) and 0 < tonnes <= TANK_MOST}
        except (ValueError, AttributeError):
            self.fullest = {}

    def on(self) -> bool:
        return self.wanted

    def low_typed(self) -> str:
        return self.config().get_str(LOW_SETTING) or ""

    def choose(self, on: bool, low: str) -> None:
        """A share that cannot be used is not kept: the box is then empty, and says which counts."""
        config = self.config()
        config.set(ON_SETTING, "" if on else NO)
        config.set(LOW_SETTING, str(as_share(low)) if as_share(low) is not None else "")
        with self.lock:
            self.read_choices()
        self._tell()

    # -- what the game writes; EDMC's main thread

    def status(self, entry: Any) -> None:
        """Status.json, as EDMC read it. Next to nothing is done for one that says nothing new."""
        if not self.wanted or not isinstance(entry, dict):
            return
        flags, fuel = entry.get("Flags"), entry.get("Fuel")
        if not isinstance(flags, int):
            return
        on_foot = entry.get("Flags2")
        on_foot = bool(on_foot & ON_FOOT) if isinstance(on_foot, int) else False
        tonnes = None
        if flags & IN_SRV and isinstance(fuel, dict):
            # The SRV's tank is the one of the two that is not 0.
            main, reservoir = fuel.get("FuelMain"), fuel.get("FuelReservoir")
            if all(isinstance(one, (int, float)) and not isinstance(one, bool) for one in (main, reservoir)):
                tonnes = main + reservoir
        seen = (flags & WATCHED, on_foot, tonnes)
        if seen == self.seen:
            return
        self.seen = seen
        with self.lock:
            self._status(flags, on_foot, tonnes, self.clock())
        self._tell()

    def _status(self, flags: int, on_foot: bool, tonnes: Optional[float], now: float) -> None:
        inside = bool(flags & IN_SRV)
        self._sits(inside, now)
        self.on_foot = on_foot
        if not inside:
            return
        self.out = True
        up, before = bool(flags & SHIELDS_UP), self.shields
        self.shields = up
        # Only a change seen in this seat counts: a flag that is the ship's, or that the game leaves as
        # it was, begins and ends nothing.
        if before is True and not up:
            self._begin(SHIELDS, now)
        elif before is False and up:
            self._over()
        if tonnes is not None and 0 <= tonnes <= TANK_MOST:
            self._reads(tonnes, now)

    def _reads(self, tonnes: float, now: float) -> None:
        before, self.fuel = self.fuel, tonnes
        if self.filled or (before is not None and tonnes > before + RISE):
            # Made, or filled by a station: whatever was counted is over, and the burning is measured anew.
            self.filled, self.mark, self.stored = False, None, False
            self._over()
        if tonnes > self.fullest.get(self.kind, 0.0):
            # Seldom: only a reading above every one before it.
            self.fullest[self.kind] = tonnes
            self.config().set(FULL_SETTING, json.dumps(self.fullest, sort_keys=True))
        if self.fresh:
            self.fresh, self.stored = False, tonnes / self.full() < self.low
        if self.mark is None:
            self.mark = (tonnes, self._sat(now))
        if tonnes <= 0 and before and not self.why:
            self._begin(FUEL, now)

    def entry(self, entry: Any) -> None:
        """A line of the journal, as EDMC hands it over."""
        if not self.wanted or not isinstance(entry, dict):
            return
        event = entry.get("event")
        if event not in ("LaunchSRV", "DockSRV", "SRVDestroyed", "Died", "ShieldState", "Embark", "Disembark", "Synthesis", "Shutdown"):
            return
        with self.lock:
            self._entry(event, entry, self.clock())
        self._tell()

    def _entry(self, event: str, entry: dict, now: float) -> None:
        if event == "LaunchSRV":
            self._gone(now)
            self.out, self.fresh, self.kind = True, True, str(entry.get("SRVType") or "")[:60]
            self._sits(entry.get("PlayerControlled") is not False, now)
        elif event in ("DockSRV", "SRVDestroyed", "Died"):
            self._gone(now)
        elif event == "ShieldState" and self.inside:
            # Status.json's flag is left as it last read: only its own change counts for it.
            if entry.get("ShieldsUp") is False:
                self._begin(SHIELDS, now)
            elif entry.get("ShieldsUp") is True:
                self._over()
        elif event in ("Embark", "Disembark"):
            if entry.get("SRV") is True:
                self.out = True
                self._sits(event == "Embark", now)
                self.on_foot = event == "Disembark"
            else:
                self._sits(False, now)
                self.on_foot = event == "Disembark"
        elif event == "Synthesis" and self.inside and str(entry.get("Name") or "").startswith("Fuel"):
            self.filled, self.mark = True, None
            self._over()
        elif event == "Shutdown":
            self._sits(False, now)
            self.on_foot = False

    # -- the state

    def _sat(self, now: float) -> float:
        return self.sat + (now - self.since if self.since is not None else 0.0)

    def _sits(self, inside: bool, now: float) -> None:
        """They sat down in the SRV, or left its seat: the count goes on, or waits."""
        if inside == self.inside:
            return
        if inside:
            self.since, self.shields = now, None
        else:
            gone = now - self.since if self.since is not None else 0.0
            self.sat += gone
            if self.why:
                self.left = max(0.0, self.left - gone)
            self.since = None
        self.inside = inside

    def _begin(self, why: str, now: float) -> None:
        if self.why:
            return
        self.why, self.left = why, SECONDS
        if self.inside:
            # Counted from now, and not from when they sat down.
            self.sat, self.since = self._sat(now), now

    def _over(self) -> None:
        self.why, self.left = "", 0.0

    def _gone(self, now: float) -> None:
        """The SRV is in the ship again, or is no more: the next one is another matter."""
        self._sits(False, now)
        self._over()
        self.out, self.on_foot, self.fuel, self.mark, self.filled, self.sat = False, False, None, None, False, 0.0
        self.fresh = self.stored = False

    def full(self) -> float:
        return max(FULL_AT_LEAST, self.fullest.get(self.kind, 0.0))

    def _minutes(self, now: float) -> Optional[float]:
        """How long the tank lasts as it went since ``mark``; None until enough was seen."""
        if self.mark is None or self.fuel is None:
            return None
        burnt, sat = self.mark[0] - self.fuel, self._sat(now) - self.mark[1]
        if burnt < RATE_AFTER_TONNES or sat < RATE_AFTER_SECONDS:
            return None
        return self.fuel / (burnt / sat) / 60

    def warning(self, worth: Callable[[], str] = lambda: "") -> Optional[Alert]:
        """What to say now; None for nothing. ``worth`` is asked only while it is red."""
        with self.lock:
            if not self.wanted:
                return None
            now = self.clock()
            share = None if self.fuel is None else min(1.0, self.fuel / self.full())
            if self.why:
                left = self.left - (now - self.since if self.inside and self.since is not None else 0.0)
                found = Alert(True, self.why, max(0.0, left), not self.inside, share, stored=self.stored)
            else:
                minutes = self._minutes(now)
                near = self.inside or (self.out and self.on_foot)
                if not near or share is None or (share >= self.low and (minutes is None or minutes >= LOW_MINUTES)):
                    return None
                found = Alert(False, share=share, minutes=minutes, stored=self.stored)
        return found._replace(worth=worth()) if found.red else found

    def _tell(self) -> None:
        """Only when what is said has changed, but for the seconds of the count."""
        found = self.warning()
        said = None if found is None else (found.red, found.why, found.waits, found.tank(), found.stored)
        if said != self.said:
            self.said = said
            self.changed()
