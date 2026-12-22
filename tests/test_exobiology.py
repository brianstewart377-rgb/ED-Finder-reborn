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

from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.exobiology import ranking, rules, targets  # noqa: E402
from edfinder_api.rate_limits import rate_limit_exceeded_handler  # noqa: E402
from edfinder_api.routers import exobiology as route  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402
from v3_spansh.contracts import macro_grid_key  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
RECORDED_ANSWER = ROOT / "apps/web/cypress/fixtures/journeys/exobiology-near-eta-carinae.json"
STRATUM = rules.SPECIES["stratum-tectonicas"]
NOW = real.RECORDED


@pytest.fixture(scope="module")
def found() -> targets.Found:
    return real.found_near(STRATUM)


@pytest.fixture(scope="module")
def listed(found) -> dict[str, targets.Target]:
    return {one.planet.name: one for one in targets.ranked(STRATUM, found, 30, NOW)}


def planet(found: targets.Found, name: str) -> rules.Planet:
    return next(one for one in found.planets if one.name == name)


def judged(found: targets.Found, one: rules.Planet) -> rules.Likely | None:
    return rules.likely(STRATUM, one, found.neighbours[one.system_id64])


# -- the rules, on real planets -------------------------------------------------------


@pytest.mark.parametrize("name", ["A 5", "B 6", "B 7", "B 8"])
def test_a_planet_whose_surface_map_lists_stratum_is_certain(listed, name):
    one = listed[f"Bleia Eork XR-U c19-6 {name}"]
    assert (one.likely.chance, one.likely.basis, one.likely.biological_signals) == (1.0, "genus_list", 5)


def test_a_planet_where_players_logged_stratum_tectonicas_is_listed(listed):
    """The record's own landmarks name the species; the rules, which do not
    read them, say 99 in 100. Its star is class K; the companion that star
    goes round with is class G, which must not rule it out."""
    one = listed["Bleia Eork XF-L d9-8 B 6"]
    assert (one.likely.chance, one.likely.basis, one.likely.biological_signals) == (0.99, "signals", 2)
    assert one.likely.star == rules.Star("fits", "K")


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
    warm = real.found_near({**STRATUM, "min_temperature_k": 150.0})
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


def test_hot_light_carbon_dioxide_planets_are_never_landable(found):
    one = planet(found, "Bleia Eork YR-U c19-1 3")
    assert (one.atmosphere, round(one.gravity_g, 1)) == ("Thin Carbon dioxide", 0.2)
    assert judged(found, one) is not None
    assert judged(found, replace(one, temperature_k=195.6)) is None
    assert judged(found, replace(one, temperature_k=195.5)) is not None
    assert judged(found, replace(one, temperature_k=195.6, gravity_g=0.28)) is not None
    assert judged(found, replace(one, temperature_k=195.6, atmosphere="Thin Ammonia")) is not None


def test_not_landable_counts_only_since_odyssey(found):
    """Before Odyssey nobody could land on a planet with an atmosphere, so
    every older record says "not landable"."""
    old = planet(found, "Bleia Eork ZM-U c19-0 B 6")
    assert old.is_landable is False and old.updated_at < rules.ODYSSEY
    assert judged(found, old).landing == "old_record"
    assert judged(found, replace(old, updated_at=rules.ODYSSEY)) is None
    assert judged(found, replace(old, updated_at=None)) is None
    assert judged(found, replace(old, is_landable=True)).landing == "yes"


@pytest.mark.parametrize("signals, gravity, chance, basis", [
    (1, 0.20, 0.21, "signals"), (1, 0.50, 0.21, "signals"), (2, 0.20, 0.99, "signals"), (2, 0.50, 0.99, "signals"),
    (3, 0.45, 0.95, "signals"), (6, 0.20, 0.95, "signals"), (3, 0.46, 0.12, "gravity"),
    (None, 0.10, 0.72, "gravity"), (None, 0.11, 0.97, "gravity"), (None, 0.27, 0.97, "gravity"),
    (None, 0.28, 0.92, "gravity"), (None, 0.36, 0.41, "gravity"), (None, 0.46, 0.12, "gravity"),
])
def test_the_measured_chances(found, signals, gravity, chance, basis):
    """The edges are the measured tables' own; each is put on a real planet."""
    one = replace(planet(found, "NGC 3324 Sector UU-F c11-4 1"), gravity_g=gravity,
                  signals={} if signals is None else {"Biological": signals}, signals_at=NOW)
    likely = judged(found, one)
    assert (likely.chance, likely.basis) == (chance, basis)
    assert likely.biological_signals == signals


