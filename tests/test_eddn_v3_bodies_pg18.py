"""PostgreSQL 18 tests for migration 042 and the writer of planet sightings.

In the style of tests/test_eddn_v3_station_sightings_pg18.py, whose throwaway
databases it uses: the first migration, 030 and, except where a test says
otherwise, 042. The journal lines are real except where
tests/helpers/eddn_bodies.py says otherwise.
"""
from __future__ import annotations

import sys
import threading
from datetime import timedelta
from pathlib import Path

import pytest

from tests.helpers.eddn_bodies import AIRLESS, UPLOADER, line, message, raw, scan, written_at
from tests.test_eddn_v3_station_sightings_pg18 import (
    ScriptedSubscriber,
    next_market,
    scratch_database,
    sighting,
)

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / 'apps' / 'eddn_v3' / 'src'
if str(PACKAGE) not in sys.path:
    sys.path.insert(0, str(PACKAGE))

from edfinder_observe.body_recorder import BodyPostgresWriter, BodyRecorder  # noqa: E402
from edfinder_observe.body_sightings import (  # noqa: E402
    BodyWriteResult,
    TablesMissing,
    record_body_sightings,
)
from edfinder_observe.config import WorkerConfig  # noqa: E402
from edfinder_observe.eddn_bodies import normalise_body  # noqa: E402
from edfinder_observe.metrics import Metrics  # noqa: E402
from edfinder_observe.sightings import (  # noqa: E402
    OBSERVER_ROLE,
    WriteResult,
    configure_observer_session,
    record_sighting,
)
from edfinder_observe.worker import PostgresWriter, Worker  # noqa: E402

pytestmark = pytest.mark.db

MIGRATION = ROOT / 'sql/v3/migrations/042_v3_observe_body_sightings.sql'
TABLES = ('body_flag_sighting', 'body_signal_sighting', 'codex_sighting')
SCANNED = written_at(AIRLESS)
HOUR = timedelta(hours=1)
DAY = timedelta(days=1)


def apply(dsn: str) -> None:
    import psycopg

    with psycopg.connect(dsn, autocommit=True) as conn:
        conn.execute(MIGRATION.read_text(encoding='utf-8'))


@pytest.fixture(scope='module')
def dsn():
    with scratch_database() as value:
        apply(value)
        yield value


@pytest.fixture
def owner(dsn):
    import psycopg

    with psycopg.connect(dsn, autocommit=True) as conn:
        yield conn


@pytest.fixture
def observer(dsn):
    import psycopg

    with psycopg.connect(dsn, autocommit=True) as conn:
        configure_observer_session(conn)
        yield conn


_bodies = iter(range(1, 4000))


@pytest.fixture
def body():
    """A body number no other test uses."""
    return next(_bodies)


def record(conn, *frames) -> BodyWriteResult:
    return record_body_sightings(conn, [normalise_body(
        frame, received_at=written_at(frame['message']) + timedelta(seconds=2),
        max_event_age=DAY, max_clock_skew=timedelta(minutes=5)) for frame in frames])


def scanned(body: int, walked: bool | None, after=timedelta(0), **changes) -> dict:
    frame = scan(BodyID=body, WasFootfalled=walked, **changes)
    at = SCANNED + after
    frame['message']['timestamp'] = at.isoformat()
    frame['header']['gatewayTimestamp'] = at.isoformat()
    return frame


def now(conn, body: int, system: int = 9999999999999):
    return conn.execute(
        'SELECT walked, first_seen_walked_at, last_seen_free_at, mapped, discovered '
        'FROM v3_observe.body_flags_current WHERE system_id64 = %s AND body_id = %s',
        (system, body)).fetchone()


def count(conn, table: str) -> int:
    return conn.execute(f'SELECT count(*) FROM v3_observe.{table}').fetchone()[0]


# -- the migration --------------------------------------------------------


