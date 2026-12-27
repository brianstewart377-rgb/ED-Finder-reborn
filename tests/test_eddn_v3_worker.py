"""Unit tests for the V3 EDDN station-sighting worker (apps/eddn_v3).

No database and no network: normalisation, filtering, bounds, the state hash,
the uploaderID privacy rule, config bounds, metrics/liveness and the relay
loop against a fake subscriber and a fake writer.
"""
from __future__ import annotations

import ast
import contextlib
import json
import logging
import math
import os
import sys
import threading
import urllib.error
import urllib.request
import zlib
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / 'apps' / 'eddn_v3' / 'src'
if str(PACKAGE) not in sys.path:
    sys.path.insert(0, str(PACKAGE))

from edfinder_observe import eddn_docked, healthcheck, sightings  # noqa: E402
from edfinder_observe.__main__ import main  # noqa: E402
from edfinder_observe.config import ConfigError, WorkerConfig, load_config  # noqa: E402
from edfinder_observe.eddn_docked import (  # noqa: E402
    Filtered,
    decode_frame,
    normalise_docked,
)
from edfinder_observe.market_seen import MarketSeen  # noqa: E402
from edfinder_observe.metrics import Metrics, serve_metrics  # noqa: E402
from edfinder_observe.sightings import (  # noqa: E402
    SeenWatermarks,
    SightingRejected,
    WriteResult,
    build_sighting,
    state_sha256,
)
from edfinder_observe.station_seen import StationSeen  # noqa: E402
from edfinder_observe.system_seen import SystemSeen  # noqa: E402
from edfinder_observe.worker import (  # noqa: E402
    FinalFlushFailed,
    FlushFailureThresholdExceeded,
    RECEIVE_QUEUE_BYTE_BUDGET,
    PostgresWriter,
    Worker,
    ZmqSubscriber,
    receive_high_water_mark,
)

pytestmark = pytest.mark.unit

RECEIVED = datetime(2026, 10, 21, 12, 0, 30, tzinfo=UTC)
UPLOADER = 'uploader-7f3c2a-should-never-appear'
WINDOW = {'max_event_age': timedelta(days=1), 'max_clock_skew': timedelta(minutes=5)}


def docked_frame(**message_overrides) -> dict:
    message = {
        'timestamp': '2026-10-21T12:00:00Z',
        'event': 'Docked',
        'StationName': 'Ehrlich City',
        'StationType': 'Coriolis',
        'MarketID': 3223343616,
        'StarSystem': 'Sol',
        'SystemAddress': 10477373803,
        'DistFromStarLS': 506.3,
        'StationEconomies': [
            {'Name': '$economy_Industrial;', 'Proportion': 0.8},
            {'Name': '$economy_Refinery;', 'Proportion': 0.2},
        ],
        'StationServices': ['dock', 'autodock', 'commodities', 'dock', 'shipyard'],
        'LandingPads': {'Small': 4, 'Medium': 8, 'Large': 2},
        'StationGovernment': '$government_Democracy;',
        'Taxi': False,
        'Multicrew': False,
        'StarPos': [0.0, 0.0, 0.0],
        'horizons': True,
        'odyssey': True,
    }
    message.update(message_overrides)
    return {
        '$schemaRef': 'https://eddn.edcd.io/schemas/journal/1',
        'header': {
            'uploaderID': UPLOADER,
            'softwareName': 'E:D Market Connector [Windows]',
            'softwareVersion': '5.12.1',
            'gatewayTimestamp': '2026-10-21T12:00:01.123456Z',
            'gameversion': '4.1.3.0',
            'gamebuild': 'r312345/r0 ',
        },
        'message': message,
    }


def compress(frame: dict) -> bytes:
    return zlib.compress(json.dumps(frame).encode('utf-8'))


def normalise(frame: dict):
    return normalise_docked(frame, received_at=RECEIVED, **WINDOW)


# -- normalisation -------------------------------------------------------


def test_docked_frame_normalises_to_allowlisted_canonical_sighting():
    s = normalise(decode_frame(compress(docked_frame()), max_bytes=262_144))
    assert s.source == 'eddn'
    assert (s.market_id, s.system_id64, s.system_name) == (3223343616, 10477373803, 'Sol')
    assert (s.station_name, s.station_type) == ('Ehrlich City', 'Coriolis')
    assert [(e.name, e.proportion) for e in s.economies] == [('Industrial', 0.8), ('Refinery', 0.2)]
    assert s.services == ('autodock', 'commodities', 'dock', 'shipyard')
    assert s.landing_pads == (('large', 2), ('medium', 8), ('small', 4))
    assert s.distance_ls == 506.3
    assert s.body_id is None and s.body_name is None
    assert s.source_record_ts == datetime(2026, 10, 21, 12, 0, tzinfo=UTC)
    assert s.gateway_ts == datetime(2026, 10, 21, 12, 0, 1, 123456, tzinfo=UTC)
    assert s.observed_at == RECEIVED
    assert (s.software_name, s.software_version) == ('E:D Market Connector [Windows]', '5.12.1')
    assert (s.game_version, s.game_build) == ('4.1.3.0', 'r312345/r0')


def test_missing_informational_fields_are_allowed_and_empty_lists_are_real_state():
    frame = docked_frame(StationEconomies=[], StationServices=[])
    for key in ('DistFromStarLS', 'StarSystem'):
        del frame['message'][key]
    s = normalise(frame)
    assert s.economies == () and s.services == ()
    assert s.distance_ls is None and s.system_name is None


def without(*keys, how='missing') -> dict:
    frame = docked_frame()
    for key in keys:
        if how == 'missing':
            del frame['message'][key]
        else:
            frame['message'][key] = None
    return frame


# Each state field a docking can be kept without: its name in the message, and here.
SPARE = {'StationEconomies': 'economies', 'StationServices': 'services', 'LandingPads': 'landing_pads'}


@pytest.mark.parametrize('key', SPARE)
@pytest.mark.parametrize('how', ['missing', 'null'])
def test_a_missing_state_field_is_unsaid_not_empty_and_the_rest_is_kept(key, how):
    s, whole = normalise(without(key, how=how)), normalise(docked_frame())
    assert s.unsaid == {SPARE[key]} and whole.unsaid == frozenset()
    for field in SPARE.values():
        assert getattr(s, field) == (getattr(whole, field) if field != SPARE[key] else
                                     None if field == 'landing_pads' else ())


@pytest.mark.parametrize('how', ['missing', 'null'])
def test_a_docking_that_says_nothing_of_the_station_or_not_its_type_is_refused(how):
    for keys in (('StationType',), tuple(SPARE)):
        with pytest.raises(SightingRejected) as exc:
            normalise(without(*keys, how=how))
        assert exc.value.reason == 'incomplete_state'


@pytest.mark.parametrize('blank', ['', '   ', '\t'])
def test_blank_station_type_is_rejected_and_counted_not_recorded_as_a_removal(blank):
    with pytest.raises(SightingRejected) as exc:
        normalise(docked_frame(StationType=blank))
    assert exc.value.reason == 'incomplete_state'
    written = []
    worker = _worker(writer=lambda b: written.extend(b) or WriteResult(len(b), 0, 0))
    worker.handle(compress(docked_frame(StationType=blank)))
    worker.drain()
    assert written == [] and not worker.buffer
    assert worker.metrics.rejected_total['incomplete_state'] == 1
    assert 'edfinder_eddn_v3_messages_rejected_total{reason="incomplete_state"} 1' in worker.metrics.render()
    assert worker.metrics.stations() == 'stations: 0 dockings read and 1 refused since the start.'


