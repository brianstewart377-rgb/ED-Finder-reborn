"""Messages on a member's phone: the table (migration 067), the page's addresses
(routers/phones.py), what falls due (phones/due.py) and the loop that sends it
(phones/sender.py). How one message is packed is in tests/test_phone_push.py.

What must hold: a message comes once, only to the phones of the member whose carrier or claim
it is, and only where they want it; whoever is signed out, stopped or gone is told nothing;
one member's trouble is nobody else's; without the table or the key the site says that
messages are not there yet, and nothing fails; and no answer and no log line has a phone's
address or its keys in it.

The database tests need RATINGS_V4_VALIDATION_DATABASE_URL. The phones' keys are the ones of
the standard's own example, the addresses are made up, and no test goes to the network.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import hashlib
import json
import logging
import os
from pathlib import Path
import uuid

from fastapi import FastAPI
import httpx
import psycopg
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://phones-test.invalid")

from edfinder_api import members  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.phones import due, phones, push, sender  # noqa: E402
from edfinder_api.routers import phones as route  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402
from tests.test_my_route import linked, route_database  # noqa: E402,F401
from tests.test_phone_push import CHROME, EXAMPLE, FIREFOX, IPHONE, PHONE_KEY, PHONE_SECRET, opened  # noqa: E402

MIGRATION = Path(__file__).resolve().parents[1] / "sql/v3/migrations/067_v3_member_phone.sql"
TABLE = "v3_private.member_phone"
THE_SITE = settings.cors_origins.split(",")[0].strip().rstrip("/")
MINE, THEIRS = uuid.UUID(int=0xE1), uuid.UUID(int=0xE2)
ONE, TWO, OTHER = "F2000001", "F2000002", "F2000003"
SOL, ACHENAR = 10477373803, 164098653
MINUTE, HOUR, DAY = timedelta(minutes=1), timedelta(hours=1), timedelta(days=1)
# The rows are read with the moment they are given, and the database's own clock is never far from it.
NOW = datetime.now(timezone.utc).replace(microsecond=0)
# When both signed in, at the same moment: they are told apart by whose sign-in it is.
SIGNED_IN = NOW - 3 * DAY


# -- without a database ---------------------------------------------------------------


def test_the_migration_makes_one_empty_table_that_goes_with_the_account():
    text = MIGRATION.read_text(encoding="utf-8")
    code = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    statements = [" ".join(part.split()) for part in code.split(";\n") if part.strip()]
    allowed = ("BEGIN", "COMMIT", "SET LOCAL lock_timeout", f"CREATE TABLE IF NOT EXISTS {TABLE} ", f"COMMENT ON TABLE {TABLE} ")
    assert len(statements) == 5 and all(one.startswith(allowed) for one in statements), statements
    assert code.count("REFERENCES") == code.count("ON DELETE CASCADE") == 1
    assert f"-- Seen by:\n--   to_regclass('{TABLE}') IS NOT NULL\n" in text


def test_there_are_two_kinds_and_neither_says_whose_or_where():
    assert [(kind.says, kind.opens) for kind in due.KINDS.values()] == [
        ("Your carrier can jump again", "/build/haul"), ("Your claim runs out in 2 days", "/build")]
    assert set(due.TOO_LATE) == set(due.KINDS) <= set(phones.Phone.__dataclass_fields__)


def test_the_page_names_the_days_after_which_a_sign_in_runs_out():
    page = Path(__file__).resolve().parents[1] / "apps/web/src/lib/phone-messages/PhoneMessages.svelte"
    unused, most = (type(settings).model_fields[name].default for name in ("sign_in_unused_days", "sign_in_most_days"))
    assert (f"after {unused} days without a visit, or {most} days after you signed in."
            in " ".join(page.read_text(encoding="utf-8").split()))


@pytest.mark.parametrize("name", ["", "   ", "x" * 61, "a\x00b", "a\u202eb"])
def test_a_name_that_cannot_be_read_is_refused(name):
    with pytest.raises(ValueError):
        phones.clean_name(name)
    assert phones.clean_name("  My \n phone ") == "My phone"


# -- the members, their phones, and the companies --------------------------------------


class Companies:
    """Google, Mozilla and Apple, as one: what each phone was handed, and how they answer."""

    def __init__(self):
        self.got: list[tuple[str, dict]] = []
        self.answers: dict[str, int] = {}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        address = str(request.url)
        status = self.answers.get(address, 201)
        if status == 0:
            raise httpx.ConnectError("no way there")
        if status < 300:
            self.got.append((address, json.loads(opened(request.content))))
        return httpx.Response(status)

    def said(self) -> list[tuple[str, str]]:
        """What came to which phone since the last time this was asked."""
        found, self.got = [(address, one["says"]) for address, one in self.got], []
        return sorted(found)


@pytest.fixture
def companies(monkeypatch):
    them = Companies()
    transport = httpx.MockTransport(them)
    whole = push.hand_in
    monkeypatch.setattr(push, "hand_in", lambda *args, **more: whole(*args, **{**more, "transport": transport}))
    return them


@pytest.fixture
def site_key(tmp_path, monkeypatch):
    key = tmp_path / "phone_messages.key"
    key.write_text("11" * 32 + "\n")
    monkeypatch.setattr(settings, "phone_messages_key_path", str(key))
    return key


def a_session(connection, account: uuid.UUID, began: datetime) -> uuid.UUID:
    """One key of a sign-in that began then: the key is changed each hour, and that moment stays."""
    session = uuid.uuid4()
    connection.execute(
        "INSERT INTO v3_identity.session (session_id, account_id, session_token_sha256, created_at, token_issued_at, last_seen_at, "
        "last_authenticated_at, recent_auth_expires_at, idle_expires_at, absolute_expires_at) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
        (session, account, hashlib.sha256(session.bytes).digest(), began, NOW, NOW, began, NOW + HOUR, NOW + DAY, NOW + 90 * DAY))
    return session


@pytest.fixture
def database(route_database, monkeypatch, site_key):  # noqa: F811
    sessions: dict[uuid.UUID, uuid.UUID] = {}

    async def who(request):
        account = {"mine": MINE, "theirs": THEIRS}.get(request.headers.get("X-Test-Account", ""))
        return account and AuthenticatedUser(account_id=account, commander_name=None, is_owner=False,
                                             recent_auth_at=datetime.now(timezone.utc),
                                             session_id=uuid.UUID(request.headers.get("X-Test-Session", str(sessions[account]))))
    monkeypatch.setattr(route, "get_request_user", who)
    limiter.reset()
    route_database.execute(MIGRATION.read_text(encoding="utf-8"))
    for table in ("v3_private.haul_carrier", "v3_private.haul_system_claim", "v3_private.haul_site_reading",
                  "v3_identity.session", "v3_identity.account_commander_access", "v3_identity.commander_external_identity",
                  "v3_identity.commander"):
        route_database.execute(f"DELETE FROM {table}")
    route_database.execute("DELETE FROM v3_identity.account WHERE account_id = ANY(%s)", ([MINE, THEIRS],))
    for account in (MINE, THEIRS):
        route_database.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
    linked(route_database, MINE, ONE, "Test Commander One")
    linked(route_database, MINE, TWO, "Test Commander Two")
    linked(route_database, THEIRS, OTHER, "Test Commander Three")
    sessions.update({account: a_session(route_database, account, SIGNED_IN) for account in (MINE, THEIRS)})
    return route_database


def a_phone(connection, account: uuid.UUID, address: str, *, carrier=True, claim=True, little=False,
            told: datetime = NOW - 2 * DAY, signed_in: datetime = SIGNED_IN) -> uuid.UUID:
    return connection.execute(
        f"INSERT INTO {TABLE} (owner_account_id, name, carrier, claim, says_little, push_address, phone_key, phone_secret, told_until, "
        "signed_in_at) VALUES (%s, 'My phone', %s, %s, %s, %s, %s, %s, %s, %s) RETURNING phone_id",
        (account, carrier, claim, little, address, PHONE_KEY, PHONE_SECRET, told, signed_in)).fetchone()[0]


def a_jump(connection, account: uuid.UUID, fid: str | None, leaves_at: datetime | None, number: int = 3700000001) -> None:
    connection.execute(
        "INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id, callsign, journal_fid, total_cargo_t, total_seen_at, "
        "jump_system_id64, jump_system_name, jump_leaves_at, jump_told_at) VALUES (%s, %s, 'T3T-T3T', %s, 0, %s, %s, 'Sol', %s, %s) "
        "ON CONFLICT (owner_account_id, carrier_id) DO UPDATE SET jump_leaves_at = excluded.jump_leaves_at, "
        "jump_told_at = excluded.jump_told_at",
        (account, number, fid, NOW - DAY, SOL if leaves_at else None, leaves_at, leaves_at and leaves_at - 15 * MINUTE))


def a_claim(connection, account: uuid.UUID, fid: str | None, claimed_at: datetime, system: int = ACHENAR) -> None:
    connection.execute("INSERT INTO v3_private.haul_system_claim (owner_account_id, system_id64, system_name, claimed_at, journal_fid) "
                       "VALUES (%s, %s, 'Achenar', %s, %s)", (account, system, claimed_at, fid))


def passes(connection, *moments: datetime, each=None) -> list:
    """The loop's passes at these moments, by one start of the site; what ``each`` gives after every one."""
    async def run():
        pool = await the_apis_own_pool(connection)
        try:
            one, found = sender.Sender(pool), []
            for moment in moments:
                await one.one_pass(moment)
                found.append(each and each())
            return found
        finally:
            await pool.close()
    return asyncio.run(run())


