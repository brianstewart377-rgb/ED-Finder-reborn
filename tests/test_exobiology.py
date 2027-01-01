"""The Exobiology page's list (edfinder_api/exobiology, routers/exobiology.py).

The planets are real: 33 systems around Eta Carinae as Spansh gave them
(tests/fixtures/exobiology/README.md), read as the import would store them,
with no database (tests/helpers/exobiology_systems.py). What is checked on
them is which planets are listed and why the others are not; the chances are
the measured ones in rules.json. tests/test_exobiology_database.py checks what
is read from PostgreSQL.
"""
from __future__ import annotations

import asyncio
from dataclasses import replace
from datetime import datetime, timedelta, timezone
import itertools
import json
import math
import os
from pathlib import Path
import uuid

import asyncpg
import httpx
import pytest
from fastapi import FastAPI
from slowapi.errors import RateLimitExceeded

os.environ.setdefault("CORS_ORIGINS", "https://exobiology-test.invalid")

from edfinder_api import playing  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.exobiology import (  # noqa: E402
    cells, codex_marks, flown_past, jump_range, own_carrier, position, ranking, regions, rules, sightings, targets, to_sell)
from edfinder_api.haul import claims, heard, keys  # noqa: E402
from edfinder_api.journal.flight_log import SOL_ID64 as SOL  # noqa: E402
from edfinder_api.rate_limits import rate_limit_exceeded_handler  # noqa: E402
from edfinder_api.routers import exobiology as route  # noqa: E402
from edfinder_api.routers import exobiology_samples as samples_route  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402
from v3_spansh.contracts import macro_grid_key  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
JOURNEYS = ROOT / "apps/web/cypress/fixtures/journeys"
# The choice, the fixture file and the system each recorded answer is about.
RECORDED_ANSWERS = {
    "exobiology-near-eta-carinae.json": ("stratum-tectonicas", "spansh-system-dumps", real.ETA_CARINAE),
    "exobiology-high-value.json": ("high-value", "spansh-species-sightings", real.STOCK_14),
    "exobiology-cucumisis.json": ("high-value", "spansh-cucumisis", real.OUTORST),
}
STRATUM = rules.SPECIES["stratum-tectonicas"]
ALONE, EVERYTHING = rules.CHOICES["stratum-tectonicas"].species, rules.CHOICES["high-value"].species
NOW = real.RECORDED


@pytest.fixture(scope="module")
def found() -> targets.Found:
    return real.found_near(ALONE)


def planets_of(stops) -> dict[str, targets.Target]:
    return {one.planet.name: one for stop in stops for one in stop.targets}


@pytest.fixture(scope="module")
def listed(found) -> dict[str, targets.Target]:
    return planets_of(targets.ranked(ALONE, found, 30, NOW))


def stratum(target: targets.Target) -> rules.Likely:
    return next(one.likely for one in target.finds if one.species is STRATUM)


def planet(found: targets.Found, name: str) -> rules.Planet:
    return next(one for one in found.planets if one.name == name)


def judged(found: targets.Found, one: rules.Planet) -> rules.Likely | None:
    return rules.likely(STRATUM, one, found.neighbours[one.system_id64])


# -- the rules, on real planets -------------------------------------------------------


@pytest.mark.parametrize("name", ["A 5", "B 6", "B 7", "B 8"])
def test_a_planet_whose_surface_map_lists_stratum_is_certain(listed, name):
    one = stratum(listed[f"Bleia Eork XR-U c19-6 {name}"])
    assert (one.chance, one.basis, one.biological_signals) == (1.0, "genus_list", 5)


def test_a_planet_where_players_logged_stratum_tectonicas_is_listed(listed):
    """The record's own landmarks name the species; the rules, which do not
    read them, say 99 in 100. Its star is class K; the companion that star
    goes round with is class G, which must not rule it out."""
    one = stratum(listed["Bleia Eork XF-L d9-8 B 6"])
    assert (one.chance, one.basis, one.biological_signals) == (0.99, "signals", 2)
    assert one.star == rules.Star("fits", "K")


@pytest.mark.parametrize("name, star", [("Bleia Eork WF-L d9-9 A 1", "G"), ("Bleia Eork WF-L d9-9 A 2", "G"),
                                        ("NGC 3324 Sector XP-F c11-4 2", "G")])
def test_a_planet_under_a_class_g_star_is_not_listed(found, listed, name, star):
    one = planet(found, name)
    assert name not in listed
    assert rules.deciding_star(one.body_pk, found.neighbours[one.system_id64], STRATUM["blocked_star_classes"]) \
        == rules.Star("blocked", star)
    # Its sister round the class M star of the same system is listed.
    assert "Bleia Eork WF-L d9-9 B 1" in listed


def test_a_surface_map_without_stratum_rules_the_planet_out(found, listed):
    one = planet(found, "NGC 3324 Sector QP-L b22-1 BC 2")
    assert one.genera == {"Bacterium"} and one.name not in listed


def test_too_heavy_to_have_been_measured_is_not_listed(found, listed):
    one = planet(found, "NGC 3324 Sector QP-L b22-1 A 1")
    assert one.gravity_g > 0.62 and one.name not in listed


@pytest.mark.parametrize("name, kelvin", [("NGC 3324 Sector SK-L b22-0 A 2", 164.903671),
                                          ("NGC 3324 Sector UU-F c11-2 1", 159.694839)])
def test_a_planet_colder_than_165_k_is_never_given_a_chance(found, name, kelvin):
    """Even one with 3 biological signals (the second)."""
    warm = real.found_near([{**STRATUM, "min_temperature_k": 150.0}])
    one = planet(warm, name)
    assert one.temperature_k == pytest.approx(kelvin)
    assert judged(warm, one) is None
    assert judged(warm, replace(one, temperature_k=165.0)) is not None


def test_the_kind_of_planet_and_its_atmosphere(found, listed):
    one = planet(found, "Bleia Eork XR-U c19-6 A 5")
    assert judged(found, replace(one, body_class="Rocky body")) is None
    for atmosphere in ("No atmosphere", "Ammonia", "Thick Ammonia", "Hot thick Ammonia", None):
        assert judged(found, replace(one, atmosphere=atmosphere)) is None, atmosphere
    assert judged(found, replace(one, atmosphere="Hot thin Sulphur dioxide")) is not None
    # None of the airless high metal content worlds of the twelve older
    # fixture systems, nor of these, is listed.
    assert all(rules.is_thin(target.planet.atmosphere) for target in listed.values())


def test_some_carbon_dioxide_planets_are_never_landable(found):
    """Hot and light ones, and hot ones with water vapour in the air. That is for a
    planet of which nothing says that it can be landed on."""
    one = planet(found, "Bleia Eork YR-U c19-1 3")
    assert (one.atmosphere, round(one.gravity_g, 1), one.is_landable) == ("Thin Carbon dioxide", 0.2, False)
    assert judged(found, one) is not None
    hot = replace(one, temperature_k=195.6)
    assert judged(found, hot) is None and judged(found, replace(hot, is_landable=True)) is not None
    assert judged(found, replace(one, temperature_k=195.5)) is not None
    assert judged(found, replace(hot, gravity_g=0.28)) is not None
    assert judged(found, replace(hot, gravity_g=0.28, water_in_air=True)) is None
    assert judged(found, replace(one, water_in_air=True)) is not None
    assert judged(found, replace(hot, atmosphere="Thin Ammonia", water_in_air=True)) is not None


def test_the_water_vapour_in_the_air_is_read_where_a_rule_asks(found):
    """Of a planet that a record says can be landed on it is not asked."""
    assert planet(found, "Bleia Eork VJ-P b39-1 B 3").water_in_air is True
    assert planet(found, "Bleia Eork YR-U c19-1 3").water_in_air is False
    assert planet(found, "Bleia Eork XF-L d9-8 B 6").water_in_air is None


def test_not_landable_counts_only_since_the_old_game_was_parted_from_the_new(found):
    """Before Odyssey nobody could land on a planet with an atmosphere, and the
    old version of the game said so until 29 November 2022."""
    old = planet(found, "Bleia Eork ZM-U c19-0 B 6")
    assert old.is_landable is False and old.updated_at < rules.ODYSSEY
    assert judged(found, old).landing == "old_record"
    parted = datetime(2022, 11, 29, tzinfo=timezone.utc)
    assert judged(found, replace(old, updated_at=parted - timedelta(days=1))).landing == "old_record"
    assert judged(found, replace(old, updated_at=parted)) is None
    assert judged(found, replace(old, updated_at=None)) is None
    assert judged(found, replace(old, is_landable=True)).landing == "yes"
    assert judged(found, replace(old, updated_at=parted, is_landable=True)).landing == "yes"


# A real planet whose signals nobody has told of. What a test asks about is put on it.
UNTOLD = "NGC 3324 Sector UU-F c11-4 1"


def with_(found, signals=None, gravity=0.37, kelvin=260.0, air="Sulphur dioxide", year=2021) -> rules.Likely | None:
    return judged(found, replace(
        planet(found, UNTOLD), gravity_g=gravity, temperature_k=kelvin, atmosphere=f"Thin {air}",
        updated_at=datetime(year, 6, 1, tzinfo=timezone.utc),
        signals={} if signals is None else {"Biological": signals}, signals_at=NOW))


@pytest.mark.parametrize("signals, gravity, kelvin, air, chance", [
    (1, 0.31, 199.9, "Ammonia", 0.77), (1, 0.32, 199.9, "Ammonia", 0.49), (1, 0.31, 200.0, "Sulphur dioxide", 0.15),
    (1, 0.50, 200.0, "Sulphur dioxide", 0.15),
    (1, 0.50, 299.9, "Carbon dioxide", 0.15), (1, 0.50, 300.0, "Sulphur dioxide", 0.09),
    (1, 0.40, 199.9, "Oxygen", 0.66), (1, 0.40, 200.0, "Oxygen", 0.29), (2, 0.40, 200.0, "Oxygen", 0.99),
    (1, 0.50, 250.0, "Carbon dioxide-rich", 0.99), (1, 0.50, 250.0, "Argon-rich", 0.99), (1, 0.50, 250.0, "Argon", 0.15),
    (2, 0.28, 180.0, "Ammonia", 0.99), (2, 0.62, 449.0, "Sulphur dioxide", 0.99),
    (3, 0.45, 300.0, "Sulphur dioxide", 0.98), (3, 0.46, 300.0, "Sulphur dioxide", 0.94), (5, 0.62, 300.0, "Oxygen", 0.94),
    # Light planets have three signals or more, and the few with less seldom have it.
    (3, 0.27, 180.0, "Ammonia", 0.25), (3, 0.2753, 180.0, "Ammonia", 0.86), (4, 0.20, 180.0, "Ammonia", 0.98),
    (1, 0.2753, 180.0, "Carbon dioxide", 0.07), (2, 0.25, 180.0, "Carbon dioxide", 0.81),
    (2, 0.2753, 180.0, "Carbon dioxide", 0.45), (3, 0.20, 180.0, "Carbon dioxide", 0.98),
    (6, 0.05, 420.0, "Water", 0.18), (7, 0.05, 420.0, "Water", 0.80), (8, 0.05, 420.0, "Water", 0.97),
])
def test_the_chances_by_signals(found, signals, gravity, kelvin, air, chance):
    """The edges are the measured tables' own; each is put on a real planet."""
    likely = with_(found, signals, gravity, kelvin, air)
    assert (likely.chance, likely.basis, likely.biological_signals) == (chance, "signals", signals)


@pytest.mark.parametrize("gravity, kelvin, air, year, chance", [
    (0.10, 180.0, "Ammonia", 2021, 0.97), (0.2753, 180.0, "Ammonia", 2026, 0.97), (0.28, 180.0, "Ammonia", 2021, 0.95),
    (0.31, 180.0, "Ammonia", 2021, 0.95), (0.32, 199.9, "Ammonia", 2021, 0.88), (0.32, 200.0, "Sulphur dioxide", 2021, 0.44),
    (0.05, 420.0, "Water", 2021, 0.45), (0.05, 420.0, "Water", 2026, 0.45),
    (0.36, 199.9, "Sulphur dioxide", 2021, 0.69), (0.36, 200.0, "Sulphur dioxide", 2021, 0.28),
    (0.41, 199.9, "Sulphur dioxide", 2022, 0.58), (0.41, 200.0, "Sulphur dioxide", 2022, 0.18),
    (0.50, 260.0, "Sulphur dioxide", 2021, 0.15), (0.55, 260.0, "Sulphur dioxide", 2021, 0.08),
    # A newer record would have told of life. Of a light planet it says nothing: there is always some.
    (0.31, 180.0, "Ammonia", 2023, 0.90), (0.31, 180.0, "Ammonia", 2026, 0.61), (0.35, 180.0, "Ammonia", 2025, 0.74),
    (0.35, 180.0, "Ammonia", 2026, 0.57), (0.35, 200.0, "Sulphur dioxide", 2026, 0.28), (0.36, 199.9, "Sulphur dioxide", 2023, 0.53),
    (0.36, 199.9, "Sulphur dioxide", 2024, 0.53), (0.36, 199.9, "Sulphur dioxide", 2025, 0.29),
    (0.36, 199.9, "Sulphur dioxide", 2026, 0.14),
    (0.36, 199.9, "Sulphur dioxide", 2027, 0.14), (0.41, 200.0, "Sulphur dioxide", 2024, 0.12),
])
def test_the_chances_where_no_life_was_told(found, gravity, kelvin, air, year, chance):
    likely = with_(found, None, gravity, kelvin, air, year)
    assert (likely.chance, likely.basis, likely.biological_signals) == (chance, "gravity", None)


