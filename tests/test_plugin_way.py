"""The second panel over the game: where next, and what they carry (the plugin's edfinder_way.py, with edfinder_panels.py,
over_game.py and edfinder_wiring.py).

What must hold: with its box unticked, which it is to start with, not one piece of what is drawn is another; with it
ticked no line stands twice, and none is lost; it is on the side that the first has not, and is gone on foot, in an SRV and while
one of the game's own panels or maps is open; what it says of a build is ED-Finder's figures, each good counted up to
what is needed; whether they haul or explore changes with what they do and not with where they are; and "This evening"
counts the same after EDMC was started again, without what a death took, for each commander by themselves.

The overlay is the stand-in of test_plugin_over_game.py. The game was not there, and where it draws its own things is not known.
"""
from __future__ import annotations

import os
import sys
import types

import pytest

from tests.test_edmc_plugin import HOME_ADDRESS, MY_FID, OTHER_FID, FakeConfig, Whole, edmc, loaded, plugin, sender, write  # noqa: F401 - a fixture
from tests import test_plugin_life as lines
from tests.test_plugin_life import HOME, jumped, planet
from tests.test_plugin_panels import (  # noqa: F401 - fixtures
    AT, NOW, THE_SYSTEM, a_build, flying, mapped, modern, near, sampled, told, words)
from tests.test_plugin_overlay_contract import broken
from tests.test_plugin_tracker import MY_CARRIER, PORT, hauler, site  # noqa: F401 - fixtures

over, panels, tracker, route = plugin.over_game, plugin.having("Panel")[0], plugin.tracker, plugin.route
way = plugin.having("GAP_SECONDS")[0]
RIGHT, BUILD, LEFT = "edfinder-here-", "edfinder-tracker-", over.WAY_PREFIX
STOCK = panels.Stock(14322, 18832, 4510, 4, 2, 3)
CLOCK = {"event": "CarrierJumpRequest", "timestamp": AT, "CarrierID": 1, "SystemName": "Sol", "DepartureTime": "2026-12-26T12:32:10Z"}
BUYING = route.Said("Next stop 2 of 3: Dawes Hub", "Achenar · 2 jumps", "Buy Steel 480 t", "Achenar")


class Target:
    """edfinder_target.py's, as far as it is asked here."""

    def __init__(self):
        self.now = (HOME_ADDRESS, "Achenar", "4 jumps", False)

    def here_words(self):
        return ""

    def in_short(self):
        return self.now

    def why_next(self, name):
        return "Stratum Tectonicas on A 2, 88% chance" if self.now is not None and name == self.now[1] else ""


@pytest.fixture
def two(flying, monkeypatch):  # noqa: F811
    """Both panels of ``flying`` and the second, its box ticked, with a next target. ``two.look()`` is a round of each."""
    wiring, target = plugin.wiring, Target()
    evenings = way.Evenings(now=lambda: flying.now[0])
    flying.life.on_line = evenings.line
    monkeypatch.setattr(wiring, "_evenings", evenings)
    monkeypatch.setattr(wiring, "_target", target)
    second = over.WayOverGame(flying.here, wiring._over_way, lambda: seat.free())
    seat = way.Seat(second.wake.set, flying.clock)
    second.begun, second.thread = True, types.SimpleNamespace(is_alive=lambda: True)
    flying.choices[second.on_setting] = over.YES
    first = flying.look

    def look(seconds=1.0):
        first(seconds)
        # As its thread does, which ends when it is switched off.
        second.one_round() if second.runs() else second.clear()
        assert not second.failures and not second.trouble_now()

    def trip(one):
        monkeypatch.setattr(wiring, "_route", one)
        flying.build.tracker.route = one
    vars(flying).update(second=second, seat=seat, evenings=evenings, target=target, look=look, trip=trip)
    return flying


def a_list(said=BUYING, shopping=True):
    """route.py's, with a list to buy at."""
    return types.SimpleNamespace(on_trip=lambda: False, said=lambda: said, shopping=lambda: shopping, copy_next=lambda: None,
                                 just_came=lambda: None, done_here=lambda: None, trips_next=lambda: None)


def a_trip(said):
    return types.SimpleNamespace(**{**vars(a_list(said, False)), "on_trip": lambda: True})


def done(kind="Stratum", number=2):
    """A finished sample of what nobody had logged there before, so that its bonus is to be had."""
    return {**sampled(number, kind, "Analyse"), "WasLogged": False}


def line(event, at=AT, **more):
    return {"timestamp": at, "event": event, **more}


def finished(number=2, kind="Stratum"):
    return [mapped(2, "Stratum", "Bacterium"), *(sampled(number, kind, scan) for scan in ("Log", "Sample", "Sample")), done(kind, number)]


# -- unticked, and ticked ------------------------------------------------------------------------


def scenes(one):
    """An evening with everything in it that has moved to the second panel."""
    one.say(mapped(2, "Stratum", "Bacterium"), near(2), sampled(2, "Stratum", "Log"))
    one.carriers.line(CLOCK)
    one.unsold.told(MY_FID, {**told(312_000_000), "samples": 11, "sell_at": {
        "station": "Abraham Lincoln", "system": "Sol", "distance_ly": 14.4, "distance_to_arrival_ls": 496.0, "largest_pad": "L"}})
    one.look()
    one.say(jumped())
    a_build(one.view, stock=STOCK, mark="", stop=BUYING)
    one.trip(a_list())
    one.look()
    one.trip(a_list(shopping=False))
    one.view.stop = None
    one.look()
    one.here.move_to(over.PanelPlace(over.LEFT, 1, 2))
    one.here.show_example()
    one.look()


