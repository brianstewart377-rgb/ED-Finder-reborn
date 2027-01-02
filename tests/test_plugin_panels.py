"""The panels drawn over the game by EDMCModernOverlay (the plugin's edfinder_panels.py,
over_game.py, edfinder_life.py, edfinder_carriers.py and edfinder_unsold.py).

What must hold: nothing runs out of its panel; what is drawn later is on top, also after a
change; the right edge is kept by the width given as an offset; only one of the two panels is
there; the samples taken are counted as the game's tool does; a note comes once, for news only;
and what is unsold is said from 100 million on, and never from before a sale or a death.

The overlay is a stand-in that takes the calls EDMCModernOverlay publishes. How the real one
draws them was looked at by hand, with its version 0.9.2; the game was not there.
"""
from __future__ import annotations

import re
import types

import pytest

from tests.test_edmc_plugin import HOME_ADDRESS, MY_FID, plugin
from tests import test_plugin_life as lines
from tests.test_plugin_life import HOME, found, honk, jumped, planet
from tests.test_plugin_over_game import Overlay
from tests.test_plugin_tracker import Clock, hauler, site  # noqa: F401 - fixtures

over, panels = plugin.over_game, plugin.having("Panel")[0]
AT = "2026-12-26T12:16:45Z"
NOW = plugin.having("seconds_of")[0].seconds_of(AT)
THE_SYSTEM = [jumped(HOME_ADDRESS, name=HOME), honk(2), *planet("A 1", 1), *planet("A 2", 2, life=5), found(2)]


def mapped(number, *kinds):
    return lines.mapped(*kinds, name="A %d" % number, number=number)


def sampled(number, kind, scan):
    code, name = {"Stratum": ("Stratum_07", "Stratum Tectonicas"), "Bacterium": ("Bacterial_06", "Bacterium Alcyoneum")}[kind]
    return {**lines.sampled(kind, code, scan, number), "Species_Localised": name}


def near(number):
    return lines.near("ApproachBody", number)


class Kept(dict):
    def kept(self, name):
        return self.get(name, "")

    def keep(self, name, value):
        self[name] = value


@pytest.fixture
def modern(monkeypatch, tmp_path):
    return Overlay(monkeypatch, folder=tmp_path)


@pytest.fixture
def flying(modern, monkeypatch):
    """Both panels on, a scanned system, no build. ``flying.look()`` is a round of each."""
    clock, now = Clock(100.0), [NOW]
    view = plugin.tracker.View()
    tracker = types.SimpleNamespace(choices=Kept(), view=lambda: view, seen=lambda: 0, wanted=lambda: None)
    wiring = plugin.wiring
    life = plugin.Life(now=lambda: now[0])
    carriers = plugin.Carriers(now=lambda: now[0])
    unsold = plugin.Unsold()
    for name, value in (("_life", life), ("_carriers", carriers), ("_unsold", unsold), ("_route", None), ("_target", None),
                        ("_watcher", plugin.Watcher()), ("_explore_choice", lambda: types.SimpleNamespace(on=lambda: True, deaths=lambda: True))):
        monkeypatch.setattr(wiring, name, value)
    monkeypatch.setattr(wiring, "_ui", {})
    build = over.OverGame(tracker, lambda: True, lambda: True, clock)
    here = over.HereOverGame(build, wiring._over_here, wiring._over_panel, wiring._new_notes)
    life.on_note, life.on_board = here.note, unsold.happened
    monkeypatch.setattr(wiring, "_over", here)
    for one in (build, here):
        one.begun, one.thread = True, types.SimpleNamespace(is_alive=lambda: True)
    tracker.choices.update({over.ON_SETTING: over.YES, over.HERE_SETTINGS[0]: over.YES})

    def look(seconds=1.0):
        clock.now += seconds
        now[0] += seconds
        for one in (build, here, build):
            one.one_round()
        assert not build.failures and not here.failures

    def say(*said, at=AT):
        for line in said:
            life.line(MY_FID, {**line, "timestamp": at})
    say(*THE_SYSTEM)

    def anew(*said):
        """Another made-up system with the same number: they jump away, what the plugin keeps of the systems
        they were in is put away (tests/test_plugin_back.py is about that), and then these lines."""
        say(jumped())
        for planets in life.each.values():
            planets.seen.clear()
        say(*said)
    return types.SimpleNamespace(anew=anew, look=look, say=say, build=build, here=here, view=view, life=life, carriers=carriers,
                                 unsold=unsold, now=now, clock=clock, choices=tracker.choices, screen=modern)


def words(screen, prefix="edfinder-here-") -> "list[str]":
    return [text for name, (text, *_) in screen.shown.items() if name.startswith(prefix)]


def row(name, left, ship=0, carrier=0, here=False):
    return plugin.tracker.Row(types.SimpleNamespace(name=name, left=left, carrier=carrier), ship, here)


def a_build(view, **more):
    view.title, view.progress, view.summary, view.has_carrier = "Womack Landing", 0.24, "10,201 t still to deliver · 14 trips", True
    view.rows = [row("Steel", 4302, 340, 1200, True), row("Titanium", 4150), row("CMM Composite", 4368)]
    view.load, view.load_head, view.loads, view.mark = "Buy here: Steel 784 t", "Buy here", [("Steel", 784)], "sold here"
    for name, value in more.items():
        setattr(view, name, value)


# -- how it is drawn --------------------------------------------------------------------------


def test_nothing_runs_out_of_its_panel():
    long = "An Extraordinarily Long Name For One Orbital Outpost WWWWWW"
    kinds = tuple(panels.Sampled(long, n % 4, "up to 95.5 M", n == 3, n in (0, 1)) for n in range(9))
    spot = panels.Spot(long, False, 9, "387,885 ls", "12.31 g", True, "codex: new species", kinds, "123 to 1000 M, or 617 to 5000 M with the bonus", 0,
                       "likely %s and 8 more kinds" % long, "617 to 5000 M with the bonus")
    stop = types.SimpleNamespace(title=long * 3, whose=long, where=long, buy=long * 5, gone=long * 2)
    clocks = (panels.Clock(long, "1:16:12", 7.0), panels.Clock(long, "", -1.0))
    view = plugin.tracker.View()
    a_build(view, title=long, planned=long * 2, loads=[(long, 100000)] * 6, rows=[row(long, 123456, 1234, 25000)] * 9)
    told = panels.Told(spot, (spot,) * 6, "12 more planets with life", long, stop, (long, "about 123 jumps"), True, clocks, "12345 M", None,
                       'Some may be sold: what you did on "%s" was not sent' % ("W" * 30))
    unmapped = spot._replace(kinds=())
    for panel in (panels.system_panel(told), panels.system_panel(told._replace(here=unmapped, spots=(unmapped,) * 6)), panels.build_panel(view, clocks, "312 M"), panels.note_panel(panels.Note(long, long)),
                  panels.system_panel(told._replace(here=None, stop=None))):
        drawn = panel.drawn("x-", 0, 0)
        high = drawn["x-b00"].high
        for one in drawn.values():
            if isinstance(one, panels.Words):
                assert one.x >= 0 and one.x + panels.wide(one.text, one.size) <= panel.width, one
                assert one.y >= 0 and one.y + panels.PIXELS[one.size] <= high, one
            else:
                assert one.x >= 0 and one.x + one.wide <= panel.width and one.y + one.high <= high, one


