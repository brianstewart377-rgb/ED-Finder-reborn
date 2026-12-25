"""The ED-Finder tab in EDMC's settings: what it shows, and what its buttons and
EDMC's OK do. All of it runs on EDMC's main thread, but the test of the connection.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import logging
import os
import threading
from typing import Any

import edfinder_wiring as wiring
from edfinder_choices import (
    ALWAYS_SENT, COPY_NEXT, COPY_NEXT_MEANS, DISTANCE_MAX, DISTANCE_SETTING, DISTANCE_USUAL, DRAW_HERE, DRAW_HERE_MEANS,
    KEY_SETTING, LOOK_FOR, NEWER_LINE, NO_OVERLAY, RANGE_SETTING, SEND_EXPLORATION, SEND_EXPLORATION_MEANS, SHOW_TARGET, SHOW_TARGET_MEANS, SITE_SETTING, TELL_CARRIER, TELL_CARRIER_MEANS, TELL_PLACE,
    TELL_PLACE_MEANS)
from edfinder_sending import ADDRESS, VERSION, safe_address
from edfinder_window import _answered_not_sent, _open_account_page, _queue_past_journals, _show_deaths_line, _show_unread
from edfinder_wiring import (
    DEFAULT_SITE, _carrier_choice, _choice, _config, _copy_choice, _explore_choice, _last_fid, _post, _settings,
    _target_choice, _taken, _tell, _ui, _unread)

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)

# EDMC's settings do not scroll, so the words go wide before they go down: OK has to stay
# on the screen of a laptop.
WIDE = 760


def plugin_prefs(parent: Any, cmdr: str, is_beta: bool) -> Any:
    import tkinter as tk
    import myNotebook as nb  # EDMC's
    frame = nb.Frame(parent)
    frame.columnconfigure(1, weight=1)
    # EDMC makes every plugin's tab when its settings open, and OK is for all of them:
    # this one has been looked at once it comes on the screen.
    _ui["tab_seen"] = False
    frame.bind("<Map>", lambda _event: _ui.update(tab_seen=True))
    key, site = _settings()
    _ui["key_var"] = tk.StringVar(value=key)
    _ui["site_var"] = tk.StringVar(value=site)
    top = nb.Frame(frame)
    top.grid(row=0, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(10, 4))
    nb.Label(top, text="ED-Finder %s: sends your construction sites' lists to your ED-Finder account."
             % VERSION).grid(row=0, column=0, columnspan=2, sticky=tk.W)
    if wiring._newer is not None:
        nb.Label(top, text=NEWER_LINE % wiring._newer).grid(row=1, column=0, sticky=tk.W)
        nb.Button(top, text="Open Account page", command=_open_account_page).grid(row=1, column=1, sticky=tk.W, padx=(6, 0))
    nb.Label(frame, text="Key (from ED-Finder's Account page)").grid(row=1, column=0, sticky=tk.W, padx=10)
    nb.EntryMenu(frame, textvariable=_ui["key_var"], show="*").grid(row=1, column=1, sticky=tk.EW, padx=10)
    nb.Label(frame, text="ED-Finder's address").grid(row=2, column=0, sticky=tk.W, padx=10)
    nb.EntryMenu(frame, textvariable=_ui["site_var"]).grid(row=2, column=1, sticky=tk.EW, padx=10)
    nb.Label(frame, text=ALWAYS_SENT, justify=tk.LEFT, wraplength=WIDE).grid(
        row=3, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(6, 0))
    _ui["place_var"] = tk.IntVar(value=1 if _choice().on() else 0)
    nb.Checkbutton(frame, text=TELL_PLACE, variable=_ui["place_var"]).grid(
        row=4, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(10, 0))
    nb.Label(frame, text=TELL_PLACE_MEANS, justify=tk.LEFT, wraplength=WIDE).grid(
        row=5, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(0, 6))
    _ui["carrier_var"] = tk.IntVar(value=1 if _carrier_choice().on() else 0)
    nb.Checkbutton(frame, text=TELL_CARRIER, variable=_ui["carrier_var"]).grid(
        row=6, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(6, 0))
    nb.Label(frame, text=TELL_CARRIER_MEANS, justify=tk.LEFT, wraplength=WIDE).grid(
        row=7, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(0, 6))
    _ui["explore_var"] = tk.IntVar(value=1 if _explore_choice().on() else 0)
    nb.Checkbutton(frame, text=SEND_EXPLORATION, variable=_ui["explore_var"]).grid(
        row=8, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(6, 0))
    nb.Label(frame, text=SEND_EXPLORATION_MEANS, justify=tk.LEFT, wraplength=WIDE).grid(
        row=9, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(0, 6))
    target = _target_choice()
    _ui["target_var"] = tk.IntVar(value=1 if target.on() else 0)
    _ui["range_var"] = tk.StringVar(value=target.typed(RANGE_SETTING))
    _ui["distance_var"] = tk.StringVar(value=target.typed(DISTANCE_SETTING))
    nb.Checkbutton(frame, text=SHOW_TARGET, variable=_ui["target_var"]).grid(
        row=10, column=0, sticky=tk.W, padx=10, pady=(6, 0))
    _ui["look_var"] = tk.StringVar(value=LOOK_FOR[target.look_for()])
    look = nb.Frame(frame)
    look.grid(row=10, column=1, sticky=tk.W, padx=10, pady=(6, 0))
    nb.Label(look, text="Look for:").grid(row=0, column=0, sticky=tk.W)
    nb.OptionMenu(look, _ui["look_var"], LOOK_FOR[target.look_for()], *LOOK_FOR.values()).grid(
        row=0, column=1, sticky=tk.W, padx=(6, 0))
    nb.Label(frame, text=SHOW_TARGET_MEANS, justify=tk.LEFT, wraplength=WIDE).grid(
        row=11, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(0, 6))
    nb.Label(frame, text="Jump range, ly (empty: your ship's)").grid(row=12, column=0, sticky=tk.W, padx=10)
    nb.EntryMenu(frame, textvariable=_ui["range_var"]).grid(row=12, column=1, sticky=tk.EW, padx=10)
    nb.Label(frame, text="Look within, ly (empty: %d, at most %d)" % (DISTANCE_USUAL, DISTANCE_MAX)).grid(
        row=13, column=0, sticky=tk.W, padx=10)
    nb.EntryMenu(frame, textvariable=_ui["distance_var"]).grid(row=13, column=1, sticky=tk.EW, padx=10)
    _ui["copy_var"] = tk.IntVar(value=1 if _copy_choice().on() else 0)
    nb.Checkbutton(frame, text=COPY_NEXT, variable=_ui["copy_var"]).grid(
        row=14, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(6, 0))
    nb.Label(frame, text=COPY_NEXT_MEANS, justify=tk.LEFT, wraplength=WIDE).grid(
        row=15, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(0, 6))
    _ui["over_var"] = None
    if wiring._over is not None and wiring._over.there():
        _ui["over_var"] = tk.IntVar(value=1 if wiring._over.on() else 0)
        nb.Checkbutton(frame, text=DRAW_HERE, variable=_ui["over_var"]).grid(
            row=16, column=0, sticky=tk.W, padx=10, pady=(6, 0))
        where = nb.Button(frame, text="Where on the screen", command=lambda: _where_on_the_screen(where))
        where.grid(row=16, column=1, sticky=tk.W, padx=10, pady=(6, 0))
    nb.Label(frame, text=NO_OVERLAY if _ui["over_var"] is None else DRAW_HERE_MEANS, justify=tk.LEFT, wraplength=WIDE).grid(
        row=17, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(0, 6))
    _ui["prefs_status"] = nb.Label(frame, text="")
    nb.Button(frame, text="Test connection", command=lambda: _test_connection(cmdr)).grid(
        row=18, column=0, sticky=tk.W, padx=10, pady=6)
    nb.Button(frame, text="Send past journals", command=_send_past_journals).grid(
        row=18, column=1, sticky=tk.W, padx=10, pady=6)
    _ui["prefs_status"].grid(row=19, column=0, columnspan=2, sticky=tk.W, padx=10)
    nb.Label(frame, text="\"Send past journals\" and \"Open Haul page\" are also in EDMC's main window.").grid(
        row=20, column=0, columnspan=2, sticky=tk.W, padx=10, pady=(0, 10))
    return frame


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
    if _ui.get("copy_var") is not None:
        _copy_choice().choose(bool(_ui["copy_var"].get()))
    if _ui.get("over_var") is not None and bool(_ui["over_var"].get()) != wiring._over.on():
        # Left as it was, it goes on following the tracker's.
        wiring._over.choose(bool(_ui["over_var"].get()))
    if _ui.get("place_var") is not None:
        _choice().choose(bool(_ui["place_var"].get()))
    if _ui.get("carrier_var") is not None:
        _carrier_choice().choose(bool(_ui["carrier_var"].get()))
    if _ui.get("explore_var") is not None:
        _explore_choice().choose(bool(_ui["explore_var"].get()), seen=bool(_ui.get("tab_seen")))
        _show_deaths_line()
        _answered_not_sent()
        if _explore_choice().on():
            _unread().take_back("past")
        if _explore_choice().codex() or not _explore_choice().on():
            _unread().take_back("codex")
        _show_unread()
    if _ui.get("target_var") is not None:
        look_for = next((word for word, name in LOOK_FOR.items() if name == _ui["look_var"].get()), "")
        _target_choice().choose(
            bool(_ui["target_var"].get()), _ui["range_var"].get(), _ui["distance_var"].get(), look_for)
    _save_settings()


def _say_in_prefs(text: str) -> None:
    label = _ui.get("prefs_status")
    if label is not None:
        try:
            label["text"] = text
        except Exception:  # noqa: BLE001 - the settings window has been closed
            _ui.pop("prefs_status", None)


def _test_connection(cmdr: str) -> None:
    _save_settings()
    key, site = _settings()
    fid = _last_fid.get("fid")
    if not key:
        _say_in_prefs("Paste your key first.")
        return
    if not fid:
        _say_in_prefs("Start the game first, so the plugin knows your commander.")
        return
    if not safe_address(site):
        _say_in_prefs("The address must start with https://, so the key is not sent in the open.")
        return
    _say_in_prefs("Testing…")

    def run() -> None:
        try:
            answer = _post(site.rstrip("/") + ADDRESS, {"fid": fid, "plugin_version": VERSION, "events": []}, key)
        except Exception as failure:  # noqa: BLE001
            logger.info("ED-Finder: test failed: %s", failure)
            _tell("ED-Finder can't be reached")
            return
        # A 200 whose body is a JSON object (the receipt, which an empty batch also gets)
        # comes as (200, receipt): only the status matters here.
        status = answer[0] if isinstance(answer, tuple) else answer
        _tell({200: "Connected to ED-Finder", 401: "ED-Finder did not accept the key",
               403: "This commander is not linked to your ED-Finder account",
               503: "ED-Finder is not ready for the plugin yet"}.get(status, "ED-Finder answered %d" % status))

    threading.Thread(target=run, name="ED-Finder test", daemon=True).start()
    _say_in_prefs("Testing… the answer appears in EDMC's main window.")


def _send_past_journals() -> None:
    """The settings tab's button: the key typed there is saved first, so
    that the journals go with it."""
    if wiring._sender is None:
        return
    _save_settings()
    if _queue_past_journals(_say_in_prefs):
        _say_in_prefs("Reading past journals… progress appears in EDMC's main window.")
