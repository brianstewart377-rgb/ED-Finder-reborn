"""The next exobiology target, for members who choose it: which system to go to
next, from ED-Finder's own list. On a thread and a connection of its own.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import logging
import math
import os
import re
import threading
import time
from typing import Any, Callable, NamedTuple, Optional

from edfinder_choices import (
    JUMP_RANGE_MAX, JUMP_RANGE_MIN, JUMP_RANGE_USUAL, TELL_PLACE, PlaceChoice, TargetChoice)
from edfinder_flight import in_jumps
from edfinder_journal import Place, a_number
from edfinder_life import FIRST_TIMES, Pays
from edfinder_sending import NO_SUCH_ADDRESS_SECONDS, safe_address
from edfinder_watcher import BIOLOGICAL, COUNTED

TARGETS_ADDRESS = "/api/v1/plugin/targets"
SKIP_ADDRESS = "/api/v1/plugin/targets/skip"
# The site is asked at most this often, and after a failure less.
ASK_EVERY_SECONDS = 60
# A search is more work for the site than the rest, so after some failures it is left alone for longer.
ASK_AGAIN_SECONDS = (60, 120, 300)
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
# Further out than this the window says how far, as the page does (haul.ts).
LONG_FLIGHT_LS = 10_000
# Under this share of the pay for a find, the page and the window say both (exobiology.ts).
NEAR_CERTAIN = 0.9
# So many kinds of life are named, the best first, and the others counted: the window is small.
MOST_NAMED = 2
# What can be new for the member's codex on ED-Finder; the first goes before the other.
NEW = ("species", "colour")
# What a Guardian FSD booster of each size adds, in light years, whatever the ship weighs.
BOOSTER = re.compile(r"int_guardianfsdbooster_size([1-5])", re.IGNORECASE)
BOOSTS = {"1": 4.0, "2": 6.0, "3": 7.75, "4": 9.25, "5": 10.5}
# Of a way of several jumps each takes them on by so much of the range, as the next star is hardly ever
# just where they would want it: by routes that the game plotted, December 2026.
MADE_GOOD = 0.92
SPECIES_LINE = re.compile(r"\$Codex_Ent_(\w+?)_Name;?", re.IGNORECASE)

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)


class Ship(NamedTuple):
    """How far a ship jumps, by its ``Loadout`` line."""

    # The game's MaxJumpRange: with an empty hold, and fuel for that one jump alone.
    most: float
    # What it weighs with neither, and the fuel of a full tank. None: the line does not say.
    empty: Optional[float]
    tank: float
    booster: float

    def reach(self, cargo: float) -> float:
        """As it flies: with a full tank and what is in the hold. The game's own formula, taken from
        one weight to another: the more it weighs the less far the drive takes it, and the booster
        adds the same."""
        if self.empty is None:
            return self.most
        return (self.most - self.booster) * self.empty / (self.empty + self.tank + cargo) + self.booster


def ship_of(loadout: dict) -> Optional[Ship]:
    most, empty, fuel = a_number(loadout.get("MaxJumpRange")), a_number(loadout.get("UnladenMass")), loadout.get("FuelCapacity")
    tank = a_number(fuel.get("Main")) if isinstance(fuel, dict) else None
    if most is None or most <= 0:
        return None
    if empty is None or tank is None or empty <= 0 or tank < 0:
        return Ship(most, None, 0.0, 0.0)
    booster = 0.0
    for one in loadout["Modules"] if isinstance(loadout.get("Modules"), list) else ():
        found = BOOSTER.match(str(one.get("Item"))) if isinstance(one, dict) and one.get("On") is not False else None
        booster = BOOSTS[found.group(1)] if found else booster
    return Ship(most, empty, tank, min(booster, most))


def jumps_for(far: float, reach: float) -> str:
    """"1 jump", "2 jumps", "3 or 4 jumps", "about 12 jumps": the fewest it can be, and what it is
    where each jump makes good a little less than the range."""
    fewest, likely = (max(1, math.ceil(far / one - 1e-9)) for one in (reach, reach * MADE_GOOD))
    if fewest == 1:
        return "1 jump"
    return "%s jumps" % (likely if likely == fewest else "%d or %d" % (fewest, likely) if likely == fewest + 1 else "about %d" % likely)


class Stop:
    """A system with targets, as the site answered it. Raises when that is
    not what this plugin knows how to read."""

    def __init__(self, answer: dict):
        self.system = int(answer["id64"])
        self.name = str(answer["name"])
        self.spot = (float(answer["x_ly"]), float(answer["y_ly"]), float(answer["z_ly"]))
        self.pay = float(answer["pay_cr"])
        # When it is found on every planet. An older ED-Finder does not say.
        there = answer.get("pay_if_there_cr")
        self.pay_there = float(there) if there is not None else None
        # All the life on them, by the list alone. An ED-Finder from before 0.23.0 does not say.
        # Nobody lives in the system of a target, so the first-time bonus is to be had.
        least, most = (a_number(answer.get(name)) for name in ("all_life_least_cr", "all_life_most_cr"))
        self.all_life = Pays(int(least), int(most), int(least) * FIRST_TIMES, int(most) * FIRST_TIMES) \
            if least is not None and most is not None and 0 < least <= most else None
        self.planets = [{
            "name": str(planet["name"]), "number": planet["number"], "kinds": kinds_of(planet),
            "chance": float(planet["chance"]), "seen": bool(planet["seen"]), "far": a_number(planet.get("distance_ls")),
        } for planet in answer["planets"]]

    def life(self, planets: "list[dict]") -> str:
        """What to look for, and on which: those with the same life together."""
        where: "dict[str, list[str]]" = {}
        for planet in planets:
            where.setdefault(few_words([kind["name"] for kind in planet["kinds"]]), []).append(planet["name"])
        return "; ".join("%s on %s" % (life, in_words(names)) for life, names in where.items())

    def way_in(self, planets: "list[dict]") -> str:
        """How far the furthest of them is from the star, where that is far."""
        far = max((planet["far"] or 0 for planet in planets), default=0)
        return ", {:,.0f} ls from the main star".format(far) if far > LONG_FLIGHT_LS else ""

    def _if_there(self) -> str:
        return "if %s is there" % ("all of it" if sum(len(planet["kinds"]) for planet in self.planets) > 1 else "it")

    def pays(self) -> "list[str]":
        """What all its planets pay together, and the chance of it. The one pair of figures has no
        chance in it: it is never said without that beside it, or that the life was seen there."""
        chance = self.chance(self.planets)
        if self.all_life is None:
            return [self.worth(), chance]
        words = self.all_life.words()
        if all(planet["seen"] for planet in self.planets):
            return [words, chance]
        if len(self.planets) == 1 and len(self.planets[0]["kinds"]) == 1:
            return [chance.replace("that it is there", "of %s" % words)]
        # The chance is of the best paid life, and the sum is for all of it.
        return ["%s. If all of it is there: %s" % (chance, words)]

    def worth(self) -> str:
        """For an older ED-Finder. The average has the chance in it already, so where that is low
        the pay for a find is said beside it."""
        if self.pay_there is None:
            return "worth about %.0f M" % (self.pay / 1e6)
        average = "%.0f M on average" % (self.pay / 1e6)
        if self.pay >= NEAR_CERTAIN * self.pay_there:
            return average
        return "%s, %.0f M %s" % (average, self.pay_there / 1e6, self._if_there())

    def chance(self, planets: "list[dict]") -> str:
        """The best of these planets', of the best paid life there. Never certain: the site
        has not looked."""
        best = max(planets, key=lambda planet: (planet["seen"], planet["chance"]))
        life = {kind["name"] for planet in planets for kind in planet["kinds"]}
        # Where there is more than one, which of them that is.
        named = best["kinds"][0]["name"] if len(life) > 1 else ""
        if best["seen"]:
            return "%s was seen there" % (named or "it")
        return "%d%% chance %s" % (min(99, int(best["chance"] * 100 + 0.5)), "of %s" % named if named else "that it is there")


def kinds_of(planet: dict) -> "list[dict]":
    """The kinds of life a planet is listed for, the best first: the beginning of the game's
    name for each, and its name for the window."""
    told = planet.get("kinds")
    if told is None:
        # An ED-Finder from before 0.16.0 looks for one species only.
        told = [{"genus": genus, "name": name} for genus, name in zip(
            planet["genera"], planet["species"], strict=False)]
    # What would be new in the member's codex. An ED-Finder from before 0.17.0 does not say.
    kinds = [{"genus": str(kind["genus"]), "name": str(kind["name"]),
              "new": kind.get("new") if kind.get("new") in NEW else None} for kind in told]
    if not kinds:
        raise ValueError("a planet with nothing to look for")
    return kinds


def new_words(planets: "list[dict]") -> str:
    """"codex: new species", where something on these planets would be new; "" where not."""
    told = {kind.get("new") for planet in planets for kind in planet["kinds"]}
    return next(("codex: new %s" % what for what in NEW if what in told), "")


def few_words(names: "list[str]") -> str:
    """The first of them by name, and how many more: never "1 more", its name is no longer."""
    many = len(names) > MOST_NAMED + 1
    return in_words([*names[:MOST_NAMED], "%d more kinds" % (len(names) - MOST_NAMED)] if many else names)


def in_words(names: "list[str]") -> str:
    return " and ".join([", ".join(names[:-1]), names[-1]] if len(names) > 1 else names)


def marked_in(told: Any) -> "set[tuple[int, int]]":
    """The planets that ED-Finder says were marked Done or Skip on its page: the
    system and the game's number of each. An older ED-Finder says nothing of it."""
    try:
        return {(int(one["id64"]), int(planet)) for one in told or () for planet in one["planets"]}
    except (TypeError, ValueError, KeyError):
        return set()