class NoSuchTable(Exception):
    sqlstate = '42P01'


class Refused(Exception):
    sqlstate = '23514'


# Each saver, its words, and what its write answers where nothing was news.
SAVERS = pytest.mark.parametrize('saver, what, nothing', [
    (StationSeen, 'when each was last seen', 0), (MarketSeen, 'what each has in stock', (0, 0)),
    (SystemSeen, "who runs members' systems", 0)])


@SAVERS
def test_a_saver_that_goes_wrong_every_time_is_said_after_a_quarter_of_an_hour(saver, what, nothing):
    """Each of them only put a counter up that nobody reads. The savers themselves, on a
    database that refuses the first question; the dockings are saved before they are asked."""
    clock = [1000.0]
    metrics = Metrics(clock=lambda: clock[0])
    works = [False]

    class Connection:
        def transaction(self):
            return contextlib.nullcontext()

        def execute(self, *_):
            if works[0]:
                # The table is not there yet, which is no failure.
                return type('Answer', (), {'fetchone': staticmethod(lambda: (False,))})
            raise NoSuchTable

    one = saver(metrics)

    def said_after(seconds: float) -> str:
        clock[0] += seconds
        one.record(Connection(), [])
        return metrics.stations()

    assert 'FAILING' not in said_after(0) + said_after(30) + said_after(840)
    assert said_after(30).startswith(f'stations: FAILING: {what} has not been saved for 15 minutes (4 tries in a row). ')
    # The listener is not unwell by it: a restart would interrupt the dockings.
    metrics.message_received()
    assert metrics.health(300) == (True, 'ok')
    works[0] = True
    assert 'FAILING' not in said_after(30)


@SAVERS
def test_a_saver_whose_every_row_is_refused_is_said_though_the_writes_between_have_nothing_in_them(
        saver, what, nothing, monkeypatch):
    """The rows that are refused are dropped, so the next write goes well with nothing in it.
    That counted as saved, and a day of refusals was never said."""
    clock = [1000.0]
    metrics = Metrics(clock=lambda: clock[0])
    one = saver(metrics)
    accepts = [False]

    def write(conn, *lists):
        if not any(lists):
            return nothing
        if not accepts[0]:
            raise Refused
        return (1, 0) if saver is MarketSeen else 1

    monkeypatch.setattr(one, '_write', write)

    def twenty_minutes() -> bool:
        """A row to write, and then nothing of the kind until the next one is due."""
        batch = [object()] if saver is StationSeen else []
        if not batch:
            one._waiting[1] = object()
        said = []
        for at in range(40):
            one.record(None, batch if at == 0 else [])
            said.append('FAILING' in metrics.stations())
            clock[0] += 30
        assert len(set(said)) == 1
        return said[0]

    # Two odd rows in a day are no alarm; the third that is refused, with none written since, is.
    assert [twenty_minutes() for _ in range(4)] == [False, False, True, True]
    assert f'FAILING: {what} has not been saved for 60 minutes (4 tries in a row). ' in metrics.stations()
    accepts[0] = True
    assert not twenty_minutes()
    accepts[0] = False
    assert [twenty_minutes() for _ in range(2)] == [False, False]


def test_what_waits_is_tried_again_so_a_write_that_then_goes_well_ends_it():
    """A database that was away for a while: nothing was dropped, and with nothing new to write
    there may be no row for hours. It is not said to fail all that time."""
    clock = [1000.0]
    metrics = Metrics(clock=lambda: clock[0])
    for _ in range(40):
        metrics.arrivals_failed(dropped=False)
        clock[0] += 30
    assert "FAILING: who runs members' systems" in metrics.stations()
    metrics.arrivals_saved(0)
    assert 'FAILING' not in metrics.stations()


def test_a_failure_alone_is_no_news_however_long_the_feed_is_silent_after_it():
    clock = [1000.0]
    metrics = Metrics(clock=lambda: clock[0])
    metrics.seen_failed(dropped=True)
    metrics.arrivals_failed(dropped=False)
    clock[0] += 90_000
    assert 'FAILING' not in metrics.stations()


def test_what_was_lost_is_counted_and_the_health_page_says_how_the_stations_are():
    worker = _worker(writer=lambda b: WriteResult(len(b), 0, 0, incomplete=2, economies_not_taken=1))
    for frame in (docked_frame(), without('LandingPads'), without('StationType')):
        worker.handle(compress(frame))
    assert worker.metrics.fields_unsaid_total == {'economies': 0, 'services': 0, 'landing_pads': 1}
    worker.drain()
    told = worker.metrics.render()
    assert 'edfinder_eddn_v3_fields_unsaid_total{field="landing_pads"} 1' in told
    assert 'edfinder_eddn_v3_economies_not_taken_total 1' in told
    assert 'edfinder_eddn_v3_rows_incomplete_total 2' in told
    said = worker.metrics.stations()
    assert said == ('stations: 2 dockings read and 1 refused since the start. '
                    'Shares over 100% are left out: waiting for migration 052.')
    # Once a batch has gone in whole, it no longer waits.
    worker.metrics.flush_success(1, 0, 0)
    assert 'waiting' not in worker.metrics.stations()


@pytest.mark.parametrize(('mutate', 'reason'), [
    (lambda f: f['message'].update({'StationName': 'Port \ud800'}), 'invalid_station_name'),
    (lambda f: f['message'].update({'StationType': 'Orbis \ud800'}), 'invalid_station_type'),
])
def test_lone_surrogates_in_what_names_the_station_are_rejected(mutate, reason):
    frame = docked_frame()
    mutate(frame)
    # Through the real wire path: json.dumps escapes the surrogate, json.loads restores it.
    decoded = decode_frame(compress(frame), max_bytes=262_144)
    with pytest.raises(SightingRejected) as exc:
        normalise(decoded)
    assert exc.value.reason == reason


