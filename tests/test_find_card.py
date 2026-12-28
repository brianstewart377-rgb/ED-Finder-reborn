"""Find's cards (edfinder_api.find_card), worked out again for the systems a
page shows, and the search near a point with no economy. Ratings rebuild,
build step 6.

The galaxy is the twelve real fixture systems with Sol inhabited, as in
tests/test_find_economy.py. A card has to say what the planner's own code
says of the system's best body, and so agree with the number the nightly
scoring stored for it; every number on it has to add up from the items it
names; and what is not known has to be named, not guessed.

What a card should say is written out by hand here for bodies anyone can
check: Sol's, as the design document works them through, and Achenar's,
whose reserves are not known. The rest of the real systems are then held to
the same sums.

Runs on PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

from dataclasses import replace
import hashlib
import json
import math
import os
from pathlib import Path
import re
import typing

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://find-card-test.invalid")

from edfinder_api import find_card, find_economy, find_numbers  # noqa: E402
from edfinder_api import models_find_economy as models  # noqa: E402
from edfinder_api.cpe import economy as engine  # noqa: E402
from edfinder_api.cpe.body_facts import (  # noqa: E402
    ECONOMIES,
    best_facilities,
    best_for_pair,
    body_facts,
    purest,
    strongest,
    strongest_key,
)
from edfinder_api.cpe.economy import EconomyBody, EconomySystem  # noqa: E402
from edfinder_api.cpe.rules import rule  # noqa: E402
from edfinder_api.fake_systems import FAKE_SYSTEMS  # noqa: E402
from edfinder_api.find_inputs import (  # noqa: E402
    PlannerInputs,
    SystemRows,
    facts_for,
    known_bodies_sql,
    landable,
    planner_inputs,
)
from edfinder_api.find_room import orbital_range  # noqa: E402
from spansh_delta import speed_trial  # noqa: E402
from tests.test_economy_facts import body_facts_of, filled  # noqa: E402
from tests.test_find_band import band  # noqa: E402
from tests.test_find_economy import AT_SOL, EVERY_ORDER, ask, near, post, request  # noqa: E402,F401
from tests.helpers.find_database import reach_database  # noqa: E402,F401
from tests.test_galaxy_scores import template  # noqa: E402,F401
from tests.test_galaxy_update import SOL  # noqa: E402
from tests.test_reach import ACHENAR, NEAR_SOL, pi  # noqa: E402,F401

NO_ECONOMY = {"economies": [], "reference_coords": AT_SOL, "radius_ly": 250.0}
FLOOR = 0.1


def inputs_of(galaxy, system_id64: int) -> PlannerInputs:
    """The planner's inputs for a system, straight from the galaxy tables."""
    return planner_inputs(speed_trial.read(galaxy.connection, galaxy.schema, [system_id64])[system_id64])


def card_of(galaxy, system_id64: int, economies=(), order="nearest", **stored) -> dict:
    """A system's card, straight from the galaxy tables: also for Sol, which
    no search lists (it is inhabited)."""
    rows = speed_trial.read(galaxy.connection, galaxy.schema, [system_id64])[system_id64]
    return find_card.build_card(economies, order, rows, **stored)


def every_pick(galaxy, bodies=None):
    """(economies, order, result, pick) for every order near Sol."""
    for economies, order in EVERY_ORDER:
        for row in ask(galaxy, request(economies, order) if bodies is None else bodies(economies, order))["results"]:
            (pick,) = row["card"]["picks"]
            yield economies, order, row, pick


def brief(way_or_item: dict) -> tuple:
    """(value, base, [(condition, delta, pages)]) of a way or an item."""
    return (way_or_item["value"], way_or_item["base"],
            [(modifier["condition"], modifier["delta"], modifier["pages"])
             for modifier in way_or_item["modifiers"]])


# -- the guide's table (p. 72) and pages ---------------------------------------------------


def test_the_guides_table_of_third_economies_is_kept_as_it_was_read():
    """The table was read cell by cell from the guide's own document; nothing
    here can check it against the guide again. This holds it to what was
    read (so that an edit shows), and to the two things the guide's table
    must be: the same whichever economy is named first, and covering every
    economy a body can give a port."""
    order, rows = find_card.COMPATIBILITY_ORDER, find_card.COMPATIBILITY_ROWS
    assert len(order) == len(rows) == 9 and {len(row) for row in rows} == {9}
    for position, first in enumerate(order):
        assert rows[position][position] == "-" and find_card.compatibility(first, first) is None
        for second in order:
            assert find_card.compatibility(first, second) == find_card.compatibility(second, first)
    cells = "".join(rows)
    assert {letter: cells.count(letter) for letter in "GYOR-"} == {"G": 10, "Y": 10, "O": 12, "R": 40, "-": 9}
    assert find_card.compatibility("Agriculture", "Service") == "green"
    assert find_card.compatibility("Extraction", "Refinery") == "yellow"
    assert find_card.compatibility("Refinery", "Tourism") == "green"
    assert find_card.compatibility("Military", "Extraction") == "orange"
    assert find_card.compatibility("Industrial", "HighTech") == "red"
    assert find_card.compatibility("Terraforming", "Tourism") == "green"
    given = {name for names in rule("RB-0010").value["economies"].values() for name in names}
    given |= {name for names in rule("RB-0011").value["economies"].values() for name in names}
    assert given <= set(order) and set(ECONOMIES) <= set(order)
    assert find_card.compatibility("Contraband", "Refinery") is None


def test_each_bonus_has_the_guides_own_page():
    """The guide's table of bonuses runs from p. 55 to p. 57, an economy
    after another."""
    assert find_card.condition_pages("Agriculture", "orbiting_water_world") == (55,)
    assert find_card.condition_pages("Agriculture", "on_or_orbiting_icy_body") == (55,)
    # The last line of Agriculture's boosts is over the page.
    assert find_card.condition_pages("Agriculture", "on_or_orbiting_body_with_organics") == (55, 56)
    # From the guide's farm case study, not its table.
    assert find_card.condition_pages("Agriculture", "on_or_orbiting_rocky_ice_body") == (88,)
    assert find_card.condition_pages("Extraction", "on_or_orbiting_body_with_volcanism") == (56,)
    assert find_card.condition_pages("Refinery", "system_major_or_pristine_resources") == (56,)
    assert find_card.condition_pages("Tourism", "system_with_white_dwarf") == (56,)
    assert find_card.condition_pages("Tourism", "system_with_neutron_star") == (57,)
    # No bonus or penalty bears on Military at all.
    assert find_card.condition_pages("Military", "anything") == ()
    assert "Military" not in rule("RB-0018").value["economies"] or not any(
        rule("RB-0018").value["economies"]["Military"].get(direction) for direction in ("boosts", "decreases"))
    for economy, conditions in rule("RB-0018").value["economies"].items():
        for direction in ("boosts", "decreases"):
            for condition in conditions.get(direction, ()):
                assert find_card.condition_pages(economy, condition["condition"]), (economy, condition)


