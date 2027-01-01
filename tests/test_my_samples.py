"""What a member carries unsold and has sold (edfinder_api/exobiology/my_samples.py),
and what they have sampled already on the target list.

The journal lines are real ones, most of them CHANGED to another time, planet
or species (tests/helpers/my_journal.py says how). No database: what
PostgreSQL chooses is checked in tests/test_my_samples_database.py.
"""
from __future__ import annotations

import asyncio
from dataclasses import replace
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import uuid

import asyncpg
import httpx
import pytest
from fastapi import FastAPI

os.environ.setdefault("CORS_ORIGINS", "https://exobiology-test.invalid")

from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.exobiology import my_samples, on_map, rules, targets  # noqa: E402
from edfinder_api.routers import exobiology as targets_route  # noqa: E402
from edfinder_api.routers import exobiology_samples as route  # noqa: E402
from tests.helpers import exobiology_systems as real, my_flights as f, my_journal as j  # noqa: E402
from tests.helpers.eddn_bodies import line as body_line  # noqa: E402
from tests.test_journal_holes import AFTER, BEFORE  # noqa: E402

FIXTURE = Path(__file__).resolve().parents[1] / "apps/web/cypress/fixtures/journeys/exobiology-my-samples.json"
DIED_FIXTURE = FIXTURE.with_name("exobiology-my-samples-died.json")
TWICE_FIXTURE = FIXTURE.with_name("exobiology-my-samples-died-twice.json")
MAP_FIXTURE = FIXTURE.with_name("exobiology-my-samples-on-map.json")
DAY = "2026-12-{:02}T12:00:00Z".format


def carried(*lines) -> my_samples.Carried:
    return my_samples.carried(j.rows(list(lines)))


def on_board(*lines) -> list[tuple[str, str]]:
    """The species and the planet of each sample left."""
    return [(my_samples.PRICES[one.species]["name"], one.body_id) for one in carried(*lines).samples]


def view(*lines, lived_in=()) -> my_samples.View:
    (found,) = my_samples.views(j.read_from({j.FIRST: list(lines)}, frozenset(lived_in)))
    return found


# -- sold, and never seen here -----------------------------------------------------------


def unseen(*lines) -> list[tuple[str, int]]:
    return [(one.sold_at.strftime("%d %H:%M"), one.samples) for one in carried(*lines).unseen]


TWO, ONE = ["Stratum Tectonicas", "Stratum Tectonicas"], ["Stratum Tectonicas"]


def test_a_real_sale_with_none_of_its_samples_here_says_so():
    # Both files have the sale, and no line of the sampling.
    for name, samples in (("eddi-sales-scans-and-deaths", 60), ("eddi-journal-samples", 2)):
        found = (Path(__file__).parent / "fixtures/journal" / f"{name}.jsonl").read_text(encoding="utf-8")
        lines = [json.loads(line) for line in found.splitlines() if line]
        assert [one.samples for one in carried(*lines).unseen] == [samples]


def test_a_member_whose_journals_are_whole_is_told_nothing():
    assert all(view.unseen == () or view.unseen == [] for view in my_samples.views(j.read_from(j.STORY)))


@pytest.mark.parametrize("lines, said", [
    ([j.sampled(ONE[0], j.YU_P_D4, DAY(1)), j.sale(TWO, DAY(2))], [("02 12:00", 1)]),
    ([j.sampled("Frutexa Acus", j.YU_P_D4, DAY(1)), j.sale(ONE, DAY(2))], [("02 12:00", 1)]),
    # Begun here, and finished where nothing was sent from.
    ([j.sampled(ONE[0], j.YU_P_D4, DAY(1), "Log"), j.sale(ONE, DAY(2))], [("02 12:00", 1)]),
    # Taken after the sale it is said to be in.
    ([j.sale(ONE, DAY(2)), j.sampled(ONE[0], j.YU_P_D4, DAY(3))], [("02 12:00", 1)]),
    # One after the other on one visit, and on two.
    ([j.sale(ONE, DAY(2)), j.sale(TWO, "2026-12-02T12:05:00Z")], [("02 12:00", 3)]),
    ([j.sale(ONE, DAY(2)), j.sale(TWO, DAY(3))], [("02 12:00", 1), ("03 12:00", 2)]),
    ([j.sampled(ONE[0], j.YU_P_D4, DAY(1)), j.sale(ONE, DAY(2)), j.sale(ONE, "2026-12-02T12:05:00Z")], [("02 12:00", 1)]),
    # What a death took is in no sale after it.
    ([j.sampled(ONE[0], j.YU_P_D4, DAY(1)), j.changed(j.DIED, "2026-12-25T00:00:00Z"), j.sale(ONE, DAY(26))], [("26 12:00", 1)]),
    ([j.sampled(ONE[0], j.YU_P_D4, DAY(25)), j.changed(j.DIED, DAY(26)), j.sampled(ONE[0], j.WU_F_A2, DAY(27)), j.sale(TWO, DAY(28))],
     [("28 12:00", 1)]),
], ids=["one of two", "another species", "not finished", "later", "one visit", "two visits", "the second sale", "lost before",
        "lost before, and one since"])
def test_a_sale_of_what_was_never_seen_is_told(lines, said):
    assert unseen(*lines) == said


@pytest.mark.parametrize("lines", [
    [j.sampled(ONE[0], j.YU_P_D4, DAY(1)), j.sale(ONE, DAY(2))],
    # Two alike from one planet, which are one on the board.
    [j.sampled(ONE[0], j.YU_P_D4, DAY(1)), j.sampled(ONE[0], j.YU_P_D4, DAY(2)), j.sale(TWO, DAY(3))],
    # Taken off the board by a death, and sold all the same: a second one from that planet
    # may not have been kept then.
    [j.sampled(ONE[0], j.YU_P_D4, DAY(1)), j.changed(j.DIED, DAY(2)), j.sale(ONE, DAY(3))],
    [j.sampled(ONE[0], j.YU_P_D4, DAY(1)), j.changed(j.DIED, "2026-12-24T23:59:59Z"), j.sale(ONE, DAY(26))],
    # Taken again after a death, and sold.
    [j.sampled(ONE[0], j.YU_P_D4, DAY(25)), j.changed(j.DIED, DAY(26)), j.sampled(ONE[0], j.YU_P_D4, DAY(27)), j.sale(ONE, DAY(28))],
    # Another colour of it.
    [j.sampled(ONE[0], j.YU_P_D4, DAY(1)), {**j.sale(ONE, DAY(2)), "BioData": [
        {**j.sold_entry(ONE[0]), "Variant": "$Codex_Ent_Stratum_07_F_Name;"}]}],
    # Something the game does not name.
    [{**j.sale(ONE, DAY(2)), "BioData": [{"Value": 5, "Bonus": 0}]}],
    [{**j.sale(ONE, DAY(2)), "BioData": []}],
], ids=["seen", "twice on a planet", "after a death", "after the last of those", "taken again", "another colour", "no name", "nothing in it"])
def test_in_doubt_nothing_is_said(lines):
    assert unseen(*lines) == []


def test_what_they_said_of_the_board_proves_nothing():
    lines = [j.sampled(ONE[0], j.YU_P_D4, DAY(1)), j.sale(ONE, DAY(4))]
    assert my_samples.carried(j.rows(lines), said=[datetime(2026, 12, 3, tzinfo=timezone.utc)]).unseen == []


def test_the_newest_is_told_for_two_weeks_of_play_and_whose():
    first = [j.sale(TWO, DAY(2)), j.sale(ONE, DAY(4))]
    later = j.sampled("Frutexa Acus", j.YU_P_D4, DAY(18))
    assert [one.samples for one in view(*first, later).unseen] == [1]
    assert view(*first, j.changed(later, "2026-12-18T12:00:01Z")).unseen == []
    together, theirs, other = my_samples.views(j.read_from({j.FIRST: first, j.SECOND: [later]}))
    assert [one.commander for one in together.unseen] == ["Test Pilot"] and other.unseen == []
    (said,) = route.my_samples_answer(j.read_from({j.FIRST: first})).model_dump(mode="json")["holdings"][0]["unseen"]
    assert said == {"commander": None, "sold_at": DAY(4), "samples": 1, "hole_from": None, "hole_to": None}


# -- the prices -----------------------------------------------------------------------


def test_every_sample_of_the_real_sales_was_paid_as_the_list_says():
    sold = [*j.BIG_SALE["BioData"], *j.SMALL_SALE["BioData"]]
    assert len(sold) == 62
    for entry in sold:
        price = my_samples.PRICES[my_samples.species_code(entry["Species"])]
        assert (price["name"], price["value_cr"]) == (entry["Species_Localised"], entry["Value"])
        # The bonus comes on top of the ordinary pay: five times in all.
        assert entry["Bonus"] in (0, (my_samples.MULTIPLIER - 1) * entry["Value"])


def test_the_list_agrees_with_the_prices_the_target_list_uses():
    for species in rules.SPECIES.values():
        price = my_samples.PRICES[species["species_code"].casefold()]
        assert (price["name"], price["value_cr"]) == (species["name"], species["value_cr"])


def test_the_figures_say_where_they_are_from():
    folder = Path(my_samples.__file__).parent
    for name in ("species_prices.json", "scan_values.json"):
        said = json.loads((folder / name).read_text(encoding="utf-8"))["source"]
        assert "github.com/EDCD/EDDI" in said and "Apache License 2.0" in said


def test_a_species_with_no_price_is_shown_and_not_counted():
    unheard_of = j.changed(j.ANALYSED, DAY(1), Species="$Codex_Ent_Nobody_01_Name;", Species_Localised="Nobody Unum")
    found = view(unheard_of)
    assert [(one.name, one.value_cr, one.worth_cr) for one in found.samples] == [("Nobody Unum", None, 0)]
    assert found.total_cr == 0


# -- what is on board -----------------------------------------------------------------


