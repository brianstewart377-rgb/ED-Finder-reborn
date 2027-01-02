"""ED-Finder's plugin for EDMC (Elite Dangerous Market Connector).

It sends the journal events ED-Finder's Haul page uses to the member's
ED-Finder account, and shows the construction site you are docked at in
EDMC's main window: how far along it is, what it still needs, as the game
itself writes it, and how many trips that is in the ship you are flying.
It also says which planet with life to go to first in the system you are in, whether
anyone has walked there and what is left to sample, from the game's own lines.
The main window also has "Send past journals", which sends what is already
on this PC, the newest first, and says when it is done; and "Open Haul page".

Set up: make a key on ED-Finder's Account page, open EDMC's settings, the
"ED-Finder" tab, and paste the key there. "Test connection" says whether it
works.

The plugin reads the game's journal folder itself and follows every journal
file the game is writing. EDMC follows only the game started last, so with
two games running at once on one PC (two commanders hauling together) EDMC
alone would see only one of them; this way both are sent, each with its own
commander. EDMC's own journal feed is used only for the window.

What is sent, and nothing else: the journal events listed in ``KINDS``
(edfinder_journal.py), each cut down to the fields named for it in ``SLIM`` (so never
your credits, or your carrier's bank balance), and, when EDMC's "Enable Fleet Carrier CAPI Queries"
option is on, the goods Frontier lists on your fleet carrier (one
``CapiFleetCarrier`` line each time EDMC fetches them), with
your commander's Frontier ID so the site can check the commander is linked to
your account, and the last station you docked at, so a construction site can
be named. Nothing is sent from the game's beta.

And only if you tick "Tell ED-Finder which system I'm in" in the settings (it
is not ticked to start with): the system and the time after each jump, after a
fleet carrier's jump with you aboard, and at the start of a session. The site
keeps the latest for each commander and nothing older, for you alone; untick
the box and it is told to forget them.

And only if you tick "Tell ED-Finder where my fleet carrier is" in the settings
(it is not ticked to start with): the lines listed in ``CARRIER_WHERE``, cut down
to the carrier's number, the system and the times. They say which system your
carrier is in, when the game starts and when the carrier arrives, and which jump
you have asked for or called off. The site keeps the latest for each carrier, for
you alone.

And only if you tick "Send my exploration to ED-Finder" in the settings (it is
not ticked to start with): the lines listed in ``EXPLORED``, which are your
jumps, scans, mapping, samples, codex entries, sales of scans and samples, and deaths; and of
the line the game writes at each start (``Statistics``) three numbers: how many samples you
have ever sold, what they paid, and how many ships you have lost. With a jump goes the
game's own note when it was boosted (``BoostUsed``). Of each
line the fields named there are sent, with the time, the name of the journal
file, the line's place in it and fingerprints of both. The site keeps them with
the journals you upload, for you alone. The Account page's upload makes the same
fingerprint of a line, so a line that comes both ways counts once. If you ticked
the box in version 0.6.0, whose words left deaths out, no death is sent until you
press OK beside the line about it in EDMC's window. What you fly while EDMC is closed
is sent when you next start it, from when you ticked the box and at most 60 days back:
the plugin keeps, in EDMC's settings on this PC, how much of each file the site has
taken. If you ticked the box before version 0.17.0, whose words are the first to name codex
entries, none is sent until you press OK in the settings with this tab before you; those of
flights sent by then are looked for once, after that. The three numbers are held back in
the same way if you ticked the box before its words named them (version 0.25.0), and so is the
note that a jump was boosted (version 0.25.5): the jump is sent without it. While the box is empty the window
says so, once each time EDMC runs, when you finish a sample, sell or die. Nothing is
sent by that, and it is not said again once you have pressed OK with the box empty.

And only if you tick "Show my next exobiology target" as well (it is not ticked
to start with): the system you are in, how far your ship jumps, how far away to
look, which life to look for (all high-value species, or Stratum Tectonicas) and the
systems you have been to or skipped, when a new target is needed and at most once a
minute. The site answers with the best few and keeps nothing
of it. While a trip you sent has stops left, or stops to buy at, none is shown or asked for:
the next stop says where to go. When you press Skip: that system and the numbers of its
planets, which the site keeps as it does Skip on its Exobiology page, for you
alone.

And only while its window is open, or its lines are drawn over the game:
tracker.py, a small window to have beside the game with what your builds still
need, and over_game.py, a few lines of it for those who have an overlay plugin.
It asks the site for the builds you chose there, with your commander's Frontier
ID, when something has changed, and once a minute while they are the ones you
ticked on the Haul page; what is in your ship stays on this PC.

And once a minute while the game runs, every five minutes otherwise, and at once
when it starts or ends: whether you have sent stops from the Haul page or a trip
from the Map page (route.py). It is asked with your key, the Frontier ID of who is
flying, since each commander has stops of their own, and whether the game is running,
so that ED-Finder's pages go by the commander you are playing, and whether "Send my
exploration to ED-Finder" is ticked on this PC, so that they can say when it is not;
and, while that box is ticked, the question what your unsold samples are worth and where to
sell them; and, while a box is empty here, the question whether another PC of yours sends that;
nothing else, and that is not written down there. When you leave a stop, or press Next or Back, the site is told
which stop is next, so that the page shows the same; not what you bought there.
With the answer comes the number of the plugin the site gives out. When that is
newer than this one the window says so, once each time EDMC runs. It only says it:
the plugin never fetches or changes a file of its own. And with it come the planets you
marked Done or Skip on the Exobiology page of late, so that the window does not go on
naming one of them as the next target. For that too nothing is sent: not which target
the window shows. And with the answer about the unsold samples comes what is on board from the
system where the commander sampled last, and what is begun there, from every PC of theirs:
the planets in the window mark it (edfinder_life.py), so that a planet begun on one PC is not
begun anew on the other. And what they sampled before in the system that ED-Finder last saw them
in, whatever became of it: sold, lost or on board (version 0.25.2). ED-Finder knows that system
from the jump that is sent to it anyway, where exploration is sent; nothing is sent for this.

The reading and the sending happen on background threads, as EDMC's rules
for plugins require; the window is only ever changed from EDMC's main thread.

This file starts the plugin and holds what EDMC calls. The rest, each after those
it uses:

- edfinder_journal.py: what is sent of the game's lines, and nothing else;
- edfinder_watcher.py: what the window shows of the site you are at;
- edfinder_life.py: which planet of the system to go to first, and what is left there.
  It reads species_prices.json (made from EDDI's figures: LICENSE-APACHE),
  species_where.json (which species grows where, by what players found) and
  likely_worth.json (what the life on a planet pays before it is mapped, by the same);
- edfinder_maps.py: what mapping a planet pays, for the few kinds where that is a lot. It reads
  scan_values.json (EDDI's figures: LICENSE-APACHE);
- edfinder_panels.py: what the panels over the game look like;
- edfinder_planets.py: the planets of the system as a table, in the main window;
- edfinder_carriers.py: when a carrier of yours leaves, and when it can jump again;
- edfinder_bank.py: how long your carrier's bank lasts: never sent;
- edfinder_unsold.py: what the samples on board would pay, and where to sell them;
- edfinder_srv.py: the warning before an SRV runs out of fuel: never sent;
- edfinder_way.py: what the second panel over the game goes by: never sent;
- edfinder_mining.py: whether what you mined gives merits where you dock, and what a sale gave;
- edfinder_mined.py: sending those sales, for who has ticked the box for it;
- edfinder_choices.py: the settings kept, the boxes and their words;
- edfinder_sending.py: the queue and the sending of it, and the plugin's version;
- edfinder_follow.py: reading the journals as the game writes them;
- edfinder_past.py: "Send past journals";
- edfinder_missed.py: the exploration flown while EDMC was closed;
- edfinder_flight.py: the jumps left of the route plotted in the game, and whether the fuel lasts: never sent;
- edfinder_target.py: the next exobiology target;
- edfinder_this_pc.py: what this PC sends, and what another of yours sends beside it;
- edfinder_wiring.py: what is running, and the way to EDMC and to ED-Finder;
- edfinder_window.py: the plugin's part of EDMC's main window;
- edfinder_settings_page.py: the ED-Finder tab in EDMC's settings.

And tracker.py, over_game.py and route.py, which stand on their own: without one of
those the rest still works.

ED-Finder's own code ("Haul — design", step 3). The way of sending (one
thread, a queue, batches, a key) follows the pattern of techno314/carrier-ops;
no code was copied. MIT licence: see LICENSE.
"""
from __future__ import annotations

