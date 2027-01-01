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

There can be a second panel on the other side (``WayOverGame``), for who ticks its box: where next, and what
they carry. Its lines are then in neither of these two, whether it is on the screen or not.

The two are never there at once. While there is something to do in this system its lines
have the screen; otherwise the tracker's have, where they are switched on. With stops to buy
at the tracker's keep it, but for a planet that they have mapped or sampled: one that is only
passed, or that the site is on, hides no stop.

EDMCModernOverlay (0.9.2, seen with the program itself on 28 December 2026) tells a sender
nothing: a message it will not take, and one for a group that its user has switched off
("!ovr off" in the game's chat, its own settings, a key), are dropped without a word. So
what can be known here is kept for the plugin's Settings, in one line (``state``): what went
wrong last, that a group of ours is switched off there, that EDMC does not see the game, or
when the panel was last sent. And every trouble is written to EDMC's log in one line.

Each works on a thread of its own, because the overlay can keep a caller waiting
(the older one starts a program and connects to it). Only lines that changed are
sent, and all of them again now and then, since the overlay takes a line away by
itself after ``LINE_SECONDS``: if EDMC stops, nothing stays on the game.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import functools
import importlib.util
import json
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
# The second panel: whether it is wanted, and how far it is moved. Its side is the one that the first has not.
WAY_SETTINGS = ("edfinder_way_over_game", "edfinder_way_moved")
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
# The second starts a third of the way down: above it, on the left, the game writes its messages.
WAY_TOP, WAY_UP_MOST, WAY_DOWN_MOST = 290, -7, 10
NOTE_LEFT, NOTE_TOP = WIDE // 2, 100
NOTE_SECONDS = 8.0
# Between a warning and the note below it; and how far left of the middle its plain lines begin.
ABOVE_GAP, ABOVE_PLAIN_LEFT = 10, 200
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
# A warning that stands over everything else, at the top: the SRV's fuel (edfinder_srv.py).
ABOVE_PREFIX = "edfinder-above-"
WAY_PREFIX, WAY_NAME = "edfinder-way-", "Second panel"
# The names the overlay keeps our pieces together by, as its user sees them: by the first part of a piece's name.
GROUPS = ((WAY_PREFIX, WAY_NAME), (PREFIX, "Tracker"), (HERE_PREFIX, "Here"), (NOTE_PREFIX, "Note"), (ABOVE_PREFIX, "Warning"))
# A name of none of the groups: for asking EDMCModernOverlay whether it takes a message at all.
ASKED = "edfinder-asked"

LOOK_EVERY_SECONDS = 0.5
LINE_SECONDS = 30
AGAIN_SECONDS = 20.0
NO_GAME_SECONDS = 5.0
# With the game shut EDMC looks through all programs of the PC each time it is asked: so often at most.
LOOK_FOR_GAME_SECONDS = 15.0
AFTER_FAILURE_SECONDS = (30, 60, 300)
# While the example is asked for it is tried again so soon.
EXAMPLE_AGAIN_SECONDS = 2.0
# A trouble is said in Settings for so long: longer than the longest wait after a failure. And the
# same one is written to EDMC's log again only after so long.
TROUBLE_SECONDS, LOG_AGAIN_SECONDS = 330.0, 600.0
# What Settings says, and EDMC's log with "ED-Finder: " before it.
NOT_TAKEN = "The overlay did not take the panel: %s"
NOT_WORKED_OUT = "ED-Finder could not work out the panel: %s"
SWITCHED_OFF = "EDMCModernOverlay has %s switched off, so it draws none of it. To switch it on, type !ovr on in the game's chat"
NO_GAME = "EDMC does not see the game running. Nothing is drawn until it does"
NOT_RUNNING = "EDMCModernOverlay says that it is not running. Close EDMC and start it again"
SENT = "Sent to the overlay at %s: %d pieces. If you see none of them, type !ovr status in the game's chat"
NEEDS_THE_FIRST = "The second panel comes only with \"Draw what to do here over the game\" ticked, or the tracker's \"Draw it over the game\""
NOT_SENT_YET = "Nothing has been sent to the overlay yet"
MOVED = re.compile(r"(-?\d{1,2}),(-?\d{1,2})\Z")

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)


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


