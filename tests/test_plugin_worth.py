"""What the plugin says of a planet's life before it is mapped, and which planet goes first by
it (apps/edmc-plugin/EDFinder/edfinder_life.py with likely_worth.json).

The planets of tests/fixtures/exobiology/worth-before-mapping.json are real and were not used
for the table: whole systems, with what their maps and players' finds said was there. They are
given to the plugin as the game's own lines. Where the table has no answer the older rule
holds: tests/test_plugin_life.py.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import NamedTuple

import pytest

from tests.test_edmc_plugin import HOME_ADDRESS, PLUGIN, counted, jumped, plugin
from tests.test_plugin_life import A_G, HOME, found, honk, mapped, near, planet, sampled

life = plugin.having("worth_of")[0]
FIXTURE = Path(__file__).parent / "fixtures" / "exobiology" / "worth-before-mapping.json"
METAL, ROCKY, ICY = "High metal content body", "Rocky body", "Icy body"
SUN = 40


class Real(NamedTuple):
    planet_class: str
    air: str
    volcanism: str
    kelvin: float
    weight: float
    distance: float
    star: str
    signals: int
    # In millions, by its map and what was found there.
    worth: float
    best: float


SYSTEMS = [[Real(*one) for one in system] for system in json.loads(FIXTURE.read_text(encoding="utf-8"))]


def star(letter="K", number=SUN) -> dict:
    """MADE UP from the game's field names: the scan of a star."""
    return {"timestamp": "2026-12-26T20:01:00Z", "event": "Scan", "SystemAddress": HOME_ADDRESS, "BodyID": number,
            "BodyName": HOME + " A", "StarType": letter, "DistanceFromArrivalLS": 0.0}


def like(planet_class=METAL, air="SulphurDioxide", kelvin=230.0, gravity=0.36, volcanism="", sun=SUN, name="A 4", number=13, **more):
    """A planet of a sort, round a star of its own (``sun``: its number) or round a pair (None)."""
    return planet(name, number, gravity=gravity, PlanetClass=planet_class, AtmosphereType=air, SurfaceTemperature=kelvin,
                  Volcanism=volcanism, Parents=[{"Planet": 7}, {"Null": 3} if sun is None else {"Star": sun}, {"Null": 0}], **more)


def told(*lines) -> "life.Planets":
    planets = life.Planets()
    for line in lines:
        for one in line if isinstance(line, list) else [line]:
            planets.entry(one)
    return planets


def first_line(*lines) -> str:
    return told(*lines).lines()[0]


def as_told(system: "list[Real]") -> "life.Planets":
    lines = []
    for number, one in enumerate(system):
        sun = None if one.star == "pair" else 1000 + number
        if one.star not in (None, "pair"):
            lines.append(star(one.star, 1000 + number))
        volcanism = one.volcanism and "minor %s volcanism" % one.volcanism
        lines += like(one.planet_class, one.air, one.kelvin, one.weight, volcanism, sun, "P %d" % number, number, life=one.signals,
                      ls=one.distance)
    return told(*lines)


# -- on real planets that the table was not made from -------------------------------------------


@pytest.fixture(scope="module")
def judged() -> "list[tuple[Real, life.Planet, life.Planets]]":
    out = []
    for system in SYSTEMS:
        planets = as_told(system)
        out += [(one, planets.bodies[number], planets) for number, one in enumerate(system)]
    return out


def test_the_best_paid_planet_goes_first_far_more_often_than_by_counting_signals():
    systems = [system for system in SYSTEMS if max(one.worth for one in system) - min(one.worth for one in system) > 3]
    by_worth = by_signals = 0
    for system in systems:
        best = max(one.worth for one in system) - 1
        ordered = life.in_order(list(as_told(system).bodies.values()))
        by_worth += system[int(ordered[0].name.split(" ")[-1])].worth > best
        by_signals += min(system, key=lambda one: (-one.signals, one.weight >= 1, one.distance)).worth > best
        assert len({one.name for one in ordered}) == len(system)
    assert len(systems) > 350
    assert by_worth / len(systems) > 0.87 and by_signals / len(systems) < 0.79, (by_worth, by_signals, len(systems))


