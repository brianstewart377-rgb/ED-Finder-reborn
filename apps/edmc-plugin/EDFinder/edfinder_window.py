"""The plugin's part of EDMC's main window: what it shows, and what its buttons
do. All of it runs on EDMC's main thread.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import threading
from typing import Any, Callable

import edfinder_wiring as wiring
from edfinder_choices import DEATHS_LINE, NEWER_LINE, NOT_SENT_LINE
from edfinder_past import queue_past_journals
from edfinder_watcher import changes_what_is_on_board
from edfinder_this_pc import LEAVE_IT, TICK_HERE
from edfinder_wiring import (
    DEFAULT_SITE, _carrier_choice, _choice, _copy_choice, _explore_choice, _journal_folder, _settings, _status, _tell, _ui, _unread, scaled)

COPY, COPIED, COPY_LARGE = "Copy name", "Copied", "Copy name (large pad)"
# EDMC's window is as wide as the widest line in it: a longer one goes on below, so that
# the window does not grow and shrink with what is said. The second stands beside a name.
# In pixels where letters have their usual size (``edfinder_wiring.scaled``).
WIDEST, WIDEST_STATUS = 420, 350
CARRIERS_EVERY_MS = 2_000


def _show_status(_event: Any = None) -> None:
    text = None
    while not _status.empty():
        text = _status.get_nowait()
    if text is not None and _ui.get("status") is not None:
        _ui["status"]["text"] = text
        _show_unread()
        _show_this_pc()


def _show_this_pc(_event: Any = None) -> None:
    """What this PC sends, always; and what only another PC does."""
    here, sender = wiring._this_pc, wiring._sender
    if here is None or _ui.get("sends") is None:
        return
    # Without a key nothing is sent at all, and the line above says that.
    said = here.line(sender.taken_at, sender.stuck()) if sender is not None else here.line()
    _show_lines("sends", said if _settings()[0] else "")
    # What is said is kept: the buttons are for that, whatever has come in since.
    _ui["offered"] = here.missing() if _settings()[0] else []
    offer = here.offer(_ui["offered"])
    _ui["offer_text"]["text"] = offer
    _show_or_hide("offer", bool(offer))


def explore_chosen(on: bool, seen: bool) -> None:
    """The box of exploration, by the settings or by the button here, and what hangs on it."""
    _explore_choice().choose(on, seen=seen)
    _show_deaths_line()
    _answered_not_sent()
    if _explore_choice().on():
        _unread().take_back("past")
    if _explore_choice().codex() or not _explore_choice().on():
        _unread().take_back("codex")
    _show_unread()


def _tick_here_too() -> None:
    """What the line above the button names is ticked on this PC, and nothing else."""
    missing = _ui.get("offered") or []
    for kind in missing:
        if kind == "exploration":
            explore_chosen(True, seen=True)
        else:
            {"place": _choice, "carrier": _carrier_choice}[kind]().choose(True)
    for one in (wiring._sender, wiring._target):
        if one is not None:
            one.settings_changed()
    _tell("Sent from this PC too, from now on" + (
        ". For older flights press Send past journals" if "exploration" in missing else ""))
    _show_this_pc()


def _leave_it() -> None:
    left = _ui.get("offered") or []
    if wiring._this_pc is not None:
        wiring._this_pc.leave(left)
    if "exploration" in left:
        _explore_choice().leave_empty()
        _answered_not_sent()
    _show_this_pc()


def _show_unsold() -> None:
    """What is on board and where to sell it, with a button for each system's name."""
    if _ui.get("unsold") is None:
        return
    worth, buyers = wiring._on_board()
    _show_or_hide("unsold", bool(worth))
    if not worth:
        return
    said = "Unsold samples on board: %s" % worth
    if buyers:
        said += "\nSell at %s" % whole_parts(buyers[0].words())
        said += "\nLarge pad: %s" % whole_parts(buyers[1].words()) if len(buyers) > 1 else ""
    _ui["unsold_text"]["text"] = said
    for number, name in enumerate(("unsold_copy", "unsold_copy_large")):
        _show_or_hide(name, number < len(buyers))
    names = tuple(one.system for one in buyers)
    if names != _ui.get("unsold_systems"):
        _ui["unsold_systems"] = names
        _ui["unsold_copy"]["text"] = COPY
        _ui["unsold_copy_large"]["text"] = COPY_LARGE


