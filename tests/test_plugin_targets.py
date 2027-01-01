"""The next exobiology target in EDMC's window: the plugin's side
(apps/edmc-plugin/EDFinder/edfinder_target.py) and the site's
(routers/plugin_targets.py).

What must hold: nothing is asked unless both boxes are ticked; it is asked for
only when a new target is needed and at most once a minute; a target stays until
the member arrives, skips it or goes far away; nothing of it can hold up the
window or the sending of anything else, and an ED-Finder that is slow, old or
away is told of only in its own line. The site answers the Exobiology page's own
order, for a live key, with that member's samples and what they marked done or
skipped left out, and keeps nothing. Skip in the window is told at once and
marks the same planets on the page, and a site that cannot take it changes
nothing in the window. What is marked on the page while the window names it goes
from the window, and for that nothing more is asked or sent.

The planets are the real ones around Eta Carinae
(tests/helpers/exobiology_systems.py). The jumps are made up from the game's own
field names, between real systems. The database test at the end needs
RATINGS_V4_VALIDATION_DATABASE_URL; CI sets EDF_DB_TESTS_REQUIRED=1 so it cannot
be skipped there.
"""
from __future__ import annotations

import asyncio
from dataclasses import replace
from datetime import datetime, timezone
import json
import os
import threading
import types
import uuid

import asyncpg
from fastapi import FastAPI
import httpx
import pytest
from slowapi.errors import RateLimitExceeded

os.environ.setdefault("CORS_ORIGINS", "https://plugin-targets-test.invalid")

from edfinder_api import member_marks  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.exobiology import (  # noqa: E402
    codex_marks, flown_past, my_samples, own_visits, people, ranking, rules, sightings, targets,
)
from edfinder_api.haul import keys  # noqa: E402
from edfinder_api.rate_limits import rate_limit_exceeded_handler  # noqa: E402
from edfinder_api.routers import my_route, plugin_targets as route  # noqa: E402
from tests import test_flown_past as flown  # noqa: E402
from tests.helpers import exobiology_systems as real, my_journal  # noqa: E402
from tests.test_edmc_plugin import (  # noqa: E402
    Box, Clock, FakeConfig, commander, depot, jumped, loadouts, plugin, samples, write,
)
from tests.test_exobiology import NoDatabase  # noqa: E402

ADDRESS, SKIP = plugin.TARGETS_ADDRESS, plugin.SKIP_ADDRESS
MY_FID, OTHER_FID = "F1000041", "F1000042"
MEMBER, KEY = uuid.UUID(int=41), "edfp_live"
SOMEBODY = uuid.UUID(int=42)
HOME = real.ETA_CARINAE
# The first two systems on the page's list from there, with a 30 ly ship.
FIRST, SECOND = 630496135763, 371145512098
# The first one for all high-value species: one planet with five kinds of life.
MANY = 2968761674065
ASKED = {"system": HOME, "jump_range_ly": 30, "radius_ly": 50, "look_for": rules.STRATUM}


class Bodies(NoDatabase):
    """The real systems' planets, by the game's numbers."""

    async def fetch(self, sql, system, numbers):
        assert sql == route.BODIES_SQL.format(schema="v3_gen_test")
        return [{"body_pk": pk} for number, pk in planets_of(system).items() if number in numbers]

    def transaction(self):
        return self


def planets_of(system: int, look_for: str = rules.STRATUM) -> dict[int, int]:
    """The likely ones of a system: the game's number of each, and ED-Finder's."""
    return {one.planet.frontier_body_id: one.planet.body_pk
            for stop in the_pages_list(look_for=look_for) if stop.system.id64 == system for one in stop.targets}


def hold_the_order(monkeypatch) -> None:
    """What is tested here is the window and its answer, whichever system comes first.
    So the order is held to one that the figures for a planet's weight and for the
    flight to a far one do not change."""
    monkeypatch.setitem(rules.RULES["bonus"]["walked_shares"], "body_classes", [])
    monkeypatch.setattr(ranking, "FAR_MINUTES", 0.0)


@pytest.fixture(autouse=True)
def site(monkeypatch):
    """The address with the real systems behind it and one live key.
    ``site(body)`` gives the answer; ``site.read`` is what was looked up."""
    limiter.reset()
    hold_the_order(monkeypatch)
    looked_up = []

    async def ready(_):
        return True

    async def account_for_key(_, secret):
        return MEMBER if secret == KEY else None

    async def the_galaxy(_):
        return "v3_gen_test"

    async def start_system(_, schema, id64, account_id):
        assert account_id == MEMBER
        record = real.records().get(id64)
        return record and {"id64": id64, "name": record["name"], **{f"{a}_ly": record["coords"][a] for a in "xyz"}}

    async def read(_, schema, species, centre, radius_ly, account_id, asked):
        start = next(id64 for id64, record in real.records().items()
                     if tuple(record["coords"][a] for a in "xyz") == tuple(centre))
        looked_up.append((start, [one["id"] for one in species], radius_ly, account_id))
        found = real.found_near(species, start=start, radius_ly=radius_ly)
        # As ``targets.about`` has it: the systems of the planets they sampled, less the one that
        # the plugin says they are in. It does not say who flies.
        assert asked == targets.Asked(at=start)
        mine = uuid.UUID(int=7)
        return replace(found, sampled=ask.sampled, lost=frozenset(ask.lost), been=targets.left_behind(
            {mine: {one.system_id64 for one in found.planets if one.body_pk in ask.sampled}}, {mine: asked.at}))

    async def places(_, schema, systems):
        return {id64: tuple(real.records()[id64]["coords"][a] for a in "xyz") for id64 in systems}

    async def planets(_, account_id):
        assert account_id == MEMBER
        return frozenset(ask.marked)

    async def marks_ready(_):
        return ask.has_marks

    async def change(_, account_id, changes, from_before):
        # Only where the page says nothing: what is marked there stays as it is.
        assert account_id == MEMBER and from_before is True
        ask.told += changes

    monkeypatch.setattr(member_marks, "planets", planets)
    monkeypatch.setattr(member_marks, "ready", marks_ready)
    monkeypatch.setattr(member_marks, "change", change)
    monkeypatch.setattr(keys, "ready", ready)
    monkeypatch.setattr(keys, "account_for_key", account_for_key)
    monkeypatch.setattr(route, "current_generation_schema", the_galaxy)
    async def what_is_new(_, schema, account_id, species, found):
        assert account_id == MEMBER
        return ask.codex

    monkeypatch.setattr(codex_marks, "read", what_is_new)
    for name, stand_in in (("start_system", start_system), ("read", read), ("places", places)):
        monkeypatch.setattr(targets, name, stand_in)

    def ask(body, key=KEY, times=1, pool=None, address=ADDRESS):
        app = FastAPI()
        app.state.limiter = limiter
        app.add_exception_handler(RateLimitExceeded, rate_limit_exceeded_handler)
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = lambda: pool or Bodies()
        headers = {"Authorization": "Bearer %s" % key} if key else {}

        async def run():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://plugin.test") as client:
                return [await client.post(address, json=body, headers=headers) for _ in range(times)]
        answers = asyncio.run(run())
        return answers[0] if times == 1 else answers
    ask.read, ask.sampled, ask.marked, ask.lost = looked_up, {}, set(), set()
    ask.told, ask.has_marks, ask.codex = [], True, codex_marks.Marks()
    yield ask
    limiter.reset()


# -- the site's side -----------------------------------------------------------------------


def the_pages_list(**changes) -> list[targets.Stop]:
    asked = {**ASKED, **changes}
    species = rules.CHOICES[asked["look_for"]].species
    found = real.found_near(species, start=asked["system"], radius_ly=asked["radius_ly"])
    return targets.ranked(species, found, asked["jump_range_ly"], datetime.now(timezone.utc))


def test_the_best_few_of_the_pages_own_list_in_its_order(site):
    answer = site(ASKED).json()
    assert site.read == [(HOME, ["stratum-tectonicas"], 50, MEMBER)]
    best = the_pages_list()
    assert len(best) > route.STOPS_MAX == len(answer["stops"])
    assert [one["id64"] for one in answer["stops"]] == [str(one.system.id64) for one in best[:route.STOPS_MAX]]
    assert answer["known"] is True and answer["here"] is None
    first = answer["stops"][0]
    record = real.records()[FIRST]
    assert (first["name"], first["x_ly"], first["y_ly"], first["z_ly"]) == (
        record["name"], *(record["coords"][axis] for axis in "xyz"))
    assert first["pay_cr"] == round(best[0].pay_cr)
    assert first["planets"] == [
        {"name": name, "number": number, "species": ["Stratum Tectonicas"], "genera": ["Stratum"],
         "kinds": [{"genus": "Stratum", "name": "Stratum Tectonicas", "new": None, "colour": None}], "chance": 0.97, "seen": False, "distance_ls": distance}
        for name, number, distance in (("D 4", 35, 37885.453125), ("D 6", 39, 36433.910156))]
    assert first["pay_if_there_cr"] == round(best[0].pay_if_there_cr) and answer["searched_ly"] == 50


def test_all_the_life_on_its_planets_pays_what_the_page_says_of_each(site):
    stratum, best, stops = 19_010_800, the_pages_list(), site(ASKED).json()["stops"]
    known = {str(one.system.id64): [target.all_life for target in one.targets] for one in best}
    for stop in stops:
        # One kind is looked for: that is the pay where nobody has counted the life.
        each = [one or (stratum, stratum) for one in known[stop["id64"]]]
        assert stop["all_life_least_cr"] == sum(least for least, _ in each)
        assert stop["all_life_most_cr"] == sum(max(most, stratum) for _, most in each)
    assert {one is None for each in known.values() for one in each} == {True, False}
    # Of several kinds that nobody has counted: the surest alone (Clypeus), and all five.
    [first, *_] = site({**ASKED, "look_for": rules.HIGH_VALUE}).json()["stops"]
    assert first["id64"] == str(MANY)
    assert (first["all_life_least_cr"], first["all_life_most_cr"]) == (11_873_200, 74_335_400)


def test_a_planet_of_many_kinds_names_each_as_the_page_does(site):
    answer = site({**ASKED, "look_for": rules.HIGH_VALUE}).json()
    assert site.read == [(HOME, list(rules.SPECIES), 50, MEMBER)]
    best = the_pages_list(look_for=rules.HIGH_VALUE)
    assert [one["id64"] for one in answer["stops"]] == [str(one.system.id64) for one in best[:route.STOPS_MAX]]
    [planet], [wanted] = answer["stops"][0]["planets"], best[0].targets
    assert answer["stops"][0]["id64"] == str(MANY)
    assert [{"genus": one["genus"], "name": one["name"]} for one in planet["kinds"]] == [
        {"genus": "Tussocks", "name": "Tussock Virgam"}, {"genus": "Clypeus", "name": "Clypeus Margaritus"},
        {"genus": "Cactoid", "name": "Cactoida Vermis"}, {"genus": "Stratum", "name": "Stratum Tectonicas"},
        {"genus": "Osseus", "name": "Osseus Discus"}]
    assert planet["chance"] == wanted.kinds[0].chance == wanted.finds[0].likely.weight
    # What cannot be told apart from afar is a kind, and its chance is that of all of them.
    several = next(one for one in best if any(len(kind.species) > 1 for kind in one.targets[0].kinds))
    [kind] = several.targets[0].kinds
    told = route._planet(several.targets[0], several.system, codex_marks.Marks(), {})
    assert [one.model_dump() for one in told.kinds] == [
        {"genus": "Recepta", "name": "a Recepta", "new": None, "colour": None}]
    assert told.chance == kind.chance > several.targets[0].finds[0].likely.weight and len(told.species) > 1


