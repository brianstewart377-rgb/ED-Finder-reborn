"""No em or en dash in the words the API and the plugin say: a refusal, a
shared page's title, a line in EDMC's window. (apps/web/src/lib/no-dashes.test.ts
holds the pages to the same.) What a comment or a docstring says does not
count. A minus sign is another letter."""
from __future__ import annotations

import ast
from pathlib import Path
import re

import pytest

ROOT = Path(__file__).resolve().parents[1]
DASH = re.compile("[\u2012-\u2015]|&[mn]dash;")
WHERE = ("apps/api/src", "apps/edmc-plugin/EDFinder")


def said(source: str) -> list[str]:
    """The strings of a Python file with a dash in them, less its docstrings."""
    tree = ast.parse(source)
    docstrings = {id(node.body[0].value) for node in ast.walk(tree)
                  if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef))
                  and node.body and isinstance(node.body[0], ast.Expr)}
    return [node.value for node in ast.walk(tree)
            if isinstance(node, ast.Constant) and isinstance(node.value, str)
            and id(node) not in docstrings and DASH.search(node.value)]


@pytest.mark.parametrize("folder", WHERE)
def test_no_dash_in_what_is_said(folder):
    files = sorted((ROOT / folder).rglob("*.py"))
    assert files
    found = {str(file.relative_to(ROOT)): words for file in files if (words := said(file.read_text(encoding="utf-8")))}
    assert found == {}


def test_no_dash_in_the_words_kept_as_data():
    """The catalogue of builds and the rules, whose words the pages show, and
    the plugin's page of instructions."""
    files = [*(ROOT / "apps/api/src").rglob("*.json"), *(ROOT / "apps/edmc-plugin/EDFinder").rglob("*.md")]
    assert len(files) > 5
    assert [str(file.relative_to(ROOT)) for file in files if DASH.search(file.read_text(encoding="utf-8"))] == []


def test_a_dash_is_found_but_not_in_a_comment():
    source = '"""A — B"""\n# C — D\ndef say(name):\n    """E – F"""\n    return f"{name} — it" + "1–2"\n'
    assert sorted(said(source)) == [" — it", "1–2"]
