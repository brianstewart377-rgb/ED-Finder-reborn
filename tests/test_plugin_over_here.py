"""What to do in the system a member is in, drawn over the game, and the next system's name
on the clipboard by itself (the plugin's over_game.py, edfinder_wiring.py and _window.py).

What must hold: the clipboard is left alone until its box is ticked, and these lines are drawn
where the tracker's are, until the member says otherwise; once chosen it works by itself;
of these lines and the tracker's only one is ever there; the name is copied only when it is
sure that nothing is left, once, and never with the game shut. The overlay is the stand-in
of test_plugin_over_game.py: what a real one draws is not tested, nor is the game.
"""
from __future__ import annotations

import types

import pytest

from tests.test_edmc_plugin import HOME_ADDRESS, MY_FID, FakeConfig, plugin
from tests.test_plugin_life import HOME, found, honk, jumped, mapped, near, planet, sampled
from tests.test_plugin_over_game import game, overlay  # noqa: F401 - fixtures
from tests.test_plugin_tracker import hauler, site  # noqa: F401 - fixtures

over = plugin.over_game
THE_SYSTEM = [jumped(HOME_ADDRESS, name=HOME), honk(2), *planet("A 1", 1), *planet("A 2", 2, life=5), found(2)]


class Target:
    """edfinder_target.py's, as far as it is asked here."""
    # What the window's first line says of the target they are in; empty where it is none.
    came_for = ""

    def here_words(self):
        return self.came_for

    def __init__(self):
        self.now = (HOME_ADDRESS, "Achenar", "2 jumps", False)

    def in_short(self):
        return self.now

    def at_the_map(self):
        return self.now[1] if self.now is not None else None


class Trip:
    def __init__(self, after="Sol"):
        self.after = after

    def on_trip(self):
        return True

    def trips_next(self):
        return self.after

    def copy_next(self):
        return None

    def just_came(self):
        return None

    def done_here(self):
        return None

    def said(self):
        return types.SimpleNamespace(lines=lambda: ["At stop 1 of 2: Achenar", "Here: Stratum Tectonicas on A 2"])


@pytest.fixture
def here(monkeypatch):
    """A commander in a scanned system with a next target; ``here.say(...)`` is the game's lines."""
    life, target = plugin.Life(), Target()
    for name, value in (("_life", life), ("_target", target), ("_route", None), ("_watcher", plugin.Watcher()),
                        ("_game_runs", None), ("_where", {})):
        monkeypatch.setattr(plugin.wiring, name, value)
    monkeypatch.setattr(plugin, "_ui", {})

    def say(*lines):
        for line in lines:
            life.line(MY_FID, line)
    say(*THE_SYSTEM)
    return types.SimpleNamespace(life=life, target=target, say=say, ui=plugin._ui)


@pytest.fixture
def both(game, hauler, here):  # noqa: F811
    """The tracker's lines and these, both switched on."""
    lines = over.HereOverGame(game, plugin.wiring._over_here)
    lines.begun, lines.thread = True, types.SimpleNamespace(is_alive=lambda: True)
    lines.choose(True)

    def look(seconds=1.0):
        hauler.clock.now += seconds
        # Whichever of the two threads comes first.
        for one in (game, lines, game):
            one.one_round()
    look()
    return types.SimpleNamespace(tracker=game, lines=lines, look=look)


def whose(overlay) -> set:  # noqa: F811
    return {name.split("-")[1] for name in overlay.shown}


# -- over the game ----------------------------------------------------------------------------


def test_the_planet_to_go_to_and_the_next_system(both, overlay):  # noqa: F811
    rows = overlay.rows()
    assert rows[0].startswith("A 2 first: likely Stratum Tectonicas") and rows[-1] == "Next: Achenar · 2 jumps"
    assert any("not walked on · 812 ls" in row for row in rows) and any("104 M with the bonus" in row for row in rows) and any(row.startswith("A 1: likely") for row in rows)