def test_a_plugin_from_before_is_answered_for_the_one_species_its_words_promise(site):
    before = {key: value for key, value in ASKED.items() if key != "look_for"}
    assert site(before).json() == site(ASKED).json()
    assert [one[1] for one in site.read] == [["stratum-tectonicas"]] * 2


def test_the_system_they_are_in_is_told_apart_and_the_ones_passed_are_left_out(site):
    answer = site({**ASKED, "system": FIRST, "leave_out": [FIRST, SECOND]}).json()
    assert answer["here"]["id64"] == str(FIRST)
    listed = [int(one["id64"]) for one in answer["stops"]]
    expected = [one.system.id64 for one in the_pages_list(system=FIRST) if one.system.id64 not in (FIRST, SECOND)]
    assert listed == expected[:route.STOPS_MAX] and listed


def test_a_system_they_sampled_in_and_left_is_not_offered_again_for_a_chance(site):
    """The case of 29 December 2026: sampled and sold on one PC, and sent there again on the other.
    The planet they sampled was left out as ever; the system came back for the planets beside it,
    on which the same kind was no more than likely."""
    found = real.found_near(rules.CHOICES[rules.STRATUM].species, radius_ly=50)
    at = datetime(2026, 12, 1, tzinfo=timezone.utc)
    planets = {one.name: one.body_pk for one in found.planets}
    name = real.records()[FIRST]["name"]
    before = site(ASKED).json()
    assert before["stops"][0]["id64"] == str(FIRST)
    assert [one["name"] for one in before["stops"][0]["planets"]] == ["D 4", "D 6"]
    site.sampled = {planets[name + " D 4"]: {"stratum_07": at}}
    after = site(ASKED).json()
    assert str(FIRST) not in [one["id64"] for one in after["stops"]]
    # The next one leads, and the list is as long as ever.
    assert after["stops"][0]["id64"] == before["stops"][1]["id64"] and len(after["stops"]) == route.STOPS_MAX
    # Whatever the species they took of that kind, and whatever they look for.
    site.sampled = {planets[name + " D 4"]: {"stratum_01": at}}
    for look_for in (rules.STRATUM, rules.HIGH_VALUE):
        assert str(FIRST) not in [one["id64"] for one in site({**ASKED, "look_for": look_for}).json()["stops"]]


def test_while_they_are_still_in_that_system_every_planet_is_offered_as_ever(site):
    """During a visit nothing is left behind: the planet beside the one they have just sampled is the
    next thing to do. Only once the plugin says that they are elsewhere is the system done with."""
    found = real.found_near(rules.CHOICES[rules.STRATUM].species, radius_ly=50)
    planets = {one.name: one.body_pk for one in found.planets}
    name = real.records()[FIRST]["name"]
    site.sampled = {planets[name + " D 4"]: {"stratum_07": datetime(2026, 12, 1, tzinfo=timezone.utc)}}
    there = site({**ASKED, "system": FIRST}).json()
    assert there["here"]["id64"] == str(FIRST) and [one["name"] for one in there["here"]["planets"]] == ["D 6"]
    # One jump on, and it is not offered: neither where they are now nor as a stop.
    left = site({**ASKED, "system": SECOND}).json()
    assert str(FIRST) not in [one["id64"] for one in [*left["stops"], *([left["here"]] if left["here"] else [])]]
    assert left["stops"] and left["here"] is not None


def test_a_commander_has_left_a_system_once_they_are_seen_elsewhere_and_only_that_commander():
    one, other, nobody = uuid.UUID(int=1), uuid.UUID(int=2), None
    by = {one: {FIRST, SECOND}, other: {MANY}}
    # Still there: nothing is left. Elsewhere: all of it. Not known where: nothing is taken as left.
    assert targets.left_behind(by, {one: FIRST, other: MANY}) == {SECOND}
    assert targets.left_behind(by, {one: HOME, other: HOME}) == {FIRST, SECOND, MANY}
    assert targets.left_behind(by, {one: None}) == frozenset() == targets.left_behind({}, {one: HOME})
    # The member's other commander has not been where this one sampled.
    assert targets.left_behind(by, {one: HOME, other: HOME}, [other]) == {MANY}
    assert targets.left_behind(by, {one: HOME, other: HOME}, [one]) == {FIRST, SECOND}
    assert targets.left_behind(by, {one: HOME, other: HOME}, []) == frozenset()
    # Lines of no commander go by the member's newest place.
    assert targets.left_behind({nobody: {FIRST}}, {nobody: SECOND}) == {FIRST}


class Lines:
    """The journals as ``targets._left_behind`` asks them: each commander's newest line that names a system."""

    def __init__(self, at: dict):
        self.at, self.asked = at, []

    async def fetchrow(self, sql, account_id, travelled, commander=None):
        assert sql == (targets.JOURNAL_SQL if commander is None else targets.JOURNAL_OF_ONE_SQL) and account_id == MEMBER
        self.asked.append(commander)
        return {"system_id64": str(self.at[commander])} if self.at.get(commander) else None


def left(by, lines, asked=targets.Asked()) -> frozenset:
    return asyncio.run(targets._left_behind(lines, MEMBER, by, asked))


def test_with_two_commanders_the_system_the_plugin_is_in_is_never_left_though_the_line_is_a_jump_behind(monkeypatch):
    """The plugin asks three seconds after a jump and sends the jump's line up to two minutes later. A member
    with two commanders is back in a system that the one who flies sampled in before: its planets stay."""
    one, other = uuid.UUID(int=1), uuid.UUID(int=2)

    async def commanders(_, account_id):
        return [{"commander_id": one}, {"commander_id": other}]
    monkeypatch.setattr(targets, "verified_commanders", commanders)
    by = {one: {FIRST, SECOND}}
    behind = Lines({one: HOME, other: MANY})
    assert left(by, behind, targets.Asked(at=FIRST)) == {SECOND}
    assert sorted(behind.asked, key=str) == [one, other]
    # Once the line is there it is them, exactly: one jump on, the system is left.
    assert left(by, Lines({one: FIRST, other: MANY}), targets.Asked(at=FIRST)) == {SECOND}
    assert left(by, Lines({one: SECOND, other: MANY}), targets.Asked(at=SECOND)) == {FIRST}
    # The other commander, with their line there, is offered what this one sampled and left.
    assert left(by, Lines({one: HOME, other: MANY}), targets.Asked(at=MANY)) == frozenset()
    # Nothing is read where nobody of theirs sampled.
    nothing = Lines({})
    assert left({}, nothing, targets.Asked(at=FIRST)) == frozenset() and nothing.asked == []


def test_on_the_page_with_no_commander_named_a_system_one_of_them_is_in_now_is_not_left():
    one, other = uuid.UUID(int=1), uuid.UUID(int=2)
    by = {one: {FIRST, SECOND}, other: {MANY}}
    # The second commander stands where the first sampled and left.
    assert left(by, Lines({one: HOME, other: FIRST})) == {SECOND, MANY}
    # With a commander named it is theirs alone, wherever the other is.
    assert left(by, Lines({one: HOME, other: FIRST}), targets.Asked(whose=[one])) == {FIRST, SECOND}
    assert left(by, Lines({one: HOME, other: FIRST}), targets.Asked(whose=[other])) == {MANY}


def test_in_such_a_system_only_what_a_map_or_a_sighting_names_is_left(site):
    species = rules.CHOICES[rules.STRATUM].species
    found = real.found_near(species, radius_ly=50)
    d4, d6 = (next(one for one in found.planets if one.system_id64 == FIRST and one.name.endswith(end)) for end in (" D 4", " D 6"))
    at, now = datetime(2026, 12, 1, tzinfo=timezone.utc), datetime.now(timezone.utc)

    def offered(planet: rules.Planet, been: bool = True, mine=None, lost=()) -> list[str]:
        there = replace(found, planets=[d4, planet], sampled={d4.body_pk: {"stratum_07": at}, **(mine or {})},
                        been=frozenset({FIRST} if been else ()), lost=frozenset(lost))
        return [one.planet.name[-3:] for stop in targets.ranked(species, there, 30, now) for one in stop.targets
                if one.sampled_at is None]

    assert offered(d6, been=False) == ["D 6"] and offered(d6) == []
    # Counted, and still only a chance.
    assert offered(replace(d6, signals={"Biological": 2}, signals_at=at)) == []
    # A map lists the kind there, or somebody logged it: that is no chance.
    assert offered(replace(d6, signals={"Biological": 2}, signals_at=at, genera=frozenset({"Stratum", "Bacterium"}))) == ["D 6"]
    assert offered(replace(d6, seen={"Stratum_07_K": at})) == ["D 6"]
    # They died with its sample unsold, and sold the other planet's: it is there to take again, and offered.
    assert offered(d6, lost={d6.body_pk}) == ["D 6"]
    # What they sampled there themselves stays on the page's list, as sampled.
    both = replace(found, planets=[d4, d6], sampled={d4.body_pk: {"stratum_07": at}}, been=frozenset({FIRST}))
    [stop] = [one for one in targets.ranked(species, both, 30, now) if one.system.id64 == FIRST]
    assert [one.planet.name[-3:] for one in stop.targets] == ["D 4"] and stop.sampled
    # Along a planned trip it is the same list.
    assert FIRST not in [one.system.id64 for one in targets.best_paid(species, both, now)]
    assert FIRST in [one.system.id64 for one in targets.best_paid(species, replace(both, been=frozenset()), now)]


class OwnLines(NoDatabase):
    """The database as ``targets.about`` asks it: the galaxy's bodies of one real system, and of the member's
    journals only the lines that count life. ``asked``: the systems those were asked for."""

    def __init__(self, lines: list[dict], mapped_before: dict[int, datetime] | None = None):
        """``mapped_before``: the planets that somebody else mapped, with a Bacterium and a Stratum, and when."""
        super().__init__()
        self.lines, self.asked, self.mapped_before = lines, [], mapped_before or {}
        kinds = {number: "_".join(token.split()) for number, token in real._names("body_type", 0).items()}
        self.bodies = [{**row, "kind": kinds.get(row["body_type_id"])} for row in real.table_rows(real.records()[FIRST], "bodies")]

    async def fetch(self, sql, *values):
        if sql == flown_past.LIFE_IN_SQL:
            self.asked.append(values[2])
            return [row for row in flown.life_rows(self.lines) if row["system_id64"] in values[2]]
        if sql == targets.SIGNALS_SQL.format(schema="v3_gen_test"):
            return [{"body_pk": pk, "signal": "Biological", "signal_count": 2, "observed_at": when}
                    for pk, when in self.mapped_before.items()]
        if sql == targets.GENERA_SQL.format(schema="v3_gen_test"):
            return [{"body_pk": pk, "genus": genus} for pk in self.mapped_before for genus in ("Bacterium", "Stratum")]
        return self.bodies if sql == targets.NEIGHBOURS_SQL.format(schema="v3_gen_test") else []

    async def fetchval(self, sql, *_):
        assert sql == sightings.READY_SQL
        return False


