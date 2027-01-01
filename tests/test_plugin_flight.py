"""The route plotted in the game, in the plugin (apps/edmc-plugin/EDFinder/edfinder_flight.py): the
jumps that are left of it, where the plugin says how far the next system is.

What must hold: the count is the plotted route's only where that ends in the system that is named,
and it falls with each jump; with no route, off it, after it was cleared or where it ends elsewhere
the figure is what it was before, worked out from the ship's range; there is never a second figure;
and nothing of it is sent or can hold up the rest.

The lines are MADE UP in the shape of Frontier's journal manual (NavRoute.json, NavRouteClear) and of
what EDMC hands over with a line (``state["NavRoute"]``, its monitor.py); the systems are real and
nobody's route. The game and a real EDMC are not tested.
"""
from __future__ import annotations

import types

import pytest

from tests.test_edmc_plugin import MY_FID, jumped, plugin
from tests.test_my_route import STOPS
from tests.test_plugin_over_here import here  # noqa: F401 - fixtures
from tests.test_plugin_route import ACHENAR, SOL, TRIP, Pilot, builder, tripper  # noqa: F401 - fixtures
from tests.test_plugin_targets import FIRST, HOME, Pilot as Explorer, hold_the_order, site  # noqa: F401 - fixtures

WOLF_359, LP_634_1, ELSEWHERE = 23, 6131166483162, 77


def route_json(*systems, at="2026-12-22T10:00:00Z", kind="NavRoute") -> dict:
    """NavRoute.json, as EDMC reads it."""
    return {"timestamp": at, "event": kind, "Route": [
        {"StarSystem": "System %d" % system, "SystemAddress": system, "StarPos": [float(place), 0.0, 0.0], "StarClass": "K"}
        for place, system in enumerate(systems)]}


CLEAR = {"timestamp": "2026-12-22T10:05:00Z", "event": "NavRouteClear"}


@pytest.fixture
def flight():
    told = []
    one = plugin.Flight(lambda: told.append(one.left))
    one.told_of = told
    return one


def test_the_jumps_left_are_counted_and_fall_with_each_jump(flight):
    route = route_json(1, 2, 3, ACHENAR)
    flight.entry({"event": "NavRoute"}, {"NavRoute": route}, 1)
    assert flight.jumps_to(ACHENAR) == 3 and flight.jumps_to(3) is None, "only to where it ends"
    for now, left in ((2, 2), (3, 1), (ACHENAR, None)):
        flight.entry(jumped(now), {"NavRoute": route}, now)
        assert flight.jumps_to(ACHENAR) == left
    assert flight.told_of == [(ACHENAR, 3), (ACHENAR, 2), (ACHENAR, 1), None]
    # A line that changes nothing of it wakes nobody.
    flight.entry({"event": "Music"}, {"NavRoute": route}, ACHENAR)
    assert len(flight.told_of) == 4


def test_off_the_route_nothing_is_counted_and_back_on_it_again(flight):
    route = route_json(1, 2, 3, ACHENAR)
    flight.entry(jumped(ELSEWHERE), {"NavRoute": route}, ELSEWHERE)
    assert flight.jumps_to(ACHENAR) is None
    flight.entry(jumped(2), {"NavRoute": route}, 2)
    assert flight.jumps_to(ACHENAR) == 2
    flight.entry({"event": "Music"}, {"NavRoute": route}, None)
    assert flight.jumps_to(ACHENAR) is None


def test_a_route_that_was_cleared_is_gone_though_edmc_keeps_it(flight):
    route = route_json(1, 2, ACHENAR)
    flight.entry({"event": "NavRoute"}, {"NavRoute": route}, 1)
    flight.entry(CLEAR, {"NavRoute": route}, 1)
    assert flight.jumps_to(ACHENAR) is None
    flight.entry({"event": "Music"}, {"NavRoute": route}, 1)
    assert flight.jumps_to(ACHENAR) is None, "EDMC hands the old one over with every line"
    # EDMC could not read the new file yet: the old one does not come back for that.
    flight.entry({"event": "NavRoute"}, {"NavRoute": route}, 1)
    assert flight.jumps_to(ACHENAR) is None
    flight.entry({"event": "Music"}, {"NavRoute": route_json(1, 2, ACHENAR, at="2026-12-22T10:06:00Z")}, 1)
    assert flight.jumps_to(ACHENAR) == 2


