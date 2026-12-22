"""What the EDDN listener keeps about planets (apps/eddn_v3), without a database.

Reading the five kinds of message, when a scan is news, the promise that the
station sightings never wait for or fail with any of it, and the counters.
The writes themselves are in tests/test_eddn_v3_bodies_pg18.py.

The journal lines are real except where a test says otherwise; what is real
and what is still missing is in tests/fixtures/eddn_bodies/README.md.
"""
from __future__ import annotations

import logging
import sys
import threading
from datetime import timedelta
from pathlib import Path

import pytest

from tests.helpers.eddn_bodies import AIRLESS, UPLOADER, line, message, raw, scan, written_at

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / 'apps' / 'eddn_v3' / 'src'
if str(PACKAGE) not in sys.path:
    sys.path.insert(0, str(PACKAGE))

from edfinder_observe import __main__ as entry  # noqa: E402
from edfinder_observe.body_recorder import BodyPostgresWriter, BodyRecorder  # noqa: E402
from edfinder_observe.body_sightings import (  # noqa: E402
    FREE_REFRESH,
    BodyFlags,
    BodyWriteResult,
    KnownFlags,
    TablesMissing,
    contradicts_walked,
    what_to_write,
)
from edfinder_observe.config import WorkerConfig  # noqa: E402
from edfinder_observe.eddn_bodies import normalise_body  # noqa: E402
from edfinder_observe.eddn_docked import Filtered, decode_frame  # noqa: E402
from edfinder_observe.metrics import Metrics  # noqa: E402
from edfinder_observe.sightings import SightingRejected, WriteResult  # noqa: E402
from edfinder_observe.worker import Worker  # noqa: E402

pytestmark = pytest.mark.unit

DSN = 'postgresql://edfinder:secret-password@127.0.0.1:1/edfinder'
WINDOW = {'max_event_age': timedelta(days=1), 'max_clock_skew': timedelta(minutes=5)}
SCANNED = written_at(AIRLESS)
HOUR = timedelta(hours=1)


def read(frame: dict, *, received_at=None):
    when = received_at or written_at(frame['message']) + timedelta(seconds=2)
    return normalise_body(decode_frame(raw(frame), max_bytes=262_144), received_at=when, **WINDOW)


# -- the five messages ---------------------------------------------------


def test_a_scan_is_read_and_a_missing_footfall_is_not_known():
    # The real line has no WasFootfalled at all, like four in ten on the feed.
    s = read(scan())
    assert (s.system_id64, s.body_id, s.body_name) == (9999999999999, 13, 'Flyae Drye HT-X b48-1 A 4')
    assert s.walked is None
    assert (s.mapped, s.discovered, s.scan_type) == (False, True, 'AutoScan')
    assert s.source_record_ts == SCANNED and s.software_name == 'EDDI'


@pytest.mark.parametrize('said', [True, False])
def test_a_scan_that_says_whether_it_was_walked_on(said):
    assert read(scan(WasFootfalled=said)).walked is said


@pytest.mark.parametrize(('changes', 'reason'), [
    ({'PlanetClass': None, 'StarType': 'K'}, 'not_a_planet'),
    ({'Landable': False}, 'not_landable'),
    ({'Landable': None}, 'not_landable'),
    ({'AtmosphereType': 'None', 'Atmosphere': ''}, 'no_atmosphere'),
    ({'AtmosphereType': None, 'Atmosphere': None}, 'no_atmosphere'),
    ({'WasMapped': None, 'WasDiscovered': None}, 'no_flags'),
])
def test_scans_that_are_not_wanted(changes, reason):
    with pytest.raises(Filtered) as exc:
        read(scan(**changes))
    assert exc.value.reason == reason


def test_a_real_scan_of_an_airless_planet_is_not_wanted():
    with pytest.raises(Filtered, match='no_atmosphere'):
        read(message(AIRLESS))


