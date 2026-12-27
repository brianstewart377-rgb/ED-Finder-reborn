"""Bounded-memory reading of Spansh full-detail galaxy dumps for delta layers.

This package is repository tooling for the "nightly delta layer" study
(``galaxy_1day`` / ``galaxy_7days`` / ``galaxy_1month``).  It reads a Spansh
``galaxy*.json.gz`` one system at a time, maps each system through the frozen
V3 canonical adapter (``v3_spansh.adapter.SpanshAdapter`` -- imported, never
edited), and decides whether anything the V3 canonical schema stores actually
changed.  Everything imported here performs no database access and writes
nothing.

The one module that does write is ``spansh_delta.apply``, the nightly galaxy
update. It is not imported here, so reading and comparing never need a
database driver.
"""

from .normalize import (
    CONTENT_TABLES,
    FLOAT4_COLUMNS,
    ORBITAL_PHASE_COLUMNS,
    POLICIES,
    MaterialChange,
    NormalizedSystem,
    classify_material_change,
    normalize_system,
)
from .stream import (
    LineFormatError,
    SpanshRecord,
    SpanshStream,
    StreamReceipt,
)

__all__ = [
    "CONTENT_TABLES",
    "FLOAT4_COLUMNS",
    "ORBITAL_PHASE_COLUMNS",
    "POLICIES",
    "LineFormatError",
    "MaterialChange",
    "NormalizedSystem",
    "SpanshRecord",
    "SpanshStream",
    "StreamReceipt",
    "classify_material_change",
    "normalize_system",
]
