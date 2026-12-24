"""What PostgreSQL chooses for the flight log (edfinder_api/journal/flight_log.py),
for whom, and how it goes about it.

The journals are sent through the site's own upload, as a member sends them,
and read back through the log's own addresses. What comes back must be what the
same lines give without a database (tests/helpers/my_flights.py), which is what
tests/test_flight_log.py checks the rules on. The last part looks only at how
PostgreSQL goes about the statements: its rows are made up, and no answer is
checked on them.

Runs on PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

from datetime import date, datetime, timezone
import json
import uuid

import asyncpg
import pytest

from tests import test_journal_upload as upload  # noqa: E402 (sets the API's settings first)
from tests.test_journal_history import the_galaxy  # noqa: E402
from tests.test_journal_upload import database, journal_database  # noqa: E402, F401
from tests.test_journal_holes import AFTER, BEFORE  # noqa: E402
from tests.test_my_samples_database import SLOW, send, site  # noqa: E402, F401
from edfinder_api.exobiology import my_samples, targets  # noqa: E402
from edfinder_api.journal import firsts, flight_log, holes  # noqa: E402
from tests.helpers import my_flights as f, my_journal as j  # noqa: E402
from tests.helpers.finder_seed import _prepared, plan_nodes  # noqa: E402

pytestmark = pytest.mark.db

DAYS = "/api/v1/journal/flight-log/days"
LONG = "2026-12-20"


def asked(connection, *questions: tuple[str, dict], headers=None) -> list:
    """Each address with its question, by the member unless said otherwise."""
    async def scenario(client):
        return [await client.get(path, params=params, headers=upload.me() if headers is None else headers)
                for path, params in questions]
    return upload.through_the_routes(connection, scenario)


def the_days(connection, **params) -> dict:
    (answer,) = asked(connection, (DAYS, params))
    assert answer.status_code == 200, answer.text
    assert answer.headers["cache-control"] == "private, no-store"
    return answer.json()


def the_day(connection, day: str, commander: str | None, zone: str = "UTC") -> dict:
    """What one commander did that day; with none named, all of them."""
    whose = {"commander_id": commander} if commander else {}
    (answer,) = asked(connection, (f"{DAYS}/{day}", {**whose, "time_zone": zone}))
    assert answer.status_code == 200, answer.text
    return answer.json()


def the_first(found: dict) -> dict:
    """The commander most of the story is of."""
    (one,) = [one for one in found["commanders"] if one["name"] == j.NAMES[j.FIRST]]
    return one


def numbers(found: dict) -> dict[str, str]:
    """The member's commanders, by name."""
    return {one["name"]: one["commander_id"] for one in found["commanders"]}


def without_galaxy(day: dict) -> dict:
    """The day with only what its journals say: this database's galaxy does not
    have the systems of the story."""
    return {**day, "stops": [{key: value for key, value in stop.items() if key != "star_class"}
                             for stop in day["stops"]]}


@pytest.mark.parametrize("zone", ["UTC", "Europe/Paris", "America/Los_Angeles"])
def test_the_whole_story_is_read_as_it_was_flown(site, zone):  # noqa: F811
    send(site, f.STORY)
    found = the_days(site, time_zone=zone)
    assert found["time_zone"] == zone
    assert {one["journal_fid"]: (one["name"], one["days"]) for one in found["commanders"]} == {
        j.FIDS[commander]: (j.NAMES[commander], f.read_days(lines, zone)) for commander, lines in f.STORY.items()}
    for commander, lines in f.STORY.items():
        number = numbers(found)[j.NAMES[commander]]
        for day in f.read_days(lines, zone):
            expected = f.read_day(lines, day, zone, uuid.UUID(number))
            assert without_galaxy(the_day(site, day, number, zone)) == without_galaxy(expected)


def test_a_hole_and_what_a_death_took_after_one(site):  # noqa: F811
    """tests/test_journal_holes.py says what is right."""
    lines = [*BEFORE[:3], *AFTER, j.changed(j.DIED, "2026-12-21T15:00:00Z"), j.changed(j.REBUY, "2026-12-21T15:01:00Z")]
    send(site, {j.FIRST: lines})
    number = the_first(the_days(site))["commander_id"]
    days = [the_day(site, day, number) for day in (LONG, "2026-12-21")]
    for found in days:
        assert without_galaxy(found) == without_galaxy(f.read_day(lines, found["day"], commander=uuid.UUID(number)))
    assert days[0]["stops"][-1]["hole_after"] == days[1]["stops"][0]["hole_before"] != None  # noqa: E711
    (death,) = [one for stop in days[1]["stops"] for one in stop["deaths"]]
    assert (death["lost"]["samples"], death["lost"]["older"]) == (1, 1)