def test_what_each_economys_numbers_depend_on_is_read_from_the_rulebook():
    assert find_card.needs_of("Extraction") == {"reserve", "volcanism"}
    assert find_card.needs_of("Refinery") == find_card.needs_of("Industrial") == {"reserve"}
    assert find_card.needs_of("Agriculture") == {"signals", "tidal_lock"}
    assert find_card.needs_of("HighTech") == find_card.needs_of("Tourism") == {"signals"}
    assert find_card.needs_of("Military") == set()
    # Every condition of the rulebook is one the card knows the need of, or
    # one that is always known (what kind of body it is, what stars the system has).
    always_known = {"orbiting_earth_like_world", "orbiting_water_world", "orbiting_ammonia_world",
                    "on_or_orbiting_icy_body", "on_or_orbiting_rocky_ice_body",
                    "on_or_orbiting_terraformable_body", "system_with_black_hole",
                    "system_with_white_dwarf", "system_with_neutron_star"}
    named = {condition["condition"]
             for economy in rule("RB-0018").value["economies"].values()
             for direction in ("boosts", "decreases") for condition in economy.get(direction, ())}
    assert named == set(find_card._NEEDS) | always_known
    # The card's kinds of star are the engine's.
    assert find_card.STAR_KINDS == engine._STARS


def test_a_rule_is_explained_with_every_page_its_sources_name():
    told = find_card.explain("RB-0018")
    assert told["pages"] == [2, 55, 56] and told["page"] == 55
    assert told["title"] == rule("RB-0018").title and told["statement"] and told["quote"]
    # A rule whose sources name no page has none; the card's own list of
    # guide pages covers it.
    assert find_card.explain("RB-0011")["pages"] == [] and find_card.explain("RB-0011")["page"] is None
    assert find_card.GUIDE_PAGES["body_economies"] == (49,)


# -- the numbers the fill wrote -----------------------------------------------------------------


def test_the_stored_numbers_are_the_ones_the_fill_on_the_pi_wrote(near):
    """The facts table on the Pi is filled over a week by the code as it
    stands in release ``edfinder.4`` (before it, ``edfinder.3`` of 23 December
    2026, ``edfinder.2`` of the 9th and ``edfinder.1`` of the 2nd). This is the fingerprint of what that code
    stores for the real fixture systems. If it changes, the planner's code
    gives other numbers than the rows on the Pi hold, and every card would
    be out of step with its place in the list.

    ``edfinder.2`` changed two of the eight systems' numbers, and only
    Agriculture's (the terraformable boost, RB-0018).
    ``edfinder.3`` changes systems with no reserve level on record, those
    with an Earth-like world or a water giant, and icy bodies with life that
    are locked to their star (docs/development/rulebook-real-colonies.md).
    ``edfinder.4`` changed two again, and only Agriculture's: a moon loses nothing
    for being locked to a locked planet. (None of the eight has a planet whose
    record is too old to say that it can be landed on:
    docs/development/rulebook-landable-and-locks.md.)

    So: do not put a new fingerprint here on its own. A change to what
    ``cpe/body_facts.py`` gives needs a new layout name
    (``find_numbers.LAYOUT``) or a new rulebook release, which starts a new
    fill; the fingerprint is changed in that same pull request.
    """
    assert find_numbers.VERSION == "cre-knowledge-v0.5.0+edfinder.4/facts-2"
    stored = near.all("SELECT system_id64, bodies_known, ground_slots, strongest, purest, pairs "
                      "FROM v3_state.economy_facts ORDER BY 1")
    assert len(stored) == 8
    written = json.dumps(
        [[int(system), int(known), int(ground), [int(n) for n in by_strength], [int(n) for n in by_purity],
          [int(n) for n in by_pair]] for system, known, ground, by_strength, by_purity, by_pair in stored],
        separators=(",", ":"))
    assert hashlib.sha256(written.encode()).hexdigest() == \
        "514853701e76d328ca637f5d2ec7d886d54222ee40ab6091cbf54aeb8dd9a06e"


# -- what a card says, worked out by hand ---------------------------------------------------------


def test_sols_cards_are_the_ones_the_design_works_through(near):
    """ "Ratings rebuild — design", the new ranking on real systems, Sol:
    "Refinery: strongest is Persephone (5 ground slots, up to 4.0, two other
    economies); purest is Ganymede (2 slots, up to 2.6, nothing else).
    Extraction: Persephone, each facility adds 1.2 (volcanism), port starts
    with 1.4." """
    (pick,) = card_of(near, SOL, ("Refinery",), "strongest")["picks"]
    assert (pick["body"]["name"], pick["body"]["kind"], pick["body"]["ground_slots"]) == ("Persephone", "icy_body", 5)
    (refinery,) = pick["numbers"]
    # A refinery hub on the ground adds 0.8 (tier 2); nothing of Refinery can go in orbit.
    assert [(way["where"], *brief(way), way["best"], way["facility_ids"]) for way in refinery["ways"]] == [
        ("surface", 0.8, 0.8, [], True, ["refinery"])]
    # An icy body gives no Refinery: the port starts with none, and the five
    # hubs make it "up to" 5 x 0.8.
    assert (refinery["each_facility_adds"], refinery["port_starts_with"], refinery["port_start"],
            refinery["ground_adds"], refinery["ground_part"], refinery["ground_slots_used"]) == (
        0.8, 0.0, None, 0.8, 4.0, 5)
    # Two other economies. Geological signals give Extraction, raised by its
    # volcanism to 1.4, which sits second and does no harm: no mark. The icy
    # body's own Industrial sits third: the guide's table has Industrial red
    # against both Refinery and Extraction.
    assert [(other["economy"], other["value"], other["place"], other["marks"])
            for other in pick["also_at_that_port"]] == [
        ("Extraction", 1.4, "second", []),
        ("Industrial", 1.0, "third_or_lower", [{"against": "Refinery", "colour": "red"},
                                               {"against": "Extraction", "colour": "red"}]),
    ]
    assert (pick["third_economies"], pick["warnings"], pick["unknowns"], pick["population"]) == (1, [], [], [])

    (pick,) = card_of(near, SOL, ("Refinery",), "purest")["picks"]
    (refinery,) = pick["numbers"]
    assert (pick["body"]["name"], pick["body"]["kind"], pick["body"]["ground_slots"]) == ("Ganymede", "rocky_body", 2)
    # A rocky body gives Refinery: 1.0, and two hubs on top. A small port
    # nested in orbit would add 0.4, less than a hub.
    assert (refinery["port_starts_with"], brief(refinery["port_start"]), refinery["ground_part"]) == (
        1.0, (1.0, 1.0, []), 2.6)
    assert [(way["where"], way["value"], way["best"]) for way in refinery["ways"]] == [
        ("surface", 0.8, True), ("nested", 0.4, False)]
    assert (pick["also_at_that_port"], pick["third_economies"]) == ([], 0)

    (pick,) = card_of(near, SOL, ("Extraction",), "strongest")["picks"]
    (extraction,) = pick["numbers"]
    volcanism = [("on_or_orbiting_body_with_volcanism", 0.4, [56])]
    assert pick["body"]["name"] == "Persephone"
    assert [(way["where"], *brief(way), way["best"]) for way in extraction["ways"]] == [
        ("orbital", 0.8, 0.4, volcanism, False), ("surface", 1.2, 0.8, volcanism, True)]
    assert (extraction["each_facility_adds"], extraction["port_starts_with"], brief(extraction["port_start"]),
            extraction["ground_part"]) == (1.2, 1.4, (1.4, 1.0, volcanism), 7.4)
    assert "RB-0013" in extraction["port_start"]["rule_ids"]
    assert [(other["economy"], other["place"], other["marks"]) for other in pick["also_at_that_port"]] == [
        ("Industrial", "second", [])]


