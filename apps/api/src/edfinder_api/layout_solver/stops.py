"""One request, and the range of layouts it could mean: the stops of the
Plan page's slider, from the cheapest to the strongest.

A member says what market each port should have, or what the system's stats
should come to, or both. How much to build for it is theirs to choose, so
this gives the choices, least cargo first:

- **the cheapest**: the least cargo that gives every port the market and
  every stat the figure asked for, and the strongest layout that cargo can
  build;
- **the stops between**: a build is in when its cargo wins enough strength,
  at each of the rates in ``LADDER``;
- **the strongest**: the strongest layout there is, and the least cargo that
  builds it.

With ``fill``, every stop uses as many free slots as can be used, so the
range runs from the cheapest way to fill the system to the strongest.

Strength is that of the markets asked for. Where only stats are asked for, it
is those stats, added up, and the range runs from just enough to the most
there can be: the stops between are the most that 2, 4, 8 and 16 times the
least cargo can do (``FURTHER``). What each of those reaches is proven the
most (two stats added up with their weights: to within a point); its cargo is
near the least for that, which would take most of the time to prove.

A port sells what its two strongest economies make. So where a target names
one economy and no layout makes it the strongest, but one makes it the second,
behind whichever other, that is what the range is for: anything more would be
cargo hauled for no more goods. Each layout says which economy is ahead of it
there, where one is.

Every stop comes as near the asked-for markets as any layout can: where one
of them cannot be reached at all, each stop misses it by the same least
amount, and says so (``short_by``). Then as near the asked-for stats as those
layouts can, in the same way. The slots come last: a slot is left empty where
filling it would cost a port its market or a stat its figure.
Every stop has been confirmed by Plan's engine, as a single ``solve`` is.

A stop is no choice where it saves next to nothing: one that saves under a
hundredth of the cargo of the next stronger stop is left out, and the range
says how many were (``left_out``). A member counts in trips and carrier
loads, and a hundredth of the cargo is seldom one of either.

The model is built once and solved about a dozen times, so the whole range
takes about as long as ten single solves.
"""

from __future__ import annotations

import contextlib
import math
import time
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Any

from . import highs
from .engine import MAX_SITES
from .model import Model
from .problem import BadRequest, NoPlan, Options, Problem, Target
from .solving import Solution, laid_out, prepare, short_by, solution_to_json

# What taking down one build that stands must win, in hundredths: of the leads
# or stats that are missed (a tenth of an economy or of a point), and, once
# all is reached, of the stats asked for (five points).
DEMOLISH_SHORT = 10.0
DEMOLISH_POINTS = 500.0

# For the stops between: the tonnes of cargo a hundredth of strength may
# take. 200 is the rate a single solve uses (model.py).
LADDER = (50, 100, 200, 400, 700, 1000, 2000, 5000)

# Where only stats are asked for, the stops between are the most that so many
# times the least cargo can do: the rates above would jump from a few builds
# to a full system. Where the least is none at all, it is taken as this many
# tonnes.
FURTHER = (2, 4, 8, 16)
LEAST_TONNES = 5_000
# And of two layouts that do the same for the stats, the one with fewer builds
# on guessed ground slots is as good as this many tonnes saved.
GUESS_TONNES = 100

# A stop is shown only where it saves at least this share of the cargo of
# the next stronger stop shown.
WORTH_SHOWING = 0.01


@dataclass(frozen=True)
class Stop:
    """One layout of the range. ``cheapest`` and ``strongest`` mark the two
    ends (one layout is both where there is nothing to choose; and no stop
    is marked the cheapest where the cheapest saved too little to be shown).
    ``tonnes_a_hundredth``: for a stop between where a market is asked for,
    the rate it was worked out at."""

    solution: Solution
    cheapest: bool = False
    strongest: bool = False
    tonnes_a_hundredth: int | None = None


@dataclass(frozen=True)
class Stops:
    """The range, least cargo first. ``missed``: how far the asked-for
    markets are missed in all, in strength, by every stop alike (0: each is
    reached). ``complete``: False when the time ran out before every stop
    was worked out, and these are the ones that were. ``missed_floors``: how
    far the asked-for stats are missed in all, in points, by every stop
    alike. ``seconds``: how long
    the whole range took. ``left_out``: how many stops are not here because
    each saved under a hundredth of the cargo of the next stronger one."""

    stops: tuple[Stop, ...]
    missed: float
    complete: bool
    seconds: float
    left_out: int = 0
    missed_floors: float = 0.0


