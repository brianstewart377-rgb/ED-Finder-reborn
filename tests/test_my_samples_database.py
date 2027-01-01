"""What PostgreSQL chooses for "My samples" (edfinder_api/exobiology/my_samples.py),
for whom, and how it goes about it.

The journals are sent through the site's own upload, as a member sends them.
What is read back must be what the same lines give without a database
(tests/helpers/my_journal.py), which is what tests/test_my_samples.py checks
the rules on. The last part looks only at how PostgreSQL goes about the
statements: its rows are made up, and no answer is checked on them.

Runs on PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

import asyncio
from datetime import date, datetime, timezone
import time
import uuid

import asyncpg
from fastapi import FastAPI
import httpx
import pytest

from tests import test_journal_upload as upload  # noqa: E402 (sets the API's settings first)
from tests.test_journal_upload import database, journal_database  # noqa: E402, F401
from edfinder_api import member_marks  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.exobiology import before_them, codex, flown_past, missing_time, my_samples, own_visits  # noqa: E402
from edfinder_api.exobiology import targets  # noqa: E402
from edfinder_api.exobiology import position  # noqa: E402
from edfinder_api.haul import keys  # noqa: E402
from edfinder_api.journal import flight_log, holes, store  # noqa: E402
from edfinder_api.journal.commanders import ISSUER, associate_verified_commander, verified_commanders  # noqa: E402
from edfinder_api.journal.event_contract import EXPLORATION_READER  # noqa: E402
from edfinder_api.routers import exobiology as targets_route  # noqa: E402
from edfinder_api.routers import exobiology_samples as route  # noqa: E402
from tests.helpers import my_flights as f, my_journal as j  # noqa: E402
from tests.helpers.finder_seed import plan_nodes  # noqa: E402
from tests.test_exobiology_database import leading_columns, plan  # noqa: E402
from tests.test_journal_holes import AFTER, AWAY, BEFORE, SOLD as SOLD_AWAY, located  # noqa: E402
from tests.test_my_samples import WALKED_BEFORE  # noqa: E402

pytestmark = pytest.mark.db

SECOND_FID = "F1000003"
FIDS = {j.FIRST: upload.MY_FID, j.SECOND: SECOND_FID}
DAY = "2026-12-{:02}T12:00:00Z".format


def on_a_pool(connection, work):
    """Run ``work(pool)`` on connections set up as the running API's are."""
    async def run():
        pool = await upload.the_apis_own_pool(connection)
        try:
            return await work(pool)
        finally:
            await pool.close()
    return asyncio.run(run())


@pytest.fixture
def site(database):  # noqa: F811
    """The database, where the member has a second commander."""
    async def link(pool):
        async with pool.acquire() as connection, connection.transaction():
            await associate_verified_commander(connection, account_id=upload.MINE, issuer=ISSUER, fid=SECOND_FID,
                                               verified_at=datetime.now(timezone.utc))
    on_a_pool(database, link)
    return database


def send(connection, story: dict, headers=None, since: str = "2016-01-01T00:00:00Z") -> None:
    """Each commander's lines as one file, through the upload. ``since``: when the file begins."""
    async def scenario(client):
        for commander, lines in story.items():
            whose = {"timestamp": since, "event": "Commander", "FID": FIDS[commander],
                     "Name": j.NAMES[commander]}
            file, events = upload.as_the_page_sends_it(
                [whose, *sorted(lines, key=j.written_at)], f"Journal.{FIDS[commander]}.01.log")
            answer = await client.post(upload.UPLOAD, json=upload.upload(file, events), headers=headers or upload.me())
            assert answer.status_code == 200 and answer.json()["held_files"] == [], answer.text
    upload.through_the_routes(connection, scenario)


def holdings(connection, account: uuid.UUID = upload.MINE) -> list[dict]:
    async def work(pool):
        async with pool.acquire() as one:
            return await my_samples.read(one, account)
    return route.my_samples_answer(on_a_pool(connection, work)).model_dump(mode="json")["holdings"]


def expected(story: dict, **more) -> list[dict]:
    return route.my_samples_answer(j.read_from(story, **more)).model_dump(mode="json")["holdings"]


def of(name: str, found: list[dict]) -> dict:
    return next(one for one in found if one["commander"] == name)


def test_the_whole_story_is_read_as_it_was_written_and_by_the_member_alone(site):
    send(site, j.STORY)
    assert holdings(site) == expected(j.STORY)
    theirs = holdings(site, upload.THEIRS)
    assert len(theirs) == 1 and theirs[0]["total_cr"] == 0 and theirs[0]["read_to"] is None
    assert theirs[0]["samples"] == theirs[0]["income"] == []


def test_where_something_was_sold_is_read_for_the_map_as_the_lines_say_and_by_the_member_alone(site):
    send(site, j.MAP_STORY)

    def sold_in(account, **asked):
        async def work(pool):
            async with pool.acquire() as one:
                return await my_samples.read(one, account, **asked)
        read = on_a_pool(site, work)
        return {read.commanders[whose]: systems for whose, systems in read.sold_in.items()}
    assert sold_in(upload.MINE, where_sold=True) == {"Test Pilot": [j.YR_U_3[0]], "Second Pilot": []}
    assert sold_in(upload.MINE) == {}
    assert not any(sold_in(upload.THEIRS, where_sold=True).values())


def test_what_the_last_death_took_is_read_as_the_lines_say_and_by_the_member_alone(site):
    send(site, j.DIED_STORY)
    found = holdings(site)
    assert found == expected(j.DIED_STORY)
    (lost,) = of("Test Pilot", found)["taken"]
    assert (lost["samples_total"], lost["ship_lost"], lost["older"]) == (3, False, 0)
    assert {one["body_name"] for one in lost["samples"]} == {
        f"{place[2]} {place[3]}" for place in (j.YU_P_D4, j.WU_F_A2, j.WU_F_A3)}
    assert of("Second Pilot", found)["taken"] == []
    assert all(one["taken"] == [] for one in holdings(site, upload.THEIRS))


