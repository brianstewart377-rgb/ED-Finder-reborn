"""Two members in one browser: a page shown for one is not answered as the
other (apps/api/src/edfinder_api/auth.py, ``get_request_user``).

The sign-in is a cookie, which every tab of a browser shares. A tab left open
as one member while another signs in would otherwise save the first one's
notes, marks and figures to the second one's account, and show the second
one's to the first. The members here are made up.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import os
from pathlib import Path
import re
import uuid

from fastapi import FastAPI, Request
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://somebody-else-test.invalid")

from edfinder_api import auth  # noqa: E402

MINE, THEIRS = uuid.uuid4(), uuid.uuid4()
ROUTERS = Path(auth.__file__).resolve().parent / "routers"


@pytest.fixture
def ask(monkeypatch):
    """Ask who is signed in, as a page shown for somebody would."""
    async def load_session(_pool, token, *, rotate=False, asked_from=''):
        account = {"mine": MINE, "theirs": THEIRS}.get(token)
        now = datetime.now(timezone.utc)
        return account and auth.SessionAuthentication(
            user=auth.AuthenticatedUser(account_id=account, commander_name=None, is_owner=False,
                                        recent_auth_at=now, session_id=uuid.uuid4()),
            rotated_token=None, absolute_expires_at=now)

    monkeypatch.setattr(auth, "load_session", load_session)
    monkeypatch.setattr(auth, "get_pool_singleton", lambda: object())
    app = FastAPI()

    @app.get("/who")
    async def who(request: Request) -> dict:
        user = await auth.get_request_user(request)
        return {"account": str(user.account_id) if user else None}

    def asking(cookie: str | None, shown_for: str | None = None) -> httpx.Response:
        async def one() -> httpx.Response:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://site.invalid") as site:
                headers = {} if shown_for is None else {"X-Signed-In-As": shown_for}
                if cookie:
                    headers["Cookie"] = f"{auth.settings.auth_session_cookie_name}={cookie}"
                return await site.get("/who", headers=headers)
        return asyncio.run(one())
    return asking


def test_a_page_shown_for_another_member_is_refused_and_told_so(ask):
    refused = ask("theirs", str(MINE))
    assert refused.status_code == 403
    assert refused.json()["detail"] == auth.SOMEBODY_ELSE
    # What the page goes by, to ask who is signed in now.
    assert refused.headers["X-Signed-In-As"] == "somebody-else"
    assert str(THEIRS) not in refused.text


@pytest.mark.parametrize("shown_for", [str(MINE), str(MINE).upper(), None, ""])
def test_a_members_own_page_and_one_that_does_not_say_are_answered(ask, shown_for):
    assert ask("mine", shown_for).json() == {"account": str(MINE)}


def test_what_is_not_an_account_is_nobodys_page(ask):
    assert ask("mine", "somebody").status_code == 403


def test_a_page_of_a_member_who_has_signed_out_is_signed_out(ask):
    assert ask(None, str(MINE)).json() == {"account": None}


def test_every_part_of_the_site_asks_who_is_signed_in_the_one_way():
    """Only the question "who is signed in?" itself goes by the cookie alone:
    a page has to be able to learn that it is somebody else now."""
    past = {
        path.name: re.findall(r"\b(?:load_session|get_request_authentication)\(", path.read_text(encoding="utf-8"))
        for path in ROUTERS.glob("*.py")
    }
    assert {name: len(found) for name, found in past.items() if found} == {"auth.py": 1}