def test_it_starts_unticked_and_then_not_one_piece_of_what_is_drawn_is_another(two):
    two.choices.pop(two.second.on_setting)
    assert not two.second.ticked() and not two.here.beside_the_way()
    scenes(two)
    with_it = list(two.screen.came)
    assert with_it and not any(sent["id"].startswith(LEFT) for _, sent in with_it)


def test_the_evening_without_the_second_panel_and_with_it_unticked_is_piece_for_piece_the_same(two):
    """The same scenes drawn by a plugin that has no second panel at all."""
    two.choices.pop(two.second.on_setting)
    scenes(two)
    unticked = list(two.screen.came)
    for one in (two.build, two.here):
        one.drawn, one.drawn_at, one.grouped, one.example_until = {}, 0.0, None, 0.0
    two.here.way = None
    two.here.move_to(over.PanelPlace(over.RIGHT))
    two.clock.now, two.now[0] = 100.0, NOW
    two.view.__init__()
    two.trip(None)
    two.carriers.jumps.clear()
    two.unsold.each.clear()
    two.life.each.clear()
    two.say(*THE_SYSTEM)
    two.screen.came.clear()
    two.screen.shown.clear()
    two.screen.boxes.clear()
    scenes(two)
    assert len(unticked) > 300 and two.screen.came == unticked


MOVES = {"Next: Achenar", "4 jumps", "Your carrier leaves for Sol", "312 M", "Sell them in Sol", "14 ly"}


def test_ticked_every_line_that_moves_is_on_the_left_and_none_stands_twice(two):
    two.choices.pop(two.second.on_setting)
    two.say(mapped(2, "Stratum", "Bacterium"), near(2))
    two.carriers.line(CLOCK)
    two.unsold.told(MY_FID, {**told(312_000_000), "samples": 11, "sell_at": {
        "station": "Abraham Lincoln", "system": "Sol", "distance_ly": 14.4, "distance_to_arrival_ls": 496.0, "largest_pad": "L"}})
    two.look()
    before = words(two.screen)
    assert MOVES <= set(before) and not words(two.screen, LEFT)
    two.second.choose(True)
    two.look()
    right, left = words(two.screen), words(two.screen, LEFT)
    clock = next(one for one in before if ":" in one and one.replace(":", "").isdigit())
    moved = [one for one in before if one in MOVES or one in ("Samples on board", clock)]
    # The rest of the first panel is as it was, in its order.
    assert right == [one for one in before if one not in moved] and not set(right) & set(left)
    assert left == ["Next: Achenar", "4 jumps", "Stratum Tectonicas on A 2, 88% chance", "Your carrier leaves for Sol", left[4],
                    "On board: 11 samples", "312 M", "Sell them in Sol", "14 ly"]
    assert broken(two.screen) == []
    # And back when it is unticked.
    two.second.choose(False)
    two.look()
    assert set(words(two.screen)) >= MOVES and not words(two.screen, LEFT)


def test_with_a_stop_to_buy_at_the_table_of_what_is_needed_has_its_place_back(two):
    a_build(two.view, mark="", stop=BUYING, stock=STOCK)
    two.trip(a_list())
    two.target.now = None
    two.carriers.line(CLOCK)
    two.say(jumped())
    two.look()
    right, left = words(two.screen, BUILD), words(two.screen, LEFT)
    assert left == ["Next stop 2 of 3: Dawes Hub", "Achenar · 2 jumps", "Buy Steel 480 t", "On your carriers for the builds", "14,322 t",
                    "Still to buy: 4,510 t", "4 trips", "Your carrier leaves for Sol", left[8]]
    assert right[:3] == ["Womack Landing", "24%", "10,201 t still to deliver · 14 trips"] and "Still needed" in right and "CMM Composite" in right
    assert not set(right) & set(left) and "Buy here" not in right
    # What the next load would be is not said beside a stop: so that good is in the table, as the others are.
    assert two.view.loads == [("Steel", 784)] and "Steel" in right
    # What can be put in the ship where they are is what to do here: it stays there.
    two.view.mark = "sold here"
    two.look()
    assert "Buy here" in words(two.screen, BUILD) and "Buy here" not in words(two.screen, LEFT)
    # Unticked it is the other way round, as before: the stop, and no table.
    two.view.mark = ""
    two.second.choose(False)
    two.look()
    assert "Next stop 2 of 3: Dawes Hub" in words(two.screen, BUILD) and "Still needed" not in words(two.screen, BUILD)


def test_with_a_stop_and_no_build_the_planets_have_the_first_panel(two):
    """The stop alone kept it from them while it stood there."""
    two.view.stop = BUYING
    two.trip(a_list())
    two.look()
    assert "A 2" in words(two.screen) and not words(two.screen, BUILD) and "Buy Steel 480 t" in words(two.screen, LEFT)
    a_build(two.view, stop=BUYING)
    two.look()
    assert "Planet with life: A 2, 104 M with the bonus" in words(two.screen, BUILD) and not words(two.screen)


# -- where it is, and when it is not ---------------------------------------------------------------