def test_both_deaths_of_an_evening_are_read_as_the_lines_say_and_agree_with_the_flight_log_and_the_targets(site):
    send(site, j.DIED_TWICE_STORY)
    found = holdings(site)
    assert found == expected(j.DIED_TWICE_STORY)
    second, first = of("Test Pilot", found)["taken"]
    assert [(one["at"], one["samples_total"], one["taken_again"], one["ship_lost"]) for one in (second, first)] == [
        ("2026-12-22T21:20:00Z", 2, 0, True), ("2026-12-22T20:00:00Z", 3, 1, False)]
    died = [datetime(2026, 12, 22, 20, tzinfo=timezone.utc), datetime(2026, 12, 22, 21, 20, tzinfo=timezone.utc)]
    systems = [int(place[0]) for place in (j.YU_P_D4, j.WU_F_A2, j.YR_U_3)]

    async def elsewhere(pool):
        async with pool.acquire() as one:
            (mine,) = [row["commander_id"] for row in await verified_commanders(one, upload.MINE)
                       if row["journal_fid"] == upload.MY_FID]
            return (await my_samples.lost_in(one, upload.MINE, mine, died),
                    await my_samples.sampled_there(one, upload.MINE, systems))
    log, there = on_a_pool(site, elsewhere)
    assert [log[at].samples for at in died] == [3, 2] and log[died[0]].worth_cr == first["worth_cr"]
    # To the target list none of them is sampled: the four planets are to be sampled again.
    left = {one["body_name"] for each in (first, second) for one in each["samples"] if not one["taken_again"]}
    places = {(int(place[0]), place[1]): f"{place[2]} {place[3]}" for place in (j.YU_P_D4, j.WU_F_A2, j.WU_F_A3, j.YR_U_3)}
    assert {places[one] for one in there.lost} == left == set(places.values())
    # Sampled there is only what the other commander has on board, on one of the four.
    assert {one: list(species) for one, species in there.kept.items()} == {(int(j.YR_U_3[0]), j.YR_U_3[1]): ["osseus_03"]}
    assert all(one["taken"] == [] for one in holdings(site, upload.THEIRS))


def test_what_was_on_board_before_a_hole_before_the_death_is_not_said_to_be_lost(site):
    lines = [*BEFORE[:3], *AFTER, j.changed(j.DIED, "2026-12-30T12:00:00Z")]
    send(site, {j.FIRST: lines})
    mine = of("Test Pilot", holdings(site))
    assert mine == of("Test Pilot", expected({j.FIRST: lines, j.SECOND: []}))
    (lost,) = mine["taken"]
    assert ([one["name"] for one in lost["samples"]], lost["older"]) == (["Frutexa Acus"], 1)


# The scans one commander has left to sell: what happened, and how many bodies.
SCANNED = j.scanned(j.WU_F_A2, DAY(1))
ANOTHER = j.scanned(j.YR_U_3, DAY(2))
SOLD = j.changed(j.SCANS_SOLD, DAY(5), Discovered=[{"SystemName": j.WU_F_A2[2], "NumBodies": 1}])


@pytest.mark.parametrize("lines, bodies", [
    ([SCANNED, ANOTHER], 2),
    ([SCANNED, ANOTHER, SOLD], 1),
    ([SCANNED, ANOTHER, j.changed(j.OLD_SCANS_SOLD, DAY(5), Systems=[j.YR_U_3[2]], Discovered=[])], 1),
    # A body pays once: scanned again after the sale, it adds nothing. One not
    # scanned before the sale does.
    ([SCANNED, SOLD, j.scanned(j.WU_F_A2, DAY(6))], 0),
    ([SCANNED, SOLD, j.scanned(j.WU_F_A3, DAY(6))], 1),
    ([SCANNED, j.scanned(j.WU_F_A2, DAY(3), ScanType="Detailed")], 1),
    ([j.scanned(j.WU_F_A2, DAY(1), ScanType="NavBeaconDetail")], 0),
    # A ship lost, and a death on foot.
    ([SCANNED, j.changed(j.DIED, DAY(3)), j.changed(j.REBUY, DAY(4)), j.scanned(j.YR_U_3, DAY(5))], 1),
    ([SCANNED, j.changed(j.DIED, DAY(3)), j.changed(j.RECOVER, DAY(4)), j.scanned(j.YR_U_3, DAY(5))], 2),
    ([SCANNED, j.changed(j.DIED, DAY(3)), j.changed(j.REBUY, DAY(4)), j.scanned(j.WU_F_A2, DAY(5))], 1),
])
def test_which_scans_are_not_sold_yet(site, lines, bodies):
    # The second commander sold and lost nothing, and has one scan.
    story = {j.FIRST: lines, j.SECOND: [j.scanned(j.WU_F_A2, DAY(1))]}
    send(site, story)
    found = holdings(site)
    assert of("Test Pilot", found)["scans"]["bodies"] == bodies
    assert of("Second Pilot", found)["scans"]["bodies"] == 1
    assert found == expected(story)


def test_people_living_there_take_the_bonus_away(site):
    send(site, {j.FIRST: [j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1), logged=False)]})
    mine = of("Test Pilot", holdings(site))["samples"]
    assert [(one["bonus"], one["body_name"], one["system_name"]) for one in mine] == [("yes", None, None)]
    site.execute(
        """INSERT INTO v3_state.system_state (system_id64, name, x_ly, y_ly, z_ly, population, station_count,
                                             construction_site_count, system_updated_at, content_hash, source)
           VALUES (%s, 'x', 0, 0, 0, 1000, 1, 0, now(), 'test', 'test')""", (int(j.WU_F_A2[0]),))
    try:
        assert [one["bonus"] for one in of("Test Pilot", holdings(site))["samples"]] == ["no"]
    finally:
        site.execute("DELETE FROM v3_state.system_state")


def test_scans_that_take_too_long_leave_the_samples(site, monkeypatch):
    send(site, j.STORY)
    monkeypatch.setattr(my_samples, "STATEMENT_TIMEOUT_MS", 1_000)
    monkeypatch.setattr(my_samples, "SCANS_SQL", my_samples.SCANS_SQL.replace(
        "SELECT bodies.*", "SELECT pg_sleep(20), bodies.*"))
    found = holdings(site)
    assert all(one["scans"] is None for one in found)
    assert found[0]["samples"] == expected(j.STORY)[0]["samples"]


def test_what_was_on_board_before_a_hole_is_told_apart(site):
    """From an upload and from the plugin, whose lines say less. Both are read
    as tests/test_journal_holes.py reads them."""
    lines = [*BEFORE[:3], *AFTER]
    send(site, {j.FIRST: lines})
    uploaded = of("Test Pilot", holdings(site))
    assert uploaded == of("Test Pilot", expected({j.FIRST: lines, j.SECOND: []}))
    assert [(one["samples_total"], one["bodies"]) for one in uploaded["older"]] == [(1, 1)]


