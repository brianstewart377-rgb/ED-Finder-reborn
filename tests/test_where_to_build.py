"""Where to build what (edfinder_api.where_to_build): the order of a system's own
page. It is held against the Mega Guide's table of ideal bodies (p. 51, 52), written
out here from the bare facts of a body and not from the planner's numbers, on every
real system of the fixtures: 446 with their ground slots as counted in the game, and
30 with every body, ring and signal on record. No database."""
from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Callable, Iterator
import csv
import os

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://where-to-build-test.invalid")

from edfinder_api.cpe.body_facts import ECONOMIES, BodyFacts, body_facts, strongest  # noqa: E402
from edfinder_api.cpe.economy import EconomyBody, EconomySystem  # noqa: E402
from edfinder_api.find_card import build_card  # noqa: E402
from edfinder_api.find_inputs import PlannerInputs, facts_for, planner_inputs, with_counts  # noqa: E402
from edfinder_api.models_find_economy import CardPick, WhereToBuild  # noqa: E402
from edfinder_api.routers.plan_economy_facts import economy_kind  # noqa: E402
from edfinder_api.where_to_build import is_good, others, ranked, where_to_build  # noqa: E402
from tests.helpers.dump_rows import FIXTURES, records, rows_of  # noqa: E402

METAL = ("high_metal_content_world", "metal_rich_body")
GROUND = ("rocky_body", *METAL)
# The guide's table has no line for Tourism.
IN_THE_GUIDE = [economy for economy in ECONOMIES if economy != "Tourism"]
NOT_AT_ALL = 9


def guides_class(economy: str, body: EconomyBody, slots: int, ringed: bool) -> int:
    """How near a body comes to what the guide asks for: 0 is its ideal."""
    geology, life = body.geological_signals > 0, body.biological_signals > 0
    lava, soil = body.volcanism is True, body.terraformable is True
    plain = not geology and not life
    if economy == "Military" and body.kind == "other_star":
        return 0
    if economy == "HighTech" and body.kind == "ammonia_world" and not ringed and not life:
        return 0
    if not slots:
        return NOT_AT_ALL
    if economy == "Refinery":
        if plain and body.kind in GROUND:
            return 0 if slots >= (2 if body.kind == "rocky_body" else 4) else 1
        return (3 if geology else 2) if body.kind in GROUND else 4
    if economy == "Agriculture":
        if body.kind not in GROUND:
            return 4
        if life and soil and not geology and not lava and body.tidally_locked is not True:
            return 0
        return 1 if life and not geology else 2 if life or (soil and not geology) else 3
    if economy == "Industrial":
        if body.kind == "icy_body" and plain and not lava:
            return 0 if slots >= 3 else 1
        return (1 if slots >= 3 else 2) if geology else 2 if body.kind == "icy_body" else 3
    if economy == "HighTech":
        if body.kind == "icy_body" and geology and not life:
            return 0
        return 1 if geology and life else 2 if geology or life else 3
    if economy == "Military":
        return 0 if body.kind == "icy_body" and plain and not lava else 3
    if body.kind in METAL and plain:
        return 2 if slots < 3 else 0 if lava else 1
    return 1 if ringed and lava and geology and slots >= 3 else 3


def counted_in_the_game() -> Iterator[tuple[list[EconomyBody], list[BodyFacts]]]:
    systems = defaultdict(list)
    with (FIXTURES / "slot_counts" / "in_game_slot_counts.csv").open(encoding="utf-8") as file:
        for row in csv.DictReader(file):
            systems[row["system_name"]].append(row)
    for rows in systems.values():
        bodies = [EconomyBody(
            row["body"], kind=economy_kind(row["subtype"]), volcanism=row["volcanism"] not in ("", "No volcanism"),
            terraformable=row["terraformable"] == "true", geological_signals=int(row["geological"] == "true"),
            biological_signals=int(row["biological"] == "true")) for row in rows]
        yield bodies, body_facts(bodies, EconomySystem(), {row["body"]: int(row["ground_slots"]) for row in rows},
                                 {row["body"]: row["landable"] == "true" for row in rows})


def on_record() -> Iterator[tuple[list[EconomyBody], list[BodyFacts]]]:
    for record in records():
        inputs = planner_inputs(rows_of(record))
        yield list(inputs.bodies), facts_for(inputs)


def agreement(systems, choose: Callable) -> tuple[float, dict[str, int]]:
    """How often the body chosen is of the best class there is; and for each
    economy, in hundredths."""
    right, asked = Counter(), Counter()
    for bodies, facts in systems:
        if not any(body.ground_slots for body in facts):
            continue
        raw = {body.body_ref: body for body in bodies}
        for economy in IN_THE_GUIDE:
            able = {body.body_ref: guides_class(economy, raw[body.body_ref], body.ground_slots, body.ringed)
                    for body in facts if body.adds[economy] > 0}
            best = min(able.values(), default=NOT_AT_ALL)
            if best < NOT_AT_ALL:
                asked[economy] += 1
                right[economy] += able[choose(facts, economy).body_ref] == best
    return right.total() / asked.total(), {name: round(100 * right[name] / asked[name]) for name in asked}


