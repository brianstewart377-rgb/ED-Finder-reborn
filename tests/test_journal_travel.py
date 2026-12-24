"""My journeys on the Map (edfinder_api/journal/travel.py): where a member has
been, and when each of their commanders first reached it.

The systems are real and the flying is made up (tests/helpers/my_flights.py).
What PostgreSQL chooses needs RATINGS_V4_VALIDATION_DATABASE_URL, like the other
database tests.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import uuid
from typing import Any

import pytest

from tests import test_journal_upload as upload  # noqa: E402 (sets the API's settings first)
from tests.test_journal_upload import database, journal_database  # noqa: E402, F401
from tests.test_my_samples_database import send, site  # noqa: E402, F401
from edfinder_api.journal import travel  # noqa: E402
from tests.helpers import my_flights as f, my_journal as j  # noqa: E402

BOX = {"min_x": -100_000, "max_x": 100_000, "min_y": -100_000, "max_y": 100_000, "min_z": -100_000, "max_z": 100_000}
PLACES = ("FSDJump", "CarrierJump", "Location")


def reached(lines: list[dict[str, Any]]) -> dict[str, dt.datetime]:
    """When each system was first reached, by one commander's journals."""
    found: dict[str, dt.datetime] = {}
    for line in sorted(lines, key=j.written_at):
        if line["event"] in PLACES:
            found.setdefault(str(line["SystemAddress"]), j.written_at(line))
    return found


# -- without a database -------------------------------------------------------------------


class Answers:
    """Stands in for the pool: what PostgreSQL gives for the journeys, and for
    the account's commanders. It counts what is asked."""

    def __init__(self, rows: list[dict[str, Any]], commanders: list[dict[str, Any]]) -> None:
        self.rows, self.commanders, self.asked = rows, commanders, 0

    async def fetch(self, statement: str, *_: Any, **__: Any) -> list[dict[str, Any]]:
        self.asked += 1
        return self.rows if statement == travel._TRAVEL_SQL else self.commanders


def marker(name: str, *firsts: tuple[uuid.UUID | None, str]) -> dict[str, Any]:
    x, y, z = f.place(name)
    times = [dt.datetime.fromisoformat(when) for _, when in firsts]
    # Each was there again two days later, and the second one of them three times.
    again = [when + dt.timedelta(days=2) for when in times]
    return {"travel_events": 9, "kind": "marker", "system_id": str(f.BY_NAME[name]["id64"]), "system_name": name,
            "x": x, "y": y, "z": z, "visit_count": len(firsts), "first_visited_at": times[0],
            "last_visited_at": times[-1], "commanders": [str(one) if one else None for one, _ in firsts],
            "commanders_first": times, "commanders_last": again, "commanders_visits": [2, 3][:len(times)]}


def mine(*commanders: uuid.UUID) -> list[dict[str, Any]]:
    return [{"commander_id": one, "commander_name": j.NAMES[one], "journal_fid": j.FIDS[one], "verified_at": None}
            for one in commanders]


def journeys(pool: Answers) -> dict[str, Any]:
    return asyncio.run(travel.travel_heatmap(pool, uuid.UUID(int=1), **BOX, zoom=1, limit=20))


def test_two_commanders_are_told_apart_in_the_accounts_order():
    pool = Answers([marker(f.ETA, (j.SECOND, "2026-12-20T18:40:00+00:00"), (j.FIRST, "2026-12-20T18:50:00+00:00")),
                    marker(f.JO_N, (j.FIRST, "2026-12-20T19:06:00+00:00"))], mine(j.FIRST, j.SECOND))
    found = journeys(pool)
    assert found["commanders"] == [j.NAMES[j.FIRST], j.NAMES[j.SECOND]]
    assert [point["first_visits"] for point in found["points"]] == [
        [{"commander": 1, "at": "2026-12-20T18:40:00+00:00", "visits": 2, "last_at": "2026-12-22T18:40:00+00:00"},
         {"commander": 0, "at": "2026-12-20T18:50:00+00:00", "visits": 3, "last_at": "2026-12-22T18:50:00+00:00"}],
        [{"commander": 0, "at": "2026-12-20T19:06:00+00:00", "visits": 2, "last_at": "2026-12-22T19:06:00+00:00"}]]


def test_the_only_commander_is_not_named_and_one_of_two_is():
    points = [marker(f.ETA, (j.FIRST, "2026-12-20T18:40:00+00:00"))]
    alone, one_of_two = (journeys(Answers(points, mine(*theirs))) for theirs in ((j.FIRST,), (j.FIRST, j.SECOND)))
    assert (alone["commanders"], alone["points"][0]["first_visits"]) == ([], [])
    assert one_of_two["commanders"] == [j.NAMES[j.FIRST]]
    assert [one["visits"] for one in one_of_two["points"][0]["first_visits"]] == [2]


def test_a_journal_of_nobody_known_is_a_route_of_its_own_without_a_name():
    pool = Answers([marker(f.ETA, (None, "2026-12-01T10:00:00+00:00"), (j.FIRST, "2026-12-20T18:40:00+00:00"))],
                   mine(j.FIRST))
    found = journeys(pool)
    assert found["commanders"] == [j.NAMES[j.FIRST], None]
    assert [one["commander"] for one in found["points"][0]["first_visits"]] == [1, 0]
    # The account has one commander, so it is not said of each how often.
    assert all("visits" not in one for one in found["points"][0]["first_visits"])


# -- on PostgreSQL ------------------------------------------------------------------------


def asked(connection, headers: dict[str, str], zoom: float = 1) -> dict[str, Any]:
    async def scenario(client):
        return await client.get("/api/v1/journal/travel-heatmap", params={**BOX, "zoom": zoom}, headers=headers)
    answer = upload.through_the_routes(connection, scenario)
    assert answer.status_code == 200, answer.text
    return answer.json()


@pytest.mark.db
def test_each_commanders_first_visits_are_their_own(site):  # noqa: F811
    send(site, f.BOTH)
    found = asked(site, upload.me())
    assert set(found["commanders"]) == {j.NAMES[j.FIRST], j.NAMES[j.SECOND]}
    told: dict[str, dict[str, dt.datetime]] = {name: {} for name in found["commanders"]}
    for point in found["points"]:
        times = [dt.datetime.fromisoformat(one["at"]) for one in point["first_visits"]]
        assert times == sorted(times) and times[0] == dt.datetime.fromisoformat(point["first_visited_at"])
        for one, at in zip(point["first_visits"], times, strict=True):
            told[found["commanders"][one["commander"]]][point["system_id64"]] = at
    assert told == {j.NAMES[commander]: reached(lines) for commander, lines in f.BOTH.items()}
    each = [one for point in found["points"] for one in point["first_visits"]]
    assert all(one["visits"] >= 1 and one["last_at"] >= one["at"] for one in each)
    # A visit is counted once, whoever made it.
    jumps = [line for lines in f.BOTH.values() for line in lines if line["event"] in ("FSDJump", "CarrierJump")]
    assert sum(point["visit_count"] for point in found["points"]) == len(jumps)


@pytest.mark.db
def test_from_far_out_there_are_cells_and_nobody_is_named(site):  # noqa: F811
    send(site, f.BOTH)
    found = asked(site, upload.me(), zoom=50)
    assert found["mode"] == "density" and found["points"]
    assert found["commanders"] == [] and all(point["first_visits"] == [] for point in found["points"])


@pytest.mark.db
def test_another_member_sees_no_journey_and_no_name(site):  # noqa: F811
    send(site, f.BOTH)
    found = asked(site, upload.them())
    assert (found["points"], found["commanders"]) == ([], [])