class _OutOfTime(Exception):
    pass


class _ShareOver(_OutOfTime):
    """One solve found nothing in its share of the time; others still may."""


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
    if not options.targets and not options.floors:
        raise BadRequest("Nothing was asked for: name at least one target or one stat.")
    if options.cost_weight is not None:
        raise BadRequest("The range of layouts sets cost_weight itself: leave it out.")
    kept, model = prepare(problem, options)
    rows = model.lp.rows
    builds = list(model.columns.values())
    shorts = {short for short, _, _ in model.misses if short is not None}
    floor_shorts = {row.short for row in model.floors if row.short is not None}
    if options.targets:
        # The aim without the columns that hold a missed lead or a missed
        # stat: what the layout itself is worth.
        worth: dict[int, float] = {column: gain for column, gain in model.aim.items()
                                   if column not in shorts and column not in floor_shorts and gain}
    else:
        # What each build adds to the stats asked for, in hundredths.
        asked = [model.stats[row.floor.stat].terms for row in model.floors]
        worth = {column: added for column in (*builds, *model.removals)
                 if (added := sum(terms.get(column, 0) for terms in asked))}
        worth.update({column: worth.get(column, 0) - DEMOLISH_POINTS for column in model.removals})
    cargo = {column: float(tonnes) for column, tonnes in model.tonnes.items()}
    least_cargo = {column: -tonnes for column, tonnes in cargo.items()}

    def run(gain: Mapping[int, float], within: float = highs.BEST_WITHIN, *, share: float = 1.0,
            instead: list[int] | None = None) -> tuple[bool, list[int]]:
        """``share``: how much of the whole time this solve may take where a
        stat is asked for. Those are harder to prove, and one proof must not
        cost the member every other stop. ``instead``: what to answer where
        that time runs out with nothing found."""
        left = options.time_limit - (time.perf_counter() - started)
        if left <= 0:
            raise _OutOfTime
        if options.floors:
            left = min(left, share * options.time_limit)
        outcome, values = highs.run(model.lp, gain, left, options.threads, within)
        if outcome == highs.IMPOSSIBLE:
            raise NoPlan(
                "No layout meets everything asked for. A target at a body with no port needs a port "
                "founded there, within the points, the budget and the free slots.")
        if outcome == highs.NOTHING_FOUND:
            if instead is None:
                raise _ShareOver if options.floors else _OutOfTime
            return False, instead
        return outcome == highs.BEST, values or [0] * len(model.lp.upper)

    def total(terms: Mapping[int, float], values: Sequence[int]) -> float:
        return sum(amount * values[column] for column, amount in terms.items())

    found: list[_Found] = []
    complete, missed = True, 0

    def keep(values: list[int], proven: bool, since: float, **marks) -> None:
        solution = laid_out(problem, options, kept, model, values, proven, time.perf_counter() - since)
        found.append(_Found(Stop(solution, **marks), total(worth, values)))

    @contextlib.contextmanager
    def one_less() -> Iterator[None]:
        """A stop that is not found in its share of the time is left out, and
        the range says it is not complete."""
        nonlocal complete
        try:
            yield
        except _ShareOver:
            complete = False

    def for_markets(sure: bool) -> None:
        """The stops of a request that asks for a market."""

        def strongest() -> None:
            # The strongest, then the least cargo that builds it. (The aim
            # moves in quarters of a hundredth, so the row keeps all of it.)
            since = time.perf_counter()
            best, values = run(model.aim, share=0.2)
            model.lp.row(worth, least=total(worth, values) - 0.1)
            least, values = run(least_cargo, share=0.1, instead=values)
            del rows[own:]
            keep(values, sure and best and least, since, strongest=True)

        def cheapest() -> None:
            # The least cargo, then the strongest layout it builds.
            since = time.perf_counter()
            least, values = run(least_cargo, share=0.2, instead=near)
            model.lp.row(cargo, most=total(cargo, values) + 0.5)
            best, values = run(model.aim, share=0.1, instead=values)
            del rows[own:]
            keep(values, sure and least and best, since, cheapest=True)

        # The page opens a request for a stat at its cheapest end.
        for end in (cheapest, strongest) if options.floors else (strongest, cheapest):
            with one_less():
                end()
        for rate in LADDER:
            since = time.perf_counter()
            with one_less():
                best, values = run(model.gain_at(1 / rate), share=0.05)
                keep(values, sure and best, since, tonnes_a_hundredth=rate)

    def for_stats(sure: bool) -> None:
        """The stops of a request for stats alone."""
        # What a layout costs, for choosing between two that do the same.
        cost = {column: tonnes + (GUESS_TONNES if build.guess else 0)
                for build, column in model.columns.items() for tonnes in (cargo[column],)}
        cost.update({column: cargo[column] for column in model.removals})
        # The stats move in steps of this many hundredths. Two of them added
        # up with their weights can move in twentieths of a point: a whole
        # point is near enough to prove.
        step = max(100, math.gcd(*(round(added) for added in worth.values())))

        def most_for(budget: float | None, **time_for: Any) -> tuple[bool, list[int]]:
            """The most those stats can come to, for so much cargo or for any
            amount. What the layout costs is weighed so lightly that all of
            it together is worth half a step: it never costs the stats one."""
            within = total(cargo, model.lp.upper) if budget is None else budget
            weight = 0.5 * step / (within + GUESS_TONNES * MAX_SITES + 1)
            if budget is not None:
                model.lp.row(cargo, most=budget + 0.5)
            try:
                return run({column: worth.get(column, 0) - weight * amount for column, amount in cost.items()},
                           0.4 * step, **time_for)
            finally:
                del rows[own:]

        since = time.perf_counter()
        least, values = run(least_cargo, share=0.25, instead=near)
        tonnes = total(cargo, values)
        best, values = most_for(tonnes, share=0.1, instead=values)
        keep(values, sure and least and best, since, cheapest=True)

        since = time.perf_counter()
        best, values = most_for(None, share=0.2)
        if best and total(worth, values) <= found[0].worth:
            # Any more cargo does no more: the cheapest is the most as well.
            found[0] = replace(found[0], stop=replace(found[0].stop, strongest=True))
            return
        keep(values, sure and best, since, strongest=True)

        # (A limit no layout comes near is never asked for: besides being no
        # choice, it can send HiGHS round in circles, past its time limit.)
        everything = total(cargo, values)
        for times in FURTHER:
            budget = (tonnes or LEAST_TONNES) * times
            if budget >= everything:
                break
            since = time.perf_counter()
            with one_less():
                best, values = most_for(budget, share=0.08)
                keep(values, sure and best, since)

    try:
        # As near the asked-for markets as any layout can come. Every stop
        # keeps to that from here on.
        sure = True
        if options.targets:
            # (With no lead a build can change, any layout is as near as another.)
            sure, values = run(_nearness(model), share=0.35) if shorts else (True, [0] * len(model.lp.upper))
            within_reach = model.missed(values)
            missed = within_reach + model.missed_whatever
            settled = _second_places(problem, options, model, values, started) if missed else None
            if settled is not None:
                spent = time.perf_counter() - started
                left = options.time_limit - spent
                if left <= 0:
                    raise _OutOfTime
                again = solve_stops(problem, replace(options, targets=settled, time_limit=left))
                return replace(again, seconds=round(again.seconds + spent, 3))
            if shorts:
                model.lp.row(dict.fromkeys(shorts, 1.0), most=within_reach + 0.5)
        if floor_shorts:
            # Then as near the asked-for stats as those layouts can.
            nearest, values = run({**dict.fromkeys(floor_shorts, -1.0),
                                   **dict.fromkeys(model.removals, -DEMOLISH_SHORT)}, share=0.35)
            sure = sure and nearest
            model.lp.row(dict.fromkeys(floor_shorts, 1.0), most=model.missed_floors(values) + 0.5)
        if options.fill:
            # And as many slots as can then be used.
            every = {**dict.fromkeys(builds, 1.0), **dict.fromkeys(model.removals, -1.0)}
            counted, values = run(every, share=0.1)
            sure = sure and counted
            model.lp.row(every, least=total(every, values))
        # A row added for one stop is taken out again after it, so that it
        # binds no other.
        own = len(rows)
        # A layout that keeps to all of that, for where the time is short.
        near = values if options.floors and (shorts or floor_shorts or options.fill) else None
        if options.targets:
            for_markets(sure)
        else:
            for_stats(sure)
    except _OutOfTime:
        complete = False
    if not found:
        raise NoPlan(f"No layout was found within the time limit of {options.time_limit:g} s. Allow more time.")
    stops, left_out = _in_order(found)
    # Counted from an answer, as a stat no build here can change has no part
    # in the solving.
    missed_floors = round(sum(result.short_by for result in found[0].stop.solution.floors), 2)
    return Stops(stops, missed / 100, complete, round(time.perf_counter() - started, 3), left_out, missed_floors)


