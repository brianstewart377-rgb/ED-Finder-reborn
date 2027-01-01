"""Process metrics, liveness and the small /metrics + /healthz HTTP server.

Liveness follows the #864 pattern from apps/api/src/ingest/eddn_client.py:
the last-successful-flush timestamp only moves on a successful flush, a failed
flush is counted and never advances it, and the consecutive-failure count
resets on the next success. /healthz turns unhealthy while any flush failure
is outstanding or the relay has been silent for longer than the stale window.

The sightings of planets (body_recorder) are counted apart and never change
/healthz's verdict: an unhealthy listener is restarted, and that would take
the station sightings down with them. /healthz says how they are on a second
line instead, which deploy/eddn_check.py reads and reports. A third line says
how many dockings were kept and how many were refused: for five weeks two in
five were refused and only a counter nobody read said so. It begins with FAILING
where something that is saved beside the dockings has not been for a quarter of an
hour, which the same script reads: that was such a counter too.
"""
from __future__ import annotations

import threading
import time
from collections.abc import Callable, Iterable
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

FILTER_REASONS = ('schema', 'event', 'fleet_carrier', 'passing_place', 'legacy')
# Kinds of message counted by name; the feed has about 25. More are "other".
MAX_KINDS = 60
REJECT_REASONS = (
    'decode', 'oversize', 'invalid_message', 'invalid_timestamp', 'invalid_market_id',
    'invalid_system_id64', 'invalid_system_name', 'invalid_station_name',
    'invalid_station_type', 'invalid_economies', 'invalid_services', 'invalid_landing_pads',
    'invalid_body', 'invalid_distance', 'invalid_header', 'invalid_source',
    'invalid_source_fields', 'incomplete_state', 'other',
)
# What a docking may be kept without (sightings.SPARE_FIELDS).
UNSAID_FIELDS = ('economies', 'services', 'landing_pads')
BODY_EVENTS = ('Scan', 'SAASignalsFound', 'FSSBodySignals', 'CodexEntry', 'ScanOrganic')
BODY_SKIP_REASONS = ('legacy', 'not_a_planet', 'not_landable', 'no_atmosphere', 'no_flags',
                     'no_life', 'not_life', 'unreliable_sample')
BODY_REJECT_REASONS = (
    'invalid_timestamp', 'invalid_system_id64', 'invalid_body', 'invalid_header',
    'invalid_flag', 'invalid_scan_type', 'invalid_signals', 'invalid_species', 'invalid_position',
    'other',
)
# What became of a message that a ship came near a station on the ground.
APPROACH_RESULTS = ('known', 'looked_up', 'no_market', 'legacy', 'rejected')
# What became of a station's market ("not_yet": migration 061 or the list of goods is not there).
MARKET_RESULTS = ('read', 'not_yet', 'carrier', 'no_station', 'legacy', 'rejected')
# What became of an arrival in a system ("elsewhere": on no member's list, "not_yet": migration 062 is not there).
ARRIVAL_RESULTS = ('read', 'elsewhere', 'not_yet', 'nobody_there', 'legacy', 'rejected')
BODY_LOST_REASONS = ('no_tables', 'buffer_full', 'refused', 'stopped')
BODY_TABLES = ('body_flag_sighting', 'body_signal_sighting', 'codex_sighting')
# Planet sightings that have waited this long with no write even tried: the
# thread that saves them is no longer running.
BODY_STUCK_SECONDS = 900.0
# What is saved beside the dockings (station_seen, market_seen, system_seen), as the third
# line names it. Each may fail with the dockings saved and well, and is tried again with the
# next ones, some seconds later. Tried in vain so often, and for this long, it does not mend
# by itself.
WHEN_SEEN, IN_STOCK, WHO_RUNS = 'when each was last seen', 'what each has in stock', "who runs members' systems"
NOT_SAVED_SECONDS, NOT_SAVED_TRIES = 900.0, 3


