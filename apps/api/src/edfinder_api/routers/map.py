"""The galaxy map's stars: the ones around the system in view.

The map's other addresses (regions, cluster hulls, the density map and the
timeline) were removed on 15 November 2026, and the sample of the whole galaxy
for a very wide view on 23 December 2026: no page of the site asked for them.
Git history keeps them.
"""
import itertools
import math
from typing import Any, Optional

import asyncpg
import redis.asyncio as aioredis
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse

from edfinder_api.config import settings, limiter
from edfinder_api.deps import get_pool, get_redis, cache_get, cache_set
from edfinder_api.exobiology.targets import GRID_LY, grid_key
from edfinder_api.models import MapViewportResponse, MapViewportSystem
from edfinder_api.v3_schema import current_generation_schema

router = APIRouter(tags=['map'])

# This address is open to anybody, and a wide box makes the database read and
# sort every system in it. The site's own map asks for 30 ly a side, or a light
# year more, and for 10,000 stars (RANGE_LY and STARS_ASKED_FOR in
# apps/web/src/lib/galaxy-map/map-content.ts). Until 23 December 2026 a box could
# be 15,000 ly a side: enough of those at once could keep the whole site waiting.
MAX_BOX_LY = 100.0
MAX_STARS = 10_000
# Wider than the galaxy on every side.
FARTHEST_LY = 100_000.0
TOO_WIDE = f'The map gives the stars of a box of at most {MAX_BOX_LY:.0f} light years a side.'

# The query below chooses its systems first and cuts them to the limit, and
# only then looks up each chosen system's star class in the galaxy's `bodies`
# table (599 million rows). It used to look the class up before the cut,
# which made one lookup for every system in the box: a box near Sol holds
# 55,775 systems, of which 5,001 are returned. Timed on the Raspberry Pi on
# 13 Nov 2026 for that box: 4.5 seconds before, 1.3 seconds after. The rows
# returned and their order are the same.
_MAIN_STAR_CLASS = """
          LEFT JOIN LATERAL (
            SELECT b.spectral_class
              FROM {schema}.bodies b
             WHERE b.system_id64 = s.id64
               AND b.is_main_star
             ORDER BY b.body_pk
             LIMIT 1
          ) body ON TRUE"""


def close_up_stars_sql(schema: str) -> str:
    """The systems inside one close-up box, lowest id64 first.

    Parameters: the cells the box touches ($1), the box itself in light years
    ($2 to $7), and how many rows to return ($8): ``close_up_values``.

    A cell is looked up by its one number, in the index that every galaxy has
    (``systems_macro_grid_idx``), as Exobiology's search does. Until 27 December
    2026 it was by the cell's x, y and z, and no migration makes an index on those.
    """
    return f"""
        SELECT s.id64, s.name, s.x, s.y, s.z, s.galaxy_region_id,
               FALSE AS populated,
               body.spectral_class AS main_star_type
          FROM (
            SELECT s.id64, s.name, s.x_ly AS x, s.y_ly AS y, s.z_ly AS z,
                   s.galaxy_region_id
              FROM {schema}.systems s
             WHERE s.macro_grid_key = ANY($1::bigint[])
               AND s.x_ly BETWEEN $2 AND $3
               AND s.y_ly BETWEEN $4 AND $5
               AND s.z_ly BETWEEN $6 AND $7
             ORDER BY s.id64
             LIMIT $8
          ) s{_MAIN_STAR_CLASS.format(schema=schema)}
         ORDER BY s.id64
    """


Box = tuple[float, float, float, float, float, float]


def cells_touched(box: Box) -> list[int]:
    """The number of every 10 ly cell that has a point of the box in it: at most
    125 for the site's own box, and 1,331 for the widest one allowed."""
    x, y, z = (range(math.floor(low / GRID_LY), math.floor(high / GRID_LY) + 1)
               for low, high in zip(box[::2], box[1::2], strict=True))
    return [grid_key(*cell) for cell in itertools.product(x, y, z)]


