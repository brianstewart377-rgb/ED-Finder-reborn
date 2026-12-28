"""The tracker's lines drawn over the game, and what to do in the system you are in
(``HereOverGame``, further down), for members who have an overlay plugin: EDMCModernOverlay, or the older EDMCOverlay. Both answer to the same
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

EDMCModernOverlay is given panels to draw (edfinder_panels.py): boxes, bars and words,
both of these in the one place on the screen, and a short note at the top of it for a
few seconds. The older EDMCOverlay is given plain lines, as before the panels.

The two are never there at once. While there is something to do in this system its lines
have the screen; otherwise the tracker's have, where they are switched on. With stops to buy
at the tracker's keep it, but for a planet that they have mapped or sampled: one that is only
passed, or that the site is on, hides no stop.

Each works on a thread of its own, because the overlay can keep a caller waiting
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
import sys
import textwrap
import threading
import time
from typing import Any, Callable, Optional

import edfinder_panels as panels

ON_SETTING = "edfinder_tracker_over_game"
SIDE_SETTING = "edfinder_tracker_over_side"
# How far it is moved from where it starts, in steps: in from the edge, and down.
MOVED_SETTING = "edfinder_tracker_over_moved"
# The same three for what to do in the system you are in.
HERE_SETTINGS = ("edfinder_here_over_game", "edfinder_here_over_side", "edfinder_here_over_moved")
# The panels have one place, whichever is there; and the notes a choice of their own.
PANEL_SETTINGS = ("edfinder_panel_side", "edfinder_panel_moved")
NOTES_SETTING = "edfinder_notes_over_game"
YES, NO = "yes", "no"
# How much of the game a panel's ground hides, of a hundred, as the member typed it; nothing for the
# plugin's own figure. Kept on this PC like the rest, and sent nowhere.
SOLID_SETTING = "edfinder_over_solid"
SOLID_WORDS = "How solid the panel is, %% (empty: %d, 0: dark behind the words only, 100: hides the game)" % panels.SOLID_USUAL
LEFT, RIGHT = "left", "right"

# The overlay's canvas, whatever size the game's window has.
WIDE, HIGH = 1280, 960
# The lines are a block of this width, this far from the edge to start with.
BLOCK_WIDE, EDGE, TOP = 340, 20, 260
LINE_HIGH = 20
ACROSS_STEP, DOWN_STEP = 20, 40
ACROSS_MOST = 3
UP_MOST, DOWN_MOST = -5, 11
# What to do here starts low on the right. SrvSurvey draws at the top, on the left and in
# the middle of the right side (its wiki, "Custom overlay positioning", December 2026).
HERE_TOP, HERE_UP_MOST, HERE_DOWN_MOST = 660, -15, 2
HERE_ROWS = 10
# The panels start on the right, high enough to grow downwards. The note is in the middle, at the top.
PANEL_TOP, PANEL_UP_MOST, PANEL_DOWN_MOST = 150, -3, 11
NOTE_LEFT, NOTE_TOP = WIDE // 2, 100
NOTE_SECONDS = 8.0
# One that waited so long is not said any more.
NOTE_OLD_SECONDS = 30.0
EXAMPLE_SECONDS = 30.0
GOODS_MAX = 5
LOAD_LINES = 2
BUY_LINES = 3
GONE_LINES = 2
# Letters that fit across the block, and in a good's name.
LETTERS, NAME_LETTERS = 40, 21
# Where the columns begin in the block: name, left, ship, carrier.
COLUMNS = (0, 182, 234, 280)

# The colours of a plain line, of what stands out and of the headings. They stand on nothing,
# and must be seen before a white planet and black space.
ON_NOTHING = ("#f07000", "#0095ff", "#f07000")
GROUP, PREFIX, HERE_PREFIX, NOTE_PREFIX = "ED-Finder", "edfinder-tracker-", "edfinder-here-", "edfinder-note-"

LOOK_EVERY_SECONDS = 0.5
LINE_SECONDS = 30
AGAIN_SECONDS = 20.0
NO_GAME_SECONDS = 5.0
# With the game shut EDMC looks through all programs of the PC each time it is asked: so often at most.
LOOK_FOR_GAME_SECONDS = 15.0
AFTER_FAILURE_SECONDS = (30, 60, 300)
MOVED = re.compile(r"(-?\d{1,2}),(-?\d{1,2})\Z")

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)

# One line: its text, colour and place.
Line = "tuple[str, str, int, int]"


def found() -> bool:
    """Whether an overlay plugin is there, without loading it. Another plugin may have it loaded
    already, and then not every overlay can be looked for."""
    try:
        return sys.modules.get("edmcoverlay") is not None or importlib.util.find_spec("edmcoverlay") is not None
    except Exception:  # noqa: BLE001 - a broken one is none
        return False


def is_modern() -> bool:
    """Whether the overlay is EDMCModernOverlay, by the name it gives itself. Its guide says that
    ``edmcoverlay`` has that name. In its version 0.9.2 it has not: the name is only in the file
    that its ``Overlay`` comes from (seen in the game, 26 December 2026)."""
    try:
        import edmcoverlay
        inner = sys.modules.get(str(getattr(edmcoverlay.Overlay, "__module__", "")))
        told = [getattr(one, "MODERN_OVERLAY_IDENTITY", None) for one in (edmcoverlay, inner)]
    except Exception:  # noqa: BLE001 - then nothing is drawn anyway
        return False
    return any(isinstance(one, dict) and one.get("plugin") == "EDMCModernOverlay" for one in told)


# When it was last seen to be shut, by the clock of ``time.monotonic``.
_shut_at = float("-inf")


def game_running() -> bool:
    """While it runs EDMC knows it at once. That it is shut stays true for some seconds, for all
    that ask: it takes a minute from the game's start to the first line of a commander."""
    global _shut_at
    if time.monotonic() - _shut_at < LOOK_FOR_GAME_SECONDS:
        return False
    try:
        from monitor import monitor  # EDMC's
        runs = bool(monitor.game_running())
    except Exception:  # noqa: BLE001 - not told: let the overlay find out
        return True
    _shut_at = float("-inf") if runs else time.monotonic()
    return runs