def test_likely_and_little_are_right_and_the_odds_come_true(judged):
    likely, little, odds = [], [], []
    for real, seen, _ in judged:
        said = seen.foretold()
        if said is None:
            continue
        if said.short == "likely":
            likely.append(real.best >= 7)
        elif said.short == "little:":
            little.append(real.best < 7)
        elif said.words:
            part, of = said.words.split(":")[0].split(" for ")[0].split(" in ")
            odds.append((int(part) / int(of), real.best >= 7))
    assert min(len(likely), len(little), len(odds)) > 350
    assert sum(likely) / len(likely) > 0.975 and sum(little) / len(little) > 0.995
    assert abs(sum(one for one, _ in odds) - sum(had for _, had in odds)) / len(odds) < 0.03


def test_what_it_says_a_planet_pays_is_what_it_pays(judged):
    near_enough = [said.least / 1e6 * 0.9 - 1 <= real.worth <= said.most / 1e6 * 1.1 + 1
                   for real, seen, _ in judged for said in [seen.foretold()] if said is not None and not said.of_one]
    assert len(near_enough) > 1000 and sum(near_enough) / len(near_enough) > 0.95


def test_nearly_every_planet_has_an_answer(judged):
    assert sum(seen.judged() for _, seen, _ in judged) / len(judged) > 0.97


# -- in which words -------------------------------------------------------------------------------


def test_a_likely_one_is_named_with_all_that_the_planet_pays():
    assert first_line(star(), like(life=2)) == (
        "A 4: likely Stratum Tectonicas and 1 more, 21 M · 2 life signals · not walked on · 812 ls · 0.36 g")
    assert first_line(like(air="CarbonDioxideRich", kelvin=205.0, gravity=0.5, life=1)).startswith("A 4: likely Stratum Tectonicas, 19 M · 1 life signal")
    # Many kinds, and the best of them is not sure.
    assert "likely" in first_line(star("F"), like(ROCKY, "Water", 410.0, 0.05, life=8))


def test_the_star_decides_between_odds_and_little():
    assert first_line(star("K"), like(life=1, gravity=0.43)).startswith("A 4: 1 in 7: Stratum Tectonicas 19 M, else Bacterium · 1 life signal ·")
    assert first_line(star("G"), like(life=1, gravity=0.43)).startswith("A 4: little here, about 2 M · 1 life signal ·")
    # Its scan may come after the planet's; until then nothing is said that hangs on it.
    planets = told(like(life=1, gravity=0.43))
    assert planets.lines()[0].startswith("A 4: 1 life signal ·")
    planets.entry(star("G"))
    assert planets.lines()[0].startswith("A 4: little here")
    # Another star's scan says nothing of it, and a giant is of its letter.
    assert first_line(like(life=1, gravity=0.43), star("G", 41)).startswith("A 4: 1 life signal ·")
    assert first_line(star("K_OrangeGiant"), like(life=1, gravity=0.43)).startswith("A 4: 1 in 7:")
    assert life.star_letter("DAB") == "D" and life.star_letter(None) is None


def test_the_sum_comes_before_the_odds_where_there_is_more_than_one_kind():
    assert first_line(star(), like(ROCKY, "Ammonia", 170.0, 0.21, life=5)).startswith("A 4: about 10 M in all, 1 in 10 for Concha Aureolas · 5 life signals")


def test_nothing_is_said_where_the_table_or_the_game_says_nothing():
    assert first_line(star(), like(life=None)).startswith("A 4: life not counted")
    for change in ({"SurfaceTemperature": None}, {"PlanetClass": "Metal rich body"}, {"SurfaceGravity": None}, {"PlanetClass": None}):
        assert first_line(star(), [{**one, **change} if one["event"] == "Scan" else one for one in like(life=2)]).startswith("A 4: 2 life signals")
    for parents in (None, [], "x", [{"Star": "x"}], [3]):
        lines = [{**one, "Parents": parents} if one["event"] == "Scan" else one for one in like(life=1, gravity=0.43)]
        assert first_line(star(), lines).startswith("A 4: 1 life signal"), parents
    # Without an atmosphere only the older kinds grow.
    assert first_line(star(), like(air="None", life=2, Atmosphere="")).startswith("A 4: 2 life signals")


def test_the_map_takes_over():
    lines = told(star(), like(life=2), mapped("Bacterium", "Stratum")).lines()
    assert lines[0].startswith("A 4: 2 life signals") and lines[1].startswith("likely Stratum Tectonicas 19 M")
    done = told(star(), like(life=2), mapped("Bacterium", "Stratum"), sampled()).bodies[13]
    assert done.pays() == pytest.approx(life.PRICES["bacterial_12"] / 1e6, abs=0.8)


# -- which one first ------------------------------------------------------------------------------