CAN_JUMP, RUNS_OUT, NEWS = "Your carrier can jump again", "Your claim runs out in 2 days", "ED-Finder has news"


# -- the table ----------------------------------------------------------------------------


def test_applied_again_it_changes_nothing_and_a_row_goes_with_its_account(database):
    a_phone(database, MINE, CHROME)
    a_phone(database, THEIRS, FIREFOX)
    before = database.execute(f"SELECT * FROM {TABLE} ORDER BY phone_id").fetchall()
    database.execute(MIGRATION.read_text(encoding="utf-8"))
    assert len(before) == 2 and database.execute(f"SELECT * FROM {TABLE} ORDER BY phone_id").fetchall() == before
    for table in ("account_commander_access", "session", "account"):
        database.execute(f"DELETE FROM v3_identity.{table} WHERE account_id = %s", (MINE,))
    assert database.execute(f"SELECT owner_account_id FROM {TABLE}").fetchall() == [(THEIRS,)]


@pytest.mark.parametrize("column, wrong", [
    ("push_address", "http://fcm.googleapis.com/fcm/send/x"), ("push_address", "https://fcm.googleapis.com:8443/fcm/send/x"),
    ("push_address", "https://somebody@fcm.googleapis.com/fcm/send/x"), ("push_address", "https://fcm.googleapis.com"),
    ("push_address", "https://fcm.googleapis.com/" + "x" * 1000), ("push_address", None), ("push_address", FIREFOX),
    ("signed_in_at", None),
    ("name", ""), ("name", "x" * 61), ("phone_key", b"\x04" + bytes(63)), ("phone_secret", bytes(17)),
])
def test_a_row_that_no_phone_could_have_is_refused(database, column, wrong):
    a_phone(database, MINE, CHROME)
    a_phone(database, THEIRS, FIREFOX)
    with pytest.raises(psycopg.errors.IntegrityError):
        database.execute(f"UPDATE {TABLE} SET {column} = %s WHERE owner_account_id = %s", (wrong, MINE))


