"""The system-name search (`/api/local/autocomplete`), and two helpers Find by
economy's route shares with it.

The old Find of colony types (`POST /api/local/search`) lived here until
5 December 2026 (ratings rebuild, step 8). Find is now `/api/find/economy`
(`routers/find_economy.py`).

If the name search fails, the answer is RFC 7807 problem-details with HTTP
503, never a quiet fallback.
"""
import hashlib
from typing import Optional

import asyncpg
import redis.asyncio as aioredis
from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse

from edfinder_api.config import settings, limiter, log
from edfinder_api.deps import get_pool, get_redis, cache_get, cache_set
from edfinder_api.models import AutocompleteResponse

# If these imports fail the app cannot serve the name search at all — fail
# loud at startup, not at request time.
import edfinder_api.find_autocomplete as _autocomplete
import edfinder_api.find_generation as _generation

router = APIRouter(tags=['search'])

# The V3 projection replaces both canonical and legacy autocomplete readers.
# Include generation identity and the entire literal prefix in every key.
AUTOCOMPLETE_CACHE_VERSION = 'v4'


def _count_budget_ms(wait_for_count: bool) -> int:
    """How long a search's count is given: a short first wait, so the page
    is not held up by a slow count, or the whole statement time limit where
    the caller asked to wait for the count. Never more than that limit."""
    limit = settings.statement_timeout_ms
    if wait_for_count:
        return limit
    return max(1, min(settings.find_count_first_wait_ms, limit))


# ---------------------------------------------------------------------------
# Internal: RFC 7807 503 response
# ---------------------------------------------------------------------------
def _search_unavailable(detail_msg: str, *, hint: str = '') -> JSONResponse:
    """Surface a search backend failure as RFC 7807 problem-details.

    The audit's Phase 2 contract is "no silent fallback" — when the SQL
    builder raises, callers MUST be able to tell it failed (so they can
    retry, alert, or back off) instead of receiving subtly wrong data
    from a parallel implementation.
    """
    body = {
        'type':    'https://ed-finder.app/problem/search-unavailable',
        'title':   'Search backend temporarily unavailable',
        'status':  503,
        'detail':  detail_msg if settings.expose_error_detail else 'Search service is temporarily unavailable.',
        'hint':    hint or 'Retry in a few seconds; if the problem persists, check /api/health.',
    }
    return JSONResponse(status_code=503, content=body, media_type='application/problem+json')


# ---------------------------------------------------------------------------
# Autocomplete
# ---------------------------------------------------------------------------
@router.get('/api/local/autocomplete', response_model=AutocompleteResponse)
@limiter.limit('60/minute')
async def autocomplete(
    request: Request,
    q: str = '',
    limit: int = 10,
    pool: asyncpg.Pool = Depends(get_pool),
    redis: Optional[aioredis.Redis] = Depends(get_redis),
):
    if len(q) < 2:
        return {'results': []}

    try:
        # Resolve before consulting Redis, so an unpublished generation or
        # unavailable Finder product cannot be hidden by a warm cache entry.
        generation_row = await _generation.resolve_published_generation(pool)
        result_limit = max(0, min(limit, _autocomplete.AUTOCOMPLETE_RESULT_LIMIT))
        query_hash = hashlib.sha256(q.lower().encode('utf-8')).hexdigest()
        cache_key = (
            f'ac:{AUTOCOMPLETE_CACHE_VERSION}:'
            f'g{generation_row["derived_generation_id"]}:'
            f's{generation_row["publication_sequence"]}:'
            f'{result_limit}:{query_hash}'
        )
        cached = await cache_get(cache_key, redis)
        if cached:
            return cached

        results = await _autocomplete.local_db_autocomplete(q, pool, generation_row=generation_row)
    except Exception as exc:
        log.error('v3 autocomplete failed: %s', exc, exc_info=True)
        return _search_unavailable(f'autocomplete: {exc!r}',
                                    hint='Try again in a few seconds.')

    result = {'results': results[:result_limit], 'source': 'local_db'}
    await cache_set(cache_key, result, settings.ttl_autocomplete, redis)
    return result