def test_only_one_of_the_two_is_ever_there(both, overlay, here):  # noqa: F811
    assert whose(overlay) == {"here"}
    # Nothing is left to do: the tracker's are back, although the next system is still known.
    here.say(jumped())
    both.look()
    assert whose(overlay) == {"tracker"}
    here.say(*THE_SYSTEM)
    both.look()
    assert whose(overlay) == {"here"}
    # Docked, there is nothing to sample.
    plugin.wiring._watcher.entry({"event": "Docked"})
    both.look()
    assert whose(overlay) == {"tracker"}
    plugin.wiring._watcher.entry({"event": "Undocked"})
    both.lines.choose(False)
    both.tracker.one_round()
    assert "tracker" in whose(overlay)


def test_the_older_overlay_keeps_the_stop_too_while_they_shop(both, overlay, here, hauler, monkeypatch):  # noqa: F811
    monkeypatch.setattr(hauler.tracker, "route", types.SimpleNamespace(
        shopping=lambda: True, seen=lambda: 1, said=lambda: plugin.route.Said("Next stop 1 of 3: Dawes Hub", "Achenar")))
    both.look()
    assert whose(overlay) == {"tracker"} and "Next stop 1 of 3: Dawes Hub" in overlay.rows()


def test_with_the_trackers_switched_off_the_next_system_stays(both, overlay, here):  # noqa: F811
    both.tracker.choices.keep(over.ON_SETTING, "")
    both.tracker.clear()
    here.say(jumped())
    both.lines.one_round()
    assert overlay.rows() == ["Next: Achenar · 2 jumps"]
    here.target.now = None
    both.lines.one_round()
    assert overlay.rows() == []


def test_it_starts_clear_of_srvsurvey_and_goes_where_it_is_put(both, overlay):  # noqa: F811
    """SrvSurvey: the whole top, the left side, and the middle of the right side."""
    corner = {(x, y) for _, _, x, y in overlay.shown.values()}
    assert min(x for x, _ in corner) >= over.WIDE * 2 / 3 and min(y for _, y in corner) >= over.HIGH * 0.65
    for side in (over.LEFT, over.RIGHT):
        for down in range(-20, 20):
            left, top = over.HerePlace(side, 0, down).corner()
            assert 0 <= left <= over.WIDE - over.BLOCK_WIDE and 0 < top and top + over.HERE_ROWS * over.LINE_HIGH <= over.HIGH
    held, menu = [], []
    both.lines.places(types.SimpleNamespace(add_radiobutton=lambda **one: menu.append(one), add_command=lambda **one: menu.append(one)),
                      types.SimpleNamespace(StringVar=lambda _, value: value), held, lambda work: work)
    chosen = {one["label"]: one["command"] for one in menu}
    chosen["On the left"]()
    chosen["Up a bit"]()
    place = both.lines.place()
    assert (place.side, place.down) == (over.LEFT, -1)
    # The tracker's stays where it was.
    assert (both.tracker.place().side, both.tracker.place().down) == (over.LEFT, 0)
    assert both.tracker.choices.kept(over.MOVED_SETTING) == ""


def test_a_full_planet_stays_within_its_rows(both, overlay, here):  # noqa: F811
    here.say(mapped("Bacterium", "Stratum", "Frutexa", name="A 2", number=2), near("ApproachBody", 2))
    both.look()
    rows = overlay.rows()
    assert rows[0].startswith("A 2: 3 life signals") and rows[2].startswith("likely Stratum Tectonicas 95 M") and rows[-1].startswith("Next:")
    assert len(rows) <= over.HERE_ROWS and all(len(row) <= over.LETTERS for row in rows)


