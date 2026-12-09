"""One request, and the range of layouts it could mean: the stops of the
Plan page's slider, from the cheapest to the strongest.

A member says what market each port should have. How much to build for it is
theirs to choose, so this gives the choices, least cargo first:

- **the cheapest**: the least cargo that gives every port the market asked
  for, and the strongest layout that cargo can build;
- **the stops between**: a build is in when its cargo wins enough strength,
  at each of the rates in ``LADDER``;
- **the strongest**: the strongest layout there is, and the least cargo that
  builds it.

With ``fill``, every stop uses as many free slots as can be used, so the
range runs from the cheapest way to fill the system to the strongest.

Every stop comes as near the asked-for markets as any layout can: where one
of them cannot be reached at all, each stop misses it by the same least
amount, and says so (``short_by``). The markets come first and the slots
second: a slot is left empty where filling it would cost a port its market.
Every stop has been confirmed by Plan's engine, as a single ``solve`` is.

A stop is no choice where it saves next to nothing: one that saves under a
hundredth of the cargo of the next stronger stop is left out, and the range
says how many were (``left_out``). A member counts in trips and carrier
loads, and a hundredth of the cargo is seldom one of either.

The model is built once and solved a dozen times, so the whole range takes
about as long as ten single solves.
"""

from __future__ import annotations

import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace

from . import highs
from .problem import BadRequest, NoPlan, Options, Problem
from .solving import Solution, laid_out, prepare, solution_to_json

# For the stops between: the tonnes of cargo a hundredth of strength may
# take. 200 is the rate a single solve uses (model.py).
LADDER = (50, 100, 200, 400, 700, 1000, 2000, 5000)

# A stop is shown only where it saves at least this share of the cargo of
# the next stronger stop shown.
WORTH_SHOWING = 0.01


@dataclass(frozen=True)
class Stop:
    """One layout of the range. ``cheapest`` and ``strongest`` mark the two
    ends (one layout is both where there is nothing to choose; and no stop
    is marked the cheapest where the cheapest saved too little to be shown).
    ``tonnes_a_hundredth``: for a stop between, the rate it was worked out
    at."""

    solution: Solution
    cheapest: bool = False
    strongest: bool = False
    tonnes_a_hundredth: int | None = None


@dataclass(frozen=True)
class Stops:
    """The range, least cargo first. ``missed``: how far the asked-for
    markets are missed in all, in strength, by every stop alike (0: each is
    reached). ``complete``: False when the time ran out before every stop
    was worked out, and these are the ones that were. ``seconds``: how long
    the whole range took. ``left_out``: how many stops are not here because
    each saved under a hundredth of the cargo of the next stronger one."""

    stops: tuple[Stop, ...]
    missed: float
    complete: bool
    seconds: float
    left_out: int = 0


class _OutOfTime(Exception):
    pass


@dataclass(frozen=True)
class _Found:
    stop: Stop
    # What the layout is worth, by the model's aim.
    worth: float