@pytest.mark.parametrize(('where', 'odd', 'lost'), [
    ('message', {'StationEconomies': [{'Name': '\ud800', 'Proportion': 1.0}]}, 'economies'),
    ('message', {'StationEconomies': [{'Name': f'E{i}', 'Proportion': 0.1} for i in range(17)]}, 'economies'),
    ('message', {'StationEconomies': [{'Name': 'A', 'Proportion': 100.01}]}, 'economies'),
    ('message', {'StationEconomies': [{'Name': 'A', 'Proportion': -0.1}]}, 'economies'),
    ('message', {'StationEconomies': [{'Name': 'A', 'Proportion': math.nan}]}, 'economies'),
    ('message', {'StationEconomies': [{'Name': 'A', 'Proportion': math.inf}]}, 'economies'),
    ('message', {'StationEconomies': [{'Name': 'A', 'Proportion': '0.5'}]}, 'economies'),
    ('message', {'StationEconomies': [{'Name': 'A', 'Proportion': True}]}, 'economies'),
    ('message', {'StationEconomies': [{'Proportion': 0.5}]}, 'economies'),
    ('message', {'StationEconomies': ['Refinery']}, 'economies'),
    ('message', {'StationEconomies': {'A': 1}}, 'economies'),
    ('message', {'StationServices': ['dock', '\ud83d']}, 'services'),
    ('message', {'StationServices': [f's{i}' for i in range(129)]}, 'services'),
    ('message', {'StationServices': ['x' * 129]}, 'services'),
    ('message', {'StationServices': [None]}, 'services'),
    ('message', {'StationServices': 'dock'}, 'services'),
    ('message', {'LandingPads': {'Small': 256, 'Medium': 1, 'Large': 1}}, 'landing_pads'),
    ('message', {'LandingPads': {'Huge': 1}}, 'landing_pads'),
    ('message', {'LandingPads': {'Small': 1.5, 'Medium': 1, 'Large': 1}}, 'landing_pads'),
    ('message', {'LandingPads': {}}, 'landing_pads'),
    ('message', {'LandingPads': {'Small': 4, 'Medium': 8}}, 'landing_pads'),
    ('message', {'DistFromStarLS': -1}, 'distance_ls'),
    ('message', {'DistFromStarLS': math.inf}, 'distance_ls'),
    ('message', {'DistFromStarLS': math.nan}, 'distance_ls'),
    ('message', {'DistFromStarLS': 'far'}, 'distance_ls'),
    ('message', {'StarSystem': '\udfff'}, 'system_name'),
    ('message', {'StarSystem': 'x' * 129}, 'system_name'),
    ('header', {'softwareName': 'EDMC \udc00'}, 'software_name'),
    ('header', {'softwareVersion': 5}, 'software_version'),
    ('header', {'gamebuild': 'r' * 65}, 'game_build'),
])
def test_one_odd_value_costs_a_docking_that_one_field_and_nothing_else(where, odd, lost):
    """Until 23 December 2026 any of these refused the whole docking."""
    frame = docked_frame()
    frame[where].update(odd)
    s = normalise(decode_frame(compress(frame), max_bytes=262_144))
    whole = normalise(docked_frame())
    for field in ('economies', 'services', 'landing_pads', 'distance_ls', 'system_name', 'software_name',
                  'software_version', 'game_build', 'market_id', 'station_name', 'station_type'):
        if field != lost:
            assert getattr(s, field) == getattr(whole, field), field
    assert not getattr(s, lost)
    assert s.unsaid == ({lost} if lost in SPARE.values() else frozenset())


def test_future_source_times_are_rejected_for_every_source():
    with pytest.raises(SightingRejected, match='invalid_timestamp'):
        _sighting(source='spansh', source_record_ts=datetime(9999, 1, 1, tzinfo=UTC))
    with pytest.raises(SightingRejected, match='invalid_timestamp'):
        _sighting(source_record_ts=RECEIVED + timedelta(hours=1, seconds=1))
    with pytest.raises(SightingRejected, match='invalid_timestamp'):
        _sighting(gateway_ts=RECEIVED + timedelta(hours=2))
    assert _sighting(source_record_ts=RECEIVED + timedelta(minutes=59)).source_record_ts > RECEIVED


def test_replayed_old_frame_is_rejected_even_when_event_and_gateway_agree():
    frame = docked_frame(timestamp='2026-10-18T12:00:00Z')
    frame['header']['gatewayTimestamp'] = '2026-10-18T12:00:01Z'
    with pytest.raises(SightingRejected, match='invalid_timestamp'):
        normalise(frame)


@pytest.mark.parametrize(('mutate', 'reason'), [
    (lambda f: f.update({'$schemaRef': 'https://eddn.edcd.io/schemas/journal/1/test'}), 'schema'),
    (lambda f: f.update({'$schemaRef': 'https://eddn.edcd.io/schemas/commodity/3'}), 'schema'),
    (lambda f: f['message'].update({'event': 'FSDJump'}), 'event'),
    (lambda f: f['message'].update({'event': 'Location'}), 'event'),
    (lambda f: f['message'].update({'StationType': 'FleetCarrier'}), 'fleet_carrier'),
    (lambda f: f['message'].update({'StationType': 'Drake-Class Carrier'}), 'fleet_carrier'),
    (lambda f: f['message'].update({'StationType': 'fleet carrier'}), 'fleet_carrier'),
    (lambda f: f['header'].update({'gameversion': '3.8.0.407'}), 'legacy'),
    (lambda f: f['header'].update({'gameversion': 'CAPI-Legacy-market'}), 'legacy'),
    (lambda f: f['header'].pop('gameversion'), 'legacy'),
])
def test_unwanted_messages_are_filtered(mutate, reason):
    frame = docked_frame()
    mutate(frame)
    with pytest.raises(Filtered) as exc:
        normalise(frame)
    assert exc.value.reason == reason


def test_capi_live_game_version_is_accepted():
    frame = docked_frame()
    frame['header']['gameversion'] = 'CAPI-Live-market'
    assert normalise(frame).game_version == 'CAPI-Live-market'


@pytest.mark.parametrize(('mutate', 'reason'), [
    (lambda m: m.update({'MarketID': 0}), 'invalid_market_id'),
    (lambda m: m.update({'MarketID': -5}), 'invalid_market_id'),
    (lambda m: m.update({'MarketID': True}), 'invalid_market_id'),
    (lambda m: m.update({'MarketID': '3223343616'}), 'invalid_market_id'),
    (lambda m: m.update({'MarketID': 1 << 63}), 'invalid_market_id'),
    (lambda m: m.pop('SystemAddress'), 'invalid_system_id64'),
    (lambda m: m.update({'StationName': ''}), 'invalid_station_name'),
    (lambda m: m.update({'StationName': 'x' * 129}), 'invalid_station_name'),
    (lambda m: m.update({'StationName': 'tab\tname'}), 'invalid_station_name'),
    (lambda m: m.update({'StationType': 'x' * 65}), 'invalid_station_type'),
    (lambda m: m.update({'timestamp': '2026-10-19T12:00:00Z'}), 'invalid_timestamp'),
    (lambda m: m.update({'timestamp': '2026-10-21T12:30:00Z'}), 'invalid_timestamp'),
    (lambda m: m.update({'timestamp': '2026-10-21T12:00:00'}), 'invalid_timestamp'),
    (lambda m: m.update({'timestamp': 'yesterday'}), 'invalid_timestamp'),
])
def test_invalid_messages_are_rejected_with_a_bounded_reason(mutate, reason):
    frame = docked_frame()
    mutate(frame['message'])
    with pytest.raises(SightingRejected) as exc:
        normalise(frame)
    assert exc.value.reason == reason


def test_gateway_time_in_the_future_is_rejected():
    frame = docked_frame(timestamp='2026-10-21T13:00:00Z')
    frame['header']['gatewayTimestamp'] = '2026-10-21T13:00:01Z'
    with pytest.raises(SightingRejected, match='invalid_timestamp'):
        normalise(frame)


