"""Life a member flew past (edfinder_api/exobiology/flown_past.py), without a
database.

The lines are real ones of the game's, CHANGED to other real planets and times
(tests/helpers/my_journal.py); the planets are the real ones of
tests/fixtures/exobiology. What PostgreSQL chooses is checked in
tests/test_exobiology_database.py and tests/test_my_samples_database.py.
"""
from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
from typing import Any

os.environ.setdefault("CORS_ORIGINS", "https://exobiology-test.invalid")

from edfinder_api.exobiology import flown_past, my_samples, own_visits, ranking, sightings, targets  # noqa: E402
from edfinder_api.routers import exobiology as route  # noqa: E402
from tests.helpers import exobiology_systems as real  # noqa: E402
from tests.helpers import my_journal as j  # noqa: E402
from tests.test_own_visits import own_rows  # noqa: E402

FIXTURE = Path(__file__).resolve().parents[1] / "apps/web/cypress/fixtures/journeys/exobiology-flown-past.json"
NOW = datetime(2026, 12, 22, 12, tzinfo=timezone.utc)
SEEN = targets.LastSeen(real.ETA_CARINAE, "Eta Carinae", datetime(2026, 12, 21, 20, tzinfo=timezone.utc), "journal")
# A map of a planet with a Bacterium and a Stratum, and a count from afar.
MAPPED, FROM_AFAR = j.real("SAASignalsFound", "2022-07-01"), j.real("FSSBodySignals", "2022-03-17")
LIFE = next(one for one in MAPPED["Signals"] if one["Type"] == flown_past.BIOLOGICAL)

# Real planets, by the game's own numbers.
D_4, D_6 = (630496135763, 35), (630496135763, 39)
A_5, ZM_U, C19_2 = (1745467937962, 8), (920834184362, 11), (646023419050, 1)
# Far too light and cold for any of the best-paid species.
POOR = (11304103, 2)


def line(place: tuple[int, int], at: str, mapped: bool = False, **fields: Any) -> dict[str, Any]:
    """A real line CHANGED to this planet and time; one from afar says life
    where the real one says geology."""
    signals = {} if mapped else {"Signals": [{**LIFE, "Count": 3}]}
    return j.changed(MAPPED if mapped else FROM_AFAR, at, SystemAddress=place[0], BodyID=place[1],
                     **{**signals, **fields})


def sampled(place: tuple[int, int], at: str, stage: str = "Analyse") -> dict[str, Any]:
    return j.sampled("Bacterium Aurasus", (str(place[0]), place[1], "", ""), at, stage)


STORY = [
    line(C19_2, "2026-03-02T19:00:00Z"),
    line(ZM_U, "2026-05-10T19:00:00Z"),
    line(D_4, "2026-12-18T19:00:00Z"), sampled(D_4, "2026-12-18T19:30:00Z"),
    line(D_6, "2026-12-18T19:01:00Z"),
    line(A_5, "2026-12-19T19:00:00Z"), line(A_5, "2026-12-19T19:10:00Z", mapped=True),
    line(POOR, "2026-12-20T19:00:00Z"),
]


