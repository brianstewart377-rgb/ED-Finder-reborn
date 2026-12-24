"""Put the importer and API source folders on the import path for tests, and
say in CI's log how long each slow test file took (tests/ci_share.py)."""
import collections
import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
for folder in (ROOT, ROOT / "apps" / "api" / "src", ROOT / "apps" / "importer" / "src"):
    if str(folder) not in sys.path:
        sys.path.insert(0, str(folder))


@pytest.fixture(autouse=True)
def nothing_kept_from_the_test_before():
    """How many events an account sent today is kept in memory, and each test
    has a database of its own."""
    store = sys.modules.get("edfinder_api.journal.store")
    if store is not None:
        store.kept_today.forget()


def pytest_terminal_summary(terminalreporter):
    if not os.environ.get("CI"):
        return
    seconds = collections.Counter()
    for reports in terminalreporter.stats.values():
        for report in reports:
            if hasattr(report, "duration") and hasattr(report, "nodeid"):
                seconds[report.nodeid.split("::")[0]] += report.duration
    terminalreporter.section("seconds for each file, for tests/ci_seconds.json")
    for name, took in seconds.most_common():
        if took >= 1:
            terminalreporter.write_line(f'  "{name}": {round(took)},')


def pytest_sessionfinish(session):
    held = sys.modules.get("tests.test_haul_sellers")
    if held is not None and held.records.cache_info().currsize:
        same = held.records() == held.records.__wrapped__()
        print("PROFILE-RECORDS", "still as read" if same else "CHANGED BY A TEST")
        if not same:
            session.exitstatus = 1
