"""The ED-Finder tab in EDMC's settings: what it shows, and what its buttons and
EDMC's OK do. All of it runs on EDMC's main thread, but the test of the connection.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import gc
import logging
import os
import threading
import time
from typing import Any

import edfinder_wiring as wiring
from edfinder_choices import (
    COPY_NEXT, COPY_NEXT_SHORT, DISTANCE_MAX, DISTANCE_SETTING, DISTANCE_USUAL, DRAW_HERE, DRAW_HERE_SHORT, DRAW_WAY, DRAW_WAY_SHORT, KEY_SETTING, LOOK_FOR, MAP_FROM, MAP_USUAL,
    NEWER_LINE, NO_OVERLAY, ONLY_YOU, RANGE_SETTING, SAVE, SEND_EXPLORATION, SEND_EXPLORATION_SHORT, SEND_MINED, SEND_MINED_SHORT, SHOW_TARGET, SHOW_TARGET_SHORT,
    SITE_SETTING, SMALL_UNDER, SMALL_USUAL, TELL_CARRIER, TELL_CARRIER_SHORT, TELL_PLACE, TELL_PLACE_SHORT, WHAT_IS_SENT, in_full)
from edfinder_mining import MINING_BOX, MINING_MEANS, ROCKS_USUAL, ROCKS_WORDS
from edfinder_sending import ADDRESS, VERSION, safe_address
from edfinder_srv import LOW_SHOWN as SRV_LOW, RED_SHOWN as SRV_RED, WARN as SRV_WARN, WHEN_WORDS as SRV_WHEN
from edfinder_window import _open_account_page, _queue_past_journals, _say_in_prefs, _show_planets, _show_this_pc, explore_chosen
from edfinder_wiring import (
    DEFAULT_SITE, _carrier_choice, _choice, _config, _copy_choice, _explore_choice, _last_fid, _post, _settings,
    _map_choice, _mined_choice, _small_choice, _target_choice, _taken, _tell, _ui, scaled)

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)

# EDMC's settings do not scroll, and OK is at the foot of them, below the tallest plugin's
# tab: this one stays short, and has a Save of its own at the top. Where it is higher than the screen
# has room for all the same, it scrolls (_that_scrolls).
WIDE = 700
# What else stands on the screen: EDMC's row of tabs and its OK, the window's title and Windows' task bar.
AROUND = 190
# How far one step of the wheel goes, and the least that is shown of the tab.
STEP, LEAST = 40, 300
# Where the stops are asked for (route.py): with the key alone it says whether that is right.
STOPS_ADDRESS = "/api/v1/plugin/route"
# The one plain line under the SRV's box, with an overlay plugin there and without one.
SRV_SHORT = "In EDMC's main window. Nothing is sent."
# In one row, by the first words of that box.
SRV_SHORT_OVER = "In EDMC's main window and over the game, also with \"Draw what to do here\" unticked. Nothing is sent."
# The SRV's box in the line that says what was saved: its own first words, which have no comma in them.
SRV_SAVED = SRV_WARN.split(",")[0]
# The same one plain line for the box about what was mined.
MINING_SHORT = SRV_SHORT
MINING_SHORT_OVER = "In EDMC's main window, and over the game with \"Draw what to do here\" ticked. Nothing is sent."
# Every box of the tab, in its order, with its words in "Saved ... Ticked:" (_save_all). A test holds
# that every box of the tab is here (tests/test_plugin_settings_tab.py).
BOXES = {"place_var": TELL_PLACE, "carrier_var": TELL_CARRIER, "explore_var": SEND_EXPLORATION, "target_var": SHOW_TARGET,
         "copy_var": COPY_NEXT, "over_var": DRAW_HERE, "way_var": DRAW_WAY.split(":")[0], "mining_var": MINING_BOX.split(":")[0], "mined_var": SEND_MINED, "srv_var": SRV_SAVED}


def _tidy_up(_event: Any = None) -> None:
    """EDMC's settings are closing. They leave variables of Tk behind, which Python throws away at
    some later moment and on whichever thread it then is. That asks EDMC's main thread, and where
    that thread waits for a lock of ours EDMC would hang for good. So it is done here and now."""
    frame = _ui.get("frame")
    if frame is not None and not _config().shutting_down:
        frame.after(1000, gc.collect)


def _wheel(event: Any) -> int:
    """How many steps down: Windows says 120 for one step up, and X has a button for each way."""
    if event.num in (4, 5):
        return -1 if event.num == 4 else 1
    return -round(event.delta / 120) or (-1 if event.delta > 0 else 1)


def _that_scrolls(parent: Any, fill: Any) -> Any:
    """A frame that holds what ``fill`` makes in it. As high as that, and no higher than the screen has room for: then there is a
    bar beside it and the wheel moves it. With letters half as large again and an overlay OK stood below a screen of 1,080."""
    import tkinter as tk
    from tkinter import ttk
    import myNotebook as nb  # EDMC's
    outer = nb.Frame(parent)
    outer.columnconfigure(0, weight=1)
    outer.rowconfigure(0, weight=1)
    ground = ttk.Style().lookup(outer.cget("style") or outer.winfo_class(), "background")
    canvas = tk.Canvas(outer, highlightthickness=0, borderwidth=0, yscrollincrement=1, **({"background": ground} if ground else {}))
    canvas.grid(row=0, column=0, sticky=tk.NSEW)
    bar = ttk.Scrollbar(outer, orient=tk.VERTICAL, command=canvas.yview)
    canvas.configure(yscrollcommand=bar.set)
    frame = fill(canvas)
    inside = canvas.create_window(0, 0, window=frame, anchor=tk.NW)
    room = max(scaled(outer, LEAST), outer.winfo_screenheight() - scaled(outer, AROUND))

    def fit(_event: Any = None) -> None:
        """Again whenever a line in it grows, or EDMC's window does."""
        wide, high = frame.winfo_reqwidth(), frame.winfo_reqheight()
        canvas.configure(width=wide, height=min(high, room), scrollregion=(0, 0, wide, high))
        shown = canvas.winfo_height() if canvas.winfo_ismapped() else min(high, room)
        canvas.itemconfigure(inside, width=max(wide, canvas.winfo_width()), height=max(high, shown))
        if high > shown:
            bar.grid(row=0, column=1, sticky=tk.NS)
        else:
            bar.grid_remove()
            canvas.yview_moveto(0)

    def roll(event: Any) -> None:
        if bar.winfo_ismapped():
            canvas.yview_scroll(_wheel(event) * scaled(outer, STEP), tk.UNITS)

    def told(widget: Any) -> None:
        for event in ("<MouseWheel>", "<Button-4>", "<Button-5>"):
            widget.bind(event, roll, add="+")
        for one in widget.winfo_children():
            told(one)
    told(canvas)
    frame.bind("<Configure>", fit, add="+")
    canvas.bind("<Configure>", fit, add="+")
    fit()
    return outer


