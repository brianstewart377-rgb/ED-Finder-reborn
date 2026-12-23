"""Which of the galaxy's 42 regions a place is in. Every number is in
``regions.json``, with where it is from.

The galaxy is cut into squares of about 49 ly, seen from above: how high a
place is makes no difference. The game goes by where the system itself is.
Some tools, Spansh among them, go by the corner of the box the system's name is
from, which near a border is another region.
"""
from __future__ import annotations

from array import array
from bisect import bisect_right
from collections.abc import Sequence
from itertools import accumulate
import json
import math
from pathlib import Path
from typing import Any, Final

_MAP: Final[dict[str, Any]] = json.loads(Path(__file__).with_name("regions.json").read_text(encoding="utf-8"))
NAMES: Final[tuple[str | None, ...]] = tuple(_MAP["names"])
_WEST, _SOUTH = _MAP["west_ly"], _MAP["south_ly"]
_PER_LY: Final = _MAP["square_ly"][1] / _MAP["square_ly"][0]
# For each row, the square each stretch ends before, and the stretch's region.
_ENDS: Final = [array("H", accumulate(run for run, _ in row)) for row in _MAP["rows"]]
_REGIONS: Final = [bytes(region for _, region in row) for row in _MAP["rows"]]
del _MAP


def _column(x_ly: float) -> int:
    return math.floor((x_ly - _WEST) * _PER_LY)


def _row(z_ly: float) -> int:
    return math.floor((z_ly - _SOUTH) * _PER_LY)


def _in_row(row: int, first: int, last: int) -> set[str | None]:
    """The regions of a row's squares from the first to the last."""
    ends = _ENDS[row]
    if last < 0 or first >= ends[-1]:
        return {None}
    start, stop = bisect_right(ends, max(first, 0)), bisect_right(ends, min(last, ends[-1] - 1))
    return {NAMES[region] for region in _REGIONS[row][start:stop + 1]}


def at(place: Sequence[float]) -> str | None:
    """The region of a place, by its x, y and z; None outside them all."""
    column, row = _column(place[0]), _row(place[2])
    return _in_row(row, column, column).pop() if 0 <= row < len(_ENDS) else None


def within(centre: Sequence[float], radius_ly: float) -> frozenset[str]:
    """Every region that comes into the square round a sphere."""
    x, _, z = centre
    rows = range(max(_row(z - radius_ly), 0), min(_row(z + radius_ly) + 1, len(_ENDS)))
    first, last = _column(x - radius_ly), _column(x + radius_ly)
    return frozenset(name for row in rows for name in _in_row(row, first, last) if name is not None)
