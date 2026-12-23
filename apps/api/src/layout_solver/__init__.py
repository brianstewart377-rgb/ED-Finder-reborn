"""Plan's layout solver: you say what market each port should have, or what the
system's stats should come to, and it proposes which facilities to build on
which body (roadmap steps S1, S2 and S4).

It works from Plan's own engine (``edfinder_api.cpe``) and HiGHS, and needs
nothing else: no database and no web server. A plan goes in and a plan comes
out, so the same code runs wherever it is put (the API, a worker on another
machine, a command line). It is not sized for any one machine: the time
limit and the processor threads are options.

    from edfinder_api.layout_solver import Options, Target, problem_from_json, solve

    solution = solve(problem_from_json(request), Options(targets=(Target("Refinery", body_ref="..."),)))

From a command line: ``python -m edfinder_api.layout_solver solve request.json``.

``solve_stops`` gives the range of layouts one request could mean, from the
cheapest to the strongest: the stops of the Plan page's slider (stops.py).

Every solution has been confirmed by Plan's engine before it is returned
(solving.py): its steps pass Plan's check in the order given, and its markets
and stats are Plan's figures.
"""

from .bodies import Choice, Choices, body_choices, choices_to_json
from .problem import (
    BadRequest,
    Disagreement,
    Floor,
    NoPlan,
    Options,
    Problem,
    Target,
    options_from_json,
    problem_from_json,
)
from .solving import Adds, FloorResult, NewSite, Solution, TargetResult, solution_to_json, solve
from .stops import Stop, Stops, solve_stops, stops_to_json

__all__ = [
    "Adds", "BadRequest", "Choice", "Choices", "Disagreement", "Floor", "FloorResult", "NewSite", "NoPlan", "Options", "Problem", "Solution",
    "Stop", "Stops", "Target", "TargetResult", "options_from_json", "problem_from_json",
    "body_choices", "choices_to_json", "solution_to_json", "solve", "solve_stops", "stops_to_json",
]