def test_signals_counted_before_odyssey_say_nothing_about_life(found):
    one = replace(planet(found, "NGC 3324 Sector UU-F c11-4 1"), signals={"Geological": 3}, signals_at=NOW)
    assert judged(found, one) is None
    before = replace(one, signals_at=rules.ODYSSEY - timedelta(days=1))
    assert judged(found, before).basis == "gravity"


# -- the deciding star ----------------------------------------------------------------


def body(pk, parent, kind="star", star_class=None, radius=700_000.0, temperature=5000.0):
    return rules.Neighbour(pk, parent, kind, star_class, radius, temperature, NOW)


def star_of(*bodies):
    everything = {one.body_pk: one for one in bodies}
    return rules.deciding_star(9, everything, STRATUM["blocked_star_classes"])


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
    for odd in ("C5", "MS4", "S3", "N0", "DA2", "AEBE4"):
        assert star_of(planet_, body(1, None, star_class=odd)).state == "unknown", odd
    assert star_of(planet_) == rules.Star("unknown", None)


def test_damaged_parents_do_not_go_round_for_ever():
    assert star_of(body(9, 1, "planet"), body(1, 2, "barycentre"), body(2, 1, "barycentre")).state == "unknown"


# -- the bonus, the pay and the time ---------------------------------------------------


def test_walked_on_is_one_input_and_unknown_until_there_is_a_record(found, listed):
    assert {(one.walked.state, one.walked.seen_at) for one in listed.values()} == {("unknown", None)}
    name = "Bleia Eork XR-U c19-6 A 5"
    pk, seen = listed[name].planet.body_pk, NOW - timedelta(days=2)
    after = {}
    for state in ("yes", "no"):
        ranked = targets.ranked(STRATUM, found, 30, NOW, {pk: ranking.Walked(state, seen)})
        after[state] = next(one for one in ranked if one.planet.name == name)
        assert after[state].walked == ranking.Walked(state, seen)
        assert {one.walked.state for one in ranked if one.planet.name != name} == {"unknown"}
    # A walk lowers the chance; it does not end it.
    assert (after["yes"].bonus.chance, after["no"].bonus.chance) == (0.5, 1.0)
    assert after["yes"].worth.cr_per_hour < listed[name].worth.cr_per_hour < after["no"].worth.cr_per_hour


@pytest.mark.parametrize("name, group, walked, of", [
    ("Bleia Eork XR-U c19-6 A 5", "genus_list", 7, 11), ("Bleia Eork XF-L d9-8 B 6", "signals", 18, 34),
    ("NGC 3324 Sector UU-F c11-4 1", "recent_upload", 20, 58), ("Bleia Eork ZM-U c19-0 B 6", "nothing_recent", 17, 192),
])
def test_the_chance_of_the_bonus_comes_from_what_the_records_say(listed, name, group, walked, of):
    bonus = listed[name].bonus
    been = (walked + 1) / (of + 2)
    assert (bonus.basis, bonus.walked, bonus.of) == (group, walked, of)
    assert bonus.chance == pytest.approx(1 - been + been * 0.5)


def test_an_old_record_is_shown_but_not_ranked_by(found, listed):
    """Decision D3: the date of a record from before Odyssey changes nothing
    in the figures."""
    name = "Bleia Eork ZM-U c19-0 B 6"
    younger = [replace(one, updated_at=rules.ODYSSEY + timedelta(days=1), is_landable=True)
               if one.name == name else one for one in found.planets]
    again = {one.planet.name: one for one in targets.ranked(STRATUM, replace(found, planets=younger), 30, NOW)}
    assert listed[name].likely.landing == "old_record" and again[name].likely.landing == "yes"
    assert again[name].worth == listed[name].worth


def test_the_pay_and_the_minutes_by_hand():
    """2 jumps, 9 planets, 99 in 100, an even chance of the bonus."""
    worth = ranking.worth(19_010_800, 0.99, ranking.Bonus(0.5, "walked_on"), 2, 9)
    assert worth.expected_cr == round(0.99 * 19_010_800 * 3)
    assert worth.minutes == round(1.2 * 2 + 0.83 + 0.083 * 9 + 0.99 * 37.5, 1) == 41.1
    assert ranking.with_bonus(19_010_800) == 95_054_000