def test_a_sample_is_whole_at_its_analysis_and_not_at_its_third_scan():
    log = body_line("ScanOrganic", ScanType="Log")
    assert carried(log).samples == [] and carried(log).unfinished.scans == 1
    # As the game writes them: a line for each of the three, and one some seconds later.
    stages = [j.sampled("Frutexa Acus", j.WU_F_A2, DAY(day), stage)
              for day, stage in enumerate(("Log", "Sample", "Sample", "Analyse"), start=1)]
    begun = [carried(*stages[:taken]) for taken in (1, 2, 3)]
    assert [(one.unfinished.scans, one.unfinished.finished, one.samples) for one in begun] == [
        (1, False, []), (2, False, []), (3, False, [])]
    whole = carried(*stages)
    assert whole.unfinished is None and [(one.scans, one.finished) for one in whole.samples] == [(3, True)]
    # One line more than there can be, and one whose first is not here.
    assert carried(*stages[:3], j.changed(stages[2], DAY(4))).unfinished.scans == 3
    assert carried(stages[1]).unfinished.scans == 2
    # Begun anew, and another planet's.
    assert carried(*stages[:3], j.changed(stages[0], DAY(4))).unfinished.scans == 1
    assert carried(*stages[:3], j.sampled("Frutexa Acus", j.WU_F_A3, DAY(4), "Sample")).unfinished.scans == 2


def test_one_with_all_three_taken_and_no_analysis_is_worth_nothing_yet():
    found = view(*(j.sampled("Frutexa Acus", j.WU_F_A2, DAY(day), stage) for day, stage in enumerate(("Log", "Sample", "Sample"), start=1)))
    (one,) = route._holding(found).unfinished
    assert (one.scans, one.finished, one.worth_cr) == (3, False, 0)
    assert (found.samples_cr, found.samples_since, found.total_cr) == (0, None, 0)


def test_starting_on_another_species_throws_the_unfinished_one_away():
    lines = (j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1), "Sample"),
             j.sampled("Tussock Cultro", j.WU_F_A2, DAY(2), "Log"))
    assert carried(*lines).unfinished.species == "tussocks_04"
    done = carried(*lines, j.sampled("Tussock Cultro", j.WU_F_A2, DAY(3)))
    assert done.unfinished is None and len(done.samples) == 1


def test_what_the_game_said_of_one_species_is_not_said_of_the_next():
    lines = (j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1), "Log", logged=False),
             j.sampled("Tussock Cultro", j.WU_F_A2, DAY(2), "Log"), j.sampled("Tussock Cultro", j.WU_F_A2, DAY(3)))
    assert carried(*lines).samples[0].was_logged is None


def test_the_same_species_on_two_planets_is_two_samples_and_on_one_planet_one():
    twice = [j.sampled("Concha Labiata", place, DAY(day)) for day, place in ((1, j.WU_F_A2), (2, j.WU_F_A3), (3, j.WU_F_A3))]
    assert on_board(*twice) == [("Concha Labiata", "19"), ("Concha Labiata", "20")]


# -- a sale ---------------------------------------------------------------------------

THREE = (j.sampled("Concha Labiata", j.WU_F_A2, DAY(1), logged=True),
         j.sampled("Concha Labiata", j.WU_F_A3, DAY(2), logged=False),
         j.sampled("Frutexa Acus", j.YR_U_3, DAY(3)))


def left(*lines) -> list[tuple[str, str]]:
    """The species and the planet of each sample that a sale did not name. Those are told apart."""
    found = carried(*lines)
    assert found.samples == []
    return [(my_samples.PRICES[one.species]["name"], one.body_id) for one in found.older]


def test_a_sale_takes_what_it_names_and_leaves_the_rest():
    assert left(*THREE, j.sale(["Concha Labiata", "Concha Labiata"], DAY(4))) == [("Frutexa Acus", "4")]
    assert left(*THREE, j.sale(["Stratum Tectonicas"], DAY(4))) == [
        ("Concha Labiata", "19"), ("Concha Labiata", "20"), ("Frutexa Acus", "4")]


def test_a_sale_before_the_sample_takes_nothing():
    assert on_board(*THREE, j.sale(["Frutexa Acus"], "2026-12-02T11:00:00Z")) == [("Concha Labiata", "20"), ("Frutexa Acus", "4")]


# -- what a sale left out ---------------------------------------------------------------

MINUTE = "2026-12-04T12:{:02}:00Z".format


def apart(*lines) -> tuple[list[str], list[str], tuple | None]:
    """The names of what is on board, of what is told apart, and why."""
    found = carried(*lines)
    why = found.apart and (found.apart.why, found.apart.at.strftime("%d %H:%M"), found.apart.sold)
    return ([my_samples.PRICES[one.species]["name"] for one in found.samples],
            [my_samples.PRICES[one.species]["name"] for one in found.older], why)


def test_what_a_sale_left_out_is_told_apart_and_in_no_sum():
    """A sale is of everything: what is still here after one was most likely sold or lost on
    a PC that sent nothing."""
    sold = j.sale(["Concha Labiata", "Concha Labiata"], MINUTE(0))
    assert apart(*THREE, sold) == ([], ["Frutexa Acus"], ("not_in_sale", "04 12:00", None))
    found = view(*THREE, sold)
    (older,) = found.older
    assert (found.samples, found.samples_cr, found.samples_since) == ([], 0, None)
    assert (older.why, older.hole, older.at, older.sold, older.bodies) == ("not_in_sale", None, j.written_at(sold), None, 0)
    assert [one.name for one in older.samples] == ["Frutexa Acus"] and older.worth_cr == older.samples[0].worth_cr > 0
    told = route._holding(found).older[0]
    assert (told.why, told.hole_from, told.hole_to, told.at, told.samples_total) == ("not_in_sale", None, None, j.written_at(sold), 1)
    # What is sampled after it is on board as ever.
    after = j.sampled("Osseus Spiralis", j.YU_P_D4, DAY(5))
    assert apart(*THREE, sold, after) == (["Osseus Spiralis"], ["Frutexa Acus"], ("not_in_sale", "04 12:00", None))
    # Taken again on its planet, it is there for sure.
    again = j.sampled("Frutexa Acus", j.YR_U_3, DAY(5))
    assert apart(*THREE, sold, again) == (["Frutexa Acus"], [], None)


def test_the_lines_of_one_visit_are_one_sale():
    """The game writes a line for each planet's samples, seconds apart."""
    first, second = j.sale(["Concha Labiata", "Concha Labiata"], MINUTE(0)), j.sale(["Frutexa Acus"], MINUTE(1))
    assert apart(*THREE, first, second) == ([], [], None)
    # And what none of its lines names stays told apart through all of them.
    four = (*THREE, j.sampled("Osseus Spiralis", j.YU_P_D4, DAY(3)))
    assert apart(*four, j.sale(["Concha Labiata"], MINUTE(0)), j.sale(["Concha Labiata"], MINUTE(1))) == (
        [], ["Frutexa Acus", "Osseus Spiralis"], ("not_in_sale", "04 12:00", None))


def test_the_next_visit_a_death_or_their_word_settles_what_was_left_out():
    sold = j.sale(["Concha Labiata", "Concha Labiata"], MINUTE(0))
    after = j.sampled("Osseus Spiralis", j.YU_P_D4, DAY(5))
    # They would have sold it then too.
    assert apart(*THREE, sold, after, j.sale(["Osseus Spiralis"], DAY(6))) == ([], [], None)
    assert apart(*THREE, sold, after, j.sale(["Stratum Tectonicas"], DAY(6))) == (
        [], ["Osseus Spiralis"], ("not_in_sale", "06 12:00", None))
    assert apart(*THREE, sold, after, j.changed(j.DIED, DAY(6))) == ([], [], None)
    said = my_samples.carried(j.rows([*THREE, sold, after]), said=[j.written_at(after) + timedelta(hours=1)])
    assert (said.samples, said.older, said.apart) == ([], [], None)


def test_what_was_left_out_stays_so_through_a_hole():
    sold = j.sale(["Concha Labiata", "Concha Labiata"], MINUTE(0))
    after = j.sampled("Osseus Spiralis", j.YU_P_D4, DAY(5))
    hole = my_samples.Hole(j.written_at(after) + timedelta(hours=1), j.written_at(after) + timedelta(hours=9), True)
    found = my_samples.carried(j.rows([*THREE, sold, after, j.sampled("Tubus Compagibus", j.WU_F_A2, DAY(7))]), hole=hole)
    assert [my_samples.PRICES[one.species]["name"] for one in found.older] == ["Frutexa Acus", "Osseus Spiralis"]
    assert [my_samples.PRICES[one.species]["name"] for one in found.samples] == ["Tubus Compagibus"]


# -- the game's own count ---------------------------------------------------------------


def counted(at: str, sold: int, paid: int | None = None, ships: int | None = 0) -> dict:
    """The line of a start of the game, as it is kept: three numbers of it."""
    line = {"timestamp": at, "event": "Statistics", "Organic_Data": sold, "Organic_Data_Profits": paid, "Insurance_Claims": ships}
    return {name: value for name, value in line.items() if value is not None}


def gone(*lines) -> tuple | None:
    found = carried(*lines).elsewhere
    return found and (found.at.strftime("%d %H:%M"), found.samples, found.sold, found.paid_cr, found.ship_lost)


START = counted(DAY(1), 40, 900_000_000, 3)


def test_with_every_line_here_the_games_count_changes_nothing():
    sold = j.sale(["Concha Labiata", "Concha Labiata"], MINUTE(0))
    paid = my_samples.sale_income("SellOrganicData", sold)
    lines = [START, *THREE, sold, j.sale(["Frutexa Acus"], MINUTE(1)), j.sampled("Osseus Spiralis", j.YU_P_D4, DAY(5)),
             j.changed(j.DIED, DAY(6)), j.changed(j.RECOVER, DAY(6), Option="rebuy"),
             j.sampled("Tubus Compagibus", j.WU_F_A2, DAY(7))]
    without = carried(*lines)
    for at in (2, 5, 8):
        end = counted(DAY(at) if at != 5 else "2026-12-05T13:00:00Z", 40 if at == 2 else 43, None if at == 2 else 900_000_000 + paid + 1,
                      3 if at < 8 else 4)
        found = carried(*lines, end)
        assert (found.samples, found.older, found.apart, found.elsewhere) == (without.samples, without.older, None, None), at


