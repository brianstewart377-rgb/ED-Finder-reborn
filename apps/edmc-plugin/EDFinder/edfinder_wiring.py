"""What is running of the plugin, once EDMC has started it, and what all of it
uses: EDMC's settings, a connection to ED-Finder for each thread, and the way from
any thread to EDMC's window.

load.py starts it and passes on what EDMC says. edfinder_window.py and
edfinder_settings_page.py draw it. All three look here for what is running.

ED-Finder's own code. MIT licence: see LICENSE.
"""
from __future__ import annotations

import logging
import os
import queue
import time
from pathlib import Path
from typing import Any, Callable, Optional

from edfinder_bank import Banks
from edfinder_carriers import Carriers
from edfinder_choices import (
    KEY_SETTING, SITE_SETTING, CarrierChoice, CopyChoice, ExploreChoice, MapChoice, MinedChoice, PlaceChoice, SmallChoice, TargetChoice, Unread)
from edfinder_follow import Follower
from edfinder_journal import ARRIVED
from edfinder_life import Life
from edfinder_mining import Mining
from edfinder_missed import Taken
from edfinder_panels import GREEN, SPOTS_BESIDE, SPOTS_SHOWN, Note, Told, Way
from edfinder_sending import RETRY_AFTER_MAX_SECONDS, Sender, asked_to_wait, newer
from edfinder_target import ANSWER_WITHIN_SECONDS, NextTarget
from edfinder_this_pc import ThisPC
from edfinder_unsold import Buyer, Unsold
from edfinder_watcher import Watcher
from edfinder_way import Evenings, Seat

DEFAULT_SITE = "https://ed-finder.app"

plugin_name = os.path.basename(os.path.dirname(os.path.abspath(__file__)))
logger = logging.getLogger("EDMarketConnector.%s" % plugin_name)

_sender: Optional[Sender] = None
_watcher: Optional[Watcher] = None
_follower: Optional[Follower] = None
_target: Optional[NextTarget] = None
_life: Optional[Life] = None
_carriers: Optional[Carriers] = None
_banks: Optional[Banks] = None
_unsold: Optional[Unsold] = None
_this_pc: Optional[ThisPC] = None
# edfinder_flight.py's: the route plotted in the game. None until the plugin has started.
_flight: Any = None
# edfinder_way.py's: what they sampled this evening and whether they haul, and whether the second panel's place is free.
_evenings: Optional[Evenings] = None
_seat: Optional[Seat] = None
# edfinder_srv.py's: the warning before an SRV runs dry. None until the plugin has started.
_srv: Any = None
# edfinder_mining.py's: whether what they mined gives merits where they dock.
_mining: Optional[Mining] = None
_status: "queue.Queue[str]" = queue.Queue()
_ui: dict = {}
_session: Any = None
_target_session: Any = None
_tracker_session: Any = None
_route_session: Any = None
_tracker: Any = None
# over_game.py's lines about what to do here; None without that file or the tracker's.
_over: Any = None
# Whether the game is running, as load.py finds out.
_game_runs: Optional[Callable[[], bool]] = None
_route: Any = None
# The version of the plugin that ED-Finder gives out, when it is newer than this one.
_newer: Optional[str] = None
# The commander EDMC follows, by "fid" and "cmdr".
_last_fid: dict = {}
# The system that commander is in, by "name" and "number", from EDMC's own feed.
_where: dict = {}
# ED-Finder's addresses that gave no answer since it last did, and when it was last told that it is back.
_silent: "set[str]" = set()
_back_at = float("-inf")
# Until when it asked one of them to wait: before that no wait is cut short.
_asked_until = float("-inf")
# Not oftener than this: two addresses that fail while the others answer are not a site that was away.
BACK_EVERY_SECONDS = 120.0


def scaled(widget: Any, pixels: int) -> int:
    """So many pixels where letters have their usual size, and more where they are larger: with
    EDMC's "UI scale", or on a screen that Windows enlarges. Tk says how many pixels a point of
    a letter takes: 4 for 3 to start with."""
    try:
        return round(pixels * max(1.0, float(widget.tk.call("tk", "scaling")) * 0.75))
    except Exception:  # noqa: BLE001 - lines that go on below too soon are still lines
        return pixels


def _config():
    from config import config  # EDMC's own; only for this plugin's settings
    return config


def _settings() -> tuple[str, str]:
    config = _config()
    key = (config.get_str(KEY_SETTING) or "").strip()
    site = (config.get_str(SITE_SETTING) or "").strip() or DEFAULT_SITE
    return key, site


def _choice() -> PlaceChoice:
    return PlaceChoice(_config)