def _copy_buyer(number: int, button: str) -> None:
    frame, names = _ui.get("frame"), _ui.get("unsold_systems") or ()
    if frame is None or number >= len(names):
        return
    frame.clipboard_clear()
    frame.clipboard_append(names[number])
    _ui[button]["text"] = COPIED


def _show_unread() -> None:
    if _ui.get("unread") is None:
        return
    text = _unread().text()
    _ui["unread_text"]["text"] = text
    _show_or_hide("unread", bool(text))


def _put_unread_away() -> None:
    _unread().read()
    _show_unread()


def _show_site() -> None:
    if wiring._watcher is None or _ui.get("site") is None:
        return
    for name, line in zip(("site", "goods"), wiring._watcher.site_lines, strict=True):
        _show_lines(name, line)


def _show_lines(name: str, text: str) -> None:
    """No empty line in the window while there is nothing to say."""
    _ui[name]["text"] = text
    _show_or_hide(name, bool(text))


def _copy_when_done() -> None:
    """Once for each system: the next one's name goes on the clipboard when nothing is left
    here, for a member who has ticked that, while the game runs."""
    frame, found = _ui.get("frame"), wiring._next_when_done()
    if frame is None or found is None or found == _ui.get("copied_for") or not _copy_choice().on():
        return
    if wiring._game_runs is not None and not wiring._game_runs():
        return
    _ui["copied_for"], _ui["copied_by_itself"] = found, found[1]
    frame.clipboard_clear()
    frame.clipboard_append(found[1])
    if _ui.get("target_name") == found[1]:
        _ui["target_copy"]["text"] = COPIED
    _tell("Copied the next system: %s" % found[1])


def whole_parts(line: str) -> str:
    """A line too long for the window goes on below between two of its parts, and not
    between a figure and what it counts."""
    parts = line.split(" · ")
    return line if len(parts) == 1 else "\u00a0· ".join(part.replace(" ", "\u00a0") for part in parts)


def _show_planets(_event: Any = None) -> None:
    if wiring._life is not None and _ui.get("planets") is not None:
        _show_lines("planets", "\n".join(whole_parts(line) for line in wiring._life.lines()))
        _copy_when_done()


def _look_at_the_carriers() -> None:
    """A minute less, now and then; and what is on board, which changes as rarely. And the planets,
    where the word that they changed did not get here: EDMC takes none before its main loop runs."""
    if wiring._life is not None and wiring._life.told:
        _show_planets()
    _show_unsold()
    _show_this_pc()
    _show_lines("carriers", "\n".join(wiring._carriers.lines()) if wiring._carriers is not None else "")
    _ui["frame"].after(CARRIERS_EVERY_MS, _look_at_the_carriers)


def _show_or_hide(name: str, shown: bool) -> None:
    if shown:
        _ui[name].grid()
    else:
        _ui[name].grid_remove()


def _show_deaths_line() -> None:
    if _ui.get("deaths") is not None:
        _show_or_hide("deaths", _explore_choice().must_say())


def _agree_to_deaths() -> None:
    _explore_choice().agree()
    _show_deaths_line()
    _tell("Deaths go too from now on. Send past journals adds old ones")


def _say_not_sent(entry: Any, is_beta: bool) -> None:
    """Once while EDMC runs, when what the member carries has changed and the site
    is not told. Without a key nothing is sent at all, and the window says that."""
    if _ui.get("not_sent") is None or _ui.get("not_sent_said") or is_beta or not changes_what_is_on_board(entry):
        return
    if _settings()[0] and _explore_choice().may_say_not_sent():
        _ui["not_sent_said"] = True
        _explore_choice().said_not_sent()
        _show_or_hide("not_sent", True)