def plugin_prefs(parent: Any, cmdr: str, is_beta: bool) -> Any:
    def fill(inside: Any) -> Any:
        return _the_tab(inside, cmdr, is_beta)
    try:
        tab = _that_scrolls(parent, fill)
    except Exception as failure:  # noqa: BLE001 - a tab that does not scroll is better than none
        logger.info("ED-Finder: the settings cannot scroll here: %r", failure)
        tab = fill(parent)
    # EDMC makes every plugin's tab when its settings open, and OK is for all of them: this one has been looked at once it comes on
    # the screen. Asked of the outermost: what is in the part that scrolls counts as shown from the start.
    _ui["tab_seen"] = False
    tab.bind("<Map>", lambda _event: _ui.update(tab_seen=True))
    return tab


def _the_tab(parent: Any, cmdr: str, is_beta: bool) -> Any:
    import tkinter as tk
    import myNotebook as nb  # EDMC's
    frame, wide = nb.Frame(parent), scaled(parent, WIDE)
    frame.columnconfigure(1, weight=1)
    frame.bind("<Destroy>", _tidy_up)
    key, site = _settings()
    _ui["key_var"] = tk.StringVar(value=key)
    _ui["site_var"] = tk.StringVar(value=site)
    top = nb.Frame(frame)
    top.grid(row=0, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(8, 2))
    nb.Label(top, text="ED-Finder %s" % VERSION).grid(row=0, column=0, sticky=tk.W)
    for column, (text, do) in enumerate((
            (SAVE, lambda: _save_all(cmdr, is_beta)), ("Test connection", lambda: _test_connection(cmdr)),
            ("Send past journals", _send_past_journals), (WHAT_IS_SENT, lambda: _show_in_full(frame))), start=1):
        nb.Button(top, text=text, command=do).grid(row=0, column=column, sticky=tk.W, padx=(8, 0))
    _ui["prefs_status"] = nb.Label(frame, text=ONLY_YOU, justify=tk.LEFT, wraplength=wide)
    _ui["prefs_status"].grid(row=1, column=0, columnspan=2, sticky=tk.W, padx=10)
    if wiring._newer is not None:
        newer = nb.Frame(frame)
        newer.grid(row=2, column=0, columnspan=2, sticky=tk.W, padx=10)
        nb.Label(newer, text=NEWER_LINE % wiring._newer).grid(row=0, column=0, sticky=tk.W)
        nb.Button(newer, text="Open Account page", command=_open_account_page).grid(row=0, column=1, sticky=tk.W, padx=(6, 0))
    nb.Label(frame, text="Key (from ED-Finder's Account page)").grid(row=3, column=0, sticky=tk.W, padx=10)
    nb.EntryMenu(frame, textvariable=_ui["key_var"], show="*").grid(row=3, column=1, sticky=tk.EW, padx=10)
    nb.Label(frame, text="ED-Finder's address").grid(row=4, column=0, sticky=tk.W, padx=10)
    nb.EntryMenu(frame, textvariable=_ui["site_var"]).grid(row=4, column=1, sticky=tk.EW, padx=10)

    def means(row: int, text: str) -> None:
        nb.Label(frame, text=text, justify=tk.LEFT, wraplength=wide).grid(row=row, column=0, columnspan=2, sticky=tk.W, padx=(30, 10))

    def box(row: int, name: str, text: str, on: bool, across: int = 2) -> None:
        _ui[name] = tk.IntVar(value=1 if on else 0)
        nb.Checkbutton(frame, text=text, variable=_ui[name]).grid(row=row, column=0, columnspan=across, sticky=tk.W, padx=10, pady=(3, 0))

    def figures(row: int, words: str, *boxes: "tuple[str, str, str]", padx: Any = 10, width: int = 7) -> None:
        """One line with a box at each {} of the words. ``boxes``: the name of each, what they typed, and the usual, which stands there
        where they typed nothing."""
        line = nb.Frame(frame)
        line.grid(row=row, column=0, columnspan=2, sticky=tk.W, padx=padx, pady=(3, 0))
        for number, part in enumerate(words.split("{}")):
            if number:
                name, typed, usual = boxes[number - 1]
                _ui[name] = tk.StringVar(value=typed or usual)
                nb.EntryMenu(line, textvariable=_ui[name], width=width).grid(row=0, column=2 * number - 1, sticky=tk.W, padx=4)
            nb.Label(line, text=part.strip()).grid(row=0, column=2 * number, sticky=tk.W)

    box(5, "place_var", TELL_PLACE, _choice().on())
    means(6, TELL_PLACE_SHORT)
    box(7, "carrier_var", TELL_CARRIER, _carrier_choice().on())
    means(8, TELL_CARRIER_SHORT)
    box(9, "explore_var", SEND_EXPLORATION, _explore_choice().on())
    means(10, SEND_EXPLORATION_SHORT)
    target = _target_choice()
    _ui["range_var"] = tk.StringVar(value=target.typed(RANGE_SETTING))
    _ui["distance_var"] = tk.StringVar(value=target.typed(DISTANCE_SETTING))
    _ui["look_var"] = tk.StringVar(value=LOOK_FOR[target.look_for()])
    box(11, "target_var", SHOW_TARGET, target.on(), 1)
    look = nb.Frame(frame)
    look.grid(row=11, column=1, sticky=tk.W, padx=10, pady=(3, 0))
    nb.Label(look, text="Look for:").grid(row=0, column=0, sticky=tk.W)
    nb.OptionMenu(look, _ui["look_var"], LOOK_FOR[target.look_for()], *LOOK_FOR.values()).grid(
        row=0, column=1, sticky=tk.W, padx=(6, 0))
    means(12, SHOW_TARGET_SHORT)
    far = nb.Frame(frame)
    far.grid(row=13, column=0, columnspan=2, sticky=tk.W, padx=(30, 10))
    nb.Label(far, text="Jump range, ly (empty: your ship's)").grid(row=0, column=0, sticky=tk.W)
    nb.EntryMenu(far, textvariable=_ui["range_var"], width=7).grid(row=0, column=1, sticky=tk.W, padx=(6, 16))
    nb.Label(far, text="Look within, ly (empty: %d, at most %d)" % (DISTANCE_USUAL, DISTANCE_MAX)).grid(row=0, column=2, sticky=tk.W)
    nb.EntryMenu(far, textvariable=_ui["distance_var"], width=7).grid(row=0, column=3, sticky=tk.W, padx=(6, 0))
    box(14, "copy_var", COPY_NEXT, _copy_choice().on())
    means(15, COPY_NEXT_SHORT)
    # For the planets in EDMC's window and over the game: it sends nothing. It is no part of the copying
    # above it, so it begins at the edge as the boxes do, and says what it is about.
    figures(16, SMALL_UNDER, ("small_var", _small_choice().typed(), str(SMALL_USUAL)))
    figures(17, MAP_FROM, ("map_var", _map_choice().typed(), str(MAP_USUAL)))
    _ui["over_var"] = None
    if wiring._over is not None and wiring._over.there():
        box(18, "over_var", DRAW_HERE, wiring._over.on(), 1)
        where = nb.Button(frame, text="Where on the screen", command=lambda: _where_on_the_screen(where))
        where.grid(row=18, column=1, sticky=tk.W, padx=10, pady=(3, 0))
    if _ui["over_var"] is None:
        # No box is above it: it stands at the edge, by itself, and not as if it were about the planets' figure.
        nb.Label(frame, text=NO_OVERLAY, justify=tk.LEFT, wraplength=wide).grid(
            row=19, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(6, 0))
    else:
        means(19, DRAW_HERE_SHORT)
    _ui["solid_var"] = None
    if _ui["over_var"] is not None:
        # For EDMCModernOverlay's panels: the older overlay has plain lines and no ground.
        figures(20, wiring._over.solid_words, ("solid_var", wiring._over.solid_typed(), wiring._over.solid_usual), padx=(30, 10))
        # What stands in the way of the panel, or when it was last sent: so that nobody has to read EDMC's log.
        state = nb.Label(frame, text="", justify=tk.LEFT, wraplength=wide)
        state.grid(row=21, column=0, columnspan=2, sticky=tk.W, padx=(30, 10))
        _say_over(state)
    _ui["way_var"] = None
    if _ui["over_var"] is not None and wiring._over.way is not None:
        box(22, "way_var", DRAW_WAY, wiring._over.way.ticked())
        means(23, DRAW_WAY_SHORT)
    _ui["mining_var"] = _ui["mined_var"] = None
    if wiring._mining is not None:
        box(24, "mining_var", MINING_BOX, wiring._mining.on())
        means(25, MINING_SHORT if _ui["over_var"] is None else MINING_SHORT_OVER)
        figures(26, ROCKS_WORDS, ("rocks_var", wiring._mining.rocks_typed(), ROCKS_USUAL), padx=(30, 10), width=24)
        # A box of its own: what is said on this PC needs none of it sent.
        box(27, "mined_var", SEND_MINED, _mined_choice().on())
        means(28, SEND_MINED_SHORT)
    _ui["srv_var"] = None
    if wiring._srv is not None:
        # On this PC only, and with or without an overlay: EDMC's window says it too. Its two figures are
        # on a row of their own, set in: beside the box they made the settings 1,052 pixels wide.
        box(29, "srv_var", SRV_WARN, wiring._srv.on())
        means(30, SRV_SHORT if _ui["over_var"] is None else SRV_SHORT_OVER)
        figures(31, SRV_WHEN, ("srv_low_var", wiring._srv.low_typed(), SRV_LOW), ("srv_red_var", wiring._srv.red_typed(), SRV_RED), padx=(30, 10), width=5)
    return frame


