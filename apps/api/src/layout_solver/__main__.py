"""The layout solver from a command line.

    python -m edfinder_api.layout_solver solve REQUEST.json [--out RESULT.json] [--json]
    python -m edfinder_api.layout_solver check

``solve`` reads a request (a file, or - for what is typed or piped in),
prints the proposed layout in plain words, and with --out also writes it as
JSON. --json prints only the JSON. ``check`` solves a small made-up system,
to show that the solver and HiGHS work on this machine.

A request is JSON with ``plan`` (what the Plan page sends to be evaluated),
``predicted_surface_slots`` (the bodies whose ground count is a prediction),
``body_names`` (only for the printed plan) and ``options`` (problem.py).
"""

from __future__ import annotations

import argparse
import contextlib
import json
import os
import platform
import sys
from collections.abc import Iterator, Sequence
from pathlib import Path

from edfinder_api.cpe.catalogue import planner_facilities

from . import highs
from .problem import BadRequest, Disagreement, NoPlan, Problem, options_from_json, problem_from_json
from .solving import Solution, solution_to_json, solve

# A made-up system, only for ``check``: one star and one rocky planet with a
# small port in orbit and two free ground slots. It is nobody's system.
CHECK_REQUEST = {
    "plan": {
        "system_id64": "1",
        "bodies": [
            {"body_ref": "star", "orbital_slots": 0, "surface_slots": 0, "is_landable": False,
             "is_ringed": False, "economy": {"kind": "other_star"}},
            {"body_ref": "planet", "orbital_slots": 3, "surface_slots": 2, "is_landable": True,
             "is_ringed": False, "economy": {"kind": "rocky_body", "parent_ref": "star"}},
        ],
        "sites": [{"site_id": "port", "facility_id": "orbital_outpost_civilian", "body_ref": "planet",
                   "slot_kind": "orbital", "status": "complete"}],
    },
    "options": {"targets": [{"body_ref": "planet", "first": "Refinery"}]},
}


@contextlib.contextmanager
def own_output_only() -> Iterator[None]:
    """HiGHS prints a line of its own when it first starts. Send it to the
    error stream, so that what this command prints is only its own."""
    sys.stdout.flush()
    saved = os.dup(1)
    try:
        os.dup2(2, 1)
        yield
    finally:
        sys.stdout.flush()
        os.dup2(saved, 1)
        os.close(saved)


def in_words(problem: Problem, solution: Solution) -> list[str]:
    """The solution as lines a person can read."""
    catalogue = planner_facilities()

    def body(ref: str | None) -> str:
        return problem.body_names.get(ref, ref) if ref is not None else "unplaced"

    def facility(facility_id: str) -> str:
        # The catalogue's fuller name where it has one ("Surface - Hub - Refinery").
        template = catalogue[facility_id]
        return (template.stat_effects.get("source_fields") or {}).get("structure") or template.name

    count = len(solution.new_sites)
    lines = [
        f"{count} new build{'' if count == 1 else 's'}, {solution.tonnes:,} t of cargo to haul. "
        + ("No better layout exists for what was asked." if solution.proven
           else "The time ran out: this is the best layout found so far.")
        + f" Solved in {solution.seconds:.2f} s.",
        "Points (T2, T3): {} / {} now, {} / {} after.".format(*solution.points_before, *solution.points_after),
    ]
    for result in solution.targets:
        asked = result.target.first + (f", then {result.target.second}" if result.target.second else "")
        lines.append(f"Target at {body(result.body_ref)} (port {result.site_id}), asked for {asked}:")
        lines.append("    " + ", ".join(f"{name} {strength:.2f}" for name, strength in result.economies.items()))
        for lead, short in result.short_by.items():
            lines.append(f"    NOT REACHED: {lead}, short by {short:.2f}")
    if solution.blocked_kept:
        lines.append("Kept planned steps that Plan blocks (left as they are): " + ", ".join(solution.blocked_kept))
    if solution.new_sites:
        lines.append("Build in this order:")
    for number, step in enumerate(solution.new_sites, start=1):
        where = f"{body(step.site.body_ref)} ({'ground' if step.site.slot_kind == 'surface' else 'orbit'})"
        notes = []
        if step.role == "port":
            notes.append("becomes the port on the ground there" if step.site.slot_kind == "surface"
                         else "becomes the port in orbit there")
        elif step.role == "nested_port":
            notes.append("beside the port there")
        # What it does for a watched port, other than a weak link.
        notes.extend(f"{item.economy} +{item.strength:.2f} at port {item.port_site_id}"
                     for item in step.adds if item.link != "weak")
        if step.on_predicted_slots:
            notes.append("GUESS: the ground-slot count there is a prediction")
        figures = [f"{amount:+d} {name}" for name, amount in (("T2", step.t2), ("T3", step.t3)) if amount]
        figures.append(f"{step.tonnes:,} t")
        lines.append(f"{number:4d}. {facility(step.site.facility_id)} at {where} [{', '.join(figures)}]"
                     + ("  (" + "; ".join(notes) + ")" if notes else ""))
    return lines


def main(arguments: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m edfinder_api.layout_solver", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    solving = commands.add_parser("solve", help="solve a request")
    solving.add_argument("request", help="the request file, or - to read it from what is piped in")
    solving.add_argument("--out", help="also write the result as JSON to this file")
    solving.add_argument("--json", action="store_true", help="print the result as JSON, and nothing else")
    commands.add_parser("check", help="show that the solver works on this machine")
    chosen = parser.parse_args(arguments)

    try:
        if chosen.command == "check":
            request = CHECK_REQUEST
        else:
            text = sys.stdin.read() if chosen.request == "-" else Path(chosen.request).read_text(encoding="utf-8")
            request = json.loads(text)
        problem = problem_from_json({key: value for key, value in request.items() if key != "options"}
                                    if isinstance(request, dict) else request)
        options = options_from_json(request.get("options"))
        with own_output_only():
            solution = solve(problem, options)
    except (BadRequest, NoPlan, OSError, json.JSONDecodeError) as error:
        print(f"FAILED: {error}")
        return 2
    except Disagreement as error:
        print(f"FAILED: the solver's result did not pass Plan's own check, so no plan is given. {error}")
        return 1

    if chosen.command == "check":
        with own_output_only():
            version = highs.version()
        built = len(solution.new_sites)
        if not solution.proven or built < 1:
            print("FAILED: the made-up system was not solved as expected.")
            return 1
        print(f"DONE: the layout solver works on this machine. Python {platform.python_version()}, "
              f"HiGHS {version}, {platform.machine()}. The made-up system was solved in "
              f"{solution.seconds:.2f} s ({built} build{'' if built == 1 else 's'}), and Plan confirmed it.")
        return 0
    result = solution_to_json(solution)
    if chosen.out:
        Path(chosen.out).write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8")
    if chosen.json:
        print(json.dumps(result, indent=1))
    else:
        print("\n".join(in_words(problem, solution)))
        if chosen.out:
            print(f"DONE: the result is also in {chosen.out}.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
