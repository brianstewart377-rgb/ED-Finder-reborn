"""The route plotted in the game: how many jumps are left of it, and whether the fuel lasts until a
star that gives some.

The game writes the whole route to NavRoute.json beside its journals when it is plotted: every star
on the way, the one they are at first. EDMC reads that file and hands it over with each line of the
journal (``state["NavRoute"]``). A ``NavRouteClear`` line says that the route is gone; EDMC keeps the
old one then, so that line is listened for here.

So where the route ends in the system that is shown as the next one, the jumps to it are counted and
not worked out from the ship's range (edfinder_target.py's ``jumps_for``). Off the route, or without
one, nothing is known here and that stands.

**Fuel.** A fuel scoop fills the tank at a star of class K, G, B, F, O, A or M, its giants too, and at
no other. NavRoute.json has the class of each star ahead and where it is. So it is known how many jumps it is to the
next that gives fuel; and whether the tank lasts so far is worked out from what this ship burnt:

- each jump's line says how far it was and what it burnt (``JumpDist``, ``FuelUsed``), and EDMC what the
  ship weighs (``UnladenMass``, the tank and the hold). The game's own rule: what a jump burns goes by
  length times weight, to a power that the size of the drive sets: 2 for size 2, and 0.15 more for each size up to
  2.75 for size 7. The game's name of the drive says its size. (So it is for all the drives of those sizes in EDMC's own
  list of modules.) Of size 8 there are two powers, and a name may say no size: then a shorter jump
  is reckoned with 2 and a longer one with 2.9, so never too little (``Burnt``), and nothing is said before a jump of at
  least half the length ahead was measured: from a hop that would be far too much;
- of the jumps measured the three most like the one ahead are asked, and the middle answer is taken: one that a
  neutron star stretched, or materials, burnt far too little for its length. Where the line says that, or the jump was
  longer than the ship can, it is not measured at all;
- another ship, or the same with other modules, is measured anew.

It is said (``Fuel``) only where the tank does not last until the next star that gives fuel. Not where that
is simply the next star and this one gives fuel as well: nothing is lost there. Nothing is said before one
jump was measured, of a ship without a fuel scoop, docked, in a taxi, or where the route has a jump that the
ship cannot make by itself. The tank's reading is that of the last jump or of Status.json, whichever is
newer: so it goes as the tank fills.

Called on EDMC's main thread; ``jumps_to`` and ``fuel`` from any. Nothing of it is kept on disk or sent.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import math
import re
from collections import deque
from typing import Any, Callable, NamedTuple, Optional

from edfinder_journal import a_number
from edfinder_panels import RED, Note
from edfinder_srv import IN_SHIP


# The stars that a fuel scoop fills the tank at, by the first part of the game's word: "K_OrangeGiant" is a K.
GIVE_FUEL = frozenset("KGBFOAM")
# What a jump burns goes by length times weight to a power between these two; and by the drive's name, which it is.
LEAST_POWER, MOST_POWER = 2.0, 2.9
DRIVE = re.compile(r"int_hyperdrive\w*?_size([2-7])_", re.IGNORECASE)
# So many jumps of this ship are kept, and of those so many are asked.
JUMPS_KEPT, JUMPS_ASKED = 10, 3
# A tank this full is full: no more goes in.
FULL = 0.98
SCOOP, SHORT, NEVER = "scoop", "short", "never"
SCOOP_TITLE, SHORT_TITLE = "Scoop fuel here", "Not enough fuel for your route"
PLOT = "Plot to a nearer star that gives fuel: class K, G, B, F, O, A or M"


class Ahead(NamedTuple):
    """One star of the route: the game's number of its system, where it is, and whether it gives fuel; None: not told."""
    system: int
    spot: "Optional[tuple[float, float, float]]" = None
    gives: Optional[bool] = None


class Burnt(NamedTuple):
    """One jump as it was flown: its length times what the ship weighed, and the tonnes it burnt."""
    work: float
    tonnes: float

    def at_most(self, work: float, power: Optional[float] = None) -> float:
        """What another jump burns, by this one: with the drive's own power, and at the most where that is not known."""
        times = work / self.work
        return self.tonnes * times ** (power if power is not None else LEAST_POWER if times < 1 else MOST_POWER)


class Flown(NamedTuple):
    """What EDMC knows of the ship they fly. ``dry``: what it weighs without fuel; ``most``: its longest jump;
    ``power``: of its drive, None where that is not known."""
    ident: Any
    tank: float
    dry: float
    most: float
    power: Optional[float] = None


