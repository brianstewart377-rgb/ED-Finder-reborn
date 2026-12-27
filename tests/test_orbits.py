"""Where a body was on a day, worked out from its orbit (edfinder_api/orbits.py).

Checked on real systems, as the nightly importer turns Spansh's records into
rows: every body has to come out at the distance it was seen at, and, from the
record of 8 September 2026 alone, at the distance somebody saw it at again
110 days later (fixtures/orbits/seen-again-27-december.json).
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import math
from pathlib import Path

import pytest

from tests.helpers.system_bodies import rows_of
from tests.test_haul_sellers import records

from edfinder_api.orbits import KM_PER_LS, Orbits, orbit_of  # noqa: E402

AGAIN = json.loads((Path(__file__).parent / "fixtures" / "orbits" / "seen-again-27-december.json").read_text("utf-8"))
DAY = datetime(2026, 9, 8, 12, 0, tzinfo=timezone.utc)


def seen(rows: list[dict]) -> list[dict]:
    """The stars, planets and moons but the arrival star itself."""
    return [row for row in rows if row["kind"] in ("star", "planet") and not row["is_main_star"]]


def dates_of_the_orbits(record: dict, rows: list[dict]) -> list[dict]:
    """The rows with the day each orbit is of, which Spansh keeps apart and our tables do not."""
    own = {body["bodyId"]: body["timestamps"]["meanAnomaly"] for body in record["bodies"]
           if (body.get("timestamps") or {}).get("meanAnomaly")}
    return [{**row, "seen_at": datetime.fromisoformat(own[row["number"]])} if row["number"] in own else row
            for row in rows]


def test_every_body_comes_out_at_the_distance_it_was_seen_at():
    found = {}
    for record in records():
        rows = rows_of(record)
        orbits, dated = Orbits(rows), Orbits(dates_of_the_orbits(record, rows))
        bodies = seen(rows)
        found[record["name"]] = (len(bodies), *(
            sum(some.away(row["body_pk"], row["seen_at"]) is None for row in bodies) for some in (orbits, dated)))
        for row in bodies:
            away = orbits.away(row["body_pk"], row["seen_at"])
            assert away is None or abs(away - row["ls"]) <= 0.1 + 1e-6 * row["ls"]
    # How many there are, how many cannot be worked out, and how many could not with the orbit's own day.
    # A scan of a body's signals moves the day in our tables and not the orbit. HD 38179's record has no orbits.
    assert {name: counts for name, counts in found.items() if counts[1]} == {
        "Alioth": (25, 1, 0), "Col 285 Sector BW-U c3-5": (31, 3, 0), "Borann": (30, 1, 0), "HD 38179": (13, 13, 13),
        "Praea Euq WV-W b2-2": (41, 8, 4), "Wregoe ZN-X c28-28": (23, 5, 0)}
    assert sum(counts[0] for counts in found.values()) == 348


@pytest.mark.parametrize("name", ["Achenar", "Alioth", "Maia", "Sol"])
def test_a_body_is_where_it_was_seen_again_110_days_later(name):
    record = next(record for record in records() if record["name"] == name)
    rows = {row["name"]: row for row in seen(rows_of(record))}
    orbits = Orbits(rows_of(record))
    out, moved = {}, {}
    for body, (ls, when) in AGAIN[name].items():
        away = orbits.away(rows[body]["body_pk"], datetime.fromisoformat(when))
        if away is not None:
            out[body], moved[body] = abs(away - ls), abs(rows[body]["ls"] - ls)
    assert len(out) == {"Achenar": 14, "Alioth": 24, "Maia": 49, "Sol": 39}[name]
    # The day in the row is some hours, or days, after the day of the orbit: so far out they are for it.
    late = {body: gap for body, gap in out.items() if gap > 0.05}
    assert late == {"Achenar": {"Achenar 4a": pytest.approx(0.37, abs=0.01)},
                    "Sol": {"Mercury": pytest.approx(0.19, abs=0.01)}}.get(name, {})
    # And they had moved: Maia B's, 303,000 ls out, by up to 560 ls.
    assert max(moved.values()) > {"Achenar": 120, "Alioth": 80, "Maia": 550, "Sol": 60}[name]


def body(key: int, kind: str = "planet", parent: int | None = None, **more) -> dict:
    return {"body_pk": key, "parent": parent, "number": key, "kind": kind, "is_main_star": key == 1, "ls": None,
            "seen_at": DAY, "axis_km": None, "eccentricity": 0.0, "period_days": None, "inclination_deg": 0.0,
            "node_deg": 0.0, "periapsis_deg": 0.0, "mean_anomaly_deg": None, "tilt_rad": 0.0, **more}


def going_round(ls: float, days: float, anomaly: float = 0.0, **more) -> dict:
    return {"axis_km": ls * KM_PER_LS, "period_days": days, "mean_anomaly_deg": anomaly, **more}


def test_a_moon_is_nearer_and_farther_as_it_goes_round():
    # The planet hardly moves meanwhile.
    rows = [body(1, "star", ls=0.0), body(2, parent=1, ls=100.0, **going_round(100, 400_000)),
            body(3, parent=2, ls=105.0, **going_round(5, 10))]
    orbits = Orbits(rows)
    assert orbits.away(1, DAY) == 0.0
    assert orbits.away(3, DAY + timedelta(days=10)) == pytest.approx(105, abs=0.01)
    assert orbits.away(3, DAY + timedelta(days=5)) == pytest.approx(95, abs=0.01)
    assert orbits.away(3, DAY - timedelta(days=5)) == pytest.approx(95, abs=0.01)


def test_a_moon_goes_round_the_middle_of_a_leaning_planet():
    side, across = math.hypot(100, 5), 105.0
    for lean, quarter in ((0.0, across), (math.pi / 2, side)):
        # A quarter of the way round, the moon is outward of its planet, or over the pole of one lying on its side.
        orbits = Orbits([body(1, "star", ls=0.0),
                         body(2, parent=1, ls=100.0, tilt_rad=lean, **going_round(100, 400_000, 90.0)),
                         body(3, parent=2, ls=side, **going_round(5, 10))])
        assert orbits.away(3, DAY) == pytest.approx(side, abs=0.01)
        assert orbits.away(3, DAY + timedelta(days=2.5)) == pytest.approx(quarter, abs=0.01)


def test_what_cannot_be_worked_out_is_not():
    star, planet = body(1, "star", ls=0.0), body(2, parent=1, ls=100.0, **going_round(100, 400))
    for wrong in ({"ls": 101.0}, {"ls": None}, {"seen_at": None}, {"axis_km": None}, {"period_days": 0.0},
                  {"period_days": None}, {"mean_anomaly_deg": None}, {"eccentricity": 1.0}):
        assert Orbits([star, {**planet, **wrong}]).away(2, DAY) is None
    # No arrival star; a circle of parents; a planet nobody scanned under its moon.
    assert Orbits([{**star, "is_main_star": False}, planet]).away(2, DAY) is None
    assert Orbits([star, {**planet, "parent": 3}, body(3, parent=2, ls=5.0, **going_round(5, 10))]).away(2, DAY) is None
    assert Orbits([star, body(3, parent=9, ls=105.0, **going_round(5, 10))]).away(3, DAY) is None


def test_two_stars_round_a_point_nobody_scanned():
    """The record has no body for the middle of the system. Both go round it,
    in the same time, on opposite sides."""
    rows = [body(1, "star", ls=0.0, **going_round(10, 50)), body(2, "star", ls=40.0, **going_round(30, 50, 180.0)),
            body(3, parent=2, ls=43.0, **going_round(3, 20, 180.0))]
    orbits = Orbits(rows)
    assert orbits.away(2, DAY + timedelta(days=17)) == pytest.approx(40, abs=0.001)
    assert orbits.away(3, DAY) == pytest.approx(43, abs=0.001)
    # Not in the same time: they are no pair, and which way round the middle is turned is not known.
    assert Orbits([rows[0], {**rows[1], "period_days": 51.0}]).away(2, DAY) is None


def test_the_sum_ends_for_every_shape_of_orbit():
    for off in (0.0, 0.3, 0.79, 0.8, 0.97, 0.9999):
        orbit = orbit_of(body(2, **going_round(1, 100, eccentricity=off)))
        for day in range(0, 200, 7):
            along, across = orbit.spot(DAY - timedelta(days=day))
            # On the ellipse, whose middle is so far off the star.
            assert (along + off) ** 2 + across ** 2 / (1 - off * off) == pytest.approx(1, abs=1e-6)