def _nearness(model: Model) -> dict[int, float]:
    """The aim to come as near the asked-for leads as any layout can."""
    return {**{short: -1.0 for short, _, _ in model.misses if short is not None},
            **dict.fromkeys(model.removals, -DEMOLISH_SHORT)}


def _missed_by(options: Options, model: Model, values: Sequence[int]) -> set[Target]:
    """The targets a layout does not reach."""
    return {port.asked.target for port in model.watched if port.asked and short_by(
        port.asked.target, {name: total.value(values) for name, total in port.economies.items()}, options)}


def _second_places(problem: Problem, options: Options, model: Model, values: Sequence[int],
                   started: float) -> tuple[Target, ...] | None:
    """The targets, with each one that the nearest layout there is misses,
    and that can be the second strongest, asked to be the first or the second;
    None where there is none such."""
    wanted = {target: replace(target, second_will_do=True) for target in _missed_by(options, model, values)
              if target.second is None and not target.second_will_do}
    left = options.time_limit - (time.perf_counter() - started)
    if not wanted or left <= 0:
        return None
    # A fifth of the time at most: the layouts themselves are still to come.
    left = min(left, options.time_limit / 5)
    tried = replace(options, targets=tuple(wanted.get(target, target) for target in options.targets))
    _, second = prepare(problem, tried)
    _, nearest = highs.run(second.lp, _nearness(second), left, options.threads)
    if not nearest:
        return None
    missed = _missed_by(tried, second, nearest)
    settled = tuple(target if wanted.get(target) in missed else wanted.get(target, target)
                    for target in options.targets)
    return settled if settled != options.targets else None