@pytest.mark.parametrize("air, gravity, kelvin, land_from, one_fewer", [
    # Under these two one signal is enough. The page said two, and that one usually is not.
    ("Carbon dioxide-rich", 0.40, 250.0, 1, None), ("Argon-rich", 0.40, 180.0, 1, None), ("Carbon dioxide-rich", 0.20, 180.0, 1, None),
    # On a light planet under carbon dioxide two, and not three; near the limit for the other kinds three.
    ("Carbon dioxide", 0.25, 180.0, 2, 0.07), ("Carbon dioxide", 0.26, 180.0, 3, 0.45),
    # Under ammonia four, and not three, which mostly are the other kinds.
    ("Ammonia", 0.27, 180.0, 4, 0.25), ("Ammonia", 0.2753, 180.0, 3, 0.02),
    ("Sulphur dioxide", 0.40, 250.0, 2, 0.15), ("Sulphur dioxide", 0.50, 300.0, 2, 0.09), ("Sulphur dioxide", 0.40, 180.0, 2, 0.49),
    ("Ammonia", 0.30, 180.0, 2, 0.77), ("Oxygen", 0.40, 180.0, 2, 0.66), ("Water", 0.05, 420.0, 7, 0.18),
])
def test_from_how_many_signals_on_to_land(found, air, gravity, kelvin, land_from, one_fewer):
    """By the table of the chances and nothing else: from there on 8 in 10 or more, and with fewer never
    more than with one fewer, which is what the page says."""
    one = replace(planet(found, UNTOLD), atmosphere=f"Thin {air}", gravity_g=gravity, temperature_k=kelvin)
    assert rules.signals_to_land(STRATUM, one) == (land_from, one_fewer)

    def chance(signals: int) -> float:
        likely = with_(found, signals, gravity, kelvin, air)
        return 0.0 if likely is None else likely.chance
    assert all(chance(signals) >= 0.8 for signals in range(land_from, 12))
    assert all(chance(signals) <= (one_fewer or 0) for signals in range(1, land_from))


def test_a_species_with_no_figures_by_signals_says_nothing_of_them(found):
    assert rules.signals_to_land(cells.SPECIES["recepta-conditivus"], planet(found, UNTOLD)) is None


def test_less_than_5_in_100_is_not_listed(found, listed):
    assert with_(found, None, 0.62) is None and with_(found, 5, 0.05, 420.0, "Water") is None
    assert with_(found, 1, 0.20, 180.0, "Ammonia") is None and with_(found, 2, 0.2753, 180.0, "Ammonia") is None
    assert with_(found, None, 0.37, year=2026) is None and with_(found, None, 0.37, year=2025) is not None
    assert planet(found, UNTOLD).updated_at.year == 2026 and UNTOLD not in listed


def test_a_warmth_or_an_air_that_is_not_known_gives_no_figure(found):
    """Whether it is above 165 K is not known then, nor whether the air is thin."""
    one = replace(planet(found, UNTOLD), signals={"Biological": 2}, signals_at=NOW)
    assert judged(found, one) is not None
    assert judged(found, replace(one, temperature_k=None)) is None and judged(found, replace(one, atmosphere=None)) is None


def test_the_chances_come_true_on_planets_they_were_not_made_from(found):
    """800 mapped planets drawn at random (tests/fixtures/exobiology/README.md). The
    rules are not told what the map says. Of each figure as many have it as it
    says, to within three times the luck of the draw."""
    rows = json.loads((ROOT / "tests/fixtures/exobiology/stratum-mapped.json").read_text(encoding="utf-8"))
    by_chance, left_out = {}, []
    for air, gravity, kelvin, signals, stars, there in rows:
        one = replace(planet(found, UNTOLD), atmosphere=air, gravity_g=gravity, temperature_k=kelvin, body_pk=9,
                      signals={"Biological": signals}, signals_at=NOW)
        around = {9: body(9, 1, "planet"), **{
            place: body(place, place + 1 if place < len(stars) else None, star_class=star)
            for place, star in enumerate(stars, 1)}}
        likely = rules.likely(STRATUM, one, around)
        (left_out if likely is None else by_chance.setdefault(likely.chance, [])).append(there)
    assert len(rows) == 800 and len(left_out) > 50 and sum(left_out) == 0
    for chance, there in by_chance.items():
        luck = math.sqrt(chance * (1 - chance) * len(there))
        assert abs(sum(there) - chance * len(there)) <= 3 * luck + 1, chance
    said = sum(chance * len(there) for chance, there in by_chance.items())
    assert said == pytest.approx(sum(map(sum, by_chance.values())), rel=0.03)


@pytest.mark.parametrize("signals, at_it, past_it", [
    *((signals, {"gravity_g": 0.62}, {"gravity_g": 0.6201}) for signals in (1, 2, 3)),
    *((signals, {"temperature_k": 450.0}, {"temperature_k": 450.1}) for signals in (None, 1, 2, 3)),
])
def test_past_the_heaviest_or_the_hottest_only_what_says_it_is_there_counts(found, signals, at_it, past_it):
    one = replace(planet(found, UNTOLD), updated_at=datetime(2021, 6, 1, tzinfo=timezone.utc),
                  signals={} if signals is None else {"Biological": signals}, signals_at=NOW)
    assert judged(found, replace(one, **at_it)) is not None and judged(found, replace(one, **past_it)) is None
    mapped = replace(one, **past_it, genera=frozenset({"Stratum", "Bacterium"}))
    assert (judged(found, mapped).basis, judged(found, mapped).chance) == ("genus_list", 1.0)
    logged = replace(one, **past_it, seen={"Stratum_07_K": NOW})
    assert judged(found, logged).basis == "seen"


def test_signals_counted_before_odyssey_say_nothing_about_life(found):
    one = replace(planet(found, UNTOLD), signals={"Geological": 3}, signals_at=NOW,
                  updated_at=rules.ODYSSEY + timedelta(days=1))
    assert judged(found, one) is None
    before = replace(one, signals_at=rules.ODYSSEY - timedelta(days=1))
    assert judged(found, before).basis == "gravity"


# -- the deciding star ----------------------------------------------------------------


def body(pk, parent, kind="star", star_class=None, radius=700_000.0, temperature=5000.0):
    return rules.Neighbour(pk, parent, kind, star_class, radius, temperature, NOW)


def test_the_main_star_is_the_one_they_arrive_at(found):
    """And not the first of the system's stars that is on record, nor a planet."""
    far = replace(body(1, None, star_class="M5"), distance_from_arrival_ls=1_730.0)
    main = replace(body(2, None, star_class="N"), distance_from_arrival_ls=0.0)
    here = {7: {1: far, 2: main}, 8: {1: far}, 9: {1: replace(main, star_class=None)}}
    told = replace(found, neighbours=here)
    assert [told.main_star(one) for one in (7, 8, 9, 10)] == ["N", None, None, None]


def star_of(*bodies):
    everything = {one.body_pk: one for one in bodies}
    return rules.deciding_star(9, everything, STRATUM["blocked_star_classes"], STRATUM["blocked_when_alone"])


def test_the_brightest_star_a_planet_goes_round_decides():
    planet_, centre = body(9, 1, "planet"), body(1, None, "barycentre")
    k = body(2, 1, star_class="K4")
    bright_g = body(3, 1, star_class="G2", temperature=6000.0)
    dim_g = body(3, 1, star_class="G9", radius=300_000.0)
    assert star_of(planet_, centre, k, bright_g) == rules.Star("blocked", "G")
    assert star_of(planet_, centre, k, dim_g) == rules.Star("fits", "K")
    # A brown dwarf's moon is lit by the star the brown dwarf goes round.
    dwarf = body(2, 1, star_class="T5", radius=70_000.0, temperature=900.0)
    assert star_of(body(9, 2, "planet"), dwarf, body(1, None, star_class="A3")) == rules.Star("blocked", "A")


def test_a_distant_companion_star_does_not_decide():
    """The planet goes round the class K star alone; a brighter class G star
    shares that star's centre point."""
    k, g = body(2, 1, star_class="K4"), body(3, 1, star_class="G2", temperature=6000.0)
    assert star_of(body(9, 2, "planet"), k, g, body(1, None, "barycentre")) == rules.Star("fits", "K")


def test_a_star_that_cannot_be_told_keeps_the_planet():
    planet_, centre = body(9, 1, "planet"), body(1, None, "barycentre")
    k, g = body(2, 1, star_class="K4"), body(3, 1, star_class="G2", radius=None)
    # Which is brighter is not known.
    assert star_of(planet_, centre, k, g) == rules.Star("unknown", "G or K")
    # What it goes round is not known, and the stars disagree, then agree.
    assert star_of(body(9, None, "planet"), k, g) == rules.Star("unknown", "G or K")
    assert star_of(body(9, None, "planet"), k) == rules.Star("fits", "K")
    assert star_of(body(9, None, "planet"), g) == rules.Star("blocked", "G")
    # A class the rule was not measured on, and no star at all.
    for odd in ("C5", "CN5", "MS4", "S3", "DA2", "AEBE4"):
        assert star_of(planet_, body(1, None, star_class=odd)).state == "unknown", odd
    assert star_of(planet_) == rules.Star("unknown", None)


def test_a_neutron_star_alone_rules_the_planet_out_and_a_t_tauri_star_fits():
    """With another star about it is not known: a planet of a brown dwarf beside a
    neutron star has it."""
    planet_ = body(9, 1, "planet")
    for name in ("N0", "Neutron Star"):
        alone = body(1, None, star_class=name, radius=10.0, temperature=9_000_000.0)
        assert star_of(planet_, alone) == rules.Star("blocked", "N")
        dwarf = body(2, 1, star_class="Y1", radius=70_000.0, temperature=400.0)
        assert star_of(body(9, 2, "planet"), dwarf, alone) == rules.Star("unknown", "N")
    for name in ("TTS5", "T Tauri Star"):
        assert star_of(planet_, body(1, None, star_class=name)) == rules.Star("fits", "TTS")


def test_damaged_parents_do_not_go_round_for_ever():
    assert star_of(body(9, 1, "planet"), body(1, 2, "barycentre"), body(2, 1, "barycentre")).state == "unknown"


# -- the bonus, the pay and the time ---------------------------------------------------


def test_walked_on_is_unknown_until_there_is_a_record_and_changes_only_its_planet(found, listed):
    assert {(one.walked.state, one.walked.seen_at) for one in listed.values()} == {("unknown", None)}
    name = "Bleia Eork ZM-U c19-0 B 6"
    pk, seen = listed[name].planet.body_pk, NOW - timedelta(days=2)
    after = {}
    for state in ("yes", "no"):
        now = planets_of(targets.ranked(ALONE, replace(found, walked={pk: ranking.Walked(state, seen)}), 30, NOW))
        after[state] = now[name]
        assert after[state].walked == ranking.Walked(state, seen)
        assert {one.walked.state for other, one in now.items() if other != name} == {"unknown"}
    # A walk lowers the chance; it does not end it.
    assert after["yes"].bonus.chance == 0.25 and after["no"].bonus.chance == pytest.approx(1, abs=0.002)
    assert after["yes"].pay_cr < listed[name].pay_cr < after["no"].pay_cr


@pytest.mark.parametrize("group, days, visited, chance", [
    ("nothing_recent", 0, False, 1.0),
    # Half of two years: half of the way to 20 of 58, for somebody was there.
    ("nothing_recent", 365.25, False, 1 - 0.5 * 21 / 60 * 0.75), ("recent_upload", 365.25, False, 1 - 0.5 * 21 / 60 * 0.75),
    ("recent_upload", 730.5, False, 1 - 21 / 60 * 0.75), ("recent_upload", 4000, False, 1 - 21 / 60 * 0.75),
    ("signals", 730.5, False, 1 - 19 / 36 * 0.75),
    # Mapped since it was seen free: no better than one with no record.
    ("genus_list", 1, True, 1 - 8 / 13 * 0.75),
    # A clock that is a little ahead makes nothing better than certain.
    ("signals", -1, False, 1.0),
])
def test_seen_free_is_worth_less_the_older_it_is(group, days, visited, chance):
    walked = ranking.Walked("no", NOW - timedelta(days=days), visited)
    assert ranking.bonus(walked, group, NOW).chance == pytest.approx(chance)
    # Never worse than knowing nothing at all of a planet somebody was near.
    group = "recent_upload" if group == "nothing_recent" else group
    assert ranking.bonus(walked, group, NOW).chance >= ranking.bonus(ranking.Walked(), group, NOW).chance - 1e-9


@pytest.mark.parametrize("name, group, share", [
    # 0.19 g; 0.40 g with 2 signals; 0.36 g and 0.15 g, and nobody has told of life. Only
    # the third is reported lately, and how near people live is not known here.
    ("Bleia Eork XR-U c19-6 A 5", "genus_list", 0.95), ("Bleia Eork XF-L d9-8 B 6", "signals", 0.5),
    ("NGC 3324 Sector ZA-E c12-0 2", "recent_upload", 0.5), ("Bleia Eork ZM-U c19-0 B 6", "nothing_recent", 0.6),
])
def test_the_chance_of_the_bonus_comes_from_what_the_records_say(listed, name, group, share):
    bonus = listed[name].bonus
    assert (bonus.basis, bonus.walked_share, bonus.walked, bonus.of, bonus.people_ly) == (group, share, None, None, None)
    # Of those walked on, 1 in 4 still pays it.
    assert bonus.chance == pytest.approx(1 - share + share * 0.25)


def shares(found, group, gravity, signals, younger, planet_=None):
    """With people 12, 40, 320 and 3,000 ly away, and where that is not known."""
    one = replace(planet_ or planet(found, UNTOLD), gravity_g=gravity,
                  signals={} if signals is None else {"Biological": signals})
    return [ranking.bonus(ranking.Walked(), group, NOW, one, people_ly, younger).walked_share
            for people_ly in (12.0, 40.0, 320.0, 3000.0, None)]