@pytest.mark.parametrize("ended_by", ["the site", "the database"])
def test_a_search_for_a_hole_that_takes_too_long_leaves_the_day(site, monkeypatch, ended_by):  # noqa: F811
    lines = [*BEFORE[:3], *AFTER, j.changed(j.DIED, "2026-12-21T15:00:00Z"), j.changed(j.REBUY, "2026-12-21T15:01:00Z")]
    send(site, {j.FIRST: lines})
    number = the_first(the_days(site))["commander_id"]
    monkeypatch.setattr(my_samples, "STATEMENT_TIMEOUT_MS", 1_000)
    if ended_by == "the site":
        monkeypatch.setattr(holes, "PLACES_SQL", SLOW)
        monkeypatch.setattr(holes, "QUERY_TIMEOUT_SECONDS", 1)
    else:
        async def cancelled(*_):
            raise asyncpg.QueryCanceledError("canceling statement due to statement timeout")
        monkeypatch.setattr(flight_log, "holes_in", cancelled)
        monkeypatch.setattr(my_samples, "last_hole", cancelled)
    found = the_day(site, "2026-12-21", number)
    assert found["jumps"] == 2 and not any(stop["hole_before"] or stop["hole_after"] for stop in found["stops"])
    (death,) = [one for stop in found["stops"] for one in stop["deaths"]]
    assert (death["lost"]["samples"], death["lost"]["older"]) == (2, 0)


def test_with_nobody_named_a_day_is_that_of_every_commander(site):  # noqa: F811
    send(site, f.BOTH)
    mine = numbers(the_days(site))
    story = {uuid.UUID(mine[j.NAMES[commander]]): lines for commander, lines in f.BOTH.items()}
    found = the_day(site, LONG, None)
    together = without_galaxy(f.read_everybodys_day(story, LONG))
    # Two stops at one moment may stand either way round: the commanders have no order of their own.
    assert {**without_galaxy(found), "stops": []} == {**together, "stops": []}
    assert sorted(map(str, without_galaxy(found)["stops"])) == sorted(map(str, together["stops"]))
    assert {stop["commander_id"] for stop in found["stops"]} == set(mine.values())


def test_a_member_sees_nobody_elses_log(site):  # noqa: F811
    send(site, f.STORY)
    mine = the_first(the_days(site))["commander_id"]
    theirs, day, whole = asked(site, (DAYS, {}), (f"{DAYS}/{LONG}", {"commander_id": mine}),
                               (f"{DAYS}/{LONG}", {}), headers=upload.them())
    assert {tuple(one["days"]) for one in theirs.json()["commanders"]} == {()}
    assert mine not in numbers(theirs.json()).values()
    assert day.status_code == 404 and whole.json()["stops"] == []
    for answer in asked(site, (DAYS, {}), (f"{DAYS}/{LONG}", {"commander_id": mine}), headers={"X-Test-Account": ""}):
        assert answer.status_code == 401


def test_a_day_with_nothing_has_no_stops(site):  # noqa: F811
    send(site, f.STORY)
    found = the_day(site, "2026-12-18", the_first(the_days(site))["commander_id"])
    assert (found["stops"], found["jumps"], found["earned_cr"]) == ([], 0, 0)


def test_the_day_the_clocks_go_back_at_midnight_is_one_day(site):  # noqa: F811
    """In Havana on 1 November 2026 one o'clock becomes midnight again, so half
    past twelve comes twice. Both are that day, and the day before is not lost."""
    half_past, again = "2026-11-01T04:30:00Z", "2026-11-01T05:30:00Z"
    lines = [f.jump(f.ETA, f.UU_F, "2026-10-31T20:00:00Z"), f.jump(f.UU_F, f.JO_N, half_past)]
    for day in ([], [f.jump(f.JO_N, f.YU_P, again)]):
        send(site, {j.FIRST: [*lines, *day]})
        found = the_first(the_days(site, time_zone="America/Havana"))
        assert found["days"] == ["2026-11-01", "2026-10-31"]
        jumps = [the_day(site, one, found["commander_id"], "America/Havana")["jumps"] for one in found["days"]]
        assert jumps == [1 + len(day), 1]


def test_a_time_zone_postgresql_does_not_know_is_utc_and_says_so(site):  # noqa: F811
    send(site, f.STORY)
    found = the_days(site, time_zone="Mars/Olympus_Mons")
    mine = the_first(found)
    assert (found["time_zone"], mine["days"]) == ("UTC", f.read_days(f.STORY[j.FIRST]))
    day = the_day(site, LONG, mine["commander_id"], "Mars/Olympus_Mons")
    assert day["time_zone"] == "UTC" and day["jumps"] == 6