def test_decode_bounds_and_errors():
    raw = compress(docked_frame())
    assert decode_frame(raw, max_bytes=262_144)['message']['event'] == 'Docked'
    with pytest.raises(SightingRejected, match='oversize'):
        decode_frame(raw, max_bytes=len(raw) - 1)
    bomb = zlib.compress(b'{"a":"' + b'x' * 2_000_000 + b'"}')
    assert len(bomb) < 262_144
    with pytest.raises(SightingRejected, match='oversize'):
        decode_frame(bomb, max_bytes=262_144)
    with pytest.raises(SightingRejected, match='decode'):
        decode_frame(b'not zlib', max_bytes=1024)
    with pytest.raises(SightingRejected, match='decode'):
        decode_frame(zlib.compress(b'[1, 2]'), max_bytes=1024)
    with pytest.raises(SightingRejected, match='decode'):
        decode_frame(zlib.compress(b'{"truncated": '), max_bytes=1024)


@pytest.mark.parametrize('cut', [1, 2, 3, 4, 5])
def test_truncated_zlib_stream_is_rejected_even_if_the_json_is_complete(cut):
    raw = compress(docked_frame())
    with pytest.raises(SightingRejected, match='decode'):
        decode_frame(raw[:-cut], max_bytes=262_144)


def test_trailing_bytes_after_the_zlib_stream_are_rejected():
    with pytest.raises(SightingRejected, match='decode'):
        decode_frame(compress(docked_frame()) + b'extra', max_bytes=262_144)


# -- state hash ----------------------------------------------------------


def _sighting(**overrides):
    values = {
        'source': 'eddn', 'market_id': 1, 'system_id64': 2, 'station_name': 'S',
        'station_type': 'Orbis', 'economies': [('Industrial', 0.8), ('Refinery', 0.2)],
        'services': ['dock', 'commodities'], 'landing_pads': {'Small': 1, 'Medium': 2, 'Large': 3},
        'source_record_ts': RECEIVED, 'observed_at': RECEIVED,
    }
    values.update(overrides)
    return build_sighting(**values)


def test_state_hash_ignores_order_time_distance_and_header_fields():
    base = state_sha256(_sighting())
    assert len(base) == 32
    assert state_sha256(_sighting(
        economies=[('Refinery', 0.2), ('Industrial', 0.8)],
        services=['commodities', 'dock', 'dock'],
        source_record_ts=RECEIVED + timedelta(days=3),
        observed_at=RECEIVED + timedelta(days=3),
        distance_ls=12.5, system_name='Other', software_name='X', game_version='4.2',
        landing_pads={'small': 1, 'MEDIUM': 2, 'large': 3},
    )) == base
    # Proportions are rounded to 4 decimals before hashing.
    assert state_sha256(_sighting(economies=[('Industrial', 0.80000001),
                                             ('Refinery', 0.19999999)])) == base


@pytest.mark.parametrize('change', [
    {'system_id64': 3},             # a megaship moved, same MarketID
    {'station_name': 'S renamed'},
    {'station_type': 'Coriolis'},
    {'economies': [('Industrial', 0.7), ('Refinery', 0.3)]},
    {'economies': [('Industrial', 1.0)]},
    {'services': ['dock']},
    {'landing_pads': {'Small': 2, 'Medium': 2, 'Large': 3}},
    {'landing_pads': None},
])
def test_state_hash_changes_with_research_state(change):
    assert state_sha256(_sighting(**change)) != state_sha256(_sighting())


def test_negative_zero_proportion_hashes_like_zero():
    signed = _sighting(economies=[('Industrial', 1.0), ('Refinery', -0.0)])
    plain = _sighting(economies=[('Industrial', 1.0), ('Refinery', 0.0)])
    assert [math.copysign(1, e.proportion) for e in signed.economies] == [1.0, 1.0]
    assert state_sha256(signed) == state_sha256(plain)
    assert '-0' not in signed.economies_json()
    frame = docked_frame(StationEconomies=[{'Name': '$economy_Industrial;', 'Proportion': 1.0},
                                           {'Name': '$economy_Refinery;', 'Proportion': -0.0}])
    via_wire = normalise(decode_frame(compress(frame), max_bytes=262_144))
    assert state_sha256(via_wire) == state_sha256(normalise(docked_frame(
        StationEconomies=[{'Name': '$economy_Industrial;', 'Proportion': 1.0},
                          {'Name': '$economy_Refinery;', 'Proportion': 0.0}])))


def test_a_source_that_builds_a_sighting_itself_is_still_held_to_each_field():
    for odd, reason in (({'economies': [('A', 101)]}, 'invalid_economies'), ({'services': [None]}, 'invalid_services'),
                        ({'landing_pads': {'Small': 4}}, 'incomplete_state'), ({'distance_ls': -1}, 'invalid_distance')):
        with pytest.raises(SightingRejected, match=reason):
            _sighting(**odd)
    with pytest.raises(ValueError):
        _sighting(unsaid=['station_type'])


# -- real dockings the listener refused until 23 December 2026 -------------

def real_lines(name: str) -> dict:
    lines = (ROOT / 'tests/fixtures/eddn_dockings' / name).read_text(encoding='utf-8').splitlines()
    return {line['why']: line for line in map(json.loads, lines)}


REAL = real_lines('dockings.jsonl')
NOISE = real_lines('noise.jsonl')


def real(why: str):
    frame = {**REAL, **NOISE}[why]
    return normalise_docked(frame, received_at=eddn_docked.parse_timestamp(frame['header']['gatewayTimestamp']),
                            **WINDOW)


@pytest.mark.parametrize('why', REAL)
def test_real_dockings_are_kept_with_every_share_as_the_game_wrote_it(why):
    message, s = REAL[why]['message'], real(why)
    wrote = sorted((e['Name'][len('$economy_'):-1], float(e['Proportion']))
                   for e in message.get('StationEconomies', []))
    assert [(e.name, e.proportion) for e in s.economies] == wrote
    assert s.services == tuple(sorted(set(message['StationServices'])))
    pads = message.get('LandingPads')
    assert s.landing_pads == (pads and tuple(sorted((size.lower(), count) for size, count in pads.items())))
    assert s.unsaid == {'no_pads': {'landing_pads'}, 'no_economies': {'economies'}}.get(why, frozenset())


def test_what_the_real_dockings_are():
    top = {why: max((e.proportion for e in real(why).economies), default=None) for why in REAL}
    assert top['over_one_in_orbit'] == 3.75 and top['over_one_on_the_ground'] == 1.2
    # 999% is the most the game writes: seen for four economies, and nothing above it.
    assert top['largest_share'] == 9.99
    assert len(real('nine_economies').economies) == 9
    assert [(e.name, e.proportion) for e in real('named_twice_level').economies] == [('Agri', 1.0)] * 2
    assert [e.proportion for e in real('named_twice_parts').economies] == [0.2, 0.8]


# -- real dockings that say nothing new ------------------------------------


def last_known(s):
    return sightings._Known(s.station_name, s.station_type, s.economies, s.services, s.landing_pads)


def pads_kept(before, after) -> dict:
    return dict(sightings._whole(after, last_known(before)).landing_pads)


def test_a_new_count_of_the_same_pads_is_no_change_of_the_port():
    first, *later = (real(f'pads_counted_{number}') for number in (1, 2, 3))
    assert [tuple(dict(s.landing_pads).values()) for s in (first, *later)] == [(6, 12, 7), (7, 10, 7), (7, 10, 8)]
    for one in later:
        assert one.state_sha256 != first.state_sha256
        assert sightings._whole(one, last_known(first)).state_sha256 == first.state_sha256


