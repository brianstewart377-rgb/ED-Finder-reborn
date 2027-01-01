"""The tracker: a small window that stays on top, to have beside the game while
hauling. What your builds still need, most needed first, how much of it is in
the ship and on your carrier, and what to load now.

Where each figure comes from:

- What is still needed, what is on the carrier, what is left to buy, the trips
  and how far along a build is: ED-Finder, as its Haul page has them. They are
  not worked out here.
- What is in the ship, how much it holds and where it is docked: EDMC, on this
  PC. None of it is sent.
- What the market you are at sells: the game's own Market.json, written when you
  open the commodities market, or EDMC's copy of Frontier's list. Not sent.

``Tracker`` follows the game, asks ED-Finder and says what there is to show
(``View``, plain words and numbers). ``Window`` draws a ``View`` with Tk and
knows nothing else; over_game.py draws a few lines of the same ``View`` over the
game.

ED-Finder is asked only while the window is open (or its lines are drawn over
the game), when something has changed and at most every ``ASK_EVERY_SECONDS``, on a thread and a connection of
its own. What changes elsewhere only ED-Finder knows: a tick on the Haul page, and what the member's other commander
delivers from another PC. So while the game runs it is asked once a minute too. The window looks for something new to draw on EDMC's main thread, a few
times a second; no other thread touches Tk. Nothing that goes wrong here reaches
EDMC: it is written to EDMC's log.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import functools
import json
import logging
import math
import os
import re
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable, Optional

from edfinder_panels import Stock, percent_done

ADDRESS = "/api/v1/plugin/tracker"
EVENTS_ADDRESS = "/api/v1/plugin/events"

# What EDMC keeps of the member's choices, on this PC.
OPEN_SETTING = "edfinder_tracker_open"
# TICKED, LAST, ALL, or the market numbers of the builds ticked here.
BUILDS_SETTING = "edfinder_tracker_builds"
# The construction site docked at last.
SITE_SETTING = "edfinder_tracker_site"
ONLY_HERE_SETTING = "edfinder_tracker_only_here"
SIZE_SETTING = "edfinder_tracker_size"
SEE_THROUGH_SETTING = "edfinder_tracker_see_through"
SPOT_SETTING = "edfinder_tracker_spot"
YES = "yes"
# The builds ticked on the Haul page: so it starts.
TICKED = "ticked"
LAST, ALL = "last", "all"
# In points, and how solid the window is.
SIZES = {"Small": 8, "Medium": 10, "Large": 12, "Very large": 15}
SIZE_USUAL = "Medium"
SEE_THROUGH = {"Not at all": 1.0, "A little": 0.85, "Half": 0.65, "A lot": 0.45}
SEE_THROUGH_USUAL = "Not at all"
# As many builds as ED-Finder takes in one question.
TICKED_MAX = 100

ASK_EVERY_SECONDS = 10.0
# For what nobody tells this plugin of: a tick on the Haul page, and what the
# member's other PC delivers.
AGAIN_EVERY_SECONDS = 60.0
# After something the member chose, so that a tick is answered at once.
ASK_BY_HAND_SECONDS = 2.0
# After a failure, longer each time.
ASK_AGAIN_SECONDS = (30, 120)
NO_SUCH_ADDRESS_SECONDS = 60 * 60
# How long the plugin is given to send what the game has just written, so that
# ED-Finder is asked after it knows. Its "kept" (``listening``) usually comes first.
SENT_BY_SECONDS = 4.0
SENT_FOR_SURE_SECONDS = 15.0
# How often the window looks for something new to draw.
LOOK_EVERY_MS = 300
ROWS_MAX = 15
NAMES_MAX = 3
MARKET_FILE = "Market.json"
MARKET_TRIES = 3

DEPOT = "ColonisationConstructionDepot"
# The lines after which ED-Finder's figures are about to change.
MOVED_GOODS = ("ColonisationContribution", "CargoTransfer")
FID = re.compile(r"F[1-9][0-9]{0,19}\Z")
SPOT = re.compile(r"(-?\d{1,6}),(-?\d{1,6})\Z")
GEOMETRY = re.compile(r"\+(-?\d+)\+(-?\d+)\Z")

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)


def quietly(function: Callable) -> Callable:
    """For what EDMC or Tk calls: whatever goes wrong is written to EDMC's log
    (in full the first time) and goes no further."""
    said = []

    @functools.wraps(function)
    def called(*args: Any, **more: Any) -> Any:
        try:
            return function(*args, **more)
        except Exception as failure:  # noqa: BLE001 - see the docstring
            if not said:
                said.append(True)
                logger.exception("ED-Finder: the tracker failed in %s", function.__name__)
            else:
                logger.debug("ED-Finder: the tracker failed in %s: %s", function.__name__, failure)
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


def tonnes(number: int) -> str:
    return "{:,} t".format(number)


# -- the member's choices --------------------------------------------------------------


class Choices:
    """What the member chose in the window, as EDMC keeps it on this PC. What is
    kept wrongly counts as not chosen."""

    def __init__(self, config: Callable[[], Any]):
        self.config = config

    def kept(self, setting: str) -> str:
        return str(self.config().get_str(setting) or "")

    def keep(self, setting: str, value: str) -> None:
        if self.kept(setting) != value:
            self.config().set(setting, value)

    def open(self) -> bool:
        return self.kept(OPEN_SETTING) == YES

    def set_open(self, on: bool) -> None:
        self.keep(OPEN_SETTING, YES if on else "")

    def builds(self) -> Any:
        """TICKED, LAST, ALL, or a tuple of market numbers."""
        kept = self.kept(BUILDS_SETTING)
        if kept in (LAST, ALL):
            return kept
        ticked = tuple(sorted({number for number in map(whole, kept.split(",")) if number is not None}))
        return ticked[:TICKED_MAX] or TICKED

    def set_builds(self, builds: Any) -> None:
        self.keep(BUILDS_SETTING, builds if isinstance(builds, str) else
                   ",".join(str(one) for one in sorted(builds)[:TICKED_MAX]) or LAST)

    def site(self) -> Optional[int]:
        return whole(self.kept(SITE_SETTING))

    def set_site(self, market: int) -> None:
        self.keep(SITE_SETTING, str(market))

    def only_here(self) -> bool:
        return self.kept(ONLY_HERE_SETTING) == YES

    def set_only_here(self, on: bool) -> None:
        self.keep(ONLY_HERE_SETTING, YES if on else "")

    def size(self) -> str:
        kept = self.kept(SIZE_SETTING)
        return kept if kept in SIZES else SIZE_USUAL

    def set_size(self, size: str) -> None:
        self.keep(SIZE_SETTING, size)

    def see_through(self) -> str:
        kept = self.kept(SEE_THROUGH_SETTING)
        return kept if kept in SEE_THROUGH else SEE_THROUGH_USUAL

    def set_see_through(self, how: str) -> None:
        self.keep(SEE_THROUGH_SETTING, how)

    def spot(self) -> "Optional[tuple[int, int]]":
        """Where the window's corner was last."""
        found = SPOT.fullmatch(self.kept(SPOT_SETTING))
        return (int(found.group(1)), int(found.group(2))) if found else None

    def set_spot(self, x: int, y: int) -> None:
        self.keep(SPOT_SETTING, "%d,%d" % (x, y))