def test_only_a_zone_and_a_commanders_number_are_taken(site):  # noqa: F811
    for answer in asked(site, (DAYS, {"time_zone": "x'; --"}), (DAYS, {"time_zone": ""}),
                        (f"{DAYS}/{LONG}", {"commander_id": "7"})):
        assert answer.status_code == 422


def test_the_galaxy_fills_in_what_the_journals_leave_out(site):  # noqa: F811
    schema = the_galaxy(site)
    system, name, star, *place = site.execute(
        f"""SELECT s.id64, s.name, b.spectral_class, s.x_ly, s.y_ly, s.z_ly
              FROM {schema}.systems s JOIN {schema}.bodies b ON b.system_id64 = s.id64
             WHERE b.is_main_star AND b.spectral_class IS NOT NULL AND s.x_ly <> 0
             ORDER BY s.id64 LIMIT 1""").fetchone()
    send(site, {j.FIRST: [j.sampled("Frutexa Acus", (str(system), 3), "2026-12-20T10:00:00Z")]})
    (stop,) = the_day(site, LONG, the_first(the_days(site))["commander_id"])["stops"]
    assert (stop["system_name"], stop["star_class"]) == (name, star)
    assert list(stop["position"].values()) == [float(one) for one in place]


def test_a_death_is_told_with_what_it_took_or_without_when_that_takes_too_long(site, monkeypatch):  # noqa: F811
    send(site, f.STORY)
    second = numbers(the_days(site))[j.NAMES[j.SECOND]]

    def the_death() -> dict:
        (death,) = [one for stop in the_day(site, "2026-11-30", second)["stops"] for one in stop["deaths"]]
        return death
    told = the_death()
    assert told["at"] == "2026-11-30T13:31:00+00:00"
    assert (told["lost"]["samples"], told["lost"]["bodies"]) == (1, 2) and told["lost"]["worth_cr"] > 5 * 19_010_800
    monkeypatch.setattr(my_samples, "STATEMENT_TIMEOUT_MS", 1_000)
    monkeypatch.setattr(my_samples, "SCANS_BEFORE_SQL", my_samples.SCANS_BEFORE_SQL.replace(
        "SELECT bodies.*", "SELECT pg_sleep(20), bodies.*"))
    assert the_death() == {**told, "lost": None}
    # Far more lines than one member has: the same.
    monkeypatch.setattr(my_samples, "EVENTS_MAX", 2)
    assert the_death() == {**told, "lost": None}


def test_who_killed_the_member_never_leaves_the_database(site):  # noqa: F811
    send(site, f.STORY)
    killer = j.DIED["KillerShip"]
    kept = site.execute("SELECT event_payload::text FROM v3_private.journal_event WHERE event_type = 'Died'").fetchall()
    assert kept and all(killer in row[0] for row in kept)
    second = uuid.UUID(numbers(the_days(site))[j.NAMES[j.SECOND]])
    for statement, values in (
            (flight_log.EVENTS_SQL, flight_log.events_values(upload.MINE, second, date(2026, 11, 30), "UTC")),
            (my_samples.EVENTS_SQL, [upload.MINE, [second], ["Died"], 10])):
        rows = _prepared(site, statement, values, "")
        assert rows and killer not in str(rows)


def test_a_log_that_takes_too_long_says_so(site, monkeypatch):  # noqa: F811
    send(site, f.STORY)
    monkeypatch.setattr(flight_log, "QUERY_TIMEOUT_SECONDS", 0.2)
    monkeypatch.setattr(flight_log, "DAYS_SQL", flight_log.DAYS_SQL.replace(
        "SELECT day FROM days", "SELECT day FROM days, pg_sleep(20)"))
    (answer,) = asked(site, (DAYS, {}))
    assert answer.status_code == 503 and "try again" in answer.text


# -- how it is read ------------------------------------------------------------------------

LINES_EACH, MINUTES_APART = 60_000, 10