def close_up_values(box: Box, rows: int) -> tuple[Any, ...]:
    """What ``close_up_stars_sql`` asks for. The box: its lowest and its highest
    x, then y, then z."""
    return (cells_touched(box), *box, rows)


def _edge(what: str) -> Any:
    return Query(..., ge=-FARTHEST_LY, le=FARTHEST_LY,
                 description=f'The box: {what}, in light years')


@router.get('/api/map/systems', response_model=MapViewportResponse)
@limiter.limit('60/minute')
async def map_systems(
    request: Request,
    min_x: float = _edge('its lowest x'),
    max_x: float = _edge('its highest x'),
    min_y: float = _edge('its lowest y'),
    max_y: float = _edge('its highest y'),
    min_z: float = _edge('its lowest z'),
    max_z: float = _edge('its highest z'),
    limit: int = Query(
        MAX_STARS, ge=1, le=MAX_STARS,
        description='The most systems to return',
    ),
    pool: asyncpg.Pool = Depends(get_pool),
    redis: Optional[aioredis.Redis] = Depends(get_redis),
) -> MapViewportResponse:
    """The star systems inside a box, up to `limit` of them; `truncated` says
    there were more. A box of more than 100 light years a side is refused
    (422) before the database is asked anything.
    """
    # Tolerate min/max sent in either order.
    lo_x, hi_x = sorted((min_x, max_x))
    lo_y, hi_y = sorted((min_y, max_y))
    lo_z, hi_z = sorted((min_z, max_z))

    if max(hi_x - lo_x, hi_y - lo_y, hi_z - lo_z) > MAX_BOX_LY:
        raise HTTPException(422, TOO_WIDE)

    cache_key = (
        f'map:systems:v3:{lo_x:.0f}:{hi_x:.0f}:{lo_y:.0f}:{hi_y:.0f}:'
        f'{lo_z:.0f}:{hi_z:.0f}:{limit}'
    )
    cached = await cache_get(cache_key, redis)
    if cached is not None:
        return JSONResponse(content=cached)

    try:
        schema = await current_generation_schema(pool)
    except asyncpg.exceptions.UndefinedTableError:
        # Review and integration databases still use the legacy unqualified
        # catalogue. Production resolves the published V3 generation schema.
        schema = None

    async with pool.acquire() as conn:
        if schema is None:
            rows = await conn.fetch("""
                WITH candidates AS MATERIALIZED (
                    SELECT id64, name, x, y, z, main_star_type, galaxy_region_id,
                           (population IS NOT NULL AND population > 0) AS populated
                    FROM   systems
                    WHERE  x BETWEEN $1 AND $2
                      AND  y BETWEEN $3 AND $4
                      AND  z BETWEEN $5 AND $6
                    ORDER BY x, y, z
                    LIMIT  $7
                )
                SELECT id64, name, x, y, z, main_star_type, galaxy_region_id, populated
                FROM   candidates
                ORDER BY populated DESC,
                         CASE left(main_star_type, 1)
                            WHEN 'O' THEN 0 WHEN 'B' THEN 1 WHEN 'A' THEN 2
                            WHEN 'F' THEN 3 WHEN 'G' THEN 4 WHEN 'K' THEN 5
                            WHEN 'M' THEN 6 ELSE 7 END,
                         id64
            """, lo_x, hi_x, lo_y, hi_y, lo_z, hi_z, limit + 1)
        else:
            rows = await conn.fetch(
                close_up_stars_sql(schema), *close_up_values((lo_x, hi_x, lo_y, hi_y, lo_z, hi_z), limit + 1))

    truncated = len(rows) > limit
    if truncated:
        rows = rows[:limit]

    systems = [
        MapViewportSystem(
            id64=r['id64'],
            name=r['name'],
            x=r['x'],
            y=r['y'],
            z=r['z'],
            main_star_class=r['main_star_type'],
            populated=r['populated'],
        )
        for r in rows
    ]
    result = MapViewportResponse(systems=systems, truncated=truncated)
    await cache_set(cache_key, result.model_dump(), settings.ttl_search, redis)
    return result
