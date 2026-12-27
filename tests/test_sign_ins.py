"""Where a member is signed in, and ending one of them (routers/sign_ins.py).

What must hold: a member sees their own sign-ins and nobody else's, and ends their
own and nobody else's; one that is ended is out at its next question, also where
its key was changed since the page was opened, or is being changed at that moment;
and a phone that is signed out gets no more messages.

Through the running API's own app and its real cookies, as tests/test_invites.py.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
import os
import uuid

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://sign-ins-test.invalid")

from edfinder_api import auth, state  # noqa: E402
from edfinder_api.phones import phones  # noqa: E402
from edfinder_api.routers import sign_ins  # noqa: E402
from tests.test_carrier_link import frontier  # noqa: E402,F401
from tests.test_invites import (  # noqa: E402,F401
    AUTH, ONE, OWNER, KEY, TWO, a_member, account_of, audited, database, invites_database, let_time_pass, minute, the_owner,
    through)

SIGN_INS = AUTH + "/sign-ins"
pytestmark = pytest.mark.db


async def listed(browser) -> list[dict]:
    answer = await browser.ask("GET", SIGN_INS)
    assert answer.status_code == 200, answer.text
    assert answer.headers["cache-control"] == "private, no-store"
    return answer.json()


async def signed_in_again(open_browser, number: str = ONE):
    browser = open_browser()
    await browser.sign_in(number)
    return browser


async def end(browser, one: dict | str, **more) -> int:
    return (await browser.ask("DELETE", f"{SIGN_INS}/{one if isinstance(one, str) else one['sign_in_id']}", **more)).status_code


def test_a_member_sees_each_of_theirs_and_ends_one(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        here = await a_member(owner, open_browser)
        phone = await signed_in_again(open_browser)
        # Both signed in nine days ago and were here last two days ago; and now ``here`` is again.
        let_time_pass(database, ONE, "7 days", "created_at", "last_authenticated_at", "recent_auth_expires_at")
        let_time_pass(database, ONE, "2 days", "created_at", "token_issued_at", "last_seen_at", "last_authenticated_at",
                      "recent_auth_expires_at")
        here_again = await signed_in_again(open_browser)
        before = await listed(here_again)
        await here.ask("GET", AUTH + "/commanders")
        after = await listed(here_again)
        ended = await end(here_again, after[2])
        again = await end(here_again, after[2])
        return dict(before=before, after=after, ended=(ended, again), left=await listed(here_again),
                    in_=[await one.who() is not None for one in (here_again, here, phone, owner)])

    said = through(database, frontier, scenario)
    assert [one["this_browser"] for one in said["before"]] == [True, False, False]
    # When it began and when it was here last, and nothing else: no device, no address.
    assert {name for one in said["before"] for name in one} == {"sign_in_id", "signed_in_at", "last_visit_at", "this_browser"}
    now = datetime.now(timezone.utc)

    def ago(one: dict, what: str) -> int:
        return round((now - datetime.fromisoformat(one[what])) / timedelta(days=1))
    assert [(ago(one, "signed_in_at"), ago(one, "last_visit_at")) for one in said["after"]] == [(0, 0), (9, 0), (9, 2)]
    assert said["ended"] == (204, 404) and len(said["left"]) == 2
    assert said["in_"] == [True, True, False, True]
    assert audited(database, account_of(database, ONE)).count("session.signed_out_elsewhere") == 1


def test_nobody_sees_or_ends_anothers(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        one, two = await a_member(owner, open_browser), await a_member(owner, open_browser, TWO)
        (theirs,) = await listed(two)
        visitor = open_browser()
        return dict(
            seen=[len(await listed(browser)) for browser in (one, two, owner)],
            ended=[await end(browser, theirs) for browser in (one, owner, visitor)],
            made_up=await end(one, str(uuid.uuid4())),
            visitor=(await visitor.ask("GET", SIGN_INS)).status_code,
            another_site=[await end(two, theirs, origin=origin) for origin in ("https://evil.invalid", None)],
            in_=await two.who() is not None)

    assert through(database, frontier, scenario) == dict(
        seen=[1, 1, 1], ended=[404, 404, 401], made_up=404, visitor=401, another_site=[403, 403], in_=True)


def test_the_messages_of_a_phone_end_with_its_sign_in_and_no_others(database, frontier, minute):  # noqa: F811
    wanted = phones.Wanted(name="A phone", carrier=True, claim=True, says_little=False)

    async def scenario(open_browser):
        lost = await a_member(await the_owner(open_browser), open_browser)
        kept = await signed_in_again(open_browser)
        async with state.get_pool_singleton().acquire() as conn:
            for browser, address in ((lost, "lost"), (kept, "kept")):
                await phones.switch_on(
                    conn, uuid.UUID((await listed(browser))[0]["sign_in_id"]), account_of(database, ONE),
                    f"https://updates.push.services.mozilla.com/wpush/v2/{address}", b"\x04" + bytes(64), bytes(16), wanted)
        here = await signed_in_again(open_browser)
        # The phones were used since: their keys are others now.
        let_time_pass(database, ONE, "61 minutes", "token_issued_at", "created_at", "last_authenticated_at", "recent_auth_expires_at")
        database.execute("UPDATE v3_private.member_phone SET signed_in_at = signed_in_at - interval '61 minutes'")
        first = lost.cookies[KEY]
        assert await lost.who() is not None and lost.cookies[KEY] != first
        async with state.get_pool_singleton().acquire() as conn:
            before = {one.push_address[-4:]: one.signed_in_at for one in await phones.of_member(conn, account_of(database, ONE))}
            (gone,) = [one for one in await listed(here) if datetime.fromisoformat(one["signed_in_at"]) == before["lost"]]
            said = await end(here, gone)
            return sorted(before), said, [one.push_address[-4:] for one in await phones.of_member(conn, account_of(database, ONE))]

    assert through(database, frontier, scenario, pool_size=4) == (["kept", "lost"], 204, ["kept"])


def test_this_browser_is_known_though_its_key_was_changed_since_it_was_looked_at_who_asks(database, frontier, minute):  # noqa: F811
    async def scenario(open_browser):
        here = await a_member(await the_owner(open_browser), open_browser)
        await signed_in_again(open_browser)
        let_time_pass(database, ONE, "61 minutes", "created_at", "token_issued_at", "last_authenticated_at", "recent_auth_expires_at")
        looked_at = await auth.load_session(state.get_pool_singleton(), here.cookies[KEY])
        assert looked_at is not None and await here.who() is not None
        return looked_at.user, await sign_ins.list_sign_ins(looked_at.user, state.get_pool_singleton())

    user, said = through(database, frontier, scenario)
    assert [one.this_browser for one in said] == [True, False]
    assert said[0].sign_in_id != user.session_id, "the key was not changed, so this tried nothing"


def test_one_that_ran_out_is_not_listed(database, frontier):  # noqa: F811
    async def scenario(open_browser):
        owner = await the_owner(open_browser)
        await a_member(owner, open_browser)
        let_time_pass(database, ONE, "31 days", "created_at", "token_issued_at", "last_seen_at", "idle_expires_at",
                      "last_authenticated_at", "recent_auth_expires_at")
        return await listed(await signed_in_again(open_browser))

    assert [one["this_browser"] for one in through(database, frontier, scenario)] == [True]


@pytest.mark.parametrize("at_that_moment", [False, True])
def test_a_browser_is_out_though_its_key_was_changed_since(database, frontier, minute, monkeypatch, at_that_moment):  # noqa: F811
    """The page with the list is open, and meanwhile the phone is used: its key is another by then."""
    async def scenario(open_browser):
        phone = await a_member(await the_owner(open_browser), open_browser)
        let_time_pass(database, ONE, "61 minutes", "created_at", "token_issued_at", "last_authenticated_at", "recent_auth_expires_at")
        here = await signed_in_again(open_browser)
        the_phone, first = (await listed(here))[1], phone.cookies[KEY]
        written, go_on, write = asyncio.Event(), asyncio.Event(), auth.write_security_audit_event

        async def held(conn, *, event_type, **more):
            if event_type == "session.rotated":
                written.set()
                await go_on.wait()
            await write(conn, event_type=event_type, **more)
        monkeypatch.setattr(auth, "write_security_audit_event", held)
        opens = asyncio.create_task(phone.who())
        await written.wait()
        if not at_that_moment:
            go_on.set()
            await opens
        ends = asyncio.create_task(end(here, the_phone))
        waits = not (await asyncio.wait({ends}, timeout=1))[0]
        go_on.set()
        said = await ends
        await opens
        return waits, said, phone.cookies[KEY] != first, await phone.who(), await here.who() is not None

    assert through(database, frontier, scenario, pool_size=4) == (at_that_moment, 204, True, None, True)
