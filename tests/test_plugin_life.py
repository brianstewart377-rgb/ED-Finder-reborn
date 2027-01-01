"""EDMC's window on the planets of the system a member is in: which one first, and what is
left there (apps/edmc-plugin/EDFinder/edfinder_life.py).

The lines are the game's own where the repo has them (tests/fixtures/eddn_bodies), moved to
one system and changed in what a test is about; each helper says what it changed. Lines the
repo has no real one of are MADE UP from the game's own field names, and say so.
"""
from __future__ import annotations

import json
import os
import time
import types
import zipfile
from pathlib import Path

import pytest

from edfinder_api.exobiology import my_samples
from edfinder_api.routers import my_route, plugin_download
from tests.helpers import my_journal as j
from tests.helpers import eddn_bodies
from tests.test_edmc_plugin import (
    HOME_ADDRESS, MY_FID, OTHER_FID, PLUGIN, Clock, counted, jumped, loaded, plugin, scanned, sender, write)


@pytest.fixture(autouse=True)
def nothing_known_of_planets_like_it(monkeypatch):
    """What is here must hold where likely_worth.json has no answer: then more signals go first,
    as they always did. With it: tests/test_plugin_worth.py."""
    monkeypatch.setattr(plugin.having("worth_of")[0], "WORTH", {})


LIMIT = 40_000_000


@pytest.fixture(autouse=True)
def no_kind_is_small(monkeypatch):
    """What is here is about which planet, which kind and which sample, and must hold whatever limit a member
    types for a small kind of life: so there is none, but in the tests about it, which set ``LIMIT``."""
    for file in plugin.having("SMALL_USUAL"):
        monkeypatch.setattr(file, "SMALL_USUAL", 0)


HOME = "Flyae Drye HT-X b48-1"
SITES_PRICES = Path(my_samples.__file__).with_name("species_prices.json")
A_G = 9.80665
MAP = eddn_bodies.line("SAASignalsFound", BodyName="Gurabru 4 a")


def planet(name="A 4", number=13, life=3, walked=False, ls=812.4, gravity=0.24, **changes) -> "list[dict]":
    """A planet looked at in the full spectrum scanner: its count, and its scan."""
    scan = scanned(name, number, walked, ScanType="Detailed", SystemAddress=HOME_ADDRESS, DistanceFromArrivalLS=ls,
                   SurfaceGravity=gravity * A_G, **changes)
    return [scan] if life is None else [counted(number, life), scan]


def bodies(kind: str, count: int, progress: float = 0.1) -> dict:
    """MADE UP from the game's field names: the honk, or that all are found."""
    more = {"Count": count} if kind == "FSSAllBodiesFound" else {"BodyCount": count, "Progress": progress}
    return {"timestamp": "2026-12-24T20:01:00Z", "event": kind, "SystemName": HOME, "SystemAddress": HOME_ADDRESS, **more}


def honk(count: int) -> dict:
    return bodies("FSSDiscoveryScan", count)


def found(count: int) -> dict:
    return bodies("FSSAllBodiesFound", count)


GENERA = {"Stratum": "Stratum", "Frutexa": "Shrubs", "Bacterium": "Bacterial"}


def mapped(*kinds: str, name="A 4", number=13) -> dict:
    """The game's real line for a mapped planet, with other kinds in its list."""
    return {**MAP, "SystemAddress": HOME_ADDRESS, "BodyID": number, "BodyName": "%s %s" % (HOME, name),
            "Signals": [{"Type": plugin.BIOLOGICAL, "Count": len(kinds)}],
            "Genuses": [{"Genus": "$Codex_Ent_%s_Genus_Name;" % GENERA[one], "Genus_Localised": one} for one in kinds]}


def sampled(kind="Stratum", species="Stratum_07", scan="Analyse", number=13) -> dict:
    """The game's real line of a plant scanned, of another kind and planet."""
    return {**eddn_bodies.line("ScanOrganic", Body=42), "ScanType": scan, "SystemAddress": HOME_ADDRESS, "Body": number,
            "Genus": "$Codex_Ent_%s_Genus_Name;" % GENERA[kind], "Genus_Localised": kind,
            "Species": "$Codex_Ent_%s_Name;" % species}


def near(kind: str, number=13) -> dict:
    """MADE UP from the game's field names: at a planet, or away from one."""
    return {"timestamp": "2026-12-24T20:30:00Z", "event": kind, "SystemAddress": HOME_ADDRESS, "BodyID": number}


def shown(*lines, under=None) -> "list[str]":
    """``under``: the member's limit for a small kind of life, in credits."""
    life = plugin.Life()
    if under is not None:
        life.small_under = lambda: under
    for line in lines:
        for one in line if isinstance(line, list) else [line]:
            life.line(MY_FID, one)
    return life.lines_now()


# -- one planet -------------------------------------------------------------------------------


def test_a_planet_says_its_life_who_walked_there_how_far_and_how_heavy_it_is():
    assert shown(planet()) == ["A 4: 3 life signals · not walked on · 812 ls · 0.24 g"]
    assert shown(planet(life=1, walked=True, ls=37885.4)) == ["A 4: 1 life signal · walked on · 37,885 ls · 0.24 g"]
    # Whichever of the two lines comes first.
    assert shown(planet()[::-1]) == shown(planet())
    assert shown(planet(gravity=0.99))[0].endswith("· 0.99 g") and shown(planet(gravity=1.5))[0].endswith("· heavy, 1.50 g")
    # Walked on is final, and a second scan is not a second planet.
    assert shown(planet(walked=True), planet()) == shown(planet(), planet(walked=True)) == shown(planet(walked=True))


def test_nothing_is_said_that_the_game_does_not_say():
    # The real line as it is: airless, and written before the game said who had walked.
    assert shown(eddn_bodies.line("Scan")) == []
    for walked in (None, "false", 0, 1, []):
        assert shown(planet(walked=walked)) == [], walked
    assert shown(planet(life=None)) == ["A 4: life not counted · not walked on · 812 ls · 0.24 g"]
    for change in ({"Landable": False}, {"Landable": None}, {"BodyID": True}, {"BodyID": [1]}, {"BodyName": None}):
        assert shown(planet(**change)) == [], change
    odd = [{**one, "DistanceFromArrivalLS": "far", "SurfaceGravity": None} for one in planet()]
    assert shown(odd) == ["A 4: 3 life signals · not walked on"]
    for signals in (None, [{"Type": plugin.BIOLOGICAL, "Count": "3"}]):
        assert shown(planet(life=None), {**counted(), "Signals": signals}) == ["A 4: life not counted · not walked on · 812 ls · 0.24 g"]


def test_the_real_map_of_a_planet_with_eight_kinds_is_read():
    lines = shown([{**MAP, "event": "SAASignalsFound"}])
    assert lines[0] == "%s: 8 life signals" % MAP["BodyName"]
    assert lines[1].count(" · ") == 7 and all(" M" in one for one in lines[1].split(" · ")) and "Cactoida 12 to 81 M" in lines[1]