def test_the_ground_lets_half_of_the_game_through_unless_they_typed_how_solid_it_is(flying):
    """It hid the game's own keys at the right of the system map. The overlays take "#AARRGGBB"."""
    assert [panels.ground(solid) for solid in (0, 20, 50, 85, 100, 140, -3)] == [
        "#000b0e13", "#330b0e13", "#800b0e13", "#d90b0e13", "#ff0b0e13", "#ff0b0e13", "#000b0e13"]

    def grounds():
        flying.look()
        return {fill for key, (_, fill, *_) in flying.screen.boxes.items() if key.endswith("b00")}
    assert flying.here.solid() == 50 and grounds() == {"#800b0e13"}
    # Their own figure, for every panel of ours; one that cannot be used is not kept.
    for typed, kept, fill in (("20", "20", "#330b0e13"), (" 100 ", "100", "#ff0b0e13"), ("0", "0", "#000b0e13"),
                              ("101", "", "#800b0e13"), ("half", "", "#800b0e13"), ("", "", "#800b0e13")):
        flying.here.choose_solid(typed)
        assert (flying.choices.kept(over.SOLID_SETTING), grounds()) == (kept, {fill}), typed
    flying.here.choose_solid("30")
    assert flying.build.solid() == 30 and (flying.here.solid_words, flying.here.solid_usual) == ("Panel background: {} % (0 see-through, 100 solid)", "50")
    # The words and the other boxes are as they were: only the ground lets the game through.
    drawn = panels.system_panel(panels.EXAMPLE).drawn("x-", 0, 0, 30)
    assert drawn["x-b00"].fill == "#4c0b0e13" and drawn["x-b01"].fill == panels.ORANGE
    # Behind each run of words it is darker, and no further: over a bright planet they are read on that.
    said = [one for one in drawn.values() if isinstance(one, panels.Words)]
    strips = [one for one in drawn.values() if isinstance(one, panels.Box) and one.fill == "#cc0b0e13"]
    assert len(strips) == len(said) > 10 and list(drawn).index("x-b%02d" % (1 + len(strips))) < min(list(drawn).index(name) for name in drawn if "w" in name[2:])
    for one in said:
        assert any(strip.x <= one.x and strip.x + strip.wide >= min(360 - 3, one.x + panels.wide(one.text, one.size, panels._USUAL))
                   and strip.y <= one.y and strip.y + strip.high >= one.y + panels.PIXELS[one.size] for strip in strips), one
    covered = sum(strip.wide * strip.high for strip in strips) / (drawn["x-b00"].wide * drawn["x-b00"].high)
    assert covered < 0.5
    # From 80 on the whole ground is that dark, and there are none.
    assert not [one for one in panels.system_panel(panels.EXAMPLE).drawn("x-", 0, 0, 85).values() if isinstance(one, panels.Box) and one.fill == "#cc0b0e13"]
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    assert "**Panel background** below the box changes that" in guide and "50 stands there to begin with" in guide


def test_the_example_shows_every_part_and_fits_under_its_lowest_place():
    drawn = panels.system_panel(panels.EXAMPLE).drawn("x-", 0, 0)
    assert {"C 2", "Not walked on", "23 to 31 M, or 111 to 155 M with the bonus", "each with the bonus", "Codex: new species", "Stratum Tectonicas", "95 M", "Fungoida Setisis",
            "small · 8.4 M", "Then D 4", "Next: Achenar",
            "3 jumps, copied", "6:12", "312 M"} <= {one.text for one in drawn.values() if isinstance(one, panels.Words)}
    lowest = over.PanelPlace(over.RIGHT, 0, 99).corner()[1]
    assert lowest * 1080 / over.HIGH + drawn["x-b00"].high <= 1080


def test_no_panel_without_anything_to_say():
    assert panels.system_panel(panels.Told()).drawn("x-", 0, 0) == {}
    assert panels.build_panel(plugin.tracker.View()).drawn("x-", 0, 0) == {}


def test_the_right_edge_is_kept_by_the_width_as_an_offset(flying):
    flying.look()
    group = {told["id_prefix_group"]: told for told in flying.screen.groups}
    assert group["Here"]["id_prefix_group_anchor"] == "ne" and group["Here"]["id_prefix_offset_x"] == panels.WIDTH
    # A ground of ours: what 0.18.0 asked for behind its lines is taken back.
    assert group["Here"]["background_color"] == panels.NOTHING and group["Note"]["id_prefix_group_anchor"] == "top"
    left = flying.screen.boxes["edfinder-here-b00"][2]
    assert left + panels.WIDTH == over.WIDE - over.EDGE
    flying.here.move_to(over.PanelPlace(over.LEFT))
    flying.look()
    assert flying.screen.groups[-3]["id_prefix_group_anchor"] == "nw" and flying.screen.groups[-3]["id_prefix_offset_x"] == 0
    assert flying.screen.boxes["edfinder-here-b00"][2] == over.EDGE
    # One place for both: the build's is there too.
    a_build(flying.view)
    flying.say(jumped())
    flying.look()
    assert flying.screen.boxes["edfinder-tracker-b00"][2] == over.EDGE


def test_after_a_change_every_part_is_drawn_again_in_its_order(flying):
    flying.look()
    flying.screen.calls.clear()
    flying.look()
    assert flying.screen.calls == []
    flying.say(mapped(2, "Stratum", "Bacterium"))
    flying.look()
    # Each was taken away, and then all came, the ground first.
    come = flying.screen.calls[-len(flying.here.drawn):]
    assert come == list(flying.here.drawn) and come[0].endswith("b00")
    assert set(flying.screen.shown) | set(flying.screen.boxes) == set(flying.here.drawn)


def test_an_overlay_without_groups_still_gets_the_panel(flying, monkeypatch):
    import sys
    sys.modules["overlay_plugin.overlay_api"].define_plugin_group = lambda: None
    flying.look()
    assert "A 2" in words(flying.screen)


# -- what it says of the system ---------------------------------------------------------------


def test_the_planets_and_then_the_one_they_are_at(flying):
    flying.look()
    said = words(flying.screen)
    # There is no room for both sums in a list: the one with the bonus says that it is that.
    assert said[:4] == ["Planets with life", "A 2", "104 M with the bonus", "Not walked on"]
    assert "Likely Stratum Tectonicas and 4 more kinds" in said and "5 life signals" not in said
    flying.say(near(2))
    flying.look()
    said = words(flying.screen)
    assert said[0] == "A 2" and {"21 M, or 104 M with the bonus", "Likely Stratum Tectonicas and 4 more kinds"} <= set(said)
    # Its map takes the place of all that.
    flying.say(mapped(2, "Stratum", "Bacterium"))
    flying.look()
    said = words(flying.screen)
    assert said[0] == "A 2" and not any("4 more" in one or "map it" in one for one in said) and "Not walked on" in said and "Then A 1" in said
    assert said.index("each with the bonus") < said.index("Stratum Tectonicas") < said.index("Bacterium") and "likely 95 M" in said