@pytest.mark.parametrize("told", [
    None, 5, {}, {"event": "NavRoute"}, {"event": "NavRoute", "Route": 5}, {"event": "NavRoute", "Route": []}, {"event": "NavRoute", "Route": [5]},
    {"event": "NavRoute", "Route": [{"SystemAddress": "1"}, {"SystemAddress": ACHENAR}]}, route_json(1, ACHENAR, kind="NavRouteClear"),
    {"event": "NavRoute", "Route": [{"SystemAddress": True}, {"SystemAddress": ACHENAR}]}], ids=str)
def test_what_is_no_route_says_nothing(flight, told):
    flight.entry({"event": "Music"}, {"NavRoute": told}, 1)
    assert flight.jumps_to(ACHENAR) is None and flight.told_of == []
    for entry, state in ((None, {"NavRoute": told}), ({}, None), ([], [])):
        flight.entry(entry, state, 1)
    assert flight.left is None


# -- where it is said ---------------------------------------------------------------------------


def test_the_next_target_has_the_plotted_count_in_place_of_the_one_worked_out(site):  # noqa: F811
    explorer = Explorer(site)
    explorer.jump(HOME)
    explorer.target.one_round()
    stop = explorer.target._next()
    worked_out = explorer.target.in_short()[2]
    assert worked_out.endswith(("jump", "jumps")) and worked_out != "9 jumps" and worked_out in explorer.target.view().lines[-1]
    plotted = {}
    explorer.target.plotted = plotted.get
    assert explorer.target.in_short()[2] == worked_out, "no route, or one that ends elsewhere"
    plotted[stop.system] = 9
    last = explorer.target.view().lines[-1]
    assert explorer.target.in_short()[2] == "9 jumps" and last.startswith("9 jumps · ") and last.count("jump") == 1
    plotted[stop.system] = 1
    assert explorer.target.in_short()[2] == "1 jump"


def test_a_trips_stop_has_it_behind_its_name_until_they_are_there(tripper):  # noqa: F811
    before, seen = tripper.lines(), tripper.route.seen()
    plotted = {ACHENAR: 3}
    tripper.route.plotted = plotted.get
    assert tripper.lines() == ["Next stop 1 of 2: Achenar · 3 jumps", *before[1:]] and tripper.route.seen() != seen
    assert tripper.route.said().system == "Achenar", "the name that is copied has no figure in it"
    seen = tripper.route.seen()
    plotted[ACHENAR] = 1
    assert tripper.lines()[0] == "Next stop 1 of 2: Achenar · 1 jump" and tripper.route.seen() != seen, "the windows draw it again"
    tripper.line("FSDJump", SystemAddress=ACHENAR)
    assert tripper.lines()[0] == "At stop 1 of 2: Achenar"
    plotted.clear()
    tripper.route.next()
    assert tripper.lines() == ["Next stop 2 of 2: Sol"]


def test_a_stop_to_buy_at_has_it_beside_its_system(builder):  # noqa: F811
    stop = builder.route.route.stops[0]
    plotted = {stop.id64: 4}
    builder.route.plotted = plotted.get
    assert builder.lines()[0] == "Next stop 1 of %d: %s" % (len(builder.route.route.stops), stop.station) and builder.lines()[1] == "%s · 4 jumps" % stop.system
    one = plugin.route.Stop({**STOPS[0], "arrival_ls": 124809}, "buying")
    assert one.where("4 jumps") == "%s · 4 jumps · 124,809 ls from its star" % one.system
    # With goods on board for the place they are for, it is that one's.
    to = next(one for one in builder.route.route.stops if one.brings)
    builder.dock(stop.market)
    builder.buy(0, tonnes=5)
    builder.line("Undocked")
    plotted.update({stop.id64: 4, to.id64: 2})
    assert builder.lines()[:2] == ["Bring the goods to %s" % to.station, "%s · 2 jumps" % to.system]


