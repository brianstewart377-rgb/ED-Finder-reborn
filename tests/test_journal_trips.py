"""A member's named trips (edfinder_api/journal/trips.py, migration 046), at
their own addresses.

What must hold: a trip says what its days in the flight log say together; it
has no figure of its own, so what is uploaded later is in it; a long route is
thinned and says so, and its sums are still of all of it; trips may overlap;
no member can see, change or delete another's; and however long a member's
record is, a trip reads its own days and little else.

The journals are the flight log's (tests/helpers/my_flights.py): real systems,
made-up flying. The last part looks only at how PostgreSQL goes about it: its
rows are made up, and no answer is checked on them.

All but the first part need RATINGS_V4_VALIDATION_DATABASE_URL, like the other
database tests.
"""
from __future__ import annotations

import asyncio
from datetime import date, datetime, timezone
import json
from pathlib import Path
import uuid

from fastapi import FastAPI
import httpx
import pytest

from tests import test_journal_upload as upload  # noqa: E402 (sets the API's settings first)
from tests.test_flight_log_database import MINUTES_APART, long_records  # noqa: E402, F401
from tests.test_journal_upload import database, journal_database  # noqa: E402, F401
from tests.test_my_samples_database import FIDS, send, site  # noqa: E402, F401
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.journal import flight_log, trips  # noqa: E402
from edfinder_api.routers import journal_trips as route, v3_journal as log_route  # noqa: E402
from tests.helpers import my_flights as f, my_journal as j  # noqa: E402
from tests.helpers.finder_seed import _prepared, plan_nodes  # noqa: E402

TRIPS, DAYS = "/api/v1/journal/trips", "/api/v1/journal/flight-log/days"
MIGRATION = Path(__file__).resolve().parents[1] / "sql/v3/migrations/046_v3_carrier_place_and_trip.sql"
FIXTURE = Path(__file__).resolve().parents[1] / "apps/web/cypress/fixtures/journeys/trips.json"
MINE = f.STORY[j.FIRST]
FIRST_DAY, LAST_DAY = "2026-12-17", "2026-12-20"


# -- the sums and the route, without a database ---------------------------------------------------


def test_a_trip_is_what_its_days_say_together():
    whole = f.read_trip(MINE, FIRST_DAY, LAST_DAY)
    days = [f.read_day(MINE, day, "UTC") for day in f.read_days(MINE)]
    assert whole["jumps"] == sum(one["jumps"] for one in days) == 9
    assert abs(whole["light_years"] - sum(one["light_years"] for one in days)) < 0.2
    assert whole["earned_cr"] == sum(one["earned_cr"] for one in days) > 0
    assert whole["samples"] == sum(len(stop["samples"]) for one in days for stop in one["stops"]) == 3
    assert whole["first_discoveries"] == sum(stop["first_discoveries"] for one in days for stop in one["stops"]) == 9
    # A body scanned on three days is one body.
    assert whole["bodies_scanned"] == 14 < sum(one["bodies_scanned"] for one in days)


def test_the_route_is_broken_where_the_journals_are_and_starts_where_the_trip_did():
    route_of = f.read_trip(MINE, "2026-12-19", LAST_DAY)["route"]
    # The jump of the 19th is from somewhere that is not in the journals, so
    # where the last trip ended is not where this one began.
    assert [stop["system_name"] for stop in route_of] == [f.ETA, f.UU_F, f.JO_N, f.YU_P, f.WU_F, f.YR_U, f.ETA]
    assert [stop["joined"] for stop in route_of] == [False, *[True] * 6]
    # A day later, the way there from the day before is in the journals.
    begun = f.read_trip(MINE, LAST_DAY)["route"]
    assert (begun[0]["system_name"], begun[0]["at"], begun[1]["joined"]) == (f.ETA, None, True)
    assert f.read_trip(MINE, "2026-12-21")["route"] == []


def stops(joined: str) -> list[flight_log.Stop]:
    """One stop for each letter: "." joined to the one before it, "x" not."""
    return [flight_log.Stop(str(n), f"System {n}", None, "jump", 5.0, (float(n), 0.0, 0.0), joined=one == ".")
            for n, one in enumerate(joined)]


def test_a_long_route_is_thinned_and_a_gap_stays_a_gap():
    kept, every = trips.route_from(stops("x" + "." * 9), most=4)
    assert every == 3 and [stop["system_id64"] for stop in kept] == ["0", "3", "6", "9"]
    assert [stop["joined"] for stop in kept] == [False, True, True, True]
    # The gap before 5 is between the 3 and the 6 that are drawn; the last stop is always there.
    kept, _ = trips.route_from(stops("x....x....."), most=4)
    assert [(stop["system_id64"], stop["joined"]) for stop in kept] == [
        ("0", False), ("3", True), ("6", False), ("9", True), ("10", True)]
    kept, every = trips.route_from(stops("x..."), most=4)
    assert every == 1 and len(kept) == 4


