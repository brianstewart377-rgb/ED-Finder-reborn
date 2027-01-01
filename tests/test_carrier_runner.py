"""The carrier link, step 5: the reader that asks Frontier for the goods on a
member's fleet carrier ("Carrier link" design, agreed 13 December 2026).

What must hold, and is tested here:

* a good read keeps Frontier's list through the same code the plugin's lists go
  through, saves the new key Frontier handed back (locked, and only while the
  row still holds the key just used), and asks Frontier once for a key and once
  for the list;
* a commander is asked about at most once in 15 minutes, only when a read is
  wanted, and two readers at once never take the same commander;
* the four kinds of trouble are told apart: Frontier refuses the key (the
  member signs in again), Frontier refuses the list with a 400 (it is not asked
  again by itself, only after a new sign-in or the plugin's carrier activity),
  Frontier is down or slow (wait 15, 30, 60, then 240 minutes, and the state
  does not change), or it is our side (nobody is changed, the reader stands
  down);
* a 401 from the carrier address means the access key expired, never that the
  refresh key is refused;
* a commander with no carrier is not asked about again until the journal shows
  one, and a list for a carrier the site has not seen is set aside;
* a missing or wrong lock key stands the reader down before any commander is
  taken;
* no key, and no word of Frontier's, is ever in a log or an error;
* the plugin's carrier activity only marks a row as wanted, and never loses a
  batch; removing a link or unlinking a sign-in drops the access key held in
  memory.

Frontier's servers are stood in for (httpx.MockTransport); the database is
PostgreSQL 18 with every real migration. Needs RATINGS_V4_VALIDATION_DATABASE_URL;
CI sets EDF_DB_TESTS_REQUIRED=1 so it cannot be skipped there.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import secrets
import uuid
from datetime import datetime, timezone
from urllib.parse import parse_qs

import httpx
import pytest
from fastapi import FastAPI

os.environ.setdefault("CORS_ORIGINS", "https://carrier-link-test.invalid")

from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.haul import carrier, keys  # noqa: E402
from edfinder_api.haul import carrier_runner as runner  # noqa: E402
from edfinder_api.haul import frontier_link as lock  # noqa: E402
from edfinder_api.routers import auth as auth_route  # noqa: E402
from edfinder_api.routers import plugin_events as events_route  # noqa: E402
from tests.test_carrier_link import (  # noqa: E402,F401
    REAL_CLIENT, STATUS, agree, carrier_database, database, frontier, kept, lock_key, new_account,
    signed_in, through_the_routes,
)
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402

CALLSIGN = "ABC-123"
NOW = "2026-12-13T12:00:00Z"
ADDRESS = "/api/v1/plugin/events"


# -- Frontier, as the reader meets it -------------------------------------------------


def a_list(callsign: str = CALLSIGN, **goods: int) -> dict:
    """The answer to /fleetcarrier, with the fields the plugin reads."""
    return {
        "name": {"callsign": callsign, "vanityName": "4C6F6C"},
        "timestamp": NOW,
        "cargo": [{"commodity": symbol, "qty": count} for symbol, count in goods.items()],
    }


class Server:
    """Frontier's sign-in address (``/token``) and carrier address
    (``/fleetcarrier``). ``token`` and ``fleet`` are what each answers;
    each is a function of the request, so a test can say anything."""

    def __init__(self, accepts: str) -> None:
        self.accepts = accepts                       # the refresh key that is good
        self.access = "at-" + secrets.token_urlsafe(32)
        self.next_key: str | None = "rk-" + secrets.token_urlsafe(32)
        self.goods = {"steel": 120, "titanium": 40}
        self.calls: list[tuple[str, dict]] = []
        self.token = self.good_token
        self.fleet = self.good_fleet

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/token"):
            form = {key: value[0] for key, value in parse_qs(request.content.decode()).items()}
            self.calls.append(("token", {"form": form, "headers": dict(request.headers)}))
            return self.token(request, form)
        if request.url.path.endswith("/fleetcarrier"):
            self.calls.append(("fleet", {"authorization": request.headers.get("authorization")}))
            return self.fleet(request)
        return httpx.Response(404)

    def good_token(self, request, form) -> httpx.Response:
        if form.get("refresh_token") != self.accepts:
            return httpx.Response(400, json={"error": "invalid_grant", "error_description": "gone"})
        body = {"access_token": self.access, "token_type": "Bearer", "expires_in": 14400}
        if self.next_key:
            body["refresh_token"] = self.next_key
        return httpx.Response(200, json=body)

    def good_fleet(self, request) -> httpx.Response:
        if request.headers.get("authorization") != f"Bearer {self.access}":
            return httpx.Response(401, json={"message": "expired"})
        return httpx.Response(200, json=a_list(**self.goods))

    def asked(self, what: str) -> int:
        return sum(1 for kind, _ in self.calls if kind == what)

    def secrets_in_use(self) -> list[str]:
        return [self.accepts, self.access] + ([self.next_key] if self.next_key else [])


class Clock:
    """A clock a test can move: seconds, like time.monotonic."""

    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now

    def move(self, seconds: float) -> None:
        self.now += seconds


# -- a member who agreed ---------------------------------------------------------------


@pytest.fixture
def due(database, frontier, monkeypatch):
    """The database with no link rows, and a function that makes a member who
    agreed (through the real sign-in routes, with the step 3 pretend
    Frontier). The pretend sign-in Frontier is on only while a member is made:
    the reader's own pretend Frontier is handed to it directly."""
    sign_in_frontier = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", REAL_CLIENT)
    limiter.reset()
    database.execute("DELETE FROM v3_private.haul_frontier_link")

    def make() -> tuple[uuid.UUID, str, str]:
        account = new_account(database)
        frontier.customer_id = str(int(frontier.customer_id) + 1)
        frontier.new_key()

        async def scenario(client, pool):
            return await agree(client, account)
        monkeypatch.setattr(httpx, "AsyncClient", sign_in_frontier)
        try:
            through_the_routes(database, scenario)
        finally:
            monkeypatch.setattr(httpx, "AsyncClient", REAL_CLIENT)
        (row,) = kept(database, account, frontier.fid)
        return account, row[0], frontier.refresh
    return make


@pytest.fixture
def member(due, database, frontier):
    """One member who agreed, their carrier known to Haul, and a pretend
    Frontier that accepts their key."""
    account, fid, key = due()
    server = Server(accepts=key)
    know_a_carrier(database, account)
    return account, fid, key, server


def know_a_carrier(database, account, callsign: str = CALLSIGN, carrier_id: int = 3700000000) -> None:
    async def run():
        pool = await the_apis_own_pool(database)
        try:
            async with pool.acquire() as conn:
                await carrier.keep_stats(
                    conn, account, carrier.Stats(carrier_id, callsign, 0), datetime.now(timezone.utc))
        finally:
            await pool.close()
    asyncio.run(run())


def row_of(database, account, fid) -> dict:
    names = ("state", "wanted_at", "failures", "last_problem", "last_read_at", "sealed_key")
    values = database.execute(
        "SELECT state, wanted_at, failures, last_problem, last_read_at, sealed_key, "
        "extract(epoch FROM next_try_at - now()) / 60 "
        "FROM v3_private.haul_frontier_link WHERE account_id = %s AND journal_fid = %s", (account, fid)).fetchone()
    found = dict(zip(names, values[:6], strict=True))
    found["sealed_key"] = bytes(found["sealed_key"])
    found["minutes_to_next"] = float(values[6])
    return found


def stock_of(database, account) -> dict:
    return dict(database.execute(
        "SELECT symbol, tonnes FROM v3_private.haul_carrier_stock WHERE owner_account_id = %s AND source = 'frontier'",
        (account,)).fetchall())


def reading(database, server, scenario, *, keys=None, clock=None):
    """Run ``scenario(reader, pool)`` with a reader that asks ``server``."""
    async def run():
        pool = await the_apis_own_pool(database)
        try:
            reader = runner.CarrierReader(
                pool, frontier=runner.Frontier(httpx.MockTransport(server)),
                keys=keys if keys is not None else runner.AccessKeys(), clock=clock or Clock())
            return await scenario(reader, pool)
        finally:
            await pool.close()
    return asyncio.run(run())


def one_pass(database, server, **more):
    async def scenario(reader, pool):
        return await reader.read_one()
    return reading(database, server, scenario, **more)


def due_now(database, account, fid) -> None:
    database.execute(
        "UPDATE v3_private.haul_frontier_link SET wanted_at = now(), next_try_at = now() "
        "WHERE account_id = %s AND journal_fid = %s", (account, fid))