import functools
import logging
import os
import sys
import time
from pathlib import Path
from typing import Any, Optional

PLUGIN_NAME = "ED-Finder"
NOT_WHOLE = ("ED-Finder: some of the plugin's files are missing, and nothing is sent. Download it again from "
             "ED-Finder's Account page, put the whole EDFinder folder in place of this one, and restart EDMC.")

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)


def _own_file(name: str) -> Any:
    """Another file of this plugin, from this folder. EDMC's plugins share one list
    of module names and one of folders to look in, so another may have a ``tracker``
    too: each file here is listed under a name that says it is ED-Finder's, and is
    never looked for by EDMC's list of folders. None when it is missing or broken."""
    import importlib.util
    full = name if name.startswith("edfinder_") else "edfinder_plugin_%s" % name
    try:
        spec = importlib.util.spec_from_file_location(full, Path(__file__).resolve().with_name(name + ".py"))
        if spec is None or spec.loader is None:
            raise ImportError("no such file")
        module = importlib.util.module_from_spec(spec)
        sys.modules[full] = module
        spec.loader.exec_module(module)
        return module
    except Exception:  # noqa: BLE001 - see the docstring
        sys.modules.pop(full, None)
        logger.exception("ED-Finder: could not load %s.py: put the whole EDFinder folder in place again", name)
        return None