def test_more_sold_than_was_on_board_here_takes_all_of_it_off():
    """Sold on a PC that sent nothing: the game counted them."""
    assert apart(START, *THREE) == (["Concha Labiata", "Concha Labiata", "Frutexa Acus"], [], None)
    for sold, paid in ((43, 950_000_000), (60, 950_000_000), (43, None)):
        lines = [START, *THREE, counted(DAY(9), sold, paid, 3)]
        assert apart(*lines) == ([], [], None)
        assert gone(*lines) == ("09 12:00", 3, sold - 40, paid and 50_000_000, False)
    # What was told apart goes with them, and what is sampled after is on board.
    sale = j.sale(["Concha Labiata"], MINUTE(0))
    lines = [START, *THREE, sale, counted(DAY(9), 43, None, 3), j.sampled("Osseus Spiralis", j.YU_P_D4, DAY(10))]
    assert apart(*lines) == (["Osseus Spiralis"], [], None) and gone(*lines) == ("09 12:00", 2, 2, None, False)
    # The sales that are here are not counted twice.
    assert gone(START, *THREE, sale, counted(DAY(9), 41, None, 3)) is None


def test_fewer_sold_than_was_on_board_tells_all_of_it_apart():
    lines = [START, *THREE, counted(DAY(9), 42, 950_000_000, 3)]
    assert apart(*lines) == ([], ["Concha Labiata", "Concha Labiata", "Frutexa Acus"], ("sold_elsewhere", "09 12:00", 2))
    assert gone(*lines) is None
    (older,) = view(*lines).older
    assert (older.why, older.sold, len(older.samples), older.hole) == ("sold_elsewhere", 2, 3, None)
    # The next start counts the rest.
    assert apart(*lines, counted(DAY(10), 42, None, 3))[2] == ("sold_elsewhere", "09 12:00", 2)
    assert apart(*lines, counted(DAY(10), 43, None, 3)) == ([], [], None)
    assert gone(*lines, counted(DAY(10), 43, 999_000_000, 3)) == ("10 12:00", 3, 3, None, False)
    # With one more taken since, one more sold still leaves it open which.
    more = j.sampled("Osseus Spiralis", j.YU_P_D4, "2026-12-09T13:00:00Z")
    assert apart(*lines, more, counted(DAY(10), 43, None, 3)) == (
        [], ["Concha Labiata", "Concha Labiata", "Frutexa Acus", "Osseus Spiralis"], ("sold_elsewhere", "10 12:00", 3))


def test_a_ship_lost_elsewhere_takes_the_samples_with_it():
    lines = [START, *THREE, counted(DAY(9), 40, 900_000_000, 4)]
    assert apart(*lines) == ([], [], None) and gone(*lines) == ("09 12:00", 3, 0, None, True)
    # One that was lost here is in these lines, and one more is not.
    died = [j.changed(j.DIED, DAY(2)), j.changed(j.RECOVER, DAY(2), Option="rebuy"), j.sampled("Osseus Spiralis", j.YU_P_D4, DAY(5))]
    assert gone(START, *THREE[:1], *died, counted(DAY(9), 40, None, 4)) is None
    assert gone(START, *THREE[:1], *died, counted(DAY(9), 40, None, 5)) == ("09 12:00", 1, 0, None, True)
    # Dying on foot costs no ship, and the game does not count one.
    on_foot = [j.changed(j.DIED, DAY(2)), j.changed(j.RECOVER, DAY(2)), j.sampled("Osseus Spiralis", j.YU_P_D4, DAY(5))]
    assert gone(START, *on_foot, counted(DAY(9), 40, None, 3)) is None


@pytest.mark.parametrize("first, second", [
    # No line before it; one that does not say; a count that fell; nothing on board.
    (None, counted(DAY(9), 60, None, 9)), (START, {"timestamp": DAY(9), "event": "Statistics", "Insurance_Claims": 9}),
    (START, counted(DAY(9), 39, None, 3)), (START, counted(DAY(9), 39, None, 4)),
    (counted(DAY(1), 40, None, None), counted(DAY(9), 40, None, 9)),
], ids=["the first", "says nothing", "fell", "fell, and a ship", "no count of ships before"])
def test_in_doubt_the_games_count_says_nothing(first, second):
    lines = [*([first] if first else []), *THREE, second]
    assert apart(*lines) == (["Concha Labiata", "Concha Labiata", "Frutexa Acus"], [], None) and gone(*lines) is None


def test_with_nothing_on_board_here_it_says_nothing():
    assert gone(START, counted(DAY(9), 60, None, 9)) is None


def test_what_the_count_took_is_told_for_two_weeks_and_by_name():
    lines = [START, *THREE, counted(DAY(9), 43, 950_000_000, 3)]
    (told,) = route._holding(view(*lines)).elsewhere
    assert (told.at, told.samples, told.sold, told.paid_cr, told.ship_lost, told.commander) == (
        j.written_at(lines[-1]), 3, 3, 50_000_000, False, None)
    assert view(*lines, j.scanned(j.WU_F_A2, "2026-12-23T11:00:00Z")).elsewhere != []
    assert view(*lines, j.scanned(j.WU_F_A2, "2026-12-23T13:00:00Z")).elsewhere == []
    together, first, _ = my_samples.views(j.read_from({**j.STORY, j.FIRST: lines}))
    assert [one.commander for one in (*together.elsewhere, *first.elsewhere)] == ["Test Pilot", "Test Pilot"]


def test_one_of_two_alike_is_told_by_its_bonus():
    """The real sale paid the bonus for this one, so the planet where the
    species had been logged before is not the one that was sold."""
    assert j.sold_entry("Concha Labiata")["Bonus"] > 0
    assert left(*THREE, j.sale(["Concha Labiata"], DAY(4))) == [("Concha Labiata", "19"), ("Frutexa Acus", "4")]
    none = {**j.sold_entry("Concha Labiata"), "Bonus": 0}
    assert left(*THREE, j.changed(j.BIG_SALE, DAY(4), BioData=[none])) == [
        ("Concha Labiata", "20"), ("Frutexa Acus", "4")]


def test_with_nothing_to_tell_two_alike_by_the_oldest_goes():
    alike = [j.sampled("Concha Labiata", place, DAY(day)) for day, place in ((2, j.WU_F_A2), (1, j.WU_F_A3))]
    assert left(*alike, j.sale(["Concha Labiata"], DAY(4))) == [("Concha Labiata", "19")]


def test_another_colour_of_the_species_is_taken_only_when_there_is_no_better():
    grey, other = (j.changed(j.sampled("Concha Labiata", place, DAY(day)), DAY(day), Variant=variant)
                   for day, place, variant in ((2, j.WU_F_A2, j.sold_entry("Concha Labiata")["Variant"]),
                                               (1, j.WU_F_A3, "$Codex_Ent_Conchas_03_K_Name;")))
    assert left(grey, other, j.sale(["Concha Labiata"], DAY(4))) == [("Concha Labiata", "20")]
    assert left(other, j.sale(["Concha Labiata"], DAY(4))) == []


# -- a death --------------------------------------------------------------------------

ABOARD = (j.scanned(j.WU_F_A2, DAY(1)), j.sampled("Concha Labiata", j.WU_F_A2, DAY(1)),
          j.sampled("Frutexa Acus", j.WU_F_A2, DAY(2), "Log"))


@pytest.mark.parametrize("came_back, ship_lost", [
    ([j.changed(j.RECOVER, DAY(4))], False), ([j.changed(j.RECOVER, DAY(4), Option="rejoin")], False),
    ([j.changed(j.REBUY, DAY(4))], True), ([j.changed(j.REBUY, DAY(4), Option="something new")], True),
    ([], True),
    # The next way back belongs to the next death.
    ([j.changed(j.DIED, DAY(5)), j.changed(j.RECOVER, DAY(6))], True)])
def test_every_death_takes_the_samples_and_a_lost_ship_the_scans(came_back, ship_lost):
    found = view(*ABOARD, j.changed(j.DIED, DAY(3)), *came_back)
    assert found.samples == found.unfinished == []
    assert found.scans.bodies == (0 if ship_lost else 1)
    assert found.last_death.ship_lost is (ship_lost and len(came_back) < 2)


# -- what a death took --------------------------------------------------------------

BOTH = (j.scanned(j.WU_F_A2, DAY(1)), j.sampled("Concha Labiata", j.WU_F_A2, DAY(1), logged=False),
        j.scanned(j.YU_P_D4, DAY(2)), j.sampled("Stratum Tectonicas", j.YU_P_D4, DAY(2), logged=True))
DEAD, BACK = j.changed(j.DIED, DAY(3)), j.changed(j.RECOVER, "2026-12-03T12:04:00Z")


def went(*lines, said=None) -> list[tuple[str, str | None, bool]]:
    """Of what the deaths took, the newest first: the species, the planet and whether it was taken again."""
    found = view(*lines) if said is None else my_samples.views(j.read_from({j.FIRST: list(lines)}, said={j.FIRST: said}))[0]
    return [(one.name, one.body_name, again) for lost in found.taken for one, again in lost.samples]


def test_what_the_last_death_took_is_named_with_its_planets_and_what_it_would_have_paid():
    (lost,) = view(*BOTH, DEAD, BACK).taken
    assert (lost.death.at, lost.death.ship_lost) == (datetime(2026, 12, 3, 12, tzinfo=timezone.utc), False)
    concha, stratum = (next(one["value_cr"] for one in my_samples.PRICES.values() if one["name"] == name)
                       for name in ("Concha Labiata", "Stratum Tectonicas"))
    assert [(one.name, one.system_name, one.body_name, one.worth_cr) for one, _ in lost.samples] == [
        ("Stratum Tectonicas", j.YU_P_D4[2], f"{j.YU_P_D4[2]} D 4", stratum),
        ("Concha Labiata", j.WU_F_A2[2], f"{j.WU_F_A2[2]} A 2", concha * my_samples.MULTIPLIER)]
    assert (lost.worth_cr, lost.at_least, lost.older) == (stratum + concha * my_samples.MULTIPLIER, False, 0)
    # Nothing of it is on board, and the figures of the page are as they were.
    assert view(*BOTH, DEAD, BACK).samples == [] and view(*BOTH, DEAD, BACK).samples_cr == 0