def no_secret_is_in(text: str, server: Server, key: str, *more: str) -> None:
    for secret in (*server.secrets_in_use(), key, *more):
        assert secret not in text


# -- a good read -----------------------------------------------------------------------


def test_a_good_read_keeps_the_list_and_saves_the_new_key(database, member, caplog):
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    before = row_of(database, account, fid)
    assert before["wanted_at"] is not None and before["last_read_at"] is None

    assert one_pass(database, server) == runner.KEPT

    after = row_of(database, account, fid)
    assert after["state"] == "ready" and after["failures"] == 0 and after["last_problem"] is None
    assert after["last_read_at"] is not None and after["wanted_at"] is None
    assert 14 < after["minutes_to_next"] <= 15, "a commander is asked about at most once in 15 minutes"
    assert after["sealed_key"] != before["sealed_key"]
    assert server.next_key.encode() not in after["sealed_key"]
    assert lock.unseal(after["sealed_key"], account_id=account, journal_fid=fid) == server.next_key
    assert stock_of(database, account) == {"steel": 120, "titanium": 40}
    # One key asked for, one list asked for; nothing else, and no sign-in header on the refresh.
    assert [kind for kind, _ in server.calls] == ["token", "fleet"]
    token = server.calls[0][1]
    assert token["form"] == {"grant_type": "refresh_token", "client_id": "test-client",
                             "client_secret": "test-client-secret", "refresh_token": key}
    assert "authorization" not in token["headers"]
    assert token["headers"]["user-agent"] == settings.frontier_user_agent
    assert server.calls[1][1]["authorization"] == f"Bearer {server.access}"
    no_secret_is_in(caplog.text, server, key, "test-client-secret")


def test_a_good_read_notes_whose_carrier_it_is(database, member):
    account, fid, key, server = member
    assert one_pass(database, server) == runner.KEPT
    assert database.execute(
        "SELECT journal_fid FROM v3_private.haul_carrier WHERE owner_account_id = %s", (account,)
    ).fetchall() == [(fid,)]


def test_a_reply_with_no_new_key_leaves_the_old_one_in_place(database, member):
    account, fid, key, server = member
    server.next_key = None
    before = row_of(database, account, fid)
    assert one_pass(database, server) == runner.KEPT
    assert row_of(database, account, fid)["sealed_key"] == before["sealed_key"]


def test_a_reply_that_hands_back_the_same_key_changes_nothing(database, member):
    account, fid, key, server = member
    server.next_key = key
    before = row_of(database, account, fid)
    assert one_pass(database, server) == runner.KEPT
    assert row_of(database, account, fid)["sealed_key"] == before["sealed_key"]


def test_a_new_key_never_replaces_a_key_the_member_signed_in_with_meanwhile(database, member):
    account, fid, key, server = member
    newer = lock.seal("rk-from-a-newer-sign-in", account_id=account, journal_fid=fid)
    plain = server.good_token

    def while_asking(request, form):
        database.execute(
            "UPDATE v3_private.haul_frontier_link SET sealed_key = %s WHERE account_id = %s AND journal_fid = %s",
            (newer, account, fid))
        return plain(request, form)
    server.token = while_asking
    assert one_pass(database, server) == runner.KEPT
    assert row_of(database, account, fid)["sealed_key"] == newer


def test_a_member_who_removed_the_link_meanwhile_is_not_brought_back(database, member):
    account, fid, key, server = member
    plain = server.good_token

    def while_asking(request, form):
        database.execute("DELETE FROM v3_private.haul_frontier_link WHERE account_id = %s", (account,))
        return plain(request, form)
    server.token = while_asking
    assert one_pass(database, server) == runner.GONE
    assert kept(database, account) == []
    assert stock_of(database, account) == {}