def test_a_small_kind_is_quiet_and_says_so_until_it_is_begun(flying):
    """Read at a glance: the word before its figure, and the colour of what is done."""
    def row(name):
        flying.look()
        drawn = [told for key, told in flying.screen.shown.items() if key.startswith("edfinder-here-")]
        at = next(told for told in drawn if told[0].startswith(name))
        return at[1], [text for text, _, _, down in drawn if down == at[3] and text != at[0]]
    flying.say(mapped(2, "Stratum", "Bacterium"), near(2))
    assert row("Stratum") == (panels.ORANGE, ["likely 95 M"])
    assert row("Bacterium") == (panels.QUIET, ["small · 8.4 to 9.7 M"])
    # They sample it after all: it is as any other that is begun, and still small.
    flying.say(sampled(2, "Bacterium", "Log"))
    assert row("Bacterium") == (panels.WHITE, ["small · 8.3 M"])
    flying.say(sampled(2, "Bacterium", "Sample"), sampled(2, "Bacterium", "Sample"), sampled(2, "Bacterium", "Analyse"))
    assert row("Bacterium") == (panels.QUIET, ["8.3 M"])
    # With a limit of their own nothing here is small.
    flying.life.small_under = lambda: 0
    flying.say(sampled(2, "Stratum", "Log"))
    flying.look()
    assert "Stratum Tectonicas" in words(flying.screen) and not any("small" in one for one in words(flying.screen))


@pytest.mark.parametrize("new", ["codex: new %s" % what for what in ("species", "colour")])
@pytest.mark.parametrize("walked, own", [(False, False), (False, True), (True, False)])
def test_what_stands_at_a_planet_in_boxes_stays_inside_the_panel(walked, own, new):
    """"You walked here first" beside "Codex: new species" stuck out on the right."""
    spot = panels.Spot("A 1", walked, 3, "812 ls", "0.24 g", new=new, own=own, pays="24 M")
    panel = panels.system_panel(panels.Told(spot))
    framed = [one for one in panel.items if isinstance(one, panels.Box) and one.high == 21]
    assert len(framed) == 2 and all(one.x + one.wide <= panels.PAD + panel.inner for one in framed)
    first, second = framed
    assert second.x >= first.x + first.wide + 8 if second.y == first.y else second.x == first.x and second.y >= first.y + first.high
    # Side by side where there is room, and what follows is below both.
    assert (second.y == first.y) is not own
    assert next(one.y for one in panel.items if getattr(one, "text", "") == "24 M") >= second.y + second.high


def test_a_kind_sampled_before_has_full_boxes_and_a_word_where_its_pay_stood(flying):
    """What ED-Finder says they sampled here before, on whichever PC (tests/test_plugin_before.py)."""
    def row(name):
        flying.look()
        drawn = [told for key, told in flying.screen.shown.items() if key.startswith("edfinder-here-")]
        at = next(told for told in drawn if told[0].startswith(name))
        return at[1], [text for text, _, _, down in drawn if down == at[3] and text != at[0]]

    def site_says(fate, genus="Stratum", species="stratum_07", name="Stratum Tectonicas"):
        flying.life.elsewhere(MY_FID, {"as_of": AT, "sampled": [], "before_in": str(HOME_ADDRESS), "left_before": 0, "before": [
            {"system": str(HOME_ADDRESS), "body": 2, "genus": "$Codex_Ent_%s_Genus_Name;" % genus, "genus_name": genus,
             "species": species, "name": name, "logged": False, "fate": fate}]})
    flying.say(mapped(2, "Stratum", "Bacterium"), near(2))
    assert row("Stratum") == (panels.ORANGE, ["likely 95 M"])
    whole = next(one for one in words(flying.screen) if "with the bonus" in one and one != "each with the bonus")
    site_says("lost")
    assert row("Stratum") == (panels.ORANGE, ["lost before · 95 M"])
    site_says("sold")
    assert row("Stratum") == (panels.QUIET, ["sold"])
    # The sum at the top is of what is left; and the three boxes are full, in the colour of what is done.
    left = next(one for one in words(flying.screen) if "with the bonus" in one and one != "each with the bonus")
    assert left != whole and "8.4" in left
    here = flying.life.spots_now(4)[0]
    assert [(kind.taken, kind.done) for kind in here.kinds if kind.name.startswith("Stratum")] == [(3, True)]
    # With the small one sold too nothing here pays anything: no word of a bonus stands over them.
    site_says("sold", "Bacterial", "bacterial_06", "Bacterium Alcyoneum")
    assert row("Bacterium") == (panels.QUIET, ["sold"]) and "each with the bonus" not in words(flying.screen)
    # A planet that this PC's game has scanned and they never sampled is offered as ever.
    assert "Then A 1" in words(flying.screen) and "You sampled all of it here before" not in words(flying.screen)


def test_when_only_small_kinds_are_left_no_planet_is_offered_and_the_next_system_leads(flying):
    flying.say(*planet("A 1", 1, life=2), *planet("A 2", 2, life=2))
    flying.say(mapped(2, "Stratum", "Bacterium"), near(2), sampled(2, "Stratum", "Log"), sampled(2, "Stratum", "Analyse"))
    flying.look()
    said = words(flying.screen)
    # At the planet its kinds are there, and it says that the bonus is theirs to sell: not "Not walked on".
    assert said[0] == "A 2" and "You walked here first" in said and "Not walked on" not in said[:said.index("Then A 1")]
    flying.say(lines.near("LeaveBody", 2))
    flying.look()
    said = words(flying.screen)
    assert "A 2" not in said and not any(one.startswith("Then") for one in said) and said[1] == "A 1"
    # The other one done the same way: one quiet line, and nothing is offered.
    flying.say(mapped(1, "Stratum", "Bacterium"), near(1), sampled(1, "Stratum", "Log"), sampled(1, "Stratum", "Analyse"), lines.near("LeaveBody", 1))
    flying.look()
    assert " ".join(words(flying.screen)) == "Only small kinds left here: 2 on 2 planets, 17 to 19 M with the bonus"


def test_the_samples_are_counted_as_the_games_tool_counts_them(flying):
    def boxes():
        flying.life.told = False
        here = flying.life.spots_now(4)[0]
        return {kind.name: (kind.taken, kind.done) for kind in here.kinds}
    flying.say(mapped(2, "Stratum", "Bacterium"), near(2))
    steps = []
    for scan in ("Log", "Sample", "Sample", "Analyse"):
        flying.say(sampled(2, "Stratum", scan))
        steps.append(next(value for name, value in boxes().items() if name.startswith("Stratum")))
    assert steps == [(1, False), (2, False), (3, False), (3, True)]
    # Another one begun: what was begun of the first is gone from the tool, what is done is not.
    flying.say(sampled(2, "Bacterium", "Log"))
    assert (3, True) in boxes().values() and (1, False) in boxes().values()
    flying.say({"event": "Died"})
    assert set(boxes().values()) == {(0, False)}


def test_after_their_own_walk_nobody_else_had_walked_there(flying):
    """The game's next scan says that somebody has: it is them (seen eight times in one PC's journals)."""
    flying.say(mapped(2, "Stratum"), near(2), {"event": "Disembark", "OnPlanet": True, "SystemAddress": HOME_ADDRESS, "BodyID": 2})
    flying.say(*planet("A 2", 2, life=1, walked=True))
    assert flying.life.spots_now(4)[0].walked is False and flying.life.spots_now(4)[0].pays == "19 M, or 95 M with the bonus"
    # Also after they have been away.
    flying.anew(jumped(HOME_ADDRESS, name=HOME), *planet("A 2", 2, life=1, walked=True), mapped(2, "Stratum"), near(2))
    assert flying.life.spots_now(4)[0].walked is False
    # Somebody else's stays: they walked where the game had said so before.
    flying.say(*planet("A 1", 1, walked=True), near(1),
               {"event": "Disembark", "OnPlanet": True, "SystemAddress": HOME_ADDRESS, "BodyID": 1}, *planet("A 1", 1, walked=True))
    assert flying.life.spots_now(4)[0].walked is True
    # And a species that was logged there before pays its price once.
    flying.say(near(2), {**sampled(2, "Stratum", "Log"), "WasLogged": True})
    assert [kind.pays for kind in flying.life.spots_now(4)[0].kinds] == ["19 M, no bonus"]