@pytest.mark.parametrize("fields", [
    {"name": ""}, {"name": "   "}, {"name": "x" * 81}, {"name": "a\nb"}, {"name": "a\0b"},
    {"last_day": "2026-12-16"}, {"first_day": "0001-01-01"}, {"last_day": "9999-12-31"}, {"more": 1}])
def test_only_a_name_and_two_days_in_order_are_taken(fields):
    asked = {"name": "To the nebula", "first_day": "2026-12-17", "last_day": None, **fields}
    with pytest.raises(ValueError):
        route.JournalTripDays.model_validate(asked)


def test_a_name_is_kept_as_it_was_typed_but_for_the_spaces_round_it():
    def taken(name: str) -> str:
        return route.JournalTripDays.model_validate({"name": name, "first_day": "2026-12-17"}).name
    assert taken("  Éta \U0001f680 <b>  ") == "Éta \U0001f680 <b>"
    # Half a rocket, as cutting a name off can leave: PostgreSQL could not keep it.
    assert taken("Eta \ud83d").encode("utf-8").startswith(b"Eta ")


# -- what the page's own tests are given --------------------------------------------------------

ZONE = "Europe/London"


def recorded() -> dict:
    """Two trips of the story, one inside the other, as the site gives them."""
    one, two = (str(uuid.UUID(int=number)) for number in (201, 202))
    named = [{"trip_id": one, "commander_id": str(j.FIRST), "name": "To the nebula", "first_day": LAST_DAY,
              "last_day": None},
             {"trip_id": two, "commander_id": str(j.FIRST), "name": "Carina, the long way", "first_day": FIRST_DAY,
              "last_day": LAST_DAY}]
    return {
        # With nobody named they are everybody's.
        "trips": {str(j.FIRST): {"ready": True, "trips": named}, str(j.SECOND): {"ready": True, "trips": []},
                  "everybody": {"ready": True, "trips": named}},
        "trip": {trip["trip_id"]: route.JournalTripFlown(
            trip=route.JournalTrip(**trip),
            **f.read_trip(MINE, trip["first_day"], trip["last_day"], ZONE)).model_dump(mode="json")
            for trip in named}}


def test_the_pages_fixture_is_what_the_site_says():
    """To record them again:
    PYTHONPATH=apps/api/src:apps/importer/src python -m tests.test_journal_trips
    and then Prettier over the file."""
    assert json.loads(FIXTURE.read_text(encoding="utf-8")) == recorded()


# -- through the addresses ----------------------------------------------------------------------


@pytest.fixture
def named(site, monkeypatch):  # noqa: F811
    """The story sent, and no trips yet."""
    site.execute("DELETE FROM v3_private.trip")
    monkeypatch.setattr(route, "get_request_user", lambda request: log_route.get_request_user(request))
    send(site, f.STORY)
    return site


def through(connection, scenario):
    async def run():
        pool = await upload.the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(log_route.router)
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                         base_url="http://journal.test") as client:
                return await scenario(client)
        finally:
            await pool.close()
    return asyncio.run(run())


def commander(connection, who: uuid.UUID = j.FIRST) -> str:
    return str(connection.execute(
        "SELECT commander_id FROM v3_identity.commander_external_identity WHERE subject = %s",
        (FIDS[who],)).fetchone()[0])


def a_trip(whose: str, first: str = FIRST_DAY, last: str | None = LAST_DAY, name: str = "Carina") -> dict:
    return {"commander_id": whose, "name": name, "first_day": first, "last_day": last}


@pytest.mark.db
@pytest.mark.parametrize("zone", ["UTC", "Europe/Paris", "America/Los_Angeles"])
def test_what_a_trip_comes_to_is_what_the_same_lines_give_without_a_database(named, zone):
    async def scenario(client):
        found = []
        for commander_id, lines in f.STORY.items():
            for first, last in ((FIRST_DAY, LAST_DAY), ("2026-12-20", None), ("2026-12-18", "2026-12-18"),
                                ("2016-01-01", None)):
                made = await client.post(TRIPS, json=a_trip(commander(named, commander_id), first, last),
                                         headers=upload.me())
                assert made.status_code == 201, made.text
                answer = await client.get(f"{TRIPS}/{made.json()['trip_id']}", params={"time_zone": zone},
                                          headers=upload.me())
                assert answer.status_code == 200 and answer.headers["cache-control"] == "private, no-store"
                found.append((answer.json(), {"trip": made.json(), **f.read_trip(lines, first, last, zone)}))
        return found

    for told, expected in through(named, scenario):
        assert told == expected
    assert told["jumps"] > 0


