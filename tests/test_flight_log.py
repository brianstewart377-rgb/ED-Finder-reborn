"""The flight log: a member's own travels, a day at a time
(edfinder_api/journal/flight_log.py). What a day comes to, without a database.

The systems are real, the flying is made up, and the scans, samples and sales
are real lines moved there (tests/helpers/my_flights.py says how). What
PostgreSQL chooses is checked in tests/test_flight_log_database.py.
"""
from __future__ import annotations

import json
import os
from pathlib import Path

os.environ.setdefault("CORS_ORIGINS", "https://flight-log-test.invalid")

from edfinder_api.exobiology import my_samples  # noqa: E402
from edfinder_api.journal import flight_log  # noqa: E402
from edfinder_api.routers import v3_journal as route  # noqa: E402
from tests.helpers import my_flights as f, my_journal as j  # noqa: E402

FIXTURE = Path(__file__).resolve().parents[1] / "apps/web/cypress/fixtures/journeys/flight-log.json"
MINE = f.STORY[j.FIRST]
LONG = "2026-12-20"


def day(*lines, on: str = LONG, zone: str = "UTC") -> dict:
    return f.read_day(list(lines), on, zone)


def names(found: dict) -> list[str]:
    return [stop["system_name"] for stop in found["stops"]]


def test_the_days_stops_are_in_the_order_they_were_flown():
    found = day(*MINE)
    assert names(found) == [f.ETA, f.UU_F, f.JO_N, f.YU_P, f.WU_F, f.YR_U, f.ETA]
    assert [stop["came_by"] for stop in found["stops"]] == [None, *["jump"] * 5, "carrier"]
    assert all(stop["joined"] for stop in found["stops"][1:])
    # Where the day began: the day before's last system, with no time.
    assert (found["stops"][0]["at"], found["stops"][0]["bodies_scanned"]) == (None, 0)
    assert found["stops"][1]["at"] == "2026-12-20T18:58:00+00:00"


def test_the_totals_are_the_sums_of_the_day():
    found = day(*MINE)
    flown, carried = (sum(stop["distance_ly"] for stop in found["stops"] if stop["came_by"] == by)
                      for by in ("jump", "carrier"))
    # The game counts a carrier's jump with the others, and none of its light years.
    assert (found["jumps"], found["light_years"]) == (6, round(flown, 1))
    assert (found["carrier_jumps"], found["carried_ly"]) == (1, round(carried, 1)) and carried > 10
    # The carrier's line gives no length: it is how far apart the two are.
    assert abs(found["stops"][-1]["distance_ly"] - f.math.dist(f.place(f.YR_U), f.place(f.ETA))) < 0.01
    assert found["bodies_scanned"] == sum(stop["bodies_scanned"] for stop in found["stops"]) == 13
    paid = sum(one["Value"] + one["Bonus"] for one in map(
        j.sold_entry, ("Stratum Tectonicas", "Frutexa Acus", "Concha Labiata")))
    last = found["stops"][-1]
    assert (last["sold_samples_cr"], last["sold_scans_cr"]) == (paid, 3_229_186)
    assert found["earned_cr"] == paid + 3_229_186


def test_what_was_done_is_told_where_it_was_done():
    stop = day(*MINE)["stops"][3]
    assert (stop["bodies_scanned"], stop["bodies_mapped"], stop["first_discoveries"]) == (8, 1, 8)
    # Three scans of a species are one sample.
    assert stop["samples"] == ["Stratum Tectonicas"]


def test_a_body_scanned_on_an_earlier_day_is_no_new_discovery():
    # The game says "not discovered" again until the scans are sold.
    first, again = (day(*MINE, on=on)["stops"] for on in ("2026-12-17", LONG))
    assert (first[-1]["system_name"], first[-1]["first_discoveries"]) == (f.UU_F, 1)
    assert (again[1]["system_name"], again[1]["bodies_scanned"], again[1]["first_discoveries"]) == (f.UU_F, 1, 0)