# -- what ED-Finder answers ------------------------------------------------------------


class Good:
    def __init__(self, told: dict):
        self.symbol = str(told["symbol"])
        self.name = str(told.get("name") or self.symbol)
        self.left = int(told["left"])
        self.carrier = None if told.get("carrier") is None else int(told["carrier"])
        self.by_carrier = {str(number): int(held) for number, held in told["by_carrier"].items()}
        self.to_buy = int(told["to_buy"])


class Build:
    def __init__(self, told: dict):
        self.market = int(told["market_id"])
        self.system = str(told.get("system") or "")
        self.name = str(told.get("name") or self.system or "Site %d" % self.market)
        self.progress = float(told["progress"])
        self.counted = bool(told["counted"])
        # Only a step of a plan, ticked on the Haul page: what it takes is an estimate.
        self.planned = told.get("planned") is True
        if self.planned:
            # Said beside it here; the words are for a plugin that does not know.
            self.name = self.name.removesuffix(" (planned)")


class Answer:
    """ED-Finder's figures. Raises when they are not what this plugin knows how to read."""

    def __init__(self, told: dict):
        self.builds = [Build(one) for one in told["builds"]]
        self.goods = [Good(one) for one in told["goods"]]
        self.left = int(told["left_t"])
        self.progress = min(1.0, max(0.0, float(told["progress"])))
        self.trips = None if told.get("trips") is None else int(told["trips"])
        self.hold = whole(told.get("hold_size_t"))
        self.carriers = [str(one) for one in told["carriers"]]


# -- where the ship is docked, and what can be loaded there ------------------------------


CARRIER, MARKET = "carrier", "market"
MARKS = {CARRIER: "load here", MARKET: "sold here"}


class Here:
    """What can be loaded where the ship is: tonnes by the good's name. At one
    of the member's own carriers what is on it, at a market what it sells."""

    def __init__(self, kind: str, goods: "dict[str, int]"):
        self.kind = kind
        self.goods = goods

    def wanted(self, good: Good, ship: int) -> int:
        """Tonnes of it to load here, whatever the ship has room for. What is on
        the carrier already is not to be bought again."""
        still = (good.left if self.kind == CARRIER else good.to_buy) - ship
        return max(0, min(still, self.goods.get(good.symbol, 0)))


def sold_in(items: Any, name: str, price: str, stock: str) -> "dict[str, int]":
    """The goods a market has for sale, from its list: the game's Market.json and
    Frontier's list call the same things by different names."""
    found = {}
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict) or whole(item.get(price)) is None:
            continue
        held, symbol = whole(item.get(stock)), str(item.get(name) or "").strip().lower()
        if symbol.startswith("$") and symbol.endswith("_name;"):
            symbol = symbol[1:-len("_name;")]
        if held is not None and symbol:
            found[symbol] = held
    return found


# -- what to show ----------------------------------------------------------------------


class Row:
    """One good. ``here``: it is still wanted, and can be loaded where the ship
    is. ``covered``: what is still needed of it is in the ship and on the carrier
    already."""

    def __init__(self, good: Good, ship: int, here: bool):
        self.name = good.name
        self.left = good.left
        self.ship = ship
        self.carrier = good.carrier
        self.here = here
        self.covered = ship + (good.carrier or 0) >= good.left


class View:
    """What the tracker shows, in words and numbers."""

    def __init__(self, title: str = "", note: str = ""):
        self.title = title
        # From 0 to 1; None when there is nothing to show it of.
        self.progress: Optional[float] = None
        # "10,201 t left · 14 trips"
        self.summary = ""
        # "Planned, an estimate: Step 2: Refinery hub"
        self.planned = ""
        # "Next load: Steel 784 t"; and the same in parts, where there is something to load.
        self.load = ""
        self.load_head = ""
        self.loads: "list[tuple[str, int]]" = []
        self.rows: "list[Row]" = []
        # What the mark beside a row says, and whether the carrier's goods are known.
        self.mark = ""
        self.has_carrier = False
        # "and 4 more kinds of goods, 91 t"
        self.more = ""
        # What is wrong, or what to do; and how old the figures are.
        self.note = note
        self.time = ""
        # The build docked at last is not among ED-Finder's: finished, or a
        # friend's. What is shown is another one.
        self.other = False
        # route.py's words for the stop that is next, when the member has sent some.
        self.stop: Any = None
        # What their carriers hold for the builds, for the second panel over the game; None where there is none.
        self.stock: "Optional[Stock]" = None
        # The clock of the member's carriers, for the lines over the game.
        self.carriers: "list[str]" = []

    def says_load(self) -> bool:
        """With a stop to go to, what to load is said only where it can be loaded: anywhere else
        the stop says what to do next, and that is another thing."""
        return self.stop is None or bool(self.mark)


def stock_of(answer: Answer, aboard: "dict[str, int]", hold: Optional[int], builds: int) -> "Optional[Stock]":
    held = sum(min(good.carrier or 0, good.left) for good in answer.goods)
    if not held:
        return None
    to_buy = sum(max(0, good.to_buy - aboard.get(good.symbol, 0)) for good in answer.goods)
    return Stock(held, sum(good.left for good in answer.goods), to_buy, math.ceil(to_buy / hold) if hold else None, len(answer.carriers), builds)