def _looks(stop: Stop) -> tuple:
    """What a member sees of a stop: two that look the same are no choice."""
    solution = stop.solution
    return (solution.tonnes, len(solution.new_sites), tuple(gone.site.site_id for gone in solution.taken_down),
            tuple(tuple(sorted(result.economies.items())) for result in solution.targets),
            tuple(result.reached for result in solution.floors))


def _in_order(found: Sequence[_Found]) -> tuple[tuple[Stop, ...], int]:
    """The stops, least cargo first, and how many were left out for saving
    next to nothing. A stop between is left out where it is no choice: it
    looks the same as one already there, or it does not take more cargo and
    give a better layout than the stop before it, or it does not stay below
    the strongest in both. Then, from the strongest down, any stop is left
    out that saves under ``WORTH_SHOWING`` of the cargo of the next stronger
    stop shown; those are the ones counted."""
    cheapest = next((item for item in found if item.stop.cheapest), None)
    lightest = min(found, key=lambda item: item.stop.solution.hauled)
    if cheapest and lightest.stop.solution.hauled < cheapest.stop.solution.hauled:
        # The time ran out on the cheapest, and a lighter one was found since.
        found = [replace(item, stop=replace(item.stop, cheapest=item is lightest)) for item in found]
        cheapest = next(item for item in found if item.stop.cheapest)
    strongest = next((item for item in found if item.stop.strongest), None)
    if cheapest and strongest and _looks(cheapest.stop) == _looks(strongest.stop):
        return (replace(strongest.stop, cheapest=True),), 0
    ordered = [cheapest] if cheapest else []
    seen = {_looks(end.stop) for end in (cheapest, strongest) if end}
    between = sorted((item for item in found if not (item.stop.cheapest or item.stop.strongest)),
                     key=lambda item: (item.stop.solution.hauled, -item.worth))
    for item in between:
        tonnes = item.stop.solution.hauled
        last = ordered[-1] if ordered else None
        if _looks(item.stop) in seen:
            continue
        if last and (tonnes <= last.stop.solution.hauled or item.worth <= last.worth):
            continue
        if strongest and (tonnes >= strongest.stop.solution.hauled or item.worth >= strongest.worth):
            continue
        seen.add(_looks(item.stop))
        ordered.append(item)
    if strongest:
        ordered.append(strongest)
    shown: list[_Found] = []
    for item in reversed(ordered):
        above = shown[-1].stop.solution.hauled if shown else None
        if above is not None and above - item.stop.solution.hauled < WORTH_SHOWING * above:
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
        "missed_floors": result.missed_floors,
        "left_out": result.left_out,
        "stops": [{
            "cheapest": stop.cheapest, "strongest": stop.strongest,
            "tonnes_a_hundredth": stop.tonnes_a_hundredth,
            **solution_to_json(stop.solution),
        } for stop in result.stops],
    }
