"""The stops a member has sent from ED-Finder's Haul page: the next one, in
EDMC's main window, in the tracker's window and over the game.

ED-Finder keeps the list and the place in it, so that the page shows the same.
Nothing is there unless the member has pressed "Send to EDMC", and with nothing
there this shows nothing.

It moves on by itself when the member has docked at the stop and left. One case
is held back: they bought some of what was to be bought there, and not all of
it. Then they are coming back for the rest, as a ship carries less than a stop
often has, and the stop stays with what is left to buy. Leaving once without
buying anything, or pressing Next, moves on. What they buy is EDMC's to know: it
is counted on this PC and never sent. What they sell back there, or lose with
the ship, is to buy again.

Only their own ship arrives and leaves: a taxi, another's ship and another
commander of theirs move nothing. EDMC and the game may be closed at a stop: what
was bought there is kept, and whether it was on this visit.

ED-Finder is asked for the list once a minute while the game runs and every five
minutes otherwise, since the page is where it is sent from and nothing in the
game says so. That, and the moving on, is on a thread and a connection of its
own; the window looks for something new to draw a few times a second, on EDMC's
main thread. Nothing that goes wrong here reaches EDMC.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import functools
import json
import logging
import os
import threading
import time
from typing import Any, Callable, Optional

ADDRESS = "/api/v1/plugin/route"
# What was bought at the stop being worked on, kept so that EDMC can be closed meanwhile.
BOUGHT_SETTING = "edfinder_route_bought"

GAME_EVERY_SECONDS = 60.0
IDLE_EVERY_SECONDS = 300.0
AGAIN_SECONDS = (60, 300, 900)
WAIT_MOST_SECONDS = 60 * 60
# How often the window looks for something new to draw.
LOOK_EVERY_MS = 500
# A flight in from the star that is worth knowing of before: as ED-Finder's page marks it.
LONG_FLIGHT_LS = 10_000
GOODS_SAID = 6
BUYING = "buying"
COPY, COPIED, NEXT, BACK = "Copy name", "Copied", "Next", "Back"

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


class Good:
    def __init__(self, told: dict):
        self.symbol = str(told["symbol"])
        self.name = str(told["name"])
        self.tonnes = int(told["tonnes"])


class Stop:
    """A station, and what to buy there."""

    def __init__(self, told: dict):
        self.system = str(told["system"])
        self.station = str(told["station"])
        self.market = int(told["market_id"])
        arrival = told.get("arrival_ls")
        self.arrival = None if arrival is None else int(arrival)
        self.goods = [Good(one) for one in told["goods"]]

    def where(self) -> str:
        if self.arrival is None or self.arrival <= LONG_FLIGHT_LS:
            return self.system
        return "%s · {:,} ls from its star".format(self.arrival) % self.system


class Stops:
    """The list, as ED-Finder answered it. Raises when that is not what this plugin knows how to read."""

    def __init__(self, told: dict):
        if told["kind"] != BUYING:
            raise ValueError("a kind of stop this plugin does not know")
        self.id = str(told["route_id"])
        self.stops = [Stop(one) for one in told["stops"]]
        self.done = int(told["done"])
        if not self.stops or not 0 <= self.done <= len(self.stops):
            raise ValueError("a place that is not in the list")


class Said:
    """What there is to show, in words: which stop, where, what to buy there and
    the system's name to copy. ``back``: there is a stop to go back to."""

    def __init__(self, title: str, where: str = "", buy: str = "", system: str = "", back: bool = False):
        self.title = title
        self.where = where
        self.buy = buy
        self.system = system
        self.back = back

    def lines(self) -> "list[str]":
        return [one for one in (self.title, self.where, self.buy) if one]