def test_a_key_that_cannot_be_saved_leaves_the_old_one_and_the_read_goes_on(database, member, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    before = row_of(database, account, fid)
    monkeypatch.setattr(runner, "SAVE_TRIES", 1)
    original = lock.seal

    def breaks(text, **more):
        if text == server.next_key:
            raise lock.LockError("lock_failed")
        return original(text, **more)
    monkeypatch.setattr(lock, "seal", breaks)
    assert one_pass(database, server) == runner.KEPT
    assert row_of(database, account, fid)["sealed_key"] == before["sealed_key"]
    assert "the old one stays" in caplog.text
    no_secret_is_in(caplog.text, server, key)


def test_a_save_that_fails_is_tried_again_and_the_old_key_stays_if_it_keeps_failing(database, member, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    before = row_of(database, account, fid)
    monkeypatch.setattr(runner, "SAVE_TRIES", 3)
    monkeypatch.setattr(runner, "SAVE_WAIT_SECONDS", 0)

    class Broken:
        def acquire(self):
            raise ConnectionError("secret-detail-%s" % server.next_key)

    async def scenario(reader, pool):
        saving = runner.CarrierReader(Broken(), frontier=reader.frontier, keys=reader.keys)
        await saving._save(await _claim_for(pool, account, fid), server.next_key)
    reading(database, server, scenario)
    assert row_of(database, account, fid)["sealed_key"] == before["sealed_key"]
    assert caplog.text.count("saving the new key failed (ConnectionError at haul/carrier_runner.py:") == 3
    assert "the new key could not be saved; the old one stays" in caplog.text
    assert "secret-detail" not in caplog.text
    no_secret_is_in(caplog.text, server, key)


async def _claim_for(pool, account, fid):
    async with pool.acquire() as conn:
        return await conn.fetchrow(
            "SELECT account_id, journal_fid, external_identity_id, sealed_key "
            "FROM v3_private.haul_frontier_link WHERE account_id = $1 AND journal_fid = $2", account, fid)


# -- who is due, and when --------------------------------------------------------------


def test_nothing_is_asked_when_no_read_is_wanted_and_a_row_is_not_asked_before_its_time(database, member):
    account, fid, key, server = member
    held = runner.AccessKeys()
    assert one_pass(database, server, keys=held) == runner.KEPT
    assert [kind for kind, _ in server.calls] == ["token", "fleet"]
    # No read is wanted now.
    assert one_pass(database, server, keys=held) is None
    # One is wanted, but it was read a moment ago.
    database.execute("UPDATE v3_private.haul_frontier_link SET wanted_at = now() WHERE account_id = %s", (account,))
    assert one_pass(database, server, keys=held) is None
    assert len(server.calls) == 2
    # Fifteen minutes later it is read, with the access key already held.
    database.execute("UPDATE v3_private.haul_frontier_link SET next_try_at = now() WHERE account_id = %s", (account,))
    assert one_pass(database, server, keys=held) == runner.KEPT
    assert [kind for kind, _ in server.calls] == ["token", "fleet", "fleet"]


def test_a_held_access_key_is_used_again_until_ten_minutes_are_left(database, member):
    account, fid, key, server = member
    clock = Clock()
    keys_held = runner.AccessKeys(clock=clock)
    assert one_pass(database, server, keys=keys_held, clock=clock) == runner.KEPT
    due_now(database, account, fid)
    clock.move(15 * 60)
    assert one_pass(database, server, keys=keys_held, clock=clock) == runner.KEPT
    assert [kind for kind, _ in server.calls] == ["token", "fleet", "fleet"]
    # Past 3 hours 50 minutes the key has less than ten minutes left: a new one is asked for.
    due_now(database, account, fid)
    clock.move(3 * 3600 + 40 * 60)
    server.accepts = server.next_key
    server.next_key = None
    assert one_pass(database, server, keys=keys_held, clock=clock) == runner.KEPT
    assert [kind for kind, _ in server.calls][3:] == ["token", "fleet"]


def test_the_oldest_wanted_commander_is_read_first_and_one_a_pass(database, due, frontier):
    first, first_fid, first_key = due()
    second, second_fid, second_key = due()
    know_a_carrier(database, first, "AAA-111", 3700000001)
    know_a_carrier(database, second, "BBB-222", 3700000002)
    database.execute("UPDATE v3_private.haul_frontier_link SET wanted_at = now() - interval '1 hour' WHERE account_id = %s",
                     (second,))
    keys_by_account = {first_key: "AAA-111", second_key: "BBB-222"}
    seen = []

    class Both(Server):
        def good_token(self, request, form):
            self.access = "at-" + form["refresh_token"]
            seen.append(keys_by_account[form["refresh_token"]])
            return httpx.Response(200, json={"access_token": self.access, "token_type": "Bearer", "expires_in": 14400})

        def good_fleet(self, request):
            return httpx.Response(200, json=a_list(seen[-1], steel=5))
    server = Both(accepts="unused")
    assert one_pass(database, server) == runner.KEPT
    assert seen == ["BBB-222"]
    assert row_of(database, second, second_fid)["last_read_at"] is not None
    assert row_of(database, first, first_fid)["last_read_at"] is None
    assert one_pass(database, server) == runner.KEPT
    assert seen == ["BBB-222", "AAA-111"]
    assert one_pass(database, server) is None


def test_two_readers_at_once_never_take_the_same_commander(database, member):
    account, fid, key, server = member

    async def scenario(reader, pool):
        other = runner.CarrierReader(pool, frontier=reader.frontier, keys=runner.AccessKeys(), clock=Clock())
        return await asyncio.gather(reader.read_one(), other.read_one())
    ends = reading(database, server, scenario)
    assert sorted(end or "" for end in ends) == ["", runner.KEPT]
    assert server.asked("token") == 1 and server.asked("fleet") == 1


# -- the checks before a read ----------------------------------------------------------


@pytest.mark.parametrize("change", [
    "UPDATE v3_identity.account_commander_access SET revoked_at = now() WHERE account_id = %(account)s",
    "UPDATE v3_identity.external_identity SET disabled_at = now() WHERE account_id = %(account)s",
    "UPDATE v3_identity.account SET account_state = 'SUSPENDED' WHERE account_id = %(account)s",
], ids=["access revoked", "sign-in disabled", "account suspended"])
def test_nobody_is_asked_about_whose_access_or_sign_in_or_account_is_gone(database, member, change):
    account, fid, key, server = member
    database.execute(change, {"account": account})
    assert one_pass(database, server) == runner.SKIPPED
    assert server.calls == []
    assert row_of(database, account, fid)["state"] == "ready"


# -- Frontier refuses the key ----------------------------------------------------------


@pytest.mark.parametrize("status, body", [
    (401, {}),
    (401, {"error": "invalid_grant"}),
    (400, {"error": "invalid_grant"}),
    (403, {"error": "invalid_token"}),
], ids=["401", "401 with a word", "400 invalid_grant", "403 invalid_token"])
def test_a_key_frontier_refuses_means_the_member_signs_in_again(database, member, caplog, status, body):
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    server.token = lambda request, form: httpx.Response(status, json=body)
    keys_held = runner.AccessKeys()
    keys_held.put(account, fid, "old-access", 14400)
    assert one_pass(database, server, keys=keys_held) == runner.REFUSED
    row = row_of(database, account, fid)
    assert row["state"] == "sign_in_needed" and row["last_problem"] == "key_refused" and row["wanted_at"] is None
    assert row["last_read_at"] is None
    assert keys_held.get(account, fid) is None
    assert one_pass(database, server) is None, "a refused row is not asked again"
    no_secret_is_in(caplog.text, server, key)


def test_a_key_refused_for_a_row_that_has_a_newer_key_is_asked_again_with_the_newer_key(database, member):
    account, fid, key, server = member
    newer_key = "rk-" + secrets.token_urlsafe(24)
    newer = lock.seal(newer_key, account_id=account, journal_fid=fid)

    def while_asking(request, form):
        database.execute(
            "UPDATE v3_private.haul_frontier_link SET sealed_key = %s WHERE account_id = %s AND journal_fid = %s",
            (newer, account, fid))
        return httpx.Response(401)
    server.token = while_asking
    assert one_pass(database, server) == runner.REFUSED
    row = row_of(database, account, fid)
    assert row["state"] == "ready" and row["wanted_at"] is not None and row["sealed_key"] == newer
    assert row["minutes_to_next"] < 1
    server.accepts, server.token = newer_key, server.good_token
    assert one_pass(database, server) == runner.KEPT


def test_a_locked_key_that_does_not_open_means_the_member_signs_in_again(database, member, caplog):
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    someone_elses = lock.seal(key, account_id=uuid.uuid4(), journal_fid=fid)
    database.execute("UPDATE v3_private.haul_frontier_link SET sealed_key = %s WHERE account_id = %s",
                     (someone_elses, account))
    assert one_pass(database, server) == runner.REFUSED
    row = row_of(database, account, fid)
    assert row["state"] == "sign_in_needed" and row["last_problem"] == "key_unreadable"
    assert server.calls == []
    assert "cannot_open" in caplog.text
    no_secret_is_in(caplog.text, server, key)


# -- Frontier is down or slow ----------------------------------------------------------


def timing_out(request, *more):
    raise httpx.ConnectTimeout("secret-timeout-text")


def cut_off(request, *more):
    raise httpx.ReadError("secret-read-text")


TOKEN_TROUBLE = {
    "500": lambda request, form: httpx.Response(500, text="secret-page"),
    "503": lambda request, form: httpx.Response(503, json={"message": "secret"}),
    "418 maintenance": lambda request, form: httpx.Response(418, text="secret-maintenance"),
    "429": lambda request, form: httpx.Response(429, text="secret-slow-down"),
    "a web page": lambda request, form: httpx.Response(200, text="<html>secret-page</html>"),
    "no access key": lambda request, form: httpx.Response(200, json={"token_type": "Bearer", "expires_in": 5}),
    "an access key that is not text": lambda request, form: httpx.Response(200, json={"access_token": 12345}),
    "not a bearer key": lambda request, form: httpx.Response(
        200, json={"access_token": "secret-access", "token_type": "mac", "expires_in": 5}),
    "an unknown 400": lambda request, form: httpx.Response(400, json={"error": "secret_unknown_word"}),
    "404": lambda request, form: httpx.Response(404, text="secret-not-found"),
    "a redirect": lambda request, form: httpx.Response(302, headers={"location": "https://elsewhere.invalid/secret"}),
    "a time-out": lambda request, form: timing_out(request),
    "a cut connection": lambda request, form: cut_off(request),
}
CARRIER_TROUBLE = {
    "500": lambda request: httpx.Response(500, text="secret-page"),
    "418 maintenance": lambda request: httpx.Response(418, text="secret-maintenance"),
    "429": lambda request: httpx.Response(429, text="secret-slow-down"),
    "404": lambda request: httpx.Response(404, text="secret-not-found"),
    "403": lambda request: httpx.Response(403, json={"message": "secret"}),
    "a web page": lambda request: httpx.Response(200, text="<html>secret-page</html>"),
    "a list that is not an object": lambda request: httpx.Response(200, json=[1, 2, 3]),
    "a time-out": timing_out,
    "a cut connection": cut_off,
    "an answer that is too big": lambda request: httpx.Response(200, content=b"{" + b" " * (runner.MAX_ANSWER_BYTES + 10) + b"}"),
}


@pytest.mark.parametrize("name", list(TOKEN_TROUBLE))
def test_frontier_not_giving_a_key_leaves_the_state_and_waits_without_a_word_of_its_in_the_log(
        database, member, caplog, name):
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    before = row_of(database, account, fid)
    server.token = TOKEN_TROUBLE[name]
    assert one_pass(database, server) == runner.DOWN
    row = row_of(database, account, fid)
    assert row["state"] == "ready" and row["last_problem"] == "frontier_down" and row["failures"] == 1
    assert row["wanted_at"] is not None and 14 < row["minutes_to_next"] <= 15
    assert row["sealed_key"] == before["sealed_key"] and row["last_read_at"] is None
    assert "secret" not in caplog.text
    # The log says it was the key step, so a 400 can be told from a 400 on the list.
    assert "no usable answer" in caplog.text and runner.KEY_STEP in caplog.text
    assert runner.LIST_STEP not in caplog.text
    no_secret_is_in(caplog.text, server, key)


@pytest.mark.parametrize("name", list(CARRIER_TROUBLE))
def test_frontier_not_giving_the_list_leaves_the_state_and_waits_without_a_word_of_its_in_the_log(
        database, member, caplog, name):
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    server.fleet = CARRIER_TROUBLE[name]
    assert one_pass(database, server) == runner.DOWN
    row = row_of(database, account, fid)
    assert row["state"] == "ready" and row["last_problem"] == "frontier_down" and row["failures"] == 1
    assert row["wanted_at"] is not None and stock_of(database, account) == {}
    assert "secret" not in caplog.text
    # The new key Frontier handed over before the list failed is saved: it is the member's key now.
    assert lock.unseal(row["sealed_key"], account_id=account, journal_fid=fid) == server.next_key
    assert "no usable answer" in caplog.text and runner.LIST_STEP in caplog.text
    assert runner.KEY_STEP not in caplog.text
    no_secret_is_in(caplog.text, server, key)


def test_the_waits_are_15_30_60_then_240_minutes_and_stay_at_240(database, member):
    account, fid, key, server = member
    server.token = TOKEN_TROUBLE["500"]
    waits = []
    for _ in range(6):
        due_now(database, account, fid)
        assert one_pass(database, server) == runner.DOWN
        waits.append(round(row_of(database, account, fid)["minutes_to_next"]))
    assert waits == [15, 30, 60, 240, 240, 240]
    assert row_of(database, account, fid)["failures"] == 6
    # And the first good read after that clears it.
    server.token = server.good_token
    due_now(database, account, fid)
    assert one_pass(database, server) == runner.KEPT
    row = row_of(database, account, fid)
    assert row["failures"] == 0 and row["last_problem"] is None and round(row["minutes_to_next"]) == 15


def test_a_carrier_address_that_refuses_a_fresh_key_is_frontier_being_down_not_a_refused_key(database, member, caplog):
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    server.fleet = lambda request: httpx.Response(401)
    assert one_pass(database, server) == runner.DOWN
    assert runner.LIST_STEP in caplog.text
    row = row_of(database, account, fid)
    assert row["state"] == "ready" and row["last_problem"] == "frontier_down"
    assert server.asked("token") == 1 and server.asked("fleet") == 1, "a fresh key is not refreshed again"


# -- Frontier refuses the list ------------------------------------------------------------

REFUSED_TEXT = "secret: expired tokens"


def refuse_the_list(request) -> httpx.Response:
    return httpx.Response(400, json={"error": REFUSED_TEXT})


def plugin_activity(database, account, fid, *, has_carrier=False) -> None:
    async def run():
        pool = await the_apis_own_pool(database)
        try:
            async with pool.acquire() as conn:
                await lock.mark_wanted(conn, account, fid, has_carrier=has_carrier)
        finally:
            await pool.close()
    asyncio.run(run())


def minutes_pass(database, account, minutes: int) -> None:
    database.execute("UPDATE v3_private.haul_frontier_link SET next_try_at = next_try_at - make_interval(mins => %s) "
                     "WHERE account_id = %s", (minutes, account))


def sign_in_with(database, account, fid, key, *, agreeing: bool) -> None:
    """What a sign-in at Frontier does with its new key (the routes are tested
    in test_carrier_link.py)."""
    async def run():
        pool = await the_apis_own_pool(database)
        try:
            async with pool.acquire() as conn:
                identity = await conn.fetchval(
                    "SELECT external_identity_id FROM v3_private.haul_frontier_link "
                    "WHERE account_id = $1 AND journal_fid = $2", account, fid)
                new = {"account_id": account, "journal_fid": fid, "external_identity_id": identity,
                       "sealed_key": lock.seal(key, account_id=account, journal_fid=fid)}
                if agreeing:
                    await lock.keep_key(conn, **new, consent_version=lock.CONSENT_VERSION)
                else:
                    await lock.replace_key(conn, **new)
        finally:
            await pool.close()
    asyncio.run(run())


def test_a_list_frontier_refuses_is_told_and_is_not_asked_for_again_by_itself(database, member, caplog):
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    assert one_pass(database, server) == runner.KEPT
    good = row_of(database, account, fid)
    server.accepts = server.next_key
    server.fleet = refuse_the_list
    due_now(database, account, fid)
    assert one_pass(database, server) == runner.LIST_REFUSED

    row = row_of(database, account, fid)
    assert row["state"] == "ready" and row["last_problem"] == "list_refused" and row["failures"] == 1
    # When the last good list was still shows, and its goods are still counted.
    assert row["last_read_at"] == good["last_read_at"]
    assert stock_of(database, account) == {"steel": 120, "titanium": 40}
    assert row["wanted_at"] is None and 14 < row["minutes_to_next"] <= 15
    calls = len(server.calls)
    minutes_pass(database, account, 24 * 60)
    assert one_pass(database, server) is None and len(server.calls) == calls, "not by itself, however long it waits"
    # The log has its own words, and none of Frontier's.
    assert "refused the carrier list (status 400)" in caplog.text
    assert "no usable answer" not in caplog.text and "secret" not in caplog.text
    no_secret_is_in(caplog.text, server, key)


def test_a_refused_list_is_asked_for_again_when_the_plugin_reports_activity_after_its_15_minutes(database, member):
    account, fid, key, server = member
    server.fleet = refuse_the_list
    assert one_pass(database, server) == runner.LIST_REFUSED
    server.accepts = server.next_key
    server.fleet = server.good_fleet

    plugin_activity(database, account, fid)
    assert one_pass(database, server) is None, "not within 15 minutes of the last time"
    assert row_of(database, account, fid)["last_problem"] == "list_refused"
    minutes_pass(database, account, 15)
    assert one_pass(database, server) == runner.KEPT
    row = row_of(database, account, fid)
    assert row["last_problem"] is None and row["failures"] == 0 and row["last_read_at"] is not None


@pytest.mark.parametrize("agreeing", [True, False])
def test_a_refused_list_is_asked_for_again_after_a_new_sign_in_and_never_within_15_minutes(
        database, member, agreeing):
    account, fid, key, server = member
    held = runner.AccessKeys()
    server.fleet = refuse_the_list
    assert one_pass(database, server, keys=held) == runner.LIST_REFUSED
    assert len(held) == 0, "the next try starts with the new sign-in's key, not the access key that was refused"

    sign_in_with(database, account, fid, "rk-of-the-new-sign-in", agreeing=agreeing)
    row = row_of(database, account, fid)
    assert row["last_problem"] == "asking_again" and row["wanted_at"] is not None and row["failures"] == 0
    assert 14 < row["minutes_to_next"] <= 15
    calls = len(server.calls)
    assert one_pass(database, server, keys=held) is None and len(server.calls) == calls

    minutes_pass(database, account, 15)
    server.accepts = "rk-of-the-new-sign-in"
    assert one_pass(database, server, keys=held) == runner.LIST_REFUSED
    row = row_of(database, account, fid)
    assert row["last_problem"] == "list_refused" and row["wanted_at"] is None, "refused again: said again, and no more tries"


def test_a_sign_in_long_after_the_last_try_is_asked_about_at_once(database, member):
    account, fid, key, server = member
    server.fleet = refuse_the_list
    assert one_pass(database, server) == runner.LIST_REFUSED
    minutes_pass(database, account, 3 * 24 * 60)
    sign_in_with(database, account, fid, "rk-of-the-new-sign-in", agreeing=False)
    server.accepts, server.fleet = "rk-of-the-new-sign-in", server.good_fleet
    assert one_pass(database, server) == runner.KEPT


def test_a_sign_in_shortens_a_four_hour_wait_to_no_less_than_15_minutes(database, member):
    account, fid, key, server = member
    database.execute("UPDATE v3_private.haul_frontier_link SET failures = 4, last_problem = 'frontier_down', "
                     "next_try_at = now() + interval '240 minutes' WHERE account_id = %s", (account,))
    sign_in_with(database, account, fid, "rk-of-the-new-sign-in", agreeing=False)
    row = row_of(database, account, fid)
    assert 14 < row["minutes_to_next"] <= 15 and row["last_problem"] is None and row["wanted_at"] is not None


def test_a_sign_in_or_activity_while_the_list_is_being_refused_is_not_lost(database, member):
    account, fid, key, server = member
    server.fleet = refuse_the_list
    assert one_pass(database, server) == runner.LIST_REFUSED
    server.accepts = server.next_key
    due_now(database, account, fid)

    def signing_in_meanwhile(request):
        # What replace_key writes for a refused row, on the test's own connection.
        database.execute("UPDATE v3_private.haul_frontier_link SET wanted_at = now(), last_problem = 'asking_again' "
                         "WHERE account_id = %s", (account,))
        return refuse_the_list(request)
    server.fleet = signing_in_meanwhile
    assert one_pass(database, server) == runner.LIST_REFUSED
    row = row_of(database, account, fid)
    assert row["wanted_at"] is not None and row["last_problem"] == "asking_again"


def test_one_commanders_refused_list_leaves_the_others_alone(database, due, frontier):
    refused, refused_fid, refused_key = due()
    fine, fine_fid, fine_key = due()
    know_a_carrier(database, fine)
    first = Server(accepts=refused_key)
    first.fleet = refuse_the_list
    assert one_pass(database, first) == runner.LIST_REFUSED
    assert one_pass(database, Server(accepts=fine_key)) == runner.KEPT
    assert row_of(database, refused, refused_fid)["last_problem"] == "list_refused"
    assert row_of(database, fine, fine_fid)["last_problem"] is None


class _NoDatabase:
    """A pool for what needs no table: it hands out a connection and keeps what
    was run on it."""

    def __init__(self) -> None:
        self.ran: list[tuple] = []

    def acquire(self):
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False

    async def execute(self, sql, *values):
        self.ran.append((sql, values))


def test_a_refused_list_drops_the_access_key_and_says_only_the_status_in_the_log(monkeypatch, caplog, client_settings):
    caplog.set_level(logging.DEBUG)
    account, fid, held, pool = uuid.uuid4(), "F1000001", runner.AccessKeys(), _NoDatabase()

    async def allowed(conn, row):
        return True
    monkeypatch.setattr(runner, "_may_read", allowed)
    monkeypatch.setattr(lock, "unseal", lambda sealed, **who: "rk-secret-key")

    def frontier_says(request):
        if request.url.path.endswith("/token"):
            return httpx.Response(200, json={"access_token": "at-secret", "token_type": "Bearer", "expires_in": 14400})
        return refuse_the_list(request)
    reader = runner.CarrierReader(pool, frontier=runner.Frontier(httpx.MockTransport(frontier_says)), keys=held)
    row = {"account_id": account, "journal_fid": fid, "sealed_key": b"locked"}
    assert asyncio.run(reader._read(row)) == runner.LIST_REFUSED
    assert len(held) == 0
    ((sql, values),) = pool.ran
    assert values[:3] == (account, fid, "list_refused")
    assert "next_try_at" not in sql and "wanted_at =" not in sql, "it asks for no other try"
    said = [record.getMessage() for record in caplog.records if record.name == "ed_finder"]
    assert said == ["Carrier reader: Frontier refused the carrier list (status 400)"]
    assert "secret" not in caplog.text and fid not in caplog.text


def test_an_expired_access_key_is_dropped_and_asked_for_again_once(database, member):
    account, fid, key, server = member
    keys_held = runner.AccessKeys()
    keys_held.put(account, fid, "at-gone-stale", 14400)
    assert one_pass(database, server, keys=keys_held) == runner.KEPT
    assert [kind for kind, _ in server.calls] == ["fleet", "token", "fleet"]
    assert server.calls[0][1]["authorization"] == "Bearer at-gone-stale"
    assert server.calls[2][1]["authorization"] == f"Bearer {server.access}"
    assert row_of(database, account, fid)["state"] == "ready"
    assert keys_held.get(account, fid) == server.access


# -- our side --------------------------------------------------------------------------


def test_with_no_client_settings_nobody_is_changed_and_the_reader_stands_down(database, member, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    monkeypatch.setattr(settings, "frontier_client_secret", "")
    clock = Clock()

    async def scenario(reader, pool):
        first = await reader.read_one()
        asked_after = len(server.calls)
        again = await reader.read_one()
        clock.move(15 * 60 + 1)
        monkeypatch.setattr(settings, "frontier_client_secret", "test-client-secret")
        later = await reader.read_one()
        return first, again, later, asked_after
    first, again, later, asked_after = reading(database, server, scenario, clock=clock)
    assert (first, again, later) == (runner.PAUSED, runner.PAUSED, runner.KEPT)
    assert asked_after == 0, "nothing was asked of Frontier while the client settings were missing"
    assert caplog.text.count("standing down for 15 minutes") == 1
    assert row_of(database, account, fid)["failures"] == 0


def test_frontier_saying_the_client_is_wrong_is_our_side_and_changes_no_member(database, member, caplog):
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    server.token = lambda request, form: httpx.Response(401, json={"error": "invalid_client"})
    assert one_pass(database, server) == runner.PAUSED
    row = row_of(database, account, fid)
    assert row["state"] == "ready" and row["failures"] == 0 and row["last_problem"] is None
    assert row["wanted_at"] is not None and row["minutes_to_next"] < 1, "the row is due again"
    assert "invalid_client" in caplog.text


@pytest.mark.parametrize("contents", [None, b"", b"ab" * 31, b"AB" * 32, b"zz" * 32])
def test_a_missing_or_wrong_lock_key_stands_the_reader_down_before_anyone_is_taken(database, member, lock_key, caplog,
                                                                              contents):
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    before = row_of(database, account, fid)
    if contents is None:
        lock_key.unlink()
    else:
        lock_key.write_bytes(contents)
    clock = Clock()

    async def scenario(reader, pool):
        first, second = await reader.read_one(), await reader.read_one()
        return first, second
    assert reading(database, server, scenario, clock=clock) == (runner.PAUSED, runner.PAUSED)
    assert server.calls == []
    after = row_of(database, account, fid)
    for name in ("state", "wanted_at", "failures", "last_problem", "last_read_at", "sealed_key"):
        assert after[name] == before[name], name
    assert after["minutes_to_next"] < 1, "nobody was taken, so nobody's wait was pushed ahead"
    assert caplog.text.count("standing down: the lock key file is missing or not right") == 1


def test_the_lock_coming_back_brings_the_reader_back_and_says_so(database, member, lock_key, caplog):
    caplog.set_level(logging.INFO)
    account, fid, key, server = member
    good = lock_key.read_text()
    lock_key.unlink()

    async def scenario(reader, pool):
        stood_down = await reader.read_one()
        lock_key.write_text(good)
        return stood_down, await reader.read_one()
    assert reading(database, server, scenario) == (runner.PAUSED, runner.KEPT)
    assert "the lock key works again" in caplog.text


def test_a_lock_that_fails_after_a_row_is_taken_puts_the_row_back(database, member, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    original = lock.unseal

    def breaks(sealed, *, account_id, journal_fid):
        if account_id == account:
            raise lock.LockError("lock_failed")
        return original(sealed, account_id=account_id, journal_fid=journal_fid)
    monkeypatch.setattr(lock, "unseal", breaks)
    assert one_pass(database, server) == runner.PAUSED
    row = row_of(database, account, fid)
    assert row["state"] == "ready" and row["wanted_at"] is not None and row["minutes_to_next"] < 1
    assert server.calls == []


def test_a_read_that_breaks_part_way_is_wanted_again_and_read_once_its_15_minutes_are_over(
        database, member, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    held = runner.AccessKeys()
    kept = carrier.set_frontier

    async def breaks(*args, **more):
        raise RuntimeError("secret-detail-rk-abc")
    monkeypatch.setattr(carrier, "set_frontier", breaks)
    with pytest.raises(RuntimeError):
        one_pass(database, server, keys=held)
    row = row_of(database, account, fid)
    # Taken (15 minutes ahead) and asked, nothing kept, and wanted again: not forgotten.
    assert row["state"] == "ready" and row["wanted_at"] is not None and row["last_read_at"] is None
    assert 14 < row["minutes_to_next"] <= 15
    assert stock_of(database, account) == {}
    # Not before its 15 minutes are over; then it is read and kept.
    monkeypatch.setattr(carrier, "set_frontier", kept)
    assert one_pass(database, server, keys=held) is None
    due_now(database, account, fid)
    assert one_pass(database, server, keys=held) == runner.KEPT
    assert stock_of(database, account) == {"steel": 120, "titanium": 40}
    assert "secret" not in caplog.text


def test_a_read_cut_off_while_waiting_for_frontier_is_wanted_again(database, member):
    account, fid, key, server = member

    async def scenario(reader, pool):
        asked = asyncio.Event()

        async def never_comes(request):
            asked.set()
            await asyncio.sleep(60)
        server.fleet = never_comes
        reading_task = asyncio.ensure_future(reader.read_one())
        await asked.wait()
        reading_task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await reading_task
    reading(database, server, scenario)
    row = row_of(database, account, fid)
    assert row["state"] == "ready" and row["wanted_at"] is not None and 14 < row["minutes_to_next"] <= 15


def test_a_broken_read_never_turns_a_row_back_on_that_is_no_longer_ready(database, member, monkeypatch):
    account, fid, key, server = member

    async def breaks(self, row, refresh_key):
        # Before Frontier is asked, while no lock is held on the row.
        database.execute("UPDATE v3_private.haul_frontier_link SET state = 'sign_in_needed' WHERE account_id = %s",
                         (account,))
        raise RuntimeError("broken")
    monkeypatch.setattr(runner.CarrierReader, "_ask", breaks)
    with pytest.raises(RuntimeError):
        one_pass(database, server)
    row = row_of(database, account, fid)
    assert row["state"] == "sign_in_needed" and row["wanted_at"] is None


# -- what the list says ----------------------------------------------------------------


def test_a_list_for_a_carrier_the_site_has_not_seen_is_set_aside(database, due, frontier):
    account, fid, key = due()
    server = Server(accepts=key)
    server.fleet = lambda request: httpx.Response(200, json=a_list("ZZZ-999", steel=7))
    know_a_carrier(database, account, CALLSIGN)
    assert one_pass(database, server) == runner.SET_ASIDE
    row = row_of(database, account, fid)
    assert row["last_problem"] == "carrier_unknown" and row["last_read_at"] is None and row["failures"] == 0
    assert stock_of(database, account) == {}


def test_a_list_for_another_members_carrier_is_not_kept_for_this_member(database, due, frontier):
    mine, my_fid, my_key = due()
    other, _, _ = due()
    know_a_carrier(database, other, CALLSIGN)
    server = Server(accepts=my_key)
    assert one_pass(database, server) == runner.SET_ASIDE
    assert stock_of(database, mine) == {} and stock_of(database, other) == {}


@pytest.mark.parametrize("answer", [
    {"cargo": []},
    {"name": {}, "cargo": []},
    {"name": {"callsign": 7}, "cargo": []},
    {"name": {"callsign": CALLSIGN}},
    {"name": {"callsign": CALLSIGN}, "cargo": "steel"},
    {"name": {"callsign": "not a call sign"}, "cargo": []},
    {"name": {"callsign": CALLSIGN}, "cargo": [{"commodity": "steel", "qty": 600_000}]},
], ids=["no name", "no call sign", "call sign not text", "no cargo", "cargo not a list", "odd call sign",
        "more than a carrier holds"])
def test_a_list_the_site_cannot_use_is_kept_nowhere_and_tried_again_later(database, member, answer):
    account, fid, key, server = member
    server.fleet = lambda request: httpx.Response(200, json=answer)
    assert one_pass(database, server) == runner.UNREADABLE
    row = row_of(database, account, fid)
    assert stock_of(database, account) == {} and row["last_read_at"] is None
    assert row["last_problem"] == "list_unreadable" and row["failures"] == 1


def test_a_list_with_no_usable_shape_waits_and_is_told_to_the_member_in_the_status(database, member):
    account, fid, key, server = member
    server.fleet = lambda request: httpx.Response(200, json={"hello": "world"})
    assert one_pass(database, server) == runner.UNREADABLE
    row = row_of(database, account, fid)
    assert row["last_problem"] == "list_unreadable" and row["failures"] == 1 and row["state"] == "ready"
    assert row["wanted_at"] is not None and 14 < row["minutes_to_next"] <= 15


def test_stacks_of_a_good_are_added_and_a_name_that_is_not_a_good_is_left_out(database, member):
    account, fid, key, server = member
    server.fleet = lambda request: httpx.Response(200, json={
        "name": {"callsign": CALLSIGN}, "timestamp": NOW,
        "cargo": [{"commodity": "steel", "qty": 60}, {"commodity": "Steel", "qty": 0},
                  {"commodity": "steel", "qty": 40}, {"commodity": "Liquid oxygen", "qty": 12},
                  {"commodity": "$$$", "qty": 9}, {"commodity": "titanium", "qty": -4},
                  {"commodity": "copper", "qty": True}, "not a stack", {"qty": 3}]})
    assert one_pass(database, server) == runner.KEPT
    assert stock_of(database, account) == {"steel": 100, "liquidoxygen": 12}


def test_an_older_list_never_moves_a_figure_back(database, member):
    account, fid, key, server = member
    assert one_pass(database, server) == runner.KEPT
    assert stock_of(database, account)["steel"] == 120
    old = a_list(steel=1)
    old["timestamp"] = "2026-12-13T11:00:00Z"
    server.fleet = lambda request: httpx.Response(200, json=old)
    due_now(database, account, fid)
    server.accepts = server.next_key
    assert one_pass(database, server, keys=runner.AccessKeys()) == runner.KEPT
    assert stock_of(database, account)["steel"] == 120


# -- the tank --------------------------------------------------------------------------


def tank_in(database, account) -> tuple:
    return database.execute("SELECT fuel_t, to_char(fuel_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') "
                            "FROM v3_private.haul_carrier WHERE owner_account_id = %s", (account,)).fetchone()


def read_again(database, member, fuel, at=NOW) -> tuple:
    """Frontier is asked once more and says ``fuel``, as at ``at``. What is then kept."""
    account, fid, key, server = member
    server.fleet = lambda request: httpx.Response(200, json={**a_list(steel=1), "fuel": fuel, "timestamp": at})
    server.next_key = None
    due_now(database, account, fid)
    assert one_pass(database, server) == runner.KEPT
    return tank_in(database, account)


def test_the_tank_is_kept_from_frontiers_answer_and_the_newest_figure_counts(database, member):
    account = member[0]
    assert read_again(database, member, "640") == (640, NOW)  # Frontier writes it as text

    def the_game_says(fuel_t, at):
        async def run():
            pool = await the_apis_own_pool(database)
            try:
                async with pool.acquire() as conn:
                    await carrier.keep_stats(conn, account, carrier.Stats(3700000000, CALLSIGN, 0, None, fuel_t),
                                             datetime.fromisoformat(at))
            finally:
                await pool.close()
        asyncio.run(run())
        return tank_in(database, account)

    assert the_game_says(500, "2026-12-13T11:59:00Z") == (640, NOW), "an older line of the game's"
    assert the_game_says(515, "2026-12-13T12:30:00Z") == (515, "2026-12-13T12:30:00Z")
    assert read_again(database, member, 700, "2026-12-13T12:20:00Z")[0] == 515, "an older answer of Frontier's"
    assert read_again(database, member, 0, "2026-12-13T12:40:00Z") == (0, "2026-12-13T12:40:00Z")
    # An answer that does not say, or says it oddly, changes nothing; the goods are kept all the same.
    for odd in (None, "", "lots", -1, 1_001, True, 3.5):
        assert read_again(database, member, odd, "2026-12-13T12:50:00Z")[0] == 0
    assert stock_of(database, account)["steel"] == 1


def test_the_tank_is_not_read_for_a_member_who_agreed_to_the_goods_alone(database, member):
    account, fid = member[:2]
    database.execute("UPDATE v3_private.haul_frontier_link SET consent_version = 1 WHERE account_id = %s", (account,))
    assert read_again(database, member, "640") == (None, None)
    assert stock_of(database, account)["steel"] == 1

    async def yes(client, pool):
        return await client.post(f"{STATUS}/{fid}/fuel", json={"wording": lock.CONSENT_VERSION},
                                 headers=signed_in(account))
    assert through_the_routes(database, yes).status_code == 204
    assert read_again(database, member, "640", "2026-12-13T12:20:00Z") == (640, "2026-12-13T12:20:00Z")


# -- no carrier ------------------------------------------------------------------------


def test_a_commander_with_no_carrier_is_not_asked_again_until_the_journal_shows_one(database, member):
    account, fid, key, server = member
    server.fleet = lambda request: httpx.Response(204)
    assert one_pass(database, server) == runner.NO_CARRIER
    row = row_of(database, account, fid)
    assert row["state"] == "no_carrier" and row["wanted_at"] is None and row["failures"] == 0
    assert row["last_read_at"] is not None
    calls = len(server.calls)

    async def activity(has_carrier):
        pool = await the_apis_own_pool(database)
        try:
            async with pool.acquire() as conn:
                await lock.mark_wanted(conn, account, fid, has_carrier=has_carrier)
        finally:
            await pool.close()
    # Activity that does not show a carrier changes nothing.
    asyncio.run(activity(False))
    assert row_of(database, account, fid)["state"] == "no_carrier"
    assert one_pass(database, server) is None and len(server.calls) == calls
    # A line that shows one turns it on, and the next pass reads it.
    asyncio.run(activity(True))
    row = row_of(database, account, fid)
    assert row["state"] == "ready" and row["wanted_at"] is not None and row["minutes_to_next"] < 1
    server.fleet = server.good_fleet
    server.accepts = server.next_key
    assert one_pass(database, server) == runner.KEPT
    assert stock_of(database, account) == {"steel": 120, "titanium": 40}


def test_a_carrier_frontier_says_the_commander_no_longer_has_is_not_counted_until_it_is_heard_of_again(
        database, member):
    account, fid, key, server = member
    assert one_pass(database, server) == runner.KEPT
    database.execute("UPDATE v3_private.haul_carrier SET journal_fid = %s WHERE owner_account_id = %s", (fid, account))

    def counted() -> list[int]:
        async def run():
            pool = await the_apis_own_pool(database)
            try:
                async with pool.acquire() as conn:
                    return [one.carrier_id for one in await carrier.mine_now(conn, account)]
            finally:
                await pool.close()
        return asyncio.run(run())
    assert counted() == [3700000000]
    server.fleet = lambda request: httpx.Response(204)
    due_now(database, account, fid)
    server.accepts = server.next_key
    assert one_pass(database, server, keys=runner.AccessKeys()) == runner.NO_CARRIER
    # What was on it is kept, and none of it is counted.
    assert counted() == [] and stock_of(database, account) == {"steel": 120, "titanium": 40}
    # Carrier Management opened on it after all.
    know_a_carrier(database, account)
    assert counted() == [3700000000]


def test_activity_never_turns_a_refused_key_back_on(database, member):
    account, fid, key, server = member
    database.execute("UPDATE v3_private.haul_frontier_link SET state = 'sign_in_needed', wanted_at = NULL "
                     "WHERE account_id = %s", (account,))

    async def activity():
        pool = await the_apis_own_pool(database)
        try:
            async with pool.acquire() as conn:
                await lock.mark_wanted(conn, account, fid, has_carrier=True)
        finally:
            await pool.close()
    asyncio.run(activity())
    row = row_of(database, account, fid)
    assert row["state"] == "sign_in_needed" and row["wanted_at"] is None


# -- the access keys held in memory ----------------------------------------------------


def test_the_held_keys_are_kept_for_what_frontier_said_but_never_more_than_four_hours():
    clock, held = Clock(), runner.AccessKeys()
    held._clock = clock
    account, other = uuid.uuid4(), uuid.uuid4()
    held.put(account, "F1", "at-one", 99_999)
    held.put(account, "F2", "at-two", 3600)
    held.put(other, "F1", "at-three", 3600)
    assert len(held) == 3 and held.get(account, "F1") == "at-one"
    clock.move(3600 - 10 * 60 - 1)
    assert held.get(account, "F2") == "at-two", "more than ten minutes left"
    clock.move(2)
    assert held.get(account, "F2") is None, "ten minutes or less left"
    assert held.get(account, "F1") == "at-one"
    clock.move(4 * 3600)
    assert held.get(account, "F1") is None and held.get(other, "F1") is None


def test_a_held_key_can_be_forgotten_for_one_commander_or_for_a_whole_account():
    held = runner.AccessKeys()
    mine, theirs = uuid.uuid4(), uuid.uuid4()
    for who, fid in ((mine, "F1"), (mine, "F2"), (theirs, "F1")):
        held.put(who, fid, "at-" + fid, 3600)
    held.forget(mine, "F1")
    assert held.get(mine, "F1") is None and held.get(mine, "F2") and held.get(theirs, "F1")
    held.forget_account(mine)
    assert held.get(mine, "F2") is None and held.get(theirs, "F1")
    held.forget(mine, "F2")


def test_a_held_key_is_not_in_the_text_of_the_object_that_holds_it():
    held = runner.AccessKeys()
    held.put(uuid.uuid4(), "F1", "at-very-secret", 3600)
    assert "very-secret" not in repr(held) and "very-secret" not in str(held)
    refreshed = runner.Refreshed("at-very-secret", 3600, "rk-very-secret")
    assert "very-secret" not in repr(refreshed) and "very-secret" not in str(refreshed)


# -- Frontier's answers (no database) --------------------------------------------------


def ask_frontier(handler, call):
    async def run():
        return await call(runner.Frontier(httpx.MockTransport(handler)))
    return asyncio.run(run())


@pytest.fixture
def client_settings(monkeypatch):
    monkeypatch.setattr(settings, "frontier_client_id", "test-client")
    monkeypatch.setattr(settings, "frontier_client_secret", "test-client-secret")


@pytest.mark.parametrize("seconds, held_for", [
    (14400, 14400), (3600, 3600), (999_999, 999_999), (0, 3600), (-5, 3600), (True, 3600),
    ("3600", 3600), (None, 3600), (1.5, 1)])
def test_how_long_an_access_key_lasts_is_what_frontier_says_when_it_says_a_good_number(client_settings, seconds, held_for):
    body = {"access_token": "at-x", "token_type": "Bearer", "expires_in": seconds}
    answer = ask_frontier(lambda request: httpx.Response(200, json=body), lambda frontier: frontier.refresh("rk-x"))
    assert answer.access_key == "at-x" and answer.seconds == held_for and answer.new_refresh_key is None


def test_an_empty_or_odd_new_refresh_key_is_taken_as_no_new_key(client_settings):
    for new_key in ("", "   ", None, 7, ["rk"]):
        body = {"access_token": "at-x", "refresh_token": new_key}
        answer = ask_frontier(lambda request: httpx.Response(200, json=body), lambda frontier: frontier.refresh("rk-x"))
        assert answer.new_refresh_key is None


def test_a_refresh_is_a_form_post_with_no_sign_in_header_and_follows_no_redirect(client_settings):
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(302, headers={"location": "https://elsewhere.invalid/token"})
    with pytest.raises(runner.FrontierDown) as down:
        ask_frontier(handler, lambda frontier: frontier.refresh("rk-secret"))
    assert len(seen) == 1 and seen[0].method == "POST" and seen[0].url.path.endswith("/token")
    assert seen[0].headers["content-type"] == "application/x-www-form-urlencoded"
    assert "authorization" not in seen[0].headers
    assert down.value.word == "unexpected" and down.value.status == 302
    assert "secret" not in str(down.value) and "secret" not in repr(down.value)


@pytest.mark.parametrize("missing", ["frontier_client_id", "frontier_client_secret"])
def test_with_no_client_settings_nothing_is_sent(client_settings, monkeypatch, missing):
    monkeypatch.setattr(settings, missing, "")
    seen = []
    with pytest.raises(runner.OurSide) as ours:
        ask_frontier(lambda request: seen.append(request), lambda frontier: frontier.refresh("rk-x"))
    assert seen == [] and ours.value.word == "no_client"


@pytest.mark.parametrize("status, body, kind", [
    (401, None, runner.KeyRefused), (401, {"error": "invalid_grant"}, runner.KeyRefused),
    (400, {"error": "invalid_grant"}, runner.KeyRefused), (403, {"error": "invalid_token"}, runner.KeyRefused),
    (400, {"error": "invalid_client"}, runner.OurSide), (401, {"error": "invalid_client"}, runner.OurSide),
    (400, {"error": "unauthorized_client"}, runner.OurSide), (400, {"error": "invalid_scope"}, runner.OurSide),
    (400, {"error": "invalid_request"}, runner.FrontierDown), (400, None, runner.FrontierDown),
    (403, {"error": "access_denied"}, runner.FrontierDown), (404, None, runner.FrontierDown),
    (418, None, runner.FrontierDown), (429, None, runner.FrontierDown), (500, None, runner.FrontierDown),
    (503, None, runner.FrontierDown), (302, None, runner.FrontierDown)])
def test_each_answer_of_the_sign_in_address_is_one_of_three_kinds(client_settings, status, body, kind):
    with pytest.raises(kind) as stop:
        ask_frontier(lambda request: httpx.Response(status, json=body) if body else httpx.Response(status),
                     lambda frontier: frontier.refresh("rk-x"))
    assert stop.value.status == status


@pytest.mark.parametrize("status, kind", [
    (400, runner.ListRefused), (401, runner.AccessExpired), (418, runner.FrontierDown), (429, runner.FrontierDown),
    (500, runner.FrontierDown), (502, runner.FrontierDown), (403, runner.FrontierDown),
    (404, runner.FrontierDown), (422, runner.FrontierDown), (302, runner.FrontierDown)])
def test_each_answer_of_the_carrier_address_is_one_of_three_kinds_and_a_401_is_never_a_refused_key(status, kind):
    with pytest.raises(kind):
        ask_frontier(lambda request: httpx.Response(status, text="secret"), lambda frontier: frontier.carrier("at-x"))


def test_the_carrier_address_gets_the_access_key_and_none_of_the_clients_settings(client_settings):
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json={"name": {"callsign": CALLSIGN}})
    answer = ask_frontier(handler, lambda frontier: frontier.carrier("at-x"))
    assert answer == {"name": {"callsign": CALLSIGN}}
    assert seen[0].method == "GET" and seen[0].url.path.endswith("/fleetcarrier")
    assert seen[0].headers["authorization"] == "Bearer at-x"
    assert "test-client" not in str(seen[0].url) and seen[0].headers["user-agent"] == settings.frontier_user_agent


def test_a_204_from_the_carrier_address_means_no_carrier():
    assert ask_frontier(lambda request: httpx.Response(204), lambda frontier: frontier.carrier("at-x")) is None


def test_the_carrier_list_is_given_a_minute_to_come_and_a_new_key_twelve_seconds(client_settings, monkeypatch):
    waits = []
    real = httpx.AsyncClient

    def spy(*args, **more):
        waits.append(more.get("timeout"))
        return real(*args, **more)
    monkeypatch.setattr(httpx, "AsyncClient", spy)

    def handler(request):
        if request.url.path.endswith("/token"):
            return httpx.Response(200, json={"access_token": "at-x"})
        return httpx.Response(200, json={"name": {"callsign": CALLSIGN}})

    async def both(frontier):
        await frontier.refresh("rk-x")
        return await frontier.carrier("at-x")
    ask_frontier(handler, both)
    assert waits == [12.0, 60.0]
    # A read whose first key had expired asks twice for each, and still fits in the pass.
    assert runner.PASS_SECONDS >= 2 * (runner.ASK_SECONDS + runner.LIST_SECONDS)


# -- the loop --------------------------------------------------------------------------


def test_the_loop_goes_on_after_a_pass_fails_says_only_the_kind_of_error_and_where_and_a_slow_pass_is_given_up(monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    monkeypatch.setattr(runner, "FIRST_PASS_SECONDS", 0)
    monkeypatch.setattr(runner, "LOOP_SECONDS", 0.01)
    monkeypatch.setattr(runner, "PASS_SECONDS", 0.05)
    passes = []

    class Reader:
        async def read_one(self):
            passes.append(1)
            if len(passes) == 1:
                raise ValueError("secret-detail-rk-abc")
            if len(passes) == 2:
                await asyncio.sleep(5)
            return None

    async def run():
        task = asyncio.create_task(runner.run_forever(None, Reader()))
        while len(passes) < 4:
            await asyncio.sleep(0.01)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    asyncio.run(run())
    assert "a pass failed (ValueError at haul/carrier_runner.py:" in caplog.text
    assert "a pass failed (TimeoutError at haul/carrier_runner.py:" in caplog.text
    assert "secret" not in caplog.text


# -- the plugin's carrier activity -----------------------------------------------------


def through_the_plugin_address(database, account, scenario):
    async def run():
        pool = await the_apis_own_pool(database)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(events_route.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with pool.acquire() as conn, conn.transaction():
                _, key = await keys.make_key(conn, account, "gaming PC")
            async with REAL_CLIENT(transport=httpx.ASGITransport(app=app), base_url="http://plugin.test") as client:
                return await scenario(client, key)
        finally:
            await pool.close()
    return asyncio.run(run())


def send(client, key, fid, kinds):
    events = [{"event": kind, "timestamp": NOW} for kind in kinds]
    return client.post(ADDRESS, json={"fid": fid, "plugin_version": "0.1.0", "events": events},
                       headers={"Authorization": "Bearer %s" % key})


def not_wanted(database, *accounts):
    for account in accounts:
        database.execute("UPDATE v3_private.haul_frontier_link SET wanted_at = NULL WHERE account_id = %s", (account,))


@pytest.mark.parametrize("kinds", [["CarrierStats"], ["CargoTransfer"], ["MarketBuy"], ["LoadGame"], ["CarrierBuy"],
                                   ["Commander", "MarketBuy"]])
def test_carrier_activity_from_the_plugin_marks_the_commanders_row_as_wanted_and_no_other(database, due, kinds):
    mine, my_fid, _ = due()
    theirs, their_fid, _ = due()
    not_wanted(database, mine, theirs)

    async def scenario(client, key):
        return await send(client, key, my_fid, kinds)
    answer = through_the_plugin_address(database, mine, scenario)
    assert answer.status_code == 200, answer.text
    assert row_of(database, mine, my_fid)["wanted_at"] is not None
    assert row_of(database, theirs, their_fid)["wanted_at"] is None


@pytest.mark.parametrize("kinds", [["Cargo"], ["Loadout"], ["Commander"], ["MarketSell"], ["CapiFleetCarrier"]])
def test_other_events_from_the_plugin_do_not_mark_a_read_as_wanted(database, due, kinds):
    mine, my_fid, _ = due()
    not_wanted(database, mine)

    async def scenario(client, key):
        return await send(client, key, my_fid, kinds)
    assert through_the_plugin_address(database, mine, scenario).status_code == 200
    assert row_of(database, mine, my_fid)["wanted_at"] is None


def test_plugin_activity_only_turns_a_no_carrier_commander_on_for_a_line_that_shows_a_carrier(database, due):
    mine, my_fid, _ = due()
    database.execute("UPDATE v3_private.haul_frontier_link SET state = 'no_carrier', wanted_at = NULL WHERE account_id = %s",
                     (mine,))

    async def scenario(client, key):
        await send(client, key, my_fid, ["CargoTransfer", "MarketBuy", "LoadGame"])
        middle = row_of(database, mine, my_fid)["state"]
        await send(client, key, my_fid, ["CarrierStats"])
        return middle

    assert through_the_plugin_address(database, mine, scenario) == "no_carrier"
    row = row_of(database, mine, my_fid)
    assert row["state"] == "ready" and row["wanted_at"] is not None


def test_a_trigger_that_fails_never_loses_the_batch_and_says_only_the_kind_of_error(database, due, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    mine, my_fid, _ = due()

    async def breaks(*args, **more):
        raise RuntimeError("secret-detail-in-the-error")
    monkeypatch.setattr(lock, "mark_wanted", breaks)

    async def scenario(client, key):
        return await send(client, key, my_fid, ["LoadGame"])
    answer = through_the_plugin_address(database, mine, scenario)
    assert answer.status_code == 200 and answer.json()["received"] == 1
    assert "could not mark a read as wanted (RuntimeError at " in caplog.text and "secret" not in caplog.text


def test_the_plugin_address_works_with_no_link_table_at_all(database, due, monkeypatch):
    mine, my_fid, _ = due()

    async def not_there(conn):
        return False
    monkeypatch.setattr(lock, "ready", not_there)

    async def scenario(client, key):
        return await send(client, key, my_fid, ["CarrierStats"])
    assert through_the_plugin_address(database, mine, scenario).status_code == 200


# -- removing a link drops the access key held in memory -------------------------------


def test_removing_a_link_drops_the_access_key_held_for_it(database, frontier, due):
    account, fid, _ = due()
    runner.held.put(account, fid, "at-held", 3600)
    runner.held.put(account, "F77", "at-another-commander", 3600)

    async def scenario(client, pool):
        return await client.delete(f"{STATUS}/{fid}", headers=signed_in(account))
    assert through_the_routes(database, scenario).status_code == 204
    assert runner.held.get(account, fid) is None
    assert runner.held.get(account, "F77") == "at-another-commander", "only that commander's"
    runner.held.forget_account(account)


def test_a_remove_that_finds_no_link_leaves_the_held_key_alone(database, frontier, due):
    account, fid, _ = due()
    runner.held.put(account, "F77", "at-held", 3600)

    async def scenario(client, pool):
        return await client.delete(f"{STATUS}/F77", headers=signed_in(account))
    assert through_the_routes(database, scenario).status_code == 404
    assert runner.held.get(account, "F77") == "at-held"
    runner.held.forget_account(account)


def test_unlinking_a_sign_in_drops_the_access_keys_held_for_the_account(database, frontier, due):
    account, fid, _ = due()
    runner.held.put(account, fid, "at-held", 3600)
    other = uuid.uuid4()
    runner.held.put(other, "F1", "at-someone-elses", 3600)
    identity_id = kept(database, account)[0][1]

    async def scenario(client, pool):
        database.execute(
            "INSERT INTO v3_identity.external_identity (external_identity_id, account_id, provider, issuer, subject, verified_at) "
            "VALUES (%s, %s, 'frontier', %s, %s, now())",
            (uuid.uuid4(), account, auth_route.FRONTIER_ISSUER, "spare-" + uuid.uuid4().hex[:10]))
        return await client.delete(f"/api/v1/auth/identities/{identity_id}", headers=signed_in(account))
    assert through_the_routes(database, scenario).status_code == 200
    assert runner.held.get(account, fid) is None
    assert runner.held.get(other, "F1") == "at-someone-elses"
    runner.held.forget_account(other)


# -- no key anywhere, whatever goes wrong ----------------------------------------------


def test_no_key_is_in_any_log_or_error_on_any_path(database, member, caplog):
    """A last sweep over the paths above in one go: good, refused, down, and
    unreadable reads, with every key in the pretend Frontier named."""
    caplog.set_level(logging.DEBUG)
    account, fid, key, server = member
    paths = [server.good_token, TOKEN_TROUBLE["500"], lambda request, form: httpx.Response(401),
             lambda request, form: httpx.Response(200, text="rk-%s at-%s" % (key, server.access))]
    for token in paths:
        server.token = token
        database.execute(
            "UPDATE v3_private.haul_frontier_link SET state = 'ready', wanted_at = now(), next_try_at = now() "
            "WHERE account_id = %s", (account,))
        one_pass(database, server)
    no_secret_is_in(caplog.text, server, key, "test-client-secret")
    assert json.dumps(server.calls, default=str).count(key) >= 1, "the keys really were sent to Frontier"