def _typed(name: str, usual: str) -> str:
    """What they typed in a box with a figure: nothing where the usual one stands there, so that a later change of ours reaches them."""
    text = _ui[name].get().strip()
    return "" if text.casefold() == usual.casefold() else text


OVER_STATE_EVERY_MS = 1000


def _say_over(label: Any) -> None:
    """The overlay's line in this tab, again each second while the tab is there: it changes as an example is shown."""
    try:
        if not label.winfo_exists():
            return
        label["text"] = wiring._over.state() if wiring._over is not None else ""
        label.after(OVER_STATE_EVERY_MS, lambda: _say_over(label))
    except Exception:  # noqa: BLE001 - the settings were closed, or EDMC is closing
        return


def _save_all(cmdr: str, is_beta: bool) -> None:
    """The same as EDMC's OK for this tab, with it before their eyes; the settings stay open."""
    _ui["tab_seen"] = True
    prefs_changed(cmdr, is_beta)
    _say_in_prefs("Saved %s. Ticked: %s" % (time.strftime("%H:%M"), ", ".join(
        text for name, text in BOXES.items() if _ui.get(name) is not None and _ui[name].get()) or "nothing"))


def _show_in_full(parent: Any) -> None:
    """All the words, in a window that scrolls."""
    import tkinter as tk
    window = tk.Toplevel(parent)
    window.title("ED-Finder: %s" % (WHAT_IS_SENT[:1].lower() + WHAT_IS_SENT[1:]))
    window.geometry("640x480")
    window.transient(parent.winfo_toplevel())
    bar = tk.Scrollbar(window)
    bar.pack(side=tk.RIGHT, fill=tk.Y)
    words = tk.Text(window, wrap=tk.WORD, padx=12, pady=8, yscrollcommand=bar.set, font="TkDefaultFont")
    words.pack(side=tk.LEFT, fill=tk.BOTH, expand=True)
    bar.config(command=words.yview)
    words.tag_configure("head", spacing1=10, underline=True)
    for head, means in (*in_full(), (MINING_BOX, MINING_MEANS)):
        words.insert(tk.END, head + "\n", "head")
        words.insert(tk.END, means + "\n")
    words.config(state=tk.DISABLED)
    # EDMC's settings hold every press for themselves: this asks for it, and gives it back.
    settings = parent.winfo_toplevel()

    def close() -> None:
        window.destroy()
        settings.grab_set()
    window.protocol("WM_DELETE_WINDOW", close)
    window.grab_set()


