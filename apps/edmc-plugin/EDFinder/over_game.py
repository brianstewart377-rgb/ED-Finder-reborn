"""The tracker's lines drawn over the game, for members who have an overlay
plugin: EDMCModernOverlay, or the older EDMCOverlay. Both answer to the same
calls, ``edmcoverlay.Overlay()`` with ``send_message(id, text, colour, x, y,
ttl, size)``, on the same canvas of 1280 across. Their published pages are where
that comes from; none of their code is here.

Off until the member ticks it in the tracker's Options, where it is offered only
if an overlay plugin is there. Nothing of an overlay is loaded before that.

What is drawn is the tracker's own ``View``, cut down to a few lines: the build,
that it is only planned where it is, what to load now, and the goods most needed that are still to be fetched; or, with
stops sent from the Haul page, the next of them. It
stays in the left or the right third of the screen, whatever is chosen, and it is
gone when the build docked at last is done.

It works on a thread of its own, because the overlay can keep a caller waiting
(the older one starts a program and connects to it). Only lines that changed are
sent, and all of them again now and then, since the overlay takes a line away by
itself after ``LINE_SECONDS``: if EDMC stops, nothing stays on the game.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import functools
import importlib.util
import logging
import os
import re
import textwrap
import threading
import time
from typing import Any, Callable, Optional

ON_SETTING = "edfinder_tracker_over_game"
SIDE_SETTING = "edfinder_tracker_over_side"
# How far it is moved from where it starts, in steps: in from the edge, and down.
MOVED_SETTING = "edfinder_tracker_over_moved"
YES = "yes"
LEFT, RIGHT = "left", "right"

# The overlay's canvas, whatever size the game's window has.
WIDE, HIGH = 1280, 960
# The lines are a block of this width, this far from the edge to start with.
BLOCK_WIDE, EDGE, TOP = 340, 20, 260
LINE_HIGH = 20
ACROSS_STEP, DOWN_STEP = 20, 40
ACROSS_MOST = 3
UP_MOST, DOWN_MOST = -5, 11
GOODS_MAX = 5
LOAD_LINES = 2
BUY_LINES = 3
GONE_LINES = 2
# Letters that fit across the block, and in a good's name.
LETTERS, NAME_LETTERS = 40, 21
# Where the columns begin in the block: name, left, ship, carrier.
COLUMNS = (0, 182, 234, 280)

# The colours of a line, of what stands out and of the headings: on a dark ground,
# and on nothing, where they must be seen before a white planet and black space.
ON_DARK = ("#ff8c1a", "#ffffff", "#c9a27a")
ON_NOTHING = ("#f07000", "#0095ff", "#f07000")
BEHIND = "#d0000000"
GROUP, PREFIX = "ED-Finder", "edfinder-tracker-"

LOOK_EVERY_SECONDS = 0.5
LINE_SECONDS = 30
AGAIN_SECONDS = 20.0
NO_GAME_SECONDS = 5.0
AFTER_FAILURE_SECONDS = (30, 60, 300)
MOVED = re.compile(r"(-?\d{1,2}),(-?\d{1,2})\Z")

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)

# One line: its text, colour and place.
Line = "tuple[str, str, int, int]"


def found() -> bool:
    """Whether an overlay plugin is there, without loading it."""
    try:
        return importlib.util.find_spec("edmcoverlay") is not None
    except Exception:  # noqa: BLE001 - a broken one is none
        return False


def game_running() -> bool:
    try:
        from monitor import monitor  # EDMC's
        return bool(monitor.game_running())
    except Exception:  # noqa: BLE001 - not told: let the overlay find out
        return True


def held_to(value: int, least: int, most: int) -> int:
    return max(least, min(most, value))


class Place:
    """Where the block goes: a side, and the steps it was moved."""

    def __init__(self, side: str = LEFT, across: int = 0, down: int = 0):
        self.side = RIGHT if side == RIGHT else LEFT
        self.across = held_to(across, 0, ACROSS_MOST)
        self.down = held_to(down, UP_MOST, DOWN_MOST)

    def corner(self) -> "tuple[int, int]":
        """The block's left top corner. On the right side it is its right edge
        that keeps its distance, so that no column falls off the screen."""
        x = EDGE + self.across * ACROSS_STEP
        return (x if self.side == LEFT else WIDE - x - BLOCK_WIDE), TOP + self.down * DOWN_STEP


def lines_of(view: Any, place: Place, dark: bool) -> "dict[str, Any]":
    """The lines to draw, by their ids; none when there is nothing to fetch.
    ``dark``: whether there is a dark ground behind them."""
    normal, marked, quiet = ON_DARK if dark else ON_NOTHING
    stop = view.stop
    done = view.other or view.progress is None or not view.rows
    if done and stop is None:
        return {}
    left, top = place.corner()
    out: "dict[str, Any]" = {}

    def line(name: str, text: str, colour: str, column: int = 0) -> None:
        if text:
            out[PREFIX + name] = (text, colour, left + COLUMNS[column], top)

    if not done:
        share = " %d%%" % int(view.progress * 100)
        line("title", textwrap.shorten(view.title, LETTERS - len(share), placeholder="…") + share, normal)
        if view.planned:
            top += LINE_HIGH
            line("planned", textwrap.shorten(view.planned, LETTERS, placeholder="…"), quiet)
    if stop is not None:
        # The stop says what to buy, so it takes the place of the goods.
        for name, words, most, colour in (("stop", stop.title, 1, marked), ("whose", stop.whose, 1, quiet),
                                          ("where", stop.where, 1, normal), ("buy", stop.buy, BUY_LINES, normal),
                                          ("gone", stop.gone, GONE_LINES, quiet)):
            for number, text in enumerate(textwrap.wrap(words, LETTERS, max_lines=most, placeholder="…")):
                top += LINE_HIGH
                line("%s%d" % (name, number), text, colour)
    if done or (stop is not None and not view.mark):
        return out
    for number, text in enumerate(textwrap.wrap(view.load, LETTERS, max_lines=LOAD_LINES, placeholder="…")):
        top += LINE_HIGH
        line("load%d" % number, text, marked)
    if stop is not None:
        return out
    # What can be had here first, else as the tracker has them: most needed first.
    rows = sorted((row for row in view.rows if not row.covered), key=lambda row: not row.here)[:GOODS_MAX]
    if rows:
        top += LINE_HIGH
        for column, text in enumerate(("Left", "Ship", "Carrier" if view.has_carrier else ""), start=1):
            line("head%d" % column, text, quiet, column)
    for number, row in enumerate(rows):
        top += LINE_HIGH
        colour = marked if row.here else normal
        name = ("> " if row.here else "") + row.name
        line("good%d-0" % number, name if len(name) <= NAME_LETTERS else name[:NAME_LETTERS - 1] + "…", colour)
        for column, amount in enumerate((row.left, row.ship, row.carrier), start=1):
            line("good%d-%d" % (number, column), "{:,}".format(amount) if amount else "", colour, column)
    return out


class OverGame:
    """Draws the tracker's lines over the game while the member wants that.

    ``tracker`` is tracker.py's ``Tracker``. ``there``, ``running`` and ``clock``
    are given in so that it can be tested without an overlay and the game."""

    def __init__(self, tracker: Any, there: Callable[[], bool] = found, running: Callable[[], bool] = game_running,
                 clock: Callable[[], float] = time.monotonic):
        self.tracker = tracker
        self.choices = tracker.choices
        self.look_for = there
        self.running = running
        self.clock = clock
        # Whether EDMC has loaded all its plugins, and then whether an overlay is one of them.
        self.begun = False
        self.is_there: Optional[bool] = None
        self.client: Any = None
        # What is on the game now, and when all of it was sent last.
        self.drawn: "dict[str, Any]" = {}
        self.drawn_at = 0.0
        # What the lines were made of, to make them again only when that changed.
        self.seen: Any = None
        self.lines: "dict[str, Any]" = {}
        # The side the overlay keeps them together for, and whether on a dark ground.
        self.grouped: Optional[str] = None
        self.dark = False
        self.failures = 0
        self.not_before = 0.0
        self.stopping = threading.Event()
        self.wake = threading.Event()
        self.thread: Optional[threading.Thread] = None

    # -- the member's choices; called from EDMC's main thread

    def there(self) -> bool:
        """Looked for once, when EDMC has loaded its plugins: it does that only when it starts."""
        if not self.begun:
            return False
        if self.is_there is None:
            self.is_there = self.look_for()
        return self.is_there

    def on(self) -> bool:
        return self.choices.kept(ON_SETTING) == YES and self.there()

    def place(self) -> Place:
        moved = MOVED.fullmatch(self.choices.kept(MOVED_SETTING))
        across, down = (int(moved.group(1)), int(moved.group(2))) if moved else (0, 0)
        return Place(self.choices.kept(SIDE_SETTING), across, down)

    def choose(self, on: bool) -> None:
        self.choices.keep(ON_SETTING, YES if on else "")
        self.begin()
        self.wake.set()
        self.tracker.wanted()

    def move_to(self, place: Place) -> None:
        self.choices.keep(SIDE_SETTING, place.side)
        self.choices.keep(MOVED_SETTING, "%d,%d" % (place.across, place.down))
        self.wake.set()

    def nudge(self, across: int, down: int) -> None:
        now = self.place()
        self.move_to(Place(now.side, now.across + across, now.down + down))

    def menu(self, menu: Any, tk: Any, held: list, safely: Callable[[Callable], Callable]) -> None:
        """Its part of the tracker's Options. Nothing without an overlay plugin."""
        if not self.there():
            return
        place, inwards = self.place(), "right" if self.place().side == LEFT else "left"
        on, side = tk.BooleanVar(menu, self.on()), tk.StringVar(menu, place.side)
        held += [on, side]
        menu.add_separator()
        menu.add_command(label="Over the game", state=tk.DISABLED)
        menu.add_checkbutton(label="Draw it over the game", variable=on,
                             command=safely(lambda: self.choose(bool(on.get()))))
        if not self.on():
            return
        for name, value in (("On the left", LEFT), ("On the right", RIGHT)):
            menu.add_radiobutton(label=name, value=value, variable=side,
                                 command=safely(functools.partial(self.move_to, Place(value, place.across, place.down))))
        for name, across, down in (("Up a bit", 0, -1), ("Down a bit", 0, 1), ("A bit to the %s" % inwards, 1, 0),
                                   ("Back to the edge", -ACROSS_MOST, 0)):
            menu.add_command(label=name, command=safely(functools.partial(self.nudge, across, down)))

    # -- drawing; on this class's own thread

    def begin(self) -> None:
        """Every plugin is loaded: start the thread, if the member wants the
        lines. It ends by itself when they do not."""
        self.begun = True
        if self.on() and not self.stopping.is_set() and (self.thread is None or not self.thread.is_alive()):
            self.thread = threading.Thread(target=self.run, name="ED-Finder over the game", daemon=True)
            self.thread.start()

    def stop(self) -> None:
        """EDMC is closing. It is not made to wait: what is not taken away now goes by itself."""
        self.stopping.set()
        self.wake.set()

    def run(self) -> None:
        while not self.stopping.is_set() and self.on():
            self.wake.wait(self.one_round())
            self.wake.clear()
        try:
            self.clear()
        except Exception as failure:  # noqa: BLE001 - it goes by itself
            logger.debug("ED-Finder: the lines over the game were not taken away: %s", failure)

    def one_round(self) -> float:
        """Draw what has changed. The seconds until the next look."""
        now = self.clock()
        if now < self.not_before:
            return self.not_before - now
        try:
            if not self.running():
                # The overlay goes with the game, and what it drew with it.
                self.drawn = {}
                return NO_GAME_SECONDS
            self.draw(now)
            self.failures = 0
        except Exception as failure:  # noqa: BLE001 - whatever an overlay does, EDMC goes on
            self.failures += 1
            if self.failures == 1:
                logger.info("ED-Finder: the overlay did not take the tracker's lines: %s", failure)
            self.client, self.drawn = None, {}
            wait = AFTER_FAILURE_SECONDS[min(self.failures, len(AFTER_FAILURE_SECONDS)) - 1]
            self.not_before = self.clock() + wait
            return float(wait)
        return LOOK_EVERY_SECONDS

    def draw(self, now: float) -> None:
        seen = (self.tracker.seen(), self.choices.kept(SIDE_SETTING), self.choices.kept(MOVED_SETTING))
        if seen != self.seen:
            view, place = self.tracker.view(), self.place()
            self.lines = lines_of(view, place, self.dark)
            if self.lines and self.grouped != place.side:
                self._group(place.side)
                self.lines = lines_of(view, place, self.dark)
            self.seen = seen
        again = now - self.drawn_at >= AGAIN_SECONDS
        if again or not self.drawn:
            self.drawn_at = now
        for name in [name for name in self.drawn if name not in self.lines]:
            self._send(name, ("", *self.drawn[name][1:]))
            del self.drawn[name]
        for name, line in self.lines.items():
            if again or self.drawn.get(name) != line:
                self._send(name, line)
                self.drawn[name] = line

    def clear(self) -> None:
        """Both overlays take a line away when its text is empty."""
        while self.drawn and self.client is not None:
            name, line = self.drawn.popitem()
            self._send(name, ("", *line[1:]))

    def _send(self, name: str, line: Any) -> None:
        if self.client is None:
            import edmcoverlay
            self.client = edmcoverlay.Overlay()
        text, colour, x, y = line
        self.client.send_message(name, text, colour, x, y, ttl=LINE_SECONDS, size="normal")

    def _group(self, side: str) -> None:
        """Ask the newer overlay to keep the lines together, with a dark ground
        behind them, for a bright planet. The older one has no such call: there
        the lines stand on nothing."""
        self.grouped, self.dark = side, False
        import edmcoverlay
        told = getattr(edmcoverlay, "MODERN_OVERLAY_IDENTITY", None)
        if not isinstance(told, dict) or told.get("plugin") != "EDMCModernOverlay":
            return
        try:
            from overlay_plugin.overlay_api import define_plugin_group
            define_plugin_group(plugin_group=GROUP, matching_prefixes=[PREFIX], id_prefix_group="Tracker",
                                id_prefixes=[PREFIX], id_prefix_group_anchor="nw" if side == LEFT else "ne",
                                background_color=BEHIND, background_border_width=6)
            self.dark = True
        except Exception as failure:  # noqa: BLE001 - the lines are drawn without it
            logger.info("ED-Finder: the overlay gave the tracker no dark ground: %s", failure)