# The files nothing works without, each after those it uses: it finds them loaded.
NEEDED = ("edfinder_journal", "edfinder_panels", "edfinder_watcher", "edfinder_choices", "edfinder_maps", "edfinder_life", "edfinder_planets", "edfinder_carriers", "edfinder_bank",
          "edfinder_unsold", "edfinder_srv", "edfinder_way", "edfinder_mining", "edfinder_sending", "edfinder_mined",
          "edfinder_follow", "edfinder_past", "edfinder_missed", "edfinder_flight", "edfinder_target", "edfinder_this_pc", "edfinder_wiring", "edfinder_window",
          "edfinder_settings_page")
# After the first that is not there, no other is tried.
WHOLE = all(_own_file(name) is not None for name in NEEDED)
if WHOLE:
    import edfinder_settings_page as settings_page
    import edfinder_window as window
    import edfinder_wiring as wiring
    from edfinder_bank import Banks
    from edfinder_carriers import Carriers
    from edfinder_choices import tell_of_the_new
    from edfinder_flight import Flight
    from edfinder_follow import FOLLOW_RECENT_SECONDS, Follower
    from edfinder_journal import _capi_time, fleet_carrier_event
    from edfinder_life import KIND_NAMES, Life
    from edfinder_mined import MinedSales
    from edfinder_mining import Mining
    from edfinder_missed import Missed, Taken
    from edfinder_sending import VERSION, Sender, safe_address  # noqa: F401 - EDMC shows a plugin's VERSION
    from edfinder_target import NextTarget
    from edfinder_srv import Srv
    from edfinder_this_pc import ThisPC
    from edfinder_unsold import Unsold
    from edfinder_watcher import Watcher
    from edfinder_way import Evenings, Seat
    from edfinder_window import _arrived, _at_the_map, _say_not_sent, _show_fuel, _show_newer, _show_site, _show_srv, _stops_changed
    from edfinder_wiring import (
        _ask, _ask_route, _ask_tracker, _carrier_choice, _choice, _config, _explore_choice, _journal_folder, _last_fid,
        _life_changed, _map_choice, _mined_choice, _mining_changed, _post, _settings, _small_choice, _target_changed, _target_choice, _tell, _unread)