@pytest.fixture
def long_records(database):  # noqa: F811
    """60,000 made-up lines for each of two commanders, over 416 days, one in
    seven of a kind the log does not read. Each says what a scan of a planet
    nobody had found says: a trip looks those up. Taken away again afterwards."""
    with database.transaction(force_rollback=True):
        database.execute("SET LOCAL session_replication_role = replica")
        database.execute(
            """INSERT INTO v3_private.journal_event
                   (journal_event_id, owner_account_id, owner_commander_id, private_import_id, journal_file_id,
                    source_run_id, event_type, event_key, event_payload, event_timestamp, source_record_hash)
               SELECT gen_random_uuid(), account, account, account, account, account,
                      (ARRAY['FSDJump', 'Scan', 'Scan', 'Scan', 'SAAScanComplete', 'FSDTarget', 'ScanOrganic'])
                          [mod(n, 7) + 1],
                      jsonb_build_object('SystemAddress', (1000 + n / 7)::text, 'BodyID', n::text),
                      '{"PlanetClass": "Icy body", "WasDiscovered": false}', %s::timestamptz - n * %s * interval '1 minute', decode(repeat('00', 32), 'hex')
                 FROM unnest(%s::uuid[]) account CROSS JOIN generate_series(1, %s) n""",
            (datetime(2026, 12, 21, tzinfo=timezone.utc), MINUTES_APART, [upload.MINE, upload.THEIRS], LINES_EACH))
        database.execute("ANALYZE v3_private.journal_event")
        database.execute("SET LOCAL jit = off")
        yield database


BY_TIME = {"journal_event_commander_time_idx", "journal_event_owner_time_idx"}
BY_BODY = {"journal_event_system_idx", "journal_event_body_idx"}


@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
def test_only_the_lines_wanted_are_looked_at(long_records, mode):
    """The list of days reads about a line for each day, and a day its own
    lines, however long the record is."""
    long_records.execute("SELECT set_config('plan_cache_mode', %s, true)", (mode,))
    me, day, zone = upload.MINE, date(2026, 12, 1), "Europe/Paris"
    started = datetime(2026, 12, 1, tzinfo=timezone.utc)
    a_day = 24 * 60 // MINUTES_APART
    # 200 bodies the member had scanned before that day, one line each: were
    # there none, the plan would show nothing read. (EXPLAIN rounds the rows of
    # one turn, so fewer than one in two turns can show as none at all.)
    scanned = [n for n in range(3_000, 4_000) if n % 7 in (1, 2, 3)][:200]
    bodies = [[str(1000 + n // 7) for n in scanned], [str(n) for n in scanned]]
    # Each statement, the indexes that suit it, and the most lines it may look at.
    statements = [
        (flight_log.DAYS_SQL, flight_log.days_values(me, me, zone), BY_TIME, 417 * 20),
        (flight_log.EVENTS_SQL, flight_log.events_values(me, me, day, zone), BY_TIME, a_day + 20),
        (flight_log.BEFORE_SQL, [me, me, list(firsts.JUMPS), started], BY_TIME, 20),
        # Where they were last seen: an open Exobiology page asks it every minute.
        (targets.JOURNAL_SQL, [me, list(targets._TRAVELLED)], BY_TIME, 20),
        (targets.JOURNAL_OF_ONE_SQL, [me, list(targets._TRAVELLED), me], BY_TIME, 20),
        # Twelve hours of lines.
        (targets.EXPLORED_SQL, [me, me, datetime(2026, 12, 20, 12, tzinfo=timezone.utc)], BY_TIME, 12 * 60 // MINUTES_APART + 5),
        (flight_log.SCANNED_BEFORE_SQL, [me, me, *bodies, started], BY_BODY, 2 * 200),
    ]
    for statement, values, suits, most in statements:
        found = _prepared(long_records, statement, values, "EXPLAIN (ANALYZE, FORMAT JSON) ")[0][0]
        nodes = list(plan_nodes((json.loads(found) if isinstance(found, str) else found)[0]["Plan"]))
        assert "Seq Scan" not in {node["Node Type"] for node in nodes}, statement
        looks = [node for node in nodes if node.get("Index Name")]
        assert looks and {node["Index Name"] for node in looks} <= suits, (statement, looks)
        assert all("owner_account_id" in node["Index Cond"] for node in looks), statement
        read = sum((node["Actual Rows"] + node.get("Rows Removed by Filter", 0)) * node["Actual Loops"]
                   for node in looks)
        assert 0 < read <= most, (statement, read)
    assert read >= len(scanned), "every one of the bodies was scanned before"


def test_the_list_of_days_has_every_day_of_a_long_record(long_records):
    rows = _prepared(long_records, flight_log.DAYS_SQL,
                     flight_log.days_values(upload.MINE, upload.MINE, "UTC"), "")
    assert [row[0] for row in rows] == [row[0] for row in long_records.execute(
        "SELECT DISTINCT (event_timestamp AT TIME ZONE 'UTC')::date FROM v3_private.journal_event "
        "WHERE owner_account_id = %s AND event_type <> 'FSDTarget' ORDER BY 1 DESC", (upload.MINE,)).fetchall()]
    assert len(rows) > 400