@pytest.mark.db
def test_a_trip_can_be_named_ended_changed_and_deleted_and_the_journals_stay(named):
    whose = commander(named)

    async def scenario(client):
        async def listed():
            answer = await client.get(TRIPS, params={"commander_id": whose}, headers=upload.me())
            return [(one["name"], one["first_day"], one["last_day"]) for one in answer.json()["trips"]]
        # One inside the other, and one that is still going.
        for body in (a_trip(whose), a_trip(whose, "2026-12-19", "2026-12-19", "A day out"),
                     a_trip(whose, "2026-12-20", None, "Still going")):
            made = await client.post(TRIPS, json=body, headers=upload.me())
        seen = [await listed()]
        at = f"{TRIPS}/{made.json()['trip_id']}"
        changed = await client.put(at, json={"name": "Home", "first_day": "2026-12-19", "last_day": "2026-12-20"},
                                   headers=upload.me())
        assert changed.status_code == 200
        seen.append(await listed())
        assert (await client.delete(at, headers=upload.me())).status_code == 204
        gone = [(await client.get(at, headers=upload.me())).status_code,
                (await client.delete(at, headers=upload.me())).status_code]
        return [*seen, await listed()], gone

    lines = upload.stored(named)
    (at_first, changed, last), gone = through(named, scenario)
    assert at_first == [("Still going", "2026-12-20", None), ("A day out", "2026-12-19", "2026-12-19"),
                        ("Carina", FIRST_DAY, LAST_DAY)]
    assert changed[0] == ("Home", "2026-12-19", "2026-12-20") and last == at_first[1:]
    assert gone == [404, 404] and upload.stored(named) == lines


@pytest.mark.db
def test_with_nobody_named_every_commanders_trips_are_listed_and_nobody_elses(named):
    async def scenario(client):
        for who, name in ((j.FIRST, "One"), (j.SECOND, "Two")):
            made = await client.post(TRIPS, json=a_trip(commander(named, who), name=name), headers=upload.me())
            assert made.status_code == 201
        return [(await client.get(TRIPS, headers=headers)).json()["trips"] for headers in (upload.me(), upload.them())]
    mine, theirs = through(named, scenario)
    assert {one["name"]: one["commander_id"] for one in mine} == {
        "One": commander(named, j.FIRST), "Two": commander(named, j.SECOND)}
    assert theirs == []


@pytest.mark.db
def test_a_member_cannot_see_name_change_or_delete_anothers(named):
    whose = commander(named)

    async def scenario(client):
        mine = (await client.post(TRIPS, json=a_trip(whose), headers=upload.me())).json()
        at, days = f"{TRIPS}/{mine['trip_id']}", {"name": "Theirs now", "first_day": FIRST_DAY, "last_day": None}
        answers = []
        for headers in (upload.them(), {"Origin": upload.THE_SITE}):
            answers.append([answer.status_code for answer in (
                await client.get(TRIPS, params={"commander_id": whose}, headers=headers),
                await client.get(at, headers=headers),
                await client.post(TRIPS, json=a_trip(whose), headers=headers),
                await client.put(at, json=days, headers=headers),
                await client.delete(at, headers=headers))])
        # Another site's page, with the member's own session.
        other_site = {**upload.me(), "Origin": "https://elsewhere.example"}
        answers.append([answer.status_code for answer in (
            await client.post(TRIPS, json=a_trip(whose), headers=other_site),
            await client.put(at, json=days, headers=other_site), await client.delete(at, headers=other_site))])
        return answers, (await client.get(TRIPS, params={"commander_id": whose}, headers=upload.me())).json(), mine

    (theirs, nobody, elsewhere), left, mine = through(named, scenario)
    assert theirs == [404] * 5 and nobody == [401] * 5 and elsewhere == [403] * 3
    assert left == {"ready": True, "trips": [mine]}


