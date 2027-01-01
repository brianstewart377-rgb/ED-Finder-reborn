"""That the fuel does not last until a star that gives some, in the plugin
(apps/edmc-plugin/EDFinder/edfinder_flight.py).

What must hold: it is said where the tank does not last until the next star of the plotted route that a
fuel scoop fills it at, and not at every brown dwarf; nowhere else is anything said: not while the tank
lasts, not where this star and the next both give fuel, not before a jump of this ship was measured, not
of a ship without a scoop, and not once the tank is full. What a jump burns is never reckoned too low.

The lines are MADE UP in the shape of Frontier's journal manual (FSDJump, FuelScoop, NavRoute.json,
Status.json) and of what EDMC hands over with them (``state``); what the jumps burn follows the game's own
rule, for a made-up ship. The stars ahead are made up too. The game, a real EDMC and a real overlay are not
tested.
"""
from __future__ import annotations

import types

import pytest

from tests.test_edmc_plugin import plugin
from tests.test_plugin_over_game import overlay  # noqa: F401 - fixture
from tests.test_plugin_panels import a_build, flying, modern, words  # noqa: F401 - fixtures
from tests.test_plugin_over_here import both, game, hauler, here, site  # noqa: F401 - fixtures

flight = plugin.having("Burnt")[0]
SHIP = {"FID": "F1000021", "ShipID": 7, "UnladenMass": 400.0, "MaxJumpRange": 62.0, "FuelCapacity": {"Main": 32.0, "Reserve": 0.6},
        "Cargo": {}, "Modules": {"FrameShiftDrive": {"Item": "int_hyperdrive_overcharge_size6_class5"},
                                 "Slot02_Size6": {"Item": "int_fuelscoop_size6_class5"}}}
IN_SHIP, IN_SRV = 1 << 24, 1 << 26


def burns(far, tonnes, power=2.6, dry=400.0) -> float:
    """8 tonnes for 62 light years with 8 tonnes in the tank: by the game's rule."""
    return 8.0 * (far * (dry + tonnes) / (62.0 * 408.0)) ** power


class Way:
    """A commander on a route of stars with so many light years between each two."""

    def __init__(self, stars, far=50.0, tonnes=32.0, ship=SHIP, power=2.6):
        self.said, self.notes = [], []
        self.flight = plugin.Flight(fuel_changed=lambda: self.said.append(self.flight.fuel))
        self.flight.on_note = self.notes.append
        self.route = {"timestamp": "2026-12-22T10:00:00Z", "event": "NavRoute", "Route": [
            {"StarSystem": "S %d" % number, "SystemAddress": number, "StarPos": [number * far, 0.0, 0.0], "StarClass": star}
            for number, star in enumerate(stars)]}
        self.tonnes, self.far, self.at, self.ship, self.power, self.minute = tonnes, far, 0, ship, power, 0
        # One jump before it, for what the ship burns.
        self.measure()
        self.line("NavRoute")

    def measure(self, far=45.0, **more):
        used = burns(far, self.tonnes, self.power)
        self.line("FSDJump", JumpDist=far, FuelUsed=used, FuelLevel=self.tonnes, **more)

    def line(self, kind, **more):
        self.minute += 1
        self.flight.entry({"timestamp": "2026-12-22T10:%02d:00Z" % self.minute, "event": kind, **more}, {**self.ship, "NavRoute": self.route}, self.at)

    def jump(self):
        used = burns(self.far, self.tonnes, self.power)
        assert used <= self.tonnes, "it cannot be jumped"
        self.at, self.tonnes = self.at + 1, self.tonnes - used
        self.line("FSDJump", JumpDist=self.far, FuelUsed=used, FuelLevel=self.tonnes)
        return self.fuel

    def status(self, tonnes, flags=IN_SHIP, at=None):
        self.tonnes = tonnes
        self.flight.status({"timestamp": at or "2026-12-22T10:%02d:30Z" % self.minute, "Flags": flags, "Fuel": {"FuelMain": tonnes, "FuelReservoir": 0.5}})
        return self.fuel

    @property
    def fuel(self):
        return self.flight.fuel


def test_a_brown_dwarf_within_reach_is_nothing_to_say():
    way = Way("KLTYKK")
    for _ in range(4):
        assert way.jump() is None
    assert way.said == way.notes == []