# These the rest works without.
tracker = _own_file("tracker")
over_game = _own_file("over_game")
route = _own_file("route")


# -- EDMC's hooks ------------------------------------------------------------------------


def _game_running() -> bool:
    return over_game.game_running() if over_game is not None else True


def plugin_start3(plugin_dir: str) -> str:
    wiring._game_runs = _game_running
    wiring._carriers = Carriers()
    wiring._unsold = Unsold()
    wiring._this_pc = ThisPC(_config, wiring._ticked)
    wiring._srv = Srv(_config, changed=_show_srv)
    wiring._mining = Mining(_config, _journal_folder, changed=_mining_changed)
    if route is not None:
        wiring._route = route.Route(_ask_route, _settings, safe_address, _config, _game_running,
                                    explores=lambda: _explore_choice().on(), wants_unsold=wiring._wants_unsold,
                                    wants_elsewhere=wiring._this_pc.asks)
        wiring._route.on_change = _stops_changed
        wiring._route.on_carriers = wiring._carriers.told
        wiring._mining.sent_for = wiring._route.words_in
        wiring._route.on_unsold = wiring._unsold.told
        wiring._route.on_elsewhere = wiring._this_pc.told
    if tracker is not None:
        wiring._tracker = tracker.Tracker(_ask_tracker, _settings, safe_address, _journal_folder,
                                          tracker.Choices(_config), running=_game_running)
        if over_game is not None:
            wiring._tracker.over = over_game.OverGame(wiring._tracker)
            wiring._over = over_game.HereOverGame(wiring._tracker.over, wiring._over_here, wiring._over_panel, wiring._new_notes)
            wiring._seat = Seat(over_game.WayOverGame(wiring._over, wiring._over_way, lambda: wiring._seat is None or wiring._seat.free()).wake.set)
            wiring._over.above = wiring._srv_warning
            wiring._over.warns = lambda: wiring._srv is not None and wiring._srv.on()
        wiring._tracker.route = wiring._route
        if wiring._route is not None:
            wiring._route.shown_elsewhere = wiring._tracker.is_open
        wiring._tracker.carriers = wiring._carriers.lines
    wiring._sender = Sender(wiring._tracker.listening(_post) if wiring._tracker is not None else _post,
                            _settings, _tell, _choice(), explore=_explore_choice(), carrier=_carrier_choice(),
                            unread=_unread(), kept=Taken(_config))
    wiring._sender.carriers = wiring._carriers
    wiring._sender.mining = wiring._mining
    wiring._sender.mined = MinedSales(_mined_choice())
    wiring._mining.on_sales = wiring._sender.mined.add
    wiring._banks = wiring._sender.banks = Banks(_config)
    if _explore_choice().on():
        wiring._sender.kept.begin(time.time())
    tell_of_the_new(_config(), _unread())
    wiring._watcher = Watcher()
    wiring._follower = Follower(_journal_folder, wiring._sender)
    wiring._target = NextTarget(_ask, _settings, _target_changed, _choice(), _target_choice(),
                                on_trip=wiring._route.leads if wiring._route is not None else lambda: False)
    wiring._sender.target = wiring._target
    wiring._flight = Flight(_target_changed, _show_fuel)
    wiring._target.plotted = wiring._flight.jumps_to
    if wiring._route is not None:
        wiring._route.plotted = wiring._flight.jumps_to
    wiring._life = wiring._sender.life = Life(_life_changed, wiring._target.new_here)
    wiring._life.on_board = wiring._unsold.happened
    wiring._evenings = Evenings()
    wiring._life.on_line = wiring._evenings.line
    wiring._mining.evening_from = wiring._evenings.began
    wiring._life.small_under = _small_choice().under
    wiring._life.map_from = _map_choice().least
    if wiring._route is not None:
        wiring._life.hauls = wiring._route.shopping
        wiring._route.sampled = functools.partial(wiring._life.sampled_here, route.SampledThere)
        wiring._route.kinds = KIND_NAMES
        wiring._route.on_sampled = wiring._life.elsewhere
        wiring._route.on_copied = lambda: wiring._ui.update(to_sell_at=None)
    if wiring._over is not None:
        wiring._life.on_note = wiring._flight.on_note = wiring._mining.on_note = wiring._over.note
    wiring._sender.start()
    wiring._target.start()
    wiring._follower.start()
    Missed(_journal_folder, wiring._sender, wiring._sender.kept, FOLLOW_RECENT_SECONDS, _tell, _unread()).start()
    if wiring._tracker is not None:
        wiring._tracker.start()
    if wiring._route is not None:
        wiring._route.start()
    return PLUGIN_NAME


