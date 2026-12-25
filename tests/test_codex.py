"""My codex (edfinder_api/exobiology/codex.py), without a database."""
from __future__ import annotations

import json
import os
from pathlib import Path

os.environ.setdefault("CORS_ORIGINS", "https://codex-test.invalid")

from edfinder_api.routers import exobiology_codex as route  # noqa: E402
from tests.helpers import my_codex  # noqa: E402

FIXTURE = Path(__file__).resolve().parents[1] / "apps/web/cypress/fixtures/journeys/exobiology-codex.json"


def recorded() -> dict:
    return route.answer(my_codex.read_from(my_codex.STORY, here=18)).model_dump(mode="json")


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(recorded(), indent=2) + "\n", encoding="utf-8")
