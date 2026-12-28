"""Planets that can be landed on today and whose record is from before that
(shared_contracts/landable.py).

The rule by itself runs on real planets. Then one whole system of Spansh's
(tests/fixtures/old_landable) goes through the nightly work into the database, and
everything that says whether a body can be landed on has to say the same: Plan, the
System page, Find's facts with the count its filter uses, Find's card, and Haul's
guess at which body a station is on.

The database tests run on PostgreSQL 18 with every migration applied; they need
RATINGS_V4_VALIDATION_DATABASE_URL, like the others.
"""
from __future__ import annotations

from datetime import datetime, timedelta
import json
from pathlib import Path

from edfinder_api import find_card
from edfinder_api.exobiology import rules as exobiology
from edfinder_api.find_numbers import COUNT_COLUMNS
from edfinder_api.haul import which_body
from edfinder_api.routers import plan, v3
from shared_contracts.landable import LANDABLE_TOLD_RIGHT, SOLID_CLASSES, as_of_today
from spansh_delta import economy_facts as facts
from spansh_delta import speed_trial
from tests.helpers.system_bodies import rows_of
from tests.test_atmosphere_and_pressure import ask, stored_bodies
from tests.test_find_economy import ask as find
from tests.test_galaxy_scores import template  # noqa: F401
from tests.test_galaxy_update import SOL, run
from tests.test_reach import inhabit, pi, waiting, work_out  # noqa: F401

RECORD = json.loads((Path(__file__).parent / "fixtures/old_landable/col-285-sector-ga-u-a5-0.json")
                    .read_text(encoding="utf-8"))["system"]
NAME, ID64 = RECORD["name"], RECORD["id64"]
# 1, 2, 4 and 5: last scanned in August 2021, under thin air. 3 is one like them that
# was scanned again since. 6, 7 and 8 have more air than one can land in.
BY_THE_RECORD = {f"{NAME} 3"}
TODAY = {f"{NAME} {number}" for number in (1, 2, 3, 4, 5)}


def planet(name: str, **changed) -> dict:
    """One of the system's planets as the readers have it from the database."""
    (body,) = [each for each in RECORD["bodies"] if each["name"] == f"{NAME} {name}"]
    row = stored_bodies(RECORD)[body["name"]]
    return {"is_landable": row["is_landable"], "source_updated_at": row["source_updated_at"],
            "body_class": row["body_class"], "atmosphere": body.get("atmosphereType"), **changed}


# -- the rule --------------------------------------------------------------------------


def test_an_old_no_under_thin_air_is_a_yes_today_and_says_so():
    old, again = as_of_today(planet("1")), as_of_today(planet("3"))
    assert (planet("1")["is_landable"], old["is_landable"], old["landable_by_todays_rules"]) == (False, True, True)
    # Its neighbour was scanned again in 2024: the record itself says yes.
    assert (planet("3")["is_landable"], again["is_landable"], again["landable_by_todays_rules"]) == (True, True, False)
    # Nothing else of the row changes.
    assert {**old, "is_landable": False} == {**planet("1"), "landable_by_todays_rules": True}


def test_every_other_no_stands():
    def said(**changed) -> tuple:
        row = as_of_today(planet("1", **changed))
        return row["is_landable"], row["landable_by_todays_rules"]

    before = LANDABLE_TOLD_RIGHT - timedelta(seconds=1)
    assert said(source_updated_at=before) == (True, True)
    # From that day on the game says it as it is.
    assert said(source_updated_at=LANDABLE_TOLD_RIGHT) == (False, False)
    assert said(source_updated_at=None) == (False, False)
    # More air than one can land in; "hot thin" air, where most cannot; no air at all.
    for air in ("Neon-rich", "Thick Argon", "Helium", "Hot thin Carbon dioxide", "No atmosphere", None):
        assert said(atmosphere=air) == (False, False), air
    for kind in ("Water world", "Ammonia world", "Earth-like world", "Class I gas giant", None):
        assert said(body_class=kind) == (False, False), kind
    for kind in SOLID_CLASSES:
        assert said(body_class=kind) == (True, True), kind
    # What is not known stays not known.
    assert said(is_landable=None) == (None, False)


def test_the_day_is_the_one_exobiology_goes_by():
    assert exobiology.LANDABLE_TOLD_RIGHT == LANDABLE_TOLD_RIGHT == datetime.fromisoformat("2022-11-29T00:00:00+00:00")


def test_a_build_on_the_ground_can_be_on_such_a_planet():
    places = {place.name: place.landable for place in which_body.places(rows_of(RECORD))}
    assert {name for name, can_land in places.items() if can_land} == TODAY


# -- every reader says the same --------------------------------------------------------


def nightly(pi, tmp_path) -> None:  # noqa: F811
    """The system comes in the night's file; Sol, 308 ly away, is inhabited."""
    inhabit(pi, SOL, 0, 0, 0)
    work_out(pi)
    run(pi, tmp_path, [*pi.records.values(), RECORD])
    waiting(pi)