# -- which one first --------------------------------------------------------------------------


def first_of(*planets, all_found=True) -> str:
    lines = [one for lines in planets for one in lines]
    end = [found(len(planets))] if all_found else []
    return shown(jumped(HOME_ADDRESS, name=HOME), honk(len(planets) + (not all_found)), *lines, *end)[0]


def test_first_goes_by_who_walked_then_life_then_weight_then_distance():
    assert first_of(planet("A 1", 1, life=1), planet("A 2", 2, life=9, walked=True)).startswith("A 1 first: 1 life signal ·")
    assert first_of(planet("A 1", 1, life=2, ls=10), planet("A 2", 2, life=3, ls=9000, gravity=1.4)).startswith("A 2 first:")
    assert first_of(planet("A 1", 1, ls=10, gravity=1.4), planet("A 2", 2, ls=9000)).startswith("A 2 first:")
    assert first_of(planet("A 1", 1, ls=90), planet("A 2", 2, ls=80)).startswith("A 2 first:")
    # Without an atmosphere only the older kinds grow: after the others, even those walked on.
    airless = planet("A 1", 1, life=5, AtmosphereType="None", Atmosphere="")
    assert first_of(airless, planet("A 2", 2, life=1, walked=True)).startswith("A 2 first:")
    # There is nothing to choose where there is one.
    assert first_of(planet()).startswith("A 4: ")


def test_no_pay_is_named_where_nothing_is_known_of_planets_like_it():
    words = " ".join(shown(planet("A 1", 1), planet("A 2", 2)))
    assert "%" not in words and " M" not in words and "likely" not in words


def test_while_they_scan_the_first_changes_only_for_one_that_is_clearly_better():
    life = plugin.Life()

    def then(*lines):
        for line in lines:
            life.line(MY_FID, line)
        return life.lines_now()[0].split(":")[0]

    then(jumped(HOME_ADDRESS, name=HOME), honk(6))
    then(*planet("A 1", 1, life=2))
    assert then(*planet("A 2", 2, life=3)) == "A 1, best so far"
    assert then(*planet("A 3", 3, life=4)) == "A 3, best so far"
    assert then(*planet("A 4", 4, life=5, ls=1)) == "A 3, best so far"
    assert then(*planet("A 5", 5, life=9, walked=True)) == "A 3, best so far"
    then(*planet("A 6", 6, life=0))
    # The last one is found: now it is by the rule alone.
    assert then(found(6)) == "A 4 first"


def test_nothing_is_called_first_where_not_every_scan_was_heard():
    """A system scanned long ago: the game says that all is known, and writes no scans again."""
    lines = shown(jumped(HOME_ADDRESS, name=HOME), bodies("FSSDiscoveryScan", 30, 1.0), planet("A 1", 1), planet("A 2", 2))
    assert sorted(line.split(":")[0] for line in lines) == ["A 1", "A 2"]
    assert shown(jumped(HOME_ADDRESS, name=HOME), bodies("FSSDiscoveryScan", 30, 1.0)) == []


def test_after_the_honk_it_counts_down_and_at_the_end_says_that_there_is_nothing():
    barren = planet("B 1", 2, life=None, Landable=False)
    start = [jumped(HOME_ADDRESS, name=HOME), honk(3)]
    assert shown(*start) == ["3 of 3 bodies still to scan"]
    assert shown(*start, barren) == ["2 of 3 bodies still to scan"]
    # Landable, looked at, and no signals counted: the game writes none where there are none.
    rest = [*planet("B 2", 3, life=None), *planet("B 3", 4, life=0)]
    assert shown(*start, barren, *rest, found(3)) == ["No life signals reported in this system"]
    # A planet that only came by on the way was not looked at: nothing is said of all.
    passing = planet("B 2", 3, life=None)
    passing[0]["ScanType"] = "AutoScan"
    assert shown(*start, barren, passing, planet("B 3", 4, life=0), found(3)) == ["B 2: life not counted · not walked on · 812 ls · 0.24 g"]
    # Nor is it kept back beside one with life, once all is found: it may be the best of them.
    lines = shown(*start, barren, passing, planet("B 3", 4, life=1), found(3))
    assert [line.split(" · ")[0] for line in lines] == ["B 3 first: 1 life signal", "B 2: life not counted"]
    # Looked at after all, its signals come after the game has said that all is found.
    assert shown(*start, barren, passing, planet("B 3", 4, life=1), found(3), counted(3, 4))[0].startswith("B 2 first: 4")
    # Nor where there is life that cannot be landed at.
    assert shown(*start, barren, counted(2, 4), *rest, found(3)) == []


def test_at_most_four_planets_and_those_without_life_give_way():
    many = [planet("A %d" % number, number, life=number) for number in range(1, 8)]
    lines = shown(jumped(HOME_ADDRESS, name=HOME), honk(9), *many, planet("B 1", 20, life=None),
                  planet("B 2", 21, life=0), found(9))
    assert [line.split(":")[0] for line in lines] == ["A 7 first", "A 6", "A 5", "A 4", "3 more planets with life"]
    # The kinds of a mapped one take the place of a planet, and it is among them.
    lines = shown(*many, mapped("Stratum", name="A 1", number=1))
    assert [line.split(":")[0] for line in lines] == ["A 7, best so far", "A 6", "A 1", "likely Stratum Tectonicas 95 M, with the bonus", "4 more planets with life"]


# -- once it is mapped ------------------------------------------------------------------------


def test_a_mapped_planet_names_each_kind_with_its_pay_the_best_first():
    assert shown(planet(), mapped("Bacterium", "Stratum", "Frutexa")) == [
        "A 4: 3 life signals · not walked on · 812 ls · 0.24 g",
        "likely Stratum Tectonicas 95 M · Frutexa 8.2 to 52 M · Bacterium 8.4 to 9.7 M, with the bonus"]


def small_ones(life) -> "set[str]":
    """The kinds of the planet they are at that are small, as the window and the panel over the game have them."""
    return {kind.name for kind in life.spots_now(4)[0].kinds if kind.small}