# -- what is told, and once -----------------------------------------------------------------


def test_the_carrier_can_jump_again_five_minutes_after_it_left_and_that_is_said_once(database, companies):
    a_phone(database, MINE, CHROME)
    a_phone(database, MINE, FIREFOX, little=True)
    a_phone(database, MINE, IPHONE, carrier=False)
    a_phone(database, THEIRS, CHROME + "-theirs")
    left = NOW - 3 * HOUR
    a_jump(database, MINE, ONE, left)
    said = passes(database, left, left + 5 * MINUTE - timedelta(seconds=1), left + 5 * MINUTE, left + 6 * MINUTE, left + 7 * MINUTE,
                  each=companies.said)
    assert said == [[], [], sorted([(CHROME, CAN_JUMP), (FIREFOX, NEWS)]), [], []]
    rows = {address: more for address, *more in database.execute(f"SELECT push_address, reached_at, told_until FROM {TABLE}")}
    assert rows[CHROME] == rows[FIREFOX] == [left + 5 * MINUTE] * 2
    assert rows[IPHONE] == rows[CHROME + "-theirs"] == [None, NOW - 2 * DAY], "a row was written where nothing was told"
    # The next jump is told again, also by a site that has been started afresh since.
    a_jump(database, MINE, ONE, left + HOUR)
    assert passes(database, left + 66 * MINUTE, left + 67 * MINUTE, each=companies.said) == [
        sorted([(CHROME, CAN_JUMP), (FIREFOX, NEWS)]), []]


def test_a_message_has_the_page_it_opens_and_a_mark_of_its_own(database, companies):
    a_phone(database, MINE, CHROME)
    a_jump(database, MINE, ONE, NOW - 6 * MINUTE)
    a_claim(database, MINE, TWO, NOW - 26 * DAY - MINUTE)
    passes(database, NOW)
    # The older first; and one that comes twice by mistake takes the place of the first.
    ended, left = (int((NOW - ago).timestamp()) for ago in (MINUTE, MINUTE))
    assert sorted((one for _, one in companies.got), key=lambda one: one["mark"]) == [
        {"says": CAN_JUMP, "opens": "/build/haul", "mark": f"carrier-{left}", "since": left},
        {"says": RUNS_OUT, "opens": "/build", "mark": f"claim-{ended}", "ends": ended + 2 * 24 * 3600}]


def test_a_phone_that_says_little_is_told_nothing_more(database, companies):
    a_phone(database, MINE, CHROME, little=True)
    a_jump(database, MINE, ONE, NOW - 6 * MINUTE)
    passes(database, NOW)
    assert companies.got == [(CHROME, {"says": NEWS, "opens": "/build/haul", "mark": f"carrier-{int((NOW - MINUTE).timestamp())}"})]


