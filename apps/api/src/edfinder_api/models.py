"""Pydantic request + response models.

These are data-shape contracts — keep side-effects out, do not import
DB / Redis / config from here. All models referenced by more than one
router live here; router-local one-off shapes can stay next to their
endpoint.

Audit Phase 2 follow-up (2026-05-09 — see AUDIT_REPORT.md §M3 / Phase 7
follow-up): every response model below is now strictly typed *and*
allows extras (`model_config = {"extra": "allow"}`).

Why both?

* Strict fields → openapi-typescript can generate real TypeScript types
  from /openapi.json instead of `Record<string, never>` / `unknown`,
  which is what made the api.gen.ts CI drift-check toothless.
* Extras allowed → adding a column on the SQL side or a key in a
  result row will *not* be silently stripped by Pydantic's response
  serializer (which was the original bug behind the
  `source/query_ms/display_economy` regression in d43fde8).

Strictness policy (2026-05-09 follow-up to the search-503 RCA):

* **Row models** (`AutocompleteHit`, `BodyCountFilter`, `BodyFilters`) → `extra='allow'`. SQL projections
  legitimately drift; silently dropping an existing field would be a
  worse bug than passing through an unknown one.
* **Response envelopes** (`AutocompleteResponse`, `HealthResponse`) → `extra='forbid'`. The
  top-level envelope shape changes rarely and intentionally;
  forgetting to update the model when adding a key should be a loud
  failure (Pydantic ValidationError → 500), not silently shipped
  back to the client where typed consumers would 'unknown'-out the
  field. The drift-check CI job already protects the wire contract,
  so model_config drift can't go un-noticed.

Note on dict-typed request fields (2026-05-09 follow-up): every
request-side `Optional[dict]` has been replaced with a proper sub-model
(BodyFilters, etc.) or `Optional[Any]`
where the shape is genuinely opaque. Pydantic 2.10+ emits
`additionalProperties: false` for `dict` fields, which openapi-typescript
renders as the strict-empty `Record<string, never>` — strict-mode TS
then refuses to pass real values through that type. Using sub-models
keeps the schema portable across Pydantic versions and gives the
frontend useful types out of the box.
"""
from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, ConfigDict



# ══════════════════════════════════════════════════════════════════════
# Shared mixins / sub-models
# ══════════════════════════════════════════════════════════════════════
class CoordsModel(BaseModel):
    x: Optional[float] = None
    y: Optional[float] = None
    z: Optional[float] = None


class BodyCountFilter(BaseModel):
    """One body-count slider in a Find request's `body_filters`. Each
    body-type key (`elw_count`, `ww_count`, …) maps to a min/max range."""
    model_config = ConfigDict(extra='allow')

    min: Optional[int] = None
    max: Optional[int] = None


class BodyFilters(BaseModel):
    """A Find request's `body_filters`. Keys are the body-count column
    names (`search_economies.BODY_FILTER_COLS`). All optional —
    a missing key means "no filter on that body type"."""
    model_config = ConfigDict(extra='allow')

    elw_count:           Optional[BodyCountFilter] = None
    ww_count:            Optional[BodyCountFilter] = None
    ammonia_count:       Optional[BodyCountFilter] = None
    gas_giant_count:     Optional[BodyCountFilter] = None
    landable_count:      Optional[BodyCountFilter] = None
    terraformable_count: Optional[BodyCountFilter] = None
    bio_signal_total:    Optional[BodyCountFilter] = None
    geo_signal_total:    Optional[BodyCountFilter] = None
    neutron_count:       Optional[BodyCountFilter] = None
    black_hole_count:    Optional[BodyCountFilter] = None
    white_dwarf_count:   Optional[BodyCountFilter] = None
    hmc_count:           Optional[BodyCountFilter] = None
    metal_rich_count:    Optional[BodyCountFilter] = None
    rocky_count:         Optional[BodyCountFilter] = None
    rocky_ice_count:     Optional[BodyCountFilter] = None
    icy_count:           Optional[BodyCountFilter] = None
    other_star_count:    Optional[BodyCountFilter] = None
    ring_count:          Optional[BodyCountFilter] = None
    walkable_count:      Optional[BodyCountFilter] = None


# ══════════════════════════════════════════════════════════════════════
# Response wrappers
# ══════════════════════════════════════════════════════════════════════
class HealthResponse(BaseModel):
    status:   str
    database: str
    version:  str
    build_sha: str


class AutocompleteHit(BaseModel):
    model_config = ConfigDict(extra='allow')

    id64:           int
    name:           str
    x:              Optional[float] = None
    y:              Optional[float] = None
    z:              Optional[float] = None
    population:     Optional[int] = None
    primaryEconomy: Optional[str] = None


class AutocompleteResponse(BaseModel):
    model_config = ConfigDict(extra='forbid')

    results: list[AutocompleteHit]
    source:  Optional[str] = None


# ─────────────────────────────────────────────────────────────────────────────
# Real-Star LOD Viewport Endpoint (Phase 1)
# ─────────────────────────────────────────────────────────────────────────────

class MapViewportSystem(BaseModel):
    """Individual system in a viewport query result."""
    model_config = ConfigDict(extra='allow')

    id64: int
    name: str
    x: float
    y: float
    z: float
    main_star_class: Optional[str] = None
    populated: bool


class MapViewportResponse(BaseModel):
    """Response envelope for viewport system query."""
    model_config = ConfigDict(extra='forbid')

    systems: list[MapViewportSystem]
    truncated: bool = False