def said_by(failure: BaseException) -> str:
    """An error as one line: its kind, and what it says."""
    return " ".join(("%s: %s" % (type(failure).__name__, failure)).split())[:300]


def piece(name: str, line: Any) -> str:
    """One piece as it is sent, for a line in EDMC's log."""
    if isinstance(line, panels.Box):
        return "%s, a box %d by %d at %d,%d, colour %s, fill %s" % (name, line.wide, line.high, line.x, line.y, line.colour, line.fill)
    text, colour, x, y, *size = line
    return "%s, the words %r at %s,%s, colour %s%s" % (name, text, x, y, colour, ", size %s" % size[0] if size else "")


def switched_off() -> "list[str]":
    """Which of our groups the member has switched off in EDMCModernOverlay. Version 0.9.2 keeps that
    in a file beside its own, ``overlay_groupings.user.json``: under "_plugin_group_state" and then
    "enabled", the name of a group with false. It is only read. Where it is not there, or another
    version keeps it otherwise, nothing is said."""
    try:
        api = sys.modules.get("overlay_plugin.overlay_api")
        folder = os.path.dirname(os.path.dirname(os.path.abspath(str(api.__file__))))
        with open(os.path.join(folder, "overlay_groupings.user.json"), encoding="utf-8") as file:
            kept = json.load(file)["_plugin_group_state"]["enabled"]
        return [name for _, name in GROUPS if kept.get(name) is False]
    except Exception:  # noqa: BLE001 - not told
        return []


def in_words(names: "list[str]") -> str:
    quoted = ['"%s"' % name for name in names]
    return quoted[0] if len(quoted) == 1 else "%s and %s" % (", ".join(quoted[:-1]), quoted[-1])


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


