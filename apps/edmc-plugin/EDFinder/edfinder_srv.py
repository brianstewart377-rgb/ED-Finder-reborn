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
- EDMC's own count of the raw materials in the hold, handed over with each line of the journal:
  of it only the two that SRV Refuel takes (``NEEDS``), to say whether fuel can be made.

What the game writes nowhere is how much a full tank holds. A Scorpion's reads ``FULL_KNOWN``
when it is full, as one player read it in the game. For a type that is not in that list the fullest
reading ever seen is kept, and its tank is never taken to be smaller than ``FULL_AT_LEAST``: too
large a guess only warns sooner. As the game switches between the ship and the SRV, the ship's
tank can come with the SRV's flag: a reading above a known full tank is not the SRV's and nothing
goes by it, and of a type that is not known the fullest reading is taken back when the next one
is far under it at one step. "Low" is a share of a full tank: the member's own, or with the box
empty ``LOW_TONNES`` of a Scorpion's tank, so that a Scorpion is low at exactly that reading: a
quiet line that can stand for an hour. "Nearly gone" is a smaller share, theirs or ``RED_TONNES``
of a Scorpion's tank: large and red, but with no count, which begins only when the shields drop or
the tank reads empty.

How long the fuel lasts goes by how fast the reading really fell over the last minutes in the seat
(``WINDOW_SECONDS``), so that driving after standing, or standing after driving, shows soon. A tank
that is filled starts the measuring again, and so does a fall of more than ``FALL`` of a tank
from one reading to the next, which is no burning. Until enough was measured it is a first guess, and says
so: ``PARKED_TONNES_AN_HOUR``, or ``PREMIUM_TONNES_AN_HOUR`` where the fuel last made in this SRV
was the premium kind (the journal's ``Synthesis`` with the name "Fuel Premium"). Both are what one
player read off a parked Scorpion. Docking does not fill the tank, so the premium fuel is still in
it afterwards: it is forgotten when other fuel is made, when the SRV is destroyed, with a death,
and when the SRV that leaves the ship has another type or another ``ID`` than the one that was
docked, of which nothing is known.

The count runs while they sit in the SRV and waits while they are on foot, as two losses in the
game showed: five minutes in the seat without a break, and four minutes in the seat over twenty
on the clock, in and out. So four minutes are counted, and no more is promised; near its end it
says to get out. On foot the samples are safe: they can walk to the ship and leave the SRV behind.
It ends when the shields are up again, when the tank's reading goes up,
when the SRV is docked or gone, and with a death.
A count that has stood at its end in the seat for ``LONG_OVER_SECONDS`` is
no longer shown: the game stopped writing, or it would have said that the SRV is gone.

An SRV that is docked keeps the fuel it had, so one that was put away nearly empty comes out
nearly empty: the first reading after a launch says so. A fresh SRV's shields come up some
minutes after it leaves the ship, with a line that they are up and none before it that they were
down: nothing is made of that.

Shields drop from a knock too. So what is said goes by the tank's reading: low or empty, it is
out of fuel and the count is shown; well above low, one quiet line says that the fuel is fine;
not known, it says to check, with the count.

Nothing of this is sent anywhere. Status.json comes often: a reading that says nothing new is
dropped at once.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import json
import threading
import time
from collections import deque
from typing import Any, Callable, NamedTuple, Optional

import edfinder_panels as panels

# Kept by EDMC on this PC: "no" where the member wants no warning, the share they typed, and the
# fullest tank seen of each type of SRV.
ON_SETTING, LOW_SETTING, FULL_SETTING = "edfinder_srv_warn", "edfinder_srv_low", "edfinder_srv_full"
RED_SETTING = "edfinder_srv_red"
NO = "no"
WARN = "Warn me when my SRV's fuel is low, and when its shields drop"
LOW_LEAST, LOW_MOST = 5, 90
RED_LEAST, RED_MOST = 1, 50
# Tonnes, as Status.json reads them. A full tank of each type that was read in the game, by the
# name the journal's LaunchSRV gives the type: the Scorpion's.
SCORPION_FULL = 0.45
FULL_KNOWN = {"combat_multicrew_srv_01": SCORPION_FULL}
# With the boxes empty a Scorpion is low at this reading or under, and nearly gone at this one:
# about half of its tank and about a ninth. Kept as shares of a tank, so that another type of SRV
# is low at the same share of its own.
LOW_TONNES, RED_TONNES = 0.22, 0.05
LOW_USUAL, RED_USUAL = LOW_TONNES / SCORPION_FULL, RED_TONNES / SCORPION_FULL
LOW_WORDS = "Low under, %% of a tank (empty: %d)" % round(LOW_USUAL * 100)
RED_WORDS = "Nearly gone under, %% (empty: %d)" % round(RED_USUAL * 100)

# Of Status.json's "Flags" and "Flags2", as Frontier's journal manual numbers them.
SHIELDS_UP, IN_SHIP, IN_FIGHTER, IN_SRV = 1 << 3, 1 << 24, 1 << 25, 1 << 26
ON_FOOT = 1 << 0
WATCHED = SHIELDS_UP | IN_SHIP | IN_FIGHTER | IN_SRV

# Tonnes. No tank of a type that is not in FULL_KNOWN is taken to be smaller than this; and one
# reading higher than the one before by this much is a tank that was filled, not the last figure
# of a reading.
FULL_AT_LEAST, RISE = SCORPION_FULL, 0.01
# And one reading lower than the one before by more than this share of a full tank is no fuel that
# was burnt: the reading before it was not of this tank.
FALL = 0.1
# A tank that cannot be: a ship's reading that came with an SRV's flag.
TANK_MOST = 5.0
# From the shields' drop to the end, in the seat: the shorter of the two that were seen. With so
# few seconds left it says to get out.
SECONDS, GET_OUT_SECONDS = 240.0, 30.0
# A count that has stood at its end in the seat for so long is no longer shown: the game would
# have written long since that the SRV is gone, so it is the game that stopped writing.
LONG_OVER_SECONDS = 60.0
# How fast the fuel goes is measured only after so long in the seat and so much burnt; and that is
# low too when it leaves fewer minutes than this.
RATE_AFTER_SECONDS, RATE_AFTER_TONNES, LOW_MINUTES = 120.0, 0.001, 10.0
# It is measured over the last so many seconds in the seat, and not since the launch: what the SRV
# burns now, driving or standing, with this fuel.
WINDOW_SECONDS = 180.0
# The first guess, until that much was measured: what a parked Scorpion burnt for one player, with
# ordinary fuel and with the premium kind.
PARKED_TONNES_AN_HOUR, PREMIUM_TONNES_AN_HOUR = 0.19, 0.07
# The journal's name for the premium kind, in its Synthesis line.
PREMIUM_FUEL = "Fuel Premium"

AMBER, ALARM = "#ffd54a", "#ff3d2e"
# What is said: the fuel is low; the shields are down and the tank is fine; the shields are down
# or the tank reads empty, and the tank is low; the shields are down and no reading says how the
# tank is.
LOW, KNOCK, OUT, CHECK = "low", "knock", "out", "check"
# The journal's lines that are read.
EVENTS = frozenset({"LaunchSRV", "DockSRV", "SRVDestroyed", "Died", "ShieldState", "Embark", "Disembark", "Synthesis", "Shutdown"})
# And before any of the shields: so little fuel that it is large and red, with no count yet.
NEARLY = "nearly"
WHERE = "Right panel > Inventory > Synthesis"
# The name the game gives it there, and what its plainest kind takes.
NEEDS = (("sulphur", 1), ("phosphorus", 1))
TAKES = " and ".join("%d %s" % (count, name) for name, count in NEEDS)
RECIPE = "SRV Refuel: %s" % TAKES
# With what EDMC counts of those in the hold: all that it takes is there, or one of them is not.
HAVE = "You have %s"
LACK = "You have %s: SRV Refuel needs " + TAKES
LOW_TITLE = "SRV fuel low: make fuel (right panel > Inventory > Synthesis)"
NEARLY_TITLE = "SRV FUEL NEARLY GONE"
MINUTES_LEFT = "about %d minute%s left"
ENOUGH = ", enough for some %d minute%s"
# The same where the minutes are the first guess and nothing was measured yet: no longer, so that
# each still has its one row.
MINUTES_GUESSED = "up to %d minute%s left"
ENOUGH_GUESSED = ", enough for up to %d minute%s"
# And where that rounds to no minute at all, measured or guessed: "about 0 minutes" says nothing.
UNDER_A_MINUTE = "under a minute"
MINUTES_UNDER, ENOUGH_UNDER = UNDER_A_MINUTE + " left", ", enough for " + UNDER_A_MINUTE
STORED_LOW = "This SRV was put away nearly empty"
KNOCK_LINE = "SRV shields down. Fuel is fine (%d%% of a tank)"
KNOCK_LOW_LINE = "SRV shields down. Fuel is low but not out (%d%% of a tank)"
OUT_TITLE, OUT_ON_FOOT = "SRV OUT OF FUEL: %s until it blows up", "SRV out of fuel. Timer stopped: %s left"
CHECK_TITLE, CHECK_ON_FOOT = "SRV shields down: check its fuel", "SRV shields down. Timer stopped: %s left"
GET_OUT_TITLE = "GET OUT NOW: %s until the SRV blows up"
MAKE = "Make fuel now: right panel > Inventory > Synthesis > SRV Refuel"
WALK = "Or get out and walk to your ship. The timer stops while you are on foot."
# The same where no fuel can be made: there is no "or".
WALK_ONLY = "Get out and walk to your ship. The timer stops while you are on foot."
STAY_OUT = "Do not get back in unless you make fuel at once"
SAFE = "Walk to your ship: your samples are safe on foot"
GET_OUT_LINE = "The timer stops while you are on foot. Walk to your ship."
IF_EMPTY = "If the tank is empty the SRV blows up in %s"
IF_EMPTY_ON_FOOT = "If the tank is empty, do not get back in unless you make fuel at once"
SHIELDS, FUEL = "shields", "fuel"
# A panel at the top is given by the middle of the overlay's canvas, which is 1280 across: a box that
# reaches past the canvas is cut there, as the real overlay was seen to do. So no wider than this.
ABOVE_WIDEST = 620


def clock_words(seconds: float) -> str:
    """"3:32", and "0:00" from the end on."""
    whole = max(0, int(seconds + 0.999))
    return "%d:%02d" % divmod(whole, 60)


class Alert(NamedTuple):
    """What to say now, each line so that it is understood by itself. ``kind``: LOW, KNOCK, OUT or
    CHECK. ``left``: seconds of the count, and ``waits`` while they are on foot. ``share``: how full
    the tank is, of one; ``minutes``: how long that lasts, and ``guessed`` where that is the first
    guess and not what was measured; ``worth``: what the samples on board would pay, in words;
    ``stored``: it left the ship with a tank that was low already; ``have``: how many they have of
    each material in ``NEEDS``, in that order, or None where EDMC did not say."""
    kind: str
    left: float = 0.0
    waits: bool = False
    share: Optional[float] = None
    minutes: Optional[float] = None
    worth: str = ""
    stored: bool = False
    # Of a knock: the tank is above the member's "low" too.
    fine: bool = True
    guessed: bool = False
    have: "Optional[tuple[int, ...]]" = None

    @property
    def red(self) -> bool:
        return self.kind in (NEARLY, OUT, CHECK)

    @property
    def counts(self) -> bool:
        """A count to the end runs, or waits."""
        return self.kind in (OUT, CHECK)

    def hurry(self) -> bool:
        """In the seat with the count nearly over."""
        return self.counts and not self.waits and self.left <= GET_OUT_SECONDS

    def lasts(self) -> str:
        """"about 16 minutes left", for the red title."""
        return self._minutes(MINUTES_LEFT, MINUTES_GUESSED, MINUTES_UNDER)

    def _minutes(self, measured: str, guessed: str, under: str) -> str:
        if self.minutes is None:
            return ""
        whole = round(self.minutes)
        return under if whole < 1 else (guessed if self.guessed else measured) % (whole, "" if whole == 1 else "s")

    def lacks(self) -> bool:
        """They are known not to have what SRV Refuel takes."""
        return self.have is not None and any(count < need for count, (_, need) in zip(self.have, NEEDS, strict=True))

    def materials(self) -> str:
        """"You have sulphur 291, phosphorus 282", or which of them they have none of; nothing where
        EDMC did not say."""
        if self.have is None:
            return ""
        if self.lacks():
            return LACK % " and ".join("no %s" % name for count, (name, need) in zip(self.have, NEEDS, strict=True) if count < need)
        return HAVE % ", ".join("%s %d" % (name, count) for count, (name, _) in zip(self.have, NEEDS, strict=True))

    def title(self) -> str:
        """In the largest letters, with the time left: what is seen first on getting back in."""
        left = clock_words(self.left)
        if self.kind == LOW:
            return LOW_TITLE
        if self.kind == KNOCK:
            return (KNOCK_LINE if self.fine else KNOCK_LOW_LINE) % round((self.share or 0.0) * 100)
        if self.kind == NEARLY:
            return ": ".join(filter(None, (NEARLY_TITLE, self.lasts())))
        if self.hurry():
            return GET_OUT_TITLE % left
        if self.kind == OUT:
            return OUT_ON_FOOT % left if self.waits else OUT_TITLE % left
        return CHECK_ON_FOOT % left if self.waits else CHECK_TITLE

    def do(self) -> "tuple[str, ...]":
        """What to do, a line for each thing."""
        lacks, has = self.lacks(), self.materials()
        if self.kind == KNOCK:
            return ()
        if self.kind == LOW:
            # Quiet, and said early: there is time to fetch what is missing.
            return (has,) if lacks else ()
        if self.kind == NEARLY:
            return (has,) if lacks else tuple(filter(None, (MAKE, RECIPE, has)))
        if self.hurry():
            return (GET_OUT_LINE,)
        # "Make fuel now" is not said to somebody who cannot: what they lack, and the other way out.
        make = (has, WALK_ONLY) if lacks else tuple(filter(None, (MAKE, has, WALK)))
        if self.kind == OUT:
            return tuple(filter(None, (STAY_OUT, has if lacks else "", SAFE))) if self.waits else make
        return tuple(filter(None, (IF_EMPTY_ON_FOOT, has if lacks else "", SAFE))) if self.waits else (IF_EMPTY % clock_words(self.left), *make)

    def tank(self) -> str:
        """"About 22% of a tank of fuel left, enough for some 12 minutes"; nothing where no reading
        says it, or the title has said it, or a count runs or waits: under "SRV OUT OF FUEL" a
        share of a tank that is left reads as the opposite."""
        if self.share is None or self.kind == KNOCK or self.counts:
            return ""
        if self.share <= 0:
            return "The SRV's fuel tank reads empty"
        said = "About %d%% of a tank of fuel left" % round(self.share * 100)
        if self.kind == LOW:
            said += self._minutes(ENOUGH, ENOUGH_GUESSED, ENOUGH_UNDER)
        return said

    def samples(self) -> str:
        return "Samples on board: %s" % self.worth if self.worth else ""

    def after(self) -> "tuple[str, ...]":
        """Below what to do: how the tank came to be so, and what it reads."""
        return tuple(filter(None, (STORED_LOW if self.stored else "", self.tank())))

    def line(self) -> str:
        """One line for EDMC's window, in the same words."""
        said = (self.title(), *self.do(), *self.after(), self.samples())
        return ". ".join(one.rstrip(".") for one in said if one)

    def lines(self) -> "list[tuple[str, str]]":
        """For an overlay that draws plain lines: each with its colour."""
        colour = ALARM if self.red else AMBER
        return [(text, colour) for text in (self.title(), *self.do(), *self.after(), self.samples()) if text]

    def panel(self) -> "Above":
        """For EDMCModernOverlay: the title in the largest letters, and for a count a bar that empties.
        As wide as its longest line, up to ``ABOVE_WIDEST``."""
        colour = panels.RED if self.red else AMBER
        # Low fuel can stand there for an hour: small and quiet, in two rows. The rest is large.
        size = panels.NORMAL if self.kind == LOW else panels.LARGE if self.kind == KNOCK else panels.HUGE
        needed = max([panels.wide(self.title(), size), *(panels.wide(row) for row in (*self.do(), *self.after()))])
        panel = Above(ALARM if self.red else AMBER, min(ABOVE_WIDEST, max(panels.NOTE_WIDTH, needed + 2 * panels.PAD + 2)))
        for row in panels.wrapped(self.title(), panel.inner, 2, size):
            panel.words(row, colour, size=size)
            panel.y += {panels.HUGE: 40, panels.LARGE: 29}.get(size, panels.ROW)
        if self.counts:
            panel.bar(self.left / SECONDS, high=8, colour=ALARM, down=2)
            panel.y += 16
        for text in self.do():
            panel.lines(text, panels.WHITE, 2)
        for text in self.after():
            panel.lines(text, panels.WHITE if text == STORED_LOW else panels.QUIET, 2)
        if self.worth:
            panel.pair("Samples on board", self.worth, panels.QUIET, panels.RED)
        return panel


class Above(panels.Panel):
    """A panel at the top of the screen, in the colour of what it warns of at its edges."""

    def __init__(self, colour: str, width: int = panels.NOTE_WIDTH):
        super().__init__(width)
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


def as_share(text: Any, least: int = LOW_LEAST, most: int = LOW_MOST) -> Optional[int]:
    """What a member typed for "low" or for "nearly gone", of a hundred; None when it is no such figure."""
    text = str(text or "").strip().rstrip("%").strip()
    return int(text) if text.isascii() and text.isdigit() and least <= int(text) <= most else None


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
        self.low = LOW_USUAL
        self.nearly = RED_USUAL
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
        # Of a type whose full tank is not known, where the last reading was its fullest ever: what
        # the fullest was before it, and whether that reading was the first since the launch.
        self.lifted: "Optional[tuple[float, bool]]" = None
        # The "Shields Up" of the last reading in this seat; None until one came.
        self.shields: Optional[bool] = None
        # Seconds in the seat, until ``since``, from which they are sitting in it now.
        self.sat = 0.0
        self.since: Optional[float] = None
        # The readings since they last sat down or the tank was filled, each with the seconds in the
        # seat then: the newest, and one that is ``WINDOW_SECONDS`` old. And what those last gave, in
        # tonnes a second: None until enough was measured since the tank was last filled.
        self.readings: "deque[tuple[float, float]]" = deque()
        self.rate: Optional[float] = None
        # The fuel last made in this SRV was the premium kind; and which SRV that is, by the ID the
        # journal gives it at the launch: None where it gave none.
        self.premium = False
        self.ident: Optional[int] = None
        # How many they have of each material in ``NEEDS``, as EDMC counts them; None until it said.
        self.have: "Optional[tuple[int, ...]]" = None
        # Why it is red, and the seconds that were left when they last sat down or it began.
        self.why = ""
        self.left = 0.0
        self.said: Any = None

    # -- the member's choices; EDMC's main thread

    def read_choices(self) -> None:
        config = self.config()
        self.wanted = config.get_str(ON_SETTING) != NO
        share = as_share(config.get_str(LOW_SETTING))
        self.low = LOW_USUAL if share is None else share / 100
        share = as_share(config.get_str(RED_SETTING), RED_LEAST, RED_MOST)
        # Never above "low": it is the worse of the two.
        self.nearly = min(self.low, RED_USUAL if share is None else share / 100)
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

    def red_typed(self) -> str:
        return self.config().get_str(RED_SETTING) or ""

    def choose(self, on: bool, low: str, red: str = "") -> None:
        """A share that cannot be used is not kept: the box is then empty, and says which counts."""
        config = self.config()
        config.set(ON_SETTING, "" if on else NO)
        config.set(LOW_SETTING, str(as_share(low)) if as_share(low) is not None else "")
        config.set(RED_SETTING, str(as_share(red, RED_LEAST, RED_MOST)) if as_share(red, RED_LEAST, RED_MOST) is not None else "")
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
        known = FULL_KNOWN.get(self.kind)
        if known is not None and tonnes > known + RISE:
            # More than a full tank of this type holds: the ship's tank, read with the SRV's flag as
            # the game switches between the two. Not this SRV's fuel, so nothing goes by it. Only
            # written down, should FULL_KNOWN ever be found wrong.
            self._fuller(tonnes)
            if self.filled:
                # Fuel was made this moment, and this may be the tank after it, fuller than a full
                # one was ever read: what it read before is no longer so. Nothing is said until a
                # reading comes that is the SRV's.
                self.fuel, self.stored = None, False
            return
        before, lifted, self.lifted = self.fuel, self.lifted, None
        if lifted is not None and tonnes == before:
            # The same reading again, with another flag: it says nothing about the one before.
            self.lifted = lifted
        if lifted is not None and before is not None and before - tonnes > FALL * self.full():
            # A type whose full tank is not known: the reading before was the fullest ever seen of
            # it, and this one is far under it at one step. That was the ship's tank too: it is not
            # kept as this type's full tank, and this reading is the first of this SRV.
            before, self.fresh = None, lifted[1]
            self.fullest.pop(self.kind, None)
            if lifted[0]:
                self.fullest[self.kind] = lifted[0]
            self._keep()
            self._anew()
        self.fuel = tonnes
        if self.filled or (before is not None and tonnes > before + RISE):
            # Made, or filled by a station: whatever was counted is over, and the burning is measured anew.
            self.filled, self.stored = False, False
            self._anew()
            self._over()
        was = self.fullest.get(self.kind, 0.0)
        if self._fuller(tonnes) and known is None and tonnes > FULL_AT_LEAST + RISE:
            # What it was before, and whether this is the first reading since the launch: the next
            # reading says whether this one was the SRV's tank at all.
            self.lifted = (was, self.fresh)
        if self.fresh:
            self.fresh, self.stored = False, tonnes / self.full() <= self.nearly
        self._burnt(tonnes, self._sat(now))
        if tonnes <= 0 and before and not self.why:
            self._begin(FUEL, now)

    def _fuller(self, tonnes: float) -> bool:
        """Seldom: only a reading above every one before it of this type is kept, on this PC."""
        if tonnes <= self.fullest.get(self.kind, 0.0):
            return False
        self.fullest[self.kind] = tonnes
        self._keep()
        return True

    def _keep(self) -> None:
        self.config().set(FULL_SETTING, json.dumps(self.fullest, sort_keys=True))

    def entry(self, entry: Any, raw: Any = None) -> None:
        """A line of the journal, as EDMC hands it over; and with it EDMC's own count of the raw
        materials in the hold, by their names in small letters, which is read and kept nowhere else."""
        if not self.wanted or not isinstance(entry, dict):
            return
        have = self.have
        if isinstance(raw, dict):
            # Nothing in it at all: EDMC has not read the game's list yet.
            counts = tuple(raw.get(name) for name, _ in NEEDS)
            have = None if not raw else tuple(one if isinstance(one, int) and not isinstance(one, bool) and one > 0 else 0 for one in counts)
        event = entry.get("event")
        if have == self.have and event not in EVENTS:
            return
        with self.lock:
            self.have = have
            if event in EVENTS:
                self._entry(event, entry, self.clock())
        self._tell()

    def _entry(self, event: str, entry: dict, now: float) -> None:
        if event == "LaunchSRV":
            self._gone(now)
            before, ident = (self.kind, self.ident), entry.get("ID")
            self.out, self.fresh, self.kind = True, True, str(entry.get("SRVType") or "")[:60]
            self.ident = ident if isinstance(ident, int) and not isinstance(ident, bool) else None
            # Premium fuel is in the tank of the one SRV it was made in.
            self.premium = self.premium and self.ident is not None and before == (self.kind, self.ident)
            self._sits(entry.get("PlayerControlled") is not False, now)
        elif event in ("DockSRV", "SRVDestroyed", "Died"):
            self._gone(now)
            # Docked, it keeps the fuel it had. Destroyed, or after a death, the next is another.
            self.premium = self.premium and event == "DockSRV"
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
            self.filled, self.premium = True, entry.get("Name") == PREMIUM_FUEL
            self._anew()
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
            # What it burnt while they were away is not known to have gone at the pace of the seat:
            # measured from here on, and what was measured before stands until then.
            self.readings.clear()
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
        self.out, self.on_foot, self.fuel, self.filled, self.sat = False, False, None, False, 0.0
        self.fresh = self.stored = False
        self.lifted = None
        self._anew()

    def full(self) -> float:
        """What a full tank of this type reads: known, or else the fullest seen."""
        known = FULL_KNOWN.get(self.kind)
        return known if known is not None else max(FULL_AT_LEAST, self.fullest.get(self.kind, 0.0))

    def _anew(self) -> None:
        """The tank was filled, or this is another SRV: nothing measured before says how this goes."""
        self.readings.clear()
        self.rate = None

    def _burnt(self, tonnes: float, sat: float) -> None:
        """A reading in the seat: how fast the fuel went since the one ``WINDOW_SECONDS`` before it."""
        kept = self.readings
        if kept and kept[-1][1] - tonnes > FALL * self.full():
            # So far down at one step is no burning: a tank that was emptied some other way, or a
            # reading that was not this tank's. Measured anew from here.
            kept.clear()
        if kept and sat - kept[-1][0] > WINDOW_SECONDS:
            # So long with no reading, in the seat by all that was said: the PC slept, or the game
            # stood still. That time is not divided into the next fall; what was measured before
            # stands until enough is measured anew.
            kept.clear()
        kept.append((sat, tonnes))
        while len(kept) > 2 and kept[1][0] <= sat - WINDOW_SECONDS:
            kept.popleft()
        since, before = kept[0]
        if sat - since >= RATE_AFTER_SECONDS and before - tonnes >= RATE_AFTER_TONNES:
            self.rate = (before - tonnes) / (sat - since)

    def _measured(self) -> Optional[float]:
        """Minutes the tank lasts as it went of late; None until enough was seen."""
        if self.rate is None or self.fuel is None:
            return None
        return self.fuel / self.rate / 60

    def _guessed(self) -> Optional[float]:
        """The same as a first guess: as a parked SRV burns the fuel that was last made in it."""
        if self.fuel is None:
            return None
        return self.fuel / (PREMIUM_TONNES_AN_HOUR if self.premium else PARKED_TONNES_AN_HOUR) * 60

    def warning(self, worth: Callable[[], str] = lambda: "") -> Optional[Alert]:
        """What to say now; None for nothing. ``worth`` is asked only for what is red."""
        with self.lock:
            if not self.wanted:
                return None
            now = self.clock()
            share = None if self.fuel is None else min(1.0, self.fuel / self.full())
            measured = self._measured()
            minutes, guessed = (self._guessed(), True) if measured is None else (measured, False)
            low = share is not None and share <= self.low
            # Nearly gone by what the tank reads; or only by how fast it goes, which is red too but
            # never begins the count: hard driving and a knock is no empty tank.
            gone = share is not None and share <= self.nearly
            nearly = gone or (measured is not None and measured < LOW_MINUTES)
            near = self.inside or (self.out and self.on_foot)
            found = None
            left = self.left - (now - self.since if self.inside and self.since is not None else 0.0)
            # At its end in the seat for long, and no line of the game said that the SRV is gone: the
            # game stopped writing. No "GET OUT NOW: 0:00" for hours; what the tank last read is
            # still said.
            stale = bool(self.why) and left <= -LONG_OVER_SECONDS
            if stale and share is None:
                pass
            elif self.why and not stale and (share is None or gone or self.why == FUEL):
                # It says what the tank's reading says: out of fuel, or that nothing is known of it.
                found = Alert(CHECK if share is None else OUT, max(0.0, left), not self.inside, share, stored=self.stored, have=self.have)
            elif not near:
                pass
            elif nearly:
                # Before the knock's line: "fuel is fine" is not said of a tank with ten minutes in it.
                found = Alert(NEARLY, share=share, minutes=minutes, stored=self.stored, guessed=guessed, have=self.have)
            elif self.why:
                # A knock: there is fuel, and nothing is counted.
                found = Alert(KNOCK, share=share, fine=not low)
            elif low:
                found = Alert(LOW, share=share, minutes=minutes, guessed=guessed, have=self.have)
        return found._replace(worth=worth()) if found is not None and found.red else found

    def _tell(self) -> None:
        """Only when what is said has changed, but for the seconds of the count."""
        found = self.warning()
        said = None if found is None else (found.kind, found.waits, found.hurry(), found.title() if not found.counts else "", found.tank(), found.materials())
        if said != self.said:
            self.said = said
            self.changed()
