"""What has changed of a member's (edfinder_api/changes.py) and the address an open
page asks for it (routers/changes.py).

IF THE FIRST TEST FAILS FOR AN ADDRESS YOU ADDED: it takes something from a member,
and does not say what of theirs is another then. Put ``@changes.says(...)`` right
over it, or ``changes.tell(...)`` after the commit where that depends on what was
sent; a page that is left open shows the old state otherwise. Only one that changes
nothing any page shows belongs on the list below.

The tests that need a database go through the plugin's own addresses, and run in CI.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import inspect
import logging
import os
from pathlib import Path
import re
from types import SimpleNamespace
import uuid

from fastapi import FastAPI, HTTPException, Request
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://changes-test.invalid")

from edfinder_api import auth, changes, playing, request_logging  # noqa: E402
from edfinder_api.haul import carrier_runner  # noqa: E402
from edfinder_api.journal.event_contract import JOURNAL_EVENT_ALLOWLIST  # noqa: E402
from edfinder_api.routers import changes as route  # noqa: E402
from tests.test_haul_sharing import (  # noqa: E402,F401
    ACCOUNTS, FIDS, UNSHARED, database, events_database, run, shared_database)
from tests.test_plugin_journal import asked, journal_database, taken, through_the_addresses  # noqa: E402,F401
from tests.test_plugin_journal import MINE as JOURNALIST, database as with_journals  # noqa: E402,F401
from tests.test_plugin_tracker import depot_lists  # noqa: E402
from tests.test_signed_in_check import ADDRESSES  # noqa: E402

THE_PAGES_LIST = Path(__file__).resolve().parents[1] / "apps/web/src/lib/api/pulse.ts"
THE_WEB_SERVER = Path(__file__).resolve().parents[1] / "apps/web/nginx/default.conf.template"
ONE, TWO = uuid.uuid4(), uuid.uuid4()

NOTHING = {
    # A question that does not fit an address.
    "POST /api/find/economy": "Find",
    "POST /api/find/economy/system/{id64}": "one system's economies, by the slots they counted",
    "POST /api/v1/can-claim": "whether systems can be claimed",
    "POST /api/v1/plan/evaluate": "works a plan out",
    "POST /api/v1/plan/sell": "works a plan out",
    "POST /api/v1/plan/propose": "works a plan out",
    "POST /api/v1/plan/body": "what a body could have",
    "POST /api/v1/my-plans/read": "gives plans",
    "POST /api/v1/journal/systems/history": "what they did in some systems",
    "POST /api/v1/plugin/targets": "the next target",
    "POST /api/v1/plugin/tracker": "what is still to deliver",
    # Signing in and out: the page that does it loads anew.
    "POST /api/v1/auth/frontier/invite": "goes to Frontier",
    "POST /api/v1/auth/frontier/link": "goes to Frontier; the way back says it",
    "POST /api/v1/auth/frontier/carrier": "goes to Frontier; the way back says it",
    "POST /api/v1/auth/logout": "ends the asker's own session",
    "POST /api/v1/auth/logout/everywhere": "ends their sessions, which each page is told by the 401",
    "DELETE /api/v1/auth/sign-ins/{sign_in_id}": "ends one of their sessions, which its pages are told by the 401",
    "POST /api/v1/auth/owner/claim": "once in the life of a site",
    # Seen on the owner's own page of members alone, which reads itself again.
    "POST /api/v1/members/invites": "an invite",
    "DELETE /api/v1/members/invites/{invite_id}": "an invite",
    # Seen where it is done, and nowhere else.
    "POST /api/v1/phones": "messages on this phone, on Account",
    "POST /api/v1/phones/here": "the site is open on this phone",
    "POST /api/v1/phones/off": "the phone itself, as it signs out",
    "PUT /api/v1/phones/{phone_id}": "which messages, on Account",
    "DELETE /api/v1/phones/{phone_id}": "no more messages on it, on Account",
    "POST /api/v1/phones/{phone_id}/test": "a message to look for on the phone",
    "POST /api/v1/last-visit": "that they are on the front page",
    "POST /api/v1/journal/galaxy-contributions/imports/{import_id}": "offers facts of an upload to the galaxy",
    "POST /api/v1/journal/galaxy-contributions/{contribution_id}/withdraw": "takes them back",
}
# These two are answers of Frontier's to a browser, and write all the same.
WRITES = {name for name in ADDRESSES if not name.startswith("GET ")} | {
    "GET /api/v1/auth/frontier/callback", "GET /api/auth/frontier/callback"}


def own_code(name: str) -> str:
    """An address's own code, with that of the helpers in its file that it calls."""
    code = inspect.unwrap(ADDRESSES[name].endpoint)
    source, file = inspect.getsource(code), inspect.getmodule(code)
    return source + "".join(
        inspect.getsource(one) for called, one in vars(file).items()
        if inspect.isfunction(one) and one.__module__ == file.__name__ and one is not code
        and re.search(rf"\b{re.escape(called)}\(", source))