def test_farms_at_sol_carry_the_icy_penalty_and_the_guides_bug(near):
    (pick,) = card_of(near, SOL, ("Agriculture",), "strongest")["picks"]
    (farms,) = pick["numbers"]
    icy = [("on_or_orbiting_icy_body", -0.4, [55])]
    # Persephone again: five slots outweigh the penalty. A space farm's 0.4
    # less 0.4 is raised to the least a link can be.
    assert pick["body"]["name"] == "Persephone"
    assert [(way["where"], *brief(way), way["floored"], way["best"]) for way in farms["ways"]] == [
        ("orbital", 0.1, 0.4, icy, True, False), ("surface", 0.4, 0.8, icy, False, True)]
    assert (farms["ground_part"], pick["warnings"]) == (2.0, ["planetary_farm_port_bug"])
    # Purest: no icy body. Mercury gives only Extraction, which sits second.
    (pick,) = card_of(near, SOL, ("Agriculture",), "purest")["picks"]
    assert (pick["body"]["name"], pick["body"]["kind"], pick["third_economies"]) == ("Mercury", "metal_rich_body", 0)
    assert [way["value"] for way in pick["numbers"][0]["ways"]] == [0.4, 0.8]


def test_earths_farms_push_its_other_economies_down(near):
    """An Earth-like world gives a port Agriculture, High Tech, Military and
    Tourism; the second and last are raised to 1.4 (guide p. 71), and the
    first to 1.8, as an Earth-like world counts as terraformable too
    (RB-0018). With Military asked for, Agriculture sits second and the
    other two lower."""
    inputs = inputs_of(near, SOL)
    # Sol has two: Earth, and Mars as the game has it.
    (earth,) = [body for body in facts_for(inputs) if inputs.rows[body.body_ref]["name"] == "Earth"]
    assert earth.kind == "earth_like_world"
    pick = find_card._pick(("Military",), inputs, earth)
    assert pick["body"]["name"] == "Earth" and pick["body"]["is_landable"] is False
    assert [(other["economy"], other["value"], other["place"]) for other in pick["also_at_that_port"]] == [
        ("Agriculture", 1.8, "second"), ("HighTech", 1.4, "third_or_lower"),
        ("Tourism", 1.4, "third_or_lower")]
    # The two lower ones are marked against both economies above them.
    assert [other["marks"] for other in pick["also_at_that_port"]] == [
        [], [{"against": "Military", "colour": "red"}, {"against": "Agriculture", "colour": "red"}],
        [{"against": "Military", "colour": "orange"}, {"against": "Agriculture", "colour": "red"}]]
    assert pick["third_economies"] == 2
    # Its people are the page's own figures now, so none are sent; why more
    # people matter is still a rule the answer explains.
    assert pick["population"] == [] and "RB-0023" in find_card.rule_ids_of({"picks": [pick]})


def test_reserves_that_are_not_known_are_given_as_a_range(near):
    """Achenar's reserves are not recorded, so they count as pristine
    (RB-0018). Its best body for Refinery is a rocky body with one ground
    slot: the port starts with 1.4 and a hub adds 1.2, so "up to" 2.6. Low or
    depleted reserves would have it at 0.6 + 0.4 = 1.0."""
    (row,) = [found for found in ask(near, request(("Refinery",)))["results"] if found["id64"] == ACHENAR]
    (pick,) = row["card"]["picks"]
    (refinery,) = pick["numbers"]
    assert inputs_of(near, ACHENAR).system.reserve is None
    assert (pick["body"]["kind"], refinery["ground_slots_used"], pick["unknowns"]) == ("rocky_body", 1, ["reserve"])
    assert (refinery["each_facility_adds"], refinery["port_starts_with"], refinery["ground_part"]) == (1.2, 1.4, 2.6)
    assert refinery["if_reserve"] == {
        "low": {"each_facility_adds": 0.4, "port_starts_with": 0.6, "ground_part": 1.0},
        "high": {"each_facility_adds": 1.2, "port_starts_with": 1.4, "ground_part": 2.6},
    }
    # Reserves do not bear on Military or Tourism: no range, and nothing not known.
    for economy in ("Military", "Tourism"):
        (row,) = [found for found in ask(near, request((economy,)))["results"] if found["id64"] == ACHENAR]
        assert row["card"]["picks"][0]["numbers"][0]["if_reserve"] is None
        assert "reserve" not in row["card"]["picks"][0]["unknowns"]
    # Every planet here has been scanned, so whether it has volcanism is known.
    for found in ask(near, band(("Extraction",), reach_ly=500))["results"]:
        assert "volcanism" not in found["card"]["picks"][0]["unknowns"]
    # Where reserves are recorded there is no range either.
    for found in ask(near, band(("Refinery",), reach_ly=500))["results"]:
        if found["id64"] != ACHENAR:
            assert found["card"]["picks"][0]["numbers"][0]["if_reserve"] is None
            assert "reserve" not in found["card"]["picks"][0]["unknowns"]


def made_up(bodies, *, reserve=None, slots=None, can_land=()) -> PlannerInputs:
    """Planner inputs written out by hand, for a rule that no real fixture
    system happens to show. Not a fixture: a sum to check the code against."""
    rows = {body.body_ref: {"is_landable": body.body_ref in can_land, "signals_complete": True,
                            "name": body.body_ref, "body_class": None, "is_main_star": None,
                            "radius_km": None, "surface_gravity_g": None, "distance_from_arrival_ls": None,
                            "landable_by_todays_rules": False, "source_updated_at": None}
            for body in bodies}
    return PlannerInputs(tuple(bodies), EconomySystem(reserve=reserve), slots or {}, rows)


def test_a_pairs_range_keeps_the_ground_slots_as_the_card_shares_them():
    """An icy body with biological signals and two ground slots, for
    Agriculture and Refinery, reserves not known. The port starts with
    Agriculture 1.0 (signals give it; +0.4 for them, -0.4 for ice) and no
    Refinery. A farm adds 0.8 and a hub 0.8, so both slots go to Refinery:
    1.0 and 1.6. The range is of that 1.6: two hubs at 0.4 or at 1.2. (With
    the slots shared out afresh for the best reserves, "high" came out
    below the number shown.)

    Since a system with no reserve level on record counts as pristine
    (RB-0018), a hub adds 1.2 and the slots go one each, 1.8 and 1.2: the
    range is of that 1.2, one hub at 0.4 or at 1.2, and its top is the number
    shown."""
    star = EconomyBody("star", kind="other_star")
    icy = EconomyBody("icy", parent_ref="star", kind="icy_body", tidally_locked=False, volcanism=False,
                      geological_signals=0, biological_signals=2)
    inputs = made_up([star, icy], slots={"icy": 2}, can_land={"icy"})
    (body,) = body_facts(inputs.bodies, inputs.system, inputs.slots, landable(inputs), only={"icy"})
    pick = find_card._pick(("Agriculture", "Refinery"), inputs, body)
    farms, refinery = pick["numbers"]
    assert (farms["port_starts_with"], farms["ground_adds"], farms["ground_slots_used"], farms["ground_part"]) == (
        1.0, 0.8, 1, 1.8)
    assert (refinery["port_starts_with"], refinery["ground_adds"], refinery["ground_slots_used"],
            refinery["ground_part"]) == (0.0, 1.2, 1, 1.2)
    assert farms["if_reserve"] is None
    assert refinery["if_reserve"] == {
        "low": {"each_facility_adds": 0.4, "port_starts_with": 0.0, "ground_part": 0.4},
        "high": {"each_facility_adds": 1.2, "port_starts_with": 0.0, "ground_part": 1.2},
    }
    assert pick["unknowns"] == ["reserve"]