def plugin_stop() -> None:
    if wiring._follower is not None:
        wiring._follower.stop()
    if wiring._sender is not None:
        wiring._sender.stop()
    if wiring._target is not None:
        wiring._target.stop()
    if wiring._tracker is not None:
        wiring._tracker.stop()
    if wiring._route is not None:
        wiring._route.stop()


def plugin_app(parent: Any) -> Any:
    return window.plugin_app(parent)


def plugin_prefs(parent: Any, cmdr: str, is_beta: bool) -> Any:
    return settings_page.plugin_prefs(parent, cmdr, is_beta)


def prefs_changed(cmdr: str, is_beta: bool) -> None:
    settings_page.prefs_changed(cmdr, is_beta)


def capi_fleetcarrier(data: Any) -> Optional[str]:
    """EDMC has just fetched Frontier's data for your fleet carrier (only when
    "Enable Fleet Carrier CAPI Queries" is on in EDMC's settings; EDMC asks when
    Carrier Management is opened, goods are moved or EDMC starts, at most every
    15 minutes). Send the goods it lists, as the commander EDMC follows."""
    if wiring._sender is None:
        return None
    try:
        fid = _last_fid.get("fid")
        cmdr = _last_fid.get("cmdr")
        if "pts-companion" in str(getattr(data, "source_host", None) or ""):
            return None  # the game's beta, which is never sent
        asked_for = getattr(data, "request_cmdr", None)
        if asked_for and cmdr and asked_for != cmdr:
            return None  # not the commander the plugin has been hearing from
        event = fleet_carrier_event(data, _capi_time(data))
        if event is None or not fid:
            return None
        wiring._sender.add(fid, event, None)
        _tell("Your carrier's goods were read %s: %s kinds" % (time.strftime("%H:%M"), "{:,}".format(len(event["Cargo"]))))
    except Exception:  # noqa: BLE001 - EDMC must never see a plugin fail on this
        logger.exception("ED-Finder: could not read the carrier's goods")
    return None


