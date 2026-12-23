"""Every test file runs on exactly one of GitHub's machines."""
import re
from pathlib import Path

from tests.ci_share import guess, shares, test_files

test_files.__test__ = False  # type: ignore[attr-defined]
ROOT = Path(__file__).resolve().parents[1]


def test_every_test_file_is_in_exactly_one_share():
    files = test_files()
    assert "tests/test_ci_share.py" in files and len(files) > 80
    for number in (1, 2, 4, 7):
        given = [name for share in shares(files, number) for name in share]
        assert sorted(given) == sorted(files)


def test_the_shares_are_about_as_heavy_as_each_other():
    files = test_files()
    totals = [sum(files[name] for name in share) for share in shares(files, 5)]
    assert max(totals) <= 1.2 * min(totals)


def test_a_file_with_no_time_yet_is_guessed_at_and_a_database_test_weighs_more():
    assert guess("def test_a(database): ...") > 10 * guess("def test_a(tmp_path): ...")


def test_the_workflow_runs_every_share():
    text = (ROOT / ".github" / "workflows" / "tests.yml").read_text(encoding="utf-8")
    asked = re.search(r"share: \[([\d, ]+)\]", text)
    of = re.search(r"ci_share\.py \$\{\{ matrix\.share \}\} (\d+)", text)
    assert asked and of
    assert [int(one) for one in asked.group(1).split(",")] == list(range(1, int(of.group(1)) + 1))