@pytest.mark.parametrize("gravity, signals, younger, said", [
    # The lighter ones, whatever is told of life.
    (0.28, None, False, [0.95, 0.85, 0.65, 0.3, 0.6]), (0.28, 1, False, [0.95, 0.85, 0.65, 0.3, 0.6]),
    (0.05, 5, True, [0.95, 0.95, 0.9, 0.6, 0.8]),
    # The heavier ones go by their signals as well.
    (0.281, 2, False, [0.9, 0.65, 0.45, 0.25, 0.5]), (0.45, 3, True, [0.95, 0.9, 0.75, 0.6, 0.75]),
    (0.40, 1, False, [0.8, 0.5, 0.3, 0.15, 0.35]), (0.40, 1, True, [0.95, 0.8, 0.6, 0.4, 0.6]),
    (0.40, None, False, [0.7, 0.4, 0.2, 0.1, 0.25]), (0.40, None, True, [0.9, 0.7, 0.5, 0.3, 0.5]),
])
def test_a_high_metal_content_world_goes_by_all_that_was_counted(found, gravity, signals, younger, said):
    for group in ("signals", "recent_upload", "nothing_recent"):
        assert shares(found, group, gravity, signals, younger) == said
    # Mapped, it has more often been walked on, or as often.
    for group in ("mapped", "genus_list"):
        assert all(one >= other for one, other in zip(shares(found, group, gravity, signals, younger), said, strict=True))
    # Walked on or seen free today, none of that says any more.
    one = replace(planet(found, UNTOLD), gravity_g=gravity)
    for state, chance in (("yes", 0.25), ("no", 1)):
        assert ranking.bonus(ranking.Walked(state, NOW), "signals", NOW, one, 12.0, younger).chance == chance
    # Seen free a year ago: half of the way to one that somebody told of lately.
    free = ranking.bonus(ranking.Walked("no", NOW - timedelta(days=365.25)), "nothing_recent", NOW, one, 320.0)
    assert free.chance == pytest.approx(1 - 0.5 * free.walked_share * 0.75)
    assert free.walked_share == ranking.bonus(ranking.Walked(), "signals", NOW, one, 320.0, True).walked_share


@pytest.mark.parametrize("people_ly, at", [
    (0.0, 0), (25.0, 0), (25.1, 1), (50.0, 1), (50.1, 2), (1000.0, 2), (1000.1, 3), (30_000.0, 3)])
def test_the_steps_of_the_distance_to_people(found, people_ly, at):
    one = replace(planet(found, UNTOLD), gravity_g=0.40)
    told_ = ranking.bonus(ranking.Walked(), "nothing_recent", NOW, one, people_ly)
    assert (told_.walked_share, told_.people_ly) == ([0.7, 0.4, 0.2, 0.1][at], people_ly)
    # Of the other kinds of planet only the sign was counted: its odds, times something for the distance.
    for other in (replace(one, body_class="Rocky body"), replace(one, gravity_g=None)):
        for group, (walked, of) in {"signals": (18, 34), "nothing_recent": (13, 47)}.items():
            alone = ranking.bonus(ranking.Walked(), group, NOW, other)
            assert (alone.walked, alone.of, alone.walked_share, alone.people_ly) == (walked, of, None, None)
            before = (walked + 1) / (of + 2)
            assert alone.chance == pytest.approx(1 - before * 0.75)
            near = ranking.bonus(ranking.Walked(), group, NOW, other, people_ly)
            odds = [2.3, 1.2, 0.8, 0.5][at] * before / (1 - before)
            assert (near.walked, near.of, near.people_ly) == (walked, of, people_ly)
            assert near.walked_share == pytest.approx(odds / (1 + odds))
            assert near.chance == pytest.approx(1 - near.walked_share * 0.75)


def test_the_age_of_the_record_is_that_of_the_planets_own(found):
    """And what the member told of it themself makes it no younger."""
    name = "Bleia Eork XF-L d9-8 B 6"
    pk, system = planet(found, name).body_pk, planet(found, name).system_id64
    fresh = replace(found, planets=[replace(one, updated_at=NOW - timedelta(days=700)) if one.name == name else one
                                    for one in found.planets])

    def share(what):
        return next(one for one in targets.judged(ALONE, what, NOW) if one.planet.body_pk == pk).bonus.walked_share
    assert (share(found), share(fresh), share(replace(fresh, own_reports=[pk]))) == (0.5, 0.75, 0.5)
    # Nor do signals that only they have told of count as somebody else's.
    assert share(replace(found, others={pk: replace(planet(found, name), signals={})})) == 0.25
    # And how near people live is that of its own system.
    assert (share(replace(fresh, people_ly={system: 3000.0})), share(replace(fresh, people_ly={1: 3000.0}))) == (0.6, 0.75)


def test_the_lines_of_shares_are_whole():
    """There is one for every planet of the kind, and none says it is sure."""
    lines = rules.RULES["bonus"]["walked_shares"]["lines"]
    for mapped, younger in itertools.product((False, True), repeat=2):
        *_, last = of_these = [one for one in lines if (one["mapped"], one["younger"]) == (mapped, younger)]
        assert set(last) == {"mapped", "younger", "shares", "any"} and len(of_these) >= 3
    for one in lines:
        assert len(one["shares"]) == 4 and one["shares"] == sorted(one["shares"], reverse=True)
        assert 0.05 <= one["shares"][-1] <= one["any"] <= one["shares"][0] <= 0.95


def test_an_old_record_is_shown_but_not_ranked_by(found, listed):
    """Decision D3: the date of a record from before Odyssey changes nothing
    in the figures."""
    name = "Bleia Eork ZM-U c19-0 B 6"
    younger = [replace(one, updated_at=rules.ODYSSEY + timedelta(days=1), is_landable=True)
               if one.name == name else one for one in found.planets]
    again = planets_of(targets.ranked(ALONE, replace(found, planets=younger), 30, NOW))
    assert stratum(listed[name]).landing == "old_record" and stratum(again[name]).landing == "yes"
    assert again[name].pay_cr == listed[name].pay_cr


def test_the_glossary_says_the_minutes_of_a_landing_that_the_list_counts():
    """It is written twice: in rules.json, which the sums read, and in the words a member reads."""
    words = (ROOT / "apps/web/src/lib/words/glossary.ts").read_text(encoding="utf-8")
    assert f"A landing counts as {rules.RULES['time']['minutes_per_landing']:g} minutes" in words


def test_the_pay_and_the_minutes_by_hand():
    """2 jumps, 9 planets, 99 in 100, an even chance of the bonus."""
    assert ranking.pay(19_010_800, ranking.Bonus(0.5, "walked_on")) == 19_010_800 * 3
    assert ranking.trip_minutes(2, 9) + ranking.landing_minutes([0.99]) == pytest.approx(
        1.2 * 2 + 0.83 + 0.083 * 9 + 0.99 * 27) == pytest.approx(30.707)
    assert ranking.with_bonus(19_010_800) == 95_054_000
    # A second species adds 16 minutes; the likelier one is what they land for.
    assert ranking.landing_minutes([0.4, 1.0]) == pytest.approx(27 + 0.4 * 16)
    # Six minutes for a system looked at and left, with one jump and the scan of nine planets in them.
    assert ranking.minutes_if_nothing(9) == pytest.approx(6 - 1.2 - 0.83 - 0.083 * 9)
    assert ranking.minutes_if_nothing(60) == 0
    # Ten where one planet was mapped for nothing: four more, as often as nothing is there.
    assert ranking.trip_minutes(1, 9) + ranking.minutes_if_nothing(9) + ranking.landing_minutes([0.0], to_map=True) == pytest.approx(10)
    assert ranking.landing_minutes([0.49], to_map=True) == pytest.approx(0.49 * 27 + 0.51 * 4)
    assert ranking.landing_minutes([0.4, 0.5], to_map=True) == pytest.approx(0.5 * 27 + 0.4 * 16 + 0.3 * 4)
    # Nobody maps one to see whether it is there where that is as good as sure.
    assert ranking.landing_minutes([0.98], to_map=True) == ranking.landing_minutes([0.98])
    assert ranking.none_there([0.4, 0.5]) == pytest.approx(0.3) and ranking.none_there([1.0, 0.4]) == 0


def test_what_a_miss_costs_is_in_the_minutes_as_often_as_it_happens(found):
    """By hand, for every system: the two outcomes, each with its chance."""
    mapped = 0
    for stop in targets.ranked(ALONE, found, 30, NOW):
        chances = [chance for one in stop.targets for chance in one.chances]
        nothing = math.prod(1 - chance for chance in chances)
        way = 1.2 * stop.jumps + 0.83 + 0.083 * stop.planets_known
        far = [chance for one in stop.targets if one.planet.distance_from_arrival_ls >= 10_000 for chance in one.chances]
        # Four minutes for each planet that is mapped and left: its signals were counted, and no map has told of it.
        maps = [chance for one in stop.targets for chance in one.chances
                if one.planet.signals.get("Biological") and not one.planet.genera and not one.planet.seen and chance < 0.98]
        mapped += len(maps)
        there = (way + 27 * sum(chances) + 5 * (1 - math.prod(1 - chance for chance in far))
                 + 4 * sum(1 - chance for chance in maps))
        assert stop.minutes == pytest.approx(there + nothing * max(0, 6 - 1.2 - 0.83 - 0.083 * stop.planets_known))
        assert stop.pay_if_there_cr == pytest.approx(sum(
            one.pay_cr / chance for one in stop.targets for chance in one.chances))
    assert mapped > 3


def test_the_flight_to_far_planets_adds_five_minutes_once(found):
    """Two planets of one system, both sure: how far they are is all that differs."""
    both = [one for one in found.planets if one.name in ("Bleia Eork XR-U c19-6 A 5", "Bleia Eork XR-U c19-6 B 6")]
    assert all(one.distance_from_arrival_ls < 10_000 for one in both)

    def stop(*distances):
        planets = [replace(one, distance_from_arrival_ls=ls) for one, ls in zip(both, distances, strict=True)]
        return targets.ranked(ALONE, replace(found, planets=planets), 30, NOW)[0]

    near = stop(500, 9_999.9)
    assert stop(None, None).minutes == near.minutes
    for distances in ((500, 10_000), (12_000, 12_400), (12_000, 400_000)):
        far = stop(*distances)
        assert far.minutes == pytest.approx(near.minutes + 5)
        assert far.pay_cr == near.pay_cr and far.cr_per_hour < near.cr_per_hour
        # Once the far ones are marked, nobody flies out there.
        left = [one for one in far.targets if not one.far]
        if left:
            assert targets.with_only(far, left).minutes == pytest.approx(
                targets.with_only(near, [one for one in near.targets if one.planet.body_pk == left[0].planet.body_pk]).minutes)
    # As often as something is there: neither, one or both.
    assert ranking.flight_minutes([0.4, 0.5]) == pytest.approx(5 * 0.7) and ranking.flight_minutes([]) == 0


@pytest.mark.parametrize("distance, reach, count", [(0, 30, 0), (0.1, 30, 1), (30, 30, 1), (30.1, 30, 2), (90, 30, 3)])
def test_jumps(distance, reach, count):
    assert ranking.jumps(distance, reach) == count


def test_the_order_is_credits_an_hour_and_a_longer_jump_range_never_costs(found, listed):
    stops = targets.ranked(ALONE, found, 30, NOW)
    rates = [round(one.cr_per_hour) for one in stops]
    assert len(listed) == 36 and rates == sorted(rates, reverse=True)
    further = {one.system.id64: one for one in targets.ranked(ALONE, found, 80, NOW)}
    assert all(further[one.system.id64].jumps <= one.jumps for one in stops)
    assert {one.jumps for one in further.values()} == {1}


def test_planets_of_one_system_are_one_stop_and_share_the_way_there(found, listed):
    stops = targets.ranked(ALONE, found, 30, NOW)
    assert len({one.system.id64 for one in stops}) == len(stops) < len(listed)
    stop = next(one for one in stops if one.system.name == "Bleia Eork XR-U c19-6")
    assert {one.planet.name[len("Bleia Eork XR-U c19-6 "):] for one in stop.targets} == {"A 5", "B 6", "B 7", "B 8"}
    # Four landings, each certain, and one trip: not four trips.
    assert stop.pay_cr == pytest.approx(sum(one.pay_cr for one in stop.targets))
    assert stop.minutes == pytest.approx(ranking.trip_minutes(stop.jumps, stop.planets_known) + 4 * 27)
    alone = replace(found, planets=[one for one in found.planets if one.name == "Bleia Eork XR-U c19-6 A 5"])
    single = targets.ranked(ALONE, alone, 30, NOW)[0]
    assert stop.cr_per_hour > single.cr_per_hour


def test_the_list_is_cut_between_stops(found, monkeypatch):
    stops = targets.ranked(ALONE, found, 30, NOW)
    for most in (1, 5, 12, 36):
        monkeypatch.setattr(targets, "TARGETS_MAX", most)
        kept = targets.listed(stops)
        count = sum(len(one.targets) for one in kept)
        assert kept == stops[:len(kept)] and (count <= most or len(kept) == 1)
        assert len(kept) == len(stops) or count + len(stops[len(kept)].targets) > most


def test_the_pressure_is_the_true_one(listed):
    """The stored number is 101,325 times too small
    (shared_contracts/surface_pressure.py)."""
    given = {one["name"]: one["surfacePressure"] for record in real.records().values()
             for one in record["bodies"] if one.get("surfacePressure")}
    for name, one in listed.items():
        assert one.pressure_atm == pytest.approx(given[name], rel=1e-9), name
        assert 0 < one.pressure_atm <= 0.1, name


# -- the other high-value species -----------------------------------------------------

# Real planets on which players logged the species, as Spansh lists them
# (tests/fixtures/exobiology/README.md). The cheaper ones, which are not looked for,
# have none.
LOGGED = {
    "cactoida-vermis": "NGC 3293 Sector AQ-X c1-3 D 2", "clypeus-speculumi": "NGC 3324 Sector MI-S d4-8 6 a",
    "concha-biconcavis": "Graea Eork CA-E c0 4 a", "fonticulua-fluctus": "NGC 3324 Sector TJ-Q c5-3 1 e",
    "fonticulua-segmentatus": "Blae Eork YS-Z b33-0 3 a", "fumerola-extremus": "Stock 14 Sector MS-T c3-0 1 d a",
    "recepta-conditivus": "NGC 3324 Sector QP-L b22-1 BC 5", "recepta-deltahedronix": "Col 228 Sector UT-R d4-3 2 e a",
    "stratum-cucumisis": "Outorst KW-E d11-18 1 d",
    "tussock-stigmasis": "NGC 3293 Sector HC-U c3-2 10 e", "tussock-virgam": "Bleia Eork GY-S c20-2 A 1 a",
}


