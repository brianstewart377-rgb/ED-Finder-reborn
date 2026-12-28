"""What would be new in the member's codex (edfinder_api/exobiology/codex_marks.py),
without a database.

What must hold: a species or a colour they have in the region is never called new,
one is only called new where that is so whatever the plant turns out to be, and the
order and the figures of a list never go by it. The planets and their stars are real
ones (tests/fixtures/exobiology); what the member has found there is put together.
"""
from __future__ import annotations

import asyncio
from dataclasses import replace
import os
import uuid

import asyncpg
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://codex-marks-test.invalid")

from edfinder_api.exobiology import codex, codex_marks, rules, targets  # noqa: E402
from edfinder_api.routers import exobiology as route, plugin_targets  # noqa: E402
from tests.helpers import exobiology_systems as real, my_codex as c, my_journal as j  # noqa: E402

EVERYTHING = rules.CHOICES[rules.HIGH_VALUE].species
FOUND = real.found_near(EVERYTHING)
STOPS = targets.ranked(EVERYTHING, FOUND, 30, real.RECORDED)
# All the real systems here are in it.
HERE, ELSEWHERE = 35, 18
ONE, TWO = "F1000001", "F1000003"


def there(species: str, star: str | None = None) -> tuple[targets.System, targets.Target, dict]:
    """A real planet where this species may be, under such a star."""
    for stop in STOPS:
        around = FOUND.neighbours[stop.system.id64]
        for target in stop.targets:
            decides = rules.deciding_star(target.planet.body_pk, around, ()).star_class
            if any(find.species["name"] == species for find in target.finds) and star in (None, decides):
                return stop.system, target, dict(around)
    raise AssertionError((species, star))


def called(name: str) -> dict:
    return next(one for one in EVERYTHING if one["name"] == name)


def said(marks: codex_marks.Marks, *names: str, at=None) -> list[tuple]:
    system, target, around = at or there(names[0])
    return [(one.commander, one.what, one.colour and one.colour["name"]) for one in marks.of(
        [called(name) for name in names], system, target.planet, around)]


def have(*found: tuple, commanders=(ONE,), metals=None) -> codex_marks.Marks:
    """What they have: (code, region, colour, whose)."""
    of: dict = {}
    for code, region, colour, whose in found:
        of.setdefault((code, region), {}).setdefault(whose, set()).add(colour)
    return codex_marks.Marks(list(commanders), of, {}, metals or {})


# -- a species, and a colour of it ------------------------------------------------------


def test_a_species_is_new_until_they_have_it_in_the_region():
    under_k = there("Stratum Tectonicas", "K")
    assert said(have(), "Stratum Tectonicas", at=under_k) == [(None, "species", "Lime")]
    assert said(have(("stratum_07", ELSEWHERE, "k", ONE)), "Stratum Tectonicas", at=under_k) == [(None, "species", "Lime")]
    assert said(have(("stratum_07", HERE, "k", ONE)), "Stratum Tectonicas", at=under_k) == []


def test_then_a_colour_is_new_where_the_star_gives_one_they_have_not():
    marks = have(("stratum_07", HERE, "m", ONE))
    assert said(marks, "Stratum Tectonicas", at=there("Stratum Tectonicas", "K")) == [(None, "colour", "Lime")]
    assert said(marks, "Stratum Tectonicas", at=there("Stratum Tectonicas", "F")) == [(None, "colour", "Emerald")]
    assert said(marks, "Stratum Tectonicas", at=there("Stratum Tectonicas", "M")) == []
    # An old line that does not say the colour: it may have been any.
    unsaid = have(("stratum_07", HERE, None, ONE), ("stratum_07", HERE, "m", ONE))
    assert said(unsaid, "Stratum Tectonicas", at=there("Stratum Tectonicas", "K")) == []


def test_where_the_star_is_one_of_several_it_is_new_only_if_every_one_of_them_is():
    """A planet of which it is not known which of three stars it goes round."""
    at = there("Stratum Tectonicas", "K or L or M")
    assert said(have(), "Stratum Tectonicas", at=at) == [(None, "species", None)]
    assert said(have(("stratum_07", HERE, "f", ONE)), "Stratum Tectonicas", at=at) == [(None, "colour", None)]
    assert said(have(("stratum_07", HERE, "l", ONE)), "Stratum Tectonicas", at=at) == []


def test_under_a_y_dwarf_nothing_is_said_of_the_colour():
    system, target, around = there("Stratum Tectonicas", "K")
    y_dwarf = {pk: replace(one, star_class="Y0") if one.kind == "star" else one for pk, one in around.items()}
    at = system, target, y_dwarf
    assert said(have(), "Stratum Tectonicas", at=at) == [(None, "species", None)]
    assert said(have(("stratum_07", HERE, "m", ONE)), "Stratum Tectonicas", at=at) == []


