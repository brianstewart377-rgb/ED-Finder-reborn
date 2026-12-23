"""What members send is in no log and no error report.

Three places where it was, until 23 December 2026: the API's "Slow request"
line wrote a watchlist address with the browser's key in it; an error report
carried what had been sent (a note, a plan); and the database wrote down the
values of every statement slower than two seconds. The other half of the log
rules is in tests/test_quiet_failures.py.
"""
from __future__ import annotations

import asyncio
import logging
import os
from pathlib import Path
import subprocess
import sys

import httpx
import yaml

os.environ.setdefault("CORS_ORIGINS", "https://logs-test.invalid")

from edfinder_api import main  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
# Made up for these tests; no browser holds this key.
KEY = "0b7d3c5e-made-up-for-the-test"


def test_the_slow_request_line_has_neither_the_browsers_key_nor_what_was_asked(monkeypatch, caplog):
    class SlowClock:
        """Every look at the clock is three seconds after the last."""
        now = 0.0

        def perf_counter(self) -> float:
            self.now += 3.0
            return self.now

    async def scenario():
        transport = httpx.ASGITransport(app=main.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://logs.test") as client:
            await client.get(f"/api/v2/watchlist/{KEY}/not-a-number", params={"note": "secret words"})
            await client.get("/api/no-such-address", params={"note": "secret words"})

    monkeypatch.setattr(main, "time", SlowClock())
    caplog.set_level(logging.WARNING, logger="ed_finder")
    asyncio.run(scenario())
    said = [record.getMessage() for record in caplog.records if "Slow request" in record.getMessage()]
    assert said == ["Slow request GET /api/v2/watchlist/(hidden)/not-a-number: 3000ms",
                    "Slow request GET /api/no-such-address: 3000ms"]


def test_an_error_report_is_never_given_what_was_sent():
    """Asked of the error reporter itself, as it is once an address is set
    (made up here: nothing is sent)."""
    done = subprocess.run(
        [sys.executable, "-c",
         "import sentry_sdk, edfinder_api.config; o = sentry_sdk.get_client().options; "
         "print(o['max_request_body_size'], o['send_default_pii'], o['include_local_variables'])"],
        capture_output=True, text=True, timeout=60,
        env={**os.environ, "PYTHONPATH": str(ROOT / "apps" / "api" / "src"),
             "SENTRY_DSN": "https://made-up@errors.invalid/1"})
    assert done.stdout.split() == ["never", "False", "False"], done.stderr


def test_the_database_logs_a_slow_statement_without_its_values():
    asked = yaml.safe_load((ROOT / "deploy/pi/postgres.yml").read_text())["services"]["postgres"]["command"]
    settings = dict(one.split("=", 1) for one in asked if "=" in one)
    assert settings["log_min_duration_statement"] == "2000"
    assert settings["log_parameter_max_length"] == "0"