def planned_line(counted: "list[Build]") -> str:
    """Which of the builds shown are only planned, and that their figures are an estimate."""
    names = [build.name for build in counted if build.planned]
    if not names:
        return ""
    if len(counted) == 1:
        # Its name is the title.
        return "Planned: the figures are an estimate"
    more = len(names) - NAMES_MAX
    return "Planned, so an estimate: %s%s" % (", ".join(names[:NAMES_MAX]), " and %d more build%s" % (more, "" if more == 1 else "s") if more > 0 else "")


def fill(wanted: "list[tuple[str, int]]", room: Optional[int]) -> "list[tuple[str, int]]":
    """What fits in the ship, the first wanted first. With no known room, all of
    the first."""
    if room is None:
        return wanted[:1]
    out = []
    for name, amount in wanted:
        if room <= 0:
            break
        out.append((name, min(amount, room)))
        room -= amount
    return out


def in_words(loads: "list[tuple[str, int]]") -> str:
    text = ", ".join("%s %s" % (name, tonnes(amount)) for name, amount in loads[:NAMES_MAX])
    more = len(loads) - NAMES_MAX
    return text + (" and %d more kind%s of goods" % (more, "" if more == 1 else "s") if more > 0 else "")


def load_of(answer: Answer, aboard: "dict[str, int]", capacity: Optional[int], here: Optional[Here],
            at_site: bool) -> "tuple[str, list[tuple[str, int]]]":
    """What to load now, by ED-Finder's figures less what is in the ship.

    At a market, or at the member's carrier, it is what can be had there. In
    between it is the next load: at the site, or with the ship full, the one
    after what is aboard has been delivered."""
    if not answer.goods:
        return "", []
    for_builds = sum(min(aboard.get(good.symbol, 0), good.left) for good in answer.goods)
    room = None if capacity is None else max(0, capacity - sum(aboard.values()))
    if here is not None:
        wanted = [(good.name, can) for good in answer.goods
                  for can in [here.wanted(good, aboard.get(good.symbol, 0))] if can]
        if room == 0:
            return "Ship full: %s to deliver" % tonnes(for_builds) if for_builds else "Ship full, and none of it is needed", []
        if wanted:
            return "Load here" if here.kind == CARRIER else "Buy here", fill(wanted, room)
        return "Nothing more to %s here" % ("load" if here.kind == CARRIER else "buy"), []
    wanted = [(good.name, still) for good in answer.goods
              for still in [good.left - aboard.get(good.symbol, 0)] if still > 0]
    if not wanted:
        return "All that is needed is in the ship: deliver it", []
    if room is not None and (at_site or room == 0):
        room += for_builds
    if room == 0:
        return "No room: the ship is full of other things", []
    return "Next load", fill(wanted, room)


# -- following the game and asking ED-Finder ---------------------------------------------