def test_it_follows_the_choice_for_the_trackers_until_it_has_one_of_its_own(game, hauler, here, overlay):  # noqa: F811
    lines = over.HereOverGame(game, plugin.wiring._over_here)
    lines.begun, lines.thread = True, types.SimpleNamespace(is_alive=lambda: True)
    assert game.on() and lines.on()
    game.choose(False)
    assert not lines.on() and not lines.has_the_screen()
    lines.choose(True)
    assert lines.on() and not game.on()
    game.choose(True)
    lines.choose(False)
    # No is an answer too.
    assert not lines.on() and hauler.config.get_str(over.HERE_SETTINGS[0]) == over.NO
    game.one_round()
    assert whose(overlay) == {"tracker"}


def test_with_neither_chosen_no_overlay_is_loaded(hauler, here, overlay):  # noqa: F811
    beside = over.OverGame(hauler.tracker, lambda: True, lambda: True, hauler.clock)
    lines = over.HereOverGame(beside, plugin.wiring._over_here)
    beside.begin()
    assert not lines.on() and lines.thread is None and beside.thread is None and overlay.made == 0


def test_ticked_once_it_is_there_the_next_time_edmc_starts(hauler, here, overlay):  # noqa: F811
    """Nothing to open or press: not the tracker's window either, and nothing is asked for it."""
    hauler.tracker.opened(False)
    hauler.config.set(over.HERE_SETTINGS[0], over.YES)
    asked = len(hauler.asked)
    beside = over.OverGame(hauler.tracker, lambda: True, lambda: False, hauler.clock)
    lines = over.HereOverGame(beside, plugin.wiring._over_here)
    beside.begin()
    try:
        assert lines.on() and lines.thread.is_alive() and beside.thread is None
    finally:
        beside.stop()
        lines.thread.join(5)
    assert not lines.thread.is_alive() and len(hauler.asked) == asked


def test_on_a_trip_its_stop_is_named_first(here, monkeypatch):
    monkeypatch.setattr(plugin.wiring, "_route", Trip())
    here.target.now = None
    lines, much = plugin.wiring._over_here()
    assert lines[:2] == ["At stop 1 of 2: Achenar", "Here: Stratum Tectonicas on A 2"] and much
    assert lines[2].startswith("A 2 first")


def test_without_a_trip_what_they_came_for_is_said_first_as_a_trips_stop_says_it(here, monkeypatch):
    assert not [line for line in plugin.wiring._over_here()[0] if line.startswith("Here")] and plugin.wiring._over_panel().came_for == ""
    here.target.came_for = "Here: Stratum Tectonicas on A 2"
    lines, much = plugin.wiring._over_here()
    assert lines[0] == "Here: Stratum Tectonicas on A 2" and lines[1].startswith("A 2 first") and lines[-1] == "Next: Achenar · 2 jumps" and much
    told = plugin.wiring._over_panel()
    assert (told.came_for, told.stop) == ("Here: Stratum Tectonicas on A 2", None)
    # It is the panel's first line, above the planets.
    drawn = [item.text for item in plugin.having("system_panel")[0].system_panel(told).items if hasattr(item, "text")]
    assert drawn[0] == "Here: Stratum Tectonicas on A 2" and "Next: Achenar" in drawn
    # On a trip the stop says it, once.
    monkeypatch.setattr(plugin.wiring, "_route", Trip())
    lines, _ = plugin.wiring._over_here()
    assert lines[:2] == ["At stop 1 of 2: Achenar", "Here: Stratum Tectonicas on A 2"] and lines.count("Here: Stratum Tectonicas on A 2") == 1
    told = plugin.wiring._over_panel()
    assert told.came_for == "" and told.stop is not None
    # And while they are docked nothing of the system is said.
    monkeypatch.setattr(plugin.wiring, "_route", None)
    plugin.wiring._watcher.in_dock = True
    assert plugin.wiring._over_here() == ([], False) and plugin.wiring._over_panel().came_for == ""


# -- the clipboard ----------------------------------------------------------------------------


class Frame:
    def __init__(self):
        self.copied = []

    def clipboard_clear(self):
        pass

    def clipboard_append(self, text):
        self.copied.append(text)