def test_the_migration_only_makes_new_things():
    text = MIGRATION.read_text(encoding='utf-8')
    code = '\n'.join(part.split('--', 1)[0] for part in text.splitlines())
    # Every statement starts at the edge of its line; what is inside one does not.
    begins = {part.split()[0].rstrip(';') for part in code.splitlines() if part[:1].isalpha()}
    assert begins == {'BEGIN', 'SET', 'CREATE', 'COMMENT', 'LANGUAGE', 'END', 'GRANT', 'COMMIT', 'SELECT',
                      'FROM', 'GROUP'}
    for forbidden in ('ALTER ', 'DROP ', 'UPDATE v3_', 'setval', 'INSERT INTO', 'DELETE FROM', 'v3_gen_', 'v3_state.', 'v3_source.',
                      'v3_private.', 'v3_identity.', 'REFERENCES'):
        assert forbidden not in code, forbidden
    assert "SET LOCAL lock_timeout = '5s'" in text and text.rstrip().endswith('COMMIT;')
    assert b'\r\n' not in MIGRATION.read_bytes()


def test_a_second_run_changes_nothing_and_what_was_there_is_untouched(observer):
    import psycopg

    with scratch_database() as fresh, psycopg.connect(fresh, autocommit=True) as conn:
        def shape():
            return conn.execute(
                "SELECT c.relname, c.relkind, a.attname, a.atttypid::regtype::text, c.relfilenode "
                "FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 "
                "WHERE c.relnamespace = 'v3_observe'::regnamespace ORDER BY 1, a.attnum").fetchall()
        before = shape()
        conn.execute(MIGRATION.read_text(encoding='utf-8'))
        after = shape()
        assert set(before) < set(after)
        assert {row[0] for row in set(after) - set(before)} == {
            *TABLES, 'body_flags_current', *(name + '_once' for name in TABLES)}
        with pytest.raises(psycopg.errors.DuplicateTable):
            conn.execute(MIGRATION.read_text(encoding='utf-8'))
        conn.execute('ROLLBACK')
        assert shape() == after


def test_the_listeners_role_can_read_and_add_and_nothing_else(owner):
    granted = {
        (table, privilege)
        for table in (*TABLES, 'body_flags_current')
        for privilege in ('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')
        if owner.execute('SELECT has_table_privilege(%s, %s, %s)',
                         (OBSERVER_ROLE, 'v3_observe.' + table, privilege)).fetchone()[0]}
    assert granted == {*((table, 'SELECT') for table in (*TABLES, 'body_flags_current')),
                       *((table, 'INSERT') for table in TABLES)}
    public = owner.execute(
        "SELECT count(*) FROM information_schema.role_table_grants "
        "WHERE table_schema = 'v3_observe' AND grantee = 'PUBLIC'").fetchone()[0]
    assert public == 0


def test_no_column_can_hold_who_sent_it(owner):
    columns = {row[0] for row in owner.execute(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = 'v3_observe' "
        'AND table_name = ANY(%s)', ([*TABLES, 'body_flags_current'],))}
    assert columns == {
        'system_id64', 'source_record_ts', 'observed_at', 'body_id', 'walked', 'mapped', 'discovered',
        'body_name', 'scan_type', 'software_name', 'software_version', 'biological_count', 'origin',
        'genera', 'entry_id', 'region', 'latitude', 'longitude', 'species_code',
        'first_seen_walked_at', 'last_seen_free_at'}


def test_rows_cannot_be_changed_or_removed_even_by_the_owner(owner, observer, body):
    import psycopg

    record(observer, scanned(body, True))
    for table in TABLES:
        for statement in (f'UPDATE v3_observe.{table} SET body_name = NULL',
                          f'DELETE FROM v3_observe.{table}', f'TRUNCATE v3_observe.{table}'):
            with pytest.raises(psycopg.errors.RaiseException, match=f'{table} is append-only'):
                owner.execute(statement)


# -- walked on -------------------------------------------------------------


