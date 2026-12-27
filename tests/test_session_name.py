"""The commander's name at the top of the page.

One Frontier login can hold more than one commander (a main and an alt, each
with its own customer number). The name at the top of the page has to be the
commander who signed in last, not the one whose sign-in was longest ago. Each
sign-in renews that commander's ``granted_at``, so ordering oldest-first showed
the *other* commander every time.
"""

from __future__ import annotations

import os
import random

import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://carrier-link-test.invalid")

from edfinder_api.config import settings  # noqa: E402
from edfinder_api.routers import auth as auth_route  # noqa: E402
from tests.test_carrier_link import (  # noqa: E402,F401
    REAL_CLIENT, Frontier, an_invite, carrier_database, database, lock_key, plain_sign_in, through_the_routes,
)
from tests.test_carrier_link import signed_in as as_member  # noqa: E402

SESSION = "/api/v1/auth/session"
IDENTITIES = "/api/v1/auth/identities"
FIRST = "Test Commander One"
SECOND = "Test Commander Two"


def a_number() -> str:
    return str(random.SystemRandom().randrange(10_000_000, 99_999_999))


class OneLogin(Frontier):
    """Frontier's servers when one login holds two commanders: the same parent
    number, a customer number for each commander."""

    def __init__(self) -> None:
        super().__init__()
        self.parent = a_number()
        self.first = self.customer_id
        self.second = a_number()

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/me"):
            return httpx.Response(200, json={
                "customer_id": self.customer_id, "parent_id": self.parent, "platform": "frontier"})
        return super().__call__(request)


@pytest.fixture
def one_login(monkeypatch):
    handler = OneLogin()
    monkeypatch.setattr(
        auth_route.httpx, "AsyncClient",
        lambda **kwargs: REAL_CLIENT(transport=httpx.MockTransport(handler), **kwargs))
    monkeypatch.setattr(settings, "frontier_client_id", "test-client")
    monkeypatch.setattr(settings, "frontier_client_secret", "test-client-secret")
    return handler


def the_session_cookie(signed_in: httpx.Response) -> str:
    for header in signed_in.headers.get_list("set-cookie"):
        if header.startswith(settings.auth_session_cookie_name + "="):
            return header.split(";", 1)[0]
    raise AssertionError("the sign-in set no session cookie")


def test_the_name_at_the_top_is_the_commander_who_signed_in_last(database, one_login):
    async def scenario(client, pool):
        shown = []
        for number, name in ((one_login.first, FIRST), (one_login.second, SECOND),
                             (one_login.first, FIRST), (one_login.second, SECOND)):
            one_login.customer_id, one_login.name = number, name
            signed_in = await plain_sign_in(client, pool)
            assert signed_in.status_code == 302, signed_in.text
            answer = await client.get(SESSION, headers={"Cookie": the_session_cookie(signed_in)})
            assert answer.json()["authenticated"] is True
            shown.append(answer.json()["user"]["commander_name"])
        return shown

    assert through_the_routes(database, scenario) == [FIRST, SECOND, FIRST, SECOND]


def test_the_session_lists_every_commander_of_the_account_in_a_steady_order(database, one_login):
    async def scenario(client, pool):
        listed = []
        for number, name in ((one_login.first, FIRST), (one_login.second, SECOND),
                             (one_login.first, FIRST), (one_login.second, SECOND)):
            one_login.customer_id, one_login.name = number, name
            signed_in = await plain_sign_in(client, pool)
            answer = await client.get(SESSION, headers={"Cookie": the_session_cookie(signed_in)})
            listed.append(answer.json()["user"]["commander_names"])
        return listed

    # One commander at the first sign-in, both after; the order never follows who signed in last.
    assert through_the_routes(database, scenario) == [[FIRST], [FIRST, SECOND], [FIRST, SECOND], [FIRST, SECOND]]


def test_each_linked_account_is_named_by_the_commander_it_signed_in_as(database, one_login):
    """Account lists them to be unlinked: a member with two has to know which is which."""
    async def scenario(client, pool):
        one_login.customer_id, one_login.name = one_login.first, FIRST
        await plain_sign_in(client, pool)
        account = await pool.fetchval(
            "SELECT account_id FROM v3_identity.external_identity WHERE subject = $1", one_login.parent)
        found = []

        async def listed():
            answer = await client.get(IDENTITIES, headers=as_member(account))
            assert answer.status_code == 200, answer.text
            found.append([one["commander_names"] for one in answer.json()])

        await listed()
        # The other commander of the same login: it is named by the one who came last.
        one_login.customer_id, one_login.name = one_login.second, SECOND
        await plain_sign_in(client, pool)
        await listed()
        # An account that came later, whose commander has its number; and one of whom nothing is known.
        for subject in (one_login.first, "spare-" + a_number()):
            await pool.execute(
                "INSERT INTO v3_identity.external_identity (external_identity_id, account_id, provider, issuer, "
                "subject, verified_at) VALUES (gen_random_uuid(), $1, 'frontier', $2, $3, clock_timestamp())",
                account, auth_route.FRONTIER_ISSUER, subject)
        await listed()
        # Frontier has given no name yet: its number is not shown for one.
        renamed = await pool.execute(
            "UPDATE v3_identity.commander SET commander_name = $2 WHERE commander_id = "
            "(SELECT commander_id FROM v3_identity.commander_external_identity WHERE subject = $1)",
            f"F{one_login.first}", f"Verified commander F{one_login.first}")
        assert renamed == "UPDATE 1"
        await listed()
        return found

    assert through_the_routes(database, scenario) == [
        [[FIRST]], [[SECOND]], [[SECOND], [FIRST], []], [[SECOND], [], []]]


def test_a_commander_whose_access_was_taken_away_is_not_listed(database, one_login):
    async def scenario(client, pool):
        for number, name in ((one_login.first, FIRST), (one_login.second, SECOND)):
            one_login.customer_id, one_login.name = number, name
            signed_in = await plain_sign_in(client, pool)
        cookie = the_session_cookie(signed_in)
        async with pool.acquire() as conn:
            await conn.execute(
                "UPDATE v3_identity.account_commander_access SET revoked_at = now() "
                "WHERE commander_id = (SELECT commander_id FROM v3_identity.commander_external_identity "
                "WHERE subject = $1)",
                f"F{one_login.second}")
        answer = await client.get(SESSION, headers={"Cookie": cookie})
        return answer.json()["user"]["commander_names"]

    assert through_the_routes(database, scenario) == [FIRST]


def test_the_sign_in_itself_names_the_commander_who_just_signed_in(database, one_login):
    async def scenario(client, pool):
        named = []
        for number, name in ((one_login.first, FIRST), (one_login.second, SECOND), (one_login.first, FIRST)):
            identity = auth_route.FrontierIdentity(
                issuer=auth_route.FRONTIER_ISSUER, subject=one_login.parent,
                commander_name=name, journal_fid=f"F{number}")
            user, _, _ = await auth_route._upsert_account_and_session(
                pool, identity, invite_id=await an_invite(pool))
            named.append(user.commander_name)
        return named

    assert through_the_routes(database, scenario) == [FIRST, SECOND, FIRST]


def test_a_login_with_one_commander_still_shows_that_commander(database, one_login):
    async def scenario(client, pool):
        one_login.name = FIRST
        signed_in = await plain_sign_in(client, pool)
        answer = await client.get(SESSION, headers={"Cookie": the_session_cookie(signed_in)})
        return answer.json()["user"]["commander_name"], answer.json()["user"]["commander_names"]

    assert through_the_routes(database, scenario) == (FIRST, [FIRST])