@pytest.fixture
def clipboard(here, monkeypatch):
    config = FakeConfig(**{plugin.COPY_SETTING: plugin.YES})
    monkeypatch.setattr(plugin, "_config", lambda: config)
    frame, told = Frame(), []
    here.ui["frame"] = frame
    monkeypatch.setattr(plugin, "_tell", told.append)
    here.config, here.copied, here.said = config, frame.copied, told
    return here


ALL_DONE = [sampled(number=number, kind=kind, species=species) for number, kinds in
            ((1, 3), (2, 5)) for kind, species in [("Stratum", "Stratum_07"), ("Frutexa", "Shrubs_05"),
                                                   ("Bacterium", "Bacterial_01")][:kinds]]


def test_the_next_name_is_copied_once_when_nothing_is_left(clipboard):
    plugin._copy_when_done()
    clipboard.say(*planet("A 2", 2, life=3), *ALL_DONE[:-1])
    plugin._copy_when_done()
    assert clipboard.copied == []
    clipboard.say(ALL_DONE[-1])
    plugin._copy_when_done()
    plugin._copy_when_done()
    assert clipboard.copied == ["Achenar"] and clipboard.said == ["Copied the next system: Achenar"]
    assert plugin.wiring._over_here()[0][-1] == "Copied: Achenar"
    # Skipped, and another is next: that one then.
    clipboard.target.now = (HOME_ADDRESS, "Sol", 1, False)
    plugin._copy_when_done()
    assert clipboard.copied == ["Achenar", "Sol"]


def test_to_and_fro_between_two_finished_systems_the_name_is_copied_once_for_each(clipboard, monkeypatch):
    """What they copied in between stays."""
    done, window = [(1, "Achenar")], plugin.having("_copied_there")[0]
    monkeypatch.setattr(plugin.wiring, "_next_when_done", lambda: done[0])
    for system in (1, 2, 1, 2, 1, 1):
        done[0] = (system, "Achenar")
        plugin._copy_when_done()
    assert clipboard.copied == ["Achenar", "Achenar"]
    # Another next target is news there, once.
    for system in (2, 1, 2):
        done[0] = (system, "Sol")
        plugin._copy_when_done()
    assert clipboard.copied[2:] == ["Sol", "Sol"]
    # The newest are kept, and no more of them than so many.
    for system in range(10, 10 + window.DONE_KEPT):
        done[0] = (system, "Achenar")
        plugin._copy_when_done()
    assert len(clipboard.ui["copied_there"]) == window.DONE_KEPT and 1 not in clipboard.ui["copied_there"]
    # While they shop the same name is wanted at every round: it is another each time, and each is copied.
    before = len(clipboard.copied)
    for stop in ((("r", 0, 1, 7), "Sol"), (("r", 0, 1, 8), "Achenar"), (("r", 0, 1, 7), "Sol")):
        done[0] = stop
        plugin._copy_when_done()
    assert clipboard.copied[before:] == ["Sol", "Achenar", "Sol"]


def test_a_stop_sent_from_a_page_is_copied_at_once_wherever_they_are(clipboard, monkeypatch):
    came = [(("r1", "came", 5), "Sol")]
    trip = Trip()
    trip.just_came = lambda: came.pop() if came else None
    monkeypatch.setattr(plugin.wiring, "_route", trip)
    plugin._copy_when_done()
    plugin._copy_when_done()
    assert clipboard.copied == ["Sol"] and clipboard.said == ["Copied the next system: Sol"]
    # With the box empty it is let go, not kept for when it is ticked.
    came.append((("r2", "came", 6), "Achenar"))
    clipboard.config.set(plugin.COPY_SETTING, "")
    plugin._copy_when_done()
    clipboard.config.set(plugin.COPY_SETTING, plugin.YES)
    plugin._copy_when_done()
    assert clipboard.copied == ["Sol"]