@pytest.mark.parametrize("distance, reach, count", [(0, 30, 0), (0.1, 30, 1), (30, 30, 1), (30.1, 30, 2), (90, 30, 3)])
def test_jumps(distance, reach, count):
    assert ranking.jumps(distance, reach) == count


def test_the_order_is_credits_an_hour_and_a_longer_jump_range_never_costs(found, listed):
    ranked = targets.ranked(STRATUM, found, 30, NOW)
    rates = [one.worth.cr_per_hour for one in ranked]
    assert len(ranked) == 41 and rates == sorted(rates, reverse=True)
    further = {one.planet.name: one for one in targets.ranked(STRATUM, found, 80, NOW)}
    assert all(further[name].jumps <= one.jumps for name, one in listed.items())
    assert {one.jumps for one in further.values()} == {1}
    assert listed["Bleia Eork XR-U c19-6 A 5"].also_here == 3


def test_the_pressure_is_the_true_one(listed):
    """The stored number is 101,325 times too small
    (shared_contracts/surface_pressure.py)."""
    given = {one["name"]: one["surfacePressure"] for record in real.records().values()
             for one in record["bodies"] if one.get("surfacePressure")}
    for name, one in listed.items():
        assert one.pressure_atm == pytest.approx(given[name], rel=1e-9), name
        assert 0 < one.pressure_atm <= 0.1, name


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
        for key in ("value", "body_classes", "min_temperature", "star", "chance_if_genus_listed",
                    "chance_by_signals", "chance_by_gravity"):
            assert f"{key}_source" in one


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

    async def start_system(_, schema, id64):
        record = real.records().get(id64)
        return record and {"id64": id64, "name": record["name"], "x_ly": 1.0, "y_ly": 2.0, "z_ly": 3.0}

    asked = []

    async def read(_, schema, species, centre, radius_ly, account_id):
        asked.append((schema, species["id"], centre, radius_ly, account_id))
        return found

    monkeypatch.setattr(route, "get_request_user", who_is_asking)
    monkeypatch.setattr(route, "current_generation_schema", the_galaxy)
    monkeypatch.setattr(targets, "start_system", start_system)
    monkeypatch.setattr(targets, "read", read)

    def ask(address=ADDRESS, times=1, signed_in=True, pool=None, **params):
        app = FastAPI()
        app.state.limiter = limiter
        app.add_exception_handler(RateLimitExceeded, rate_limit_exceeded_handler)
        app.include_router(route.router)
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
    response = site(**ASKED)
    assert response.status_code == 200
    answer = response.json()
    assert site.asked == [("v3_gen_test", "stratum-tectonicas", (1.0, 2.0, 3.0), 60, MEMBER)]
    assert answer["start"] == {"id64": str(real.ETA_CARINAE), "name": "Eta Carinae"}
    assert (answer["total"], len(answer["targets"]), answer["systems_looked_at"]) == (41, 41, 33)
    assert [one["rank"] for one in answer["targets"]] == list(range(1, 42))
    assert {one["body_name"] for one in answer["targets"]} == set(listed)
    for one in answer["targets"]:
        assert one["walked"] == {"state": "unknown", "seen_at": None}
        assert isinstance(one["system"]["id64"], str) and isinstance(one["body_id"], str)
    assert answer["species"]["value_with_bonus_cr"] == 5 * answer["species"]["value_cr"] == 95_054_000


def test_the_list_is_cut_and_says_how_many_there_are(site, monkeypatch):
    monkeypatch.setattr(targets, "TARGETS_MAX", 5)
    answer = site(**ASKED).json()
    assert (answer["total"], len(answer["targets"])) == (41, 5)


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


def test_the_browser_journeys_answer_is_this_codes_own():
    """The Cypress journey plays an answer recorded from these real systems
    by this code; it must stay what the code answers.
    To record it again:
    PYTHONPATH=apps/api/src:apps/importer/src python -m tests.test_exobiology"""
    assert json.loads(RECORDED_ANSWER.read_text(encoding="utf-8")) == recorded()


def recorded() -> dict:
    """Within 50 ly, as the page asks unless told otherwise."""
    found = real.found_near(STRATUM, radius_ly=50)
    return route.answer(STRATUM, route.ExobiologyPlace(id64=str(real.ETA_CARINAE), name="Eta Carinae"),
                        50, 30, found, datetime(2026, 12, 22, 2, 0, tzinfo=timezone.utc)).model_dump(mode="json")


if __name__ == "__main__":
    RECORDED_ANSWER.write_text(json.dumps(recorded(), indent=2) + "\n", encoding="utf-8")