def test_their_own_map_of_a_planet_they_left_brings_it_back_and_is_read_for_such_systems_alone(monkeypatch):
    """They took one planet's Stratum, mapped the one beside it and left. Their own map names a Stratum there:
    that is no chance, and it is offered again, as by anybody else's map."""
    species = rules.CHOICES[rules.STRATUM].species
    at, now = datetime(2026, 12, 1, tzinfo=timezone.utc), datetime(2026, 12, 22, tzinfo=timezone.utc)
    d4, d6 = flown.D_4, flown.D_6

    async def sampled_there(*_):
        return my_samples.SampledThere({d4: {"stratum_07": at}}, {my_journal.FIRST: frozenset({FIRST})})

    async def nothing(*_):
        return {}
    monkeypatch.setattr(my_samples, "sampled_there", sampled_there)
    monkeypatch.setattr(own_visits, "read", nothing)
    monkeypatch.setattr(people, "nearest", nothing)

    def left_to_sample(lines: list[dict], left: bool = True, mapped_before: bool = False) -> tuple[list[targets.Target], list]:
        async def left_behind(*_):
            return frozenset({FIRST} if left else ())
        monkeypatch.setattr(targets, "_left_behind", left_behind)
        system = real.found_near(species, radius_ly=50).systems[FIRST]
        rows = [row for row in OwnLines([]).bodies if (FIRST, row["frontier_body_id"]) in (d4, d6)]
        lines_ = OwnLines(lines, {row["body_pk"]: at for row in rows if mapped_before and row["frontier_body_id"] == d6[1]})
        parts = asyncio.run(targets.about(lines_, "v3_gen_test", species, rows, {FIRST: system}, real._names(
            "atmosphere_classification", 1), real._names("volcanism_type", 1), MEMBER))
        found = targets.Found(centre=system.at, systems_looked_at=1, searched_ly=50.0, systems={FIRST: system}, **parts)
        return [one for stop in targets.ranked(species, found, 30, now) for one in stop.targets
                if one.sampled_at is None], lines_.asked

    def offered(lines: list[dict], left: bool = True) -> tuple[list[tuple[str, str]], list]:
        there, asked = left_to_sample(lines, left)
        return [(one.planet.name[-3:], one.finds[0].likely.basis) for one in there], asked

    mapped = flown.line(d6, "2026-12-01T12:10:00Z", mapped=True)
    assert {one["Genus_Localised"] for one in mapped["Genuses"]} == {"Bacterium", "Stratum"}
    # Left, and nothing of their own says what is on the planet beside it: not offered, as before.
    assert offered([]) == ([], [[str(FIRST)]])
    # A count from afar is still only a chance.
    assert offered([flown.line(d6, "2026-12-01T12:00:00Z")])[0] == []
    # Their own map names the kind: offered, by that map.
    assert offered([flown.line(d6, "2026-12-01T12:00:00Z"), mapped])[0] == [("D 6", rules.BASIS_GENUS)]
    # A map of theirs with no Stratum on it brings nothing back.
    no_stratum = {**mapped, "Genuses": [one for one in mapped["Genuses"] if one["Genus_Localised"] != "Stratum"]}
    assert offered([no_stratum])[0] == []
    # The planet they sampled is not offered again for their own map of it.
    assert offered([flown.line(d4, "2026-12-01T11:00:00Z", mapped=True)])[0] == []
    # Somebody else mapped it before them: their own, newer map says the same, and takes nothing from what all
    # its life pays. (A kind that is not looked for, the Bacterium, was lost from it once: "bacterial".)
    [before], _ = left_to_sample([], mapped_before=True)
    [after], _ = left_to_sample([mapped], mapped_before=True)
    assert before.planet.genera == {"Bacterium", "Stratum"} and len(after.planet.genera) == 2
    assert before.all_life == after.all_life and after.all_life.most_cr > max(one.species["value_cr"] for one in after.finds)
    # And by their own map alone it pays the same.
    assert left_to_sample([mapped])[0][0].all_life == after.all_life
    # While they are there, or where they never sampled, nothing more is read, and it is offered by its make as ever.
    there, asked = offered([mapped], left=False)
    assert asked == [] and [name for name, _ in there] == ["D 6"] and there[0][1] != rules.BASIS_GENUS


def test_a_system_they_only_flew_through_is_offered_as_ever(site):
    """Nothing of theirs was sampled there: whatever else they did, it stays."""
    assert site(ASKED).json()["stops"][0]["id64"] == str(FIRST)
    found = real.found_near(rules.CHOICES[rules.STRATUM].species, radius_ly=50)
    elsewhere = next(one for one in found.planets if one.system_id64 == SECOND)
    site.sampled = {elsewhere.body_pk: {"stratum_07": datetime(2026, 12, 1, tzinfo=timezone.utc)}}
    assert site(ASKED).json()["stops"][0]["id64"] == str(FIRST)


def test_what_the_member_marked_on_the_page_is_left_out(site):
    """So that the window names the target that is next on the page."""
    first, second = the_pages_list()[:2]
    done, left = first.targets
    site.marked = {done.planet.body_pk}
    stops = site(ASKED).json()["stops"]
    now = next(one for one in stops if one["id64"] == str(first.system.id64))
    assert (len(now["planets"]), now["pay_cr"]) == (1, round(left.pay_cr))
    # With one planet left the way there is dear: a system with more goes first now.
    assert stops[0]["id64"] == str(second.system.id64)
    site.marked = {one.planet.body_pk for one in first.targets}
    answer = site(ASKED).json()
    assert answer["stops"][0]["id64"] == str(second.system.id64)
    assert str(first.system.id64) not in [one["id64"] for one in answer["stops"]]
    assert len(answer["stops"]) == route.STOPS_MAX
    # Not where they are either: there is nothing left to do there.
    assert site({**ASKED, "system": first.system.id64}).json()["here"] is None


def test_what_is_left_is_worth_what_its_surest_planets_are(site):
    stop = next(one for one in the_pages_list() if len(one.targets) > 1)
    known, other = stop.targets[0], replace(stop.targets[1], evidence="possible")
    both = replace(stop, targets=[known, other])
    assert route.left_to_do(both, ()).pay_cr == known.pay_cr
    # The window says a chance of each planet, and that one has none.
    assert route.left_to_do(both, {known.planet.body_pk}) is None
    assert route.left_to_do(both, {one.planet.body_pk for one in both.targets}) is None


def test_a_system_with_its_best_planets_marked_goes_where_the_rest_belong():
    stops = the_pages_list(jump_range_ly=65)
    # Three planets, one of them good; what is left is a chance of 18 in 100.
    stop = next(one for one in stops if [round(planet.finds[0].likely.weight, 2) for planet in one.targets]
                == [0.69, 0.28, 0.18])
    *marked, last = stop.targets
    after = route.chosen(stops, HOME, (), {one.planet.body_pk for one in marked})
    assert after == targets.in_order(after)[:route.STOPS_MAX]
    left = route.left_to_do(stop, {one.planet.body_pk for one in marked})
    assert left.targets == [last] and left.cr_per_hour < stop.cr_per_hour
    # The way there is as long; a landing less for each marked one, and a miss is likelier.
    assert left.minutes == pytest.approx(
        ranking.trip_minutes(stop.jumps, stop.planets_known) + last.landing_minutes
        + ranking.none_there(last.chances) * ranking.minutes_if_nothing(stop.planets_known))
    everything = targets.in_order([left if one is stop else one for one in stops])
    assert everything.index(left) > stops.index(stop)


def test_a_system_ed_finder_does_not_have_is_an_answer_not_a_missing_address(site):
    """The plugin takes 404 for a site from before this."""
    answer = site({**ASKED, "system": 1})
    assert (answer.status_code, answer.json()) == (200, {"known": False, "here": None, "stops": [], "searched_ly": None})


def test_only_with_a_live_key(site):
    assert site(ASKED, key=None, pool=NoDatabase(may_be_used=False)).status_code == 401
    assert site(ASKED, key="edfp_other").status_code == 401 and site.read == []


@pytest.mark.parametrize("change", [
    {"system": str(HOME)}, {"system": 0}, {"system": 2 ** 63}, {"radius_ly": 101}, {"radius_ly": 0},
    {"jump_range_ly": 4.9}, {"jump_range_ly": 501}, {"leave_out": [1] * 201}, {"leave_out": ["x"]}, {"fid": MY_FID},
    {"name": "Eta Carinae"}, {"look_for": "bacterium"}, {"look_for": None}], ids=str)
def test_anything_else_is_refused_before_the_database(site, change):
    assert site({**ASKED, **change}, pool=NoDatabase(may_be_used=False)).status_code == 422


def test_a_search_that_takes_too_long_or_is_not_ready_says_when_to_come_back(site, monkeypatch):
    async def slow(*_):
        raise asyncpg.exceptions.QueryCanceledError("canceling statement due to statement timeout")
    monkeypatch.setattr(targets, "read", slow)
    answer = site(ASKED)
    assert (answer.status_code, answer.headers["Retry-After"]) == (503, "60")
    # And the next is not kept out by it.
    assert not route._searching.locked()

    async def no_galaxy(_):
        return None
    monkeypatch.setattr(route, "current_generation_schema", no_galaxy)
    assert site(ASKED).status_code == 503


def skip(site, body, **more):
    return site(body, address=SKIP, **more)


def test_skip_in_the_window_marks_the_planets_it_named_and_no_other(site):
    numbers = planets_of(FIRST)
    assert list(numbers) == [35, 39]
    answer = skip(site, {"system": FIRST, "planets": [39, 35, 39, 7], "minutes_ago": 3})
    assert answer.json() == {"kept": True}
    assert site.told == [member_marks.Change("planet", str(pk), "skip", 3) for pk in numbers.values()]
    # The numbers are the game's within their own system.
    assert skip(site, {"system": HOME, "planets": [35]}).json() == {"kept": False}
    # Before migration 057 there is no place for it.
    site.has_marks = False
    assert skip(site, {"system": FIRST, "planets": [35]}).json() == {"kept": False}
    assert len(site.told) == 2


def test_skip_needs_a_live_key_and_takes_nothing_else(site, monkeypatch):
    fine = {"system": FIRST, "planets": [35]}
    for key in ("", "edfp_stranger"):
        assert skip(site, fine, key=key).status_code == 401
    for change in ({"system": 0}, {"system": str(FIRST)}, {"planets": []}, {"planets": ["35"]}, {"planets": [-1]},
                   {"planets": list(range(101))}, {"minutes_ago": -1}, {"minutes_ago": 10_081}, {"fid": MY_FID}):
        assert skip(site, {**fine, **change}, pool=NoDatabase(may_be_used=False)).status_code == 422, change

    async def none_yet(_):
        return None
    monkeypatch.setattr(route, "current_generation_schema", none_yet)
    answer = skip(site, fine)
    assert (answer.status_code, answer.headers["Retry-After"]) == (503, "60") and site.told == []


def test_one_search_at_a_time_and_ten_a_minute(site, monkeypatch):
    class Taken:
        locked = staticmethod(lambda: True)
    with monkeypatch.context() as busy:
        busy.setattr(route, "_searching", Taken)
        answer = site(ASKED)
    assert (answer.status_code, answer.headers["Retry-After"]) == (503, "60") and site.read == []
    limiter.reset()
    assert [one.status_code for one in site({**ASKED, "system": 1}, times=11)] == [200] * 10 + [429]


def test_the_plugin_asks_the_address_the_site_has_within_its_limits():
    from edfinder_api.main import app

    assert {ADDRESS, SKIP} <= set(app.openapi()["paths"])
    longest = route.PluginTargetSkipped.model_fields["minutes_ago"].metadata
    assert plugin.SKIP_AGE_MAX_MINUTES in {getattr(limit, "le", None) for limit in longest}
    assert (plugin.JUMP_RANGE_MIN, plugin.JUMP_RANGE_MAX) == (targets.JUMP_RANGE_MIN_LY, targets.JUMP_RANGE_MAX_LY)
    assert (plugin.DISTANCE_USUAL, plugin.DISTANCE_MAX) == (targets.RADIUS_DEFAULT_LY, targets.RADIUS_MAX_LY)
    assert plugin.PASSED_MAX == route.LEAVE_OUT_MAX
    # What can be looked for, as the page names it, and the one it opens with.
    page = {one["name"]: one["schema"] for one in app.openapi()["paths"]["/api/v1/exobiology/targets"]["get"]["parameters"]}
    asked = app.openapi()["components"]["schemas"]["PluginTargetsAsked"]["properties"]["look_for"]
    assert plugin.LOOK_FOR == {one.id: one.name for one in rules.CHOICES.values()} and set(asked["enum"]) == set(plugin.LOOK_FOR)
    assert next(iter(plugin.LOOK_FOR)) == page["species"]["default"] == rules.HIGH_VALUE


