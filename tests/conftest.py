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
# The API does not start without it. A file that leaves it to another one works only beside
# that one: three did, and which stand together changes with each new file (tests/ci_share.py).
os.environ.setdefault("CORS_ORIGINS", "https://tests.invalid")


@pytest.fixture(autouse=True)
def nothing_kept_from_the_test_before():
    """How many events an account sent today is kept in memory, and so is what the searches
    for missing time came to; each test has a database of its own."""
    store = sys.modules.get("edfinder_api.journal.store")
    if store is not None:
        store.kept_today.forget()
    missing_time = sys.modules.get("edfinder_api.exobiology.missing_time")
    if missing_time is not None:
        missing_time._kept.clear()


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