@pytest.mark.parametrize(("systems", "least", "strongest_has"), [
    (counted_in_the_game, 0.87, 0.72), (on_record, 0.80, 0.69)])
def test_it_names_the_guides_body_far_more_often_than_the_biggest_number_does(systems, least, strongest_has):
    ours, each = agreement(systems(), lambda facts, economy: ranked(facts, economy)[0])
    before, _ = agreement(systems(), strongest)
    assert before < strongest_has and ours >= least, (ours, before, each)
    # Military is the one it has least of: the guide's first choice is a star,
    # whose slots nobody knows.
    assert min(each["Extraction"], each["Refinery"], each["Agriculture"]) >= 83, each


# -- one real system, body by body -----------------------------------------------------------


def system(name: str) -> tuple[PlannerInputs, dict[str, str]]:
    """Its planner inputs, and its bodies' references by their short names."""
    record = next(one for one in records() if one["name"] == name)
    inputs = planner_inputs(rows_of(record))
    return inputs, {row["name"].removeprefix(name).strip(): ref for ref, row in inputs.rows.items() if row["name"]}


@pytest.fixture(scope="module")
def hd():
    """HD 52057: body 6 starts a port with four economies and has 6 ground slots; 7
    is clean and has 5; 16 i is clean and rocky, with 7."""
    return system("HD 52057")


def first(answer: dict, economy: str) -> dict:
    return next(one for one in answer["economies"] if one["economy"] == economy)["places"][0]


def test_a_clean_body_comes_before_one_with_more_room_and_four_economies(hd):
    inputs, ref = hd
    facts = {body.body_ref: body for body in facts_for(inputs)}
    muddled, clean = facts[ref["6"]], facts[ref["7"]]
    assert set(muddled.starts) == {"Extraction", "Industrial", "Agriculture", "Terraforming"}
    assert set(clean.starts) == {"Extraction"} and clean.ground_slots < muddled.ground_slots
    # Strongest has the muddled one for it, and this order the clean one.
    assert strongest(list(facts.values()), "Extraction") is muddled
    answer = where_to_build(inputs)
    WhereToBuild.model_validate(answer)
    assert {one["economy"]: one["places"][0]["body"] for one in answer["economies"]} == {
        "Refinery": ref["16 i"], "Extraction": ref["7"], "Agriculture": ref["16 i"], "Industrial": ref["16 i"],
        "Military": ref["16 i"], "HighTech": ref["6"], "Tourism": ref["6"]}
    # What the system is best for first: clean and with the most room.
    assert [one["economy"] for one in answer["economies"]][:2] == ["Refinery", "Extraction"]
    # The bodies named are worked out in full, in the same order.
    assert [(pick["economies"][0], pick["body"]["id"]) for pick in answer["picks"]] == [
        (one["economy"], one["places"][0]["body"]) for one in answer["economies"]]


def test_where_signals_help_each_build_they_count_before_a_clean_market(hd):
    inputs, ref = hd
    place = first(where_to_build(inputs), "HighTech")
    assert (place["body"], place["good"]) == (ref["6"], True)
    assert set(place["helped_by"]) == {"on_or_orbiting_body_with_organics", "on_or_orbiting_body_with_geologicals"}
    # Terraformable ground does the same for farms, without another economy.
    assert first(where_to_build(inputs), "Agriculture")["helped_by"] == ["on_or_orbiting_terraformable_body"]


def test_a_body_without_room_for_two_comes_after_those_with_it(hd):
    inputs, _ = hd
    for economy in ECONOMIES:
        rooms = [body.ground_slots for body in ranked(facts_for(inputs), economy)]
        assert 0 not in rooms and 1 in rooms, economy
        assert [room >= 2 for room in rooms] == sorted((room >= 2 for room in rooms), reverse=True), economy


def test_of_two_as_clean_the_one_whose_other_economy_gets_on_better_comes_first():
    """Wregoe YB-V b57-5 has no clean rocky body with room:
    a metal world (Extraction) is a better Refinery than an icy moon (Industrial)."""
    inputs, ref = system("Wregoe YB-V b57-5")
    order = [body.body_ref for body in ranked(facts_for(inputs), "Refinery")]
    assert order.index(ref["A 1"]) < order.index(ref["B 6 a"])


