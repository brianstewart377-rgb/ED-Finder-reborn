"""Where to sell samples and scans (edfinder_api/exobiology/to_sell.py), and
the jump range the page is filled in with (jump_range.py), without a database.

The stations are the real ones of tests/fixtures/exobiology/spansh-stations.json
and the scans real journal lines, CHANGED to other places and times
(tests/helpers/my_journal.py). What PostgreSQL chooses is checked in
tests/test_exobiology_database.py.
"""
from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://exobiology-test.invalid")

from edfinder_api.exobiology import jump_range, targets, to_sell  # noqa: E402
from edfinder_api.routers import exobiology_samples as route  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402
from tests.helpers import my_flights as flights  # noqa: E402
from tests.helpers import my_journal as j  # noqa: E402
from v3_spansh.adapter import VOCABULARY  # noqa: E402

FIXTURE = Path(__file__).resolve().parents[1] / "apps/web/cypress/fixtures/journeys/exobiology-where-to-sell.json"
SEEN = targets.LastSeen(real.ETA_CARINAE, "Eta Carinae", datetime(2026, 12, 21, 20, tzinfo=timezone.utc), "journal")
SERVICES = {name: number for number, name in VOCABULARY["station_service"].values()}
KINDS = dict(VOCABULARY["station_type"].values())


# As if a member had claimed the further one of the two.
CLAIMED = next(id64 for id64, record in real.stations().items() if record["name"] == "CPD-65 2513")


# As if somebody had docked at one of the two since migration 055, at the time
# of Spansh's record of it: the faction is the real one there.
DOCKED = [{"market_id": 4302744835, "system_id64": CLAIMED, "faction": "Kumo Council",
           "last_seen_at": datetime(2026, 12, 17, 9, 27, 5, tzinfo=timezone.utc)}]


def found_from(start: int = real.ETA_CARINAE, own: tuple[int, ...] = ()) -> to_sell.Nearest:
    """What ``to_sell.nearest`` reads of the two real systems from another one:
    the choosing it leaves to PostgreSQL is written a second time here, and
    tests/test_exobiology_database.py holds the two together."""
    centre = [real.records()[start]["coords"][axis] for axis in "xyz"]
    near = {id64: math.dist(centre, [record["coords"][axis] for axis in "xyz"])
            for id64, record in real.stations().items()}

    def places(service: str) -> to_sell.Places:
        rows = []
        for id64, record in real.stations().items():
            offers = {row["station_pk"] for row in real.table_rows(record, "station_service_current")
                      if row["station_service_id"] == SERVICES[service]}
            rows += [{**row, "distance": near[id64], "seen_at": row["source_updated_at"]}
                     for row in real.table_rows(record, "stations")
                     if row["station_pk"] in offers and not row["is_fleet_carrier"]]
        found = to_sell.stations_from(rows, KINDS, {}, {id64: record["name"] for id64, record in real.stations().items()},
                                      {id64: tuple(record["coords"][axis] for axis in "xyz")
                                       for id64, record in real.stations().items()})
        return to_sell.with_who_runs_them(to_sell.best(found, [one for one in found if one.system_id64 in own]), DOCKED)
    return to_sell.Nearest(places(to_sell.SAMPLES), places(to_sell.SCANS), max(near.values()))


def test_the_nearest_station_is_named_with_all_a_member_needs_to_go_there():
    one = found_from().samples.nearest
    assert (one.name, one.system_name, one.kind, one.largest_pad) == (
        "The Pipework", "NGC 5315 Sector PD-S b4-1", "Dodec Starport", "L")
    assert round(one.distance_ly) == 3118 and round(one.distance_to_arrival_ls) == 5037
    assert one.seen_at == datetime(2026, 12, 17, 6, 29, 28, tzinfo=timezone.utc)


STATION = to_sell.Station("A", "Planetary Outpost", 1, "Sol", 10.0, 500.0, None, SEEN.seen_at)


def test_a_large_pad_further_on_is_named_only_where_the_nearest_is_not_known_to_have_one():
    large = replace(STATION, name="B", distance_ly=14.0, largest_pad="L")
    further = replace(large, name="C", distance_ly=20.0)
    assert to_sell.best([further, large, STATION]) == to_sell.Places(STATION, large)
    medium = replace(STATION, largest_pad="M")
    assert to_sell.best([medium]) == to_sell.Places(medium, None)
    assert to_sell.best([large, further]) == to_sell.Places(large, None)
    assert to_sell.best([]) == to_sell.Places()