def test_a_kind_that_pays_less_than_the_members_limit_with_the_bonus_is_small():
    """Bacterium pays 9.7 M at most with the bonus, Frutexa up to 52 M."""
    life = plugin.Life()
    life.small_under = lambda: LIMIT
    for line in (*planet(), mapped("Bacterium", "Stratum", "Frutexa"), near("ApproachBody")):
        life.line(MY_FID, line)
    assert small_ones(life) == {"Bacterium"}
    assert life.lines_now()[-1] == "likely Stratum Tectonicas 95 M · Frutexa 8.2 to 52 M · small: Bacterium, with the bonus"
    # The planet's sum is all of its life as before, small or not.
    assert life.spots_now(4)[0].pays == "22 to 31 M, or 112 to 156 M with the bonus"
    # Their own limit: on the limit itself it is not small; with none, nothing is.
    most = {kind.name: kind.most(5) for kind in life.each[MY_FID].bodies[13].kinds.values()}
    assert plugin.millions(most["Bacterium"]) == "9.7" and plugin.millions(most["Frutexa"]) == "52"
    for under, small in ((0, set()), (most["Bacterium"], set()), (most["Bacterium"] + 1, {"Bacterium"}), (most["Frutexa"], {"Bacterium"}),
                         (96_000_000, {"Bacterium", "Frutexa", "Stratum Tectonicas"})):
        life.small_under = lambda under=under: under
        assert small_ones(life) == small, under
    # One that is sampled is done, and no longer small; the species the game names decides the others.
    life.small_under = lambda: LIMIT
    for line in (sampled("Bacterium", "Bacterial_01", "Log"), sampled("Bacterium", "Bacterial_01")):
        life.line(MY_FID, line)
    done = life.spots_now(4)[0].kinds[-1]
    assert (done.done, done.small) == (True, False) and life.lines_now()[-1].endswith(", with the bonus · ✓ Bacterium")
    life.line(MY_FID, sampled("Frutexa", "Shrubs_05", "Log"))
    assert plugin.PRICES["shrubs_05"] * 5 < LIMIT
    assert [kind.small for kind in life.spots_now(4)[0].kinds] == [False, True, False]


def test_where_no_bonus_is_to_be_had_small_still_goes_by_the_bonus_figure():
    """So that a kind is small or not whatever the planet: a Stratum where people live pays 19 M and is not small."""
    life = plugin.Life()
    life.small_under = lambda: LIMIT
    for line in (jumped(HOME_ADDRESS, name=HOME, Population=5000), *planet(), mapped("Bacterium", "Stratum"), near("ApproachBody")):
        life.line(MY_FID, line)
    here = life.spots_now(4)[0]
    assert not here.bonus and {kind.name: (kind.pays, kind.small) for kind in here.kinds} == {
        "Stratum Tectonicas": ("likely 19 M", False), "Bacterium": ("1.7 to 1.9 M", True)}


def test_a_planet_with_only_small_kinds_left_is_not_offered_and_one_line_says_what_is_there():
    """They take the Stratum and leave the rest on purpose: that planet is not where to go "then"."""
    taken = [sampled(scan="Log"), sampled()]
    lines = [jumped(HOME_ADDRESS, name=HOME), honk(2), *planet(), *planet("A 5", 14, life=2), found(2),
             mapped("Bacterium", "Stratum"), near("ApproachBody"), *taken, near("LeaveBody")]
    # With no limit it is offered again, with what the Bacterium pays.
    assert shown(*lines, under=0) == ["A 5 first: 2 life signals · not walked on · 812 ls · 0.24 g", "A 4: 1 kind left to sample · 812 ls · 0.24 g",
                                      "Bacterium 8.4 to 9.7 M, with the bonus · ✓ Stratum"]
    assert shown(*lines, under=LIMIT) == ["A 5: 2 life signals · not walked on · 812 ls · 0.24 g"]
    # The other one done the same way: nothing is offered, one line says what is left, and the next system leads.
    other = [mapped("Bacterium", "Stratum", name="A 5", number=14), near("ApproachBody", 14), sampled(scan="Log", number=14), sampled(number=14)]
    life = plugin.Life()
    life.small_under = lambda: LIMIT
    for line in (*lines, *other):
        life.line(MY_FID, line)
    assert life.lines_now()[0].startswith("A 5: 1 kind left to sample") and life.lines_now()[1] == "small: Bacterium · ✓ Stratum"
    assert life.lines_now()[2:] == ["Only small kinds left here: 2 on 2 planets, 17 to 19 M with the bonus"] and life.done_in() == HOME_ADDRESS
    life.line(MY_FID, near("LeaveBody", 14))
    assert life.lines_now() == ["Only small kinds left here: 2 on 2 planets, 17 to 19 M with the bonus"]
    here, spots, more, said = life.spots_now(4)
    assert (here, spots, more) == (None, [], "") and said == life.lines_now()[0]
    # One that they have begun they mean to finish: it is offered until it is done.
    life.line(MY_FID, sampled("Bacterium", "Bacterial_01", "Log"))
    assert life.lines_now()[0].startswith("A 4: 1 kind left to sample") and life.done_in() is None
    life.line(MY_FID, sampled("Bacterium", "Bacterial_01"))
    assert life.lines_now() == ["✓ A 4: all sampled", "Only small kinds left here: 1 on A 5, 8.4 to 9.7 M with the bonus"]
    # A planet that is not mapped is offered as before: nobody knows yet what is there.
    assert shown(jumped(HOME_ADDRESS, name=HOME), *planet(life=1), under=LIMIT)[0].startswith("A 4: 1 life signal")


def test_after_their_own_walk_the_line_no_longer_says_not_walked_on():
    walk = {"timestamp": "2026-12-24T20:31:00Z", "event": "Disembark", "OnPlanet": True, "SystemAddress": HOME_ADDRESS, "BodyID": 13}
    lines = [*planet(), mapped("Bacterium", "Stratum"), near("ApproachBody")]
    assert "not walked on" in shown(*lines)[0] and "walked" not in shown(*lines, walk)[0]
    # Where somebody else had walked before them it stays said.
    assert "· walked on" in shown(*planet(walked=True), mapped("Bacterium", "Stratum"), near("ApproachBody"), walk)[0]


def test_a_sample_gives_one_figure_then_a_tick_and_says_what_is_left():
    before = [planet(), mapped("Bacterium", "Stratum", "Frutexa")]
    assert shown(*before, sampled(scan="Log"))[1].startswith("Stratum 95 M · Frutexa")
    done = [*before, sampled(scan="Log"), sampled()]
    # The word of the bonus is about the figures: the tick stands behind it, as one that is sold does.
    assert shown(*done) == ["A 4: 2 kinds left to sample · 812 ls · 0.24 g", "Frutexa 8.2 to 52 M · Bacterium 8.4 to 9.7 M, with the bonus · ✓ Stratum"]
    assert shown(*done, sampled("Frutexa", "Shrubs_05"))[1] == "Bacterium 8.4 to 9.7 M, with the bonus · ✓ Stratum · ✓ Frutexa"
    all_done = [*done, sampled("Frutexa", "Shrubs_05"), sampled("Bacterium", "Bacterial_01")]
    assert shown(*all_done) == ["✓ A 4: all sampled"]
    assert shown(*all_done, near("LeaveBody")) == []
    whole = [jumped(HOME_ADDRESS, name=HOME), honk(1), *all_done, found(1)]
    assert shown(*whole) == ["✓ A 4: all sampled", "Nothing left to sample in this system"]
    assert shown(*whole, near("LeaveBody")) == ["Nothing left to sample in this system"]