@pytest.mark.parametrize("by_another", [False, True], ids=["by the same one", "by their other commander"])
@pytest.mark.parametrize("before, logged, bonus", WALKED_BEFORE.values(), ids=WALKED_BEFORE)
def test_whether_somebody_had_walked_there_before_them(site, before, logged, bonus, by_another):
    """tests/test_my_samples.py says what is right: on board, in a trip and in what a death took."""
    lines = [*([] if by_another else before), j.sampled("Frutexa Acus", j.WU_F_A2, DAY(5), logged=logged)]
    story = {j.FIRST: lines, j.SECOND: before if by_another else []}
    send(site, story)
    found = of("Test Pilot", holdings(site))
    assert found["samples"] == of("Test Pilot", expected(story))["samples"]
    assert [one["bonus"] for one in found["samples"]] == [bonus]
    send(site, {j.FIRST: [*lines, j.changed(j.DIED, DAY(10)), j.changed(j.RECOVER, DAY(11))]})
    died = datetime(2026, 12, 10, 12, tzinfo=timezone.utc)

    async def sums(pool):
        async with pool.acquire() as one:
            (mine,) = [row["commander_id"] for row in await verified_commanders(one, upload.MINE)
                       if row["journal_fid"] == upload.MY_FID]
            rows = await one.fetch(my_samples.EVENTS_SQL, upload.MINE, [mine], ["ScanOrganic"], 100)
            return ((await my_samples.finished_in(one, upload.MINE, rows))[1],
                    (await my_samples.lost_in(one, upload.MINE, mine, [died]))[died].worth_cr)
    worth = (5 if bonus == "yes" else 1) * 7_774_700
    assert on_a_pool(site, sums) == (worth, worth)


async def sent(pool, lines: list[dict]) -> my_samples.Read:
    """The second commander's lines, as the plugin sends them, and what is read then."""
    async with pool.acquire() as one:
        ids = {row["journal_fid"]: row["commander_id"] for row in await verified_commanders(one, upload.MINE)}
    file, events = upload.as_the_page_sends_it(lines, "Journal.%d.01.log" % len(lines))
    await store.import_journal_batch(
        pool, account_id=upload.MINE, commander_id=ids[SECOND_FID], commander_fid=SECOND_FID,
        parser_version=EXPLORATION_READER, files=[file], events=events)
    async with pool.acquire() as one:
        return await my_samples.read(one, upload.MINE)


def second(read: my_samples.Read) -> dict:
    return of("Second Pilot", route.my_samples_answer(read).model_dump(mode="json")["holdings"])


def test_a_sale_of_samples_never_seen_is_told_with_the_time_until_they_come(site):
    """Both pages say it, and neither once the lines that were missing are here."""
    async def scenario(pool, lines: list[dict]) -> tuple[dict, list[dict]]:
        found = second(await sent(pool, lines))
        async with pool.acquire() as one:
            (number,) = [row["commander_id"] for row in await verified_commanders(one, upload.MINE)
                         if row["journal_fid"] == SECOND_FID]
        day = await flight_log.one_day(pool, upload.MINE, number, date(2026, 12, 20), "UTC", None)
        return found, [hole for stop in day["stops"] for hole in (stop["hole_before"], stop["hole_after"]) if hole]

    lines = [*AWAY, SOLD_AWAY]
    found, log = on_a_pool(site, lambda pool: scenario(pool, lines))
    assert found["unseen"] == [{"commander": "Second Pilot", "sold_at": "2026-12-20T20:51:00Z", "samples": 2,
                                "hole_from": "2026-12-20T07:59:00Z", "hole_to": "2026-12-20T19:50:00Z"}]
    assert log == [{"from_at": "2026-12-20T07:59:00+00:00", "to_at": "2026-12-20T19:50:00+00:00", "sure": False}]
    missing = [f.jump(f.YU_P, f.ETA, "2026-12-20T09:00:00Z"),
               *(j.sampled("Stratum Tectonicas", place, f"2026-12-20T09:{minute}:00Z")
                 for place, minute in ((j.WU_F_A2, 20), (j.WU_F_A3, 40)))]
    found, log = on_a_pool(site, lambda pool: scenario(pool, sorted([*lines, *missing], key=j.written_at)))
    assert found["unseen"] == [] and log == []


def test_a_hole_in_what_the_plugin_sent(site):
    """It does not say where they docked, so the last line before it has to be work on a planet."""
    lines = [*BEFORE[:3], *AFTER]
    found = second(on_a_pool(site, lambda pool: sent(pool, lines)))
    assert found == of("Second Pilot", [{**one, "by_plugin": one["commander"] is not None} for one in expected(
        {j.FIRST: [], j.SECOND: lines}, uploaded=False)])
    (older,) = found["older"]
    assert (older["samples_total"], older["commander"], found["samples_total"]) == (1, "Second Pilot", 1)
    # A last scan from the ship, before they docked and played on without EDMC, or were carried away.
    again = [*lines, f.scan(f.WU_F, 20, "2026-12-21T13:00:00Z"), f.jump(f.HOME, f.ETA, "2026-12-22T11:00:00Z")]
    assert second(on_a_pool(site, lambda pool: sent(pool, again)))["older"] == [older]


SLOW = "SELECT pg_sleep(20), $1::uuid, $2::uuid, $3::timestamptz, $4::bigint, $5::timestamptz, $6::bigint"


def test_a_search_for_a_hole_that_takes_too_long_leaves_the_figures(site, monkeypatch):
    """It is ended inside the page's own transaction, and the rest is still read."""
    lines = [*BEFORE[:3], *AFTER]
    send(site, {j.FIRST: lines})
    monkeypatch.setattr(my_samples, "STATEMENT_TIMEOUT_MS", 1_000)
    monkeypatch.setattr(holes, "PLACES_SQL", SLOW)
    found = of("Test Pilot", holdings(site))
    assert found["older"] == [] and found["samples_total"] == 2 and found["scans"]["bodies"] == 2
    # And it is said that there was no time to look: one of the two is from before a hole.
    assert found["not_checked"] is True


def counted(monkeypatch) -> list[datetime]:
    """The end of each time that is really searched from now on."""
    asked, search = [], my_samples.last_hole

    async def last_hole(connection, account_id, commander_id, since, until):
        asked.append(until)
        return await search(connection, account_id, commander_id, since, until)
    monkeypatch.setattr(my_samples, "last_hole", last_hole)
    return asked


