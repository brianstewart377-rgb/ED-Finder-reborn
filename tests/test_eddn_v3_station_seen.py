"""When each station was last docked at (apps/eddn_v3 station_seen.py, migration 055).

What must hold: one row for each station, moved on when something it says
changes and otherwise at most every six hours, never backwards; the planet only
of a station on the ground, as the game named it to a player coming near, which
puts right what a docking said and is written once however often it is heard; and
nothing that goes wrong here, the table missing least of all, costs a sighting.

The dockings are real (tests/fixtures/eddn_dockings), with the planet and the
faction put on as EDMC writes them, and so are the approaches (tests/fixtures/eddn_approaches). The database tests need PostgreSQL 18 (CI).
"""
from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timedelta, timezone
import json
from types import SimpleNamespace

import pytest

from tests import test_eddn_v3_station_sightings_pg18 as pg18
from tests.test_eddn_v3_station_sightings_pg18 import scratch_database
from tests.test_eddn_v3_worker import REAL, WINDOW

from edfinder_observe.eddn_approach import Approach, normalise_approach
from edfinder_observe.eddn_docked import Filtered, normalise_docked, parse_timestamp
from edfinder_observe.metrics import Metrics
from edfinder_observe.sightings import (
    OBSERVER_ROLE,
    SightingRejected,
    WriteResult,
    configure_observer_session,
    state_sha256,
)
from edfinder_observe.station_seen import REFRESH, Seen, StationSeen, moved_on, placed, worth_writing
from edfinder_observe.worker import PostgresWriter

MIGRATION = pg18.ROOT / "sql/v3/migrations/055_v3_observe_station_seen.sql"
AT = datetime(2026, 12, 21, 12, 0, tzinfo=timezone.utc)
HOUR = timedelta(hours=1)


def docking(why: str = "over_one_on_the_ground", **message):
    frame = REAL[why]
    frame = {**frame, "message": {**frame["message"], "Body": "Mercury", "BodyType": "Planet",
                                  "StationFaction": {"Name": "Test Faction", "FactionState": "Boom"}, **message}}
    return normalise_docked(frame, received_at=parse_timestamp(frame["header"]["gatewayTimestamp"]), **WINDOW)


# -- what a docking says ------------------------------------------------------------------------


def test_a_docking_on_the_ground_says_its_planet_and_who_runs_it():
    one = docking(StationState="DamagedHuman")
    assert (one.planet, one.faction, one.station_state) == ("Mercury", "Test Faction", "DamagedHuman")
    # None of it is part of the state: no station gets a new row for it.
    plain = docking(Body=None, StationFaction=None)
    assert (plain.planet, plain.faction, plain.station_state) == (None, None, None)
    assert state_sha256(one) == state_sha256(plain)


@pytest.mark.parametrize("message", [
    {"StationType": "Dodec"}, {"StationType": "SurfaceStation"}, {"BodyType": "Star"}, {"BodyType": None},
    {"Body": 4}, {"Body": "x" * 200}])
def test_no_planet_is_taken_of_a_station_in_orbit_or_from_what_is_none(message):
    assert docking(**message).planet is None


@pytest.mark.parametrize("faction", ["Test Faction", {}, {"Name": 7}, {"Name": " "}])
def test_an_odd_faction_costs_nothing_but_itself(faction):
    one = docking(StationFaction=faction)
    assert one.faction is None and one.planet == "Mercury" and one.economies


# -- when a row is worth a write ----------------------------------------------------------------

HELD = Seen(1, 10, AT, "Mercury", "Test Faction", None)