def test_at_a_trips_stop_where_all_is_sampled_the_next_name_is_copied_once(clipboard, monkeypatch):
    trip, done = Trip(), [(("r1", "done", 0), "Sol")]
    trip.done_here = lambda: done[0]
    monkeypatch.setattr(plugin.wiring, "_route", trip)
    # Other bodies of the system are still to be scanned: the stop is done all the same.
    for _ in range(3):
        plugin._copy_when_done()
    assert clipboard.copied == ["Sol"]


def test_with_a_stop_left_its_name_is_copied_each_time_the_galaxy_map_opens(clipboard, monkeypatch):
    trip, following = Trip(), ["Sol"]
    trip.at_the_map, trip.entry = lambda: following[0], lambda *line: None
    monkeypatch.setattr(plugin.wiring, "_route", trip)

    def music(*tracks, is_beta=False):
        """MADE UP from the game's field names: it writes a line with each change of its music."""
        before = len(clipboard.copied)
        for track in tracks:
            plugin.journal_entry("Test Commander One", is_beta, "Achenar", None, {"event": "Music", "MusicTrack": track}, {})
        return clipboard.copied[before:]
    assert music("Exploration", "SystemMap") == []
    # Once for each opening: what is copied inside the map stays, also after a look at a system from there.
    assert music("GalaxyMap", "SystemMap", "GalaxyMap") == ["Sol"]
    assert clipboard.said == ["Copied the next system: Sol"]
    assert music("Supercruise", "GalaxyMap") == ["Sol"] and music("NoTrack") == []
    # Without a stop to go to and without a next target, in the beta or with the box empty what they have copied is left alone.
    clipboard.target.now = None
    following[0] = None
    assert music("GalaxyMap", "NoTrack") == []
    following[0] = "Sol"
    assert music("GalaxyMap", "NoTrack", is_beta=True) == []
    clipboard.config.set(plugin.COPY_SETTING, "")
    assert music("GalaxyMap", "NoTrack") == []
    clipboard.config.set(plugin.COPY_SETTING, plugin.YES)
    monkeypatch.setattr(plugin.wiring, "_target", None)
    monkeypatch.setattr(plugin.wiring, "_route", None)
    assert music("GalaxyMap", None) == []


def music(clipboard, *tracks, is_beta=False) -> "list[str]":
    """MADE UP from the game's field names: it writes a line with each change of its music. What was copied with them."""
    before = len(clipboard.copied)
    for track in tracks:
        plugin.journal_entry("Test Commander One", is_beta, HOME, None, {"event": "Music", "MusicTrack": track}, {})
    return clipboard.copied[before:]


def test_without_a_trip_the_next_targets_name_is_copied_each_time_the_galaxy_map_opens(clipboard, monkeypatch):
    # Two planets with life are left here, so nothing is "surely done": the map copies it all the same, as for a trip.
    plugin._copy_when_done()
    assert clipboard.copied == [] and music(clipboard, "Exploration", "SystemMap") == []
    assert music(clipboard, "GalaxyMap", "SystemMap", "GalaxyMap") == ["Achenar"]
    assert clipboard.said == ["Copied the next system: Achenar"]
    # The panel over the game says that it is copied.
    told = plugin.wiring._over_panel()
    assert told.after == ("Achenar", "2 jumps") and told.copied is True
    # Once for each opening, and the target of that moment.
    clipboard.target.now = (HOME_ADDRESS, "Sol", "1 jump", True)
    assert music(clipboard, "Supercruise", "GalaxyMap") == ["Sol"]
    # No next target, the beta, the box empty: what they have copied is left alone.
    clipboard.target.now = None
    assert music(clipboard, "NoTrack", "GalaxyMap") == []
    clipboard.target.now = (HOME_ADDRESS, "Sol", "1 jump", False)
    assert music(clipboard, "NoTrack", "GalaxyMap", is_beta=True) == []
    clipboard.config.set(plugin.COPY_SETTING, "")
    assert music(clipboard, "NoTrack", "GalaxyMap") == []
    clipboard.config.set(plugin.COPY_SETTING, plugin.YES)
    assert music(clipboard, "NoTrack", "GalaxyMap") == ["Sol"]