def test_a_planet_that_is_not_mapped_says_that_more_is_there(flying):
    flying.say(near(2), sampled(2, "Stratum", "Analyse"))
    flying.look()
    said = words(flying.screen)
    assert "4 more kinds of life: map it to see them" in said
    # No sum where a part of it is not known.
    assert flying.life.spots_now(4)[0].pays == ""


def test_counting_bodies_hides_no_build_and_a_side_chosen_before_is_kept(flying):
    a_build(flying.view)
    flying.anew(jumped(HOME_ADDRESS, name=HOME), honk(12))
    flying.look()
    assert words(flying.screen, "edfinder-tracker-") and not words(flying.screen)
    flying.choices[over.SIDE_SETTING] = over.LEFT
    assert flying.here.place().side == flying.build.place().side == over.LEFT
    flying.here.move_to(over.PanelPlace(over.RIGHT))
    assert flying.build.place().side == over.RIGHT


def test_only_one_of_the_two_panels_is_there(flying):
    a_build(flying.view)
    flying.look()
    assert words(flying.screen) and not words(flying.screen, "edfinder-tracker-")
    flying.say(jumped())
    flying.look()
    said = words(flying.screen, "edfinder-tracker-")
    assert not words(flying.screen) and said[:3] == ["Womack Landing", "24%", "10,201 t still to deliver · 14 trips"]
    assert "Buy here" in said and "784 t" in said and "Still needed" in said and said.count("Steel") == 1


def test_with_stops_to_buy_at_a_planet_that_is_passed_hides_none_of_them(flying, modern):
    shopping = [True]
    flying.build.tracker.route = types.SimpleNamespace(shopping=lambda: shopping[0])
    a_build(flying.view, mark="", stop=plugin.route.Said("Next stop 1 of 3: Dawes Hub", "Achenar", "Buy Steel 480 t", "Achenar"))
    flying.look()
    said = words(flying.screen, "edfinder-tracker-")
    assert "Next stop 1 of 3: Dawes Hub" in said and not words(flying.screen)
    # The best planet waits in a line; what to load would be another thing to do than the stop.
    assert said[-1] == "Planet with life: A 2, 104 M with the bonus" and "Buy here" not in said
    # Not for one who has switched the planets off.
    flying.choices[over.HERE_SETTINGS[0]] = over.NO
    flying.look()
    said = words(flying.screen, "edfinder-tracker-")
    assert "Next stop 1 of 3: Dawes Hub" in said and not any("A 2" in word for word in said) and not words(flying.screen)
    flying.choices[over.HERE_SETTINGS[0]] = over.YES
    # At the planet that the site is on it is the same; mapped, the planet is what they are there for.
    flying.say(near(2))
    flying.look()
    assert "Planet with life: A 2, 104 M with the bonus" in words(flying.screen, "edfinder-tracker-") and not words(flying.screen)
    flying.say(mapped(2, "Stratum"))
    flying.look()
    assert words(flying.screen)[0] == "A 2" and not words(flying.screen, "edfinder-tracker-")
    # And with the tracker's panel switched off nothing else would say the stop, so the planets are there.
    flying.anew(*THE_SYSTEM)
    flying.look()
    assert not words(flying.screen)
    flying.build.choices[over.ON_SETTING] = ""
    flying.look()
    assert "A 2" in words(flying.screen)
    flying.build.choices[over.ON_SETTING], shopping[0] = over.YES, False
    flying.look()
    assert "A 2" in words(flying.screen) and not words(flying.screen, "edfinder-tracker-")


def test_a_planet_nobody_has_counted_is_not_said_to_have_life(flying):
    flying.anew(jumped(HOME_ADDRESS, name=HOME), *planet("A 1", 1, life=None))
    flying.look()
    assert words(flying.screen)[:3] == ["Life not counted yet", "A 1", "life not counted"]
    # Nor beside one that has some: it was passed, and never looked at.
    passed = {**planet("A 1", 1, life=None)[0], "ScanType": "AutoScan"}
    flying.anew(jumped(HOME_ADDRESS, name=HOME), honk(2), passed, *planet("A 2", 2, life=2), found(2))
    flying.look()
    said = words(flying.screen)
    assert said[0] == "Planets here, best first" and "A 1" in said and "A 2" in said and "life not counted" in said


def test_the_clock_is_there_with_a_build_and_alone(flying):
    flying.say(jumped())
    flying.carriers.line({"event": "CarrierJumpRequest", "timestamp": AT, "CarrierID": 1, "SystemName": "Sol",
                          "DepartureTime": "2026-12-26T12:32:10Z"})
    flying.look()
    assert words(flying.screen) == ["Your carrier leaves for Sol", "15:24"]
    a_build(flying.view)
    flying.look()
    assert "Your carrier leaves for Sol" in words(flying.screen, "edfinder-tracker-") and not words(flying.screen)
    # With the other box empty the hauling panel says it alone.
    flying.here.choose(False)
    flying.view.rows, flying.view.progress = [], None
    flying.look()
    assert words(flying.screen, "edfinder-tracker-")[0] == "Your carrier leaves for Sol"


# -- the notes at the top ---------------------------------------------------------------------


def notes(screen):
    return words(screen, over.NOTE_PREFIX)


def test_no_note_is_cut_and_no_word_stands_alone():
    """The longest names there are, on the planets with the longest names."""
    def rows(title, said):
        return [item.text for item in panels.note_panel(panels.Note(title, said)).items]
    for title, said in (("Prasinum Bioluminescent Anemone: 3 of 3 samples", "19 M, or 95 M with the bonus · 2 kinds left to sample here"),
                        ("Stratum Tectonicas: 3 of 3 samples", "1.5 to 19 M, or 7.5 to 95 M with the bonus · nothing left to sample here"),
                        ("ABC 12 a b: nobody has walked here", "12 to 119 M, or 60 to 595 M with the bonus · 0.24 g · 5 life signals: map it to see what they are"),
                        ("You are leaving ABC 12 a b unsampled", "1 in 7 chance of Stratum Tectonicas: 19 M, or 95 M with the bonus. Otherwise it is Bacterium · 137,885 ls · heavy 1.12 g")):
        told = rows(title, said)
        assert " ".join(told) == "%s %s" % (title, said) and all(" " in one for one in told), told


def test_a_note_when_the_third_sample_is_taken_and_then_it_goes(flying):
    flying.say(mapped(2, "Stratum", "Bacterium"), sampled(2, "Stratum", "Log"), sampled(2, "Stratum", "Sample"))
    flying.look()
    assert notes(flying.screen) == []
    flying.say(sampled(2, "Stratum", "Analyse"))
    flying.look()
    title, *said = notes(flying.screen)
    said = " ".join(said)
    assert title == "Stratum Tectonicas: 3 of 3 samples" and said.endswith("1 kind left to sample here")
    assert said.startswith("19 M, or 95 M with the bonus · ")
    flying.look(over.NOTE_SECONDS)
    assert notes(flying.screen) == [] and words(flying.screen)


