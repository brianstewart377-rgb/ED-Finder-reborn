"""Each browser's watchlist, kept under a key that only that browser has.

The key IS the credential: 16 to 128 letters, digits, "_" or "-".
"""
import re

import asyncpg
from fastapi import APIRouter, Depends, HTTPException, Path, Request

from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.helpers import safe_coords_from_row
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(tags=['watchlist'])

_SYNC_KEY_RE = re.compile(r'^[A-Za-z0-9_-]{16,128}$')
_LEGACY_KEY  = 'legacy'   # reserved for the migration row-tag, not for clients


def _validate_sync_key(sync_key: str) -> None:
    if sync_key == _LEGACY_KEY:
        raise HTTPException(
            status_code=400,
            detail='sync_key="legacy" is reserved for migration; choose a real key.',
        )
    if not _SYNC_KEY_RE.fullmatch(sync_key):
        raise HTTPException(
            status_code=400,
            detail='sync_key must be 16-128 chars, alphanumeric + "_" or "-" only.',
        )


# ---------------------------------------------------------------------------
# /api/v2/watchlist/{sync_key}  — sync_key-scoped surface
# ---------------------------------------------------------------------------
@router.get('/api/v2/watchlist/{sync_key}')
@limiter.limit('60/minute')
async def get_watchlist(
    request: Request,
    sync_key: str = Path(..., min_length=16, max_length=128),
    pool: asyncpg.Pool = Depends(get_pool),
):
    _validate_sync_key(sync_key)
    async with pool.acquire() as conn:
        rows = await conn.fetch("""
            SELECT w.*,
                   NULL::integer AS score,
                   NULL::text AS economy_suggestion,
                   w.alert_min_score AS alert_min_development_score,
                   NULL::text AS primary_archetype,
                   NULL::text AS secondary_archetype,
                   NULL::integer AS archetype_score,
                   NULL::integer AS buildability_score,
                   NULL::integer AS purity_score
              FROM v3_private.watchlist w
             WHERE w.sync_key = $1
          ORDER BY w.added_at DESC, w.system_id64
        """, sync_key)
    return {'sync_key': sync_key, 'watchlist': [dict(r) for r in rows]}


@router.post('/api/v2/watchlist/{sync_key}/{id64}')
@limiter.limit('20/minute')
async def add_watchlist(
    request: Request,
    id64: int = Path(..., ge=1, le=9223372036854775807),
    sync_key: str = Path(..., min_length=16, max_length=128),
    pool: asyncpg.Pool = Depends(get_pool),
):
    _validate_sync_key(sync_key)
    schema = await current_generation_schema(pool)
    if schema is None:
        raise HTTPException(503, 'No published canonical generation')
    async with pool.acquire() as conn:
        # The shared resolver validates the schema identifier; values remain
        # parameterised. Saving never depends on a Finder derived build.
        sys_row = await conn.fetchrow(
            f'SELECT name, x_ly AS x, y_ly AS y, z_ly AS z '
            f'FROM {schema}.systems WHERE id64 = $1',
            id64,
        )
        if not sys_row:
            raise HTTPException(404, f'System {id64} not found')
        coords = safe_coords_from_row({'id64': id64, **dict(sys_row)})
        await conn.execute("""
            INSERT INTO v3_private.watchlist (sync_key, system_id64, name, x, y, z)
            VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (sync_key, system_id64) DO NOTHING
        """, sync_key, id64, sys_row['name'], coords['x'], coords['y'], coords['z'])
    return {'ok': True, 'sync_key': sync_key}


@router.delete('/api/v2/watchlist/{sync_key}/{id64}')
@limiter.limit('20/minute')
async def remove_watchlist(
    request: Request,
    id64: int = Path(..., ge=1, le=9223372036854775807),
    sync_key: str = Path(..., min_length=16, max_length=128),
    pool: asyncpg.Pool = Depends(get_pool),
):
    _validate_sync_key(sync_key)
    async with pool.acquire() as conn:
        await conn.execute(
            'DELETE FROM v3_private.watchlist WHERE sync_key = $1 AND system_id64 = $2',
            sync_key, id64,
        )
    return {'ok': True}
