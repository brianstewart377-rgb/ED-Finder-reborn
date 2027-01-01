"""The plugin's part of EDMC's main window: what it shows, and what its buttons
do. All of it runs on EDMC's main thread.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import logging
import os
import sys
import threading
from typing import Any, Callable, Optional

import edfinder_wiring as wiring
from edfinder_choices import DEATHS_LINE, NEWER_LINE, NOT_SENT_LINE
from edfinder_past import queue_past_journals
from edfinder_planets import Table, table, whole_parts
from edfinder_srv import ALARM as SRV_ALARM, AMBER as SRV_AMBER
from edfinder_watcher import changes_what_is_on_board
from edfinder_this_pc import LEAVE_IT, TICK_HERE
from edfinder_wiring import (
    DEFAULT_SITE, _carrier_choice, _choice, _copy_choice, _explore_choice, _journal_folder, _settings, _status, _tell, _ui, _unread, scaled)

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)

# Without a key: what to do, and nothing that does nothing yet.
NOT_CONNECTED = "Not connected yet"
SET_UP = "1. Open the Account page and make a key.\n2. Here in EDMC: File, Settings, ED-Finder. Paste the key there, tick what you want to send, and press Save."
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
    if _ui.get("tested"):
        _say_in_prefs(_ui.pop("tested"))


def _say_in_prefs(text: str) -> None:
    label = _ui.get("prefs_status")
    if label is not None:
        try:
            label["text"] = text
        except Exception:  # noqa: BLE001 - the settings window has been closed
            _ui.pop("prefs_status", None)


def copy_words(system: str, copied: bool = False) -> str:
    """What stands on a key that copies a system's name: several can be there at once."""
    return "%s %s" % ("Copied" if copied else "Copy", system)


def _show_set_up() -> None:
    if _ui.get("set_up") is not None:
        key = bool(_settings()[0])
        _show_or_hide("set_up", not key)
        _show_or_hide("keys", key)
        if key and _ui["status"]["text"] == NOT_CONNECTED:
            _ui["status"]["text"] = "Waiting for the game"


def _show_this_pc(_event: Any = None) -> None:
    """What this PC does not send, or what waits; and what only another PC sends."""
    _show_set_up()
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
    if _explore_choice().counts() or not _explore_choice().on():
        _unread().take_back("counts")
    if _explore_choice().boosts() or not _explore_choice().on():
        _unread().take_back("boosts")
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
        # Sold, or lost: nobody is on the way to sell them any more.
        _ui["to_sell_at"] = None
        return
    said = "\n".join(filter(None, ("Samples on board: %s" % worth, wiring._perhaps_sold())))
    if wiring._watcher is not None and wiring._watcher.buys_samples:
        said, buyers = said + "\nSell them here", ()
    # Where the trip's stop above says where, that has the key.
    buyers = wiring._not_the_stop(buyers)
    if buyers:
        said += "\nSell at %s" % whole_parts(buyers[0].words())
        said += "\nNearest with a large pad: %s" % whole_parts(buyers[1].words()) if len(buyers) > 1 else ""
    _ui["unsold_text"]["text"] = said
    # The two can be in one system: one key then. And none for the system of the trip's stop, which has its own.
    stop = wiring._route.said() if wiring._route is not None and wiring._route.on_trip() else None
    names = tuple(dict.fromkeys(one.system for one in buyers if stop is None or one.system != stop.system))
    for number, name in enumerate(("unsold_copy", "unsold_copy_large")):
        _show_or_hide(name, number < len(names))
        if number < len(names) and names != _ui.get("unsold_systems"):
            _ui[name]["text"] = copy_words(names[number])
    _ui["unsold_systems"] = names


def _copy_buyer(number: int, button: str) -> None:
    frame, names = _ui.get("frame"), _ui.get("unsold_systems") or ()
    if frame is None or number >= len(names):
        return
    frame.clipboard_clear()
    frame.clipboard_append(names[number])
    # What the plugin had copied by itself is there no longer, and is not said to be.
    _ui["to_sell_at"], _ui["copied_by_itself"] = names[number], None
    _ui[button]["text"] = copy_words(names[number], True)


def _going_to_sell() -> bool:
    """They copied with a key of this window where to sell, and have not jumped since: nothing takes that
    name's place but another key, or stops that they send after it."""
    return _ui.get("to_sell_at") is not None