def test_nothing_is_called_unknown_that_could_not_apply():
    """A star has no volcanism to scan for and no tidal lock that bears on
    farms; a gas giant no volcanism. The galaxy file leaves both empty for
    nearly every star."""
    star = EconomyBody("star", kind="other_star", has_rings=True)
    giant = EconomyBody("giant", parent_ref="star", kind="gas_giant")
    planet = EconomyBody("planet", parent_ref="star", kind="rocky_body")
    moon = EconomyBody("moon", parent_ref="planet", kind="rocky_body", tidally_locked=True)
    loose = EconomyBody("loose", parent_ref="planet", kind="rocky_body")

    def unknowns(economies, body_ref, *bodies, reserve="common"):
        return find_card._unknowns(economies, made_up(bodies, reserve=reserve), body_ref)

    both = ("Agriculture", "Extraction")
    assert unknowns(both, "star", star) == []
    assert unknowns(both, "giant", star, giant) == ["tidal_lock"]
    # A planet's volcanism and its lock to its star both bear on it.
    assert unknowns(both, "planet", star, planet) == ["volcanism", "tidal_lock"]
    assert unknowns(("Military",), "planet", star, planet) == []
    assert unknowns(both, "planet", star, replace(planet, volcanism=False, tidally_locked=False)) == []
    assert unknowns(both, "planet", star, planet, reserve=None) == ["reserve", "volcanism", "tidal_lock"]
    # A moon loses nothing for a lock, so whether it or its planet has one does
    # not matter to it.
    assert unknowns(("Agriculture",), "moon", star, planet, moon) == []
    assert unknowns(("Agriculture",), "loose", star, planet, loose) == []


def test_signals_are_called_not_recorded_only_where_a_body_could_have_some():
    """All the galaxy file says is whether it has signals for a body: one
    scanned and found to have none looks the same as one nobody scanned."""
    star = EconomyBody("star", kind="other_star")
    rocky = EconomyBody("rocky", parent_ref="star", kind="rocky_body", tidally_locked=False, volcanism=False)
    water = EconomyBody("water", parent_ref="star", kind="water_world", tidally_locked=False, volcanism=False)
    inputs = made_up([star, rocky, water], reserve="common", can_land={"rocky"})
    assert find_card._unknowns(("Tourism",), inputs, "rocky") == []
    for ref in ("rocky", "water", "star"):
        inputs.rows[ref]["signals_complete"] = False
    assert find_card._unknowns(("Military",), inputs, "rocky") == ["signals"]
    # Not a body that cannot be landed on, nor one that cannot carry them (RB-0027).
    assert find_card._unknowns(("Tourism",), inputs, "water") == []
    assert find_card._unknowns(("Tourism",), inputs, "star") == []


def test_the_seven_slot_limit_is_said_of_the_body_and_of_the_system():
    star = EconomyBody("star", kind="other_star")
    big = EconomyBody("big", parent_ref="star", kind="rocky_body", tidally_locked=False, volcanism=False)
    small = EconomyBody("small", parent_ref="star", kind="rocky_body", tidally_locked=False, volcanism=False)
    for slots, at_limit in ((7, True), (6, False)):
        inputs = made_up([star, big, small], reserve="common", slots={"big": slots, "small": 2},
                         can_land={"big", "small"})
        (body,) = body_facts(inputs.bodies, inputs.system, inputs.slots, landable(inputs), only={"big"})
        told = find_card._body(inputs, body)
        assert (told["ground_slots"], told["ground_slots_at_limit"]) == (slots, at_limit)
        rows = SystemRows(bodies=[{"lifecycle_state": "ACTIVE", "body_type": "planet", "is_landable": True,
                                   "signals_complete": True, "body_pk": 1}])
        room = find_card._room(inputs, rows, known=3, bodies_total=None)
        assert (room["ground_slots"], room["ground_slots_at_limit"]) == (slots + 2, at_limit)


# -- every real card: in step with the stored number, and adding up ---------------------------------


@pytest.mark.parametrize("economies, order", EVERY_ORDER)
def test_a_card_names_the_planners_best_body_and_its_numbers(near, economies, order):
    """The card worked out for the page is the planner's own pick for the
    system, and its numbers are the steps of the stored number."""
    results = ask(near, request(economies, order))["results"]
    assert results
    for row in results:
        card, read = row["card"], row["best_body"]
        assert card["in_step"] is True and card["also_level"] == []
        (pick,) = card["picks"]
        assert pick["economies"] == list(economies) and pick["level_with_previous"] is None
        bodies = body_facts_of(near, row["id64"])
        numbers = {entry["economy"]: entry for entry in pick["numbers"]}
        assert list(numbers) == list(economies)
        if order == "pair":
            best = best_for_pair(bodies, *economies)
            parts = sorted(entry["ground_part"] for entry in pick["numbers"])
            adds = sorted(entry["each_facility_adds"] for entry in pick["numbers"])
            assert parts == [read["weaker_ground_part"], read["stronger_ground_part"]]
            assert adds == [read["weaker_each_facility_adds"], read["stronger_each_facility_adds"]]
            assert round(sum(entry["port_starts_with"] for entry in pick["numbers"]), 2) \
                == read["port_starts_with_both"]
            # The ground slots are shared out between the two, all of them.
            assert sum(entry["ground_slots_used"] for entry in pick["numbers"]) == best.ground_slots
        else:
            best = (strongest if order == "strongest" else purest)(bodies, economies[0])
            (entry,) = pick["numbers"]
            assert (entry["ground_part"], entry["each_facility_adds"]) \
                == (read["ground_part"], read["each_facility_adds"])
            if order == "strongest":
                assert entry["port_starts_with"] == read["port_starts_with"]
            else:
                assert (entry["port_start"] is not None) == read["port_starts_with_it"]
            assert entry["ground_slots_used"] == best.ground_slots
        body = pick["body"]
        assert body["id"] == best.body_ref and body["kind"] == best.kind
        assert pick["third_economies"] == read["third_economies"]
        assert (body["ground_slots"] or 0) == read["ground_slots"]
        assert read["asteroid_base_room"] == (body["has_rings"] and "Extraction" in economies)
        name, can_land, far, recorded = near.one(
            "SELECT name, is_landable, distance_from_arrival_ls, signals_complete FROM {s}.bodies "
            "WHERE body_pk = %s", int(body["id"]))
        assert (body["name"], body["is_landable"], body["distance_from_arrival_ls"], body["signals_recorded"]) \
            == (name, can_land, far, recorded is True)
        assert body["ground_slots_at_limit"] is False