def held_to(value: int, least: int, most: int) -> int:
    return max(least, min(most, value))


class Place:
    """Where the block goes: a side, and the steps it was moved."""
    top, up_most, down_most = TOP, UP_MOST, DOWN_MOST

    def __init__(self, side: str = LEFT, across: int = 0, down: int = 0):
        self.side = RIGHT if side == RIGHT else LEFT
        self.across = held_to(across, 0, ACROSS_MOST)
        self.down = held_to(down, self.up_most, self.down_most)

    def corner(self) -> "tuple[int, int]":
        """The block's left top corner. On the right side it is its right edge
        that keeps its distance, so that no column falls off the screen."""
        x = EDGE + self.across * ACROSS_STEP
        return (x if self.side == LEFT else WIDE - x - BLOCK_WIDE), self.top + self.down * DOWN_STEP


class HerePlace(Place):
    top, up_most, down_most = HERE_TOP, HERE_UP_MOST, HERE_DOWN_MOST


class PanelPlace(Place):
    top, up_most, down_most = PANEL_TOP, PANEL_UP_MOST, PANEL_DOWN_MOST

    def corner(self) -> "tuple[int, int]":
        x = EDGE + self.across * ACROSS_STEP
        return (x if self.side == LEFT else WIDE - x - panels.WIDTH), self.top + self.down * DOWN_STEP


class Notes:
    """The short notes that wait for their turn at the top of the screen."""

    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self.clock = clock
        self.lock = threading.Lock()
        self.waiting: "list[tuple[float, panels.Note]]" = []
        self.shown: Optional[panels.Note] = None
        self.until = 0.0

    def add(self, note: "panels.Note") -> None:
        with self.lock:
            self.waiting.append((self.clock(), note))

    def now(self) -> "Optional[panels.Note]":
        """The one to show, each for a few seconds, the oldest first."""
        with self.lock:
            now = self.clock()
            if self.shown is not None and now < self.until:
                return self.shown
            self.shown = None
            while self.waiting and self.shown is None:
                came, note = self.waiting.pop(0)
                if now - came < NOTE_OLD_SECONDS:
                    self.shown, self.until = note, now + NOTE_SECONDS
            return self.shown