# -- the plugin's side ---------------------------------------------------------------------


class Pilot:
    """A member on one PC, with both boxes ticked unless told otherwise, whose
    plugin asks the site above."""

    def __init__(self, site, tells=True, shows=True, jump_range="30", distance="", look_for=rules.STRATUM):
        self.site, self.config, self.clock = site, FakeConfig(), Clock(1000.0)
        plugin.PlaceChoice(lambda: self.config).choose(tells)
        plugin.TargetChoice(lambda: self.config).choose(shows, jump_range, distance, look_for)
        self.asked, self.answers, self.changes = [], [], 0
        # What was told of Skip, and what the site is to say to it.
        self.told, self.replies = [], []
        self.key = KEY
        self.target = plugin.NextTarget(
            self.post, lambda: (self.key, "https://ed-finder.test/"), self.changed,
            plugin.PlaceChoice(lambda: self.config), plugin.TargetChoice(lambda: self.config), self.clock,
            on_trip=lambda: self.trip)
        # What the site says that all the life of each stop pays; None: one from before that.
        self.all_life = None
        # Whether they are on a trip they sent from the page.
        self.trip = False
        self.minute = 0
        self.target.follow(MY_FID)

    def changed(self):
        # The window reads what to show from another thread: nothing may be held.
        assert not self.target.lock.locked()
        self.changes += 1

    def post(self, url, body, key):
        address = url.removeprefix("https://ed-finder.test")
        assert address in (ADDRESS, SKIP) and not self.target.lock.locked()
        asked, answers = (self.told, self.replies) if address == SKIP else (self.asked, self.answers)
        asked.append(body)
        answer = answers.pop(0) if answers else None
        if isinstance(answer, Exception):
            raise answer
        if answer is not None:
            return answer
        limiter.reset()
        given = self.site(json.loads(json.dumps(body)), key=key, address=address)
        if given.status_code != 200:
            return given.status_code
        told = given.json()
        for stop in [told.get("here"), *(told.get("stops") or [])] if address == ADDRESS else ():
            for name in ("all_life_least_cr", "all_life_most_cr") if stop is not None else ():
                stop.pop(name, None)
                stop.update({name: self.all_life[name]} if self.all_life is not None else {})
        return 200, told

    def line(self, entry, fid=MY_FID):
        self.target.line(fid, entry, plugin.place_of(entry))

    def jump(self, system, fid=MY_FID, **changes):
        self.minute += 1
        record = real.records().get(system, {"name": "Far Off", "coords": {"x": 9000.0, "y": 0.0, "z": 0.0}})
        self.line(jumped(system, name=record["name"], StarPos=[record["coords"][axis] for axis in "xyz"],
                         timestamp="2026-12-22T%02d:%02d:00Z" % divmod(600 + self.minute, 60), **changes), fid)

    def later(self, seconds=61.0):
        self.clock.now += seconds
        return self.target.one_round()

    def shows(self) -> list[str]:
        return self.target.view().lines


def test_the_first_target_from_where_they_are(site):
    pilot = Pilot(site)
    assert pilot.shows() == ["Next target: known after your next jump"] and pilot.target.one_round() is None
    pilot.jump(HOME)
    assert pilot.shows() == ["Next target: looking…"]
    pilot.target.one_round()
    assert pilot.asked == [{**ASKED, "leave_out": []}]
    assert pilot.shows() == [
        "Next target: NGC 3324 Sector YU-P d5-18",
        "Stratum Tectonicas on D 4 and D 6, 37,885 ls from the main star", "2 jumps · 153 M on average · 97% chance that it is there"]
    seen = pilot.target.view()
    assert (seen.system, seen.name) == (FIRST, "NGC 3324 Sector YU-P d5-18")
    # The jumps are counted as the page counts them.
    assert ranking.jumps(the_pages_list()[0].system.distance_ly, 30) == 2


@pytest.mark.parametrize("tells, shows", [(False, True), (True, False), (False, False)])
def test_nothing_is_asked_unless_both_boxes_are_ticked(site, tells, shows):
    pilot = Pilot(site, tells=tells, shows=shows)
    for system in (HOME, FIRST, SECOND):
        pilot.jump(system)
        pilot.later()
    assert pilot.asked == []
    assert pilot.shows() == (['Next target: tick "Tell ED-Finder which system I\'m in" in Settings too'] if shows else [])


def test_it_is_off_to_start_with():
    for config in (FakeConfig(), FakeConfig(**{plugin.PLACE_SETTING: plugin.YES}),
                   FakeConfig(**{plugin.TARGET_SETTING: "1"})):
        assert plugin.TargetChoice(lambda config=config: config).on() is False


def test_a_target_stays_on_the_way_there_and_the_jumps_count_down(site):
    pilot = Pilot(site, jump_range="10")
    pilot.jump(HOME)
    pilot.later()
    wanted, first = pilot.target.view().system, pilot.shows()[2]
    # A made-up system half way between the two.
    there = real.records()[wanted]["coords"]
    middle = [(there[axis] + real.records()[HOME]["coords"][axis]) / 2 for axis in "xyz"]
    pilot.line(jumped(77, StarPos=middle, timestamp="2026-12-22T11:00:00Z"))
    pilot.later()
    assert pilot.target.view().system == wanted and len(pilot.asked) == 1
    jumps = [int(line.split(" ")[0]) for line in (first, pilot.shows()[2])]
    assert jumps[0] > jumps[1] >= 1


def test_on_arriving_it_moves_on_and_says_what_to_do_here_until_it_is_done(site):
    pilot = Pilot(site)
    pilot.jump(HOME)
    pilot.later()
    pilot.jump(FIRST)
    # The next is asked for from here; the old list does not flicker past.
    assert pilot.shows() == ["Here: Stratum Tectonicas on D 4 and D 6", "Next target: looking…"]
    pilot.later()
    assert pilot.asked[-1] == {**ASKED, "system": FIRST, "leave_out": [FIRST]}
    here, following, *_ = pilot.shows()
    assert here == "Here: Stratum Tectonicas on D 4 and D 6" and pilot.target.view().system not in (FIRST, None)
    # Begun is not done, nor is another kind of life; a whole sample of it is.
    day = "2026-12-22T12:00:00Z"
    pilot.line(my_journal.sampled("Stratum Tectonicas", my_journal.YU_P_D4, day, stage="Log"))
    pilot.line(my_journal.sampled("Frutexa Acus", my_journal.YU_P_D4, day))
    assert pilot.shows()[0] == here
    pilot.line(my_journal.sampled("Stratum Tectonicas", my_journal.YU_P_D4, day))
    assert pilot.shows()[0] == "Here: Stratum Tectonicas on D 6"
    pilot.line(my_journal.sampled("Stratum Tectonicas", (str(FIRST), 39), day))
    assert pilot.shows()[0] == following
    # And leaving takes the line away, done or not. The one been to does not come back.
    pilot.jump(HOME)
    pilot.later()
    assert not [line for line in pilot.shows() if line.startswith("Here")]
    assert len(pilot.asked) == 2 and FIRST in pilot.target.passed


def test_what_they_came_for_is_said_for_over_the_game_in_the_windows_words_until_it_is_sampled(site):
    pilot = Pilot(site)
    pilot.jump(HOME)
    pilot.later()
    assert pilot.target.here_words() == ""
    pilot.jump(FIRST)
    # At once on arriving, while the next one is still looked for.
    assert pilot.target.here_words() == pilot.shows()[0] == "Here: Stratum Tectonicas on D 4 and D 6"
    pilot.later()
    day = "2026-12-22T12:00:00Z"
    pilot.line(my_journal.sampled("Stratum Tectonicas", my_journal.YU_P_D4, day))
    assert pilot.target.here_words() == pilot.shows()[0] == "Here: Stratum Tectonicas on D 6"
    pilot.line(my_journal.sampled("Stratum Tectonicas", (str(FIRST), 39), day))
    assert pilot.target.here_words() == "" and not pilot.shows()[0].startswith("Here")
    # Nothing in a system that is no target, and nothing with the box empty.
    pilot = Pilot(site)
    pilot.jump(HOME)
    pilot.later()
    pilot.jump(FIRST)
    plugin.TargetChoice(lambda: pilot.config).choose(False, "30", "", rules.STRATUM)
    assert pilot.target.here_words() == ""


def test_the_next_target_in_short_is_the_windows_and_says_what_is_left_here(site):
    pilot = Pilot(site)
    assert pilot.target.in_short() is None
    pilot.jump(HOME)
    pilot.later()
    seen = pilot.target.view()
    system, name, jumps, left = pilot.target.in_short()
    assert (system, name, left) == (HOME, seen.name, False) and seen.lines[2].startswith(jumps + " · ")
    pilot.jump(FIRST)
    # The next one is being looked for.
    assert pilot.target.in_short() is None
    pilot.later()
    assert pilot.target.in_short()[1] == pilot.target.view().name and pilot.target.in_short()[3] is True
    for number in (int(my_journal.YU_P_D4[1]), 39):
        pilot.line(my_journal.sampled("Stratum Tectonicas", (str(FIRST), number), "2026-12-22T12:00:00Z"))
    assert pilot.target.in_short()[::3] == (FIRST, False)
    pilot.trip = True
    assert pilot.target.in_short() is None


def test_for_the_galaxy_map_the_next_target_is_named_with_life_left_here_and_never_the_system_they_are_in(site):
    pilot = Pilot(site)
    assert pilot.target.at_the_map() is None
    pilot.jump(HOME)
    pilot.later()
    assert pilot.target.at_the_map() == pilot.target.view().name == "NGC 3324 Sector YU-P d5-18"
    pilot.jump(FIRST)
    # The next one is being looked for.
    assert pilot.target.at_the_map() is None
    pilot.later()
    # Life is left to sample here: the map is opened to go on, and the name is the window's.
    assert pilot.target.in_short()[3] is True and pilot.target.at_the_map() == pilot.target.view().name
    # A list that for once names the system they are in: the window's line has it, the clipboard never.
    pilot.target.stops.insert(0, pilot.target.here)
    pilot.target.passed.clear()
    assert pilot.target.in_short()[1] == pilot.target.here.name and pilot.target.at_the_map() is None
    del pilot.target.stops[0]
    # On a trip the list of stops says where to go, and with a box empty nothing is known.
    pilot.trip = True
    assert pilot.target.at_the_map() is None
    pilot.trip = False
    plugin.PlaceChoice(lambda: pilot.config).choose(False)
    assert pilot.target.at_the_map() is None


def signals(number: int, event: str = "FSSBodySignals", life: int = 0, *kinds: str) -> dict:
    """What the game says of a planet's signals, in the shape of its own lines."""
    found = [{"Type": "$SAA_SignalType_Geological;", "Count": 3}]
    if life:
        found.append({"Type": "$SAA_SignalType_Biological;", "Count": life})
    line = {"timestamp": "2026-12-22T12:00:00Z", "event": event, "SystemAddress": FIRST, "BodyID": number,
            "Signals": found}
    if event == "SAASignalsFound":
        line["Genuses"] = [{"Genus": "$Codex_Ent_%s_Genus_Name;" % kind} for kind in kinds]
    return line