def test_life_signals_from_a_surface_map():
    s = read(message(line('SAASignalsFound', BodyName='Asellus 3a')))
    assert (s.system_id64, s.body_id, s.origin) == (1144348739947, 10, 'surface_map')
    assert (s.biological_count, s.genera) == (2, ('Bacterial', 'Stratum'))
    eight = read(message(line('SAASignalsFound', BodyName='Gurabru 4 a')))
    assert eight.biological_count == 8 and len(eight.genera) == 8


def test_genera_that_were_not_given_are_not_known_rather_than_none():
    s = read(message(line('SAASignalsFound', BodyName='HIP 41908 AB 1 c a')))
    assert s.biological_count == 16 and s.genera is None
    # The game also writes the list empty.
    s = read(message(line('SAASignalsFound', BodyName='HIP 41908 AB 1 c a'), Genuses=[]))
    assert s.genera is None


def test_life_signals_from_the_system_scan():
    real = line('FSSBodySignals')
    with pytest.raises(Filtered, match='no_life'):      # geology only, as the game wrote it
        read(message(real))
    # MADE UP: the same line with a biological count.
    s = read(message(real, Signals=[*real['Signals'], {'Type': '$SAA_SignalType_Biological;', 'Count': 4}]))
    assert (s.origin, s.biological_count, s.genera, s.body_id) == ('system_scan', 4, None, 18)


@pytest.mark.parametrize('name', ['Oponner 6 a', 'Col 69 Sector ZK-O d6-15 7 B Ring'])
def test_geology_and_rings_are_not_life(name):
    with pytest.raises(Filtered, match='no_life'):
        read(message(line('SAASignalsFound', BodyName=name)))


def test_a_species_in_the_codex():
    s = read(message(line('CodexEntry', EntryID=2440503)))
    assert (s.origin, s.species_code, s.entry_id, s.region) == ('codex', 'Shrubs_05_F', 2440503, 5)
    assert (s.system_id64, s.body_id, s.body_name) == (34542299533283, 42, None)
    assert (round(s.latitude, 6), round(s.longitude, 6)) == (-45.382187, 173.182938)


def test_a_species_whose_body_is_not_given():
    s = read(message(line('CodexEntry', EntryID=2301801)))
    assert s.body_id is None and s.latitude is None and s.longitude is None


@pytest.mark.parametrize('entry', [1400306, 1200601])
def test_codex_entries_that_are_not_alive(entry):
    # The lava spout is filed under "Biology" too.
    with pytest.raises(Filtered, match='not_life'):
        read(message(line('CodexEntry', EntryID=entry)))


def test_a_species_sampled_on_foot():
    s = read(message(line('ScanOrganic', Body=42)))
    assert (s.origin, s.species_code, s.body_id, s.entry_id) == ('sampled', 'Shrubs_05_F', 42, None)
    older = read(message(line('ScanOrganic', Body=42), Variant=None))
    assert older.species_code == 'Shrubs_05'


def test_the_sample_line_that_can_name_the_wrong_planet_is_left_out():
    with pytest.raises(Filtered, match='unreliable_sample'):
        read(message(line('ScanOrganic', ScanType='Analyse')))


@pytest.mark.parametrize('version', ['3.8.0.407', 'CAPI-Legacy-journal', None])
def test_old_game_versions_are_left_out_as_for_stations(version):
    frame = scan(WasFootfalled=True)
    frame['header']['gameversion'] = version
    with pytest.raises(Filtered, match='legacy'):
        read(frame)


