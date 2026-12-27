"""Where the bodies of a system are at a moment, worked out from their orbits:
how far each was from the arrival star then. Sums only: nothing here reads the
database, and nothing here knows of stations.

The game writes how far a body is from the arrival star, and so does the galaxy
file, for the moment somebody scanned it. Moons and planets move, so on another
day it is another distance. The whole orbit is in the galaxy tables beside it
(``bodies``), with where on it the body was (the mean anomaly) and when
(``source_updated_at``). From those it can be said for any moment.

The game's own rule, found by trial on what it writes when a body is scanned.
On its orbit a body is, moved on to that moment, at::

    q = (a (cos E - e), a sqrt(1 - e2) sin E, 0)

and a point ``x`` of the body's own frame, where its moons' orbits are written,
is in the frame of what it orbits at::

    Rz(-node) Rx(inclination) Rz(-periapsis) (q + Rx(tilt) x)

and so on, one step up at a time, to the body that the way up from the arrival
star has too. Two bodies that circle each other orbit the point between them (a
barycentre). What goes round the two of them has its orbit written in the frame
of the first of the two, the one with the lower number, so that one's three
turns come on top.

Checked before use, for each body: the sum has to give back the distance the
body was seen at, on the day it was seen. A body where it does not (a wrong
date, a step of the way nobody scanned) cannot be worked out, and ``away`` says
None. On the twelve real systems of tests/test_orbits.py it gives it back for
all but a few.
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
import math
from typing import Any, Optional

KM_PER_LS = 299_792.458
SECONDS_A_DAY = 86_400.0
# A body has to come out at the distance it was seen at: within this, and a
# millionth of the distance (the figures are rounded).
OUT_AT_THE_MOST_LS, OUT_AT_THE_MOST = 0.1, 1e-6
# Two that circle each other take the same time for it, to this part.
SAME_PERIOD = 1e-5

Point = tuple[float, float, float]
# The middle of the system, where no record has a body for it.
MIDDLE = object()


@dataclass(frozen=True, slots=True)
class Orbit:
    """One body's orbit, in light seconds and radians."""
    axis: float
    off: float
    period: float
    anomaly: float
    at: datetime
    turns: tuple[Point, Point, Point]
    tilt: tuple[float, float]

    def turned(self, point: Point) -> Point:
        """From the plane of the orbit to the frame of what is orbited."""
        x, y, z = point
        first, second, third = self.turns
        return (first[0] * x + first[1] * y + first[2] * z, second[0] * x + second[1] * y + second[2] * z,
                third[0] * x + third[1] * y + third[2] * z)

    def spot(self, moment: datetime) -> tuple[float, float]:
        """Where on its orbit the body is at the moment, in the plane of it."""
        gone = (moment - self.at).total_seconds() / self.period
        eccentric = _eccentric(self.anomaly + 2 * math.pi * (gone - math.floor(gone)), self.off)
        return (self.axis * (math.cos(eccentric) - self.off),
                self.axis * math.sqrt(1 - self.off * self.off) * math.sin(eccentric))


def _eccentric(mean: float, off: float) -> float:
    """Kepler's equation, by Newton: E - e sin E = M."""
    mean = math.remainder(mean, 2 * math.pi)
    found = mean if off < 0.8 else math.copysign(math.pi, mean)
    for _ in range(50):
        step = (found - off * math.sin(found) - mean) / (1 - off * math.cos(found))
        found -= step
        if abs(step) < 1e-13:
            break
    return found


def orbit_of(body: Mapping[str, Any]) -> Optional[Orbit]:
    """The body's orbit, or None where the record lacks a part of it."""
    axis, period, anomaly, at = body["axis_km"], body["period_days"], body["mean_anomaly_deg"], body["seen_at"]
    off = body["eccentricity"] or 0.0
    if axis is None or not period or anomaly is None or at is None or not 0 <= off < 1:
        return None
    node, lean, periapsis = (math.radians(body[name] or 0.0) for name in ("node_deg", "inclination_deg", "periapsis_deg"))
    # Rz(-node) Rx(inclination) Rz(-periapsis), multiplied out.
    cn, sn, ci, si, cp, sp = (turn(angle) for angle in (node, lean, periapsis) for turn in (math.cos, math.sin))
    turns = ((cn * cp - sn * ci * sp, cn * sp + sn * ci * cp, -sn * si),
             (-sn * cp - cn * ci * sp, -sn * sp + cn * ci * cp, -cn * si),
             (-si * sp, si * cp, ci))
    tilt = body["tilt_rad"] or 0.0
    return Orbit(axis / KM_PER_LS, off, period * SECONDS_A_DAY, math.radians(anomaly), at, turns,
                 (math.cos(tilt), math.sin(tilt)))