def test_the_second_visit_of_a_day_discovers_nothing_twice():
    lines = (f.jump(f.ETA, f.YU_P, f"{LONG}T10:00:00Z"), f.scan(f.YU_P, 35, f"{LONG}T10:01:00Z", **f.NEW),
             f.jump(f.YU_P, f.WU_F, f"{LONG}T11:00:00Z"), f.jump(f.WU_F, f.YU_P, f"{LONG}T12:00:00Z"),
             f.scan(f.YU_P, 35, f"{LONG}T12:01:00Z", **f.NEW), f.scan(f.YU_P, 37, f"{LONG}T12:02:00Z", **f.NEW))
    found = day(*lines)
    assert [stop["first_discoveries"] for stop in found["stops"]] == [1, 0, 1]
    assert ([stop["bodies_scanned"] for stop in found["stops"]], found["bodies_scanned"]) == ([1, 0, 2], 2)


def test_a_body_mapped_before_it_was_found_is_old_ground():
    old = f.scan(f.YU_P, 35, f"{LONG}T10:01:00Z", WasDiscovered=False, WasMapped=True)
    assert [stop["first_discoveries"] for stop in day(old)["stops"]] == [0]
    # Nor is anything else there: a star is not mapped, and the beacon calls it new.
    (*_, stop) = day(*f.an_old_system(LONG))["stops"]
    assert (stop["bodies_scanned"], stop["first_discoveries"]) == (3, 0)


def test_a_belt_is_no_body():
    belt = j.changed(f.scan(f.YU_P, 35, f"{LONG}T10:01:00Z"), f"{LONG}T10:02:00Z", BodyID=90, PlanetClass=None)
    assert day(belt)["bodies_scanned"] == 0


def test_no_line_is_drawn_over_a_gap_in_the_journals():
    # The jump was 40 ly, and the last system the journals name is nearer.
    found = day(*MINE, on="2026-12-19")
    assert names(found) == [f.ETA] and not found["stops"][0]["joined"]
    assert found["jumps"] == 1 and found["light_years"] > 0
    lines = (f.jump(f.ETA, f.UU_F, f"{LONG}T10:00:00Z"), f.jump(f.YR_U, f.WU_F, f"{LONG}T11:00:00Z"),
             f.jump(f.WU_F, f.YR_U, f"{LONG}T12:00:00Z"))
    assert [stop["joined"] for stop in day(*lines)["stops"]] == [False, False, True]


def test_a_carrier_too_far_away_was_not_jumped_from_there():
    far = {**f.carrier_jump(f.YU_P, f"{LONG}T10:00:00Z"), "StarPos": [0, 0, 0], **{
        "StarSystem": "Sol", "SystemAddress": flight_log.SOL_ID64}}
    found = day(far, f.carrier_jump(f.ETA, f"{LONG}T12:00:00Z"))
    assert [(stop["joined"], stop["distance_ly"]) for stop in found["stops"]] == [(False, None)] * 2
    # Two jumps that the game counts, and how far they went is not known.
    assert (found["jumps"], found["carrier_jumps"], found["light_years"], found["carried_ly"]) == (2, 2, 0, 0)


def test_a_day_with_no_jump_is_the_place_the_member_was_in():
    yesterday = f.jump(f.ETA, f.YU_P, "2026-12-19T22:00:00Z")
    found = day(yesterday, j.sampled("Stratum Tectonicas", j.YU_P_D4, f"{LONG}T10:00:00Z"),
                j.changed(j.SCANS_SOLD, f"{LONG}T11:00:00Z"))
    (stop,) = found["stops"]
    # A sale names no system: it was made where the member was.
    assert (stop["system_name"], stop["at"], stop["came_by"]) == (f.YU_P, f"{LONG}T10:00:00+00:00", None)
    assert (stop["samples"], found["earned_cr"], found["jumps"]) == (["Stratum Tectonicas"], 3_229_186, 0)