def test_a_lists_stop_goes_before_the_next_target_and_the_system_they_are_in_is_never_copied(clipboard, monkeypatch):
    trip, following = Trip(), ["Sol"]
    trip.at_the_map, trip.entry = lambda: following[0], lambda *line: None
    monkeypatch.setattr(plugin.wiring, "_route", trip)
    assert music(clipboard, "GalaxyMap", "NoTrack") == ["Sol"]
    # The game has said where they are: that name is not put on the clipboard, whoever gives it.
    plugin.journal_entry("Test Commander One", False, "Sol", None, jumped(10477373803, name="Sol"), {})
    assert music(clipboard, "GalaxyMap", "NoTrack") == []
    following[0] = None
    assert music(clipboard, "GalaxyMap", "NoTrack") == ["Achenar"]
    plugin.journal_entry("Test Commander One", False, "Achenar", None, jumped(3932277478106, name="Achenar"), {})
    assert music(clipboard, "GalaxyMap", "NoTrack") == []


@pytest.fixture
def selling(clipboard, monkeypatch):
    """EDMC's window says "Sell at ..., Sol" with its key. ``selling.press()`` presses it."""
    window = plugin.having("_copy_buyer")[0]
    clipboard.ui.update(unsold_systems=("Sol",), unsold_copy={})
    clipboard.window, clipboard.press = window, lambda: window._copy_buyer(0, "unsold_copy")
    plugin.journal_entry("Test Commander One", False, HOME, None, jumped(HOME_ADDRESS), {})
    return clipboard


def jump(clipboard, name, system):
    """The game's line of an arrival, as EDMC hands it over and as the plugin reads it in the journal."""
    plugin.journal_entry("Test Commander One", False, name, None, jumped(system, name=name), {})


def test_the_place_to_sell_at_that_they_copied_stays_until_they_have_jumped(selling, monkeypatch):
    selling.press()
    assert music(selling, "GalaxyMap", "NoTrack", "GalaxyMap", "NoTrack") == [] and selling.copied == ["Sol"]
    # Nor does a trip's stop take its place, nor the next name once nothing is left here.
    trip = Trip()
    trip.at_the_map, trip.entry = lambda: "Achenar", lambda *line: None
    monkeypatch.setattr(plugin.wiring, "_route", trip)
    assert music(selling, "GalaxyMap", "NoTrack") == []
    monkeypatch.setattr(plugin.wiring, "_route", None)
    selling.say(*planet("A 2", 2, life=3), *ALL_DONE)
    plugin._copy_when_done()
    assert selling.copied == ["Sol"]
    # Coming into the game is no jump. After one it has done its work.
    plugin.journal_entry("Test Commander One", False, HOME, None, jumped(HOME_ADDRESS, event="Location", name=HOME), {})
    assert music(selling, "GalaxyMap", "NoTrack") == []
    jump(selling, "Barnard's Star", 78)
    assert music(selling, "GalaxyMap", "NoTrack") == ["Achenar"]


