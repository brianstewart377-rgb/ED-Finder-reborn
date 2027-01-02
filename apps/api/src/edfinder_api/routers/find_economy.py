"""Find by economy: ``POST /api/find/economy`` (``find_economy.py``), and
``GET /api/find/economy/system/{id64}``, one system's economies for its own
page and Compare; ``POST`` the same, by the slots a member counted there.

Ratings rebuild, build steps 5 to 7. Since step 8 (5 December 2026) it is
the only Find: the old ``/api/local/search`` is gone.

One search implementation, as for the other search routes: a request that
cannot be answered is refused (422) before the database is touched, facts
that cannot be read yet answer 503 with the reason, and any other failure
answers 503 as RFC 7807 problem details rather than a made-up page.

At most four searches run at a time over the whole site, two of them for
members only; one that finds no place in time answers 503 (``find_turns.py``).

``scope`` says where to look: near a point (the default), or across the whole
band, in the ranked lists the nightly scoring writes.
"""
import json
import time
from typing import Annotated, Optional

import asyncpg
import redis.asyncio as aioredis
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Path, Query, Request

from edfinder_api.auth import get_request_user
from edfinder_api.config import limiter, log, settings
from edfinder_api.deps import cache_get, cache_set, get_pool, get_redis, inc_metric, log_slow
import edfinder_api.find_economy as _find
from edfinder_api.find_turns import FindBusy, a_turn
from edfinder_api.models_find_economy import (
    EconomySearchRequest,
    EconomySearchResponse,
    EconomySystemRequest,
    EconomySystemResponse,
    SystemOrder,
)
from edfinder_api.models_economy import EconomyName
from edfinder_api.routers.search import _count_budget_ms, _search_unavailable

router = APIRouter(tags=['search'])

# Bump when what a kept answer holds changes.
#   v3 (2 December 2026): each result carries its card.
CACHE_VERSION = 'v3'

# What the page shows, as it stands, when no place came free (find_turns.py).
BUSY = 'Several searches are running at once. Try again in a moment.'


def _asked(economies: list[str], order: Optional[str]) -> tuple[tuple[str, ...], Optional[str]]:
    """What is asked for of one system: one economy, a pair, or nothing."""
    if not economies:
        if order is not None:
            raise HTTPException(422, 'order is for the economies that are asked for.')
        return (), None
    return _find.named_in_order(economies, order)


def _cache_key(body: dict) -> str:
    """An answer is kept for an hour under everything that shapes it. The
    facts change each night; the fill an answer was read from is in the
    answer itself (``facts``)."""
    return (f"find-economy:{CACHE_VERSION}:{_find.VERSION}:"
            f"{json.dumps(body, sort_keys=True, default=str)}")


@router.post('/api/find/economy', response_model=EconomySearchResponse)
@limiter.limit(settings.rate_limit_search)
async def find_by_economy(
    request: Request,
    req: EconomySearchRequest,
    background_tasks: BackgroundTasks,
    pool: asyncpg.Pool = Depends(get_pool),
    redis: Optional[aioredis.Redis] = Depends(get_redis),
):
    background_tasks.add_task(inc_metric, 'db_queries')
    started = time.time()
    body = {
        'scope': req.scope,
        'economies': list(req.economies),
        'order': req.order,
        'reference_coords': req.reference_coords.model_dump() if req.reference_coords else None,
        # Near a point, 100 ly where it is left out; across the band there is none.
        'radius_ly': (_find.RADIUS_DEFAULT_LY if req.radius_ly is None and req.scope == _find.SCOPE_NEAR
                      else req.radius_ly),
        'reach_ly': req.reach_ly,
        'body_filters': req.body_filters.model_dump(exclude_none=True) if req.body_filters else {},
        'claimable': req.claimable,
        'size': req.size,
        'from': req.from_,
    }
    # 422 before any database access.
    _find.prepare(body)
    cache_key = _cache_key(body)
    cached = await cache_get(cache_key, redis)
    if cached:
        return cached

    async def is_a_member() -> bool:
        return await get_request_user(request) is not None

    try:
        async with a_turn(is_a_member):
            result = await _find.answer(
                body, pool, count_budget_ms=_count_budget_ms(req.wait_for_count))
    except FindBusy as exc:
        raise HTTPException(503, BUSY, headers={'Retry-After': '5'}) from exc
    except HTTPException:
        raise
    except Exception as exc:
        log.error('find_economy.answer failed: type=%s repr=%r sqlstate=%s',
                  type(exc).__name__, exc, getattr(exc, 'sqlstate', None), exc_info=True)
        return _search_unavailable(
            f'find by economy: {type(exc).__name__}: {exc}',
            hint='Search a smaller distance; if it keeps happening, retry shortly.')
    # An answer whose matches were not counted is not kept: the next asking
    # (the page's own follow-up for the count) must reach the database.
    if result['total_is_counted']:
        await cache_set(cache_key, result, settings.ttl_search, redis)
    background_tasks.add_task(log_slow, 'find_economy', (time.time() - started) * 1000)
    return result