def names(*planets, all_found=True) -> "list[str]":
    end = [found(len(planets))] if all_found else []
    seen = told(jumped(HOME_ADDRESS, name=HOME), honk(len(planets) + (not all_found)), star(), *planets, *end)
    # The star is not among the bodies counted here.
    return [line.split(":")[0] for line in seen.lines()]


ONE_STRATUM = dict(air="CarbonDioxideRich", kelvin=205.0, gravity=0.5, life=1)
THREE_POOR = dict(planet_class=ICY, air="Argon", kelvin=70.0, gravity=0.22, life=3)


def test_one_signal_that_pays_goes_before_three_that_do_not():
    assert names(like(name="A 1", number=1, **THREE_POOR), like(name="A 2", number=2, **ONE_STRATUM)) == ["A 2 first", "A 1"]
    # But never before one that nobody has walked on.
    assert names(like(name="A 1", number=1, **THREE_POOR), like(name="A 2", number=2, walked=True, **ONE_STRATUM)) == ["A 1 first", "A 2"]


def test_of_two_that_pay_alike_the_light_one_and_then_the_nearer():
    def two(first, second):
        return names(like(name="A 1", number=1, life=2, **first), like(name="A 2", number=2, life=2, **second))[0]
    assert two({"ls": 900}, {"ls": 800}) == "A 2 first" and two({"ls": 800}, {"ls": 900}) == "A 1 first"
    heavy, light = life.Planet(), life.Planet()
    for one, weight, far in ((heavy, 1.2, 10), (light, 0.2, 9000)):
        one.gravity_g, one.distance_ls, one.walked, one.air, one.life = weight, far, False, True, 2
        one.like = life.Worth(100, 20.0, 19.0, 21.0, 1000, "", "", "")
    assert life.in_order([heavy, light])[0] is light
    # More than a million apart it is what they pay that counts.
    heavy.like = heavy.like._replace(pays=21.5)
    assert life.in_order([light, heavy])[0] is heavy


def test_a_planet_without_an_answer_stands_where_others_with_as_many_signals_do():
    unknown = dict(planet_class="Metal rich body", life=6)
    rows = names(like(name="A 1", number=1, **THREE_POOR), like(name="A 2", number=2, **unknown), like(name="A 3", number=3, life=2))
    assert rows == ["A 2 first", "A 3", "A 1"]
    assert life.BY_SIGNALS == sorted(life.BY_SIGNALS) and len(life.BY_SIGNALS) == 8


def test_while_they_scan_only_one_that_pays_clearly_more_takes_the_first_place():
    planets = told(jumped(HOME_ADDRESS, name=HOME), honk(9), star(), like(name="A 1", number=1, life=2))
    planets.entry(jumped(HOME_ADDRESS, "Location"))

    def then(**more):
        for line in like(**more):
            planets.entry(line)
        return planets.lines()[0].split(":")[0]
    assert then(name="A 2", number=2, life=2, ls=1) == "A 1 so far"
    assert then(name="A 3", number=3, planet_class=ROCKY, air="Water", kelvin=410.0, gravity=0.05, life=8) == "A 3 so far"


# -- the table ------------------------------------------------------------------------------------


def answers(node):
    if isinstance(node[0], str):
        what, limit, yes, no = node
        assert what in ("kelvin", "g", "signals", "star", "volcanism") and isinstance(limit, str) == (what in ("star", "volcanism"))
        yield from answers(yes)
        yield from answers(no)
    else:
        yield life.Worth(*node)


def test_every_answer_rests_on_fifty_planets_and_names_what_there_is():
    everything = [one for node in life.WORTH.values() for one in answers(node)]
    assert len(everything) > 150 and min(one.planets for one in everything) >= 50
    for one in everything:
        assert one.least <= one.most and 0 <= one.good <= 1000 and set(one.kinds.split()) | {one.other} - {""} <= set(life.FAMILIES) | {""}
        assert one.best in ("", *life.PRICES, *life.FAMILIES)
    assert all(sort.count("|") == 1 for sort in life.WORTH)
    file = json.loads((PLUGIN.parent / "likely_worth.json").read_text(encoding="utf-8"))
    assert "species_prices.json" in file["source"] and file["tried"]


def test_a_sun_that_is_counted_later_changes_nothing_of_a_pair():
    pair = like(life=2, sun=None)
    assert told(pair, star()).bodies[13].star == "pair" and told(counted(), star()).bodies[13].star is None
    assert told(near("ApproachBody"), pair).bodies[13].gravity_g == pytest.approx(0.36 * A_G / life.ONE_G)