def _arrived(entry: Any) -> None:
    """They have jumped: the name they copied for that has done its work. What another program wrote
    last is noted, to tell it from what is copied in this system."""
    if isinstance(entry, dict) and entry.get("event") in ("FSDJump", "CarrierJump"):
        _ui["to_sell_at"], _ui["clipboard_then"] = None, _not_by_edmc()


def _not_by_edmc() -> Optional[int]:
    """Windows' number of the last change of the clipboard, where another program than EDMC made it. What is
    there is not read. None where it is EDMC's own, and where that cannot be known: on anything but Windows."""
    if sys.platform != "win32":
        return None
    try:
        import ctypes
        from ctypes import wintypes
        windows, whose = ctypes.WinDLL("user32"), wintypes.DWORD()
        windows.GetClipboardOwner.restype = wintypes.HWND
        windows.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
        windows.GetClipboardSequenceNumber.restype = wintypes.DWORD
        owner = windows.GetClipboardOwner()
        if owner:
            windows.GetWindowThreadProcessId(owner, ctypes.byref(whose))
        return None if whose.value == os.getpid() else windows.GetClipboardSequenceNumber() or None
    except Exception as failure:  # noqa: BLE001 - then it is not known, as on another system
        logger.debug("ED-Finder: whose the clipboard is could not be asked: %s", failure)
        return None


def _copied_elsewhere() -> bool:
    """Another program has put something on the clipboard since they arrived in this system, and the plugin
    nothing after it. Before the first jump that EDMC sees, whenever it was."""
    number = _not_by_edmc()
    return number is not None and number != _ui.get("clipboard_then")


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


# The systems for which the next name was copied because nothing was left there: so many, the newest.
DONE_KEPT = 50


def _copied_there(found: "tuple[Any, str]") -> bool:
    """That name was copied in this system already, on an earlier visit too. Of a stop (route.py's
    have a tuple in the system's place) never: that name is wanted again on every round of a shopper."""
    return not isinstance(found[0], tuple) and _ui.get("copied_there", {}).get(found[0]) == found[1]


def _copy_when_done() -> None:
    """Once for each system: the next one's name goes on the clipboard when nothing is left
    here, for a member who has ticked that, while the game runs."""
    frame, found = _ui.get("frame"), wiring._next_when_done()
    if frame is None or found is None or found == _ui.get("copied_for") or _copied_there(found) or not _copy_choice().on():
        return
    if wiring._game_runs is not None and not wiring._game_runs():
        return
    if found[0] == wiring._where.get("number") and _going_to_sell():
        return
    _ui["copied_for"] = found
    _copied(frame, found[1])
    if not isinstance(found[0], tuple):
        kept = _ui.setdefault("copied_there", {})
        kept.pop(found[0], None)
        kept[found[0]] = found[1]
        for oldest in list(kept)[:-DONE_KEPT]:
            del kept[oldest]


def _copied(frame: Any, name: str) -> None:
    _ui["copied_by_itself"], _ui["to_sell_at"] = name, None
    frame.clipboard_clear()
    frame.clipboard_append(name)
    if _ui.get("target_name") == name:
        _ui["target_copy"]["text"] = copy_words(name, True)
    _tell("Copied the next system: %s" % name)


# The game's words for its maps, by the music that it starts with each.
GALAXY_MAP, MAPS = "GalaxyMap", ("GalaxyMap", "SystemMap")


def _at_the_map(entry: Any) -> None:
    """The galaxy map opens: the next stop of what they sent goes on the clipboard, whatever they
    have copied since; with no list that leads anywhere, the next target, but not over what they have
    copied in another program since they arrived here. Neither over the place to sell at that they
    copied in this system with the key for it. Once for each
    opening, so that a name they copy inside the map stays, also when they look at a system from there
    and come back. Never the name of the system they are in."""
    if not isinstance(entry, dict) or entry.get("event") != "Music":
        return
    track, was_open = entry.get("MusicTrack"), _ui.get("map_open")
    _ui["map_open"] = track in MAPS and (was_open or track == GALAXY_MAP)
    frame = _ui.get("frame")
    if was_open or track != GALAXY_MAP or frame is None or not _copy_choice().on():
        return
    if _going_to_sell():
        _ui["copied_by_itself"] = None
        return
    name = wiring._route.at_the_map() if wiring._route is not None else None
    if name is None and _copied_elsewhere():
        _ui["copied_by_itself"] = None
        return
    if name is None and wiring._target is not None:
        name = wiring._target.at_the_map()
    if name is not None and name != wiring._where.get("name"):
        _copied(frame, name)


