"""News from the live feed before the nightly file has it (feed_news.py): a
system being claimed, and a member's build that is finished.

What must hold: a claim ship, a building site or a port seen in the last 30
days says a system is taken, whatever the nightly file says, and one that is
lived in stays that; a mission's or rescue ship and a megaship say nothing, nor
does an old row; a member's site is finished when somebody docked at its port
after the member last looked, by its market number or, in orbit, by its name;
and every question goes by an index and reads a few rows of each system,
however many a busy port has.

Real systems and a real member's site from the tests beside this one; the rows
of the feed are made up, as the listener writes them. The database tests need
RATINGS_V4_VALIDATION_DATABASE_URL (CI).
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import json
from typing import Optional

import pytest

from edfinder_api import can_claim, feed_news
from edfinder_api.can_claim import ClaimState
from edfinder_api.haul import builds
from tests.helpers.finder_seed import _prepared, plan_nodes
from tests.test_can_claim import ask, asked_for, IN_REACH, real_database, WREGOE  # noqa: F401
from tests.test_haul_page import (  # noqa: F401
    all_sites,
    database,
    depot_lists,
    docked_at,
    on_the_site,
    send,
    session,
    the_site,
)
from tests.test_plugin_events import events_database  # noqa: F401

NOW = datetime.now(timezone.utc).replace(microsecond=0)
HOUR = timedelta(hours=1)
SHIP = "$EXT_PANEL_ColonisationShip; Test Enterprise"


def seen(connection, market_id: int, system_id64: int, name: str, kind: Optional[str], when: datetime) -> None:
    """A row as the listener writes it."""
    connection.execute(
        "INSERT INTO v3_observe.station_sighting (source, market_id, system_id64, station_name, station_type, "
        "economies, services, state_sha256, source_record_ts, observed_at) "
        "VALUES ('eddn', %s, %s, %s, %s, '[]', '{}', sha256(%s::text::bytea), %s, %s)",
        (market_id, system_id64, name, kind, name, when, when))


def forget(connection) -> None:
    """The table takes no change and no removal, on purpose; a test's rows go all the same."""
    with connection.transaction():
        connection.execute("ALTER TABLE v3_observe.station_sighting DISABLE TRIGGER USER")
        connection.execute("DELETE FROM v3_observe.station_sighting")
        connection.execute("ALTER TABLE v3_observe.station_sighting ENABLE TRIGGER USER")


# -- without a database -------------------------------------------------------------------------


@dataclass(frozen=True)
class Site:
    market_id: int
    system_id64: int
    site_name: Optional[str]
    read_at: datetime = NOW - 10 * HOUR
    state: str = "building"


def port(market_id: int, name: str, hours_ago: int, system: int = 1) -> dict:
    return {"id64": system, "market_id": market_id, "station_name": name, "seen_at": NOW - hours_ago * HOUR}


def test_a_site_is_finished_by_its_number_or_by_its_name_when_only_one_port_has_it():
    ground, orbit, twice = Site(10, 1, "Test Port 1"), Site(20, 1, "Test Port 2"), Site(30, 1, "Test Port 3")
    ports = [port(10, "Another Name", 3), port(21, "test  PORT 2", 4), port(21, "Test Port 2", 5),
             port(31, "Test Port 3", 2), port(32, "Test Port 3", 2), port(41, "Test Port 1", 1, system=2)]
    assert feed_news.which_are_finished([ground, orbit, twice, Site(50, 1, None)], ports) == {
        10: NOW - 3 * HOUR, 20: NOW - 5 * HOUR}
    # What was seen before the member's own last look is not its port.
    assert feed_news.which_are_finished([ground], [port(10, "Test Port 1", 11)]) == {}


def test_the_newer_of_the_file_and_the_feed_says_when_and_neither_unsays_a_building_site():
    free = ClaimState(1, "free", False, None)
    news = feed_news.Taken(NOW, building=True)
    assert can_claim.with_news(free, news) == ClaimState(1, "being_claimed", True, NOW)
    file_newer = ClaimState(1, "being_claimed", True, NOW + HOUR)
    assert can_claim.with_news(file_newer, feed_news.Taken(NOW, building=False)) == file_newer
    # Claimed long ago, and now a port there: a station, not a claim under way.
    ended = ClaimState(1, "claim_ended_unknown", True, NOW - 1000 * HOUR)
    assert can_claim.with_news(ended, feed_news.Taken(NOW, building=False)) == ClaimState(1, "being_claimed", False, NOW)


# -- can I claim it -----------------------------------------------------------------------------


@pytest.mark.db
@pytest.mark.parametrize("name, kind, hours_ago, status, building", [
    (SHIP, "SurfaceStation", 1, "being_claimed", True),
    ("Orbital Construction Site: Test Port", "SpaceConstructionDepot", 5, "being_claimed", True),
    ("Test Port", "Outpost", 5, "being_claimed", False),
    (SHIP, "SurfaceStation", 24 * 31, "free", False),
    ("Test Vessel", "MegaShip", 1, "free", False)])