def test_a_sample_whose_last_line_comes_in_the_next_system_is_of_the_stop_it_was_taken_at():
    """The game writes it when the tool is next in the hand, and it names the system of the plant."""
    first = f.jump(f.ETA, f.YU_P, f"{LONG}T10:00:00Z"), f.jump(f.YU_P, f.WU_F, f"{LONG}T11:00:00Z")
    late = j.sampled("Stratum Tectonicas", j.YU_P_D4, f"{LONG}T11:20:00Z")
    after = f.scan(f.WU_F, 2, f"{LONG}T11:21:00Z")
    found = day(*first, late, after)["stops"]
    assert [(stop["system_name"], stop["samples"], stop["bodies_scanned"]) for stop in found] == [
        (f.YU_P, ["Stratum Tectonicas"], 0), (f.WU_F, [], 1)]
    # They were there before midnight: it is the first stop of the day, with the sample.
    before = f.jump(f.ETA, f.YU_P, "2026-12-19T23:50:00Z")
    assert [(stop["system_name"], stop["samples"]) for stop in day(before, first[1], late, after)["stops"]] == [
        (f.YU_P, ["Stratum Tectonicas"]), (f.WU_F, [])]
    # Both jumps were before midnight, and that line is the first of the day.
    second = f.jump(f.YU_P, f.WU_F, "2026-12-19T23:55:00Z")
    for more in ([], [after], [f.jump(f.WU_F, f.YR_U, f"{LONG}T12:00:00Z")]):
        found = day(before, second, late, *more)["stops"]
        assert [(stop["system_name"], stop["samples"], stop["at"]) for stop in found[:2]] == [
            (f.YU_P, ["Stratum Tectonicas"], f"{LONG}T11:20:00+00:00"), (f.WU_F, [], f"{LONG}T11:20:00+00:00")]
        assert len(found) == (3 if more and more[0]["event"] == "FSDJump" else 2)
    # Nothing says that they were there: it was before they came to the next one all the same.
    assert [(stop["system_name"], stop["samples"]) for stop in day(first[1], late, after)["stops"]] == [
        (f.YU_P, ["Stratum Tectonicas"]), (f.WU_F, [])]


def test_a_place_with_no_jump_to_it_is_found_in_the_galaxy():
    (stop,) = day(j.sampled("Stratum Tectonicas", j.YU_P_D4, f"{LONG}T10:00:00Z"))["stops"]
    assert (stop["system_name"], stop["star_class"]) == (f.YU_P, "F1")
    assert tuple(stop["position"].values()) == f.place(f.YU_P)


def test_a_sale_with_no_place_known_is_still_counted():
    found = day(j.changed(j.SCANS_SOLD, f"{LONG}T10:00:00Z"))
    assert [(stop["system_id64"], stop["system_name"]) for stop in found["stops"]] == [(None, None)]
    assert found["earned_cr"] == 3_229_186


def test_a_system_with_no_known_place_is_never_put_at_sol():
    stop = flight_log.Stop("7", None, None)
    row = {"id64": 7, "name": "A name", "x_ly": 0, "y_ly": 0, "z_ly": 0, "spectral_class": None}
    flight_log.fill_in([stop], [row])
    assert (stop.system_name, stop.position) == ("A name", None)
    sol = flight_log.Stop(str(flight_log.SOL_ID64), "Sol", None)
    flight_log.fill_in([sol], [{**row, "id64": flight_log.SOL_ID64}])
    assert sol.position == (0, 0, 0)


def test_the_star_is_the_one_the_ship_arrived_at():
    stop = day(*MINE)["stops"][3]
    assert (stop["system_name"], stop["star_class"]) == (f.YU_P, "F")
    # Nothing was scanned on this arrival, so the galaxy says it.
    assert day(*MINE)["stops"][2]["star_class"] == "M1"


def test_a_malformed_position_is_no_position():
    for wrong in (None, [1, 2], [1, 2, "3"], [1, 2, 1e9], [1, 2, True]):
        assert flight_log.position_of(wrong) is None
    assert flight_log.position_of([1, 2.5, -3]) == (1.0, 2.5, -3.0)


def test_a_day_is_a_day_where_the_member_is():
    # Ten to midnight by the game's clock is the next day in Paris.
    assert f.read_days(MINE, "UTC") == [LONG, "2026-12-19", "2026-12-17"]
    assert f.read_days(MINE, "Europe/Paris") == [LONG, "2026-12-17"]
    assert names(day(*MINE, zone="Europe/Paris"))[:2] == [f.ETA, f.UU_F]