class Metrics:
    def __init__(self, clock: Callable[[], float] = time.time):
        self._clock = clock
        self._lock = threading.Lock()
        self.started_at = clock()
        self.messages_received_total = 0
        # Every kind of message on the feed, read or not: [how many, bytes].
        self.heard_total: dict[str, list[int]] = {}
        self.sightings_accepted_total = 0
        self.filtered_total = dict.fromkeys(FILTER_REASONS, 0)
        self.rejected_total = dict.fromkeys(REJECT_REASONS, 0)
        self.buffer_dropped_total = 0
        self.buffered_rows = 0
        self.flushes_total = 0
        self.flush_failures_total = 0
        self.consecutive_flush_failures = 0
        self.flush_failed_rows_total = 0
        self.rows_inserted_total = 0
        self.rows_unchanged_total = 0
        self.rows_stale_total = 0
        self.rows_incomplete_total = 0
        self.fields_unsaid_total = dict.fromkeys(UNSAID_FIELDS, 0)
        self.economies_not_taken_total = 0
        # Whether the last batch had economies the table did not take.
        self.economies_not_taken = False
        # The rows of station_seen (migration 055).
        self.seen_rows_written_total = 0
        self.seen_failures_total = 0
        self.seen_no_table = False
        self.approaches_total = dict.fromkeys(APPROACH_RESULTS, 0)
        # The rows of market_seen (migration 061).
        self.markets_total = dict.fromkeys(MARKET_RESULTS, 0)
        self.market_rows_written_total = 0
        self.markets_unknown_total = 0
        self.market_failures_total = 0
        self.markets_no_table = False
        # The columns for mined goods (migration 070) are not there, or the site's list lacks one of the goods.
        self.mined_no_columns = False
        self.mined_no_list = False
        # The rows of system_seen (migration 062).
        self.arrivals_total = dict.fromkeys(ARRIVAL_RESULTS, 0)
        self.system_rows_written_total = 0
        self.system_failures_total = 0
        self.systems_no_table = False
        # What of those three has failed since it was last saved: its first and its last
        # failure, how many in a row, and whether the last one's rows are gone.
        self.in_vain: dict[str, tuple[float, float, int, bool]] = {}
        self.reconnects_total = 0
        self.last_message_received_at = 0.0
        self.last_flush_attempt_at = 0.0
        self.last_successful_flush_at = 0.0
        self.body_messages_total = dict.fromkeys(BODY_EVENTS, 0)
        self.body_skipped_total = dict.fromkeys(BODY_SKIP_REASONS, 0)
        self.body_rejected_total = dict.fromkeys(BODY_REJECT_REASONS, 0)
        self.body_lost_total = dict.fromkeys(BODY_LOST_REASONS, 0)
        self.body_walked_flags_total = {'true': 0, 'false': 0, 'missing': 0}
        self.body_rows_total = dict.fromkeys(BODY_TABLES, 0)
        self.body_repeated_total = 0
        self.body_walked_contradicted_total = 0
        self.body_buffered_rows = 0
        self.body_flush_failures_total = 0
        self.body_consecutive_flush_failures = 0
        self.body_no_tables = False
        self.body_last_flush_attempt_at = 0.0
        self.body_last_successful_flush_at = 0.0

    # -- recording ---------------------------------------------------------

    def message_received(self) -> None:
        with self._lock:
            self.messages_received_total += 1
            self.last_message_received_at = self._clock()

    def heard(self, kind: str, size: int) -> None:
        with self._lock:
            if kind not in self.heard_total and len(self.heard_total) >= MAX_KINDS:
                kind = 'other'
            count = self.heard_total.setdefault(kind, [0, 0])
            count[0] += 1
            count[1] += size

    def filtered(self, reason: str) -> None:
        with self._lock:
            key = reason if reason in self.filtered_total else 'event'
            self.filtered_total[key] += 1

    def rejected(self, reason: str) -> None:
        with self._lock:
            key = reason if reason in self.rejected_total else 'other'
            self.rejected_total[key] += 1

    def accepted(self, unsaid: Iterable[str] = ()) -> None:
        with self._lock:
            self.sightings_accepted_total += 1
            for field in unsaid:
                self.fields_unsaid_total[field] += 1

    def buffer_state(self, rows: int, dropped: int = 0) -> None:
        with self._lock:
            self.buffered_rows = rows
            self.buffer_dropped_total += dropped

    def reconnected(self) -> None:
        with self._lock:
            self.reconnects_total += 1

    def flush_attempt(self) -> None:
        with self._lock:
            self.last_flush_attempt_at = self._clock()

    def flush_success(self, inserted: int, unchanged: int, stale: int,
                      incomplete: int = 0, economies_not_taken: int = 0) -> None:
        with self._lock:
            self.flushes_total += 1
            self.rows_inserted_total += inserted
            self.rows_unchanged_total += unchanged
            self.rows_stale_total += stale
            self.rows_incomplete_total += incomplete
            self.economies_not_taken_total += economies_not_taken
            self.economies_not_taken = economies_not_taken > 0
            self.consecutive_flush_failures = 0
            self.last_successful_flush_at = self._clock()

    def flush_failure(self, rows: int) -> int:
        with self._lock:
            self.flush_failures_total += 1
            self.flush_failed_rows_total += rows
            self.consecutive_flush_failures += 1
            return self.consecutive_flush_failures

    def _not_saved(self, what: str, dropped: bool) -> None:
        now = self._clock()
        first, _, tries, _ = self.in_vain.get(what, (now, now, 0, False))
        self.in_vain[what] = first, now, tries + 1, dropped

    def _saved(self, what: str, rows: int | None) -> None:
        """A write that went well is the end of it, and so is a table that is not there yet. But
        where the rows that failed were dropped the next write has nothing in it, and that it went
        well shows nothing: then only a row that is written ends it."""
        if rows != 0 or not self.in_vain.get(what, (0.0, 0.0, 0, False))[3]:
            self.in_vain.pop(what, None)

    def seen_saved(self, rows: int | None) -> None:
        with self._lock:
            self._saved(WHEN_SEEN, rows)
            self.seen_no_table = rows is None
            self.seen_rows_written_total += rows or 0

    def approach(self, result: str) -> None:
        with self._lock:
            self.approaches_total[result if result in self.approaches_total else 'rejected'] += 1

    def seen_failed(self, dropped: bool) -> None:
        with self._lock:
            self.seen_failures_total += 1
            self._not_saved(WHEN_SEEN, dropped)

    def market(self, result: str) -> None:
        with self._lock:
            self.markets_total[result if result in self.markets_total else 'rejected'] += 1

    def mined_kept(self, columns: bool, listed: bool) -> None:
        """Whether what stations pay for mined goods can be saved: the columns are there, and every good is on the list."""
        with self._lock:
            self.mined_no_columns = not columns
            self.mined_no_list = columns and not listed

    def markets_saved(self, rows: int | None, unknown: int) -> None:
        with self._lock:
            self._saved(IN_STOCK, rows)
            self.markets_no_table = rows is None
            self.market_rows_written_total += rows or 0
            self.markets_unknown_total += unknown

    def markets_failed(self, dropped: bool) -> None:
        with self._lock:
            self.market_failures_total += 1
            self._not_saved(IN_STOCK, dropped)

    def arrival(self, result: str) -> None:
        with self._lock:
            self.arrivals_total[result if result in self.arrivals_total else 'rejected'] += 1

    def arrivals_saved(self, rows: int | None) -> None:
        with self._lock:
            self._saved(WHO_RUNS, rows)
            self.systems_no_table = rows is None
            self.system_rows_written_total += rows or 0

    def arrivals_failed(self, dropped: bool) -> None:
        with self._lock:
            self.system_failures_total += 1
            self._not_saved(WHO_RUNS, dropped)

    # -- recording what is said about planets ------------------------------

    def body_message(self, event: str) -> None:
        with self._lock:
            self.body_messages_total[event] += 1

    def body_skipped(self, reason: str) -> None:
        with self._lock:
            self.body_skipped_total[reason] += 1

    def body_rejected(self, reason: str) -> None:
        with self._lock:
            key = reason if reason in self.body_rejected_total else 'other'
            self.body_rejected_total[key] += 1

    def body_walked_flag(self, walked: bool | None) -> None:
        with self._lock:
            self.body_walked_flags_total[
                'missing' if walked is None else 'true' if walked else 'false'] += 1

    def body_waiting(self, rows: int) -> None:
        with self._lock:
            self.body_buffered_rows = rows

    def body_lost(self, reason: str, rows: int) -> None:
        with self._lock:
            self.body_lost_total[reason] += rows

    def body_flush_attempt(self) -> None:
        with self._lock:
            self.body_last_flush_attempt_at = self._clock()

    def body_tables_missing(self, rows: int) -> None:
        with self._lock:
            self.body_no_tables = True
            self.body_consecutive_flush_failures = 0
            self.body_lost_total['no_tables'] += rows

    def body_flush_failure(self, consecutive: int) -> None:
        with self._lock:
            self.body_flush_failures_total += 1
            self.body_consecutive_flush_failures = consecutive

    def body_flush_success(self, result) -> None:
        with self._lock:
            self.body_rows_total['body_flag_sighting'] += result.flags_written
            self.body_rows_total['body_signal_sighting'] += result.signals_written
            self.body_rows_total['codex_sighting'] += result.species_written
            self.body_repeated_total += result.repeated
            self.body_walked_contradicted_total += result.walked_contradicted
            self.body_no_tables = False
            self.body_consecutive_flush_failures = 0
            self.body_last_successful_flush_at = self._clock()

    # -- reading -----------------------------------------------------------

    def planets(self) -> str:
        """How the planet sightings are, in one line of counts since the start."""
        with self._lock:
            now = self._clock()
            lost = sum(self.body_lost_total.values())
            tried = self.body_last_flush_attempt_at or self.started_at
            if self.body_consecutive_flush_failures:
                state = f'FAILING ({self.body_consecutive_flush_failures} failed writes in a row)'
            elif self.body_buffered_rows and now - tried > BODY_STUCK_SECONDS:
                state = 'FAILING (nothing has tried to save them for over 15 minutes)'
            elif self.body_no_tables:
                state = 'waiting for migration 042'
            elif self.body_last_successful_flush_at:
                state = f'recording, last saved {now - self.body_last_successful_flush_at:.0f} s ago'
            else:
                state = 'nothing to save yet'
            rows, walked = self.body_rows_total, self.body_walked_flags_total
            return (f'planets: {state}. Since the start: {rows["body_flag_sighting"]} flag, '
                    f'{rows["body_signal_sighting"]} life-signal and {rows["codex_sighting"]} species '
                    f'rows added; {lost} sightings lost or left out; {self.body_buffered_rows} waiting. '
                    f'Scans kept said walked {walked["true"]}, not walked {walked["false"]}, '
                    f'nothing {walked["missing"]}.')

    def stations(self) -> str:
        """How the station sightings are, in one line of counts since the start. What is saved
        beside them and has failed for long comes first: deploy/eddn_check.py goes by it."""
        with self._lock:
            failing = [f'{what} has not been saved for {(last - first) / 60:.0f} minutes ({tries} tries in a row)'
                       for what, (first, last, tries, _) in self.in_vain.items()
                       if tries >= NOT_SAVED_TRIES and last - first >= NOT_SAVED_SECONDS]
            line = 'stations: ' + (f'FAILING: {"; ".join(failing)}. ' if failing else '')
            line += (f'{self.sightings_accepted_total} dockings read and '
                    f'{sum(self.rejected_total.values())} refused since the start.')
            if self.economies_not_taken:
                line += ' Shares over 100% are left out: waiting for migration 052.'
            if self.seen_no_table:
                line += ' When each was last seen is not kept: waiting for migration 055.'
            if self.markets_no_table:
                line += ' What each has in stock is not kept: waiting for migration 061.'
            elif self.mined_no_columns:
                line += ' What each pays for mined goods is not kept: waiting for migration 070.'
            elif self.mined_no_list:
                line += " What each pays for mined goods is not kept: one of them is missing from the site's list of goods."
            if self.systems_no_table:
                line += " Who runs members' systems is not kept: waiting for migration 062."
            return line

    def health(self, stale_seconds: float) -> tuple[bool, str]:
        with self._lock:
            now = self._clock()
            if self.consecutive_flush_failures:
                return False, f'flush failing ({self.consecutive_flush_failures} consecutive)'
            reference = self.last_message_received_at or self.started_at
            if now - reference > stale_seconds:
                return False, 'no relay message within the stale window'
            return True, 'ok'

    def render(self) -> str:
        with self._lock:
            lines: list[str] = []
            described: set[str] = set()

            def emit(name: str, kind: str, help_text: str, value: float,
                     labels: str = '') -> None:
                if name not in described:
                    described.add(name)
                    lines.append(f'# HELP {name} {help_text}')
                    lines.append(f'# TYPE {name} {kind}')
                lines.append(f'{name}{labels} {value}')

            p = 'edfinder_eddn_v3_'
            emit(p + 'messages_received_total', 'counter', 'Relay frames received.',
                 self.messages_received_total)
            most_first = sorted(self.heard_total.items(), key=lambda item: (-item[1][0], item[0]))
            for kind, (count, _) in most_first:
                emit(p + 'messages_heard_total', 'counter', 'Messages by kind, read or not.',
                     count, f'{{kind="{kind}"}}')
            for kind, (_, size) in most_first:
                emit(p + 'messages_heard_bytes_total', 'counter',
                     'Size of those messages as they arrive (compressed).', size, f'{{kind="{kind}"}}')
            emit(p + 'sightings_accepted_total', 'counter', 'Docked sightings buffered for writing.',
                 self.sightings_accepted_total)
            for reason, value in self.filtered_total.items():
                emit(p + 'messages_filtered_total', 'counter', 'Frames ignored by design.',
                     value, f'{{reason="{reason}"}}')
            for reason, value in self.rejected_total.items():
                emit(p + 'messages_rejected_total', 'counter', 'Frames failing validation.',
                     value, f'{{reason="{reason}"}}')
            for field, value in self.fields_unsaid_total.items():
                emit(p + 'fields_unsaid_total', 'counter',
                     'Dockings kept without a field they did not give in a form that can be read.',
                     value, f'{{field="{field}"}}')
            emit(p + 'economies_not_taken_total', 'counter',
                 'Dockings kept without their economies, which the table does not take.',
                 self.economies_not_taken_total)
            emit(p + 'buffer_rows', 'gauge', 'Sightings waiting to be flushed.', self.buffered_rows)
            emit(p + 'buffer_dropped_total', 'counter', 'Oldest sightings dropped on a full buffer.',
                 self.buffer_dropped_total)
            emit(p + 'flushes_total', 'counter', 'Successful batch flushes.', self.flushes_total)
            emit(p + 'flush_failures_total', 'counter', 'Failed batch flushes.',
                 self.flush_failures_total)
            emit(p + 'consecutive_flush_failures', 'gauge',
                 'Flush failures since the last success.', self.consecutive_flush_failures)
            emit(p + 'flush_failed_rows_total', 'counter', 'Sightings in failed batches.',
                 self.flush_failed_rows_total)
            emit(p + 'rows_inserted_total', 'counter', 'State-change rows written.',
                 self.rows_inserted_total)
            emit(p + 'rows_unchanged_total', 'counter', 'Sightings matching the current state.',
                 self.rows_unchanged_total)
            emit(p + 'rows_stale_total', 'counter', 'Sightings older than the current state.',
                 self.rows_stale_total)
            emit(p + 'rows_incomplete_total', 'counter',
                 'Sightings of a station not known yet that did not say its services.',
                 self.rows_incomplete_total)
            for result, value in self.approaches_total.items():
                emit(p + 'approaches_total', 'counter',
                     'Messages that a ship came near a station on the ground, by what became of them.',
                     value, f'{{result="{result}"}}')
            emit(p + 'seen_rows_written_total', 'counter', 'Rows of station_seen written or moved on.',
                 self.seen_rows_written_total)
            emit(p + 'seen_failures_total', 'counter', 'Batches whose rows of station_seen were not saved.',
                 self.seen_failures_total)
            for result, value in self.markets_total.items():
                emit(p + 'markets_total', 'counter', "Stations' markets heard, by what became of them.",
                     value, f'{{result="{result}"}}')
            emit(p + 'market_rows_written_total', 'counter', 'Rows of market_seen written or written over.',
                 self.market_rows_written_total)
            emit(p + 'markets_unknown_total', 'counter',
                 'Markets left out because no docking says that the place is a station.', self.markets_unknown_total)
            emit(p + 'market_failures_total', 'counter', 'Batches whose rows of market_seen were not saved.',
                 self.market_failures_total)
            for result, value in self.arrivals_total.items():
                emit(p + 'arrivals_total', 'counter', 'Arrivals in a system heard, by what became of them.',
                     value, f'{{result="{result}"}}')
            emit(p + 'system_rows_written_total', 'counter', 'Rows of system_seen written or written over.',
                 self.system_rows_written_total)
            emit(p + 'system_failures_total', 'counter', 'Batches whose rows of system_seen were not saved.',
                 self.system_failures_total)
            emit(p + 'reconnects_total', 'counter', 'Relay reconnects.', self.reconnects_total)
            emit(p + 'last_message_received_timestamp_seconds', 'gauge',
                 'Unix time of the last relay frame (0 = never).', self.last_message_received_at)
            emit(p + 'last_flush_attempt_timestamp_seconds', 'gauge',
                 'Unix time a non-empty flush last started (0 = never).', self.last_flush_attempt_at)
            emit(p + 'last_successful_flush_timestamp_seconds', 'gauge',
                 'Unix time of the last successful flush (0 = never).', self.last_successful_flush_at)
            for event, value in self.body_messages_total.items():
                emit(p + 'body_messages_total', 'counter', 'Messages about planets received.',
                     value, f'{{event="{event}"}}')
            for reason, value in self.body_skipped_total.items():
                emit(p + 'body_messages_skipped_total', 'counter',
                     'Messages about planets ignored by design.', value, f'{{reason="{reason}"}}')
            for reason, value in self.body_rejected_total.items():
                emit(p + 'body_messages_rejected_total', 'counter',
                     'Messages about planets failing validation.', value, f'{{reason="{reason}"}}')
            for said, value in self.body_walked_flags_total.items():
                emit(p + 'body_scans_kept_total', 'counter',
                     'Scans of landable planets with an atmosphere, by what they said of footfall.',
                     value, f'{{walked="{said}"}}')
            for table, value in self.body_rows_total.items():
                emit(p + 'body_rows_inserted_total', 'counter', 'Rows written about planets.',
                     value, f'{{table="{table}"}}')
            emit(p + 'body_repeated_total', 'counter', 'Planet sightings that said nothing new.',
                 self.body_repeated_total)
            emit(p + 'body_walked_contradicted_total', 'counter',
                 'Scans saying "not walked" of a planet known to be walked on (not kept).',
                 self.body_walked_contradicted_total)
            for reason, value in self.body_lost_total.items():
                emit(p + 'body_lost_total', 'counter', 'Planet sightings not saved.',
                     value, f'{{reason="{reason}"}}')
            emit(p + 'body_buffer_rows', 'gauge', 'Planet sightings waiting to be saved.',
                 self.body_buffered_rows)
            emit(p + 'body_flush_failures_total', 'counter', 'Failed writes of planet sightings.',
                 self.body_flush_failures_total)
            emit(p + 'body_last_successful_flush_timestamp_seconds', 'gauge',
                 'Unix time planet sightings were last saved (0 = never).',
                 self.body_last_successful_flush_at)
            return '\n'.join(lines) + '\n'


def serve_metrics(metrics: Metrics, host: str, port: int,
                  stale_seconds: float) -> ThreadingHTTPServer:
    """Start /metrics and /healthz on a daemon thread; returns the server."""

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802 (http.server API)
            if self.path == '/metrics':
                status, body = 200, metrics.render()
                content_type = 'text/plain; version=0.0.4; charset=utf-8'
            elif self.path == '/healthz':
                healthy, reason = metrics.health(stale_seconds)
                status, body = (200 if healthy else 503), f'{reason}\n{metrics.planets()}\n{metrics.stations()}\n'
                content_type = 'text/plain; charset=utf-8'
            else:
                status, body, content_type = 404, 'not found\n', 'text/plain; charset=utf-8'
            payload = body.encode('utf-8')
            self.send_response(status)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, format: str, *args: object) -> None:
            return  # no per-request access log

    server = ThreadingHTTPServer((host, port), Handler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, name='metrics-http', daemon=True)
    thread.start()
    return server