@pytest.mark.parametrize("what", ["called off", "no longer theirs", "an unknown commander's", "too long ago", "still to leave"])
def test_no_carrier_message_when(database, companies, what):
    a_phone(database, MINE, CHROME)
    a_jump(database, MINE, "F2999999" if what == "an unknown commander's" else ONE,
           {"called off": None, "too long ago": NOW - HOUR - 6 * MINUTE, "still to leave": NOW + MINUTE}.get(what, NOW - 6 * MINUTE))
    if what == "no longer theirs":
        # A newer one of the same commander's: the one before was sold.
        database.execute("INSERT INTO v3_private.haul_carrier (owner_account_id, carrier_id, callsign, journal_fid, total_cargo_t, "
                         "total_seen_at) VALUES (%s, 3700000002, 'N3W-N3W', %s, 0, %s)", (MINE, ONE, NOW))
    assert passes(database, NOW, each=companies.said) == [[]]


def test_a_claim_is_told_two_days_before_it_ends_at_the_hour_it_was_made(database, companies):
    a_phone(database, MINE, CHROME)
    a_phone(database, MINE, FIREFOX, claim=False)
    claimed = NOW - 26 * DAY
    a_claim(database, MINE, TWO, claimed)
    assert passes(database, NOW - MINUTE, NOW, NOW + MINUTE, NOW + 11 * HOUR, each=companies.said) == [[], [(CHROME, RUNS_OUT)], [], []]


def test_a_claim_with_a_day_of_its_own_goes_by_that_day(database, companies):
    a_phone(database, MINE, CHROME)
    claimed = NOW - 20 * DAY
    a_claim(database, MINE, TWO, claimed)

    def mark(what: str, said: str) -> None:
        database.execute("INSERT INTO v3_private.member_mark VALUES (%s, 'claim', %s, %s, now()) ON CONFLICT "
                         "(owner_account_id, kind, thing) DO UPDATE SET mark = excluded.mark",
                         (MINE, f"{what}.{ACHENAR}.{int(claimed.timestamp())}", said))
    mark("due", (NOW + 2 * DAY).date().isoformat())
    assert passes(database, NOW - MINUTE, NOW, NOW + 6 * DAY, each=companies.said) == [[], [(CHROME, RUNS_OUT)], []]
    # Another day, further off: it is said again then.
    mark("due", (NOW + 4 * DAY).date().isoformat())
    assert passes(database, NOW + DAY, NOW + 2 * DAY, each=companies.said) == [[], [(CHROME, RUNS_OUT)]]
    mark("due", (NOW + 6 * DAY).date().isoformat())
    mark("gone", "gone")
    assert passes(database, NOW + 4 * DAY, each=companies.said) == [[]]


@pytest.mark.parametrize("what", ["given up", "an unknown commander's", "people live there", "the port is built", "too long ago"])
def test_no_claim_message_when(database, companies, what):
    a_phone(database, MINE, CHROME)
    claimed = NOW - 26 * DAY - (13 * HOUR if what == "too long ago" else MINUTE)
    a_claim(database, MINE, "F2999999" if what == "an unknown commander's" else ONE, claimed)
    if what == "given up":
        database.execute("UPDATE v3_private.haul_system_claim SET released_at = %s", (NOW - DAY,))
    if what == "people live there":
        database.execute("INSERT INTO v3_state.system_state (system_id64, name, x_ly, y_ly, z_ly, population, "
                         "system_updated_at, content_hash, source) "
                         "VALUES (%s, 'Achenar', 67.5, -119.46875, 24.84375, 14886700000, now(), 'test', 'test')", (ACHENAR,))
    if what == "the port is built":
        database.execute(
            "INSERT INTO v3_private.haul_site_reading (owner_account_id, market_id, read_at, system_id64, site_name, site_type, progress, "
            "complete, failed, needs, journal_fid) VALUES (%s, 3960000001, %s, %s, 'System Colonisation Ship', "
            "'ColonisationShip', 1, true, false, '[]', %s)", (MINE, NOW - DAY, ACHENAR, ONE))
    try:
        assert passes(database, NOW, each=companies.said) == [[]]
    finally:
        database.execute("DELETE FROM v3_state.system_state WHERE system_id64 = %s", (ACHENAR,))


# -- when something goes wrong ----------------------------------------------------------------