def test_where_the_tank_does_not_last_past_the_stars_that_give_none():
    """About 4.9 tonnes a jump: 12 do for two."""
    way = Way(["K", "L", "T", "TTS", "G_WhiteSuperGiant", "K"], tonnes=12.0)
    assert way.fuel == (flight.SCOOP, 3, 2)
    assert way.fuel.line() == "Scoop fuel here. No fuel at the next 3 stars on your route, and yours lasts for 2 jumps"
    assert way.fuel.short() == "Scoop here: no fuel at the next 3 stars"
    assert [(note.title, note.words, note.colour) for note in way.notes] == [
        ("Scoop fuel here", "No fuel at the next 3 stars on your route, and yours lasts for 2 jumps", plugin.having("RED")[0].RED)]
    # It goes as the tank fills, by Status.json: with enough for four jumps, not before.
    assert way.status(13.0) == (flight.SCOOP, 3, 2) and way.status(16.0) == (flight.SCOOP, 3, 3) and way.status(23.0) is None
    assert len(way.notes) == 1 and way.said == [(flight.SCOOP, 3, 2), (flight.SCOOP, 3, 3), None]


def test_at_a_star_that_gives_none_it_says_to_plot_to_a_nearer_one():
    way = Way("KLLLK", tonnes=32.0)
    assert way.fuel is None and way.jump() is None
    way.status(8.0)
    assert way.fuel == (flight.SHORT, 2, 1)
    assert way.fuel.line() == ("Not enough fuel for your route. No fuel here or at the next 2 stars, and yours lasts for 1 jump. "
                               "Plot to a nearer star that gives fuel: class K, G, B, F, O, A or M")
    assert way.fuel.short() == "Fuel: 1 jump, none at next 2 stars"
    assert way.status(3.0) == (flight.SHORT, 2, 0) and "yours does not last for one jump" in way.fuel.words()


def test_where_the_very_next_star_gives_fuel_and_cannot_be_reached():
    way = Way("LKK", tonnes=3.0)
    assert way.fuel == (flight.SHORT, 0, 0) and way.fuel.short() == "Your fuel does not reach the next star"
    assert way.fuel.words().startswith("This star gives none, and yours does not reach the next one. Plot to a nearer star")
    # This star gives fuel too: nothing is lost, and the game says it on the next jump.
    assert Way("KKK", tonnes=3.0).fuel is None


def test_a_way_that_a_full_tank_does_not_do():
    way = Way("K" + "L" * 9 + "K")
    assert way.fuel[:2] == (flight.NEVER, 9) and 5 <= way.fuel.lasts <= 7
    assert way.fuel.line() == ("Not enough fuel for your route. No fuel at the next 9 stars on your route, and a full tank lasts for %d jumps. "
                               "Plot another way" % way.fuel.lasts)
    assert way.fuel.short() == "Full tank: %d jumps, none at next 9 stars" % way.fuel.lasts


def test_where_no_star_to_the_end_gives_fuel_the_end_is_what_counts():
    assert Way("KLL", tonnes=12.0).fuel is None, "two jumps, and fuel for two"
    way = Way("KLL", tonnes=7.0)
    assert way.fuel == (flight.SCOOP, 2, 1) and "at the next 2 stars" in way.fuel.short()
    way = Way("KL", tonnes=3.0)
    assert way.fuel.line() == "Scoop fuel here. No fuel at the next star on your route, and yours does not last for one jump"


@pytest.mark.parametrize("star, gives", [
    *((one, True) for one in ("K", "G", "B", "F", "O", "A", "M", "M_RedGiant", "K_OrangeGiant", "B_BlueWhiteSuperGiant")),
    *((one, False) for one in ("L", "T", "Y", "TTS", "AeBe", "DA", "N", "H", "W", "WC", "MS", "S", "C", "CN", "SupermassiveBlackHole"))])
def test_which_stars_give_fuel(star, gives):
    assert (Way(["K", star, "L", "K"], tonnes=7.0).fuel is None) is gives


@pytest.mark.parametrize("changes", [
    {"Modules": {"FrameShiftDrive": {"Item": "int_hyperdrive_size6_class5"}}}, {"Modules": None}, {"FuelCapacity": None},
    {"FuelCapacity": {"Main": None}}, {"UnladenMass": None}, {"MaxJumpRange": None}, {"Taxi": True}], ids=str)
def test_what_is_not_known_is_not_said(changes):
    """A ship with no fuel scoop among them."""
    way = Way("KLLLK", tonnes=7.0, ship={**SHIP, **changes})
    assert way.fuel is None and way.status(5.0) is None and way.notes == []