@pytest.mark.parametrize("ground, new, name", [
    ({"tellurium"}, True, "Tellurium"), ({"antimony"}, False, None), ({"tellurium", "yttrium"}, True, None),
    # One of the two is theirs already, and none of them is on record.
    ({"tellurium", "antimony"}, False, None), (set(), False, None)])
def test_a_metal_in_the_ground_gives_the_colour_of_others(ground, new, name):
    system, target, around = there("Recepta Conditivus")
    by_code = {one["code"]: one["name"] for one in codex.SPECIES["recepta_03"]["colours"]}
    assert set(by_code) == {"antimony", "polonium", "ruthenium", "technetium", "tellurium", "yttrium"}
    marks = have(("recepta_03", HERE, "antimony", ONE), metals={target.planet.body_pk: frozenset(ground)})
    wanted = [(None, "colour", by_code[name.casefold()] if name else None)] if new else []
    assert said(marks, "Recepta Conditivus", at=(system, target, around)) == wanted


def test_of_a_kind_that_could_be_several_species_each_has_to_be_new():
    both = ("Recepta Umbrux", "Recepta Conditivus")
    assert said(have(), *both) == [(None, "species", None)]
    assert said(have(("recepta_01", HERE, "m", ONE)), *both) == []


def test_all_together_and_each_of_two_commanders():
    at = there("Stratum Tectonicas", "K")
    marks = have(("stratum_07", HERE, "k", ONE), ("stratum_07", HERE, "m", TWO), commanders=(ONE, TWO))
    # The account has it; the second one has only another colour.
    assert said(marks, "Stratum Tectonicas", at=at) == [(TWO, "colour", "Lime")]
    neither = have(commanders=(ONE, TWO))
    assert said(neither, "Stratum Tectonicas", at=at) == [(who, "species", "Lime") for who in (None, ONE, TWO)]


def test_with_no_commander_or_no_region_nothing_is_new():
    # By its star and not by its place in the list: another system than the one under a class K star below.
    system, target, around = there("Stratum Tectonicas", "L")
    assert said(codex_marks.Marks(), "Stratum Tectonicas") == []
    nowhere = replace(system, at=(0.0, 0.0, 90_000.0))
    assert said(have(), "Stratum Tectonicas", at=(nowhere, target, around)) == []
    # A codex entry of theirs named the region of the system.
    own = replace(have(("stratum_07", ELSEWHERE, "k", ONE)), said={system.id64: ELSEWHERE})
    assert said(own, "Stratum Tectonicas", at=there("Stratum Tectonicas", "K")[:1] + (target, around)) != []
    assert own._region(system) == ELSEWHERE


@pytest.mark.parametrize("letter, code", [
    ("K", "k"), ("DA", "d"), ("WHITE", "d"), ("WC", "w"), ("WOLF", "w"), ("AEBE", "ae"), ("HERBIG", "ae"), ("TTS", "tts"),
    ("N", "n")])
def test_a_star_is_called_as_the_codex_calls_it(letter, code):
    assert codex_marks.star_code(letter) == code
    assert code in codex.COLOUR_BY_STAR["Bacterium"]


# -- from their finds -------------------------------------------------------------------


def test_the_marks_go_by_the_same_finds_as_the_codex():
    rows = c.find_rows(c.STORY)
    ids = {row["system_id64"] for row in rows}
    finds = codex.finds(rows, (), codex.by_number(rows, ids), c.GALAXY)
    marks = codex_marks.marks_from(j.FIDS, finds, codex._said_regions(rows), {})
    assert marks.found["stratum_07", HERE] == {ONE: {"k"}, TWO: {"k"}} and marks.found["tussocks_04", HERE] == {TWO: {"k"}}
    at = there("Stratum Tectonicas", "K")
    assert said(marks, "Stratum Tectonicas", at=at) == []
    assert said(marks, "Stratum Tectonicas", at=there("Stratum Tectonicas", "M")) == [
        (who, "colour", "Green") for who in (None, ONE, TWO)]


class Slow:
    """Stands in for a database that takes too long."""

    def transaction(self, **_):
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False

    async def execute(self, *_):
        return None


@pytest.mark.parametrize("trouble", [asyncpg.QueryCanceledError("canceling statement"), codex.TooManyFinds()])
def test_where_it_takes_too_long_the_list_comes_without_marks(monkeypatch, trouble):
    async def slow(*_):
        raise trouble
    monkeypatch.setattr(codex, "life_found", slow)
    read = codex_marks.read(Slow(), "v3_gen_test", uuid.UUID(int=7), EVERYTHING, FOUND)
    assert asyncio.run(read) == codex_marks.Marks()
    # With no planet to mark nothing is asked.
    assert asyncio.run(codex_marks.read(None, "v3_gen_test", uuid.UUID(int=7), EVERYTHING, None)) == codex_marks.Marks()


