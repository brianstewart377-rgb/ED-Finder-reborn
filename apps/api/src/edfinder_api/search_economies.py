"""The body counts Find can filter by: what a filter may be called, and the count
it means. In one place, so that no two pages name them differently.
"""
from __future__ import annotations

from typing import Mapping

# In snake_case; the camelCase of older pages is taken too (BODY_FILTER_ALIASES).
BODY_FILTER_COLS: Mapping[str, str] = {
    # Body-type counts
    'landable':      'landable_count',
    'landable_count': 'landable_count',
    'terraformable': 'terraformable_count',
    'terraformable_count': 'terraformable_count',
    'elw':           'elw_count',
    'elw_count':     'elw_count',
    'ww':            'ww_count',
    'ww_count':      'ww_count',
    'ammonia':       'ammonia_count',
    'ammonia_count': 'ammonia_count',
    'gas_giant':     'gas_giant_count',
    'gas_giant_count': 'gas_giant_count',
    'hmc':           'hmc_count',
    'hmc_count':     'hmc_count',
    'metal_rich':    'metal_rich_count',
    'metal_rich_count': 'metal_rich_count',
    'rocky':         'rocky_count',
    'rocky_count':   'rocky_count',
    'rocky_ice':     'rocky_ice_count',
    'rocky_ice_count': 'rocky_ice_count',
    'icy':           'icy_count',
    'icy_count':     'icy_count',
    # Star-type counts (stored on ratings)
    'neutron':       'neutron_count',
    'neutron_count': 'neutron_count',
    'black_hole':    'black_hole_count',
    'black_hole_count': 'black_hole_count',
    'white_dwarf':   'white_dwarf_count',
    'white_dwarf_count': 'white_dwarf_count',
    'other_star':    'other_star_count',
    'other_star_count': 'other_star_count',
    # Body-system aggregates (sql/008_body_filter_aggregates.sql)
    'rings':         'ring_count',
    'ring_count':    'ring_count',
    'walkable':      'walkable_count',
    'walkable_count': 'walkable_count',
    # Signal totals
    'bio':           'bio_signal_total',
    'bio_signal_total': 'bio_signal_total',
    'geo':           'geo_signal_total',
    'geo_signal_total': 'geo_signal_total',
}

# Backwards-compat aliases for older camelCase callers.
BODY_FILTER_ALIASES: Mapping[str, str] = {
    'gasGiant':   'gas_giant',
    'blackHole':  'black_hole',
    'whiteDwarf': 'white_dwarf',
    'metalRich':  'metal_rich',
    'rockyIce':   'rocky_ice',
}


def normalise_body_filters(body_filters: dict) -> dict:
    """Return a copy of ``body_filters`` with camelCase aliases resolved
    to their snake_case canonicals (without overwriting an existing
    canonical key)."""
    if not body_filters:
        return {}
    out = dict(body_filters)
    for alias, canonical in BODY_FILTER_ALIASES.items():
        if alias in out and canonical not in out:
            out[canonical] = out[alias]
    return out
