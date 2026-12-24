"""Every test file runs on exactly one of GitHub's machines, in one of its two halves."""
import re
from pathlib import Path

from tests.ci_share import HALVES, guess, shares, test_files, uses_docker, with_docker

test_files.__test__ = False  # type: ignore[attr-defined]
ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = (ROOT / ".github" / "workflows" / "tests.yml").read_text(encoding="utf-8")


def test_every_test_file_is_in_exactly_one_half_of_one_share():
    files = test_files()
    assert "tests/test_ci_share.py" in files and len(files) > 80
    for number in (1, 2, 4, 7):
        given = [name for share in shares(files, number, with_docker()) for half in share for name in half]
        assert sorted(given) == sorted(files)


def test_the_halves_are_about_as_heavy_as_each_other():
    files = test_files()
    totals = [sum(files[name] for name in half) for share in shares(files, 5, with_docker()) for half in share]
    assert max(totals) <= 1.2 * min(totals)


def test_two_files_that_use_the_machines_docker_never_run_at_the_same_time():
    docker = with_docker()
    assert {"tests/test_deploy_docker.py", "tests/test_update_docker.py", "tests/test_update_stops_docker.py",
            "tests/test_update_cut_off_docker.py", "tests/test_restore_docker.py", "tests/test_backup.py", "tests/test_pi_report.py",
            "tests/test_eddn_check.py"} <= docker
    assert "tests/test_galaxy_update_launcher.py" not in docker, "its docker is a stand-in"
    for number in (1, 5):
        for share in shares(test_files(), number, docker):
            assert len(share) == HALVES == 2 and not docker & set(share[1])
    assert uses_docker("", "test_new_docker.py") and not uses_docker("def test_a(): ...", "test_new.py")


def test_a_file_with_no_time_yet_is_guessed_at_and_a_database_test_weighs_more():
    assert guess("def test_a(database): ...") > 10 * guess("def test_a(tmp_path): ...")


def test_the_workflow_runs_both_halves_of_every_share_each_with_a_server_of_its_own():
    asked = re.search(r"share: \[([\d, ]+)\]", WORKFLOW)
    runs = re.findall(r'ci_share\.py \$\{\{ matrix\.share \}\} (\d+) (\d+) > "\$out/(\w+)\.txt"\n', WORKFLOW)
    assert asked and [(half, name) for _, half, name in runs] == [("1", "first"), ("2", "second")]
    for of, _, name in runs:
        assert [int(one) for one in asked.group(1).split(",")] == list(range(1, int(of) + 1))
        assert WORKFLOW.count('pytest -q --durations=5 < "$out/%s.txt"' % name) == 1
    # The second is told of the other server, and what either half ends with is what the step ends with.
    for setting in ("SYSTEM_STATE_TEST_DSN", "RATINGS_V4_VALIDATION_DATABASE_URL"):
        assert re.search(r"^      %s: postgresql://postgres@localhost:5432/" % setting, WORKFLOW, re.MULTILINE)
        assert '%s="${%s/5432/5433}"' % (setting, setting) in WORKFLOW
    assert "- 5432:5432\n" in WORKFLOW and "- 5433:5432\n" in WORKFLOW
    assert '< "$out/first.txt" || ended=$?\n          wait "$second" || ended=$?\n' in WORKFLOW
    assert '          exit "$ended"\n' in WORKFLOW