@pytest.mark.parametrize("order", ["strongest", "purest"])
def test_a_search_that_names_another_body_says_which_this_page_names_and_why(order):
    """Every real system of the fixtures: the card of a search has the body this page
    has first, or is silent where it is its own; and what it says for it is so."""
    seen = Counter()
    for record in records():
        rows = rows_of(record)
        inputs = planner_inputs(rows)
        facts = {body.body_ref: body for body in facts_for(inputs)}
        answer = where_to_build(inputs)
        bodies = {body["id"]: body for body in answer["bodies"]}
        for economy in [one["economy"] for one in answer["economies"]]:
            (pick,) = build_card((economy,), order, rows)["picks"]
            CardPick.model_validate(pick)
            page, own = first(answer, economy)["body"], pick["body"]["id"]
            other = pick["system_page"]
            if page == own:
                assert other is None
                continue
            assert [other[key] for key in ("name", "ground_slots", "ground_slots_at_limit")] == [
                bodies[page][key] for key in ("name", "ground_slots", "ground_slots_at_limit")]
            new, old = facts[page], facts[own]
            assert {
                "clean": not others(new, economy) and bool(others(old, economy)),
                "cleaner": 0 < len(others(new, economy)) < len(others(old, economy)),
                "each_build": new.ground_adds.get(economy, 0) > old.ground_adds.get(economy, 0),
                "room": new.ground_slots > old.ground_slots,
                "better_company": others(new, economy) != others(old, economy),
                "starts_with_it": new.starts.get(economy, 0) > old.starts.get(economy, 0),
            }[other["why"]], (record["name"], economy, other)
            seen[other["why"]] += 1
    assert seen["clean"] and seen["each_build"] and seen["cleaner" if order == "strongest" else "room"]


def test_a_search_for_two_economies_or_none_speaks_of_one_body_only():
    record = next(one for one in records() if one["name"] == "HD 52057")
    for economies, order in ((("Extraction", "Industrial"), "pair"), ((), "nearest")):
        picks = build_card(economies, order, rows_of(record))["picks"]
        assert picks and not any(pick.get("system_page") for pick in picks)
    (pick,) = build_card(("Extraction",), "strongest", rows_of(record))["picks"]
    assert (pick["body"]["name"], pick["system_page"]["name"]) == ("HD 52057 6", "HD 52057 7")
    assert pick["system_page"]["why"] == "clean"


def test_the_slots_a_member_counted_move_the_order(hd):
    inputs, ref = hd
    counted = where_to_build(with_counts(inputs, {ref["16 i"]: 1}))
    assert first(counted, "Refinery")["body"] != ref["16 i"]
    body = next(one for one in counted["bodies"] if one["id"] == ref["16 i"])
    assert (body["ground_slots"], body["ground_slots_at_limit"]) == (1, False)
    # Seven predicted may be more; seven counted are seven.
    for answer, or_more in ((where_to_build(inputs), True),
                            (where_to_build(with_counts(inputs, {ref["16 i"]: 7})), False)):
        body = next(one for one in answer["bodies"] if one["id"] == ref["16 i"])
        assert (body["ground_slots"], body["ground_slots_at_limit"]) == (7, or_more)


def test_good_is_what_the_guide_would_send_a_player_to(hd):
    inputs, ref = hd
    facts = {body.body_ref: body for body in facts_for(inputs)}
    good = {(name, economy): is_good(facts[ref[name]], economy) for name, economy in (
        # Clean; muddled; too little room; a start from nothing with much room, and with little.
        ("7", "Extraction"), ("6", "Extraction"), ("4 a", "Refinery"), ("7", "Refinery"), ("7 a", "Industrial"),
        # Nothing there helps High Tech.
        ("7", "HighTech"))}
    assert list(good.values()) == [True, False, False, True, False, False], good


def test_a_moon_goes_round_a_planet_and_not_round_a_star(hd):
    inputs, ref = hd
    moons = {body["id"]: body["is_moon"] for body in where_to_build(inputs)["bodies"]}
    # 16 is a brown dwarf: what goes round it is a planet, whatever its letter.
    assert (moons[ref["7"]], moons[ref["7 a"]], moons[ref["16 i"]]) == (False, True, False)


def test_a_star_is_named_for_military_and_a_bare_ammonia_world_for_high_tech():
    named = Counter()
    for record in records():
        inputs = planner_inputs(rows_of(record))
        kinds = {body.body_ref: body for body in inputs.bodies}
        for one in where_to_build(inputs)["economies"]:
            if one["in_orbit"]:
                body = kinds[one["in_orbit"]]
                assert (one["economy"], body.kind) in {("Military", "other_star"), ("HighTech", "ammonia_world")}
                assert body.kind == "other_star" or not (body.has_rings or body.biological_signals)
                named[body.kind] += 1
    assert named["other_star"] > 10 and named["ammonia_world"] > 0, named


def test_where_nothing_can_stand_on_the_ground_orbit_is_what_there_is():
    inputs, _ = system("Col 132 Sector BG-O d6-1")
    answer = where_to_build(inputs)
    assert answer["economies"] and all(not place["good"] for one in answer["economies"] for place in one["places"])
    assert all(body["ground_slots"] == 0 for body in answer["bodies"])
    assert where_to_build(None) == {"bodies": [], "economies": [], "picks": []}