def test_nothing_before_a_jump_of_this_ship_was_measured():
    way = Way("KLLLK", tonnes=7.0)
    assert way.fuel is not None
    # Another ship, and the same with another drive in it.
    for other in ({"ShipID": 8}, {"MaxJumpRange": 40.0}):
        way.ship = {**SHIP, **other}
        way.line("Loadout")
        assert way.fuel is None and way.status(6.0) is None
        way.status(7.0)
        way.ship = SHIP
        way.line("Loadout")
        assert way.fuel is None
        way.measure()
        assert way.fuel is not None


def test_a_jump_that_was_stretched_is_not_measured():
    """With materials or a neutron star it burns far too little for its length."""
    for stretched in ({"far": 60.0, "BoostUsed": 4}, {"far": 200.0}):
        way = Way("KLLLK", tonnes=12.0)
        right = way.fuel
        for _ in range(8):
            far = stretched["far"]
            way.line("FSDJump", JumpDist=far, FuelUsed=1.0, FuelLevel=12.0, **{key: value for key, value in stretched.items() if key != "far"})
        assert way.fuel == right == (flight.SCOOP, 3, 2), stretched
    # One that neither the line nor its length tells is outvoted by the others.
    way = Way("KLLLK", tonnes=12.0)
    way.measure(44.0)
    way.line("FSDJump", JumpDist=50.0, FuelUsed=0.5, FuelLevel=12.0)
    assert way.fuel == (flight.SCOOP, 3, 2)


@pytest.mark.parametrize("power", [2.0, 2.15, 2.3, 2.45, 2.6, 2.75, 2.9])
@pytest.mark.parametrize("measured", [12.0, 30.0, 50.0, 61.0])
@pytest.mark.parametrize("far", [20.0, 50.0, 61.0])
def test_what_a_jump_burns_is_never_reckoned_too_low(power, measured, far):
    """Whichever drive it is: for the real rule's figure the reckoned one is as much or more, and a full tank weighs more."""
    for tonnes in (8.0, 32.0):
        one = flight.Burnt(measured * (400.0 + 8.0), burns(measured, 8.0, power))
        assert one.at_most(far * (400.0 + tonnes)) >= burns(far, tonnes, power) * (1 - 1e-9)
    # And for a jump as long as the one measured it is the figure itself.
    assert one.at_most(measured * 408.0) == pytest.approx(burns(measured, 8.0, power))


def size(number, **more) -> dict:
    """The same ship with a drive of another size in it."""
    drive = {"Item": "int_hyperdrive_overcharge_size%s_class5" % number}
    return {**SHIP, "Modules": {**SHIP["Modules"], "FrameShiftDrive": drive}, **more}


def after_hops(hop, stars, far, ship=SHIP, power=2.6, tonnes=32.0):
    """A route, after ten hops of so many light years from one target to the next."""
    way = Way(stars, far=far, ship=ship, power=power, tonnes=tonnes)
    way.route = None
    way.flight.burnt.clear()
    for _ in range(10):
        way.measure(hop)
    way.route = Way(stars, far=far).route
    way.notes.clear()
    way.line("NavRoute")
    return way


@pytest.mark.parametrize("hop", [5.0, 8.0, 12.0, 20.0, 30.0])
@pytest.mark.parametrize("stars, far", [("KLLK", 58.0), ("KLLLK", 58.0), ("KLLLK", 55.0)])
def test_after_short_hops_a_route_that_the_tank_does_is_nothing_to_say(hop, stars, far):
    way = after_hops(hop, stars, far)
    assert way.fuel is None
    for _ in range(len(stars) - 1):
        assert way.jump() is None
    assert way.notes == []
    # And one that it does not do is said as rightly, with the number of jumps that it is.
    way, done = after_hops(hop, "K" + "L" * 7 + "K", far), 0
    assert way.fuel[:2] == (flight.NEVER, 7)
    tonnes = 32.0
    while tonnes >= burns(far, tonnes):
        tonnes, done = tonnes - burns(far, tonnes), done + 1
    assert way.fuel.lasts == done