def test_a_far_stops_line_is_read_to_its_end_and_a_near_ones_is_one_row(builder):  # noqa: F811
    """A long name, the jumps and the way from the star: cut, it ended in "12,000 ls f…"."""
    panels, over = plugin.having("system_panel")[0], plugin.over_game
    builder.route.route.stops[0].system = "Synuefe AA-A c1-2"
    builder.route.plotted = lambda system: 3

    def rows(arrival):
        builder.route.route.stops[0].arrival = arrival
        said = builder.route.said()
        view = plugin.tracker.View()
        view.stop = said
        plain = [text for name, (text, *_) in over.lines_of(view, over.Place()).items() if "where" in name]
        drawn = panels.build_panel(view)
        words = [item.text for item in drawn.items if hasattr(item, "text")]
        first = next(number for number, text in enumerate(words) if text.startswith("Synuefe"))
        return said.where, words[first:first + len(plain)], plain, drawn.y
    near, far = rows(325), rows(12_000)
    assert near[:3] == ("Synuefe AA-A c1-2 · 3 jumps", ["Synuefe AA-A c1-2 · 3 jumps"], ["Synuefe AA-A c1-2 · 3 jumps"])
    assert far[0] == "Synuefe AA-A c1-2 · 3 jumps · 12,000 ls from its star"
    assert " ".join(far[1]) == " ".join(far[2]) == far[0] and len(far[1]) == 2
    assert far[3] == near[3] + panels.ROW, "one row more, and only where it is needed"
    # A trip's stop has it behind its name: the older overlay's line too is read to its end.
    view = plugin.tracker.View()
    view.stop = plugin.route.Said("Next stop 2 of 5: Synuefe AA-A c1-2 · 13 jumps", system="Synuefe AA-A c1-2")
    assert " ".join(text for text, *_ in over.lines_of(view, over.Place()).values()) == view.stop.title


def test_edmcs_lines_bring_it_to_the_window_and_the_panel(here, monkeypatch):  # noqa: F811
    """Through EDMC's own hook; the game's beta says nothing."""
    woken = []
    flight = plugin.Flight(lambda: woken.append(True))
    monkeypatch.setattr(plugin.wiring, "_flight", flight)
    monkeypatch.setattr(plugin.wiring, "_where", {})
    for name in ("_srv", "_tracker", "_over"):
        monkeypatch.setattr(plugin.wiring, name, None)
    here.target.follow = lambda fid: None
    state = {"FID": MY_FID, "NavRoute": route_json(SOL, WOLF_359, LP_634_1)}
    plugin.journal_entry("Test Commander One", True, "Sol", None, jumped(SOL, name="Sol"), state)
    assert flight.jumps_to(LP_634_1) is None
    plugin.journal_entry("Test Commander One", False, "Sol", None, jumped(SOL, name="Sol"), state)
    assert flight.jumps_to(LP_634_1) == 2 and woken == [True]
    plugin.journal_entry("Test Commander One", False, "Wolf 359", None, jumped(WOLF_359, name="Wolf 359"), state)
    assert flight.jumps_to(LP_634_1) == 1

    def breaks(*_):
        raise RuntimeError("broken")
    monkeypatch.setattr(plugin.wiring, "_flight", types.SimpleNamespace(entry=breaks))
    assert plugin.journal_entry("Test Commander One", False, "Sol", None, jumped(SOL, name="Sol"), state) is None
    assert plugin.wiring._where["name"] == "Sol"