def test_what_the_game_says_does_not_grow_there_is_not_named_whatever_the_list_says(site):
    pilot = at_the_first(site)
    pilot.jump(FIRST)
    pilot.later()
    both = "Here: Stratum Tectonicas on D 4 and D 6"
    assert pilot.shows()[0] == both
    # Signals are there, and which kinds is not known before the surface is mapped.
    pilot.line(signals(35, life=2))
    assert pilot.shows()[0] == both
    # Signals, and none of them biological.
    pilot.line(signals(39))
    assert pilot.shows()[0] == "Here: Stratum Tectonicas on D 4"
    # Mapped: it is among what grows there; and then it is not.
    pilot.line(signals(35, "SAASignalsFound", 2, "Bacterial", "Stratum"))
    assert pilot.shows()[0] == "Here: Stratum Tectonicas on D 4"
    pilot.line(signals(35, "SAASignalsFound", 1, "Bacterial"))
    assert not [line for line in pilot.shows() if line.startswith("Here")]


def test_a_death_brings_back_what_was_sampled_and_not_sold(site):
    pilot = Pilot(site)
    pilot.jump(HOME)
    pilot.later()
    pilot.jump(FIRST)
    pilot.later()
    here = "Here: Stratum Tectonicas on D 4 and D 6"
    day = "2026-12-22T12:00:00Z"
    d4 = my_journal.sampled("Stratum Tectonicas", my_journal.YU_P_D4, day)
    d6 = my_journal.sampled("Stratum Tectonicas", (str(FIRST), 39), day)
    died = my_journal.changed(my_journal.DIED, day)
    pilot.line(d4)
    # Another commander's death, on the same PC, takes nothing of this one's.
    pilot.line(died, fid="F1000003")
    assert pilot.shows()[0] == "Here: Stratum Tectonicas on D 6"
    pilot.line(died)
    assert pilot.shows()[0] == here
    # It can be offered again: the site is not told to leave the system out.
    assert FIRST not in pilot.target.passed
    # What was sold before the death stays done.
    pilot.line(d4)
    pilot.line(my_journal.sale(["Stratum Tectonicas"], day))
    pilot.line(d6)
    pilot.line(died)
    assert pilot.shows()[0] == "Here: Stratum Tectonicas on D 6"


def test_skipping_goes_down_the_list_and_only_an_empty_one_asks_again(site):
    pilot = Pilot(site)
    pilot.jump(HOME)
    pilot.later()
    best = [one.system.id64 for one in the_pages_list()]
    for place in range(route.STOPS_MAX):
        assert pilot.target.view().system == best[place] and len(pilot.asked) == 1
        pilot.target.skip(best[place])
        pilot.target.one_round()
    assert pilot.shows() == ["Next target: looking…"]
    pilot.later()
    assert pilot.asked[-1]["leave_out"] == best[:route.STOPS_MAX]
    assert pilot.target.view().system == best[route.STOPS_MAX]


def at_the_first(site) -> Pilot:
    pilot = Pilot(site)
    pilot.jump(HOME)
    pilot.target.one_round()
    return pilot


def test_what_is_skipped_is_told_at_once_without_asking_for_more(site):
    pilot = at_the_first(site)
    pilot.target.skip(FIRST)
    # Not at the next minute, which is for asking.
    assert pilot.target.one_round() is None
    assert pilot.told == [{"system": FIRST, "planets": [35, 39], "minutes_ago": 0}] and len(pilot.asked) == 1
    assert [change.thing for change in site.told] == [str(pk) for pk in planets_of(FIRST).values()]
    assert pilot.target.view().system == SECOND
    pilot.later()
    assert len(pilot.told) == 1


# -- marked on the page while the window names it


def marked(system: int, *numbers: int) -> list[dict]:
    """As the site tells it, in the answer about the stops."""
    return [route.PluginMarked(id64=str(system), planets=numbers).model_dump()]


def test_a_target_marked_on_the_page_goes_and_nothing_is_asked_or_told_for_it(site):
    pilot = at_the_first(site)
    before = pilot.changes
    pilot.target.hear_marked(marked(FIRST, *planets_of(FIRST)))
    assert pilot.target.view().system == SECOND and pilot.changes == before + 1
    # Said again every minute, it is no news.
    pilot.target.hear_marked(marked(FIRST, *planets_of(FIRST)))
    pilot.later()
    assert pilot.changes == before + 1 and len(pilot.asked) == 1 and pilot.told == []
    # Nor is it named once it is so long ago that the site does not say it any more.
    pilot.target.hear_marked([])
    assert pilot.target.view().system == SECOND


def test_of_a_system_with_a_planet_left_only_that_one_is_named(site):
    pilot = at_the_first(site)
    assert pilot.shows()[1:] == ["Stratum Tectonicas on D 4 and D 6, 37,885 ls from the main star", "2 jumps · 153 M on average · 97% chance that it is there"]
    pilot.target.hear_marked(marked(FIRST, 35))
    # What the one alone is worth the site has not said.
    assert pilot.shows()[1:] == ["Stratum Tectonicas on D 6, 36,434 ls from the main star", "2 jumps · 97% chance that it is there"]
    pilot.target.skip(FIRST)
    pilot.target.one_round()
    assert pilot.told == [{"system": FIRST, "planets": [39], "minutes_ago": 0}]


def test_where_they_are_it_goes_from_the_line_too(site):
    pilot = at_the_first(site)
    pilot.jump(FIRST)
    pilot.later()
    assert pilot.shows()[0] == "Here: Stratum Tectonicas on D 4 and D 6"
    pilot.target.hear_marked(marked(FIRST, 35))
    assert pilot.shows()[0] == "Here: Stratum Tectonicas on D 6"
    pilot.target.hear_marked(marked(FIRST, 35, 39))
    assert pilot.shows()[0].startswith("Next target: ")


def test_with_all_of_them_marked_it_looks_again_once_and_no_sooner_than_ever(site):
    pilot = at_the_first(site)
    best = [one.system.id64 for one in the_pages_list()][:route.STOPS_MAX]
    site.marked = [pk for system in best for pk in planets_of(system).values()]
    told = [one for system in best for one in marked(system, *planets_of(system))]
    pilot.target.hear_marked(told[:-1])
    assert pilot.target.view().system == best[-1] and pilot.later(1) is None
    pilot.target.hear_marked(told)
    assert pilot.shows() == ["Next target: looking…"] and pilot.later(1) > 50 and len(pilot.asked) == 1
    pilot.later()
    assert len(pilot.asked) == 2 and pilot.asked[1]["leave_out"] == []
    assert pilot.target.view().system == [one.system.id64 for one in the_pages_list()][route.STOPS_MAX]
    pilot.target.hear_marked(told)
    assert pilot.later() is None and len(pilot.asked) == 2


@pytest.mark.parametrize("told", [None, [], {}, "x", 5, [None], [{}], [{"id64": "x", "planets": [1]}], [{"id64": str(FIRST)}],
                                  [{"id64": str(FIRST), "planets": None}], marked(FIRST, 36), marked(real.ETA_CARINAE, 35)], ids=str)
def test_an_older_site_nonsense_and_what_it_does_not_name_change_nothing(site, told):
    pilot = at_the_first(site)
    shown, before = pilot.shows(), pilot.changes
    pilot.target.hear_marked(told)
    assert pilot.shows() == shown and pilot.changes == before and pilot.later() is None


def test_what_the_site_offers_again_was_put_back_and_another_key_starts_again(site):
    pilot = at_the_first(site)
    pilot.target.hear_marked(marked(FIRST, 35, 39))
    pilot.jump(SECOND)
    pilot.jump(HOME)
    pilot.later()
    assert len(pilot.asked) == 2 and pilot.target.view().system == FIRST
    assert pilot.shows()[1] == "Stratum Tectonicas on D 4 and D 6, 37,885 ls from the main star"
    pilot.target.hear_marked(marked(FIRST, 35))
    pilot.target.settings_changed()
    assert pilot.target.marked == set()


def test_it_comes_with_the_answer_about_the_stops(site, monkeypatch):
    pilot = at_the_first(site)
    answer = json.loads(my_route.RouteMoved(moved=False, targets_marked=marked(FIRST, 35, 39)).model_dump_json())
    asked = []
    monkeypatch.setattr(plugin.wiring, "_target", pilot.target)
    monkeypatch.setattr(plugin.wiring, "_route_session", types.SimpleNamespace(post=lambda url, **sent: asked.append(sent["json"]) or (
        types.SimpleNamespace(status_code=200, json=lambda: answer))))
    assert plugin._ask_route("https://ed-finder.test/api/v1/plugin/route", {"fid": MY_FID}, KEY) == (200, answer)
    assert pilot.target.view().system == SECOND and asked == [{"fid": MY_FID}]


@pytest.mark.parametrize("reply, wait", [(OSError("away"), 60), (500, 60), ((503, 120), 120), ((503, 90_000), 3600)],
                         ids=str)
