"""The carrier link, step 3: the lock, keeping a Frontier key locked, and the
screens' routes ("Carrier link" design, agreed 13 December 2026).

A member who presses "Let ED-Finder read my carrier's goods and fuel" signs in to
Frontier again, and the refresh key that sign-in returns is kept, locked, in
v3_private.haul_frontier_link (migration 038). The lock key is one line in a
file outside the database (edfinder_api/haul/frontier_link.py).

What must hold, and is tested here:

* the lock opens only for the account and commander it was made for, and a
  changed byte anywhere stops it opening; a missing or wrong lock key file
  switches the feature off instead of locking with something weak;
* nothing that Frontier said, and no key, is ever in a log, an answer, a
  database column other than the locked one, or an error;
* only a sign-in the member began with the button keeps a key; a later
  sign-in for a commander the member agreed swaps in the newest key; every
  other sign-in changes nothing; and none of it ever stops a sign-in;
* the button's route needs the site's own origin, a session and a recent
  sign-in, and refuses a changed wording; removing needs only the origin and
  a session, and takes a member's own rows and no one else's;
* unlinking a Frontier sign-in deletes the keys kept through it;
* build and migration can come in either order: with no table, the screens
  stand down and nothing else changes.

Frontier's servers are stood in for (httpx.MockTransport); the routes, the
sign-in, and PostgreSQL 18 with every real migration are the real ones. Needs
RATINGS_V4_VALIDATION_DATABASE_URL; CI sets EDF_DB_TESTS_REQUIRED=1 so it
cannot be skipped there.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import random
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import asyncpg
import httpx
import pytest
from fastapi import FastAPI

os.environ.setdefault("CORS_ORIGINS", "https://carrier-link-test.invalid")

from edfinder_api import invites  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.haul import frontier_link as lock  # noqa: E402
from edfinder_api.routers import auth as auth_route  # noqa: E402
from edfinder_api.routers import carrier_link as link_route  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
REAL_CLIENT = httpx.AsyncClient
THE_SITE = settings.cors_origins.split(",")[0].strip().rstrip("/")
START = "/api/v1/auth/frontier/carrier"
CALLBACK = "/api/v1/auth/frontier/callback"
STATUS = "/api/v1/haul/carrier-link"
WHO = uuid.UUID("12345678-1234-5678-1234-567812345678")


# -- the lock (no database) -----------------------------------------------------------


@pytest.fixture
def lock_key(tmp_path, monkeypatch):
    path = tmp_path / "frontier_token.key"
    path.write_text(secrets.token_hex(32) + "\n")
    monkeypatch.setattr(settings, "frontier_token_key_path", str(path))
    return path


def test_a_locked_key_opens_again_and_holds_nothing_readable(lock_key):
    key = "rk-" + secrets.token_urlsafe(40)
    sealed = lock.seal(key, account_id=WHO, journal_fid="F1234567")
    assert sealed[0] == lock.VERSION_BYTE
    assert key.encode() not in sealed and key[3:12].encode() not in sealed
    assert lock.unseal(sealed, account_id=WHO, journal_fid="F1234567") == key
    # A new nonce each time: the same key locked twice is not the same bytes.
    assert lock.seal(key, account_id=WHO, journal_fid="F1234567") != sealed


def test_a_locked_key_opens_only_for_its_own_account_and_commander(lock_key):
    sealed = lock.seal("rk-secret", account_id=WHO, journal_fid="F1234567")
    for account, fid in ((uuid.uuid4(), "F1234567"), (WHO, "F1234568"), (WHO, "F123456")):
        with pytest.raises(lock.LockError) as refused:
            lock.unseal(sealed, account_id=account, journal_fid=fid)
        assert refused.value.code == "cannot_open"


@pytest.mark.parametrize("where", [0, 1, 12, 13, 20, -17, -1])
def test_a_changed_byte_anywhere_stops_the_key_opening(lock_key, where):
    sealed = bytearray(lock.seal("rk-secret-value", account_id=WHO, journal_fid="F1234567"))
    sealed[where] ^= 0x01
    with pytest.raises(lock.LockError) as refused:
        lock.unseal(bytes(sealed), account_id=WHO, journal_fid="F1234567")
    assert refused.value.code in {"sealed_unreadable", "cannot_open"}


def test_locked_bytes_that_are_too_short_are_refused_not_opened(lock_key):
    for short in (b"", b"\x01", b"\x01" + bytes(12), bytes(29)):
        with pytest.raises(lock.LockError) as refused:
            lock.unseal(short, account_id=WHO, journal_fid="F1")
        assert refused.value.code == "sealed_unreadable"


def test_another_lock_key_does_not_open_it(lock_key):
    sealed = lock.seal("rk-secret", account_id=WHO, journal_fid="F1234567")
    lock_key.write_text(secrets.token_hex(32))
    with pytest.raises(lock.LockError) as refused:
        lock.unseal(sealed, account_id=WHO, journal_fid="F1234567")
    assert refused.value.code == "cannot_open"


def test_a_lock_key_file_with_or_without_its_last_newline_is_the_same_key(lock_key):
    text = lock_key.read_text().strip()
    sealed = lock.seal("rk-secret", account_id=WHO, journal_fid="F1234567")
    lock_key.write_text(text)
    assert lock.unseal(sealed, account_id=WHO, journal_fid="F1234567") == "rk-secret"


@pytest.mark.parametrize("contents, code", [
    (None, "no_lock_key"),
    (b"", "lock_key_malformed"),
    (b"\n", "lock_key_malformed"),
    (b"ab" * 31, "lock_key_malformed"),                 # 62 digits
    (b"ab" * 33, "lock_key_malformed"),                 # 66 digits
    (b"AB" * 32, "lock_key_malformed"),                 # capitals
    (b"zz" * 32, "lock_key_malformed"),                 # not hex
    (b"ab" * 32 + b"\n\n", "lock_key_malformed"),       # a second line
    (b"ab" * 32 + b"\r\n", "lock_key_malformed"),       # Windows line end
    (b" " + b"ab" * 32, "lock_key_malformed"),
    (bytes(range(128, 192)), "lock_key_malformed"),     # not text
    (b"ab" * 4096, "lock_key_malformed"),               # a wrong, large file
])
def test_a_missing_or_wrong_lock_key_file_switches_it_off_with_a_short_word(lock_key, contents, code):
    if contents is None:
        lock_key.unlink()
    else:
        lock_key.write_bytes(contents)
    assert lock.lock_works() is False
    with pytest.raises(lock.LockError) as refused:
        lock.seal("rk-secret", account_id=WHO, journal_fid="F1234567")
    assert refused.value.code == code and str(refused.value) == code and refused.value.__cause__ is None


def test_a_lock_key_that_is_a_folder_switches_it_off(lock_key):
    lock_key.unlink()
    lock_key.mkdir()
    assert lock.lock_works() is False
    with pytest.raises(lock.LockError) as refused:
        lock.seal("rk-secret", account_id=WHO, journal_fid="F1234567")
    assert refused.value.code == "lock_key_unreadable"


def test_the_self_test_passes_with_a_good_lock_key(lock_key):
    assert lock.lock_works() is True


def test_locked_bytes_fit_the_tables_rule_and_odd_keys_are_refused(lock_key):
    smallest = lock.seal("k", account_id=WHO, journal_fid="F1")
    largest = lock.seal("k" * lock.MAX_KEY_BYTES, account_id=WHO, journal_fid="F1")
    assert len(smallest) == 30 and 30 <= len(largest) <= 16384
    for odd in ("", "k" * (lock.MAX_KEY_BYTES + 1), None, b"bytes"):
        with pytest.raises(lock.LockError) as refused:
            lock.seal(odd, account_id=WHO, journal_fid="F1")  # type: ignore[arg-type]
        assert refused.value.code == "key_unusable"


@pytest.mark.parametrize("fid", ["", "F", "f123", "123", "F12x", "F" + "1" * 21, "F1 ", "F1\n"])
def test_a_commander_id_that_is_not_one_is_refused(lock_key, fid):
    with pytest.raises(lock.LockError) as refused:
        lock.seal("rk-secret", account_id=WHO, journal_fid=fid)
    assert refused.value.code == "bad_commander"


def test_what_frontier_returned_is_not_in_the_text_of_the_object_that_carries_it():
    exchange = auth_route.FrontierExchange(identity={"subject": "1"}, refresh_key="rk-very-secret-value")
    assert "rk-very-secret-value" not in repr(exchange) and "rk-very-secret-value" not in str(exchange)


# -- in the database ------------------------------------------------------------------


@pytest.fixture(scope="module")
def carrier_database():
    from tests import test_v3_derived_product_publication as publication
    from tests.helpers import finder_seed
    from tests.ratings_v4_pg_fixture import canonical_database

    with canonical_database() as database:
        connection = database[0]
        for name in finder_seed.migration_names():
            connection.execute((publication.MIGRATIONS / name).read_text(encoding="utf-8"))
        yield connection


class Frontier:
    """Frontier's servers as far as a sign-in goes. Each test gets its own
    commander number, so nothing carries over between tests."""

    def __init__(self) -> None:
        self.customer_id = str(random.SystemRandom().randrange(10_000_000, 99_999_999))
        self.refresh = "rk-" + secrets.token_urlsafe(32)
        self.access = "at-" + secrets.token_urlsafe(32)
        self.send_refresh = True
        self.name: str | None = "Test Commander"

    @property
    def fid(self) -> str:
        return "F" + self.customer_id

    def new_key(self) -> str:
        self.refresh = "rk-" + secrets.token_urlsafe(32)
        return self.refresh

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/token"):
            body = {"access_token": self.access, "token_type": "Bearer", "expires_in": 14400}
            if self.send_refresh:
                body["refresh_token"] = self.refresh
            return httpx.Response(200, json=body)
        if path.endswith("/decode"):
            return httpx.Response(200, json={
                "iss": auth_route.FRONTIER_ISSUER,
                "usr": {"customer_id": self.customer_id, "platform": "frontier"}})
        if path.endswith("/me"):
            return httpx.Response(200, json={"customer_id": self.customer_id, "platform": "frontier"})
        if path.endswith("/profile"):
            if self.name is None:
                return httpx.Response(204)
            return httpx.Response(200, json={"commander": {"name": self.name}})
        return httpx.Response(404)


@pytest.fixture
def frontier(monkeypatch):
    handler = Frontier()
    monkeypatch.setattr(
        auth_route.httpx, "AsyncClient",
        lambda **kwargs: REAL_CLIENT(transport=httpx.MockTransport(handler), **kwargs))
    monkeypatch.setattr(settings, "frontier_client_id", "test-client")
    monkeypatch.setattr(settings, "frontier_client_secret", "test-client-secret")
    return handler


@pytest.fixture
def database(carrier_database, monkeypatch, lock_key):
    """"Who is asking" is read from a header holding the account number;
    ``X-Test-Old`` stands for a sign-in longer ago than a recent one."""
    limiter.reset()

    async def who_is_asking(request):
        account = request.headers.get("X-Test-Account")
        if not account:
            return None
        signed_in = datetime.now(timezone.utc) - (timedelta(days=1) if request.headers.get("X-Test-Old") else timedelta())
        return AuthenticatedUser(account_id=uuid.UUID(account), commander_name=None, is_owner=False,
                                 recent_auth_at=signed_in, session_id=uuid.uuid4())
    monkeypatch.setattr(auth_route, "get_request_user", who_is_asking)
    monkeypatch.setattr(link_route, "get_request_user", who_is_asking)
    return carrier_database


def new_account(database) -> uuid.UUID:
    account = uuid.uuid4()
    database.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
    return account


def through_the_routes(connection, scenario):
    async def run():
        pool = await the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(auth_route.router)
        app.include_router(link_route.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with REAL_CLIENT(transport=httpx.ASGITransport(app=app), base_url="http://carrier.test") as client:
                return await scenario(client, pool)
        finally:
            await pool.close()
    return asyncio.run(run())


def signed_in(account, **more) -> dict:
    return {"X-Test-Account": str(account), "Origin": THE_SITE, **more}


def state_of(started: httpx.Response) -> str:
    return parse_qs(urlsplit(started.json()["authorization_url"]).query)["state"][0]


async def press_the_button(client, account, **more) -> httpx.Response:
    return await client.post(START, params={"return_to": "/haul"},
                             json={"wording": lock.CONSENT_VERSION}, headers=signed_in(account, **more))


async def come_back(client, state: str, code: str = "frontier-code") -> httpx.Response:
    return await client.get(CALLBACK, params={"code": code, "state": state},
                            headers={"Cookie": f"{settings.auth_state_cookie_name}={state}"})


async def agree(client, account) -> httpx.Response:
    return await come_back(client, state_of(await press_the_button(client, account)))


async def an_invite(pool) -> uuid.UUID:
    """An invite nobody has used: a new member needs one (tests/test_invites.py)."""
    owner = uuid.uuid4()
    async with pool.acquire() as conn, conn.transaction():
        await conn.execute("INSERT INTO v3_identity.account (account_id) VALUES ($1)", owner)
        invite, _ = await invites.make(conn, owner, None)
    return invite.invite_id


async def plain_sign_in(client, pool) -> httpx.Response:
    """An ordinary sign-in (not the button's) of somebody who has an account or
    was invited: its state is made the way the site makes it."""
    state, _ = await auth_route._create_login_state(
        pool, return_to="/haul", intent="login", invite_id=await an_invite(pool))
    return await come_back(client, state)


def kept(database, account, fid=None):
    rows = database.execute(
        "SELECT journal_fid, external_identity_id, sealed_key, state, wanted_at, consent_version, "
        "agreed_at, failures, last_problem FROM v3_private.haul_frontier_link WHERE account_id = %s "
        "AND (%s::text IS NULL OR journal_fid = %s) ORDER BY journal_fid", (account, fid, fid)).fetchall()
    return rows


def where_it_went(response: httpx.Response) -> dict:
    return parse_qs(urlsplit(response.headers["location"]).query)


def test_pressing_the_button_and_signing_in_keeps_the_key_locked(database, frontier, caplog):
    caplog.set_level(logging.DEBUG)
    account = new_account(database)

    async def scenario(client, pool):
        started = await press_the_button(client, account)
        back = await come_back(client, state_of(started))
        status = await client.get(STATUS, headers=signed_in(account))
        return started, back, status

    started, back, status = through_the_routes(database, scenario)
    assert started.status_code == 200, started.text
    assert back.status_code == 302, back.text
    assert back.headers["location"].startswith("/haul?") and where_it_went(back) == {"carrier": ["kept"]}
    assert settings.auth_session_cookie_name in back.headers.get("set-cookie", "")

    (row,) = kept(database, account)
    journal_fid, identity_id, sealed, state, wanted_at, consent, agreed_at, failures, problem = row
    assert journal_fid == frontier.fid and state == "ready" and failures == 0 and problem is None
    assert wanted_at is not None and consent == lock.CONSENT_VERSION
    sealed = bytes(sealed)
    assert frontier.refresh.encode() not in sealed
    assert lock.unseal(sealed, account_id=account, journal_fid=frontier.fid) == frontier.refresh
    (linked_to,) = database.execute(
        "SELECT account_id FROM v3_identity.external_identity WHERE external_identity_id = %s",
        (identity_id,)).fetchone()
    assert linked_to == account
    (event,) = database.execute(
        "SELECT outcome, detail FROM v3_identity.security_audit_event "
        "WHERE account_id = %s AND event_code = 'carrier_link.agreed'", (account,)).fetchall()
    assert event[0] == "SUCCEEDED" and event[1] == {"consent_version": lock.CONSENT_VERSION}

    # What the screens are told: the commander, never a key.
    answer = status.json()
    assert answer["available"] is True and answer["recently_signed_in"] is True
    assert answer["consent_version"] == lock.CONSENT_VERSION
    (link,) = answer["links"]
    assert link["journal_fid"] == frontier.fid and link["commander_name"] == "Test Commander"
    assert link["state"] == "ready" and link["last_read_at"] is None and link["last_problem"] is None
    assert set(link) == {"journal_fid", "commander_name", "state", "agreed_at", "last_read_at", "last_problem",
                         "without_fuel"} and link["without_fuel"] is False

    # No key, and nothing Frontier said, anywhere it must not be.
    everything = "\n".join([started.text, back.text, str(back.headers), status.text, caplog.text])
    for secret_text in (frontier.refresh, frontier.access):
        assert secret_text not in everything
    audit = json.dumps([list(r) for r in database.execute(
        "SELECT * FROM v3_identity.security_audit_event WHERE account_id = %s", (account,)).fetchall()], default=str)
    assert frontier.refresh not in audit and frontier.access not in audit


def test_agreeing_the_same_commander_again_replaces_the_row_and_does_not_add_one(database, frontier):
    account = new_account(database)

    async def scenario(client, pool):
        await agree(client, account)
        frontier.new_key()
        return await agree(client, account)

    again = through_the_routes(database, scenario)
    assert where_it_went(again) == {"carrier": ["kept"]}
    (row,) = kept(database, account)
    assert lock.unseal(bytes(row[2]), account_id=account, journal_fid=frontier.fid) == frontier.refresh


def test_a_later_sign_in_swaps_in_the_newest_key_for_a_commander_who_agreed(database, frontier):
    account = new_account(database)

    async def scenario(client, pool):
        await agree(client, account)
        database.execute(
            "UPDATE v3_private.haul_frontier_link SET state = 'sign_in_needed', wanted_at = NULL, "
            "failures = 3, last_problem = 'key_refused' WHERE account_id = %s", (account,))
        newest = frontier.new_key()
        return newest, await plain_sign_in(client, pool)

    newest, back = through_the_routes(database, scenario)
    assert back.status_code == 302 and where_it_went(back) == {}, "a plain sign-in says nothing about keys"
    (row,) = kept(database, account)
    assert lock.unseal(bytes(row[2]), account_id=account, journal_fid=frontier.fid) == newest
    assert row[3] == "ready" and row[4] is not None and row[7] == 0 and row[8] is None


@pytest.mark.parametrize("with_the_button", [True, False])
def test_a_sign_in_after_a_refused_list_asks_for_one_more_try_and_says_so(database, frontier, with_the_button):
    account = new_account(database)

    async def scenario(client, pool):
        await agree(client, account)
        database.execute(
            "UPDATE v3_private.haul_frontier_link SET wanted_at = NULL, failures = 1, last_problem = 'list_refused', "
            "next_try_at = now() + interval '10 minutes' WHERE account_id = %s", (account,))
        newest = frontier.new_key()
        await (agree(client, account) if with_the_button else plain_sign_in(client, pool))
        return newest, (await client.get(STATUS, headers=signed_in(account))).json()

    newest, status = through_the_routes(database, scenario)
    (row,) = kept(database, account)
    assert lock.unseal(bytes(row[2]), account_id=account, journal_fid=frontier.fid) == newest
    assert row[3] == "ready" and row[4] is not None and row[7] == 0
    assert status["links"][0]["last_problem"] == "asking_again"
    (minutes,) = database.execute(
        "SELECT extract(epoch FROM next_try_at - now()) / 60 FROM v3_private.haul_frontier_link "
        "WHERE account_id = %s", (account,)).fetchone()
    assert 9 < minutes <= 10, "never brought nearer: Frontier was asked five minutes ago"


def test_a_later_sign_in_does_not_turn_a_no_carrier_commander_back_on(database, frontier):
    account = new_account(database)

    async def scenario(client, pool):
        await agree(client, account)
        database.execute("UPDATE v3_private.haul_frontier_link SET state = 'no_carrier' WHERE account_id = %s",
                         (account,))
        frontier.new_key()
        return await plain_sign_in(client, pool)

    through_the_routes(database, scenario)
    (row,) = kept(database, account)
    assert row[3] == "no_carrier"


def test_a_plain_sign_in_keeps_nothing_for_a_member_who_did_not_agree(database, frontier):
    async def scenario(client, pool):
        return await plain_sign_in(client, pool)

    back = through_the_routes(database, scenario)
    assert back.status_code == 302 and where_it_went(back) == {}
    assert database.execute(
        "SELECT 1 FROM v3_private.haul_frontier_link WHERE journal_fid = %s", (frontier.fid,)).fetchone() is None


def test_a_plain_sign_in_for_another_commander_changes_no_agreed_row(database, frontier):
    mine = new_account(database)

    async def scenario(client, pool):
        await agree(client, mine)
        before = bytes(kept(database, mine)[0][2])
        frontier.customer_id = str(int(frontier.customer_id) + 1)   # someone else signs in
        frontier.new_key()
        await plain_sign_in(client, pool)
        return before

    before = through_the_routes(database, scenario)
    (row,) = kept(database, mine)
    assert bytes(row[2]) == before


def test_without_the_lock_key_the_sign_in_still_works_and_says_it_kept_nothing(database, frontier, lock_key, caplog):
    caplog.set_level(logging.DEBUG)
    account = new_account(database)

    async def scenario(client, pool):
        started = await press_the_button(client, account)
        lock_key.unlink()                       # the file goes before they come back
        return await come_back(client, state_of(started))

    back = through_the_routes(database, scenario)
    assert back.status_code == 302 and where_it_went(back) == {"carrier": ["not_switched_on"]}
    assert settings.auth_session_cookie_name in back.headers.get("set-cookie", "")
    assert kept(database, account) == []
    assert "Frontier key lock: no_lock_key" in caplog.text and frontier.refresh not in caplog.text


def test_a_token_answer_with_no_refresh_key_keeps_nothing_and_says_so(database, frontier):
    account = new_account(database)
    frontier.send_refresh = False

    async def scenario(client, pool):
        return await agree(client, account)

    back = through_the_routes(database, scenario)
    assert where_it_went(back) == {"carrier": ["no_key"]} and kept(database, account) == []


def test_a_sign_in_that_names_no_commander_keeps_nothing_and_says_so(database, frontier):
    account = new_account(database)
    frontier.customer_id = "not-a-number"
    frontier.name = None

    async def scenario(client, pool):
        return await agree(client, account)

    back = through_the_routes(database, scenario)
    assert back.status_code == 302 and where_it_went(back) == {"carrier": ["no_commander"]}
    assert kept(database, account) == []


def test_a_locking_failure_never_stops_the_sign_in_and_leaves_no_key_in_the_log(database, frontier, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    account = new_account(database)

    real_seal = lock.seal

    def breaks(key, **more):
        if key == "self-test":          # the button's own check that the lock works
            return real_seal(key, **more)
        raise RuntimeError("could not lock " + key)
    monkeypatch.setattr(lock, "seal", breaks)

    async def scenario(client, pool):
        return await agree(client, account)

    back = through_the_routes(database, scenario)
    assert back.status_code == 302 and where_it_went(back) == {"carrier": ["failed"]}
    assert settings.auth_session_cookie_name in back.headers.get("set-cookie", "")
    assert kept(database, account) == []
    assert "Frontier key could not be kept (RuntimeError at " in caplog.text
    assert frontier.refresh not in caplog.text and frontier.refresh not in str(back.headers)


def test_a_failing_write_never_stops_the_sign_in_and_leaves_no_key_in_the_log(database, frontier, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    account = new_account(database)

    async def breaks(conn, **fields):
        raise asyncpg.PostgresError("row holds " + repr(fields["sealed_key"]) + frontier.refresh)
    monkeypatch.setattr(lock, "keep_key", breaks)

    async def scenario(client, pool):
        return await agree(client, account)

    back = through_the_routes(database, scenario)
    assert where_it_went(back) == {"carrier": ["failed"]}
    assert "Frontier key could not be kept (PostgresError at " in caplog.text
    assert frontier.refresh not in caplog.text
    assert kept(database, account) == []


def test_a_frontier_sign_in_that_belongs_to_another_account_is_refused_and_keeps_the_first_key(database, frontier):
    first, second = new_account(database), new_account(database)

    async def scenario(client, pool):
        await agree(client, first)
        mine = bytes(kept(database, first)[0][2])
        frontier.new_key()
        return mine, await agree(client, second)

    mine, refused = through_the_routes(database, scenario)
    assert refused.status_code == 409
    assert kept(database, second) == []
    (row,) = kept(database, first)
    assert bytes(row[2]) == mine


def test_a_locked_key_copied_into_another_row_does_not_open(database, frontier):
    first, second = new_account(database), new_account(database)

    async def scenario(client, pool):
        await agree(client, first)

    through_the_routes(database, scenario)
    sealed = bytes(kept(database, first)[0][2])
    with pytest.raises(lock.LockError):
        lock.unseal(sealed, account_id=second, journal_fid=frontier.fid)
    with pytest.raises(lock.LockError):
        lock.unseal(sealed, account_id=first, journal_fid="F1")


# -- the button's route ---------------------------------------------------------------


def test_the_button_needs_a_session_the_sites_origin_and_a_recent_sign_in(database, frontier):
    account = new_account(database)

    async def scenario(client, pool):
        body = {"wording": lock.CONSENT_VERSION}
        return [
            await client.post(START, json=body, headers={"Origin": THE_SITE}),                    # not signed in
            await client.post(START, json=body, headers={"X-Test-Account": str(account)}),        # no origin
            await client.post(START, json=body, headers=signed_in(account, Origin="https://elsewhere.invalid")),
            await client.post(START, json=body, headers=signed_in(account, **{"X-Test-Old": "1"})),
        ]

    unsigned, no_origin, other_origin, old = through_the_routes(database, scenario)
    assert unsigned.status_code == 401
    assert no_origin.status_code == 403 and other_origin.status_code == 403
    assert old.status_code == 403 and old.json()["detail"] == "Recent authentication required"
    (states,) = database.execute(
        "SELECT count(*) FROM v3_identity.oauth_login_state WHERE account_id = %s", (account,)).fetchone()
    assert states == 0, "a refused press leaves nothing behind"


def test_the_button_begins_a_carrier_sign_in_for_that_account_only(database, frontier):
    account = new_account(database)

    async def scenario(client, pool):
        return await press_the_button(client, account)

    started = through_the_routes(database, scenario)
    assert started.status_code == 200
    url = urlsplit(started.json()["authorization_url"])
    query = parse_qs(url.query)
    assert url.netloc == "auth.frontierstore.net" and query["scope"] == ["auth capi"]
    assert query["code_challenge_method"] == ["S256"]
    assert settings.auth_state_cookie_name in started.headers["set-cookie"]
    (intent, owner) = database.execute(
        "SELECT intent, account_id FROM v3_identity.oauth_login_state WHERE state_sha256 = %s",
        (hashlib.sha256(query["state"][0].encode()).digest(),)).fetchone()
    assert intent == "CARRIER" and owner == account


def test_the_button_refuses_a_wording_the_member_did_not_read(database, frontier):
    account = new_account(database)

    # A page left open over a new build shows the old wording, and sends back
    # the number the site gave it: that says nothing of what it showed.
    async def scenario(client, pool):
        return [await client.post(START, json=body, headers=signed_in(account)) for body in (
            {"wording": lock.CONSENT_VERSION + 1}, {"wording": 1}, {}, {"consent_version": lock.CONSENT_VERSION})]

    for refused in through_the_routes(database, scenario):
        assert refused.status_code == 409 and "wording has changed" in refused.json()["detail"]


def test_the_button_answers_503_when_the_lock_key_is_missing_or_the_table_is_(database, frontier, lock_key):
    account = new_account(database)

    async def scenario(client, pool):
        return await press_the_button(client, account)

    database.execute("ALTER TABLE v3_private.haul_frontier_link RENAME TO haul_frontier_link_hidden")
    try:
        no_table = through_the_routes(database, scenario)
    finally:
        database.execute("ALTER TABLE v3_private.haul_frontier_link_hidden RENAME TO haul_frontier_link")
    lock_key.unlink()
    no_key = through_the_routes(database, scenario)
    assert no_table.status_code == 503 and no_key.status_code == 503
    assert no_table.json()["detail"] == lock.NOT_SWITCHED_ON_TEXT == no_key.json()["detail"]
    (states,) = database.execute(
        "SELECT count(*) FROM v3_identity.oauth_login_state WHERE account_id = %s", (account,)).fetchone()
    assert states == 0


def test_the_button_is_refused_when_the_request_is_not_the_shape_asked_for(database, frontier):
    account = new_account(database)

    async def scenario(client, pool):
        return [
            await client.post(START, json={"wording": "the goods"}, headers=signed_in(account)),
            await client.post(START, json={"wording": lock.CONSENT_VERSION, "journal_fid": "F1"},
                              headers=signed_in(account)),
        ]

    for refused in through_the_routes(database, scenario):
        assert refused.status_code == 422


# -- the fuel, for a member who agreed before the wording named it ---------------------


def agreed_to_the_first_wording(database, account) -> None:
    database.execute("UPDATE v3_private.haul_frontier_link SET consent_version = 1, wanted_at = NULL, "
                     "agreed_at = now() - interval '9 days' WHERE account_id = %s", (account,))


def test_the_page_and_the_site_have_one_number_for_the_wording_and_it_names_the_fuel():
    page = (ROOT / "apps/web/src/lib/features/haul/carrier-link.ts").read_text(encoding="utf-8")
    assert re.search(r"CONSENT_VERSION = (\d+);", page).group(1) == str(lock.CONSENT_VERSION)
    assert "to ask Frontier for the goods and fuel on your fleet carrier" in page


def test_a_sign_in_begun_under_the_first_wording_does_not_agree_to_the_fuel(database, frontier):
    """The member read the first wording, and came back from Frontier after the new build."""
    account = new_account(database)

    async def scenario(client, pool):
        state, _ = await auth_route._create_login_state(pool, return_to="/build/haul", intent="carrier",
                                                        account_id=account)
        back = await come_back(client, state)
        return back, await client.get(STATUS, headers=signed_in(account))

    back, status = through_the_routes(database, scenario)
    assert back.headers["location"] == "/build/haul?carrier=kept"
    assert [row[5] for row in kept(database, account)] == [1]
    assert [link["without_fuel"] for link in status.json()["links"]] == [True]


def test_what_was_agreed_goes_to_frontier_and_back_and_is_never_in_an_address(database, frontier):
    account = new_account(database)

    async def scenario(client, pool):
        started = await client.post(START, params={"return_to": "/build/haul?system=1#wording=9"},
                                    json={"wording": lock.CONSENT_VERSION}, headers=signed_in(account))
        return started, await come_back(client, state_of(started))

    started, back = through_the_routes(database, scenario)
    assert "wording" not in started.text and "wording" not in back.headers["location"]
    assert back.headers["location"] == "/build/haul?system=1&carrier=kept"
    assert [row[5] for row in kept(database, account)] == [lock.CONSENT_VERSION]


def test_a_member_says_yes_to_the_fuel_once_with_the_key_they_gave(database, frontier):
    account, somebody_else = new_account(database), new_account(database)
    body = {"wording": lock.CONSENT_VERSION}

    async def link(client, pool):
        await agree(client, account)
    through_the_routes(database, link)
    agreed_to_the_first_wording(database, account)
    (before,) = kept(database, account)
    address = f"{STATUS}/{frontier.fid}/fuel"

    async def scenario(client, pool):
        refused = [await client.post(address, json=body, headers={"Origin": THE_SITE}),          # not signed in
                   await client.post(address, json=body, headers={"X-Test-Account": str(account)}),  # no origin
                   await client.post(address, json={"wording": 1}, headers=signed_in(account)),
                   await client.post(address, json=body, headers=signed_in(somebody_else)),
                   await client.post(address, json={}, headers=signed_in(account))]
        asked = await client.get(STATUS, headers=signed_in(account))
        # No sign-in of a moment ago is needed: the key is there already.
        yes = [await client.post(address, json=body, headers=signed_in(account, **{"X-Test-Old": "1"})) for _ in "12"]
        return refused, asked, yes, await client.get(STATUS, headers=signed_in(account))

    refused, asked, yes, after = through_the_routes(database, scenario)
    assert [answer.status_code for answer in refused] == [401, 403, 409, 404, 422]
    assert asked.json()["links"][0]["without_fuel"] is True
    assert [answer.status_code for answer in yes] == [204, 204]
    assert after.json()["links"][0]["without_fuel"] is False

    (row,) = kept(database, account)
    assert row[5] == lock.CONSENT_VERSION and row[6] > before[6], "which wording, and when"
    assert (bytes(row[2]), row[3], row[4]) == (bytes(before[2]), "ready", None), "the key stays, and nothing is asked now"
    said = database.execute(
        "SELECT detail FROM v3_identity.security_audit_event WHERE account_id = %s "
        "AND event_code = 'carrier_link.agreed'", (account,)).fetchall()
    assert [detail for (detail,) in said] == [{"consent_version": lock.CONSENT_VERSION}] * 2, "the link, and the one yes"


def test_an_ordinary_sign_in_never_agrees_to_the_fuel(database, frontier):
    account = new_account(database)

    async def link(client, pool):
        await agree(client, account)
    through_the_routes(database, link)
    agreed_to_the_first_wording(database, account)
    frontier.new_key()
    through_the_routes(database, plain_sign_in)
    (row,) = kept(database, account)
    assert row[5] == 1
    assert lock.unseal(bytes(row[2]), account_id=account, journal_fid=frontier.fid) == frontier.refresh


# -- the status -----------------------------------------------------------------------


def test_the_status_needs_a_session_and_lists_only_the_members_own_commanders(database, frontier):
    mine, theirs = new_account(database), new_account(database)

    async def scenario(client, pool):
        await agree(client, mine)
        return (await client.get(STATUS),
                await client.get(STATUS, headers=signed_in(mine)),
                await client.get(STATUS, headers=signed_in(theirs)))

    unsigned, mine_seen, theirs_seen = through_the_routes(database, scenario)
    assert unsigned.status_code == 401
    assert [link["journal_fid"] for link in mine_seen.json()["links"]] == [frontier.fid]
    assert theirs_seen.json()["links"] == []


def test_the_status_says_when_the_button_is_not_offered(database, frontier, lock_key):
    account = new_account(database)

    async def scenario(client, pool):
        await agree(client, account)
        with_key = await client.get(STATUS, headers=signed_in(account))
        old = await client.get(STATUS, headers=signed_in(account, **{"X-Test-Old": "1"}))
        lock_key.write_text("not a key")
        without_key = await client.get(STATUS, headers=signed_in(account))
        return with_key.json(), old.json(), without_key.json()

    with_key, old, without_key = through_the_routes(database, scenario)
    assert with_key["available"] is True and with_key["recently_signed_in"] is True
    assert old["available"] is True and old["recently_signed_in"] is False
    # The answer says when the sign-in stops counting, so the page can stop offering the button then.
    assert 0 < with_key["recent_seconds_left"] <= settings.auth_recent_auth_ttl_seconds
    assert old["recent_seconds_left"] == 0
    # Without a working lock key the button goes, and what was agreed can still be seen (and removed).
    assert without_key["available"] is False and len(without_key["links"]) == 1


def test_the_status_stands_down_when_the_table_is_missing(database, frontier):
    account = new_account(database)

    async def scenario(client, pool):
        return await client.get(STATUS, headers=signed_in(account))

    database.execute("ALTER TABLE v3_private.haul_frontier_link RENAME TO haul_frontier_link_hidden")
    try:
        seen = through_the_routes(database, scenario)
    finally:
        database.execute("ALTER TABLE v3_private.haul_frontier_link_hidden RENAME TO haul_frontier_link")
    assert seen.status_code == 200
    answer = seen.json()
    assert answer.pop("recent_seconds_left") > 0
    assert answer == {"available": False, "recently_signed_in": True,
                      "consent_version": lock.CONSENT_VERSION, "links": []}


# -- removing -------------------------------------------------------------------------


def test_removing_deletes_the_row_with_its_key_and_only_the_members_own(database, frontier):
    mine, theirs = new_account(database), new_account(database)

    async def scenario(client, pool):
        await agree(client, mine)
        my_fid = frontier.fid
        frontier.customer_id = str(int(frontier.customer_id) + 1)
        frontier.new_key()
        await agree(client, theirs)
        their_fid = frontier.fid
        wrong_owner = await client.delete(f"{STATUS}/{their_fid}", headers=signed_in(mine))
        not_known = await client.delete(f"{STATUS}/F999", headers=signed_in(mine))
        gone = await client.delete(f"{STATUS}/{my_fid}", headers=signed_in(mine))
        again = await client.delete(f"{STATUS}/{my_fid}", headers=signed_in(mine))
        return wrong_owner, not_known, gone, again, their_fid

    wrong_owner, not_known, gone, again, their_fid = through_the_routes(database, scenario)
    assert wrong_owner.status_code == 404 and not_known.status_code == 404 and again.status_code == 404
    assert gone.status_code == 204 and gone.content == b""
    assert kept(database, mine) == []
    assert [row[0] for row in kept(database, theirs)] == [their_fid]
    (event,) = database.execute(
        "SELECT outcome, detail FROM v3_identity.security_audit_event "
        "WHERE account_id = %s AND event_code = 'carrier_link.removed'", (mine,)).fetchall()
    assert event == ("SUCCEEDED", {"reason": "member_removed"})


def test_removing_needs_the_sites_origin_and_a_session_but_not_a_recent_sign_in(database, frontier):
    account = new_account(database)

    async def scenario(client, pool):
        await agree(client, account)
        path = f"{STATUS}/{frontier.fid}"
        return [
            await client.delete(path, headers={"Origin": THE_SITE}),
            await client.delete(path, headers={"X-Test-Account": str(account)}),
            await client.delete(path, headers=signed_in(account, Origin="https://elsewhere.invalid")),
            await client.delete(path, headers=signed_in(account, **{"X-Test-Old": "1"})),
        ]

    unsigned, no_origin, other_origin, old = through_the_routes(database, scenario)
    assert (unsigned.status_code, no_origin.status_code, other_origin.status_code) == (401, 403, 403)
    assert old.status_code == 204, "taking a key away is never harder than giving one"
    assert kept(database, account) == []


@pytest.mark.parametrize("fid", ["f1", "123", "F", "F1x", "F" + "1" * 21, "F1%20"])
def test_removing_refuses_a_commander_id_that_is_not_one(database, frontier, fid):
    account = new_account(database)

    async def scenario(client, pool):
        return await client.delete(f"{STATUS}/{fid}", headers=signed_in(account))

    assert through_the_routes(database, scenario).status_code in {404, 422}


def test_removing_answers_503_when_the_table_is_missing(database, frontier):
    account = new_account(database)

    async def scenario(client, pool):
        return await client.delete(f"{STATUS}/F1", headers=signed_in(account))

    database.execute("ALTER TABLE v3_private.haul_frontier_link RENAME TO haul_frontier_link_hidden")
    try:
        refused = through_the_routes(database, scenario)
    finally:
        database.execute("ALTER TABLE v3_private.haul_frontier_link_hidden RENAME TO haul_frontier_link")
    assert refused.status_code == 503


# -- unlinking a sign-in --------------------------------------------------------------


def test_unlinking_the_sign_in_a_key_came_through_deletes_the_key(database, frontier):
    account = new_account(database)
    other_subject = "spare-" + uuid.uuid4().hex[:10]

    async def scenario(client, pool):
        await agree(client, account)
        # The account needs a second sign-in, or the last one cannot be unlinked.
        database.execute(
            "INSERT INTO v3_identity.external_identity (external_identity_id, account_id, provider, issuer, subject, verified_at) "
            "VALUES (%s, %s, 'frontier', %s, %s, now())",
            (uuid.uuid4(), account, auth_route.FRONTIER_ISSUER, other_subject))
        # And messages on a phone: they may be about this one's carrier.
        database.execute(
            "INSERT INTO v3_private.member_phone (owner_account_id, name, carrier, claim, push_address, phone_key, phone_secret, "
            "signed_in_at) VALUES (%s, 'My phone', true, true, %s, %s, %s, now())",
            (account, f"https://fcm.googleapis.com/fcm/send/{account}", bytes(65), bytes(16)))
        identity_id = kept(database, account)[0][1]
        return await client.delete(f"/api/v1/auth/identities/{identity_id}", headers=signed_in(account))

    unlinked = through_the_routes(database, scenario)
    assert unlinked.status_code == 200, unlinked.text
    assert kept(database, account) == []
    assert not database.execute("SELECT 1 FROM v3_private.member_phone WHERE owner_account_id = %s", (account,)).fetchall()
    codes = [code for (code,) in database.execute(
        "SELECT event_code FROM v3_identity.security_audit_event WHERE account_id = %s "
        "AND event_code IN ('carrier_link.removed', 'external_identity.unlinked') ORDER BY security_audit_event_id",
        (account,)).fetchall()]
    assert codes == ["carrier_link.removed", "external_identity.unlinked"]


def test_unlinking_a_sign_in_works_before_the_table_exists(database, frontier):
    account = new_account(database)

    async def scenario(client, pool):
        await agree(client, account)
        identity_id = kept(database, account)[0][1]
        database.execute(
            "INSERT INTO v3_identity.external_identity (external_identity_id, account_id, provider, issuer, subject, verified_at) "
            "VALUES (%s, %s, 'frontier', %s, %s, now())",
            (uuid.uuid4(), account, auth_route.FRONTIER_ISSUER, "spare-" + uuid.uuid4().hex[:10]))
        database.execute("ALTER TABLE v3_private.haul_frontier_link RENAME TO haul_frontier_link_hidden")
        try:
            return await client.delete(f"/api/v1/auth/identities/{identity_id}", headers=signed_in(account))
        finally:
            database.execute("ALTER TABLE v3_private.haul_frontier_link_hidden RENAME TO haul_frontier_link")

    assert through_the_routes(database, scenario).status_code == 200


def test_a_sign_in_that_is_not_the_buttons_never_begins_a_carrier_state(database, frontier):
    """The sign-in table allows CARRIER only for a signed-in account (migration 038)."""
    with pytest.raises(Exception) as refused:
        database.execute(
            "INSERT INTO v3_identity.oauth_login_state (state_sha256, code_verifier, return_to, intent, account_id, expires_at) "
            "VALUES (%s, 'v', '/', 'CARRIER', NULL, now() + interval '5 minutes')", (secrets.token_bytes(32),))
    assert "oauth_login_state_intent_account_check" in str(refused.value)