class Tracker:
    """Follows the game, asks ED-Finder, and says what to show.

    ``ask(url, body, key)`` gives the HTTP status, or ``(status, more)`` where
    ``more`` is a 200's JSON or the seconds to wait (edfinder_wiring.py's
    ``_answer``), and raises when there is no answer. ``settings()`` is the key and
    ED-Finder's address, ``safe`` whether the key may go there, ``folder()`` the
    journal folder."""

    def __init__(self, ask: Callable[[str, dict, str], Any], settings: Callable[[], "tuple[str, str]"],
                 safe: Callable[[str], bool], folder: Callable[[], Optional[Path]], choices: Choices,
                 clock: Callable[[], float] = time.monotonic, say_time: Optional[Callable[[], str]] = None,
                 running: Callable[[], bool] = lambda: True):
        self.ask = ask
        self.settings = settings
        self.safe = safe
        self.folder = folder
        self.choices = choices
        self.clock = clock
        self.say_time = say_time or (lambda: time.strftime("%H:%M"))
        # Whether the game is.
        self.running = running
        self.window: "Optional[Window]" = None
        # over_game.py's OverGame, for those with an overlay plugin.
        self.over: Any = None
        # route.py's Route: the stops sent from the Haul page.
        self.route: Any = None
        # The lines of edfinder_carriers.py's clock.
        self.carriers: "Callable[[], list[str]]" = list
        # Held for a moment at a time, never while ED-Finder is asked or a file is read.
        self.lock = threading.Lock()
        # Goes up with everything that may change what is shown.
        self.changes = 0
        # What EDMC says of the ship: goods aboard by name, and its room.
        self.fid: Optional[str] = None
        self.aboard: "dict[str, int]" = {}
        self.capacity: Optional[int] = None
        # The number of the market it is docked at.
        self.dock: Optional[int] = None
        # What the market with this number sells, and whether the game itself said so.
        self.market: "Optional[tuple[int, dict[str, int], bool]]" = None
        # A market whose file is still to be read, and the tries left.
        self.to_read: "Optional[tuple[int, int]]" = None
        self.answer: Optional[Answer] = None
        self.answered_at = ""
        self.problem = ""
        # When ED-Finder is next to be asked; None when nothing has changed.
        self.due: Optional[float] = None
        self.not_before = 0.0
        self.last_asked: Optional[float] = None
        self.failures = 0
        # The key was refused, or there is none: nothing is asked until the settings change.
        self.refused = False
        # Goods have moved and ED-Finder has not answered since.
        self.behind = False
        # What the carriers held for the builds before that: goods on the way would count twice, or not at all.
        self.stock: "Optional[Stock]" = None
        # Whether ED-Finder knows of TICKED: one from before plugin 0.11.0 does not.
        self.knows_ticks = True
        self.wake = threading.Event()
        self.stopping = threading.Event()
        self.thread: Optional[threading.Thread] = None

    # -- what happens; called from EDMC's main thread, but for ``listening``

    @quietly
    def entry(self, entry: dict, state: dict, is_beta: bool = False) -> None:
        """A line of the game's journal, and EDMC's own account of the ship."""
        if is_beta or not isinstance(entry, dict):
            return
        kind = entry.get("event")
        state = state if isinstance(state, dict) else {}
        with self.lock:
            before = (self.fid, self.aboard, self.capacity, self.dock)
            fid = state.get("FID")
            if isinstance(fid, str) and FID.fullmatch(fid):
                self.fid = fid
            cargo = state.get("Cargo")
            if isinstance(cargo, dict):
                self.aboard = {str(symbol).lower(): held for symbol, held in
                               ((one, whole(count)) for one, count in cargo.items()) if held is not None}
            room = state.get("CargoCapacity", entry.get("CargoCapacity") if kind == "Loadout" else None)
            if isinstance(room, int) and not isinstance(room, bool):
                self.capacity = whole(room)
            self._follow_dock(kind, entry, state)
            now = (self.fid, self.aboard, self.capacity, self.dock)
            if now != before:
                self.changes += 1
            if now[0] != before[0] or kind == "LoadGame":
                # Nothing was asked while the game was closed.
                self._want(0.0)
            if now[3] != before[3] and self.dock is not None:
                self._want(SENT_BY_SECONDS)
            if kind in MOVED_GOODS:
                self.behind = True
                self.changes += 1
                self._want(SENT_FOR_SURE_SECONDS)
            if kind == DEPOT:
                site = whole(entry.get("MarketID"))
                if site is not None and site != self.choices.site():
                    self.choices.set_site(site)
                    self._want(SENT_BY_SECONDS)

    def _follow_dock(self, kind: Any, entry: dict, state: dict) -> None:
        told = None
        if kind == "Docked" or (kind == "Location" and entry.get("Docked") is True):
            told = entry
        elif kind == "StartUp" and state.get("IsDocked"):
            # EDMC was started with the game running: only its own account says where.
            told = state
        if told is not None:
            self.dock = whole(told.get("MarketID"))
        elif kind in ("Undocked", "Location", "LoadGame", "FSDJump", "Died"):
            self.dock = None
        elif kind == "Market" and whole(entry.get("MarketID")) is not None:
            self.to_read = (int(entry["MarketID"]), MARKET_TRIES)
            self.wake.set()

    @quietly
    def frontiers_list(self, data: Any, is_beta: bool = False) -> None:
        """EDMC has just fetched Frontier's data on the station docked at."""
        if is_beta:
            return
        station = data["lastStarport"] if "lastStarport" in data else {}
        market, sold = whole(station.get("id")), sold_in(station.get("commodities"), "name", "buyPrice", "stock")
        with self.lock:
            # The game's own list of the same market is no older.
            if market is None or not sold or (self.market is not None and self.market[0] == market and self.market[2]):
                return
            self.market = (market, sold, False)
            self.changes += 1

    def listening(self, post: Callable[[str, dict, str], Any]) -> Callable[[str, dict, str], Any]:
        """The same ``post`` that sends the plugin's events, listened to: when
        ED-Finder has kept something new, its figures may have changed."""
        def posted(url: str, body: dict, key: str) -> Any:
            answer = post(url, body, key)
            self._sent(url, answer)
            return answer
        return posted

    @quietly
    def _sent(self, url: str, answer: Any) -> None:
        if (url.endswith(EVENTS_ADDRESS) and isinstance(answer, tuple) and answer[0] == 200
                and isinstance(answer[1], dict) and whole(answer[1].get("kept")) is not None):
            with self.lock:
                self._want(0.0)

    @quietly
    def settings_changed(self) -> None:
        with self.lock:
            self.refused = False
            self.failures = 0
            self.problem = ""
            self.not_before = 0.0
            self._want(0.0)
        if self.window is not None:
            self.window.recolour()

    def site_is_back(self) -> None:
        """What waits after a failure is asked now. From any thread, with no lock held."""
        with self.lock:
            if self.failures and not self.refused:
                self.failures = 0
                self.not_before = 0.0
                self._want(0.0)

    def _want(self, seconds: float) -> None:
        """Ask ED-Finder in so many seconds, or sooner if that was wanted already."""
        at = self.clock() + seconds
        self.due = at if self.due is None else min(self.due, at)
        self.wake.set()

    def _chosen(self) -> None:
        """The member chose other builds: ask soon, unless ED-Finder is not answering."""
        with self.lock:
            if self.failures == 0 and self.last_asked is not None:
                self.not_before = min(self.not_before, self.last_asked + ASK_BY_HAND_SECONDS)
            self._want(0.0)
            self.changes += 1

    # -- the member's choices; called from EDMC's main thread

    def choose(self, builds: Any) -> None:
        self.choices.set_builds(builds)
        self._chosen()

    def tick(self, market: int, on: bool) -> None:
        kept = self.choices.builds()
        ticked = set() if isinstance(kept, str) else set(kept)
        (ticked.add if on else ticked.discard)(market)
        self.choose(tuple(ticked))

    def ticked(self) -> "tuple[int, ...]":
        kept = self.choices.builds()
        return () if isinstance(kept, str) else kept

    def choose_only_here(self, on: bool) -> None:
        self.choices.set_only_here(on)
        with self.lock:
            self.changes += 1

    def builds(self) -> "list[Build]":
        with self.lock:
            return list(self.answer.builds) if self.answer is not None else []

    # -- asking; on this class's own thread

    def _question(self) -> dict:
        builds = self.choices.builds()
        if builds == LAST or (builds == TICKED and not self.knows_ticks):
            site = self.choices.site()
            builds = [site] if site is not None else LAST
        body = {"builds": builds if isinstance(builds, str) else list(builds)}
        if self.fid is not None:
            body["fid"] = self.fid
        return body

    def one_round(self) -> Optional[float]:
        """Read the market's file if there is one to read, and ask if it is time.
        The seconds until the next round; None until something happens."""
        self._read_market()
        again = 1.0 if self.to_read is not None else None
        if not self.choices.open() and not (self.over is not None and self.over.on()):
            return again
        now = self.clock()
        with self.lock:
            if self.refused or self.due is None:
                return again
            wait = max(self.due, self.not_before) - now
        if wait > 0:
            return wait if again is None else min(wait, again)
        key, site = self.settings()
        if not key or not self.safe(site):
            self._failed("Add your key in EDMC's Settings, ED-Finder tab" if not key else
                         "ED-Finder's address in Settings must start with https://", stop=True)
            return again
        with self.lock:
            question = self._question()
            self.due = None
            self.last_asked = now
            self.not_before = now + ASK_EVERY_SECONDS
        try:
            answer = self.ask(site.rstrip("/") + ADDRESS, question, key)
            status, more = answer if isinstance(answer, tuple) else (answer, None)
            told = Answer(more) if status == 200 else None
        except Exception as failure:  # noqa: BLE001 - any failure means "try later"
            logger.info("ED-Finder: asking for the tracker's figures failed: %s", failure)
            self._failed("No answer from ED-Finder")
        else:
            if told is not None:
                self._take(question, told)
            elif status == 401:
                self._failed("ED-Finder did not accept the key: check it in Settings", stop=True)
            elif status == 422 and question["builds"] == TICKED:
                # Then it is the site docked at last, as it was before.
                self.knows_ticks = False
                self._chosen()
            elif status in (404, 405, 422):
                self._failed("This ED-Finder has no tracker yet", NO_SUCH_ADDRESS_SECONDS)
            else:
                self._failed("No answer from ED-Finder", more if isinstance(more, int) else 0)
        with self.lock:
            return again if self.due is None else max(0.0, max(self.due, self.not_before) - self.clock())

    def _take(self, question: dict, told: Answer) -> None:
        ticked = self.ticked()
        if ticked:
            # A build that is finished, or gone from the list, is ticked no more.
            left = tuple(one for one in ticked if one in {build.market for build in told.builds})
            if left != ticked and set(ticked) == set(question["builds"]):
                self.choices.set_builds(left)
        # Before the lock: EDMC's window waits for that, and this can look through all programs of the PC.
        plays = self.running()
        with self.lock:
            self.answer = told
            self.answered_at = self.say_time()
            self.problem = ""
            self.failures = 0
            self.behind = self.due is not None and self.behind
            self.changes += 1
            if plays:
                self._want(AGAIN_EVERY_SECONDS)

    def _failed(self, problem: str, at_least: int = 0, stop: bool = False) -> None:
        with self.lock:
            self.problem = problem
            self.refused = stop
            self.failures += 1
            delay = ASK_AGAIN_SECONDS[min(self.failures, len(ASK_AGAIN_SECONDS)) - 1]
            self.not_before = self.clock() + max(delay, min(at_least, NO_SUCH_ADDRESS_SECONDS))
            if self.due is None:
                self.due = self.clock()
            self.changes += 1

    def _read_market(self) -> None:
        """Read the game's list of what the market sells. It is a file of its own,
        which the game may still be writing: then it is tried again."""
        with self.lock:
            wanted, self.to_read = self.to_read, None
        folder = self.folder() if wanted is not None else None
        if wanted is None or folder is None:
            return
        market, tries = wanted
        try:
            told = json.loads((folder / MARKET_FILE).read_text(encoding="utf-8", errors="replace"))
            if whole(told["MarketID"]) != market:
                raise ValueError("it is another market's")
            sold = sold_in(told["Items"], "Name", "BuyPrice", "Stock")
        except Exception as failure:  # noqa: BLE001 - missing, half written or not a list
            logger.info("ED-Finder: could not read %s: %s", MARKET_FILE, failure)
            with self.lock:
                if tries > 1 and self.to_read is None:
                    self.to_read = (market, tries - 1)
            return
        with self.lock:
            self.market = (market, sold, True)
            self.changes += 1

    def start(self) -> None:
        self.thread = threading.Thread(target=self.run, name="ED-Finder tracker", daemon=True)
        self.thread.start()

    @quietly
    def stop(self) -> None:
        """EDMC is closing. Whether the window is open, and where, is kept already."""
        self.stopping.set()
        self.wake.set()
        if self.over is not None:
            self.over.stop()

    def run(self) -> None:
        pause: Optional[float] = None
        while not self.stopping.is_set():
            self.wake.wait(pause)
            self.wake.clear()
            if self.stopping.is_set():
                return
            try:
                pause = self.one_round()
            except Exception:  # noqa: BLE001 - it must never stop without a word
                logger.exception("ED-Finder: the tracker failed")
                pause = float(ASK_AGAIN_SECONDS[-1])

    # -- what is shown

    def _here(self) -> Optional[Here]:
        if self.dock is None:
            return None
        number = str(self.dock)
        if self.answer is not None and number in self.answer.carriers:
            return Here(CARRIER, {good.symbol: good.by_carrier.get(number, 0) for good in self.answer.goods})
        if self.market is not None and self.market[0] == self.dock:
            return Here(MARKET, self.market[1])
        return None

    def seen(self) -> "tuple[int, Any]":
        """Different whenever there may be something new to show."""
        return self.changes, (self.route.seen() if self.route is not None else None, *self.carriers())

    def view(self) -> View:
        view = self._view()
        view.stop = self.route.said() if self.route is not None else None
        view.carriers = self.carriers()
        return view

    def _view(self) -> View:
        only_here = self.choices.only_here()
        with self.lock:
            told = self.answer
            if told is None:
                return View("ED-Finder tracker", self.problem or "Asking ED-Finder…")
            counted = [build for build in told.builds if build.counted]
            if not counted:
                view = View("No builds", self.problem or "Dock at your construction site once with EDMC running, "
                                                         "and it is here."
                            + (" Or tick a planned build in Haul." if self.choices.builds() == TICKED else ""))
                view.time = self.answered_at
                return view
            here, at_site = self._here(), any(one.market == self.dock for one in told.builds)
            view = View(counted[0].name if len(counted) == 1 else "%d builds" % len(counted), self.problem)
            view.progress = told.progress
            site = self.choices.site() if self.choices.builds() == LAST else None
            view.other = site is not None and all(one.market != site for one in counted)
            view.time = "Updating…" if self.behind and not self.problem else self.answered_at
            view.summary = "%s still to deliver" % tonnes(told.left) if told.left else "Everything is delivered"
            if told.trips:
                view.summary += " · {:,} trip{}".format(told.trips, "" if told.trips == 1 else "s")
            view.planned = planned_line(counted)
            if not self.behind:
                self.stock = stock_of(told, self.aboard, told.hold or self.capacity, len(counted))
            view.stock = self.stock
            head, view.loads = load_of(told, self.aboard, self.capacity or told.hold, here, at_site)
            view.load_head = head if view.loads else ""
            view.load = "%s: %s" % (head, in_words(view.loads)) if view.loads else head
            view.has_carrier = any(good.carrier is not None for good in told.goods)
            view.mark = MARKS[here.kind] if here is not None else ""
            goods = told.goods
            if only_here and here is not None:
                goods = [good for good in goods if here.goods.get(good.symbol, 0)]
            elif only_here and self.dock is not None and not at_site and view.load and not view.note:
                view.note = "Open the commodities market to see what is sold here"
            rows = []
            for good in goods:
                ship = self.aboard.get(good.symbol, 0)
                rows.append(Row(good, ship, here is not None and here.wanted(good, ship) > 0))
            view.rows, rest = rows[:ROWS_MAX], rows[ROWS_MAX:]
            if rest:
                view.more = "and %d more kind%s of goods, %s" % (
                    len(rest), "" if len(rest) == 1 else "s", tonnes(sum(row.left for row in rest)))
            return view

    # -- the button in EDMC's main window

    @quietly
    def attach(self, button: Any, like: Any) -> None:
        """``button`` in EDMC's main window opens and closes the tracker; ``like``
        is a label there, whose colours are those of EDMC's theme."""
        self.window = Window(self, button, like)
        button["command"] = self.window.open_or_close
        if self.over is not None:
            # By now EDMC has loaded every plugin, an overlay too.
            self.over.begin()
        # EDMC paints its theme once every plugin's part is made.
        button.after(LOOK_EVERY_MS, self.window.open_as_left)

    def is_open(self) -> bool:
        """Whether its window is there. For EDMC's main thread."""
        return self.window is not None and self.window.top is not None

    @quietly
    def opened(self, on: bool) -> None:
        self.choices.set_open(on)
        if on:
            self.wanted()

    def wanted(self) -> None:
        """Something shows the figures from now on: ask for them."""
        with self.lock:
            self._want(0.0)