def told(code: str) -> set[str]:
    """The kinds that are named in it, as what it tells."""
    if not re.search(r"\bchanges\.(says|tell|tell_everybody)\(", code):
        return set()
    return {value for name in re.findall(r"\bchanges\.([A-Z_]+)\b", code)
            for value in ([getattr(changes, name)] if name != "EVERY_KIND" else changes.EVERY_KIND)}


@pytest.fixture(autouse=True)
def nothing_told_yet(monkeypatch):
    monkeypatch.setattr(changes, "_counts", {})
    monkeypatch.setattr(changes, "_everybodys", changes.Counter())
    monkeypatch.setattr(auth, "_lately", {})


# -- every address says it ------------------------------------------------------------------


@pytest.mark.parametrize("name", sorted(WRITES))
def test_an_address_that_changes_something_says_what(name):
    kinds = told(own_code(name))
    assert (name in NOTHING) != bool(kinds), f"{name}: see the top of this file"
    assert kinds <= changes.KINDS.keys()


def test_the_list_of_those_that_change_nothing_is_no_longer_than_it_has_to_be():
    assert not NOTHING.keys() - WRITES, "take these off the list: they are not there any more"


def test_each_kind_is_told_by_somebody_and_known_to_the_page():
    everywhere = set().union(*(told(own_code(name)) for name in WRITES - {
        "DELETE /api/v1/auth/identities/{external_identity_id}", "GET /api/v1/auth/frontier/callback",
        "GET /api/auth/frontier/callback"}))
    assert everywhere == changes.KINDS.keys()
    on_the_page = re.search(r"KINDS = \[(.*?)\] as const", THE_PAGES_LIST.read_text(encoding="utf-8"), re.S)
    assert re.findall(r"'(\w+)'", on_the_page[1]) == list(changes.KINDS)


def test_lines_of_a_journal_say_what_they_change():
    kinds = {line: changes.by_journal([line]) for line in JOURNAL_EVENT_ALLOWLIST}
    assert all({changes.PLACE, changes.FLOWN} <= one for one in kinds.values())
    assert {line for line, one in kinds.items() if changes.SOLD in one} == {
        "SellOrganicData", "SellExplorationData", "MultiSellExplorationData", "Died", "Resurrect", "Statistics"}
    assert {line for line, one in kinds.items() if changes.CARRIERS in one} == {"CarrierJump"}


# -- the counters ---------------------------------------------------------------------------


def test_each_member_has_their_own_counters_and_what_all_are_told_counts_for_each():
    changes.tell(ONE, changes.HAUL, changes.PLACE)
    changes.tell(ONE, changes.HAUL)
    assert changes.of(ONE).counts == {"haul": 2, "place": 1} and changes.of(TWO).counts == {}
    changes.tell_everybody(changes.HAUL)
    assert changes.of(ONE).counts == {"haul": 3, "place": 1} and changes.of(TWO).counts == {"haul": 1}
    assert changes.of(ONE).start == changes.of(TWO).start == changes.START


def says_for(member, code, **how) -> dict[str, int]:
    """Runs an address that says it changes marks, asked by ``member``."""
    request = SimpleNamespace(state=SimpleNamespace())

    async def address(request):
        if member:
            request.state.member = member
        return await code()
    try:
        asyncio.run(changes.says(changes.MARKS, **how)(address)(request=request))
    except HTTPException:
        pass
    return changes.of(ONE).counts


def test_it_is_told_once_the_address_is_done_and_not_before():
    seen = []

    async def address():
        seen.append(changes.of(ONE).counts)
    assert says_for(ONE, address) == {"marks": 1} and seen == [{}]


def test_part_of_what_ends_in_an_error_may_have_been_kept_and_is_told_too():
    async def refused():
        raise HTTPException(429, "Import paused")
    assert says_for(ONE, refused) == {"marks": 1}
    # Nobody was let in: nothing was changed, for nobody.
    assert says_for(None, refused) == {"marks": 1}