def test_what_the_feed_saw_says_how_a_free_system_stands(real_database, name, kind, hours_ago, status, building):  # noqa: F811
    connection, when = real_database.connection, NOW - hours_ago * HOUR
    seen(connection, 4400000001, IN_REACH, name, kind, when)
    try:
        (answer,) = ask(real_database, asked_for(IN_REACH, WREGOE))
    finally:
        forget(connection)
    one, lived_in = answer.json()["systems"]
    assert (one["status"], one["building"]) == (status, building)
    taken = status == "being_claimed"
    assert (one["station_seen_at"] is not None) == taken and (one["seller"] is None) == taken
    if taken:
        assert datetime.fromisoformat(one["station_seen_at"]) == when
    assert lived_in["status"] == "inhabited"


@pytest.mark.db
def test_a_mission_ships_number_says_nothing_and_a_missing_table_costs_nothing(real_database, monkeypatch):  # noqa: F811
    connection = real_database.connection
    for number in feed_news.NOT_A_STATION:
        seen(connection, number, IN_REACH, "Rescue Ship", "SurfaceStation", NOW)
    try:
        (answer,) = ask(real_database, asked_for(IN_REACH))
        assert answer.json()["systems"][0]["status"] == "free"
        seen(connection, 4400000001, IN_REACH, SHIP, "SurfaceStation", NOW)
        monkeypatch.setattr(feed_news, "READY_SQL", "SELECT false")
        (answer,) = ask(real_database, asked_for(IN_REACH))
        assert answer.json()["systems"][0]["status"] == "free"
    finally:
        forget(connection)


# -- a member's own builds ----------------------------------------------------------------------


@pytest.mark.db
def test_a_build_somebody_else_docked_at_finished_says_so_until_the_members_own_game_does(database):  # noqa: F811
    site, (depot, _) = the_site(), depot_lists()
    number, system, name = site["id"], site["system_id64"], builds.shown_site(site["name"], None)[0]
    looked = datetime(2025, 4, 11, 10, 0, tzinfo=timezone.utc)

    async def scenario(client, key):
        await send(client, key, [docked_at(site, "2025-04-11T09:59:00Z"),
                                 on_the_site(depot, site, "2025-04-11T10:00:00Z")])
        answers = [(await all_sites(client)).json()]
        # The site again, a port of another name, and the port before the member looked: no news.
        seen(database, number, system, site["name"], "SpaceConstructionDepot", looked + HOUR)
        seen(database, 4400000007, system, "Test Elsewhere", "Outpost", looked + HOUR)
        seen(database, number, system, name, "Outpost", looked - HOUR)
        answers.append((await all_sites(client)).json())
        # In orbit the port has a number of its own.
        seen(database, 4400000008, system, name, "Outpost", looked + 5 * HOUR)
        answers.append((await all_sites(client)).json())
        done = on_the_site(depot, site, "2025-04-12T10:00:00Z")
        done["ConstructionComplete"] = True
        await send(client, key, [done])
        answers.append((await all_sites(client)).json())
        return answers

    try:
        answers = session(database, scenario)
    finally:
        forget(database)
    # Haul counts it as finished from then on, with that day (haul/standing.py).
    said = [(answer["sites"][0]["state"], answer["sites"][0]["finished_at"]) for answer in answers]
    assert said == [("building", None), ("building", None), ("complete", "2025-04-11T15:00:00Z"),
                    ("complete", "2025-04-12T10:00:00Z")]


# -- how PostgreSQL goes about it ---------------------------------------------------------------


@pytest.mark.db
def test_a_busy_system_costs_a_few_rows_and_both_go_by_the_index(database):  # noqa: F811
    """A port that wrote 5,000 rows, as busy starports did until 23 December,
    beside 20,000 other systems with one row each."""
    busy = 10477373803
    with database.transaction(force_rollback=True):
        database.execute(
            "INSERT INTO v3_observe.station_sighting (source, market_id, system_id64, station_name, station_type, "
            "economies, services, state_sha256, source_record_ts, observed_at) "
            "SELECT 'eddn', CASE WHEN n <= 5000 THEN 1 ELSE n END, CASE WHEN n <= 5000 THEN %s ELSE n END, 'Plan Probe', "
            "'Coriolis', '[]', '{}', sha256(n::text::bytea), now() - make_interval(mins => n), now() "
            "FROM generate_series(1, 25000) n", (busy,))
        database.execute("ANALYZE v3_observe.station_sighting")
        database.execute("SET LOCAL jit = off")
        others = list(range(5001, 5200))
        for statement, given, most in (
                (feed_news.TAKEN_SQL, [[busy, *others]], 200),
                (feed_news.FINISHED_SQL, [[busy, *others], [NOW - 24 * 90 * HOUR] * 200], feed_news.MOST_ROWS + 199)):
            for mode in ("force_generic_plan", "force_custom_plan"):
                database.execute("SELECT set_config('plan_cache_mode', %s, true)", (mode,))
                text = _prepared(database, statement, given, "EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON) ")[0][0]
                found = list(plan_nodes((json.loads(text) if isinstance(text, str) else text)[0]["Plan"]))
                on_it = [one for one in found if one.get("Relation Name") == "station_sighting"]
                assert {one.get("Index Name") for one in on_it} == {"station_sighting_system_idx"}, on_it
                read = sum((one["Actual Rows"] + one.get("Rows Removed by Filter", 0)) * one["Actual Loops"] for one in on_it)
                # PostgreSQL gives the rows of each round as a rounded average.
                assert read <= most + 2, (mode, read)