# -- the window --------------------------------------------------------------------------

SHOW, HIDE = "Show tracker", "Hide tracker"


def mixed(widget: Any, one: str, other: str, share: float) -> str:
    """A colour between two."""
    pair = zip(widget.winfo_rgb(one), widget.winfo_rgb(other), strict=True)
    return "#%02x%02x%02x" % tuple(int((a * share + b * (1 - share)) / 257) for a, b in pair)


def on_a_screen(window: Any, x: int, y: int) -> bool:
    """Whether the window's title would be seen there: a second screen may be gone."""
    x, y = x + 40, y + 12
    if sys.platform == "win32":
        import ctypes
        from ctypes import wintypes
        find = ctypes.windll.user32.MonitorFromPoint
        find.argtypes, find.restype = [wintypes.POINT, wintypes.DWORD], ctypes.c_void_p
        return bool(find(wintypes.POINT(x, y), 0))
    return 0 <= x < window.winfo_screenwidth() and 0 <= y < window.winfo_screenheight()


def dark_title(window: Any, dark: bool) -> None:
    """Windows draws the title bar; this asks it for a dark one. Where it cannot, it stays light."""
    if sys.platform != "win32":
        return
    try:
        import ctypes
        from ctypes import wintypes
        window.update_idletasks()
        handle, on = wintypes.HWND(ctypes.windll.user32.GetParent(window.winfo_id())), ctypes.c_int(int(dark))
        ctypes.windll.dwmapi.DwmSetWindowAttribute(handle, 20, ctypes.byref(on), ctypes.sizeof(on))
    except Exception as failure:  # noqa: BLE001 - only a colour
        logger.debug("ED-Finder: no dark title bar: %s", failure)