def test_a_sale_is_added_up_as_my_samples_adds_it():
    for line in (j.BIG_SALE, j.SMALL_SALE, j.SCANS_SOLD, j.OLD_SCANS_SOLD):
        (months,) = [one.months for one in my_samples.views(j.read_from({j.FIRST: [line]}))]
        assert sum(map(sum, months.values())) == my_samples.sale_income(line["event"], line) > 0


# -- a death --------------------------------------------------------------------------------


def flown_with_a_death(*after, came_back=j.REBUY) -> list[dict]:
    """A jump, a mapped planet and a sample from it, and then a death."""
    return [f.jump(f.ETA, f.YU_P, f"{LONG}T10:00:00Z"), f.scan(f.YU_P, 35, f"{LONG}T10:01:00Z", **f.NEW),
            j.mapped(j.YU_P_D4, f"{LONG}T10:10:00Z"),
            j.sampled("Stratum Tectonicas", j.YU_P_D4, f"{LONG}T10:40:00Z", logged=False),
            *after, j.changed(j.DIED, f"{LONG}T11:00:00Z"), j.changed(came_back, f"{LONG}T11:01:00Z")]


def the_death(lines: list[dict]) -> dict:
    (death,) = [death for stop in day(*lines)["stops"] for death in stop["deaths"]]
    return death


def test_a_death_is_told_where_it_was_with_what_was_unsold():
    lines = flown_with_a_death()
    (stop,) = [stop for stop in day(*lines)["stops"] if stop["deaths"]]
    assert stop["system_name"] == f.YU_P
    (death,) = stop["deaths"]
    # What "My samples" would have said the moment before.
    (carried,) = my_samples.views(j.read_from({j.FIRST: lines[:-2]}))
    assert death == {"at": f"{LONG}T11:00:00+00:00",
                     "lost": {"samples": 1, "bodies": 1, "worth_cr": carried.total_cr, "older": 0}}
    assert carried.samples_cr == 5 * 19_010_800 and carried.scans.mapped == 1


def test_on_foot_the_samples_go_and_the_scans_stay():
    assert the_death(flown_with_a_death(came_back=j.RECOVER))["lost"] == {
        "samples": 1, "bodies": 0, "worth_cr": 5 * 19_010_800, "older": 0}


def test_a_sample_lost_and_taken_again_on_the_same_planet_is_one_and_each_death_takes_its_own():
    lines = [*flown_with_a_death(came_back=j.RECOVER),
             j.sampled("Stratum Tectonicas", j.YU_P_D4, f"{LONG}T11:30:00Z", logged=False),
             j.changed(j.DIED, f"{LONG}T12:00:00Z"), j.changed(j.RECOVER, f"{LONG}T12:01:00Z"),
             j.sampled("Stratum Tectonicas", j.YU_P_D4, f"{LONG}T12:30:00Z", logged=False)]
    (stop,) = [one for one in day(*lines)["stops"] if one["deaths"]]
    assert stop["samples"] == ["Stratum Tectonicas"]
    assert [one["lost"]["samples"] for one in stop["deaths"]] == [1, 1]
    # And two of one species on two planets are two, as ever.
    other = j.sampled("Stratum Tectonicas", (*j.YU_P_D4[:1], 36, *j.YU_P_D4[2:]), f"{LONG}T12:40:00Z")
    (stop,) = [one for one in day(*lines, other)["stops"] if one["deaths"]]
    assert stop["samples"] == ["Stratum Tectonicas"] * 2


def test_what_was_sold_before_or_lost_with_the_ship_before_is_not_lost_again():
    sold = j.changed(j.OLD_SCANS_SOLD, f"{LONG}T10:50:00Z", Systems=[f.YU_P])
    after = flown_with_a_death(j.sale(["Stratum Tectonicas"], f"{LONG}T10:50:00Z"), sold)
    assert the_death(after)["lost"] == {"samples": 0, "bodies": 0, "worth_cr": 0, "older": 0}
    twice = [*flown_with_a_death(), f.jump(f.HOME, f.ETA, f"{LONG}T12:00:00Z"),
             f.arrival(f.ETA, f"{LONG}T12:01:00Z", "B"), j.changed(j.DIED, f"{LONG}T12:30:00Z")]
    first, second = [death["lost"] for stop in day(*twice)["stops"] for death in stop["deaths"]]
    assert (first["bodies"], second["samples"], second["bodies"]) == (1, 0, 1)
    # A sale made after it changes nothing of what the death took.
    later = [*flown_with_a_death(), j.changed(j.OLD_SCANS_SOLD, f"{LONG}T15:00:00Z", Systems=[f.YU_P])]
    assert the_death(later) == the_death(flown_with_a_death())