@pytest.mark.db
def test_there_is_a_most_and_a_trip_goes_with_its_account(named, monkeypatch):
    monkeypatch.setattr(trips, "MAX_TRIPS", 1)
    whose = commander(named)

    async def scenario(client):
        return [(await client.post(TRIPS, json=a_trip(whose), headers=upload.me())).status_code for _ in range(2)]
    assert through(named, scenario) == [201, 409]
    account = uuid.uuid4()
    named.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
    named.execute("INSERT INTO v3_private.trip VALUES (gen_random_uuid(), %s, %s, 'x', '2026-12-17', NULL)",
                  (account, whose))
    named.execute("DELETE FROM v3_identity.account WHERE account_id = %s", (account,))
    assert named.execute("SELECT count(*) FROM v3_private.trip").fetchone()[0] == 1


@pytest.mark.db
def test_too_many_jumps_and_too_long_a_wait_are_said(named, monkeypatch):
    whose = commander(named)

    async def scenario(client):
        at = f"{TRIPS}/{(await client.post(TRIPS, json=a_trip(whose), headers=upload.me())).json()['trip_id']}"
        monkeypatch.setattr(trips, "MAX_JUMPS", 3)
        many = await client.get(at, headers=upload.me())
        monkeypatch.setattr(trips, "MAX_JUMPS", 9)
        fits = await client.get(at, headers=upload.me())
        monkeypatch.setattr(flight_log, "QUERY_TIMEOUT_SECONDS", 0.2)
        monkeypatch.setattr(trips, "SCANS_SQL", trips.SCANS_SQL.replace(") body", ") body CROSS JOIN pg_sleep(20)"))
        return many, fits, await client.get(at, headers=upload.me())

    many, fits, slow = through(named, scenario)
    assert many.status_code == 422 and "too many jumps" in many.text
    assert fits.status_code == 200 and fits.json()["jumps"] == 9
    assert slow.status_code == 503 and "try again" in slow.text


@pytest.mark.db
def test_without_the_table_the_flight_log_works_and_trips_say_not_yet(named):
    whose = commander(named)

    async def scenario(client):
        named.execute("DROP TABLE v3_private.trip")
        answers = [(await client.get(TRIPS, params={"commander_id": whose}, headers=upload.me())).json(),
                   (await client.post(TRIPS, json=a_trip(whose), headers=upload.me())).status_code,
                   (await client.get(DAYS, headers=upload.me())).status_code]
        for _ in range(2):
            named.execute(MIGRATION.read_text(encoding="utf-8"))
        return answers, (await client.post(TRIPS, json=a_trip(whose), headers=upload.me())).status_code
    assert through(named, scenario) == ([{"ready": False, "trips": []}, 503, 200], 201)


# -- how it is read ------------------------------------------------------------------------------


@pytest.mark.db
@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
@pytest.mark.parametrize("first,last_day", [(date(2026, 11, 1), date(2026, 11, 30)), (date(2026, 12, 1), None)],
                         ids=["a month", "still going"])
def test_only_the_trips_own_days_are_looked_at(long_records, mode, first, last_day):  # noqa: F811
    """A few weeks in a record of 416 days: its own lines, once for each
    question, and a look for each body that seemed new."""
    long_records.execute("SELECT set_config('plan_cache_mode', %s, true)", (mode,))
    me, zone = upload.MINE, "Europe/Paris"
    end = datetime(2026, 12, 21, tzinfo=timezone.utc)
    days = ((last_day or end.date()) - first).days + 1
    lines = days * 24 * 60 // MINUTES_APART + 20
    values = {name: trips.trip_values(me, me, kinds, first, last_day, *more, zone=zone) for name, kinds, more in (
        ("JUMPS_SQL", flight_log.JUMPS, [trips.MAX_JUMPS + 1]), ("SCANS_SQL", ["Scan"], []),
        ("SAMPLES_SQL", ["ScanOrganic"], []), ("SALES_SQL", trips.SALES, [trips.MAX_SALES]))}
    for name, asked in values.items():
        # A system has three scans here, and a look for one body may read them all.
        most = lines * 3 if name == "SCANS_SQL" else lines
        found = _prepared(long_records, getattr(trips, name), asked, "EXPLAIN (ANALYZE, FORMAT JSON) ")[0][0]
        nodes = list(plan_nodes((json.loads(found) if isinstance(found, str) else found)[0]["Plan"]))
        assert "Seq Scan" not in {node["Node Type"] for node in nodes}, name
        looks = [node for node in nodes if node.get("Index Name")]
        assert looks and all("owner_account_id" in node["Index Cond"] for node in looks), (name, looks)
        read = sum((node["Actual Rows"] + node.get("Rows Removed by Filter", 0)) * node["Actual Loops"]
                   for node in looks)
        assert read <= most, (name, read, most)


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(recorded(), indent=2) + "\n", encoding="utf-8")