def test_what_is_sampled_here_is_told_to_the_stops_of_a_trip():
    """By the short name of each planet, as ED-Finder has it in the words of a stop."""
    life = plugin.Life()
    def here():
        return life.sampled_here(lambda done, there, over: (set(done), there and set(there), over))
    assert here() == {}
    for line in [*planet(), mapped("Bacterium", "Frutexa"), sampled("Frutexa", "Shrubs_05"), *planet("B 1", 20, life=3),
                 sampled("Stratum", number=20), *planet("B 2", 21, life=0)]:
        life.line(MY_FID, line)
    # Without a map it is not known what more is there.
    assert here() == {"A 4": ({"frutexa"}, {"bacterium", "frutexa"}, False), "B 1": ({"stratum"}, None, False), "B 2": (set(), None, True)}
    life.line(MY_FID, sampled("Bacterium", "Bacterial_01"))
    assert here()["A 4"] == ({"bacterium", "frutexa"}, {"bacterium", "frutexa"}, True)
    assert {"stratum", "frutexa", "bacterium"} <= plugin.having("KIND_NAMES")[0].KIND_NAMES


def test_how_many_more_planets_says_of_what():
    more = plugin.having("more_planets")[0].more_planets
    def of(*lines):
        planets = plugin.having("Planets")[0].Planets()
        for line in lines:
            planets.entry(line)
        return more(list(planets.bodies.values()))
    assert of() == "" and of(*planet()) == "1 more planet with life"
    assert of(*planet(), *planet("B 1", 20)) == "2 more planets with life"
    assert of(*planet(), *planet("B 1", 20, life=None)) == "2 more planets to look at"


def test_the_planet_they_are_at_stands_on_top_until_they_leave():
    two = [planet("A 1", 1, life=2), planet("A 2", 2, life=6)]
    assert [line.split(":")[0] for line in shown(*two, near("ApproachBody", 1))] == ["A 1", "Then A 2"]
    assert shown(*two, near("ApproachBody", 1), near("LeaveBody", 1)) == shown(*two)
    assert shown(*two, planet("A 3", 3, life=1), near("ApproachBody", 1))[1:] == ["Then " + shown(two[1])[0], "1 more planet with life"]
    # With its kinds, also those of a planet mapped earlier than the last.
    maps = [mapped("Stratum", "Frutexa", name="A 1", number=1), mapped("Bacterium", name="A 2", number=2)]
    assert shown(*two, *maps, near("ApproachBody", 1))[1].startswith("likely Stratum Tectonicas")
    # Done with it, what is left there counts and not what was there.
    after = shown(*two, maps[0], sampled(number=1), sampled("Frutexa", "Shrubs_05", number=1))
    assert after[0] == "✓ A 1: all sampled" and after[1].startswith("Then A 2: 6 life signals")


def test_a_death_brings_back_what_was_not_sold_and_a_jump_forgets_nothing_done():
    done = [planet(life=2), mapped("Stratum", "Frutexa"), sampled()]
    died = {"timestamp": "2026-12-24T21:00:00Z", "event": "Died"}
    sale = {"timestamp": "2026-12-24T20:50:00Z", "event": "SellOrganicData", "BioData": [
        {"Species": "$Codex_Ent_Stratum_07_Name;", "Value": 1, "Bonus": 1}]}
    assert "✓" not in "".join(shown(*done, died)) and "✓ Stratum" in "".join(shown(*done, sale, died, near("ApproachBody")))
    # Away and back again.
    back = [jumped(), jumped(HOME_ADDRESS, name=HOME)]
    # It is one of the last few systems: all of it is said as it was, before the game writes a line of it.
    assert shown(*done, *back) == shown(*done) and shown(*done, *back)[0] == "A 4: 1 kind left to sample · 812 ls · 0.24 g"
    assert shown(*done, *back, planet(life=2)) == shown(*done)
    assert "✓" not in "".join(shown(*done, back[0], died, back[1], planet(life=2)))


def test_the_planets_go_with_the_next_jump_and_stay_through_a_restart_of_the_game():
    for arrival in (jumped(), jumped(event="CarrierJump"), jumped(event="Location")):
        assert shown(planet(), arrival) == [], arrival
    assert shown(planet(), jumped(HOME_ADDRESS, "Location")) == shown(planet())
    # A jump that ends in the system it began in forgets nothing (tests/test_plugin_back.py).
    assert shown(planet(), jumped(HOME_ADDRESS)) == shown(planet())
    # The jump itself was not seen: the next scan is of another system all the same.
    assert shown(planet(), planet("B 1", 20, life=None)[0] | {"SystemAddress": 77}) == ["B 1: life not counted · not walked on · 812 ls · 0.24 g"]


# -- the last line of a sample, that the game writes late ---------------------------------------


AWAY, ELSEWHERE = 77, "Col 285 Sector AB-C d1-2"


def away(*lines) -> "list[dict]":
    """The same lines in another system."""
    return [{**one, "SystemAddress": AWAY, **{name: one[name].replace(HOME, ELSEWHERE) for name in ("BodyName", "StarSystem") if name in one}}
            for line in lines for one in (line if isinstance(line, list) else [line])]


class Heard:
    """A ``Life`` with what it said at the top of the screen, and what it put on board."""

    def __init__(self, *lines):
        self.life = plugin.Life(now=lambda: self.now)
        self.life.on_note = lambda note: self.notes.append((note.title, note.words))
        self.life.on_board = lambda fid, at, worth: self.board.append(worth)
        self.notes, self.board, self.now = [], [], 0.0
        self.then(*lines)

    def then(self, *lines) -> "list[tuple[str, str]]":
        """What is said of these."""
        self.notes.clear()
        for line in lines:
            for one in line if isinstance(line, list) else [line]:
                self.now = plugin.having("seconds_of")[0].seconds_of(one["timestamp"])
                self.life.line(MY_FID, one)
        return list(self.notes)

    def shown(self) -> "list[str]":
        return self.life.lines_now()


THREE = [sampled(scan="Log"), sampled(scan="Sample"), sampled(scan="Sample")]
LAST = {**sampled(), "Species_Localised": "Stratum Tectonicas", "WasLogged": False}
JUMPS = {"timestamp": "2026-12-24T20:40:00Z", "event": "StartJump", "JumpType": "Hyperspace", "SystemAddress": AWAY}
FIRST_TIME = 95_054_000