def test_a_death_alone_is_a_day_and_its_cost_is_left_open_when_it_cannot_be_added_up():
    died = j.changed(j.DIED, f"{LONG}T11:00:00Z")
    assert f.read_days([died]) == [LONG]
    assert the_death([died])["lost"] == {"samples": 0, "bodies": 0, "worth_cr": 0, "older": 0}
    (mine,) = my_samples.carried(j.rows(flown_with_a_death()), [f.at_time(f"{LONG}T11:00:00Z")]).until.values()
    assert my_samples.lost(mine, None, frozenset()) is None


def test_who_did_it_is_never_read():
    """What the member agreed to is that they died and whether they kept
    their ship (apps/edmc-plugin/EDFinder/edfinder_choices.py, SEND_EXPLORATION_MEANS)."""
    assert "KillerShip" in j.DIED
    for statement in (flight_log.EVENTS_SQL, my_samples.EVENTS_SQL):
        assert "CASE WHEN e.event_type = 'Died' THEN '{}'::jsonb ELSE e.event_payload END AS payload" in statement
    assert set(route.JournalFlightDeath.model_fields) == {"at", "lost"}
    assert set(route.JournalFlightLost.model_fields) == {"samples", "bodies", "worth_cr", "older"}


def test_two_commanders_day_is_the_sum_of_both_in_the_order_of_the_clock():
    found = f.read_everybodys_day(f.BOTH, LONG)
    each = {str(one): f.read_day(lines, LONG, commander=one) for one, lines in f.BOTH.items()}
    for key in ("jumps", "carrier_jumps", "bodies_scanned", "earned_cr"):
        assert found[key] == sum(day[key] for day in each.values()) > 0, key
    for key in ("light_years", "carried_ly"):
        assert found[key] == round(sum(day[key] for day in each.values()), 1) > 0, key
    assert found["commander_id"] is None and len(found["stops"]) == 7 + 2
    # Each one's own stops as they were, and whether the route joins them.
    for one, day in each.items():
        assert [stop for stop in found["stops"] if stop["commander_id"] == one] == day["stops"]
    first, second = map(str, f.BOTH)
    # Where the first one's day began comes right before their first jump, not at the top.
    assert [stop["commander_id"] for stop in found["stops"][:5]] == [second, first, first, second, first]
    assert [stop["at"] and stop["at"][11:16] for stop in found["stops"][:5]] == [
        "18:40", None, "18:58", "19:02", "19:06"]


# -- the browser's answers ---------------------------------------------------------------


def recorded() -> dict:
    """What the site answers for the story, in London."""
    zone = "Europe/London"
    days = {one: f.read_days(lines, zone) for one, lines in f.STORY.items()}

    def shown(found: dict) -> dict:
        return route.JournalFlightDay(**found).model_dump(mode="json")
    return {
        "days": route.JournalFlightDays(time_zone=zone, commanders=[
            {"commander_id": str(one), "journal_fid": j.FIDS[one], "name": j.NAMES[one], "days": days[one]}
            for one in f.STORY]).model_dump(mode="json"),
        "day": {str(one): {on: shown(f.read_day(lines, on, zone, one)) for on in days[one]}
                for one, lines in f.STORY.items()},
        # With nobody named, and one day on which both flew.
        "everybody": {on: shown(f.read_everybodys_day(f.STORY, on, zone)) for on in sorted(sum(days.values(), []))},
        "both": shown(f.read_everybodys_day(f.BOTH, LONG, zone)),
    }


def test_the_browser_journeys_answers_are_this_codes_own():
    """To record them again:
    PYTHONPATH=apps/api/src:apps/importer/src python -m tests.test_flight_log
    and then Prettier over the file."""
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == recorded()


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(recorded(), indent=2) + "\n", encoding="utf-8")