class Route:
    """Follows the stops with the member.

    ``ask(url, body, key)`` is as for the tracker: the HTTP status, or
    ``(status, more)`` with a 200's JSON or the seconds to wait; it raises when
    there is no answer. ``running()`` says whether the game is."""

    def __init__(self, ask: Callable[[str, dict, str], Any], settings: Callable[[], "tuple[str, str]"],
                 safe: Callable[[str], bool], config: Callable[[], Any], running: Callable[[], bool],
                 clock: Callable[[], float] = time.monotonic):
        self.ask = ask
        self.settings = settings
        self.safe = safe
        self.config = config
        self.running = running
        self.clock = clock
        # Held for a moment at a time, never while ED-Finder is asked.
        self.lock = threading.Lock()
        # Goes up with everything that may change what is shown.
        self.changes = 0
        # Its part of EDMC's main window.
        self.panel: Any = None
        self.drawn = -1
        self.route: Optional[Stops] = None
        # Where ED-Finder last said the member is; ``route.done`` may be ahead of it.
        self.known = 0
        # The number of the market the ship is docked at, whether that is the stop's, and
        # the tonnes bought there since it was left last.
        self.dock: Optional[int] = None
        self.here = False
        # Whose ship that is.
        self.pilot: Any = None
        self.visit = 0
        self.bought: "dict[str, int]" = {}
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
        if entry.get("Taxi") is True or entry.get("Multicrew") is True:
            return  # their own ship stays where it is
        with self.lock:
            self._flown_by(state.get("FID") or (entry.get("FID") if kind == "LoadGame" else None))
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
                self.dock, self.here = None, False
            elif kind in ("MarketBuy", "MarketSell") and self.here and whole(entry.get("MarketID")) in (None, self.dock):
                count = whole(entry.get("Count")) or 0
                self._buys(str(entry.get("Type") or "").strip().lower(), count if kind == "MarketBuy" else -count)

    def _flown_by(self, pilot: Any) -> None:
        """Another commander's ship is somewhere else, and says nothing of this one's."""
        if not pilot or pilot == self.pilot:
            return
        if self.pilot is not None:
            self.dock = None
            self._see_where()
        self.pilot = pilot

    def _docked(self, market: Optional[int]) -> None:
        if self.here and market != self.dock:
            # The game was closed at the stop and it is somewhere else now.
            self._left()
        self.dock = market
        if self.finished:
            self.finished = False
            self._changed()
        self._see_where()

    def _see_where(self) -> None:
        """Whether the ship is at the stop that is next."""
        stop = self._stop()
        here = stop is not None and self.dock == stop.market
        if here != self.here:
            self.here = here
            self._changed()

    def _left(self) -> None:
        was_here, bought_some = self.here, self.visit > 0
        self.dock, self.here, self.visit = None, False, 0
        if self.route is None:
            return
        # With all of it bought they are done there, also if they left while EDMC was closed.
        if (was_here and not bought_some) or (self.bought and not self._to_buy()):
            self._move(self.route.done + 1)
        elif bought_some:
            self._keep_bought()
        if was_here:
            self._changed()

    def _buys(self, symbol: str, count: int) -> None:
        """Bought here, or with a number below nothing sold back."""
        stop = self._stop()
        if stop is None or count == 0 or symbol not in {good.symbol for good in stop.goods}:
            return
        self.visit = max(0, self.visit + count)
        self._hold(symbol, self.bought.get(symbol, 0) + count)

    def _lost(self, cargo: Any) -> None:
        """The ship is gone, and what was bought here and still aboard with it."""
        for symbol, held in (cargo.items() if isinstance(cargo, dict) else ()):
            symbol = str(symbol).lower()
            if symbol in self.bought:
                self._hold(symbol, self.bought[symbol] - (whole(held) or 0))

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
            self.failures = 0
            self.not_before = 0.0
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

    def _move(self, done: int) -> None:
        """Shown at once, and ED-Finder is told as soon as it can be."""
        route = self.route
        if route is None or not 0 <= done <= len(route.stops) or done == route.done:
            return
        route.done = done
        self.finished = done == len(route.stops)
        self._forget_bought()
        self.here = False
        self._see_where()
        self._changed()
        if self.failures == 0:
            self.not_before = 0.0
        self.wake.set()

    # -- what was bought at the stop, kept over a restart of EDMC

    def _forget_bought(self) -> None:
        self.visit = 0
        if self.bought:
            self.bought = {}
            self._keep_bought()

    def _keep_bought(self) -> None:
        kept = "" if self.route is None or not self.bought else json.dumps(
            {"route": self.route.id, "done": self.route.done, "goods": self.bought, "visit": self.visit},
            separators=(",", ":"))
        self.config().set(BOUGHT_SETTING, kept)

    def _read_bought(self) -> "dict[str, int]":
        route, self.visit = self.route, 0
        try:
            kept = json.loads(self.config().get_str(BOUGHT_SETTING) or "")
            if route is not None and (kept["route"], kept["done"]) == (route.id, route.done):
                goods = {str(symbol): count for symbol, count in
                         ((one, whole(held)) for one, held in kept["goods"].items()) if count is not None}
                self.visit = whole(kept.get("visit")) or 0
                return goods
        except (ValueError, TypeError, KeyError, AttributeError):
            return {}  # nothing kept, or not by this plugin
        return {}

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
            route, moving = self.route, None
            asked = route.done if route is not None else 0
            if route is not None and asked != self.known:
                moving = {"route_id": route.id, "was": self.known, "done": asked}
        try:
            answer = self.ask(site.rstrip("/") + ADDRESS, {"move": moving} if moving else {}, key)
            status, more = answer if isinstance(answer, tuple) else (answer, None)
            if status == 200:
                self._take(more["route"], asked)
        except Exception as failure:  # noqa: BLE001 - any failure means "try later"
            logger.info("ED-Finder: asking for the stops failed: %s", failure)
            return self._failed()
        if status == 401:
            self.refused = True
            return WAIT_MOST_SECONDS
        if status in (404, 405, 422):
            # An ED-Finder from before this, or a list this plugin cannot be told.
            return self._failed(WAIT_MOST_SECONDS)
        if status != 200:
            return self._failed(more if isinstance(more, int) else 0)
        self.failures = 0
        with self.lock:
            again = self.route is not None and self.route.done != self.known
        return 0.0 if again else self._later(GAME_EVERY_SECONDS if self.running() else IDLE_EVERY_SECONDS)

    def _later(self, seconds: float) -> float:
        self.not_before = self.clock() + seconds
        return seconds

    def _failed(self, at_least: float = 0.0) -> float:
        self.failures += 1
        wait = AGAIN_SECONDS[min(self.failures, len(AGAIN_SECONDS)) - 1]
        return self._later(max(float(wait), min(float(at_least), float(WAIT_MOST_SECONDS))))

    def _take(self, told: Any, asked: int) -> None:
        """What ED-Finder says is there. ``asked``: the place in the list when it was asked."""
        found = Stops(told) if told is not None else None
        with self.lock:
            before = self.route
            if found is None:
                if before is not None:
                    self.route, self.known, self.finished = None, 0, False
                    self._forget_bought()
                    self._see_where()
                    self._changed()
                return
            self.known = found.done
            if before is not None and before.id == found.id and (before.done == found.done or before.done != asked):
                # Nothing new; or it moved on here while ED-Finder was answering, which goes with the next round.
                return
            self.route = found
            self.finished = self.here = False
            self.bought = self._read_bought()
            self._see_where()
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

    def said(self) -> Optional[Said]:
        """The stop that is next, in words; None when there is nothing to show."""
        with self.lock:
            route, stop = self.route, self._stop()
            if route is None:
                return None
            total = len(route.stops)
            if stop is None:
                return Said("All %d stops done" % total if total > 1 else "Stop done", back=True) if self.finished else None
            title = "%s %d of %d: %s" % ("At stop" if self.here else "Next stop", route.done + 1, total, stop.station)
            left = self._to_buy()
            names = ["%s %s t" % (name, "{:,}".format(tonnes)) for name, tonnes in left[:GOODS_SAID]]
            more = " and %d more" % (len(left) - GOODS_SAID) if len(left) > GOODS_SAID else ""
            buy = "Buy %s%s" % (", ".join(names), more) if left else "All bought: it moves on when you leave"
            return Said(title, stop.where(), buy, stop.system, back=route.done > 0)

    # -- its part of EDMC's main window; on EDMC's main thread

    @quietly
    def attach(self, parent: Any, row: int) -> None:
        import tkinter as tk
        frame = self.panel = tk.Frame(parent)
        frame.grid(row=row, column=0, columnspan=2, sticky=tk.EW)
        self.text = tk.Label(frame, text="", anchor=tk.W, justify=tk.LEFT, wraplength=420)
        self.text.grid(row=0, column=0, sticky=tk.W)
        keys = tk.Frame(frame)
        keys.grid(row=1, column=0, sticky=tk.W, pady=(2, 6))
        self.keys = self.keys_in(tk, keys)
        self._look()

    def keys_in(self, tk: Any, frame: Any, **looks: Any) -> "Keys":
        """Copy name, Next and Back in a frame of any window."""
        return Keys(self, tk, frame, **looks)

    @quietly
    def _look(self) -> None:
        self.panel.after(LOOK_EVERY_MS, self._look)
        if self.drawn == self.changes:
            return
        self.drawn = self.changes
        said = self.said()
        # No empty line in the window while there is nothing to say.
        if said is None:
            self.panel.grid_remove()
            return
        self.text["text"] = "\n".join(said.lines())
        self.keys.show(said)
        self.panel.grid()


class Keys:
    """Copy name, Next and Back: in EDMC's main window, and in the tracker's."""

    def __init__(self, route: Route, tk: Any, frame: Any, **looks: Any):
        self.frame = frame
        self.system = ""
        self.copy = tk.Button(frame, text=COPY, command=self._copy, **looks)
        self.next = tk.Button(frame, text=NEXT, command=route.next, **looks)
        self.back = tk.Button(frame, text=BACK, command=route.back, **looks)
        self.all = (self.copy, self.next, self.back)

    def show(self, said: Said) -> None:
        if said.system != self.system:
            self.copy["text"] = COPY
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
            self.copy["text"] = COPIED
