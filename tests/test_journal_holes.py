"""Holes in a commander's journals: journal/holes.py, and what is on board after
one (exobiology/my_samples.py).

What must hold: a time of play that never reached the site is found by the jump
that does not start where the last one ended; a death, a carrier and another
player's ship are no holes, by what each leaves behind in the lines the site
keeps, from an upload and from the plugin; in doubt there is none. What was on
board before a hole is in no sum, on the page and in what a death took.

The systems and the samples are real ones. The jumps, dockings and sessions are
PUT TOGETHER from the fields the game writes (tests/helpers/my_flights.py), and
who flew is made up. tests/test_my_samples_database.py reads the same from
PostgreSQL.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import math
import os

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://journal-holes-test.invalid")

from edfinder_api.exobiology import my_samples  # noqa: E402
from edfinder_api.journal import holes  # noqa: E402
from edfinder_api.routers import exobiology_samples as route  # noqa: E402
from tests.helpers import my_flights as f, my_journal as j  # noqa: E402
from tests.helpers.eddn_bodies import written_at  # noqa: E402

A, B, C, D = f.YU_P, f.ETA, f.UU_F, f.JO_N
EVENING, MORNING = "2026-12-20T{}:00Z".format, "2026-12-21T{}:00Z".format
SINCE = datetime(2026, 12, 1, tzinfo=timezone.utc)
FAR = {"StarPos": [place + 400 for place in f.place(B)]}


def lines_of(*lines: dict) -> list[dict]:
    """A flight to A, and what came after it."""
    return [f.jump(C, A, EVENING("17:00")), *lines]


def sample(when: str, species: str = "Stratum Tectonicas") -> dict:
    return j.sampled(species, j.YU_P_D4, when, logged=False)


def loaded(when: str) -> dict:
    return {"timestamp": when, "event": "LoadGame", "Commander": "Test Pilot", "FID": j.FIDS[j.FIRST],
            "Ship": "Krait_MkII", "GameMode": "Open", "Credits": 1000, "Loan": 0}


def located(system: str, when: str, **station: object) -> dict:
    return {"timestamp": when, "event": "Location", "Docked": bool(station), **f.at(system),
            "StarPos": list(f.place(system)), "BodyID": 0, **station}


def docked(system: str, when: str, name: str = "T3T-T3T", kind: str | None = "FleetCarrier") -> dict:
    return {"timestamp": when, "event": "Docked", **f.at(system), "StationName": name, "MarketID": 3700000001,
            **({"StationType": kind} if kind else {})}


def hole(*lines: dict, uploaded: bool = True) -> tuple[str, str] | None:
    found = j.holes_from(lines_of(*lines), SINCE, uploaded=uploaded)
    return (found[0].start.strftime("%d %H:%M"), found[0].end.strftime("%d %H:%M")) if found else None


# The next morning's first jump: from B to D, and not from A.
GONE_ON = f.jump(B, D, MORNING("11:20"))
CARRIER = {"StationName": "T3T-T3T", "StationType": "FleetCarrier"}


def test_the_systems_are_far_enough_apart_to_tell():
    apart = abs(math.dist(f.place(A), f.place(D)) - math.dist(f.place(B), f.place(D)))
    assert apart > holes.FEW_LY


# -- holes ---------------------------------------------------------------------------


@pytest.mark.parametrize("lines, uploaded, expected", [
    # An evening that ends with a sample, and the next session somewhere else.
    ([sample(EVENING("17:52")), loaded(MORNING("11:02")), located(B, MORNING("11:03")), GONE_ON], True,
     ("20 17:52", "21 11:02")),
    # As the game opens a journal: the file, the commander, and then the game.
    ([sample(EVENING("17:52")), {"timestamp": MORNING("11:00"), "event": "Fileheader", "part": 1, "Odyssey": True},
      {"timestamp": MORNING("11:01"), "event": "Commander", "FID": j.FIDS[j.FIRST], "Name": "Test Pilot"},
      loaded(MORNING("11:02")), GONE_ON], True, ("20 17:52", "21 11:00")),
    # The same from the plugin, which sends neither the start nor the place.
    ([sample(EVENING("17:52")), GONE_ON], False, ("20 17:52", "21 11:20")),
    # They worked there before they jumped: it ends at the first line of that.
    ([sample(EVENING("17:52")), f.scan(B, 1, MORNING("11:05")), GONE_ON], False, ("20 17:52", "21 11:05")),
    # They have not jumped again yet.
    ([sample(EVENING("17:52")), loaded(MORNING("11:02")), located(B, MORNING("11:03"))], True, ("20 17:52", "21 11:02")),
    ([sample(EVENING("17:52")), f.scan(B, 1, MORNING("11:05"))], False, ("20 17:52", "21 11:05")),
    # Docked at a station: that does not jump.
    ([docked(A, EVENING("18:00"), "Jameson Memorial", "Orbis"), loaded(MORNING("11:02")), GONE_ON], True,
     ("20 18:00", "21 11:02")),
    # They left the carrier again, and sampled.
    ([docked(A, EVENING("17:10")), sample(EVENING("17:52")), loaded(MORNING("11:02")), GONE_ON], True,
     ("20 17:52", "21 11:02")),
    # An upload has every docking. With none, they reached the carrier in what is missing.
    ([sample(EVENING("17:52")), loaded(MORNING("11:02")), located(B, MORNING("11:03"), **CARRIER), GONE_ON], True,
     ("20 17:52", "21 11:02")),
    # They sold something there before they jumped: a sale names no system.
    ([sample(EVENING("17:52")), loaded(MORNING("11:02")), j.sale(["Stratum Tectonicas"], MORNING("11:10")), GONE_ON],
     True, ("20 17:52", "21 11:02")),
    # A carrier goes 500 light years at a time.
    ([sample(EVENING("17:52")), {**f.carrier_jump(B, MORNING("11:20")), **FAR}], False, ("20 17:52", "21 11:20")),
], ids=["reported", "a whole file", "plugin", "worked there", "no jump yet", "plugin, no jump yet", "a station", "left the carrier",
        "no docking", "sold there", "too far for a carrier"])
def test_a_time_that_is_missing_is_found(lines, uploaded, expected):
    assert hole(*lines, uploaded=uploaded) == expected


@pytest.mark.parametrize("lines, uploaded", [
    ([f.jump(A, B, EVENING("18:00")), f.jump(B, D, MORNING("11:20"))], True),
    ([sample(EVENING("17:52"))], True),
    ([], True),
    # A death: the ship is wherever they came back.
    ([sample(EVENING("17:52")), j.changed(j.DIED, EVENING("18:00")), j.changed(j.REBUY, EVENING("18:01")), GONE_ON], True),
    ([sample(EVENING("17:52")), j.changed(j.DIED, EVENING("18:00")), GONE_ON], False),
    # A carrier with them aboard: their own, a friend's or a squadron's is the same line.
    ([sample(EVENING("17:52")), f.carrier_jump(B, EVENING("19:00")), GONE_ON], True),
    ([sample(EVENING("17:52")), f.carrier_jump(B, EVENING("19:00")), GONE_ON], False),
    # A carrier that jumped while the game was off, twice.
    ([docked(A, EVENING("18:00")), loaded(MORNING("08:00")), located(C, MORNING("08:01"), **CARRIER),
      loaded(MORNING("11:02")), located(B, MORNING("11:03"), **CARRIER), GONE_ON], True),
    # An equal Location was kept only once until December 2026: the later one can be missing.
    ([docked(A, EVENING("18:00")), loaded(MORNING("11:02")), GONE_ON], True),
    ([docked(A, EVENING("18:00"), kind=None), loaded(MORNING("11:02")), GONE_ON], True),
    ([f.carrier_jump(C, EVENING("18:00")), GONE_ON], False),
    ([docked(A, EVENING("18:00"), "The Gnosis", "MegaShip"), loaded(MORNING("11:02")), GONE_ON], True),
    # The plugin sends no docking, so they may have been on one.
    ([GONE_ON], False),
    ([f.scan(A, 2, EVENING("17:01")), GONE_ON], False),
    ([sample(EVENING("17:52")), j.sale(["Stratum Tectonicas"], EVENING("18:10")), GONE_ON], False),
    ([f.jump(A, C, EVENING("17:10")), f.carrier_jump(A, EVENING("17:30")), sample(EVENING("17:52")), GONE_ON], False),
    ([sample(EVENING("17:52")), {**located(B, MORNING("11:03"), **CARRIER)}, GONE_ON], False),
    # Another player's ship, from where they were to somewhere and on; then their own again.
    ([f.jump(D, B, EVENING("18:00")), f.jump(B, C, EVENING("18:30")), f.jump(A, D, MORNING("11:20"))], True),
    # A few light years, a few minutes, and a jump that does not say enough.
    ([sample(EVENING("17:52")), {**f.jump(A, D, MORNING("11:20")),
                                 "JumpDist": math.dist(f.place(A), f.place(D)) + holes.FEW_LY - 0.1}], True),
    ([sample(EVENING("17:52")), f.jump(B, D, EVENING("18:05"))], True),
    ([sample(EVENING("17:52")), j.changed(GONE_ON, MORNING("11:20"), JumpDist=None)], True),
    ([sample(EVENING("17:52")), {**GONE_ON, "StarPos": [1, 2]}], True),
    # What is targeted is not where they are.
    ([sample(EVENING("17:52")), {"timestamp": MORNING("11:00"), "event": "FSDTarget", "Name": B,
                                 "SystemAddress": f.BY_NAME[B]["id64"]}], True),
], ids=["on the way", "nothing after", "nothing", "a death", "a death from the plugin", "aboard a carrier",
        "aboard, from the plugin", "a carrier at night", "no second Location", "a carrier by its name", "still aboard",
        "a megaship", "a jump last", "a scan last", "sold last", "a carrier came here", "back on a carrier",
        "a friend's ship", "a few light years", "a few minutes", "no length", "no position",
        "a target"])
def test_what_explains_it_or_may_is_no_hole(lines, uploaded):
    assert hole(*lines, uploaded=uploaded) is None


def test_only_the_last_one_since_a_time_and_every_one_of_a_day():
    lines = lines_of(sample(EVENING("17:52")), GONE_ON, j.sampled("Frutexa Acus", j.WU_F_A2, MORNING("12:00")),
                     f.jump(C, B, MORNING("20:00")))
    # The second: sampled in a third system, with no jump to it.
    first, second = [(one.start, one.end) for one in reversed(j.holes_from(lines, SINCE, most=9))]
    assert first == (written_at(lines[1]), written_at(GONE_ON)) and second[0] >= first[1]
    assert [(one.start, one.end) for one in j.holes_from(lines, SINCE)] == [second]
    assert j.holes_from(lines, second[1] + timedelta(seconds=1)) == []


def test_a_mix_of_an_upload_and_the_plugin_goes_by_the_last_line():
    """Uploaded in the middle of a session: the plugin sent the rest, and no docking."""
    here = sample(EVENING("17:52"))
    assert hole(sample(EVENING("17:40")), {**here, "by_plugin": True}, GONE_ON) == ("20 17:52", "21 11:20")
    assert hole(here, {**f.scan(A, 2, EVENING("18:30")), "by_plugin": True}, GONE_ON) is None


# -- what is on board after one --------------------------------------------------------


BEFORE = [f.jump(C, A, EVENING("17:00")), f.scan(A, 35, EVENING("17:05"), **f.NEW), sample(EVENING("17:30")),
          j.sampled("Tubus Compagibus", j.YR_U_3, EVENING("17:40"), "Log")]
AFTER = [GONE_ON, f.scan(D, 1, MORNING("11:21")), f.jump(D, f.WU_F, MORNING("11:40")),
         j.sampled("Frutexa Acus", j.WU_F_A2, MORNING("12:00"), logged=False)]


def test_the_sum_is_what_is_sure_and_the_rest_is_told_apart():
    (mine,) = my_samples.views(j.read_from({j.FIRST: [*BEFORE[:3], *AFTER]}))
    assert [one.name for one in mine.samples] == ["Frutexa Acus"]
    (older,) = mine.older
    assert [one.name for one in older.samples] == ["Stratum Tectonicas"]
    assert (older.bodies, mine.scans.bodies) == (1, 1)
    assert mine.total_cr == mine.samples_cr + mine.scans.worth_cr and older.worth_cr > 0
    # Without the hole it is all one sum.
    (whole,) = my_samples.views(j.read_from({j.FIRST: [*BEFORE[:3], f.jump(A, D, MORNING("11:20")), *AFTER[1:]]}))
    assert whole.older == [] and whole.total_cr == pytest.approx(mine.total_cr + older.worth_cr, abs=1)
    answer = route.my_samples_answer(j.read_from({j.FIRST: [*BEFORE[:3], *AFTER]})).model_dump(mode="json")
    (said,) = answer["holdings"][0]["older"]
    assert (said["samples_total"], said["bodies"], said["commander"]) == (1, 1, None)
    assert (said["hole_from"], said["hole_to"]) == (EVENING("17:30"), MORNING("11:20"))


def test_each_commander_has_their_own_and_together_it_says_whose():
    together, first, second = my_samples.views(j.read_from({
        j.FIRST: [*BEFORE[:3], *AFTER], j.SECOND: [f.jump(C, A, EVENING("17:00")), sample(EVENING("17:30"))]}))
    assert [one.commander for one in together.older] == ["Test Pilot"] and second.older == []
    assert together.total_cr == first.total_cr + second.total_cr


def test_the_next_sale_settles_what_is_older():
    # What was still on board would have been sold with it.
    sold = [*BEFORE[:3], *AFTER, j.sale(["Frutexa Acus"], MORNING("13:00")), j.sampled("Concha Labiata", j.WU_F_A3, MORNING("14:00"))]
    (mine,) = my_samples.views(j.read_from({j.FIRST: sold}))
    assert [one.name for one in mine.samples] == ["Concha Labiata"]
    assert [one.samples for one in mine.older] == [[]] and mine.older[0].bodies == 1
    scans = j.changed(j.OLD_SCANS_SOLD, MORNING("13:05"), Systems=[D])
    (mine,) = my_samples.views(j.read_from({j.FIRST: [*sold, scans]}))
    assert mine.older == [] and mine.scans.bodies == 0
    # Of two alike, the sale is of the one that is surely there.
    again = [*BEFORE[:3], GONE_ON, f.jump(D, f.WU_F, MORNING("11:40")), j.sampled("Stratum Tectonicas", j.WU_F_A2, MORNING("12:00")),
             j.sale(["Stratum Tectonicas"], MORNING("13:00"))]
    (mine,) = my_samples.views(j.read_from({j.FIRST: again}))
    assert list(mine.samples) == [] and [len(one.samples) for one in mine.older] in ([], [0])


def test_a_death_takes_what_was_surely_there():
    died = datetime(2026, 12, 21, 15, tzinfo=timezone.utc)
    lines = [*BEFORE[:3], *AFTER, j.changed(j.DIED, MORNING("15:00")), j.changed(j.REBUY, MORNING("15:01"))]
    lost = f.losses(lines, [died])[died]
    assert (lost.samples, lost.older, lost.bodies) == (1, 1, 1)
    # And nothing is on board after it, sure or not.
    (mine,) = my_samples.views(j.read_from({j.FIRST: lines}))
    assert (mine.total_cr, mine.older) == (0, [])


def test_the_flight_log_says_from_when_to_when_also_over_a_night():
    lines = [*BEFORE[:3], *AFTER]
    evening, morning = (f.read_day(lines, day)["stops"] for day in ("2026-12-20", "2026-12-21"))
    said = {"from_at": "2026-12-20T17:30:00+00:00", "to_at": "2026-12-21T11:20:00+00:00", "sure": True}
    assert [stop["hole_after"] for stop in evening] == [None] * (len(evening) - 1) + [said]
    assert morning[0]["hole_before"] == said and not any(stop["hole_before"] for stop in [*evening, *morning[1:]])


# -- when a sale proves that lines are missing -------------------------------------------

# From the plugin: the last jump of the day, and that evening they are somewhere
# else, sample one and sell more. A carrier could have moved them.
AWAY = [f.jump(C, A, EVENING("07:59")), f.scan(B, 1, EVENING("19:50")), sample(EVENING("20:10"))]
SOLD = j.sale(["Stratum Tectonicas"] * 3, EVENING("20:51"))


def when_missing(*lines: dict) -> tuple[str, str] | None:
    (mine,) = my_samples.views(j.read_from({j.FIRST: list(lines)}, uploaded=False))
    (sale,) = mine.unseen
    return sale.hole and (sale.hole.start.strftime("%d %H:%M"), sale.hole.end.strftime("%d %H:%M"))


def said_in_the_log(*lines: dict) -> list[dict]:
    stops = f.read_day(list(lines), "2026-12-20", uploaded=False)["stops"]
    return [one for stop in stops for one in (stop["hole_before"], stop["hole_after"]) if one]


def test_a_sale_of_samples_never_seen_says_when_they_are_missing_from():
    assert when_missing(*AWAY, SOLD) == ("20 07:59", "20 19:50")
    assert said_in_the_log(*AWAY, SOLD) == [
        {"from_at": "2026-12-20T07:59:00+00:00", "to_at": "2026-12-20T19:50:00+00:00", "sure": False}]


@pytest.mark.parametrize("lines", [
    AWAY,
    [*AWAY, j.sale(["Stratum Tectonicas"], EVENING("20:51"))],
    # A sale before it says nothing of what came after.
    [j.sale(["Stratum Tectonicas"], EVENING("07:00")), *AWAY],
], ids=["no sale", "all of them seen", "sold before"])
def test_without_that_the_flight_log_stays_silent(lines):
    assert said_in_the_log(*lines) == []


def test_with_two_such_times_neither_is_named():
    lines = [*AWAY, f.jump(B, D, EVENING("20:20")), f.scan(C, 1, EVENING("20:40")), SOLD]
    assert when_missing(*lines) is None and said_in_the_log(*lines) == []
    # A sale between them leaves only the second.
    assert when_missing(*AWAY, j.sale(["Stratum Tectonicas"], EVENING("20:15")), *lines[3:-1],
                        j.changed(SOLD, EVENING("22:30"))) == ("20 20:20", "20 20:40")


def test_a_death_or_a_carrier_seen_leaves_no_time_to_name():
    died = [j.changed(j.DIED, EVENING("08:30")), j.changed(j.REBUY, EVENING("08:31"))]
    assert when_missing(AWAY[0], *died, *AWAY[1:], SOLD) is None
    assert when_missing(AWAY[0], f.carrier_jump(B, EVENING("12:00")), *AWAY[1:], SOLD) is None