@pytest.mark.parametrize("change, after", [
    ({"at": AT + HOUR}, None),
    ({"at": AT + REFRESH}, HELD),
    ({"at": AT + HOUR, "faction": "Another Faction"}, replace(HELD, faction="Another Faction")),
    ({"at": AT + HOUR, "station_state": "DamagedHuman"}, replace(HELD, station_state="DamagedHuman")),
    # Not said is not known, and what was known stands.
    ({"at": AT + REFRESH, "planet": None, "faction": None}, HELD),
    # A docking's planet fills an empty place, and changes nothing: it may be the one flown past.
    ({"at": AT + REFRESH, "planet": "Venus"}, HELD),
    ({"at": AT + HOUR, "system_id64": 11, "planet": None}, replace(HELD, system_id64=11, planet=None)),
    ({"at": AT}, None), ({"at": AT - 9 * HOUR, "faction": "Older"}, None)])
def test_a_row_is_moved_on_for_news_and_otherwise_every_six_hours_and_never_back(change, after):
    said = replace(HELD, **change)
    assert moved_on(HELD, said) == (after and replace(after, at=said.at))


def test_a_batch_is_one_row_for_each_station_and_an_empty_place_is_filled():
    one = docking()
    said = [replace(one, planet=planet, source_record_ts=AT + number * HOUR)
            for number, planet in enumerate((None, "Mercury", "Venus"))]
    (row,) = worth_writing({}, said)
    assert row.planet == "Mercury" and row.at == AT + HOUR
    assert worth_writing({row.market_id: row}, said) == []


# -- somebody came near it ----------------------------------------------------------------------

APPROACHES = {line["why"]: line for line in map(json.loads, (
    pg18.ROOT / "tests/fixtures/eddn_approaches/approaches.jsonl").read_text(encoding="utf-8").splitlines())}


def approach(why: str = "a building site", frame: dict | None = None):
    frame = frame or APPROACHES[why]
    return normalise_approach(frame, received_at=parse_timestamp(frame["header"]["gatewayTimestamp"]), **WINDOW)


def changed(why: str = "a building site", **message) -> dict:
    return {**APPROACHES[why], "message": {**APPROACHES[why]["message"], **message}}


@pytest.mark.parametrize("why", ["a building site", "a port", "a settlement"])
def test_a_real_approach_says_the_planet_of_a_station_by_its_number(why):
    message, one = APPROACHES[why]["message"], approach(why)
    assert (one.market_id, one.system_id64, one.planet) == (message["MarketID"], message["SystemAddress"], message["BodyName"])
    # Nothing else is taken: not where on the planet, not the name, not who sent it.
    assert set(one.__slots__) == {"market_id", "system_id64", "planet", "at"}


@pytest.mark.parametrize("frame, reason", [
    (APPROACHES["ruins"], "no_market"), (changed(MarketID=127000256), "no_market"),
    ({**APPROACHES["a port"], "header": {**APPROACHES["a port"]["header"], "gameversion": "3.8.0.407"}}, "legacy")])
def test_what_is_no_station_is_left_out(frame, reason):
    with pytest.raises(Filtered, match=reason):
        approach(frame=frame)


@pytest.mark.parametrize("odd", [{"BodyName": None}, {"BodyName": " "}, {"BodyName": 7}, {"MarketID": -1}, {"MarketID": "x"},
                                 {"SystemAddress": 0}, {"timestamp": "2026-12-01T00:00:00Z"}])
def test_an_odd_approach_is_counted_and_nothing_else(odd):
    with pytest.raises(SightingRejected):
        approach(frame=changed(**odd))
    metrics = Metrics()
    StationSeen(metrics).offer(changed(**odd), parse_timestamp(APPROACHES["a port"]["header"]["gatewayTimestamp"]))
    assert metrics.approaches_total["rejected"] == 1


NEAR = Approach(1, 10, "Venus", AT - HOUR)


