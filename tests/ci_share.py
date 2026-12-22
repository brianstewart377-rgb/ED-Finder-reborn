"""Shares the test files out between the machines that run them on GitHub.

    python tests/ci_share.py 1 4    prints the first of four shares

The tests that use a database or start containers take nearly all the time, so
each file weighs about as much as it has of those, and the heaviest files are given out first,
each to the share with the least so far. Every file is in exactly one share.
"""
from __future__ import annotations

import ast
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
QUICK, SLOW, CONTAINERS = 1, 40, 400


def weight(source: str, name: str = "") -> int:
    """A test that is handed a database is slow; one that starts containers, slower."""
    tests = [node for node in ast.walk(ast.parse(source))
             if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("test_")]
    if "docker" in name:
        return CONTAINERS * len(tests)
    return sum(SLOW if any("database" in one.arg or "conn" in one.arg or "db" in one.arg for one in test.args.args)
               else QUICK for test in tests)


def shares(files: dict[str, int], number: int) -> list[list[str]]:
    given: list[list[str]] = [[] for _ in range(number)]
    totals = [0] * number
    for name in sorted(files, key=lambda one: (-files[one], one)):
        least = totals.index(min(totals))
        given[least].append(name)
        totals[least] += files[name]
    return [sorted(share) for share in given]


def test_files() -> dict[str, int]:
    return {path.relative_to(HERE.parent).as_posix(): weight(path.read_text(encoding="utf-8"), path.name)
            for path in sorted(HERE.rglob("test_*.py"))}


if __name__ == "__main__":
    which, of = int(sys.argv[1]), int(sys.argv[2])
    print("\n".join(shares(test_files(), of)[which - 1]))