class Fuel(NamedTuple):
    """What to say. ``kind``: SCOOP, here; SHORT, where this star gives none; NEVER, where a full tank does not do
    either. ``dry``: how many stars ahead give none; ``lasts``: for how many jumps the fuel does, of a full tank with NEVER."""
    kind: str
    dry: int
    lasts: int

    def _stars(self) -> str:
        return "the next star" if self.dry == 1 else "the next %d stars" % self.dry

    def title(self) -> str:
        return SCOOP_TITLE if self.kind == SCOOP else SHORT_TITLE

    def words(self) -> str:
        if not self.dry:
            return "This star gives none, and yours does not reach the next one. %s" % PLOT
        lasts = "lasts for %s" % in_jumps(self.lasts) if self.lasts else "does not last for one jump"
        if self.kind == SCOOP:
            return "No fuel at %s on your route, and yours %s" % (self._stars(), lasts)
        if self.kind == NEVER:
            return "No fuel at %s on your route, and a full tank %s. Plot another way" % (self._stars(), lasts)
        return "No fuel here or at %s, and yours %s. %s" % (self._stars(), lasts, PLOT)

    def line(self) -> str:
        """For EDMC's window."""
        return "%s. %s" % (self.title(), self.words())

    def short(self) -> str:
        """For a row of a panel."""
        if self.kind == SCOOP:
            return "Scoop here: no fuel at %s" % self._stars()
        if not self.dry:
            return "Your fuel does not reach the next star"
        return "%s: %s, none at %s" % ("Full tank" if self.kind == NEVER else "Fuel", in_jumps(self.lasts), self._stars().removeprefix("the "))


def spot_of(told: Any) -> "Optional[tuple[float, float, float]]":
    numbers = [a_number(one) for one in told] if isinstance(told, list) and len(told) == 3 else [None]
    return None if None in numbers else tuple(numbers)  # type: ignore[return-value]


def power_of(modules: "dict[str, Any]") -> Optional[float]:
    found = [DRIVE.match(str(one.get("Item"))) for one in modules.values() if isinstance(one, dict)]
    size = next((int(one.group(1)) for one in found if one is not None), None)
    return None if size is None else 2 + 0.15 * (size - 2)


def ship_in(state: Any) -> Optional[Flown]:
    """None where EDMC does not know it all, where it has no fuel scoop, and in a taxi."""
    if not isinstance(state, dict) or state.get("Taxi"):
        return None
    modules, tanks, hold = state.get("Modules"), state.get("FuelCapacity"), state.get("Cargo")
    if not isinstance(modules, dict) or not isinstance(tanks, dict) or not any(
            str(one.get("Item")).casefold().startswith("int_fuelscoop") for one in modules.values() if isinstance(one, dict)):
        return None
    tank, empty, most = a_number(tanks.get("Main")), a_number(state.get("UnladenMass")), a_number(state.get("MaxJumpRange"))
    if not tank or not empty or not most:
        return None
    cargo = sum(a_number(one) or 0.0 for one in hold.values()) if isinstance(hold, dict) else 0.0
    power = power_of(modules)
    return Flown((state.get("FID"), state.get("ShipID"), tank, empty, most, power), tank, empty + cargo, most, power)


def route_of(told: Any) -> "tuple[Ahead, ...]":
    """The stars of NavRoute.json, as EDMC hands it over. Empty for anything that is no route."""
    if not isinstance(told, dict) or told.get("event") != "NavRoute" or not isinstance(told.get("Route"), list):
        return ()
    stars = []
    for one in told["Route"]:
        system = one.get("SystemAddress") if isinstance(one, dict) else None
        if not isinstance(system, int) or isinstance(system, bool):
            return ()
        star = one.get("StarClass")
        stars.append(Ahead(system, spot_of(one.get("StarPos")), star.split("_")[0] in GIVE_FUEL if isinstance(star, str) and star else None))
    return tuple(stars)


def in_jumps(number: int) -> str:
    return "%d jump%s" % (number, "" if number == 1 else "s")


