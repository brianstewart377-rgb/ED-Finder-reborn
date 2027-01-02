"""The stops a member has sent from ED-Finder, to buy at from its Haul page or of
a trip from its Map page: the next one, in EDMC's main window, in the tracker's
window and over the game.

ED-Finder keeps the list and the place in it, so that the page shows the same.
Nothing is there unless the member has pressed "Send to EDMC", and with nothing
there this shows nothing.

The last of them is where it is for: the building site, or the member's own carrier.
There nothing is to buy, and it is the place to go to between two loads as well.

It moves on by itself when the member has docked at the stop and left. One case
is held back: they bought some of what was to be bought there, and not all of
it. Then they are coming back for the rest, as a ship carries less than a stop
often has, and the stop stays with what is left to buy. Leaving once without
buying anything, or pressing Next, moves on. What they buy is EDMC's to know: it
is counted on this PC and never sent. What they sell back there, or lose with
the ship, is to buy again. After Next by mistake, Back has it all as it was.

Only their own ship arrives and leaves: a taxi, another's ship and another
commander of theirs move nothing. EDMC and the game may be closed at a stop: what
was bought there is kept, and whether it was on this visit.

Each commander has stops of their own. ED-Finder is told who is flying, and with
another commander in the game their stops are shown; what was bought for the
first one's is kept for when they are back.

With each answer ED-Finder also says what has sold out at the stop that is next, as
the last player there found it, and it is said in the words its own pages have. While
nobody is flying it answers with the list that was sent last. A member with more than
one commander is then told whose that is.

A stop of a trip is a system: it moves on when they have arrived in it and jumped
out again. Waking up elsewhere after the ship was lost is no jump.

ED-Finder is asked for the list once a minute while the game runs and every five
minutes otherwise, since the page is where it is sent from and nothing in the
game says so. With that question it is told who is flying and whether the game runs,
and it is asked at once when the game is started or shut, or another commander
enters it: so its pages know whose place to go by. Where it says how far it is to sell their
samples, it is asked soon after a jump too. That, and the moving on, is on a thread and a
connection of its own; the window looks for something new to draw a few times a second, on EDMC's
main thread. Nothing that goes wrong here reaches EDMC.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import functools
import json
import logging
import os
import re
import threading
import time
from datetime import datetime
from typing import Any, Callable, Container, Optional

from edfinder_flight import in_jumps

ADDRESS = "/api/v1/plugin/route"
# What was bought at the stop being worked on, kept so that EDMC can be closed meanwhile.
BOUGHT_SETTING = "edfinder_route_bought"

MORE_AGAIN_SECONDS = 3600
GAME_EVERY_SECONDS = 60.0
IDLE_EVERY_SECONDS = 300.0
# After a jump, for how far it is now to where their samples are bought: ED-Finder is told of
# the jump by another thread, and has it by then.
JUMPED_SECONDS = 10.0
# While ED-Finder still has them in the system before, it is asked so soon again this often.
BEHIND_TIMES = 3
AGAIN_SECONDS = (60, 120)
WAIT_MOST_SECONDS = 60 * 60
# How often the window looks for something new to draw.
LOOK_EVERY_MS = 500
# A flight in from the star that is worth knowing of before: as ED-Finder's page marks it.
LONG_FLIGHT_LS = 10_000
GOODS_SAID = 6
BUYING, TRIP = "buying", "trip"
# A commander, as ED-Finder takes one.
FID = re.compile(r"F[1-9][0-9]{0,19}\Z")
# For how many lists it is kept what was bought: one for each commander, and some.
LISTS_KEPT = 8
NEXT, BACK = "Next", "Back"
# What nobody does in passing: a planet's map, and a sample. (And a scan with the full spectrum
# scanner, which the game calls "Detailed"; what the ship scans by itself has another word.)
EXPLORES = ("SAAScanComplete", "SAASignalsFound", "ScanOrganic")

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)


def quietly(function: Callable) -> Callable:
    """For what EDMC or Tk calls: whatever goes wrong is written to EDMC's log
    (in full the first time) and goes no further. (tracker.py has the same: each
    file stands on its own.)"""
    said: "list[bool]" = []

    @functools.wraps(function)
    def called(*args: Any, **more: Any) -> Any:
        try:
            return function(*args, **more)
        except Exception as failure:  # noqa: BLE001 - see the docstring
            if not said:
                said.append(True)
                logger.exception("ED-Finder: the stops failed in %s", function.__name__)
            else:
                logger.debug("ED-Finder: the stops failed in %s: %s", function.__name__, failure)
            return None
    return called


def whole(value: Any) -> Optional[int]:
    """A whole number above nothing, also when it comes as text; else None."""
    if isinstance(value, bool):
        return None
    try:
        number = int(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return number if number > 0 else None


def copy_words(system: str, copied: bool = False) -> str:
    """What stands on a key that copies a system's name: several can be there at once."""
    return "%s %s" % ("Copied" if copied else "Copy", system)