@pytest.mark.parametrize(('frame', 'reason'), [
    (scan(BodyID=-1), 'invalid_body'),
    (scan(BodyID=None), 'invalid_body'),
    (scan(BodyID=True), 'invalid_body'),
    (scan(SystemAddress=0), 'invalid_system_id64'),
    (scan(WasFootfalled='false'), 'invalid_flag'),
    (scan(WasFootfalled=0), 'invalid_flag'),
    (scan(BodyName='x' * 129), 'invalid_body'),
    (message(line('SAASignalsFound', BodyID=10), Signals='many'), 'invalid_signals'),
    (message(line('SAASignalsFound', BodyID=10), Genuses=[{'Genus': None}]), 'invalid_signals'),
    (message(line('CodexEntry', EntryID=2440503), Latitude=91), 'invalid_position'),
    (message(line('CodexEntry', EntryID=2440503), Name=None), 'invalid_species'),
])
def test_messages_that_make_no_sense_are_rejected(frame, reason):
    with pytest.raises(SightingRejected) as exc:
        read(frame)
    assert exc.value.reason == reason


def test_a_message_from_too_long_ago_is_rejected():
    with pytest.raises(SightingRejected, match='invalid_timestamp'):
        read(scan(WasFootfalled=True), received_at=SCANNED + timedelta(days=2))


# -- when a scan is news -------------------------------------------------


def flags(walked, *, after=timedelta(0), mapped=False, discovered=False) -> BodyFlags:
    when = SCANNED + after
    return BodyFlags(1, 2, None, walked, mapped, discovered, 'Detailed', when, when)


def follow(*reports) -> list[bool | None | str]:
    """What is written of each report in turn: its "walked", or '-' for nothing."""
    known, written = None, []
    for report in reports:
        row = what_to_write(known, report)
        written.append('-' if row is None else row.walked)
        if row is not None:
            known = (known or KnownFlags()).with_report(row)
    return written


def test_the_same_report_again_writes_nothing():
    assert follow(flags(False), flags(False, after=HOUR), flags(False, after=2 * HOUR)) == [False, '-', '-']
    assert follow(flags(True), flags(True, after=HOUR), flags(True, after=30 * 24 * HOUR)) == [True, '-', '-']
    assert follow(flags(None), flags(None, after=30 * 24 * HOUR)) == [None, '-']


def test_free_then_walked_is_written():
    assert follow(flags(False), flags(True, after=HOUR)) == [False, True]
    assert follow(flags(None), flags(True, after=HOUR)) == [None, True]


def test_walked_is_final():
    walked = KnownFlags().with_report(flags(True))
    later = flags(False, after=30 * 24 * HOUR)
    assert contradicts_walked(walked, later)
    assert what_to_write(walked, later) is None
    # Something else that is new is still written, without the "not walked".
    row = what_to_write(walked, flags(False, after=HOUR, mapped=True))
    assert row.walked is None and row.mapped is True
    assert walked.with_report(row).walked is True


def test_an_older_walked_that_arrives_late_is_kept():
    free = KnownFlags().with_report(flags(False, after=5 * HOUR))
    row = what_to_write(free, flags(True))
    assert row.walked is True and free.with_report(row).walked is True
    # And an earlier one than the first gives the true first time.
    walked = KnownFlags().with_report(flags(True, after=5 * HOUR))
    row = what_to_write(walked, flags(True))
    assert walked.with_report(row).first_seen_walked_at == SCANNED


def test_still_free_is_refreshed_once_a_week():
    assert FREE_REFRESH == timedelta(days=7)
    every_day = [flags(False, after=timedelta(days=day)) for day in range(22)]
    assert [day for day, said in enumerate(follow(*every_day)) if said is False] == [0, 7, 14, 21]


def test_a_missing_flag_is_never_taken_for_no():
    known = KnownFlags().with_report(flags(None))
    assert known.walked is None and known.last_seen_free_at is None
    assert what_to_write(known, flags(False, after=HOUR)).walked is False


# -- the station sightings come first --------------------------------------


def config(**changes) -> WorkerConfig:
    return WorkerConfig(**{'database_url': DSN, 'flush_max_rows': 3, 'buffer_max_rows': 100,
                           'flush_interval_seconds': 15.0, **changes})