def test_what_others_see_is_told_to_everybody_and_only_by_a_member():
    async def done():
        return None
    assert says_for(None, done, everybody=True) == {}
    assert says_for(TWO, done, everybody=True) == {"marks": 1}


def test_an_address_that_cannot_know_whose_it_is_does_not_start():
    async def address(pool):
        return pool
    with pytest.raises(TypeError, match="takes no request"):
        changes.says(changes.MARKS)(address)


# -- the address ----------------------------------------------------------------------------


@pytest.fixture
def site(monkeypatch):
    """``site.ask(cookie)``: the answer; ``site.looked_up``: how often who that is
    was asked of the database; ``site.sessions``: who is signed in, by cookie."""
    looked_up, sessions, clock = [], {"mine": ONE, "theirs": TWO}, SimpleNamespace(now=1000.0)

    async def load_session(_pool, token, *, rotate=False, asked_from=''):
        looked_up.append(token)
        account, now = sessions.get(token), datetime.now(timezone.utc)
        return account and auth.SessionAuthentication(
            user=auth.AuthenticatedUser(account_id=account, commander_name=None, is_owner=False,
                                        recent_auth_at=now, session_id=uuid.uuid4()),
            rotated_token=None, absolute_expires_at=now)
    monkeypatch.setattr(auth, "load_session", load_session)
    monkeypatch.setattr(auth, "get_pool_singleton", lambda: object())
    monkeypatch.setattr(auth, "time", SimpleNamespace(monotonic=lambda: clock.now))
    app = FastAPI()
    app.include_router(route.router)

    @app.get("/another")
    async def another(request: Request) -> bool:
        return await auth.get_request_user(request) is not None

    def ask(cookie=None, shown_for=None, path="/api/v1/changes") -> httpx.Response:
        async def one():
            headers = {"X-Signed-In-As": str(shown_for)} if shown_for else {}
            if cookie:
                headers["Cookie"] = f"{auth.settings.auth_session_cookie_name}={cookie}"
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://site.test") as client:
                return await client.get(path, headers=headers)
        return asyncio.run(one())
    return SimpleNamespace(ask=ask, looked_up=looked_up, sessions=sessions, clock=clock)


def test_it_gives_the_members_own_counters_and_is_kept_by_nobody_on_the_way(site):
    changes.tell(ONE, changes.HAUL)
    mine, theirs = site.ask("mine", ONE), site.ask("theirs", TWO)
    assert mine.json() == {"start": changes.START, "counts": {"haul": 1}, "playing": ""}
    assert theirs.json() == {"start": changes.START, "counts": {}, "playing": ""}
    assert mine.headers["Cache-Control"] == "private, no-store"


def test_it_says_who_is_playing_and_that_they_are_not_once_time_has_passed(site, monkeypatch):
    now = datetime(2026, 12, 24, 20, 0, tzinfo=timezone.utc)
    monkeypatch.setattr(playing, "_seats", {})
    monkeypatch.setattr(playing, "_flying", {})
    monkeypatch.setattr(playing, "_now", lambda: now)
    playing.asked(uuid.uuid4(), ONE, "F1", True)
    said = site.ask("mine", ONE).json()["playing"]
    assert said and site.ask("mine", ONE).json()["playing"] == said and site.ask("theirs", TWO).json()["playing"] == ""
    now += playing.HOLDS
    assert site.ask("mine", ONE).json()["playing"] == ""


def test_an_hour_of_asking_takes_a_look_at_the_database_once_a_minute(site):
    for _ in range(240):
        assert site.ask("mine", ONE).status_code == 200
        site.clock.now += 15
    assert len(site.looked_up) == 60


def test_a_sign_in_that_has_ended_is_told_within_a_minute_and_at_once_when_anything_else_was_asked(site):
    assert site.ask("mine", ONE).status_code == 200
    del site.sessions["mine"]
    site.clock.now += 45
    assert site.ask("mine", ONE).status_code == 200
    site.clock.now += 15
    assert site.ask("mine", ONE).status_code == 401
    site.sessions["mine"] = ONE
    assert site.ask("mine", ONE).status_code == 200
    del site.sessions["mine"]
    assert site.ask("mine", ONE, "/another").json() is False
    assert site.ask("mine", ONE).status_code == 401
    # Signed out here: the browser has no cookie any more.
    assert site.ask(None, ONE).status_code == 401


def test_a_page_of_another_member_is_told_so_and_never_the_counters(site):
    changes.tell(TWO, changes.PLACE)
    assert site.ask("mine", ONE).status_code == 200
    # The other one signs in in this browser. Both cookies are known by now.
    assert site.ask("theirs", TWO).json()["counts"] == {"place": 1}
    refused = site.ask("theirs", ONE)
    assert refused.status_code == 403 and refused.headers["X-Signed-In-As"] == "somebody-else"
    assert "counts" not in refused.text


