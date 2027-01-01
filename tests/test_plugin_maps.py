"""What is worth mapping for the map's own pay, in the plugin (apps/edmc-plugin/EDFinder/edfinder_maps.py
and edfinder_life.py).

What must hold: the sum is ED-Finder's own, to the credit; only a planet that the game says nobody has
mapped is named, and not once the member has; it is silent under the member's limit, far out, and of a
planet with life left, which has its own line; and it is one line.

The planets are MADE UP in the shape of the game's ``Scan`` line, in the made-up system of test_plugin_life.py.
What the game pays in the end is not tested: the sum is players' own.
"""
from __future__ import annotations

import itertools
import json

import pytest

from edfinder_api.exobiology import scan_worth
from tests.test_edmc_plugin import HOME_ADDRESS, MY_FID, FakeConfig, PLUGIN, jumped, plugin
from tests.test_plugin_life import HOME, found, honk, planet
from tests.test_plugin_over_here import here  # noqa: F401 - fixture

maps = plugin.having("planet_worth")[0]
WATER, AMMONIA, EARTH, METAL = "Water world", "Ammonia world", "Earthlike body", "High metal content body"


def world(name="A 3", number=3, kind=WATER, terraform="Terraformable", mass=1.0, ls=812.4, **changes) -> dict:
    return {"timestamp": "2026-12-24T20:10:00Z", "event": "Scan", "ScanType": "Detailed", "BodyName": "%s %s" % (HOME, name), "BodyID": number,
            "StarSystem": HOME, "SystemAddress": HOME_ADDRESS, "DistanceFromArrivalLS": ls, "TerraformState": terraform, "PlanetClass": kind,
            "MassEM": mass, "Landable": False, "WasDiscovered": False, "WasMapped": False, **changes}


def probes(number=3, system=HOME_ADDRESS) -> dict:
    return {"timestamp": "2026-12-24T20:20:00Z", "event": "SAAScanComplete", "BodyName": "x", "BodyID": number, "SystemAddress": system,
            "ProbesUsed": 5, "EfficiencyTarget": 6}


def said(*lines, least: "float | None" = 2e6) -> "tuple[str, str]":
    life = plugin.Life()
    life.map_from = lambda: least
    for line in (jumped(HOME_ADDRESS, name=HOME), *lines):
        life.line(MY_FID, line)
    return life.worth_mapping()


def test_the_sum_is_the_sites_own_and_so_are_its_figures():
    """One rule in two places, as the plugin runs without the site: the same to the last credit."""
    site = scan_worth.SCANS
    assert json.loads((PLUGIN.parent / "scan_values.json").read_text(encoding="utf-8")) == site and maps.RULE == site["planets"]
    tried = 0
    for kind, terraform, mass, discovered, mapped_, with_map in itertools.product(
            (WATER, AMMONIA, EARTH, METAL, "Metal rich body", "Rocky body", "Icy body", "Sudarsky class II gas giant", "x"),
            ("", "Terraformable", "Terraformed", None), (0.0004, 0.3, 1, 7.5, 900), (True, False, None), (True, False, None), (True, False)):
        line = {"PlanetClass": kind, "TerraformState": terraform, "MassEM": mass, "WasDiscovered": discovered, "WasMapped": mapped_}
        ours = scan_worth.scan_worth({"star_type": None, "solar_masses": None, "earth_masses": mass, "planet_class": kind, "terraform_state": terraform,
                                      "was_discovered": discovered, "was_mapped": mapped_}, mapped=with_map)
        assert maps.planet_worth(line, with_map) == ours, line
        tried += 1
    assert tried == 9 * 4 * 5 * 9 * 2
    for odd in ({}, {"PlanetClass": WATER}, {"PlanetClass": WATER, "MassEM": "x"}, {"MassEM": 1.0}, {"MassEM": -1.0, "PlanetClass": WATER}):
        assert maps.planet_worth(odd) is None


def test_the_site_names_the_same_planets_as_worth_a_map():
    """On the map's card and in its Exploring view, at the limit the plugin starts with."""
    named = 0
    for kind, terraform, mass, discovered, mapped_, ls in itertools.product(
            (WATER, AMMONIA, EARTH, METAL, "Rocky body", "Icy body"), ("", "Terraformable", "Terraformed", None),
            (0.3, 1, 7.5), (True, False, None), (True, False, None), (812.4, 10_000, 10_001, None)):
        line = {"PlanetClass": kind, "TerraformState": terraform, "MassEM": mass, "WasDiscovered": discovered, "WasMapped": mapped_,
                "DistanceFromArrivalLS": ls}
        ours = scan_worth.worth_mapping({"star_type": None, "earth_masses": mass, "planet_class": kind, "terraform_state": terraform,
                                         "was_discovered": discovered, "was_mapped": mapped_, "arrival_ls": ls})
        theirs = maps.map_of(line)
        assert (ours and ours.adds_cr) == (round(theirs.adds) if theirs and theirs.worth_it(plugin.Life().map_from()) else None), line
        named += ours is not None
    assert named > 20