def test_it_is_on_the_side_that_the_first_has_not_and_is_moved_by_itself(two):
    def corner(prefix):
        return two.screen.boxes[prefix + "b00"][2:4]

    def anchors():
        return {one["id_prefix_group"]: one["id_prefix_group_anchor"] for one in two.screen.groups}
    two.look()
    assert corner(LEFT) == (over.EDGE, over.WAY_TOP) and corner(RIGHT) == (over.WIDE - over.EDGE - panels.WIDTH, over.PANEL_TOP)
    assert (anchors()["Second panel"], anchors()["Here"]) == ("nw", "ne")
    two.second.nudge(1, -2)
    two.look()
    assert corner(LEFT) == (over.EDGE + over.ACROSS_STEP, over.WAY_TOP - 2 * over.DOWN_STEP)
    assert corner(RIGHT) == (over.WIDE - over.EDGE - panels.WIDTH, over.PANEL_TOP), "the first stays where it was"
    # The first goes to the left: this one takes the right, and keeps how far it was moved.
    two.here.move_to(over.PanelPlace(over.LEFT))
    two.look()
    assert corner(RIGHT) == (over.EDGE, over.PANEL_TOP) and corner(LEFT)[0] == over.WIDE - over.EDGE - over.ACROSS_STEP - panels.WIDTH
    assert (anchors()["Second panel"], anchors()["Here"]) == ("ne", "nw") and broken(two.screen) == []
    widths = [one["id_prefix_offset_x"] for one in two.screen.groups if one["id_prefix_group"] == "Second panel"]
    assert widths[0] == 0 and widths[-1] == panels.WIDTH
    # Nowhere does it leave the screen, with every part of it there.
    high = panels.way_panel(panels.EXAMPLE_WAY).y + 8
    for down in (-99, 99):
        top = over.WayPlace(over.LEFT, 0, down).corner()[1]
        assert top >= 0 and top * 1080 / over.HIGH + high <= 1080


FLYING = 1 << 24
AWAY = [("on foot", {"Flags": 0, "Flags2": 1}), ("in the SRV", {"Flags": 1 << 26}), ("the right panel", {"Flags": FLYING, "GuiFocus": 1}),
        ("the left panel", {"Flags": FLYING, "GuiFocus": 2}), ("the comms panel", {"Flags": FLYING, "GuiFocus": 3}), ("a station's services", {"Flags": FLYING, "GuiFocus": 5}),
        ("the galaxy map", {"Flags": FLYING, "GuiFocus": 6}), ("the system map", {"Flags": FLYING, "GuiFocus": 7}), ("the full spectrum scanner", {"Flags": FLYING, "GuiFocus": 9})]


@pytest.mark.parametrize("status", [one[1] for one in AWAY], ids=[one[0] for one in AWAY])
def test_it_goes_at_once_where_the_game_needs_the_place_and_comes_back(two, status):
    two.seat.status({"Flags": FLYING, "Flags2": 0, "GuiFocus": 0})
    two.look()
    there, right = words(two.screen, LEFT), words(two.screen)
    assert there
    two.second.wake.clear()
    two.seat.status(status)
    assert two.second.wake.is_set(), "it does not wait for its next look"
    two.look(0.1)
    # The first panel says no more for it: nothing jumps about as a map is opened.
    assert not words(two.screen, LEFT) and words(two.screen) == right
    two.seat.status({"Flags": FLYING, "GuiFocus": 0})
    two.look(0.1)
    assert not words(two.screen, LEFT), "from one of the game's panels to the next it does not blink"
    two.look(way.BACK_SECONDS)
    assert words(two.screen, LEFT) == there


def test_a_station_a_landing_or_a_file_that_says_nothing_take_no_place(two):
    for status in ({"Flags": FLYING | 1}, {"Flags": FLYING | 2}, {"Flags": FLYING, "Flags2": 1 << 19}, {"Flags": 0}, {}, None, {"Flags": "x", "GuiFocus": None}):
        two.seat.status(status)
        assert two.seat.free(), status


def test_the_example_has_its_share_of_it_wherever_they_are(two):
    two.seat.status({"Flags": 1 << 26})
    two.here.show_example()
    two.look()
    left, right = words(two.screen, LEFT), words(two.screen)
    assert {"Next: Achenar", "3 jumps, copied", "On your carriers for the builds", "On board: 6 samples", "This evening: 4 samples"} <= set(left)
    assert "Stratum Tectonicas" in right and not set(left) & set(right) - {"", "Stratum Tectonicas"}
    two.look(over.EXAMPLE_SECONDS)
    assert not words(two.screen, LEFT)
    # Unticked the example is as it was.
    two.second.choose(False)
    two.here.show_example()
    two.look()
    assert {"Next: Achenar", "312 M"} <= set(words(two.screen)) and not words(two.screen, LEFT)


def test_how_solid_it_is_goes_with_the_first(two):
    two.here.choose_solid("20")
    two.look()
    assert two.screen.boxes[LEFT + "b00"][1] == two.screen.boxes[RIGHT + "b00"][1] == "#330b0e13"


def test_the_menu_moves_it_by_a_name_of_its_own(two):
    made = []
    menu = types.SimpleNamespace(add_separator=lambda: None, add_radiobutton=lambda **told: made.append(told), add_checkbutton=lambda **told: made.append(told),
                                 add_command=lambda **told: made.append(told))
    tk = types.SimpleNamespace(StringVar=lambda menu, value: value, BooleanVar=lambda menu, value: value, DISABLED="")
    two.here.places(menu, tk, [], lambda work: work)
    names = [one["label"] for one in made]
    assert names == ["On the left", "On the right", "Up a bit", "Down a bit", "A bit to the left", "Back to the edge",
                     "Second panel: up a bit", "Second panel: down a bit", "Second panel: a bit to the right", "Second panel: back to the edge",
                     "Short notes at the top", "Show an example for 30 seconds"]
    made[7]["command"]()
    made[8]["command"]()
    assert (two.second.place().across, two.second.place().down, two.here.place().down) == (1, 1, 0)
    made[9]["command"]()
    assert (two.second.place().across, two.second.place().down) == (0, 1)
    two.second.choose(False)
    made.clear()
    two.here.places(menu, tk, [], lambda work: work)
    assert not any("Second" in one["label"] for one in made) and len(made) == 8