def solve_stops(problem: Problem, options: Options) -> Stops:
    """The range of layouts for one request. ``options.time_limit`` is for
    the whole range. Raises what ``solve`` raises; ``NoPlan`` also when the
    time ran out before the first stop."""
    started = time.perf_counter()
    if not options.targets:
        raise BadRequest("Nothing was asked for: name at least one target.")
    if options.cost_weight is not None:
        raise BadRequest("The range of layouts sets cost_weight itself: leave it out.")
    kept, model = prepare(problem, options)
    rows = model.lp.rows
    builds = list(model.columns.values())
    shorts = {short for short, _, _ in model.misses}
    # The aim without the columns that hold a missed lead: what the layout
    # itself is worth.
    worth = {column: gain for column, gain in model.aim.items() if column not in shorts and gain}
    cargo = {column: float(tonnes) for column, tonnes in model.tonnes.items()}
    least_cargo = {column: -tonnes for column, tonnes in cargo.items()}

    def run(gain: Mapping[int, float]) -> tuple[bool, list[int]]:
        left = options.time_limit - (time.perf_counter() - started)
        if left <= 0:
            raise _OutOfTime
        outcome, values = highs.run(model.lp, gain, left, options.threads)
        if outcome == highs.IMPOSSIBLE:
            raise NoPlan(
                "No layout meets everything asked for. A target at a body with no port needs a port "
                "founded there, within the points, the budget and the free slots.")
        if outcome == highs.NOTHING_FOUND:
            raise _OutOfTime
        return outcome == highs.BEST, values or [0] * len(model.lp.upper)

    def total(terms: Mapping[int, float], values: Sequence[int]) -> float:
        return sum(amount * values[column] for column, amount in terms.items())

    found: list[_Found] = []

    def keep(values: list[int], proven: bool, since: float, **marks) -> None:
        solution = laid_out(problem, options, kept, model, values, proven, time.perf_counter() - since)
        found.append(_Found(Stop(solution, **marks), total(worth, values)))

    complete, missed = True, 0
    try:
        # As near the asked-for markets as any layout can come. Every stop
        # keeps to that from here on.
        sure = True
        if shorts:
            sure, values = run(dict.fromkeys(shorts, -1.0))
            missed = model.missed(values)
            model.lp.row(dict.fromkeys(shorts, 1.0), most=missed + 0.5)
        if options.fill:
            # And as many slots as can then be used.
            every = dict.fromkeys(builds, 1.0)
            counted, values = run(every)
            sure = sure and counted
            model.lp.row(every, least=total(every, values))
        # A row added for one stop is taken out again after it, so that it
        # binds no other.
        own = len(rows)

        # The strongest, then the least cargo that builds it. (The aim moves
        # in quarters of a hundredth, so the row keeps all of it.)
        since = time.perf_counter()
        best, values = run(model.aim)
        model.lp.row(worth, least=total(worth, values) - 0.1)
        least, values = run(least_cargo)
        del rows[own:]
        keep(values, sure and best and least, since, strongest=True)

        # The least cargo, then the strongest layout it builds.
        since = time.perf_counter()
        least, values = run(least_cargo)
        model.lp.row(cargo, most=total(cargo, values) + 0.5)
        best, values = run(model.aim)
        del rows[own:]
        keep(values, sure and least and best, since, cheapest=True)

        for rate in LADDER:
            since = time.perf_counter()
            best, values = run(model.gain_at(1 / rate))
            keep(values, sure and best, since, tonnes_a_hundredth=rate)
    except _OutOfTime:
        complete = False
    if not found:
        raise NoPlan(f"No layout was found within the time limit of {options.time_limit:g} s. Allow more time.")
    stops, left_out = _in_order(found)
    return Stops(stops, missed / 100, complete, round(time.perf_counter() - started, 3), left_out)


def _looks(stop: Stop) -> tuple:
    """What a member sees of a stop: two that look the same are no choice."""
    solution = stop.solution
    return (solution.tonnes, len(solution.new_sites),
            tuple(tuple(sorted(result.economies.items())) for result in solution.targets))


def _in_order(found: Sequence[_Found]) -> tuple[tuple[Stop, ...], int]:
    """The stops, least cargo first, and how many were left out for saving
    next to nothing. A stop between is left out where it is no choice: it
    looks the same as one already there, or it does not take more cargo and
    give a better layout than the stop before it, or it does not stay below
    the strongest in both. Then, from the strongest down, any stop is left
    out that saves under ``WORTH_SHOWING`` of the cargo of the next stronger
    stop shown; those are the ones counted."""
    cheapest = next((item for item in found if item.stop.cheapest), None)
    strongest = next((item for item in found if item.stop.strongest), None)
    if cheapest and strongest and _looks(cheapest.stop) == _looks(strongest.stop):
        return (replace(strongest.stop, cheapest=True),), 0
    ordered = [cheapest] if cheapest else []
    seen = {_looks(end.stop) for end in (cheapest, strongest) if end}
    between = sorted((item for item in found if not (item.stop.cheapest or item.stop.strongest)),
                     key=lambda item: (item.stop.solution.tonnes, -item.worth))
    for item in between:
        tonnes = item.stop.solution.tonnes
        last = ordered[-1] if ordered else None
        if _looks(item.stop) in seen:
            continue
        if last and (tonnes <= last.stop.solution.tonnes or item.worth <= last.worth):
            continue
        if strongest and (tonnes >= strongest.stop.solution.tonnes or item.worth >= strongest.worth):
            continue
        seen.add(_looks(item.stop))
        ordered.append(item)
    if strongest:
        ordered.append(strongest)
    shown: list[_Found] = []
    for item in reversed(ordered):
        above = shown[-1].stop.solution.tonnes if shown else None
        if above is not None and above - item.stop.solution.tonnes < WORTH_SHOWING * above:
            continue
        shown.append(item)
    return tuple(item.stop for item in reversed(shown)), len(ordered) - len(shown)


def stops_to_json(result: Stops) -> dict:
    """The range as plain data: each stop is a solution as ``solve`` gives
    it, with its marks."""
    return {
        "complete": result.complete,
        "seconds": result.seconds,
        "missed": result.missed,
        "left_out": result.left_out,
        "stops": [{
            "cheapest": stop.cheapest, "strongest": stop.strongest,
            "tonnes_a_hundredth": stop.tonnes_a_hundredth,
            **solution_to_json(stop.solution),
        } for stop in result.stops],
    }