def test_a_note_near_a_planet_nobody_has_walked_on_once(flying):
    flying.say(near(2))
    flying.look()
    assert notes(flying.screen) == ["A 2: nobody has walked here", "5 kinds of life · map it to see what they are"]
    flying.look(over.NOTE_SECONDS)
    flying.say(lines.near("LeaveBody", 2), near(2))
    flying.look()
    assert notes(flying.screen) == []


def test_none_for_a_planet_somebody_walked_on_or_for_old_lines_or_when_unticked(flying):
    flying.say(*planet("A 2", 2, life=5, walked=True), near(2))
    flying.look()
    assert notes(flying.screen) == []
    # EDMC started later reads the journal from its start.
    flying.say(sampled(1, "Stratum", "Analyse"), at="2026-12-26T12:10:00Z")
    flying.look()
    assert notes(flying.screen) == []
    flying.here.choose_notes(False)
    flying.say(sampled(1, "Bacterium", "Analyse"))
    flying.look()
    assert notes(flying.screen) == []


def test_notes_a_minute_before_the_carrier_leaves_and_when_it_can_jump_again(flying):
    flying.carriers.line({"event": "CarrierJumpRequest", "timestamp": AT, "CarrierID": 1, "SystemName": "Sol",
                          "DepartureTime": "2026-12-26T12:32:10Z"})
    leaves = NOW + 15 * 60 + 25
    flying.look()
    assert notes(flying.screen) == []
    flying.look(leaves - flying.now[0] - 59)
    assert notes(flying.screen) == ["Your carrier leaves in a minute", "For Sol"]
    flying.look(20)
    assert notes(flying.screen) == []
    flying.look(leaves + 300 - flying.now[0])
    assert notes(flying.screen) == ["Your carrier can jump again", "It is in Sol"]
    flying.look(20)
    assert notes(flying.screen) == []


def away(kind="Hyperspace"):
    """MADE UP from the game's field names: the countdown of a jump begins."""
    return {"event": "StartJump", "JumpType": kind, "StarClass": "K"}


def test_as_they_jump_away_from_something_good_that_is_said_once(flying):
    flying.say(away("Supercruise"))
    flying.look()
    assert not notes(flying.screen)
    flying.say(away())
    flying.look()
    # The figure is the one the panel has for that planet.
    assert notes(flying.screen) == ["You are leaving A 2 unsampled", "21 M, or 104 M with the bonus · 812 ls · 0.24 g"]
    flying.look(9)
    # The jump was called off and is made after all.
    flying.say(away())
    flying.look()
    assert not notes(flying.screen)
    flying.say(jumped(), *THE_SYSTEM, away())
    flying.look()
    assert notes(flying.screen)


FSD_CHARGING, HYPERDRIVE_CHARGING = 1 << 17, 1 << 19


def drive(flags=0, flags2=0, at=AT):
    """MADE UP in the shape of the game's Status.json, which EDMC hands over whole: ``Flags`` bit 17 is "Fsd
    Charging" (``FlagsFsdCharging`` in EDMC's own edmc_data.py), set for supercruise too; ``Flags2`` bit 19 is
    "Fsd hyperdrive charging" in Frontier's journal manual (Status File): a jump to another system."""
    return {"timestamp": at, "event": "Status", "Flags": 16842765 | flags, "Flags2": flags2, "Pips": [4, 8, 0]}


def test_what_they_leave_is_said_as_the_drive_charges_for_a_jump_away_and_not_again_when_the_jump_begins(flying):
    assert plugin.having("HYPERDRIVE_CHARGING")[0].HYPERDRIVE_CHARGING == HYPERDRIVE_CHARGING
    told = ["You are leaving A 2 unsampled", "21 M, or 104 M with the bonus · 812 ls · 0.24 g"]
    # Charging for a hop into supercruise, inside the system: nothing is left behind.
    for status in (drive(), drive(FSD_CHARGING), drive(), {"timestamp": AT, "event": "Status", "Flags": 0}, None):
        flying.life.status(status)
        flying.look()
        assert not notes(flying.screen)
    looked = []
    flying.life.hauls = lambda: bool(looked.append(1))
    flying.life.status(drive(FSD_CHARGING, HYPERDRIVE_CHARGING))
    flying.look()
    assert notes(flying.screen) == told
    flying.look(9)
    # The game writes the file again and again while it charges, and then the jump begins: said once,
    # and looked into once, not with every writing of the file.
    for pips in ([2, 8, 2], [0, 8, 4]):
        flying.life.status({**drive(FSD_CHARGING, HYPERDRIVE_CHARGING), "Pips": pips})
    assert len(looked) == 1
    flying.say(away())
    flying.look()
    assert not notes(flying.screen)


def test_who_calls_the_jump_off_and_samples_there_is_told_of_the_next_planet_when_they_leave(flying):
    charging = drive(FSD_CHARGING, HYPERDRIVE_CHARGING)
    flying.life.status(charging)
    flying.look()
    assert notes(flying.screen)[0] == "You are leaving A 2 unsampled"
    flying.look(9)
    # They let go of the key and charge again without having been there: they know.
    flying.life.status(drive())
    flying.life.status(charging)
    flying.look()
    assert not notes(flying.screen)
    flying.life.status(drive())
    # All of A 2 is sampled: the next time it is A 1 that they leave.
    flying.say(mapped(2, "Stratum"), near(2), *(sampled(2, "Stratum", scan) for scan in ("Log", "Sample", "Sample", "Analyse")))
    # The notes of coming near and of the third sample have gone by.
    for _ in range(3):
        flying.look(9)
    assert not notes(flying.screen)
    flying.life.status(charging)
    flying.look()
    assert notes(flying.screen)[0] == "You are leaving A 1 unsampled"


def test_the_jump_itself_still_says_it_where_the_file_did_not_and_an_old_file_says_nothing(flying):
    # A Status.json from before EDMC was started: the drive charged then.
    flying.life.status(drive(FSD_CHARGING, HYPERDRIVE_CHARGING, at="2026-12-26T12:10:00Z"))
    flying.look()
    assert not notes(flying.screen)
    flying.say(away())
    flying.look()
    assert notes(flying.screen)[0] == "You are leaving A 2 unsampled"


def test_edmc_hands_the_file_over_and_not_the_betas_and_not_while_they_shop(flying, monkeypatch):
    monkeypatch.setattr(plugin.wiring, "_srv", None)
    charging = drive(FSD_CHARGING, HYPERDRIVE_CHARGING)
    plugin.dashboard_entry("Test Commander One", True, charging)
    flying.look()
    assert not notes(flying.screen) and not flying.life.charging
    # With stops to buy at, what is left behind on each trip is no loss.
    flying.life.hauls = lambda: True
    plugin.dashboard_entry("Test Commander One", False, charging)
    flying.look()
    assert not notes(flying.screen) and flying.life.charging
    flying.life.hauls = lambda: False
    plugin.dashboard_entry("Test Commander One", False, drive())
    flying.say(jumped(), *THE_SYSTEM)
    plugin.dashboard_entry("Test Commander One", False, charging)
    flying.look()
    assert notes(flying.screen)[0] == "You are leaving A 2 unsampled"