def test_a_company_in_trouble_is_asked_again_less_and_less_often_until_it_is_too_late(database, companies):
    a_phone(database, MINE, CHROME)
    a_jump(database, MINE, ONE, NOW - 5 * MINUTE)
    companies.answers[CHROME] = 503

    async def run():
        pool = await the_apis_own_pool(database)
        try:
            one, before = sender.Sender(pool), []
            hand_in = push.hand_in

            async def counted(*args, **more):
                before.append(more["now"])
                return await hand_in(*args, **more)
            push.hand_in = counted
            try:
                for minute in range(0, 75):
                    await one.one_pass(NOW + minute * MINUTE)
            finally:
                push.hand_in = hand_in
            return [int((moment - NOW) / MINUTE) for moment in before]
        finally:
            await pool.close()
    assert asyncio.run(run()) == [0, 1, 3, 7, 15, 31] and companies.said() == []


def test_what_could_not_be_taken_comes_once_the_company_is_well(database, companies):
    a_phone(database, MINE, CHROME)
    a_jump(database, MINE, ONE, NOW - 5 * MINUTE)

    def later():
        companies.answers[CHROME] = 201
        return companies.said()
    companies.answers[CHROME] = 0
    assert passes(database, NOW, NOW + MINUTE, NOW + 2 * MINUTE, each=later) == [[], [(CHROME, CAN_JUMP)], []]


def test_a_phone_that_is_gone_is_taken_off_and_one_that_is_refused_is_not(database, companies, caplog):
    a_phone(database, MINE, CHROME)
    a_phone(database, MINE, FIREFOX)
    a_phone(database, MINE, IPHONE)
    a_jump(database, MINE, ONE, NOW - 5 * MINUTE)
    companies.answers.update({CHROME: 410, FIREFOX: 403})
    caplog.set_level(logging.INFO)
    assert passes(database, NOW, NOW + MINUTE, each=companies.said) == [[(IPHONE, CAN_JUMP)], []]
    # In the whole log, whoever writes it.
    assert not [address for address in (CHROME, FIREFOX, IPHONE) if address.rsplit("/", 1)[1] in caplog.text]
    assert database.execute(f"SELECT push_address, reached_at FROM {TABLE} ORDER BY 1").fetchall() == [
        (FIREFOX, None), (IPHONE, NOW)]
    lines = [record.getMessage() for record in caplog.records if "Phone messages" in record.getMessage()]
    assert sorted(lines) == ["Phone messages: one through Apple: taken (201)", "Phone messages: one through Google: gone (410)",
                             "Phone messages: one through Mozilla: refused (403)"]


def test_one_members_trouble_is_nobody_elses(database, companies, monkeypatch, caplog):
    for account, fid, address in ((MINE, ONE, CHROME), (THEIRS, OTHER, FIREFOX)):
        a_phone(database, account, address)
        a_jump(database, account, fid, NOW - 5 * MINUTE)
    whole = due.of_member

    async def broken(conn, account_id, *more):
        if account_id == MINE:
            await conn.execute("SELECT 1 / 0")
        return await whole(conn, account_id, *more)
    monkeypatch.setattr(due, "of_member", broken)
    caplog.set_level(logging.INFO, "ed_finder")
    assert passes(database, NOW, each=companies.said) == [[(FIREFOX, CAN_JUMP)]]
    assert "one member's could not be looked up (DivisionByZeroError sqlstate=22012 at " in caplog.text and str(MINE) not in caplog.text
    # And one phone's is no other's.
    monkeypatch.setattr(due, "of_member", whole)
    sending = push.hand_in

    async def odd(address, *args, **more):
        if address == FIREFOX:
            raise RuntimeError("something nobody thought of")
        return await sending(address, *args, **more)
    monkeypatch.setattr(push, "hand_in", odd)
    a_jump(database, THEIRS, OTHER, NOW - 4 * MINUTE)
    assert passes(database, NOW + MINUTE, each=companies.said) == [[(CHROME, CAN_JUMP)]]
    assert "one phone could not be told (RuntimeError at " in caplog.text


def test_two_sites_at_once_tell_it_once(database, companies):
    a_phone(database, MINE, CHROME)
    a_jump(database, MINE, ONE, NOW - 5 * MINUTE)

    async def run():
        pool = await the_apis_own_pool(database)
        try:
            await asyncio.gather(sender.Sender(pool).one_pass(NOW), sender.Sender(pool).one_pass(NOW))
        finally:
            await pool.close()
    asyncio.run(run())
    assert companies.said() == [(CHROME, CAN_JUMP)]


@pytest.mark.parametrize("what", ["no key", "no table", "access stopped", "nothing wanted"])
def test_nothing_is_sent_and_nothing_fails_with(database, companies, site_key, what):
    a_phone(database, MINE, CHROME, carrier=what != "nothing wanted", claim=what != "nothing wanted")
    a_jump(database, MINE, ONE, NOW - 5 * MINUTE)
    if what == "no key":
        site_key.unlink()
    if what == "no table":
        database.execute(f"DROP TABLE {TABLE}")
    if what == "access stopped":
        database.execute("UPDATE v3_identity.account SET account_state = 'SUSPENDED' WHERE account_id = %s", (MINE,))
    assert passes(database, NOW, each=companies.said) == [[]]


