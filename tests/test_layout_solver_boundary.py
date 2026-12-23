"""Keep the layout solver to Plan's engine and HiGHS.

It may use Python's own library, the planner (``edfinder_api.cpe``), the
point rules the planner itself uses, and HiGHS, in one file only. That is
what lets it run anywhere a plan can be handed to it: no database, no web
server, nothing of the rest of the app.
"""
from __future__ import annotations

import ast
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SOLVER = ROOT / "apps" / "api" / "src" / "edfinder_api" / "layout_solver"
# The one file that knows HiGHS.
HIGHS_FILE = "highs.py"


def allowed(module: str, source: Path) -> bool:
    return (
        module.split(".")[0] in sys.stdlib_module_names
        or module == "edfinder_api.cpe" or module.startswith("edfinder_api.cpe.")
        or module == "edfinder_api.mechanics.cp_rules"
        or (module == "highspy" and source.name == HIGHS_FILE)
    )


def imports(source: Path) -> list[str]:
    found = []
    for node in ast.walk(ast.parse(source.read_text(encoding="utf-8"), filename=str(source))):
        if isinstance(node, ast.Import):
            found.extend(alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and not node.level:
            # "from edfinder_api.mechanics import cp_rules" names the module by its parts.
            found.extend(f"{node.module}.{alias.name}" if node.module == "edfinder_api.mechanics"
                         else node.module for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            # A relative import stays inside the package, which has no folders.
            assert node.level == 1, f"{source}: {ast.unparse(node)}"
    return found


@pytest.mark.parametrize("source", sorted(SOLVER.rglob("*.py")), ids=lambda path: path.name)
def test_the_solver_imports_only_the_planner_and_highs(source: Path) -> None:
    for module in imports(source):
        assert allowed(module, source), f"{source.name}: forbidden import {module}"


def test_every_file_of_the_solver_is_checked() -> None:
    names = sorted(path.name for path in SOLVER.rglob("*.py"))
    assert names == ["__init__.py", "__main__.py", "bodies.py", "demolish.py", "engine.py", "highs.py", "model.py", "order.py",
                     "problem.py", "solving.py", "stops.py"]
    assert "highspy" in imports(SOLVER / HIGHS_FILE)
