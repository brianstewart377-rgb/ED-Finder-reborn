"""Every address of the API asks who is there before it touches a member's rows.

This walks the running app's own list of addresses, so a new one is tried the
day it is added. Each is run as a signed-out browser on the site's own pages,
with a database that may not be touched, and must refuse with "sign in" (401).
The few that are for everybody are named below, each with what makes that right.

IF THIS FAILS FOR AN ADDRESS YOU ADDED: does it read or write anything that
belongs to a member? Then it needs the check (edfinder_api.auth,
get_request_user) as the first thing it does. Only one that gives everybody the
same belongs on the list below.

What the check itself does with real cookies (signing out, running out, the
hourly change) is in tests/test_invites.py; no database is needed here.
"""
from __future__ import annotations

import asyncio
import inspect
import os
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException
from fastapi.routing import APIRoute
from starlette.requests import Request

os.environ.setdefault("CORS_ORIGINS", "https://signed-in-check.invalid")

from edfinder_api import state  # noqa: E402
from edfinder_api.config import settings  # noqa: E402
from edfinder_api.main import app  # noqa: E402

THE_SITE = settings.cors_origins.split(",")[0].strip().rstrip("/")

FOR_EVERYBODY = {
    # The galaxy and the site itself: the same answer for anybody.
    "GET /s/{id64}": "a shared system's page",
    "GET /api/share/og/{id64}": "a shared system's picture",
    "GET /api/health": "whether the site answers",
    "GET /api/metrics": "counters, with nobody's name",
    "GET /api/local/autocomplete": "systems' names",
    "POST /api/find/economy": "Find (it looks at who asks only to give members a place)",
    "GET /api/find/economy/system/{id64}": "one system's economies",
    "POST /api/find/economy/system/{id64}": "the same by the slots somebody counted there: worked out, and kept nowhere",
    "GET /api/map/systems": "the map's stars",
    "GET /api/v1/generation": "which galaxy is live",
    "GET /api/v1/systems/{system_id}": "a system",
    "GET /api/v1/systems/{system_id}/bodies": "its bodies",
    "GET /api/v1/systems/{system_id}/rings": "its rings",
    "GET /api/v1/systems/{system_id}/stations": "its stations",
    "GET /api/v1/systems/{system_id64}/ports": "what its ports are like, as the game shows everybody",
    "POST /api/v1/can-claim": "where the systems it is asked about can be claimed from, the same for anybody",
    "GET /api/v1/can-claim/{system_id64}/sellers": "the stations that sell one claim and who runs them, the same for anybody",
    "GET /api/v1/can-claim/{system_id64}/opens": "which systems a claim on one brings into reach, the same for anybody",
    "GET /api/v1/systems/{system_id64}/factions": "who runs a system, as the game shows everybody",
    "GET /api/v1/plan/catalogue": "what can be built",
    "GET /api/v1/plan/cargo": "what each of them takes to build",
    "GET /api/v1/plan/systems/{system_id}/bodies": "its bodies, for Plan",
    "POST /api/v1/plan/evaluate": "works out the plan it is sent and keeps nothing",
    "POST /api/v1/plan/sell": "works out the plan it is sent and keeps nothing",
    "GET /api/v1/plugin/download": "the plugin itself",
    # Signing in and out.
    "GET /api/v1/auth/frontier/login": "the way in",
    "POST /api/v1/auth/frontier/invite": "the way in for an invited player, by the secret of their link",
    "GET /api/v1/auth/frontier/callback": "the way back from Frontier, with its own one-time state",
    "GET /api/auth/frontier/callback": "the same, at its older address",
    "GET /api/v1/auth/session": "says who is asking, which is nobody when signed out",
    "POST /api/v1/auth/logout": "ends the asker's own session",
}


# What an address reads before it asks who is there, where that must be right.
SENT = {"ask": MagicMock(name="ask", reach=50)}