def test_free_then_walked_then_free_again(observer, body):
    assert record(observer, scanned(body, False)) == BodyWriteResult(flags_written=1)
    assert now(observer, body) == (False, None, SCANNED, False, True)
    assert record(observer, scanned(body, True, HOUR)) == BodyWriteResult(flags_written=1)
    assert now(observer, body) == (True, SCANNED + HOUR, SCANNED, False, True)
    # Walked is final: the "not walked" is counted, not kept.
    assert record(observer, scanned(body, False, 9 * DAY)) == BodyWriteResult(
        repeated=1, walked_contradicted=1)
    assert now(observer, body) == (True, SCANNED + HOUR, SCANNED, False, True)


def test_the_same_in_one_batch_whatever_order_it_came_in(observer, body):
    result = record(observer, scanned(body, False, 2 * HOUR), scanned(body, True, HOUR),
                    scanned(body, False), scanned(body, True, 3 * HOUR))
    assert result == BodyWriteResult(flags_written=2, repeated=2, walked_contradicted=1)
    assert now(observer, body)[:3] == (True, SCANNED + HOUR, SCANNED)


def test_an_older_walked_that_arrives_late_is_kept(observer, body):
    record(observer, scanned(body, False, 5 * HOUR))
    assert record(observer, scanned(body, True, HOUR)).flags_written == 1
    assert now(observer, body)[0] is True


def test_a_scan_with_no_footfall_in_it_leaves_walked_not_known(observer, body):
    assert record(observer, scanned(body, None)).flags_written == 1
    assert now(observer, body) == (None, None, None, False, True)
    # Nor does it undo what is known.
    record(observer, scanned(body, True, HOUR))
    record(observer, scanned(body, None, 2 * HOUR, WasMapped=True))
    assert now(observer, body) == (True, SCANNED + HOUR, None, True, True)


def test_the_same_news_over_and_over_adds_no_rows(observer, body):
    before = count(observer, 'body_flag_sighting')
    for hour in range(6 * 24):
        record(observer, scanned(body, False, hour * HOUR))
    assert count(observer, 'body_flag_sighting') == before + 1
    # "Still free" once a week.
    assert record(observer, scanned(body, False, 7 * DAY)).flags_written == 1
    for day in range(8, 60):
        record(observer, scanned(body, True, day * DAY))
    assert count(observer, 'body_flag_sighting') == before + 3
    # A batch written twice (the answer to the first was lost on the way).
    late = scanned(next(_bodies), False)
    assert record(observer, late).flags_written == 1
    assert record(observer, late) == BodyWriteResult(repeated=1)


# -- life signals and species ------------------------------------------------


def test_life_signals_are_one_row_for_each_different_answer(observer):
    real = line('SAASignalsFound', BodyName='Asellus 3a')
    later = written_at(real) + HOUR
    assert record(observer, message(real)) == BodyWriteResult(signals_written=1)
    assert record(observer, message(real, at=later), message(real, at=later + HOUR, app='EDMC')
                  ) == BodyWriteResult(repeated=2)
    # Without the genera it is another answer, once; so is the system scan.
    for _ in range(2):
        record(observer, message(real, at=later, Genuses=None))
    rows = observer.execute(
        'SELECT origin, biological_count, genera, source_record_ts, body_name '
        'FROM v3_observe.body_signal_sighting WHERE system_id64 = %s ORDER BY source_record_ts',
        (real['SystemAddress'],)).fetchall()
    assert rows == [
        ('surface_map', 2, ['Bacterial', 'Stratum'], written_at(real), 'Asellus 3a'),
        ('surface_map', 2, None, later, 'Asellus 3a')]


