"""How the API opens its connections to the database when it starts."""
from __future__ import annotations

import asyncio
import os

import asyncpg
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://example.test")

from edfinder_api import main, state  # noqa: E402


class _Pool:
    async def close(self) -> None:
        pass


def test_no_connection_is_kept_open_for_nobody(monkeypatch: pytest.MonkeyPatch) -> None:
    """Five are opened at the start, so the first members do not wait for them.
    After five quiet minutes none is left: from asyncpg 0.32 on, `min_size`
    would keep that many open for good."""
    asked: list[dict] = []
    real = asyncpg.create_pool

    async def create_pool(**settings: object) -> _Pool:
        asked.append(settings)
        real(**settings)  # which refuses settings that do not go together
        return _Pool()

    async def no_cache() -> None:
        raise OSError("no cache here")

    monkeypatch.setattr(main.asyncpg, "create_pool", create_pool)
    monkeypatch.setattr(main, "connect_redis", no_cache)

    async def start_and_stop() -> None:
        async with main.lifespan(main.app):
            pass

    before = state.get_pool_singleton()
    try:
        asyncio.run(start_and_stop())
    finally:
        state.set_pool(before)
        state.set_readonly_pool(before)
    assert (asked[0]["init_size"], asked[0]["min_size"]) == (5, 0)
    assert all(pool["min_size"] == 0 for pool in asked)
