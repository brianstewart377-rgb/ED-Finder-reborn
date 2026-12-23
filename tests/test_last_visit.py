"""Since a member was last here: routers/last_visit.py and
edfinder_api/last_visit.py.

What must hold: only the signed-in member's own visits are kept and told of,
from the site's own pages; coming back within six hours is the same visit; after
that the member is told, once, what happened since the visit before, and the
same as often as they ask during this one; put away, it is gone; and nothing is
told of another member's systems, bookmarks or builds that are not shared.

The systems and factions are Spansh's real records (tests/fixtures/factions).
The members are made up, and so is which system is whose. Time goes by in these
tests as every time that is kept of a member moves back.

The database tests go through the address itself against real PostgreSQL 18 with
every migration applied, and need RATINGS_V4_VALIDATION_DATABASE_URL. CI sets
EDF_DB_TESTS_REQUIRED=1 so they cannot be skipped there.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import json
import os
import uuid

from fastapi import FastAPI
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://last-visit-test.invalid")

from edfinder_api import factions, last_visit, member_marks  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.routers import last_visit as route, member_marks as marks_route  # noqa: E402
from tests.helpers.finder_seed import _prepared, plan_nodes  # noqa: E402
from tests.test_factions import (  # noqa: E402, F401
    ACCOUNTS, MINE, NOBODY_THERE, RECORDS, SOL, THEIRS, NoDatabase, bookmarked, factions_database, follows, read,
    the_refresh)
from tests.test_feed_news import SHIP, forget, seen  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402

THE_SITE = settings.cors_origins.split(",")[0].strip().rstrip("/")
HOUR = timedelta(hours=1)
NOW = datetime(2026, 12, 23, 20, 0, tzinfo=timezone.utc)
HR_5295, PI_PAVONIS, PEGASI = (
    RECORDS[name]["id64"] for name in ("HR 5295", "Pi Pavonis", "Pegasi Sector MN-T c3-0"))
MARKET = 3999000001
QUIET = {"since": None, "until": None, "box": None, "lived_in": [], "fights": [], "claimed": [], "shared": []}


# -- without a database ---------------------------------------------------------------


def who_is_asking_from_a_header(monkeypatch) -> None:
    async def who(request):
        account = ACCOUNTS.get(request.headers.get("X-Test-Account", ""))
        return account and AuthenticatedUser(
            account_id=account, commander_name=None, is_owner=False,
            recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    for one in (route, marks_route):
        monkeypatch.setattr(one, "get_request_user", who)


def an_app(pool) -> FastAPI:
    app = FastAPI()
    app.state.limiter = limiter
    app.include_router(route.router)
    app.include_router(marks_route.router)
    app.dependency_overrides[get_pool] = lambda: pool
    return app


@pytest.mark.parametrize("who, origin, status", [
    ("nobody", THE_SITE, 401), ("mine", None, 403), ("mine", "https://somewhere-else.example", 403)])
def test_only_a_signed_in_member_on_the_sites_own_page_is_here(monkeypatch, who, origin, status):
    who_is_asking_from_a_header(monkeypatch)
    limiter.reset()

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=an_app(NoDatabase())),
                                     base_url="http://visit.test") as client:
            return await client.post("/api/v1/last-visit", headers={
                "X-Test-Account": who, **({"Origin": origin} if origin else {})})
    assert asyncio.run(run()).status_code == status


def kept(**hours_ago: float) -> last_visit.Kept:
    return {name: (last_visit.HERE, NOW - hours * HOUR) for name, hours in hours_ago.items()}


def test_a_visit_goes_on_until_six_hours_have_gone_by():
    assert last_visit.visit_of({}, NOW) == last_visit.Visit(NOW, None, False)
    first = last_visit.visit_of(kept(last=5.9, start=9), NOW)
    assert first == last_visit.Visit(NOW - 9 * HOUR, None, False)
    # Told from the beginning of the visit before, not from its end: what
    # happened while they were here may not have been seen.
    back = last_visit.visit_of(kept(last=6, start=9, before=40), NOW)
    assert back == last_visit.Visit(NOW, NOW - 9 * HOUR, True)
    later = last_visit.visit_of(kept(last=1, start=3, before=12), NOW)
    assert later == last_visit.Visit(NOW - 3 * HOUR, NOW - 12 * HOUR, False)
    assert back.box == "home.%d" % NOW.timestamp()


def test_a_system_is_newly_lived_in_when_it_was_empty_or_not_yet_claimed_last_time():
    claims = [{"system_id64": system, "claimed_at": NOW - days * 24 * HOUR}
              for system, days in ((1, 30), (2, 30), (3, 1), (4, 30))]
    before = NOW - 48 * HOUR
    empty = {f"{last_visit.EMPTY}{system}": (last_visit.NOBODY, before) for system in (1, 4)}
    # 2 has been lived in for longer, as far as the site knows; in 4 nobody lives yet.
    assert last_visit.newly_lived_in(claims, {1, 2, 3}, empty, before) == [1, 3]


def test_the_most_pressing_fight_of_a_system_is_said_and_each_only_once():
    rows = [{"system_id64": 1, "active_states": [{"state": "Boom"}, {"state": "Election"}]},
            {"system_id64": 1, "active_states": [{"state": "War"}]},
            {"system_id64": 2, "active_states": [{"state": "Civil War"}]},
            {"system_id64": 3, "active_states": [{"state": "Bust"}]}]
    fights = last_visit.fights_of(rows)
    assert fights == {1: "war", 2: "civil_war"}
    said = {"fight.1": ("war", NOW - timedelta(days=13)), "fight.2": ("civil_war", NOW - timedelta(days=15))}
    # A week after the last one can have ended, it is another.
    assert last_visit.new_fights(fights, said, NOW) == {2: "civil_war"}


def test_no_page_can_ask_for_or_change_when_a_member_was_here():
    assert member_marks.VISIT not in member_marks.MARKS
    for kind in ("visit", "news"):
        with pytest.raises(ValueError):
            marks_route.MemberMarkChange(kind=kind, thing="last", mark="seen")  # ty: ignore[invalid-argument-type]
    assert marks_route.MemberMarkChange(kind="news", thing="home.1766520000", mark="seen").mark == "seen"
    # A trip that is not to end yet, by its number in the flight log.
    assert marks_route.MemberMarkChange(kind="news", thing=f"trip.{uuid.UUID(int=7)}", mark="seen").mark == "seen"


# -- with one -------------------------------------------------------------------------

pg = pytest.mark.db


@pytest.fixture
def database(factions_database, monkeypatch):  # noqa: F811
    for table in (factions.CLAIMS, factions.PLANS, factions.NOTES, factions.MARKS, "v3_private.haul_build_share",
                  "v3_state.system_state"):
        factions_database.execute(f"DELETE FROM {table}")
    limiter.reset()
    who_is_asking_from_a_header(monkeypatch)
    yield factions_database
    forget(factions_database)


def claimed(connection, system: int, days_ago: float = 10, account: uuid.UUID = MINE) -> None:
    connection.execute(
        f"INSERT INTO {factions.CLAIMS} (owner_account_id, system_id64, system_name, claimed_at) "
        "VALUES (%s, %s, 'as the game wrote it', now() - %s * interval '1 day')", (account, system, days_ago))


def shares(connection, market: int, account: uuid.UUID = THEIRS) -> None:
    connection.execute(
        "INSERT INTO v3_private.haul_build_share (owner_account_id, market_id) VALUES (%s, %s)", (account, market))


def hours_go_by(connection, hours: float) -> None:
    """All that is kept of the members happened so much longer ago."""
    for table, column in ((factions.MARKS, "changed_at"), (factions.NOTES, "changed_at"),
                          (factions.CLAIMS, "claimed_at"), ("v3_private.haul_build_share", "shared_at")):
        connection.execute(f"UPDATE {table} SET {column} = {column} - %s * interval '1 hour'", (hours,))
    # The table takes no change, on purpose; time goes by all the same.
    with connection.transaction():
        connection.execute("ALTER TABLE v3_observe.station_sighting DISABLE TRIGGER USER")
        connection.execute("UPDATE v3_observe.station_sighting SET source_record_ts = source_record_ts - %s * interval '1 hour'",
                           (hours,))
        connection.execute("ALTER TABLE v3_observe.station_sighting ENABLE TRIGGER USER")


def comes(connection, who: str = "mine", *, away: dict | None = None) -> dict:
    """The member opens the front page; ``away``: they press Got it on this box."""
    async def run():
        pool = await the_apis_own_pool(connection)
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=an_app(pool)),
                                         base_url="http://visit.test") as client:
                headers = {"X-Test-Account": who, "Origin": THE_SITE}
                if away:
                    marked = await client.post("/api/v1/marks?kinds=news", headers=headers, json={
                        "changes": [{"kind": "news", "thing": away["box"], "mark": "seen"}]})
                    assert marked.status_code == 200, marked.text
                answer = await client.post("/api/v1/last-visit", headers=headers)
                assert answer.status_code == 200, answer.text
                return answer.json()
        finally:
            await pool.close()
    return asyncio.run(run())


def systems(found: list[dict]) -> list[int]:
    return [int(one["system_id64"]) for one in found]


@pg
def test_what_happened_while_they_were_away_is_said_as_long_as_they_are_here_and_never_again(database):
    claimed(database, HR_5295)
    bookmarked(database, NOBODY_THERE)
    assert comes(database) == QUIET
    hours_go_by(database, 7)
    # Nobody lived there, and now they do, and there is a war on.
    the_refresh(database, read("HR 5295", 0.1))
    seen(database, 4400000001, NOBODY_THERE, SHIP, "SurfaceStation", datetime.now(timezone.utc) - 3 * HOUR)
    shares(database, MARKET)
    told = comes(database)
    assert systems(told["lived_in"]) == [HR_5295] and systems(told["claimed"]) == [NOBODY_THERE]
    assert [(systems([one])[0], one["kind"]) for one in told["fights"]] == [(HR_5295, "war")]
    assert told["shared"] == [MARKET]
    assert datetime.fromisoformat(told["until"]) - datetime.fromisoformat(told["since"]) >= 7 * HOUR
    # The same for as long as this visit goes on, on any device.
    hours_go_by(database, 5)
    again = comes(database)
    assert {**again, "since": 0, "until": 0, "box": 0} == {**told, "since": 0, "until": 0, "box": 0}
    # Put away it is gone, and none of it comes back on the next visit.
    assert comes(database, away=again) == QUIET
    hours_go_by(database, 7)
    later = comes(database)
    assert later["box"] and not any(later[one] for one in ("lived_in", "fights", "claimed", "shared"))


@pg
def test_what_was_not_put_away_goes_with_the_next_visit(database):
    claimed(database, HR_5295)
    comes(database)
    hours_go_by(database, 7)
    the_refresh(database, read("HR 5295", 0.1))
    assert systems(comes(database)["lived_in"]) == [HR_5295]
    hours_go_by(database, 7)
    assert comes(database)["lived_in"] == comes(database)["fights"] == []


@pg
def test_what_came_during_a_visit_is_told_on_the_next(database):
    claimed(database, HR_5295)
    comes(database)
    hours_go_by(database, 2)
    the_refresh(database, read("HR 5295", 0.1))
    shares(database, MARKET)
    assert comes(database) == QUIET
    hours_go_by(database, 7)
    told = comes(database)
    assert systems(told["lived_in"]) == [HR_5295] and told["shared"] == [MARKET]


@pg
def test_the_fights_are_of_their_systems_and_of_the_faction_they_follow_while_the_reading_is_fresh(database):
    the_refresh(database, read("HR 5295", 8), read("Pi Pavonis", 1), read("Pegasi Sector MN-T c3-0", 1))
    claimed(database, HR_5295)
    # In control of nothing here, and in no fight; and one that is at war elsewhere.
    follows(database, "Extreme Order of Light", "League of Pi Pavonis Party")
    comes(database)
    hours_go_by(database, 7)
    told = comes(database)
    # Pegasi's war is another faction's, and HR 5295 was read too long ago to say.
    assert [(systems([one])[0], one["kind"]) for one in told["fights"]] == [(PI_PAVONIS, "civil_war")]
    # Nobody has come to live in a system that was lived in at their first visit.
    assert told["lived_in"] == []


@pg
def test_a_saved_system_is_said_to_be_claimed_only_when_that_is_news(database):
    now = datetime.now(timezone.utc)
    for system in (NOBODY_THERE, SOL, PEGASI, HR_5295):
        bookmarked(database, system)
    claimed(database, PEGASI, 0.5)
    comes(database)
    hours_go_by(database, 9)
    # Claimed while they were away; claimed before; by themselves; and one with a port and no ship.
    seen(database, 4400000001, NOBODY_THERE, SHIP, "SurfaceStation", now - 2 * HOUR)
    seen(database, 4400000001, NOBODY_THERE, "Test Port", "Outpost", now - HOUR)
    seen(database, 4400000002, SOL, SHIP, "SurfaceStation", now - 30 * HOUR)
    seen(database, 4400000002, SOL, SHIP + " two", "SurfaceStation", now - 2 * HOUR)
    seen(database, 4400000003, PEGASI, SHIP, "SurfaceStation", now - 2 * HOUR)
    seen(database, 4400000004, HR_5295, "Test Port", "Outpost", now - 2 * HOUR)
    assert systems(comes(database)["claimed"]) == [NOBODY_THERE]


@pg
def test_nothing_is_told_of_another_members(database):
    claimed(database, HR_5295)
    bookmarked(database, NOBODY_THERE)
    for who in ("mine", "theirs"):
        comes(database, who)
    hours_go_by(database, 7)
    the_refresh(database, read("HR 5295", 0.1))
    seen(database, 4400000001, NOBODY_THERE, SHIP, "SurfaceStation", datetime.now(timezone.utc) - HOUR)
    # The one who shares it is not told that they have.
    shares(database, MARKET)
    theirs = comes(database, "theirs")
    assert not any(theirs[one] for one in ("lived_in", "fights", "claimed", "shared"))
    assert comes(database)["shared"] == [MARKET]


@pg
def test_a_name_is_the_galaxys_and_the_visits_stay_when_old_marks_go(database):
    bookmarked(database, SOL)
    comes(database)
    hours_go_by(database, 24 * 400)
    seen(database, 4400000001, SOL, SHIP, "SurfaceStation", datetime.now(timezone.utc) - HOUR)
    # Another mark is what clears the old ones away.
    told = comes(database, away={"box": "home.1"})
    assert told["claimed"] == [{"system_id64": str(SOL), "system_name": "Sol"}]


@pg
def test_without_the_table_there_is_nothing_to_tell(database, monkeypatch):
    monkeypatch.setattr(member_marks, "TABLE", "v3_private.not_there_yet")
    assert comes(database) == QUIET


@pg
def test_the_saved_systems_are_looked_up_one_by_one_by_the_index(database):
    # Made-up rows, only for their number: 500 saved systems beside a busy feed.
    with database.transaction(force_rollback=True):
        database.execute(
            f"INSERT INTO {factions.NOTES} (owner_account_id, system_id64, bookmarked, note, changed_at) "
            "SELECT %s, n, true, '', now() - interval '9 days' FROM generate_series(1, 500) AS n", (MINE,))
        database.execute(
            "INSERT INTO v3_observe.station_sighting (source, market_id, system_id64, station_name, station_type, "
            "economies, services, state_sha256, source_record_ts, observed_at) "
            "SELECT 'eddn', n, n % 20000 + 1, 'Plan Probe', 'Coriolis', '[]', '{}', sha256(n::text::bytea), "
            "now() - make_interval(mins => n), now() FROM generate_series(1, 40000) n")
        for table in ("v3_observe.station_sighting", factions.NOTES):
            database.execute(f"ANALYZE {table}")
        database.execute("SET LOCAL jit = off")
        now = datetime.now(timezone.utc)
        text = _prepared(database, last_visit.CLAIMED_SQL, [MINE, [1, 2], now - 8 * 24 * HOUR, now],
                         "EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON) ")[0][0]
        found = list(plan_nodes((json.loads(text) if isinstance(text, str) else text)[0]["Plan"]))
        assert any(one.get("Index Name") == "station_sighting_system_idx" for one in found), found
        assert not [one for one in found if one["Node Type"] == "Seq Scan"
                    and one["Relation Name"] == "station_sighting"], found
