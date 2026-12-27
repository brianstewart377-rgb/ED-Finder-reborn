"""Who gets in: invite links, the owner's page, and where a sign-in that goes
wrong lands (routers/auth.py, routers/members.py, edfinder_api/invites.py,
members.py and sign_in_page.py, and migration 049).

What must hold:

* somebody with no account gets one only with an invite, which works once, for
  14 days, and until it is taken back; of two at the same moment one gets in;
* the owner always gets in, also into an empty database and before migration
  049; everybody who has an account signs in as before, with or without it;
* the secret of a link is nowhere but in the link: not in the database, a log,
  an address or the security record;
* every address of the owner's page is the owner's alone, from the site's own
  pages, and letting somebody in or stopping them needs a recent sign-in;
* a stopped member is out at once and stays out, and nothing of theirs is
  deleted;
* two accounts are never put together: only one with nothing on it can be
  closed and its commander brought over, and only when the member asked;
* whatever goes wrong, the browser ends on a page of the site, and nothing
  that came from outside is put in its address.

The database tests go through the running API's own app and its real session
cookies, against PostgreSQL 18 with every migration applied; Frontier's servers
are stood in for. They need RATINGS_V4_VALIDATION_DATABASE_URL. CI sets
EDF_DB_TESTS_REQUIRED=1 so they cannot be skipped there.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
import uuid
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://invites-test.invalid")

from edfinder_api import auth, invites, just_replaced, sign_in_page, state  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.haul import keys  # noqa: E402
from edfinder_api.main import app  # noqa: E402
from edfinder_api.routers import auth as auth_route, members as members_route  # noqa: E402
from tests.test_carrier_link import REAL_CLIENT, frontier  # noqa: E402,F401
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "sql/v3/migrations/049_v3_invite.sql"
WORDS = ROOT / "apps/web/src/lib/auth/sign-in-words.ts"
THE_SITE = settings.cors_origins.split(",")[0].strip().rstrip("/")
AUTH = "/api/v1/auth"
MEMBERS = "/api/v1/members"
OWNER, ONE, TWO, THREE = "40000001", "40000011", "40000012", "40000013"
NAMES = {OWNER: "Test Commander Zero", ONE: "Test Commander One", TWO: "Test Commander Two",
         THREE: "Test Commander Three"}


def where(response: httpx.Response) -> tuple[str, dict]:
    """The page a browser was sent to, and what its address says."""
    assert response.status_code == 302, response.text
    parts = urlsplit(response.headers["location"])
    assert not parts.scheme and not parts.netloc, "only ever a page of this site"
    return parts.path, {name: value[0] for name, value in parse_qs(parts.query).items()}


def why(response: httpx.Response) -> str:
    page, said = where(response)
    assert page == "/sign-in"
    return said["why"]


# -- the migration --------------------------------------------------------------------


def test_the_migration_only_changes_the_shape_of_two_tables():
    text = MIGRATION.read_text(encoding="utf-8")
    assert text.lstrip().startswith("--") and "\nBEGIN;\n" in text and text.rstrip().endswith("COMMIT;")
    assert "SET LOCAL lock_timeout = '5s';" in text and b"\r\n" not in MIGRATION.read_bytes()
    code = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    statements = [" ".join(part.split()) for part in code.split(";") if part.strip()]
    assert [" ".join(statement.split()[:2]) for statement in statements] == [
        "BEGIN", "SET LOCAL", "CREATE TABLE", "COMMENT ON", "ALTER TABLE", "COMMIT"]
    # The DELETE and SET NULL in it are what happens to a row when an account goes.
    assert re.findall(r"\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|COPY|SELECT)\b", code) == ["DELETE"] * 3
    assert "bring_account boolean NOT NULL DEFAULT false" in code
    assert f"char_length(note) BETWEEN 1 AND {invites.NOTE_MAX}" in code


# -- without a database ---------------------------------------------------------------


class NoDatabase:
    """A database that cannot be reached."""

    def acquire(self):
        raise OSError("connection to edfinder-postgres:5432 refused")


@pytest.fixture
def no_database(monkeypatch):
    limiter.reset()
    monkeypatch.setattr(settings, "frontier_client_id", "test-client")
    monkeypatch.setattr(settings, "frontier_client_secret", "test-client-secret")
    monkeypatch.setitem(app.dependency_overrides, get_pool, lambda: NoDatabase())


def ask(address: str, method: str = "GET", **more) -> httpx.Response:
    async def run():
        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with REAL_CLIENT(transport=transport, base_url="https://ed-finder.app") as client:
            return await client.request(method, address, **more)
    return asyncio.run(run())


@pytest.mark.parametrize("address", [AUTH + "/frontier/callback", "/api/auth/frontier/callback"])
@pytest.mark.parametrize("query", [
    "", "?code=x", "?state=x", "?code=x&state=y", "?error=access_denied&error_description=raw+words",
    "?code=x&state=%E2%98%83",
])
def test_a_sign_in_that_did_not_begin_in_this_browser_lands_on_the_page(no_database, address, query):
    answer = ask(address + query)
    assert where(answer) == ("/sign-in", {"why": "took-too-long"})
    # Nobody is signed in by it, and a sign-in under way in this browser goes on.
    assert "set-cookie" not in answer.headers and answer.headers["cache-control"] == "no-store"


def test_a_fault_of_our_own_lands_on_the_page_too_and_says_nothing_of_it(no_database):
    answer = ask(AUTH + "/frontier/login", params={"return_to": "/build/haul?system=5"})
    assert where(answer) == ("/sign-in", {"why": "went-wrong", "to": "/build/haul?system=5"})
    assert "postgres" not in answer.headers["location"] and "postgres" not in answer.text


def test_a_site_that_cannot_take_sign_ins_says_so_on_the_page(no_database, monkeypatch):
    monkeypatch.setattr(settings, "frontier_client_secret", None)
    assert why(ask(AUTH + "/frontier/login")) == "not-ready"
    assert why(ask(AUTH + "/frontier/callback")) == "not-ready"


def test_too_many_tries_land_on_the_page(no_database):
    said = [why(ask(AUTH + "/frontier/callback?code=x&state=y")) for _ in range(21)]
    assert said == ["took-too-long"] * 20 + ["busy"]


@pytest.mark.parametrize("elsewhere", [
    "https://evil.invalid/", "//evil.invalid", "/\\evil.invalid", "javascript:alert(1)", "/\r\nSet-Cookie: a=b",
    "evil.invalid", "https:evil.invalid", "/.//evil.invalid", "/..//evil.invalid", "/%2e//evil.invalid",
])
def test_the_page_is_never_given_the_address_of_another_site(no_database, elsewhere):
    answer = ask(AUTH + "/frontier/login", params={"return_to": elsewhere})
    assert where(answer) == ("/sign-in", {"why": "went-wrong"})
    assert "evil" not in str(answer.headers)


def test_every_other_address_still_answers_as_an_api_does(no_database):
    answer = ask(AUTH + "/nothing-here")
    assert answer.status_code == 404 and answer.json()["status"] == 404


def owners_requests(member: uuid.UUID, invite_id: str) -> list[tuple[str, str, dict]]:
    return [("GET", MEMBERS, {}), ("POST", MEMBERS + "/invites", {"json": {"note": "me"}}),
            ("DELETE", f"{MEMBERS}/invites/{invite_id}", {}), ("POST", f"{MEMBERS}/{member}/stop", {}),
            ("POST", f"{MEMBERS}/{member}/let-back-in", {})]


def test_every_address_of_the_owners_page_is_in_the_list_that_is_tried():
    there = {(method, route.path) for route in members_route.router.routes for method in route.methods}
    member, invite = uuid.uuid4(), str(uuid.uuid4())
    tried = {(method, address.replace(str(member), "{account_id}").replace(invite, "{invite_id}"))
             for method, address, _ in owners_requests(member, invite)}
    assert tried == there


@pytest.mark.parametrize("who, origin, old, answers", [
    (None, THE_SITE, False, [401] * 5),
    ("member", THE_SITE, False, [403] * 5),
    ("owner", "https://evil.invalid", False, [500, 403, 403, 403, 403]),
    ("owner", None, False, [500, 403, 403, 403, 403]),
    ("owner", "null", False, [500, 403, 403, 403, 403]),
    ("owner", THE_SITE, True, [500, 403, 500, 403, 403]),
    ("owner", THE_SITE, False, [500] * 5),
])
def test_only_the_owner_gets_as_far_as_the_database(no_database, monkeypatch, who, origin, old, answers):
    """500 here is the database that is not there: whoever sees it was let through."""
    async def is_asking(request):
        signed_in = datetime.now(timezone.utc) - timedelta(hours=1 if old else 0)
        return who and AuthenticatedUser(account_id=uuid.uuid4(), commander_name=None, is_owner=who == "owner",
                                         recent_auth_at=signed_in, session_id=uuid.uuid4())
    monkeypatch.setattr(members_route, "get_request_user", is_asking)
    monkeypatch.setattr(settings, "admin_token", "a-token-for-the-command-line")
    headers = {"X-Admin-Token": "a-token-for-the-command-line", **({"Origin": origin} if origin else {})}
    got = []
    for method, address, more in owners_requests(uuid.uuid4(), str(uuid.uuid4())):
        limiter.reset()
        got.append(ask(address, method, headers=headers, **more).status_code)
    assert got == answers


@pytest.mark.parametrize("origin", ["https://evil.invalid", "null", None])
def test_another_site_cannot_send_a_browser_into_an_invited_sign_in(no_database, origin):
    answer = ask(AUTH + "/frontier/invite", "POST", json={"secret": "x" * 43},
                 headers={"Origin": origin} if origin else {})
    assert answer.status_code == 403 and "set-cookie" not in answer.headers


def test_the_page_has_words_for_everything_that_can_have_happened():
    known = set(re.findall(r"^  '([a-z-]+)': \{$", WORDS.read_text("utf-8"), re.MULTILINE)) | set(
        re.findall(r"^  ([a-z]+): \{$", WORDS.read_text("utf-8"), re.MULTILINE))
    assert known == sign_in_page.WHY


def test_who_an_invite_is_for_is_plain_text_of_a_sensible_length():
    assert invites.clean_note("  my   friend  ") == "my friend"
    assert invites.clean_note(None) is invites.clean_note("  ") is None
    for odd in ("x" * 81, "a\x00b", "a\u202eb"):
        with pytest.raises(invites.InviteRefused):
            invites.clean_note(odd)


def test_the_link_is_on_the_host_frontier_sends_players_back_to_and_hides_its_secret(monkeypatch):
    monkeypatch.setattr(settings, "frontier_redirect_uri", "https://ed-finder.app/api/auth/frontier/callback")
    link = urlsplit(members_route._link("s3cret"))
    assert (link.scheme, link.netloc, link.path, link.query, link.fragment) == (
        "https", "ed-finder.app", "/invite", "", "s3cret")


# -- with one -------------------------------------------------------------------------

pg = pytest.mark.db


@pytest.fixture(scope="module")
def invites_database():
    from tests import test_v3_derived_product_publication as publication
    from tests.helpers import finder_seed
    from tests.ratings_v4_pg_fixture import canonical_database

    with canonical_database() as database:
        connection = database[0]
        for name in finder_seed.migration_names():
            connection.execute((publication.MIGRATIONS / name).read_text(encoding="utf-8"))
        yield connection


@pytest.fixture
def database(invites_database, frontier, monkeypatch):  # noqa: F811
    """An empty site: nobody has an account."""
    # Again, over what is there: the owner may press it twice.
    invites_database.execute(MIGRATION.read_text(encoding="utf-8"))
    invites_database.execute("TRUNCATE v3_identity.account, v3_identity.commander CASCADE")
    monkeypatch.setattr(invites, "_READY", False)
    monkeypatch.setattr(settings, "frontier_owner_customer_ids", OWNER)
    limiter.reset()
    return invites_database


class Browser:
    """One browser on the site, with its own cookies."""

    def __init__(self, client, frontier):  # noqa: F811
        self.client, self.frontier = client, frontier
        self.cookies: dict[str, str] = {}

    async def ask(self, method: str, address: str, origin: str | None = THE_SITE, headers=None, **more):
        limiter.reset()
        self.client.cookies.clear()     # those of the browsers are kept here, each its own
        sent = {"Cookie": "; ".join(f"{name}={value}" for name, value in self.cookies.items()),
                **({"Origin": origin} if origin else {}), **(headers or {})}
        answer = await self.client.request(method, address, headers=sent, **more)
        for line in answer.headers.get_list("set-cookie"):
            name, value = line.split(";", 1)[0].split("=", 1)
            self.cookies[name] = value.strip('"')
            if "max-age=0" in line.lower():
                del self.cookies[name]
        return answer

    def at_frontier(self, number: str) -> None:
        self.frontier.customer_id, self.frontier.name = number, NAMES.get(number)

    async def come_back(self, authorize: str, number: str, **more):
        """Say yes at Frontier, as the player with this number."""
        self.at_frontier(number)
        wanted = parse_qs(urlsplit(authorize).query)["state"][0]
        return await self.ask("GET", AUTH + "/frontier/callback", params={"code": "c", "state": wanted, **more})

    async def begin(self, return_to: str = "/find") -> str:
        started = await self.ask("GET", AUTH + "/frontier/login", params={"return_to": return_to})
        assert started.status_code == 302 and started.headers["location"].startswith(auth_route.FRONTIER_ISSUER)
        return started.headers["location"]

    async def sign_in(self, number: str, return_to: str = "/find"):
        return await self.come_back(await self.begin(return_to), number)

    async def open_invite(self, secret: str):
        return await self.ask("POST", AUTH + "/frontier/invite", json={"secret": secret})

    async def join(self, secret: str, number: str):
        started = await self.open_invite(secret)
        assert started.status_code == 200, started.text
        return await self.come_back(started.json()["authorization_url"], number)

    async def link(self, number: str, **more):
        started = await self.ask("POST", AUTH + "/frontier/link", params={"return_to": "/account", **more})
        assert started.status_code == 200, started.text
        return await self.come_back(started.json()["authorization_url"], number)

    async def who(self) -> dict | None:
        return (await self.ask("GET", AUTH + "/session")).json()["user"]

    async def invite(self, note: str | None = None) -> tuple[str, str]:
        """The secret of a new link, and the invite's id."""
        made = await self.ask("POST", MEMBERS + "/invites", json={"note": note})
        assert made.status_code == 201, made.text
        return made.json()["link"].split("#", 1)[1], made.json()["invite"]["invite_id"]

    async def list(self) -> dict:
        answer = await self.ask("GET", MEMBERS)
        assert answer.status_code == 200, answer.text
        return answer.json()