def test_every_number_on_a_card_adds_up_from_its_own_items(near):
    seen = {"ways": 0, "modifiers": 0, "nested": 0, "starts": 0}
    for _economies, _order, _row, pick in every_pick(near):
        for entry in pick["numbers"]:
            assert entry["ways"]
            for way in entry["ways"]:
                total = round(way["base"] + sum(modifier["delta"] for modifier in way["modifiers"]), 2)
                assert way["value"] == max(FLOOR, total) and way["floored"] == (total < FLOOR)
                assert {"RB-0015", "RB-0017", "RB-0018", "RB-0019"} <= set(way["rule_ids"])
                # A nested port is not one of the catalogue's facilities.
                assert bool(way["facility_ids"]) == (way["where"] != "nested")
                assert all(modifier["delta"] in (0.4, -0.4) and modifier["pages"] for modifier in way["modifiers"])
                seen["ways"] += 1
                seen["modifiers"] += len(way["modifiers"])
                seen["nested"] += way["where"] == "nested"
            # "Each facility adds" quotes the best of the ways.
            top = max(way["value"] for way in entry["ways"])
            assert entry["each_facility_adds"] == top
            assert [way["best"] for way in entry["ways"]] == [way["value"] == top for way in entry["ways"]]
            on_ground = [way["value"] for way in entry["ways"] if way["where"] == "surface"]
            assert entry["ground_adds"] == (on_ground[0] if on_ground else None)
            start = entry["port_start"]
            if start is None:
                assert entry["port_starts_with"] == 0.0
            else:
                total = round(start["base"] + sum(modifier["delta"] for modifier in start["modifiers"]), 2)
                assert entry["port_starts_with"] == start["value"] == max(FLOOR, total)
                assert start["base"] == 1.0 and "RB-0012" in start["rule_ids"]
                seen["starts"] += 1
            # "Up to": the start, and a facility on each ground slot it is given.
            assert entry["ground_part"] == round(
                entry["port_starts_with"] + entry["ground_slots_used"] * (entry["ground_adds"] or 0.0), 2)
            # A range, where there is one, is around the number shown.
            if entry["if_reserve"] is not None:
                for figure in ("each_facility_adds", "port_starts_with", "ground_part"):
                    assert entry["if_reserve"]["low"][figure] <= entry[figure] <= entry["if_reserve"]["high"][figure]
    # The real systems exercise all of it.
    assert seen["ways"] > 100 and seen["modifiers"] > 20 and seen["nested"] > 0 and seen["starts"] > 20


def test_no_second_economy_is_marked_and_every_lower_one_is(near):
    """The top two tolerate each other (guide p. 69, 71): a mark is for an
    economy that could sit third or lower, against the port's top two."""
    places = set()
    for economies, order, _row, pick in every_pick(near):
        others = pick["also_at_that_port"]
        assert [other["value"] for other in others] == sorted((other["value"] for other in others), reverse=True)
        seconds = [other for other in others if other["place"] == "second"]
        assert len(seconds) <= 1
        for other in others:
            places.add(other["place"])
            if other["place"] == "second":
                assert order != "pair" and other is others[0] and other["marks"] == []
                continue
            against = [mark["against"] for mark in other["marks"]]
            assert against[:len(economies)] == list(economies) and other["economy"] not in against
            assert all(mark["colour"] in ("green", "yellow", "orange", "red") for mark in other["marks"])
            # Also against the one known to sit second, where there is one.
            assert against[len(economies):] == [second["economy"] for second in seconds]
        if order == "pair":
            assert {other["place"] for other in others} <= {"third_or_lower"}
            assert pick["third_economies"] == len(others)
        else:
            assert pick["third_economies"] == max(0, len(others) - 1)
    assert places == {"second", "second_or_lower", "third_or_lower"}


def test_room_is_the_systems_own(near):
    for row in ask(near, request(("Refinery",)))["results"]:
        room = row["card"]["room"]
        total, = near.one("SELECT source_body_count FROM {s}.systems WHERE id64 = %s", row["id64"])
        can_land, = near.one(
            "SELECT count(*) FROM {s}.bodies WHERE system_id64 = %s AND is_landable AND lifecycle_state = 'ACTIVE'",
            row["id64"])
        assert (room["bodies_known"], room["ground_slots"]) == (row["bodies_known"], row["ground_slots"])
        assert (room["bodies_total"], room["landable_bodies"]) == (total, can_land)
        low, high = orbital_range(row["bodies_known"])
        assert room["orbital_slots"] == {"low": low, "high": high} and room["orbital_min_bodies"] == 7
        without, = near.one(
            "SELECT count(*) FROM {s}.bodies WHERE system_id64 = %s AND is_landable "
            "AND lifecycle_state = 'ACTIVE' AND signals_complete IS NOT TRUE", row["id64"])
        assert room["landable_without_signals_recorded"] == without
        assert room["ground_slots_at_limit"] is False
    # Sol: 40 bodies known, 28 to land on, and no count from the game on record.
    room = card_of(near, SOL)["room"]
    assert (room["bodies_known"], room["bodies_total"], room["landable_bodies"], room["ground_slots"],
            room["orbital_slots"]) == (40, None, 28, 41, {"low": 46, "high": 62})


def test_the_warnings_are_the_guides_two_bugs(near):
    warned = set()
    for economies, _order, row, pick in every_pick(near, lambda economies, order: band(
            economies, order, reach_ly=500)):
        inputs = inputs_of(near, row["id64"])
        body = next(found for found in inputs.bodies if found.body_ref == pick["body"]["id"])
        expected = ["orbit_drift_star"] if body.kind in ("white_dwarf", "neutron_star", "black_hole") else []
        if body.in_binary_pair:
            expected.append("orbit_drift_pair")
        if "Agriculture" in economies and pick["body"]["is_landable"] is True and pick["body"]["ground_slots"] != 0:
            expected.append("planetary_farm_port_bug")
        assert pick["warnings"] == expected
        warned.update(expected)
    # Real picks show a pair of bodies and ground for a farm port.
    assert {"orbit_drift_pair", "planetary_farm_port_bug"} <= warned


def test_a_port_at_a_dead_star_carries_the_guides_warning(near):
    """No fixture system has a white dwarf, a neutron star or a black hole
    as its best body. The warning is checked on a real one all the same: the
    first such star among the fixture systems, as a card would show it were
    it the pick."""
    found = None
    for system_id64, in near.all("SELECT system_id64 FROM v3_state.economy_facts ORDER BY 1"):
        inputs = inputs_of(near, system_id64)
        for body in facts_for(inputs):
            if body.kind in ("white_dwarf", "neutron_star", "black_hole"):
                found = find_card._pick(("Tourism",), inputs, body)
                break
        if found:
            break
    assert found is not None
    assert found["warnings"] == ["orbit_drift_star"]
    # Such a star gives a port High Tech and Tourism (RB-0010); nothing about
    # a star is called unknown.
    (entry,) = found["numbers"]
    assert entry["port_start"] is not None
    assert [other["economy"] for other in found["also_at_that_port"]] == ["HighTech"]
    assert found["unknowns"] == []


# -- the rules a page cites --------------------------------------------------------------------