@pytest.mark.parametrize("instead", ["the target's key", "a stop's key", "stops they have sent", "sold"])
def test_another_key_new_stops_or_a_sale_end_that(selling, monkeypatch, instead):
    selling.press()
    if instead == "the target's key":
        selling.ui.update(target_name="Achenar", target_copy={})
        selling.window._copy_target()
    elif instead == "a stop's key":
        button = type("Button", (dict,), {"__init__": lambda self, *_, **options: None, "grid": lambda self, **_: None,
                                          "grid_remove": lambda self: None})
        its = types.SimpleNamespace(on_copied=lambda: plugin.wiring._ui.update(to_sell_at=None), next=None, back=None)
        keys = plugin.route.Keys(its, types.SimpleNamespace(Button=button), selling.ui["frame"])
        keys.show(plugin.route.Said("Next stop", system="Achenar"))
        keys._copy()
    elif instead == "stops they have sent":
        trip, came = Trip(), [(("r1", "came", 5), "Achenar")]
        trip.just_came, trip.at_the_map, trip.entry = (lambda: came.pop() if came else None), (lambda: None), (lambda *line: None)
        monkeypatch.setattr(plugin.wiring, "_route", trip)
        plugin._copy_when_done()
    else:
        monkeypatch.setattr(plugin.wiring, "_on_board", lambda: ("", ()))
        monkeypatch.setattr(selling.window, "_show_or_hide", lambda *_: None)
        selling.ui["unsold"] = object()
        selling.window._show_unsold()
    before = len(selling.copied)
    assert selling.copied[1:] == ([] if instead == "sold" else ["Achenar"])
    assert music(selling, "GalaxyMap", "NoTrack") == ["Achenar"] and len(selling.copied) == before + 1


def test_what_is_on_the_clipboard_no_longer_is_not_said_to_be_copied(selling, monkeypatch):
    """Beside the next target, in the panel over the game and in the older overlay's lines."""
    number, window = [None], selling.window
    monkeypatch.setattr(window, "_not_by_edmc", lambda: number[0])

    def said():
        return plugin.wiring._over_panel().copied, "Copied: Achenar" in plugin.wiring._over_here()[0]
    assert music(selling, "GalaxyMap", "SystemMap", "GalaxyMap", "NoTrack") == ["Achenar"] and said() == (True, True)
    # Another program has written it since.
    number[0] = 9
    assert music(selling, "GalaxyMap", "NoTrack") == [] and said() == (False, False)
    number[0] = None
    assert music(selling, "GalaxyMap", "NoTrack") == ["Achenar"] and said() == (True, True)
    # The place to sell at: as its key is pressed, and when the map opens after that.
    selling.press()
    assert said() == (False, False)
    selling.ui["copied_by_itself"] = "Achenar"
    assert music(selling, "GalaxyMap", "NoTrack") == [] and said() == (False, False)


def test_what_another_program_copied_since_they_arrived_stays_and_older_things_do_not(clipboard, monkeypatch):
    """Windows says that somebody else wrote it, and the number of that change; what it is nobody reads."""
    number, window = [7], plugin.having("_not_by_edmc")[0]
    monkeypatch.setattr(window, "_not_by_edmc", lambda: number[0])

    def copied():
        return plugin.wiring._over_panel().copied
    # EDMC has just been started and has seen no jump: it may be the name they want.
    assert music(clipboard, "GalaxyMap", "NoTrack") == [] and not copied()
    # Copied before the last jump: it has done its work.
    jump(clipboard, "Barnard's Star", 78)
    assert music(clipboard, "GalaxyMap", "NoTrack") == ["Achenar"] and copied()
    # After it: kept, at every opening here, and nobody says that the target was copied.
    number[0] = 9
    assert music(clipboard, "GalaxyMap", "NoTrack", "GalaxyMap", "NoTrack") == [] and not copied()
    jump(clipboard, "Sol", 10477373803)
    assert music(clipboard, "GalaxyMap", "NoTrack") == ["Achenar"]
    # A screenshot between two jumps goes the same way, with the map not opened in between.
    number[0] = 12
    jump(clipboard, "Barnard's Star", 78)
    assert music(clipboard, "GalaxyMap", "NoTrack") == ["Achenar"]
    # A list that they sent goes on, as its words say.
    number[0] = 13
    trip = Trip()
    trip.at_the_map, trip.entry = lambda: "Sol", lambda *line: None
    monkeypatch.setattr(plugin.wiring, "_route", trip)
    assert music(clipboard, "GalaxyMap", "NoTrack") == ["Sol"]
    monkeypatch.setattr(plugin.wiring, "_route", None)
    # EDMC's own again.
    number[0] = None
    assert music(clipboard, "GalaxyMap", "NoTrack") == ["Achenar"]