def test_the_ship_went_too_where_they_bought_it_back():
    (lost,) = view(*BOTH, DEAD, j.changed(j.REBUY, DAY(4))).taken
    assert lost.death.ship_lost and len(lost.samples) == 2


@pytest.mark.parametrize("before, after, told", [
    # Sold before they died: the death took nothing.
    ([j.sale(["Concha Labiata", "Stratum Tectonicas"], "2026-12-02T18:00:00Z")], [], []),
    ([], [], [("Stratum Tectonicas", False), ("Concha Labiata", False)]),
    # One of them taken again since: it is marked, and the other is still told.
    ([], [j.sampled("Concha Labiata", j.WU_F_A2, DAY(5))], [("Stratum Tectonicas", False), ("Concha Labiata", True)]),
    # The same species on another planet is not that one.
    ([], [j.sampled("Concha Labiata", j.WU_F_A3, DAY(5))], [("Stratum Tectonicas", False), ("Concha Labiata", False)]),
    # Both taken again: there is nothing left to tell.
    ([], [j.sampled("Concha Labiata", j.WU_F_A2, DAY(5)), j.sampled("Stratum Tectonicas", j.YU_P_D4, DAY(6))], []),
    # Begun again, and not finished.
    ([], [j.sampled("Concha Labiata", j.WU_F_A2, DAY(5), "Log")], [("Stratum Tectonicas", False), ("Concha Labiata", False)]),
    # Two weeks of play later it is not told any more; one second less, it is.
    ([], [j.scanned(j.YR_U_3, "2026-12-17T12:00:00Z")], [("Stratum Tectonicas", False), ("Concha Labiata", False)]),
    ([], [j.scanned(j.YR_U_3, "2026-12-17T12:00:01Z")], []),
], ids=["sold before", "lost", "one again", "another planet", "both again", "begun again", "two weeks", "past two weeks"])
def test_what_is_told_of_the_last_death_and_for_how_long(before, after, told):
    assert [(name, again) for name, _, again in went(*BOTH, *before, DEAD, BACK, *after)] == told


def deaths(*lines) -> list[tuple[int, list[tuple[str, bool]]]]:
    """The day of each death that is told, and what it took."""
    return [(lost.death.at.day, [(one.name, again) for one, again in lost.samples]) for lost in view(*lines).taken]


STRATUM, CONCHA, FRUTEXA = "Stratum Tectonicas", "Concha Labiata", "Frutexa Acus"
LATER, AGAIN = j.sampled(FRUTEXA, j.WU_F_A3, DAY(4)), j.changed(j.DIED, DAY(5))


@pytest.mark.parametrize("after, told", [
    # Died again with nothing on board: what the first took is still told, and nothing of the second.
    ([AGAIN], [(3, [(STRATUM, False), (CONCHA, False)])]),
    # With another one on board: each of the two with its own, the newest first.
    ([LATER, AGAIN], [(5, [(FRUTEXA, False)]), (3, [(STRATUM, False), (CONCHA, False)])]),
    # One of the first taken again and lost again: it is the second's to take, and ticked in the first.
    ([j.sampled(CONCHA, j.WU_F_A2, DAY(4)), AGAIN], [(5, [(CONCHA, False)]), (3, [(STRATUM, False), (CONCHA, True)])]),
    # Taken once more since: ticked in both, and the second is gone with that.
    ([j.sampled(CONCHA, j.WU_F_A2, DAY(4)), AGAIN, j.sampled(CONCHA, j.WU_F_A2, DAY(6))],
     [(3, [(STRATUM, False), (CONCHA, True)])]),
    # All of the first taken again and lost again: all of it is the second's.
    ([j.sampled(CONCHA, j.WU_F_A2, DAY(4)), j.sampled(STRATUM, j.YU_P_D4, DAY(4)), AGAIN],
     [(5, [(STRATUM, False), (CONCHA, False)])]),
    # The second's taken again: the first's is still told.
    ([LATER, AGAIN, j.sampled(FRUTEXA, j.WU_F_A3, DAY(6))], [(3, [(STRATUM, False), (CONCHA, False)])]),
    # Two weeks of play after the first, and not yet after the second.
    ([LATER, AGAIN, j.scanned(j.YR_U_3, "2026-12-17T12:00:01Z")], [(5, [(FRUTEXA, False)])]),
    ([LATER, AGAIN, j.scanned(j.YR_U_3, "2026-12-19T12:00:01Z")], []),
], ids=["took nothing", "two losses", "lost twice", "lost twice, taken since", "all lost twice", "the second again",
        "two weeks after the first", "two weeks after both"])
def test_who_dies_again_before_it_is_sampled_again_is_told_of_both(after, told):
    lines = [*BOTH, DEAD, BACK, *after]
    assert deaths(*lines) == told
    # One truth: each death has the count the flight log has of it,
    log = f.losses(lines, [j.written_at(one) for one in lines if one["event"] == "Died"])
    found = view(*lines).taken
    assert all((len(lost.samples), lost.older) == (log[lost.death.at].samples, log[lost.death.at].older) for lost in found)
    # and what is left of all of them is what the target list offers again, each of it once.
    left = [my_samples._place(one.sample) for lost in found for one, again in lost.samples if not again]
    assert len(left) == len(set(left)) and set(left) <= my_samples.went_with_a_death(j.rows(lines))
    if "2026-12-1" not in lines[-1]["timestamp"]:
        assert set(left) == my_samples.went_with_a_death(j.rows(lines))