def every_address(routes) -> dict[str, APIRoute]:
    found: dict[str, APIRoute] = {}
    for route in routes:
        if isinstance(route, APIRoute):
            found.update({f"{method} {route.path}": route for method in route.methods})
        else:
            inner = getattr(route, "original_router", None) or route
            found.update(every_address(getattr(inner, "routes", None) or []))
    return found


ADDRESSES = every_address(app.routes)


class Untouched:
    """A database that must not be asked anything."""

    def __getattr__(self, name):
        raise AssertionError(f"the database was used (.{name}) before anybody was asked to sign in")


def signed_out(method: str, path: str) -> Request:
    return Request({"type": "http", "method": method, "path": path, "raw_path": path.encode(), "scheme": "https",
                    "server": ("signed-in-check.invalid", 443), "client": ("203.0.113.9", 5000), "query_string": b"",
                    "headers": [(b"origin", THE_SITE.encode())], "app": app, "path_params": {}})


async def ask_signed_out(name: str, route: APIRoute) -> object:
    """Run the address's own checks and then its own code, past the reading of
    what was sent: a signed-out visitor who sends everything rightly."""
    request = signed_out(*name.split(" ", 1))
    for needed in route.dependencies:
        await needed.dependency(request)
    return await run_with(inspect.unwrap(route.endpoint), request)


def is_a_check(one: inspect.Parameter) -> bool:
    """Something the address has worked out first from the request: who is
    asking, such as the owner alone for the members' page."""
    needed = getattr(one.default, "dependency", None)
    return callable(needed) and "request" in inspect.signature(needed).parameters


async def run_with(code, request: Request) -> object:
    given = {}
    asked = inspect.signature(code).parameters.values()
    for one in asked:
        if is_a_check(one):
            given[one.name] = await run_with(one.default.dependency, request)
    for one in asked:
        if one.name in given:
            continue
        if one.name == "request" or one.annotation in (Request, "Request"):
            given[one.name] = request
        elif one.name in ("pool", "conn", "redis"):
            given[one.name] = Untouched()
        elif one.name == "authorization":
            given[one.name] = None
        else:
            given[one.name] = SENT.get(one.name) or MagicMock(name=one.name)
    answer = code(**given)
    return await answer if inspect.isawaitable(answer) else answer


def test_the_whole_api_is_walked():
    assert len(ADDRESSES) > 80
    assert {"GET /api/v1/haul", "PUT /api/v1/my-plans/{system_id64}/plan", "GET /api/health",
            "POST /api/v1/exobiology/nothing-on-board"} <= set(ADDRESSES)
    gone = sorted(set(FOR_EVERYBODY) - set(ADDRESSES))
    assert not gone, "take these off the list of addresses for everybody: they are not there any more"


def test_what_can_be_sent_signed_out_is_worked_out_or_signs_in_or_out():
    """What is kept for somebody is kept on their account, so nothing else takes anything from a signed-out browser.
    A new one here needs a better reason than that it is easier so."""
    assert {name for name in ADDRESSES if not name.startswith("GET ")} & set(FOR_EVERYBODY) == {
        # Answers a question too long for an address, and keeps nothing.
        "POST /api/find/economy", "POST /api/find/economy/system/{id64}", "POST /api/v1/can-claim",
        "POST /api/v1/plan/evaluate", "POST /api/v1/plan/sell",
        "POST /api/v1/auth/frontier/invite", "POST /api/v1/auth/logout"}


@pytest.mark.parametrize("name", sorted(set(ADDRESSES) - set(FOR_EVERYBODY)))
def test_signed_out_it_refuses_before_the_database_is_touched(name, monkeypatch):
    monkeypatch.setattr(state, "_pool", Untouched())
    # Frontier's sign-in is set up, so that what it has behind it is reached.
    monkeypatch.setattr(settings, "frontier_client_id", "test-client")
    monkeypatch.setattr(settings, "frontier_client_secret", "test-client-secret")
    with pytest.raises(HTTPException) as refused:
        asyncio.run(ask_signed_out(name, ADDRESSES[name]))
    assert refused.value.status_code == 401, (
        f"{name} answers {refused.value.status_code} to a signed-out visitor, not 'sign in' (401). "
        "See the top of this file.")