def test_nothing_is_said_of_what_is_poor_or_walked_on_or_not_known_or_left_while_hauling(flying, monkeypatch):
    for system in (planet("A 1", 1, walked=True, life=5), planet("A 1", 1, life=None),
                   # The game did not say whether anyone has walked there.
                   [*planet("A 1", 1, life=1, walked=None), mapped(1, "Stratum")],
                   [*planet("A 1", 1, life=1), mapped(1, "Bacterium")]):
        flying.anew(jumped(HOME_ADDRESS, name=HOME), honk(1), *system, found(1), away())
        flying.look()
        assert not notes(flying.screen), system
    flying.life.hauls = lambda: True
    flying.anew(*THE_SYSTEM, away())
    flying.look()
    assert not notes(flying.screen)
    # Asked with no lock of its own held: the stops have one too.
    held = []
    flying.life.hauls = lambda: held.append(flying.life.lock.locked()) or False
    flying.say(away())
    assert held == [False]


@pytest.mark.parametrize("kind, where", [("Orbis", "Vista Genomics is at this station"), ("FleetCarrier", "Vista Genomics is on board")])
def test_docked_where_they_are_bought_the_unsold_samples_are_said(flying, kind, where):
    docked = {"timestamp": AT, "event": "Docked", "StationName": "Test Port", "StationType": kind, "MarketID": 3200000001,
              "StationServices": ["dock", "vistagenomics", "refuel"]}

    def docks(**changes):
        line = {**docked, **changes}
        plugin.wiring._watcher.entry(line)
        plugin.wiring._sell_here(line)
        flying.look(9)
        return notes(flying.screen)
    # Nothing worth a word on board, and then a place that does not buy them.
    assert docks() == []
    flying.unsold.told(MY_FID, told(312_400_000))
    assert docks(StationServices=["dock", "refuel"]) == [] and not plugin.wiring._watcher.buys_samples
    assert docks() == ["Sell your samples here: 312 M", where] and plugin.wiring._watcher.buys_samples
    # A session that starts there is no docking, and away from there nothing is bought.
    assert docks(event="Location", Docked=True) == [] and plugin.wiring._watcher.buys_samples
    plugin.wiring._watcher.entry({"event": "Undocked"})
    assert not plugin.wiring._watcher.buys_samples


def test_two_notes_take_turns_and_one_that_waited_too_long_is_not_said():
    clock = Clock(10.0)
    waiting = over.Notes(clock)
    first, second, third = (panels.Note(name, "") for name in "abc")
    for note in (first, second):
        waiting.add(note)
    assert waiting.now() is first
    clock.now += over.NOTE_SECONDS
    assert waiting.now() is second
    waiting.add(third)
    clock.now += over.NOTE_OLD_SECONDS
    assert waiting.now() is None


# -- unsold ------------------------------------------------------------------------------------


def told(worth, as_of="2026-12-26T12:00:00+00:00"):
    return {"worth_cr": worth, "samples": 3, "as_of": as_of}


def test_unsold_is_said_from_a_hundred_million_with_what_this_game_wrote_since(flying):
    flying.unsold.told(MY_FID, told(99_000_000))
    flying.look()
    assert "Samples on board" not in words(flying.screen)
    flying.say(mapped(2, "Stratum"), {**sampled(2, "Stratum", "Analyse"), "WasLogged": False})
    flying.look()
    said = words(flying.screen)
    more = plugin.PRICES["stratum_07"] * 5
    assert said[said.index("Samples on board") + 1] == "%s M" % plugin.millions(99_000_000 + more)
    # ED-Finder has heard of it by now: it does not count twice.
    flying.unsold.told(MY_FID, told(99_000_000 + more, "2026-12-26T12:20:00+00:00"))
    assert flying.unsold.words(MY_FID) == "%s M" % plugin.millions(99_000_000 + more)


@pytest.mark.parametrize("event", ["SellOrganicData", "Died"])
def test_after_a_sale_or_a_death_nothing_is_said_until_the_site_knows(flying, event):
    flying.unsold.told(MY_FID, told(312_000_000))
    assert flying.unsold.words(MY_FID) == "312 M"
    flying.say({"event": event})
    assert flying.unsold.words(MY_FID) == ""
    flying.unsold.told(MY_FID, told(312_000_000))
    assert flying.unsold.words(MY_FID) == ""
    flying.unsold.told(MY_FID, told(150_000_000, AT.replace("Z", "+00:00")))
    assert flying.unsold.words(MY_FID) == "150 M"


@pytest.mark.parametrize("answer", [None, {}, {"worth_cr": "x", "as_of": None}, {"worth_cr": True}, 5, told(312_000_000, None)])
def test_an_answer_that_does_not_say_it_is_nothing(answer):
    unsold = plugin.Unsold()
    unsold.told(MY_FID, told(312_000_000))
    unsold.told(MY_FID, answer)
    unsold.told(None, told(312_000_000))
    assert unsold.words(MY_FID) == "" and unsold.words(None) == ""


def test_it_is_asked_for_only_where_the_exploration_is_sent_and_the_panel_says_where_to_sell(flying, monkeypatch):
    wants = plugin.wiring._wants_unsold
    assert wants()
    # EDMC's window has it too, so it does not hang on the panel.
    flying.here.choose(False)
    assert wants()
    flying.here.choose(True)
    flying.unsold.told(MY_FID, {**told(312_000_000), "sell_at": {
        "station": "Abraham Lincoln", "system": "Sol", "distance_ly": 14.4, "distance_to_arrival_ls": 26_000.0, "largest_pad": "L"}})
    flying.look()
    said = words(flying.screen)
    assert said[said.index("Sell them in Sol") + 1] == "14 ly"
    # A jump later it is not known how far it is. And in its system the game says so.
    flying.unsold.told(MY_FID, {**told(312_000_000), "sell_from": "164098653", "sell_at": {
        "station": "Abraham Lincoln", "system": "Sol", "distance_ly": 0, "distance_to_arrival_ls": 496.0, "largest_pad": "L"}})
    for name, number, there in (("Colonia", 3238296097059, False), ("Sol", 10477373803, True)):
        monkeypatch.setattr(plugin.wiring, "_where", {"name": name, "number": number})
        flying.look()
        assert "Sell them in Sol" in words(flying.screen) and ("in this system" in words(flying.screen)) is there
    monkeypatch.setattr(plugin.wiring, "_where", {})
    # On a trip whose next stop is to sell at one of the two places, no other is named beside it.
    trip = types.SimpleNamespace(on_trip=lambda: True, said=lambda: plugin.route.Said("Next stop 3 of 3: Sol", buy="Sell samples at Abraham Lincoln", system="Sol"),
                                 copy_next=lambda: None, just_came=lambda: None, done_here=lambda: None, trips_next=lambda: None)
    sol = {"station": "Abraham Lincoln", "system": "Sol", "distance_ly": 14.4, "distance_to_arrival_ls": 496.0, "largest_pad": "L"}
    for more in ({"sell_at": sol}, {"sell_at": {**sol, "station": "Test Outpost", "system": "Achenar", "largest_pad": "M"}, "sell_at_large_pad": sol}):
        with monkeypatch.context() as on_a_trip:
            on_a_trip.setattr(plugin.wiring, "_route", trip)
            flying.unsold.told(MY_FID, {**told(312_000_000), **more})
            flying.look()
            assert "Samples on board" in words(flying.screen) and not any("Sell them in" in one for one in words(flying.screen))
    monkeypatch.setattr(plugin.wiring, "_explore_choice", lambda: types.SimpleNamespace(on=lambda: True, deaths=lambda: False))
    assert not wants()
    flying.unsold.told(MY_FID, told(312_000_000))
    flying.look()
    assert "Samples on board" not in words(flying.screen)