class Window:
    """The tracker drawn with Tk. Everything here runs on EDMC's main thread."""

    def __init__(self, tracker: Tracker, button: Any, like: Any):
        self.tracker = tracker
        self.choices = tracker.choices
        self.button = button
        self.like = like
        self.top: Any = None
        self.drawn: Any = None
        self.width: Optional[int] = None
        self.saving: Any = None
        button["text"] = SHOW

    @quietly
    def open_as_left(self) -> None:
        if self.choices.open():
            self.open()

    @quietly
    def open_or_close(self) -> None:
        if self.top is None:
            self.open()
        else:
            self.close()

    def open(self) -> None:
        if self.top is not None:
            return
        try:
            self._make()
        except Exception:
            # Half a window is worse than none.
            self._gone()
            self.button["text"] = SHOW
            raise
        self.button["text"] = HIDE
        self.tracker.opened(True)
        self._look()

    @quietly
    def close(self) -> None:
        """Closed by the member: it stays closed, also when EDMC is started again."""
        self._keep_spot()
        self.tracker.opened(False)
        self._gone()
        self.button["text"] = SHOW

    def _gone(self) -> None:
        top, self.top = self.top, None
        if top is not None:
            top.destroy()

    def _make(self) -> None:
        import tkinter as tk
        from tkinter import font

        top = self.top = tk.Toplevel(self.button)
        self.width = None
        # Drawn first and shown after, so that it does not jump about.
        top.withdraw()
        top.title("ED-Finder tracker")
        top.resizable(False, False)
        top.protocol("WM_DELETE_WINDOW", self.close)
        top.attributes("-topmost", True)
        if sys.platform == "win32":
            # A small title bar with a close button, and nothing in the task bar.
            top.attributes("-toolwindow", True)
        family = font.nametofont("TkDefaultFont").actual("family")
        self.plain, self.bold = font.Font(family=family), font.Font(family=family, weight="bold")
        self.large, self.small = font.Font(family=family, weight="bold"), font.Font(family=family)

        body = self.body = tk.Frame(top, padx=10, pady=8)
        body.grid(sticky=tk.NSEW)
        body.columnconfigure(0, weight=1)
        self.title = tk.Label(body, anchor=tk.W, justify=tk.LEFT, font=self.large)
        self.title.grid(row=0, column=0, sticky=tk.EW)
        self.percent = tk.Label(body, anchor=tk.E, font=self.large)
        self.percent.grid(row=0, column=1, sticky=tk.E)
        self.bar = tk.Canvas(body, height=6, highlightthickness=0, borderwidth=0, width=10)
        self.bar.grid(row=1, column=0, columnspan=2, sticky=tk.EW, pady=(3, 4))
        self.bar.bind("<Configure>", self._draw_bar)
        self.done = 0.0
        self.summary = tk.Label(body, anchor=tk.W, justify=tk.LEFT, font=self.plain)
        self.summary.grid(row=2, column=0, columnspan=2, sticky=tk.EW)
        self.planned = tk.Label(body, anchor=tk.W, justify=tk.LEFT, font=self.small)
        self.planned.grid(row=3, column=0, columnspan=2, sticky=tk.EW)
        self.load = tk.Label(body, anchor=tk.W, justify=tk.LEFT, font=self.bold)
        self.load.grid(row=4, column=0, columnspan=2, sticky=tk.EW, pady=(4, 4))
        # The stop that is next, from the Haul page: its words, and its keys.
        self.stop = tk.Frame(body)
        self.stop.grid(row=5, column=0, columnspan=2, sticky=tk.EW, pady=(0, 6))
        self.stop_name = tk.Label(self.stop, anchor=tk.W, justify=tk.LEFT, font=self.bold)
        self.stop_name.grid(row=0, column=0, sticky=tk.EW)
        self.stop_text = tk.Label(self.stop, anchor=tk.W, justify=tk.LEFT, font=self.plain)
        self.stop_text.grid(row=1, column=0, sticky=tk.EW)
        self.stop_keys = tk.Frame(self.stop)
        self.stop_keys.grid(row=2, column=0, sticky=tk.W, pady=(3, 0))
        self.keys = self.tracker.route.keys_in(tk, self.stop_keys, font=self.small, relief=tk.GROOVE, borderwidth=1,
                                               padx=8, pady=1) if self.tracker.route is not None else None
        self.table = tk.Frame(body)
        self.table.grid(row=6, column=0, columnspan=2, sticky=tk.EW)
        self.table.columnconfigure(0, weight=1)
        self.lines: "list[list[Any]]" = []
        self.more = tk.Label(body, anchor=tk.W, font=self.small)
        self.more.grid(row=7, column=0, columnspan=2, sticky=tk.EW)
        self.note = tk.Label(body, anchor=tk.W, justify=tk.LEFT, font=self.small)
        self.note.grid(row=8, column=0, columnspan=2, sticky=tk.EW, pady=(4, 0))
        foot = self.foot = tk.Frame(body)
        foot.grid(row=9, column=0, columnspan=2, sticky=tk.EW, pady=(6, 0))
        foot.columnconfigure(2, weight=1)
        self.menus = []
        for place, (name, filled) in enumerate((("Builds", self._builds_menu), ("Options", self._options_menu))):
            opener = tk.Menubutton(foot, text=name, font=self.small, relief=tk.GROOVE, borderwidth=1, padx=8, pady=2,
                                   takefocus=True)
            menu = tk.Menu(opener, tearoff=False)
            menu["postcommand"] = functools.partial(quietly(filled), menu)
            opener["menu"] = menu
            opener.grid(row=0, column=place, padx=(0, 6))
            self.menus.append((opener, menu))
        self.time = tk.Label(foot, anchor=tk.E, font=self.small)
        self.time.grid(row=0, column=2, sticky=tk.E)

        self._size()
        self._colours()
        top.attributes("-alpha", SEE_THROUGH[self.choices.see_through()])
        self.draw()
        top.update_idletasks()
        spot = self.choices.spot()
        if spot is None or not on_a_screen(top, *spot):
            spot = (max(0, top.winfo_screenwidth() - top.winfo_reqwidth() - 40), 120)
        top.geometry("+%d+%d" % spot)
        dark_title(top, self.dark)
        top.deiconify()
        top.bind("<Configure>", self._moved)

    # -- looks

    def _size(self) -> None:
        points = SIZES[self.choices.size()]
        for one, more in ((self.plain, 0), (self.bold, 0), (self.large, 1), (self.small, -1)):
            one.configure(size=points + more)
        # As wide as the longest rows are at that size; longer lines go on below.
        width = self.plain.measure("0") * 40
        for label in (self.load, self.note, self.summary, self.planned, self.stop_name, self.stop_text):
            label["wraplength"] = width
        self.title["wraplength"] = int(width * 0.8)
        self.body.columnconfigure(0, minsize=int(width * 0.8))
        # Kept free for the marks, so that the window does not change width at each docking.
        self.table.columnconfigure(4, minsize=max(self.small.measure(mark) for mark in MARKS.values()) + 14)

    def _colours(self) -> None:
        """EDMC's theme, as its main window has it: read off a label there."""
        back, fore = str(self.like.cget("background")), str(self.like.cget("foreground"))
        top = self.top
        self.dark = sum(top.winfo_rgb(back)) < sum(top.winfo_rgb(fore))
        self.fore, self.quiet = fore, mixed(top, fore, back, 0.7)
        # Also bold and with a word beside it: never the colour alone.
        self.marked = "#ffffff" if self.dark else "#005a9e"
        self.trough = mixed(top, fore, back, 0.2)
        for widget in (top, self.body, self.table, self.foot, self.stop, self.stop_keys):
            widget["background"] = back
        for label in (self.title, self.percent, self.summary, self.planned, self.more, self.note, self.time,
                      self.stop_name, self.stop_text):
            label.configure(background=back, foreground=fore)
        self.load.configure(background=back, foreground=self.marked)
        for label in (self.more, self.time, self.planned):
            label["foreground"] = self.quiet
        self.bar["background"] = self.trough
        for opener, menu in self.menus:
            opener.configure(background=back, foreground=fore, activebackground=self.trough, activeforeground=fore)
            menu.configure(background=back, foreground=fore, activebackground=fore, activeforeground=back,
                           selectcolor=fore)
        for key in self.keys.all if self.keys is not None else ():
            key.configure(background=back, foreground=fore, activebackground=self.trough, activeforeground=fore)
        for line in self.lines:
            for label in line:
                label["background"] = back
        self.back = back
        self.drawn: Any = None

    @quietly
    def recolour(self) -> None:
        if self.top is not None:
            self._colours()
            dark_title(self.top, self.dark)

    @quietly
    def _draw_bar(self, _event: Any = None) -> None:
        self.bar.delete("all")
        width, height = self.bar.winfo_width(), self.bar.winfo_height()
        if self.done > 0:
            self.bar.create_rectangle(0, 0, max(2, int(width * self.done)), height, fill=self.fore, width=0)

    # -- drawing

    @quietly
    def _look(self) -> None:
        """Draw when there is something new, and look again shortly."""
        if self.top is None:
            return
        self.top.after(LOOK_EVERY_MS, self._look)
        if self.drawn != self.tracker.seen():
            self.draw()

    def draw(self) -> None:
        self.drawn = self.tracker.seen()
        view = self.tracker.view()
        self.title["text"] = view.title
        self.percent["text"] = "" if view.progress is None else "%d%%" % percent_done(view.progress)
        self.done = view.progress or 0.0
        self._draw_bar()
        for label, text in ((self.bar, view.progress is not None), (self.summary, view.summary),
                            (self.planned, view.planned),
                            (self.load, view.load if view.says_load() else ""), (self.more, view.more), (self.note, view.note)):
            if label is not self.bar:
                label["text"] = text
            # No empty line while there is nothing to say.
            (label.grid if text else label.grid_remove)()
        if view.stop is not None and self.keys is not None:
            self.stop_name["text"] = view.stop.title
            self.stop_text["text"] = "\n".join(view.stop.lines()[1:])
            self.keys.show(view.stop)
            self.stop.grid()
        else:
            self.stop.grid_remove()
        self.time["text"] = view.time
        self._draw_rows(view)
        self._stay_in_view()

    def _draw_rows(self, view: View) -> None:
        import tkinter as tk
        rows: "list[tuple[tuple[str, ...], Any, str]]" = []
        if view.rows:
            rows.append((("", "Left", "Ship", "Carrier" if view.has_carrier else "", ""), self.small, self.quiet))
        for row in view.rows:
            carrier = "" if row.carrier is None else "{:,}".format(row.carrier) if row.carrier else "·"
            words = (row.name, "{:,}".format(row.left), "{:,}".format(row.ship) if row.ship else "·", carrier,
                     view.mark if row.here else "")
            rows.append((words, self.bold if row.here else self.plain,
                         self.marked if row.here else self.quiet if row.covered else self.fore))
        while len(self.lines) < len(rows):
            line = [tk.Label(self.table, background=self.back, anchor=tk.W if place in (0, 4) else tk.E, pady=0)
                    for place in range(5)]
            self.lines.append(line)
        for number, line in enumerate(self.lines):
            if number >= len(rows):
                for label in line:
                    label.grid_remove()
                continue
            words, letters, colour = rows[number]
            for place, (label, text) in enumerate(zip(line, words, strict=True)):
                label.configure(text=text, font=self.small if place == 4 else letters, foreground=colour)
                label.grid(row=number, column=place, sticky=tk.EW, padx=(0 if place == 0 else 10, 0))

    # -- the menus, filled each time they are opened

    def _builds_menu(self, menu: Any) -> None:
        import tkinter as tk
        menu.delete(0, tk.END)
        kept, tracker = self.choices.builds(), self.tracker
        # Tk forgets a variable that nothing holds.
        self.held = [tk.StringVar(menu, kept if isinstance(kept, str) else "")]
        for name, value in (("The ones I ticked in Haul", TICKED), ("The site I docked at last", LAST),
                            ("All of them", ALL)):
            menu.add_radiobutton(label=name, value=value, variable=self.held[0],
                                 command=quietly(functools.partial(tracker.choose, value)))
        # A planned one is ticked on the Haul page, and not here.
        builds = [build for build in tracker.builds() if not build.planned]
        if builds:
            menu.add_separator()
        for build in builds:
            on = tk.BooleanVar(menu, build.market in tracker.ticked())
            self.held.append(on)
            where = ", " + build.system if build.system and build.system != build.name else ""
            menu.add_checkbutton(
                label="%s%s · %d%%" % (build.name, where, percent_done(build.progress)), variable=on,
                command=quietly(functools.partial(self._ticked, build.market, on)))

    def _ticked(self, market: int, on: Any) -> None:
        self.tracker.tick(market, bool(on.get()))

    def _options_menu(self, menu: Any) -> None:
        import tkinter as tk
        menu.delete(0, tk.END)
        only = tk.BooleanVar(menu, self.choices.only_here())
        size, clear = tk.StringVar(menu, self.choices.size()), tk.StringVar(menu, self.choices.see_through())
        self.held = [only, size, clear]
        menu.add_checkbutton(label="Only what this market sells", variable=only,
                             command=quietly(lambda: self.tracker.choose_only_here(bool(only.get()))))
        for title, names, kept, chosen in (("Text size", SIZES, size, self._choose_size),
                                           ("See-through", SEE_THROUGH, clear, self._choose_see_through)):
            menu.add_separator()
            menu.add_command(label=title, state=tk.DISABLED)
            for name in names:
                menu.add_radiobutton(label=name, value=name, variable=kept,
                                     command=quietly(functools.partial(chosen, name)))
        if self.tracker.over is not None:
            self.tracker.over.menu(menu, tk, self.held, quietly)

    def _choose_size(self, size: str) -> None:
        self.choices.set_size(size)
        self._size()
        self.draw()

    def _stay_in_view(self) -> None:
        """When it has become wider, move it left as far as it takes to be seen
        whole. Where the member puts it after that is left alone."""
        self.top.update_idletasks()
        width, before = self.top.winfo_reqwidth(), self.width
        self.width = width
        spot = GEOMETRY.search(self.top.geometry())
        room = self.top.winfo_screenwidth()
        if before is None or width <= before or spot is None:
            return
        x, y = int(spot.group(1)), int(spot.group(2))
        if x < room < x + width:
            self.top.geometry("+%d+%d" % (max(0, room - width - 10), y))

    def _choose_see_through(self, how: str) -> None:
        self.choices.set_see_through(how)
        self.top.attributes("-alpha", SEE_THROUGH[how])

    # -- where it is

    @quietly
    def _moved(self, event: Any) -> None:
        """Moved, or grown: kept once it has been still for a moment."""
        if self.top is None or event.widget is not self.top:
            return
        if self.saving is not None:
            self.top.after_cancel(self.saving)
        self.saving = self.top.after(700, self._keep_spot)

    @quietly
    def _keep_spot(self) -> None:
        self.saving = None
        if self.top is None:
            return
        found = GEOMETRY.search(self.top.geometry())
        if found:
            self.choices.set_spot(int(found.group(1)), int(found.group(2)))
