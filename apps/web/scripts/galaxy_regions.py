"""Draws the outlines of the galaxy's 42 regions for "My codex", from the table
the API goes by (apps/api/src/edfinder_api/exobiology/regions.json):

    python3 apps/web/scripts/galaxy_regions.py

It writes apps/web/src/lib/features/codex/galaxy-regions.json. Run it again only
when that table changes; tests/test_galaxy_regions.py says when it has.

The table is squares of about 49 ly. Each border between two regions is followed
once, from corner to corner, and made of fewer points, so that neighbours still
fit each other to the point. Seen from above, the core up and Sol below it, in
units of 100 ly from the west and from the north of the picture.
"""
from __future__ import annotations

from collections import defaultdict
import heapq
import json
import math
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[3]
TABLE = ROOT / "apps/api/src/edfinder_api/exobiology/regions.json"
DRAWN = ROOT / "apps/web/src/lib/features/codex/galaxy-regions.json"
# How far a point left out may lie from the line, in squares.
TOLERANCE = 3.0
# Between two places for a region's figure, in squares; and from its border, in steps of eight.
APART, ROOM = 60, 3
Point = tuple[int, int]


def squares(table: dict[str, Any]) -> list[bytes]:
    """Each row's regions, square by square, with a rim of nothing round it all."""
    width = sum(run for run, _ in table["rows"][0])
    rows = [b"\0" + b"".join(bytes([region]) * run for run, region in row) + b"\0" for row in table["rows"]]
    return [bytes(width + 2), *rows, bytes(width + 2)]


def borders(cells: list[bytes]) -> dict[Point, list[Point]]:
    """From each corner of a square, the corners a border goes on to."""
    found: dict[Point, list[Point]] = defaultdict(list)

    def edge(one: Point, other: Point) -> None:
        found[one].append(other)
        found[other].append(one)

    for y in range(1, len(cells)):
        below, here = cells[y - 1], cells[y]
        for x in range(1, len(here)):
            if here[x] != below[x]:
                edge((x, y), (x + 1, y))
            if here[x] != here[x - 1]:
                edge((x, y), (x, y + 1))
    return found


def fewer(line: list[Point]) -> list[Point]:
    """The line with only the points that shape it (Douglas and Peucker)."""
    keep, look = {0, len(line) - 1}, [(0, len(line) - 1)]
    while look:
        first, last = look.pop()
        (ax, ay), (bx, by) = line[first], line[last]
        length = math.hypot(bx - ax, by - ay)
        most, at = 0.0, first
        for place in range(first + 1, last):
            x, y = line[place]
            off = (abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / length if length
                   else math.hypot(x - ax, y - ay))
            if off > most:
                most, at = off, place
        if most > TOLERANCE:
            keep.add(at)
            look += [(first, at), (at, last)]
    return [line[place] for place in sorted(keep)]


def lines(edges: dict[Point, list[Point]]) -> list[list[Point]]:
    """Each border from one meeting of regions to the next, or all the way round."""
    done: set[frozenset[Point]] = set()

    def follow(start: Point, onward: Point) -> list[Point]:
        line = [start, onward]
        done.add(frozenset((start, onward)))
        while len(edges[line[-1]]) == 2 and line[-1] != start:
            ahead = next(one for one in edges[line[-1]] if one != line[-2])
            done.add(frozenset((line[-1], ahead)))
            line.append(ahead)
        return line

    met = [corner for corner, on in edges.items() if len(on) != 2]
    found = [follow(corner, on) for corner in met for on in edges[corner] if frozenset((corner, on)) not in done]
    # What is left goes round without meeting another.
    found += [follow(corner, on[0]) for corner, on in edges.items() if frozenset((corner, on[0])) not in done]
    return found


def beside(line: list[Point], cells: list[bytes]) -> tuple[int, int]:
    """The regions to the left and to the right of a border's first step."""
    (x, y), (to_x, to_y) = line[0], line[1]
    if to_y == y:
        west = min(x, to_x)
        over, under = cells[y][west], cells[y - 1][west]
        return (over, under) if to_x > x else (under, over)
    south = min(y, to_y)
    left, right = cells[south][x - 1], cells[south][x]
    return (left, right) if to_y > y else (right, left)


def rings(pieces: list[list[Point]]) -> list[list[Point]]:
    """Borders put end to end until each comes back to where it began."""
    left, found = [list(piece) for piece in pieces], []
    while left:
        ring = left.pop()
        while ring[0] != ring[-1]:
            at = next(at for at, piece in enumerate(left) if piece[0] == ring[-1])
            ring += left.pop(at)[1:]
        found.append(ring[:-1])
    return found


def spots(region: int, cells: list[bytes]) -> list[Point]:
    """Places inside a region where its figure can stand, the one farthest from
    its border first, and others well apart from it."""
    step = 8
    inside = {(x, y) for y in range(0, len(cells), step) for x in range(0, len(cells[0]), step)
              if cells[y][x] == region}
    far = {one: 0.0 for one in inside
           if any((one[0] + dx, one[1] + dy) not in inside for dx, dy in ((step, 0), (-step, 0), (0, step), (0, -step)))}
    queue = [(0.0, one) for one in far]
    while queue:
        away, (x, y) = heapq.heappop(queue)
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            other, further = (x + dx * step, y + dy * step), away + math.hypot(dx, dy)
            if other in inside and further < far.get(other, math.inf):
                far[other] = further
                heapq.heappush(queue, (further, other))
    found: list[Point] = []
    for one in sorted(far, key=lambda one: (-far[one], one)):
        if not found or (far[one] >= ROOM and all(math.dist(one, other) >= APART for other in found)):
            found.append(one)
    return found[:6]


def drawn(table: dict[str, Any]) -> dict[str, Any]:
    cells = squares(table)
    height, unit = len(cells) - 2, table["square_ly"][0] / table["square_ly"][1] / 100

    def shown(point: Point) -> Point:
        return round((point[0] - 1) * unit), round((height + 1 - point[1]) * unit)

    pieces: dict[int, list[list[Point]]] = defaultdict(list)
    for line in lines(borders(cells)):
        left, right = beside(line, cells)
        thin = fewer(line)
        pieces[left].append(thin)
        pieces[right].append(thin[::-1])

    def path(region: int) -> str:
        said = []
        for ring in rings(pieces[region]):
            points = [shown(point) for point in ring]
            said.append("M" + "L".join(f"{x} {y}" for x, y in points) + "Z")
        return "".join(said)

    return {
        "about": "The outlines of the galaxy's 42 regions for My codex, made by apps/web/scripts/galaxy_regions.py "
                 "from apps/api/src/edfinder_api/exobiology/regions.json, which says where that is from and its licence. "
                 "In units of 100 ly from the picture's west and north; sol is where Sol is.",
        "size": [round((len(cells[0]) - 2) * unit), round(height * unit)],
        "sol": [round(-table["west_ly"] / 100, 1), round(height * unit + table["south_ly"] / 100, 1)],
        "regions": [{"id": region, "name": name, "spots": [list(shown(one)) for one in spots(region, cells)], "path": path(region)}
                    for region, name in enumerate(table["names"]) if name],
    }


if __name__ == "__main__":
    result = drawn(json.loads(TABLE.read_text(encoding="utf-8")))
    regions = ",\n".join("    " + json.dumps(one) for one in result.pop("regions"))
    text = json.dumps(result, indent=2)[:-2]
    DRAWN.write_text(f'{text},\n  "regions": [\n{regions}\n  ]\n}}\n', encoding="utf-8")