def ago(seconds: float) -> str:
    """"14 minutes ago", in the words of ED-Finder's pages."""
    minutes = max(0, int(seconds // 60))
    if minutes < 1:
        return "less than a minute ago"
    if minutes < 60:
        return "1 minute ago" if minutes == 1 else "%d minutes ago" % minutes
    hours = minutes // 60
    if hours < 48:
        return "1 hour ago" if hours == 1 else "%d hours ago" % hours
    return "%d days ago" % (hours // 24)


# A planet by its short name in a line of ED-Finder's ("A 2", "3", "ABC 1 a"), and no sum: "172 M".
_BODY = r"(?:[A-Z]{1,4} )?\d{1,3}(?: [a-z])*(?!\w| to \d| M\b|[.,]\d)"
_BODIES = r"%s(?:(?:, | and )%s)*" % (_BODY, _BODY)
_LIFE_ON = re.compile(r"(?P<life>[^;]+?) on (?P<bodies>%s)(?P<end>; |, (?=[\d.,]+(?: to [\d.,]+)? M\b)|$)" % _BODIES)
_BETWEEN = re.compile(r", | and ")


def _kind(life: str) -> str:
    """"stratum" of "Stratum Tectonicas", "recepta" of "a Recepta"."""
    return life.strip().removeprefix("a ").split(" ")[0].casefold()


class SampledThere:
    """What is known on this PC of a planet in the system they are in (edfinder_life.py): the kinds of
    life that are sampled there, all that are there once it is mapped, else None, and whether nothing is left."""

    def __init__(self, done: "frozenset[str]", there: "Optional[frozenset[str]]", all_done: bool):
        self.done, self.there, self.all_done = done, there, all_done

    def __eq__(self, other: Any) -> bool:
        return isinstance(other, SampledThere) and (self.done, self.there, self.all_done) == (other.done, other.there, other.all_done)

    def over(self, life: str) -> bool:
        """Whether of this life, in the words of a stop, nothing is left to sample on it."""
        if self.all_done:
            return True
        for one in _BETWEEN.split(life):
            kind = _kind(one)
            if kind not in self.done and (self.there is None or kind in self.there or kind.isdigit()):
                return False
        return True


def still_to_do(words: str, sampled: "dict[str, SampledThere]", kinds: "Container[str]") -> Optional[str]:
    """The words of a trip's stop, "Stratum Tectonicas on A 2 and A 1, 172 M on average · a note",
    without the planets that are done with, and without the sum, which was for all of them; ""
    where nothing is left. None where they are to be said as they are: no planet of theirs is
    done, or some of it cannot be read: it is the member's own, or was too long for ED-Finder. What is
    on the planets must be ``kinds`` of life by name."""
    line, _, note = words.partition(" · ")
    left, at, dropped = [], 0, False
    while True:
        found = _LIFE_ON.match(line, at)
        if found is None:
            # Also where ED-Finder has cut a long line: what is behind it is still to sample.
            return None
        if not all(_kind(one) in kinds or re.fullmatch(r"\d+ more( kinds)?", one) for one in _BETWEEN.split(found["life"])):
            return None
        bodies = _BETWEEN.split(found["bodies"])
        open_ = [body for body in bodies if body not in sampled or not sampled[body].over(found["life"])]
        dropped = dropped or len(open_) < len(bodies)
        if open_:
            left.append("%s on %s" % (found["life"], " and ".join([", ".join(open_[:-1]), open_[-1]] if len(open_) > 1 else open_)))
        at = found.end()
        if found["end"] != "; ":
            break
    if not dropped:
        return None
    return " · ".join(one for one in ("; ".join(left), note) if one)


def sold_out_in(told: Any) -> "dict[tuple[int, str], float]":
    """When each good was gone from the shelf, by the market's number and the good's name.
    Nothing from an ED-Finder that does not say; and what cannot be read is left out, as
    the stops are what matters."""
    found = {}
    for one in told if isinstance(told, list) else []:
        try:
            found[int(one["market_id"]), str(one["symbol"])] = datetime.fromisoformat(one["seen_at"]).timestamp()
        except (KeyError, TypeError, ValueError):
            continue
    return found


class Good:
    def __init__(self, told: dict):
        self.symbol = str(told["symbol"])
        self.name = str(told["name"])
        self.tonnes = int(told["tonnes"])


class Stop:
    """A station, and what to buy there; or a system of a trip, and what to do in it."""

    def __init__(self, told: dict, kind: str):
        self.system = str(told["system"])
        self.id64 = int(told["system_id64"])
        self.trip = kind == TRIP
        # What was bought is for there: the last of the stops to buy at.
        self.brings = not self.trip and not told.get("goods")
        self.station = "" if self.trip else str(told["station"])
        self.market = None if self.trip else int(told["market_id"])
        arrival = told.get("arrival_ls")
        self.arrival = None if arrival is None else int(arrival)
        self.goods = [Good(one) for one in told.get("goods") or []]
        self.words = str(told.get("words") or "")

    def name(self) -> str:
        return self.system if self.trip else self.station

    def where(self, jumps: str = "") -> str:
        """``jumps``: how many it is there, where that is known."""
        if self.trip:
            return ""
        long = self.arrival is not None and self.arrival > LONG_FLIGHT_LS
        return " · ".join(one for one in (self.system, jumps, "{:,} ls from its star".format(self.arrival) if long else "") if one)


class Stops:
    """The list, as ED-Finder answered it. Raises when that is not what this plugin knows how to read."""

    def __init__(self, told: dict):
        if told["kind"] not in (BUYING, TRIP):
            raise ValueError("a kind of stop this plugin does not know")
        self.id = str(told["route_id"])
        # Whose it is; None from an ED-Finder that has one list for all of them.
        self.commander = told.get("commander")
        self.told = told["stops"]
        self.stops = [Stop(one, told["kind"]) for one in self.told]
        self.done = int(told["done"])
        if not self.stops or not 0 <= self.done <= len(self.stops):
            raise ValueError("a place that is not in the list")


class Said:
    """What there is to show, in words: which stop, whose stops if that is to be said,
    where, what to buy there, what of that has sold out and the system's name to copy.
    ``back``: there is a stop to go back to."""

    def __init__(self, title: str, where: str = "", buy: str = "", system: str = "", back: bool = False,
                 whose: str = "", gone: str = ""):
        self.title = title
        self.whose = whose
        self.where = where
        self.buy = buy
        self.gone = gone
        self.system = system
        self.back = back

    def lines(self) -> "list[str]":
        return [one for one in (self.title, self.whose, self.where, self.buy, self.gone) if one]


class Route:
    """Follows the stops with the member.

    ``ask(url, body, key)`` is as for the tracker: the HTTP status, or
    ``(status, more)`` with a 200's JSON or the seconds to wait; it raises when
    there is no answer. ``running()`` says whether the game is."""

    def __init__(self, ask: Callable[[str, dict, str], Any], settings: Callable[[], "tuple[str, str]"],
                 safe: Callable[[str], bool], config: Callable[[], Any], running: Callable[[], bool],
                 clock: Callable[[], float] = time.monotonic, now: Callable[[], float] = time.time,
                 explores: Optional[Callable[[], bool]] = None, wants_unsold: Callable[[], bool] = lambda: False,
                 wants_elsewhere: Callable[[], bool] = lambda: False):
        self.ask = ask
        # Whether to ask what is on board unsold and where to sell it, and who is told the answer.
        self.wants_unsold = wants_unsold
        self.on_unsold: Callable[[Any, Any], None] = lambda pilot, told: None
        self.asks_unsold = True
        # And whether to ask what another PC of the member's sends. ``more_not_before``: an ED-Finder
        # from before plugin 0.21.0 refuses both the place to sell and that, and is asked again later.
        self.wants_elsewhere = wants_elsewhere
        self.on_elsewhere: Callable[[Any], None] = lambda told: None
        # Who is told what the commander who is flying has sampled, by the same answer as ``on_unsold``.
        self.on_sampled: Callable[[Any, Any], None] = lambda pilot, told: None
        # A stop's name was copied with its key, here or in the tracker's window. On EDMC's main thread.
        self.on_copied: Callable[[], None] = lambda: None
        # How many jumps the route plotted in the game has left to a system, where it ends there.
        self.plotted: Callable[[int], Optional[int]] = lambda system: None
        self.more_not_before = 0.0
        # Whether the box for exploration is ticked on this PC.
        self.explores = explores
        # What is sampled in the system they are in, by the planet's short name. Asked with no lock held.
        self.sampled: "Callable[[], dict[str, SampledThere]]" = dict
        # The kinds of life there are, by the first word of their names.
        self.kinds: "Container[str]" = ()
        self.settings = settings
        self.safe = safe
        self.config = config
        self.running = running
        self.clock = clock
        # The time of day, for how long ago something sold out.
        self.now = now
        # Held for a moment at a time, never while ED-Finder is asked.
        self.lock = threading.Lock()
        # Goes up with everything that may change what is shown.
        self.changes = 0
        # Called on EDMC's main thread when something else may be shown now.
        self.on_change: Callable[[], None] = lambda: None
        # Told what ED-Finder says of the jumps of the member's carriers.
        self.on_carriers: Callable[[Any], None] = lambda jumps: None
        # Its part of EDMC's main window: what was drawn last, and for which of the changes. And
        # whether the tracker's window is open, which has the same stop with the same keys.
        self.panel: Any = None
        self.shown_elsewhere: Callable[[], bool] = lambda: False
        self.drawn: Any = None
        self.told = -1
        self.route: Optional[Stops] = None
        # Where ED-Finder last said the member is; ``route.done`` may be ahead of it.
        self.known = 0
        # The number of the market the ship is docked at, whether that is the stop's, and
        # the tonnes bought there since it was left last.
        self.dock: Optional[int] = None
        # The number of the system it is in, for a trip.
        self.system: Optional[int] = None
        # The system in which ED-Finder was found to be a jump behind, and how often in a row.
        self.behind: "tuple[Optional[int], int]" = (None, 0)
        self.here = False
        # Whose ship that is, and whose stops are asked for.
        self.pilot: Any = None
        # They are in the game, by what it has said last; and whether ED-Finder is told.
        # One from before 0.14.0 refuses the word.
        self.playing = False
        self.tells = True
        # And whether it is told of the box: one from before that refuses the word too.
        self.tells_box = True
        # While that is not known: whose stops ED-Finder says these are.
        self.whose = ""
        # What was gone from the shelf at the stop that is next, and when that was seen.
        self.sold_out: "dict[tuple[int, str], float]" = {}
        # Moves of another commander's list that ED-Finder has not been told of.
        self.owed: "list[dict]" = []
        self.visit = 0
        self.bought: "dict[str, int]" = {}
        # The stop that was next before this one: its place in the list, what was bought
        # there and ``visit``. For whoever presses Next by mistake, and then Back.
        self.left: "Optional[tuple[int, dict[str, int], int]]" = None
        # They have left the stop with some of it bought, and are taking it to where it is
        # for before they come back for the rest; and how often they have, to tell each apart.
        self.carrying = False
        self.loads = 0
        # A trip is back that had waited while they shopped: said until they are at its next stop.
        self.back_on_trip = False
        # They have looked for life since they were last at a stop of the list, or moved it.
        self.exploring = False
        # For whom ED-Finder has answered already, so that a list after that is one they have just
        # sent; and its first stop, until the window has asked for it (``just_came``).
        self.answered_for: Any = self
        self.came: Optional[Stop] = None
        # The last stop was left since EDMC was started: said once, until the next docking.
        self.finished = False
        self.not_before = 0.0
        self.failures = 0
        self.refused = False
        self.wake = threading.Event()
        self.stopping = threading.Event()
        self.thread: Optional[threading.Thread] = None

    # -- what the game says; called from EDMC's main thread

    @quietly
    def entry(self, entry: dict, state: dict, is_beta: bool = False) -> None:
        if is_beta or not isinstance(entry, dict):
            return
        kind = entry.get("event")
        state = state if isinstance(state, dict) else {}
        with self.lock:
            self._in_the_game(kind)
            if kind in EXPLORES or (kind == "Scan" and entry.get("ScanType") == "Detailed"):
                self._explores(True)
            if entry.get("Taxi") is True or entry.get("Multicrew") is True:
                return  # their own ship stays where it is
            self._flown_by(state.get("FID") or (entry.get("FID") if kind == "LoadGame" else None))
            if kind in ("FSDJump", "CarrierJump", "Location"):
                self._arrived(whole(entry.get("SystemAddress")), entry.get("OnFoot") is True)
            elif kind == "StartUp":
                self._arrived(whole(state.get("SystemAddress")))
            if kind == "Docked" or (kind == "Location" and entry.get("Docked") is True):
                self._docked(whole(entry.get("MarketID")))
            elif kind == "StartUp" and state.get("IsDocked"):
                # EDMC was started with the game running: only its own account says where.
                self._docked(whole(state.get("MarketID")))
            elif kind == "Location" and entry.get("OnFoot") is True:
                pass  # in a station's halls, say: the ship has not moved
            elif kind in ("Undocked", "Location", "FSDJump"):
                self._left()
            elif kind == "Died":
                if state.get("OnFoot") is not True:
                    self._lost(state.get("Cargo"))
                    # They wake up somewhere else, and have not left a system of a trip by that.
                    self.system = None
                self.dock = None
                self.here = self.here and self._trip() and self.system is not None
            elif kind in ("MarketBuy", "MarketSell") and self.here and whole(entry.get("MarketID")) in (None, self.dock):
                count = whole(entry.get("Count")) or 0
                self._buys(str(entry.get("Type") or "").strip().lower(), count if kind == "MarketBuy" else -count)

    def _explores(self, yes: bool) -> None:
        """A list of stops to buy at can be left for days with something still to buy. While they
        explore it says no longer where to go next; a stop of it, or a press of Next or Back, does
        that again."""
        if yes != self.exploring:
            self.exploring = yes
            self._changed()

    def _in_the_game(self, kind: Any) -> None:
        """ED-Finder is told at once when that has changed. EDMC says "ShutDown" of a game
        that ended without a word; and the first lines of one come before it is known who
        enters it."""
        playing = kind not in ("Shutdown", "ShutDown")
        if playing == self.playing or kind in ("Fileheader", "Commander"):
            return
        self.playing = playing
        self._ask_now()

    def _ask_now(self) -> None:
        if self.failures == 0:
            self.not_before = 0.0
        self.wake.set()

    def _ask_soon(self) -> None:
        if self.failures == 0 and self.asks_unsold and self.wants_unsold():
            self.not_before = min(self.not_before, self.clock() + JUMPED_SECONDS)
            self.wake.set()

    def _runs(self) -> Optional[bool]:
        """None: the game says that it runs, and EDMC does not see it. On some PCs it cannot,
        and then it would not see it end either."""
        return False if not self.playing else True if self.running() else None

    def _flown_by(self, pilot: Any) -> None:
        """Another commander's ship is somewhere else, and says nothing of this one's."""
        if not pilot or pilot == self.pilot:
            return
        if self.pilot is not None:
            self.dock = self.system = None
            self._see_where()
        if self.whose:
            self.whose = ""
            self._changed()
        self.pilot = pilot
        self._explores(False)
        route = self.route
        if route is not None and route.commander not in (None, pilot):
            if route.done != self.known:
                self.owed.append(self._moving(route))
            self.route, self.known, self.finished, self.here = None, 0, False, False
            self.bought, self.visit, self.left = {}, 0, None
            self.carrying = self.back_on_trip = False
            self._changed()
        # Theirs are asked for at once.
        self._ask_now()

    def _moving(self, route: Stops) -> dict:
        return {"route_id": route.id, "was": self.known, "done": route.done}

    def _arrived(self, system: Optional[int], on_foot: bool = False) -> None:
        """In a system: one of a trip's stops, or away from one."""
        stop = self._stop()
        if on_foot and self.here:
            return  # their ship is still where they left it
        if stop is not None and stop.trip and self.here and system != self.system and self.route is not None:
            # In place before it moves on: the next stop can be the one they are in now.
            self.system = system
            self._move(self.route.done + 1)
        jumped, self.system = system != self.system, system
        if jumped:
            self._ask_soon()
        if self._trip() and self.finished and stop is None:
            self.finished = False
            self._changed()
        self._see_where()

    def _trip(self) -> bool:
        return self.route is not None and self.route.stops[0].trip

    def _docked(self, market: Optional[int]) -> None:
        if self.here and market != self.dock and not self._trip():
            # The game was closed at the stop and it is somewhere else now.
            self._left()
        self.dock = market
        if self.route is not None and any(stop.market == market for stop in self.route.stops):
            self._explores(False)
        if self.carrying and self._where_it_is_for() is not None:
            self.carrying = False
            self._changed()
        if self.finished and not self._trip():
            self.finished = False
            self._changed()
        self._see_where()

    def _see_where(self) -> None:
        """Whether they are at the stop that is next: docked there, or for a trip in that system."""
        stop = self._stop()
        here = stop is not None and (self.system == stop.id64 if stop.trip else self.dock == stop.market)
        if here:
            self.back_on_trip = False
        if here != self.here:
            self.here = here
            self._changed()

    def _left(self) -> None:
        if self._trip():
            self.dock = None
            return
        was_here, bought_some = self.here, self.visit > 0
        self.dock, self.here, self.visit = None, False, 0
        if self.route is None:
            return
        if self.left is not None:
            self.left = (self.left[0], self.left[1], 0)
        # With all of it bought they are done there, also if they left while EDMC was closed.
        if (was_here and not bought_some) or (self.bought and not self._to_buy()):
            self._move(self.route.done + 1)
        elif bought_some:
            self._keep_bought()
            self.carrying = any(stop.brings for stop in self.route.stops)
            self.loads += 1
        if was_here:
            self._changed()

    def _buys(self, symbol: str, count: int) -> None:
        """Bought here, or with a number below nothing sold back."""
        stop = self._stop()
        if stop is None or stop.trip or count == 0 or symbol not in {good.symbol for good in stop.goods}:
            return
        self.visit = max(0, self.visit + count)
        self.carrying = False
        self._hold(symbol, self.bought.get(symbol, 0) + count)

    def _lost(self, cargo: Any) -> None:
        """The ship is gone, and what was bought here and still aboard with it."""
        lost = {str(symbol).lower(): whole(held) or 0
                for symbol, held in (cargo.items() if isinstance(cargo, dict) else ())}

        def rest(goods: "dict[str, int]") -> "dict[str, int]":
            return {symbol: tonnes - lost.get(symbol, 0) for symbol, tonnes in goods.items()
                    if tonnes > lost.get(symbol, 0)}
        self.bought = rest(self.bought)
        self.carrying = False
        if self.left is not None:
            self.left = (self.left[0], rest(self.left[1]), 0)
        self._keep_bought()
        self._changed()

    def _hold(self, symbol: str, tonnes: int) -> None:
        self.bought = {**self.bought, symbol: tonnes}
        if tonnes <= 0:
            del self.bought[symbol]
        self._keep_bought()
        self._changed()

    # -- what the member does; called from EDMC's main thread

    @quietly
    def next(self) -> None:
        with self.lock:
            if self.route is not None:
                self._move(self.route.done + 1)

    @quietly
    def back(self) -> None:
        with self.lock:
            if self.route is not None:
                self._move(self.route.done - 1)

    @quietly
    def settings_changed(self) -> None:
        with self.lock:
            self.refused = False
        self.site_is_back()

    def site_is_back(self) -> None:
        """What waits after a failure is asked now. From any thread, with no lock held."""
        with self.lock:
            self.failures = 0
            self.not_before = self.more_not_before = 0.0
        self.wake.set()

    # -- the list; with the lock held

    def _changed(self) -> None:
        self.changes += 1

    def _stop(self) -> Optional[Stop]:
        """The next one; None when there is none left."""
        route = self.route
        return route.stops[route.done] if route is not None and route.done < len(route.stops) else None

    def _to_buy(self) -> "list[tuple[str, int]]":
        stop = self._stop()
        left = [(good.name, good.tonnes - self.bought.get(good.symbol, 0)) for good in stop.goods] if stop else []
        return [(name, tonnes) for name, tonnes in left if tonnes > 0]

    def _where_it_is_for(self) -> Optional[Stop]:
        """The one they are docked at of those that what was bought is for."""
        return next((stop for stop in self.route.stops if stop.brings and stop.market == self.dock), None) \
            if self.route is not None and self.dock is not None else None

    def _gone(self) -> str:
        """What is still to buy at the next stop and has sold out: "Steel and Titanium sold out
        20 minutes ago", in the words of ED-Finder's pages."""
        stop = self._stop()
        found = [(good.name, self.sold_out[stop.market, good.symbol]) for good in stop.goods
                 if (stop.market, good.symbol) in self.sold_out
                 and good.tonnes > self.bought.get(good.symbol, 0)] if stop is not None else []
        if not found:
            return ""
        names = [name for name, _ in found]
        said = [*names[:2], "%d more kinds of goods" % (len(names) - 2)] if len(names) > 3 else names
        goods = " and ".join(one for one in (", ".join(said[:-1]), said[-1]) if one)
        return "%s sold out %s" % (goods, ago(self.now() - found[0][1]))

    def _move(self, done: int) -> None:
        """Shown at once, and ED-Finder is told as soon as it can be."""
        route = self.route
        if route is None or not 0 <= done <= len(route.stops) or done == route.done:
            return
        self._turn_to(route, done)
        self._explores(False)
        self.carrying = self.back_on_trip = False
        self.finished = done == len(route.stops)
        self.here = False
        self._see_where()
        self._changed()
        self._ask_now()

    # -- what was bought at the stop, kept over a restart of EDMC

    def _turn_to(self, route: Stops, done: int) -> None:
        """To another stop of the list. What was bought at the one that was next is kept
        until something is bought at another, and is there again when they go back."""
        if self.bought:
            self.left = (route.done, self.bought, self.visit)
        route.done, self.bought, self.visit = done, {}, 0
        if self.left is not None and self.left[0] == done:
            _, self.bought, self.visit = self.left
            self.left = None
        self._keep_bought()

    def _all_bought(self) -> dict:
        """For each list, by its number."""
        try:
            kept = json.loads(self.config().get_str(BOUGHT_SETTING) or "{}")
            # As 0.10.0 has written it, which knew one list.
            return {kept["route"]: kept["stops"]} if "route" in kept else dict(kept)
        except (ValueError, TypeError, KeyError):
            return {}  # not by this plugin

    def _keep_bought(self) -> None:
        if self.route is not None:
            self._keep(self.route.id, [one for one in ((self.route.done, self.bought, self.visit), self.left)
                                       if one is not None and one[1]])

    def _keep(self, route_id: str, stops: list) -> None:
        """The newest last, and no more than some. Without stops it is forgotten."""
        kept = {one: held for one, held in self._all_bought().items() if one != route_id}
        if stops:
            kept[route_id] = stops
        newest = dict(list(kept.items())[-LISTS_KEPT:])
        self.config().set(BOUGHT_SETTING, json.dumps(newest, separators=(",", ":")) if newest else "")

    def _read_bought(self) -> None:
        self.bought, self.visit, self.left = {}, 0, None
        route = self.route
        if route is None:
            return
        try:
            for done, held, visit in self._all_bought().get(route.id, ()):
                goods = {str(symbol): count for symbol, count in
                         ((one, whole(tonnes)) for one, tonnes in held.items()) if count is not None}
                if done == route.done:
                    self.bought, self.visit = goods, whole(visit) or 0
                else:
                    self.left = (int(done), goods, whole(visit) or 0)
        except (ValueError, TypeError, KeyError, AttributeError):
            pass  # nothing kept, or not by this plugin

    # -- asking ED-Finder; on this class's own thread

    def one_round(self) -> float:
        """Tell ED-Finder of a move, or ask for the list, if it is time. The seconds until the next round."""
        now = self.clock()
        if self.refused:
            return WAIT_MOST_SECONDS
        if now < self.not_before:
            return self.not_before - now
        key, site = self.settings()
        if not key or not self.safe(site):
            # The plugin's own line in the window says so already.
            return self._later(GAME_EVERY_SECONDS)
        with self.lock:
            route, pilot, system, owed = self.route, self.pilot, self.system, self.owed[0] if self.owed else None
            asked = route.done if route is not None else 0
            moving = owed or (self._moving(route) if route is not None and asked != self.known else None)
        body: dict = {"move": moving} if moving else {}
        if isinstance(pilot, str) and FID.match(pilot):
            body["fid"] = pilot
        playing, runs = self.playing, self._runs()
        if self.tells and runs is not None:
            body["playing"] = runs
        if self.tells_box and self.explores is not None:
            body["sends_exploration"] = self.explores()
        if self.asks_unsold and "fid" in body and self.wants_unsold():
            body["unsold"] = True
            if now >= self.more_not_before:
                body["sell"] = True
        if now >= self.more_not_before and self.wants_elsewhere():
            body["elsewhere"] = True
        try:
            answer = self.ask(site.rstrip("/") + ADDRESS, body, key)
            status, more = answer if isinstance(answer, tuple) else (answer, None)
            if status == 200:
                self._take(more["route"], asked, pilot, more)
                # Not with the lock held, whatever is done with it: the window waits for that lock.
                self.on_elsewhere(more.get("sent_elsewhere"))
                self.on_sampled(pilot, more.get("unsold"))
        except Exception as failure:  # noqa: BLE001 - any failure means "try later"
            logger.info("ED-Finder: asking for the stops failed: %s", failure)
            return self._failed()
        if status == 401:
            self.refused = True
            return WAIT_MOST_SECONDS
        if status == 422 and ("sell" in body or "elsewhere" in body):
            self.more_not_before = now + MORE_AGAIN_SECONDS
            return 0.0
        if status == 422 and "unsold" in body:
            # An ED-Finder from before plugin 0.19.0.
            self.asks_unsold = False
            return 0.0
        if status == 422 and "sends_exploration" in body:
            self.tells_box = False
            return 0.0
        if status == 422 and "playing" in body:
            self.tells = False
            return 0.0
        if status in (404, 405, 422):
            # An ED-Finder from before this, or a list this plugin cannot be told.
            return self._failed(WAIT_MOST_SECONDS)
        if status != 200:
            return self._failed(more if isinstance(more, int) else 0)
        self.failures = 0
        with self.lock:
            if owed is not None:
                # The answer was the list of who is flying now, all the same.
                self.owed.remove(owed)
            again = bool(self.owed) or self.pilot != pilot or self.playing != playing or (
                self.route is not None and self.route.done != self.known)
            jumped = "unsold" in body and self.system != system
            # ED-Finder still has them in the system before: the jump's own line is on its way there. What they
            # sampled here before comes with the next answer, so that is asked for soon, a few times at most.
            unsold = more.get("unsold") if isinstance(more, dict) else None
            seen_in = unsold.get("before_in") if isinstance(unsold, dict) else None
            behind = not jumped and isinstance(seen_in, str) and self.system is not None and seen_in != str(self.system)
            self.behind = (self.behind[0], self.behind[1] + 1) if behind and self.behind[0] == self.system else (self.system, 1 if behind else 0)
            jumped = jumped or (behind and self.behind[1] <= BEHIND_TIMES)
        return 0.0 if again else self._later(
            JUMPED_SECONDS if jumped else GAME_EVERY_SECONDS if self.running() else IDLE_EVERY_SECONDS)

    def _later(self, seconds: float) -> float:
        self.not_before = self.clock() + seconds
        return seconds

    def _failed(self, at_least: float = 0.0) -> float:
        self.failures += 1
        wait = AGAIN_SECONDS[min(self.failures, len(AGAIN_SECONDS)) - 1]
        return self._later(max(float(wait), min(float(at_least), float(WAIT_MOST_SECONDS))))

    def _take(self, told: Any, asked: int, pilot: Any, more: dict) -> None:
        """What ED-Finder says is there. ``asked``: the place in the list when it was asked,
        ``pilot`` who was flying, and ``more`` what else it says of it."""
        found = Stops(told) if told is not None else None
        with self.lock:
            if pilot != self.pilot:
                return  # somebody else is by now, and theirs is asked for next
            known, self.answered_for = self.answered_for == pilot, pilot
            self.sold_out = sold_out_in(more.get("sold_out"))
            self.on_carriers(more.get("carrier_jumps"))
            self.on_unsold(pilot, more.get("unsold"))
            whose = str(more.get("commander_name") or "") if pilot is None else ""
            if whose != self.whose:
                self.whose = whose
                self._changed()
            before = self.route
            if found is None:
                if before is not None:
                    self.route, self.known, self.finished = None, 0, False
                    self.bought, self.visit, self.left = {}, 0, None
                    self.carrying = self.back_on_trip = False
                    self._see_where()
                    self._changed()
                return
            self.known = found.done
            if before is not None and before.id == found.id:
                self._as_it_is_now(before, found)
            if before is not None and before.id == found.id and (before.done == found.done or before.done != asked):
                # Nothing new; or it moved on here while ED-Finder was answering, which goes with the next round.
                return
            self._explores(False)
            self.finished = self.here = self.carrying = False
            self.back_on_trip = (before is not None and not before.stops[0].trip and found.stops[0].trip
                                 and 0 < found.done < len(found.stops))
            if before is not None and before.id == found.id:
                self._turn_to(before, found.done)
            else:
                # What was bought for the one before stays kept: ED-Finder can give a list back
                # under its own number, after a Next by mistake or when a trip has waited.
                self.route = found
                self._read_bought()
                stop = self._stop()
                if before is not None and (stop is None or self.dock != stop.market):
                    self.visit = 0  # they have left that market meanwhile
            self._see_where()
            self.came = self._stop() if known and (before is None or before.id != found.id) and not self.here else None
            self._changed()

    def _as_it_is_now(self, route: Stops, found: Stops) -> None:
        """The same list, answered again: a carrier that it goes to may have jumped meanwhile, and
        ED-Finder gives the system where it is now. What was bought stays, and the place in the list."""
        if found.told == route.told or len(found.stops) != len(route.stops):
            return
        before = self._stop()
        route.told, route.stops = found.told, found.stops
        self._see_where()
        stop = self._stop()
        if before is not None and stop is not None and stop.id64 != before.id64 and not self.here and not self.exploring:
            self.came = stop
        self._changed()

    def start(self) -> None:
        self.thread = threading.Thread(target=self.run, name="ED-Finder stops", daemon=True)
        self.thread.start()

    @quietly
    def stop(self) -> None:
        self.stopping.set()
        self.wake.set()

    def run(self) -> None:
        while not self.stopping.is_set():
            try:
                pause = self.one_round()
            except Exception:  # noqa: BLE001 - it must never stop without a word
                logger.exception("ED-Finder: the stops failed")
                pause = self._failed()
            self.wake.wait(pause)
            self.wake.clear()

    # -- what is shown

    def seen(self) -> "tuple[int, str, Optional[str], str]":
        """Different whenever there may be something new to show: also when "20 minutes ago"
        has become 21, when a planet of the stop has been sampled, and with each jump on the way to it."""
        sampled = self.sampled()
        with self.lock:
            return self.changes, self._gone(), self._still(sampled), self._jumps(self._goes_to())

    def _goes_to(self) -> Optional[Stop]:
        """The stop whose system is said as the one to go to: none where they are at it."""
        if self.carrying and not self.here and self.route is not None:
            return next(one for one in self.route.stops if one.brings)
        return None if self.here else self._stop()

    def _jumps(self, stop: Optional[Stop]) -> str:
        """"3 jumps" to it, where the route plotted in the game ends there; else nothing. Never beside another
        such figure: the stops have none of their own."""
        left = self.plotted(stop.id64) if stop is not None else None
        return "" if left is None else in_jumps(left)

    def _still(self, sampled: "dict[str, SampledThere]") -> Optional[str]:
        """What is left to do at a trip's stop that they are at; None: say its words as they are."""
        stop = self._stop()
        return still_to_do(stop.words, sampled, self.kinds) if stop is not None and stop.trip and self.here else None

    def done_here(self) -> "Optional[tuple[Any, str]]":
        """At a trip's stop where all is sampled: the system after it, for the clipboard."""
        sampled = self.sampled()
        with self.lock:
            route = self.route
            if route is None or self._still(sampled) != "" or route.done + 1 >= len(route.stops):
                return None
            to = route.stops[route.done + 1]
            return ((route.id, "done", route.done), to.system) if to.id64 != self.system else None

    def said(self) -> Optional[Said]:
        """The stop that is next, in words; None when there is nothing to show."""
        sampled = self.sampled()
        with self.lock:
            route, stop = self.route, self._stop()
            if route is None:
                return None
            total = len(route.stops)
            if stop is None:
                return Said("All %d stops done" % total if total > 1 else "Your stop is done", back=True) if self.finished else None
            title = "%s %d of %d: %s" % ("At stop" if self.here else "Next stop", route.done + 1, total, stop.name())
            whose = "Stops for %s" % self.whose if self.whose else ""
            jumps = self._jumps(self._goes_to())
            if stop.trip and jumps:
                title = "%s · %s" % (title, jumps)
            if self.back_on_trip:
                title = "Back to your trip. %s" % title
            if self.carrying and not self.here:
                to = next(one for one in route.stops if one.brings)
                return Said("Bring the goods to %s" % to.station, to.where(jumps), "Then back to %s in %s for the rest" % (
                    stop.station, stop.system), to.system, back=route.done > 0, whose=whose)
            if stop.brings:
                return Said("Stop %d of %d: bring the goods to %s" % (route.done + 1, total, stop.station), stop.where(jumps),
                            "The next stop comes when you leave" if self.here else "", stop.system, back=route.done > 0, whose=whose)
            if stop.trip:
                still = self._still(sampled)
                if still == "":
                    after = route.stops[route.done + 1].system if route.done + 1 < total else ""
                    return Said("Done here. Next: %s" % after if after else "Done here. That was the last stop", "", "", after,
                                back=route.done > 0, whose=whose)
                words = stop.words if still is None else still
                words = "Here: %s" % words if self.here and words else words
                return Said(title, "", words, stop.system, back=route.done > 0, whose=whose)
            left = self._to_buy()
            names = ["%s %s t" % (name, "{:,}".format(tonnes)) for name, tonnes in left[:GOODS_SAID]]
            rest = len(left) - GOODS_SAID
            more = " and %d more kind%s of goods" % (rest, "" if rest == 1 else "s") if rest > 0 else ""
            buy = "Buy %s%s" % (", ".join(names), more) if left else "All bought. The next stop comes when you leave"
            return Said(title, stop.where(jumps), buy, stop.system, back=route.done > 0, whose=whose, gone=self._gone())

    def trips_next(self) -> "Optional[str]":
        """On a trip, the system after the one they are at, or the one they are on the way to."""
        with self.lock:
            stop = self._stop()
            if self.route is None or stop is None or not stop.trip:
                return None
            place = self.route.done + bool(self.here)
            return self.route.stops[place].system if place < len(self.route.stops) else None

    def just_came(self) -> "Optional[tuple[Any, str]]":
        """The system of the stop that is next in a list that has just come from ED-Finder, or whose
        carrier has jumped, for the clipboard: once. Not of one that was there when EDMC was started, or a commander's
        who has just come into the game."""
        with self.lock:
            stop, self.came = self.came, None
            if stop is None or self.route is None or stop.id64 == self.system:
                return None
            return (self.route.id, "came", stop.id64), stop.system

    def copy_next(self) -> "Optional[tuple[Any, str]]":
        """While they shop: the system to go to now, for the clipboard, with something that
        is another for each time. When all is bought at a stop, the next one's; when they
        leave with a part of it, that of the place it is for; and there, that of the stop
        they are coming back to. None where it is the system they are in."""
        with self.lock:
            route, stop = self.route, self._stop()
            if route is None or stop is None or stop.trip or stop.brings:
                return None
            place, to = route.done, None
            if self.carrying:
                to = next(one for one in route.stops if one.brings)
            elif self.here:
                if self.bought and not self._to_buy():
                    to = route.stops[place + 1] if place + 1 < len(route.stops) else None
            elif self.bought and self._where_it_is_for() is not None:
                to = stop
            if to is None or to.id64 == self.system:
                return None
            return (route.id, place, self.loads, to.market), to.system

    def at_the_map(self) -> Optional[str]:
        """For who opens the galaxy map: the system that the list sends them to now. None where
        that is the one they are in, while something is still to buy there, and while a list to
        buy at was left for exploring."""
        with self.lock:
            route, stop = self.route, self._stop()
            if route is None or stop is None or (self.exploring and not stop.trip):
                return None
            to: Optional[Stop] = stop
            if self.carrying and not self.here:
                to = next(one for one in route.stops if one.brings)
            elif self.here:
                done = stop.trip or bool(self.bought and not self._to_buy())
                to = route.stops[route.done + 1] if done and route.done + 1 < len(route.stops) else None
            return to.system if to is not None and to.id64 != self.system else None

    def shopping(self) -> bool:
        """Whether a stop to buy at is next, or the place that it is for, and they are on it."""
        with self.lock:
            stop = self._stop()
            return stop is not None and not stop.trip and not self.exploring

    def leads(self) -> bool:
        """Whether a stop of either kind says where to go next."""
        with self.lock:
            stop = self._stop()
            return stop is not None and (stop.trip or not self.exploring)

    def words_in(self, system: int) -> str:
        """The words of the next stop of a trip where it is in the system with this number, in which they are: for who mines there."""
        with self.lock:
            stop = self._stop()
            return stop.words if stop is not None and stop.trip and stop.id64 == system else ""

    def on_trip(self) -> bool:
        """Whether a system of a trip is next."""
        with self.lock:
            stop = self._stop()
            return stop is not None and stop.trip

    # -- its part of EDMC's main window; on EDMC's main thread

    @quietly
    def attach(self, parent: Any, row: int, wide: int = 420) -> None:
        import tkinter as tk
        frame = self.panel = tk.Frame(parent)
        frame.grid(row=row, column=0, columnspan=2, sticky=tk.EW)
        self.text = tk.Label(frame, text="", anchor=tk.W, justify=tk.LEFT, wraplength=wide)
        self.text.grid(row=0, column=0, sticky=tk.W)
        keys = tk.Frame(frame)
        keys.grid(row=1, column=0, sticky=tk.W, pady=(2, 6))
        self.keys = self.keys_in(tk, keys)
        self._look()

    def keys_in(self, tk: Any, frame: Any, **looks: Any) -> "Keys":
        """Copy (the system), Next and Back in a frame of any window."""
        return Keys(self, tk, frame, **looks)

    @quietly
    def _look(self) -> None:
        self.panel.after(LOOK_EVERY_MS, self._look)
        elsewhere, seen = self.shown_elsewhere(), self.seen()
        if self.drawn == (seen, elsewhere):
            return
        self.drawn = seen, elsewhere
        if self.told != seen[0]:
            self.told = seen[0]
            self.on_change()
        said = self.said()
        # No empty line in the window while there is nothing to say.
        if said is None or elsewhere:
            self.panel.grid_remove()
            return
        self.text["text"] = "\n".join(said.lines())
        self.keys.show(said)
        self.panel.grid()


class Keys:
    """Copy (the system), Next and Back: in EDMC's main window, and in the tracker's."""

    def __init__(self, route: Route, tk: Any, frame: Any, **looks: Any):
        self.frame, self.route = frame, route
        self.system = ""
        self.copy = tk.Button(frame, text="", command=self._copy, **looks)
        self.next = tk.Button(frame, text=NEXT, command=route.next, **looks)
        self.back = tk.Button(frame, text=BACK, command=route.back, **looks)
        self.all = (self.copy, self.next, self.back)

    def show(self, said: Said) -> None:
        if said.system != self.system:
            self.copy["text"] = copy_words(said.system)
        self.system = said.system
        for place, (key, shown) in enumerate(((self.copy, bool(said.system)), (self.next, bool(said.system)),
                                              (self.back, said.back))):
            if shown:
                key.grid(row=0, column=place, padx=(0, 6))
            else:
                key.grid_remove()

    @quietly
    def _copy(self) -> None:
        if self.system:
            self.frame.clipboard_clear()
            self.frame.clipboard_append(self.system)
            self.copy["text"] = copy_words(self.system, True)
            self.route.on_copied()
