"""What all the life on a planet pays (exobiology/all_life.py): the page and EDMC say the same.

The plugin's own code is run beside the site's on the same planets, the real ones of
tests/fixtures/exobiology/worth-before-mapping.json, each in the words of its side: the journal's
for the plugin, the galaxy tables' for the site.
"""
from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
import re

import pytest

from edfinder_api.exobiology import all_life, rules
from tests.test_plugin_worth import SYSTEMS, Real, life

COUNTED = datetime(2026, 12, 1, tzinfo=timezone.utc)
SITES_CLASS = {plugins: sites for sites, plugins in all_life._CLASSES.items()}
STAR = rules.Neighbour(2, None, "star", None, 700_000.0, 5000.0, None)
EVERY = [one for system in SYSTEMS for one in system]


def star_class(letter: str | None) -> str | None:
    """"D" as the galaxy tables have it. None: its class is not known."""
    return letter and {"D": "DA4", "TTS": "T Tauri Star"}.get(letter, f"{letter}5")


def ours(one: Real, **more) -> rules.Planet:
    gas = re.sub(r"(?<!^)(?=[A-Z])", " ", one.air).capitalize().replace(" rich", "-rich")
    return replace(rules.Planet(
        body_pk=1, system_id64=1, name="x 1", body_class=SITES_CLASS.get(one.planet_class, one.planet_class),
        atmosphere=f"Thin {gas}", is_landable=True, gravity_g=one.weight, temperature_k=one.kelvin,
        stored_pressure=None, distance_from_arrival_ls=one.distance, updated_at=COUNTED,
        signals={"Biological": one.signals}, signals_at=COUNTED, volcanism=one.volcanism or "No volcanism"), **more)


def around(star: str | None) -> dict[int, rules.Neighbour]:
    """The planet round its star, or round the middle of a pair."""
    if star == "pair":
        return {1: replace(STAR, body_pk=1, parent_pk=3, kind="planet"), 3: replace(STAR, body_pk=3, kind="barycentre"),
                4: replace(STAR, body_pk=4, parent_pk=3, star_class="K5"), 5: replace(STAR, body_pk=5, parent_pk=3, star_class="M1")}
    return {1: replace(STAR, body_pk=1, parent_pk=2, kind="planet"), 2: replace(STAR, star_class=star_class(star))}


def plugins(one: Real) -> "life.Planet":
    planet = life.Planet()
    planet.sort, planet.gravity_g, planet.life, planet.star, planet.air = (
        (one.planet_class, one.air, one.volcanism, one.kelvin), one.weight, one.signals, one.star, True)
    planet.judge()
    return planet


@pytest.mark.parametrize("name", ["likely_worth.json", "species_where.json"])
def test_the_tables_are_the_plugins(name):
    assert (Path(all_life.__file__).with_name(name).read_bytes()
            == Path(life.__file__).with_name(name).read_bytes()), "copy the plugin's file here"


def test_it_goes_by_the_plugins_own_limits():
    assert (all_life._LIKELY, all_life._SURE_SHARE, all_life._SURE_FINDS, all_life._WARMTH_ROOM, all_life._WEIGHT_ROOM) == (
        life.LIKELY, life.SURE_SHARE, life.SURE_FINDS, life.WARMTH_ROOM, life.WEIGHT_ROOM)
    assert all_life._VOLCANISMS == life.VOLCANISMS


def test_it_is_the_sum_the_plugin_says_on_every_real_planet():
    said = 0
    for one in EVERY:
        planet, there = plugins(one), all_life.of(ours(one), around(one.star), ())
        if planet.like is None:
            assert there is None, one
            continue
        foretold = planet.foretold()
        # With one signal the plugin names the best kind and its price alone; here it is all there may be.
        least, most = ((round(planet.like.least * 1e6), round(planet.like.most * 1e6)) if foretold.of_one
                       else (foretold.least, foretold.most))
        assert there == (least, most), one
        assert there.with_bonus == (5 * least, 5 * most)
        said += 1
    assert said > 1_500 and said > 0.95 * len(EVERY)


def test_eight_in_ten_of_the_real_planets_pay_what_is_said():
    """From what one in ten paid less than, to what one in ten paid more than; a little beside it is no fault."""
    right = [least * 0.95 <= one.worth * 1e6 <= most * 1.05 for one in EVERY
             if (there := all_life.of(ours(one), around(one.star), ())) for least, most in [there]]
    assert sum(right) > 0.8 * len(right)


