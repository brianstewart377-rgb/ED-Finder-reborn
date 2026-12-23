"""Sharing what a journal's scans say of the galaxy: the three addresses under
/api/v1/journal/galaxy-contributions.

What must hold: signed out nothing is offered, read or taken back; another
site cannot make a member's browser offer or take back; only what the member
sent themselves can be offered; and one member neither sees nor ends what
another shares.

The journal is the one of tests/test_journal_upload.py, sent through the API's
own route. Needs RATINGS_V4_VALIDATION_DATABASE_URL, as that does.
"""
from __future__ import annotations

import asyncio
import uuid

from fastapi import FastAPI
import httpx
import pytest

from tests.test_journal_upload import (  # noqa: F401
    MINE, THE_SITE, UPLOAD, database, journal_database, me, the_apis_own_pool, the_journal, them, upload,
)

from edfinder_api.config import limiter
from edfinder_api.deps import get_pool
from edfinder_api.routers import v3_journal as journal_route
from edfinder_api.routers import v3_journal_contributions as route

LIST = "/api/v1/journal/galaxy-contributions"
AGREED = {"policy_version": "journal-galaxy-physical-v1", "share_on_site_and_api": True}


def played(connection, monkeypatch, scenario):
    # The same stand-in for "who is asking" as the uploads' (a header).
    monkeypatch.setattr(route, "get_request_user", journal_route.get_request_user)

    async def run():
        pool = await the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(journal_route.router)
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                         base_url="http://journal.test") as client:
                return await scenario(client)
        finally:
            await pool.close()
    return asyncio.run(run())


async def send_the_journal(client) -> tuple[str, str]:
    """Send it as "mine". The import's address to offer it at, and its file."""
    file, events = the_journal()
    for event in events:
        # The page puts the game's version on each line, from the file's head.
        if event["event_type"] == "Scan":
            event["payload"]["GameVersion"] = "4.2.0.0"
    sent = await client.post(UPLOAD, json=upload(file, events), headers=me())
    assert sent.status_code == 200, sent.text
    return f"{LIST}/imports/{sent.json()['import_ids'][0]}", file["content_sha256"]


def kept(connection) -> list[tuple]:
    return connection.execute(
        "SELECT contributing_account_id, contribution_state, count(*) FROM v3_private.contribution_receipt "
        "GROUP BY 1, 2 ORDER BY 2").fetchall()


def test_a_member_offers_sees_and_takes_back_and_nobody_else_can(database, monkeypatch):  # noqa: F811
    async def scenario(client):
        address, file = await send_the_journal(client)
        asking = {**AGREED, "file_sha256": [file]}
        # Not theirs to offer, though they know its number and its file.
        theirs = await client.post(address, json=asking, headers=them())
        assert theirs.status_code == 404 and kept(database) == []

        first = await client.post(address, json=asking, headers=me())
        again = await client.post(address, json=asking, headers=me())
        assert first.status_code == 200, first.text
        # The five scans are offered once; the jump and the file's head are not facts of a body.
        assert (first.json()["new_offers"], again.json()["new_offers"], again.json()["already_offered"]) == (5, 0, 5)

        mine = (await client.get(LIST, headers=me())).json()
        assert len(mine) == 5 and {one["observation"]["system_id64"] for one in mine} == {"6131166483162"}
        assert (await client.get(LIST, headers=them())).json() == []

        one = f"{LIST}/{mine[0]['contribution_id']}/withdraw"
        assert (await client.post(one, headers=them())).status_code == 404
        assert kept(database) == [(MINE, "OFFERED", 5)]
        assert (await client.post(one, headers=me())).json() == {"withdrawn": True, "changed": True}
        assert (await client.post(one, headers=me())).json() == {"withdrawn": True, "changed": False}
        assert kept(database) == [(MINE, "OFFERED", 4), (MINE, "WITHDRAWN", 1)]

    played(database, monkeypatch, scenario)


@pytest.mark.parametrize("headers, answers", [
    ({"Origin": THE_SITE}, 401),
    ({"X-Test-Account": "mine"}, 403),
    ({"X-Test-Account": "mine", "Origin": "https://somewhere-else.example"}, 403),
])
def test_signed_out_or_from_another_site_nothing_is_offered_or_taken_back(  # noqa: F811
        database, monkeypatch, headers, answers):  # noqa: F811
    async def scenario(client):
        address, file = await send_the_journal(client)
        asking = {**AGREED, "file_sha256": [file]}
        assert (await client.post(address, json=asking, headers=headers)).status_code == answers
        assert kept(database) == []
        await client.post(address, json=asking, headers=me())
        shared = (await client.get(LIST, headers=me())).json()[0]["contribution_id"]
        assert (await client.post(f"{LIST}/{shared}/withdraw", headers=headers)).status_code == answers
        assert kept(database) == [(MINE, "OFFERED", 5)]
        if answers == 401:
            assert (await client.get(LIST, headers=headers)).status_code == 401

    played(database, monkeypatch, scenario)


def test_nothing_is_offered_without_the_members_own_yes(database, monkeypatch):  # noqa: F811
    async def scenario(client):
        address, file = await send_the_journal(client)
        for without in ({**AGREED, "share_on_site_and_api": False}, {"policy_version": AGREED["policy_version"]}, {}):
            answer = await client.post(address, json={**without, "file_sha256": [file]}, headers=me())
            assert answer.status_code == 422
        nowhere = await client.post(f"{LIST}/{uuid.uuid4()}/withdraw", headers=me())
        assert nowhere.status_code == 404 and kept(database) == []

    played(database, monkeypatch, scenario)
