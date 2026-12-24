"""Shares the test files out between the machines that run them on GitHub.

    python tests/ci_share.py 1 5 2    prints the second half of the first of five shares

A machine there has four cores, and a test mostly waits for a database or for
Docker. So each machine runs two halves of its share side by side, each half with a
database server of its own: nothing in one server can be seen in the other. The
machine has only one Docker, and some tests look at all that is in it, so every file
that uses it is in a first half: never two of them at the same time.

``ci_seconds.json`` says how long each slow file took there. The heaviest are
given out first, each to the half with the least so far. Every file is in
exactly one half, also one that is not in the list: it is guessed at.

When the shares have drifted apart, copy the list again: each half's log ends
with the seconds its files took.
"""
from __future__ import annotations

import ast
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
QUICK, SLOW, CONTAINERS = 0.02, 1.0, 5.0
HALVES = 2


def guess(source: str, name: str = "") -> float:
    """A test that is handed a database is slow; one that starts containers, slower."""
    tests = [node for node in ast.walk(ast.parse(source))
             if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("test_")]
    if "docker" in name:
        return CONTAINERS * len(tests)
    return sum(SLOW if any("database" in one.arg or "conn" in one.arg or "db" in one.arg for one in test.args.args)
               else QUICK for test in tests)


def uses_docker(source: str, name: str = "") -> bool:
    """The machine's own Docker, that is: a file that needs it looks for it, or has the
    setting that keeps CI from skipping its tests. Others only stand in for it."""
    return "docker" in name or "REQUIRE_DOCKER_TESTS" in source or 'which("docker")' in source


def shares(files: dict[str, float], number: int, docker: set[str]) -> list[list[list[str]]]:
    """For each machine its two halves."""
    given: list[list[list[str]]] = [[[] for _ in range(HALVES)] for _ in range(number)]
    totals = {(half, share): 0.0 for half in range(HALVES) for share in range(number)}
    for name in sorted(files, key=lambda one: (-files[one], one)):
        half, share = min((one for one in totals if one[0] == 0 or name not in docker), key=lambda one: totals[one])
        given[share][half].append(name)
        totals[half, share] += files[name]
    return [[sorted(half) for half in share] for share in given]


def with_docker() -> set[str]:
    return {path.relative_to(HERE.parent).as_posix() for path in HERE.rglob("test_*.py")
            if uses_docker(path.read_text(encoding="utf-8"), path.name)}


def test_files() -> dict[str, float]:
    measured = json.loads((HERE / "ci_seconds.json").read_text(encoding="utf-8"))
    names = {path.relative_to(HERE.parent).as_posix(): path for path in sorted(HERE.rglob("test_*.py"))}
    return {name: measured[name] if name in measured else guess(path.read_text(encoding="utf-8"), path.name)
            for name, path in names.items()}


if __name__ == "__main__":
    which, of, half = (int(one) for one in sys.argv[1:4])
    print("\n".join(shares(test_files(), of, with_docker())[which - 1][half - 1]))