def test_the_pc_that_did_not_send_is_named_beside_the_sum_and_the_sum_stays(flying):
    flying.unsold.told(MY_FID, {**told(312_000_000), "not_sent_from": ["laptop"]})
    line = 'Some may be sold: what you did on "laptop" was not sent'
    assert flying.unsold.perhaps_sold(MY_FID) == line and flying.unsold.words(MY_FID) == "312 M"
    flying.look()
    said = words(flying.screen)
    at = said.index("Samples on board")
    assert said[at + 1] == "312 M" and " ".join(said[at + 2:]).startswith(line)
    # Over a build's panel too.
    a_build(flying.view)
    drawn = panels.build_panel(flying.view, (), "312 M", (), line).items
    assert line in " ".join(one.text for one in drawn if isinstance(one, panels.Words))
    # Gone with the sum, and with an answer that names none.
    flying.unsold.told(MY_FID, {**told(99_000_000), "not_sent_from": ["laptop"]})
    assert flying.unsold.perhaps_sold(MY_FID) == ""
    for names in ([], None, "laptop", [5, " "]):
        flying.unsold.told(MY_FID, {**told(312_000_000), "not_sent_from": names})
        assert flying.unsold.perhaps_sold(MY_FID) == "" and flying.unsold.words(MY_FID) == "312 M"
    assert flying.unsold.perhaps_sold(None) == plugin.Unsold().perhaps_sold(MY_FID) == ""
    flying.unsold.told(MY_FID, {**told(312_000_000), "not_sent_from": ["a", "x" * 90, "c", "d"]})
    assert flying.unsold.perhaps_sold(MY_FID) == 'Some may be sold: what you did on "a", "%s", "c" was not sent' % ("x" * 30)


# -- the example, and the menu ------------------------------------------------------------------


def test_the_example_has_the_screen_for_half_a_minute(flying):
    a_build(flying.view)
    flying.say(jumped())
    flying.here.show_example()
    flying.look()
    assert "Stratum Tectonicas" in words(flying.screen) and notes(flying.screen)[0] == "An example, for 30 seconds"
    assert not words(flying.screen, "edfinder-tracker-")
    flying.look(over.EXAMPLE_SECONDS)
    assert not words(flying.screen) and not notes(flying.screen) and words(flying.screen, "edfinder-tracker-")


def test_the_example_comes_although_what_to_do_here_cannot_be_worked_out(flying, monkeypatch, caplog):
    """Plugin 0.25.0 asked for the system first: an error there hid the example, and began the long waits."""
    def broken():
        raise KeyError("a planet")
    monkeypatch.setattr(flying.here, "panel_told", broken)
    monkeypatch.setattr(flying.here, "new_notes", broken)
    with caplog.at_level("WARNING"):
        flying.look()
        assert not words(flying.screen) and flying.here.not_before == 0.0
        flying.here.show_example()
        flying.look()
    assert "Stratum Tectonicas" in words(flying.screen) and notes(flying.screen)[0] == "An example, for 30 seconds"
    said = [record.getMessage() for record in caplog.records]
    assert "ED-Finder could not work out the panel: what to do in this system, KeyError: 'a planet'" in said
    # Once each, however often it is drawn; and Settings says the same without the log.
    assert len(said) == len(set(said)) == 2
    assert flying.here.state().startswith("ED-Finder could not work out the panel: ")
    # The tracker's panel asks the same, and is drawn all the same.
    flying.look(over.EXAMPLE_SECONDS)
    a_build(flying.view)
    flying.look()
    assert words(flying.screen, "edfinder-tracker-")


def test_a_refusal_is_one_line_that_says_what_was_sent_and_the_example_waits_for_nothing(flying, caplog):
    flying.screen.fails = ConnectionError("it is busy")
    with caplog.at_level("WARNING"):
        assert flying.here.one_round() == over.AFTER_FAILURE_SECONDS[0]
    line, = [record.getMessage() for record in caplog.records]
    assert line.startswith("ED-Finder: The overlay did not take the panel: sent edfinder-here-b00, a box 360 by ")
    assert "fill #800b0e13" in line and line.endswith("; it answered ConnectionError: it is busy")
    assert flying.here.state() == line[len("ED-Finder: "):]
    # While they wait for the example it is tried again soon; and once the overlay takes it, at once.
    flying.here.show_example()
    assert flying.here.one_round() == over.EXAMPLE_AGAIN_SECONDS
    flying.screen.fails = None
    flying.here.show_example()
    assert flying.here.one_round() == over.LOOK_EVERY_SECONDS and "Stratum Tectonicas" in words(flying.screen)
    # Nothing went wrong in a whole round: Settings says when it was sent instead.
    flying.look()
    assert re.fullmatch(r"Drawn at \d\d:\d\d\. Nothing to see\? Type !ovr status in the game's chat", flying.here.state())


def test_settings_say_which_of_ours_the_member_switched_off_in_the_overlay(flying, tmp_path):
    """The real one (0.9.2) then drops what it is sent, and tells the sender nothing."""
    flying.look()
    assert flying.here.state().startswith("Drawn at ")
    (tmp_path / "overlay_groupings.user.json").write_text(
        '{"_plugin_group_state": {"enabled": {"Here": false, "Note": false, "Tracker": true, "Somebody Else": false}}}', encoding="utf-8")
    assert flying.here.state() == ('EDMCModernOverlay has "Here" and "Note" switched off, so it draws none of it. '
                                   "To switch it on, type !ovr on in the game's chat")
    for kept in ("not json", '{"_plugin_group_state": []}', '{"_plugin_group_state": {"enabled": {"Here": "no"}}}'):
        (tmp_path / "overlay_groupings.user.json").write_text(kept, encoding="utf-8")
        assert flying.here.state().startswith("Drawn at ")


def test_settings_say_that_the_overlay_takes_nothing_and_that_edmc_does_not_see_the_game(flying, monkeypatch):
    flying.screen.takes = False
    flying.look()
    assert flying.screen.asked[0]["id"] == over.ASKED and not flying.screen.asked[0]["text"]
    assert flying.here.state() == "The overlay did not take the panel: EDMCModernOverlay says that it is not running. Close EDMC and start it again"
    flying.screen.takes = True
    flying.look(over.AGAIN_SECONDS)
    flying.look()
    assert flying.here.state().startswith("Drawn at ")
    for one in (flying.here, flying.build):
        monkeypatch.setattr(one, "running", lambda: False)
    flying.look()
    assert flying.here.state() == over.NO_GAME and not flying.here.drawn
    # The example is sent all the same: the overlay may see a game that EDMC does not.
    flying.here.show_example()
    flying.look()
    assert "Stratum Tectonicas" in words(flying.screen) and len(flying.here.drawn) == 80


def test_the_example_starts_a_thread_that_has_ended(flying):
    flying.here.thread = types.SimpleNamespace(is_alive=lambda: False)
    flying.here.show_example()
    try:
        assert flying.here.thread.is_alive()
    finally:
        flying.here.stop()
        flying.here.thread.join(5)


def test_the_guide_tells_of_it():
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    for said in ("Show an example for 30 seconds", "Short notes at the top", "Samples on board", "more than 100 million",
                 "what your unsold samples are worth", "called just `EDFinder`"):
        assert said in guide, said
    assert "asks what your unsold samples are worth" in plugin.ALWAYS_SENT


