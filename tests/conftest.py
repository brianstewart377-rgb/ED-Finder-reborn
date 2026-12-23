"""Put the importer and API source folders on the import path for tests, and
say in CI's log how long each slow test file took (tests/ci_share.py)."""
import collections
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
for folder in (ROOT, ROOT / "apps" / "api" / "src", ROOT / "apps" / "importer" / "src"):
    if str(folder) not in sys.path:
        sys.path.insert(0, str(folder))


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
