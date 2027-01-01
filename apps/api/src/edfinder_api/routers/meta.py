"""Meta endpoints: health and metrics.

Anything diagnostic / non-business-logic lives here. The minimal deployment
health probe stays public; detailed status and metrics remain operator-only at
the edge or through owner authentication.
"""
from __future__ import annotations

import asyncio
import logging
import time

import asyncpg
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import PlainTextResponse

from edfinder_api import failures
from edfinder_api.config import settings
from edfinder_api.deps import get_pool
from edfinder_api.models import HealthResponse
from edfinder_api.state import metrics

log = logging.getLogger('ed_finder')

router = APIRouter(tags=['meta'])


@router.get('/api/health', response_model=HealthResponse)
async def health(pool: asyncpg.Pool = Depends(get_pool)):
    """Cheap, bounded liveness probe.

    Bounded at 2 s with `asyncio.wait_for` so a wedged pool (every
    connection held by a slow query) cannot hang the healthcheck for
    the asyncpg `command_timeout` of 5 minutes. nginx's
    `proxy_read_timeout` on /api/health is 300s and Cloudflare's edge
    timeout is ~100s, so an unbounded probe means CF returns its own
    524 to the user before nginx ever gives up — and the api container
    keeps showing (healthy) to Docker's own healthcheck because that
    runs from inside the container against localhost without going
    through any of those timeouts.

    Capping the probe at 2 s makes /api/health honest about pool
    exhaustion: if no connection is acquirable inside that window, we
    return 503 with a clear message and Docker can mark the container
    unhealthy and restart it, breaking the wedge.
    """
    async def _probe() -> None:
        async with pool.acquire() as conn:
            await conn.fetchval('SELECT 1')

    try:
        await asyncio.wait_for(_probe(), timeout=2.0)
        return HealthResponse(
            status='ok',
            database='connected',
            version=settings.app_version,
            build_sha=settings.build_sha,
        )
    except asyncio.TimeoutError:
        raise HTTPException(
            503,
            detail='database probe timed out after 2s: pool likely exhausted',
        )
    except Exception as e:
        # The reason goes to the log. The browser gets a fixed sentence: the
        # database's own words can name tables, hosts and settings.
        log.warning('health check: the database probe failed (%s: %s)', type(e).__name__, e)
        raise HTTPException(503, detail='the database could not be reached') from e


@router.get('/api/metrics', response_class=PlainTextResponse, include_in_schema=False)
async def metrics_endpoint():
    uptime = time.time() - metrics['startup_time']
    lines = [
        '# HELP ed_finder_requests_total Total HTTP requests excluding metrics scrapes',
        '# TYPE ed_finder_requests_total counter',
        f'ed_finder_requests_total {metrics["requests_total"]}',
        '# HELP ed_finder_cache_hits_total Redis cache hits',
        '# TYPE ed_finder_cache_hits_total counter',
        f'ed_finder_cache_hits_total {metrics["cache_hits"]}',
        '# HELP ed_finder_cache_misses_total Redis cache misses',
        '# TYPE ed_finder_cache_misses_total counter',
        f'ed_finder_cache_misses_total {metrics["cache_misses"]}',
        '# HELP ed_finder_cache_errors_total Redis reads and writes that failed',
        '# TYPE ed_finder_cache_errors_total counter',
        f'ed_finder_cache_errors_total {metrics.get("cache_errors", 0)}',
        '# HELP ed_finder_errors_total Total unhandled errors',
        '# TYPE ed_finder_errors_total counter',
        f'ed_finder_errors_total {metrics["errors_total"]}',
        '# HELP ed_finder_db_queries_total Total DB queries dispatched',
        '# TYPE ed_finder_db_queries_total counter',
        f'ed_finder_db_queries_total {metrics["db_queries"]}',
        '# HELP ed_finder_http_request_duration_seconds HTTP request duration excluding metrics scrapes',
        '# TYPE ed_finder_http_request_duration_seconds histogram',
    ]
    duration_count = metrics['request_duration_seconds_count']
    for upper_bound, count in metrics['request_duration_seconds_buckets'].items():
        lines.append(
            'ed_finder_http_request_duration_seconds_bucket'
            f'{{le="{upper_bound:g}"}} {count}'
        )
    lines.extend([
        'ed_finder_http_request_duration_seconds_bucket'
        f'{{le="+Inf"}} {duration_count}',
        'ed_finder_http_request_duration_seconds_sum '
        f'{metrics["request_duration_seconds_sum"]:.9f}',
        f'ed_finder_http_request_duration_seconds_count {duration_count}',
        '# HELP ed_finder_uptime_seconds Seconds since startup',
        '# TYPE ed_finder_uptime_seconds gauge',
        f'ed_finder_uptime_seconds {uptime:.0f}',
    ])
    # The API's own loops (the carrier reader, the phone messages): the Pi's
    # half-hourly check reads these lines (deploy/eddn_check.py).
    lines.extend(failures.metric_lines())
    return '\n'.join(lines) + '\n'
