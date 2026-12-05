"""Find's limits, and the body filters of a request.

These were part of the old Find of colony types (``ranking/profile.py`` and
``local_search.py``) and are what Find by economy and the name search still
use of it. Moved here unchanged on 5 December 2026, when the old Find's
routes were deleted (ratings rebuild, step 8).
"""
from __future__ import annotations

import os
from typing import Final

from fastapi import HTTPException

from edfinder_api.search_economies import (
    BODY_FILTER_ALIASES,
    BODY_FILTER_COLS,
    normalise_body_filters,
)

# The body/feature-count columns `v3_app.system_search` projects (F1
# `010_v3_system_search_body_type_counts.sql` + the earlier `landable_count`).
# Every one is a real non-negative integer column, so every one supports both
# a `>= min` and a `<= max` hard filter — the ranking-SQL builder maps
# `<col>_min`/`<col>_max` onto `s.<col> >= $n` / `s.<col> <= $n`. This is the
# single source of truth for which body-count filters are projection-backed.
BODY_COUNT_COLUMNS: Final[tuple[str, ...]] = (
    "elw_count",
    "ww_count",
    "ammonia_count",
    "gas_giant_count",
    "landable_count",
    "terraformable_count",
    "bio_signal_total",
    "geo_signal_total",
    "neutron_count",
    "black_hole_count",
    "white_dwarf_count",
    "hmc_count",
    "metal_rich_count",
    "rocky_count",
    "rocky_ice_count",
    "icy_count",
    "other_star_count",
    "ring_count",
    "walkable_count",
)

# How far Find counts, and so how deep its pages go: "1,000+ found". Counting
# is most of a search's work, and on the Pi most of a first search's reading
# from the drive.
FIND_COUNT_LIMIT: Final[int] = 1_000
LOCAL_SEARCH_RESULT_CAP: Final[int] = FIND_COUNT_LIMIT
RANKING_OFFSET_PLUS_LIMIT_MAX: Final[int] = FIND_COUNT_LIMIT
RANKING_PAGE_LIMIT_MIN: Final[int] = 1
RANKING_PAGE_LIMIT_MAX: Final[int] = 500

# What `/api/local/status` reports as the search limits.
MAX_SEARCH_RADIUS = float(os.getenv("MAX_SEARCH_RADIUS_LY", "10000"))
CLUSTER_RADIUS_LY = float(os.getenv("CLUSTER_RADIUS_LY", "500"))

# Every body-filter key a request may carry that resolves to a projected count
# column: the canonical/short names (`BODY_FILTER_COLS`) plus the camelCase
# aliases (`BODY_FILTER_ALIASES`). A body filter outside this set has no
# projection, so it is refused (422) rather than dropped.
_KNOWN_BODY_FILTER_KEYS: frozenset[str] = frozenset(BODY_FILTER_COLS) | frozenset(BODY_FILTER_ALIASES)


def body_filter_bounds(raw_body_filters: dict | None) -> dict[str, int]:
    """A request's body-count filters as ``<column>_min`` / ``<column>_max``
    bounds over the search row's count columns.

    A key that names no projected column is refused (422), never dropped. A
    ``min`` of 0 or less is no condition on a count and is left out; a ``max``
    of 0 is a real one ("none of this body type"). Two request keys can name
    the same column (``elw`` and ``elw_count``): the tighter bound wins.
    """
    raw_body_filters = raw_body_filters or {}
    for key in raw_body_filters:
        if key not in _KNOWN_BODY_FILTER_KEYS:
            raise HTTPException(
                422,
                f"Unsupported body filter '{key}' — no v3_app.system_search "
                "projection exists for it.",
            )

    body_filters = normalise_body_filters(raw_body_filters)
    bounds: dict[str, int] = {}
    for key, rng in body_filters.items():
        col = BODY_FILTER_COLS.get(key)
        if col is None:
            # A camelCase alias whose snake_case canonical
            # `normalise_body_filters` already added (and which carries the
            # value); skip the alias key itself.
            continue
        if not isinstance(rng, dict):
            continue
        mn = rng.get('min')
        mx = rng.get('max')
        if mn is not None and int(mn) > 0:
            key_min = f'{col}_min'
            bounds[key_min] = max(int(mn), int(bounds.get(key_min, int(mn))))
        if mx is not None:
            key_max = f'{col}_max'
            bounds[key_max] = min(int(mx), int(bounds.get(key_max, int(mx))))
    return bounds