class WayPlace(PanelPlace):
    top, up_most, down_most = WAY_TOP, WAY_UP_MOST, WAY_DOWN_MOST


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
        share = " %d%%" % panels.percent_done(view.progress)
        line("title", textwrap.shorten(view.title, LETTERS - len(share), placeholder="…") + share, normal)
        if view.planned:
            top += LINE_HIGH
            line("planned", textwrap.shorten(view.planned, LETTERS, placeholder="…"), quiet)
    if stop is not None:
        # The stop says what to buy, so it takes the place of the goods.
        for name, words, most, colour in (("stop", stop.title, 2, marked), ("whose", stop.whose, 1, quiet),
                                          ("where", stop.where, 2, normal), ("buy", stop.buy, BUY_LINES, normal),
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
    prefix, a_place, side_usual = PREFIX, Place, LEFT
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
        # For Settings and EDMC's log: the piece that is being sent, the last trouble with when it was,
        # which were written to the log and when, and how many pieces were sent last and at what time of day.
        self.sending: Any = None
        self.rounds = 0
        self.trouble: "Optional[tuple[str, float, int]]" = None
        # EDMCModernOverlay said that it took nothing, when it was last asked.
        self.unheard = False
        self.logged: "dict[str, float]" = {}
        self.sent: "Optional[tuple[int, str]]" = None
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

    def runs(self) -> bool:
        """Whether its thread has anything to draw at all."""
        return self.on()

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
        if self.runs() and not self.stopping.is_set() and (self.thread is None or not self.thread.is_alive()):
            self.thread = threading.Thread(target=self.run, name="ED-Finder over the game", daemon=True)
            self.thread.start()

    def stop(self) -> None:
        """EDMC is closing. It is not made to wait: what is not taken away now goes by itself."""
        if self.here is not None:
            self.here.stop()
        self.stopping.set()
        self.wake.set()

    def run(self) -> None:
        while not self.stopping.is_set() and self.runs():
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
        self.sending = None
        self.rounds += 1
        try:
            if not self.running() and not self.example():
                # The overlay goes with the game, and what it drew with it. An example that was asked
                # for is sent all the same: the overlay may see the game where EDMC does not.
                self.drawn = {}
                return NO_GAME_SECONDS
            self.draw(now)
            self.failures = 0
            if self.trouble is not None and self.trouble[2] < self.rounds:
                # A whole round since, and nothing went wrong in it.
                self.trouble = None
        except Exception as failure:  # noqa: BLE001 - whatever an overlay does, EDMC goes on
            self.failures += 1
            if self.sending is None:
                self.troubled(NOT_WORKED_OUT % said_by(failure))
            else:
                self.troubled(NOT_TAKEN % ("sent %s; it answered %s" % (piece(*self.sending), said_by(failure))))
            self.client, self.drawn = None, {}
            wait = self._wait_after(self.failures)
            self.not_before = self.clock() + wait
            return float(wait)
        return LOOK_EVERY_SECONDS

    def example(self) -> bool:
        """Only what to do here has one."""
        return False

    def _wait_after(self, failures: int) -> float:
        """An example that was asked for is tried again soon: the member is looking for it."""
        return EXAMPLE_AGAIN_SECONDS if self.example() else AFTER_FAILURE_SECONDS[min(failures, len(AFTER_FAILURE_SECONDS)) - 1]

    def troubled(self, words: str) -> None:
        """Kept for Settings, and written to EDMC's log in one line: the same one not again for ten minutes."""
        now = self.clock()
        self.trouble = (words, now, self.rounds)
        if now - self.logged.get(words, float("-inf")) >= LOG_AGAIN_SECONDS:
            if len(self.logged) >= 50:
                self.logged.clear()
            self.logged[words] = now
            logger.warning("%s", words if words.startswith("ED-Finder") else "ED-Finder: %s" % words)

    def trouble_now(self) -> str:
        """The last trouble, while it is new enough to be the reason that nothing is seen."""
        trouble = self.trouble
        if trouble is not None and self.clock() - trouble[1] < TROUBLE_SECONDS:
            return trouble[0]
        return NOT_TAKEN % NOT_RUNNING if self.unheard else ""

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
        some = False
        for name, line in self.lines.items():
            if again or self.drawn.get(name) != line:
                self._send(name, line)
                self.drawn[name] = line
                some = True
        if some:
            self.sent = (len(self.lines), time.strftime("%H:%M:%S"))
            if again:
                self._ask()

    def _ask(self) -> None:
        """EDMCModernOverlay's own call says whether it took a message; the older calls, which draw, say
        nothing. So it is asked now and then with one that takes away a name that was never drawn."""
        if not self.draws_panels():
            return
        try:
            from overlay_plugin.overlay_api import send_overlay_message
            took = send_overlay_message({"event": "LegacyOverlay", "type": "message", "id": ASKED, "text": "",
                                         "color": ON_NOTHING[0], "x": 0, "y": 0, "ttl": 1})
        except Exception:  # noqa: BLE001 - not told
            return
        self.unheard = took is False
        if self.unheard:
            self.troubled(NOT_TAKEN % NOT_RUNNING)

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
        told = self.here.told_safely() if self.here is not None else panels.Told()
        beside = self.here is not None and self.here.beside_the_way()
        self.has = (view.stop is not None and not beside) or not (view.other or view.progress is None or not view.rows)
        if self.here is not None and self.here.on() and (not self.has or self.here.has_the_screen()):
            # Without a build or a stop the rest, the clocks, is the other's to say.
            return {}
        # With "Draw what to do here" switched off no planet is said here either.
        spots = (*((told.here,) if told.here else ()), *told.spots) if self.here is not None and self.here.on() else ()
        if beside:
            told = panels.beside_the_way(told)
        return panels.build_panel(view, told.clocks, told.unsold, spots, told.perhaps_sold, told.fuel, beside).drawn(self.prefix, *place.corner(), self.solid())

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
        self.sending = (name, line)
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
            self.troubled(NOT_TAKEN % ("asked it to keep the panel on the %s; it answered %s" % (side, said_by(failure))))

    def _define(self, side: str) -> None:
        """``side``: of the first panel. One on the right keeps its right edge on every screen: a size does not grow
        with the screen, and a place does. The overlay puts the point it is told where the
        left edge was given, so the width goes on top (edfinder_panels.py).

        All of ours are named each time, whichever is drawn first. The overlay switches off and on
        the groups it knows of at that moment ("!ovr off"): one that it first hears of later would stay on
        while the others are off, or the other way round."""
        for prefix, name in GROUPS:
            if prefix in (NOTE_PREFIX, ABOVE_PREFIX):
                self._together(prefix, name, "top", 0)
                continue
            left = (side == LEFT) != (prefix == WAY_PREFIX)
            self._together(prefix, name, "nw" if left else "ne", 0 if left else panels.WIDTH)

    def _together(self, prefix: str, name: str, anchor: str, offset: int) -> None:
        from overlay_plugin.overlay_api import define_plugin_group
        # The panels have a ground of their own; plugins before 0.19.0 asked for one.
        # All that are ours, each time: what is given takes the place of what was there.
        define_plugin_group(plugin_group=GROUP, matching_prefixes=[prefix for prefix, _ in GROUPS], id_prefix_group=name, id_prefixes=[prefix],
                            id_prefix_group_anchor=anchor, id_prefix_offset_x=offset, id_prefix_offset_y=0,
                            background_color=panels.NOTHING, background_border_width=0)


class HereOverGame(OverGame):
    """What to do in the system you are in, and the next one, over the game.

    ``told`` gives the lines, and whether there is something to do in this system. Then
    they have the screen, and the tracker's wait; with only the next system to name, they
    give way to the tracker's. Which of the two is there depends on nothing else."""

    on_setting, side_setting, moved_setting = HERE_SETTINGS
    prefix, a_place, side_usual = HERE_PREFIX, HerePlace, RIGHT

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
        # A warning to draw over all else, or None: something with ``panel()`` and ``lines()``.
        self.above: "Callable[[], Any]" = lambda: None
        # Whether the member wants that warning. It has its own box: it is drawn with "Draw what to
        # do here over the game" unticked too, and then nothing else of this is.
        self.warns: "Callable[[], bool]" = lambda: False
        self.example_until = 0.0
        # The second panel, for who ticks its box.
        self.way: "Optional[WayOverGame]" = None
        beside.here = self

    def beside_the_way(self) -> bool:
        """Where next and what they carry is the second panel's to say, whether or not it is on the screen now."""
        return self.way is not None and self.way.on()

    def begin(self) -> None:
        super().begin()
        if self.way is not None:
            self.way.begin()

    def stop(self) -> None:
        if self.way is not None:
            self.way.stop()
        super().stop()

    def on(self) -> bool:
        """Until the member has said yes or no to these, as they have it for the tracker's."""
        return self.choices.kept(self.on_setting) in (YES, "" if self.beside.on() else YES) and self.there()

    def runs(self) -> bool:
        return self.on() or (self.there() and self.warns())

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
        """So that the member sees where it is, and can move it, with nothing else to show. It waits for
        nothing: not for the end of a wait after a failure, and not for a thread that has ended."""
        self.example_until = self.clock() + EXAMPLE_SECONDS
        self.failures, self.not_before = 0, 0.0
        if self.way is not None:
            self.way.failures, self.way.not_before = 0, 0.0
        if self.begun:
            self.begin()
        self.wake.set()
        if self.way is not None:
            self.way.wake.set()

    def told_safely(self) -> "panels.Told":
        """What there is to say here. If that cannot be worked out, nothing is said here; the example,
        the notes and the tracker's panel are drawn all the same, and Settings says what went wrong."""
        try:
            return self.panel_told()
        except Exception as failure:  # noqa: BLE001 - whatever it is, the rest is drawn
            self.troubled(NOT_WORKED_OUT % ("what to do in this system, %s" % said_by(failure)))
            return panels.Told()

    def _notes_safely(self) -> "list[panels.Note]":
        try:
            return self.new_notes()
        except Exception as failure:  # noqa: BLE001 - the panel is drawn without them
            self.troubled(NOT_WORKED_OUT % ("the short notes, %s" % said_by(failure)))
            return []

    def _above_safely(self) -> Any:
        try:
            return self.above()
        except Exception as failure:  # noqa: BLE001 - the rest is drawn without it
            self.troubled(NOT_WORKED_OUT % ("the warning at the top, %s" % said_by(failure)))
            return None

    def state(self) -> str:
        """One line for Settings: what stands in the way of the panels, or when one was last sent."""
        drawing = (self, self.beside, *((self.way,) if self.way is not None and self.way.on() else ()))
        for one in drawing:
            if one.trouble_now():
                return one.trouble_now()
        if not self.on() and not self.beside.on():
            return NEEDS_THE_FIRST if self.way is not None and self.way.ticked() else ""
        if self.draws_panels():
            # Of the second panel only for who has it.
            off = [name for name in switched_off() if name != WAY_NAME or len(drawing) == 3]
            if off:
                return SWITCHED_OFF % in_words(off)
        if not self.running():
            return NO_GAME
        sent = [one.sent for one in drawing if one.sent is not None]
        if not sent:
            return NOT_SENT_YET
        count, at = max(sent, key=lambda one: one[1])
        return SENT % (at[:5], count)

    def example(self) -> bool:
        return self.clock() < self.example_until

    def _shopping(self) -> bool:
        """There are stops to buy at, and the tracker's lines say which is next."""
        route = getattr(self.tracker, "route", None)
        return route is not None and self.beside.on() and route.shopping()

    def has_the_screen(self) -> bool:
        if not self.on():
            return False
        modern = self.draws_panels()
        if modern and self.example():
            # Before anything is asked of the system: the example depends on nothing but the overlay.
            return True
        told = self.told_safely()
        if told.mined is not None:
            return not self._shopping()
        if told.here is not None and told.here.kinds:
            return True
        # That bodies are still to be scanned, or that there is no life, hides no build.
        much = told.here is not None or bool(told.spots) if modern else self.told()[1]
        return much and not self._shopping()

    def places(self, menu: Any, tk: Any, held: list, safely: Callable[[Callable], Callable]) -> None:
        super().places(menu, tk, held, safely)
        if self.beside_the_way():
            self.way.places(menu, tk, held, safely)  # type: ignore[union-attr]
        if not self.on() or not self.draws_panels():
            return
        notes = tk.BooleanVar(menu, self.says_notes())
        held.append(notes)
        menu.add_separator()
        menu.add_checkbutton(label="Short notes at the top", variable=notes,
                             command=safely(lambda: self.choose_notes(bool(notes.get()))))
        menu.add_command(label="Show an example for 30 seconds", command=safely(self.show_example))

    def _panel(self, place: Place) -> "dict[str, Any]":
        if not self.on():
            # Only the warning, which has its own box.
            above = self._above_safely()
            return above.panel().drawn(ABOVE_PREFIX, NOTE_LEFT, NOTE_TOP, self.solid()) if above is not None else {}
        for one in self._notes_safely():
            self.note(one)
        example = self.example()
        told = panels.EXAMPLE if example else self.told_safely()
        if self.beside_the_way():
            told = panels.beside_the_way(told)
        note = panels.EXAMPLE_NOTE if example else self.notes.now() if self.says_notes() else None
        out: "dict[str, Any]" = {}
        if example or self.has_the_screen() or not (self.beside.on() and self.beside.has):
            out = panels.system_panel(told).drawn(self.prefix, *place.corner(), self.solid())
        above = None if example else self._above_safely()
        warned = above.panel() if above is not None else None
        if note is not None:
            # Below a warning, which has the top.
            top = NOTE_TOP + (warned.high() + ABOVE_GAP if warned is not None else 0)
            out.update(panels.note_panel(note).drawn(NOTE_PREFIX, NOTE_LEFT, top, self.solid()))
        if warned is not None:
            out.update(warned.drawn(ABOVE_PREFIX, NOTE_LEFT, NOTE_TOP, self.solid()))
        return out

    def _above_lines(self) -> "list[tuple[str, str]]":
        above = self._above_safely()
        return above.lines() if above is not None else []

    def _seen(self) -> Any:
        if not self.on():
            return (tuple(self._above_lines()),)
        return tuple(self.told()[0]), self.has_the_screen(), self.beside.on() and self.beside.has, tuple(self._above_lines())

    def _lines(self, place: Place) -> "dict[str, Any]":
        """The older overlay's plain lines: a warning at the top in the middle, whichever has the screen."""
        out = {"%s%d" % (ABOVE_PREFIX, number): (text, colour, NOTE_LEFT - ABOVE_PLAIN_LEFT, NOTE_TOP + number * LINE_HIGH)
               for number, (text, colour) in enumerate(self._above_lines())}
        if not self.on() or (not self.has_the_screen() and self.beside.on() and self.beside.has):
            return out
        return {**lines_here(self.told()[0], place), **out}


class WayOverGame(OverGame):
    """The second panel: where next, and what they carry (edfinder_way.py says what it goes by). It is on the side
    that the first has not, in EDMCModernOverlay alone, and only for who ticks its box. Then it is there while either
    of the other two is switched on, and only what those say is moved here: with the planets switched off no
    planet is said here, and with the tracker's no stop to buy at and no carrier's goods.

    ``way_told`` makes what it says of what the other two would: of the system, and the tracker's ``View``, None where that is switched
    off. ``free``: whether nothing of the game's has its place on the screen."""

    on_setting, moved_setting = WAY_SETTINGS
    prefix = WAY_PREFIX

    def __init__(self, first: HereOverGame, way_told: "Callable[[panels.Told, Any], panels.Way]", free: Callable[[], bool] = lambda: True):
        super().__init__(first.tracker, first.look_for, first.running, first.clock)
        self.first = first
        self.way_told = way_told
        self.free = free
        first.way = self

    def ticked(self) -> bool:
        return self.choices.kept(self.on_setting) == YES

    def on(self) -> bool:
        return self.ticked() and self.there() and (self.first.on() or self.first.beside.on()) and self.draws_panels()

    def choose(self, on: bool) -> None:
        """Nothing is asked of ED-Finder for it. The other two are drawn anew at once, with its lines or without."""
        self.choices.keep(self.on_setting, YES if on else "")
        if self.begun:
            self.begin()
        for one in (self, self.first, self.first.beside):
            one.wake.set()

    def place(self) -> Place:
        moved = MOVED.fullmatch(self.choices.kept(self.moved_setting))
        across, down = (int(moved.group(1)), int(moved.group(2))) if moved else (0, 0)
        return self._placed(RIGHT if self.first.place().side == LEFT else LEFT, across, down)

    def _placed(self, side: str, across: int, down: int) -> Place:
        return WayPlace(side, across, down)

    def move_to(self, place: Place) -> None:
        """Its side is not kept: it goes with the first panel's."""
        self.choices.keep(self.moved_setting, "%d,%d" % (place.across, place.down))
        self.wake.set()

    def _define(self, side: str) -> None:
        super()._define(RIGHT if side == LEFT else LEFT)

    def places(self, menu: Any, tk: Any, held: list, safely: Callable[[Callable], Callable]) -> None:
        inwards = "right" if self.place().side == LEFT else "left"
        menu.add_separator()
        for name, across, down in (("up a bit", 0, -1), ("down a bit", 0, 1), ("a bit to the %s" % inwards, 1, 0),
                                   ("back to the edge", -ACROSS_MOST, 0)):
            menu.add_command(label="%s: %s" % (WAY_NAME, name), command=safely(functools.partial(self.nudge, across, down)))

    def example(self) -> bool:
        return self.first.example()

    def _panel(self, place: Place) -> "dict[str, Any]":
        if self.example():
            way = panels.EXAMPLE_WAY
        elif not self.free():
            return {}
        else:
            way = self._way_safely()
        return panels.way_panel(way).drawn(self.prefix, *place.corner(), self.solid())

    def _way_safely(self) -> "panels.Way":
        """If it cannot be worked out nothing is said here, and Settings says what went wrong."""
        told = self.first.told_safely()
        if not self.first.on():
            # What the tracker's panel says without the planets: the clocks, and what is on board.
            told = panels.Told(clocks=told.clocks, unsold=told.unsold, perhaps_sold=told.perhaps_sold)
        try:
            return self.way_told(told, self.tracker.view() if self.first.beside.on() else None)
        except Exception as failure:  # noqa: BLE001 - whatever it is, the other two are drawn
            self.troubled(NOT_WORKED_OUT % ("where next and what you carry, %s" % said_by(failure)))
            return panels.Way()