class Orbits:
    """The bodies of one system, each with its orbit. Each body is a row of
    ``which_body.BODIES_SQL``."""

    def __init__(self, bodies: Sequence[Mapping[str, Any]]) -> None:
        self._bodies = {body["body_pk"]: body for body in bodies}
        self._orbits = {key: orbit_of(body) for key, body in self._bodies.items()}
        self._main = next((body["body_pk"] for body in bodies if body["is_main_star"]), None)
        self._down = [] if self._main is None else self._way_up(self._main)
        self._pairs: dict[Any, Optional[tuple[Any, Any]]] = {}
        self._sure: dict[Any, bool] = {}
        self._spots: dict[tuple[Any, datetime], tuple[float, float]] = {}

    def away(self, key: Any, moment: datetime) -> Optional[float]:
        """How far the body was from the arrival star at the moment, in light
        seconds, or None where that cannot be worked out."""
        if key not in self._sure:
            body = self._bodies[key]
            seen, at = body["ls"], body["seen_at"]
            found = None if seen is None or at is None else self._apart(key, at)
            self._sure[key] = found is not None and abs(found - seen) <= OUT_AT_THE_MOST_LS + OUT_AT_THE_MOST * seen
        return self._apart(key, moment) if self._sure[key] else None

    def _apart(self, key: Any, moment: datetime) -> Optional[float]:
        if key == self._main:
            return 0.0
        up = self._way_up(key)
        meet = next((one for one in up if one in self._down), None)
        if meet is None:
            return None
        ends = [self._seen_from(way[:way.index(meet)], moment) for way in (up, self._down)]
        return None if ends[0] is None or ends[1] is None else math.dist(ends[0], ends[1])

    def _way_up(self, key: Any) -> list[Any]:
        """The body, what it orbits, what that orbits, and so on. What orbits
        something no record has a body for is taken to go round the middle of
        the system: where it does not, its own distance does not come out."""
        way: list[Any] = []
        while key in self._bodies and key not in way:
            way.append(key)
            key = self._bodies[key]["parent"]
        if self._orbits[way[-1]] is not None:
            way.append(MIDDLE)
        return way

    def _seen_from(self, way: Iterable[Any], moment: datetime) -> Optional[Point]:
        """Where the first body of the way is, in the frame of what the last one orbits."""
        point: Point = (0.0, 0.0, 0.0)
        for key in way:
            orbit = self._orbits[key]
            if orbit is None:
                return None
            if (key, moment) not in self._spots:
                self._spots[key, moment] = orbit.spot(moment)
            along, across = self._spots[key, moment]
            x, y, z = point
            cos, sin = orbit.tilt
            point = orbit.turned((along + x, across + y * cos - z * sin, y * sin + z * cos))
            centre = self._bodies[key]["parent"] if self._bodies[key]["parent"] in self._bodies else MIDDLE
            if centre is MIDDLE or self._bodies[centre]["kind"] == "barycentre":
                pair = self._pair_round(centre)
                if pair is None:
                    return None
                first = self._orbits[pair[0]]
                if key not in pair and first is not None:
                    point = first.turned(point)
        return point

    def _pair_round(self, centre: Any) -> Optional[tuple[Any, Any]]:
        """The two that circle each other round the point, the lower number
        first: the two nearest to it that take the same time."""
        if centre not in self._pairs:
            near = sorted((orbit.axis, body["number"], key) for key, body in self._bodies.items()
                          if (orbit := self._orbits[key]) is not None and body["number"] is not None
                          and (body["parent"] == centre if centre is not MIDDLE else body["parent"] not in self._bodies))
            self._pairs[centre] = next((
                (one, other) if number < its_number else (other, one)
                for index, (_, number, one) in enumerate(near) for _, its_number, other in near[index + 1:]
                if abs(self._orbits[one].period / self._orbits[other].period - 1) < SAME_PERIOD), None)
        return self._pairs[centre]