def test_settings_say_it_when_the_overlay_has_it_switched_off_and_only_to_who_has_it(two, tmp_path):
    two.look()
    (tmp_path / "overlay_groupings.user.json").write_text('{"_plugin_group_state": {"enabled": {"Second panel": false}}}', encoding="utf-8")
    assert two.here.state().startswith('EDMCModernOverlay has "Second panel" switched off')
    two.second.choose(False)
    assert two.here.state().startswith("Sent to the overlay at ")


def test_when_it_cannot_be_worked_out_the_first_is_drawn_and_settings_say_why(two, monkeypatch, caplog):
    def broken_():
        raise KeyError("a stop")
    monkeypatch.setattr(two.second, "way_told", lambda told, view: broken_())
    with caplog.at_level("WARNING"):
        for one in (two.here, two.second):
            one.one_round()
    assert words(two.screen) and not words(two.screen, LEFT)
    assert two.here.state() == "ED-Finder could not work out the panel: where next and what you carry, KeyError: 'a stop'"


def test_the_older_overlay_keeps_its_one_block(two, monkeypatch):
    for one in (two.build, two.here, two.second):
        one.panels = False
    two.look()
    assert not two.second.on() and not two.here.beside_the_way() and not two.second.drawn
    assert "Next: Achenar · 4 jumps" in " ".join(words(two.screen))


def test_with_the_planets_switched_off_it_says_only_what_the_trackers_panel_said(two):
    two.carriers.line(CLOCK)
    a_build(two.view, stock=STOCK, mark="", stop=BUYING)
    two.here.choose(False)
    two.look()
    left = words(two.screen, LEFT)
    assert "Next stop 2 of 3: Dawes Hub" in left and "Your carrier leaves for Sol" in left and not any("Next: " in one for one in left)
    # And with the tracker's switched off no build and no stop to buy at, also of one who hauls; with neither, nothing.
    two.here.choose(True)
    two.say(DELIVERED, at=DELIVERED["timestamp"])
    two.choices[over.ON_SETTING] = ""
    two.look()
    left = words(two.screen, LEFT)
    assert "Next: Achenar" in left and not any("stop" in one or "carriers" in one for one in left)
    two.here.choose(False)
    assert not two.second.on()


# -- what it says ------------------------------------------------------------------------------------


def test_the_fuel_and_what_is_worth_mapping_stay_on_the_first_panel_also_with_the_galaxy_map_open(two, monkeypatch):
    """A route is plotted in the galaxy map, and the second panel is gone while that is open."""
    short, to_map = "Scoop here: no fuel at the next 3 stars", "Worth mapping: A 3, 2.8 M"
    monkeypatch.setattr(plugin.wiring, "_fuel_warning", lambda: types.SimpleNamespace(short=lambda: short))
    monkeypatch.setattr(two.life, "worth_mapping", lambda: (to_map, "812 ls"))

    def where(prefix):
        """The fuel's row is on that panel and on no other."""
        two.look()
        on = [one for one in (RIGHT, BUILD, LEFT) if short in words(two.screen, one)]
        assert on == [prefix], on
    for ticked in (True, False):
        two.second.choose(ticked)
        where(RIGHT)
        assert to_map in words(two.screen) and to_map not in words(two.screen, LEFT)
    two.second.choose(True)
    two.seat.status({"Flags": FLYING, "GuiFocus": 6})
    where(RIGHT)
    assert not words(two.screen, LEFT)
    # With nothing else to say of the system too, over a build, and with the planets switched off.
    two.say(jumped())
    where(RIGHT)
    a_build(two.view, mark="", stop=BUYING, stock=STOCK)
    two.trip(a_list())
    where(BUILD)
    two.here.choose(False)
    where(BUILD)
    two.seat.status({"Flags": FLYING, "GuiFocus": 0})
    two.look(way.BACK_SECONDS)
    where(BUILD)
    assert words(two.screen, LEFT)


def test_docked_it_says_nothing_of_the_evening_nor_of_the_samples(two):
    two.unsold.told(MY_FID, {**told(312_000_000), "samples": 11})
    two.say(*finished())
    two.carriers.line(CLOCK)
    assert evening(two)
    plugin.wiring._watcher.entry({"event": "Docked", "StationType": "Outpost", "StationName": "Test Port", "MarketID": 5})
    two.look()
    assert [one for one in words(two.screen, LEFT) if ":" not in one] == ["Your carrier leaves for Sol"]
    plugin.wiring._watcher.entry({"event": "Undocked"})
    assert evening(two)


def test_ticked_with_neither_of_the_others_settings_say_that_it_needs_one(two):
    two.here.choose(False)
    two.choices[over.ON_SETTING] = ""
    assert not two.second.on() and two.here.state() == (
        'The second panel comes only with "Draw what to do here over the game" ticked, or the tracker\'s "Draw it over the game"')
    assert "the box above or the tracker's ticked" in plugin.DRAW_WAY_SHORT and plugin.DRAW_HERE in over.NEEDS_THE_FIRST
    two.second.choose(False)
    assert two.here.state() == ""


def test_where_there_is_nothing_to_say_there_is_no_empty_box(two):
    two.target.now = None
    two.look()
    assert words(two.screen) and not [name for name in (*two.screen.shown, *two.screen.boxes) if name.startswith(LEFT)]
    assert panels.way_panel(panels.Way()).drawn("x-", 0, 0) == {}