def test_a_species_is_one_row_for_each_planet_and_a_sample_proves_footfall(observer):
    seen, sampled = line('CodexEntry', EntryID=2440503), line('ScanOrganic', Body=42)
    system = seen['SystemAddress']
    assert record(observer, message(seen)).species_written == 1
    assert now(observer, 42, system) is None, 'seeing it from a ship is not standing there'
    assert record(observer, message(sampled)).species_written == 1
    assert record(observer, message(seen, at=written_at(seen) + HOUR),
                  message(sampled, at=written_at(sampled) + HOUR)) == BodyWriteResult(repeated=2)
    assert now(observer, 42, system) == (True, written_at(sampled), None, None, None)
    rows = observer.execute(
        'SELECT origin, species_code, entry_id, region, round(latitude::numeric, 3)::text '
        'FROM v3_observe.codex_sighting WHERE system_id64 = %s ORDER BY origin', (system,)).fetchall()
    assert rows == [('codex', 'Shrubs_05_F', 2440503, 5, '-45.382'), ('sampled', 'Shrubs_05_F', None, None, None)]
    # A "not walked" after the sample is not kept either.
    free = scan(SystemAddress=system, BodyID=42, WasFootfalled=False)
    assert record(observer, free).walked_contradicted == 1
    assert now(observer, 42, system)[0] is True


def test_a_species_with_no_body_is_kept_once_for_each_name(observer):
    real = line('CodexEntry', EntryID=2301801)
    for name in (None, None, 'A 2 a', 'A 2 b', 'A 2 b'):
        record(observer, message(real, BodyName=name))
    assert observer.execute('SELECT count(*) FROM v3_observe.codex_sighting WHERE system_id64 = %s',
                            (real['SystemAddress'],)).fetchone()[0] == 3


# -- the writer ---------------------------------------------------------------


def test_looking_up_what_is_known_uses_the_indexes(owner):
    from edfinder_observe.body_sightings import _CURRENT_SQL

    owner.execute('SET enable_seqscan = off')
    plan = '\n'.join(row[0] for row in owner.execute('EXPLAIN ' + _CURRENT_SQL, ([1, 2], [3, 4])))
    owner.execute('RESET enable_seqscan')
    assert 'body_flag_sighting_once' in plan and 'codex_sighting_once' in plan
    assert 'Seq Scan' not in plan


def test_the_writer_refuses_a_session_that_is_not_the_restricted_role(owner, body):
    with pytest.raises(PermissionError):
        record(owner, scanned(body, True))


def test_a_batch_that_fails_leaves_nothing_behind(observer, body):
    import psycopg

    good = scanned(body, True)
    bad = scanned(next(_bodies), True)
    records = [normalise_body(frame, received_at=SCANNED + timedelta(seconds=2), max_event_age=DAY,
                              max_clock_skew=timedelta(minutes=5)) for frame in (good, bad)]
    object.__setattr__(records[1], 'body_name', 'x' * 200)       # past the reader's own bounds
    with pytest.raises(psycopg.errors.CheckViolation):
        record_body_sightings(observer, records)
    assert now(observer, body) is None


# -- a build and its migration, in either order -----------------------------------


def docking(market: int, at) -> dict:
    return {
        '$schemaRef': 'https://eddn.edcd.io/schemas/journal/1',
        'header': {'uploaderID': UPLOADER, 'softwareName': 'EDMC', 'softwareVersion': '5',
                   'gatewayTimestamp': at.isoformat(), 'gameversion': '4.2.2.1'},
        'message': {'timestamp': at.isoformat(), 'event': 'Docked', 'StationName': 'Port',
                    'StationType': 'Orbis', 'MarketID': market, 'SystemAddress': 99,
                    'StationEconomies': [], 'StationServices': [],
                    'LandingPads': {'Small': 1, 'Medium': 1, 'Large': 1}}}


def run_listener(dsn: str, frames: list[bytes]) -> Metrics:
    """The whole listener on these messages, with a real database, to its end."""
    stop = threading.Event()
    metrics = Metrics()
    config = WorkerConfig(database_url=dsn, flush_max_rows=4, buffer_max_rows=100,
                          max_consecutive_flush_failures=2)
    planets_writer, stations_writer = BodyPostgresWriter(dsn), PostgresWriter(dsn)
    planets = BodyRecorder(config, writer=planets_writer, metrics=metrics)
    planets.start(stop)
    try:
        Worker(config, subscriber_factory=lambda url: ScriptedSubscriber(frames, stop),
               writer=stations_writer, metrics=metrics, stop_event=stop,
               wall_clock=lambda: SCANNED + timedelta(seconds=5), planets=planets).run()
        assert planets.join(30)
    finally:
        planets_writer.close()
        stations_writer.close()
    return metrics