def test_no_more_than_one_search_runs_out_of_time_and_what_is_not_known_is_said(site, monkeypatch):
    """Two deaths and something on board: each would take as long as it may."""
    lines = [*j.DIED_TWICE_STORY[j.FIRST], j.sampled("Frutexa Acus", j.WU_F_A2, "2026-12-22T22:00:00Z")]
    send(site, {j.FIRST: lines})
    monkeypatch.setattr(missing_time, "TOGETHER_SECONDS", 1.0)
    monkeypatch.setattr(missing_time, "NEARLY_ALL", 0.5)
    places = holes.PLACES_SQL
    monkeypatch.setattr(holes, "PLACES_SQL", SLOW)
    asked = counted(monkeypatch)
    began = time.monotonic()
    mine = of("Test Pilot", holdings(site))
    assert time.monotonic() - began < 3 and len(asked) == 1
    assert mine["taken"] == [] and mine["not_checked"] is True and mine["samples_total"] == 1
    assert [(one["commander"], one["journal_fid"], one["at"]) for one in mine["taken_not_known"]] == [
        ("Test Pilot", upload.MY_FID, "2026-12-22T21:20:00Z"), ("Test Pilot", upload.MY_FID, "2026-12-22T20:00:00Z")]
    # The next answer does the rest; the one that took too long waits for its hour.
    monkeypatch.setattr(holes, "PLACES_SQL", places)
    mine = of("Test Pilot", holdings(site))
    right = of("Test Pilot", expected({j.FIRST: lines, j.SECOND: []}))
    assert mine["taken"] == right["taken"][1:] and mine["not_checked"] is False
    assert [one["at"] for one in mine["taken_not_known"]] == ["2026-12-22T21:20:00Z"]
    missing_time._kept.clear()
    assert of("Test Pilot", holdings(site)) == right


def test_a_death_is_searched_once_until_a_line_from_before_it_comes_in(site, monkeypatch):
    """Here through the page's upload; through the plugin in tests/test_plugin_journal.py."""
    died = j.changed(j.DIED, "2026-12-30T12:00:00Z")
    lines = [*BEFORE[:3], *AFTER, died]
    send(site, {j.FIRST: lines})
    asked = counted(monkeypatch)
    for _ in range(3):
        assert of("Test Pilot", holdings(site)) == of("Test Pilot", expected({j.FIRST: lines, j.SECOND: []}))
    assert len(asked) == 1
    # Sampled again after it: what it took is ticked or gone at once, and nothing is searched again before it.
    lines = [*lines, j.sampled("Frutexa Acus", j.WU_F_A2, "2026-12-30T14:00:00Z")]
    send(site, {j.FIRST: [lines[-1]]}, since="2026-12-30T13:50:00Z")
    found = of("Test Pilot", holdings(site))
    assert found == of("Test Pilot", expected({j.FIRST: lines, j.SECOND: []})) and found["taken"] == []
    assert [until for until in asked[1:] if until != holes.END_OF_TIME] == []
    # The jump that was missing: nothing is before a hole any more, so the older sample went with the death too.
    lines = [*lines, f.jump(f.YU_P, f.ETA, "2026-12-21T11:10:00Z")]
    asked.clear()
    send(site, {j.FIRST: [lines[-1]]}, since="2026-12-21T11:09:00Z")
    found = of("Test Pilot", holdings(site))
    assert found == of("Test Pilot", expected({j.FIRST: sorted(lines, key=j.written_at), j.SECOND: []}))
    (lost,) = found["taken"]
    assert (len(lost["samples"]), lost["taken_again"], lost["older"]) == (2, 1, 0) and len(asked) == 2


def test_the_whole_answer_has_a_limit_and_leaves_the_connection_as_it_was(site, monkeypatch):
    send(site, {j.FIRST: BEFORE[:3]})
    monkeypatch.setattr(my_samples, "ANSWER_SECONDS", 1.0)
    monkeypatch.setattr(my_samples, "READ_TO_SQL", "SELECT pg_sleep(20), $1::uuid, $2::uuid[]")

    async def work(pool):
        async with pool.acquire() as one:
            began = time.monotonic()
            with pytest.raises(TimeoutError):
                await my_samples.read(one, upload.MINE)
            return time.monotonic() - began, one.is_in_transaction(), await one.fetchval("SELECT 1")
    took, inside, answered = on_a_pool(site, work)
    assert took < 3 and (inside, answered) == (False, 1)


def test_what_says_that_a_commander_has_played_since_their_journals(site):
    """The first uploaded, and the plugin has seen them since; the second's newest line is from the plugin."""
    day = [j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1))]
    send(site, {j.FIRST: day, j.SECOND: day})

    async def work(pool):
        async with pool.acquire() as one:
            ids = {row["journal_fid"]: row["commander_id"] for row in await verified_commanders(one, upload.MINE)}
            before = await my_samples.read(one, upload.MINE)
        file, events = upload.as_the_page_sends_it([j.scanned(j.YR_U_3, DAY(3))], "Journal.plugin.01.log")
        await store.import_journal_batch(
            pool, account_id=upload.MINE, commander_id=ids[SECOND_FID], commander_fid=SECOND_FID,
            parser_version=EXPLORATION_READER, files=[file], events=events)
        async with pool.acquire() as one:
            async with one.transaction():
                await keys.make_key(one, upload.MINE, "gaming PC")
                await one.execute("UPDATE v3_identity.plugin_key SET created_at = $1, last_used_at = $1",
                                  datetime(2026, 12, 7, tzinfo=timezone.utc))
                for account, day in ((upload.MINE, 4), (upload.THEIRS, 9)):
                    await position.keep(one, account, upload.MY_FID, 10477373803, datetime(2026, 12, day, tzinfo=timezone.utc))
                await one.execute(
                    "INSERT INTO v3_private.haul_site_reading (owner_account_id, market_id, read_at, progress, complete, failed, "
                    "needs, journal_fid) VALUES ($1, 3960000001, $2, 0.5, false, false, '[]'::jsonb, $3)",
                    upload.MINE, datetime(2026, 12, 5, tzinfo=timezone.utc), upload.MY_FID)
                await one.execute("INSERT INTO v3_private.haul_commander_ship VALUES ($1, $2, 784, $3)",
                                  upload.MINE, upload.MY_FID, datetime(2026, 12, 2, tzinfo=timezone.utc))
            # Read as the page reads it: with no transaction round it.
            return before, await my_samples.read(one, upload.MINE), await my_samples.read(one, upload.THEIRS)

    try:
        before, mine, theirs = on_a_pool(site, work)
    finally:
        for table in ("v3_private.commander_position", "v3_private.haul_site_reading", "v3_private.haul_commander_ship",
                      "v3_identity.plugin_key"):
            site.execute("DELETE FROM " + table)
    told = {name: read.seen[number] for read in (mine,) for number, name in read.commanders.items()}
    assert told == {"Test Pilot": my_samples.Seen(False, datetime(2026, 12, 5, tzinfo=timezone.utc)),
                    "Second Pilot": my_samples.Seen(True, None)}
    assert sorted(mine.read_to.values()) == [datetime(2026, 12, one, 12, tzinfo=timezone.utc) for one in (1, 3)]
    assert mine.plugin_heard_at == datetime(2026, 12, 7, tzinfo=timezone.utc) and theirs.plugin_heard_at is None
    assert set(before.seen.values()) == {my_samples.Seen()} and before.plugin_heard_at is None
    assert (before.plugin_sends, mine.plugin_sends, theirs.plugin_sends) == (False, True, False)