@pytest.mark.parametrize("economies, order", EVERY_ORDER[:3] + EVERY_ORDER[-2:])
def test_every_rule_a_card_cites_is_explained_with_the_answer(near, economies, order):
    response = ask(near, request(economies, order))
    cited = set()
    for row in response["results"]:
        for pick in row["card"]["picks"]:
            for entry in pick["numbers"]:
                cited.update(rule_id for way in entry["ways"] for rule_id in way["rule_ids"])
                cited.update((entry["port_start"] or {}).get("rule_ids", ()))
            cited.update(rule_id for other in pick["also_at_that_port"] for rule_id in other["rule_ids"])
            if pick["also_at_that_port"]:
                cited.add("RB-0021")
            if pick["body"]["kind"] in ("earth_like_world", "water_world"):
                cited.add("RB-0023")
    assert cited and set(response["rules"]) == cited
    for rule_id, told in response["rules"].items():
        assert told["id"] == rule_id and told["title"] == rule(rule_id).title
        assert told["statement"] == rule(rule_id).statement and told["pages"] == list(rule(rule_id).pages)
    assert response["guide_pages"] == {name: list(pages) for name, pages in find_card.GUIDE_PAGES.items()}
    assert (response["guide_pages"]["third_economies"], response["guide_pages"]["orbit_drift"],
            response["guide_pages"]["planetary_farm_port_bug"], response["guide_pages"]["first_port"]) == (
        [72], [93], [88, 93], [65])
    json.dumps(response)


# -- no economy: the nearest first, and the two strongest economies ---------------------------


def nearest_the_slow_way(galaxy, *, radius=250.0, reach=250) -> list[tuple]:
    hidden = {row[0] for row in galaxy.all(
        "SELECT system_id64 FROM v3_state.system_state "
        "WHERE population > 0 OR stations_updated_at >= now() - interval '30 days'")}
    in_reach = dict(galaxy.all("SELECT system_id64, within_250 FROM v3_state.system_reach"))
    searchable = {row[0] for row in galaxy.all("SELECT system_id64 FROM v3_app.system_search")}
    found = []
    for system_id64, bodies_known, x_ly, y_ly, z_ly in galaxy.all(
            "SELECT system_id64, bodies_known, x_ly, y_ly, z_ly FROM v3_state.economy_facts"):
        distance = math.dist((x_ly, y_ly, z_ly), (0.0, 0.0, 0.0))
        if (distance > radius or system_id64 in hidden or system_id64 not in searchable
                or system_id64 in FAKE_SYSTEMS or system_id64 not in in_reach
                or (reach == 250 and not in_reach[system_id64])):
            continue
        found.append((system_id64, bodies_known, round(distance, 2)))
    return sorted(found, key=lambda row: (row[2], row[0]))


def test_with_no_economy_the_systems_near_a_point_are_listed_nearest_first(near, monkeypatch):
    search = find_economy.prepare(NO_ECONOMY)
    assert (search.order, search.economies, search.column) == ("nearest", (), "")
    assert find_economy.prepare({**NO_ECONOMY, "order": "nearest"}).order == "nearest"
    page, _ = find_economy.page_query(search)
    # No number to pass, and none to sort by.
    assert "] > 0" not in page and "NULL::bigint AS number" in page
    assert page.count("ORDER BY") == 3 and "number DESC" not in page
    assert page.rstrip().split("\n")[-2] == "ORDER BY k.distance ASC, k.system_id64 ASC"
    count, _ = find_economy.count_query(search)
    assert "] > 0" not in count and "LIMIT 1001" in count
    # With an economy, the number has to be above 0.
    assert "f.strongest[6] > 0" in find_economy.page_query(find_economy.prepare(request(("Refinery",))))[0]

    response = ask(near, NO_ECONOMY)
    expected = nearest_the_slow_way(near)
    assert [(row["id64"], row["bodies_known"], row["distance"]) for row in response["results"]] == expected
    assert {row["id64"] for row in response["results"]} == NEAR_SOL - {SOL}
    assert [row["distance"] for row in response["results"]] == [82.53, 83.57, 123.06, 139.45]
    assert (response["order"], response["economies"], response["total"]) == ("nearest", [], len(expected))
    for row in response["results"]:
        assert (row["order_number"], row["best_body"], row["level_with_previous"]) == (None, None, None)
    # One page after another, and the body filters, as for any search.
    pages = [ask(near, {**NO_ECONOMY, "size": 1, "from": start})["results"][0]["id64"] for start in range(4)]
    assert pages == [row[0] for row in expected]
    closer = ask(near, {**NO_ECONOMY, "radius_ly": 100.0})
    assert [row["id64"] for row in closer["results"]] == [row[0] for row in nearest_the_slow_way(near, radius=100.0)]
    assert closer["count"] == 2
    none = ask(near, {**NO_ECONOMY, "body_filters": {"landable_count": {"min": 30_000}}})
    assert (none["results"], none["total"]) == ([], 0)
    # The route gives the same answer, and takes it for a valid one.
    status, body, asked = post(monkeypatch, {"economies": [], "reference_coords": AT_SOL, "radius_ly": 250},
                               response)
    assert status == 200 and body == json.loads(json.dumps(response))
    assert (asked[0][0]["economies"], asked[0][0]["order"], asked[0][0]["radius_ly"]) == ([], None, 250.0)


def test_with_no_economy_a_card_shows_the_systems_two_strongest_economies(near):
    """The two economies whose best body stands highest in the Strongest
    order, and every other that stands level with the second; ones that
    stand level are level, in the order of ECONOMIES."""
    # Sol, by hand: Persephone's Extraction, up to 7.4 (above); then High
    # Tech, whose facilities gain 0.4 from Persephone's geological signals:
    # five at 1.2 make 6.0. Tourism gains the same and stands level with it,
    # so it is shown too.
    card = card_of(near, SOL)
    assert [(pick["economies"], pick["body"]["name"], pick["numbers"][0]["ground_part"], pick["level_with_previous"])
            for pick in card["picks"]] == [(["Extraction"], "Persephone", 7.4, False),
                                           (["HighTech"], "Persephone", 6.0, False),
                                           (["Tourism"], "Persephone", 6.0, True)]
    assert card["also_level"] == []
    for response in (ask(near, NO_ECONOMY), ask(near, band((), reach_ly=500))):
        assert response["results"]
        for row in response["results"]:
            card = row["card"]
            assert card["in_step"] is True
            bodies = body_facts_of(near, row["id64"])
            ranked = sorted(
                ((strongest_key(strongest(bodies, economy), economy), -position, economy)
                 for position, economy in enumerate(ECONOMIES) if strongest(bodies, economy) is not None),
                reverse=True)
            shown = ranked[:2] + [entry for entry in ranked[2:] if entry[0] == ranked[1][0]]
            assert [pick["economies"] for pick in card["picks"]] == [[economy] for _, _, economy in shown]
            for (key, _, economy), pick in zip(shown, card["picks"], strict=True):
                assert pick["body"]["id"] == strongest(bodies, economy).body_ref
                (entry,) = pick["numbers"]
                assert (entry["ground_part"], entry["each_facility_adds"]) == key[:2]
            assert [pick["level_with_previous"] for pick in card["picks"]] == [
                position > 0 and key == shown[position - 1][0] for position, (key, _, _) in enumerate(shown)]
            assert card["also_level"] == []
    # Across the band the number is the system's ground slots, and a card is in step with it.
    for row in ask(near, band((), reach_ly=500))["results"]:
        assert row["order_number"] == row["ground_slots"] == row["card"]["room"]["ground_slots"]


# -- what put a system below the one before it ---------------------------------------------------

ROOM_STEPS = ("ground_slots", "asteroid_base_room")