def _where_on_the_screen(button: Any) -> None:
    """A small menu beside the button. What is chosen there is so at once."""
    import tkinter as tk
    menu, held = tk.Menu(button, tearoff=0), []
    wiring._over.places(menu, tk, held, lambda work: work)
    _ui["over_menu"] = (menu, held)
    menu.tk_popup(button.winfo_rootx(), button.winfo_rooty() + button.winfo_height())


def _save_settings() -> None:
    """Save the key and address as typed in the ED-Finder tab. EDMC saves a
    plugin's settings only on OK; the tab's buttons save them too, so that the
    key tested, and the key past journals go with, is the key that is used."""
    config = _config()
    before = _settings()
    if _ui.get("key_var") is not None:
        config.set(KEY_SETTING, _ui["key_var"].get().strip())
        config.set(SITE_SETTING, _ui["site_var"].get().strip() or DEFAULT_SITE)
    if _settings() != before:
        _taken().another_place()
    if wiring._sender is not None:
        wiring._sender.settings_changed()
    if wiring._target is not None:
        wiring._target.settings_changed()
    if wiring._tracker is not None:
        wiring._tracker.settings_changed()
    if wiring._route is not None:
        wiring._route.settings_changed()


def prefs_changed(cmdr: str, is_beta: bool) -> None:
    """OK was pressed. Only this changes what is done by itself here, and whether ED-Finder is told which
    system you are in and where your carrier is, is sent your exploration and is
    asked for your next target; the tab's buttons leave all of them as they were."""
    before = wiring._ticked()
    if _ui.get("copy_var") is not None:
        _copy_choice().choose(bool(_ui["copy_var"].get()))
    if _ui.get("map_var") is not None:
        # Before the planets are shown again below.
        _map_choice().choose(_typed("map_var", str(MAP_USUAL)))
    if _ui.get("small_var") is not None:
        _small_choice().choose(_typed("small_var", str(SMALL_USUAL)))
        # The planets in the window say it at once; those over the game when they are next drawn.
        _show_planets()
    if _ui.get("over_var") is not None and bool(_ui["over_var"].get()) != wiring._over.on():
        # Left as it was, it goes on following the tracker's.
        wiring._over.choose(bool(_ui["over_var"].get()))
    if _ui.get("way_var") is not None and bool(_ui["way_var"].get()) != wiring._over.way.ticked():
        wiring._over.way.choose(bool(_ui["way_var"].get()))
    if _ui.get("solid_var") is not None and wiring._over is not None:
        wiring._over.choose_solid(_typed("solid_var", wiring._over.solid_usual))
    if _ui.get("mining_var") is not None and wiring._mining is not None:
        wiring._mining.choose(bool(_ui["mining_var"].get()))
        wiring._mining.choose_rocks(_typed("rocks_var", ROCKS_USUAL))
        # What of it can be used is what stays in the box.
        _ui["rocks_var"].set(wiring._mining.rocks_typed() or ROCKS_USUAL)
    if _ui.get("srv_var") is not None and wiring._srv is not None:
        wiring._srv.choose(bool(_ui["srv_var"].get()), _typed("srv_low_var", SRV_LOW), _typed("srv_red_var", SRV_RED))
        if wiring._over is not None and wiring._over.begun:
            # Its warning is drawn over the game with "Draw what to do here" unticked too.
            wiring._over.begin()
    if _ui.get("place_var") is not None:
        _choice().choose(bool(_ui["place_var"].get()))
    if _ui.get("carrier_var") is not None:
        _carrier_choice().choose(bool(_ui["carrier_var"].get()))
    if _ui.get("mined_var") is not None:
        _mined_choice().choose(bool(_ui["mined_var"].get()))
    if _ui.get("explore_var") is not None:
        explore_chosen(bool(_ui["explore_var"].get()), seen=bool(_ui.get("tab_seen")))
    if _ui.get("target_var") is not None:
        look_for = next((word for word, name in LOOK_FOR.items() if name == _ui["look_var"].get()), "")
        _target_choice().choose(
            bool(_ui["target_var"].get()), _ui["range_var"].get(), _ui["distance_var"].get(), look_for)
    if wiring._this_pc is not None:
        wiring._this_pc.chosen(before)
    _save_settings()
    _show_this_pc()