def through(connection, frontier, scenario, *, pool_size: int = 2):  # noqa: F811
    """``scenario(open)``: ``open()`` gives a new browser."""
    async def run():
        pool = await the_apis_own_pool(connection)
        before = state.get_pool_singleton()
        state.set_pool(pool)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with REAL_CLIENT(transport=httpx.ASGITransport(app=app),
                                   base_url="https://ed-finder.app") as client:
                return await scenario(lambda: Browser(client, frontier))
        finally:
            del app.dependency_overrides[get_pool]
            state.set_pool(before)
            await pool.close()
    return asyncio.run(run())


async def the_owner(open_browser) -> Browser:
    owner = open_browser()
    assert where(await owner.sign_in(OWNER)) == ("/find", {})
    return owner


async def a_member(owner: Browser, open_browser, number: str = ONE) -> Browser:
    secret, _ = await owner.invite()
    browser = open_browser()
    assert where(await browser.join(secret, number)) == ("/", {})
    return browser


def count(connection, table: str) -> int:
    return connection.execute(f"SELECT count(*) FROM {table}").fetchone()[0]


def account_of(connection, number: str) -> uuid.UUID:
    return connection.execute(
        "SELECT account_id FROM v3_identity.external_identity WHERE subject = %s", (number,)).fetchone()[0]