def test_a_samples_last_line_that_comes_in_the_next_system_takes_nothing_from_that_one():
    """Who gets into the SRV as soon as the third sample is taken has the game's last line of it only when the
    tool is next in the hand: on the next planet, or in the next system. It names the planet of the plant."""
    heard = Heard(jumped(HOME_ADDRESS, name=HOME), planet(life=2), near("ApproachBody"), mapped("Stratum", "Bacterium"), *THREE)
    # It is no longer there to be sampled: nothing they leave behind is worth a word.
    assert heard.then(JUMPS) == []
    heard.then(jumped(AWAY, name=ELSEWHERE), away(planet("B 2", 20, life=3), mapped("Stratum", "Frutexa", "Bacterium", name="B 2", number=20),
                                                planet("B 4", 21, life=5), near("ApproachBody", 20)))
    before = heard.shown()
    assert before[0].startswith("B 2: 3 life signals") and before[2].startswith("Then B 4")
    # Not a word of what is left "here": they are somewhere else.
    assert heard.then(LAST) == [("Stratum Tectonicas: 3 of 3 samples", "19 M, or 95 M with the bonus")]
    assert heard.board == [FIRST_TIME] and heard.shown() == before
    # And when they go back there it is done.
    heard.then(jumped(HOME_ADDRESS, name=HOME), planet(life=2))
    assert heard.shown()[0].startswith("A 4: 1 kind left to sample")


def test_a_samples_last_line_that_comes_on_the_next_planet_leaves_them_there():
    heard = Heard(jumped(HOME_ADDRESS, name=HOME), planet(life=2), planet("A 5", 14, life=3), mapped("Stratum", "Bacterium"),
                  near("ApproachBody"), *THREE, near("LeaveBody"), near("ApproachBody", 14))
    assert heard.shown()[0].startswith("A 5: 3 life signals")
    assert heard.then(LAST) == [("Stratum Tectonicas: 3 of 3 samples", "19 M, or 95 M with the bonus")]
    assert heard.shown()[0].startswith("A 5: 3 life signals") and heard.shown()[1].startswith("Then A 4: 1 kind left")
    # In time it says what is left.
    here = Heard(planet(life=2), mapped("Stratum", "Bacterium"), near("ApproachBody"), *THREE)
    assert here.then(LAST) == [("Stratum Tectonicas: 3 of 3 samples", "19 M, or 95 M with the bonus · 1 kind left to sample here")]


def test_who_dies_before_the_last_line_of_a_sample_has_it_to_do_again():
    heard = Heard(jumped(HOME_ADDRESS, name=HOME), planet(life=2), mapped("Stratum", "Bacterium"), *THREE, JUMPS, jumped(AWAY, name=ELSEWHERE))
    heard.then({"timestamp": "2026-12-24T21:00:00Z", "event": "Died"}, jumped(HOME_ADDRESS, name=HOME), planet(life=2))
    assert heard.shown()[0].startswith("A 4: 2 life signals")


# -- EDMC started again ---------------------------------------------------------------------------


EVENING = [jumped(HOME_ADDRESS, name=HOME), honk(2), *planet("A 1", 1, life=2), *planet("A 2", 2, life=1), found(2),
           mapped("Stratum", "Bacterium", name="A 1", number=1), near("ApproachBody", 1), sampled(number=1)]
OLD = 9 * 60 * 60


class Played:
    """A folder of journals, and EDMC started when they were written long ago."""

    def __init__(self, folder: Path, *evenings: "tuple[str, list[dict]]", old: float = OLD):
        self.folder, self.now, self.queued = folder, time.time(), 0
        for number, (fid, lines) in enumerate(evenings):
            path = folder / ("Journal.2026-12-%02dT200000.01.log" % (number + 1))
            write(path, loaded(fid), *lines)
            os.utime(path, (self.now - old, self.now - old))
        self.out, _ = sender(types.SimpleNamespace(post=None))
        self.told, self.board = [], []
        self.out.life = self.life = plugin.Life(lambda: self.told.append(1))
        self.life.on_board = lambda *what: self.board.append(what)
        self.life.on_note = lambda note: self.told.append(note)
        self.follower = plugin.Follower(lambda: folder, self.out, clock=Clock(self.now))
        self.follower.look()

    def plays(self, *lines, fid=MY_FID) -> "list[str]":
        write(self.folder / "Journal.2026-12-26T100000.01.log", loaded(fid), *lines)
        self.follower.look()
        return self.life.lines_now()


def test_what_was_sampled_the_evening_before_is_done_when_edmc_is_started_again(tmp_path):
    played = Played(tmp_path, (MY_FID, EVENING))
    # They may be anywhere now: until the game says where, nothing is shown. And nothing of that evening goes.
    assert (played.life.lines_now(), played.life.looked(), played.life.done_in()) == ([], (None, [], "", ""), None)
    assert (list(played.out.items), list(played.out.explored), played.told, played.board) == ([], [], [], [])
    assert played.plays() == []
    lines = played.plays(jumped(HOME_ADDRESS, "Location", name=HOME))
    assert [line.split(" · ")[0] for line in lines] == ["A 2 first: 1 life signal", "A 1: 1 kind left to sample", "Bacterium 8.4 to 9.7 M, with the bonus"]
    # The window was told, though the system is the one it was.
    assert len(played.told) == 1


def test_who_is_somewhere_else_today_finds_it_done_when_they_come_back(tmp_path):
    played = Played(tmp_path, (MY_FID, EVENING))
    assert played.plays(jumped(AWAY, "Location", name=ELSEWHERE)) == []
    # Back where they were that evening: the planet they did not sample is known too, before it is scanned again.
    lines = played.plays(jumped(HOME_ADDRESS, name=HOME))
    assert [line.split(" · ")[0] for line in lines[:2]] == ["A 2 first: 1 life signal", "A 1: 1 kind left to sample"] and len(lines) == 3
    assert played.plays(jumped(HOME_ADDRESS, name=HOME), *planet("A 1", 1, life=2)) == lines


def test_of_two_commanders_each_has_their_own_evening_and_the_last_three_are_read(tmp_path):
    other = [jumped(HOME_ADDRESS, name=HOME), *planet("A 1", 1, life=2), sampled(number=1)]
    short = [jumped(5, name="Sol")]
    for evenings, known in (([(OTHER_FID, other), (MY_FID, short), (MY_FID, short)], True), ([(OTHER_FID, other), *[(MY_FID, short)] * 3], False)):
        folder = tmp_path / str(known)
        folder.mkdir()
        played = Played(folder, *evenings, old=25 * 60 * 60)
        assert played.plays(jumped(HOME_ADDRESS, "Location", name=HOME), *planet("A 1", 1, life=2))[0].startswith("A 1: 2 life signals")
        played.life.follow(OTHER_FID)
        assert played.life.lines_now() == []
        assert ("1 kind left" in played.plays(jumped(HOME_ADDRESS, name=HOME), *planet("A 1", 1, life=2), fid=OTHER_FID)[0]) is known


# -- sampled on another PC --------------------------------------------------------------------