def told_of(above: dict, here: dict) -> str | None:
    """From the steps read back out of two results' numbers: level on the
    rules where every step but room is the same."""
    rules_above = {name: value for name, value in above["best_body"].items() if name not in ROOM_STEPS}
    rules_here = {name: value for name, value in here["best_body"].items() if name not in ROOM_STEPS}
    if rules_above != rules_here:
        return None
    if above["best_body"]["ground_slots"] != here["best_body"]["ground_slots"]:
        return "ground_slots"
    if above["best_body"]["asteroid_base_room"] != here["best_body"]["asteroid_base_room"]:
        return "asteroid_base"
    return "bodies_known" if above["bodies_known"] != here["bodies_known"] else "level"


@pytest.mark.parametrize("economies, order", EVERY_ORDER)
def test_each_result_says_what_put_it_below_the_one_before(near, economies, order):
    for ask_for in (request(economies, order), band(economies, order, reach_ly=500)):
        results = ask(near, ask_for)["results"]
        assert results[0]["level_with_previous"] is None
        for above, here in zip(results, results[1:], strict=False):
            assert here["level_with_previous"] == told_of(above, here)
        # The first of a later page is measured against the last of the page before.
        for start in range(1, len(results)):
            (alone,) = ask(near, {**ask_for, "size": 1, "from": start})["results"]
            assert alone["id64"] == results[start]["id64"]
            assert alone["level_with_previous"] == results[start]["level_with_previous"]
            assert alone["card"] == results[start]["card"]


def test_real_systems_level_on_the_rules_are_parted_by_their_known_bodies(near):
    """High Tech by Purest, near Sol: the second and third systems' best
    bodies are level on the rules, and in room, with the one before each. The
    count of known bodies decides."""
    results = ask(near, request(("HighTech",), "purest"))["results"]
    assert [row["level_with_previous"] for row in results][:3] == [None, "bodies_known", "bodies_known"]
    for above, here in zip(results[:2], results[1:3], strict=True):
        assert above["best_body"] == here["best_body"] and above["bodies_known"] > here["bodies_known"]


class Row(dict):
    """A search's row as ``level_with_previous`` reads it."""


@pytest.mark.parametrize("order, steps, key, lower", [
    ("strongest", find_numbers.STRONGEST_STEPS, (4.0, 0.8, -1, 1.0), (4.0, 0.8, -1, 0.6)),
    ("purest", find_numbers.PUREST_STEPS, (-1, True, 4.0, 0.8), (-1, True, 4.0, 0.4)),
    ("pair", find_numbers.PAIR_STEPS, (-1, (2.4, 3.2), 0.8, 1.2, 1.0), (-1, (2.4, 3.2), 0.8, 1.2, 0.6)),
])
def test_what_decided_is_read_from_the_two_numbers(order, steps, key, lower):
    """Two numbers of the same order, made from keys that differ in one
    step at a time."""
    economies = ["Extraction"] if order != "pair" else ["Extraction", "Refinery"]
    search = find_economy.prepare(request(economies, None if order == "pair" else order))

    def row(room=(5, True), known=20, rules=key) -> Row:
        return Row(number=find_numbers.pack((*rules, room), steps), bodies_known=known)

    def told(here: Row, above: Row | None):
        return find_economy.level_with_previous(search, here, above)

    assert told(row(), None) is None
    assert told(row(room=(4, True)), row()) == "ground_slots"
    assert told(row(room=(5, False)), row()) == "asteroid_base"
    # Fewer ground slots is said before the rings.
    assert told(row(room=(4, False)), row()) == "ground_slots"
    assert told(row(known=19), row()) == "bodies_known"
    assert told(row(), row()) == "level"
    # The rules themselves put it lower: nothing to say.
    assert told(row(rules=lower), row()) is None
    assert find_numbers.rules_part(row(rules=lower)["number"]) < find_numbers.rules_part(row()["number"])
    assert find_numbers.room_part(row(room=(4, False))["number"]) == (4, False)
    # An order that is not of best bodies has no such thing.
    nearest = find_economy.prepare(NO_ECONOMY)
    assert find_economy.level_with_previous(nearest, Row(number=None, bodies_known=3),
                                            Row(number=None, bodies_known=3)) is None


def test_every_order_ends_with_the_same_four_bits_of_room():
    for steps in (find_numbers.STRONGEST_STEPS, find_numbers.PUREST_STEPS, find_numbers.PAIR_STEPS):
        assert steps[-2:] == ((1, 0, 3), (1, 0, 1))
        assert sum(bits for _, _, bits in steps[-2:]) == find_numbers.ROOM_BITS


def test_two_systems_given_the_same_number_are_level(pi, tmp_path):  # noqa: F811
    """As tests/test_find_economy.py does for the order: the real systems
    near Sol are never level in everything, so one is given another's number
    and count of bodies."""
    filled(pi, tmp_path)
    before = ask(pi, request(("Refinery",)))["results"]
    assert all(row["level_with_previous"] is None for row in before)
    above, below = before[0], before[1]
    pi.connection.execute(
        "UPDATE v3_state.economy_facts SET strongest = other.strongest, bodies_known = other.bodies_known "
        "FROM v3_state.economy_facts other WHERE other.system_id64 = %s AND economy_facts.system_id64 = %s",
        (above["id64"], below["id64"]))
    results = ask(pi, request(("Refinery",)))["results"]
    first, second = (row for row in results if row["id64"] in (above["id64"], below["id64"]))
    assert results.index(second) == results.index(first) + 1
    # Level in every way Find can measure: the nearer is listed first.
    assert (first["level_with_previous"], second["level_with_previous"]) == (None, "level")
    assert first["distance"] < second["distance"]
    # The one given another's number has a card worked out from its own
    # bodies, which says its place is not up to date.
    by_id = {row["id64"]: row for row in results}
    assert by_id[above["id64"]]["card"]["in_step"] is True
    assert by_id[below["id64"]]["card"]["in_step"] is False


def test_a_card_says_when_the_galaxy_tables_have_moved_on(pi, tmp_path):  # noqa: F811
    """Between a galaxy update and the scoring that follows it, a system's
    rows are newer than its place in the list. Its card is worked out from
    the rows as they are, and says its place is not up to date."""
    filled(pi, tmp_path)
    before = ask(pi, request(("Refinery",)))["results"]
    assert all(row["card"]["in_step"] for row in before)
    changed = before[0]
    body_pk = int(changed["card"]["picks"][0]["body"]["id"])
    # The body Refinery was best at can no longer be landed on.
    pi.connection.execute(
        f"UPDATE {pi.schema}.bodies SET is_landable = false WHERE body_pk = %s", (body_pk,))
    after = {row["id64"]: row for row in ask(pi, request(("Refinery",)))["results"]}
    assert after[changed["id64"]]["order_number"] == changed["order_number"]
    assert after[changed["id64"]]["card"]["in_step"] is False
    assert after[changed["id64"]]["card"]["picks"][0]["body"]["id"] != str(body_pk)
    for system_id64, row in after.items():
        if system_id64 != changed["id64"]:
            assert row["card"]["in_step"] is True
    # Listed nearest first there is no number to compare, but the ground
    # slots the row has are no longer the system's.
    nearest = {row["id64"]: row for row in ask(pi, NO_ECONOMY)["results"]}
    assert nearest[changed["id64"]]["card"]["in_step"] is False
    assert nearest[changed["id64"]]["ground_slots"] > nearest[changed["id64"]]["card"]["room"]["ground_slots"]


