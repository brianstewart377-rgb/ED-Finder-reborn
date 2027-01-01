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
                        ("_game_runs", None)):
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
    # Without a stop to go to, in the beta or with the box empty what they have copied is left alone.
    following[0] = None
    assert music("GalaxyMap", "NoTrack") == []
    following[0] = "Sol"
    assert music("GalaxyMap", "NoTrack", is_beta=True) == []
    clipboard.config.set(plugin.COPY_SETTING, "")
    assert music("GalaxyMap", "NoTrack") == []
    clipboard.config.set(plugin.COPY_SETTING, plugin.YES)
    monkeypatch.setattr(plugin.wiring, "_route", None)
    assert music("GalaxyMap", None) == []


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