OTHER_PC = ["Stratum Tectonicas", "Concha Labiata", "Frutexa Acus", "Fungoida Setisis", "Bacterium Aurasus", "Osseus Spiralis",
            "Aleoida Laminiae"]
BEGUN = "Tussock Cultro"
THERE, ITS_PLANET = int(j.WU_F_A2[0]), j.WU_F_A2[1]
MINUTE = "2026-12-24T19:{:02}:00Z".format


def on_the_other_pc(begun: "str | None" = "Log") -> "list[dict]":
    """Seven kinds of a planet sampled whole and an eighth begun, as the game writes it: the real line of a
    sample (tests/helpers/my_journal.py), CHANGED to each kind, stage and minute."""
    lines = [j.sampled(species, j.WU_F_A2, MINUTE(3 * number + step), stage, logged=False)
             for number, species in enumerate(OTHER_PC) for step, stage in enumerate(("Log", "Sample", "Analyse"))]
    return lines + ([j.sampled(BEGUN, j.WU_F_A2, MINUTE(40), begun, logged=False)] if begun else [])


def site_says(*lines) -> dict:
    """ED-Finder's answer about what is on board, by its own code, once it has these lines of the member's."""
    mine = my_samples.carried(j.rows(list(lines)))
    read_to = max(j.written_at(line) for line in lines)
    answer = my_route.PluginUnsold(worth_cr=1, samples=len(mine.samples), as_of=read_to, sampled=my_route._sampled(my_samples.sampled_last(mine)))
    return json.loads(answer.model_dump_json())


def sits_down(*more) -> "plugin.Life":
    """The second PC, whose game says only where they are and what the planet's map lists. PUT TOGETHER
    from the game's field names, with the kinds of the samples."""
    kinds = {line["Genus"]: line["Genus_Localised"] for line in on_the_other_pc()}
    life = plugin.Life()
    for line in (jumped(THERE, "Location", name=j.WU_F_A2[2]), {
            **MAP, "SystemAddress": THERE, "BodyID": ITS_PLANET, "BodyName": "%s %s" % j.WU_F_A2[2:],
            "Signals": [{"Type": plugin.BIOLOGICAL, "Count": len(kinds)}],
            "Genuses": [{"Genus": genus, "Genus_Localised": name} for genus, name in kinds.items()]}, *more):
        life.line(MY_FID, line)
    return life


def boxes(life) -> "list[tuple[str, int, bool]]":
    here = life.spots_now(4)[0]
    return [(kind.name, kind.taken, kind.done) for kind in here.kinds]


def test_what_was_sampled_on_another_pc_is_done_here_and_what_was_begun_is_begun():
    """A member samples seven of a planet's eight kinds on one PC, begins the eighth and sits down at the
    other. Its game has written none of that."""
    life = sits_down()
    assert all(taken == 0 and not done for _, taken, done in boxes(life)) and life.spots_now(4)[0].left == 8
    told = []
    life.changed = lambda: told.append(1)
    life.looked()
    life.elsewhere(MY_FID, site_says(*on_the_other_pc()))
    here = life.spots_now(4)[0]
    assert boxes(life)[0] == (BEGUN, 1, False)
    assert sorted(boxes(life)[1:]) == sorted((name, 3, True) for name in OTHER_PC)
    # What is left pays what the one that is begun pays, and each that is done its own price.
    price = {name: my_samples.PRICES[my_samples.species_code(j.sold_entry(name)["Species"])]["value_cr"] for name in [*OTHER_PC, BEGUN]}
    assert (here.left, here.pays) == (1, plugin.Pays(price[BEGUN], price[BEGUN], 5 * price[BEGUN], 5 * price[BEGUN]).words())
    assert {kind.name: kind.pays for kind in here.kinds} == {name: plugin.sums(5 * cr, 5 * cr) for name, cr in price.items()}
    assert told == [1]
    # The same answer a minute later changes nothing, and the window is not told.
    life.looked()
    life.elsewhere(MY_FID, site_says(*on_the_other_pc()))
    assert told == [1] and life.spots_now(4)[0] == here
    # They go on here: the second and third sample of the eighth, and all is done.
    for stage in ("Sample", "Analyse"):
        life.line(MY_FID, j.sampled(BEGUN, j.WU_F_A2, MINUTE(50), stage, logged=False))
    assert life.lines_now() == ["\u2713 A 2: all sampled"]


def test_one_whose_three_scans_are_taken_and_is_not_analysed_yet_is_begun_here_and_not_done():
    """The game writes the line that ends a sample some seconds after the third scan, or when the tool is
    next in the hand. Until then ED-Finder has three scans of it and says that it is not finished."""
    three = [j.sampled(BEGUN, j.WU_F_A2, MINUTE(40 + step), stage, logged=False)
             for step, stage in enumerate(("Log", "Sample", "Sample"))]
    answer = site_says(*on_the_other_pc(begun=None), *three)
    assert [(one["scans"], one["finished"]) for one in answer["sampled"]] == [(3, True)] * len(OTHER_PC) + [(3, False)]
    life = sits_down()
    life.elsewhere(MY_FID, answer)
    assert {name: (taken, done) for name, taken, done in boxes(life)}[BEGUN] == (3, False)
    assert sum(done for _, _, done in boxes(life)) == len(OTHER_PC) and life.spots_now(4)[0].left == 1
    # The same answer again changes nothing; one that says it is finished ends it here too.
    assert life.elsewhere(MY_FID, answer) in (None, False)
    there = sits_down()
    there.elsewhere(MY_FID, answer)
    assert there.lines_now()[0] == "A 2: 1 kind left to sample"
    there.elsewhere(MY_FID, site_says(*on_the_other_pc(begun=None), *three, j.sampled(BEGUN, j.WU_F_A2, MINUTE(45), "Analyse", logged=False)))
    assert there.spots_now(4)[0] is None and not any("left to sample" in line for line in there.lines_now())
    # The last line comes here, and all is done.
    life.line(MY_FID, j.sampled(BEGUN, j.WU_F_A2, MINUTE(50), "Analyse", logged=False))
    assert life.lines_now() == ["\u2713 A 2: all sampled"]
    # An ED-Finder from before it said whether one is finished never gave three for one that was not.
    older = sits_down()
    older.elsewhere(MY_FID, {**answer, "sampled": [{name: value for name, value in one.items() if name != "finished"}
                                                   for one in answer["sampled"][:len(OTHER_PC)]]})
    assert sum(done for _, _, done in boxes(older)) == len(OTHER_PC)