def test_too_many_lines_are_refused_and_not_cut(site, monkeypatch):
    send(site, j.STORY)
    monkeypatch.setattr(my_samples, "EVENTS_MAX", 5)
    with pytest.raises(my_samples.TooManyLines):
        holdings(site)


def test_only_a_finished_sample_of_the_member_counts_on_the_target_list(site):
    send(site, {j.FIRST: [
        j.sampled("Stratum Tectonicas", j.YU_P_D4, DAY(1), "Log"), j.sampled("Stratum Tectonicas", j.YU_P_D4, DAY(2)),
        j.sampled("Frutexa Acus", j.WU_F_A2, DAY(3), "Sample")]})

    async def work(pool):
        async with pool.acquire() as one:
            systems = [int(j.YU_P_D4[0]), int(j.WU_F_A2[0])]
            return [await my_samples.sampled_in(one, upload.MINE, systems),
                    await my_samples.sampled_in(one, upload.MINE, systems[1:]),
                    await my_samples.sampled_in(one, upload.THEIRS, systems)]
    assert on_a_pool(site, work) == [
        {(int(j.YU_P_D4[0]), j.YU_P_D4[1]): {"stratum_07": datetime(2026, 12, 2, 12, tzinfo=timezone.utc)}}, {}, {}]


def test_a_sample_that_went_with_a_death_does_not_count_on_the_target_list(site):
    # The other commander's is their own, and what was sold stays done.
    send(site, {j.FIRST: [
        j.sampled("Concha Labiata", j.WU_F_A2, DAY(1)), j.sampled("Stratum Tectonicas", j.YU_P_D4, DAY(2)),
        j.sale(["Stratum Tectonicas"], DAY(3)), j.changed(j.DIED, DAY(4)),
        j.sampled("Frutexa Acus", j.WU_F_A3, DAY(5))],
        j.SECOND: [j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1))]})

    async def work(pool):
        async with pool.acquire() as one:
            return await my_samples.sampled_in(one, upload.MINE, [int(j.YU_P_D4[0]), int(j.WU_F_A2[0])])

    def at(day: int) -> datetime:
        return datetime(2026, 12, day, 12, tzinfo=timezone.utc)
    here, there = int(j.WU_F_A2[0]), int(j.YU_P_D4[0])
    assert on_a_pool(site, work) == {
        (there, j.YU_P_D4[1]): {"stratum_07": at(2)}, (here, j.WU_F_A2[1]): {"shrubs_02": at(1)},
        (here, j.WU_F_A3[1]): {"shrubs_02": at(5)}}


@pytest.mark.parametrize("newest_first", [False, True])
def test_how_a_planet_stood_when_they_came_outlives_their_second_visit(site, newest_first):
    """Every scan of a commander's is kept, by its time (``OBSERVATION_HISTORY_EVENTS``), and the first by the
    game's clock is the one that counts, whichever journal is sent first. The second says "walked on"
    because of them."""
    place = j.YU_P_D4
    first = [j.scanned(place, DAY(1), WasFootfalled=False, WasMapped=False),
             j.sampled("Frutexa Acus", place, "2026-12-01T12:20:00Z", "Log")]
    again = [j.scanned(place, DAY(9), WasFootfalled=True, WasMapped=True)]
    for lines in (again, first) if newest_first else (first, again):
        send(site, {j.FIRST: lines})
    assert sum(kind == "Scan" for kind, *_ in rows_of(site)) == 2

    async def work(pool):
        async with pool.acquire() as one:
            return [await own_visits.read(one, account, [int(place[0])]) for account in (upload.MINE, upload.THEIRS)]
    mine, theirs = on_a_pool(site, work)
    came = datetime(2026, 12, 1, 12, tzinfo=timezone.utc)
    assert theirs == {} and mine == {(int(place[0]), place[1]): own_visits.Own(
        was_walked=False, was_walked_at=came, was_mapped=False, first_at=came,
        been_down_at=came.replace(minute=20), species=frozenset({"shrubs_02"}), can_be_landed_on=True)}


# -- lost with a death, and sampled again ----------------------------------------------


def two_in_a_minute(day: int) -> list[dict]:
    """All three stages of two species on one planet, within one minute of that day."""
    return [j.sampled(species, j.YU_P_D4, f"2026-12-{day:02}T12:00:{start + step * 9:02}Z", stage, logged=False)
            for start, species in ((0, "Stratum Tectonicas"), (28, "Frutexa Acus"))
            for step, stage in enumerate(("Log", "Sample", "Analyse"))]


LOST_AND_AGAIN = [*two_in_a_minute(5), j.changed(j.DIED, DAY(6)), j.changed(j.RECOVER, "2026-12-06T12:01:00Z"),
                  *two_in_a_minute(7)]
AGAIN_AND_SOLD = [*LOST_AND_AGAIN, j.sale(["Stratum Tectonicas"], DAY(8))]


def of_the_first(story_or_site) -> dict:
    """What the first commander has on board: in the site, or by their lines alone."""
    found = expected({j.FIRST: story_or_site, j.SECOND: []}) if isinstance(story_or_site, list) else holdings(story_or_site)
    return of(j.NAMES[j.FIRST], found)


def rows_of(connection) -> list[tuple]:
    """Every line kept, and what is kept of it: all that anything reads of one but its number."""
    return connection.execute(
        """SELECT event_type, event_timestamp, source_offset, encode(source_record_hash, 'hex'), event_payload::text,
                  (event_key - 'RecordHash' - 'ObservedAt')::text
             FROM v3_private.journal_event ORDER BY source_offset, event_type""").fetchall()


def sampled_here(connection) -> dict:
    async def work(pool):
        async with pool.acquire() as one:
            return await my_samples.sampled_in(one, upload.MINE, [int(j.YU_P_D4[0])])
    return on_a_pool(connection, work)


# What a sale leaves out is told apart: it may be sold or lost on another PC.
@pytest.mark.parametrize("lines, on_board, apart", [(LOST_AND_AGAIN, 2, 0), (AGAIN_AND_SOLD, 0, 1)])
def test_a_species_lost_with_a_death_and_sampled_again_is_on_board_again(site, lines, on_board, apart):
    send(site, {j.FIRST: lines})
    found = of_the_first(site)
    assert found == of_the_first(lines) and found["samples_total"] == on_board
    assert [(one["why"], one["samples_total"]) for one in found["older"]] == [("not_in_sale", apart)] * apart
    # "You sampled it here on ...": the day of the one that was not lost.
    (done,) = sampled_here(site).values()
    assert {at.day for at in done.values()} == {7} and len(done) == 2
    # The same file once more changes nothing.
    settled = upload.everything(site)
    send(site, {j.FIRST: lines})
    assert upload.everything(site) == settled and of_the_first(site) == found