def _explore_choice() -> ExploreChoice:
    return ExploreChoice(_config)


def _carrier_choice() -> CarrierChoice:
    return CarrierChoice(_config)


def _taken() -> Taken:
    """The one that is running, which knows what was refused since EDMC was started."""
    kept = _sender.kept if _sender is not None else None
    return kept if kept is not None else Taken(_config)


def _unread() -> Unread:
    return Unread(_config)


def _target_choice() -> TargetChoice:
    return TargetChoice(_config)


def _copy_choice() -> CopyChoice:
    return CopyChoice(_config)


def _mined_choice() -> MinedChoice:
    return MinedChoice(_config)


def _small_choice() -> SmallChoice:
    return SmallChoice(_config)


def _map_choice() -> MapChoice:
    return MapChoice(_config)


def _ticked() -> "dict[str, bool]":
    """The boxes without which nothing of that kind is sent, by ED-Finder's word for each."""
    return {"exploration": _explore_choice().on(), "place": _choice().on(), "carrier": _carrier_choice().on()}


def _on_board() -> "tuple[str, tuple[Buyer, ...]]":
    """What the samples on board would pay, and where to sell them. Where deaths are not sent
    ED-Finder may count what was lost with one, and nothing is said."""
    if _unsold is None or _life is None or not _explore_choice().deaths():
        return "", ()
    fid = _life.shown_fid()
    return _unsold.words(fid), tuple(one.seen_from(_where) for one in _unsold.where(fid))


def _to_lose() -> str:
    """The same sum for the SRV's warning, which says it however small it is: there it is about to be lost."""
    if _unsold is None or _life is None or not _explore_choice().deaths():
        return ""
    return _unsold.words(_life.shown_fid(), any_amount=True)


def _perhaps_sold() -> str:
    """Beside that figure: why it may be too much."""
    if _unsold is None or _life is None or not _on_board()[0]:
        return ""
    return _unsold.perhaps_sold(_life.shown_fid())


def _over_here() -> "tuple[list[str], bool]":
    """What to do in this system in a few lines, for over_game.py, and whether there is
    anything to do. While they are docked only when a carrier jumps."""
    clock = _carriers.lines() if _carriers is not None else []
    mined = _mining.lines() if _mining is not None else []
    if mined:
        return [*mined, *clock], True
    if _watcher is None or _life is None or _watcher.in_dock:
        return clock, False
    lines = _life.lines_now(2)
    much = bool(lines)
    if _route is not None and _route.on_trip():
        said = _route.said()
        lines = [*(said.lines() if said is not None else []), *lines]
    else:
        lines = [*filter(None, [_came_for()]), *lines]
    to_map = " · ".join(one for one in _life.worth_mapping() if one)
    lines += [to_map] if to_map else []
    short = _target.in_short() if _target is not None else None
    if short is not None:
        _, name, jumps, _ = short
        lines.append("Next: %s · %s" % (name, jumps))
    fuel = _fuel_warning()
    if fuel is not None:
        lines.append(fuel.short())
    copied = _ui.get("copied_by_itself")
    if copied and any(copied in line for line in lines):
        lines.append("Copied: %s" % copied)
    return [*lines, *clock], much


def _over_panel() -> Told:
    """The same for a panel (edfinder_panels.py): with the samples taken, what is left to be
    paid, the carriers' clocks to the second, and what is on board unsold."""
    clocks = tuple(_carriers.clocks()) if _carriers is not None else ()
    mined = _mining.told() if _mining is not None else None
    if _watcher is None or _life is None or _watcher.in_dock:
        return Told(clocks=clocks, mined=mined)
    here, spots, more, nothing = _life.spots_now(SPOTS_SHOWN, SPOTS_BESIDE)
    stop = _route.said() if _route is not None and _route.on_trip() else None
    short = _target.in_short() if _target is not None else None
    after = short[1:3] if short is not None else None
    unsold, buyers = _on_board()
    buyers = _not_the_stop(buyers)
    copied, fuel = _ui.get("copied_by_itself"), _fuel_warning()
    if after is None and stop is not None and copied:
        after = (copied, "") if copied != stop.system else None
    return Told(here, tuple(spots), more, nothing, stop, after, bool(after and copied == after[0]), clocks, unsold,
                buyers[0] if buyers else None, _perhaps_sold(), "" if stop is not None else _came_for(),
                fuel.short() if fuel is not None else "", _life.worth_mapping(), mined)


