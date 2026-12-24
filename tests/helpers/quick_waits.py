"""A quicker wait between two looks, for the programs a test starts.

The deploy scripts look whether something is so, wait a second (or three, or twenty) and
look again. In a test what they wait for takes a tenth of that, so most of the time went
by with nothing going on: on CI 97 of the 230 seconds of tests/test_deploy_docker.py. With
this they wait a tenth as long and look again. Nothing else is different: the clock is the
real one, so "well for so many seconds in a row" and "not healthy after so many seconds"
last as long as they say.

Through a sitecustomize, which every Python reads as it starts, so that it holds for the
scripts that a script starts too.
"""
from __future__ import annotations

from pathlib import Path

TEXT = '''import time

_sleep = time.sleep
time.sleep = lambda seconds: _sleep(seconds / 10)
'''


def quick_waits(folder: Path, more: str = "") -> str:
    """The PYTHONPATH for it. `more` is what else every Python is to be told."""
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "sitecustomize.py").write_text(TEXT + more)
    return str(folder)