def audited(connection, account: uuid.UUID) -> list[str]:
    return [code for (code,) in connection.execute(
        "SELECT event_code FROM v3_identity.security_audit_event WHERE account_id = %s "
        "ORDER BY security_audit_event_id", (account,)).fetchall()]


@pg
def test_a_stranger_is_turned_away_and_leaves_nothing_behind(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        stranger = open_browser()
        return await stranger.sign_in(ONE), stranger

    answer, stranger = through(database, frontier, scenario)
    assert where(answer) == ("/sign-in", {"why": "no-invite", "to": "/find"})
    assert stranger.cookies == {}, "neither a session nor the sign-in's own cookie"
    for table in ("account", "external_identity", "commander", "session", "security_audit_event", "oauth_login_state"):
        assert count(database, "v3_identity." + table) == 0, table


@pg
def test_the_owner_gets_into_an_empty_site_and_can_invite(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        return await owner.who(), await owner.list()

    user, listed = through(database, frontier, scenario)
    assert user["is_owner"] is True
    assert listed["invites_ready"] is listed["recently_signed_in"] is True and listed["invites"] == []
    (me,) = listed["members"]
    assert me["is_owner"] is True and me["commander_names"] == [NAMES[OWNER]]


@pg
def test_an_invited_player_gets_in_and_the_link_is_spent(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        secret, invite_id = await owner.invite("a friend of a friend")
        waiting = (await owner.list())["invites"]
        invited = open_browser()
        joined = await invited.join(secret, ONE)
        user = await invited.who()
        again = await open_browser().open_invite(secret)
        # The member comes back later, with no link.
        returned = await open_browser().sign_in(ONE)
        return waiting, invite_id, joined, user, again, returned, await owner.list()

    waiting, invite_id, joined, user, again, returned, listed = through(database, frontier, scenario)
    (one,) = waiting
    assert one["invite_id"] == invite_id and one["note"] == "a friend of a friend" and set(one) == {
        "invite_id", "note", "made_at", "expires_at"}
    assert where(joined) == ("/", {})
    assert user["is_owner"] is False and user["commander_names"] == [NAMES[ONE]]
    assert again.status_code == 410 and "Ask for a new one" in again.json()["detail"]
    assert where(returned) == ("/find", {})
    assert listed["invites"] == []
    newest = listed["members"][1]
    assert newest["commander_names"] == [NAMES[ONE]] and newest["invited_as"] == "a friend of a friend"
    # The owner's own account was made without one, as those from before the invites were.
    assert newest["invited"] is True and listed["members"][0]["invited"] is False
    # The owner is told who is who, and nothing else about anybody.
    assert set(newest) == {
        "account_id", "commander_names", "joined", "last_here", "stopped", "is_owner", "invited_as", "invited"}
    assert re.fullmatch(r"\d{4}-\d\d-\d\d", newest["last_here"]), "the day, not the time"
    account = account_of(database, ONE)
    assert audited(database, account) == ["invite.used", "frontier.login", "frontier.login"]
    assert "invite.made" in audited(database, account_of(database, OWNER))
    assert database.execute("SELECT used_by_account_id FROM v3_identity.invite").fetchone() == (account,)


@pg
def test_of_two_people_with_one_link_one_gets_in(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        secret, _ = await owner.invite()
        first, second = open_browser(), open_browser()
        # Both began before either had finished.
        ways = [(await who.open_invite(secret)).json()["authorization_url"] for who in (first, second)]
        return await first.come_back(ways[0], ONE), await second.come_back(ways[1], TWO), await second.who()

    first, second, user = through(database, frontier, scenario)
    assert where(first) == ("/", {})
    assert where(second) == ("/sign-in", {"why": "invite-gone"})
    assert user is None
    assert count(database, "v3_identity.account") == 2, "the owner and one new member"


@pg
def test_an_invite_is_spent_once_also_at_the_same_moment(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        _, invite_id = await owner.invite()
        pool = state.get_pool_singleton()

        async def come_in(number: str):
            identity = auth_route.FrontierIdentity(
                issuer=auth_route.FRONTIER_ISSUER, subject=number, commander_name=NAMES[number],
                journal_fid=f"F{number}")
            try:
                await auth_route._upsert_account_and_session(pool, identity, invite_id=uuid.UUID(invite_id))
                return "in"
            except sign_in_page.SignInProblem as problem:
                return problem.why
        return await asyncio.gather(come_in(ONE), come_in(TWO))

    assert sorted(through(database, frontier, scenario)) == ["in", "invite-gone"]
    assert count(database, "v3_identity.account") == 2


@pg
def test_a_link_that_ran_out_or_was_taken_back_lets_nobody_in(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        (old, old_id), (cancelled, cancelled_id) = await owner.invite("too late"), await owner.invite("changed my mind")
        on_the_way = open_browser()
        way = (await on_the_way.open_invite(cancelled)).json()["authorization_url"]
        took_back = await owner.ask("DELETE", f"{MEMBERS}/invites/{cancelled_id}")
        twice = await owner.ask("DELETE", f"{MEMBERS}/invites/{cancelled_id}")
        database.execute(
            "UPDATE v3_identity.invite SET made_at = now() - interval '15 days', expires_at = now() - interval '1 day' "
            "WHERE invite_id = %s", (old_id,))
        return (await open_browser().open_invite(old), await open_browser().open_invite(cancelled),
                await on_the_way.come_back(way, ONE), took_back, twice, await owner.list())

    old, cancelled, on_the_way, took_back, twice, listed = through(database, frontier, scenario)
    assert old.status_code == cancelled.status_code == 410
    assert why(on_the_way) == "invite-gone"
    assert took_back.status_code == 204 and twice.status_code == 404
    assert listed["invites"] == [] and len(listed["members"]) == 1


@pg
@pytest.mark.parametrize("guess", ["x", "0" * 43, "%", "' OR true --", "\u2603", "x" * 200])
def test_a_guess_is_not_a_link(database, frontier, guess):  # noqa: F811
    async def scenario(open_browser):
        await (await the_owner(open_browser)).invite()
        return await open_browser().open_invite(guess), await open_browser().ask(
            "POST", AUTH + "/frontier/invite", json={"secret": "x" * 201})

    guessed, too_long = through(database, frontier, scenario)
    assert guessed.status_code == 410 and "set-cookie" not in guessed.headers and too_long.status_code == 422


@pg
def test_guessing_is_slowed_down(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        browser = open_browser()
        limiter.reset()
        return [(await browser.client.post(AUTH + "/frontier/invite", json={"secret": "x"},
                                           headers={"Origin": THE_SITE})).status_code for _ in range(11)]

    assert through(database, frontier, scenario) == [410] * 10 + [429]


@pg
def test_the_secret_is_nowhere_but_in_the_link(database, frontier, caplog):  # noqa: F811
    caplog.set_level(logging.DEBUG)

    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        secret, _ = await owner.invite("somebody")
        invited = open_browser()
        started = await invited.open_invite(secret)
        joined = await invited.come_back(started.json()["authorization_url"], ONE)
        return secret, started, joined, await owner.list()

    secret, started, joined, listed = through(database, frontier, scenario)
    assert len(secret) == 43, "32 random bytes"
    seen = "\n".join([started.text, str(started.headers), str(joined.headers), json.dumps(listed), caplog.text])
    assert secret not in seen
    for table in ("invite", "oauth_login_state", "security_audit_event"):
        rows = database.execute(f"SELECT to_jsonb(one)::text FROM v3_identity.{table} one").fetchall()
        assert secret not in str(rows), table
    kept = database.execute("SELECT secret_sha256 FROM v3_identity.invite").fetchone()[0]
    assert bytes(kept) == hashlib.sha256(secret.encode()).digest()


@pg
def test_a_member_who_opens_a_link_is_signed_in_and_does_not_spend_it(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        await a_member(owner, open_browser, ONE)
        secret, _ = await owner.invite()
        there_already = await open_browser().join(secret, ONE)
        # And saying no at Frontier leaves it good too.
        unsure = open_browser()
        way = (await unsure.open_invite(secret)).json()["authorization_url"]
        said_no = await unsure.come_back(way, TWO, code="", error="access_denied")
        return there_already, said_no, await open_browser().join(secret, TWO)

    there_already, said_no, new = through(database, frontier, scenario)
    assert where(there_already) == ("/", {})
    assert why(said_no) == "said-no"
    assert where(new) == ("/", {})
    assert count(database, "v3_identity.account") == 3


@pg
def test_linking_a_second_commander_needs_no_invite(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        member = await a_member(await the_owner(open_browser), open_browser, ONE)
        linked = await member.link(TWO)
        # From now on either signs in to the one account, with no invite.
        with_two = open_browser()
        await with_two.sign_in(TWO)
        return linked, await member.who(), await with_two.who()

    linked, one, two = through(database, frontier, scenario)
    assert where(linked) == ("/account", {})
    assert one["account_id"] == two["account_id"]
    assert two["commander_names"] == [NAMES[ONE], NAMES[TWO]]


@pg
def test_before_the_migration_nobody_new_gets_in_and_every_member_does(database, frontier, monkeypatch):  # noqa: F811
    hide = ("ALTER TABLE v3_identity.invite RENAME TO invite_hidden",
            "ALTER TABLE v3_identity.oauth_login_state RENAME COLUMN invite_id TO invite_id_hidden",
            "ALTER TABLE v3_identity.oauth_login_state RENAME COLUMN bring_account TO bring_account_hidden")
    show = ("ALTER TABLE v3_identity.invite_hidden RENAME TO invite",
            "ALTER TABLE v3_identity.oauth_login_state RENAME COLUMN invite_id_hidden TO invite_id",
            "ALTER TABLE v3_identity.oauth_login_state RENAME COLUMN bring_account_hidden TO bring_account")

    async def scenario(open_browser):
        member = await a_member(await the_owner(open_browser), open_browser, ONE)
        for statement in hide:
            database.execute(statement)
        monkeypatch.setattr(invites, "_READY", False)
        try:
            owner = await the_owner(open_browser)
            return {
                "still signed in": (await member.who())["commander_names"],
                "signs in again": where(await open_browser().sign_in(ONE)),
                "links": where(await member.link(TWO)),
                "a stranger": why(await open_browser().sign_in(THREE)),
                "a link": (await open_browser().open_invite("x" * 43)).status_code,
                "making one": await owner.ask("POST", MEMBERS + "/invites", json={}),
                "taking one back": (await owner.ask("DELETE", f"{MEMBERS}/invites/{uuid.uuid4()}")).status_code,
                "bringing over": (await member.ask(
                    "POST", AUTH + "/frontier/link", params={"bring_account": True})).status_code,
                "the page": await owner.list(),
            }
        finally:
            for statement in show:
                database.execute(statement)

    said = through(database, frontier, scenario)
    assert said["still signed in"] == [NAMES[ONE]]
    assert said["signs in again"] == ("/find", {}) and said["links"] == ("/account", {})
    assert said["a stranger"] == "no-invite"
    assert said["a link"] == said["taking one back"] == said["bringing over"] == 503
    assert said["making one"].status_code == 503 and "049" in said["making one"].json()["detail"]
    assert said["the page"]["invites_ready"] is False and len(said["the page"]["members"]) == 2
    assert {one["invited"] for one in said["the page"]["members"]} == {None}, "not known yet"


@pg
def test_the_owner_gets_into_an_empty_site_before_the_migration_too(database, frontier, monkeypatch):  # noqa: F811
    database.execute("ALTER TABLE v3_identity.invite RENAME TO invite_hidden")
    try:
        async def scenario(open_browser):
            return (await (await the_owner(open_browser)).who())["is_owner"]
        assert through(database, frontier, scenario) is True
    finally:
        database.execute("ALTER TABLE v3_identity.invite_hidden RENAME TO invite")


# -- the owner's addresses ------------------------------------------------------------


@pg
def test_nobody_but_the_owner_gets_an_answer_and_nothing_changes(database, frontier, monkeypatch):  # noqa: F811
    monkeypatch.setattr(settings, "admin_token", "a-token-for-the-command-line")

    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        member = await a_member(owner, open_browser, ONE)
        _, invite_id = await owner.invite()
        requests = owners_requests(account_of(database, ONE), invite_id)
        before = database.execute("SELECT to_jsonb(one)::text FROM v3_identity.invite one ORDER BY 1").fetchall()
        said = {
            "visitor": [(await open_browser().ask(method, address, **more)).status_code
                        for method, address, more in requests],
            "admin token": [(await open_browser().ask(
                method, address, headers={"X-Admin-Token": "a-token-for-the-command-line"}, **more)).status_code
                for method, address, more in requests],
            "member": [(await member.ask(method, address, **more)).status_code
                       for method, address, more in requests],
            # The owner's own browser, sent there by another site or by none that says so.
            "another site": [(await owner.ask(method, address, origin="https://evil.invalid", **more)).status_code
                             for method, address, more in requests[1:]],
            "no origin": [(await owner.ask(method, address, origin=None, **more)).status_code
                          for method, address, more in requests[1:]],
        }
        after = database.execute("SELECT to_jsonb(one)::text FROM v3_identity.invite one ORDER BY 1").fetchall()
        return said, before == after, await member.who()

    said, untouched, member = through(database, frontier, scenario)
    assert said == {"visitor": [401] * 5, "admin token": [401] * 5, "member": [403] * 5,
                    "another site": [403] * 4, "no origin": [403] * 4}
    assert untouched and member is not None


@pg
def test_letting_somebody_in_and_putting_them_out_needs_a_recent_sign_in(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        await a_member(owner, open_browser, ONE)
        _, invite_id = await owner.invite()
        # The owner signed in an hour ago.
        database.execute(
            "UPDATE v3_identity.session SET created_at = created_at - interval '1 hour', "
            "last_authenticated_at = last_authenticated_at - interval '1 hour', "
            "recent_auth_expires_at = recent_auth_expires_at - interval '1 hour' WHERE account_id = %s",
            (account_of(database, OWNER),))
        return [(await owner.ask(method, address, **more))
                for method, address, more in owners_requests(account_of(database, ONE), invite_id)]

    answers = through(database, frontier, scenario)
    assert [answer.status_code for answer in answers] == [200, 403, 204, 403, 403]
    assert answers[0].json()["recently_signed_in"] is False, "the page asks for a sign-in before it is refused"
    assert answers[1].json()["detail"] == answers[4].json()["detail"] == members_route.SIGN_IN_AGAIN
    assert answers[3].json()["detail"] == members_route.SIGN_IN_TO_STOP


# -- stopping -------------------------------------------------------------------------


@pg
def test_a_stopped_member_is_out_at_once_and_can_be_let_back_in(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        member = await a_member(owner, open_browser, ONE)
        account = account_of(database, ONE)
        pool = state.get_pool_singleton()
        async with pool.acquire() as conn, conn.transaction():
            _, plugin_key = await keys.make_key(conn, account, "gaming PC")

        async def plugin_is_known() -> bool:
            async with pool.acquire() as conn:
                return await keys.account_for_key(conn, plugin_key) == account

        said: dict = {"before": (await member.who() is not None, await plugin_is_known())}
        old_cookies = dict(member.cookies)
        halfway = await member.begin()
        stopped = await owner.ask("POST", f"{MEMBERS}/{account}/stop")
        assert stopped.status_code == 204, stopped.text
        said["after"] = (await member.who() is not None, await plugin_is_known())
        said["on the way in"] = why(await member.come_back(halfway, ONE))
        said["signing in"] = why(await open_browser().sign_in(ONE))
        secret, _ = await owner.invite()
        said["with an invite"] = why(await open_browser().join(secret, ONE))
        said["listed"] = [one["stopped"] for one in (await owner.list())["members"]]
        said["keys kept"] = count(database, "v3_identity.plugin_key")
        said["again"] = (await owner.ask("POST", f"{MEMBERS}/{account}/stop")).status_code
        assert (await owner.ask("POST", f"{MEMBERS}/{account}/let-back-in")).status_code == 204
        member.cookies = old_cookies
        said["the old session"] = await member.who()
        said["let back in"] = where(await open_browser().sign_in(ONE))
        said["plugin"] = await plugin_is_known()
        return said

    said = through(database, frontier, scenario)
    assert said["before"] == (True, True) and said["after"] == (False, False)
    assert said["on the way in"] == said["signing in"] == said["with an invite"] == "stopped"
    assert said["listed"] == [False, True] and said["keys kept"] == 1 and said["again"] == 204
    assert said["the old session"] is None, "a session that was ended stays ended"
    assert said["let back in"] == ("/find", {}) and said["plugin"] is True
    codes = audited(database, account_of(database, ONE))
    assert codes.count("account.access_stopped") == codes.count("account.access_given_back") == 1


@pg
def test_the_owner_cannot_be_stopped_nor_somebody_who_is_not_there(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        me = account_of(database, OWNER)
        return ([(await owner.ask("POST", f"{MEMBERS}/{who}/{what}")).status_code
                 for who in (me, uuid.uuid4()) for what in ("stop", "let-back-in")], await owner.who())

    said, owner = through(database, frontier, scenario)
    assert said == [409, 409, 404, 404] and owner["is_owner"] is True


# -- how a sign-in ends ----------------------------------------------------------------


@pg
def test_signing_out_ends_this_browser_and_everywhere_ends_them_all(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        here, there, third = await a_member(owner, open_browser, ONE), open_browser(), open_browser()
        for browser in (there, third):
            await browser.sign_in(ONE)
        stolen = dict(here.cookies)
        said = {"signed out": (await here.ask("POST", AUTH + "/logout")).status_code}
        here.cookies = stolen
        said["its old cookie"] = await here.who()
        said["the others"] = (await there.who() is not None, await third.who() is not None)
        said["from another site"] = [
            (await there.ask("POST", AUTH + "/logout/everywhere", origin=origin)).status_code
            for origin in ("https://evil.invalid", None)]
        said["still in"] = await there.who() is not None
        said["everywhere"] = (await there.ask("POST", AUTH + "/logout/everywhere")).status_code
        said["then"] = [await browser.who() for browser in (there, third)]
        said["a visitor"] = (await open_browser().ask("POST", AUTH + "/logout/everywhere")).status_code
        said["the owner"] = await owner.who() is not None
        said["back again"] = where(await open_browser().sign_in(ONE))
        return said

    assert through(database, frontier, scenario) == {
        "signed out": 200, "its old cookie": None, "the others": (True, True), "from another site": [403, 403],
        "still in": True, "everywhere": 200, "then": [None, None], "a visitor": 401, "the owner": True,
        "back again": ("/find", {})}
    assert "session.signed_out_everywhere" in audited(database, account_of(database, ONE))


def let_time_pass(connection, number: str, by: str, *columns: str) -> None:
    """Moves a member's sessions back, as if ``by`` had gone since."""
    connection.execute(
        "UPDATE v3_identity.session SET " + ", ".join(f"{one} = {one} - %(by)s::interval" for one in columns)
        + " WHERE account_id = %(who)s", {"by": by, "who": account_of(connection, number)})


ALL_BUT_THE_END = ("created_at", "token_issued_at", "last_seen_at", "idle_expires_at", "last_authenticated_at",
                   "recent_auth_expires_at")


IN_USE_ALL_ALONG = ("created_at", "token_issued_at", "last_authenticated_at", "recent_auth_expires_at")


@pg
@pytest.mark.parametrize("by, columns, still_in", [
    # Thirty days with no visit, and ninety whatever the use.
    ("29 days", ALL_BUT_THE_END, True),
    ("31 days", ALL_BUT_THE_END, False),
    ("89 days", IN_USE_ALL_ALONG, True),
    ("91 days", (*ALL_BUT_THE_END, "absolute_expires_at"), False),
    # It goes by when they signed in, whatever end was written down.
    ("91 days", IN_USE_ALL_ALONG, False),
])
def test_a_sign_in_runs_out_and_the_member_signs_in_again(database, frontier, by, columns, still_in):  # noqa: F811
    async def scenario(open_browser):
        member = await a_member(await the_owner(open_browser), open_browser, ONE)
        let_time_pass(database, ONE, by, *columns)
        after = await member.who()
        return after, where(await member.sign_in(ONE)), await member.who()

    after, again, user = through(database, frontier, scenario)
    assert (after is not None) is still_in
    # With no invite, and to the same account.
    assert again == ("/find", {}) and user["account_id"] == str(account_of(database, ONE))


# -- the cookie changes every hour ------------------------------------------------------
#
# The old key is good for one more minute (edfinder_api/just_replaced.py): for a second tab
# that was opened at the same moment, and for a browser that the new one never reached.


KEY = settings.auth_session_cookie_name
HOME, ELSEWHERE = "192.0.2.1", "192.0.2.99"


@pytest.fixture
def minute(monkeypatch):
    """The clock that the minute goes by, and the address each question comes from."""
    clock = {"now": 1000.0, "from": HOME}
    monkeypatch.setattr(just_replaced, "_now", lambda: clock["now"])
    monkeypatch.setattr(just_replaced, "_old", {})
    monkeypatch.setattr(auth, "trusted_client_address", lambda request: clock["from"])
    monkeypatch.setattr(auth, "_lately", {})
    return clock


async def an_hour_in(database, open_browser) -> Browser:  # noqa: F811
    """A member who signed in an hour ago: the next page that is opened changes their key."""
    member = await a_member(await the_owner(open_browser), open_browser, ONE)
    let_time_pass(database, ONE, "61 minutes", "created_at", "token_issued_at", "last_authenticated_at",
                  "recent_auth_expires_at")
    return member


def with_the_cookies_of(browser: Browser, open_browser) -> Browser:
    other = open_browser()
    other.cookies = dict(browser.cookies)
    return other


def changes_of_the_key(connection) -> int:
    return audited(connection, account_of(connection, ONE)).count("session.rotated")


@pg
def test_the_cookie_changes_every_hour_and_the_old_one_is_no_use_after_a_minute(database, frontier, minute):  # noqa: F811
    async def scenario(open_browser):
        member = await a_member(await the_owner(open_browser), open_browser, ONE)
        first = member.cookies[KEY]
        await member.who()
        same = member.cookies[KEY] == first
        let_time_pass(database, ONE, "61 minutes", "created_at", "token_issued_at")
        old = with_the_cookies_of(member, open_browser)
        user = await member.who()
        second = member.cookies[KEY]
        minute["now"] += just_replaced.GRACE_SECONDS
        return same, user is not None, second != first, await old.who(), KEY in old.cookies, await member.who() is not None

    assert through(database, frontier, scenario) == (True, True, True, None, False, True)


@pg
def test_two_tabs_opened_at_once_both_stay_signed_in(database, frontier, minute):  # noqa: F811
    async def scenario(open_browser):
        member = await an_hour_in(database, open_browser)
        first = member.cookies[KEY]
        # One browser: whichever answer comes last says what is in it.
        said = await asyncio.gather(member.who(), member.who(), member.who())
        return [one is not None for one in said], member.cookies[KEY] != first, await member.who() is not None

    assert through(database, frontier, scenario) == ([True, True, True], True, True)
    assert changes_of_the_key(database) == 1


@pg
def test_an_answer_that_got_lost_is_given_again(database, frontier, minute):  # noqa: F811
    async def scenario(open_browser):
        member = await an_hour_in(database, open_browser)
        # The site answers, and the browser never hears it.
        lost = with_the_cookies_of(member, open_browser)
        await lost.who()
        again = await member.who()
        minute["now"] += 3600
        return again is not None, member.cookies == lost.cookies, await member.who() is not None

    assert through(database, frontier, scenario) == (True, True, True)
    assert changes_of_the_key(database) == 1


@pg
@pytest.mark.parametrize("arrived, asks_from", [(True, HOME), (True, ELSEWHERE), (False, ELSEWHERE)])
def test_a_stolen_old_key_gains_nothing_beyond_the_minute(database, frontier, minute, arrived, asks_from):  # noqa: F811
    async def scenario(open_browser):
        member = await an_hour_in(database, open_browser)
        thief = with_the_cookies_of(member, open_browser)
        stolen = dict(thief.cookies)
        await member.who()
        if arrived:
            await member.ask("GET", "/api/v1/auth/commanders")
        minute["from"] = asks_from
        # Who they are, and no key: neither the new one nor another.
        in_it = await thief.who() is not None, thief.cookies == stolen
        lasting = (await thief.ask("POST", "/api/v1/plugin/keys", json={"label": "a PC"})).status_code
        # Nor by what an open page asks every quarter of a minute, which remembers who asked.
        await thief.ask("GET", "/api/v1/changes")
        minute["now"] += just_replaced.GRACE_SECONDS
        after = await thief.who()
        thief.cookies = stolen
        changes = (await thief.ask("GET", "/api/v1/changes")).status_code
        minute["from"] = HOME
        return in_it, lasting, after, changes, await member.who() is not None

    assert through(database, frontier, scenario) == ((True, True), 403, None, 401, True)


@pg
@pytest.mark.parametrize("address, by_old_key", [
    ("/logout", False), ("/logout", True), ("/logout/everywhere", False), ("/logout/everywhere", True)])
def test_signing_out_ends_the_old_keys_minute_too(database, frontier, minute, address, by_old_key):  # noqa: F811
    async def scenario(open_browser):
        member = await an_hour_in(database, open_browser)
        old = with_the_cookies_of(member, open_browser)
        await member.who()
        keys = dict(old=dict(old.cookies), new=dict(member.cookies))
        said = (await (old if by_old_key else member).ask("POST", AUTH + address)).status_code
        old.cookies, member.cookies = keys["old"], keys["new"]
        return said, await old.who(), await member.who()

    assert through(database, frontier, scenario) == (200, None, None)


@pg
def test_a_stopped_member_has_no_minute(database, frontier, minute):  # noqa: F811
    async def scenario(open_browser):
        member = await an_hour_in(database, open_browser)
        old = with_the_cookies_of(member, open_browser)
        await member.who()
        owner = open_browser()
        await owner.sign_in(OWNER)
        stopped = await owner.ask("POST", f"{MEMBERS}/{account_of(database, ONE)}/stop")
        return stopped.status_code < 300, await old.who()

    assert through(database, frontier, scenario) == (True, None)


def the_sign_ins(connection, number: str) -> list[tuple]:
    """Each of the member's: how it stands, and for how many days yet, unused and at the most."""
    return connection.execute(
        """SELECT session_state, revocation_reason, round(extract(epoch FROM idle_expires_at - now()) / 86400)::int,
                  round(extract(epoch FROM absolute_expires_at - now()) / 86400)::int
             FROM v3_identity.session WHERE account_id = %s ORDER BY token_issued_at""",
        (account_of(connection, number),)).fetchall()


def days_of_the_cookie(answer) -> list[int]:
    return [round(int(re.search(r"max-age=(\d+)", line.lower())[1]) / 86400)
            for line in answer.headers.get_list("set-cookie") if line.startswith(KEY + "=")]


@pg
def test_a_sign_in_from_before_grows_with_the_next_visit(database, frontier, minute):  # noqa: F811
    """Made by the build before: one day without a visit, seven in all. Three days old, last used two hours ago."""
    async def scenario(open_browser):
        member = await a_member(await the_owner(open_browser), open_browser, ONE)
        database.execute(
            """UPDATE v3_identity.session SET created_at = now() - interval '3 days', last_authenticated_at = now() - interval '3 days',
                      recent_auth_expires_at = now() - interval '2 days', token_issued_at = now() - interval '10 minutes',
                      last_seen_at = now() - interval '10 minutes', idle_expires_at = now() + interval '1 day',
                      absolute_expires_at = now() + interval '4 days' WHERE account_id = %s""", (account_of(database, ONE),))
        # Before the hour is over the key stays, and with it the end it had; it lasts for that long now.
        soon = days_of_the_cookie(await member.ask("GET", AUTH + "/session")), the_sign_ins(database, ONE)
        let_time_pass(database, ONE, "61 minutes", "token_issued_at", "last_seen_at")
        then = days_of_the_cookie(await member.ask("GET", AUTH + "/session")), the_sign_ins(database, ONE)
        return soon, then, await member.who() is not None

    assert through(database, frontier, scenario) == (
        ([], [("ACTIVE", None, 4, 4)]), ([87], [("ROTATED", "rotated", 4, 4), ("ACTIVE", None, 30, 87)]), True)


@pg
def test_a_new_sign_in_ends_the_one_the_browser_had(database, frontier, minute):  # noqa: F811
    async def scenario(open_browser):
        member = await a_member(await the_owner(open_browser), open_browser, ONE)
        phone = open_browser()
        await phone.sign_in(ONE)
        before = with_the_cookies_of(member, open_browser)
        cookie = days_of_the_cookie(await member.come_back(await member.begin("/find"), ONE))
        return cookie, await before.who(), await member.who() is not None, await phone.who() is not None

    assert through(database, frontier, scenario) == ([90], None, True, True)
    assert [one[:2] for one in the_sign_ins(database, ONE)] == [
        ("REVOKED", "signed_in_again"), ("ACTIVE", None), ("ACTIVE", None)]


@pg
@pytest.mark.parametrize("address", ["/logout", "/logout/everywhere"])
def test_signing_out_ends_a_key_that_is_being_changed_at_that_moment(database, frontier, minute, monkeypatch, address):  # noqa: F811
    """A phone somebody has found opens the page as its member presses "Sign out everywhere"."""
    async def scenario(open_browser):
        member = await an_hour_in(database, open_browser)
        phone = with_the_cookies_of(member, open_browser)
        written, go_on, write = asyncio.Event(), asyncio.Event(), auth.write_security_audit_event

        async def held(conn, *, event_type, **more):
            if event_type == "session.rotated":
                written.set()
                await go_on.wait()
            await write(conn, event_type=event_type, **more)
        monkeypatch.setattr(auth, "write_security_audit_event", held)
        opens = asyncio.create_task(phone.who())
        await written.wait()
        signs_out = asyncio.create_task(member.ask("POST", AUTH + address))
        # It has to wait for the change: both are of the same row.
        waits = not (await asyncio.wait({signs_out}, timeout=1))[0]
        go_on.set()
        said = (await signs_out).status_code
        await opens
        return waits, said, KEY in phone.cookies, await phone.who()

    assert through(database, frontier, scenario, pool_size=4) == (True, 200, True, None)
    assert {one[0] for one in the_sign_ins(database, ONE)} == {"ROTATED", "REVOKED"}


@pg
def test_sign_ins_that_ended_long_ago_are_cleared_away_a_few_at_each_visit(database, frontier, minute):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        member = await a_member(owner, open_browser, ONE)
        # Of both: thirty keys in a row, an hour apart, each in the place of the one before, and the last of them never
        # used; and two that ended lately.
        for who in (ONE, OWNER):
            for ago, many in (("40 days", 30), ("20 days", 1)):
                database.execute(
                    """WITH made AS (SELECT n, gen_random_uuid() AS id, now() - %(ago)s::interval + n * interval '1 hour' AS at,
                                            now() - %(ago)s::interval + least(n + 1, %(many)s + 1) * interval '1 hour' AS seen
                                       FROM generate_series(1, %(many)s + 1) AS n)
                       INSERT INTO v3_identity.session (session_id, account_id, session_token_sha256, session_state, created_at,
                           token_issued_at, last_seen_at, idle_expires_at, absolute_expires_at, last_authenticated_at,
                           recent_auth_expires_at, rotated_to_session_id, rotated_at, revoked_at)
                       SELECT one.id, %(who)s, sha256(one.id::text::bytea), CASE WHEN next.id IS NULL THEN 'REVOKED' ELSE 'ROTATED' END,
                              one.at, one.at, one.seen, one.seen + interval '1 day', one.at + interval '7 days', one.at,
                              one.at + interval '15 minutes', next.id, CASE WHEN next.id IS NOT NULL THEN one.seen END,
                              CASE WHEN next.id IS NULL THEN one.seen END
                         FROM made one LEFT JOIN made next ON next.n = one.n + 1""",
                    {"who": account_of(database, who), "many": many, "ago": ago})
        left = [len(the_sign_ins(database, ONE))]
        for _ in range(3):
            let_time_pass(database, ONE, "61 minutes", "created_at", "token_issued_at", "last_authenticated_at", "recent_auth_expires_at")
            assert await member.who() is not None
            left.append(len(the_sign_ins(database, ONE)))
        members = (await owner.ask("GET", MEMBERS)).json()["members"]
        return left, len(the_sign_ins(database, OWNER)), {one["last_here"] for one in members}

    left, owners, last_here = through(database, frontier, scenario)
    # 31 old ones, two of lately and the one in use; each visit adds a key and takes away twenty at most.
    assert left == [34, 15, 5, 6]
    assert owners == 34 and len(last_here) == 1


@pg
def test_old_sign_ins_that_cannot_be_cleared_away_keep_nobody_out(database, frontier, minute, caplog):  # noqa: F811
    async def scenario(open_browser):
        member = await an_hour_in(database, open_browser)
        # As it never is: one of lately that points at one from long ago.
        database.execute(
            """INSERT INTO v3_identity.session (session_id, account_id, session_token_sha256, session_state, created_at, token_issued_at,
                   last_seen_at, idle_expires_at, absolute_expires_at, last_authenticated_at, recent_auth_expires_at,
                   rotated_to_session_id, rotated_at, revoked_at)
               SELECT id, %(who)s, sha256(id::text::bytea), state, at, at, at, at + interval '1 day', at + interval '7 days', at,
                      at + interval '15 minutes', other, CASE WHEN state = 'ROTATED' THEN at END, CASE WHEN state = 'REVOKED' THEN at END
                 FROM (VALUES (%(old)s::uuid, 'REVOKED', NULL::uuid, now() - interval '40 days'),
                              (%(new)s::uuid, 'ROTATED', %(old)s::uuid, now() - interval '2 days')) AS made(id, state, other, at)""",
            {"who": account_of(database, ONE), "old": uuid.uuid4(), "new": uuid.uuid4()})
        first = member.cookies[KEY]
        return await member.who() is not None, member.cookies[KEY] != first, await member.who() is not None

    assert through(database, frontier, scenario) == (True, True, True)
    assert len(the_sign_ins(database, ONE)) == 4 and "were not cleared away: ForeignKeyViolationError" in caplog.text


def test_the_lengths_need_nothing_on_the_machine_and_the_page_names_them(monkeypatch):
    # The settings file on the Pi came from the old server and may still name these.
    monkeypatch.setenv("AUTH_SESSION_IDLE_TTL_SECONDS", "86400")
    monkeypatch.setenv("AUTH_SESSION_ABSOLUTE_TTL_SECONDS", "604800")
    fresh = type(settings)()
    assert (fresh.sign_in_unused_days, fresh.sign_in_most_days) == (30, 90)
    page = (ROOT / "apps/web/src/lib/components/AccountIdentityPanel.svelte").read_text(encoding="utf-8")
    assert "stays signed in for %d days after your last visit, and for %d days at most." % (
        fresh.sign_in_unused_days, fresh.sign_in_most_days) in " ".join(page.split())


@pg
def test_the_admin_password_makes_one_owner_and_only_once(database, frontier, monkeypatch):  # noqa: F811
    claim = AUTH + "/owner/claim"

    async def scenario(open_browser):
        one = await the_owner(open_browser)
        two = await a_member(one, open_browser, ONE)
        # A site with no owner yet, and no owner's number in its settings.
        database.execute("DELETE FROM v3_identity.account_role")
        monkeypatch.setattr(settings, "frontier_owner_customer_ids", "")
        monkeypatch.setattr(settings, "admin_token", "the-password")

        async def offered(browser):
            return (await browser.ask("GET", AUTH + "/session")).json()["owner_claim_available"]
        said = {"offered": await offered(one), "nobody is": (await one.ask("GET", MEMBERS)).status_code}
        said["tries"] = [(await browser.ask("POST", claim, json={"admin_token": password}, origin=origin)).status_code
                         for browser, password, origin in (
                             (one, "wrong", THE_SITE), (open_browser(), "the-password", THE_SITE),
                             (one, "the-password", "https://evil.invalid"), (one, "the-password", THE_SITE),
                             (two, "the-password", THE_SITE))]
        said["offered after"] = (await offered(one), await offered(two))
        said["the page"] = [(await browser.ask("GET", MEMBERS)).status_code for browser in (one, two)]
        return said

    assert through(database, frontier, scenario) == {
        "offered": True, "nobody is": 403, "tries": [401, 401, 403, 200, 409], "offered after": (False, False),
        "the page": [200, 403]}


# -- where the other sign-ins that go wrong land --------------------------------------


@pg
def test_frontier_not_answering_and_a_sign_in_used_twice_land_on_the_page(database, frontier, monkeypatch):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        member = await a_member(owner, open_browser, ONE)
        way = await member.begin("/build")
        first, second = await member.come_back(way, ONE), await member.come_back(way, ONE)
        refused = await member.come_back(await member.begin("/build"), ONE, code="", error="server_error")

        def away(request):
            raise httpx.ConnectTimeout("Frontier's server at 192.0.2.1 did not answer")
        monkeypatch.setattr(auth_route.httpx, "AsyncClient",
                            lambda **kwargs: REAL_CLIENT(transport=httpx.MockTransport(away), **kwargs))
        return first, second, refused, await member.sign_in(ONE, "/build"), await member.who()

    first, second, refused, away, user = through(database, frontier, scenario)
    assert where(first) == ("/build", {})
    assert where(second) == ("/sign-in", {"why": "took-too-long"})
    assert where(refused) == where(away) == ("/sign-in", {"why": "frontier-away", "to": "/build"})
    assert user is not None, "a sign-in that fails does not sign a member out"


@pg
def test_nobody_can_be_signed_in_by_an_address_or_a_cookie_of_somebody_elses(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        secret, _ = await owner.invite()
        # A cookie planted before the sign-in is not the one the member has after it.
        invited = open_browser()
        invited.cookies[settings.auth_session_cookie_name] = "planted-by-somebody-else"
        way = (await invited.open_invite(secret)).json()["authorization_url"]
        # The address Frontier sends the member back to, opened in another browser first.
        frontier.customer_id, frontier.name = ONE, NAMES[ONE]
        came_back = {"code": "c", "state": parse_qs(urlsplit(way).query)["state"][0]}
        thief = open_browser()
        stolen = await thief.ask("GET", AUTH + "/frontier/callback", params=came_back)
        joined = await invited.come_back(way, ONE)
        planted = open_browser()
        planted.cookies[settings.auth_session_cookie_name] = "planted-by-somebody-else"
        return stolen, await thief.who(), joined, invited.cookies, await planted.who()

    stolen, thief, joined, cookies, planted = through(database, frontier, scenario)
    assert why(stolen) == "took-too-long" and thief is None
    assert where(joined) == ("/", {}), "and the member's own sign-in still goes through"
    assert cookies[settings.auth_session_cookie_name] not in ("", "planted-by-somebody-else") and planted is None


@pg
def test_a_frontier_account_that_was_unlinked_is_told_so(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        member = await a_member(await the_owner(open_browser), open_browser, ONE)
        await member.link(TWO)
        linked = database.execute(
            "SELECT external_identity_id FROM v3_identity.external_identity WHERE subject = %s", (TWO,)).fetchone()[0]
        unlinked = await member.ask("DELETE", f"{AUTH}/identities/{linked}")
        assert unlinked.status_code == 200, unlinked.text
        return await open_browser().sign_in(TWO), await member.link(TWO), await open_browser().sign_in(TWO)

    refused, linked_again, signed_in = through(database, frontier, scenario)
    assert why(refused) == "unlinked"
    assert where(linked_again) == ("/account", {}) and where(signed_in) == ("/find", {})


@pg
def test_a_commander_who_belongs_to_a_member_is_not_called_a_stranger(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        await a_member(owner, open_browser, ONE)
        # The same commander by a login the site has not seen (another parent number).
        database.execute("UPDATE v3_identity.external_identity SET subject = 'another' WHERE subject = %s", (ONE,))
        secret, _ = await owner.invite()
        return await open_browser().sign_in(ONE), await open_browser().join(secret, ONE)

    plain, invited = through(database, frontier, scenario)
    assert why(plain) == why(invited) == "commander-elsewhere"
    assert count(database, "v3_identity.account") == 2
    assert database.execute("SELECT used_at FROM v3_identity.invite WHERE used_at IS NULL").fetchall() == [(None,)]


# -- a second commander with an account of their own ----------------------------------


@pg
def test_an_empty_second_account_is_brought_over_only_when_asked(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        one, two = await a_member(owner, open_browser, ONE), await a_member(owner, open_browser, TWO)
        first, second = account_of(database, ONE), account_of(database, TWO)
        told = await one.link(TWO)
        unchanged = account_of(database, TWO) == second and (await two.who())["commander_names"] == [NAMES[TWO]]
        brought = await one.link(TWO, bring_account=True)
        again = open_browser()
        await again.sign_in(TWO)
        return (first, second, told, unchanged, brought, await one.who(), await two.who(), await again.who(),
                await owner.list())

    first, second, told, unchanged, brought, one, two, again, listed = through(database, frontier, scenario)
    assert where(told) == ("/sign-in", {"why": "own-account-empty", "to": "/account"}) and unchanged
    assert where(brought) == ("/account", {})
    assert one["account_id"] == again["account_id"] == str(first)
    assert one["commander_names"] == [NAMES[ONE], NAMES[TWO]]
    assert two is None, "the session of the account that was closed has ended"
    assert database.execute(
        "SELECT account_state FROM v3_identity.account WHERE account_id = %s", (second,)).fetchone() == ("CLOSED",)
    assert [member["account_id"] for member in listed["members"]][1:] == [str(first)]
    assert "account.closed" in audited(database, second)
    assert "account.empty_account_brought_over" in audited(database, first)


@pg
@pytest.mark.parametrize("kept", [
    "INSERT INTO v3_private.system_note (owner_account_id, system_id64, note, bookmarked, changed_at) "
    "VALUES (%s, 5, 'mine', false, now())",
    "INSERT INTO v3_private.haul_ship (owner_account_id, hold_size_t, hold_size_at) VALUES (%s, 700, now())",
    "INSERT INTO v3_identity.plugin_key (plugin_key_id, account_id, key_sha256, label) "
    "VALUES (gen_random_uuid(), %s, sha256('x'), 'PC')",
])
def test_an_account_with_anything_on_it_is_never_put_together_with_another(database, frontier, kept):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        one = await a_member(owner, open_browser, ONE)
        await a_member(owner, open_browser, TWO)
        second = account_of(database, TWO)
        database.execute(kept, (second,))
        return (second, await one.link(TWO), await one.link(TWO, bring_account=True),
                where(await open_browser().sign_in(TWO)), await one.who())

    second, told, asked, signs_in, one = through(database, frontier, scenario)
    assert why(told) == why(asked) == "own-account"
    assert account_of(database, TWO) == second and signs_in == ("/find", {})
    assert one["commander_names"] == [NAMES[ONE]]


@pg
def test_neither_the_owners_nor_a_stopped_account_can_be_brought_over(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        one = await a_member(owner, open_browser, ONE)
        await a_member(owner, open_browser, TWO)
        await owner.ask("POST", f"{MEMBERS}/{account_of(database, TWO)}/stop")
        return [why(await one.link(who, bring_account=asked)) for who in (OWNER, TWO) for asked in (False, True)]

    assert through(database, frontier, scenario) == ["own-account"] * 4


@pg
def test_every_table_that_belongs_to_an_account_is_looked_at_before_one_is_closed(database):
    """The check goes by the column's name. A table that names an account in
    another way would be missed, and an account with something on it closed."""
    named = database.execute("""
        SELECT part.attname FROM pg_constraint rule
          JOIN pg_attribute part ON part.attrelid = rule.conrelid AND part.attnum = ANY(rule.conkey)
         WHERE rule.contype = 'f' AND rule.confrelid = 'v3_identity.account'::regclass""").fetchall()
    assert len(named) > 20 and all(name.endswith("account_id") for (name,) in named)