@pytest.mark.parametrize("number, power", [(2, 2.0), (3, 2.15), (4, 2.3), (5, 2.45), (6, 2.6), (7, 2.75), (8, None), ("x", None)])
def test_the_drives_size_says_the_power(number, power):
    assert flight.ship_in(size(number)).power == (None if power is None else pytest.approx(power))
    old = size(number)["Modules"]["FrameShiftDrive"]["Item"].replace("_overcharge", "")
    assert flight.power_of({"a": {"Item": old}, "b": 5}) == (None if power is None else pytest.approx(power))
    assert flight.power_of({"a": {"Item": "int_fuelscoop_size6_class5"}}) is None


@pytest.mark.parametrize("number", [8, "x"])
def test_where_the_power_is_not_known_a_hop_says_nothing_of_a_long_jump(number):
    """Reckoned with the greatest power from a hop, it would be several times too much."""
    way = after_hops(12.0, "KLLLK", 55.0, ship=size(number), power=2.9, tonnes=12.0)
    assert way.fuel is None and way.status(5.0) is None and way.notes == []
    way.tonnes = 12.0
    way.measure(40.0)
    assert way.fuel is not None


def test_goods_in_the_hold_weigh_too():
    assert Way("KLLK", tonnes=17.0).fuel is None
    heavy = Way("KLLK", tonnes=17.0)
    heavy.ship = {**SHIP, "Cargo": {"tritium": 100}}
    heavy.line("Cargo")
    assert heavy.fuel == (flight.SCOOP, 2, 2)


def test_a_route_with_a_jump_the_ship_cannot_make_says_nothing():
    """It was plotted to be stretched, or for another ship. One behind the next star that gives fuel does not matter."""
    way = Way("KLLLK", tonnes=7.0)
    way.route = {**way.route, "Route": [*way.route["Route"][:2], {**way.route["Route"][2], "StarPos": [300.0, 0, 0]}, *way.route["Route"][3:]]}
    way.line("Music")
    assert way.fuel is None
    way = Way("KLLKK", tonnes=7.0)
    way.route = {**way.route, "Route": [*way.route["Route"][:4], {**way.route["Route"][4], "StarPos": [900.0, 0, 0]}]}
    way.line("Music")
    assert way.fuel is not None
    for spoilt in ({"StarPos": None}, {"StarClass": None}, {"StarPos": [1, "x", 2]}):
        way.route = {**way.route, "Route": [{**one, **spoilt} for one in way.route["Route"]]}
        way.line("Music")
        assert way.fuel is None


def test_docked_a_full_tank_and_a_cleared_route_end_it():
    way = Way("KLLLK", tonnes=12.0)
    assert way.fuel is not None
    way.line("Docked", StationName="Test Port")
    assert way.fuel is None
    way.line("Undocked")
    assert way.fuel is not None and len(way.notes) == 1, "one note for a star"
    way.line("Location", Docked=True)
    assert way.fuel is None
    way.line("Undocked")
    way.line("NavRouteClear")
    assert way.fuel is None


def test_a_tank_as_full_as_it_gets_is_told_nothing_more():
    """Though by the sum it is a few drops short: the last of it goes into the small tank beside it."""
    short = 0
    for far in range(480, 560):
        way = Way("K" + "L" * 5 + "K", far=far / 10, tonnes=10.0)
        if way.flight._lasts(31.5, 6) < 6 <= way.flight._lasts(32.0, 6):
            short += 1
            assert way.status(30.0).kind == flight.SCOOP and way.status(31.5) is None, far
    assert short


def test_only_the_ships_own_reading_counts_and_none_from_before_the_last_jump():
    way = Way("KLLLK", tonnes=32.0)
    assert way.fuel is None
    for odd in ({"tonnes": 0.3, "flags": IN_SRV}, {"tonnes": 0.0}, {"tonnes": 7.0, "at": "2026-12-22T09:00:00Z"}):
        assert way.status(**odd) is None and way.flight.tonnes == 32.0, odd
    for odd in (None, {}, {"Flags": "x"}, {"Flags": IN_SHIP}, {"Flags": IN_SHIP, "Fuel": {"FuelMain": "x"}}):
        way.flight.status(odd)
    assert way.status(7.0) is not None
    way.line("FuelScoop", Scooped=25.0, Total=32.0)
    assert way.fuel is None


# -- where it is said ---------------------------------------------------------------------------


def panel_rows(panel) -> "list[str]":
    return [item.text for item in panel.items if hasattr(item, "text")]


@pytest.fixture
def warned(here, monkeypatch):  # noqa: F811
    way = Way("KLLLK", tonnes=12.0)
    monkeypatch.setattr(plugin.wiring, "_flight", way.flight)
    return way