# What a sale leaves out is told apart: it may be sold or lost on another PC.
@pytest.mark.parametrize("lines, on_board, apart", [(LOST_AND_AGAIN, 2, 0), (AGAIN_AND_SOLD, 0, 1)])
def test_lines_kept_before_and_sent_again_count_once_and_those_left_out_then_come_in(site, monkeypatch, lines, on_board, apart):
    """Until December 2026 the second sampling was left out. The journal is sent again: what was
    kept stays the very row it was, and what was left out is added beside it."""
    with monkeypatch.context() as until_december:
        until_december.setattr(store, "OBSERVATION_HISTORY_EVENTS", store.OBSERVATION_HISTORY_EVENTS - {"ScanOrganic"})
        send(site, {j.FIRST: lines})
    kept = rows_of(site)
    assert sum(kind == "ScanOrganic" for kind, *_ in kept) == 6 and len(kept) == len(lines) + 1 - 6
    assert of_the_first(site)["samples_total"] == 0
    written = site.execute("SELECT xmin::text, event_key::text FROM v3_private.journal_event ORDER BY 1, 2").fetchall()

    send(site, {j.FIRST: lines})
    found, mixed = of_the_first(site), rows_of(site)
    assert found == of_the_first(lines) and found["samples_total"] == on_board
    assert [(one["why"], one["samples_total"]) for one in found["older"]] == [("not_in_sale", apart)] * apart
    assert set(kept) < set(mixed) and len(mixed) == len(set(mixed)) == len(lines) + 1
    assert set(written) < set(site.execute("SELECT xmin::text, event_key::text FROM v3_private.journal_event").fetchall())
    done, settled = sampled_here(site), upload.everything(site)
    send(site, {j.FIRST: lines})
    assert upload.everything(site) == settled

    # And it is what a site has that never kept them the old way.
    site.execute("TRUNCATE v3_private.private_import, v3_private.journal_event, v3_private.journal_import_file CASCADE")
    send(site, {j.FIRST: lines})
    assert rows_of(site) == mixed and of_the_first(site) == found and sampled_here(site) == done


def test_a_planet_mapped_again_after_the_ship_was_lost_is_worth_a_mapped_one_again(site, monkeypatch):
    whole = [j.scanned(j.YU_P_D4, DAY(1), WasMapped=False), j.mapped(j.YU_P_D4, DAY(2)),
             j.changed(j.DIED, DAY(3)), j.changed(j.REBUY, "2026-12-03T12:01:00Z"),
             j.scanned(j.YU_P_D4, DAY(4), WasMapped=False), j.mapped(j.YU_P_D4, DAY(5))]
    with monkeypatch.context() as until_december:
        until_december.setattr(
            store, "OBSERVATION_HISTORY_EVENTS", store.OBSERVATION_HISTORY_EVENTS - {"SAAScanComplete", "Location"})
        send(site, {j.FIRST: whole})
    before = of_the_first(site)["scans"]
    send(site, {j.FIRST: whole})
    after = of_the_first(site)
    assert after == of_the_first(whole) and len(rows_of(site)) == len(whole) + 1
    assert (before["bodies"], before["mapped"], after["scans"]["bodies"], after["scans"]["mapped"]) == (1, 0, 1, 1)
    assert after["scans"]["worth_cr"] > before["worth_cr"] > 0
    settled = upload.everything(site)
    send(site, {j.FIRST: whole})
    assert upload.everything(site) == settled


def test_a_commander_who_wakes_up_where_they_once_began_is_last_seen_there(site, monkeypatch):
    lines = [located(f.ETA, DAY(1), StationName="Test Port", StationType="Orbis"), f.jump(f.ETA, f.YU_P, DAY(2)),
             j.changed(j.DIED, DAY(3)), located(f.ETA, "2026-12-03T12:01:00Z", StationName="Test Port", StationType="Orbis")]

    def last_seen() -> tuple:
        async def work(pool):
            async with pool.acquire() as one:
                return tuple(await one.fetchrow(targets.JOURNAL_SQL, upload.MINE, list(targets._TRAVELLED)))
        return on_a_pool(site, work)
    with monkeypatch.context() as until_december:
        until_december.setattr(
            store, "OBSERVATION_HISTORY_EVENTS", store.OBSERVATION_HISTORY_EVENTS - {"SAAScanComplete", "Location"})
        send(site, {j.FIRST: lines})
    assert last_seen()[0] == str(lines[1]["SystemAddress"])
    for _ in range(2):
        send(site, {j.FIRST: lines})
        assert last_seen() == (str(lines[0]["SystemAddress"]), j.written_at(lines[3])) and len(rows_of(site)) == 5


# -- nothing on board any more --------------------------------------------------------

SAY = "/api/v1/exobiology/nothing-on-board"


@pytest.fixture
def saying(site, monkeypatch):
    """Says it, or takes it back, at the page's own address, as the member or as the other one."""
    monkeypatch.setattr(targets_route, "get_request_user", upload.journal_route.get_request_user)
    site.execute("DELETE FROM v3_private.member_mark")
    limiter.reset()

    def say(fid: str = upload.MY_FID, nothing: bool = True, headers: dict | None = None, **more) -> httpx.Response:
        async def work(pool):
            app = FastAPI()
            app.state.limiter = limiter
            app.include_router(route.router)
            app.dependency_overrides[get_pool] = lambda: pool
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://exo.test") as client:
                return await client.post(SAY, json={"journal_fid": fid, "nothing": nothing, **more},
                                         headers=upload.me() if headers is None else headers)
        return on_a_pool(site, work)
    yield say
    site.execute("DELETE FROM v3_private.member_mark")


def moments(connection, account: uuid.UUID = upload.MINE) -> list[datetime]:
    return [at for (at,) in connection.execute(
        "SELECT changed_at FROM v3_private.member_mark WHERE owner_account_id = %s AND kind = 'on_board' ORDER BY changed_at",
        (account,)).fetchall()]


def move_what_was_said(connection, to: str) -> None:
    """The last time it was said, as if it had been then."""
    connection.execute(
        "UPDATE v3_private.member_mark SET changed_at = %s, thing = split_part(thing, '.', 1) || '.1' "
        "WHERE changed_at = (SELECT max(changed_at) FROM v3_private.member_mark)", (to,))