def test_a_size_of_pad_that_comes_or_goes_is_news_and_so_is_another_port_under_the_number():
    first, second = real('pads_counted_1'), real('pads_counted_2')
    counted = dict(second.landing_pads)
    for changes in ({'station_name': 'Test Port 10'}, {'station_type': 'SurfaceStation'}):
        assert pads_kept(replace(first, **changes), second) == counted
    for kept in ((('large', 0), ('medium', 12), ('small', 7)), None):
        assert pads_kept(replace(first, landing_pads=kept), second) == counted


@pytest.mark.parametrize('why', ['mission_place', 'rescue_ship'])
def test_a_ship_the_game_puts_up_for_a_while_is_no_station(why):
    with pytest.raises(Filtered, match='passing_place'):
        real(why)
    # A mission's by its name too, should the game take another number for it.
    frame = json.loads(json.dumps(NOISE['mission_place']))
    frame['message']['MarketID'] = 128000010
    with pytest.raises(Filtered, match='passing_place'):
        normalise_docked(frame, received_at=RECEIVED, **WINDOW)


def test_the_ship_a_system_is_claimed_with_is_kept():
    ship = docked_frame(StationName='$EXT_PANEL_ColonisationShip; Test Enterprise', StationType='SurfaceStation')
    assert normalise(ship).station_name == '$EXT_PANEL_ColonisationShip; Test Enterprise'


def test_the_states_kept_before_hash_as_they_did():
    """Or every station would get a new row for no change."""
    assert state_sha256(normalise(docked_frame())).hex() == (
        'ebf693854e4d1908083460254a1153eb20574ca7dfe021d70b34cdc3838db71d')


def test_source_specific_fields_are_enforced():
    with pytest.raises(SightingRejected, match='invalid_source_fields'):
        _sighting(body_id=3)
    with pytest.raises(SightingRejected, match='invalid_source_fields'):
        _sighting(source='spansh', software_name='EDMC')
    with pytest.raises(SightingRejected, match='invalid_source'):
        _sighting(source='journal')
    spansh = _sighting(source='spansh', body_id=3, body_name='Earth')
    assert state_sha256(spansh) != state_sha256(_sighting(source='spansh'))


# -- uploaderID privacy --------------------------------------------------


class UploaderTrap(dict):
    """A header that fails the test if uploaderID is read or the header is iterated."""

    def _guard(self, key):
        if key == 'uploaderID':
            raise AssertionError('uploaderID was read')

    def __getitem__(self, key):
        self._guard(key)
        return super().__getitem__(key)

    def get(self, key, default=None):
        self._guard(key)
        return super().get(key, default)

    def __iter__(self):
        raise AssertionError('header was iterated')

    def keys(self):
        raise AssertionError('header was iterated')

    def items(self):
        raise AssertionError('header was iterated')

    def values(self):
        raise AssertionError('header was iterated')

    def copy(self):
        raise AssertionError('header was copied')


def test_uploader_id_is_never_read_by_normalisation():
    frame = docked_frame()
    frame['header'] = UploaderTrap(frame['header'])
    sighting = normalise(frame)
    assert UPLOADER not in repr(sighting)


def test_uploader_id_is_never_read_by_decoding(monkeypatch):
    trapped = docked_frame()
    trapped['header'] = UploaderTrap(trapped['header'])

    class TrapJson:
        @staticmethod
        def loads(_data):
            return trapped

    monkeypatch.setattr(eddn_docked, 'json', TrapJson)
    decoded = decode_frame(zlib.compress(b'{}'), max_bytes=1024)
    assert set(decoded['header']) == set(eddn_docked.HEADER_ALLOWLIST)
    assert 'uploaderID' not in decoded['header']


def test_uploader_id_never_reaches_rows_logs_or_metrics(caplog):
    caplog.set_level(logging.DEBUG)
    written = []
    worker = _worker(writer=lambda batch: written.extend(batch) or WriteResult(len(batch), 0, 0))
    worker.handle(compress(docked_frame()))
    worker.handle(compress(docked_frame(StationType='FleetCarrier')))
    worker.handle(compress(docked_frame(MarketID=-1)))
    worker.handle(b'\x00garbage')
    worker.drain()
    assert len(written) == 1
    row = sightings._row(written[0], written[0].state_sha256)
    assert all(UPLOADER not in str(value) for value in row)
    assert UPLOADER not in caplog.text
    assert UPLOADER not in worker.metrics.render()


def test_package_source_never_names_uploader_id_as_a_key():
    for path in (PACKAGE / 'edfinder_observe').glob('*.py'):
        tree = ast.parse(path.read_text(encoding='utf-8'))
        for node in ast.walk(tree):
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                assert node.value.strip().casefold() not in {'uploaderid', 'uploader_id'}, path
            if isinstance(node, ast.Name | ast.Attribute | ast.arg):
                name = getattr(node, 'id', None) or getattr(node, 'attr', None) or getattr(node, 'arg', '')
                assert 'uploader' not in name.casefold(), path


# -- config --------------------------------------------------------------

DSN = 'postgresql://edfinder:secret-password@127.0.0.1:55432/edfinder'


def test_config_defaults_and_redaction():
    config = load_config({'EDDN_V3_DATABASE_URL': DSN})
    assert config.relay_url == 'tcp://eddn.edcd.io:9500'
    assert (config.flush_interval_seconds, config.flush_max_rows, config.buffer_max_rows) == (15, 500, 5000)
    assert config.max_consecutive_flush_failures == 5
    assert 'secret-password' not in repr(config)


@pytest.mark.parametrize(('env', 'message'), [
    ({}, 'EDDN_V3_DATABASE_URL'),
    ({'EDDN_V3_DATABASE_URL': 'mysql://x'}, 'EDDN_V3_DATABASE_URL'),
    ({'EDDN_V3_RELAY_URL': 'http://eddn.edcd.io:9500'}, 'EDDN_V3_RELAY_URL'),
    ({'EDDN_V3_FLUSH_MAX_ROWS': '0'}, 'EDDN_V3_FLUSH_MAX_ROWS'),
    ({'EDDN_V3_FLUSH_MAX_ROWS': '5001'}, 'EDDN_V3_FLUSH_MAX_ROWS'),
    ({'EDDN_V3_FLUSH_INTERVAL_SECONDS': 'soon'}, 'EDDN_V3_FLUSH_INTERVAL_SECONDS'),
    ({'EDDN_V3_BUFFER_MAX_ROWS': '200', 'EDDN_V3_FLUSH_MAX_ROWS': '300'}, 'EDDN_V3_BUFFER_MAX_ROWS'),
    ({'EDDN_V3_MAX_CONSECUTIVE_FLUSH_FAILURES': '0'}, 'EDDN_V3_MAX_CONSECUTIVE_FLUSH_FAILURES'),
    ({'EDDN_V3_MAX_MESSAGE_BYTES': '99999999'}, 'EDDN_V3_MAX_MESSAGE_BYTES'),
    ({'EDDN_V3_METRICS_HOST': 'example.com'}, 'EDDN_V3_METRICS_HOST'),
    ({'EDDN_V3_METRICS_HOST': '::1'}, 'EDDN_V3_METRICS_HOST'),
    ({'EDDN_V3_WATERMARK_MAX_STATIONS': '10'}, 'EDDN_V3_WATERMARK_MAX_STATIONS'),
    ({'EDDN_V3_METRICS_PORT': '80'}, 'EDDN_V3_METRICS_PORT'),
    ({'EDDN_V3_LOG_LEVEL': 'TRACE'}, 'EDDN_V3_LOG_LEVEL'),
])
def test_config_rejects_out_of_bounds_values_without_echoing_secrets(env, message):
    full = env if not env or 'EDDN_V3_DATABASE_URL' in env else {'EDDN_V3_DATABASE_URL': DSN, **env}
    with pytest.raises(ConfigError) as exc:
        load_config(full)
    assert message in str(exc.value)
    assert 'secret-password' not in str(exc.value)


