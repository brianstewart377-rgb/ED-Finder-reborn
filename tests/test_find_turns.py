"""At most four Find searches run at a time, and visitors cannot keep a
member out (edfinder_api.find_turns, POST /api/find/economy).

Asked through the API's own app. The search itself is stood in for by one
that waits until the test lets it go; no database is needed.
"""
from __future__ import annotations

import asyncio
import os

import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://find-turns-test.invalid")

from edfinder_api import find_turns  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.main import app  # noqa: E402
from edfinder_api.routers import find_economy as route  # noqa: E402

SEARCH = {"economies": ["Refinery"], "reference_coords": {"x": 0, "y": 0, "z": 0}}
MEMBER = {"X-Test-Member": "yes"}
SHORT = 0.05


class Site:
    """The API, with searches that go on until they are let go."""

    def __init__(self) -> None:
        self.running = self.most = self.started = self.looked_up = 0
        self.let_go = asyncio.Event()
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://finder.test")

    async def search(self, body, pool, count_budget_ms=None):
        self.running += 1
        self.started += 1
        self.most = max(self.most, self.running)
        try:
            await self.let_go.wait()
            raise ValueError("this search failed")
        finally:
            self.running -= 1

    async def who(self, request):
        self.looked_up += 1
        return object() if request.headers.get("X-Test-Member") else None

    def ask(self, **headers) -> asyncio.Task:
        return asyncio.create_task(self.client.post("/api/find/economy", json=SEARCH, headers=headers))

    async def until_running(self, count: int) -> None:
        async with asyncio.timeout(5):
            while self.running != count:
                await asyncio.sleep(0.001)

    async def answered(self, asked: list[asyncio.Task], count: int) -> list[httpx.Response]:
        """The first so many answers, whichever of them come first."""
        async with asyncio.timeout(5):
            while sum(one.done() for one in asked) < count:
                await asyncio.sleep(0.001)
        return [one.result() for one in asked if one.done()]


@pytest.fixture
def played(monkeypatch):
    """Run a scenario against a fresh site, with a short wait for a place."""
    async def no_cache(*_) -> None:
        return None

    async def nothing() -> None:
        return None

    monkeypatch.setattr(limiter, "enabled", False)
    monkeypatch.setattr(route, "cache_get", no_cache)
    monkeypatch.setattr(route, "cache_set", no_cache)

    def run(scenario, wait: float = SHORT):
        async def whole():
            site = Site()
            monkeypatch.setattr(find_turns, "WAIT_SECONDS", wait)
            monkeypatch.setattr(find_turns, "_open_to_anyone", asyncio.Semaphore(find_turns.OPEN_TO_ANYONE))
            monkeypatch.setattr(find_turns, "_kept_for_members", asyncio.Semaphore(find_turns.KEPT_FOR_MEMBERS))
            monkeypatch.setattr(route._find, "answer", site.search)
            monkeypatch.setattr(route, "get_request_user", site.who)
            async with site.client, asyncio.timeout(20):
                return await scenario(site)

        app.dependency_overrides[route.get_pool] = nothing
        app.dependency_overrides[route.get_redis] = nothing
        try:
            return asyncio.run(whole())
        finally:
            app.dependency_overrides.clear()
    return run


def test_visitors_have_two_places_and_the_rest_are_told_to_try_again(played):
    async def scenario(site):
        asked = [site.ask() for _ in range(6)]
        turned_away = await site.answered(asked, 4)
        assert (site.most, site.started, site.running) == (2, 2, 2)
        site.let_go.set()
        await asyncio.gather(*asked)
        return turned_away

    for answer in played(scenario):
        assert (answer.status_code, answer.headers["Retry-After"]) == (503, "5")
        # The Find page shows an answer's "detail" as it stands.
        assert answer.json()["detail"] == route.BUSY


def test_a_member_searches_while_visitors_hold_every_place_they_may(played):
    async def scenario(site):
        visitors = [site.ask() for _ in range(8)]
        await site.until_running(2)
        members = [site.ask(**MEMBER) for _ in range(3)]
        await site.until_running(4)
        # A third member finds all four taken: at no time do more run.
        refused, = await site.answered(members, 1)
        assert (refused.status_code, site.most, site.started) == (503, 4, 4)
        site.let_go.set()
        await asyncio.gather(*visitors, *members)

    played(scenario)


def test_a_place_is_given_back_also_by_a_search_that_failed(played):
    async def scenario(site):
        site.let_go.set()
        # Each of these fails, one after another: more than there are places.
        answers = [await site.ask() for _ in range(6)]
        assert [one.status_code for one in answers] == [503] * 6
        assert site.started == 6 and all(one.json()["detail"] != route.BUSY for one in answers)
        assert site.looked_up == 0, "nobody is looked up while there is room"

    played(scenario)


def test_one_who_waits_gets_the_place_that_comes_free(played):
    async def scenario(site):
        first = [site.ask() for _ in range(2)]
        await site.until_running(2)
        waiting = site.ask()
        await asyncio.sleep(SHORT)
        assert site.started == 2 and not waiting.done()
        site.let_go.set()
        await asyncio.gather(*first, waiting)
        assert site.started == 3

    played(scenario, wait=5)


def test_a_search_that_cannot_be_answered_takes_no_place(played):
    async def scenario(site):
        full = [site.ask() for _ in range(2)]
        await site.until_running(2)
        refused = await site.client.post("/api/find/economy", json={"economies": ["Mining"]})
        assert refused.status_code == 422
        site.let_go.set()
        await asyncio.gather(*full)

    played(scenario)