def _over_way(told: Told, view: Any) -> Way:
    """For the second panel: where next, and what they carry. ``told``: what there is to say of the system, whose lines of
    that are said here; ``view``: the tracker's, None where it is not drawn over the game.

    A trip's stop or the next target leads. Of a list to buy at it is the stop, but not while they explore and there is
    a target. What the carriers hold for the builds is for who hauls; why they go to the target, what buys the
    samples and what they sampled this evening for who explores. ``Evenings.hauls`` says which of the two
    it is; stops to buy at that they are following say that they haul; and where nothing says it, a next system says that they explore."""
    fid = _life.shown_fid() if _life is not None else None
    did = _evenings.hauls(fid) if _evenings is not None else None
    hauls = (_route is not None and _route.shopping()) or (told.after is None and told.stop is None if did is None else did)
    stop = told.stop
    if stop is None and view is not None and (hauls or told.after is None):
        stop = view.stop
    way = Way(stop, told.after, told.copied, clocks=told.clocks, samples=_unsold.number(fid) if _unsold is not None else None,
              unsold=told.unsold, perhaps_sold=told.perhaps_sold)
    if hauls:
        return way._replace(stock=view.stock if view is not None and not view.other else None)
    docked = _watcher is not None and _watcher.in_dock
    return way._replace(why=_target.why_next(told.after[0]) if _target is not None and told.after is not None and told.stop is None else "",
                        buyer=told.buyer, evening=_evenings.said(fid) if _evenings is not None and not docked else None)


def _came_for() -> str:
    """Without a trip: what the next target they are in has for them, in the words of EDMC's window."""
    return _target.here_words() if _target is not None else ""


def _not_the_stop(buyers: "tuple[Buyer, ...]") -> "tuple[Buyer, ...]":
    """Where to sell; nowhere while the trip's next stop is to sell at one of them: its line
    says all of it already, and another place beside it would only confuse."""
    said = _route.said() if _route is not None and _route.on_trip() else None
    if said is not None and any(said.system == one.system and one.station.split(" (")[0].casefold() in said.buy.casefold() for one in buyers):
        return ()
    return buyers


def _srv_warning() -> Any:
    """What to say of the SRV's fuel and shields now, with what the samples on board would pay; None for nothing."""
    if _srv is None or (_game_runs is not None and not _game_runs()):
        # With the game gone there is no SRV to warn of, whatever was counted when it went.
        return None
    return _srv.warning(_to_lose)


def _fuel_warning() -> Any:
    """What to say of the ship's fuel on the route plotted in the game (edfinder_flight.py); None for nothing."""
    return _flight.fuel if _flight is not None and (_game_runs is None or _game_runs()) else None


def _new_notes() -> "list[Note]":
    return _carriers.notes() if _carriers is not None else []


def _now_in(entry: Any) -> None:
    if not isinstance(entry, dict) or entry.get("event") not in (*ARRIVED, "StartUp"):
        return
    name, number = entry.get("StarSystem"), entry.get("SystemAddress")
    if isinstance(name, str) and name and isinstance(number, int) and not isinstance(number, bool):
        _where.update(name=name, number=number)


def _sell_here(entry: Any) -> None:
    """A note over the game as they dock where what they carry unsold is bought."""
    if _over is None or _watcher is None or not _watcher.buys_samples or not isinstance(entry, dict) or entry.get("event") != "Docked":
        return
    worth, _ = _on_board()
    if worth:
        _over.note(Note("Sell your samples here: %s" % worth, "Vista Genomics is on board" if entry.get("StationType") == "FleetCarrier"
                        else "Vista Genomics is at this station", GREEN))


def _wants_unsold() -> bool:
    """Whether to ask ED-Finder what is on board and where to sell it: only where it is sent the
    samples, the sales and the deaths."""
    return _explore_choice().deaths()


def _next_when_done() -> "Optional[tuple[Any, str]]":
    """The system they are in and the name of the next, once nothing is left here: only
    when that is sure. While they shop: where to go with what was bought. And a stop that they
    have just sent from ED-Finder, wherever they are."""
    came = _route.just_came() if _route is not None else None
    if came is not None:
        return came
    shopping = (_route.copy_next() or _route.done_here()) if _route is not None else None
    if shopping is not None:
        return shopping
    system = _life.done_in() if _life is not None else None
    if system is None:
        return None
    if _route is not None and _route.on_trip():
        name = _route.trips_next()
        return (system, name) if name else None
    short = _target.in_short() if _target is not None else None
    if short is None or short[0] != system or short[3]:
        return None
    return system, short[1]


def _post(url: str, body: dict, key: str) -> Any:
    """The HTTP status; for a 200 whose body is a JSON object, ``(200, that
    object)``, the site's receipt, which says how many events it refused; for
    another status that came with a Retry-After header in seconds, ``(status,
    those seconds)``."""
    global _session
    if _session is None:
        import timeout_session  # EDMC's: requests with a time limit and EDMC's user agent
        _session = timeout_session.new_session()
    return _answer(_session, url, body, key)