@pytest.fixture(scope="module")
def everywhere() -> targets.Found:
    """What is read for every species, in the systems of all three files."""
    near = real.found_near(EVERYTHING)
    far = real.found_near(EVERYTHING, start=real.STOCK_14, radius_ly=100_000, name="spansh-species-sightings")
    other = real.found_near(EVERYTHING, start=real.OUTORST, radius_ly=100_000, name="spansh-cucumisis")
    return targets.Found(centre=near.centre, systems_looked_at=0, searched_ly=0,
                         systems={**near.systems, **far.systems, **other.systems},
                         planets=[*near.planets, *far.planets, *other.planets],
                         neighbours={**near.neighbours, **far.neighbours, **other.neighbours})


def grows_on(one: rules.Planet) -> set[str]:
    """Those looked for that can grow on such a planet, whatever its star."""
    return {name for name, species in cells.SPECIES.items() if cells.looked_for(species) and cells.homes(species, one)}


def test_each_species_can_grow_where_players_logged_it(everywhere):
    looked_for = {name for name, species in cells.SPECIES.items() if cells.looked_for(species)}
    assert set(LOGGED) == looked_for and len(EVERYTHING) == 20 and STRATUM in filter(cells.looked_for, EVERYTHING)
    known = {one.name: one for name in ("spansh-system-dumps", "spansh-species-sightings", "spansh-cucumisis")
             for one in every_planet(name)}
    for species, name in LOGGED.items():
        assert species in grows_on(known[name]), species
    # The one find that is not read: under carbon dioxide, which nobody has measured.
    assert set(LOGGED.values()) - {one.name for one in everywhere.planets} == {LOGGED["recepta-deltahedronix"]}


COUNTS = {"cactoida-vermis": 5, "clypeus-speculumi": 2, "concha-biconcavis": 1, "fonticulua-fluctus": 1,
          "fonticulua-segmentatus": 1, "fumerola-extremus": 2, "recepta-conditivus": 2, "recepta-deltahedronix": 2,
          "stratum-cucumisis": 3, "tussock-stigmasis": 1, "tussock-virgam": 4}


def test_which_species_can_grow_on_the_real_planets(everywhere):
    counts: dict[str, int] = {}
    for one in everywhere.planets:
        for species in grows_on(one):
            counts[species] = counts.get(species, 0) + 1
    assert counts == COUNTS


@pytest.mark.parametrize("name, change", [
    ("clypeus-speculumi", {"distance_from_arrival_ls": 2499.0}), ("clypeus-speculumi", {"distance_from_arrival_ls": None}),
    ("clypeus-speculumi", {"temperature_k": 195.6}),
    ("fumerola-extremus", {"volcanism": "No volcanism"}), ("fumerola-extremus", {"volcanism": None}),
    ("fumerola-extremus", {"volcanism": "Minor Water Geysers"}),
    ("concha-biconcavis", {"gravity_g": 0.2754}),
    ("concha-biconcavis", {"temperature_k": 53.1}), ("concha-biconcavis", {"gravity_g": None}),
    ("concha-biconcavis", {"temperature_k": None}), ("concha-biconcavis", {"body_class": "Icy body"}),
    ("concha-biconcavis", {"atmosphere": "Nitrogen"}), ("concha-biconcavis", {"atmosphere": "Thin Neon"}),
])
def test_one_thing_outside_the_range_rules_a_species_out(everywhere, name, change):
    one = planet(everywhere, LOGGED[name])
    assert name in grows_on(one) and name not in grows_on(replace(one, **change))


def test_a_kind_that_was_not_measured_is_as_narrow_as_the_finds(everywhere):
    """Recepta under carbon dioxide: players logged it there, and no more is known. It
    needs some sulphur dioxide in the air, and the pressure is the true one."""
    under = replace(real.unmeasured(planet(everywhere, LOGGED["recepta-conditivus"]), {"Biological": 2}),
                    stored_pressure=0.05 / 101_325)
    both = {"recepta-conditivus", "recepta-deltahedronix"}
    assert both <= grows_on(under) and both <= grows_on(replace(under, stored_pressure=None))
    likely = on(under, "recepta-conditivus")
    assert (likely.basis, likely.chance, likely.sightings, likely.known) == ("signals", None, 154, False)
    for change in ({"sulphur_dioxide_pct": 1.0}, {"sulphur_dioxide_pct": None}, {"stored_pressure": 0.11 / 101_325},
                   {"volcanism": "Minor Water Geysers"}):
        assert not both & grows_on(replace(under, **change)), change


def test_a_hot_thin_atmosphere_rules_nothing_out(everywhere):
    one = planet(everywhere, LOGGED["tussock-stigmasis"])
    assert "tussock-stigmasis" in grows_on(replace(one, atmosphere="Hot thin Sulphur dioxide"))


def test_no_planet_a_species_can_grow_on_is_left_unread(everywhere):
    """What PostgreSQL is asked for never leaves out a planet of a kind that was
    measured (tests/helpers/exobiology_systems.py asks the same)."""
    read = {one.body_pk for one in everywhere.planets}
    for name in ("spansh-system-dumps", "spansh-species-sightings", "spansh-cucumisis"):
        for one in every_planet(name):
            measured = any(cells.measured(kind) for name in grows_on(one) for kind in cells.homes(cells.SPECIES[name], one))
            if (one.is_landable or one.updated_at < rules.ODYSSEY) and measured:
                assert one.body_pk in read, one.name


def every_planet(name: str) -> list[rules.Planet]:
    """Every planet with a thin atmosphere, in no window at all."""
    wide = [{"value_cr": 20_000_000, "grows": [{"atmosphere": [gas], "body_classes": [kind], "gravity_g": [0, 99], "temperature_k": [0, 9999],
                        "min_sulphur_dioxide_pct": 0.0, "chance_by_signals": []}
                       for gas in ("ammonia", "argon", "carbon dioxide", "methane", "neon", "neon-rich", "nitrogen",
                                   "oxygen", "sulphur dioxide", "water")
                       for kind in ("High metal content world", "Rocky body", "Rocky Ice world", "Icy body")]}]
    start = next(iter(real.records(name)))
    planets = list(real.found_near(wide, start=start, radius_ly=100_000, name=name).planets)
    assert planets
    return planets


def on(one: rules.Planet, species: str = "concha-biconcavis", **change) -> rules.Likely | None:
    return rules.can_grow(cells.SPECIES[species], replace(one, **change), {})


def test_what_a_species_chance_is_from(everywhere):
    """Logged there, or its genus on a map: there. Otherwise as often as was
    measured, by the signals of life where they were counted. None: no."""
    one = replace(planet(everywhere, LOGGED["concha-biconcavis"]), signals={}, signals_at=None, genera=frozenset())
    day = NOW - timedelta(days=1)
    counted = {"signals": {"Biological": 2}, "signals_at": day}
    answers = {
        "gravity": on(one), "signals": on(one, **counted),
        "genus_list": on(one, **counted, genera=frozenset({"Concha", "Bacterium"})),
        "seen": on(one, seen={"Conchas_04_Ytterbium": day}),
    }
    said = {"gravity": 0.97, "signals": 0.97, "genus_list": 1.0, "seen": None}
    assert {basis: likely.chance for basis, likely in answers.items()} == said
    assert all(likely.known and likely.basis == basis for basis, likely in answers.items())
    assert answers["seen"].seen_at == day
    assert on(one, signals={"Biological": 0, "Geological": 3}, signals_at=day) is None
    assert on(one, **counted, genera=frozenset({"Bacterium"})) is None
    # Another Concha was logged there, and a planet has one of a genus.
    assert on(one, **counted, genera=frozenset({"Concha"}), seen={"Conchas_01_K": day}) is None
    # Something else was logged: that says nothing about it.
    assert on(one, seen={"Bacterial_04_K": day}).basis == "gravity"
    assert on(one, is_landable=False) is None


# Real finds of three kinds of Stratum (tests/fixtures/exobiology/README.md):
# where the system is, the region Spansh gives it, and the planet.
FINDS = json.loads((ROOT / "tests/fixtures/exobiology/stratum-finds.json").read_text(encoding="utf-8"))
CUCUMISIS = cells.SPECIES["stratum-cucumisis"]


def found_on(species: str) -> list[tuple[dict, rules.Planet]]:
    return [(one, rules.Planet(
        body_pk=1, system_id64=one["system_id64"], name=one["body"], body_class=one["body_class"],
        atmosphere=one["atmosphere"], is_landable=True, gravity_g=one["gravity_g"], temperature_k=one["temperature_k"],
        stored_pressure=one["pressure_atm"] / 101_325, distance_from_arrival_ls=None, updated_at=NOW,
        volcanism=one["volcanism"], region=regions.at((one["x"], one["y"], one["z"]))))
        for one in FINDS if one["species"] == species]


def test_a_region_is_told_by_where_the_system_is():
    """Spansh goes by a corner of the box the name is from. Away from a border
    that is the same; every find it puts in another region is just over one."""
    away, over = [], []
    for one in FINDS:
        mine = regions.at((one["x"], one["y"], one["z"]))
        (away if mine == one["spansh_region"] else over).append(one)
        # The game's number for a system begins with how large its box is.
        box_ly = 10 << (one["system_id64"] & 7)
        assert {mine, one["spansh_region"]} <= regions.within((one["x"], one["y"], one["z"]), box_ly)
    assert (len(away), len(over)) == (50, 47)
    assert len({name for name in regions.NAMES if name}) == 42
    assert regions.at((0, 0, 0)) == "Inner Orion Spur" and regions.at((25.2, -20.9, 25_900)) == "Galactic Centre"
    for nowhere in ((-60_000, 0, 0), (0, 0, -30_000), (0, 0, 90_000), (90_000, 0, 0), (-49_000, 0, -24_000)):
        assert regions.at(nowhere) is None and regions.within(nowhere, 50) == frozenset()


def test_the_regions_round_a_place_are_those_of_every_place_there():
    border = next(one for one in FINDS if one["species"] == "Stratum Cucumisis")
    centre = (border["x"], border["y"], border["z"])
    steps = range(-100, 101, 5)
    each = {regions.at((centre[0] + x, 0, centre[2] + z)) for x in steps for z in steps}
    assert regions.within(centre, 100) == each == {"Inner Orion Spur", "Sanguineous Rim"}


def test_stratum_cucumisis_can_grow_where_it_was_found_and_where_its_twin_was_it_cannot():
    mine = found_on("Stratum Cucumisis")
    assert len(mine) == 67 and {planet.region for _, planet in mine} == set(CUCUMISIS["regions"])
    assert all(cells.homes(CUCUMISIS, planet) for _, planet in mine)
    # Stratum Frigus is found on the same planets, in the other regions.
    others = found_on("Stratum Frigus")
    assert len(others) == 24
    for _, planet in others:
        assert not cells.homes(CUCUMISIS, planet) and not cells.homes(CUCUMISIS, replace(planet, region=None))
        assert cells.homes(CUCUMISIS, replace(planet, region="Inner Orion Spur"))
    # Stratum Excutitus is found in its regions, on planets that are too cold.
    for _, planet in found_on("Stratum Excutitus"):
        assert planet.region in CUCUMISIS["regions"] and 187.4 < planet.temperature_k < 191
        assert not cells.homes(CUCUMISIS, planet) and cells.homes(CUCUMISIS, replace(planet, temperature_k=191.1))


def test_a_stratum_on_a_map_is_this_one_as_often_as_was_measured(everywhere):
    mapped = planet(everywhere, LOGGED["stratum-cucumisis"])
    around = everywhere.neighbours[mapped.system_id64]
    likely = rules.can_grow(CUCUMISIS, mapped, around)
    assert (likely.basis, likely.known, likely.weight) == ("genus_list", True, pytest.approx(3641 / 6878))
    # Without a map: how often a Stratum is there, and then this one.
    unmapped = rules.can_grow(CUCUMISIS, replace(mapped, genera=frozenset()), around)
    assert (unmapped.basis, unmapped.chance, unmapped.known) == ("signals", 0.47, True)
    # Another Stratum logged there rules it out; this one logged is there.
    day = NOW - timedelta(days=1)
    assert rules.can_grow(CUCUMISIS, replace(mapped, seen={"Stratum_04_K": day}), around) is None
    assert rules.can_grow(CUCUMISIS, replace(mapped, seen={"Stratum_06_K": day}), around).basis == "seen"