class Flight:
    """Told each line of the journal with what EDMC knows, and Status.json. ``changed`` is called when the
    jumps that are left, or where they lead, are others; ``fuel_changed`` when there is something else to say
    of the fuel; ``on_note`` with a note of it, once at each star."""

    def __init__(self, changed: Callable[[], None] = lambda: None, fuel_changed: Callable[[], None] = lambda: None):
        self.changed = changed
        self.fuel_changed = fuel_changed
        self.on_note: Callable[[Note], None] = lambda note: None
        # The place on the route of the system they are in.
        self.place: Optional[int] = None
        self.docked = False
        self.ship: Optional[Flown] = None
        # What the ship of today burnt; the tonnes in its tank, and the game's time of that reading.
        self.burnt: "deque[Burnt]" = deque(maxlen=JUMPS_KEPT)
        self.tonnes: Optional[float] = None
        self.read_at = ""
        # What is to be said now; and the star and kind of the last note.
        self.fuel: Optional[Fuel] = None
        self.noted: Any = None
        # The route as EDMC handed it over, and what it was when the game said that it is gone.
        self.told: Any = None
        self.gone: Any = None
        self.route: "tuple[Ahead, ...]" = ()
        # Where the route ends and how many jumps that is; None without one, and off it. Read by other
        # threads, so it is only ever put in place whole.
        self.left: "Optional[tuple[int, int]]" = None

    def entry(self, entry: Any, state: Any, here: Optional[int]) -> None:
        """``here``: the number of the system they are in, by the lines before this one and this one."""
        kind = entry.get("event") if isinstance(entry, dict) else None
        told = state.get("NavRoute") if isinstance(state, dict) else None
        if kind == "NavRouteClear":
            self.gone = told
        # The same way plotted again has another time in it, and is a route.
        told = None if told is not None and told == self.gone else told
        if told is not self.told:
            self.told, self.route = told, route_of(told)
        self._count(here)
        if kind is not None:
            self._flown(kind, entry, state)
            self._look()

    def _count(self, here: Optional[int]) -> None:
        place = self.place = next((number for number, star in enumerate(self.route) if star.system == here), None)
        left = None if place is None or place + 1 >= len(self.route) else (self.route[-1].system, len(self.route) - 1 - place)
        if left != self.left:
            self.left = left
            self.changed()

    def jumps_to(self, system: int) -> Optional[int]:
        """How many jumps are left to that system, where the plotted route ends there."""
        left = self.left
        return left[1] if left is not None and left[0] == system else None

    def _flown(self, kind: str, entry: dict, state: Any) -> None:
        ship = ship_in(state)
        if ship is None or self.ship is None or ship.ident != self.ship.ident:
            self.burnt.clear()
            self.tonnes, self.read_at = None, ""
        self.ship = ship
        if kind in ("Docked", "Undocked"):
            self.docked = kind == "Docked"
        elif kind in ("Location", "StartUp", "FSDJump", "CarrierJump"):
            self.docked = entry.get("Docked") is True
        left = a_number(entry.get({"FSDJump": "FuelLevel", "FuelScoop": "Total"}.get(kind, "")))
        if left is None or ship is None:
            return
        self.tonnes, self.read_at = left, str(entry.get("timestamp") or "")
        far, used = a_number(entry.get("JumpDist")), a_number(entry.get("FuelUsed"))
        if far and used and far <= ship.most and not entry.get("BoostUsed"):
            self.burnt.append(Burnt(far * (ship.dry + left + used), used))

    def status(self, entry: Any) -> None:
        """Status.json, as EDMC hands it over: the tank as it fills at a star."""
        flags, fuel = (entry.get("Flags"), entry.get("Fuel")) if isinstance(entry, dict) else (None, None)
        if self.ship is None or not isinstance(flags, int) or not flags & IN_SHIP or not isinstance(fuel, dict):
            return
        tonnes = a_number(fuel.get("FuelMain"))
        # Nothing at all in it is the SRV's reading, as the game switches between the two. And a file from before the
        # last jump has what was in the tank then.
        if not tonnes or tonnes == self.tonnes or str(entry.get("timestamp") or "") < self.read_at:
            return
        self.tonnes = tonnes
        self._look()

    def _lasts(self, tonnes: float, jumps: int) -> Optional[int]:
        """For how many of the next so many jumps of the route so much fuel does; None where it cannot be known."""
        ship, place, count = self.ship, self.place, 0
        if ship is None or place is None or not self.burnt:
            return None
        for before, star in zip(self.route[place:place + jumps], self.route[place + 1:], strict=False):
            far = math.dist(before.spot, star.spot) if before.spot is not None and star.spot is not None else None
            if far is None or far > ship.most:
                return None
            work = far * (ship.dry + tonnes)
            if ship.power is None and max(one.work for one in self.burnt) < work / 2:
                return None
            asked = sorted(one.at_most(work, ship.power) for one in sorted(self.burnt, key=lambda one: abs(math.log(one.work / work)))[:JUMPS_ASKED])
            tonnes -= asked[len(asked) // 2]
            if tonnes < 0:
                return count
            count += 1
        return count

    def _fuel(self) -> Optional[Fuel]:
        ship, place = self.ship, self.place
        if ship is None or place is None or self.tonnes is None or self.docked or place + 1 >= len(self.route):
            return None
        ahead = self.route[place + 1:]
        if any(star.gives is None for star in self.route[place:]):
            return None
        dry = next((number for number, star in enumerate(ahead) if star.gives), len(ahead))
        # To the next that gives fuel; to the end of the route where none does.
        needs, here = min(dry + 1, len(ahead)), self.route[place].gives
        lasts = self._lasts(self.tonnes, needs)
        if lasts is None or lasts >= needs or (here and not dry):
            return None
        if not here:
            return Fuel(SHORT, dry, lasts)
        full = self._lasts(ship.tank, needs)
        if full is not None and full < needs:
            return Fuel(NEVER, dry, full)
        return None if self.tonnes >= FULL * ship.tank else Fuel(SCOOP, dry, lasts)

    def _look(self) -> None:
        found = self._fuel()
        if found == self.fuel:
            return
        self.fuel = found
        star = (self.route[self.place].system, found.kind) if found is not None and self.place is not None else None
        if found is not None and star != self.noted:
            self.noted = star
            self.on_note(Note(found.title(), found.words(), RED))
        self.fuel_changed()
