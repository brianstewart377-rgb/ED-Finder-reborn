"""One system's economies, for its own page (Inspect) and Compare:
``GET /api/find/economy/system/{id64}`` (``find_economy.system_answer``,
``find_card.system_card``). Ratings rebuild, step 7.

Every economy a body of the system suits, strongest first, each with its
best body, worked out from the galaxy tables by the planner's own code, as a
card is. The galaxy is the twelve real fixture systems with Sol inhabited, as
in tests/test_find_economy.py; Find keeps facts for eight of them, the ones
within 500 ly of Sol.

Runs on PostgreSQL 18 with every migration applied; needs
RATINGS_V4_VALIDATION_DATABASE_URL, like the other database tests.
"""
from __future__ import annotations

import asyncio
import json
import os

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://find-economy-system-test.invalid")

from fastapi import HTTPException  # noqa: E402

from edfinder_api import find_card, find_economy  # noqa: E402
from edfinder_api import models_find_economy as models  # noqa: E402
from edfinder_api.cpe.body_facts import ECONOMIES, strongest, strongest_key  # noqa: E402
from spansh_delta import speed_trial  # noqa: E402
from tests.test_economy_facts import body_facts_of  # noqa: E402
from tests.test_find_card import card_of  # noqa: E402
from tests.test_find_economy import near  # noqa: E402,F401
from tests.helpers.find_database import _api_pool, reach_database  # noqa: E402,F401
from tests.test_galaxy_scores import template  # noqa: E402,F401
from tests.test_galaxy_update import SOL  # noqa: E402
from tests.test_reach import FAR_AWAY, WITHIN_500_OF_SOL, copy_of  # noqa: E402


def system(galaxy, id64: int) -> dict:
    async def scenario():
        pool = await _api_pool(galaxy.connection)
        try:
            return await find_economy.system_answer(id64, pool)
        finally:
            await pool.close()
    return asyncio.run(scenario())


def test_sols_page_has_every_economy_strongest_first(near):
    """By hand, from what the design works through for Sol and the card with
    no economy (tests/test_find_card.py): Persephone's Extraction, up to 7.4;
    then High Tech and Tourism level at 6.0. Then, at the same icy body:
    Industrial (the port starts with 1.0, and five ground hubs of 0.8),
    Military and Refinery level at 4.0 (five of 0.8, starting from none),
    and Agriculture last, its farms cut by the icy penalty to 0.4."""
    answer = system(near, SOL)
    picks = answer["card"]["picks"]
    assert [(pick["economies"], pick["body"]["name"], pick["numbers"][0]["port_starts_with"],
             pick["numbers"][0]["each_facility_adds"], pick["numbers"][0]["ground_part"],
             pick["level_with_previous"]) for pick in picks] == [
        (["Extraction"], "Persephone", 1.4, 1.2, 7.4, False),
        (["HighTech"], "Persephone", 0.0, 1.2, 6.0, False),
        (["Tourism"], "Persephone", 0.0, 1.2, 6.0, True),
        (["Industrial"], "Persephone", 1.0, 0.8, 5.0, False),
        (["Military"], "Persephone", 0.0, 0.8, 4.0, False),
        (["Refinery"], "Persephone", 0.0, 0.8, 4.0, True),
        (["Agriculture"], "Persephone", 0.0, 0.4, 2.0, False),
    ]
    # The first are the card's with no economy asked for, word for word.
    assert picks[:3] == card_of(near, SOL)["picks"]
    assert answer["card"]["also_level"] == [] and answer["card"]["in_step"] is True
    assert (answer["id64"], answer["id"]) == (SOL, str(SOL))
    assert answer["facts"]["version"] == find_economy.VERSION


def test_every_system_find_keeps_facts_for_has_its_page(near):
    """For each, every economy that a body suits, ranked as the Strongest
    order ranks their best bodies; the room and the picks a card with no
    economy shows; each rule cited explained; and an answer the API's own
    model takes."""
    kept = {row[0] for row in near.all("SELECT system_id64 FROM v3_state.economy_facts")}
    assert kept == WITHIN_500_OF_SOL
    for id64 in sorted(kept):
        answer = system(near, id64)
        models.EconomySystemResponse.model_validate(answer)
        card = answer["card"]
        bodies = body_facts_of(near, id64)
        ranked = sorted(
            ((strongest_key(strongest(bodies, economy), economy), -position, economy)
             for position, economy in enumerate(ECONOMIES) if strongest(bodies, economy) is not None),
            reverse=True)
        assert [pick["economies"] for pick in card["picks"]] == [[economy] for _, _, economy in ranked]
        for (_, _, economy), pick in zip(ranked, card["picks"], strict=True):
            assert pick["body"]["id"] == strongest(bodies, economy).body_ref
        assert [pick["level_with_previous"] for pick in card["picks"]] == [
            position > 0 and key == ranked[position - 1][0] for position, (key, _, _) in enumerate(ranked)]
        # What Find's own card shows of the system, with the game's count of
        # its bodies, which the answer reads beside the bodies.
        assert card["room"]["bodies_total"] == near.all(
            "SELECT source_body_count FROM {s}.systems WHERE id64 = %s", id64)[0][0]
        shown = card_of(near, id64, bodies_total=card["room"]["bodies_total"])
        assert card["room"] == shown["room"]
        assert card["picks"][:len(shown["picks"])] == shown["picks"]
        assert card["in_step"] is True
        assert set(answer["rules"]) == find_card.rule_ids_of(card)
        assert answer["guide_pages"] == {name: list(pages) for name, pages in find_card.GUIDE_PAGES.items()}


