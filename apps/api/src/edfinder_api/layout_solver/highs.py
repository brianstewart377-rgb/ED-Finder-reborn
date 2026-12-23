"""HiGHS, the solver (highs.dev, MIT licence), through its Python package.

The only file that knows HiGHS. It is given columns, rows and the sum to make
as large as possible, and gives back whole numbers.
"""

from __future__ import annotations

import math
from collections.abc import Mapping

import highspy

from .model import Lp

BEST, TIME_LIMIT, NOTHING_FOUND, IMPOSSIBLE = "best", "time_limit", "nothing_found", "impossible"
BEST_WITHIN = 0.2


def version() -> str:
    """The version of HiGHS in use."""
    return highspy.Highs().version()


def run(lp: Lp, gain: Mapping[int, float], time_limit: float,
        threads: int | None = None, within: float = BEST_WITHIN) -> tuple[str, list[int]]:
    """Solve, and say how it ended: ``BEST`` (proven the best there is, to
    ``within``),
    ``TIME_LIMIT`` (the best found when the time ran out), ``NOTHING_FOUND``
    (the time ran out first) or ``IMPOSSIBLE`` (no answer keeps every row).
    The values are those of the whole-number columns; the others read 0."""
    if not lp.upper:
        # Nothing to decide: the empty layout is the only one, and the best.
        return BEST, []
    highs = highspy.Highs()
    highs.setOptionValue("output_flag", False)
    highs.setOptionValue("time_limit", float(time_limit))
    # The gain is in hundredths of strength, and its smallest step is a
    # quarter of one. "Best" means proven: no answer is better by as much as
    # a fifth of a hundredth. (Not a share of the gain: that can be large
    # for reasons no answer changes, such as a lead that cannot be reached.)
    highs.setOptionValue("mip_rel_gap", 0.0)
    highs.setOptionValue("mip_abs_gap", within)
    highs.setOptionValue("random_seed", 0)
    if threads is not None:
        highs.setOptionValue("threads", int(threads))
    infinity = highspy.kHighsInf
    for column, upper in enumerate(lp.upper):
        highs.addVar(0.0, float(upper))
        # HiGHS makes a sum as small as it can, so the gain goes in negated.
        highs.changeColCost(column, -float(gain.get(column, 0.0)))
        if lp.whole[column]:
            highs.changeColIntegrality(column, highspy.HighsVarType.kInteger)
    for terms, least, most in lp.rows:
        columns = list(terms)
        highs.addRow(
            -infinity if least == -math.inf else float(least),
            infinity if most == math.inf else float(most),
            len(columns), columns, [float(terms[column]) for column in columns])
    highs.run()
    status = highs.getModelStatus()
    if status in (highspy.HighsModelStatus.kInfeasible, highspy.HighsModelStatus.kUnboundedOrInfeasible):
        return IMPOSSIBLE, []
    found = highs.getInfo().primal_solution_status == highspy.kSolutionStatusFeasible
    if status == highspy.HighsModelStatus.kOptimal and found:
        outcome = BEST
    elif status == highspy.HighsModelStatus.kTimeLimit:
        outcome = TIME_LIMIT if found else NOTHING_FOUND
    else:
        raise RuntimeError("HiGHS stopped without an answer: " + highs.modelStatusToString(status))
    if not found:
        return outcome, []
    values = highs.getSolution().col_value
    return outcome, [round(values[column]) if whole else 0 for column, whole in enumerate(lp.whole)]