def docking(market: int) -> bytes:
    at = SCANNED
    return raw({
        '$schemaRef': 'https://eddn.edcd.io/schemas/journal/1',
        'header': {'uploaderID': UPLOADER, 'softwareName': 'EDMC', 'softwareVersion': '5',
                   'gatewayTimestamp': at.isoformat(), 'gameversion': '4.2.2.1'},
        'message': {'timestamp': at.isoformat(), 'event': 'Docked', 'StationName': 'Port',
                    'StationType': 'Orbis', 'MarketID': market, 'SystemAddress': 99,
                    'StationEconomies': [], 'StationServices': [],
                    'LandingPads': {'Small': 1, 'Medium': 1, 'Large': 1}}})


def listener(planet_writer, metrics: Metrics | None = None, **changes):
    metrics = metrics or Metrics()
    stations: list = []
    recorder = BodyRecorder(config(**changes), writer=planet_writer, metrics=metrics)
    worker = Worker(config(**changes), subscriber_factory=lambda url: None,
                    writer=lambda batch: stations.extend(batch) or WriteResult(len(batch), 0, 0),
                    metrics=metrics, wall_clock=lambda: SCANNED + timedelta(seconds=5), planets=recorder)
    return worker, recorder, stations


class Broken(RuntimeError):
    sqlstate = '57014'


class Refused(RuntimeError):
    sqlstate = '23514'


def test_planet_messages_are_saved_apart_and_stations_as_before():
    saved: list = []
    worker, recorder, stations = listener(lambda b: saved.extend(b) or BodyWriteResult(flags_written=len(b)))
    for frame in (docking(1), raw(scan(WasFootfalled=True)), docking(2), raw(message(AIRLESS))):
        worker.handle(frame)
    assert [s.market_id for s in worker.buffer] == [1, 2] and len(recorder.buffer) == 1
    assert worker.drain() and recorder.flush()
    assert [s.market_id for s in stations] == [1, 2] and [s.walked for s in saved] == [True]
    # The station counters say just what they did before.
    assert worker.metrics.filtered_total['event'] == 2 and worker.metrics.sightings_accepted_total == 2


def test_before_the_tables_are_there_stations_are_saved_and_planets_counted():
    def no_tables(batch):
        raise TablesMissing

    worker, recorder, stations = listener(no_tables)
    for market in range(1, 6):
        worker.handle(docking(market))
        worker.handle(raw(scan(WasFootfalled=False)))
        assert recorder.flush()
    assert worker.drain() and len(stations) == 5
    m = worker.metrics
    assert m.body_lost_total['no_tables'] == 5 and not recorder.buffer
    assert m.flush_failures_total == 0 and m.health(300) == (True, 'ok')
    assert m.planets().startswith('planets: waiting for migration 042.')
    assert recorder.next_wait() == 15
    # The tables come: it starts by itself.
    recorder._writer = lambda batch: BodyWriteResult(flags_written=len(batch))
    worker.handle(raw(scan(WasFootfalled=False)))
    assert recorder.flush() and m.planets().startswith('planets: recording, last saved 0 s ago.')


def test_failing_planet_writes_never_touch_the_station_path(caplog):
    def broken(batch):
        raise Broken('row (secret detail)')

    worker, recorder, stations = listener(broken)
    m = worker.metrics
    waits = []
    for market in range(1, 21):
        worker.handle(docking(market))
        worker.handle(raw(scan(WasFootfalled=True)))
        assert recorder.flush() is False
        worker.maybe_flush(1e9)
        waits.append(recorder.next_wait())
    assert len(stations) == 20 and not worker.buffer
    assert (m.flush_failures_total, m.consecutive_flush_failures) == (0, 0)
    assert m.health(300) == (True, 'ok')         # or it would be restarted, stations and all
    assert 'FAILING (20 failed writes in a row)' in m.planets()
    # Kept to try again, in order, less and less often.
    assert len(recorder.buffer) == 20 and waits[:5] == [30, 60, 120, 240, 300] and waits[-1] == 300
    assert 'secret detail' not in caplog.text and 'sqlstate=57014' in caplog.text