def test_a_water_world_that_can_be_terraformed_is_named_with_what_its_map_adds():
    assert said(world()) == ("Worth mapping: A 3, 2.8 M", "812 ls")
    # The scan is paid without it.
    assert maps.planet_worth(world(), True) - maps.planet_worth(world()) == pytest.approx(2.81e6, rel=0.01) and maps.planet_worth(world()) > 7e5


def test_under_the_limit_it_is_silent_and_the_limit_is_theirs():
    metal, ammonia = world(kind=METAL), world(kind=AMMONIA, terraform="")
    for quiet in (metal, ammonia, world(terraform=""), world(kind="Rocky body"), world(kind="Icy body", terraform="")):
        assert said(quiet) == ("", "")
    assert said(metal, least=1e6)[0] == "Worth mapping: A 3, 1.7 M"
    assert said(ammonia, least=1e6)[0] == "Worth mapping: A 3, 1.5 M"
    assert said(world(kind="Icy body", terraform=""), least=1.0) == ("", ""), "a kind that pays nothing to speak of is never one"
    assert said(world(), world("B 1", 4, EARTH, ""), least=None) == ("", "")


def test_an_earth_like_pays_as_a_water_world_that_can_be_terraformed():
    assert said(world(kind=EARTH, terraform="")) == said(world()) == ("Worth mapping: A 3, 2.8 M", "812 ls")
    assert said(world(kind=EARTH, terraform=""), least=5e6) == ("", "")


def test_not_one_that_is_mapped_by_them_or_anybody():
    assert said(world(WasMapped=True)) == said(world(WasMapped=None)) == said(world(kind=EARTH, WasMapped=True)) == said(world(kind=EARTH, WasMapped=None)) == ("", "")
    assert said(world(), probes()) == ("", "")
    # The game writes the scan once more, as it was before they came.
    assert said(world(), probes(), world()) == ("", "") and said(probes(), world()) == ("", "")
    assert said(world(), probes(4)) != ("", "") and said(world(), probes(3, 77)) != ("", "")
    assert said(world(), world(WasMapped=True)) == ("", "")


def test_not_one_a_long_flight_away():
    assert said(world(ls=10_000.0))[1] == "10,000 ls" and said(world(ls=10_001.0)) == ("", "")


def test_several_are_one_line_the_best_first():
    second, third = world("B 2", 4, mass=3.0), world("C 1", 5, EARTH, "", mass=4.0)
    assert said(world(), second) == ("Worth mapping: B 2 and A 3", "")
    assert said(world(), second, third) == ("Worth mapping: C 1 and 2 more planets", "")


def test_a_planet_with_life_left_has_its_own_line():
    alive = planet("A 4", 13, life=2, PlanetClass=METAL, TerraformState="Terraformable", MassEM=0.4, WasDiscovered=False, WasMapped=False)
    assert said(*alive, least=1e6) == ("", "")
    assert said(*planet("A 4", 13, life=0, PlanetClass=METAL, TerraformState="Terraformable", MassEM=0.4, WasDiscovered=False, WasMapped=False),
                least=1e6)[0].startswith("Worth mapping: A 4, ")


def test_it_goes_with_the_jump_and_is_back_in_that_system():
    assert said(world(), jumped(77, name="Elsewhere")) == ("", "")
    assert said(world(), jumped(77, name="Elsewhere"), jumped(HOME_ADDRESS, name=HOME))[0].startswith("Worth mapping: A 3")
    assert said(world(), probes(), jumped(77, name="Elsewhere"), jumped(HOME_ADDRESS, name=HOME), world()) == ("", "")


def test_without_its_file_nothing_is_said(monkeypatch):
    monkeypatch.setattr(maps, "RULE", {})
    assert said(world()) == ("", "")


# -- where it is said ---------------------------------------------------------------------------


def panel_rows(panel) -> "list[str]":
    return [item.text for item in panel.items if hasattr(item, "text")]