def grows_there(entry: dict) -> "Optional[set[str]]":
    """What the game says can be sampled on a planet, by its own names of the kinds:
    none where it counted signals and no biological ones. None: it has not said."""
    signals = entry.get("Signals")
    if not isinstance(signals, list):
        return None
    if not any(isinstance(one, dict) and one.get("Type") == BIOLOGICAL and one.get("Count") != 0 for one in signals):
        return set()
    kinds = entry.get("Genuses")  # only once its surface is mapped
    codes = [SPECIES_LINE.fullmatch(str(one.get("Genus"))) if isinstance(one, dict) else None
             for one in (kinds if isinstance(kinds, list) else ())]
    return {code.group(1).casefold() for code in codes if code} if codes and all(codes) else None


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

    While the member is on a trip they sent, or buys at stops and does not explore (``on_trip``), the next stop is
    the one system to go to: no other is named beside it, and none is asked for.
    What there is still to sample where they are stays.

    A target marked Done or Skip on the Exobiology page is a target no more. The site
    says what was marked with its answer about the stops (``hear_marked``), which
    comes anyway: it is not asked for that, and not told which target is shown.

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
        # How many jumps the route plotted in the game has left to a system, where it ends there.
        self.plotted: Callable[[int], Optional[int]] = lambda system: None
        self.changed = changed
        self.tells = tells
        self.choice = choice
        self.clock = clock
        # Held for a moment at a time, and never while the site is asked.
        self.lock = threading.Lock()
        # The commander EDMC follows; where each commander is, their ship and the tonnes in its hold.
        self.fid: Optional[str] = None
        self.places: dict[str, Place] = {}
        self.ships: dict[str, Ship] = {}
        self.cargo: dict[str, float] = {}
        # Whole samples taken: the system, the body, and the species by the game's name.
        self.sampled: set[tuple[int, int, str]] = set()
        # Those each commander has aboard, unsold, the oldest first. A dict keeps their order.
        self.aboard: dict[str, dict[tuple[int, int, str], bool]] = {}
        # What the game itself says grows on a planet (``grows_there``), by system and body: it
        # goes before the site's list, which may have been made before anybody looked.
        self.grows: dict[tuple[int, int], set[str]] = {}
        # Systems been to or skipped, until EDMC is closed. A dict keeps their order.
        self.passed: dict[int, bool] = {}
        # The species they have scanned a plant of since the site answered: no longer new.
        self.scanned: set[str] = set()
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
        # Of the planets in those, the ones marked on the page since: the system and the number.
        self.marked: set[tuple[int, int]] = set()
        # The commander and system the site last answered for.
        self.answered: Optional[tuple[str, int]] = None
        self.known = True
        # How far out the site looked, where there was too much for all of it.
        self.searched: Optional[float] = None
        # Ask although there is something to show, or although the site has
        # answered for this system.
        self.arrived = False
        self.used_up = False
        self.refused = False
        self.problem: Optional[str] = None
        # An ED-Finder from before 0.16.0 refuses the word for what to look for: until when
        # it is asked without, and then it looks for Stratum Tectonicas.
        self.without_word_until = 0.0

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
                ship = ship_of(entry)
                if ship is None:
                    return
                self.ships[fid] = ship
            elif kind == "Cargo":
                tonnes = a_number(entry.get("Count"))
                if entry.get("Vessel") != "Ship" or tonnes is None or tonnes == self.cargo.get(fid, 0.0):
                    return
                self.cargo[fid] = max(0.0, tonnes)
            elif kind == "ScanOrganic":
                system, body, species = entry.get("SystemAddress"), entry.get("Body"), entry.get("Species")
                code = SPECIES_LINE.fullmatch(species) if isinstance(species, str) else None
                if not isinstance(system, int) or not isinstance(body, int) or code is None:
                    return
                sample, before = (system, body, code.group(1).casefold()), len(self.scanned)
                # The first scan of a plant puts it in the codex; only the third makes a whole sample.
                self.scanned.add(sample[2])
                if entry.get("ScanType") == "Analyse":
                    self.sampled.add(sample)
                    self.aboard.setdefault(fid, {})[sample] = True
                elif len(self.scanned) == before:
                    return
            elif kind in COUNTED:
                system, body, grows = entry.get("SystemAddress"), entry.get("BodyID"), grows_there(entry)
                if not isinstance(system, int) or not isinstance(body, int) or grows is None:
                    return
                self.grows[system, body] = grows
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
            planets = [planet["number"] for stop in self.stops if stop.system == system for planet in self._open(stop)
                       if isinstance(planet["number"], int)]
            if planets:
                self.skips = [*self.skips, (system, planets, self.clock())][-SKIPS_MAX:]
            self._pass(system)
            self.used_up = self._next() is None
        self._say()

    # -- what the site says was marked on its page; called from the thread of the stops

    def hear_marked(self, told: Any) -> None:
        """Nothing is asked for this, unless every target it had is gone now."""
        found = marked_in(told)
        with self.lock:
            news = {(stop.system, planet["number"]) for stop in [*self.stops, *([self.here] if self.here else [])]
                    for planet in stop.planets} & found - self.marked
            if not news:
                return
            had = self._next() is not None
            self.marked |= news
            if had and self._next() is None:
                self.used_up = True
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

    def site_is_back(self) -> None:
        """What waits after a failure is asked now. From any thread, with no lock held."""
        with self.lock:
            waits = bool(self.failures) and not self.refused
            if waits:
                self.failures, self.not_before = 0, 0.0
            self.skip_failures, self.skip_not_before = 0, 0.0
        if waits or self.skips:
            self.wake.set()

    # -- what is shown

    def _reach(self, fid: str) -> float:
        typed, ship = self.choice.jump_range(), self.ships.get(fid)
        if typed or ship is None:
            return typed or JUMP_RANGE_USUAL
        return min(max(ship.reach(self.cargo.get(fid, 0.0)), JUMP_RANGE_MIN), JUMP_RANGE_MAX)

    def _far(self, stop: Stop) -> Optional[float]:
        now = self._place()
        return None if now is None or now[1].spot is None else math.dist(now[1].spot, stop.spot)

    def _jumps(self, stop: Stop, far: float, fid: str) -> str:
        """Counted, where the route they plotted in the game ends there; else worked out from how far it is."""
        plotted = self.plotted(stop.system)
        return jumps_for(far, self._reach(fid)) if plotted is None else in_jumps(plotted)

    def _next(self) -> Optional[Stop]:
        """The best of those the site gave that is not passed, not marked and still near."""
        reach = self.choice.distance()
        for stop in self.stops:
            far = self._far(stop)
            if stop.system not in self.passed and self._open(stop) and (far is None or far <= reach):
                return stop
        return None

    def _open(self, stop: Stop) -> "list[dict]":
        """The planets of a system that are not marked."""
        return [planet for planet in stop.planets if (stop.system, planet["number"]) not in self.marked]

    def _left(self, stop: Stop) -> "list[dict]":
        """The planets of a system with something still to sample, each with that alone. A
        planet has one species of a kind, so one of that kind sampled there is all; and
        what the game says does not grow there is not looked for."""
        def done(planet: dict, genus: str) -> bool:
            grows = self.grows.get((stop.system, planet["number"]))
            if grows is not None and not any(code.startswith(genus.casefold() + "_") for code in grows):
                return True
            return any(system == stop.system and body == planet["number"] and code.startswith(genus.casefold() + "_")
                       for system, body, code in self.sampled)
        left = [{**planet, "kinds": [kind for kind in planet["kinds"] if not done(planet, kind["genus"])]}
                for planet in self._open(stop)]
        return [planet for planet in left if planet["kinds"]]

    def _new(self, planets: "list[dict]") -> str:
        """What there would be new for their codex. A kind they have scanned a plant of since
        ED-Finder answered is left out: that may be the one."""
        return new_words([{**planet, "kinds": [
            kind for kind in planet["kinds"]
            if not any(code.startswith(kind["genus"].casefold() + "_") for code in self.scanned)]} for planet in planets])

    def new_here(self) -> "tuple[Any, dict[Any, str]]":
        """The system they are in, where it is a target, and by the game's number of a planet
        what is new for their codex there: for the lines of the planets (edfinder_life.py)."""
        with self.lock:
            if not self.choice.on() or self.here is None:
                return None, {}
            told = {planet["number"]: self._new([planet]) for planet in self._left(self.here)}
            return self.here.system, {number: words for number, words in told.items() if words}

    def here_words(self) -> str:
        """"Here: Stratum Tectonicas on A 4", as the window's first line has it: what they came for in the system
        they are in, while something of it is left. For over the game; a trip's stop says it itself."""
        if not self.choice.on():
            return ""
        with self.lock:
            left = self._left(self.here) if self.here is not None else []
            return "Here: %s" % self.here.life(left) if self.here is not None and left else ""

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
            words, planets = [], self._open(stop)
            far = self._far(stop)
            if far is not None:
                words.append(self._jumps(stop, far, now[0]))
            # The site gives the pay of all of them together.
            words += stop.pays() if len(planets) == len(stop.planets) else [stop.chance(planets)]
            if self._new(planets):
                words.append(self._new(planets))
            life = stop.life(planets)
            return TargetView([*lines, "Next target: %s" % stop.name, life[:1].upper() + life[1:] + stop.way_in(planets),
                               " · ".join(words)], stop)

    def in_short(self) -> "Optional[tuple[int, str, str, bool]]":
        """For the lines over the game and the clipboard: the system they are in, the
        name of the next target, how many jumps it is in words, and whether a target here still
        has something to sample. None while there is no next one."""
        if not self.choice.on() or not self.tells.on() or self.on_trip():
            return None
        with self.lock:
            now, stop = self._place(), self._next() if self.problem is not None or not self.arrived else None
            far = self._far(stop) if stop is not None else None
            if now is None or stop is None or far is None:
                return None
            return now[1].system, stop.name, self._jumps(stop, far, now[0]), self.here is not None and bool(self._left(self.here))

    def why_next(self, name: str) -> str:
        """Why they go to that one, where it is the next target: its best life, with the chance of it, and how many planets
        more there are. "Stratum Tectonicas on A 2, 88% chance. 1 more planet"."""
        with self.lock:
            stop = self._next()
            planets = self._open(stop) if stop is not None and stop.name == name else []
            if not planets:
                return ""
            best, more = max(planets, key=lambda planet: (planet["seen"], planet["chance"])), len(planets) - 1
            return "%s on %s, %s%s" % (best["kinds"][0]["name"], best["name"],
                                      "seen there" if best["seen"] else "%d%% chance" % min(99, int(best["chance"] * 100 + 0.5)),
                                      ". %d more planet%s" % (more, "" if more == 1 else "s") if more else "")

    def at_the_map(self) -> Optional[str]:
        """For who opens the galaxy map with no stop of a list to go to: the name of the next target, as
        ``in_short`` has it, whatever is left to sample where they are. None while there is none, and
        never the system they are in."""
        if not self.choice.on() or not self.tells.on() or self.on_trip():
            return None
        with self.lock:
            now, stop = self._place(), self._next() if self.problem is not None or not self.arrived else None
            if now is None or stop is None or self._far(stop) is None or stop.system == now[1].system:
                return None
            return stop.name

    def _why_none(self, now: Optional[tuple[str, Place]]) -> str:
        if self.problem is not None:
            return self.problem
        if now is None:
            return "known after your next jump"
        if self.arrived or self.used_up or self.answered != (now[0], now[1].system):
            return "looking…"
        if not self.known:
            return "ED-Finder does not have this system. It looks again after your next jump"
        return "none known within %d ly. It looks again after your next jump" % min(
            self.choice.distance(), int(self.searched or self.choice.distance()))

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
        word = {"look_for": self.choice.look_for()} if self.clock() >= self.without_word_until else {}
        return now[0], {"system": now[1].system, "jump_range_ly": round(self._reach(now[0]), 2),
                        "radius_ly": self.choice.distance(), "leave_out": list(self.passed), **word}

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
            # What to do about it is in the window's first line already.
            self._failed("put your key in Settings first", stop=True)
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
            if status == 422 and "look_for" in body:
                # Refused before anything was looked up, so it is asked again at once.
                self.without_word_until = self.clock() + NO_SUCH_ADDRESS_SECONDS
                self.not_before = self.clock()
                return self._ask()
            if status == 401:
                self._failed("ED-Finder did not accept your key", stop=True)
            elif status in (404, 405, 422):
                self._failed("this ED-Finder is too old to say", NO_SUCH_ADDRESS_SECONDS)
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
            self.scanned = set()
            # What the site offers is not marked, or not any more.
            self.marked -= {(stop.system, planet["number"]) for stop in [*stops, *([here] if here else [])]
                            for planet in stop.planets}
            self.known = known
            self.searched = a_number(answer.get("searched_ly"))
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