def test_a_map_and_what_was_logged_come_before_planets_like_it():
    one = Real("High metal content body", "SulphurDioxide", "", 230.0, 0.36, 500.0, "K", 3, 0, 0)
    planet, bodies = ours(one), around("K")
    stratum, bacteria = all_life.PRICES["stratum_07"], all_life.can_pay("bacterial", planet)
    mapped = all_life.of(replace(planet, genera=frozenset(("Stratum", "Bacterium"))), bodies, ())
    assert all_life.can_pay("stratum", planet) == (stratum, stratum)
    assert mapped == (stratum + bacteria[0], stratum + bacteria[1])
    # A map from the game's feed has the game's own names.
    assert all_life.of(replace(planet, genera=frozenset(("Stratum", "Bacterial"))), bodies, ()) == mapped
    # As many kinds were logged as it has signals: it is their sum, whatever others like it paid.
    logged = {"Stratum_07_K": COUNTED, "Bacterial_12_Yttrium": COUNTED, "Fungoids_03_K": COUNTED}
    assert set(all_life.of(planet, bodies, logged)) == {
        sum(all_life.PRICES[code] for code in ("stratum_07", "bacterial_12", "fungoids_03"))}
    # One of them: it is there, so it pays no less.
    least, most = all_life.of(replace(planet, temperature_k=60.0), bodies, {"Stratum_07_K": COUNTED})
    assert stratum <= least <= most


def test_what_the_member_has_sampled_is_no_longer_in_it():
    one = Real("High metal content body", "SulphurDioxide", "", 230.0, 0.36, 500.0, "K", 3, 0, 0)
    planet, bodies, mine = ours(one), around("K"), {"Stratum_07_K": COUNTED}
    stratum, cheapest = all_life.PRICES["stratum_07"], 1_000_000
    bacteria = all_life.can_pay("bacterial", planet)
    mapped = replace(planet, genera=frozenset(("Stratum", "Bacterium")), signals={"Biological": 2})
    assert all_life.left(mapped, bodies, (), mine) == bacteria
    # Of three signals two are left: no less than two of the cheapest, whatever planets like it paid.
    whole, rest = all_life.of(planet, bodies, mine), all_life.left(planet, bodies, (), mine)
    least = max(whole.least_cr - stratum, 2 * cheapest)
    assert rest == (least, max(whole.most_cr - stratum, least)) != whole
    cold = replace(planet, temperature_k=60.0)
    assert all_life.left(cold, bodies, (), mine).least_cr >= 2 * cheapest
    # What others logged is still there for them, and nothing of theirs is as it was.
    assert all_life.left(planet, bodies, mine, ()) == whole
    # All of it: the sum of what they did.
    assert all_life.left(replace(mapped, signals={"Biological": 1}, genera=frozenset(("Stratum",))), bodies, (), mine) == (
        stratum, stratum)


def test_nothing_is_said_where_nobody_can_know():
    one = EVERY[2]
    assert all_life.of(ours(one), around(one.star), ()) is not None
    for change in ({"signals": {}}, {"signals": {"Geological": 2}}, {"signals_at": None}, {"atmosphere": None},
                   {"atmosphere": "Sulphur dioxide"}, {"gravity_g": None}, {"temperature_k": None}, {"body_class": "Icy giant"}):
        assert all_life.of(ours(one, **change), around(one.star), ()) is None, change


def test_the_star_is_the_nearest_one_the_planet_goes_round():
    assert [all_life.star_of(1, around(one)) for one in ("K", "D", "TTS", "pair")] == ["K", "D", "TTS", "pair"]
    # Round a moon's planet, and round the middle of two planets, up to the star.
    chain = {1: replace(STAR, body_pk=1, parent_pk=6, kind="planet"), 6: replace(STAR, body_pk=6, parent_pk=7, kind="planet"),
             7: replace(STAR, body_pk=7, parent_pk=2, kind="barycentre"), 2: replace(STAR, star_class="F2")}
    assert all_life.star_of(1, chain) == "F"
    # The way up is not known: the only star there is, or none can be told.
    lost = {1: replace(STAR, body_pk=1, parent_pk=None, kind="planet"), 2: replace(STAR, star_class="G2")}
    assert all_life.star_of(1, lost) == "G"
    assert all_life.star_of(1, {**lost, 3: replace(STAR, body_pk=3, star_class="M1")}) is None