def lines_of(view: Any, place: Place) -> "dict[str, Any]":
    """The lines to draw, by their ids; none when there is nothing to fetch and no
    carrier about to jump."""
    normal, marked, quiet = ON_NOTHING
    stop = view.stop
    done = view.other or view.progress is None or not view.rows
    if done and stop is None and not view.carriers:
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
    # Before the goods, which can be many or none.
    for number, text in enumerate(part for one in view.carriers for part in textwrap.wrap(one, LETTERS)):
        top += LINE_HIGH
        line("carrier%d" % number, text, normal)
    if done or not view.says_load():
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


def rows_of(line: str) -> "list[str]":
    """A line cut to the block's width, between two of its parts where it can be."""
    out: "list[str]" = []
    for part in line.split(" · "):
        if out and len(out[-1]) + 3 + len(part) <= LETTERS:
            out[-1] += " · " + part
        else:
            out += textwrap.wrap(part, LETTERS) or [""]
    return out


def lines_here(lines: "list[str]", place: Place) -> "dict[str, Any]":
    """What to do in this system, to draw: the first line stands out."""
    normal, marked, _ = ON_NOTHING
    left, top = place.corner()
    rows = [(text, marked if number == 0 else normal) for number, line in enumerate(lines) for text in rows_of(line)]
    return {"%s%d" % (HERE_PREFIX, number): (text, colour, left, top + number * LINE_HIGH)
            for number, (text, colour) in enumerate(rows[:HERE_ROWS])}