def _show_planets(_event: Any = None) -> None:
    if wiring._life is not None and _ui.get("planets") is not None:
        _ui["planets"].show(*table(*wiring._life.looked(), wiring._life.worth_mapping()))
        _copy_when_done()


def _look_at_the_carriers() -> None:
    """A minute less, now and then; and what is on board, which changes as rarely. And the planets,
    where the word that they changed did not get here: EDMC takes none before its main loop runs."""
    if wiring._life is not None and wiring._life.told:
        _show_planets()
    _show_unsold()
    _show_this_pc()
    _show_lines("carriers", "\n".join(wiring._carriers.lines()) if wiring._carriers is not None else "")
    _show_lines("bank", "\n".join(wiring._banks.lines()) if wiring._banks is not None else "")
    # The game went with the SRV's warning still there: nothing else would take it away.
    _show_srv()
    _show_fuel()
    _show_mining()
    _ui["frame"].after(CARRIERS_EVERY_MS, _look_at_the_carriers)


SRV_EVERY_MS = 1_000
# The SRV's line in EDMC's window, red and amber: on a dark window as over the game, and on a light
# one dark enough to be read. Never the colour alone: its words say which it is.
SRV_ON_DARK, SRV_ON_LIGHT = {True: SRV_ALARM, False: SRV_AMBER}, {True: "#b3261e", False: "#8a5a00"}


def _srv_colour(red: bool) -> str:
    """By EDMC's theme, as its window has it: read off the line beside "ED-Finder:"."""
    like = _ui.get("status")
    try:
        back, fore = str(like.cget("background")), str(like.cget("foreground"))
        dark = sum(like.winfo_rgb(back)) < sum(like.winfo_rgb(fore))
    except Exception:  # noqa: BLE001 - not told: the colour for a light window is read on both
        dark = False
    return (SRV_ON_DARK if dark else SRV_ON_LIGHT)[red]


def _show_srv() -> None:
    """The SRV's fuel and shields, in one line; and again now and then while a count runs, for its minutes."""
    if _ui.get("srv") is None:
        return
    found = wiring._srv_warning()
    if found is not None:
        _ui["srv"]["foreground"] = _srv_colour(found.red)
    _show_lines("srv", found.line() if found is not None else "")
    if found is not None and found.counts and not _ui.get("srv_again"):
        _ui["srv_again"] = True

        def again() -> None:
            _ui["srv_again"] = False
            _show_srv()
        _ui["frame"].after(SRV_EVERY_MS, again)


def _show_fuel() -> None:
    """That the fuel does not last until a star that gives some, in one line, in the red of the SRV's."""
    if _ui.get("fuel") is None:
        return
    found = wiring._fuel_warning()
    if found is not None:
        _ui["fuel"]["foreground"] = _srv_colour(True)
    _show_lines("fuel", found.line() if found is not None else "")


def _show_mining(_event: Any = None) -> None:
    """Whether what they mined gives merits where they are docked."""
    if _ui.get("mining") is not None:
        _show_lines("mining", "\n".join(wiring._mining.lines()) if wiring._mining is not None else "")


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
    if seen.system is None and wiring._route is not None and not wiring._route.playing:
        # "after your next jump" is no news while the game is shut.
        seen.lines = []
    _show_or_hide("target", bool(seen.lines))
    _ui["target_text"]["text"] = whole_parts("\n".join(seen.lines))
    _show_or_hide("target_buttons", seen.system is not None)
    if seen.system != _ui.get("target_system"):
        _ui["target_copy"]["text"] = copy_words(seen.name) if seen.name else ""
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
    _ui["to_sell_at"] = None
    _ui["target_copy"]["text"] = copy_words(name, True)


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