def test_a_member_says_that_nothing_is_on_board_and_takes_it_back(site, saying):
    story = {**j.STORY, j.FIRST: [*BEFORE[:3], *AFTER]}
    send(site, story)
    before = holdings(site)
    assert of("Test Pilot", before)["older"] != []
    first = datetime.now(timezone.utc)
    answer = saying()
    assert answer.status_code == 200 and answer.headers["cache-control"] == "private, no-store"
    (said,) = moments(site)
    assert first <= said <= datetime.now(timezone.utc)
    found = answer.json()["holdings"]
    # Those of Python and of PostgreSQL say the same, and only that commander's is off.
    assert found == holdings(site) == expected(story, said={j.FIRST: (said,)})
    mine = of("Test Pilot", found)
    assert (mine["total_cr"], mine["older"], mine["scans"]["bodies"]) == (0, [], 0) and mine["said_empty_at"]
    assert of("Second Pilot", found) == of("Second Pilot", before) and of("Second Pilot", before)["total_cr"] > 0
    assert saying(nothing=False).json()["holdings"] == before == holdings(site)
    # Once more takes nothing else back.
    assert saying(nothing=False).status_code == 200 and moments(site) == []


def test_a_line_that_comes_in_after_it_was_said_and_is_from_before_it_is_off(site, saying):
    send(site, {j.FIRST: [j.sampled("Concha Labiata", j.WU_F_A2, DAY(1)), j.scanned(j.WU_F_A2, DAY(1))]})
    saying()
    move_what_was_said(site, "2026-12-05T12:05:00Z")
    late = {j.FIRST: [
        # Five minutes before it, the sale of another evening, and after it: sent all together, later.
        j.sampled("Stratum Tectonicas", j.YU_P_D4, DAY(5)), j.scanned(j.YU_P_D4, DAY(5)),
        j.sale(["Frutexa Acus"], DAY(4)),
        j.sampled("Tubus Compagibus", j.YR_U_3, DAY(6)), j.scanned(j.YR_U_3, DAY(6)), j.scanned(j.WU_F_A2, DAY(6))]}
    send(site, late)
    mine = of("Test Pilot", holdings(site))
    assert [one["name"] for one in mine["samples"]] == ["Tubus Compagibus"] and mine["scans"]["bodies"] == 1
    assert mine["said_empty_at"] == "2026-12-05T12:05:00Z" and [one["month"] for one in mine["income"]] == ["2026-12"]


def test_what_was_on_board_then_is_not_lost_again(site, saying):
    """Not on the target list, which says once more to sample it, and not in the flight log."""
    lines = [j.scanned(j.WU_F_A2, DAY(1)), j.sampled("Concha Labiata", j.WU_F_A2, DAY(1)), j.changed(j.DIED, DAY(5)),
             j.changed(j.REBUY, DAY(6))]
    send(site, {j.FIRST: lines})
    died = datetime(2026, 12, 5, 12, tzinfo=timezone.utc)

    async def work(pool):
        async with pool.acquire() as one:
            (mine,) = [row["commander_id"] for row in await verified_commanders(one, upload.MINE)
                       if row["journal_fid"] == upload.MY_FID]
            return ((await my_samples.lost_in(one, upload.MINE, mine, [died]))[died],
                    await my_samples.sampled_in(one, upload.MINE, [int(j.WU_F_A2[0])]))
    lost, sampled = on_a_pool(site, work)
    assert (lost.samples, lost.bodies) == (1, 1) and sampled == {}
    saying()
    move_what_was_said(site, "2026-12-03T12:00:00Z")
    lost, sampled = on_a_pool(site, work)
    assert (lost.samples, lost.bodies, lost.worth_cr) == (0, 0, 0)
    assert lost == f.losses(lines, [died], said=(datetime(2026, 12, 3, 12, tzinfo=timezone.utc),))[died]
    assert sampled == {(int(j.WU_F_A2[0]), j.WU_F_A2[1]): {"conchas_03": datetime(2026, 12, 1, 12, tzinfo=timezone.utc)}}


def test_nobody_says_it_of_another_members_commander(site, saying):
    send(site, j.STORY)
    before = holdings(site)
    # The other member says it of their own: nothing of this one's changes.
    theirs = saying(upload.THEIR_FID, headers=upload.them())
    assert theirs.status_code == 200 and holdings(site) == before
    assert [one["journal_fid"] for one in theirs.json()["holdings"]] == [upload.THEIR_FID]
    # Nor can they say it of this one's, or take back what this one said.
    saying()
    after, kept = holdings(site), (moments(site), moments(site, upload.THEIRS))
    assert after != before and [len(one) for one in kept] == [1, 1]
    for nothing in (True, False):
        for fid in (upload.MY_FID, SECOND_FID, "F999"):
            assert saying(fid, nothing, headers=upload.them()).status_code == 404
    assert saying(upload.THEIR_FID, nothing=False).status_code == 404
    assert (moments(site), moments(site, upload.THEIRS)) == kept and holdings(site) == after
    # Even with a row that names this member's commander on the other's account.
    site.execute("INSERT INTO v3_private.member_mark SELECT %s, kind, split_part(thing, '.', 1) || '.9', mark, now() "
                 "FROM v3_private.member_mark WHERE owner_account_id = %s", (upload.THEIRS, upload.MINE))
    assert saying(nothing=False).status_code == 200
    assert len(moments(site, upload.THEIRS)) == 2 and holdings(site) == before


def test_signed_out_or_from_another_site_nothing_is_said(site, saying):
    assert saying(headers={"Origin": upload.THE_SITE}).status_code == 401
    for origin in ({}, {"Origin": "https://somewhere-else.example"}):
        assert saying(headers={"X-Test-Account": "mine", **origin}).status_code == 403
    assert saying("Test Pilot").status_code == 422 and saying(account="mine").status_code == 422
    assert moments(site) == []


def test_no_yearly_clearing_takes_it_and_each_time_it_was_said_is_kept(site, saying):
    saying()
    move_what_was_said(site, "2024-11-01T12:00:00Z")
    saying(SECOND_FID)
    saying()

    async def another_mark(pool):
        async with pool.acquire() as one, one.transaction():
            await member_marks.change(one, upload.MINE, [member_marks.Change("planet", "7", "done"),
                                                         member_marks.Change("build", "8", "on", 500 * 24 * 60)])
    on_a_pool(site, another_mark)
    assert len(moments(site)) == 3
    assert site.execute("SELECT kind FROM v3_private.member_mark WHERE kind <> 'on_board'").fetchall() == [("planet",)]
    # Taken back, the one said before it holds again, and the other commander's is left.
    assert of("Test Pilot", saying(nothing=False).json()["holdings"])["said_empty_at"] == "2024-11-01T12:00:00Z"
    assert len(moments(site)) == 2


