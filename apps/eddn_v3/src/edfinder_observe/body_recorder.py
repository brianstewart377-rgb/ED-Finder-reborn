"""Saves what the feed says about planets, beside the station sightings.

The station sightings come first. So this has its own buffer, its own
database connection and its own thread: however slowly or badly the writes
here go, the loop in ``worker`` never waits for them, never fails with them
and never restarts because of them. The worst they can do is lose planet
sightings, and every one lost is counted.
"""
from __future__ import annotations

import logging
import threading
from collections import deque
from collections.abc import Callable, Mapping, Sequence
from datetime import datetime

from .body_sightings import (
    BodyFlags,
    BodySighting,
    BodyWriteResult,
    TablesMissing,
    record_body_sightings,
)
from .config import WorkerConfig
from .eddn_bodies import body_event, normalise_body
from .eddn_docked import Filtered
from .metrics import Metrics
from .sightings import SightingRejected
from .worker import PostgresWriter, _error_label

log = logging.getLogger('edfinder_observe.bodies')

# After failed writes the next try waits longer each time, up to this.
MAX_WAIT_SECONDS = 300.0


class BodyPostgresWriter(PostgresWriter):
    """The same kind of connection as the station writer's, but its own."""

    def _record(self, batch: Sequence[BodySighting]) -> BodyWriteResult:
        return record_body_sightings(self._connection(), batch)


def _refused(exc: BaseException) -> bool:
    """The database refused the row itself (SQLSTATE 22 or 23), so trying the
    same row again cannot help."""
    return str(getattr(exc, 'sqlstate', None) or '')[:2] in ('22', '23')


class BodyRecorder:
    def __init__(self, config: WorkerConfig, *,
                 writer: Callable[[Sequence[BodySighting]], BodyWriteResult], metrics: Metrics):
        self.config = config
        self._writer = writer
        self.metrics = metrics
        self._lock = threading.Lock()
        self.buffer: deque[BodySighting] = deque()
        self._failures = 0
        self._said_missing = False
        self._thread: threading.Thread | None = None

    # -- the relay loop's side: quick, and never raises --------------------

    def offer(self, frame: Mapping[str, object], received_at: datetime) -> None:
        """Take one decoded message, if it is about a planet."""
        try:
            event = body_event(frame)
            if event is None:
                return
            self.metrics.body_message(event)
            sighting = normalise_body(frame, received_at=received_at,
                                      max_event_age=self.config.max_event_age,
                                      max_clock_skew=self.config.max_clock_skew)
        except Filtered as exc:
            self.metrics.body_skipped(exc.reason)
            return
        except SightingRejected as exc:
            self.metrics.body_rejected(exc.reason)
            return
        except Exception as exc:  # never let one message reach the station loop
            log.debug('planet message rejected: %s', _error_label(exc))
            self.metrics.body_rejected('other')
            return
        if isinstance(sighting, BodyFlags):
            self.metrics.body_walked_flag(sighting.walked)
        with self._lock:
            self.buffer.append(sighting)
        self._trim()

    def _trim(self) -> None:
        with self._lock:
            over = max(0, len(self.buffer) - self.config.buffer_max_rows)
            for _ in range(over):
                self.buffer.popleft()
            waiting = len(self.buffer)
        self.metrics.body_waiting(waiting)
        if over:
            self.metrics.body_lost('buffer_full', over)

    # -- the writing side --------------------------------------------------

    def flush(self) -> bool:
        """Write everything that is waiting. True unless a write failed."""
        while True:
            with self._lock:
                size = min(len(self.buffer), self.config.flush_max_rows)
                batch = [self.buffer.popleft() for _ in range(size)]
            if not batch:
                self.metrics.body_waiting(0)
                return True
            if not self._write(batch):
                return False

    def _write(self, batch: list[BodySighting]) -> bool:
        self.metrics.body_flush_attempt()
        parts = [batch]
        while parts:
            part = parts.pop(0)
            try:
                result = self._writer(part)
            except TablesMissing:
                self._left_out(sum(map(len, [part, *parts])))
                return True
            except Exception as exc:
                if not _refused(exc):
                    self._put_back([one for piece in [part, *parts] for one in piece])
                    self._failures += 1
                    self.metrics.body_flush_failure(self._failures)
                    log.warning('saving planet sightings failed (%s); %d failure(s) in a row; '
                                'kept to try again', _error_label(exc), self._failures)
                    return False
                if len(part) == 1:
                    log.warning('the database refused a planet sighting (%s)', _error_label(exc))
                    self.metrics.body_lost('refused', 1)
                else:
                    # One bad row must not take the others with it.
                    parts = [[one] for one in part] + parts
            else:
                self.metrics.body_flush_success(result)
        self._failures = 0
        return True

    def _left_out(self, count: int) -> None:
        self._failures = 0
        self.metrics.body_tables_missing(count)
        if not self._said_missing:
            self._said_missing = True
            log.warning('the tables of migration 042 are not there yet: planet sightings are '
                        'counted and left out until they are')

    def _put_back(self, batch: list[BodySighting]) -> None:
        """Back to the front, oldest first. If that is too many, the oldest go."""
        with self._lock:
            self.buffer.extendleft(reversed(batch))
        self._trim()

    def next_wait(self) -> float:
        interval = self.config.flush_interval_seconds
        return max(interval, min(interval * 2 ** min(self._failures, 10), MAX_WAIT_SECONDS))

    def run(self, stop: threading.Event) -> None:
        """Save every few seconds until stopped, then once more."""
        while not stop.wait(self.next_wait()):
            self.flush()
        if not self.flush():
            with self._lock:
                left = len(self.buffer)
            self.metrics.body_lost('stopped', left)
            log.warning('stopped with %d planet sighting(s) not saved', left)

    def start(self, stop: threading.Event) -> None:
        self._thread = threading.Thread(target=self.run, args=(stop,), name='planets', daemon=True)
        self._thread.start()

    def join(self, timeout: float) -> bool:
        """Wait for the last save. False if it is still going."""
        if self._thread is None:
            return True
        self._thread.join(timeout)
        return not self._thread.is_alive()