def journal_entry(cmdr: str, is_beta: bool, system: Optional[str], station: Optional[str],
                  entry: dict, state: dict) -> Optional[str]:
    if wiring._watcher is None:
        return None
    fid = state.get("FID") if isinstance(state, dict) else None
    if fid:
        _last_fid["fid"] = fid
        _last_fid["cmdr"] = cmdr
        if wiring._target is not None:
            wiring._target.follow(fid)
        if wiring._life is not None:
            wiring._life.follow(fid)
        if wiring._mining is not None and not is_beta:
            wiring._mining.follow(fid, state)
    wiring._now_in(entry)
    if is_beta and fid and wiring._follower is not None:
        # The journals are read here by themselves (edfinder_follow.py), and know a beta by what the
        # file says. EDMC's own word for it is obeyed as well.
        wiring._follower.edmc_says_beta(fid)
    if wiring._flight is not None and not is_beta:
        try:
            wiring._flight.entry(entry, state, wiring._where.get("number"))
        except Exception:  # noqa: BLE001 - whatever it is, the line goes on to the rest of the plugin
            logger.exception("ED-Finder: could not read the route plotted in the game")
    if wiring._srv is not None and not is_beta:
        try:
            # EDMC's own count of the raw materials, for whether SRV Refuel can be made: not sent.
            wiring._srv.entry(entry, state.get("Raw") if isinstance(state, dict) else None)
        except Exception:  # noqa: BLE001 - whatever it is, the line goes on to the rest of the plugin
            logger.exception("ED-Finder: could not read the line for the SRV's warning")
    if wiring._tracker is not None:
        wiring._tracker.entry(entry, state, is_beta)
    if wiring._route is not None:
        wiring._route.entry(entry, state, is_beta)
    if wiring._watcher.entry(entry, is_beta):
        _show_site()
    if not is_beta:
        wiring._sell_here(entry)
        _arrived(entry)
        _at_the_map(entry)
    _say_not_sent(entry, is_beta)
    # Heard of while they were docking.
    _show_newer()
    return None


def dashboard_entry(cmdr: str, is_beta: bool, entry: dict) -> None:
    """Status.json, each time the game has written it anew. The SRV's warning reads it, the note of
    what they leave behind as the drive charges for a jump, and what is said of the ship's fuel; nothing
    of it is sent. It comes often: each of the three drops at once what says nothing new."""
    if wiring._life is not None and not is_beta:
        try:
            wiring._life.status(entry)
        except Exception:  # noqa: BLE001 - EDMC must never see a plugin fail on this
            logger.exception("ED-Finder: could not read whether the drive is charging")
    if wiring._flight is not None and not is_beta:
        try:
            wiring._flight.status(entry)
        except Exception:  # noqa: BLE001 - EDMC must never see a plugin fail on this
            logger.exception("ED-Finder: could not read the ship's fuel")
    if wiring._seat is not None:
        try:
            wiring._seat.status(entry)
        except Exception:  # noqa: BLE001 - EDMC must never see a plugin fail on this
            logger.exception("ED-Finder: could not read whether one of the game's panels is open")
    if wiring._srv is not None and not is_beta:
        try:
            wiring._srv.status(entry)
        except Exception:  # noqa: BLE001 - EDMC must never see a plugin fail on this
            logger.exception("ED-Finder: could not read the SRV's fuel")


def system_url(system_name: str) -> Optional[str]:
    """For the system's name in EDMC's window: with this EDMC lists "Open in ED-Finder" when it is
    right-clicked, and its settings can make that the plain click too."""
    return window.system_page(_settings()[1], system_name)


def cmdr_data(data: Any, is_beta: bool) -> Optional[str]:
    """EDMC has just fetched Frontier's data on the station you are docked at.
    The tracker window marks what its market sells; none of it is sent."""
    if wiring._tracker is not None:
        wiring._tracker.frontiers_list(data, is_beta)
    return None


if not WHOLE:
    # Only load.py was copied over an older version, say. EDMC calls the hooks it finds
    # here: then only these two, which say what to do.
    del plugin_stop, plugin_prefs, prefs_changed, capi_fleetcarrier, journal_entry, dashboard_entry, cmdr_data, system_url

    def plugin_start3(plugin_dir: str) -> str:
        return PLUGIN_NAME

    def plugin_app(parent: Any) -> Any:
        import tkinter as tk
        return tk.Label(parent, text=NOT_WHOLE, anchor=tk.W, justify=tk.LEFT, wraplength=420)