# -- the page ---------------------------------------------------------------------------------


KEYS = {"phone_key": EXAMPLE["phone_key"], "phone_secret": EXAMPLE["phone_secret"]}
WANTED = {"name": "My phone", "carrier": True, "claim": True, "says_little": False}


class Page:
    def __init__(self, client: httpx.AsyncClient, who: str, origin: str | None = THE_SITE, session: uuid.UUID | None = None):
        self.client = client
        self.headers = {"X-Test-Account": who, **({"Origin": origin} if origin else {}),
                        **({"X-Test-Session": str(session)} if session else {})}

    async def ask(self, method: str, where: str = "", **body) -> httpx.Response:
        return await self.client.request(method, "/api/v1/phones" + where, headers=self.headers, **({"json": body} if body else {}))

    async def on(self, address: str = CHROME, **more) -> httpx.Response:
        return await self.ask("POST", push_address=address, **{**KEYS, **WANTED, **more})

    async def there(self) -> list[dict]:
        return (await self.ask("GET")).json()["phones"]


def through(connection, scenario):
    async def run():
        pool = await the_apis_own_pool(connection)
        app = FastAPI()
        app.state.limiter = limiter
        app.include_router(route.router)
        app.dependency_overrides[get_pool] = lambda: pool
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://phones.test") as client:
                return await scenario(Page(client, "mine"), Page(client, "theirs"))
        finally:
            await pool.close()
    return asyncio.run(run())


def test_switched_on_changed_and_switched_off_and_only_by_whose_it_is(database):
    async def scenario(me, them):
        empty = (await me.ask("GET")).json()
        on = await me.on()
        again = await me.on(name="The same phone", claim=False)
        phone = f"/{on.json()['phone_id']}"
        seen = (await me.ask("GET")).json()
        strangers = [await them.ask("PUT", phone, **WANTED), await them.ask("DELETE", phone), await them.ask("POST", phone + "/test"),
                     await them.ask("POST", "/off", push_address=CHROME)]
        theirs, still = await them.there(), await me.there()
        changed = await me.ask("PUT", phone, name=" New \t name ", carrier=False, claim=True, says_little=True)
        off = await me.ask("DELETE", phone)
        return empty, on, again, seen, strangers, theirs, still, changed, off, await me.there(), (await me.ask("DELETE", phone)).status_code

    empty, on, again, seen, strangers, theirs, still, changed, off, after, twice = through(database, scenario)
    assert empty == {"ready": True, "site_key": push.text64(push.public_half(push.site_key())), "phones": []}
    assert on.status_code == 200 and on.headers["Cache-Control"] == "private, no-store"
    assert on.json() == {**WANTED, "phone_id": on.json()["phone_id"], "added_at": on.json()["added_at"], "reached_at": None, "signed_in": True,
                         "through": "Google", "known_by": hashlib.sha256(CHROME.encode()).hexdigest()}
    assert again.json() == {**on.json(), "name": "The same phone", "claim": False} == seen["phones"][0] and len(seen["phones"]) == 1
    assert [one.status_code for one in strangers] == [404, 404, 404, 204] and theirs == [] and still == seen["phones"]
    assert changed.json() == {**on.json(), "name": "New name", "carrier": False, "says_little": True}
    assert (off.status_code, after, twice) == (204, [], 404)
    for answer in (on, again, changed):
        assert CHROME not in answer.text and KEYS["phone_secret"] not in answer.text and KEYS["phone_key"] not in answer.text


def test_what_fell_due_before_it_was_switched_on_or_changed_is_not_told(database, companies):
    a_jump(database, MINE, ONE, NOW - 10 * MINUTE)
    a_jump(database, THEIRS, OTHER, NOW - 10 * MINUTE)
    a_phone(database, THEIRS, FIREFOX, carrier=False)

    async def scenario(me, them):
        await me.on()
        await them.ask("PUT", f"/{(await them.there())[0]['phone_id']}", **WANTED)
    through(database, scenario)
    assert passes(database, datetime.now(timezone.utc), each=companies.said) == [[]]


def test_a_phone_is_whose_who_switched_it_on_last_and_there_is_a_most(database):
    async def scenario(me, them):
        await me.on()
        await them.on(name="Mine now")
        moved = await me.there(), [one["name"] for one in await them.there()]
        many = [(await me.on(f"{CHROME}-{number}")).status_code for number in range(phones.MOST + 1)]
        same = (await me.on(f"{CHROME}-0")).status_code
        await me.ask("POST", "/off", push_address=f"{CHROME}-0")
        return moved, many, same, len(await me.there())

    moved, many, same, left = through(database, scenario)
    assert moved == ([], ["Mine now"]) and many == [200] * phones.MOST + [409] and (same, left) == (200, phones.MOST - 1)