class OverGame:
    """Draws the tracker's lines over the game while the member wants that.

    ``tracker`` is tracker.py's ``Tracker``. ``there``, ``running`` and ``clock``
    are given in so that it can be tested without an overlay and the game."""

    on_setting, side_setting, moved_setting = ON_SETTING, SIDE_SETTING, MOVED_SETTING
    prefix, together, a_place, side_usual = PREFIX, "Tracker", Place, LEFT
    solid_words = SOLID_WORDS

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
        # The side the overlay was told to keep the panel on.
        self.grouped: Optional[str] = None
        # Whether it is the overlay that draws panels; None until it is known.
        self.panels: Optional[bool] = None
        # What to do in this system, which takes turns with these.
        self.here: "Optional[HereOverGame]" = None
        # Whether there is something of its own to draw, although the other has the screen.
        self.has = False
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
        return self.choices.kept(self.on_setting) == YES and self.there()

    def draws_panels(self) -> bool:
        """Asked only once the member wants something drawn: it loads the overlay plugin."""
        if self.panels is None:
            self.panels = is_modern()
        return self.panels

    def _kept_place(self) -> "tuple[str, str]":
        return PANEL_SETTINGS if self.draws_panels() else (self.side_setting, self.moved_setting)

    def _placed(self, side: str, across: int, down: int) -> Place:
        return (PanelPlace if self.draws_panels() else self.a_place)(side, across, down)

    def _side_before(self) -> str:
        """Where the plain lines stood, for a member who had chosen that before there were panels."""
        if not self.draws_panels():
            return self.side_usual
        return self.choices.kept(HERE_SETTINGS[1]) or self.choices.kept(SIDE_SETTING) or RIGHT

    def place(self) -> Place:
        side, moved_by = self._kept_place()
        moved = MOVED.fullmatch(self.choices.kept(moved_by))
        across, down = (int(moved.group(1)), int(moved.group(2))) if moved else (0, 0)
        return self._placed(self.choices.kept(side) or self._side_before(), across, down)

    def solid_typed(self) -> str:
        return self.choices.kept(SOLID_SETTING)

    def solid(self) -> int:
        """How much of the game the panels' ground hides, of a hundred: the member's figure, or ours."""
        typed = self.solid_typed().strip()
        return int(typed) if typed.isdigit() and int(typed) <= 100 else panels.SOLID_USUAL

    def choose_solid(self, text: str) -> None:
        """A figure that cannot be used is not kept: the box is then empty, and says which counts."""
        text = text.strip()
        self.choices.keep(SOLID_SETTING, text if text.isdigit() and int(text) <= 100 else "")
        self.wake.set()

    def choose(self, on: bool) -> None:
        self.choices.keep(self.on_setting, YES if on else "")
        self.begin()
        if self.here is not None:
            self.here.begin()
        self.wake.set()
        self.tracker.wanted()

    def move_to(self, place: Place) -> None:
        side, moved_by = self._kept_place()
        self.choices.keep(side, place.side)
        self.choices.keep(moved_by, "%d,%d" % (place.across, place.down))
        self.wake.set()

    def nudge(self, across: int, down: int) -> None:
        now = self.place()
        self.move_to(self._placed(now.side, now.across + across, now.down + down))

    def menu(self, menu: Any, tk: Any, held: list, safely: Callable[[Callable], Callable]) -> None:
        """Its part of the tracker's Options. Nothing without an overlay plugin."""
        if not self.there():
            return
        on = tk.BooleanVar(menu, self.on())
        held.append(on)
        menu.add_separator()
        menu.add_command(label="Over the game", state=tk.DISABLED)
        menu.add_checkbutton(label="Draw it over the game", variable=on,
                             command=safely(lambda: self.choose(bool(on.get()))))
        if self.on():
            self.places(menu, tk, held, safely)

    def places(self, menu: Any, tk: Any, held: list, safely: Callable[[Callable], Callable]) -> None:
        """The part of a menu that says where on the screen."""
        place, inwards = self.place(), "right" if self.place().side == LEFT else "left"
        side = tk.StringVar(menu, place.side)
        held.append(side)
        for name, value in (("On the left", LEFT), ("On the right", RIGHT)):
            menu.add_radiobutton(label=name, value=value, variable=side,
                                 command=safely(functools.partial(self.move_to, self._placed(value, place.across, place.down))))
        for name, across, down in (("Up a bit", 0, -1), ("Down a bit", 0, 1), ("A bit to the %s" % inwards, 1, 0),
                                   ("Back to the edge", -ACROSS_MOST, 0)):
            menu.add_command(label=name, command=safely(functools.partial(self.nudge, across, down)))

    # -- drawing; on this class's own thread

    def begin(self) -> None:
        """Every plugin is loaded: start the thread, if the member wants the
        lines. It ends by itself when they do not."""
        self.begun = True
        if self.here is not None and not self.here.begun:
            self.here.begin()
        if self.on() and not self.stopping.is_set() and (self.thread is None or not self.thread.is_alive()):
            self.thread = threading.Thread(target=self.run, name="ED-Finder over the game", daemon=True)
            self.thread.start()

    def stop(self) -> None:
        """EDMC is closing. It is not made to wait: what is not taken away now goes by itself."""
        if self.here is not None:
            self.here.stop()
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
        if self.draws_panels():
            # Their clocks go by the second.
            place = self.place()
            self.lines = self._panel(place)
            if self.lines and self.grouped != place.side:
                self._group(place.side)
            if list(self.lines) != list(self.drawn):
                # What is drawn later is on top: with another box among them all are drawn again.
                self.clear()
        else:
            self._changed_lines()
        again = now - self.drawn_at >= AGAIN_SECONDS
        if again or not self.drawn:
            self.drawn_at = now
        for name in [name for name in self.drawn if name not in self.lines]:
            self._take_away(name, self.drawn[name])
            del self.drawn[name]
        for name, line in self.lines.items():
            if again or self.drawn.get(name) != line:
                self._send(name, line)
                self.drawn[name] = line

    def _changed_lines(self) -> None:
        seen = (self._seen(), self.choices.kept(self.side_setting), self.choices.kept(self.moved_setting))
        if seen != self.seen:
            self.lines = self._lines(self.place())
            self.seen = seen

    def _seen(self) -> Any:
        """Different whenever there may be something else to draw."""
        return self.tracker.seen(), self.here is not None and self.here.has_the_screen()

    def _panel(self, place: Place) -> "dict[str, Any]":
        view = self.tracker.view()
        told = self.here.panel_told() if self.here is not None else panels.Told()
        self.has = view.stop is not None or not (view.other or view.progress is None or not view.rows)
        if self.here is not None and self.here.on() and (not self.has or self.here.has_the_screen()):
            # Without a build or a stop the rest, the clocks, is the other's to say.
            return {}
        # With "Draw what to do here" switched off no planet is said here either.
        spots = (*((told.here,) if told.here else ()), *told.spots) if self.here is not None and self.here.on() else ()
        return panels.build_panel(view, told.clocks, told.unsold, spots, told.perhaps_sold).drawn(self.prefix, *place.corner(), self.solid())

    def _lines(self, place: Place) -> "dict[str, Any]":
        lines = lines_of(self.tracker.view(), place)
        self.has = bool(lines)
        return {} if self.here is not None and self.here.has_the_screen() else lines

    def clear(self) -> None:
        """Both overlays take a line away when its text is empty."""
        while self.drawn and self.client is not None:
            self._take_away(*self.drawn.popitem())

    def _take_away(self, name: str, line: Any) -> None:
        # Whatever it was: an empty line takes away what has its name.
        self._send(name, ("", line.colour if isinstance(line, panels.Box) else line[1], line[2], line[3]))

    def _send(self, name: str, line: Any) -> None:
        if self.client is None:
            import edmcoverlay
            self.client = edmcoverlay.Overlay()
        if isinstance(line, panels.Box):
            self.client.send_shape(name, "rect", line.colour, line.fill, line.x, line.y, line.wide, line.high, ttl=LINE_SECONDS)
            return
        text, colour, x, y, *size = line
        self.client.send_message(name, text, colour, x, y, ttl=LINE_SECONDS, size=size[0] if size else "normal")

    def _group(self, side: str) -> None:
        """Ask the newer overlay to keep the panel together, and on which side."""
        self.grouped = side
        try:
            self._define(side)
        except Exception as failure:  # noqa: BLE001 - it is drawn without
            logger.info("ED-Finder: the overlay did not take the place of the panel: %s", failure)

    def _define(self, side: str) -> None:
        """A panel on the right keeps its right edge on every screen: a size does not grow
        with the screen, and a place does. The overlay puts the point it is told where the
        left edge was given, so the width goes on top (edfinder_panels.py)."""
        self._together(self.prefix, self.together, "nw" if side == LEFT else "ne", 0 if side == LEFT else panels.WIDTH)

    def _together(self, prefix: str, name: str, anchor: str, offset: int) -> None:
        from overlay_plugin.overlay_api import define_plugin_group
        # The panels have a ground of their own; plugins before 0.19.0 asked for one.
        # All that are ours, each time: what is given takes the place of what was there.
        define_plugin_group(plugin_group=GROUP, matching_prefixes=[PREFIX, HERE_PREFIX, NOTE_PREFIX], id_prefix_group=name, id_prefixes=[prefix],
                            id_prefix_group_anchor=anchor, id_prefix_offset_x=offset, id_prefix_offset_y=0,
                            background_color=panels.NOTHING, background_border_width=0)