def test_the_members_own_port_is_named_beside_the_nearest_however_far_it_is():
    further = replace(STATION, name="B", distance_ly=341.0)
    nearer = replace(further, name="C", distance_ly=212.0)
    assert to_sell.best([STATION], [further, nearer]) == to_sell.Places(STATION, None, nearer)
    # Where nobody else is known to buy, theirs is still named.
    assert to_sell.best([], [further]) == to_sell.Places(own=further)
    told = found_from(own=(CLAIMED,)).samples
    assert (told.nearest.name, told.own.name, told.own.system_name) == ("The Pipework", "Zhuravleva Landing", "CPD-65 2513")


def test_the_map_is_told_where_it_is_and_never_sol_for_a_place_that_is_not_known():
    """The galaxy keeps a system whose place it does not know as if it were Sol."""
    def place(station: to_sell.Station) -> dict | None:
        answer = route.where_to_sell_answer(SEEN, to_sell.Nearest(to_sell.Places(station)))
        return answer.model_dump(mode="json")["samples"]["nearest"]["place"]
    pipework = found_from().samples.nearest
    assert place(pipework) == real.stations()[pipework.system_id64]["coords"]
    assert place(replace(pipework, place=(0.0, 0.0, 0.0))) is None and place(replace(pipework, place=None)) is None
    assert place(replace(pipework, system_id64=10477373803, place=(0.0, 0.0, 0.0))) == {"x": 0.0, "y": 0.0, "z": 0.0}


def test_who_runs_a_station_is_said_where_somebody_docked_and_nowhere_else():
    told = found_from(own=(CLAIMED,)).samples
    assert (told.own.run_by, told.own.run_by_seen_at) == ("Kumo Council", DOCKED[0]["last_seen_at"])
    assert (told.nearest.run_by, told.nearest.run_by_seen_at) == (None, None)
    # Last seen in another system, the number says nothing of this one.
    moved = to_sell.with_who_runs_them(replace(told, own=replace(told.own, run_by=None)), [{**DOCKED[0], "system_id64": 1}])
    assert moved.own.run_by is None


def test_in_one_system_a_large_pad_comes_first_unless_it_is_a_long_flight_away():
    near, far = replace(STATION, largest_pad="L", distance_to_arrival_ls=40.0), replace(
        STATION, name="B", largest_pad="L", distance_to_arrival_ls=200_000.0)
    unknown = replace(STATION, name="C", largest_pad="L", distance_to_arrival_ls=None)
    assert to_sell.best([STATION, unknown, far, near]).nearest == near
    further = replace(near, distance_to_arrival_ls=5_000.0)
    assert to_sell.best([STATION, further]) == to_sell.Places(further, None)
    # Then both are named: the short flight, and the pad for certain.
    assert to_sell.best([STATION, far]) == to_sell.Places(STATION, far)
    # A flight that is not known may be a short one; 200,000 ls is not.
    assert to_sell.best([far, unknown]).nearest == unknown


def test_the_largest_pad_is_what_the_market_says_or_what_every_station_of_its_kind_has():
    row = {"name": "A", "station_type_id": 4, "system_id64": 1, "distance": 3.0, "distance_from_arrival_ls": 9.0,
           "market_id": 7, "seen_at": SEEN.seen_at}
    of = lambda kind, pads: to_sell.stations_from(  # noqa: E731
        [{**row, "station_type_id": kind}], KINDS, pads, {1: "Sol"})[0].largest_pad
    assert (KINDS[4], of(4, {}), of(4, {7: None}), of(4, {7: "S"})) == ("Outpost", "M", "M", "S")
    assert (KINDS[6], of(6, {}), of(6, {7: "L"}), of(None, {})) == ("Planetary Outpost", None, "L", None)
    assert to_sell.stations_from([row], KINDS, {}, {}) == []