def test_a_page_says_when_the_galaxy_tables_have_moved_on(near):
    rows = speed_trial.read(near.connection, near.schema, [SOL])[SOL]
    known = card_of(near, SOL)["room"]["bodies_known"]
    assert find_card.system_card(rows, stored_bodies_known=known)["in_step"] is True
    assert find_card.system_card(rows, stored_bodies_known=known - 1)["in_step"] is False
    assert find_card.system_card(rows, stored_ground_slots=0)["in_step"] is False


def test_a_system_find_keeps_no_facts_for_is_not_answered(near):
    """Beyond 500 ly of inhabited space Find works nothing out, and a system
    unknown to the galaxy has nothing to work out."""
    for id64 in (FAR_AWAY, 1):
        with pytest.raises(HTTPException) as refused:
            system(near, id64)
        assert (refused.value.status_code, refused.value.detail) == (404, find_economy.NOT_IN_FACTS)


def test_before_the_facts_are_worked_out_the_page_is_told_so(template):  # noqa: F811
    with copy_of(template) as galaxy:
        with pytest.raises(HTTPException) as refused:
            system(galaxy, SOL)
    assert refused.value.status_code == 503
    assert "have not been worked out yet" in refused.value.detail


# -- the route ---------------------------------------------------------------------------


def get(monkeypatch, path: str, answer=None, cached=None) -> tuple[int, dict, list, list]:
    """Ask the route through the API itself; the database step is replaced."""
    import httpx

    from edfinder_api.main import app
    from edfinder_api.routers import find_economy as route

    asked: list = []
    kept: list = []

    async def stand_in(id64, pool):
        asked.append(id64)
        if isinstance(answer, Exception):
            raise answer
        return answer

    async def cache_get(key, redis):
        kept.append(("get", key))
        return cached

    async def cache_set(key, value, ttl, redis):
        kept.append(("set", key, ttl))

    app.dependency_overrides[route.get_pool] = lambda: None
    app.dependency_overrides[route.get_redis] = lambda: None
    monkeypatch.setattr(route._find, "system_answer", stand_in)
    monkeypatch.setattr(route, "cache_get", cache_get)
    monkeypatch.setattr(route, "cache_set", cache_set)

    async def scenario():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://finder.test") as client:
            return await client.get(path)

    try:
        response = asyncio.run(scenario())
    finally:
        app.dependency_overrides.clear()
    return response.status_code, response.json(), asked, kept


def test_the_route_answers_one_system_and_keeps_the_answer_an_hour(near, monkeypatch):
    from edfinder_api.config import settings

    real = system(near, SOL)
    status, body, asked, kept = get(monkeypatch, f"/api/find/economy/system/{SOL}", real)
    assert (status, body, asked) == (200, json.loads(json.dumps(real)), [SOL])
    key = f"find-economy-system:v3:{find_economy.VERSION}:{SOL}"
    assert kept == [("get", key), ("set", key, settings.ttl_search)]
    # A kept answer is given without asking the database.
    status, body, asked, kept = get(monkeypatch, f"/api/find/economy/system/{SOL}", None, cached=real)
    assert (status, asked, kept) == (200, [], [("get", key)])
    # The largest id64 the database's key can hold is asked; beyond it, or
    # not a number, is refused before the database.
    _, _, asked, _ = get(monkeypatch, "/api/find/economy/system/9223372036854775807", real)
    assert asked == [9223372036854775807]
    for bad in ("9223372036854775808", "-1", "Sol", "1.5"):
        status, _, asked, _ = get(monkeypatch, f"/api/find/economy/system/{bad}", real)
        assert (status, asked) == (422, []), bad


def test_the_route_says_plainly_when_it_cannot_answer(monkeypatch):
    path = f"/api/find/economy/system/{SOL}"
    status, body, _, kept = get(monkeypatch, path, HTTPException(404, find_economy.NOT_IN_FACTS))
    assert (status, body["detail"]) == (404, find_economy.NOT_IN_FACTS)
    # Nothing is kept of an answer not given.
    assert [entry[0] for entry in kept] == ["get"]
    status, body, _, _ = get(monkeypatch, path, HTTPException(503, "still being worked out"))
    assert (status, body["detail"]) == (503, "still being worked out")
    status, body, _, kept = get(monkeypatch, path, RuntimeError("the database went away"))
    assert status == 503 and body["title"] == "Search backend temporarily unavailable"
    assert [entry[0] for entry in kept] == ["get"]