# 900 mapped planets, of the kinds these species grow on, that no figure is from
# (tests/fixtures/exobiology/README.md).
MAPPED_ELSEWHERE = json.loads((ROOT / "tests/fixtures/exobiology/species-mapped.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("counted", [True, False], ids=["signals counted", "nothing told"])
def test_the_chances_of_the_others_come_true_on_planets_they_were_not_made_from(counted):
    """The rules are not told what the map says. Of each species as many planets
    have its genus as it says, to within three times the luck of the draw and two; and where
    players logged which of the genus it is, it is this one as often as it says."""
    there, which, impossible = {}, {}, []
    every_genus = frozenset(one["genus"] for one in cells.SPECIES.values())
    for kind, air, gravity, kelvin, volcanism, far, region, star, signals, genera, logged in MAPPED_ELSEWHERE:
        one = rules.Planet(
            body_pk=9, system_id64=1, name="", body_class=kind, atmosphere=air, is_landable=True, gravity_g=gravity,
            temperature_k=kelvin, stored_pressure=None, distance_from_arrival_ls=far, volcanism=volcanism, region=region,
            updated_at=datetime(2022, 12, 1, tzinfo=timezone.utc), signals={"Biological": signals} if counted else {},
            signals_at=NOW if counted else None)
        around = {9: body(9, 1, "planet"), 1: replace(body(1, None, star_class=star), distance_from_arrival_ls=0.0)}
        for name, species in cells.SPECIES.items():
            likely = rules.can_grow(species, one, around)
            if likely is None or likely.chance is None:
                impossible.append(species["name"] in logged)
                continue
            share = rules.can_grow(species, replace(one, genera=every_genus), around).weight
            there.setdefault(name, []).append((min(1.0, likely.chance / share), species["genus"] in genera))
            if any(find.startswith(species["genus"]) for find in logged):
                which.setdefault(name, []).append((share, species["name"] in logged))
    assert len(MAPPED_ELSEWHERE) == 900 and set(there) == set(cells.SPECIES)
    for asked in (there, which):
        for name, planets in asked.items():
            said, had = sum(chance for chance, _ in planets), sum(was for _, was in planets)
            luck = math.sqrt(sum(chance * (1 - chance) for chance, _ in planets))
            assert abs(said - had) <= 3 * luck + 2, (name, len(planets), said, had)
    # Finds where the rules say no: mostly the Recepta that is there 3 or 4 times in 100, and
    # one Frutexa Acus in the Galactic Centre, for which it is not given.
    assert sum(impossible) <= 14 < len(impossible) / 1000


def test_the_star_the_distance_from_it_and_the_region_decide(everywhere):
    """Of two real planets, by one change each."""
    hot = replace(planet(everywhere, LOGGED["tussock-virgam"]), body_class="High metal content world", genera=frozenset(), signals={}, signals_at=None, seen={})

    def under(star: str, species: str, one: rules.Planet = hot, star_at: float | None = 0.0, **change) -> float | None:
        around = {one.body_pk: body(one.body_pk, 1, "planet"),
                  1: replace(body(1, None, star_class=star), distance_from_arrival_ls=star_at)}
        likely = rules.can_grow(cells.SPECIES[species], replace(one, **change), around)
        return None if likely is None else likely.chance

    assert [under(star, "tussock-virgam") for star in "FGKMABO"] == [*[0.98] * 4, None, None, None]
    assert [under(star, "cactoida-vermis") for star in "FKM"] == [0.93, None, 0.68]
    # A map that lists the genus knows better than the star.
    assert under("A", "tussock-virgam", genera=frozenset({"Tussock"})) == 1.0
    moon = replace(planet(everywhere, LOGGED["clypeus-speculumi"]), genera=frozenset(), signals={}, signals_at=None,
                   seen={}, distance_from_arrival_ls=9_000.0)
    for star_at, there, not_there in ((0.0, "clypeus-speculumi", "clypeus-lacrimam"),
                                      (8_000.0, "clypeus-lacrimam", "clypeus-speculumi"),
                                      (None, "clypeus-speculumi", "clypeus-lacrimam")):
        assert under("F", there, moon, star_at) >= 0.98 and under("F", not_there, moon, star_at) is None
    assert under("F", "tussock-triticum", moon, region="Elysian Shore") == 0.99
    assert under("F", "tussock-triticum", moon, region="Empyrean Straits") is None
    assert under("F", "osseus-pellebantus", moon, region="Elysian Shore") is None
    # Nearly 20,000 finds of the two, and none between 190 and 191 K.
    for name, region, chance in (("tussock-triticum", "Elysian Shore", 0.99), ("osseus-pellebantus", "Empyrean Straits", 0.89)):
        assert [under("F", name, moon, region=region, temperature_k=kelvin, body_class=kind)
                for kelvin in (190.0, 190.99, 191.0) for kind in ("Rocky body", "High metal content world")] == [None] * 4 + [chance] * 2
    # Clypeus does start at 190 K.
    assert under("F", "clypeus-speculumi", moon, temperature_k=190.0) == 0.99
    assert [under("F", "frutexa-acus", moon, region=region) for region in ("Temple", "Galactic Centre", "Elysian Shore")] == [0.98, None, None]
    assert under("K", "frutexa-acus", moon, region="Temple") is None


# Of real planets, all rocky and light under carbon dioxide or water vapour: how far they and the stars about them are from
# the star they arrive at, in light seconds; what goes round what (9 is the planet); and which Clypeus players logged there.
@pytest.mark.parametrize("name, far, round_, logged", [
    # A brown dwarf that goes round a brighter star. The page measured from the brighter one.
    ("Aucoks QU-V d3-51 7 h", 2758.5, {9: 68, 68: ("Y", 2760.0, 67), 67: (None, None, 0), 0: ("F", 0.0, None)}, "lacrimam"),
    ("Graea Hypue HT-P d6-517 4 a", 3994.9, {9: 47, 47: ("Y", 3991.0, 0), 0: ("F", 0.0, None)}, "lacrimam"),
    # The way up ends at a centre point with nothing about it: the nearest star of the system.
    ("Ogainks OT-Z d13-4778 6 d", 3409.1, {9: 36, 36: (None, None, None), 0: ("F", 0.0, None), 30: ("Y", 3444.4, 29)}, "lacrimam"),
    # Round the star they arrive at, a pair of stars, and another star far off.
    ("Sphuqia LD-I d10-4 A 4 e", 3717.9, {9: 1, 1: ("F", 0.0, 0), 0: (None, None, None), 2: ("M", 63474.9, 0)}, "speculumi"),
    ("Flyua Eoq PP-M d8-6 AB 3 e", 3500.0, {9: 0, 0: (None, None, None), 1: ("F", 0.0, 0), 2: ("F", 1504.7, 0)}, "speculumi"),
    ("Greae Phio YF-O e6-4531 C 7 b", 368388.7, {9: 4, 4: ("B", 371668.4, 0), 0: (None, None, None), 2: ("B", 0.0, 0)}, "speculumi"),
], ids=lambda one: one if isinstance(one, str) else "")
def test_a_clypeus_goes_by_how_far_the_planet_is_from_its_own_star(everywhere, name, far, round_, logged):
    moon = replace(planet(everywhere, LOGGED["clypeus-speculumi"]), body_pk=9, genera=frozenset(), signals={}, signals_at=None,
                   seen={}, distance_from_arrival_ls=far)
    around = {9: body(9, round_.pop(9), "planet")}
    for pk, (star, at, parent) in round_.items():
        # A brown dwarf is dim, and that is what the mistake went by.
        around[pk] = replace(body(pk, parent, "star" if star else "barycentre", star, *((50_000.0, 450.0) if star == "Y" else ())),
                             distance_from_arrival_ls=at)
    said = {kind for kind in ("lacrimam", "speculumi") if rules.can_grow(cells.SPECIES[f"clypeus-{kind}"], moon, around)}
    assert said == {logged}, name


def test_the_clypeus_that_players_logged_on_a_planet_of_a_brown_dwarf(everywhere):
    """A whole real system: 3,328 ls out, 3 from its brown dwarf. Spansh lists Clypeus Lacrimam there."""
    one = planet(everywhere, LOGGED["stratum-cucumisis"])
    around = everywhere.neighbours[one.system_id64]
    assert "Clypeus" in one.genera and one.distance_from_arrival_ls > 3_300
    for planet_ in (one, replace(one, genera=frozenset())):
        assert rules.can_grow(cells.SPECIES["clypeus-lacrimam"], planet_, around).chance == pytest.approx(0.98, abs=0.01)
        assert rules.can_grow(cells.SPECIES["clypeus-speculumi"], planet_, around) is None


@pytest.mark.parametrize("kind, volcanism, shares", [
    ("Icy body", "Minor Water Geysers", {"deltahedronix": 0.46, "umbrux": 0.34, "conditivus": 0.20}),
    ("Icy body", "Major Carbon Dioxide Geysers", {"deltahedronix": 0.46, "umbrux": 0.34, "conditivus": 0.20}),
    ("Icy body", "No volcanism", {"umbrux": 0.51, "conditivus": 0.49}), ("Icy body", None, {"umbrux": 0.51, "conditivus": 0.49}),
    ("Rocky Ice world", "Nitrogen Magma", {"deltahedronix": 0.56, "umbrux": 0.22, "conditivus": 0.22}),
    ("Rocky Ice world", "No volcanism", {"umbrux": 0.70, "conditivus": 0.27}),
    ("Rocky Ice world", "Minor Silicate Vapour Geysers", {"umbrux": 0.70, "conditivus": 0.27}),
    ("Rocky body", "Metallic Magma", {"deltahedronix": 0.39, "umbrux": 0.43, "conditivus": 0.18}),
    ("Rocky body", "No volcanism", {"deltahedronix": 0.39, "umbrux": 0.43, "conditivus": 0.18}),
])
def test_which_recepta_goes_by_the_volcanism_on_planets_of_ice(everywhere, kind, volcanism, shares):
    one = replace(planet(everywhere, LOGGED["recepta-conditivus"]), body_class=kind, atmosphere="Thin Sulphur dioxide",
                  gravity_g=0.2, temperature_k=180.0, volcanism=volcanism, genera=frozenset(), seen={},
                  signals={"Biological": 1}, signals_at=NOW)
    said = {name: likely.chance for name in ("deltahedronix", "umbrux", "conditivus")
            if (likely := rules.can_grow(cells.SPECIES[f"recepta-{name}"], one, {})) is not None}
    assert said == shares
    # A map that lists Recepta: the same shares, and one of the three for certain.
    on_a_map = [likely.chance for name in shares
                if (likely := rules.can_grow(cells.SPECIES[f"recepta-{name}"], replace(one, genera=frozenset({"Recepta"})), {}))]
    assert sum(on_a_map) == pytest.approx(1, abs=0.02)


def test_a_silent_record_says_the_more_the_younger_it_is(everywhere):
    """Where some planets of the kind have no life at all, as rules.json has it for
    Stratum; where nearly all have, it says nothing."""
    neon, nitrogen = (replace(planet(everywhere, LOGGED[name]), signals={}, signals_at=None, genera=frozenset())
                      for name in ("fonticulua-segmentatus", "concha-biconcavis"))
    year = lambda one, year, name: on(one, name, updated_at=datetime(year, 6, 1, tzinfo=timezone.utc)).chance  # noqa: E731
    assert [year(neon, one, "fonticulua-segmentatus") for one in (2022, 2024, 2026)] == [0.95, 0.87, 0.63]
    assert {year(nitrogen, one, "concha-biconcavis") for one in (2022, 2024, 2026)} == {0.97}


def test_the_cheaper_ones_are_named_but_not_looked_for(everywhere):
    """The limit is the owner's. A planet only Clypeus Margaritus and Aleoida Gravis
    could be on is not read for them, and not listed; with Stratum it names them."""
    assert {one["name"] for one in EVERYTHING if not cells.looked_for(one)} == {
        "Aleoida Gravis", "Clypeus Lacrimam", "Clypeus Margaritus", "Frutexa Acus", "Osseus Discus",
        "Osseus Pellebantus", "Recepta Umbrux", "Tussock Triticum"}
    air = {7: "Thin Carbon dioxide"}
    cheap = [one for one in EVERYTHING if not cells.looked_for(one)]
    assert targets.windows(cheap, air) == []
    # PostgreSQL takes a list of numbers of one kind only.
    for figures in list(zip(*targets.windows(EVERYTHING, {7: "Thin Carbon dioxide", 8: "Thin Water"}), strict=True))[2:7]:
        assert {type(one) for one in figures} == {float}
    # Nor is a kind that nobody has measured: Recepta under carbon dioxide.
    assert targets.windows([cells.SPECIES["recepta-conditivus"]], air) == []
    assert {one.body_class for one in targets.windows(EVERYTHING, air)} == {"High metal content world", "Rocky body"}
    warm = replace(planet(everywhere, MAPPED), genera=frozenset(), signals={}, signals_at=None, seen={}, gravity_g=0.24,
                   atmosphere="Thin Carbon dioxide", temperature_k=192.0)
    found = replace(everywhere, planets=[warm], sampled={})
    [one] = targets.judged(EVERYTHING, found, NOW)
    chances = {find.species["name"]: find.likely.chance for find in one.finds}
    assert chances["Stratum Tectonicas"] == 0.97 and chances["Clypeus Margaritus"] == 0.99
    assert all(find.counted for find in one.finds)
    assert one.pay_cr == pytest.approx(sum(find.likely.chance * ranking.pay(find.species["value_cr"], one.bonus)
                                           for find in one.finds))
    assert targets.judged([one for one in EVERYTHING if one is not STRATUM], found, NOW) == []


def test_its_planets_are_read_only_where_it_can_be():
    """Elsewhere they would take the room of the others' in a search that reads
    only so many."""
    near = lambda centre: cells.that_can_be_within(EVERYTHING, regions.within(centre, 100))  # noqa: E731
    eta = [real.records()[real.ETA_CARINAE]["coords"][axis] for axis in "xyz"]
    assert list(near((0, 0, 0))) == list(EVERYTHING)
    assert list(near(eta)) == [one for one in EVERYTHING if one is not CUCUMISIS]


def test_a_planet_where_several_can_grow(everywhere):
    """A hot planet under water vapour, where four of them grow and each counts for its
    own chance; and Recepta, of which a planet has one of three."""
    def finds(name: str, **change):
        one = replace(planet(everywhere, name), genera=frozenset(), **change)
        stops = targets.ranked(EVERYTHING, replace(everywhere, planets=[one]), 30, NOW)
        target = stops[0].targets[0]
        assert stops[0].evidence == target.evidence
        return target, {find.species["name"]: find.counted for find in target.finds}

    two = "Bleia Eork GY-S c20-2 A 1 a"
    target, counted = finds(two, signals={"Biological": 7}, signals_at=NOW)
    chances = {find.species["name"]: find.likely.chance for find in target.finds}
    assert set(counted.values()) == {True} and target.evidence == "known"
    assert {"Cactoida Vermis", "Tussock Virgam", "Clypeus Lacrimam", "Osseus Discus"} == set(chances)
    assert target.pay_cr == pytest.approx(sum(
        find.likely.chance * ranking.pay(find.species["value_cr"], target.bonus) for find in target.finds))
    # One was logged: it is there for certain, the others as likely as before.
    target, counted = finds(two, signals={}, signals_at=None, seen={"Tussocks_14_F": NOW})
    assert set(counted.values()) == {True}
    assert {find.species["name"]: find.likely.basis for find in target.finds}["Tussock Virgam"] == "seen"
    # The time and the pay go by kinds of life: a whole landing for the likeliest, 16
    # minutes for each more, by how likely each is.
    first, *more = sorted((1.0 if find.likely.chance is None else find.likely.chance for find in target.finds), reverse=True)
    assert first == 1.0 and target.landing_minutes == pytest.approx(27 + 16 * sum(more))
    assert target.pay_if_there_cr == pytest.approx(sum(
        ranking.pay(find.species["value_cr"], target.bonus) for find in target.finds))
    # A map that lists Recepta means one of the three, each for its share, on this real
    # planet where players logged Conditivus. Under 5 in 100 is not named.
    one = planet(everywhere, LOGGED["recepta-conditivus"])
    assert one.genera == {"Recepta", "Bacterium"}
    target = targets.ranked(EVERYTHING, replace(everywhere, planets=[one]), 30, NOW)[0].targets[0]
    shares = {find.species["name"]: find.likely.chance for find in target.finds if find.counted}
    assert set(shares) <= {"Recepta Conditivus", "Recepta Umbrux", "Recepta Deltahedronix"} and len(shares) >= 2
    assert 0.95 <= sum(shares.values()) <= 1.0
    # One plant, one landing, and one's pay if it is there: the best paid of them.
    assert len(target.kinds) == 1 and target.landing_minutes == pytest.approx(27 * sum(shares.values()))
    assert target.pay_if_there_cr == pytest.approx(max(
        ranking.pay(find.species["value_cr"], target.bonus) for find in target.finds if find.counted))
    assert target.pay_cr < target.pay_if_there_cr
    # Where nothing was measured, the cheaper one, to be careful; and nothing known, only the best paid.
    # In a region without Frutexa Acus, which has been measured there and would count instead.
    under = replace(real.unmeasured(one, {"Biological": 2}), region="Elysian Shore")
    for genera, counts in ((one.genera, "Recepta Conditivus"), (frozenset(), "Recepta Deltahedronix")):
        target = targets.ranked(EVERYTHING, replace(everywhere, planets=[replace(under, genera=genera)]), 30, NOW)[0].targets[0]
        assert [find.species["name"] for find in target.finds if find.counted] == [counts]
    [target] = targets.ranked(EVERYTHING, replace(everywhere, planets=[replace(under, region="Temple")]), 30, NOW)[0].targets
    assert [find.species["name"] for find in target.finds if find.counted] == ["Frutexa Acus"]


def test_with_as_many_kinds_logged_as_it_has_signals_there_is_no_other(everywhere):
    """A planet has a signal for each kind of life on it."""
    one = next(replace(one, genera=frozenset(), signals_at=NOW, seen={}) for one in everywhere.planets
               if judged(everywhere, replace(one, genera=frozenset(), signals={}, seen={})) is not None)

    def listed(signals: int | None, seen=(), mine=()) -> list[str]:
        counted = replace(one, signals={} if signals is None else {"Biological": signals},
                          seen=dict.fromkeys(seen, NOW))
        found = replace(everywhere, planets=[counted], sampled={one.body_pk: dict.fromkeys(mine, NOW)})
        return [find.species["name"] for target in targets.judged(EVERYTHING, found, NOW) for find in target.finds]

    tectonicas = "Stratum Tectonicas"
    assert tectonicas in listed(2) and tectonicas in listed(2, ["Bacterial_12_Ag"])
    assert listed(2, ["Bacterial_12_Ag", "Tubus_03_K"]) == []
    # One of them by the member, whose own journal writes small letters.
    assert listed(2, ["Bacterial_12_Ag"], ["tubus_03"]) == []
    # The same kind twice, in two colours, is one kind; and it may be the one looked for.
    assert tectonicas in listed(2, ["Bacterial_12_Ag", "Bacterial_12_Te"])
    assert listed(2, ["Bacterial_12_Ag", "Stratum_07_K"]) == [tectonicas]
    # Life from before Odyssey can have several names on one planet; and nobody has counted here.
    assert tectonicas in listed(2, ["Bacterial_12_Ag", "SeedABCD_01"]) and tectonicas in listed(None, ["Bacterial_12_Ag"])


def test_a_t_tauri_star_is_no_brown_dwarf():
    assert [rules.star_letter(name) for name in ("T Tauri Star", "TTS5", "T (Brown dwarf) Star", "T4")] == [
        "TTS", "TTS", "T", "T"]


def test_what_is_known_comes_before_what_only_can_grow(everywhere):
    # Two planets of a kind nobody has measured: the life of one is counted.
    unmeasured = {LOGGED["concha-biconcavis"]: {"Biological": 2}, LOGGED["fonticulua-fluctus"]: {}}
    planets = [real.unmeasured(one, unmeasured[one.name]) if one.name in unmeasured else one
               for one in everywhere.planets]
    stops = targets.ranked(EVERYTHING, replace(everywhere, planets=planets), 30, NOW)
    order = [("known", "possible", "not_counted").index(one.evidence) for one in stops]
    assert order == sorted(order) and set(order) == {0, 1, 2}
    for kind in {one.evidence for one in stops}:
        rates = [round(one.cr_per_hour) for one in stops if one.evidence == kind]
        assert rates == sorted(rates, reverse=True)
    for stop in stops:
        counting = [one for one in stop.targets if one.evidence == stop.evidence]
        assert stop.pay_cr == pytest.approx(sum(one.pay_cr for one in counting))
        assert stop.targets[:len(counting)] == counting
        for one in stop.targets:
            for find in one.finds:
                # A kind of planet nobody has measured has the count of finds instead.
                assert (find.likely.chance is None) is (find.likely.basis == "seen" or find.likely.sightings is not None)


# -- what the listener has seen --------------------------------------------------------

MAPPED = "Bleia Eork XR-U c19-6 A 5"
LONG_AGO = "Bleia Eork ZM-U c19-0 B 6"


def told(found: targets.Found, name: str, **rows) -> targets.Target:
    """The planet's target once these rows about it are in the listener's
    tables."""
    return planets_of(targets.ranked(ALONE, told_planets(found, name, **rows), 30, NOW)).get(name)


def told_planets(found: targets.Found, name: str, **rows) -> targets.Found:
    """What was found, once these rows about one planet are in the listener's
    tables."""
    one = planet(found, name)
    where = {"system_id64": one.system_id64, "body_id": one.frontier_body_id, "body_name": one.name}
    kept = sightings.Sightings(**{table: [{**where, **row} for row in given] for table, given in rows.items()})
    planets, walked = sightings.apply(found.planets, kept)
    return replace(found, planets=planets, walked=walked)


def flag(walked, first=None, free=None, mapped=None) -> dict:
    return {"walked": walked, "first_seen_walked_at": first, "last_seen_free_at": free, "mapped": mapped}


def seen(species, when, origin="codex") -> dict:
    return {"species_code": species, "origin": origin, "source_record_ts": when}


def life(count, when, origin="system_scan", genera=None) -> dict:
    return {"biological_count": count, "origin": origin, "genera": genera, "source_record_ts": when}


def test_nothing_seen_changes_nothing(found):
    assert sightings.apply(found.planets, sightings.Sightings()) == (list(found.planets), {})


def test_walked_on_or_free_as_the_listener_says(found, listed):
    day = NOW - timedelta(days=1)
    walked = told(found, MAPPED, flags=[flag(True, first=day, free=day - timedelta(days=9))])
    assert (walked.walked, walked.bonus.chance) == (ranking.Walked("yes", day), 0.25)
    free = told(found, MAPPED, flags=[flag(False, free=day)])
    assert free.walked == ranking.Walked("no", day) and free.bonus.chance > 0.99
    # An app that does not say is not a "no".
    said_nothing = told(found, MAPPED, flags=[flag(None)])
    assert said_nothing.walked == ranking.Walked() and said_nothing.bonus == listed[MAPPED].bonus


def test_mapped_by_somebody_is_a_group_of_its_own(found, listed):
    """Whatever else is known of the planet, and by its weight and its signals. "Not
    mapped" was true on that day only, and adds nothing."""
    for name, share in ((MAPPED, 0.95), (LONG_AGO, 0.95), ("Bleia Eork XF-L d9-8 B 6", 0.8),
                        ("NGC 3324 Sector ZA-E c12-0 2", 0.85)):
        bonus = told(found, name, flags=[flag(None, mapped=True)]).bonus
        assert (bonus.basis, bonus.walked_share) == ("mapped", share)
        assert bonus.chance == pytest.approx(1 - share * 0.75)
        for said in (False, None):
            assert told(found, name, flags=[flag(None, mapped=said)]).bonus == listed[name].bonus
    # It was worth more when all that was known was that nobody had been near.
    assert told(found, LONG_AGO, flags=[flag(None, mapped=True)]).pay_cr < listed[LONG_AGO].pay_cr


def test_mapped_but_seen_free_fades_to_what_a_mapped_planet_is_worth(found):
    def chance(days, mapped):
        return told(found, LONG_AGO, flags=[flag(False, free=NOW - timedelta(days=days), mapped=mapped)]).bonus.chance
    assert chance(0, True) == chance(0, False) == 1
    assert chance(365.25, True) == pytest.approx(1 - 0.5 * 0.95 * 0.75)
    assert chance(365.25, True) < chance(365.25, False)
    # Known to be walked on is the last word.
    walked = told(found, LONG_AGO, flags=[flag(True, first=NOW, mapped=True)]).bonus
    assert (walked.basis, walked.chance) == ("walked_on", 0.25)


def test_a_map_or_a_find_after_it_was_seen_free_takes_the_certainty_away(found, listed):
    free, later = NOW - timedelta(days=5), NOW - timedelta(days=4)
    for rows in ({"life": [life(5, later, "surface_map", ["Stratum"])]},
                 {"seen": [seen("Stratum_07_K", later)]}):
        since = told(found, MAPPED, flags=[flag(False, free=free)], **rows)
        assert since.walked.visited_since and since.bonus.chance == pytest.approx(listed[MAPPED].bonus.chance)
    # A count from the system scan is made from far away.
    scan = told(found, MAPPED, flags=[flag(False, free=free)], life=[life(5, later)])
    assert not scan.walked.visited_since


def test_a_planet_the_listener_kept_can_be_landed_on(found, listed):
    """It keeps only those; the galaxy's record of this one is too old to
    know."""
    assert stratum(listed[LONG_AGO]).landing == "old_record"
    assert stratum(told(found, LONG_AGO, flags=[flag(False, free=NOW)])).landing == "yes"


def test_the_newest_count_and_the_newest_map_are_used(found, listed):
    assert stratum(listed[LONG_AGO]).basis == "gravity"
    four = stratum(told(found, LONG_AGO, life=[life(1, NOW - timedelta(days=3)), life(4, NOW)]))
    assert (four.chance, four.basis, four.biological_signals) == (0.98, "signals", 4)
    # The game's own names for the genera; a map without Stratum ends it.
    names = ["Bacterial", "Stratum"]
    assert stratum(told(found, LONG_AGO, life=[life(2, NOW, "surface_map", names)])).basis == "genus_list"
    assert told(found, LONG_AGO, life=[life(1, NOW, "surface_map", ["Bacterial"])]) is None
    # One older than the galaxy's own record adds nothing.
    old = planet(found, MAPPED).signals_at - timedelta(days=1)
    assert told(found, MAPPED, life=[life(1, old, "surface_map", ["Bacterial"])]) == listed[MAPPED]


def test_one_signal_counted_ends_the_figure_from_before_the_scan(found):
    """A cold planet of 0.37 g under sulphur dioxide: 69 in 100 while nobody has counted its life.
    Once a scan counts one signal it is 49 in 100, which is what such planets had (rules.json says
    on how many it was tried), and the list counts less pay and less time for it."""
    cold = replace(planet(found, UNTOLD), gravity_g=0.37, temperature_k=190.0, updated_at=NOW - timedelta(days=2000))
    there = replace(found, planets=[cold if one.name == UNTOLD else one for one in found.planets])
    before = planets_of(targets.ranked(ALONE, there, 30, NOW))[UNTOLD]
    assert (stratum(before).chance, stratum(before).basis) == (0.69, "gravity")
    scanned = told_planets(there, UNTOLD, life=[life(1, NOW)])
    after = planets_of(targets.ranked(ALONE, scanned, 30, NOW))[UNTOLD]
    assert (stratum(after).chance, stratum(after).basis, stratum(after).biological_signals) == (0.49, "signals", 1)
    assert after.pay_cr < before.pay_cr
    assert after.landing_minutes - 0.51 * 4 == pytest.approx(before.landing_minutes * 0.49 / 0.69) == pytest.approx(27 * 0.49)
    # Warmer than 200 K one signal is seldom a Stratum, and two nearly always are.
    warm = replace(there, planets=[replace(one, temperature_k=200.0) if one.name == UNTOLD else one for one in there.planets])
    assert stratum(planets_of(targets.ranked(ALONE, told_planets(warm, UNTOLD, life=[life(1, NOW)]), 30, NOW))[UNTOLD]).chance == 0.15
    assert stratum(planets_of(targets.ranked(ALONE, told_planets(there, UNTOLD, life=[life(2, NOW)]), 30, NOW))[UNTOLD]).chance == 0.99


def test_a_logged_stratum_tectonicas_is_there_and_somebody_was(found, listed):
    logged = told(found, LONG_AGO, seen=[seen("Stratum_07_K", NOW)])
    assert (stratum(logged).chance, stratum(logged).basis, stratum(logged).seen_at) == (1.0, "seen", NOW)
    assert logged.bonus.basis == "genus_list" and logged.bonus.chance < listed[LONG_AGO].bonus.chance
    # Some apps give the planet's name and not its number.
    unnumbered = told(found, LONG_AGO, seen=[{**seen("Stratum_07_K", NOW), "body_id": None}])
    assert unnumbered == logged
    # Another species logged there says nothing about Stratum.
    other = told(found, LONG_AGO, seen=[seen("Bacterial_04_K", NOW)])
    assert stratum(other) == stratum(listed[LONG_AGO])


def test_what_was_seen_wins_over_the_star_and_the_weight(found):
    """Under a class G star, where it is almost never found."""
    name = "Bleia Eork WF-L d9-9 A 1"
    logged = stratum(told(found, name, seen=[seen("Stratum_07_G", NOW)]))
    assert (logged.basis, logged.star.state) == ("seen", "blocked")


def test_every_rule_and_number_says_where_it_is_from():
    def sources(value, path=""):
        if isinstance(value, dict):
            for key, inner in value.items():
                if key.endswith("source"):
                    yield path + key, inner
                yield from sources(inner, f"{path}{key}.")
        elif isinstance(value, list):
            for place, inner in enumerate(value):
                yield from sources(inner, f"{path}{place}.")

    found = dict(sources(rules.RULES))
    assert len(found) >= 14 and all(len(text) > 20 for text in found.values())
    for one in rules.RULES["species"]:
        for key in ("value", "body_classes", "min_temperature", "star", "blocked_when_alone", "chance_if_genus_listed",
                    "chance_by_signals", "chance_by_gravity", "silent_since"):
            assert f"{key}_source" in one
    assert {"grows_source", "value_source", "code_source", "sample_spacing_source", "grows_on_source",
            "regions_source", "of_genus_source", "min_temperature_source", "measured_source", "chance_source",
            "silent_since_source", "star_source", "distance_source", "gravity_source", "looked_for_from_source"} <= set(cells.TABLE)
    for one in cells.SPECIES.values():
        assert one["grows"] and one["name"].startswith(one["genus"]) and one["species_code"].startswith(one["genus_code"])
        for cell in one["grows"]:
            assert all(gas == gas.casefold() for gas in cell["atmosphere"])
            for span in ("gravity_g", "temperature_k", "pressure_atm"):
                low, high = cell.get(span, (0, 1))
                assert 0 <= low < high
            if not cells.measured(cell):
                assert cell["sightings"] >= 5 and "chance" not in cell
                continue
            # Every figure is by the count beside it, and the last line fits any count.
            there, planets = cell["measured"]
            low, high = cell["range"]
            assert 0 <= there <= planets >= 30 and low <= there / planets <= high
            assert cell["chance_by_signals"][-1]["signals"] == 1 and cell["chance_by_signals"][-1]["or_more"]
            share = there / planets * cells.share_of_genus(cell)
            assert "chance" not in cell or cell["chance"] <= share + 0.011
            if "silent_since" not in cell and "chance" in cell:
                assert cell["chance"] == pytest.approx(share, abs=0.011)


# -- the cells ------------------------------------------------------------------------


def test_a_cells_number_is_the_imports():
    for cell in ((0, 0, 0), (-1, 0, 7), (861, -5, 269), (-4000, 12, 6500)):
        assert targets.grid_key(*cell) == macro_grid_key(*cell)


def test_the_cells_hold_every_system_in_reach():
    records = real.records()
    centre = [records[real.ETA_CARINAE]["coords"][axis] for axis in "xyz"]
    for radius in (1, 25, 60):
        cells = set(targets.grid_keys_within(centre, radius))
        for record in records.values():
            place = [record["coords"][axis] for axis in "xyz"]
            if math.dist(centre, place) <= radius:
                assert macro_grid_key(*(math.floor(value / 10) for value in place)) in cells
    # The widest search asks for a bounded number of cells.
    assert 4_200 < len(targets.grid_keys_within(centre, targets.RADIUS_MAX_LY)) < 6_000


# -- the address ----------------------------------------------------------------------

ADDRESS = "/api/v1/exobiology/targets"
MEMBER = uuid.UUID(int=7)


class NoDatabase:
    """A pool that must not be used, or that hands out a connection nothing
    is asked of."""

    def __init__(self, may_be_used: bool = True):
        self.may_be_used = may_be_used

    def acquire(self):
        assert self.may_be_used, "the database was asked"
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False


@pytest.fixture
def site(monkeypatch, found):
    """The address with the real systems behind it, and who is asking read
    from a header. ``site(params)`` gives the answer; ``site.asked`` is what
    the reading was asked for."""
    limiter.reset()

    async def who_is_asking(request):
        if request.headers.get("X-Test-Member") is None:
            return None
        return AuthenticatedUser(account_id=MEMBER, commander_name=None, is_owner=False,
                                 recent_auth_at=NOW, session_id=uuid.uuid4())

    async def the_galaxy(_):
        return "v3_gen_test"

    async def start_system(_, schema, id64, account_id=None):
        assert account_id in (None, MEMBER)
        record = real.records().get(id64)
        return record and {"id64": id64, "name": record["name"], "x_ly": 1.0, "y_ly": 2.0, "z_ly": 3.0}

    asked = []

    async def read(_, schema, species, centre, radius_ly, account_id, whose=None):
        asked.append((schema, [one["id"] for one in species], centre, radius_ly, account_id))
        return found if len(species) == 1 else real.found_near(species)

    monkeypatch.setattr(route, "get_request_user", who_is_asking)
    monkeypatch.setattr(route, "current_generation_schema", the_galaxy)
    monkeypatch.setattr(targets, "start_system", start_system)
    monkeypatch.setattr(targets, "read", read)

    async def nothing_new(*_):
        return codex_marks.Marks()
    monkeypatch.setattr(codex_marks, "read", nothing_new)

    def ask(address=ADDRESS, times=1, signed_in=True, pool=None, **params):
        app = FastAPI()
        app.state.limiter = limiter
        app.add_exception_handler(RateLimitExceeded, rate_limit_exceeded_handler)
        app.include_router(route.router)
        app.include_router(samples_route.router)
        app.dependency_overrides[get_pool] = lambda: pool or NoDatabase()

        async def run():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://exo.test") as client:
                headers = {"X-Test-Member": "1"} if signed_in else {}
                return [await client.get(address, params=params, headers=headers) for _ in range(times)]
        answers = asyncio.run(run())
        return answers[0] if times == 1 else answers
    ask.asked = asked
    yield ask
    limiter.reset()


ASKED = {"system": str(real.ETA_CARINAE), "radius_ly": 60, "jump_range_ly": 30}


def test_the_answer(site, listed):
    response = site(**ASKED, species="stratum-tectonicas")
    assert response.status_code == 200
    answer = response.json()
    assert site.asked == [("v3_gen_test", ["stratum-tectonicas"], (1.0, 2.0, 3.0), 60, MEMBER)]
    assert answer["start"] == {"id64": str(real.ETA_CARINAE), "name": "Eta Carinae"}
    stops = answer["stops"]
    assert (answer["total"], answer["total_stops"], answer["systems_looked_at"]) == (36, len(stops), 33)
    assert [one["rank"] for one in stops] == list(range(1, len(stops) + 1))
    assert all(isinstance(one["system"]["id64"], str) for one in stops)
    planets = [one for stop in stops for one in stop["targets"]]
    assert len(planets) == 36 and {one["body_name"] for one in planets} == set(listed)
    for one in planets:
        assert one["walked"] == {"state": "unknown", "seen_at": None, "visited_since": False}
        assert isinstance(one["body_id"], str) and len(one["finds"]) == 1
    assert answer["walks_recorded"] is False
    species, = answer["looking_for"]["species"]
    assert species["value_with_bonus_cr"] == 5 * species["value_cr"] == 95_054_000


def test_all_the_high_value_species_are_looked_for_unless_told_otherwise(site):
    answer = site(**ASKED, species="high-value").json()
    assert site.asked[0][1] == list(rules.SPECIES)
    # They are what is looked for where nothing is said.
    assert site(**ASKED).json() == answer
    assert answer["looking_for"]["name"] == "All high-value species" and answer["total"] > 36
    finds = [find for stop in answer["stops"] for one in stop["targets"] for find in one["finds"]]
    # Those looked for; and cheaper ones only named on a planet that is listed.
    assert len(answer["looking_for"]["species"]) == 12
    looked_for = {one["name"] for one in answer["looking_for"]["species"]}
    measured = {find["name"] for find in finds if find["chance"] is not None}
    assert {"Stratum Tectonicas", "Tussock Virgam"} <= measured & looked_for and measured - looked_for
    assert all({find["name"] for find in one["finds"]} & looked_for for stop in answer["stops"] for one in stop["targets"])
    assert site(**ASKED, species="stratum-cucumisis").status_code == 422


def test_the_list_is_cut_and_says_how_many_there_are(site, monkeypatch):
    monkeypatch.setattr(targets, "TARGETS_MAX", 5)
    answer = site(**ASKED, species="stratum-tectonicas").json()
    assert answer["total"] == 36 and answer["total_stops"] > len(answer["stops"])
    assert sum(len(one["targets"]) for one in answer["stops"]) <= 5


def test_only_members_and_nothing_is_read_for_anyone_else(site):
    closed = NoDatabase(may_be_used=False)
    assert site(signed_in=False, pool=closed, **ASKED).status_code == 401
    assert site("/api/v1/exobiology/last-seen", signed_in=False, pool=closed).status_code == 401
    assert site.asked == []


@pytest.mark.parametrize("change", [
    {"system": "Eta Carinae"}, {"system": "-1"}, {"system": "9" * 19}, {"radius_ly": 0}, {"radius_ly": 101},
    {"jump_range_ly": 4.9}, {"jump_range_ly": 501}, {"jump_range_ly": "nan"}, {"jump_range_ly": "inf"},
    {"species": "bacterium-aurasus"}])
def test_a_request_past_the_limits_is_refused_before_the_database(site, change):
    assert site(pool=NoDatabase(may_be_used=False), **{**ASKED, **change}).status_code == 422
    assert site.asked == []


def test_a_system_nobody_has_is_said(site):
    assert site(**{**ASKED, "system": "1"}).status_code == 404


SEEN_AT = datetime(2026, 12, 21, 20, tzinfo=timezone.utc)


@pytest.fixture
def places(site, monkeypatch):
    """The member was last seen in ``places.seen``; each system of ``places.where``
    has a place. ``places.looked_from`` is what the search for a station began from."""
    class Placed:
        seen: int | None = real.ETA_CARINAE
        where = {real.ETA_CARINAE: (1.0, 2.0, 3.0), 5: (40.0, 0.0, 9.5), 6: (0.0, 0.0, 0.0), SOL: (0.0, 0.0, 0.0)}
        looked_from: list
        # The systems they have claimed, and what the search was told of them.
        claimed: dict | None = None
        own: list
        # Whose place was asked for.
        whose: targets.Whose | None = None
        # Their own that buys samples.
        carrier: own_carrier.OwnCarrier | None = None

        def at(self, id64: int) -> tuple[float, float, float] | None:
            x, y, z = self.where.get(id64, (0.0, 0.0, 0.0))
            return targets.placed({"id64": id64, "x_ly": x, "y_ly": y, "z_ly": z})

    placed = Placed()
    placed.looked_from = []

    async def claimed(*_):
        return placed.claimed

    async def last_seen(*asked):
        placed.whose = asked[-1]
        return placed.seen and targets.LastSeen(placed.seen, "Somewhere", SEEN_AT, "journal", placed.at(placed.seen))

    async def where(_, schema, systems):
        return {id64: placed.where[id64] for id64 in systems if id64 in placed.where}

    async def nearest(_, schema, here, own):
        placed.looked_from.append(here)
        placed.own = own
        return to_sell.Nearest(looked_to_ly=9.0)

    async def carriers(_, schema, account_id, here):
        assert account_id == MEMBER and here == placed.looked_from[-1]
        return own_carrier.OwnCarriers(placed.carrier)

    async def no_jump(*_):
        return None

    async def nothing_heard(*_):
        return []

    async def one_commander(*_):
        return [{"commander_id": uuid.uuid4(), "journal_fid": "F1", "commander_name": "Test Commander One"}]

    async def never_explored(*_):
        return None

    monkeypatch.setattr(route, "verified_commanders", one_commander)
    monkeypatch.setattr(targets, "explored", never_explored)
    monkeypatch.setattr(targets, "last_seen", last_seen)
    monkeypatch.setattr(targets, "places", where)
    monkeypatch.setattr(to_sell, "nearest", nearest)
    monkeypatch.setattr(own_carrier, "nearest", carriers)
    monkeypatch.setattr(claims, "claimed", claimed)
    monkeypatch.setattr(route, "_longest_jump", no_jump)
    monkeypatch.setattr(heard, "newest", nothing_heard)

    async def told(_, account_id, journal_fid=None):
        assert account_id == MEMBER
        return placed.told.get(journal_fid)

    placed.told = {}
    monkeypatch.setattr(position, "told", told)
    return placed


def test_where_they_were_last_seen_comes_with_its_place(site, places):
    def place():
        answer = site("/api/v1/exobiology/last-seen")
        assert answer.status_code == 200
        return answer.json()["place"]
    assert place() == {"x": 1.0, "y": 2.0, "z": 3.0}
    # Sol is at nought. Any other system there has no known place, and one the galaxy does not have has none either.
    for system, said in ((SOL, {"x": 0.0, "y": 0.0, "z": 0.0}), (6, None), (7, None), (None, None)):
        places.seen = system
        assert place() == said


def test_each_of_two_commanders_comes_with_a_place_and_a_jump_of_their_own(site, places, monkeypatch):
    """The first hauls, the second explores and was seen last, and a third has never been seen."""
    ids = {fid: uuid.uuid4() for fid in ("F1", "F2", "F3")}
    names = {"F1": "Test Commander One", "F2": "Test Commander Two", "F3": "Test Commander Three"}
    where = {ids["F1"]: targets.LastSeen(SOL, "Sol", SEEN_AT - timedelta(minutes=17), "plugin", places.at(SOL)),
             ids["F2"]: targets.LastSeen(5, "Far Out", SEEN_AT, "plugin", places.at(5))}
    jumps = {ids["F1"]: 14.2, ids["F2"]: 71.5, None: 99.0}
    asked = []

    async def commanders(_, account_id):
        asked.append(account_id)
        return [{"commander_id": ids[fid], "journal_fid": fid, "commander_name": names[fid]} for fid in ids]

    async def last_seen(_, schema, account_id, whose=None):
        asked.append(account_id)
        return where.get(whose.commander_id) if whose else where[ids["F2"]]

    async def jump(_, account_id, commander_id=None):
        asked.append(account_id)
        return jumps.get(commander_id) and jump_range.LongestJump(jumps[commander_id], SEEN_AT)

    monkeypatch.setattr(route, "verified_commanders", commanders)
    monkeypatch.setattr(targets, "last_seen", last_seen)
    monkeypatch.setattr(route, "_longest_jump", jump)
    reply = site("/api/v1/exobiology/last-seen")
    assert reply.status_code == 200 and reply.headers["cache-control"] == "private, no-store"
    answer = reply.json()
    each = [(one["commander"], one["journal_fid"], one["system"] and one["system"]["name"], one["place"],
             one["longest_jump"] and one["longest_jump"]["ly"]) for one in answer["commanders"]]
    assert each == [("Test Commander Two", "F2", "Far Out", {"x": 40.0, "y": 0.0, "z": 9.5}, 71.5),
                    ("Test Commander One", "F1", "Sol", {"x": 0.0, "y": 0.0, "z": 0.0}, 14.2),
                    ("Test Commander Three", "F3", None, None, None)]
    # Beside the list is whoever was seen last, with the jump that is theirs.
    assert (answer["system"], answer["longest_jump"]) == tuple(
        answer["commanders"][0][name] for name in ("system", "longest_jump"))
    # Nothing was asked of anybody but the member.
    assert set(asked) == {MEMBER}


def test_it_says_up_to_when_they_were_there_and_who_is_playing(site, places, monkeypatch):
    """One jumped in 36 minutes ago and is on foot. Two hauls on the laptop."""
    ids, pc, laptop = {"F1": uuid.uuid4(), "F2": uuid.uuid4()}, uuid.uuid4(), uuid.uuid4()

    def ago(minutes: int) -> datetime:
        return SEEN_AT - timedelta(minutes=minutes)

    where = {ids["F1"]: targets.LastSeen(SOL, "Sol", ago(36), "plugin"),
             ids["F2"]: targets.LastSeen(5, "Far Out", ago(20), "plugin")}
    lines, plays, looked = [], {}, []

    async def commanders(*_):
        return [{"commander_id": ids[fid], "journal_fid": fid, "commander_name": fid} for fid in ids]

    async def last_seen(_, schema, account_id, whose=None):
        return where[whose.commander_id if whose else ids["F2"]]

    async def newest(*_):
        return [heard.Newest(*line) for line in lines]

    async def explored(_, account_id, whose):
        looked.append(whose.journal_fid)
        return ago(5) if whose.journal_fid == "F1" else None

    async def pcs(*_):
        return [{"plugin_key_id": pc, "label": "gaming PC"}, {"plugin_key_id": laptop, "label": "laptop"}]

    monkeypatch.setattr(route, "verified_commanders", commanders)
    monkeypatch.setattr(targets, "last_seen", last_seen)
    monkeypatch.setattr(targets, "explored", explored)
    monkeypatch.setattr(heard, "newest", newest)
    monkeypatch.setattr(keys, "list_keys", pcs)
    monkeypatch.setattr(playing, "of", lambda account, fid: plays.get(fid) if account == MEMBER else 1 / 0)

    def told():
        answer = site("/api/v1/exobiology/last-seen").json()
        # What stands beside the list is of whoever was seen last.
        assert all(answer[name] == answer["commanders"][0][name] for name in ("system", "seen_at", "plays"))
        return [(one["journal_fid"], (SEEN_AT - datetime.fromisoformat(one["seen_at"])) / timedelta(minutes=1),
                 one["plays"] and (one["plays"]["now"], one["plays"]["pc"]), one["explored_at"] is not None)
                for one in answer["commanders"]]

    assert told() == [("F2", 20, None, False), ("F1", 36, None, True)]
    lines = [(pc, "F1", ago(3)), (pc, "F2", ago(20))]
    plays = {"F1": playing.Plays(True, ago(50), pc), "F2": playing.Plays(False, ago(51))}
    # Who explored lately is asked of each: a page is about what they do.
    assert told() == [("F1", 3, (True, "gaming PC"), True), ("F2", 20, (False, None), False)]
    assert looked == ["F1", "F2"] * 2
    lines = [(pc, "F1", ago(3)), (laptop, "F2", ago(2))]
    plays["F2"] = playing.Plays(True, ago(9), laptop)
    assert told() == [("F2", 2, (True, "laptop"), False), ("F1", 3, (True, "gaming PC"), True)]


def test_a_system_the_plugin_said_and_nobody_can_name_is_said_to_have_been_told(site, places, monkeypatch):
    """The box is ticked, so no page may say to tick it. Only where no system can be named."""
    def told():
        answer = site("/api/v1/exobiology/last-seen").json()
        return answer["system"] and answer["system"]["name"], answer["told_at"] and datetime.fromisoformat(answer["told_at"])

    places.told = {None: SEEN_AT, "F1": SEEN_AT - timedelta(minutes=4), "F2": SEEN_AT - timedelta(minutes=9)}
    # One commander, seen somewhere: their system says it all.
    assert told() == ("Somewhere", None)
    places.seen = None
    # With one commander every row of the member's is theirs.
    assert told() == (None, SEEN_AT)
    places.told = {}
    assert told() == (None, None)
    # Two: each has their own, and the one with a system has none.
    ids = {"F1": uuid.uuid4(), "F2": uuid.uuid4()}
    places.told = {None: SEEN_AT, "F1": SEEN_AT - timedelta(minutes=4), "F2": SEEN_AT - timedelta(minutes=9)}

    async def commanders(*_):
        return [{"commander_id": ids[fid], "journal_fid": fid, "commander_name": fid} for fid in ids]

    async def last_seen(_, schema, account_id, whose=None):
        return targets.LastSeen(SOL, "Sol", SEEN_AT, "journal") if whose and whose.journal_fid == "F1" else None

    monkeypatch.setattr(route, "verified_commanders", commanders)
    monkeypatch.setattr(targets, "last_seen", last_seen)
    answer = site("/api/v1/exobiology/last-seen").json()
    assert [(one["journal_fid"], one["system"] is not None, one["told_at"] and datetime.fromisoformat(one["told_at"]))
            for one in answer["commanders"]] == [("F1", True, None), ("F2", False, SEEN_AT - timedelta(minutes=9))]


def test_one_commander_is_not_listed_apart(site, places, monkeypatch):
    assert site("/api/v1/exobiology/last-seen").json()["commanders"] == []
    mine, asked = targets.Whose(uuid.uuid4(), "F1"), []

    async def commanders(*_):
        return [{**mine._asdict(), "commander_name": "Test Commander One"}]

    async def explored(_, account_id, whose):
        asked.append((account_id, whose))
        return SEEN_AT

    monkeypatch.setattr(route, "verified_commanders", commanders)
    monkeypatch.setattr(targets, "explored", explored)
    answer = site("/api/v1/exobiology/last-seen").json()
    assert answer["commanders"] == [] and datetime.fromisoformat(answer["explored_at"]) == SEEN_AT
    assert asked == [(MEMBER, mine)]


def test_a_members_own_ports_are_looked_for_in_the_systems_they_claimed(site, places):
    address = "/api/v1/exobiology/where-to-sell"
    for known, told in ((None, []), ({}, []), ({77: "F1", 5: None}, [5, 77])):
        places.claimed = known
        assert site(address).status_code == 200 and places.own == told


def test_a_members_own_carrier_is_named_beside_the_stations(site, places):
    address = "/api/v1/exobiology/where-to-sell"
    assert site(address).json()["samples"]["carrier"] is None
    places.carrier = own_carrier.OwnCarrier(3700000007, "AAA-000", None, 5, "Far Out", 14.36, SEEN_AT, SEEN_AT)
    # From where they are, and from the last stop of a trip.
    for asks in ({}, {"near": "5"}):
        answer = site(address, **asks).json()
        assert answer["samples"]["carrier"]["callsign"] == "AAA-000" and answer["scans"]["carrier"] is None


def test_where_to_sell_is_looked_for_from_where_the_one_who_carries_it_is(site, places, monkeypatch):
    """Of two commanders, one hauls at home and the other is far out with samples aboard."""
    asked, mine = [], targets.Whose(uuid.uuid4(), "F2")

    async def commanders(_, account_id):
        asked.append(account_id)
        return [{"commander_id": uuid.uuid4(), "journal_fid": "F1"}, mine._asdict()]

    monkeypatch.setattr(route, "verified_commanders", commanders)
    address = "/api/v1/exobiology/where-to-sell"
    assert site(address, commander="F2").status_code == 200 and places.whose == mine
    # Another member's is as if nobody had been named.
    for one in ({"commander": "F3"}, {}):
        assert site(address, **one).status_code == 200 and places.whose is None
    assert asked == [MEMBER, MEMBER]
    assert site(address, commander="Jameson").status_code == 422


def test_life_flown_past_is_measured_from_the_commander_who_is_named(site, places, monkeypatch):
    """One is out exploring; the other hauls at home and was seen last."""
    asked, one = [], targets.Whose(uuid.uuid4(), "F1")

    async def commanders(_, account_id):
        asked.append(account_id)
        return [one._asdict(), {"commander_id": uuid.uuid4(), "journal_fid": "F2"}]

    async def last_seen(_, schema, account_id, whose=None):
        asked.append(account_id)
        return targets.LastSeen(5, "Far Out", SEEN_AT, "plugin", places.at(5)) if whose == one else (
            targets.LastSeen(SOL, "Sol", SEEN_AT, "plugin", places.at(SOL)))

    measured = []

    async def read(_, schema, account_id, here):
        asked.append(account_id)
        measured.append(here)
        return flown_past.FlownPast(read_to=SEEN_AT)

    monkeypatch.setattr(route, "verified_commanders", commanders)
    monkeypatch.setattr(targets, "last_seen", last_seen)
    monkeypatch.setattr(flown_past, "read", read)
    address = "/api/v1/exobiology/flown-past"
    for asks, name in (({"commander": "F1"}, "Far Out"), ({"commander": "F2"}, "Sol"), ({}, "Sol"),
                       # Another member's is as if nobody had been named.
                       ({"commander": "F3"}, "Sol")):
        reply = site(address, **asks)
        assert reply.status_code == 200 and reply.json()["last_seen"]["system"]["name"] == name
    assert measured[0] != measured[1] and measured[1:] == [measured[1]] * 3
    assert set(asked) == {MEMBER}
    assert site(address, commander="Jameson").status_code == 422


def test_where_to_sell_is_looked_for_from_a_system_when_one_is_named(site, places):
    address = "/api/v1/exobiology/where-to-sell"
    assert site(address).json()["looked_to_ly"] == 9.0
    assert site(address, near="5").status_code == 200
    assert places.looked_from == [(1.0, 2.0, 3.0), (40.0, 0.0, 9.5)]
    # From no other place than the one that was named.
    for nowhere in ("6", "7", "9" * 19):
        assert site(address, near=nowhere).json()["looked_to_ly"] is None
    assert len(places.looked_from) == 2
    for wrong in ("0", "-1", "Sol", ""):
        assert site(address, near=wrong).status_code == 422
    assert site(address, signed_in=False, pool=NoDatabase(may_be_used=False), near="5").status_code == 401


def test_a_search_that_takes_too_long_says_what_to_do(site, monkeypatch):
    async def slow(*_):
        raise asyncpg.exceptions.QueryCanceledError("canceling statement due to statement timeout")
    monkeypatch.setattr(targets, "read", slow)
    response = site(**ASKED)
    assert response.status_code == 503 and response.headers["Retry-After"] == "30"
    assert "smaller distance" in response.json()["detail"]


def test_it_is_limited_as_finds_searches_are(site):
    allowed = int(settings.rate_limit_search.split("/")[0])
    answers = site(times=allowed + 1, **ASKED)
    assert [one.status_code for one in answers] == [200] * allowed + [429]
    assert int(answers[-1].headers["Retry-After"]) >= 1


def test_the_limits_are_the_ones_the_project_rules_state():
    """CLAUDE.md allows this to be worked out when asked, within limits. They
    are written there: changing one here means changing it there."""
    text = " ".join((ROOT / "CLAUDE.md").read_text(encoding="utf-8").split())
    for said in (f"{targets.RADIUS_MAX_LY} ly", f"{targets.SYSTEMS_MAX:,} systems", f"{targets.PLANETS_MAX} planets",
                 f"{targets.TARGETS_MAX} targets", f"{targets.STATEMENT_TIMEOUT_MS // 1000} seconds a statement"):
        assert said in text, said


def test_fumerola_grows_on_fumaroles_and_the_page_is_told_how_many_geological_signals_there_are():
    planets = [target for stop in recorded("exobiology-high-value.json")["stops"] for target in stop["targets"]]
    tied = {find["name"]: find["grows_on"] for target in planets for find in target["finds"]}
    assert {name for name, place in tied.items() if place} == {"Fumerola Extremus"}
    assert [name for name, one in cells.SPECIES.items() if "grows_on" in one] == ["fumerola-extremus"]
    # The two planets it can grow on have three each, by their own records.
    assert {one["geological_signals"] for one in planets if one["finds"][0]["grows_on"]} == {3}


def test_no_geological_signal_is_known_only_where_signals_were_counted(found):
    known = {bool(one.signals): set() for one in found.planets}
    for one in found.planets:
        known[bool(one.signals)].add(one.geological_signals)
    # A list of signals with none of this kind says there are none; no list
    # says nothing.
    assert known[False] == {None} and None not in known[True] and 0 in known[True]
    # The listener counts life only, which says nothing of the rest.
    name = next(one.name for one in found.planets if not one.signals)
    counted = planet(told_planets(found, name, life=[life(2, NOW)]), name)
    assert counted.signals and counted.geological_signals is None


@pytest.mark.parametrize("file", RECORDED_ANSWERS)
def test_the_browser_journeys_answers_are_this_codes_own(file):
    """The Cypress journeys play answers recorded from these real systems by
    this code; they must stay what the code answers.
    To record them again:
    PYTHONPATH=apps/api/src:apps/importer/src python -m tests.test_exobiology"""
    assert json.loads((JOURNEYS / file).read_text(encoding="utf-8")) == recorded(file)


def recorded(file: str) -> dict:
    """Within 50 ly, as the page asks unless told otherwise, with no table of
    the listener's there."""
    choice, dumps, start = RECORDED_ANSWERS[file]
    chosen = rules.CHOICES[choice]
    found = real.with_people(real.found_near(chosen.species, start=start, radius_ly=50, name=dumps))
    return route.answer(chosen, route.ExobiologyPlace(id64=str(start), name=real.records(dumps)[start]["name"]),
                        50, 30, found, NOW).model_dump(mode="json")


if __name__ == "__main__":
    for file_ in RECORDED_ANSWERS:
        (JOURNEYS / file_).write_text(json.dumps(recorded(file_), indent=2) + "\n", encoding="utf-8")