@pytest.mark.parametrize("wrong", [
    {"address": "https://192.168.1.1/x"}, {"address": "http://fcm.googleapis.com/x"}, {"address": "https://wns2-am3p.notify.windows.com/w/x"},
    {"address": "https://fcm.googleapis.com@router.local/x"}, {"phone_key": "AAAA"}, {"phone_key": "not a key"},
    {"phone_secret": EXAMPLE["phone_key"]}, {"name": "\x00"}, {"name": "x" * 61}, {"owner_account_id": str(THEIRS)}, {"carrier": None}])
def test_what_no_phone_sends_is_refused_and_nothing_is_kept(database, wrong):
    async def scenario(me, them):
        return (await me.on(**wrong)).status_code, await me.there()
    assert through(database, scenario) == (422, [])


def test_the_test_says_what_became_of_it(database, companies):
    async def scenario(me, them):
        phone = f"/{(await me.on(carrier=False, claim=False)).json()['phone_id']}/test"
        found = []
        for status in (201, 503, 403, 410, 410):
            companies.answers[CHROME] = status
            answer = await me.ask("POST", phone)
            found.append((answer.status_code, answer.json().get("outcome"), answer.json().get("mark")))
            if status == 201:
                assert (await me.there())[0]["reached_at"]
        return found, await me.there()

    found, there = through(database, scenario)
    assert [one[:2] for one in found] == [(200, "taken"), (200, "later"), (200, "refused"), (200, "gone"), (404, None)] and there == []
    assert companies.got == [(CHROME, {"says": "A test from ED-Finder. It works.", "opens": "/account", "mark": found[0][2]})]


@pytest.mark.parametrize("missing", ["the key", "the table"])
def test_before_the_table_or_the_key_the_page_is_told_and_nothing_fails(database, site_key, missing):
    a_phone(database, MINE, CHROME)
    if missing == "the key":
        site_key.unlink()
    else:
        database.execute(f"DROP TABLE {TABLE}")

    async def scenario(me, them):
        nobody = uuid.uuid4()
        return ((await me.ask("GET")).json(), (await me.on(FIREFOX)).status_code, (await me.ask("PUT", f"/{nobody}", **WANTED)).status_code,
                (await me.ask("POST", f"/{nobody}/test")).status_code, (await me.ask("POST", "/off", push_address=CHROME)).status_code,
                (await me.ask("POST", "/here", push_address=FIREFOX)).status_code, (await me.ask("DELETE", f"/{nobody}")).status_code)
    assert through(database, scenario) == ({"ready": False, "site_key": None, "phones": []}, 503, 503, 503, 204, 204, 404)


def test_only_from_the_sites_own_pages(database):
    phone = a_phone(database, MINE, CHROME)

    async def scenario(me, them):
        found = []
        for origin in (None, "https://example.org"):
            page = Page(me.client, "mine", origin)
            found += [(await one).status_code for one in (
                page.on(FIREFOX), page.ask("PUT", f"/{phone}", **WANTED), page.ask("DELETE", f"/{phone}"),
                page.ask("POST", f"/{phone}/test"), page.ask("POST", "/off", push_address=CHROME),
                page.ask("POST", "/here", push_address=CHROME))]
        return found, len(await me.there())
    assert through(database, scenario) == ([403] * 12, 1)


# -- who is told nothing any more ------------------------------------------------------------


def test_a_phone_goes_with_the_sign_in_it_has(database):
    first, later = NOW - 9 * DAY, NOW - DAY
    was, changed, again = (a_session(database, MINE, began) for began in (first, first, later))
    # The other member signed in at the same moment, on another phone.
    other = a_session(database, THEIRS, later)

    def moments():
        return dict(database.execute(f"SELECT push_address, signed_in_at FROM {TABLE}").fetchall())

    async def scenario(me, them):
        found = []
        on = Page(me.client, "mine", session=was)
        await on.on()
        await on.on(FIREFOX)
        await Page(me.client, "theirs", session=other).on(IPHONE)
        found.append(moments())
        # The key has been changed: the same sign-in. Then they have signed in anew, on the one phone.
        for session in (changed, again):
            assert (await Page(me.client, "mine", session=session).ask("POST", "/here", push_address=CHROME)).status_code == 204
            found.append(moments())
        # A phone without messages is only told that.
        assert (await on.ask("POST", "/here", push_address=CHROME + "-new")).status_code == 204
        return found

    found = through(database, scenario)
    assert found[0] == found[1] == {CHROME: first, FIREFOX: first, IPHONE: later}
    assert found[2] == moments() == {CHROME: later, FIREFOX: first, IPHONE: later}

    async def end(account, moment):
        pool = await the_apis_own_pool(database)
        try:
            async with pool.acquire() as conn:
                await phones.forget_sign_in(conn, account, moment)
        finally:
            await pool.close()
    asyncio.run(end(MINE, later))
    assert moments() == {FIREFOX: first, IPHONE: later}
    asyncio.run(end(MINE, first))
    assert moments() == {IPHONE: later}


