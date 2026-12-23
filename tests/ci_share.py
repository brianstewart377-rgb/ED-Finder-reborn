"""Shares the test files out between the machines that run them on GitHub.

    python tests/ci_share.py 1 5    prints the first of five shares

``ci_seconds.json`` says how long each slow file took there. The heaviest are
given out first, each to the share with the least so far. Every file is in
exactly one share, also one that is not in the list: it is guessed at.

When the shares have drifted apart, copy the list again: each share's log ends
with the seconds its files took.
"""
from __future__ import annotations

import ast
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
QUICK, SLOW, CONTAINERS = 0.02, 1.0, 5.0


def guess(source: str, name: str = "") -> float:
    """A test that is handed a database is slow; one that starts containers, slower."""
    tests = [node for node in ast.walk(ast.parse(source))
             if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("test_")]
    if "docker" in name:
        return CONTAINERS * len(tests)
    return sum(SLOW if any("database" in one.arg or "conn" in one.arg or "db" in one.arg for one in test.args.args)
               else QUICK for test in tests)


def shares(files: dict[str, float], number: int) -> list[list[str]]:
    given: list[list[str]] = [[] for _ in range(number)]
    totals = [0.0] * number
    for name in sorted(files, key=lambda one: (-files[one], one)):
        least = totals.index(min(totals))
        given[least].append(name)
        totals[least] += files[name]
    return [sorted(share) for share in given]


def test_files() -> dict[str, float]:
    measured = json.loads((HERE / "ci_seconds.json").read_text(encoding="utf-8"))
    names = {path.relative_to(HERE.parent).as_posix(): path for path in sorted(HERE.rglob("test_*.py"))}
    return {name: measured[name] if name in measured else guess(path.read_text(encoding="utf-8"), path.name)
            for name, path in names.items()}


if __name__ == "__main__":
    which, of = int(sys.argv[1]), int(sys.argv[2])
    print("\n".join(shares(test_files(), of)[which - 1]))