def test_every_statement_is_filled_in():
    for text in (to_sell.LOOKED_SQL, to_sell.STATIONS_SQL, to_sell.OWN_SQL):
        filled = to_sell.statement(text, "v3_gen_x")
        assert "{" not in filled and "}" not in filled
    # The two that look for stations look for the same ones.
    for text in (to_sell.STATIONS_SQL, to_sell.OWN_SQL):
        filled = to_sell.statement(text, "v3_gen_x")
        assert "FROM v3_gen_x.stations s" in filled and "NOT s.is_fleet_carrier" in filled and "LIMIT 40" in filled


def test_nothing_is_made_up_where_nothing_was_found():
    empty = route.where_to_sell_answer(SEEN, to_sell.Nearest(looked_to_ly=812.34)).model_dump()
    assert empty["samples"] == empty["scans"] == {"nearest": None, "large_pad": None, "own": None, "carrier": None}
    assert empty["looked_to_ly"] == 812.3
    unknown = route.where_to_sell_answer(None, to_sell.Nearest()).model_dump()
    assert unknown["last_seen"]["system"] is None and unknown["looked_to_ly"] is None


def recorded() -> dict:
    return route.where_to_sell_answer(SEEN, found_from(own=(CLAIMED,))).model_dump(mode="json")


def test_the_browser_journeys_answer_is_this_codes_own():
    """To record it again:
    PYTHONPATH=apps/api/src:apps/importer/src python -m tests.test_to_sell"""
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == recorded()


# -- the jump range -------------------------------------------------------------------


def jumps(*lines: dict, commander=j.FIRST) -> list[dict]:
    """The lines as ``JUMPS_SQL`` gives them, newest first."""
    return [{"commander_id": commander, "jumped_at": row["event_timestamp"], "system_id64": row["system_id64"],
             "jump_ly": str(row["payload"]["JumpDist"])} for row in reversed(j.rows(list(lines), commander))]


DAY = datetime(2026, 12, 20, 19, tzinfo=timezone.utc)


def after(minutes: int = 0, days: int = 0) -> str:
    return (DAY + timedelta(days=days, minutes=minutes)).isoformat().replace("+00:00", "Z")


STORY = [flights.jump(flights.HOME, flights.ETA, after(0)), flights.jump(flights.ETA, flights.UU_F, after(9)),
         flights.jump(flights.UU_F, flights.JO_N, after(18)), flights.jump(flights.JO_N, flights.YU_P, after(27))]


def lengths(lines: list[dict]) -> list[float]:
    return [line["JumpDist"] for line in lines]


def test_the_box_is_filled_with_the_longest_jump_lately():
    found = jump_range.longest(jump_range.lately(jumps(*STORY)), ())
    best = max(STORY[1:], key=lambda line: line["JumpDist"])
    assert found.ly == math.floor(best["JumpDist"] * 10) / 10 <= best["JumpDist"]
    assert found.at == j.written_at(best)


def test_a_jump_a_star_helped_along_does_not_count():
    best = max(STORY[1:], key=lambda line: line["JumpDist"])
    began = str(STORY[STORY.index(best) - 1]["SystemAddress"])
    found = jump_range.longest(jump_range.lately(jumps(*STORY)), {began})
    assert found.ly == math.floor(sorted(lengths(STORY[1:]))[-2] * 10) / 10


def test_only_the_last_month_of_the_commander_who_jumped_last_counts():
    long_ago = [{**line, "timestamp": after(days=-31 - number), "JumpDist": 90.0}
                for number, line in enumerate(STORY)]
    mine = jumps(*long_ago, *STORY)
    other = jumps({**STORY[0], "timestamp": after(-60), "JumpDist": 88.0}, commander=j.SECOND)
    everyone = sorted([*mine, *other], key=lambda row: row["jumped_at"], reverse=True)
    assert jump_range.longest(jump_range.lately(everyone), ()).ly == math.floor(max(lengths(STORY)) * 10) / 10


def flown(*jumps_made: tuple[float, float]) -> list[dict]:
    """The lines of the story again, oldest first, each so long and with so much
    fuel burnt, as ``JUMPS_SQL`` gives them. The first only says where they were."""
    assert len(jumps_made) < len(STORY) * 3
    lines = [{**STORY[number % len(STORY)], "timestamp": after(9 * number), "JumpDist": ly, "FuelUsed": fuel}
             for number, (ly, fuel) in enumerate([(10.0, 1.0), *jumps_made])]
    return [{**row, "fuel_t": str(line["FuelUsed"])} for row, line in zip(jumps(*lines), reversed(lines), strict=True)]