SystemId = Annotated[int, Path(ge=0, le=9_223_372_036_854_775_807)]


async def _one_system(id64: int, pool: asyncpg.Pool, background_tasks: BackgroundTasks, **asked):
    """The answer, or 503 in Find's own words where it cannot be given."""
    started = time.time()
    try:
        result = await _find.system_answer(id64, pool, **asked)
    except HTTPException:
        raise
    except Exception as exc:
        log.error('find_economy.system_answer failed: type=%s repr=%r sqlstate=%s',
                  type(exc).__name__, exc, getattr(exc, 'sqlstate', None), exc_info=True)
        return _search_unavailable(
            f'find by economy, one system: {type(exc).__name__}: {exc}',
            hint='If it keeps happening, retry shortly.')
    background_tasks.add_task(log_slow, 'find_economy_system', (time.time() - started) * 1000)
    return result


@router.get('/api/find/economy/system/{id64}', response_model=EconomySystemResponse)
@limiter.limit('120/minute')
async def find_economy_system(
    request: Request,
    background_tasks: BackgroundTasks,
    id64: SystemId,
    economies: Annotated[list[EconomyName], Query(default_factory=list, max_length=2)],
    order: Optional[SystemOrder] = None,
    pool: asyncpg.Pool = Depends(get_pool),
    redis: Optional[aioredis.Redis] = Depends(get_redis),
):
    """Every economy a body of the system suits, strongest first: 404 for a
    system Find keeps no facts for (beyond 500 ly of inhabited space). With
    ``economies`` and ``order``, as a search has them, also the card that
    search has of this system."""
    background_tasks.add_task(inc_metric, 'db_queries')
    # 422 before any database access.
    named, order = _asked(economies, order)
    # Kept for an hour, as a search's answer is.
    cache_key = f"find-economy-system:{CACHE_VERSION}:where-1:{_find.VERSION}:{id64}"
    if named:
        cache_key += f":{'+'.join(named)}:{order}"
    cached = await cache_get(cache_key, redis)
    if cached:
        return cached
    result = await _one_system(id64, pool, background_tasks, economies=named, order=order)
    if isinstance(result, dict):
        await cache_set(cache_key, result, settings.ttl_search, redis)
    return result


@router.post('/api/find/economy/system/{id64}', response_model=EconomySystemResponse)
@limiter.limit('120/minute')
async def find_economy_system_by_counts(
    request: Request,
    background_tasks: BackgroundTasks,
    id64: SystemId,
    req: EconomySystemRequest,
    pool: asyncpg.Pool = Depends(get_pool),
):
    """The same, by the ground slots a member counted there in the game: the
    best body for an economy may then be another one. Kept nowhere."""
    background_tasks.add_task(inc_metric, 'db_queries')
    named, order = _asked(req.economies, req.order)
    return await _one_system(id64, pool, background_tasks,
                             economies=named, order=order, counts=req.ground_slots)