class HereOverGame(OverGame):
    """What to do in the system you are in, and the next one, over the game.

    ``told`` gives the lines, and whether there is something to do in this system. Then
    they have the screen, and the tracker's wait; with only the next system to name, they
    give way to the tracker's. Which of the two is there depends on nothing else."""

    on_setting, side_setting, moved_setting = HERE_SETTINGS
    prefix, together, a_place, side_usual = HERE_PREFIX, "Here", HerePlace, RIGHT

    def __init__(self, beside: OverGame, told: "Callable[[], tuple[list[str], bool]]",
                 panel_told: "Callable[[], panels.Told]" = panels.Told,
                 new_notes: "Callable[[], list[panels.Note]]" = list):
        super().__init__(beside.tracker, beside.look_for, beside.running, beside.clock)
        self.beside = beside
        self.told = told
        # The same for a panel; and the notes whose moment has come since it was last asked.
        self.panel_told = panel_told
        self.new_notes = new_notes
        self.notes = Notes(self.clock)
        self.example_until = 0.0
        beside.here = self

    def on(self) -> bool:
        """Until the member has said yes or no to these, as they have it for the tracker's."""
        return self.choices.kept(self.on_setting) in (YES, "" if self.beside.on() else YES) and self.there()

    def choose(self, on: bool) -> None:
        """Unlike the tracker's, nothing is asked of ED-Finder for these."""
        self.choices.keep(self.on_setting, YES if on else NO)
        if self.begun:
            self.begin()
        self.wake.set()

    def says_notes(self) -> bool:
        return self.choices.kept(NOTES_SETTING) != NO

    def choose_notes(self, on: bool) -> None:
        self.choices.keep(NOTES_SETTING, YES if on else NO)
        self.wake.set()

    def note(self, note: "panels.Note") -> None:
        """From any thread."""
        if self.says_notes() and self.on():
            self.notes.add(note)
            self.wake.set()

    def show_example(self) -> None:
        """So that the member sees where it is, and can move it, with nothing else to show."""
        self.example_until = self.clock() + EXAMPLE_SECONDS
        self.wake.set()

    def example(self) -> bool:
        return self.clock() < self.example_until

    def _shopping(self) -> bool:
        """There are stops to buy at, and the tracker's lines say which is next."""
        route = getattr(self.tracker, "route", None)
        return route is not None and self.beside.on() and route.shopping()

    def has_the_screen(self) -> bool:
        if not self.on():
            return False
        told, modern = self.panel_told(), self.draws_panels()
        if (modern and self.example()) or (told.here is not None and told.here.kinds):
            return True
        # That bodies are still to be scanned, or that there is no life, hides no build.
        much = told.here is not None or bool(told.spots) if modern else self.told()[1]
        return much and not self._shopping()

    def places(self, menu: Any, tk: Any, held: list, safely: Callable[[Callable], Callable]) -> None:
        super().places(menu, tk, held, safely)
        if not self.on() or not self.draws_panels():
            return
        notes = tk.BooleanVar(menu, self.says_notes())
        held.append(notes)
        menu.add_separator()
        menu.add_checkbutton(label="Short notes at the top", variable=notes,
                             command=safely(lambda: self.choose_notes(bool(notes.get()))))
        menu.add_command(label="Show an example for 30 seconds", command=safely(self.show_example))

    def _define(self, side: str) -> None:
        super()._define(side)
        self._together(NOTE_PREFIX, "Note", "top", 0)

    def _panel(self, place: Place) -> "dict[str, Any]":
        for one in self.new_notes():
            self.note(one)
        example, told = self.example(), self.panel_told()
        note = panels.EXAMPLE_NOTE if example else self.notes.now() if self.says_notes() else None
        out: "dict[str, Any]" = {}
        if example:
            told = panels.EXAMPLE
        if self.has_the_screen() or not (self.beside.on() and self.beside.has):
            out = panels.system_panel(told).drawn(self.prefix, *place.corner(), self.solid())
        if note is not None:
            out.update(panels.note_panel(note).drawn(NOTE_PREFIX, NOTE_LEFT, NOTE_TOP, self.solid()))
        return out

    def _seen(self) -> Any:
        return tuple(self.told()[0]), self.has_the_screen(), self.beside.on() and self.beside.has

    def _lines(self, place: Place) -> "dict[str, Any]":
        if not self.has_the_screen() and self.beside.on() and self.beside.has:
            return {}
        return lines_here(self.told()[0], place)
