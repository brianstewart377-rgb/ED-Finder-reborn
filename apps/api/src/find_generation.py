"""Find: the published data set every Finder read is pinned to.

A search is read from the published derived generation, and only when both
Finder products (`system_search`, `system_archetype`) are READY and
published for it; otherwise it answers 404 or 503 and says which is missing.
Moved here from local_search.py on 15 November 2026.
"""
from __future__ import annotations

from typing import Any

from typing import Final

import asyncpg
from fastapi import HTTPException

from shared_contracts.v3_system_archetype_model import (
    ARCHETYPE_VERSION,
    archetype_model_sha256,
)

# The current derived generation as an uncorrelated scalar subquery: PostgreSQL
# runs it once as an InitPlan, so even a generic plan sees the generation as a
# pseudo-constant. A ranked window over a whole generation needs this: the
# v3_app views carry derived_generation_id only through their join to the
# pointer table, and without a constant the leading index column cannot be
# skipped, so no generation-led index can supply the window ORDER BY and the
# planner sorts the entire ~198.5M-row generation (production plan-probe
# timeout, 2026-10-22). The views still apply the full PUBLISHED/READY/
# published product fence; the pin only names the same singleton row.
# (Moved here from ranking/ranking_sql.py on 5 December 2026.)
CURRENT_GENERATION_PIN: Final[str] = (
    "(SELECT pinned.derived_generation_id "
    "FROM v3_meta.current_derived_generation pinned WHERE pinned.singleton)"
)

# The colony type model this API runs. Every colony type row is written by the
# deployed model: the nightly scoring since migration 025, and a colony type
# re-score (spansh_delta.colony_types) after the model changes. So the scores'
# identity is the deployed model's, not the one recorded when the product was
# first built and published (that manifest is immutable and now only says
# which publication the rows belong to). Each row carries the version that
# wrote it; the explanation route serves only rows of this version.
DEPLOYED_ARCHETYPE_MODEL_SHA256 = archetype_model_sha256()


# The derived products a V3 Finder ranked read depends on. A generation may be
# published before either Finder product is attached, and a READY product stays
# hidden until its separate publication audit commits. Requiring both products
# to be READY and published keeps every unavailable state distinct from a valid
# search with no matches.
_REQUIRED_FINDER_PRODUCTS: frozenset[str] = frozenset({'system_search', 'system_archetype'})


async def _current_derived_generation(connection: asyncpg.Connection) -> dict[str, Any]:
    row = await connection.fetchrow('''
        SELECT c.derived_generation_id, c.publication_sequence
        FROM v3_meta.current_derived_generation c
        JOIN v3_meta.derived_generation d USING(derived_generation_id)
        WHERE d.lifecycle_state='PUBLISHED'
    ''')
    if row is None:
        raise HTTPException(404, 'No published Ratings V4 generation')

    # The v3_app views intentionally expose only published products. Inspect
    # the product rows themselves so a 503 can name whether each dependency is
    # missing, unfinished/failed, or READY but not yet published.
    products = await connection.fetch(
        '''
        SELECT product_code,
               lifecycle_state,
               published_at,
               encode(manifest_sha256, 'hex') AS archetype_manifest_sha256
        FROM v3_meta.derived_product
        WHERE derived_generation_id = $1
          AND product_code = ANY($2::text[])
        ''',
        row['derived_generation_id'],
        list(_REQUIRED_FINDER_PRODUCTS),
    )
    by_code = {product['product_code']: product for product in products}
    unavailable: list[str] = []
    for product_code in sorted(_REQUIRED_FINDER_PRODUCTS):
        product = by_code.get(product_code)
        if product is None:
            unavailable.append(f'{product_code}=MISSING')
        elif product['lifecycle_state'] != 'READY':
            unavailable.append(f'{product_code}={product["lifecycle_state"]}')
        elif product['published_at'] is None:
            unavailable.append(f'{product_code}=READY-unpublished')
    if unavailable:
        raise HTTPException(
            503,
            'Finder ranking products are not available for the published '
            f'generation ({", ".join(unavailable)}).',
        )

    archetype_product = next(
        product for product in products if product['product_code'] == 'system_archetype'
    )
    if not archetype_product['archetype_manifest_sha256']:
        raise HTTPException(
            503,
            'Finder archetype product identity is incomplete for the published generation.',
        )
    return {
        **dict(row),
        'archetype_version': ARCHETYPE_VERSION,
        'archetype_manifest_sha256': archetype_product['archetype_manifest_sha256'],
        'archetype_model_sha256': DEPLOYED_ARCHETYPE_MODEL_SHA256,
    }


async def resolve_published_generation(pool: asyncpg.Pool) -> dict[str, Any]:
    """Resolve the current PUBLISHED derived generation (id + sequence).

    Public wrapper around `_current_derived_generation` for callers (the
    search router's cache-key builder) that need the pinned generation
    *before* entering the ranked read — so a warm cache entry can never be
    served while no generation is published (404), and the cache key can be
    scoped to the exact generation the results would be computed under.
    """
    async with pool.acquire() as conn:
        return await _current_derived_generation(conn)