def test_over_the_game_it_is_one_row_under_the_next_system(here, warned):  # noqa: F811
    panels, told = plugin.having("system_panel")[0], plugin.wiring._over_panel()
    rows = panel_rows(panels.system_panel(told))
    assert rows[rows.index("Next: Achenar"):][:3] == ["Next: Achenar", "2 jumps", "Scoop here: no fuel at the next 3 stars"]
    without = panels.system_panel(told._replace(fuel=""))
    assert panels.system_panel(told).y == without.y + panels.ROW, "one row higher, and only then"
    assert panel_rows(panels.system_panel(panels.Told(fuel="Scoop here: no fuel at the next 3 stars"))) == ["Scoop here: no fuel at the next 3 stars"]
    # The older overlay's line for it; and with the game shut none.
    assert plugin.wiring._over_here()[0][-1] == "Scoop here: no fuel at the next 3 stars"
    monkeypatched = plugin.wiring._game_runs
    plugin.wiring._game_runs = lambda: False
    assert plugin.wiring._over_panel().fuel == "" and plugin.wiring._fuel_warning() is None
    plugin.wiring._game_runs = monkeypatched


def test_each_wording_fits_its_place():
    """One row in the panel, and the note's own three."""
    panels = plugin.having("system_panel")[0]
    for kind, dry, lasts in ((flight.SCOOP, 12, 10), (flight.SHORT, 12, 10), (flight.SHORT, 0, 0), (flight.NEVER, 12, 10), (flight.SHORT, 2, 0)):
        fuel = plugin.Fuel(kind, dry, lasts)
        panel = panels.system_panel(panels.Told(after=("Achenar", "9 jumps"), fuel=fuel.short()))
        assert panel_rows(panel)[-1] == fuel.short()
        note = panels.note_panel(panels.Note(fuel.title(), fuel.words(), panels.RED))
        assert " ".join(panel_rows(note)) == "%s %s" % (fuel.title(), fuel.words())


def test_the_builds_panel_has_it_too():
    panels = plugin.having("build_panel")[0]
    view = types.SimpleNamespace(stop=None, other=True, progress=None, rows=[], carriers=[])
    assert panel_rows(panels.build_panel(view, fuel="Your fuel does not reach the next star")) == ["Your fuel does not reach the next star"]


def test_the_trackers_panel_says_it_while_it_has_the_screen(flying, monkeypatch):  # noqa: F811
    way = Way("KLLLK", tonnes=12.0)
    monkeypatch.setattr(plugin.wiring, "_flight", way.flight)
    flying.build.tracker.route = types.SimpleNamespace(shopping=lambda: True)
    a_build(flying.view, mark="", stop=plugin.route.Said("Next stop 1 of 3: Dawes Hub", "Achenar", "Buy Steel 480 t", "Achenar"))
    flying.look()
    assert "Scoop here: no fuel at the next 3 stars" in words(flying.screen, "edfinder-tracker-") and not words(flying.screen)


def test_in_edmcs_window_it_is_one_line_that_goes(warned, monkeypatch):  # noqa: F811
    class Label(dict):
        there = None

        def grid(self):
            self.there = True

        def grid_remove(self):
            self.there = False
    label = Label()
    monkeypatch.setattr(plugin, "_ui", {"fuel": label})
    plugin._show_fuel()
    assert label.there and label["text"] == warned.fuel.line() and label["foreground"]
    warned.status(32.0)
    plugin._show_fuel()
    assert label.there is False and label["text"] == ""
    monkeypatch.setattr(plugin, "_ui", {})
    plugin._show_fuel()


def test_edmc_hands_over_status_json_and_the_beta_says_nothing(warned, monkeypatch):
    for name in ("_srv", "_life"):
        monkeypatch.setattr(plugin.wiring, name, None)
    full = {"timestamp": "2026-12-22T10:30:00Z", "Flags": IN_SHIP, "Fuel": {"FuelMain": 32.0, "FuelReservoir": 0.5}}
    plugin.dashboard_entry("Test Commander One", True, full)
    assert warned.fuel is not None
    plugin.dashboard_entry("Test Commander One", False, full)
    assert warned.fuel is None
    monkeypatch.setattr(plugin.wiring, "_flight", types.SimpleNamespace(status=lambda entry: 1 / 0))
    plugin.dashboard_entry("Test Commander One", False, full)