# -- the settings tab ---------------------------------------------------------------------------


def test_the_limit_for_a_small_kind_is_a_box_that_ok_keeps_on_this_pc(monkeypatch):
    from tests.test_edmc_plugin import Box, FakeConfig
    page, config, shown = plugin.having("_save_all")[0], FakeConfig(), []
    monkeypatch.setattr(plugin.wiring, "_config", lambda: config)
    for name in ("_sender", "_target", "_tracker", "_route", "_over", "_this_pc"):
        monkeypatch.setattr(plugin.wiring, name, None)
    monkeypatch.setattr(page, "_show_planets", lambda: shown.append(plugin.SmallChoice(lambda: config).under()))
    monkeypatch.setattr(page, "_show_this_pc", lambda: None)
    ui = {"small_var": Box(" 25 ")}
    for file in plugin.files:
        for name, value in (("_ui", ui), ("_config", lambda: config)):
            if hasattr(file, name):
                monkeypatch.setattr(file, name, value)
    page.prefs_changed("Test Pilot", False)
    # The window's planets are shown again with it at once.
    assert config.saved[plugin.SMALL_SETTING] == "25" and shown == [25_000_000]
    ui["small_var"] = Box("a lot")
    page.prefs_changed("Test Pilot", False)
    assert config.saved[plugin.SMALL_SETTING] == "" and shown[-1] == 40_000_000
    # The guide tells of it; nothing of it is among what is sent.
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    assert plugin.SMALL_UNDER == "Grey out life that pays less than {} million (bonus counted). 0: never"
    assert "**Grey out life that pays less than**" in guide and "less than 40 M with the bonus" in guide
    assert "nothing is sent for it" in guide and not any("small" in words for _, words in plugin.in_full())


@pytest.mark.parametrize("typed, kept, under", [
    ("", "", 40_000_000), ("25", "25", 25_000_000), (" 25,5 ", "25,5", 25_500_000), ("0", "0", 0), ("500", "500", 500_000_000),
    ("501", "", 40_000_000), ("-1", "", 40_000_000), ("lots", "", 40_000_000)])
def test_the_limit_is_what_they_typed_and_40_million_where_that_cannot_be_used(typed, kept, under):
    from tests.test_edmc_plugin import FakeConfig
    config = FakeConfig()
    choice = plugin.SmallChoice(lambda: config)
    assert choice.under() == 40_000_000 and choice.typed() == "" and plugin.Life().small_under() == 40_000_000
    choice.choose(typed)
    assert (choice.typed(), choice.under()) == (kept, under)
    # It is kept on this PC under a name of its own.
    assert set(config.saved) == {plugin.SMALL_SETTING}


def test_save_does_what_ok_does_and_says_what_is_ticked(monkeypatch):
    from tests.test_edmc_plugin import FakeConfig
    page, config = plugin.having("_save_all")[0], FakeConfig()
    monkeypatch.setattr(plugin.wiring, "_config", lambda: config)
    for name in ("_sender", "_target", "_tracker", "_route", "_over"):
        monkeypatch.setattr(plugin.wiring, name, None)

    class Box:
        def __init__(self, value):
            self.value = value

        def get(self):
            return self.value
    label = {}
    ui = {"key_var": Box(" edfp_key "), "site_var": Box(""), "place_var": Box(1), "carrier_var": Box(0), "explore_var": Box(1),
          "copy_var": Box(0), "prefs_status": label}
    for file in plugin.files:
        if hasattr(file, "_ui"):
            monkeypatch.setattr(file, "_ui", ui)
    for file in plugin.files:
        for name in ("_config",):
            if hasattr(file, name):
                monkeypatch.setattr(file, name, lambda: config)
    page._save_all("Test Pilot", False)
    assert ui["tab_seen"] and plugin.PlaceChoice(lambda: config).on() and plugin.ExploreChoice(lambda: config).on()
    assert not plugin.CarrierChoice(lambda: config).on() and config.get_str(plugin.KEY_SETTING) == "edfp_key"
    assert label["text"].startswith("Saved ") and plugin.TELL_PLACE in label["text"] and plugin.TELL_CARRIER not in label["text"]


def test_the_short_words_name_every_kind_that_is_sent_and_the_full_ones_are_a_press_away():
    full = dict(plugin.in_full())
    assert full["Always"] == plugin.ALWAYS_SENT and len(full) == 9
    for kind in ("jumps", "boost", "scans", "mapping", "samples", "codex entries", "sales of scans and samples", "deaths"):
        assert kind in plugin.SEND_EXPLORATION_SHORT and kind in full[plugin.SEND_EXPLORATION], kind
    # And the game's own count, in few words here and in full there.
    assert plugin.SEND_EXPLORATION_SHORT.endswith("samples ever sold, ships ever lost.")
    assert "how many samples you have ever sold, what they paid, and how many ships you have lost" in full[plugin.SEND_EXPLORATION]
    for kind in ("each sale of what you mined", "tons and credits", "where sold", "where mined", "merits", "your power and rank", "how the system stood"):
        assert kind in plugin.SEND_MINED_SHORT, kind
    assert "Nothing else of that line is sent: not your money, fines or crimes." in full[plugin.SEND_EXPLORATION]
    # As long as they are, OK went below the screen: a line or two for each box.
    for name in ("TELL_PLACE", "TELL_CARRIER", "SEND_EXPLORATION", "SHOW_TARGET", "COPY_NEXT", "DRAW_HERE", "DRAW_WAY"):
        assert len(getattr(plugin, name + "_SHORT")) <= 132, name
    # What the galaxy map does to the clipboard is said there, for a list of stops and without one.
    assert "when the galaxy map opens: your next stop, or else your next target" in plugin.COPY_NEXT_SHORT
    assert "With no such list your next target goes there. What you copied yourself since you arrived in the system you are in stays" in full[plugin.COPY_NEXT]


def test_an_overlay_that_another_plugin_has_loaded_is_found(monkeypatch):
    import sys
    loaded = types.ModuleType("edmcoverlay")
    loaded.__spec__ = None
    monkeypatch.setitem(sys.modules, "edmcoverlay", loaded)
    assert over.found()


def test_the_newer_overlay_is_known_by_its_name_wherever_that_stands(monkeypatch):
    """As 0.9.2 has it, as its guide says it, and the older one."""
    Overlay(monkeypatch)
    import edmcoverlay
    assert not hasattr(edmcoverlay, "MODERN_OVERLAY_IDENTITY") and over.is_modern()
    Overlay(monkeypatch, modern=False)
    assert not over.is_modern()
    import sys
    sys.modules["edmcoverlay"].MODERN_OVERLAY_IDENTITY = Overlay.MODERN
    assert over.is_modern()


def test_no_line_leaves_open_what_it_counts():
    """Each line is read alone, for two seconds, by somebody who is flying: "and 4 more" says nothing then."""
    import ast
    import re
    folder = plugin.Path(plugin.__file__).parent
    said = [(path.name, node.value) for path in sorted(folder.glob("*.py")) for node in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
            if isinstance(node, ast.Constant) and isinstance(node.value, str) and len(node.value) < 200]
    # Settings have room for more, and a docstring is not said. One word alone is no line: it is the name of a field.
    open_ends = [one for one in said if " " in one[1].strip() and re.search(r"%d more\s*$|%d in %d(?! chance)|\b(which|good|little here)$|else %s", one[1])]
    assert open_ends == []