def test_nothing_runs_out_of_it():
    long = "An Extraordinarily Long Name For One Orbital Outpost WWWWWW"
    stop = types.SimpleNamespace(title=long * 3, whose=long, where=long, buy=long * 5, gone=long * 2)
    buyer = types.SimpleNamespace(system=long, far="in this system")
    full = panels.way_panel(panels.Way(stop, (long, "about 123 jumps"), True, long * 3, panels.Stock(1234567, 2234567, 1000000, 1283, 2, 3),
                                       (panels.Clock(long, "1:16:12", 7.0), panels.Clock(long, "", None)), 1234, "12345 M", buyer, long * 3, ("This evening: 1234 samples", "12345 M")))
    drawn = full.drawn("x-", 0, 0)
    high = drawn["x-b00"].high
    for one in drawn.values():
        across = panels.wide(one.text, one.size) if isinstance(one, panels.Words) else one.wide
        assert one.x >= 0 and one.x + across <= full.width and one.y + (panels.PIXELS[one.size] if isinstance(one, panels.Words) else one.high) <= high, one


def test_what_the_carriers_hold_is_counted_up_to_what_is_needed_and_the_rest_is_still_to_buy(hauler):  # noqa: F811
    """The real lists of two sites and a made-up load: 1,200 t of steel and all the 515 t of polymers."""
    view = hauler.shows()
    left = sum(good.left for good in hauler.tracker.answer.goods)
    assert view.summary.startswith("{:,} t still to deliver".format(left))
    assert view.stock == panels.Stock(1715, left, left - 1715, -(-(left - 1715) // 784), 1, 1)
    # More of a good than is needed is not for the build.
    steel, polymers = (next(good for good in hauler.tracker.answer.goods if good.symbol == one) for one in ("steel", "polymers"))
    polymers.carrier = 5000
    assert hauler.shows().stock.held == 1715
    # What is in the ship is bought already; and no more of it than is still to buy.
    hauler.line("MarketBuy", {"Cargo": {"steel": 184, "polymers": 50}}, Type="steel", Count=184)
    assert hauler.shows().stock == view.stock._replace(to_buy=left - 1715 - 184, trips=-(-(left - 1715 - 184) // 784))
    # The same hold as the trips of the whole, whatever they fly now.
    hauler.line("Loadout", {"Cargo": {}, "CargoCapacity": 8})
    assert hauler.shows().stock.trips == view.stock.trips
    for good in hauler.tracker.answer.goods:
        good.carrier = None
    assert hauler.shows().stock is None and steel.to_buy


def test_goods_on_their_way_from_the_carrier_are_not_counted_twice(hauler):  # noqa: F811
    before = hauler.shows().stock
    hauler.dock(MY_CARRIER)
    hauler.line("CargoTransfer", {"Cargo": {"steel": 784}}, Transfers=[{"Type": "steel", "Count": 784, "Direction": "toship"}])
    assert hauler.tracker.behind and hauler.shows().stock == before, "until ED-Finder knows that they left the carrier"
    hauler.tracker.behind = False
    assert hauler.shows().stock.to_buy < before.to_buy


@pytest.mark.parametrize("stock, said", [
    (STOCK, ["On your carriers for the builds", "14,322 t", "Still to buy: 4,510 t", "4 trips"]),
    (panels.Stock(100, 200, 90, 1, 1, 1), ["On your carrier for the build", "100 t", "Still to buy: 90 t", "1 trip"]),
    (panels.Stock(100, 200, 90, None, 1, 2), ["On your carrier for the builds", "100 t", "Still to buy: 90 t"]),
    (panels.Stock(200, 200, 0, 0, 1, 1), ["On your carrier for the build", "200 t", "Nothing more to buy"])])
def test_how_full_they_are_is_said_in_plain_words_with_a_bar(stock, said):
    panel = panels.way_panel(panels.Way(stock=stock))
    assert [one.text for one in panel.items if isinstance(one, panels.Words)] == said
    track, full = (one for one in panel.items if isinstance(one, panels.Box))
    assert abs(full.wide / track.wide - stock.held / stock.left) < 0.01 and full.colour == panels.BLUE


def test_how_many_samples_are_on_board_is_ed_finders_count_and_what_this_game_wrote_since(two):
    two.unsold.told(MY_FID, {**told(312_000_000), "samples": 11})
    two.look()
    assert "On board: 11 samples" in words(two.screen, LEFT)
    two.say(*finished(), at="2026-12-26T12:16:50Z")
    two.look()
    assert "On board: 12 samples" in words(two.screen, LEFT)
    for count in (None, 0, True, "11"):
        two.unsold.told(MY_FID, {**told(312_000_000), "samples": count})
        two.look()
        assert "Samples on board" in words(two.screen, LEFT), count
    two.unsold.told(MY_FID, {**told(99_000_000, "2026-12-26T12:20:00+00:00"), "samples": 3})
    two.look()
    assert not any("board" in one for one in words(two.screen, LEFT))
    assert two.unsold.number(None) is None


# -- exploring, or hauling ------------------------------------------------------------------------------


DELIVERED = line("ColonisationContribution", at="2026-12-26T12:17:00Z")
HAULING = ["On your carriers for the builds", "14,322 t"]


def test_what_they_did_last_says_it_and_not_the_system_they_are_in(two):
    a_build(two.view, stock=STOCK)

    def hauls():
        two.look()
        left = words(two.screen, LEFT)
        stock, why = "On your carriers for the builds" in left, "Stratum Tectonicas on A 2, 88% chance" in left
        # Never both, and the next system is there in both.
        assert stock is not why and "Next: Achenar" in left
        return stock
    assert not hauls(), "they used the full spectrum scanner"
    two.say(DELIVERED, at=DELIVERED["timestamp"])
    assert hauls()
    # A hauler's whole way, past planets with life, the site's own among them: nothing of it changes the panel.
    for number, entry in enumerate((jumped(), jumped(HOME_ADDRESS, name=HOME), near(2), {**planet("A 1", 1)[1], "ScanType": "AutoScan"}, line("Docked", MarketID=5),
                                    lines.honk(2), line("Undocked"), line("Music"), {**planet("A 2", 2)[1], "ScanType": "NavBeaconDetail"})):
        two.say(entry, at="2026-12-26T12:18:%02dZ" % number)
        assert hauls(), entry["event"]
    # They look at a body, map a planet or take a sample: they explore.
    two.say({**planet("A 1", 1)[1], "ScanType": "Detailed"}, at="2026-12-26T12:19:00Z")
    assert not hauls()
    two.say(line("ColonisationConstructionDepot"), at="2026-12-26T12:19:30Z")
    assert hauls()
    two.say(mapped(2, "Stratum"), at="2026-12-26T12:20:00Z")
    assert not hauls()
    two.say(line("MarketBuy"), at="2026-12-26T12:21:00Z")
    assert hauls()
    two.say(sampled(2, "Stratum", "Log"), at="2026-12-26T12:22:00Z")
    assert not hauls()
    # What goes into the SRV or out of it is no hauling, nor what nobody can read; what goes to a carrier, and from one where they are docked, is.
    for number, (moved, hauled) in enumerate(((["tosrv"], False), (["toship"], False), ([], False), (None, False), (["tocarrier"], True))):
        two.say(line("CargoTransfer", Transfers=[{"Type": "drones", "Count": 1, "Direction": one} for one in moved] if moved is not None else None), at="2026-12-26T12:22:1%dZ" % number)
        assert hauls() is hauled, moved
    two.say(sampled(2, "Stratum", "Log"), line("Docked"), at="2026-12-26T12:22:30Z")
    for moved, hauled in (("tosrv", False), ("toship", True)):
        two.say(line("CargoTransfer", Transfers=[{"Direction": moved}]), at="2026-12-26T12:23:00Z")
        assert hauls() is hauled, moved
    # A journal that is read once more, from its start, changes nothing.
    two.say(sampled(2, "Stratum", "Log"), at="2026-12-26T12:22:00Z")
    assert hauls()


def test_stops_to_buy_at_that_they_follow_say_that_they_haul(two):
    a_build(two.view, stock=STOCK, mark="", stop=BUYING)
    two.target.now = None
    two.trip(a_list())
    two.look()
    assert words(two.screen, LEFT)[0] == "Next stop 2 of 3: Dawes Hub" and set(HAULING) <= set(words(two.screen, LEFT))
    # A list that waits while they explore gives way to the next target, and is there where there is none.
    two.trip(a_list(shopping=False))
    two.target.now = (HOME_ADDRESS, "Achenar", "4 jumps", False)
    two.look()
    left = words(two.screen, LEFT)
    assert left[:2] == ["Next: Achenar", "4 jumps"] and "Next stop 2 of 3: Dawes Hub" not in left and not set(HAULING) & set(left)
    two.target.now = None
    two.look()
    assert words(two.screen, LEFT)[0] == "Next stop 2 of 3: Dawes Hub"


def test_on_a_trip_its_stop_leads_and_no_target_is_named(two):
    two.target.now = None
    two.trip(a_trip(route.Said("Next stop 2 of 5: Sol · 3 jumps", "", "Stratum Tectonicas on A 2", "Sol")))
    two.look()
    assert words(two.screen, LEFT)[:2] == ["Next stop 2 of 5: Sol · 3 jumps", "Stratum Tectonicas on A 2"]
    assert not any("stop" in one for one in words(two.screen))


def test_where_nothing_says_it_a_next_system_does(two):
    two.evenings.each.clear()
    a_build(two.view, stock=STOCK)
    two.look()
    assert "Stratum Tectonicas on A 2, 88% chance" in words(two.screen, LEFT) and not set(HAULING) & set(words(two.screen, LEFT))
    two.target.now = None
    two.look()
    assert words(two.screen, LEFT)[:2] == HAULING


def test_the_build_docked_at_last_that_is_not_theirs_has_no_carriers_goods(two):
    two.say(DELIVERED, at=DELIVERED["timestamp"])
    a_build(two.view, stock=STOCK, other=True)
    two.look()
    assert not set(HAULING) & set(words(two.screen, LEFT))


def test_the_lines_that_say_that_they_explore_are_those_a_list_waits_for():
    assert way.EXPLORES == set(route.EXPLORES) and not way.HAULS & way.EXPLORES and not way.BY_ITSELF & way.EXPLORES
    # A stay at a building site says that they haul, and not that anybody is at the keys.
    assert way.BY_ITSELF & way.HAULS == {"ColonisationConstructionDepot"}


# -- this evening -------------------------------------------------------------------------------------------


def evening(two):
    two.look()
    left = words(two.screen, LEFT)
    found = [number for number, one in enumerate(left) if one.startswith("This evening")]
    assert len(found) <= 1
    return tuple(left[found[0]:found[0] + 2]) if found else None


DIED = line("Died", "2026-12-26T12:40:00Z")


def sale(at, *species, value=19_010_800, bonus=76_043_200):
    return line("SellOrganicData", at, BioData=[{"Species": "$Codex_Ent_%s_Name;" % one, "Value": value, "Bonus": bonus} for one in species])


def test_it_comes_with_the_first_finished_sample_and_counts_what_each_pays(two):
    assert evening(two) is None
    two.say(mapped(2, "Stratum", "Bacterium"), sampled(2, "Stratum", "Log"), sampled(2, "Stratum", "Sample"), sampled(2, "Stratum", "Sample"))
    assert evening(two) is None, "three are taken, and the game has not written that it is finished"
    two.say(done())
    assert evening(two) == ("This evening: 1 sample", "95 M")
    two.say(done("Bacterium"))
    assert evening(two) == ("This evening: 2 samples", "103 M")
    # The same lines once more, as when the game begins its journal anew.
    two.say(*finished(), done("Bacterium"))
    assert evening(two) == ("This evening: 2 samples", "103 M")


def test_a_sale_leaves_it_at_what_was_paid_and_a_death_takes_what_was_not_sold(two):
    two.say(*finished(), done("Bacterium"))
    # The bonus was not paid: somebody had sold there first.
    sold = sale("2026-12-26T12:30:00Z", "Stratum_07", bonus=0)
    two.say(sold, at=sold["timestamp"])
    assert evening(two) == ("This evening: 2 samples", "27 M")
    two.say(DIED, at=DIED["timestamp"])
    assert evening(two) == ("This evening: 1 sample", "19 M")
    # Read again neither takes what was sampled after it.
    two.say(done(number=1), at="2026-12-26T12:50:00Z")
    two.say(sold, at=sold["timestamp"])
    two.say(DIED, at=DIED["timestamp"])
    assert evening(two)[0] == "This evening: 2 samples"
    two.say(line("Died"), at="2026-12-26T12:55:00Z")
    assert evening(two) == ("This evening: 1 sample", "19 M")


def test_with_all_of_it_lost_nothing_is_said(two):
    two.say(*finished())
    two.say(DIED, at=DIED["timestamp"])
    assert evening(two) is None


def evenings(now="2026-12-26T12:16:45Z"):
    return way.Evenings(now=lambda: way.seconds_of(now))


def sample(at, body=2, species="Stratum_07"):
    return line("ScanOrganic", at, ScanType="Analyse", SystemAddress=HOME_ADDRESS, Body=body, Genus="$Codex_Ent_Stratum_Genus_Name;", Species="$Codex_Ent_%s_Name;" % species)


def test_it_begins_anew_after_four_hours_without_play_and_not_at_midnight():
    one = evenings("2026-12-27T01:10:00Z")
    for at in ("2026-12-26T18:00:00Z", "2026-12-26T21:59:00Z"):
        one.line(MY_FID, sample(at), 10_000_000)
    assert one.said(MY_FID) == ("This evening: 2 samples", "20 M"), "3 hours and 59 minutes later"
    one.line(MY_FID, sample("2026-12-27T01:00:00Z"), 10_000_000)
    assert one.said(MY_FID) == ("This evening: 3 samples", "30 M"), "past midnight it is the same evening"
    one.now = lambda: way.seconds_of("2026-12-27T19:00:00Z")
    assert one.said(MY_FID) is None, "it is over, though nothing was played since"
    one.line(MY_FID, line("LoadGame", "2026-12-27T19:00:00Z"), 0)
    assert one.said(MY_FID) is None
    one.line(MY_FID, sample("2026-12-27T19:30:00Z"), 10_000_000)
    assert one.said(MY_FID) == ("This evening: 1 sample", "10 M")
    # A line of the evening before, read late, does not bring it back.
    one.line(MY_FID, sample("2026-12-26T20:00:00Z", body=9), 10_000_000)
    assert one.said(MY_FID) == ("This evening: 1 sample", "10 M")


def test_a_ship_left_standing_overnight_is_not_play():
    one = evenings("2026-12-27T18:10:00Z")
    one.line(MY_FID, sample("2026-12-26T22:00:00Z"), 10_000_000)
    for hour in range(23, 42):
        for kind in sorted(way.BY_ITSELF):
            one.line(MY_FID, line(kind, "2026-12-%02dT%02d:00:00Z" % (26 + hour // 24, hour % 24)), 0)
    one.line(MY_FID, sample("2026-12-27T18:00:00Z"), 10_000_000)
    assert one.said(MY_FID) == ("This evening: 1 sample", "10 M")


def test_two_commanders_on_one_pc_have_an_evening_each(two):
    two.life.follow(MY_FID)
    two.say(*finished())
    for entry in (*THE_SYSTEM, *finished(1), {**DIED, "timestamp": AT}):
        two.life.line(OTHER_FID, {**entry, "timestamp": AT})
    assert evening(two) == ("This evening: 1 sample", "95 M"), "the other's death took nothing of this one's"
    two.life.follow(OTHER_FID)
    assert evening(two) is None
    two.life.line(OTHER_FID, {**sampled(1, "Bacterium", "Analyse"), "timestamp": AT})
    assert evening(two)[0] == "This evening: 1 sample"
    assert two.evenings.hauls(OTHER_FID) is False and two.evenings.hauls(None) is None


def test_the_oldest_of_a_species_is_sold_first_also_one_of_an_earlier_evening():
    one = evenings("2026-12-27T19:10:00Z")
    one.line(MY_FID, sample("2026-12-26T18:00:00Z"), 10_000_000)
    one.line(MY_FID, sample("2026-12-27T18:00:00Z"), 10_000_000)
    one.line(MY_FID, sale("2026-12-27T18:30:00Z", "Stratum_07", value=5, bonus=5), 0)
    assert one.said(MY_FID) == ("This evening: 1 sample", "10 M")
    one.line(MY_FID, line("Died", "2026-12-27T18:40:00Z"), 0)
    assert one.said(MY_FID) is None


def test_a_sale_that_is_read_twice_sells_no_other():
    one = evenings("2026-12-26T20:00:00Z")
    for body in (1, 2):
        one.line(MY_FID, sample("2026-12-26T18:00:00Z", body), 10_000_000)
    for _ in range(2):
        one.line(MY_FID, sale("2026-12-26T18:30:00Z", "Stratum_07", value=5_000_000, bonus=0), 0)
    assert one.said(MY_FID) == ("This evening: 2 samples", "15 M")


def test_without_a_price_for_one_of_them_there_is_no_sum():
    one = evenings()
    one.line(MY_FID, sample(AT), 10_000_000)
    one.line(MY_FID, sample(AT, 3, "Nobody_Knows"), 0)
    assert one.said(MY_FID) == ("This evening: 2 samples", "")


@pytest.mark.parametrize("entry", [{}, {"event": "ScanOrganic", "ScanType": "Analyse"}, line("SellOrganicData"), line("SellOrganicData", BioData=[None, {}, {"Species": 5}]),
                                   line("SellOrganicData", BioData=[{"Species": "$Codex_Ent_Stratum_07_Name;", "Value": "a lot"}])])
def test_a_line_that_cannot_be_read_changes_nothing(entry):
    one = evenings()
    one.line(MY_FID, sample(AT), 10_000_000)
    one.line(MY_FID, entry, 0)
    assert one.said(MY_FID) == ("This evening: 1 sample", "10 M")


def test_after_edmc_is_started_again_it_is_what_it_was_however_often_the_game_was(tmp_path):
    """Six starts of the game in one evening, hours ago, and an evening before: the newest three alone would
    not have all of it. And the file the game is writing now."""
    now = way.seconds_of("2026-12-26T23:00:00Z")
    at = ["2026-12-25T20:00:00Z", *("2026-12-26T%02d:00:00Z" % hour for hour in range(14, 20)), "2026-12-26T22:59:00Z"]
    for number, when in enumerate(at):
        path = tmp_path / ("Journal.%s.01.log" % when[:-1].replace(":", "").replace("-", "-"))
        system = [{**one, "timestamp": when} for one in (jumped(HOME_ADDRESS, name=HOME), *planet("A 1", number + 1, life=2), done(number=number + 1))]
        write(path, *({**one, "timestamp": when} for one in loaded(MY_FID)) if isinstance(loaded(MY_FID), list) else (loaded(MY_FID),), *system)
        os.utime(path, (way.seconds_of(when), way.seconds_of(when)))
    counted = []
    for _ in range(2):
        out, _said = sender(types.SimpleNamespace(post=None))
        out.life = plugin.Life()
        found = way.Evenings(now=lambda: now)
        out.life.on_line = found.line
        follower = plugin.Follower(lambda: tmp_path, out, clock=lambda: now)
        follower.look()
        follower.look()
        counted.append(found.said(MY_FID))
    assert counted == [("This evening: 7 samples", "665 M")] * 2


# -- the whole plugin -------------------------------------------------------------------------------------------


def test_the_plugin_hands_it_what_edmc_says_and_starts_it_with_the_others(edmc, monkeypatch, tmp_path):  # noqa: F811
    """The plugin of the download, started as EDMC starts it."""
    whole, config = Whole(edmc()), FakeConfig()
    config.default_journal_dir = str(tmp_path)
    monkeypatch.setitem(sys.modules, "config", types.SimpleNamespace(config=config))
    monkeypatch.setitem(sys.modules, "timeout_session", types.SimpleNamespace(new_session=lambda: None))
    whole.plugin_start3(str(edmc.folder))
    try:
        here, second = whole.wiring._over, whole.wiring._over.way
        assert second.first is here and not second.ticked() and not second.begun and second.way_told == whole.wiring._over_way
        here.beside.begin()
        assert second.begun and second.free() and whole.wiring._life.on_line == whole.wiring._evenings.line
        whole.dashboard_entry("Test Commander One", False, {"Flags": FLYING, "GuiFocus": 6})
        assert not second.free() and second.wake.is_set()
        # A file that cannot be read stops nothing.
        monkeypatch.setattr(whole.wiring, "_seat", types.SimpleNamespace(status=lambda entry: 1 / 0))
        whole.dashboard_entry("Test Commander One", False, {"Flags": FLYING})
    finally:
        whole.plugin_stop()
    assert second.stopping.is_set()


def test_ok_keeps_the_box_on_this_pc_and_nothing_else_of_it(two, monkeypatch):
    page, config = plugin.having("_save_all")[0], FakeConfig()
    two.choices.pop(two.second.on_setting)
    monkeypatch.setattr(page, "_save_settings", lambda: None)
    monkeypatch.setattr(page, "_show_this_pc", lambda: None)
    for name in ("_srv", "_this_pc"):
        monkeypatch.setattr(plugin.wiring, name, None)
    monkeypatch.setattr(page, "_ui", {"way_var": types.SimpleNamespace(get=lambda: 1)})
    monkeypatch.setattr(plugin.wiring, "_config", lambda: config)
    before = dict(two.choices)
    page.prefs_changed("Test Commander One", False)
    assert two.second.ticked() and dict(two.choices) == {**before, "edfinder_way_over_game": "yes"}
    monkeypatch.setattr(page, "_ui", {"way_var": types.SimpleNamespace(get=lambda: 0)})
    page.prefs_changed("Test Commander One", False)
    assert not two.second.ticked()


def test_the_guide_and_the_words_in_full_tell_of_it():
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    for said in (plugin.DRAW_WAY, "four hours without play", "**This evening**", "**Second panel: up a bit**", "on this PC only"):
        assert said in guide, said
    assert (plugin.DRAW_WAY, plugin.DRAW_WAY_MEANS) in plugin.in_full() and "Nothing more is sent or asked for it." in plugin.DRAW_WAY_MEANS