@pytest.mark.parametrize("known, docked, after", [
    (HELD, None, replace(HELD, planet="Venus")),
    (replace(HELD, planet="Venus"), None, None),
    # No row yet: the day of the last docking known, or else of the approach.
    (None, AT - 9 * HOUR, Seen(1, 10, AT - 9 * HOUR, "Venus")),
    (None, None, Seen(1, 10, AT - HOUR, "Venus")),
    # In another system: only what is newer.
    (replace(HELD, system_id64=11), None, None),
    (replace(HELD, system_id64=11, at=AT - 2 * HOUR), None, Seen(1, 10, AT - HOUR, "Venus"))])
def test_an_approach_puts_the_planet_right_and_never_moves_the_last_docking_on(known, docked, after):
    assert placed(known, NEAR, docked) == after


def test_the_approach_has_the_last_word_on_the_planet_and_the_docking_on_the_rest():
    one = docking()
    near = Approach(one.market_id, one.system_id64, "Venus", one.source_record_ts + HOUR)
    (row,) = worth_writing({}, [one], [near], {one.market_id: None})
    assert (row.planet, row.at, row.faction) == ("Venus", one.source_record_ts, "Test Faction")


# -- it cannot cost a sighting ------------------------------------------------------------------


def test_what_goes_wrong_is_counted_and_the_batch_stands(caplog):
    metrics = Metrics()

    class Broken:
        def transaction(self):
            raise RuntimeError("no connection, with a secret in it")

    StationSeen(metrics).record(Broken(), [docking()])
    assert metrics.seen_failures_total == 1 and "secret" not in caplog.text
    assert "edfinder_eddn_v3_seen_failures_total 1" in metrics.render()
    metrics.seen_saved(None)
    assert metrics.stations().endswith("waiting for migration 055.")
    metrics.seen_saved(3)
    assert "055" not in metrics.stations() and metrics.seen_rows_written_total == 3


def test_the_writer_tells_it_only_of_a_batch_that_is_saved(monkeypatch):
    from edfinder_observe import worker

    told, conn = [], SimpleNamespace(closed=False, close=lambda: None)
    monkeypatch.setattr(worker, "configure_observer_session", lambda conn: None)
    writer = PostgresWriter("postgresql://x", connect=lambda *a, **k: conn,
                            last_seen=SimpleNamespace(record=lambda conn, batch: told.append(batch)))
    monkeypatch.setattr(worker, "record_sightings", lambda conn, batch, seen: WriteResult(1))
    assert writer(["a batch"]) == WriteResult(1) and told == [["a batch"]]

    def broken(conn, batch, seen):
        raise RuntimeError

    monkeypatch.setattr(worker, "record_sightings", broken)
    with pytest.raises(RuntimeError):
        writer(["another"])
    assert told == [["a batch"]]


# -- on a database ------------------------------------------------------------------------------


@pytest.mark.db
def test_the_listener_works_before_the_migration_and_takes_the_table_up_by_itself():
    import psycopg

    with scratch_database() as dsn, psycopg.connect(dsn, autocommit=True) as owner:
        metrics = Metrics()
        writer = PostgresWriter(dsn, last_seen=StationSeen(metrics))
        try:
            base = replace(docking(), economies=())
            assert writer([base]) == WriteResult(1)
            assert metrics.seen_no_table and metrics.seen_failures_total == 0
            owner.execute(MIGRATION.read_text(encoding="utf-8"))
            # Nothing new to the sightings; news to this table.
            later = replace(base, source_record_ts=base.source_record_ts + HOUR, observed_at=base.observed_at + HOUR)
            assert writer([later]) == WriteResult(0, 1)
            rows = owner.execute("SELECT market_id, system_id64, last_seen_at, planet, faction, station_state "
                                 "FROM v3_observe.station_seen").fetchall()
            assert rows == [(base.market_id, base.system_id64, later.source_record_ts, "Mercury", "Test Faction", None)]
            again = replace(later, source_record_ts=later.source_record_ts + HOUR)
            writer([again])
            assert metrics.seen_rows_written_total == 1 and not metrics.seen_no_table
            much_later = replace(later, source_record_ts=later.source_record_ts + REFRESH,
                                 observed_at=later.observed_at + REFRESH)
            writer([much_later])
            assert owner.execute("SELECT count(*), max(last_seen_at) FROM v3_observe.station_seen").fetchone() == (
                1, much_later.source_record_ts)
            assert metrics.seen_failures_total == 0
        finally:
            writer.close()