# -- in the answers ---------------------------------------------------------------------


def answer(marks: codex_marks.Marks, **how) -> dict:
    return route.answer(rules.CHOICES[rules.HIGH_VALUE], route.ExobiologyPlace(id64="1", name="x"), 60, 30, FOUND,
                        real.RECORDED, marks, **how).model_dump(mode="json")


def test_a_mark_changes_no_order_and_no_figure():
    with_marks, without = answer(have(("stratum_07", HERE, "k", ONE))), answer(codex_marks.Marks())
    marked = [one for stop in with_marks["stops"] for target in stop["targets"] for one in (*target["finds"], *target["kinds"])
              if one["new_for_codex"]]
    assert len(marked) > 10 and {one["commander"] for each in marked for one in each["new_for_codex"]} == {None}
    for each in marked:
        each["new_for_codex"] = []
    assert (with_marks.pop("new_for_codex") > 0, without.pop("new_for_codex")) == (True, None)
    assert with_marks == without


def planets(told: dict) -> dict[str, dict]:
    return {one["body_name"]: one for stop in told["stops"] for one in stop["targets"]}


def new_to(one: dict, whose: str | None = None) -> bool:
    return any(mark["commander"] == whose for kind in one["kinds"] for mark in kind["new_for_codex"])


def test_only_what_is_new_is_chosen_before_the_list_is_cut(monkeypatch):
    marks = have(("stratum_07", HERE, "k", ONE), ("stratum_07", HERE, "m", ONE))
    whole, new = answer(marks), answer(marks, only_new=True)
    expected = {name for name, one in planets(whole).items() if new_to(one)}
    assert 0 < len(expected) < whole["total"] and set(planets(new)) == expected
    assert whole["new_for_codex"] == new["new_for_codex"] == new["total"] == len(expected)
    assert (whole["only_new"], new["only_new"], new["total_stops"]) == (False, True, len(new["stops"]))
    # Each system as a trip for those planets alone, the best of them first.
    assert [one["cr_per_hour"] for one in new["stops"]] == sorted((one["cr_per_hour"] for one in new["stops"]), reverse=True)
    for stop in new["stops"]:
        assert stop["pay_cr"] == pytest.approx(sum(one["pay_cr"] for one in stop["targets"]), abs=5)
    # One that would be cut off the whole list is on this one: they have all that the first of it has.
    first = {name for one in whole["stops"][0]["targets"] for kind in one["kinds"] for name in kind["species"]}
    marks = have(*((called(name)["species_code"].casefold(), HERE, colour, ONE) for name in first for colour in (None, "k", "m")))
    monkeypatch.setattr(targets, "TARGETS_MAX", 1)
    short, new = answer(marks), answer(marks, only_new=True)
    assert not any(map(new_to, planets(short).values())) and short["new_for_codex"] == new["new_for_codex"] > 0
    assert len(new["stops"]) == 1 and all(map(new_to, planets(new).values()))


def test_only_what_is_new_for_one_of_two_commanders():
    every = [(code, HERE, None, ONE) for code in {one["species_code"].casefold() for one in EVERYTHING}]
    marks = have(*every, commanders=(ONE, TWO))
    assert answer(marks)["new_for_codex"] == answer(marks, whose=ONE)["new_for_codex"] == 0
    second = answer(marks, only_new=True, whose=TWO)
    assert second["total"] == second["new_for_codex"] == answer(marks)["total"] > 0
    nothing = answer(marks, only_new=True)
    assert (nothing["stops"], nothing["total"], nothing["new_for_codex"]) == ([], 0, 0)
    # A member with one commander has all of theirs in that one.
    assert answer(have(), whose=ONE)["new_for_codex"] == answer(have())["new_for_codex"] > 0


def test_the_plugin_is_told_for_the_account_in_a_word():
    system, target, around = there("Stratum Tectonicas", "K")
    alone = have(("stratum_07", HERE, "k", ONE), commanders=(ONE, TWO))
    told = plugin_targets._planet(target, system, alone, around)
    kinds = {one.name: (one.new, one.colour) for one in told.kinds}
    assert kinds["Stratum Tectonicas"] == (None, None)
    told = plugin_targets._planet(target, system, have(("stratum_07", HERE, "m", ONE)), around)
    assert {one.name: (one.new, one.colour) for one in told.kinds}["Stratum Tectonicas"] == ("colour", "Lime")
