"""Pure-Python helpers that are called by multiple routers.

Nothing in here touches module-level state directly — takes things as
arguments, returns values. Easy to unit test.
"""
from __future__ import annotations

from typing import Any

SOL_ID64 = 10477373803


def safe_coords_from_row(row: Any) -> dict[str, float | None]:
    """Return a trusted coordinate triple from a DB/API row.

    The systems table historically used NOT NULL DEFAULT 0 for x/y/z, so
    import paths without coordinates produced fake origin records. Sol is the
    only real system at (0,0,0); every other all-zero triple is unknown.
    """
    if row is None:
        return {'x': None, 'y': None, 'z': None}
    get = row.get if hasattr(row, 'get') else row.__getitem__
    try:
        x = get('x')
        y = get('y')
        z = get('z')
        id64 = get('id64')
    except Exception:
        return {'x': None, 'y': None, 'z': None}

    if x is None or y is None or z is None:
        return {'x': None, 'y': None, 'z': None}

    try:
        fx, fy, fz = float(x), float(y), float(z)
    except (TypeError, ValueError):
        return {'x': None, 'y': None, 'z': None}

    try:
        numeric_id64 = int(id64) if id64 is not None else None
    except (TypeError, ValueError):
        numeric_id64 = None

    if fx == 0.0 and fy == 0.0 and fz == 0.0 and numeric_id64 != SOL_ID64:
        return {'x': None, 'y': None, 'z': None}

    return {'x': fx, 'y': fy, 'z': fz}