def test_every_other_address_asks_the_database_each_time(site):
    for _ in range(3):
        site.ask("mine", ONE, "/another")
    assert len(site.looked_up) == 3
    here = Path(route.__file__).parents[1]
    assert [path.name for path in here.rglob("*.py") if "lately=True" in path.read_text(encoding="utf-8")] == ["changes.py"]


def test_an_answered_one_is_not_a_line_in_the_log_and_any_other_is():
    def kept(path: str, status: int) -> bool:
        return request_logging.FrontierOAuthAccessLogFilter().filter(logging.LogRecord(
            "uvicorn.access", logging.INFO, __file__, 1, '%s - "%s %s HTTP/%s" %d',
            ("10.0.0.1:5000", "GET", path, "1.1", status), None))
    address = next(name for name in ADDRESSES if "/changes" in name).removeprefix("GET ")
    assert [kept(address, 200), kept(address, 401), kept(address, 500), kept("/api/v1/haul", 200)] == [
        False, True, True, True]
    assert f'"200 {address}"' in THE_WEB_SERVER.read_text(encoding="utf-8")


# -- what comes by itself -------------------------------------------------------------------


@pytest.mark.parametrize("breaks", [False, True])
def test_frontiers_list_of_a_carrier_is_told_however_the_reading_ended(monkeypatch, breaks):
    async def yes(*_):
        return True

    async def claim(_):
        return {"account_id": ONE, "journal_fid": "F1"}

    async def read(self, row):
        assert changes.of(ONE).counts == {}
        if breaks:
            raise RuntimeError("cut off")
        return carrier_runner.KEPT

    class Pool:
        def acquire(self):
            return self

        async def __aenter__(self):
            return None

        async def __aexit__(self, *_):
            return None
    monkeypatch.setattr(carrier_runner.lock, "lock_works", lambda: True)
    monkeypatch.setattr(carrier_runner.lock, "ready", yes)
    monkeypatch.setattr(carrier_runner, "_claim", claim)
    monkeypatch.setattr(carrier_runner.CarrierReader, "_read", read)
    monkeypatch.setattr(carrier_runner.CarrierReader, "_wanted_again", yes)
    reader = carrier_runner.CarrierReader(Pool())
    if breaks:
        with pytest.raises(RuntimeError):
            asyncio.run(reader.read_one())
    else:
        asyncio.run(reader.read_one())
    assert changes.of(ONE).counts == {"haul": 1, "carriers": 1}


def test_a_delivery_is_told_and_to_a_friend_only_where_the_build_is_shared(shared_database):  # noqa: F811
    def counts() -> dict[str, int]:
        return {who: changes.of(account).counts.get(changes.HAUL, 0) for who, account in ACCOUNTS.items()}

    async def scenario(site):
        await site.begin()
        seen = [counts()]
        # The same list again a little later: nothing was delivered.
        await site.docks("mine", "2025-04-11T10:00:09Z")
        seen.append(counts())
        await site.share({"add": "Test Commander Two"})
        seen.append(counts())
        await site.docks("mine", "2025-04-11T12:00:00Z")
        seen.append(counts())
        await site.docks("mine", "2025-04-11T12:30:00Z", depot_lists()[1], UNSHARED)
        seen.append(counts())
        return seen

    first, same, shared, delivered, unshared = run(shared_database, scenario)
    assert first["mine"] > 0 and first["friend"] == first["other"] == 0
    assert same == first
    assert shared["friend"] == first["friend"] + 1
    assert delivered["friend"] == shared["friend"] + 1 and delivered["mine"] > shared["mine"]
    assert unshared["friend"] == delivered["friend"] and unshared["mine"] > delivered["mine"]


def test_a_sale_and_a_death_are_told_once_with_what_was_flown(with_journals):
    async def scenario(client, key):
        await taken(client, key, asked())
        new = changes.of(JOURNALIST).counts
        await taken(client, key, asked())
        return new, changes.of(JOURNALIST).counts

    new, again = through_the_addresses(with_journals, scenario)
    assert new == {"place": 1, "flown": 1, "sold": 1, "pcs": 1} | ({"carriers": 1} if "carriers" in new else {})
    # Sent once more, as after an answer that was lost: only that the PC was heard.
    assert again == {**new, "place": 2, "pcs": 2}