def life_rows(lines: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The lines as ``LIFE_SQL`` gives them: its choosing a second time."""
    rows = j.rows(lines)
    return [{"system_id64": row["system_id64"], "body_id": row["body_id"], "event_type": row["event_type"],
             "seen_at": row["event_timestamp"], "signals": json.dumps(row["payload"].get("Signals")),
             "genuses": json.dumps(row["payload"].get("Genuses"))}
            for row in reversed(rows) if row["event_type"] in ("FSSBodySignals", "SAASignalsFound")
            and any(one["Type"] == flown_past.BIOLOGICAL for one in row["payload"]["Signals"])]


def sampled_in(lines: list[dict[str, Any]]) -> set[tuple[int, int]]:
    """The planets with a finished sample that did not go with a death, as
    ``my_samples.sampled_in`` has them."""
    rows = j.rows(lines)
    lost = my_samples.went_with_a_death(rows)
    return {(int(row["system_id64"]), int(row["body_id"])) for row in rows
            if row["event_type"] == "ScanOrganic" and row["payload"]["ScanType"] == "Analyse"
            and (row["system_id64"], row["body_id"], my_samples.species_code(row["payload"]["Species"])) not in lost}


def read(lines: list[dict[str, Any]]) -> flown_past.FlownPast:
    """What ``flown_past.read`` reads of these lines, without a database."""
    done = sampled_in(lines)
    planets = [one for one in flown_past.passed(life_rows(lines)) if (one.system_id64, one.body_id) not in done]
    found = real.found_near(flown_past.SPECIES, only={(one.system_id64, one.body_id) for one in planets})
    own = own_visits.own_from(own_rows(lines))
    known, walked = sightings.apply(found.planets, sightings.Sightings(life=flown_past.own_life(planets)), own)
    found = replace(found, planets=known, walked=walked,
                    others=sightings.left_by_others(found.planets, sightings.Sightings(), own))
    return flown_past.FlownPast(
        max(j.written_at(one) for one in lines), len(planets), True, found,
        {(one.system_id64, one.body_id): one.seen_at for one in planets})


def places(read_: flown_past.FlownPast) -> list[tuple[int, int]]:
    return [(one.planet.system_id64, one.planet.frontier_body_id) for one in flown_past.best_first(read_, NOW)]


def test_the_planets_are_the_members_own_less_those_they_sampled():
    found = read(STORY)
    assert set(places(found)) == {C19_2, ZM_U, D_6, A_5}
    # One where nothing well paid can live is counted, and not listed.
    assert found.with_life == 5
    # A sample begun and not finished is none, and one lost with a death is
    # there to be taken again.
    begun = [*STORY, sampled(D_6, "2026-12-18T19:40:00Z", "Log")]
    assert D_6 in places(read(begun)) and read(begun).with_life == 5
    died = [*STORY, j.changed(j.DIED, "2026-12-21T10:00:00Z")]
    assert D_4 in places(read(died)) and read(died).with_life == 6


def test_the_best_paid_of_the_surest_come_first():
    best = flown_past.best_first(read(STORY), NOW)
    assert [one.evidence for one in best] == ["known"] * 4
    assert [one.pay_cr for one in best] == sorted((one.pay_cr for one in best), reverse=True)


def test_what_the_members_own_map_lists_counts():
    """A map that lists other genera and no Stratum rules Stratum out."""
    (one,) = [one for one in flown_past.best_first(read(STORY), NOW)
              if one.planet.system_id64 == A_5[0]]
    assert one.finds[0].likely.basis == "genus_list" and one.planet.signals["Biological"] == LIFE["Count"]
    bacteria = [entry for entry in MAPPED["Genuses"] if "Bacterial" in entry["Genus"]]
    other = [line(D_6, "2026-12-18T19:01:00Z", mapped=True, Genuses=bacteria)]
    assert places(read(other)) == [] and read(other).with_life == 1


def test_their_own_map_is_no_sign_that_somebody_else_has_been_there():
    planet = next(one for one in real.found_near(flown_past.SPECIES, only={A_5}).planets)
    free = datetime(2026, 11, 1, tzinfo=timezone.utc)
    flags = {"system_id64": A_5[0], "body_id": A_5[1], "walked": False, "first_seen_walked_at": None,
             "last_seen_free_at": free, "mapped": None}
    mine = flown_past.own_life(flown_past.passed(life_rows([line(A_5, "2026-12-19T19:10:00Z", mapped=True)])))
    _, walked = sightings.apply([planet], sightings.Sightings(flags=[flags], life=mine))
    assert walked[planet.body_pk] == ranking.Walked(ranking.NO, free, False)
    # Nor is their own count: only what others are known to have done. (Of A 5 the galaxy
    # had a map before theirs.)
    signs = {(one.planet.system_id64, one.planet.frontier_body_id): (one.finds[0].likely.basis, one.bonus.basis)
             for one in flown_past.best_first(read(STORY), NOW)}
    assert signs[D_6] == ("signals", "nothing_recent") and signs[A_5] == ("genus_list", "genus_list")


def test_a_line_that_says_nothing_of_use_is_passed_over():
    rows = life_rows([line(D_6, "2026-12-18T19:01:00Z")])
    good, = flown_past.passed(rows)
    assert (good.system_id64, good.body_id, good.biological, good.genera, good.mapped) == (*D_6, 3, None, False)
    for change in ({"system_id64": "x"}, {"system_id64": None}, {"system_id64": "99999999999999999999"},
                   {"body_id": "-1"}, {"body_id": None}, {"signals": None}, {"signals": "[]"}, {"signals": '["x"]'},
                   {"signals": json.dumps([{**LIFE, "Count": "2"}])}, {"signals": json.dumps([{**LIFE, "Count": 0}])}):
        assert flown_past.passed([{**rows[0], **change}]) == []


def test_each_planet_is_there_once_with_the_day_it_was_last_seen_and_the_map_of_it():
    later = (datetime(2026, 12, 19, 19, 10, tzinfo=timezone.utc) + timedelta(days=1)).isoformat()
    (one,) = flown_past.passed(life_rows([line(A_5, "2026-12-19T19:10:00Z", mapped=True), line(A_5, later)]))
    assert one.mapped and one.genera == ("bacterial", "stratum") and one.seen_at == datetime.fromisoformat(later)


def test_the_answer_says_how_far_only_where_they_are_is_known():
    answer = route.flown_past_answer(SEEN, read(STORY), NOW)
    assert (answer.with_life, answer.total, len(answer.planets), answer.complete) == (5, 4, 4, True)
    first = answer.planets[0]
    assert first.distance_ly > 0 and first.passed_at.year == 2026 and first.target.sampled_at is None
    assert {one.distance_ly for one in route.flown_past_answer(None, read(STORY), NOW).planets} == {None}
    nothing = route.flown_past_answer(None, flown_past.FlownPast(), NOW)
    assert (nothing.read_to, nothing.with_life, nothing.planets) == (None, 0, [])


def test_the_best_paid_and_the_nearest_are_both_listed(monkeypatch):
    every = route.flown_past_answer(SEEN, read(STORY), NOW).planets
    near = sorted(every, key=lambda one: one.distance_ly)
    # The nearest is not the best paid.
    assert near[0] is not every[0]
    monkeypatch.setattr(flown_past, "LISTED_MAX", 1)
    answer = route.flown_past_answer(SEEN, read(STORY), NOW)
    assert (answer.total, answer.listed) == (4, 1)
    assert answer.planets == [one for one in every if one in (every[0], near[0])]


def test_the_answer_says_how_many_are_near(monkeypatch):
    here = route.flown_past_answer(SEEN, read(STORY), NOW)
    assert (here.within_100_ly, here.within_1000_ly) == (4, 4)
    monkeypatch.setattr(flown_past, "NEAR_LY", (41, 45))
    fewer = route.flown_past_answer(SEEN, read(STORY), NOW)
    assert (fewer.within_100_ly, fewer.within_1000_ly) == tuple(
        sum(one.distance_ly <= reach for one in here.planets) for reach in (41, 45)) == (2, 3)
    nowhere = route.flown_past_answer(None, read(STORY), NOW)
    assert (nowhere.within_100_ly, nowhere.within_1000_ly) == (None, None)


def test_the_near_ones_are_read_first_where_the_member_is_known():
    """Only so many planets are read, so the order they are looked up in says
    which can be shown at all."""
    planets = flown_past.passed(life_rows(STORY))
    systems = read(STORY).found.systems
    near = flown_past.in_reading_order(planets, systems, True)
    ways = [systems[one.system_id64].distance_ly for one in near]
    assert ways == sorted(ways) and len({one.system_id64 for one in near}) == 5
    last = flown_past.in_reading_order(planets, systems, False)
    assert [one.seen_at for one in last] == sorted((one.seen_at for one in last), reverse=True)
    assert near != last
    # One in a system that people live in, or that nobody can place, is not read.
    assert flown_past.in_reading_order(planets, {}, True) == []


def recorded() -> dict[str, Any]:
    story = read(STORY)
    return route.flown_past_answer(SEEN, replace(story, found=real.with_people(story.found)), NOW).model_dump(mode="json")


def test_the_browser_journeys_answer_is_this_codes_own():
    """To record it again:
    PYTHONPATH=apps/api/src:apps/importer/src python -m tests.test_flown_past"""
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == recorded()


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(recorded(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