def system_page(site: str, name: Any) -> Optional[str]:
    """The address of ED-Finder's page of the system they are in; None where the game has not
    given its number yet, or EDMC asks for another."""
    here = wiring._where
    if not name or here.get("name") != name:
        return None
    return "%s/system?system=%d" % ((site.strip() or DEFAULT_SITE).rstrip("/"), here["number"])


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
    # What has keys stands on top, and below it what grows and shrinks as they fly: a key that
    # moves under the pointer is another key, and Skip is one of them.
    tk.Label(frame, text="ED-Finder:").grid(row=0, column=0, sticky=tk.NW)
    _ui["status"] = tk.Label(frame, text="Waiting for the game" if _settings()[0] else NOT_CONNECTED,
                             anchor=tk.W, justify=tk.LEFT, wraplength=scaled(parent, WIDEST_STATUS))
    _ui["status"].grid(row=0, column=1, sticky=tk.EW)

    def words(name: str, row: int, text: str = "", inside: Any = None) -> None:
        _ui[name] = tk.Label(frame if inside is None else inside, text=text, anchor=tk.W, justify=tk.LEFT, wraplength=wide)
        _ui[name].grid(row=row, column=0, columnspan=2, sticky=tk.EW)

    def part(name: str, row: int, inside: Any = None) -> Any:
        _ui[name] = tk.Frame(frame if inside is None else inside)
        _ui[name].grid(row=row, column=0, columnspan=2, sticky=tk.W if inside is not None else tk.EW)
        return _ui[name]

    def key(inside: Any, text: str, press: Callable[[], None], column: int = 0) -> Any:
        made = tk.Button(inside, text=text, command=press)
        made.grid(row=0, column=column, sticky=tk.W, padx=(6 if column else 0, 0))
        return made

    set_up = part("set_up", 1)
    words("set_up_text", 0, SET_UP, set_up)
    key(part("set_up_keys", 1, set_up), "Open Account page", _open_account_page)
    keys = part("keys", 1)
    key(keys, "Send past journals", _send_past_journals_now)
    key(keys, "Open Haul page", _open_haul_page, 1)
    if wiring._tracker is not None:
        wiring._tracker.attach(key(keys, "", lambda: None, 2), _ui["status"])
    # Below the keys, which it does not move, and above all that can wait.
    words("srv", 2)
    words("fuel", 3)
    words("mining", 4)
    words("sends", 5)
    if wiring._route is not None:
        wiring._route.attach(frame, 6, wide)
    target = part("target", 7)
    words("target_text", 0, inside=target)
    beside = part("target_buttons", 1, target)
    _ui["target_copy"] = key(beside, "", _copy_target)
    key(beside, "Skip", _skip_target, 1)
    unsold = part("unsold", 8)
    words("unsold_text", 0, inside=unsold)
    beside = part("unsold_keys", 1, unsold)
    _ui["unsold_copy"] = key(beside, "", lambda: _copy_buyer(0, "unsold_copy"))
    _ui["unsold_copy_large"] = key(beside, "", lambda: _copy_buyer(1, "unsold_copy_large"), 1)
    words("carriers", 9)
    words("bank", 10)
    words("site", 11)
    words("goods", 12)
    _ui["planets"] = Table(tk, frame, wide)
    _ui["planets"].frame.grid(row=13, column=0, columnspan=2, sticky=tk.EW)
    # What asks for an answer comes seldom, and is at the foot: nothing moves for it.
    deaths = part("deaths", 14)
    words("deaths_text", 0, DEATHS_LINE, deaths)
    key(part("deaths_keys", 1, deaths), "OK, send deaths too", _agree_to_deaths)
    # In the same place: that one is for a ticked box, and this one for an empty one.
    words("not_sent", 14, NOT_SENT_LINE)
    _ui["not_sent"].grid_remove()
    offer = part("offer", 15)
    words("offer_text", 0, inside=offer)
    beside = part("offer_keys", 1, offer)
    key(beside, TICK_HERE, _tick_here_too)
    key(beside, LEAVE_IT, _leave_it, 1)
    newer = part("newer", 16)
    words("newer_text", 0, inside=newer)
    beside = part("newer_keys", 1, newer)
    key(beside, "Open Account page", _get_newer)
    key(beside, "Not now", _put_newer_away, 1)
    unread = part("unread", 17)
    words("unread_text", 0, inside=unread)
    key(part("unread_keys", 1, unread), "OK, read", _put_unread_away)
    _ui["frame"] = frame
    frame.bind("<<EDFinderStatus>>", _show_status)
    frame.bind("<<EDFinderTarget>>", _show_target)
    frame.bind("<<EDFinderNewer>>", _show_newer)
    frame.bind("<<EDFinderPlanets>>", _show_planets)
    frame.bind("<<EDFinderMining>>", _show_mining)
    # An event from a thread is lost while the window is not on the screen yet.
    frame.bind("<Map>", _on_the_screen)
    for name in ("site", "goods", "srv", "fuel", "mining"):
        _show_lines(name, "")
    _ui["planets"].show("", [])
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