def test_before_the_migration_the_page_is_read_and_it_cannot_be_said(site, saying):
    send(site, j.STORY)
    before = holdings(site)
    site.execute("ALTER TABLE v3_private.member_mark RENAME TO member_mark_away")
    try:
        assert holdings(site) == before and saying().status_code == 503
    finally:
        site.execute("ALTER TABLE v3_private.member_mark_away RENAME TO member_mark")


# -- how it is read -------------------------------------------------------------------

MEMBERS, LINES_EACH = 40, 600
# More than twenty members would have after years: the table as a whole must
# never be what is read.
TABLE_ROWS = 20_000_000


@pytest.fixture
def many_members(database):  # noqa: F811
    """Made-up lines of many members, with the statistics PostgreSQL would
    have for a big table. Each line is about another system, so the forty the
    test asks about are a small part of what a member has. Taken away again
    afterwards."""
    connection = database
    with connection.transaction(force_rollback=True):
        connection.execute("SET LOCAL session_replication_role = replica")
        connection.execute(
            """INSERT INTO v3_private.journal_event
                   (journal_event_id, owner_account_id, owner_commander_id, private_import_id, journal_file_id,
                    source_run_id, event_type, event_key, event_payload, event_timestamp, source_record_hash)
               SELECT gen_random_uuid(), ('00000000-0000-0000-0000-' || lpad(m::text, 12, '0'))::uuid,
                      ('00000000-0000-0000-0001-' || lpad(m::text, 12, '0'))::uuid, gen_random_uuid(),
                      gen_random_uuid(), gen_random_uuid(),
                      (ARRAY['Scan', 'Scan', 'Scan', 'FSDJump', 'ScanOrganic', 'SAAScanComplete', 'SellOrganicData',
                             'Touchdown'])[1 + mod(n, 8)],
                      jsonb_build_object('SystemAddress', n::text, 'BodyID', mod(n, 8)::text, 'n', n),
                      '{}'::jsonb, timestamptz '2026-01-01' + n * interval '1 minute',
                      decode(repeat('00', 32), 'hex')
                 FROM generate_series(1, %s) m CROSS JOIN generate_series(1, %s) n""", (MEMBERS, LINES_EACH))
        connection.execute("ANALYZE v3_private.journal_event")
        for name, tuples, pages in connection.execute(
                """SELECT c.relname, c.reltuples, pg_relation_size(c.oid) / current_setting('block_size')::int
                     FROM pg_class c
                    WHERE c.oid = 'v3_private.journal_event'::regclass
                       OR c.oid IN (SELECT indexrelid FROM pg_index
                                     WHERE indrelid = 'v3_private.journal_event'::regclass)""").fetchall():
            grown = TABLE_ROWS / (MEMBERS * LINES_EACH)
            connection.execute(
                "SELECT pg_restore_relation_stats('schemaname', 'v3_private', 'relname', %s::text, "
                "'relpages', %s::integer, 'reltuples', %s::real)", (name, int(pages), float(tuples * grown)))
        yield connection


@pytest.mark.parametrize("mode", ["force_generic_plan", "force_custom_plan"])
def test_only_the_members_own_rows_are_looked_into(many_members, mode):
    account, commanders = uuid.UUID(int=7), [uuid.UUID("00000000-0000-0000-0001-000000000007")]
    since = [my_samples.BEFORE_ANY_JOURNAL]
    systems = [str(number) for number in range(1, 41)]
    # Each statement, and the part of a line's key it goes by as well.
    statements = [
        (my_samples.EVENTS_SQL, [account, commanders, list(my_samples._EVENTS), my_samples.EVENTS_MAX + 1], ""),
        (my_samples.READ_TO_SQL, [account, commanders], ""),
        (my_samples.SCANS_SQL, [account, commanders, commanders, since, commanders, ["Sol"], since,
                                my_samples.BODIES_MAX + 1, since], ""),
        (my_samples.SCANS_BEFORE_SQL, [account, commanders, commanders, since, commanders, ["Sol"], since,
                                       my_samples.BODIES_MAX + 1, since, datetime(2026, 1, 1, 5, tzinfo=timezone.utc)], ""),
        (flown_past.LIFE_SQL, [account, flown_past.LINES_MAX + 1], ""),
        (flown_past.READ_TO_SQL, [account], ""),
        (holes.PLACES_SQL, [account, commanders[0], since[0], 0, holes.END_OF_TIME, 2000], ""),
        (holes.NEXT_JUMP_SQL, [account, commanders[0], since[0]], ""),
        (holes.AROUND_SQL, [account, commanders[0], since[0], holes.END_OF_TIME, holes.LINES_MAX], ""),
        # By the system, or by the system and the body: there is an index for each.
        (my_samples.NAMES_SQL, [account, systems, ["1"] * len(systems)], "SystemAddress"),
        (my_samples.SAMPLED_SQL, [account, systems], "SystemAddress"),
        (codex.FINDS_SQL, [account, commanders, codex.LINES_MAX + 1], ""),
        (codex.SCANNED_SQL, [account, commanders, ["M", "K"], ["High metal content body"], codex.SCANNED_MAX + 1], ""),
        (targets.STAR_POS_SQL, [account, systems], "SystemAddress"),
        (before_them.WALKED_SQL, [account, systems, ["1"] * len(systems)], "SystemAddress"),
        (own_visits.OWN_SQL, [account, list(own_visits._EVENTS), systems], "SystemAddress"),
    ]
    indexes = leading_columns(many_members, "v3_private.journal_event")
    for statement, values, by in statements:
        nodes = list(plan_nodes(plan(many_members, statement, values, mode)))
        assert not [one for one in nodes if one["Node Type"] in ("Seq Scan", "Parallel Seq Scan")
                    and one["Relation Name"] == "journal_event"], statement
        used = [one for one in nodes if one.get("Index Name") in indexes]
        assert used and {indexes[one["Index Name"]] for one in used} == {"owner_account_id"}, statement
        assert all("owner_account_id" in one["Index Cond"] for one in used), statement
        assert any(by in one["Index Cond"] for one in used), statement


def test_a_statement_that_takes_too_long_is_ended(site, monkeypatch):
    monkeypatch.setattr(my_samples, "STATEMENT_TIMEOUT_MS", 200)
    monkeypatch.setattr(my_samples, "READ_TO_SQL", "SELECT pg_sleep(20), $1::uuid, $2::uuid[]")
    with pytest.raises(asyncpg.exceptions.QueryCanceledError):
        holdings(site)