# An explorer: 5.1 t for 42.3 ly, and less for a shorter jump as the game's drives burn it.
EXPLORER = [(42.3, 5.1), (38.0, 3.93), (41.9, 4.98)]
# One jump made twice as long with materials: about the same fuel as a whole jump without.
BOOSTED = (84.6, 5.0)
# A small ship with a small drive: 3 t for 15.9 ly.
COURIER = [(15.9, 3.0), (12.0, 1.51), (15.2, 2.69)]


def test_a_jump_made_longer_with_materials_does_not_count():
    """It burnt a fifth of what the ship burns for that length."""
    for story in ([*EXPLORER[:2], BOOSTED, *EXPLORER], [*EXPLORER, BOOSTED, EXPLORER[1]], [BOOSTED, *EXPLORER]):
        assert jump_range.longest(jump_range.lately(flown(*story)), ()).ly == 42.3
    # Without what was burnt it cannot be told, and counts as it did.
    unknown = [{**row, "fuel_t": None} for row in flown(*EXPLORER[:2], BOOSTED, *EXPLORER)]
    assert jump_range.longest(jump_range.lately(unknown), ()).ly == 84.6


def test_a_jump_the_game_says_was_boosted_is_left_out_before_the_fuel_is_looked_at():
    """Two of the newest three were boosted: by their fuel alone they were the ship."""
    story = [*EXPLORER, BOOSTED, EXPLORER[1], BOOSTED]

    def longest(note):
        # ``->>`` gives a number or a yes in words, and nothing where the line has no such field.
        rows = [{**row, "boosted": note if float(row["jump_ly"]) == BOOSTED[0] else None} for row in flown(*story)]
        return jump_range.longest(jump_range.lately(rows), ()).ly
    # From an older plugin or the page's upload: as it was, and wrong here.
    assert longest(None) == 84.6 == longest("0") == longest("false")
    assert longest("3") == longest("1") == longest("true") == 42.3
    assert "'BoostUsed' AS boosted" in jump_range.JUMPS_SQL and "'BoostUsed' AS boosted" in jump_range.JUMPS_OF_ONE_SQL
    # Nothing but boosted jumps: there is no range to fill in.
    only = [{**row, "boosted": "2"} for row in flown(BOOSTED, BOOSTED)]
    assert jump_range.longest(jump_range.lately(only), ()) is None


def test_the_jumps_of_another_ship_do_not_count():
    """An evening in a small ship after a week in the explorer: the range is the small ship's."""
    assert jump_range.longest(jump_range.lately(flown(*EXPLORER, BOOSTED, *COURIER)), ()).ly == 15.9
    assert jump_range.longest(jump_range.lately(flown(*COURIER, *EXPLORER)), ()).ly == 42.3
    # The first jump in another ship is one against two: the range is still the ship's of before.
    assert jump_range.longest(jump_range.lately(flown(*EXPLORER, COURIER[0])), ()).ly == 42.3
    assert jump_range.longest(jump_range.lately(flown(*EXPLORER, *COURIER[:2])), ()).ly == 15.9


def test_one_ship_with_more_or_less_aboard_is_one_ship():
    """A full hold or an empty tank changes what a jump burns by less than a half."""
    story = [(30.0, 3.0), (36.0, 3.6), (24.0, 2.2), (33.0, 4.5)]
    assert jump_range.longest(jump_range.lately(flown(*story)), ()).ly == 36.0


@pytest.mark.parametrize("fuel", ["", "x", "nan", "0", "-1", "inf"])
def test_fuel_that_is_none_is_not_gone_by(fuel):
    rows = [{**row, "fuel_t": fuel} for row in flown(*EXPLORER[:2], BOOSTED, *EXPLORER)]
    assert jump_range.longest(jump_range.lately(rows), ()).ly == 84.6


@pytest.mark.parametrize("text", [None, "", "x", "nan", "4.99", "501", "-20"])
def test_a_length_that_is_none_gives_nothing(text):
    row = {"commander_id": 1, "jumped_at": DAY, "system_id64": "2", "jump_ly": text}
    assert jump_range.longest([(row, "1")], ()) is None


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(recorded(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