def test_main_exits_2_on_bad_config(monkeypatch, capsys):
    for key in list(os.environ):
        if key.startswith('EDDN_V3_'):
            monkeypatch.delenv(key)
    assert main() == 2
    assert 'EDDN_V3_DATABASE_URL' in capsys.readouterr().err


# -- worker loop ---------------------------------------------------------


class FakeClock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


class FakeSubscriber:
    """Plays a script of frames (bytes), quiet polls (None) or errors."""

    def __init__(self, script, clock, *, step=1.0, on_exhausted=None):
        self.script = list(script)
        self.clock = clock
        self.step = step
        self.on_exhausted = on_exhausted
        self.closed = False

    def recv(self, timeout_ms):
        self.clock.now += self.step
        if not self.script:
            if self.on_exhausted:
                self.on_exhausted()
            return None
        item = self.script.pop(0)
        if isinstance(item, BaseException):
            raise item
        return item

    def close(self):
        self.closed = True


def _config(**overrides) -> WorkerConfig:
    values = {'database_url': DSN, 'flush_interval_seconds': 15.0, 'flush_max_rows': 3,
              'buffer_max_rows': 100, 'max_consecutive_flush_failures': 3,
              'recv_idle_reconnect_seconds': 30.0, 'reconnect_backoff_max_seconds': 8.0}
    values.update(overrides)
    return WorkerConfig(**values)


def _worker(*, writer, config=None, factory=None, clock=None, stop=None, waits=None):
    clock = clock or FakeClock()
    stop = stop or threading.Event()
    worker = Worker(config or _config(), subscriber_factory=factory or (lambda url: None),
                    writer=writer, metrics=Metrics(clock=lambda: clock.now), stop_event=stop,
                    clock=clock, wall_clock=lambda: RECEIVED,
                    wait=(lambda seconds: waits.append(seconds) or stop.is_set())
                    if waits is not None else None)
    return worker


def _frames(count, *, start=1):
    return [compress(docked_frame(MarketID=start + i)) for i in range(count)]


def test_flush_on_max_rows_and_on_interval():
    batches = []
    clock = FakeClock()
    worker = _worker(writer=lambda b: batches.append(list(b)) or WriteResult(len(b), 0, 0),
                     clock=clock)
    for raw in _frames(4):
        worker.handle(raw)
        worker.maybe_flush(clock.now)
    assert [len(b) for b in batches] == [3]
    assert len(worker.buffer) == 1
    clock.now += 14
    worker.maybe_flush(clock.now)
    assert len(batches) == 1
    clock.now += 2
    worker.maybe_flush(clock.now)
    assert [len(b) for b in batches] == [3, 1]
    assert worker.metrics.rows_inserted_total == 4
    assert worker.metrics.last_successful_flush_at == clock.now


def test_full_buffer_drops_oldest_and_counts_it():
    batches = []
    worker = _worker(writer=lambda b: batches.append(list(b)) or WriteResult(len(b), 0, 0),
                     config=_config(buffer_max_rows=100, flush_max_rows=100))
    for raw in _frames(103):
        worker.handle(raw)
    assert len(worker.buffer) == 100
    assert worker.metrics.buffer_dropped_total == 3
    assert worker.buffer[0].market_id == 4
    worker.drain()
    assert worker.metrics.rows_inserted_total == 100


def test_filtered_and_rejected_frames_are_counted_by_reason():
    worker = _worker(writer=lambda b: WriteResult(len(b), 0, 0))
    worker.handle(compress(docked_frame(event='Scan')))
    worker.handle(compress(docked_frame(StationType='FleetCarrier')))
    worker.handle(compress(docked_frame(MarketID=0)))
    worker.handle(b'junk')
    worker.handle(compress(docked_frame()))
    m = worker.metrics
    assert m.messages_received_total == 5
    assert m.filtered_total['event'] == 1 and m.filtered_total['fleet_carrier'] == 1
    assert m.rejected_total['invalid_market_id'] == 1 and m.rejected_total['decode'] == 1
    assert m.sightings_accepted_total == 1
    text = m.render()
    assert 'edfinder_eddn_v3_messages_filtered_total{reason="fleet_carrier"} 1' in text
    assert 'edfinder_eddn_v3_messages_rejected_total{reason="decode"} 1' in text
    assert text.count('# TYPE edfinder_eddn_v3_messages_rejected_total counter') == 1


@pytest.mark.parametrize(('schema', 'message', 'kind'), [
    ('journal/1', {'event': 'Docked'}, 'journal/1 Docked'),
    ('journal/1', {'event': 'FSDJump'}, 'journal/1 FSDJump'),
    ('journal/1', {'event': 'Location', 'Docked': False}, 'journal/1 Location'),
    ('journal/1', {'event': 'Location', 'Docked': True, 'StationType': 'Orbis'}, 'journal/1 Location at a station'),
    ('journal/1', {'event': 'Location', 'Docked': True, 'StationType': 'FleetCarrier'}, 'journal/1 Location'),
    ('commodity/3', {}, 'commodity/3'),
    ('commodity/3/test', {}, 'other'),
    ('journal/1', {'event': 'Two words"}'}, 'other'),
    ('journal/1', None, 'other'),
])
def test_what_kind_a_message_is(schema, message, kind):
    assert eddn_docked.kind_of({'$schemaRef': 'https://eddn.edcd.io/schemas/' + schema, 'message': message}) == kind


def test_every_kind_heard_is_counted_with_its_size_the_most_first_and_never_without_end():
    worker = _worker(writer=lambda b: WriteResult(len(b), 0, 0))
    jump = compress(docked_frame(event='FSDJump'))
    for raw in (compress(docked_frame()), jump, jump, b'junk'):
        worker.handle(raw)
    heard = [line for line in worker.metrics.render().splitlines() if line.startswith('edfinder_eddn_v3_messages_heard')]
    assert heard[:2] == ['edfinder_eddn_v3_messages_heard_total{kind="journal/1 FSDJump"} 2',
                         'edfinder_eddn_v3_messages_heard_total{kind="journal/1 Docked"} 1']
    assert heard[2] == f'edfinder_eddn_v3_messages_heard_bytes_total{{kind="journal/1 FSDJump"}} {2 * len(jump)}'
    for number in range(100):
        worker.metrics.heard(f'made_up/{number}', 1)
    assert len(worker.metrics.heard_total) == 61 and worker.metrics.heard_total['other'][0] == 42


class WriteBroken(RuntimeError):
    sqlstate = '57014'