@pytest.mark.parametrize("sign_in, told", [
    ("as it was", True), ("its key has been changed", True), ("signed out", False),
    ("not used for too long", False), ("too old", False), ("only another one is left", False)])
def test_a_phone_whose_sign_in_is_over_is_told_nothing_until_there_is_one_again(database, companies, sign_in, told):
    began = NOW - 40 * DAY
    a_phone(database, MINE, CHROME, signed_in=began)
    # Beside it they are signed in on another device, by the sign-in that every member has here.
    session = None if sign_in == "only another one is left" else a_session(database, MINE, began)
    change = {
        "its key has been changed": "session_state = 'ROTATED', rotated_at = now(), revocation_reason = 'rotated', "
                                    "rotated_to_session_id = %s",
        "signed out": "session_state = 'REVOKED', revoked_at = now(), revocation_reason = 'logout'",
        "not used for too long": "token_issued_at = created_at, last_seen_at = created_at, idle_expires_at = now() - interval '1 hour', "
                                 "recent_auth_expires_at = created_at + interval '1 hour'",
        "too old": "token_issued_at = created_at, last_seen_at = created_at, idle_expires_at = now() - interval '1 hour', "
                   "absolute_expires_at = now() - interval '1 hour', recent_auth_expires_at = created_at + interval '1 hour'",
    }.get(sign_in)
    if change:
        newer = [a_session(database, MINE, began)] if "%s" in change else []
        database.execute(f"UPDATE v3_identity.session SET {change} WHERE session_id = %s", (*newer, session))
    a_jump(database, MINE, ONE, NOW - 5 * MINUTE)
    assert passes(database, NOW, each=companies.said) == [[(CHROME, CAN_JUMP)] if told else []]
    if not told:
        # Its row is there still: signed in again on that phone, it goes on, and what is not too old yet is told.
        anew = a_session(database, MINE, NOW - MINUTE)

        async def scenario(me, them):
            shown = [one["signed_in"] for one in await me.there()]
            await Page(me.client, "mine", session=anew).ask("POST", "/here", push_address=CHROME)
            return shown + [one["signed_in"] for one in await me.there()]
        assert through(database, scenario) == [False, True]
        assert passes(database, NOW + MINUTE, each=companies.said) == [[(CHROME, CAN_JUMP)]]


def test_a_phone_that_nobody_has_been_signed_in_on_for_long_is_cleared_away(database, companies):
    long_ago, not_so_long = NOW - 181 * DAY, NOW - 179 * DAY
    a_phone(database, MINE, CHROME, signed_in=long_ago)
    a_phone(database, MINE, FIREFOX, signed_in=not_so_long)
    # An old one that is still good, should the most days ever be more.
    a_session(database, THEIRS, long_ago)
    a_phone(database, THEIRS, IPHONE, signed_in=long_ago)
    passes(database, NOW)
    assert {one for (one,) in database.execute(f"SELECT push_address FROM {TABLE}")} == {FIREFOX, IPHONE}


def test_somebody_else_on_the_phone_ends_the_messages_of_who_was_there_before(database, companies):
    a_phone(database, MINE, CHROME)
    a_phone(database, MINE, FIREFOX)

    async def scenario(me, them):
        await them.ask("POST", "/here", push_address=CHROME)
        return await them.there(), len(await me.there())
    # They have none for it: they have not pressed On.
    assert through(database, scenario) == ([], 1)
    a_jump(database, MINE, ONE, NOW - 5 * MINUTE)
    assert passes(database, NOW, each=companies.said) == [[(FIREFOX, CAN_JUMP)]]


@pytest.mark.parametrize("table_there", [True, False])
def test_with_every_session_ended_the_phones_are_off(database, table_there):
    """Sign out everywhere, and access stopped: both end every session (members.py)."""
    a_phone(database, MINE, CHROME)
    a_phone(database, THEIRS, FIREFOX)
    if not table_there:
        database.execute(f"DROP TABLE {TABLE}")

    async def run():
        pool = await the_apis_own_pool(database)
        try:
            async with pool.acquire() as conn, conn.transaction():
                await members.end_sessions(conn, MINE, "signed_out_everywhere")
        finally:
            await pool.close()
    asyncio.run(run())
    if table_there:
        assert database.execute(f"SELECT owner_account_id FROM {TABLE}").fetchall() == [(THEIRS,)]