def test_what_could_not_be_told_waits_and_the_window_goes_on(site, reply, wait):
    pilot = at_the_first(site)
    pilot.replies = [reply]
    pilot.target.skip(FIRST)
    assert pilot.target.one_round() == wait and pilot.target.view().system == SECOND
    # One more meanwhile: it goes with the first, and not before.
    pilot.target.skip(SECOND)
    assert pilot.later(wait - 1) == 1 and len(pilot.told) == 1
    assert pilot.later(1) is None
    assert [(one["system"], one["minutes_ago"]) for one in pilot.told[1:]] == [
        (FIRST, wait // 60), (SECOND, wait // 60)]


@pytest.mark.parametrize("reply", [401, 404, 405, 422])
def test_a_site_that_will_not_take_it_is_not_told_again(site, reply):
    pilot = at_the_first(site)
    pilot.replies = [reply]
    pilot.target.skip(FIRST)
    pilot.target.skip(SECOND)
    pilot.target.one_round()
    pilot.later()
    assert len(pilot.told) == 1 and pilot.target.skips == []
    # Skipped here all the same, and nothing is said of it.
    assert pilot.target.view().system not in (FIRST, SECOND, None)


def test_nothing_skipped_is_told_with_a_box_unticked_or_to_another_address(site):
    pilot = at_the_first(site)
    pilot.replies = [500]
    pilot.target.skip(FIRST)
    pilot.target.one_round()
    plugin.TargetChoice(lambda: pilot.config).choose(False, "30", "")
    pilot.later(3600)
    assert len(pilot.told) == 1
    # The key or the address may be another's now.
    plugin.TargetChoice(lambda: pilot.config).choose(True, "30", "")
    pilot.target.settings_changed()
    pilot.later(3600)
    assert len(pilot.told) == 1


def test_only_the_newest_of_very_many_wait(site):
    pilot = at_the_first(site)
    for _ in range(plugin.SKIPS_MAX + 5):
        pilot.target.skip(FIRST)
    assert len(pilot.target.skips) == plugin.SKIPS_MAX
    # One that it does not name, or without a number, has nothing to tell.
    pilot.target.skips = []
    pilot.target.skip(HOME)
    pilot.target.stops[1].planets[0]["number"] = None
    pilot.target.skip(SECOND)
    assert [one[1] for one in pilot.target.skips] == [
        numbers for numbers in [list(planets_of(SECOND))[1:]] if numbers]


def test_with_too_much_to_look_at_it_says_how_far_the_site_came(site):
    pilot = Pilot(site, distance="100")
    pilot.answers.append((200, {"known": True, "here": None, "stops": [], "searched_ly": 37.2}))
    pilot.jump(HOME)
    pilot.later()
    assert pilot.shows() == ["Next target: none known within 37 ly. It looks again after your next jump"]


def test_the_pay_says_what_the_chance_has_in_it_already(site):
    """The page's words (payFigures in exobiology.ts)."""
    def stop(**changes) -> str:
        planet = {"name": "A 2", "number": 1, "species": ["Stratum Tectonicas"], "genera": ["Stratum"],
                  "chance": 0.41, "seen": False}
        answer = {"id64": "1", "name": "Sol", "x_ly": 0, "y_ly": 0, "z_ly": 0, "pay_cr": 36_802_557,
                  "pay_if_there_cr": 89_762_334, "planets": [planet] * changes.pop("planets", 1), **changes}
        return plugin.Stop({key: value for key, value in answer.items() if value is not None}).worth()
    assert stop() == "37 M on average, 90 M if it is there"
    assert stop(planets=3) == "37 M on average, 90 M if all of it is there"
    assert stop(pay_cr=87_069_464) == "87 M on average"
    # An ED-Finder from before this.
    assert stop(pay_if_there_cr=None) == "worth about 37 M"


def test_a_place_with_nothing_is_asked_about_once(site):
    pilot = Pilot(site, distance="1")
    pilot.jump(HOME)
    for _ in range(5):
        pilot.later()
    assert len(pilot.asked) == 1
    assert pilot.shows() == ["Next target: none known within 1 ly. It looks again after your next jump"]
    pilot.jump(5)
    pilot.later()
    assert len(pilot.asked) == 2 and "does not have this system" in pilot.shows()[0]


def test_one_too_far_away_now_is_given_up(site):
    pilot = Pilot(site)
    pilot.jump(HOME)
    pilot.later()
    pilot.jump(5)
    assert pilot.shows() == ["Next target: looking…"]
    pilot.later()
    assert len(pilot.asked) == 2


def test_however_fast_they_jump_it_asks_at_most_once_a_minute(site):
    pilot = Pilot(site, distance="1")
    for second in range(300):
        pilot.jump(1000 + second)
        pilot.later(1.0)
    assert 5 <= len(pilot.asked) <= 6
    # And of the newest system each time.
    assert pilot.asked[-1]["system"] >= 1000 + 240


@pytest.mark.parametrize("answer, wait, said", [
    (OSError("no way"), 60, "no answer from ED-Finder"), (503, 60, "no answer from ED-Finder"),
    ((503, 90), 90, "no answer from ED-Finder"), (429, 60, "no answer from ED-Finder"),
    (200, 60, "no answer from ED-Finder"), ((200, {"stops": "?"}), 60, "no answer from ED-Finder"),
    ((200, {"known": True, "here": None, "stops": [{"id64": "5"}]}), 60, "no answer from ED-Finder"),
    (404, 3600, "this ED-Finder is too old to say")], ids=str)
def test_a_site_that_is_slow_old_or_away_is_left_alone_for_a_while(site, answer, wait, said):
    pilot = Pilot(site)
    pilot.answers = [answer]
    pilot.jump(HOME)
    assert pilot.target.one_round() == wait
    assert pilot.shows() == ["Next target: %s" % said]
    pilot.later(wait - 1)
    assert len(pilot.asked) == 1
    pilot.later(2)
    assert len(pilot.asked) == 2 and pilot.target.view().system == FIRST


# -- what is looked for


def sampled(system: int, number: int, code: str) -> dict:
    """The real line, with the game's name of another species."""
    return {**my_journal.sampled("Stratum Tectonicas", (str(system), number), "2026-12-22T12:00:00Z"),
            "Species": "$Codex_Ent_%s_Name;" % code}


def test_a_planet_of_many_kinds_takes_one_line_and_loses_each_as_it_is_sampled(site):
    pilot = Pilot(site, look_for=rules.HIGH_VALUE)
    pilot.jump(HOME)
    pilot.later()
    assert pilot.asked == [{**ASKED, "leave_out": [], "look_for": "high-value"}]
    assert pilot.shows() == [
        "Next target: Bleia Eork VJ-P b39-1", "Tussock Virgam, Clypeus Margaritus and 3 more kinds on B 3",
        "2 jumps · 210 M on average, 308 M if all of it is there · 98% chance of Tussock Virgam"]
    pilot.jump(MANY)
    pilot.later()
    number = next(iter(planets_of(MANY, rules.HIGH_VALUE)))
    for code, left in (("Tussocks_14", "Clypeus Margaritus, Cactoida Vermis and 2 more kinds on B 3"),
                       # One of a kind is all of that kind, whichever species it was.
                       ("Clypeus_03", "Cactoida Vermis, Stratum Tectonicas and Osseus Discus on B 3"),
                       ("Osseus_02", "Cactoida Vermis and Stratum Tectonicas on B 3"),
                       ("Cactoid_05", "Stratum Tectonicas on B 3")):
        pilot.line(sampled(MANY, number, code))
        assert pilot.shows()[0] == "Here: " + left
    pilot.line(sampled(MANY, number, "Stratum_07"))
    assert pilot.shows()[0].startswith("Next target: ")


def test_what_the_games_map_does_not_list_is_not_named(site):
    pilot = Pilot(site, look_for=rules.HIGH_VALUE)
    pilot.jump(MANY)
    pilot.later()
    number = next(iter(planets_of(MANY, rules.HIGH_VALUE)))
    pilot.line({**signals(number, "SAASignalsFound", 3, "Bacterial", "Osseus", "Stratum"), "SystemAddress": MANY})
    assert pilot.shows()[0] == "Here: Stratum Tectonicas and Osseus Discus on B 3"


def in_their_codex(*found: tuple) -> codex_marks.Marks:
    """A member with these: a species and a colour of it, in the region of all the systems here."""
    have: dict = {}
    for species, colour in found:
        have.setdefault((species, 35), {}).setdefault("F1", set()).add(colour)
    return codex_marks.Marks(["F1"], have)


def test_the_next_target_says_what_would_be_new_in_their_codex_until_they_scan_it(site):
    pilot = Pilot(site)
    site.codex = in_their_codex()
    pilot.jump(HOME)
    pilot.later()
    assert pilot.shows()[-1].endswith("97% chance that it is there · codex: new species")
    pilot.jump(FIRST)
    pilot.later()
    system, new = pilot.target.new_here()
    assert (system, new) == (FIRST, {35: "codex: new species", 39: "codex: new species"})
    # One scan of the plant puts it in the codex, and the lines say so at once.
    changes = pilot.changes
    pilot.line(my_journal.sampled("Stratum Tectonicas", my_journal.YU_P_D4, "2026-12-22T12:00:00Z", stage="Log"))
    assert pilot.target.new_here() == (FIRST, {}) and pilot.changes == changes + 1
    assert "codex" not in " ".join(pilot.shows())
    # The next answer goes by the site again.
    pilot.jump(HOME)
    pilot.target.arrived = True
    pilot.later()
    assert "codex: new species" in " ".join(pilot.shows())


def test_a_new_colour_and_nothing_new(site):
    for found, words in (((("stratum_07", "ae"),), " · codex: new colour"), ((("stratum_07", None),), "")):
        site.codex = in_their_codex(*found)
        pilot = Pilot(site)
        pilot.jump(HOME)
        pilot.later()
        assert pilot.shows()[-1].endswith("97% chance that it is there" + words)


@pytest.mark.parametrize("said", [{}, {"new": None}, {"new": "nonsense"}, {"new": 5, "colour": 7}])
def test_a_site_that_says_nothing_of_the_codex_or_nonsense_changes_nothing(said):
    kind = {"genus": "Stratum", "name": "Stratum Tectonicas", **said}
    assert plugin.kinds_of({"kinds": [kind]}) == [{"genus": "Stratum", "name": "Stratum Tectonicas", "new": None}]
    assert plugin.new_words([{"kinds": plugin.kinds_of({"kinds": [kind]})}]) == ""


def a_stop(*planets: tuple, **changes) -> "plugin.Stop":
    """Each planet: its name, its chance, whether it was seen, and the names of its kinds."""
    return plugin.Stop({"id64": "1", "name": "Sol", "x_ly": 0, "y_ly": 0, "z_ly": 0, "pay_cr": 40_000_000,
                        "pay_if_there_cr": 90_000_000, "planets": [{
                            "name": name, "number": 1, "species": [], "genera": [], "chance": chance, "seen": seen,
                            "kinds": [{"genus": kind.split()[-1], "name": kind} for kind in kinds]}
                            for name, chance, seen, *kinds in planets], **changes})


def test_the_one_pair_of_figures_never_stands_without_its_chance():
    """What the site gives is the list's price of all the life there, with no chance in it."""
    paid = {"all_life_least_cr": 57_032_400, "all_life_most_cr": 57_032_400}
    stratum = ("A 1", 0.69, False, "Stratum Tectonicas")
    assert a_stop(stratum, **paid).pays() == ["69% chance of 57 M, or 285 M with the bonus"]
    assert a_stop(stratum, ("A 2", 0.2, False, "a Recepta"), **{**paid, "all_life_least_cr": 30_000_000}).pays() == [
        "69% chance of Stratum Tectonicas. If all of it is there: 30 to 57 M, or 150 to 285 M with the bonus"]
    seen = ("A 3", 1, True, "Recepta Umbrux")
    assert a_stop(seen, **paid).pays() == ["57 M, or 285 M with the bonus", "it was seen there"]
    assert a_stop(seen, stratum, **paid).pays() == [
        "Recepta Umbrux was seen there. If all of it is there: 57 M, or 285 M with the bonus"]
    # An ED-Finder from before this, or one that says what cannot be: the line as it was.
    for odd in ({}, {"all_life_least_cr": 5}, {**paid, "all_life_least_cr": 60_000_000}, {**paid, "all_life_most_cr": "x"},
                {**paid, "all_life_least_cr": 0}, {**paid, "all_life_least_cr": None}):
        assert a_stop(stratum, **odd).pays() == ["40 M on average, 90 M if it is there", "69% chance that it is there"], odd


def test_the_window_says_the_pair_with_its_chance_and_after_a_find_the_chance_alone(site):
    pilot = Pilot(site)
    pilot.all_life = {"all_life_least_cr": 41_000_000, "all_life_most_cr": 42_500_000}
    pilot.jump(HOME)
    pilot.later()
    assert pilot.shows()[1:] == ["Stratum Tectonicas on D 4 and D 6, 37,885 ls from the main star",
                                 "2 jumps · 97% chance that it is there. If all of it is there: 43 M, or 213 M with the bonus"]


def test_planets_with_other_life_are_told_apart_and_the_chance_says_of_what():
    stop = a_stop(("A 1", 0.6, False, "a Recepta", "Cactoida Vermis"), ("A 2", 0.7, False, "Stratum Tectonicas"),
                  ("A 3", 0.2, False, "a Recepta", "Cactoida Vermis"))
    assert stop.life(stop.planets) == "a Recepta and Cactoida Vermis on A 1 and A 3; Stratum Tectonicas on A 2"
    assert stop.chance(stop.planets) == "70% chance of Stratum Tectonicas"
    assert stop.worth() == "40 M on average, 90 M if all of it is there"
    # Three are named: "1 more" is no shorter than its name.
    assert plugin.few_words(["a", "b", "c"]) == "a, b and c" and plugin.few_words(list("abcd")) == "a, b and 2 more kinds"
    seen = a_stop(("A 1", 1, True, "Recepta Umbrux", "Cactoida Vermis"), ("A 2", 1, False, "Stratum Tectonicas"))
    assert seen.chance(seen.planets) == "Recepta Umbrux was seen there"
    one = a_stop(("A 1", 1, True, "Recepta Umbrux"))
    assert one.chance(one.planets) == "it was seen there"
    # Without anything to look for it is no target, and that is no answer.
    with pytest.raises(ValueError, match="nothing"):
        a_stop(("A 1", 0.6, False))


class SiteBefore:
    """An ED-Finder from before 0.16.0: it refuses the word, and its answer has no kinds."""

    def __init__(self, site):
        self.site, self.old = site, True

    def __call__(self, body, **more):
        if not self.old:
            return self.site(body, **more)
        if "look_for" in body:
            return types.SimpleNamespace(status_code=422)
        told = self.site(body, **more).json()
        for stop in [*told["stops"], *([told["here"]] if told["here"] else [])]:
            for planet in stop["planets"]:
                del planet["kinds"]
        return types.SimpleNamespace(status_code=200, json=lambda: told)


def test_an_older_site_is_asked_again_at_once_without_the_word_and_an_hour_later_with_it(site):
    before = SiteBefore(site)
    pilot = Pilot(before, look_for=rules.HIGH_VALUE)
    pilot.jump(HOME)
    assert pilot.target.one_round() == 60
    assert ["look_for" in one for one in pilot.asked] == [True, False]
    # What it knows is shown as ever.
    assert pilot.shows() == [
        "Next target: NGC 3324 Sector YU-P d5-18",
        "Stratum Tectonicas on D 4 and D 6, 37,885 ls from the main star", "2 jumps · 153 M on average · 97% chance that it is there"]
    pilot.jump(FIRST)
    pilot.later()
    assert ["look_for" in one for one in pilot.asked] == [True, False, False]
    assert pilot.shows()[0] == "Here: Stratum Tectonicas on D 4 and D 6"
    # Since brought up to date.
    before.old = False
    pilot.jump(pilot.target.view().system)
    pilot.later(3600)
    assert pilot.asked[-1]["look_for"] == "high-value" and len(pilot.asked) == 4


def test_a_site_that_refuses_the_question_without_the_word_too_cannot_say(site):
    pilot = Pilot(site)
    pilot.answers = [422, 422]
    pilot.jump(HOME)
    assert pilot.target.one_round() == 3600 and len(pilot.asked) == 2
    assert pilot.shows() == ["Next target: this ED-Finder is too old to say"]
    pilot.later(3599)
    assert len(pilot.asked) == 2
    pilot.later(2)
    assert len(pilot.asked) == 3 and pilot.target.view().system == FIRST


def test_another_choice_asks_again_and_what_is_kept_wrongly_is_the_first(site):
    pilot = Pilot(site)
    pilot.jump(HOME)
    pilot.later()
    choice = plugin.TargetChoice(lambda: pilot.config)
    choice.choose(True, "30", "", rules.HIGH_VALUE)
    pilot.target.settings_changed()
    assert pilot.shows() == ["Next target: looking…"]
    pilot.later()
    assert [one["look_for"] for one in pilot.asked] == [rules.STRATUM, rules.HIGH_VALUE] and pilot.target.view().system == MANY
    for kept in ("", "bacterium", None):
        pilot.config.set(plugin.LOOK_SETTING, kept)
        assert choice.look_for() == rules.HIGH_VALUE


def test_failing_again_and_again_waits_longer(site):
    pilot = Pilot(site)
    pilot.answers = [OSError("no way")] * 4
    pilot.jump(HOME)
    waits = [pilot.target.one_round()]
    for _ in range(3):
        waits.append(pilot.later(waits[-1]))
    assert waits == [60, 120, 300, 300]


def test_where_the_next_answer_does_not_come_the_rest_of_the_list_is_shown(site):
    pilot = Pilot(site, distance="100")
    pilot.jump(HOME)
    pilot.later()
    first, second = (one.system for one in pilot.target.stops[:2])
    pilot.jump(first)
    pilot.answers = [OSError("no way")]
    assert pilot.target.view().system is None
    pilot.later()
    assert pilot.target.view().system == second and pilot.shows()[0].startswith("Here: ")


def test_a_refused_key_or_none_is_not_tried_again_until_the_settings_change(site):
    for key, said in (("edfp_wrong", "ED-Finder did not accept your key"),
                      ("", "put your key in Settings first")):
        pilot = Pilot(site)
        pilot.key = key
        pilot.jump(HOME)
        for _ in range(3):
            pilot.later(4000)
        assert len(pilot.asked) == (1 if key else 0) and pilot.shows() == ["Next target: %s" % said]
        pilot.key = KEY
        pilot.target.settings_changed()
        pilot.later()
        assert pilot.target.view().system == FIRST


def test_a_changed_address_is_not_kept_waiting_for_the_old_one(site):
    pilot = Pilot(site)
    pilot.answers = [404]
    pilot.jump(HOME)
    pilot.target.one_round()
    pilot.target.settings_changed()
    pilot.later()
    assert pilot.target.view().system == FIRST


def test_unticking_while_it_shows_takes_it_away(site):
    pilot = Pilot(site)
    pilot.jump(HOME)
    pilot.later()
    plugin.TargetChoice(lambda: pilot.config).choose(False, "", "")
    pilot.target.settings_changed()
    pilot.jump(FIRST)
    pilot.later()
    assert pilot.shows() == [] and len(pilot.asked) == 1 and pilot.target.stops == []


def test_the_ships_own_range_unless_the_member_gave_one(site):
    pilot = Pilot(site, jump_range="")
    pilot.jump(HOME)
    pilot.later()
    assert pilot.asked[-1]["jump_range_ly"] == plugin.JUMP_RANGE_USUAL
    miner = loadouts()[1]
    pilot.line(miner)
    pilot.jump(5)
    pilot.later()
    # Not the 45.94 that the game calls the most, which is for an empty hold and next to no fuel.
    assert pilot.asked[-1]["jump_range_ly"] == 43.49
    for typed, used in (("52,5", 52.5), (" 61.25 ", 61.25), ("4", 43.49), ("501", 43.49), ("far", 43.49), ("nan", 43.49)):
        plugin.TargetChoice(lambda: pilot.config).choose(True, typed, "", rules.STRATUM)
        pilot.target.settings_changed()
        pilot.later()
        assert pilot.asked[-1]["jump_range_ly"] == used, typed


def test_a_ship_jumps_less_far_with_its_tank_full_and_goods_in_its_hold():
    """The weights and the range are a real ship's; the booster is put on it."""
    target = plugin.having("ship_of")[0]
    miner = loadouts()[1]
    ship = target.ship_of(miner)
    # What it weighs, against that with 32 t of fuel, and with 257 t of goods.
    assert ship.reach(0) == pytest.approx(45.943 * 567.4 / 599.4, abs=0.001)
    assert ship.reach(257) == pytest.approx(45.943 * 567.4 / 856.4, abs=0.001)
    # Of the booster's light years the weight takes nothing.
    boosted = {**miner, "Modules": [*miner["Modules"], {"Slot": "Slot04_Size5", "Item": "int_guardianfsdbooster_size5", "On": True}]}
    assert target.ship_of(boosted).reach(257) == pytest.approx(35.443 * 567.4 / 856.4 + 10.5, abs=0.001)
    off = {**miner, "Modules": [{"Item": "int_guardianfsdbooster_size5", "On": False}, "x", {}]}
    assert target.ship_of(off) == ship
    # A line that does not say what it weighs, and one that says nothing.
    assert target.ship_of({"MaxJumpRange": 30.5}).reach(500) == 30.5
    for odd in ({}, {"MaxJumpRange": 0}, {"MaxJumpRange": "x", "UnladenMass": 5}):
        assert target.ship_of(odd) is None
    assert target.ship_of({"MaxJumpRange": 30.5, "UnladenMass": 0, "FuelCapacity": 5, "Modules": 5}).reach(5) == 30.5


@pytest.mark.parametrize("far, words", [
    (0.5, "1 jump"), (40.0, "1 jump"), (40.1, "2 jumps"), (73.6, "2 jumps"), (73.7, "2 or 3 jumps"), (80.0, "2 or 3 jumps"),
    (80.1, "3 jumps"), (150.0, "4 or 5 jumps"), (480.0, "about 14 jumps")])
def test_the_jumps_are_said_as_surely_as_they_are_known(far, words):
    """One jump is one. Of several each goes a little less far than the ship could: the next star is
    hardly ever just where one would want it."""
    assert plugin.having("ship_of")[0].jumps_for(far, 40.0) == words


def test_what_is_in_the_hold_counts_and_what_the_buggy_carries_does_not(site):
    pilot = Pilot(site, jump_range="")
    pilot.line(loadouts()[1])

    def asks(*lines) -> float:
        for line in lines:
            pilot.line(line)
        return round(pilot.target._reach(MY_FID), 2)
    hold = {"timestamp": "2026-12-22T10:00:00Z", "event": "Cargo", "Vessel": "Ship", "Count": 257}
    assert asks() == 43.49 and asks({**hold, "Vessel": "SRV"}, {**hold, "Count": "x"}) == 43.49
    pilot.jump(HOME)
    assert asks(hold) == 30.44 and asks({**hold, "Vessel": "SRV", "Count": 1}) == 30.44
    assert asks({**hold, "Count": 0}) == 43.49


def test_a_number_that_cannot_be_used_is_not_kept(site):
    config = FakeConfig()
    choice = plugin.TargetChoice(lambda: config)
    choice.choose(True, "65", "101")
    assert (choice.typed(plugin.RANGE_SETTING), choice.typed(plugin.DISTANCE_SETTING)) == ("65", "")
    assert choice.distance() == 50
    choice.choose(True, "", "25")
    assert choice.jump_range() is None and choice.distance() == 25


def test_the_commander_edmc_follows_is_the_one_shown(site):
    pilot = Pilot(site)
    pilot.jump(HOME)
    pilot.jump(SECOND, fid=OTHER_FID)
    pilot.later()
    assert pilot.asked[-1]["system"] == HOME
    pilot.target.follow(OTHER_FID)
    pilot.later()
    assert pilot.shows()[0].startswith("Here: ") and pilot.asked[-1]["system"] == SECOND
    # An answer that comes when the other game is in front is not shown for it.
    pilot = Pilot(site)
    pilot.jump(HOME)
    pilot.jump(5, fid=OTHER_FID)
    given = pilot.post
    pilot.target.post = lambda *args: (pilot.target.follow(OTHER_FID), given(*args))[1]
    pilot.later()
    assert pilot.target.stops == [] and pilot.shows() == ["Next target: looking…"]


def test_an_answer_that_comes_after_they_have_jumped_on(site):
    pilot = Pilot(site)
    pilot.jump(HOME)
    given = pilot.post
    pilot.target.post = lambda *args: (given(*args), pilot.jump(FIRST))[0]
    pilot.later()
    # They have reached the first of them already.
    assert pilot.shows() == ["Here: Stratum Tectonicas on D 4 and D 6", "Next target: looking…"]


def test_the_journals_are_read_for_it_and_a_slow_site_holds_up_nothing(site, tmp_path):
    """As EDMC runs it: the journal's thread tells it of each line, and its own
    thread asks. While the site is thinking, Haul's events go and the window
    is answered."""
    config, posted = FakeConfig(), []
    plugin.PlaceChoice(lambda: config).choose(True)
    plugin.TargetChoice(lambda: config).choose(True, "30", "", rules.STRATUM)
    thinking, answer_now = threading.Event(), threading.Event()

    def ask(url, body, key):
        thinking.set()
        assert answer_now.wait(10)
        return 200, site(body).json()

    out = plugin.Sender(lambda url, body, key: posted.append(url) or 200, lambda: (KEY, "https://ed-finder.test"),
                        lambda text: None, plugin.PlaceChoice(lambda: config))
    shown = threading.Event()
    out.target = plugin.NextTarget(ask, out.settings, lambda: out.target.view().system and shown.set(),
                                   out.choice, plugin.TargetChoice(lambda: config))
    plugin.SETTLE_SECONDS, before = 0.05, plugin.SETTLE_SECONDS
    try:
        out.target.start()
        start = real.records()[HOME]
        write(tmp_path / "Journal.2026-12-22T100000.01.log", commander(MY_FID), jumped(5), jumped(
            HOME, name=start["name"], StarPos=[start["coords"][axis] for axis in "xyz"],
            timestamp="2026-12-22T10:05:00Z"), samples()[0], depot())
        plugin.Follower(lambda: tmp_path, out).look()
        assert thinking.wait(10)
        out.one_round()
        assert posted[0].endswith(plugin.ADDRESS)
        assert out.target.view().lines == ["Next target: looking…"]
        answer_now.set()
        assert shown.wait(10) and out.target.view().system == FIRST
        # The newest system, not each on the way: one question.
        assert [one[0] for one in site.read] == [HOME]
    finally:
        plugin.SETTLE_SECONDS = before
        answer_now.set()
        out.target.stop()
    out.target.thread.join(5)
    assert not out.target.thread.is_alive()


class Part:
    """Stands in for one of the window's parts."""

    def __init__(self):
        self.text, self.shown, self.clipboard = {}, None, None

    def __setitem__(self, name, value):
        self.text[name] = value

    def grid(self):
        self.shown = True

    def grid_remove(self):
        self.shown = False

    def clipboard_clear(self):
        self.clipboard = ""

    def clipboard_append(self, text):
        self.clipboard += text


def test_on_a_trip_no_other_system_is_named_and_none_is_asked_for(site):
    pilot = Pilot(site)
    pilot.jump(HOME)
    pilot.later()
    assert pilot.target.view().system == FIRST
    pilot.trip = True
    assert pilot.shows() == [] and pilot.target.view().system is None
    # The planets of where they are stay, until they are sampled: that is no other system.
    pilot.jump(FIRST)
    pilot.later()
    assert pilot.shows() == ["Here: Stratum Tectonicas on D 4 and D 6"] and len(pilot.asked) == 1
    pilot.jump(HOME)
    pilot.later()
    assert pilot.shows() == [] and len(pilot.asked) == 1
    # The last stop is done, or the trip was taken off: from where they are now.
    pilot.trip = False
    pilot.later()
    assert pilot.asked[-1]["system"] == HOME and pilot.target.view().system not in (FIRST, None)
    # Nor is anybody on a trip told to tick a box for what is not shown.
    unticked = Pilot(site, tells=False)
    unticked.trip = True
    assert unticked.shows() == []


def test_the_window_copies_the_name_and_skips_the_one_it_shows(site, monkeypatch):
    pilot = Pilot(site)
    monkeypatch.setattr(plugin, "_target", pilot.target)
    parts = {name: Part() for name in ("frame", "target", "target_text", "target_buttons", "target_copy")}
    for name, part in {**parts, "target_system": None, "target_name": None}.items():
        monkeypatch.setitem(plugin._ui, name, part)
    pilot.jump(HOME)
    plugin._show_target()
    assert parts["target"].shown and not parts["target_buttons"].shown
    plugin._copy_target()
    assert parts["frame"].clipboard is None
    pilot.later()
    plugin._show_target()
    assert parts["target_buttons"].shown
    plugin._copy_target()
    assert parts["frame"].clipboard == real.records()[FIRST]["name"]
    assert parts["target_copy"].text["text"] == "Copied %s" % real.records()[FIRST]["name"]
    # Shown again the same, it still says so; the next one can be copied afresh.
    plugin._show_target()
    assert parts["target_copy"].text["text"] == "Copied %s" % real.records()[FIRST]["name"]
    plugin._skip_target()
    plugin._show_target()
    assert parts["target_copy"].text["text"] == "Copy %s" % real.records()[SECOND]["name"] and plugin._ui["target_system"] == SECOND
    plugin.TargetChoice(lambda: pilot.config).choose(False, "", "")
    plugin._show_target()
    assert not parts["target"].shown


def test_only_ok_keeps_the_choice(monkeypatch):
    config = FakeConfig()
    monkeypatch.setattr(plugin, "_config", lambda: config)
    monkeypatch.setattr(plugin, "_sender", None)
    monkeypatch.setattr(plugin, "_target", None)
    for name, value in (("key_var", KEY), ("site_var", ""), ("target_var", 1), ("range_var", "52"), ("distance_var", ""),
                        ("look_var", "Stratum Tectonicas")):
        monkeypatch.setitem(plugin._ui, name, Box(value))
    plugin._save_settings()
    assert plugin._target_choice().on() is False
    plugin.prefs_changed("Test Pilot", False)
    assert plugin._target_choice().on() is True and plugin._target_choice().jump_range() == 52
    assert plugin._target_choice().look_for() == rules.STRATUM


def test_the_settings_and_the_guide_say_what_it_does_and_what_is_sent():
    guide = " ".join((plugin.Path(plugin.__file__).parent / "README.md").read_text(encoding="utf-8").split())
    assert plugin.SHOW_TARGET in guide.replace("**", "") and plugin.SHOW_TARGET in " ".join(plugin.__doc__.split())
    page = (plugin.Path(__file__).resolve().parents[1] / "apps/web/src/lib/components/plugin-sent.ts").read_text(encoding="utf-8")
    assert "what you look for" in plugin.SHOW_TARGET_MEANS and "how far to look, what you look for" in page
    assert "which of the two you look for" in guide and "which life to look for" in " ".join(plugin.__doc__.split())
    assert all("**%s**" % name in guide for name in plugin.LOOK_FOR.values())
    for said in ("best system near you", "our jump range", "you skipped or have been to",
                 "at most once a minute", "keeps none of it", "hat system and its planets", "Exobiology page too",
                 "for all your commanders"):
        words = plugin.SHOW_TARGET_MEANS + " the systems you skipped or have been to"
        assert said in words and said.lower() in guide.lower(), said


# -- with a database -----------------------------------------------------------------------


@pytest.mark.db
def test_from_the_database_it_is_the_pages_own_list_for_that_member(tmp_path, monkeypatch):
    """The whole address against real PostgreSQL 18, with every migration
    applied and the real systems stored by the nightly update's own code."""
    import psycopg
    from psycopg.conninfo import make_conninfo

    from tests.test_galaxy_update import Galaxy, migrated_galaxy, run
    from tests.test_journal_upload import the_apis_own_pool

    # The real ones, in place of this file's stand-ins.
    monkeypatch.undo()
    hold_the_order(monkeypatch)
    with migrated_galaxy(tmp_path) as (database, schema, records):
        conninfo = make_conninfo(os.environ["RATINGS_V4_VALIDATION_DATABASE_URL"], dbname=database)
        with psycopg.connect(conninfo, autocommit=True) as connection:
            run(Galaxy(connection, schema, records, conninfo), tmp_path, [*real.records().values()],
                made_at=real.RECORDED)
            for account in (MEMBER, SOMEBODY):
                connection.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))

            async def scenario():
                pool = await the_apis_own_pool(connection)
                app = FastAPI()
                app.state.limiter = limiter
                app.include_router(route.router)
                app.include_router(my_route.router)
                app.dependency_overrides[get_pool] = lambda: pool
                try:
                    async with pool.acquire() as conn, conn.transaction():
                        _, their_key = await keys.make_key(conn, SOMEBODY, "their PC")
                        _, key = await keys.make_key(conn, MEMBER, "gaming PC")
                        await member_marks.change(conn, MEMBER, [
                            member_marks.Change("planet", str(one.planet.body_pk), "skip")
                            for one in the_pages_list()[1].targets])
                    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                                 base_url="http://plugin.test") as client:
                        return [await client.post(ADDRESS, json={**ASKED, **more}, headers={
                            "Authorization": "Bearer %s" % secret})
                            for secret, more in ((key, {}), (key, {"system": FIRST, "leave_out": [FIRST]}),
                                                 (key, {"system": 1}), ("edfp_" + "x" * 43, {}))] + [
                                await skipped(client, conn_pool=pool, key=key),
                                await told_with_the_stops(client, pool, key, their_key)]
                finally:
                    await pool.close()

            async def skipped(client, conn_pool, key):
                """Skip in the window, for the best one; one of its planets is Done on the page."""
                done, other = planets_of(FIRST).values()
                async with conn_pool.acquire() as conn, conn.transaction():
                    await member_marks.change(conn, MEMBER, [member_marks.Change("planet", str(done), "done")])
                signed = {"Authorization": "Bearer %s" % key}
                kept = [(await client.post(SKIP, json={"system": FIRST, "planets": numbers}, headers=signed)).json()
                        for numbers in ([*planets_of(FIRST)], [9999])]
                async with conn_pool.acquire() as conn:
                    marks = (await member_marks.load(conn, MEMBER, ["planet"]))["planet"]
                after = await client.post(ADDRESS, json=ASKED, headers=signed)
                return kept, marks[str(done)], marks[str(other)], [one["id64"] for one in after.json()["stops"]]

            async def told_with_the_stops(client, pool, key, their_key):
                """What was marked of late, of any device, but not long ago, nor what is no planet."""
                third, fourth = (one.system.id64 for one in the_pages_list()[2:4])
                async with pool.acquire() as conn, conn.transaction():
                    await member_marks.change(conn, MEMBER, [
                        *(member_marks.Change("planet", str(pk), "done", 60 * 24 * 8) for pk in planets_of(third).values()),
                        member_marks.Change("build", str(next(iter(planets_of(fourth).values()))), "off")])
                told = []
                for one in (key, their_key):
                    answer = await client.post("/api/v1/plugin/route", json={}, headers={"Authorization": "Bearer %s" % one})
                    assert answer.status_code == 200, answer.text
                    told.append(answer.json()["targets_marked"])
                async with pool.acquire() as conn:
                    monkeypatch.setattr(route, "MARKED_MAX", 1)
                    return *told, await route.marked_lately(conn, MEMBER)

            near, there, unknown, stranger, skips, marks = asyncio.run(scenario())
    assert near.status_code == 200, near.text
    assert [one["id64"] for one in near.json()["stops"]] == [
        str(one.system.id64) for one in the_pages_list() if one.system.id64 != SECOND][:route.STOPS_MAX]
    coords = real.records()[FIRST]["coords"]
    first = near.json()["stops"][0]
    assert (first["x_ly"], first["y_ly"], first["z_ly"]) == tuple(coords[axis] for axis in "xyz")
    assert there.json()["here"]["id64"] == str(FIRST)
    kept, done, other, after = skips
    assert kept == [{"kept": True}, {"kept": False}] and (done, other) == ("done", "skip")
    assert str(FIRST) not in after and len(after) == route.STOPS_MAX
    assert unknown.json() == {"known": False, "here": None, "stops": [], "searched_ly": None} and stranger.status_code == 401
    mine, theirs, last = marks
    assert mine == [{"id64": str(system), "planets": sorted(planets_of(system))} for system in sorted((FIRST, SECOND))]
    assert theirs == [] and sum(len(one.planets) for one in last) == 1


def test_why_they_go_there_is_the_best_life_and_its_chance_by_the_sites_own_answer(site):
    pilot = Pilot(site)
    pilot.jump(HOME)
    assert pilot.target.why_next("Sol") == ""
    pilot.target.one_round()
    stop, name = pilot.target._next(), pilot.target.in_short()[1]
    best = max(stop.planets, key=lambda one: (one["seen"], one["chance"]))
    for one in stop.planets:
        one["seen"], one["chance"] = False, 0.876 if one is best else 0.5
    rest = len(stop.planets) - 1
    more = "" if not rest else ". 1 more planet" if rest == 1 else ". %d more planets" % rest
    assert pilot.target.why_next(name) == "%s on %s, 88%% chance%s" % (best["kinds"][0]["name"], best["name"], more)
    best["seen"] = True
    assert pilot.target.why_next(name) == "%s on %s, seen there%s" % (best["kinds"][0]["name"], best["name"], more)
    # Never of another than the one that is named, nor of a planet that was marked.
    assert pilot.target.why_next("Sol") == ""
    pilot.target.marked = {(stop.system, one["number"]) for one in stop.planets if one is not best}
    assert pilot.target.why_next(name).endswith("seen there")
