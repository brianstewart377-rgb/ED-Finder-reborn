"""Entry point: ``python -m edfinder_observe``.

Exit codes: 0 after SIGTERM/SIGINT and a successful final flush; 2 for
invalid configuration; 3 when the flush breaker trips (N consecutive failed
flushes), so the container supervisor restarts the worker; 4 when shutdown
could not flush the buffered sightings (they are lost).
"""
from __future__ import annotations

import logging
import signal
import sys
import threading

from .body_recorder import BodyPostgresWriter, BodyRecorder
from .config import ConfigError, load_config
from .market_seen import MarketSeen
from .metrics import Metrics, serve_metrics
from .sightings import SeenWatermarks
from .station_seen import StationSeen
from .system_seen import SystemSeen
from .worker import (
    FinalFlushFailed,
    FlushFailureThresholdExceeded,
    PostgresWriter,
    Worker,
    ZmqSubscriber,
)

log = logging.getLogger('edfinder_observe')

# How long a stop waits for the last planet sightings. The station sightings
# have been saved by then; Docker allows 30 s in all (deploy/pi/eddn.yml).
PLANETS_STOP_SECONDS = 8.0


def main() -> int:
    try:
        config = load_config()
    except ConfigError as exc:
        print(f'edfinder_observe: configuration error: {exc}', file=sys.stderr)
        return 2
    logging.basicConfig(level=config.log_level,
                        format='%(asctime)s %(levelname)s %(name)s %(message)s')

    stop = threading.Event()

    def request_stop(signum: int, _frame: object) -> None:
        log.info('signal %d received; stopping after a final flush', signum)
        stop.set()

    signal.signal(signal.SIGTERM, request_stop)
    signal.signal(signal.SIGINT, request_stop)

    metrics = Metrics()
    server = serve_metrics(metrics, config.metrics_host, config.metrics_port,
                           config.health_stale_seconds)
    window = {'max_event_age': config.max_event_age, 'max_clock_skew': config.max_clock_skew}
    last_seen, markets, systems = StationSeen(metrics, **window), MarketSeen(metrics, **window), SystemSeen(metrics, **window)
    writer = PostgresWriter(config.database_url,
                            seen=SeenWatermarks(config.watermark_max_stations),
                            last_seen=last_seen, markets=markets, systems=systems)
    planets_writer = BodyPostgresWriter(config.database_url)
    planets = BodyRecorder(config, writer=planets_writer, metrics=metrics)
    planets.start(stop)
    worker = Worker(
        config,
        subscriber_factory=lambda url: ZmqSubscriber(
            url, max_message_bytes=config.max_message_bytes),
        writer=writer, metrics=metrics, stop_event=stop, planets=planets, approaches=last_seen, markets=markets,
        systems=systems)
    try:
        worker.run()
        return 0
    except FlushFailureThresholdExceeded as exc:
        log.error('write path unhealthy, exiting for restart: %s', exc)
        return 3
    except FinalFlushFailed as exc:
        log.error('%s', exc)
        return 4
    finally:
        stop.set()          # also when the station loop ended by itself
        if planets.join(PLANETS_STOP_SECONDS):
            planets_writer.close()
        else:
            log.warning('the last planet sightings were still being saved at the stop')
        server.shutdown()
        writer.close()


if __name__ == '__main__':
    sys.exit(main())