def _answered_not_sent() -> None:
    """The line goes once the box is ticked, or left empty on purpose."""
    if _ui.get("not_sent") is not None and not _explore_choice().may_say_not_sent():
        _show_or_hide("not_sent", False)


def _show_newer(_event: Any = None) -> None:
    """Once while EDMC runs, that ED-Finder gives out a newer plugin. It has a line of
    its own at the foot, so that nothing else moves or is written over, and it does
    not come while they are docking."""
    if _ui.get("newer") is None:
        return
    found = wiring._newer
    if found is None or _ui.get("newer_put_away"):
        _show_or_hide("newer", False)
        return
    _ui["newer_text"]["text"] = NEWER_LINE % found
    if wiring._watcher is None or not wiring._watcher.docking:
        _show_or_hide("newer", True)


def _put_newer_away() -> None:
    _ui["newer_put_away"] = True
    _show_newer()


def _show_target(_event: Any = None) -> None:
    if wiring._target is None or _ui.get("target") is None:
        return
    seen = wiring._target.view()
    _show_or_hide("target", bool(seen.lines))
    _ui["target_text"]["text"] = "\n".join(seen.lines)
    _show_or_hide("target_buttons", seen.system is not None)
    if seen.system != _ui.get("target_system"):
        _ui["target_copy"]["text"] = COPY
    _ui["target_system"], _ui["target_name"] = seen.system, seen.name
    _copy_when_done()


def _stops_changed() -> None:
    """On EDMC's main thread: a trip may have begun or ended, and with it the next
    target goes or comes back."""
    _show_target()
    if wiring._target is not None:
        wiring._target.wake.set()


def _copy_target() -> None:
    frame, name = _ui.get("frame"), _ui.get("target_name")
    if frame is None or not name:
        return
    frame.clipboard_clear()
    frame.clipboard_append(name)
    _ui["target_copy"]["text"] = COPIED


def _skip_target() -> None:
    # The one the member was looking at, whatever has come in since.
    if wiring._target is not None and _ui.get("target_system") is not None:
        wiring._target.skip(_ui["target_system"])


def haul_page(site: str) -> str:
    """The address of the Haul page on the member's ED-Finder."""
    return (site.strip() or DEFAULT_SITE).rstrip("/") + "/haul"


def account_page(site: str) -> str:
    """The address of the page with the download, and how to put it in place."""
    return (site.strip() or DEFAULT_SITE).rstrip("/") + "/account"


def _open_haul_page() -> None:
    import webbrowser
    webbrowser.open(haul_page(_settings()[1]))


def _open_account_page() -> None:
    import webbrowser
    webbrowser.open(account_page(_settings()[1]))


def _get_newer() -> None:
    _open_account_page()
    _put_newer_away()