def _test_connection(cmdr: str) -> None:
    _save_settings()
    key, site = _settings()
    fid = _last_fid.get("fid")
    if not key:
        _say_in_prefs("Paste your key first.")
        return
    if not safe_address(site):
        _say_in_prefs("The address must start with https://, so the key is not sent in the open.")
        return
    _say_in_prefs("Testing…")

    def says(text: str) -> None:
        # In the main window, and beside the key as well (_show_status).
        _ui["tested"] = "%s." % text
        _tell(text)

    def run() -> None:
        # Before the game has said who plays the key alone is tried, with the question for the stops.
        where, body = (ADDRESS, {"fid": fid, "plugin_version": VERSION, "events": []}) if fid else (STOPS_ADDRESS, {})
        try:
            answer = _post(site.rstrip("/") + where, body, key)
        except Exception as failure:  # noqa: BLE001
            logger.info("ED-Finder: test failed: %s", failure)
            says("ED-Finder can't be reached")
            return
        # A 200 whose body is a JSON object (the receipt, which an empty batch also gets)
        # comes as (200, receipt): only the status matters here.
        status = answer[0] if isinstance(answer, tuple) else answer
        says({200: "Connected to ED-Finder" if fid else "ED-Finder accepts the key. Start the game, and it connects",
              401: "ED-Finder did not accept the key",
              403: "This commander is not linked to your ED-Finder account",
              503: "ED-Finder is not ready for the plugin yet"}.get(status, "ED-Finder answered %d" % status))

    threading.Thread(target=run, name="ED-Finder test", daemon=True).start()


def _send_past_journals() -> None:
    """The settings tab's button: the key typed there is saved first, so
    that the journals go with it."""
    if wiring._sender is None:
        return
    _save_settings()
    if _queue_past_journals(_say_in_prefs):
        _say_in_prefs("Reading past journals… progress appears in EDMC's main window.")