def test_plan_the_system_page_and_finds_facts_agree(pi, tmp_path):  # noqa: F811
    nightly(pi, tmp_path)
    # The stored rows are as Spansh has them.
    assert {row[0] for row in pi.all(
        "SELECT name FROM {s}.bodies WHERE system_id64 = %s AND is_landable", ID64)} == BY_THE_RECORD

    in_plan = {body.name: body for body in ask(pi, lambda pool: plan.bodies(str(ID64), pool)).bodies}
    on_the_page = {body.name: body for body in ask(pi, lambda pool: v3.bodies(str(ID64), pool))}
    for shown in (in_plan, on_the_page):
        assert {name for name, body in shown.items() if body.is_landable} == TODAY
        assert {name for name, body in shown.items() if body.landable_by_todays_rules} == TODAY - BY_THE_RECORD
        # The day of its own scan, and not of the last visit to the system.
        assert shown[f"{NAME} 1"].source_updated_at == "2021-08-31T17:21:19+00:00"
        assert shown[f"{NAME} 3"].source_updated_at == "2024-07-07T09:19:14+00:00"

    # Plan offers ground slots there, and Find counts the same ones.
    slots = {name: body.predicted_surface_slots for name, body in in_plan.items() if body.is_landable}
    assert all(slots.values()) and sum(slots.values()) == 28
    landable_count, ground_slots = pi.one(
        "SELECT landable_count, ground_slots FROM v3_state.economy_facts WHERE system_id64 = %s", ID64)
    assert (landable_count, ground_slots) == (5, 28)
    # Find's row goes by the records; nothing reads its landable count but this.
    assert pi.one("SELECT landable_count FROM v3_app.system_search WHERE system_id64 = %s", ID64) == (1,)


def test_the_stations_read_of_the_bodies_has_what_both_its_readers_need(pi, tmp_path):  # noqa: F811
    """A station with no body in the file is put at the bodies it can be at
    (the system map), from one read of the system's bodies. That read serves
    this rule and the orbits alike, so it has to have the columns of both. The
    system has no station of its own: the row is only what makes the route read."""
    nightly(pi, tmp_path)
    asked = {"station_pk": 1, "body_pk": None, "is_fleet_carrier": False, "lifecycle_state": "ACTIVE",
             "distance_from_arrival_ls": 276.48, "source_updated_at": datetime.fromisoformat("2021-08-31T17:21:19+00:00"),
             "station_type": "planetary_port"}
    found = ask(pi, lambda pool: v3._could_be_at(pool, pi.schema, ID64, [asked]))
    names = {str(key): name for key, name in pi.all("SELECT body_pk, name FROM {s}.bodies WHERE system_id64 = %s", ID64)}
    # Where the first planet was on the day of its scan: a planet whose record
    # says that nobody can land there.
    assert [names[key] for key in found[1]] == [f"{NAME} 1"]


def test_find_shows_and_filters_by_what_can_be_landed_on_today(pi, tmp_path):  # noqa: F811
    nightly(pi, tmp_path)
    near = {"reference_coords": RECORD["coords"], "radius_ly": 10.0, "reach_ly": 500, "economies": ["Extraction"]}
    (found,) = find(pi, {**near, "body_filters": {"landable_count": {"min": 5}}})["results"]
    assert (found["id64"], found["landable_count"], found["ground_slots"]) == (ID64, 5, 28)
    card = found["card"]
    assert (card["room"]["landable_bodies"], card["room"]["ground_slots"], card["in_step"]) == (5, 28, True)
    # The body it says to build at is one of the four, and it says how it knows.
    (pick,) = card["picks"]
    assert pick["body"]["name"] in TODAY - BY_THE_RECORD
    assert (pick["body"]["is_landable"], pick["body"]["landable_by_todays_rules"],
            pick["body"]["source_updated_at"][:4]) == (True, True, "2021")
    assert find(pi, {**near, "body_filters": {"landable_count": {"max": 4}}})["results"] == []


def test_while_the_facts_are_still_the_old_ones_the_card_says_it_is_out_of_step(pi, tmp_path):  # noqa: F811
    """A refill takes about a week on the Pi. Until it comes to a system, Find's row
    has the old numbers and the card, worked out when it is shown, the new ones."""
    nightly(pi, tmp_path)
    pi.connection.execute("UPDATE v3_state.economy_facts SET landable_count = 1, ground_slots = 6 "
                          "WHERE system_id64 = %s", (ID64,))
    near = {"reference_coords": RECORD["coords"], "radius_ly": 10.0, "reach_ly": 500, "economies": []}
    (found,) = find(pi, near)["results"]
    assert (found["landable_count"], found["card"]["room"]["landable_bodies"], found["card"]["in_step"]) == (1, 5, False)
    # The fill comes to it like to any other.
    report = facts.FactsReport()
    facts.changed(pi.connection, pi.schema, [ID64], report)
    (found,) = find(pi, near)["results"]
    assert (report.changed, found["landable_count"], found["card"]["in_step"]) == (1, 5, True)


def test_a_system_of_new_records_is_as_it_was(pi, tmp_path):  # noqa: F811
    nightly(pi, tmp_path)
    counts = ", ".join(COUNT_COLUMNS)
    for system_id64 in pi.records:
        rows = speed_trial.read(pi.connection, pi.schema, [system_id64])[system_id64]
        assert not any(body["landable_by_todays_rules"] for body in rows.bodies)
        stored = pi.one(f"SELECT {counts} FROM v3_state.economy_facts WHERE system_id64 = %s", system_id64)
        assert stored in (None, pi.one(f"SELECT {counts} FROM v3_app.system_search WHERE system_id64 = %s",
                                       system_id64))
        assert find_card.system_card(rows)["room"]["landable_bodies"] == sum(
            1 for body in rows.bodies if body["is_landable"])