def test_an_answer_that_came_before_the_game_said_where_they_are_is_kept_for_the_planet():
    life = plugin.Life()
    life.elsewhere(MY_FID, site_says(*on_the_other_pc()))
    assert life.lines_now() == []
    for line in (jumped(THERE, "Location", name=j.WU_F_A2[2]), scanned("A 2", ITS_PLANET, StarSystem=j.WU_F_A2[2], SystemAddress=THERE,
                                                                       BodyName="%s A 2" % j.WU_F_A2[2])):
        life.line(MY_FID, line)
    assert life.lines_now()[0].startswith("A 2: 1 kind left to sample")
    life.line(MY_FID, near("Touchdown", ITS_PLANET) | {"SystemAddress": THERE, "OnPlanet": True})
    assert boxes(life)[0] == (BEGUN, 1, False) and len(boxes(life)) == 8


def test_this_pcs_own_game_goes_before_an_answer_that_is_older():
    answer = site_says(*on_the_other_pc())
    # A death that ED-Finder has not heard of: nothing of the answer is on board any more.
    died = sits_down({"timestamp": MINUTE(55), "event": "Died"})
    died.elsewhere(MY_FID, answer)
    assert all(taken == 0 and not done for _, taken, done in boxes(died))
    # Another kind begun here since: the tool holds that one, and what is done stays done.
    here = sits_down(j.sampled("Stratum Tectonicas", j.WU_F_A2, MINUTE(55), "Log"))
    here.elsewhere(MY_FID, site_says(*on_the_other_pc()[3:]))
    assert sorted(boxes(here), key=lambda one: one[1])[:2] == [(BEGUN.split()[0], 0, False), ("Stratum Tectonicas", 1, False)]
    assert sum(done for _, _, done in boxes(here)) == 6
    # And nothing is ever unmarked by an answer: what this PC knows to be done stays so.
    done = sits_down(*on_the_other_pc(begun=None))
    done.elsewhere(MY_FID, site_says(*on_the_other_pc()[:3]))
    assert sum(done for _, _, done in boxes(done)) == 7


@pytest.mark.parametrize("answer", [None, {}, 5, {"sampled": "x", "as_of": MINUTE(1)}, {"sampled": [{"system": 5}], "as_of": None},
                                    {"as_of": MINUTE(1), "sampled": [5, {}, {"system": "x", "body": 1, "genus": "g", "scans": 3},
                                                                     {"system": str(THERE), "body": ITS_PLANET, "genus": "", "scans": 3},
                                                                     {"system": str(THERE), "body": ITS_PLANET, "genus": "g", "scans": 4},
                                                                     {"system": str(THERE), "body": True, "genus": "g", "scans": 1}]}])
def test_an_answer_that_cannot_be_read_marks_nothing(answer):
    """An older ED-Finder says nothing of it."""
    life = sits_down()
    before = life.spots_now(4)
    life.elsewhere(MY_FID, answer)
    life.elsewhere(None, site_says(*on_the_other_pc()))
    assert life.spots_now(4) == before


def test_the_site_tells_only_of_the_system_sampled_last_and_not_of_what_is_sold_or_lost():
    def last(*lines):
        return [(one.body_id, my_samples.PRICES[one.species]["name"], one.scans) for one in my_samples.sampled_last(my_samples.carried(j.rows(list(lines))))]
    here = on_the_other_pc()
    assert last() == [] and len(last(*here)) == 8 and last(*here)[-1] == (str(ITS_PLANET), BEGUN, 1)
    elsewhere = j.sampled("Frutexa Acus", ("5", 3, "Sol", "3"), MINUTE(45))
    assert last(*here, elsewhere) == [("3", "Frutexa Acus", 3)]
    # What a sale left out may be sold on another PC, and is told apart: only what is in the tool is sure.
    assert last(*here, j.sale(OTHER_PC[:2], MINUTE(50))) == [(str(ITS_PLANET), BEGUN, 1)]
    assert len(last(*here[6:], j.sale(OTHER_PC[:2], MINUTE(5)))) == 6
    assert last(*here, j.changed(j.DIED, MINUTE(50))) == []


# -- nothing to remember ----------------------------------------------------------------------


@pytest.mark.parametrize("first", ["game", "edmc"])
def test_it_works_whichever_was_started_first_and_nothing_is_sent_for_it(tmp_path, first):
    """No box, no key, no button: EDMC started before the game, or in the middle of it."""
    path = tmp_path / "Journal.2026-12-24T200000.01.log"
    lines = [loaded(MY_FID), jumped(HOME_ADDRESS, name=HOME), honk(2), *planet("A 1", 1), *planet("A 2", 2, life=5), found(2)]
    out, _ = sender(types.SimpleNamespace(post=None))
    told = []
    out.life = plugin.Life(lambda: told.append(1))
    if first == "game":
        write(path, *lines)
    follower = plugin.Follower(lambda: tmp_path, out, clock=Clock(time.time()))
    follower.look()
    if first == "edmc":
        write(path, *lines)
        follower.look()
    assert out.life.looked()[1][0].name == "A 2" and len(told) == 1
    assert not [item for item in out.items if item[2]["event"] not in plugin.KINDS]
    # EDMC says whom it follows, with its first line: before that it is the one who played last.
    out.life.follow(MY_FID)
    assert out.life.lines_now()[0].startswith("A 2 first")


def test_two_commanders_on_one_pc_each_have_their_own():
    life = plugin.Life()
    for fid, name in ((MY_FID, "A 1"), (OTHER_FID, "B 2")):
        for line in planet(name):
            life.line(fid, line)
    assert life.lines_now()[0].startswith("B 2")
    life.follow(MY_FID)
    assert life.lines_now()[0].startswith("A 1")
    life.follow(OTHER_FID)
    assert life.lines_now()[0].startswith("B 2")


def test_the_window_shows_the_lines_and_no_empty_ones(monkeypatch):
    class Label(dict):
        on = True

        def grid(self):
            self.on = True

        def grid_remove(self):
            self.on = False

    ui: dict = {name: Label() for name in ("site", "goods")}
    drawn = []
    ui["planets"] = types.SimpleNamespace(show=lambda head, rows: drawn.append((head, [tuple(row) for row in rows])))
    life = plugin.Life()
    monkeypatch.setattr(plugin.wiring, "_life", life)
    monkeypatch.setattr(plugin.wiring, "_watcher", plugin.Watcher())
    monkeypatch.setattr(plugin, "_ui", ui)
    plugin._on_the_screen()
    assert not ui["site"].on and not ui["goods"].on and drawn == [("", [])]
    for line in planet():
        life.line(MY_FID, line)
    plugin._show_planets()
    assert drawn[-1] == ("A planet with life", [("A 4", "3 life signals · not walked on", "", "812 ls", "0.24 g")]) and life.told is False


def test_at_a_target_a_planet_says_what_would_be_new_in_their_codex():
    told = {"new": (None, {})}
    life = plugin.Life(new_here=lambda: told["new"])
    for line in [*planet(), *planet("A 5", 14, life=1)]:
        life.line(MY_FID, line)
    [first, second] = life.lines_now()
    assert "codex" not in first + second
    here = life.each[MY_FID].system
    told["new"] = here, {13: "codex: new species", 99: "codex: new colour"}
    assert life.lines_now() == [first + " · codex: new species", second]
    # Of another system: they have jumped, and the answer is of the last one.
    told["new"] = "another", {13: "codex: new species"}
    assert life.lines_now() == [first, second]