@pytest.mark.db
def test_a_planet_is_written_once_however_often_it_is_approached():
    import psycopg

    with scratch_database() as dsn, psycopg.connect(dsn, autocommit=True) as owner:
        metrics = Metrics()
        seen = StationSeen(metrics)
        writer = PostgresWriter(dsn, last_seen=seen)
        frame = APPROACHES["a building site"]
        now, near = parse_timestamp(frame["header"]["gatewayTimestamp"]), approach()
        row = "SELECT system_id64, last_seen_at, planet FROM v3_observe.station_seen WHERE market_id = %s"
        try:
            # Before the migration nothing is kept, and nothing is thought to be.
            seen.offer(frame, now)
            one = replace(docking(Body=None), economies=())
            writer([one])
            owner.execute(MIGRATION.read_text(encoding="utf-8"))
            # The site itself, docked at three days before the table was there.
            earlier = near.at - timedelta(days=3)
            site = replace(one, market_id=near.market_id, system_id64=near.system_id64, source_record_ts=earlier,
                           observed_at=earlier, gateway_ts=earlier)
            alone = PostgresWriter(dsn)
            alone([site])
            alone.close()
            seen.offer(frame, now)
            writer([replace(one, source_record_ts=one.source_record_ts + HOUR)])
            assert owner.execute(row, (near.market_id,)).fetchone() == (near.system_id64, earlier, near.planet)
            for _ in range(3):
                seen.offer(frame, now)
            written = metrics.seen_rows_written_total
            writer([replace(one, source_record_ts=one.source_record_ts + 2 * HOUR)])
            assert metrics.seen_rows_written_total == written and metrics.seen_failures_total == 0
            assert metrics.approaches_total == {"known": 3, "looked_up": 2, "no_market": 0, "legacy": 0, "rejected": 0}
            # A docking that names the planet flown past does not move it.
            wrong = replace(site, planet="Elsewhere 1", source_record_ts=near.at + HOUR, observed_at=near.at + HOUR)
            writer([wrong])
            assert owner.execute(row, (near.market_id,)).fetchone() == (near.system_id64, near.at + HOUR, near.planet)
        finally:
            writer.close()


@pytest.mark.db
def test_the_listeners_role_can_add_and_move_on_and_never_remove_and_no_column_holds_a_sender():
    import psycopg

    with scratch_database() as dsn, psycopg.connect(dsn, autocommit=True) as owner:
        sql = MIGRATION.read_text(encoding="utf-8")
        owner.execute(sql)
        # Run again, it leaves what is there alone.
        owner.execute("INSERT INTO v3_observe.station_seen VALUES (1, 2, now())")
        owner.execute(sql)
        assert owner.execute("SELECT count(*) FROM v3_observe.station_seen").fetchone() == (1,)
        may = {right: owner.execute("SELECT has_table_privilege(%s, 'v3_observe.station_seen', %s)",
                                    (OBSERVER_ROLE, right)).fetchone()[0]
               for right in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE")}
        assert may == {"SELECT": True, "INSERT": True, "UPDATE": True, "DELETE": False, "TRUNCATE": False}
        columns = {row[0] for row in owner.execute(
            "SELECT column_name FROM information_schema.columns WHERE table_schema = 'v3_observe' "
            "AND table_name = 'station_seen'").fetchall()}
        assert columns == {"market_id", "system_id64", "last_seen_at", "planet", "faction", "station_state"}
        with psycopg.connect(dsn, autocommit=True) as observer:
            configure_observer_session(observer)
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                observer.execute("DELETE FROM v3_observe.station_seen")