def test_a_planet_write_that_hangs_does_not_hold_the_station_loop_up():
    started, release = threading.Event(), threading.Event()

    def hangs(batch):
        started.set()
        release.wait(20)
        release.set()           # so that a loop that did wait fails below, and soon
        return BodyWriteResult(flags_written=len(batch))

    worker, recorder, stations = listener(hangs, flush_interval_seconds=0.01)
    stop = threading.Event()
    recorder.start(stop)
    try:
        worker.handle(raw(scan(WasFootfalled=True)))
        assert started.wait(10)
        for market in range(1, 51):
            worker.handle(docking(market))
            worker.handle(raw(scan(WasFootfalled=True)))
        assert worker.drain() and len(stations) == 50
        assert not release.is_set(), 'the loop went on while the write still hung'
        stop.set()
        assert recorder.join(0.05) is False
    finally:
        stop.set()
        release.set()
    assert recorder.join(10)
    assert not recorder.buffer, 'what was waiting is saved at the stop'


def test_one_row_the_database_refuses_does_not_take_the_others():
    saved: list = []

    def writer(batch):
        if any(s.body_id == 2 for s in batch):
            raise Refused('no')
        saved.extend(s.body_id for s in batch)
        return BodyWriteResult(flags_written=len(batch))

    worker, recorder, _ = listener(writer, flush_max_rows=10)
    for body in (1, 2, 3, 4):
        worker.handle(raw(scan(BodyID=body)))
    assert recorder.flush() and saved == [1, 3, 4]
    assert worker.metrics.body_lost_total['refused'] == 1 and not recorder.buffer


def test_a_failure_part_way_keeps_the_order_and_loses_nothing():
    outcomes = [Refused('no'), None, Broken('gone')]

    def writer(batch):
        outcome = outcomes.pop(0) if outcomes else None
        if outcome:
            raise outcome
        return BodyWriteResult(flags_written=len(batch))

    worker, recorder, _ = listener(writer, flush_max_rows=10)
    for body in (1, 2, 3, 4):
        worker.handle(raw(scan(BodyID=body)))
    assert recorder.flush() is False
    assert [s.body_id for s in recorder.buffer] == [2, 3, 4]


def test_a_full_buffer_drops_the_oldest_and_counts_them():
    worker, recorder, _ = listener(lambda b: BodyWriteResult())
    for body in range(105):
        worker.handle(raw(scan(BodyID=body)))
    assert [recorder.buffer[0].body_id, len(recorder.buffer)] == [5, 100]
    assert worker.metrics.body_lost_total['buffer_full'] == 5 and worker.metrics.body_buffered_rows == 100


def test_a_reader_that_breaks_does_not_reach_the_station_loop(monkeypatch):
    from edfinder_observe import body_recorder

    def breaks(*_args, **_kwargs):
        raise ZeroDivisionError

    monkeypatch.setattr(body_recorder, 'normalise_body', breaks)
    worker, recorder, _ = listener(lambda b: BodyWriteResult())
    worker.handle(raw(scan()))
    worker.handle(docking(1))
    assert len(worker.buffer) == 1 and worker.metrics.body_rejected_total['other'] == 1


# -- counters, privacy, the running program --------------------------------