def test_batch_failure_updates_metrics_health_and_trips_the_breaker(caplog):
    outcomes = [WriteBroken('boom row (secret detail)'), WriteBroken('boom'), None,
                WriteBroken('a'), WriteBroken('b'), WriteBroken('c')]

    def writer(batch):
        outcome = outcomes.pop(0)
        if outcome:
            raise outcome
        return WriteResult(len(batch), 0, 0)

    clock = FakeClock()
    worker = _worker(writer=writer, clock=clock)
    m = worker.metrics
    m.message_received()
    for raw in _frames(3):
        worker.handle(raw)
    assert worker.flush_once() is False
    assert (m.flush_failures_total, m.consecutive_flush_failures, m.flush_failed_rows_total) == (1, 1, 3)
    # The failed batch is kept, oldest first, for the next attempt.
    assert [s.market_id for s in worker.buffer] == [1, 2, 3]
    assert m.buffered_rows == 3
    assert m.last_successful_flush_at == 0.0 and m.last_flush_attempt_at == clock.now
    assert m.health(300) == (False, 'flush failing (1 consecutive)')
    assert 'secret detail' not in caplog.text and 'sqlstate=57014' in caplog.text
    assert 'edfinder_eddn_v3_flush_failures_total 1' in m.render()

    for raw in _frames(1):
        worker.handle(raw)
    assert worker.flush_once() is False
    assert m.consecutive_flush_failures == 2
    worker.handle(_frames(1)[0])
    assert worker.flush_once() is True
    assert m.consecutive_flush_failures == 0 and m.flush_failures_total == 2
    assert m.last_successful_flush_at == clock.now
    assert m.health(300) == (True, 'ok')

    for _ in range(2):
        worker.handle(_frames(1)[0])
        assert worker.flush_once() is False
    worker.handle(_frames(1)[0])
    with pytest.raises(FlushFailureThresholdExceeded):
        worker.flush_once()
    assert m.consecutive_flush_failures == 3 and m.flush_failures_total == 5


def test_failed_batch_requeue_drops_oldest_when_the_buffer_overflows():
    def writer(batch):
        raise WriteBroken('down')

    worker = _worker(writer=writer, config=_config(buffer_max_rows=100, flush_max_rows=50,
                                                   max_consecutive_flush_failures=10))
    for raw in _frames(100):
        worker.handle(raw)
    assert worker.flush_once() is False
    assert len(worker.buffer) == 100 and worker.metrics.buffer_dropped_total == 0
    for raw in _frames(30, start=101):
        worker.handle(raw)          # full buffer: oldest 30 dropped on append
    assert worker.metrics.buffer_dropped_total == 30
    assert worker.flush_once() is False
    assert [s.market_id for s in worker.buffer][:3] == [31, 32, 33]
    assert worker.buffer[-1].market_id == 130 and len(worker.buffer) == 100


def test_retried_batch_is_written_once_the_database_recovers():
    outcomes = [WriteBroken('down'), None]
    written = []

    def writer(batch):
        outcome = outcomes.pop(0)
        if outcome:
            raise outcome
        written.extend(batch)
        return WriteResult(len(batch), 0, 0)

    worker = _worker(writer=writer)
    for raw in _frames(3):
        worker.handle(raw)
    assert worker.flush_once() is False
    assert worker.flush_once() is True
    assert [s.market_id for s in written] == [1, 2, 3] and not worker.buffer


def test_quiet_relay_still_retries_until_the_breaker_trips():
    clock = FakeClock()

    def factory(url):
        return FakeSubscriber(_frames(1), clock, step=5.0)

    def writer(batch):
        raise WriteBroken('db down')

    worker = _worker(writer=writer, factory=factory, clock=clock, waits=[])
    with pytest.raises(FlushFailureThresholdExceeded):
        worker.run()
    assert worker.metrics.flush_failures_total == 3
    assert worker.metrics.messages_received_total <= 3


def test_seen_watermarks_keep_the_maximum_and_stay_bounded():
    marks = SeenWatermarks(2)
    marks.advance('eddn', 1, RECEIVED)
    marks.advance('eddn', 1, RECEIVED - timedelta(hours=1))
    assert marks.get('eddn', 1) == RECEIVED
    marks.advance('eddn', 2, RECEIVED)
    marks.get('eddn', 1)                     # touch: 2 becomes least recent
    marks.advance('spansh', 1, RECEIVED)
    assert len(marks) == 2
    assert marks.get('eddn', 2) is None and marks.get('eddn', 1) == RECEIVED
    with pytest.raises(ValueError):
        SeenWatermarks(0)


def test_failed_final_flush_on_shutdown_is_not_a_clean_exit():
    clock = FakeClock()
    stop = threading.Event()

    def factory(url):
        return FakeSubscriber(_frames(2), clock, on_exhausted=stop.set)

    def writer(batch):
        raise WriteBroken('db down during shutdown')

    worker = _worker(writer=writer, factory=factory, clock=clock, stop=stop, waits=[])
    with pytest.raises(FinalFlushFailed) as exc:
        worker.run()
    assert exc.value.lost_rows == 2
    assert worker.metrics.flush_failures_total == 1


def test_successful_final_flush_on_shutdown_returns_cleanly():
    clock = FakeClock()
    stop = threading.Event()
    written = []
    worker = _worker(writer=lambda b: written.extend(b) or WriteResult(len(b), 0, 0),
                     factory=lambda url: FakeSubscriber(_frames(2), clock, on_exhausted=stop.set),
                     clock=clock, stop=stop, waits=[])
    worker.run()
    assert len(written) == 2 and not worker.buffer


def test_zmq_subscriber_bounds_inbound_bytes_before_allocation():
    import time

    import zmq

    context = zmq.Context.instance()
    publisher = context.socket(zmq.PUB)
    publisher.setsockopt(zmq.LINGER, 0)
    port = publisher.bind_to_random_port('tcp://127.0.0.1')
    endpoint = f'tcp://127.0.0.1:{port}'
    received = []

    def pump_until_small(subscriber, seconds):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            publisher.send(b'small')
            raw = subscriber.recv(100)
            while raw is not None:
                received.append(raw)
                if raw == b'small':
                    return True
                raw = subscriber.recv(10)
        return False

    first = ZmqSubscriber(endpoint, max_message_bytes=1024)
    try:
        assert first._socket.getsockopt(zmq.MAXMSGSIZE) == 1024
        assert first._socket.getsockopt(zmq.RCVHWM) == receive_high_water_mark(1024)
        assert pump_until_small(first, 10)       # connection established
        publisher.send(b'x' * 4096)              # oversized: ZeroMQ drops the peer
        # The oversized frame is never delivered, and this socket goes quiet;
        # the worker's idle-reconnect path then builds a fresh subscriber.
        assert not pump_until_small(first, 1.5)
    finally:
        first.close()
    second = ZmqSubscriber(endpoint, max_message_bytes=1024)
    try:
        assert pump_until_small(second, 10)
    finally:
        second.close()
        publisher.close(linger=0)
    assert all(len(item) <= 1024 for item in received)


@pytest.mark.parametrize(('env', 'url'), [
    ({}, 'http://127.0.0.1:9465/healthz'),
    ({'EDDN_V3_METRICS_HOST': '0.0.0.0', 'EDDN_V3_METRICS_PORT': '9500'},
     'http://127.0.0.1:9500/healthz'),
    ({'EDDN_V3_METRICS_HOST': '10.1.2.3'}, 'http://10.1.2.3:9465/healthz'),
])
def test_healthcheck_probes_the_configured_bind_address(env, url):
    assert healthcheck.probe_url(env) == url