def test_a_line_it_cannot_read_stops_nothing(caplog):
    life = plugin.Life()
    life.line(MY_FID, {"event": "Scan", "SystemAddress": {}, "BodyID": 3, "Landable": True, "BodyName": "X", "StarSystem": 4})
    life.line(MY_FID, {"event": ["Scan"]})
    for line in planet():
        life.line(MY_FID, line)
    assert life.lines_now() == ["A 4: 3 life signals · not walked on · 812 ls · 0.24 g"]


# -- what a kind pays -------------------------------------------------------------------------


def test_the_plugins_prices_are_the_sites_and_come_with_their_licence(tmp_path):
    folder = PLUGIN.parent
    assert (folder / "species_prices.json").read_bytes() == SITES_PRICES.read_bytes()
    prices = json.loads(SITES_PRICES.read_text(encoding="utf-8"))
    assert "Apache License 2.0" in prices["source"] and len(plugin.PRICES) == len(prices["species"])
    licence = (folder / "LICENSE-APACHE").read_text(encoding="utf-8")
    assert "Apache License" in licence and "END OF TERMS AND CONDITIONS" in licence
    assert "LICENSE-APACHE" in (folder / "README.md").read_text(encoding="utf-8")
    name = tmp_path / "plugin.zip"
    name.write_bytes(plugin_download.plugin_zip()[1])
    with zipfile.ZipFile(name) as archive:
        assert {"EDFinder/species_prices.json", "EDFinder/LICENSE-APACHE"} <= set(archive.namelist())


def test_every_kind_that_came_with_odyssey_has_its_pay_and_an_older_one_only_its_name():
    families = {code.split("_")[0] for code in plugin.PRICES if code.split("_")[-1].isdigit()}
    for family in ("Aleoids", "Bacterial", "Cactoid", "Clypeus", "Conchas", "Electricae", "Fonticulus", "Fumerolas",
                   "Fungoids", "Osseus", "Recepta", "Shrubs", "Stratum", "Tubus", "Tussocks", "Ingensradices"):
        assert plugin.Kind("$Codex_Ent_%s_Genus_Name;" % family, family).pays(), family
        assert family.casefold() in families or family == "Ingensradices"
    # Its species have codes of another make, so nothing is claimed until one is scanned.
    trees = plugin.Kind("$Codex_Ent_Brancae_Name;", "Brain Trees")
    assert trees.words(5) == "Brain Trees"
    trees.species = plugin.code_of("$Codex_Ent_SeedABCD_02_Name;")
    assert trees.words(5) == "Brain Trees 8 M" and trees.words(1) == "Brain Trees 1.6 M"


def test_the_plugin_has_only_tables_counted_from_what_players_mapped_and_says_whose_finds():
    """The owner's decision (26 December 2026): the counts from Spansh's public search may go
    out in the download, with the credit. The site's own table of chances stays on the site."""
    for name in ("species_where.json", "likely_worth.json"):
        told = json.loads((PLUGIN.parent / name).read_text(encoding="utf-8"))
        assert "https://spansh.co.uk" in told["source"]
    assert "https://spansh.co.uk" in (PLUGIN.parent / "README.md").read_text(encoding="utf-8")
    folder = PLUGIN.parent
    assert sorted(path.name for path in folder.glob("*.json")) == ["likely_worth.json", "scan_values.json", "species_prices.json", "species_where.json"]
    words = "".join(path.read_text(encoding="utf-8") for path in folder.glob("*.py"))
    assert "min_temperature_k" not in words and "species_cells" not in words


# -- which species it can be ------------------------------------------------------------------


COLD_AMMONIA = {"PlanetClass": "High metal content body", "AtmosphereType": "Ammonia", "Volcanism": "", "SurfaceTemperature": 165.0}


def looked_at(name: str, number=13) -> dict:
    """MADE UP from the game's field names: the composition scanner on a plant."""
    return {"timestamp": "2026-12-24T20:20:00Z", "event": "CodexEntry", "Name": "$Codex_Ent_%s_Name;" % name,
            "SystemAddress": HOME_ADDRESS, "BodyID": number}


def test_a_species_is_named_where_nearly_all_finds_were_that_one():
    ammonia = planet(life=1, **COLD_AMMONIA)
    assert shown(ammonia, mapped("Bacterium"))[1] == "likely Bacterium Alcyoneum 8.3 M, with the bonus"
    # Whichever of the two lines comes first, and not once the game has said it.
    assert shown(mapped("Bacterium"), ammonia)[1] == "likely Bacterium Alcyoneum 8.3 M, with the bonus"
    assert "likely" not in shown(ammonia, mapped("Bacterium"), sampled("Bacterium", "Bacterial_06", "Log"))[1]


def test_nothing_is_guessed_without_the_planets_sort_or_from_a_few_finds():
    unknown = planet(life=1, **{**COLD_AMMONIA, "SurfaceTemperature": None})
    assert shown(unknown, mapped("Bacterium"))[1] == "Bacterium 5 to 42 M, with the bonus"
    # It may be the one that pays 42 M: not small while that is open.
    most = 5 * max(price for code, price in plugin.PRICES.items() if code.startswith("bacterial_"))
    assert shown(unknown, mapped("Bacterium"), near("ApproachBody"), under=most)[1] == "Bacterium 5 to 42 M, with the bonus"
    assert shown(unknown, mapped("Bacterium"), near("ApproachBody"), under=most + 1)[1] == "small: Bacterium"
    assert plugin.could_be("bacterial", "Earthlike body", "Ammonia", "", 165, 0.2) == {}
    assert plugin.could_be("bacterial", "High metal content body", "Ammonia", "", 900, 0.2) == \
        plugin.could_be("bacterial", "High metal content body", "Ammonia", "", 165, 0.2)
    for cells in plugin.GROWS.values():
        for cell, species in cells.items():
            assert cell.count("|") == 2 and set(species) <= set(plugin.PRICES), cell


def test_the_composition_scanner_names_the_species_for_certain():
    lines = (planet(life=1, **COLD_AMMONIA), mapped("Bacterium"))
    pays = "%s M, with the bonus" % plugin.millions(5 * plugin.PRICES["bacterial_12"])
    assert shown(*lines, looked_at("Bacterial_12_K"))[1] == "Bacterium " + pays
    # A plant of a kind that is not on the planet's map changes nothing.
    assert shown(*lines, looked_at("Stratum_07_K")) == shown(*lines)
    assert shown(*lines, looked_at("Bacterial_12_K", number=14)) == shown(*lines)