def _ask(url: str, body: dict, key: str) -> Any:
    """The same, on a connection of its own: for the thread that asks for targets."""
    global _target_session
    if _target_session is None:
        import timeout_session
        _target_session = timeout_session.new_session()
    return _answer(_target_session, url, body, key, timeout=ANSWER_WITHIN_SECONDS)


def _ask_tracker(url: str, body: dict, key: str) -> Any:
    """The same again, for the thread of the tracker window."""
    global _tracker_session
    if _tracker_session is None:
        import timeout_session
        _tracker_session = timeout_session.new_session()
    return _answer(_tracker_session, url, body, key)


def _ask_route(url: str, body: dict, key: str) -> Any:
    """And again, for the thread of the stops sent from the Haul page."""
    global _route_session
    if _route_session is None:
        import timeout_session
        _route_session = timeout_session.new_session()
    answer = _answer(_route_session, url, body, key)
    _hear_newest(answer)
    if _target is not None and isinstance(answer, tuple) and isinstance(answer[1], dict):
        _target.hear_marked(answer[1].get("targets_marked"))
    return answer


def _hear_newest(answer: Any) -> None:
    """Which plugin ED-Finder gives out comes with its answer about the stops: the one
    that comes with the game shut too. Nothing is asked or sent for it. An older
    ED-Finder does not say it, and then nothing is known."""
    global _newer
    if isinstance(answer, tuple) and isinstance(answer[1], dict):
        found = newer(answer[1].get("newest_plugin"))
        if found != _newer:
            _newer = found
            _wake_window("<<EDFinderNewer>>")


def _heard(url: str, answered: bool) -> None:
    """ED-Finder answered, or it did not. Each part of the plugin waits longer after each failure,
    by itself; when it answers one of them after several had none, the others need not wait on:
    a new build takes two minutes, and stops sent from a page came up to eleven minutes later."""
    global _silent, _back_at
    if not answered:
        _silent.add(url)
        return
    if time.monotonic() < _asked_until:
        return
    silent, _silent = _silent, set()
    if len(silent) < 2 or time.monotonic() - _back_at < BACK_EVERY_SECONDS:
        return
    _back_at = time.monotonic()
    for part in (_sender, _target, _tracker, _route):
        if part is not None:
            part.site_is_back()


def _wants_time(seconds: int) -> None:
    global _asked_until
    _asked_until = max(_asked_until, time.monotonic() + min(seconds, RETRY_AFTER_MAX_SECONDS))


def _answer(session: Any, url: str, body: dict, key: str, **more: Any) -> Any:
    try:
        answer = session.post(url, json=body, headers={"Authorization": "Bearer %s" % key}, **more)
        status = int(answer.status_code)
    except Exception:
        _heard(url, False)
        raise
    if status != 200:
        asked = asked_to_wait(getattr(answer, "headers", {}).get("Retry-After"))
        if asked is None:
            _heard(url, status < 500)
        else:
            _wants_time(asked)
        return status if asked is None else (status, asked)
    _heard(url, True)
    try:
        receipt = answer.json()
    except Exception:  # noqa: BLE001 - not JSON: the status alone is what we know
        return status
    return (status, receipt) if isinstance(receipt, dict) else status


def _tell(text: str) -> None:
    """Report a status line from any thread; the window shows it on EDMC's main thread."""
    _status.put(text)
    _wake_window("<<EDFinderStatus>>")


def _target_changed() -> None:
    """From any thread: what is shown about the next target has changed, and with it what
    is new for the codex on the planets here."""
    _wake_window("<<EDFinderTarget>>")
    _wake_window("<<EDFinderPlanets>>")


def _mining_changed() -> None:
    """From any thread: what is said of what they mined has changed."""
    _wake_window("<<EDFinderMining>>")


def _life_changed() -> None:
    """From any thread: what is shown of the planets here has changed."""
    _wake_window("<<EDFinderPlanets>>")


def _wake_window(event: str) -> None:
    frame = _ui.get("frame")
    if frame is not None and not _config().shutting_down:
        try:
            frame.event_generate(event, when="tail")
        except Exception as failure:  # noqa: BLE001 - the window may be closing
            logger.debug("ED-Finder: could not update the window: %s", failure)


def _journal_folder() -> Optional[Path]:
    """The game's journal folder as EDMC knows it; None when EDMC does not."""
    config = _config()
    folder = config.get_str("journaldir") or config.default_journal_dir
    return Path(folder) if folder else None