@pytest.mark.parametrize('env', [
    {'EDDN_V3_METRICS_HOST': 'evil.example'},
    {'EDDN_V3_METRICS_HOST': '127.0.0.1/x?'},
    {'EDDN_V3_METRICS_PORT': '80'},
    {'EDDN_V3_METRICS_PORT': '9465/../x'},
])
def test_healthcheck_refuses_anything_but_an_ipv4_host_and_integer_port(env):
    with pytest.raises(ValueError):
        healthcheck.probe_url(env)


def test_healthcheck_exit_codes(monkeypatch):
    clock = FakeClock()
    metrics = Metrics(clock=lambda: clock.now)
    server = serve_metrics(metrics, '127.0.0.1', 0, 300)
    try:
        monkeypatch.setenv('EDDN_V3_METRICS_HOST', '127.0.0.1')
        monkeypatch.setenv('EDDN_V3_METRICS_PORT', str(server.server_address[1]))
        assert healthcheck.main() == 0
        metrics.flush_failure(1)
        assert healthcheck.main() == 1
    finally:
        server.shutdown()
        server.server_close()
    assert healthcheck.main() == 1          # nothing listening


def test_health_turns_stale_when_relay_is_silent():
    clock = FakeClock()
    m = Metrics(clock=lambda: clock.now)
    assert m.health(300) == (True, 'ok')
    clock.now += 301
    assert m.health(300)[0] is False
    m.message_received()
    assert m.health(300) == (True, 'ok')


def test_relay_loop_reconnects_with_capped_backoff_and_stops_cleanly():
    clock = FakeClock()
    stop = threading.Event()
    waits: list[float] = []
    written = []
    subscribers = []
    plan = [
        ConnectionError('relay down'),
        ConnectionError('relay down'),
        'idle',          # connects, never receives, idles out
        'error',         # receives one frame then a socket error
        'frames',        # receives frames, then stop is requested
    ]

    def factory(url):
        assert url == 'tcp://eddn.edcd.io:9500'
        step = plan.pop(0)
        if isinstance(step, BaseException):
            raise step
        if step == 'idle':
            sub = FakeSubscriber([], clock, step=5.0)
        elif step == 'error':
            sub = FakeSubscriber([_frames(1, start=100)[0], OSError('reset')], clock)
        else:
            sub = FakeSubscriber(_frames(2, start=200), clock, on_exhausted=stop.set)
        subscribers.append(sub)
        return sub

    worker = _worker(writer=lambda b: written.extend(b) or WriteResult(len(b), 0, 0),
                     factory=factory, clock=clock, stop=stop, waits=waits)
    worker.run()

    assert not plan
    assert all(sub.closed for sub in subscribers)
    # Exponential from 1 s; reset after a session that received frames.
    assert waits == [1.0, 2.0, 4.0, 1.0]
    assert worker.metrics.reconnects_total == 4
    # Every accepted frame is flushed: before the reconnect wait and on stop.
    assert sorted(s.market_id for s in written) == [100, 200, 201]
    assert worker.metrics.messages_received_total == 3


def test_backoff_is_capped():
    clock = FakeClock()
    stop = threading.Event()
    waits: list[float] = []

    def factory(url):
        if len(waits) >= 6:
            stop.set()
        raise ConnectionError('down')

    worker = _worker(writer=lambda b: WriteResult(), factory=factory, clock=clock,
                     stop=stop, waits=waits, config=_config(reconnect_backoff_max_seconds=8.0))
    worker.run()
    assert waits == [1.0, 2.0, 4.0, 8.0, 8.0, 8.0]


def test_relay_loop_reraises_after_consecutive_flush_failures():
    clock = FakeClock()

    def factory(url):
        return FakeSubscriber(_frames(30), clock)

    def writer(batch):
        raise WriteBroken('db down')

    worker = _worker(writer=writer, factory=factory, clock=clock, waits=[])
    with pytest.raises(FlushFailureThresholdExceeded):
        worker.run()
    assert worker.metrics.flush_failures_total == 3


def test_postgres_writer_sets_role_and_reconnects_after_error(monkeypatch):
    events = []

    class FakeConn:
        closed = False
        autocommit = True

        def execute(self, statement, *args):
            events.append(('execute', statement.as_string(None) if hasattr(statement, 'as_string')
                           else statement))

        def close(self):
            self.closed = True
            events.append(('close',))

    def connect(dsn, **kwargs):
        events.append(('connect', kwargs['application_name'], kwargs['autocommit']))
        return FakeConn()

    calls = []

    def fake_record(conn, batch, *, seen=None):
        calls.append(len(batch))
        if len(calls) == 1:
            raise WriteBroken('x')
        return WriteResult(len(batch), 0, 0)

    monkeypatch.setattr('edfinder_observe.worker.record_sightings', fake_record)
    writer = PostgresWriter(DSN, connect=connect)
    with pytest.raises(WriteBroken):
        writer([_sighting()])
    assert writer([_sighting()]) == WriteResult(1, 0, 0)
    connects = [e for e in events if e[0] == 'connect']
    assert connects == [('connect', 'edfinder-eddn-v3-observer', True)] * 2
    executed = [e[1] for e in events if e[0] == 'execute']
    assert executed[:3] == ['SET ROLE "v3_station_observer"', "SET lock_timeout = '2s'",
                            "SET statement_timeout = '15s'"]
    assert ('close',) in events


def test_metrics_http_endpoints():
    clock = FakeClock()
    metrics = Metrics(clock=lambda: clock.now)
    server = serve_metrics(metrics, '127.0.0.1', 0, 300)
    try:
        port = server.server_address[1]
        with urllib.request.urlopen(f'http://127.0.0.1:{port}/metrics', timeout=5) as response:
            body = response.read().decode()
            assert response.status == 200
        assert 'edfinder_eddn_v3_last_successful_flush_timestamp_seconds 0.0' in body
        assert 'edfinder_eddn_v3_consecutive_flush_failures 0' in body
        with urllib.request.urlopen(f'http://127.0.0.1:{port}/healthz', timeout=5) as response:
            assert response.status == 200
            lines = response.read().decode().splitlines()
        # deploy/eddn_check.py finds the line about planets by how it starts.
        assert [line.split(':')[0] for line in lines] == ['ok', 'planets', 'stations']
        metrics.flush_failure(10)
        with pytest.raises(urllib.error.HTTPError) as exc:
            urllib.request.urlopen(f'http://127.0.0.1:{port}/healthz', timeout=5)
        exc.value.close()
        assert exc.value.code == 503
        with pytest.raises(urllib.error.HTTPError) as exc:
            urllib.request.urlopen(f'http://127.0.0.1:{port}/other', timeout=5)
        exc.value.close()
        assert exc.value.code == 404
    finally:
        server.shutdown()
        server.server_close()


def test_receive_queue_is_bounded_by_bytes_not_message_count():
    for limit in (1024, 262_144, 1_048_576):
        hwm = receive_high_water_mark(limit)
        assert hwm >= 1
        assert hwm * limit <= RECEIVE_QUEUE_BYTE_BUDGET
    assert receive_high_water_mark(262_144) == 512
    assert receive_high_water_mark(1_048_576) == 128