@pytest.mark.parametrize(("owner", "process", "number", "said"), [
    (5, "ours", 12, None), (5, "theirs", 12, 12), (None, None, 12, 12), (5, "theirs", 0, None), ("fails", None, 12, None)])
def test_windows_is_asked_whose_the_clipboard_is_and_never_what_is_on_it(monkeypatch, owner, process, number, said):
    """MADE UP in the shape of Windows' own calls: none of this was run on Windows."""
    import ctypes
    import os
    asked = []

    class Call:
        def __init__(self, name, work):
            self.name, self.work = name, work

        def __call__(self, *given):
            asked.append(self.name)
            return self.work(*given)

    def whose(_, into):
        into._obj.value = os.getpid() if process == "ours" else os.getpid() + 1

    def holder():
        if owner == "fails":
            raise OSError("no")
        return owner
    user = types.SimpleNamespace(GetClipboardOwner=Call("owner", holder), GetWindowThreadProcessId=Call("process", whose),
                                 GetClipboardSequenceNumber=Call("number", lambda: number))
    window = plugin.having("_not_by_edmc")[0]
    monkeypatch.setattr(ctypes, "WinDLL", lambda name: user, raising=False)
    monkeypatch.setattr(window.sys, "platform", "win32")
    assert window._not_by_edmc() == said and set(asked) <= {"owner", "process", "number"}
    monkeypatch.setattr(window.sys, "platform", "linux")
    asked.clear()
    assert window._not_by_edmc() is None and asked == []


def test_a_system_without_life_is_done_once_its_last_body_is_scanned(clipboard):
    empty = [jumped(77, name="Next System"), *({**one, "SystemAddress": 77, "SystemName": "Next System"} for one in (honk(1),))]
    clipboard.target.now = (77, "Achenar", 2, False)
    clipboard.say(*empty)
    plugin._copy_when_done()
    assert clipboard.copied == []
    clipboard.say(*({**one, "SystemAddress": 77} for one in planet("1", 3, life=None)), {**found(1), "SystemAddress": 77})
    plugin._copy_when_done()
    assert clipboard.copied == ["Achenar"]


@pytest.mark.parametrize("why", ["box", "game", "target here", "elsewhere", "no target", "not all scanned"])
def test_nothing_is_copied_where_it_is_not_sure(clipboard, monkeypatch, why):
    lines = [*planet("A 2", 2, life=3), *ALL_DONE]
    if why == "box":
        clipboard.config.set(plugin.COPY_SETTING, "")
    elif why == "game":
        monkeypatch.setattr(plugin.wiring, "_game_runs", lambda: False)
    elif why == "target here":
        clipboard.target.now = (HOME_ADDRESS, "Achenar", 2, True)
    elif why == "elsewhere":
        clipboard.target.now = (5, "Achenar", 2, False)
    elif why == "no target":
        clipboard.target.now = None
    else:
        lines = [jumped(HOME_ADDRESS, name=HOME), honk(9), *lines, found(9)]
    clipboard.say(*lines)
    plugin._copy_when_done()
    assert clipboard.copied == []


def test_on_a_trip_it_is_the_trips_next_stop(clipboard, monkeypatch):
    clipboard.say(*planet("A 2", 2, life=3), *ALL_DONE)
    monkeypatch.setattr(plugin.wiring, "_route", Trip(after=None))
    plugin._copy_when_done()
    assert clipboard.copied == []
    monkeypatch.setattr(plugin.wiring, "_route", Trip())
    plugin._copy_when_done()
    assert clipboard.copied == ["Sol"]


def test_the_words_beside_the_boxes_and_the_guide_say_the_same():
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    assert "While you shop for a build" in plugin.COPY_NEXT_MEANS and "While you shop for a build" in guide
    for said in (plugin.COPY_NEXT, plugin.DRAW_HERE, "Where on the screen", "EDMCModernOverlay"):
        assert said in guide, said