def test_the_counters_say_what_came_and_what_footfall_was():
    worker, recorder, _ = listener(lambda b: BodyWriteResult(2, 1, 1, repeated=1, walked_contradicted=1),
                                   flush_max_rows=10)
    for frame in (scan(WasFootfalled=True), scan(WasFootfalled=False), scan(), message(AIRLESS),
                  message(line('SAASignalsFound', BodyID=10)), message(line('FSSBodySignals'))):
        frame['message']['timestamp'] = SCANNED.isoformat()
        frame['header']['gatewayTimestamp'] = SCANNED.isoformat()
        worker.handle(raw(frame))
    recorder.flush()
    text = worker.metrics.render()
    for wanted in ('body_messages_total{event="Scan"} 4', 'body_messages_total{event="SAASignalsFound"} 1',
                   'body_messages_total{event="ScanOrganic"} 0',
                   'body_messages_skipped_total{reason="no_atmosphere"} 1',
                   'body_messages_skipped_total{reason="no_life"} 1',
                   'body_scans_kept_total{walked="true"} 1', 'body_scans_kept_total{walked="false"} 1',
                   'body_scans_kept_total{walked="missing"} 1',
                   'body_rows_inserted_total{table="body_flag_sighting"} 2',
                   'body_repeated_total 1', 'body_walked_contradicted_total 1',
                   'body_lost_total{reason="no_tables"} 0'):
        assert 'edfinder_eddn_v3_' + wanted + '\n' in text, wanted
    assert ('2 flag, 1 life-signal and 1 species rows added; 0 sightings lost or left out; 0 waiting. '
            'Scans kept said walked 1, not walked 1, nothing 1.') in worker.metrics.planets()


def test_a_saving_thread_that_has_died_is_said():
    now = [1000.0]
    metrics = Metrics(clock=lambda: now[0])
    metrics.body_waiting(3)
    assert 'FAILING' not in metrics.planets()
    now[0] += 901
    assert 'FAILING (nothing has tried to save them' in metrics.planets()


def test_who_sent_it_is_never_kept_or_logged(caplog):
    caplog.set_level(logging.DEBUG)
    saved: list = []
    worker, recorder, _ = listener(lambda b: saved.extend(b) or BodyWriteResult(), flush_max_rows=10)
    # A name the feed's rules forbid, in case an app sends one anyway.
    frames = [scan(WasFootfalled=True, Commander='Somebody', FID='F1'), scan(WasFootfalled='yes')]
    for frame in frames:
        worker.handle(raw(frame))
    recorder.flush()
    for hidden in (UPLOADER, 'Somebody'):
        assert hidden not in repr(saved) + caplog.text + worker.metrics.render() + worker.metrics.planets()
    assert len(saved) == 1


def test_the_program_runs_both_and_stops_both(monkeypatch):
    """The real start-up with a feed played back and the database played by
    two functions: both kinds are saved, the last ones at the stop."""
    frames = [docking(1), raw(scan(WasFootfalled=True))]
    stations, planets = [], []

    class Feed:
        def __init__(self, *_args, **_kwargs):
            pass

        def recv(self, _timeout):
            if frames:
                return frames.pop(0)
            entry.signal.raise_signal(entry.signal.SIGTERM)

        def close(self):
            pass

    monkeypatch.setenv('EDDN_V3_DATABASE_URL', DSN)
    monkeypatch.setenv('EDDN_V3_MAX_EVENT_AGE_SECONDS', '604800')
    monkeypatch.setattr(entry, 'ZmqSubscriber', Feed)
    monkeypatch.setattr(entry, 'serve_metrics', lambda *a: type('S', (), {'shutdown': lambda self: None})())
    monkeypatch.setattr(entry.PostgresWriter, '_record',
                        lambda self, batch: stations.extend(batch) or WriteResult(len(batch), 0, 0))
    monkeypatch.setattr(BodyPostgresWriter, '_record',
                        lambda self, batch: planets.extend(batch) or BodyWriteResult(len(batch)))
    real = entry.Worker
    monkeypatch.setattr(entry, 'Worker', lambda *a, **k: real(
        *a, **k, wall_clock=lambda: SCANNED + timedelta(seconds=5)))
    before = {s: entry.signal.getsignal(s) for s in (entry.signal.SIGTERM, entry.signal.SIGINT)}
    try:
        assert entry.main() == 0
    finally:
        for number, handler in before.items():
            entry.signal.signal(number, handler)
    assert [s.market_id for s in stations] == [1] and [s.walked for s in planets] == [True]