def test_it_is_one_quiet_row_and_hides_no_build(here):  # noqa: F811
    panels = plugin.having("system_panel")[0]
    before = panels.system_panel(plugin.wiring._over_panel())
    lines, much = plugin.wiring._over_here()
    here.say(world())
    told = plugin.wiring._over_panel()
    panel = panels.system_panel(told)
    rows = panel_rows(panel)
    assert rows[rows.index("Worth mapping: A 3, 2.8 M"):] == ["Worth mapping: A 3, 2.8 M", "812 ls", "Next: Achenar", "2 jumps"]
    assert panel.y == before.y + panels.ROW
    assert next(item for item in panel.items if getattr(item, "text", "").startswith("Worth mapping")).colour == panels.QUIET
    # The older overlay's line, before the next system.
    assert plugin.wiring._over_here() == ([*lines[:-1], "Worth mapping: A 3, 2.8 M · 812 ls", lines[-1]], much)
    # A system with that alone is nothing that takes the screen from a build.
    here.life.each.clear()
    here.say(jumped(HOME_ADDRESS, name=HOME), honk(1), world(), found(1))
    lines, much = plugin.wiring._over_here()
    assert lines[0].startswith("Worth mapping") or "No life signals" in lines[0]
    told = plugin.wiring._over_panel()
    assert told.here is None and not told.spots and told.to_map[0] and panel_rows(panels.system_panel(told))[0] == "No life signals reported in this system"


def test_in_edmcs_window_it_is_the_last_row_of_the_table():
    life = plugin.Life()
    for line in (jumped(HOME_ADDRESS, name=HOME), honk(2), *planet("A 1", 1), world(), found(2)):
        life.line(MY_FID, line)
    head, rows = plugin.table(*life.looked(), life.worth_mapping())
    assert (rows[-1].name, rows[-1].what, rows[-1].far) == ("", "Worth mapping: A 3, 2.8 M", "812 ls") and len(rows) == 2
    assert plugin.table(None, [], "", "No life signals reported in this system", ("Worth mapping: A 3 and B 1", "")) == (
        "No life signals reported in this system", [plugin.having("whole_parts")[0].Row("", "Worth mapping: A 3 and B 1")])


def test_every_wording_has_room_in_its_row():
    panels = plugin.having("system_panel")[0]
    for words in ("Worth mapping: AB 3 a, 2.8 M", "Worth mapping: AB 1, 1.8 M", "Worth mapping: ABC 3 a and 2 more planets",
                  "Worth mapping: AB 3 a, 1.5 M"):
        assert panel_rows(panels.system_panel(panels.Told(to_map=(words, "" if "more" in words else "9,812 ls"))))[:1] == [words]


@pytest.mark.parametrize("typed, kept, least", [
    ("", "", 2e6), ("1", "1", 1e6), (" 1,5 ", "1,5", 1.5e6), ("0", "0", None), ("51", "", 2e6), ("-1", "", 2e6), ("lots", "", 2e6)])
def test_the_limit_is_what_they_typed(typed, kept, least):
    config = FakeConfig()
    choice = plugin.MapChoice(lambda: config)
    assert choice.least() == 2e6 and plugin.Life().map_from() == 2e6
    choice.choose(typed)
    assert (choice.typed(), choice.least()) == (kept, least) and set(config.saved) == {plugin.MAP_SETTING}


def test_its_box_is_kept_by_ok_and_the_guide_tells_of_it(monkeypatch):
    from tests.test_edmc_plugin import Box
    page, config, shown = plugin.having("_save_all")[0], FakeConfig(), []
    monkeypatch.setattr(plugin.wiring, "_config", lambda: config)
    for name in ("_sender", "_target", "_tracker", "_route", "_over", "_this_pc", "_srv"):
        monkeypatch.setattr(plugin.wiring, name, None)
    monkeypatch.setattr(page, "_show_planets", lambda: shown.append(plugin.MapChoice(lambda: config).least()))
    monkeypatch.setattr(page, "_show_this_pc", lambda: None)
    for file in plugin.files:
        for name, value in (("_ui", {"small_var": Box(""), "map_var": Box("1")}), ("_config", lambda: config)):
            if hasattr(file, name):
                monkeypatch.setattr(file, name, value)
    page.prefs_changed("Test Pilot", False)
    assert config.saved[plugin.MAP_SETTING] == "1" and shown == [1e6], "and the planets are shown with it at once"
    guide = " ".join((PLUGIN.parent / "README.md").read_text(encoding="utf-8").split())
    assert plugin.MAP_FROM == "Planets: say that a map is worth it from, M (empty: 2, 0: never)"
    assert "**Planets: say that a map is worth it from**" in guide and "silent under 2 million" in guide


def test_the_licence_of_its_figures_comes_with_it():
    assert "Apache License 2.0" in json.loads((PLUGIN.parent / "scan_values.json").read_text(encoding="utf-8"))["source"]