def test_five_deaths_are_told_and_looked_into_and_no_more():
    places = (j.WU_F_A2, j.WU_F_A3, j.YU_P_D4, j.YR_U_3)
    names = (CONCHA, FRUTEXA)
    lines = [one for day in range(1, 8) for one in (
        j.sampled(names[day // 4], places[day % 4], f"2026-12-{day:02}T10:00:00Z"), j.changed(j.DIED, DAY(day)))]
    assert [day for day, _ in deaths(*lines)] == [7, 6, 5, 4, 3]
    # Before each of those five one search for missing time, and for no death that has nothing to tell.
    looked: list[datetime] = []
    j.taken_from(lines, j.carried_by(lines), j.written_at(lines[-1]), looked=looked)
    assert [at.day for at in looked] == [7, 6, 5, 4, 3]
    looked.clear()
    lines = [*lines, j.sampled(names[7 // 4], places[7 % 4], DAY(8))]
    j.taken_from(lines, j.carried_by(lines), j.written_at(lines[-1]), looked=looked)
    assert [at.day for at in looked] == [6, 5, 4, 3, 2]
    # Two weeks on it costs nothing.
    looked.clear()
    lines = [*lines, j.scanned(j.YR_U_3, DAY(30))]
    assert j.taken_from(lines, j.carried_by(lines), j.written_at(lines[-1]), looked=looked) == [] == looked


def test_what_they_said_was_off_the_board_did_not_go_with_the_death():
    said = (datetime(2026, 12, 2, 18, tzinfo=timezone.utc),)
    assert went(*BOTH, DEAD, BACK, said=said) == []


def test_what_the_death_took_agrees_with_what_the_target_list_offers_again():
    lines = [*BOTH, DEAD, BACK, j.sampled("Concha Labiata", j.WU_F_A2, DAY(5))]
    (lost,) = view(*lines).taken
    left = {(one.sample.system_id64, one.sample.body_id, one.sample.species) for one, again in lost.samples if not again}
    assert left == my_samples.went_with_a_death(j.rows(lines)) == {(j.YU_P_D4[0], str(j.YU_P_D4[1]), "stratum_07")}


def test_what_was_on_board_before_a_hole_before_the_death_is_not_said_to_be_lost():
    # The sample of BEFORE is from before the missing time, the one of AFTER from after it.
    died = j.changed(j.DIED, "2026-12-30T12:00:00Z")
    (found,) = my_samples.views(j.read_from({j.FIRST: [*BEFORE[:3], *AFTER, died]}))
    (lost,) = found.taken
    assert ([one.name for one, _ in lost.samples], lost.older) == (["Frutexa Acus"], 1)


def test_each_commanders_death_is_their_own_and_together_has_them_all():
    story = {j.FIRST: [*BOTH, DEAD, BACK], j.SECOND: [j.sampled("Osseus Spiralis", j.YR_U_3, DAY(1))]}
    together, first, second = my_samples.views(j.read_from(story))
    assert second.taken == [] and [one.commander for one in together.taken] == ["Test Pilot"] == [
        one.commander for one in first.taken]
    assert together.taken[0].journal_fid == j.FIDS[j.FIRST]
    assert [one.name for one in second.samples] == ["Osseus Spiralis"]


def test_together_has_the_deaths_of_all_the_newest_first():
    story = {j.FIRST: [*BOTH, DEAD, BACK, LATER, AGAIN],
             j.SECOND: [j.sampled("Osseus Spiralis", j.YR_U_3, DAY(1)), j.changed(j.DIED, DAY(4))]}
    together, first, second = my_samples.views(j.read_from(story))
    assert [(one.commander, one.death.at.day) for one in together.taken] == [
        ("Test Pilot", 5), ("Second Pilot", 4), ("Test Pilot", 3)]
    assert [len(one.taken) for one in (first, second)] == [2, 1]


def test_what_is_sampled_after_a_death_is_on_board():
    after = j.sampled("Frutexa Acus", j.WU_F_A2, DAY(5))
    assert on_board(*ABOARD, j.changed(j.DIED, DAY(3)), j.changed(j.REBUY, DAY(4)), after) == [("Frutexa Acus", "19")]


LOST = tuple(j.sampled("Concha Labiata", place, DAY(day)) for day, place in ((1, j.WU_F_A2), (2, j.WU_F_A3)))
WU_19, WU_20 = ((j.WU_F_A2[0], number, "conchas_03") for number in ("19", "20"))


@pytest.mark.parametrize("after, lost", [
    ([], set()),
    ([j.changed(j.DIED, DAY(4))], {WU_19, WU_20}),
    # What was sold before the death was not on board: the oldest went.
    ([j.sale(["Concha Labiata"], DAY(3)), j.changed(j.DIED, DAY(4))], {WU_20}),
    ([j.changed(j.DIED, DAY(4)), j.sampled("Concha Labiata", j.WU_F_A3, DAY(5))], {WU_19}),
    # A species sampled on the same planet once more may not be in the table
    # (the head of my_samples.py). A sale of one that was not on board says it was.
    ([j.changed(j.DIED, DAY(4)), j.sale(["Concha Labiata"], DAY(6))], {WU_20}),
    ([j.changed(j.DIED, DAY(4)), j.sale(["Frutexa Acus"], DAY(6))], {WU_19, WU_20}),
    ([j.changed(j.DIED, DAY(4)), j.changed(j.DIED, DAY(5))], {WU_19, WU_20})])
def test_a_death_takes_what_was_not_sold_and_the_planet_can_be_sampled_again(after, lost):
    assert my_samples.went_with_a_death(j.rows([*LOST, *after])) == lost


def became(*lines, said=()) -> dict[tuple[str, str], str]:
    """The species and planet of every sample they ever finished, and what became of it."""
    rows = j.rows(list(lines))
    found = my_samples.became(rows, my_samples.carried(rows, said=said).samples, said)
    assert list(found) == sorted(found, key=lambda system: found[system][0].sample.at)
    return {(my_samples.PRICES[one.sample.species]["name"], one.sample.body_id): one.fate
            for each in found.values() for one in each}


FRUTEXA_19, CONCHA_19, CONCHA_20 = ("Frutexa Acus", "19"), ("Concha Labiata", "19"), ("Concha Labiata", "20")


@pytest.mark.parametrize("after, fates", [
    ([], {CONCHA_19: "on_board", CONCHA_20: "on_board"}),
    # A sale is of everything: both are sold.
    ([j.sale(["Concha Labiata", "Concha Labiata"], DAY(3))], {CONCHA_19: "sold", CONCHA_20: "sold"}),
    # One that a sale left out may be sold on a PC that sent nothing: no line says so.
    ([j.sale(["Concha Labiata"], DAY(3))], {CONCHA_19: "sold", CONCHA_20: "gone"}),
    ([j.changed(j.DIED, DAY(4))], {CONCHA_19: "lost", CONCHA_20: "lost"}),
    ([j.sale(["Concha Labiata"], DAY(3)), j.changed(j.DIED, DAY(4))], {CONCHA_19: "sold", CONCHA_20: "lost"}),
    # Lost, and taken again: on board, and then sold.
    ([j.changed(j.DIED, DAY(4)), j.sampled("Concha Labiata", j.WU_F_A3, DAY(5))], {CONCHA_19: "lost", CONCHA_20: "on_board"}),
    ([j.changed(j.DIED, DAY(4)), j.sampled("Concha Labiata", j.WU_F_A3, DAY(5)), j.sale(["Concha Labiata"], DAY(6))],
     {CONCHA_19: "lost", CONCHA_20: "sold"}),
    # A sale of one that a death had taken: it was taken again, where the table kept one line (went_with_a_death).
    ([j.changed(j.DIED, DAY(4)), j.sale(["Concha Labiata"], DAY(6))], {CONCHA_19: "sold", CONCHA_20: "lost"}),
    # Another species beside them, from the same planet.
    ([j.sampled("Frutexa Acus", j.WU_F_A2, DAY(3)), j.sale(["Concha Labiata", "Concha Labiata", "Frutexa Acus"], DAY(4)),
      j.sampled("Frutexa Acus", j.YR_U_3, DAY(5))],
     {CONCHA_19: "sold", CONCHA_20: "sold", FRUTEXA_19: "sold", ("Frutexa Acus", "4"): "on_board"}),
], ids=["on board", "sold", "left out of a sale", "lost", "one sold, one lost", "taken again", "taken again and sold",
        "sold after a death", "another species"])
def test_what_became_of_every_sample_they_ever_finished(after, fates):
    assert became(*LOST, *after) == fates
    # What a death took is what the target list offers again.
    lost = {(my_samples.PRICES[species]["name"], body) for _, body, species in my_samples.went_with_a_death(j.rows([*LOST, *after]))}
    assert lost == {place for place, fate in fates.items() if fate == "lost"}


def test_what_they_said_was_not_on_board_is_gone_and_no_death_after_it_takes_it():
    said = [j.written_at(j.changed(j.DIED, "2026-12-03T00:00:00Z"))]
    assert became(*LOST, j.changed(j.DIED, DAY(4)), said=said) == {CONCHA_19: "gone", CONCHA_20: "gone"}
    # One that is begun and not finished is no sample yet.
    assert became(j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1), "Log")) == {}


def test_only_a_sale_of_the_very_same_colour_says_that_a_lost_one_was_taken_again():
    other = j.changed(LOST[0], DAY(1), Variant="$Codex_Ent_Conchas_03_K_Name;")
    assert my_samples.went_with_a_death(
        j.rows([other, j.changed(j.DIED, DAY(4)), j.sale(["Concha Labiata"], DAY(6))])) == {WU_19}


# -- the bonus ------------------------------------------------------------------------


@pytest.mark.parametrize("logged, lived_in, bonus, worth", [
    (False, False, "yes", 5 * 7_774_700), (True, False, "no", 7_774_700), (None, False, "unknown", 7_774_700),
    # Nobody gets the bonus where people live. The real sale of 2026 paid none
    # for the species the real line before it had called not logged.
    (False, True, "no", 7_774_700)])
def test_the_bonus_is_counted_only_where_the_game_said_nobody_had_logged_it(logged, lived_in, bonus, worth):
    found = view(j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1), logged=logged), lived_in=[j.WU_F_A2[0]] if lived_in else ())
    assert [(one.bonus, one.worth_cr) for one in found.samples] == [(bonus, worth)]


def test_what_the_first_of_the_three_scans_said_counts():
    log, last = (j.sampled("Frutexa Acus", j.WU_F_A2, DAY(day), stage, logged=logged)
                 for day, stage, logged in ((1, "Log", False), (2, "Analyse", None)))
    assert view(log, last).samples[0].bonus == "yes"


def walked(place: tuple, day: int, said: bool | None = True) -> dict:
    """Their scan of the planet, and whether somebody had walked there."""
    return j.scanned(place, DAY(day), WasFootfalled=said)


ACUS, A2 = "Frutexa Acus", j.WU_F_A2
STEPPED_OUT = j.changed(j.real("Disembark", "2021"), DAY(1), SystemAddress=int(A2[0]), StarSystem=A2[2], BodyID=A2[1],
                        Body=f"{A2[2]} {A2[3]}")
# What their own lines say of the planet before the sample of the fifth, and the bonus.
WALKED_BEFORE = {
    "somebody had walked there": ([walked(A2, 2)], False, "unknown"),
    "nobody had": ([walked(A2, 2, False)], False, "yes"),
    "no scan says": ([walked(A2, 2, None)], False, "yes"),
    "no scan": ([], False, "yes"),
    "walked there, and logged": ([walked(A2, 2)], True, "no"),
    "walked there, and the sample does not say": ([walked(A2, 2)], None, "unknown"),
    "the first word counts": ([walked(A2, 2, False), walked(A2, 3)], False, "yes"),
    "the first that says anything": ([walked(A2, 2, None), walked(A2, 3)], False, "unknown"),
    "they had been down themself": ([STEPPED_OUT, walked(A2, 2)], False, "yes"),
    "said after their own sample": ([walked(A2, 9)], False, "yes"),
    "another planet of the system": ([walked(j.WU_F_A3, 2)], False, "yes"),
}


@pytest.mark.parametrize("before, logged, bonus", WALKED_BEFORE.values(), ids=WALKED_BEFORE)
def test_not_logged_proves_nothing_where_somebody_had_walked_before_them(before, logged, bonus):
    sample = j.sampled(ACUS, A2, DAY(5), logged=logged)
    found = view(*before, sample)
    worth = (5 if bonus == "yes" else 1) * 7_774_700
    assert [(one.bonus, one.worth_cr) for one in found.samples] == [(bonus, worth)]
    # What a death took and what a trip came to are the same sum.
    died = datetime(2026, 12, 10, 12, tzinfo=timezone.utc)
    lines = [*before, sample, j.changed(j.DIED, DAY(10)), j.changed(j.RECOVER, DAY(10))]
    assert f.losses(lines, [died])[died].worth_cr == worth
    assert f.read_trip([*before, sample], "2026-12-01")["sampled_cr"] == worth


def test_the_first_word_of_any_of_their_commanders_counts_and_a_walk_by_one_is_theirs():
    sample = j.sampled(ACUS, A2, DAY(5), logged=False)

    def of_the_first(other: list[dict]) -> str:
        found = my_samples.views(j.read_from({j.FIRST: [walked(A2, 4), sample], j.SECOND: other}))
        return next(one for one in found if one.commander == "Test Pilot").samples[0].bonus

    assert of_the_first([]) == "unknown"
    assert of_the_first([walked(A2, 2, False)]) == "yes"
    assert of_the_first([STEPPED_OUT]) == "yes"
    holding = route.my_samples_answer(j.read_from({j.FIRST: [walked(A2, 4), sample]})).holdings[0]
    assert (holding.samples_with_bonus, holding.samples_bonus_unknown, holding.samples_cr) == (0, 1, 7_774_700)


# -- nothing on board any more --------------------------------------------------------


def at(day: int, clock: str = "12:00") -> datetime:
    return datetime.fromisoformat(f"2026-12-{day:02}T{clock}:00Z")


def after_saying(*lines, said=(3,)) -> my_samples.View:
    (found,) = my_samples.views(j.read_from({j.FIRST: list(lines)}, said={j.FIRST: tuple(
        one if isinstance(one, datetime) else at(one) for one in said)}))
    return found


EVERYTHING_OF = (*ABOARD, j.sampled("Frutexa Acus", j.WU_F_A3, DAY(2)))


def names(found: my_samples.View) -> list[str]:
    return [one.name for one in found.samples]


def test_what_is_from_before_it_was_said_is_off_the_board():
    assert view(*EVERYTHING_OF).total_cr > 0
    found = after_saying(*EVERYTHING_OF)
    assert (found.total_cr, names(found), found.unfinished, found.scans.bodies) == (0, [], [], 0)
    assert (found.said_at, found.months, found.last_death) == (at(3), {}, None)
    # The moment itself is before it, by the game's own clock; the second after is not.
    line = j.sampled("Concha Labiata", j.WU_F_A2, DAY(3))
    assert names(after_saying(line)) == [] and names(after_saying(line, said=[at(3, "11:59")])) == ["Concha Labiata"]
    # One never picked on foot again, begun before it, is not one of them.
    assert after_saying(j.sampled("Frutexa Acus", j.WU_F_A2, DAY(2), "Log")).unfinished == []


def test_what_is_taken_after_it_counts_as_ever():
    found = after_saying(*EVERYTHING_OF, j.scanned(j.YR_U_3, DAY(4)), j.sampled("Tubus Compagibus", j.YR_U_3, DAY(4)))
    assert names(found) == ["Tubus Compagibus"] and found.scans.bodies == 1 and found.said_at == at(3)
    # One begun before it and finished after it is whole.
    begun = [j.sampled("Tubus Compagibus", j.YR_U_3, DAY(2), stage) for stage in ("Log", "Sample")]
    assert names(after_saying(*begun, j.sampled("Tubus Compagibus", j.YR_U_3, DAY(4)))) == ["Tubus Compagibus"]
    # A body scanned before it and again after it may have been sold: rather too little than too much.
    assert after_saying(*EVERYTHING_OF, j.scanned(j.WU_F_A2, DAY(4))).scans.bodies == 0


def test_a_sample_that_is_sent_after_it_was_said_and_was_taken_before_it_is_off_too():
    """The plugin was behind: the line comes in an hour later, of five minutes before."""
    said = [at(3, "09:20")]
    known = [j.sampled("Concha Labiata", j.WU_F_A2, "2026-12-01T12:00:00Z")]
    late = j.sampled("Stratum Tectonicas", j.YU_P_D4, "2026-12-03T09:15:00Z")
    assert names(after_saying(*known, said=said)) == names(after_saying(*known, late, said=said)) == []


def test_journals_that_come_in_later_bring_income_and_nothing_back():
    # The evening he played on another PC: a death with it all on board, another sample, and a sale of that.
    evening = [j.changed(j.DIED, "2026-12-02T18:00:00Z"), j.changed(j.REBUY, "2026-12-02T18:01:00Z"),
               j.sampled("Tubus Compagibus", j.YR_U_3, "2026-12-02T19:00:00Z"),
               j.sale(["Tubus Compagibus"], "2026-12-02T20:00:00Z"),
               j.sampled("Concha Labiata", j.WU_F_A3, "2026-12-02T21:00:00Z")]
    sold = view(j.sale(["Tubus Compagibus"], DAY(2))).months
    found = after_saying(*EVERYTHING_OF, *evening)
    assert found.total_cr == 0 and found.months == sold and sum(map(sum, sold.values())) > 0
    assert found.last_death.at == at(2, "18:00")
    # That death took what was there then; one after it was said takes nothing once more.
    first, second = at(2, "18:00"), at(5)
    lines = [*EVERYTHING_OF, *evening, j.changed(j.DIED, DAY(5)), j.changed(j.REBUY, DAY(6))]
    lost = f.losses(lines, [first, second], said=(at(3),))
    assert (lost[first].samples, lost[first].bodies) == (2, 1) and lost[first].worth_cr > 0
    assert (lost[second].samples, lost[second].bodies, lost[second].worth_cr) == (0, 0, 0)
    without = f.losses(lines, [first, second])
    assert without[first] == lost[first] and without[second].samples == 1
    # Nor does one take the scans that were off by then.
    alone = [*EVERYTHING_OF, *lines[-2:]]
    assert (f.losses(alone, [second])[second].bodies, f.losses(alone, [second], said=(at(3),))[second].bodies) == (1, 0)


def test_a_death_after_it_does_not_put_a_planet_back_on_the_target_list():
    """What became of it is not known, so it stays sampled. A death before it says that it was lost."""
    rows = j.rows([*LOST, j.changed(j.DIED, DAY(4))])
    assert my_samples.went_with_a_death(rows, [at(3)]) == set()
    assert my_samples.went_with_a_death(rows, [at(1), at(5)]) == {WU_20}
    assert my_samples.went_with_a_death(rows, [at(5)]) == {WU_19, WU_20}


def test_what_was_of_unknown_fate_is_off_too():
    known = [*BEFORE[:3], *AFTER]
    assert view(*known).older != []
    for said, left in ((datetime(2026, 12, 21, 11, 30, tzinfo=timezone.utc), ["Frutexa Acus"]),
                       # In the hole itself, and after everything.
                       (datetime(2026, 12, 21, 9, tzinfo=timezone.utc), ["Frutexa Acus"]), (at(24, "09:20"), [])):
        found = after_saying(*known, said=[said])
        assert (found.older, names(found)) == ([], left), said
    # So it is where the hole is known already.
    hole = j.carried_by(known).hole
    assert my_samples.carried(j.rows(known), hole=hole).older != []
    assert my_samples.carried(j.rows(known), hole=hole, said=[at(24)]).older == []


def test_said_twice_each_holds_and_it_can_be_taken_back_until_a_sale_or_a_death():
    line = [j.sampled("Concha Labiata", j.WU_F_A2, DAY(1)), j.sampled("Frutexa Acus", j.WU_F_A3, DAY(4))]
    twice = after_saying(*line, said=[5, 3])
    assert (twice.said_at, names(twice)) == (at(5), [])
    # The last one taken back, the first still holds.
    assert names(after_saying(*line)) == ["Frutexa Acus"]
    # A sale of scans says nothing of the samples.
    for later, said_at in (([j.sale(["Frutexa Acus"], DAY(6))], None), ([j.changed(j.DIED, DAY(6))], None),
                           ([j.changed(j.SCANS_SOLD, DAY(6))], at(3)), ([j.sampled("Frutexa Acus", j.YR_U_3, DAY(6))], at(3))):
        found = after_saying(*line, *later)
        assert found.said_at == said_at and "Concha Labiata" not in names(found)


def test_it_is_said_of_one_commander_and_in_the_answer_of_that_one():
    answer = route.my_samples_answer(j.read_from(j.STORY, said={j.FIRST: (at(24, "09:20"),)}))
    together, first, second = answer.holdings
    assert (first.total_cr, first.said_empty_at) == (0, at(24, "09:20"))
    assert second == route.my_samples_answer(j.read_from(j.STORY)).holdings[2] and second.said_empty_at is None
    assert (together.total_cr, together.said_empty_at) == (second.total_cr, None)
    assert together.income == route.my_samples_answer(j.read_from(j.STORY)).holdings[0].income
    # Nor does one with no journal lose the page.
    (nothing,) = my_samples.views(my_samples.Read(
        {j.FIRST: "Test Pilot"}, {j.FIRST: None}, my_samples.by_commander([], {j.FIRST: [at(3)]}), ()))
    assert (nothing.said_at, nothing.total_cr) == (at(3), 0)


# -- the scans ------------------------------------------------------------------------


def test_a_real_star_is_worth_what_eddi_says():
    """EDDI's own test of this line (Tests/JournalMonitorTests.cs) says 1,204."""
    assert round(my_samples.scan_worth(j.scan_row(j.STAR))) == 1204


def test_a_real_planet_by_hand():
    """High metal content, 2.428317 Earth masses, found and mapped before."""
    plain = 9654 + 9654 * 0.56591828 * 2.428317 ** 0.2
    scan = j.scan_row(j.PLANET)
    assert my_samples.scan_worth(scan) == pytest.approx(plain)
    assert my_samples.scan_worth(scan, mapped=True) == pytest.approx(plain * 3.3333333333 * 1.3)
    assert my_samples.scan_worth(scan, mapped=True, few_probes=True) == pytest.approx(plain * 3.3333333333 * 1.3 * 1.25)
    new = {**scan, "was_discovered": False, "was_mapped": False}
    assert my_samples.scan_worth(new) == pytest.approx(plain * 2.6)
    assert my_samples.scan_worth(new, mapped=True) == pytest.approx(plain * 3.699622554 * 1.3 * 2.6)
    assert my_samples.scan_worth({**new, "was_discovered": True}, mapped=True) == pytest.approx(plain * 8.0956 * 1.3)
    better = 9654 + 100677
    assert my_samples.scan_worth({**scan, "terraform_state": "Terraformable"}) == pytest.approx(
        plain / 9654 * better)
    # Not said is not "I was first".
    assert my_samples.scan_worth({**scan, "was_discovered": None, "was_mapped": None}) == pytest.approx(plain)
    assert my_samples.scan_worth({**new, "was_discovered": None}) == pytest.approx(plain)


def test_an_earth_like_is_paid_as_one_that_can_be_terraformed():
    """The game's line never calls it one. By hand, for one of Earth's mass; what Spansh says of
    Earth itself (283,628 for the scan, 1,229,056 with the map) is the same."""
    earth = {**j.scan_row(j.PLANET), "planet_class": "Earthlike body", "earth_masses": 1.0, "terraform_state": ""}
    assert my_samples.scan_worth(earth) == pytest.approx((64831 + 116295) * 1.56591828) == pytest.approx(283_628, abs=2)
    assert my_samples.scan_worth(earth, mapped=True) == pytest.approx(1_229_056, abs=2)
    new = {**earth, "was_discovered": False, "was_mapped": False}
    assert round(my_samples.scan_worth(new)) == 737_434
    assert round(my_samples.scan_worth(new, mapped=True), -3) == 3_547_000
    # One that was terraformed is not paid for it twice.
    for state in ("Terraformed", "Terraformable", None):
        assert my_samples.scan_worth({**earth, "terraform_state": state}) == my_samples.scan_worth(earth)


@pytest.mark.parametrize("kind, terraform, mass, scanned, mapped", [
    ("Earthlike body", "", 0.529598, 271_391, 1_176_031),  # Procyon B 7
    ("Water world", "Terraformable", 1.716807, 295_329, 1_279_760),  # Togher B 1
    ("Water world", "", 16.105366, 128_794, 558_108),  # Barnard's Star 2
    ("Ammonia world", "", 1.365088, 155_310, 673_012),  # Kruger 60 A 1
    ("High metal content body", "Terraformable", 0.953812, 172_181, 746_120),  # Duamta 5
    ("High metal content body", "", 0.815, 14_898, 64_559),  # Venus
    ("Metal rich body", "", 0.055, 28_693, 124_339),  # Mercury
    ("Rocky body", "Terraformable", 0.293636, 135_096, 585_419),  # Fulastobo A 3 a
])
def test_real_planets_are_worth_what_spansh_says(kind, terraform, mass, scanned, mapped):
    """Spansh's own sum for a scan and a map, where others had been first at both (1 January 2027)."""
    scan = {**j.scan_row(j.PLANET), "planet_class": kind, "earth_masses": mass, "terraform_state": terraform}
    assert my_samples.scan_worth(scan) == pytest.approx(scanned, abs=2)
    assert my_samples.scan_worth(scan, mapped=True) == pytest.approx(mapped, abs=2)


def test_a_small_body_pays_the_least_and_a_belt_nothing():
    scan = j.scan_row(j.PLANET)
    assert my_samples.scan_worth({**scan, "planet_class": "Icy body", "earth_masses": 0.001}) == 500
    assert my_samples.scan_worth({**scan, "planet_class": None}) is None
    assert view(j.changed(j.PLANET, DAY(1), PlanetClass=None)).scans.bodies == 0


def test_a_map_from_before_the_ship_was_lost_is_lost_too():
    before, after = (view(j.changed(j.DIED, DAY(2)), j.scanned(j.WU_F_A2, DAY(3)), j.mapped(j.WU_F_A2, DAY(day))).scans
                     for day in (1, 4))
    assert (before.mapped, after.mapped) == (0, 1) and after.worth_cr > before.worth_cr


def test_too_many_scans_to_add_up_say_so(monkeypatch):
    monkeypatch.setattr(my_samples, "BODIES_MAX", 1)
    scans = view(j.scanned(j.WU_F_A2, DAY(1)), j.scanned(j.WU_F_A3, DAY(1))).scans
    assert (scans.bodies, scans.complete) == (1, False)


# -- the income -----------------------------------------------------------------------


def test_the_income_of_the_real_sales_by_month():
    paid = sum(one["Value"] + one["Bonus"] for one in j.BIG_SALE["BioData"])
    assert view(j.BIG_SALE, j.SMALL_SALE, j.SCANS_SOLD, j.OLD_SCANS_SOLD).months == {
        "2016-09": (0, 65_018), "2018-11": (0, 3_229_186), "2023-08": (paid, 0), "2026-01": (2_642_096, 0)}


@pytest.mark.parametrize("total, sold_for", [
    # A hired pilot has had 5 %, and 17 %: the scans were sold for the two parts all the same.
    (3_067_727, 3_229_186), (2_680_224, 3_229_186),
    # What a power puts on top is in the total alone.
    (9_687_558, 9_687_558),
    # A line from before the site kept the total has only the parts.
    (None, 3_229_186)])
def test_scans_are_counted_before_a_hired_pilots_share_as_samples_are(total, sold_for):
    line = j.changed(j.SCANS_SOLD, DAY(1), TotalEarnings=total)
    assert line["BaseValue"] + line["Bonus"] == 3_229_186
    assert view(line).months == {"2026-12": (0, sold_for)} and my_samples.sale_income(line["event"], line) == sold_for


def test_the_month_is_the_games_own():
    assert list(view(j.changed(j.SCANS_SOLD, "2026-11-30T23:59:59Z"), j.changed(j.SCANS_SOLD, "2026-12-01T00:00:00Z"))
                .months) == ["2026-11", "2026-12"]


# -- the answer -----------------------------------------------------------------------


def recorded(story=j.STORY) -> dict:
    return route.my_samples_answer(j.read_from(story)).model_dump(mode="json")


def on_the_map(read: my_samples.Read) -> on_map.OnMap:
    """What ``on_map.read`` gives, from the real systems' own records."""
    sold, known = on_map.sold_listed(read), real.records()
    wanted = {*on_map.unsold_listed(read), *(one for listed, _ in sold.values() for one in listed)}
    return on_map.OnMap({id64: on_map.Place(
        one["name"], tuple(one["coords"][axis] for axis in "xyz"),
        next(row["spectral_class"] for row in real.table_rows(one, "bodies") if row["is_main_star"]))
        for id64 in sorted(wanted) if (one := known.get(int(id64)))}, sold)


def recorded_on_map() -> dict:
    read = j.read_from(j.MAP_STORY, where_sold=True)
    return route.my_samples_answer(read, on_the_map(read)).model_dump(mode="json")


def test_the_map_is_told_where_what_is_on_board_lost_and_sold_was_sampled():
    answer = recorded_on_map()
    first = answer["holdings"][1]
    assert [one["system_id64"] for one in first["samples"]] == [j.YR_U_3[0]]
    assert {one["system_id64"] for one in first["taken"][0]["samples"]} == {j.YU_P_D4[0], j.WU_F_A2[0]}
    # Of each commander apart: the second has sold, and nothing of it was sampled in lines that are here.
    assert answer["on_map"]["sold"] == [{"journal_fid": "F1000001", "systems": [j.YR_U_3[0]], "systems_total": 1}]
    assert set(answer["on_map"]["places"]) == {j.YR_U_3[0], j.YU_P_D4[0], j.WU_F_A2[0]}
    assert all(one["star"] for one in answer["on_map"]["places"].values())
    # Nobody else is told, and nobody is without asking.
    assert recorded()["on_map"] is None


def test_the_map_is_given_the_newest_that_were_sold_and_how_many_there_are(monkeypatch):
    read = replace(j.read_from(j.MAP_STORY), sold_in={j.FIRST: [str(one) for one in range(9, 0, -1)], j.SECOND: ["4", "3"]})
    assert on_map.sold_listed(read)[j.FIRST][1] == 9
    monkeypatch.setattr(my_samples, "SOLD_SYSTEMS_MAX", 6)
    # Each of two commanders has half of the room.
    assert on_map.sold_listed(read) == {j.FIRST: (["9", "8", "7"], 9), j.SECOND: (["4", "3"], 2)}


def test_what_was_taken_again_since_is_not_asked_about_for_the_map(monkeypatch):
    again = {**j.MAP_STORY, j.FIRST: [*j.MAP_STORY[j.FIRST], j.sampled("Stratum Tectonicas", j.YU_P_D4, "2026-12-22T21:30:00Z"),
                                      j.changed(j.DIED, "2026-12-22T21:40:00Z")]}
    assert on_map.unsold_listed(j.read_from(j.MAP_STORY)) == [j.YR_U_3[0], j.YU_P_D4[0], j.WU_F_A2[0]]
    assert set(on_map.unsold_listed(j.read_from(again))) == {j.YR_U_3[0], j.YU_P_D4[0], j.WU_F_A2[0]}
    sold = {**again, j.FIRST: [*again[j.FIRST], j.sampled("Stratum Tectonicas", j.YU_P_D4, "2026-12-22T22:00:00Z"),
                               j.sale(["Stratum Tectonicas"], "2026-12-22T23:00:00Z")]}
    assert j.YU_P_D4[0] not in on_map.unsold_listed(j.read_from(sold))
    monkeypatch.setattr(on_map, "UNSOLD_MAX", 2)
    assert on_map.unsold_listed(j.read_from(j.MAP_STORY)) == [j.YR_U_3[0], j.YU_P_D4[0]]


def test_the_systems_of_what_was_sold_come_newest_first_and_no_others():
    lines = [j.sampled("Concha Labiata", j.WU_F_A2, DAY(1)), j.sampled("Frutexa Acus", j.YU_P_D4, DAY(2)),
             j.sale(["Concha Labiata", "Frutexa Acus"], DAY(3)), j.sampled("Osseus Spiralis", j.YR_U_3, DAY(4))]

    def sold_in(*more):
        rows = j.rows([*lines, *more])
        return my_samples.sold_systems(rows, my_samples.carried(rows).samples)
    assert sold_in() == [j.YU_P_D4[0], j.WU_F_A2[0]]
    # Lost with a death is not sold.
    assert sold_in(j.changed(j.DIED, DAY(5))) == [j.YU_P_D4[0], j.WU_F_A2[0]]
    assert sold_in(j.sale(["Osseus Spiralis"], DAY(5))) == [j.YR_U_3[0], j.YU_P_D4[0], j.WU_F_A2[0]]


def test_the_browser_journeys_answer_is_this_codes_own():
    """To record it again:
    PYTHONPATH=apps/api/src:apps/importer/src python -m tests.test_my_samples"""
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == recorded()
    assert json.loads(DIED_FIXTURE.read_text(encoding="utf-8")) == recorded(j.DIED_STORY)
    assert json.loads(TWICE_FIXTURE.read_text(encoding="utf-8")) == recorded(j.DIED_TWICE_STORY)
    assert json.loads(MAP_FIXTURE.read_text(encoding="utf-8")) == recorded_on_map()


def test_the_recorded_answer_after_a_death_names_what_went_and_where():
    together, first, second = recorded(j.DIED_STORY)["holdings"]
    (lost,) = first["taken"]
    assert together["taken"] == [lost] and second["taken"] == [] and first["samples"] == []
    assert (lost["commander"], lost["journal_fid"], lost["at"], lost["ship_lost"]) == (
        "Test Pilot", "F1000001", "2026-12-22T20:00:00Z", False)
    assert sorted((one["name"], one["system_name"], one["body_name"], one["taken_again"]) for one in lost["samples"]) == [
        ("Concha Labiata", j.WU_F_A3[2], f"{j.WU_F_A3[2]} A 3", False),
        ("Frutexa Acus", j.WU_F_A2[2], f"{j.WU_F_A2[2]} A 2", False),
        ("Stratum Tectonicas", j.YU_P_D4[2], f"{j.YU_P_D4[2]} D 4", False)]
    assert (lost["samples_total"], lost["taken_again"], lost["at_least"], lost["older"]) == (3, 0, False, 0)
    assert lost["worth_cr"] == sum(one["worth_cr"] for one in lost["samples"]) > 0
    # The story without a death tells of none: its one death is months old.
    assert all(one["taken"] == [] for one in recorded()["holdings"])


def test_all_commanders_together_are_the_sum_of_each():
    together, first, second = recorded()["holdings"]
    assert (together["commander"], first["commander"], second["commander"]) == (None, "Test Pilot", "Second Pilot")
    for key in ("samples_total", "samples_cr", "samples_with_bonus", "samples_bonus_unknown", "total_cr"):
        assert together[key] == first[key] + second[key], key
    assert together["scans"]["worth_cr"] == first["scans"]["worth_cr"] + second["scans"]["worth_cr"]
    assert first["total_cr"] == first["samples_cr"] + first["scans"]["worth_cr"] == 108_146_755
    assert [view_["journal_fid"] for view_ in (together, first, second)] == [None, *j.FIDS.values()]
    # In all of them together each sample says whose it is.
    whose = [one["commander"] for one in together["samples"]]
    assert {name: whose.count(name) for name in set(whose)} == {
        "Test Pilot": first["samples_total"], "Second Pilot": second["samples_total"]}
    assert first["samples_total"] > 0 and second["samples_total"] > 0
    income = [{one["month"]: (one["samples_cr"], one["scans_cr"]) for one in view_["income"]}
              for view_ in (together, first, second)]
    assert income[0]["2026-10"] == income[2]["2026-10"] and income[0]["2026-11"] == income[1]["2026-11"]
    # The scan from before the death on foot is still there; its sample is not.
    assert first["scans"]["bodies"] == 5 and "Tubus Compagibus" not in {one["name"] for one in first["samples"]}


def test_the_answer_says_when_the_oldest_sample_on_board_was_taken():
    lines = [j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1)), j.sampled("Concha Labiata", j.WU_F_A3, DAY(3)),
             j.sampled("Osseus Spiralis", j.YR_U_3, DAY(4))]

    def since(*more):
        return route._holding(view(*lines, *more)).samples_since
    assert since() == j.written_at(lines[0])
    # What a sale left out is told apart, and is not among them.
    assert since(j.sale(["Frutexa Acus"], DAY(5))) is None
    assert since(j.sale(["Frutexa Acus"], "2026-12-02T12:00:00Z")) == j.written_at(lines[1])
    assert since(j.changed(j.DIED, DAY(5))) is None
    # Of all of them together it is the oldest of any.
    together, first, second = recorded()["holdings"]
    assert together["samples_since"] == min(first["samples_since"], second["samples_since"])


def test_the_answer_says_what_tells_how_old_the_journals_are():
    """Of each commander apart: the pages say from it whether a figure is today's."""
    at, heard = datetime(2026, 12, 22, 9, tzinfo=timezone.utc), datetime(2026, 12, 23, 18, tzinfo=timezone.utc)
    read = replace(j.read_from(j.STORY), seen={j.SECOND: my_samples.Seen(True, at)}, plugin_heard_at=heard,
                   plugin_sends=True)
    answer = route.my_samples_answer(read)
    assert answer.plugin_heard_at == heard and answer.plugin_sends is True
    assert [(one.by_plugin, one.seen_at) for one in answer.holdings] == [(False, None), (False, None), (True, at)]


def test_scans_that_could_not_be_read_in_time_leave_the_samples():
    read = replace(j.read_from(j.STORY), scans=None)
    for one in route.my_samples_answer(read).holdings:
        assert one.scans is None and one.total_cr == one.samples_cr > 0


def test_a_member_with_no_commander_or_no_journal():
    assert my_samples.views(my_samples.Read({}, {}, {}, ())) == []
    (nothing,) = my_samples.views(my_samples.Read({j.FIRST: "Test Pilot"}, {j.FIRST: None}, {}, ()))
    assert (nothing.commander, nothing.read_to, nothing.total_cr, nothing.samples, nothing.months) == ("Test Pilot", None, 0, [], {})


@pytest.fixture
def ask(monkeypatch):
    limiter.reset()

    async def who_is_asking(request):
        return request.headers.get("X-Test-Member") and AuthenticatedUser(
            account_id=uuid.UUID(int=7), commander_name=None, is_owner=False,
            recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())

    class Pool:
        def acquire(self):
            return self

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

    monkeypatch.setattr(targets_route, "get_request_user", who_is_asking)

    def get(reads, signed_in=True, query=""):
        monkeypatch.setattr(my_samples, "read", reads)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = Pool

        async def run():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://exo.test") as client:
                return await client.get(f"/api/v1/exobiology/my-samples{query}",
                                        headers={"X-Test-Member": "1"} if signed_in else {})
        return asyncio.run(run())
    yield get
    limiter.reset()


def test_the_address_is_for_the_member_alone(ask):
    asked = []

    async def reads(_, account_id, where_sold):
        assert where_sold is False
        asked.append(account_id)
        return j.read_from(j.STORY)

    assert ask(reads, signed_in=False).status_code == 401 and asked == []
    response = ask(reads)
    assert response.json() == recorded() and asked == [uuid.UUID(int=7)]
    assert response.headers["cache-control"] == "private, no-store"


@pytest.mark.parametrize("trouble", [asyncpg.exceptions.QueryCanceledError("canceled"), TimeoutError()])
def test_places_that_take_too_long_leave_the_samples(ask, monkeypatch, trouble):
    async def reads(_, account_id, where_sold):
        assert where_sold is True
        return j.read_from(j.STORY, where_sold=True)

    async def slow(*_):
        raise trouble

    async def galaxy(_):
        return "v3_gen_1"
    monkeypatch.setattr(route, "_galaxy", galaxy)
    monkeypatch.setattr(on_map, "read", slow)
    response = ask(reads, query="?on_map=true")
    assert response.status_code == 200 and response.json() == recorded()


@pytest.mark.parametrize("trouble", [
    asyncpg.exceptions.QueryCanceledError("canceled"), TimeoutError(), my_samples.TooManyLines()])
def test_journals_that_cannot_be_read_say_so(ask, trouble):
    async def reads(*_, **__):
        raise trouble

    response = ask(reads)
    assert response.status_code == 503 and "could not be read" in response.json()["detail"]


# -- the target list ------------------------------------------------------------------

STRATUM, EVERYTHING = (rules.CHOICES[choice].species for choice in ("stratum-tectonicas", "high-value"))
WHEN = real.RECORDED - timedelta(days=9)


def with_sampled(found: targets.Found, **mine: str) -> targets.Found:
    """The search, by a member who has sampled ``species`` on the planet."""
    numbers = {one.name: one.body_pk for one in found.planets}
    return replace(found, sampled={numbers[name]: {species: WHEN for species in these.split()}
                                   for name, these in mine.items()})


def ranked(species, found):
    return targets.ranked(species, found, 30, real.RECORDED)


def planet_on(stops, name: str) -> targets.Target:
    return next(target for stop in stops for target in stop.targets if target.planet.name == name)


def test_a_sampled_planet_adds_nothing_to_its_trip_and_a_finished_system_comes_last():
    found = real.found_near(STRATUM)
    before = ranked(STRATUM, found)
    first = next(one for one in before if len(one.targets) == 2)
    alone = next(one for one in before if len(one.targets) == 1)
    assert (len(first.targets), len(alone.targets)) == (2, 1)
    names = [first.targets[0].planet.name, alone.targets[0].planet.name]
    after = ranked(STRATUM, with_sampled(found, **{name: "stratum_07" for name in names}))
    assert [planet_on(after, name).sampled_at for name in names] == [WHEN, WHEN]
    stop = next(one for one in after if one.system == first.system)
    assert stop.targets[-1].planet.name == names[0] and stop.pay_cr == first.targets[1].pay_cr
    assert after[-1].system == alone.system and after[-1].sampled and not after[-2].sampled
    answer = targets_route.answer(rules.CHOICES["stratum-tectonicas"], targets_route.ExobiologyPlace(id64="1", name="x"), 60, 30,
                                  with_sampled(found, **{name: "stratum_07" for name in names}), real.RECORDED)
    assert (answer.total, answer.total_stops) == (sum(len(one.targets) for one in before) - 2, len(before) - 1)
    assert sum(target.sampled_at == WHEN for one in answer.stops for target in one.targets) >= 1


def test_another_species_of_the_genus_rules_this_one_out():
    found = real.found_near(STRATUM)
    name = ranked(STRATUM, found)[0].targets[0].planet.name
    after = ranked(STRATUM, with_sampled(found, **{name: "stratum_02"}))
    assert name not in {target.planet.name for stop in after for target in stop.targets}


def test_a_planet_with_more_left_to_sample_stays_for_the_rest():
    found = real.found_near(EVERYTHING, start=real.STOCK_14, name="spansh-species-sightings")
    before = next(target for stop in ranked(EVERYTHING, found) for target in stop.targets
                  if sum(one.counted for one in target.finds) > 1)
    mine, *others = [one for one in before.finds if one.counted]
    name = before.planet.name
    after = planet_on(ranked(EVERYTHING, with_sampled(found, **{name: mine.species["species_code"].casefold()})), name)
    assert after.sampled_at is None
    assert [one.species["id"] for one in after.finds if one.counted] == [one.species["id"] for one in others]
    (done,) = [one for one in after.finds if one.sampled_at]
    assert done.species is mine.species and not done.counted and after.pay_cr < before.pay_cr


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(recorded(), indent=2) + "\n", encoding="utf-8")
    DIED_FIXTURE.write_text(json.dumps(recorded(j.DIED_STORY), indent=2) + "\n", encoding="utf-8")
    TWICE_FIXTURE.write_text(json.dumps(recorded(j.DIED_TWICE_STORY), indent=2) + "\n", encoding="utf-8")
    MAP_FIXTURE.write_text(json.dumps(recorded_on_map(), indent=2) + "\n", encoding="utf-8")