# -- bounds ------------------------------------------------------------------------------------


def test_a_page_bigger_than_any_page_of_the_site_comes_without_cards(near):
    assert find_economy.CARDS_PAGE_MAX == 50
    with_cards = ask(near, request(("Refinery",), size=50))
    without = ask(near, request(("Refinery",), size=51))
    assert [row["id64"] for row in with_cards["results"]] == [row["id64"] for row in without["results"]]
    assert all(row["card"] is not None for row in with_cards["results"]) and with_cards["rules"]
    assert all(row["card"] is None for row in without["results"]) and without["rules"] == {}


def test_one_system_whose_card_cannot_be_made_does_not_take_the_page(near, monkeypatch, caplog):
    whole = ask(near, request(("Refinery",)))["results"]
    odd = whole[1]["id64"]
    real, cards_for, the_odd_one = find_card.build_card, find_economy.cards_for, []

    def breaks_on_one(economies, order, rows, **stored):
        if rows is the_odd_one[0]:
            raise ValueError("an odd system")
        return real(economies, order, rows, **stored)

    def remembering(search, rows, galaxy, totals):
        the_odd_one[:] = [galaxy[odd]]
        return cards_for(search, rows, galaxy, totals)

    monkeypatch.setattr(find_card, "build_card", breaks_on_one)
    monkeypatch.setattr(find_economy, "cards_for", remembering)
    with caplog.at_level("WARNING"):
        results = ask(near, request(("Refinery",)))["results"]
    assert [row["id64"] for row in results] == [row["id64"] for row in whole]
    assert [row["card"] is None for row in results] == [row["id64"] == odd for row in results]
    assert [row["card"] for row in results if row["id64"] != odd] \
        == [row["card"] for row in whole if row["id64"] != odd]
    assert f"no card for system {odd}: ValueError: an odd system" in caplog.text


def test_a_page_that_reads_no_bodies_counts_them_as_find_does(near):
    """The Map and a shared link take the count from a statement; Find counts the
    bodies it has read, and stores that."""
    counted = dict(near.all(f"SELECT s.id64, {known_bodies_sql('{s}', 's.id64')} FROM {{s}}.systems s"))
    stored = dict(near.all("SELECT system_id64, bodies_known FROM v3_state.economy_facts"))
    assert stored and {system: counted[system] for system in stored} == stored
    # Not the number of rows: some of these are the empty points that pairs circle.
    assert any(rows > counted[system] for system, rows in near.all("SELECT id64, loaded_body_count FROM {s}.systems"))


def test_a_system_with_no_known_bodies_has_a_card_with_no_picks():
    card = find_card.build_card((), "nearest", SystemRows(), stored_bodies_known=0, stored_ground_slots=0)
    assert card == {
        "picks": [], "also_level": [], "in_step": True,
        "room": {"bodies_known": 0, "bodies_total": None, "landable_bodies": 0, "ground_slots": 0,
                 "ground_slots_at_limit": False, "orbital_slots": None, "orbital_min_bodies": 7,
                 "landable_without_signals_recorded": 0},
    }
    # No rows, though the facts say there were bodies: not in step.
    assert find_card.build_card((), "nearest", SystemRows(), stored_bodies_known=3)["in_step"] is False
    assert find_card.rule_ids_of(card) == set()


# -- the page's words -----------------------------------------------------------------------

WEB = Path(__file__).resolve().parents[1] / "apps" / "web" / "src" / "lib" / "features" / "explore"


def test_the_page_has_words_for_everything_a_card_can_name():
    """Find's page writes a card out in words (economy-words.ts, and
    words/facilities.ts for what can be built). A kind of
    body, a bonus or penalty of the rulebook or a facility that it has no
    words for would be shown to a player as a code."""
    words = (WEB / "economy-words.ts").read_text(encoding="utf-8")
    words += (WEB.parents[1] / "words" / "facilities.ts").read_text(encoding="utf-8")
    kinds = typing.get_args(engine.BodyKind)
    conditions = {condition["condition"]
                  for economy in rule("RB-0018").value["economies"].values()
                  for direction in ("boosts", "decreases")
                  for condition in economy.get(direction, ())}
    facilities = {facility_id for places in best_facilities().values()
                  for ids in places.values() for facility_id in ids}
    assert len(kinds) == 15 and len(conditions) >= 15 and len(facilities) >= 20
    without_words = [name for name in (*kinds, *sorted(conditions), *sorted(facilities))
                     if f"\n  {name}:" not in words]
    assert without_words == []


def test_the_page_never_asks_for_a_page_too_big_for_cards():
    """Cards come only with a page of ``CARDS_PAGE_MAX`` systems or fewer.
    The page's biggest page must be no bigger: on a bigger one every result
    would lose its card, and the page would say its details could not be
    worked out."""
    text = (WEB / "ranking-state.ts").read_text(encoding="utf-8")
    (biggest,) = re.findall(r"^export const PAGE_SIZE_MAX = (\d+);$", text, flags=re.MULTILINE)
    assert int(biggest) <= find_economy.CARDS_PAGE_MAX


def _literals(annotation: typing.Any) -> set[str]:
    """Every value a field's ``Literal`` allows, through ``Optional`` and
    ``list``."""
    if typing.get_origin(annotation) is typing.Literal:
        return set(typing.get_args(annotation))
    return set().union(*(_literals(inner) for inner in typing.get_args(annotation)))


def test_the_page_has_words_for_every_name_a_card_can_carry():
    """Besides kinds of body, bonuses and facilities, an answer carries
    names from fixed lists: a way of adding to a port, a colour of the
    guide's table, a place among a port's economies, a warning, a thing not
    known, what put a system below the one before it, and an order. One the
    page had no words for would be shown as a code, or left out."""
    words = (WEB / "economy-words.ts").read_text(encoding="utf-8")

    def of(model: type, field: str) -> set[str]:
        found = _literals(model.model_fields[field].annotation)
        assert found, (model.__name__, field)
        return found

    # Each of these is a key of a table of words in the page's file.
    keyed = {
        "ways": of(models.CardWay, "where"),
        "colours": of(models.CardMark, "colour"),
        "places": of(models.CardOtherEconomy, "place"),
        "levels": of(models.EconomySearchRow, "level_with_previous"),
        "orders": of(models.EconomySearchResponse, "order"),
        # Signals are said in a sentence of their own, in "Why here?".
        "unknowns": of(models.CardPick, "unknowns") - {"signals"},
    }
    assert {name: len(found) for name, found in keyed.items()} == {
        "ways": 3, "colours": 4, "places": 3, "levels": 4, "orders": 5, "unknowns": 3}
    # The two orders a member picks from have their words where they are picked.
    picked = (WEB / "EconomyPicker.svelte").read_text(encoding="utf-8")
    without_words = sorted(f"{group}: {name}" for group, found in keyed.items()
                           for name in found if f"\n  {name}:" not in words
                           and not (group == "orders" and f"\n    {name}: '" in picked))
    assert without_words == []
    # Each of these has a sentence of its own, chosen by its name.
    named = of(models.CardPick, "warnings") | {"signals"}
    assert len(named) == 4
    not_named = sorted(name for name in named if f"'{name}'" not in words)
    assert not_named == []