def test_the_new_listener_before_the_migration_then_after_it(body):
    import psycopg

    market = next_market()
    frames = [raw(docking(market, SCANNED)), raw(scanned(body, True)), raw(docking(market + 1, SCANNED)),
              raw(scanned(body, False))]
    with scratch_database() as fresh, psycopg.connect(fresh, autocommit=True) as conn:
        m = run_listener(fresh, frames)
        # Its present work is all done, and what it left out is counted.
        assert (m.rows_inserted_total, m.flush_failures_total) == (2, 0)
        assert m.body_lost_total['no_tables'] == 2 and m.body_flush_failures_total == 0
        assert m.health(300) == (True, 'ok') and 'waiting for migration 042' in m.planets()
        apply(fresh)
        m = run_listener(fresh, frames)
        assert (m.rows_inserted_total, m.rows_unchanged_total) == (0, 2)
        assert m.body_rows_total['body_flag_sighting'] == 1 and sum(m.body_lost_total.values()) == 0
        assert 'planets: recording' in m.planets()
        stored = conn.execute('SELECT row_to_json(s)::text FROM v3_observe.body_flag_sighting s').fetchall()
        assert len(stored) == 1 and UPLOADER not in stored[0][0]


def test_the_writer_says_that_the_tables_are_missing():
    import psycopg

    with scratch_database() as fresh, psycopg.connect(fresh, autocommit=True) as conn:
        configure_observer_session(conn)
        with pytest.raises(TablesMissing):
            record(conn, scanned(1, True))
        assert record_sighting(conn, sighting(next_market())) == WriteResult(1, 0, 0)


def test_the_old_listener_with_the_new_tables_works_as_before(dsn, observer):
    """Its writer is the station writer, unchanged; it never looks at them."""
    before = [count(observer, table) for table in TABLES]
    market = next_market()
    assert record_sighting(observer, sighting(market)) == WriteResult(1, 0, 0)
    assert record_sighting(observer, sighting(market)) == WriteResult(0, 1, 0)
    stop = threading.Event()
    writer = PostgresWriter(dsn)
    metrics = Metrics()
    config = WorkerConfig(database_url=dsn, flush_max_rows=4, buffer_max_rows=100)
    try:
        Worker(config, subscriber_factory=lambda url: ScriptedSubscriber(
                   [raw(docking(next_market(), SCANNED)), raw(scanned(1, True))], stop),
               writer=writer, metrics=metrics, stop_event=stop,
               wall_clock=lambda: SCANNED + timedelta(seconds=5)).run()
    finally:
        writer.close()
    assert metrics.rows_inserted_total == 1 and metrics.filtered_total['event'] == 1
    assert [count(observer, table) for table in TABLES] == before


def test_a_database_that_is_away_costs_the_stations_nothing(body):
    """The planet writer's own connection cannot be made; the stations' can."""
    with scratch_database() as fresh:
        apply(fresh)
        stop = threading.Event()
        metrics = Metrics()
        config = WorkerConfig(database_url=fresh, flush_max_rows=4, buffer_max_rows=100,
                              max_consecutive_flush_failures=1)
        away = BodyPostgresWriter('postgresql://postgres@127.0.0.1:1/nowhere')
        planets = BodyRecorder(config, writer=away, metrics=metrics)
        planets.start(stop)
        stations = PostgresWriter(fresh)
        try:
            Worker(config, subscriber_factory=lambda url: ScriptedSubscriber(
                       [raw(scanned(body, True)), raw(docking(next_market(), SCANNED))], stop),
                   writer=stations, metrics=metrics, stop_event=stop,
                   wall_clock=lambda: SCANNED + timedelta(seconds=5), planets=planets).run()
            assert planets.join(30)
        finally:
            stations.close()
        assert metrics.rows_inserted_total == 1 and metrics.flush_failures_total == 0
        assert metrics.body_flush_failures_total == 1 and metrics.body_lost_total['stopped'] == 1