def plugin_app(parent: Any) -> Any:
    import tkinter as tk
    wide = scaled(parent, WIDEST)
    frame = tk.Frame(parent)
    frame.columnconfigure(1, weight=1)
    tk.Label(frame, text="ED-Finder:").grid(row=0, column=0, sticky=tk.NW)
    _ui["status"] = tk.Label(frame, text="Waiting for the game" if _settings()[0] else "Add your key in Settings",
                             anchor=tk.W, justify=tk.LEFT, wraplength=scaled(parent, WIDEST_STATUS))
    _ui["status"].grid(row=0, column=1, sticky=tk.EW)
    _ui["sends"] = tk.Label(frame, text="", anchor=tk.W, justify=tk.LEFT, wraplength=wide)
    _ui["sends"].grid(row=1, column=0, columnspan=2, sticky=tk.EW)
    _ui["offer"] = tk.Frame(frame)
    _ui["offer"].grid(row=10, column=0, columnspan=2, sticky=tk.EW)
    _ui["offer_text"] = tk.Label(_ui["offer"], text="", anchor=tk.W, justify=tk.LEFT, wraplength=wide)
    _ui["offer_text"].grid(row=0, column=0, sticky=tk.W)
    answers = tk.Frame(_ui["offer"])
    answers.grid(row=1, column=0, sticky=tk.W)
    tk.Button(answers, text=TICK_HERE, command=_tick_here_too).grid(row=0, column=0, sticky=tk.W)
    tk.Button(answers, text=LEAVE_IT, command=_leave_it).grid(row=0, column=1, sticky=tk.W, padx=(6, 0))
    _ui["site"] = tk.Label(frame, text="", anchor=tk.W, justify=tk.LEFT, wraplength=wide)
    _ui["site"].grid(row=2, column=0, columnspan=2, sticky=tk.EW)
    _ui["goods"] = tk.Label(frame, text="", anchor=tk.W, justify=tk.LEFT, wraplength=wide)
    _ui["goods"].grid(row=3, column=0, columnspan=2, sticky=tk.EW)
    if wiring._route is not None:
        wiring._route.attach(frame, 4, wide)
    _ui["carriers"] = tk.Label(frame, text="", anchor=tk.W, justify=tk.LEFT, wraplength=wide)
    _ui["carriers"].grid(row=5, column=0, columnspan=2, sticky=tk.EW)
    _ui["planets"] = tk.Label(frame, text="", anchor=tk.W, justify=tk.LEFT, wraplength=wide)
    _ui["planets"].grid(row=6, column=0, columnspan=2, sticky=tk.EW)
    _ui["target"] = tk.Frame(frame)
    _ui["target"].grid(row=7, column=0, columnspan=2, sticky=tk.EW)
    _ui["target_text"] = tk.Label(_ui["target"], text="", anchor=tk.W, justify=tk.LEFT, wraplength=wide)
    _ui["target_text"].grid(row=0, column=0, sticky=tk.W)
    _ui["target_buttons"] = tk.Frame(_ui["target"])
    _ui["target_buttons"].grid(row=1, column=0, sticky=tk.W)
    _ui["target_copy"] = tk.Button(_ui["target_buttons"], text=COPY, command=_copy_target)
    _ui["target_copy"].grid(row=0, column=0, sticky=tk.W)
    tk.Button(_ui["target_buttons"], text="Skip", command=_skip_target).grid(row=0, column=1, sticky=tk.W, padx=(6, 0))
    _ui["unsold"] = tk.Frame(frame)
    _ui["unsold"].grid(row=8, column=0, columnspan=2, sticky=tk.EW)
    _ui["unsold_text"] = tk.Label(_ui["unsold"], text="", anchor=tk.W, justify=tk.LEFT, wraplength=wide)
    _ui["unsold_text"].grid(row=0, column=0, sticky=tk.W)
    copies = tk.Frame(_ui["unsold"])
    copies.grid(row=1, column=0, sticky=tk.W)
    _ui["unsold_copy"] = tk.Button(copies, text=COPY, command=lambda: _copy_buyer(0, "unsold_copy"))
    _ui["unsold_copy"].grid(row=0, column=0, sticky=tk.W)
    _ui["unsold_copy_large"] = tk.Button(copies, text=COPY_LARGE, command=lambda: _copy_buyer(1, "unsold_copy_large"))
    _ui["unsold_copy_large"].grid(row=0, column=1, sticky=tk.W, padx=(6, 0))
    _ui["deaths"] = tk.Frame(frame)
    _ui["deaths"].grid(row=9, column=0, columnspan=2, sticky=tk.EW)
    tk.Label(_ui["deaths"], text=DEATHS_LINE, anchor=tk.W, justify=tk.LEFT, wraplength=wide).grid(
        row=0, column=0, sticky=tk.W)
    tk.Button(_ui["deaths"], text="OK, send deaths too", command=_agree_to_deaths).grid(row=1, column=0, sticky=tk.W)
    # In the same place: that one is for a ticked box, and this one for an empty one.
    _ui["not_sent"] = tk.Label(frame, text=NOT_SENT_LINE, anchor=tk.W, justify=tk.LEFT, wraplength=wide)
    _ui["not_sent"].grid(row=9, column=0, columnspan=2, sticky=tk.EW)
    _ui["not_sent"].grid_remove()
    buttons = tk.Frame(frame)
    buttons.grid(row=11, column=0, columnspan=2, sticky=tk.W)
    tk.Button(buttons, text="Send past journals", command=_send_past_journals_now).grid(row=0, column=0, sticky=tk.W)
    tk.Button(buttons, text="Open Haul page", command=_open_haul_page).grid(row=0, column=1, sticky=tk.W, padx=(6, 0))
    if wiring._tracker is not None:
        show = tk.Button(buttons)
        show.grid(row=0, column=2, sticky=tk.W, padx=(6, 0))
        wiring._tracker.attach(show, _ui["status"])
    _ui["newer"] = tk.Frame(frame)
    _ui["newer"].grid(row=12, column=0, columnspan=2, sticky=tk.EW)
    _ui["newer_text"] = tk.Label(_ui["newer"], text="", anchor=tk.W, justify=tk.LEFT, wraplength=wide)
    _ui["newer_text"].grid(row=0, column=0, columnspan=2, sticky=tk.W)
    tk.Button(_ui["newer"], text="Open Account page", command=_get_newer).grid(row=1, column=0, sticky=tk.W)
    tk.Button(_ui["newer"], text="Not now", command=_put_newer_away).grid(row=1, column=1, sticky=tk.W, padx=(6, 0))
    # Below the button whose end it can be about.
    _ui["unread"] = tk.Frame(frame)
    _ui["unread"].grid(row=13, column=0, columnspan=2, sticky=tk.EW)
    _ui["unread_text"] = tk.Label(_ui["unread"], text="", anchor=tk.W, justify=tk.LEFT, wraplength=wide)
    _ui["unread_text"].grid(row=0, column=0, sticky=tk.W)
    tk.Button(_ui["unread"], text="OK, read", command=_put_unread_away).grid(row=1, column=0, sticky=tk.W)
    _ui["frame"] = frame
    frame.bind("<<EDFinderStatus>>", _show_status)
    frame.bind("<<EDFinderTarget>>", _show_target)
    frame.bind("<<EDFinderNewer>>", _show_newer)
    frame.bind("<<EDFinderPlanets>>", _show_planets)
    # An event from a thread is lost while the window is not on the screen yet.
    frame.bind("<Map>", _on_the_screen)
    for name in ("site", "goods", "planets"):
        _show_lines(name, "")
    _show_this_pc()
    _look_at_the_carriers()
    _on_the_screen()
    _show_deaths_line()
    _show_unread()
    return frame


def _on_the_screen(_event: Any = None) -> None:
    _show_status()
    _show_site()
    _show_planets()
    _show_target()
    _show_newer()


def _send_past_journals_now() -> None:
    """The main window's button: the key saved already. Anything typed in a
    settings tab closed without OK is not saved by this."""
    _queue_past_journals(_tell)


def _queue_past_journals(say: Callable[[str], None]) -> bool:
    if wiring._sender is None:
        return False
    if wiring._sender.reading_past:
        say("Your past journals are being read already.")
        return False
    folder = _journal_folder()
    if folder is None:
        say("EDMC does not know where the game's journals are: set the folder in EDMC's Configuration tab.")
        return False
    wiring._sender.reading_past = True
    _tell("Reading past journals…")
    threading.Thread(target=queue_past_journals, args=(folder, wiring._sender, _tell),
                     name="ED-Finder past journals", daemon=True).start()
    return True
