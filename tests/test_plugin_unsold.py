"""What the samples that a commander has not sold are worth, for the plugin that draws it over
the game: exobiology/unsold_now.py, my_samples.on_board, and the answer of
POST /api/v1/plugin/route (routers/my_route.py).

What must hold: it is the sum the Exobiology page has for that commander, and for none but the
member's own; it is worked out only where it was asked for, and again only after something that
changes it has come in; and whatever goes wrong with it, the stops are answered as ever.

The database tests go through the site's own addresses against real PostgreSQL 18 with every
migration applied, and need RATINGS_V4_VALIDATION_DATABASE_URL. The samples and the sales are
real ones, moved to other times (tests/helpers/my_journal.py).
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import uuid

import asyncpg
from fastapi import FastAPI
import httpx
import pytest

from tests import test_journal_upload as upload  # noqa: E402 (sets the API's settings first)
from tests.test_journal_upload import database, journal_database  # noqa: E402, F401
from edfinder_api import changes, playing  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.exobiology import my_samples, sell_now, to_sell, unsold_now  # noqa: E402
from edfinder_api.haul import heard, keys  # noqa: E402
from edfinder_api.journal import holes  # noqa: E402
from edfinder_api.journal.commanders import verified_commanders  # noqa: E402
from edfinder_api.journal.event_contract import EXPLORATION_READER  # noqa: E402
from edfinder_api.routers import exobiology, exobiology_samples, my_route, plugin_events, plugin_journal, v3_journal  # noqa: E402
from tests import test_flown_past as flown  # noqa: E402
from tests.helpers import my_flights as f, my_journal as j  # noqa: E402
from tests.test_journal_holes import AFTER, BEFORE  # noqa: E402
from tests.test_my_samples import WALKED_BEFORE  # noqa: E402
from tests.test_my_samples_database import SECOND_FID, SLOW, holdings, on_a_pool, of, send, site  # noqa: E402, F401

DAY = "2026-12-{:02}T12:00:00Z".format
ACCOUNT, COMMANDER = uuid.uuid4(), uuid.uuid4()
MILLION = my_samples.OnBoard(1_000_000, 1, datetime(2026, 12, 20, tzinfo=timezone.utc))


@pytest.fixture(autouse=True)
def nothing_is_known_yet(monkeypatch):
    monkeypatch.setattr(unsold_now, "_kept", {})
    monkeypatch.setattr(unsold_now, "_here", {})
    monkeypatch.setattr(unsold_now, "_sampled", type(unsold_now._sampled)())
    monkeypatch.setattr(changes, "_counts", {})


class Clock:
    now = 1000.0


@pytest.fixture
def reading(monkeypatch):
    """How often it is worked out, and what comes of it."""
    class Reading:
        times, gives = 0, MILLION
    clock = Clock()
    monkeypatch.setattr(unsold_now.time, "monotonic", lambda: clock.now)

    async def on_board(*_):
        Reading.times += 1
        if isinstance(Reading.gives, BaseException):
            raise Reading.gives
        return Reading.gives
    monkeypatch.setattr(my_samples, "on_board", on_board)
    Reading.clock = clock
    return Reading


def told(account=ACCOUNT, commander=COMMANDER):
    return asyncio.run(unsold_now.of(None, account, commander))


# -- when it is worked out ------------------------------------------------------------


def test_it_is_kept_until_something_comes_in_that_changes_it(reading):
    assert told() == told() == MILLION and reading.times == 1
    # A jump, a scan from the ship: told of all the time while they fly.
    changes.tell(ACCOUNT, changes.FLOWN, changes.PLACE)
    changes.tell(uuid.uuid4(), changes.SOLD)
    unsold_now.sampled(uuid.uuid4())
    assert told() == MILLION and reading.times == 1
    for something in (lambda: unsold_now.sampled(ACCOUNT), lambda: changes.tell(ACCOUNT, changes.SOLD)):
        before = reading.times
        something()
        assert told() == told() == MILLION and reading.times == before + 1
    reading.clock.now += unsold_now.LASTS + 1
    told()
    assert reading.times == 4
    # The other commander has a sum of their own.
    told(commander=uuid.uuid4())
    assert reading.times == 5


def test_what_comes_in_while_it_is_worked_out_is_read_the_next_time(monkeypatch):
    times = []

    async def on_board(*_):
        times.append(1)
        unsold_now.sampled(ACCOUNT) if len(times) == 1 else None
        return MILLION
    monkeypatch.setattr(my_samples, "on_board", on_board)
    told(), told(), told()
    assert len(times) == 2


@pytest.mark.parametrize("trouble", [
    asyncpg.exceptions.QueryCanceledError("canceled"), asyncpg.exceptions.UndefinedTableError("gone"),
    asyncpg.InterfaceError("closed"), ConnectionResetError(), TimeoutError(), my_samples.TooManyLines()], ids=lambda one: type(one).__name__)
def test_trouble_is_no_answer_and_is_not_tried_again_at_once(reading, trouble):
    reading.gives = trouble
    assert told() is None
    unsold_now.sampled(ACCOUNT)
    assert told() is None and reading.times == 1
    reading.clock.now += unsold_now.AFTER_TROUBLE + 1
    reading.gives = MILLION
    assert told() == MILLION


def test_it_does_not_wait_for_a_slow_one(monkeypatch):
    async def on_board(*_):
        await asyncio.sleep(20)
    monkeypatch.setattr(my_samples, "on_board", on_board)
    monkeypatch.setattr(unsold_now, "LONGEST_SECONDS", 0.05)
    assert told() is None


# -- what it is, by the database ---------------------------------------------------------


STORIES = {
    "the whole story": j.STORY,
    "a hole": {j.FIRST: [*BEFORE[:3], *AFTER], j.SECOND: [j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1), logged=False)]},
    "a hole after the samples": {j.FIRST: [*BEFORE[:3], AFTER[0]]},
    "died": {j.FIRST: [j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1)), j.changed(j.DIED, DAY(2)),
                       j.sampled("Concha Labiata", j.WU_F_A3, DAY(3), logged=False)]},
    "sold": {j.FIRST: [j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1)), j.sampled("Concha Labiata", j.WU_F_A3, DAY(1)),
                       j.sale(["Frutexa Acus"], DAY(2))]},
    "all sold, and one begun": {j.FIRST: [j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1)), j.sale(["Frutexa Acus"], DAY(2)),
                                          j.sampled("Concha Labiata", j.WU_F_A3, DAY(3), "Log")]},
    **{name: {j.FIRST: [*before, j.sampled("Frutexa Acus", j.WU_F_A2, DAY(5), logged=logged)]}
       for name, (before, logged, _) in WALKED_BEFORE.items()},
}


@pytest.mark.db
@pytest.mark.parametrize("story", STORIES.values(), ids=STORIES)
def test_it_is_what_the_page_has_for_that_commander(site, story):  # noqa: F811
    send(site, story)

    async def work(pool):
        async with pool.acquire() as one:
            mine = {row["commander_id"]: row["commander_name"] for row in await verified_commanders(one, upload.MINE)}
            return {name: await my_samples.on_board(one, upload.MINE, number, 5_000) for number, name in mine.items()}
    found, page = on_a_pool(site, work), holdings(site)
    assert len(found) == 2
    for name, one in found.items():
        shown = of(name, page)
        assert (one.worth_cr, one.samples) == (shown["samples_cr"], shown["samples_total"]), name
        assert (one.read_to and one.read_to.isoformat().replace("+00:00", "Z")) == shown["read_to"]


@pytest.mark.db
def test_a_hole_that_cannot_be_looked_for_in_time_is_no_answer(site, monkeypatch):  # noqa: F811
    send(site, {j.FIRST: [*BEFORE[:3], *AFTER]})
    monkeypatch.setattr(holes, "PLACES_SQL", SLOW)
    monkeypatch.setattr(unsold_now, "STATEMENT_TIMEOUT_MS", 200)

    async def work(pool):
        async with pool.acquire() as one:
            number = next(row["commander_id"] for row in await verified_commanders(one, upload.MINE)
                          if row["journal_fid"] == upload.MY_FID)
            # The connection goes on as if nothing had been.
            return await unsold_now.of(one, upload.MINE, number), await one.fetchval("SELECT 7")
    assert on_a_pool(site, work) == (None, 7)


# -- the plugin's own question --------------------------------------------------------------


class Plugin:
    """The plugin of the member, and the pages they have open."""

    def __init__(self, client, key, pool):
        self.client, self.bearer, self.files, self.pool = client, {"Authorization": "Bearer %s" % key}, 0, pool

    async def asks(self, fid=upload.MY_FID, **more) -> dict:
        answer = await self.client.post("/api/v1/plugin/route", headers=self.bearer, json={"fid": fid, **more})
        assert answer.status_code == 200, answer.text
        assert "unsold" in answer.json() and answer.json()["route"] is None and answer.json()["moved"] is False
        found = answer.json()["unsold"]
        # Looked at by itself, in the test of it below.
        self.sampled = found.pop("sampled") if found else None
        # And what they sampled before where they are now.
        self.before = (found.pop("before_in"), found.pop("before"), found.pop("left_before")) if found else None
        return found and {name: value for name, value in found.items()
                          if value not in (None, []) or not name.startswith(("sell_", "not_sent_"))}

    async def sends(self, *lines, fid=upload.MY_FID) -> None:
        self.files += 1
        file, events = upload.as_the_page_sends_it(list(lines), "Journal.%d.log" % self.files)
        answer = await self.client.post("/api/v1/plugin/journal", headers=self.bearer, json={
            "fid": fid, "plugin_version": "0.19.0", "reader": EXPLORATION_READER, "files": [file], "events": events})
        assert answer.status_code == 200 and answer.json()["refused"] == 0, answer.text

    async def says_nothing(self, nothing=True) -> None:
        answer = await self.client.post("/api/v1/exobiology/nothing-on-board", headers=upload.me(),
                                        json={"journal_fid": upload.MY_FID, "nothing": nothing})
        assert answer.status_code == 200, answer.text


@pytest.fixture
def through_the_plugin(site, monkeypatch):  # noqa: F811
    """``scenario(plugin, times)``: ``times`` has one more each time it is worked out."""
    async def who(request):
        # As the real check does: what an address changes is told to this member.
        request.state.member = upload.MINE
        return AuthenticatedUser(account_id=upload.MINE, commander_name=None, is_owner=False,
                                 recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    for page in (exobiology, v3_journal):
        monkeypatch.setattr(page, "get_request_user", who)
    monkeypatch.setattr(playing, "_seats", {})
    monkeypatch.setattr(playing, "_flying", {})
    limiter.reset()
    times, reads = [], my_samples.on_board

    async def counted(*args):
        times.append(1)
        return await reads(*args)
    monkeypatch.setattr(my_samples, "on_board", counted)

    def run(scenario):
        async def work(pool):
            app = FastAPI()
            app.state.limiter = limiter
            for one in (my_route, plugin_events, plugin_journal, exobiology, exobiology_samples, v3_journal):
                app.include_router(one.router)
            app.dependency_overrides[get_pool] = lambda: pool
            async with pool.acquire() as conn, conn.transaction():
                _, key = await keys.make_key(conn, upload.MINE, "gaming PC")
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://unsold.test") as client:
                return await scenario(Plugin(client, key, pool), times)
        return on_a_pool(site, work)
    yield run
    for table in ("v3_private.member_mark", "v3_private.plugin_heard", "v3_identity.plugin_key"):
        site.execute("DELETE FROM " + table)


FRUTEXA, CONCHA = (my_samples.PRICES[my_samples.species_code(j.sold_entry(name)["Species"])]["value_cr"]
                   for name in ("Frutexa Acus", "Concha Labiata"))


@pytest.mark.db
def test_it_is_told_only_where_it_is_asked_for_and_of_their_own_commanders(through_the_plugin):
    async def scenario(plugin, times):
        await plugin.sends(j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1), logged=False))
        older = await plugin.asks(), await plugin.asks(unsold=False)
        strangers = await plugin.asks(upload.THEIR_FID, unsold=True), await plugin.asks("F1000099", unsold=True), \
            await plugin.asks(None, unsold=True)
        assert times == []
        return older, strangers, await plugin.asks(unsold=True), await plugin.asks(SECOND_FID, unsold=True)

    older, strangers, mine, second = through_the_plugin(scenario)
    assert older == (None, None) and strangers == (None, None, None)
    assert mine == {"worth_cr": 5 * FRUTEXA, "samples": 1, "as_of": DAY(1)}
    # Nothing on board is an answer.
    assert second == {"worth_cr": 0, "samples": 0, "as_of": None}


@pytest.mark.db
def test_what_is_sampled_where_they_sampled_last_comes_with_it_for_the_other_pc(through_the_plugin):
    """Finished and begun, by the game's own numbers and words, and no longer once it is sold."""
    async def scenario(plugin, times):
        async def after(*lines):
            await plugin.sends(*lines)
            await plugin.asks(unsold=True)
            return [(one["system"], one["body"], one["genus"], one["species"], one["name"], one["logged"], one["scans"])
                    for one in plugin.sampled]
        first = await after(j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1), logged=False),
                            j.sampled("Concha Labiata", j.WU_F_A3, DAY(2), "Log", logged=True))
        await plugin.asks(SECOND_FID, unsold=True)
        return first, plugin.sampled, await after(j.sale(["Frutexa Acus"], DAY(3)))

    first, second, sold = through_the_plugin(scenario)
    frutexa, concha = (j.sold_entry(name) for name in ("Frutexa Acus", "Concha Labiata"))
    begun = (j.WU_F_A3[0], j.WU_F_A3[1], concha["Genus"], my_samples.species_code(concha["Species"]), "Concha Labiata", True, 1)
    assert first == [(j.WU_F_A2[0], j.WU_F_A2[1], frutexa["Genus"], my_samples.species_code(frutexa["Species"]), "Frutexa Acus", False, 3),
                     begun]
    assert second == [] and sold == [begun]


@pytest.mark.db
def test_what_they_sampled_before_where_they_are_now_comes_with_it_whatever_became_of_it(through_the_plugin):
    """The case of 29 December 2026: sampled and sold on one PC, and back in that system on the other,
    whose game has no line of it. Both PCs send, so the site has it all."""
    there, away = (str(f.BY_NAME[name]["id64"]) for name in (f.WU_F, f.YU_P))
    frutexa, concha = (j.sold_entry(name) for name in ("Frutexa Acus", "Concha Labiata"))

    async def scenario(plugin, times):
        async def after(*lines):
            await plugin.sends(*lines)
            await plugin.asks(unsold=True)
            system, samples, left = plugin.before
            return system, [(one["system"], one["body"], one["body_name"], one["species"], one["fate"]) for one in samples], left
        counted = j.changed(flown.FROM_AFAR, DAY(1), SystemAddress=int(there), BodyID=j.WU_F_A3[1],
                            Signals=[{**flown.LIFE, "Count": 2}])
        first = await after(f.jump(f.ETA, f.WU_F, DAY(1)), j.scanned(j.WU_F_A2, DAY(1)), counted,
                            j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1), logged=False))
        whole = plugin.before[1]
        begun = await after(j.sampled("Concha Labiata", j.WU_F_A3, DAY(2), "Log", logged=True))
        left = await after(f.jump(f.WU_F, f.YU_P, DAY(3)), j.sale(["Frutexa Acus"], DAY(3)))
        back = await after(f.jump(f.YU_P, f.WU_F, DAY(4)))
        # Nobody else's commander is told of it, and not their own other one.
        await plugin.asks(SECOND_FID, unsold=True)
        other = plugin.before
        # The other planet's, taken now and lost: that one is there to be sampled again.
        died = await after(j.sampled("Concha Labiata", j.WU_F_A3, DAY(5)), j.changed(j.DIED, DAY(6)))
        return first, whole, begun, left, back, other, died

    first, whole, begun, left, back, other, died = through_the_plugin(scenario)
    a2 = (there, j.WU_F_A2[1], "%s %s" % (j.WU_F_A2[2], j.WU_F_A2[3]), my_samples.species_code(frutexa["Species"]))
    assert first == (there, [(*a2, "on_board")], 1)
    assert whole == [{"system": there, "body": j.WU_F_A2[1], "body_name": a2[2], "genus": frutexa["Genus"],
                      "genus_name": frutexa["Genus_Localised"], "species": a2[3], "name": "Frutexa Acus", "logged": False,
                      "fate": "on_board"}]
    # One that is begun is not finished: it comes as before, with what is on board.
    assert begun == first
    # Somewhere else there is nothing to say; and back there it is sold.
    assert left == (away, [], 0)
    assert back == (there, [(*a2, "sold")], 1)
    assert other == (None, [], 0)
    # No scan named the other planet: the plugin has the game's number of it.
    assert died == (there, [(*a2, "sold"), (there, j.WU_F_A3[1], None, my_samples.species_code(concha["Species"]), "lost")], 1)


@pytest.mark.db
def test_it_follows_what_comes_in_and_is_not_worked_out_for_anything_else(through_the_plugin):
    async def scenario(plugin, times):
        async def after(what):
            """What it is then, asked twice, and how often it was worked out for it."""
            await what
            before = len(times)
            found = await plugin.asks(unsold=True)
            assert await plugin.asks(unsold=True) == found
            return found["worth_cr"], found["samples"], len(times) - before
        return [
            await after(plugin.sends(j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1), logged=False))),
            await after(plugin.sends(j.sampled("Concha Labiata", j.WU_F_A3, DAY(2), logged=True))),
            # A jump and a scan.
            await after(plugin.sends(f.jump(f.YU_P, f.ETA, DAY(3)), j.scanned(j.YR_U_3, DAY(3)))),
            await after(plugin.says_nothing()),
            await after(plugin.says_nothing(False)),
            # What a sale leaves out is told apart, and in no sum.
            await after(plugin.sends(j.sale(["Frutexa Acus"], DAY(4)))),
            await after(plugin.sends(j.sampled("Concha Labiata", j.WU_F_A2, DAY(5), logged=True))),
            await after(plugin.sends(j.changed(j.DIED, DAY(6))))]

    assert through_the_plugin(scenario) == [
        (5 * FRUTEXA, 1, 1), (5 * FRUTEXA + CONCHA, 2, 1), (5 * FRUTEXA + CONCHA, 2, 0), (0, 0, 1),
        (5 * FRUTEXA + CONCHA, 2, 1), (0, 0, 1), (CONCHA, 1, 1), (0, 0, 1)]


@pytest.mark.db
def test_where_to_sell_comes_with_it_only_where_it_is_asked_for_and_worth_a_word(through_the_plugin, monkeypatch):
    seen_at = datetime(2026, 12, 20, tzinfo=timezone.utc)
    near = to_sell.Station("Test Outpost", "Outpost", 1, "Achenar", 3.2614, 25_940.2, "M", seen_at)
    large = to_sell.Station("Abraham Lincoln", "Orbis Starport", 2, "Sol", 14.4, None, "L", seen_at)
    asked, places = [], [sell_now.Found(to_sell.Places(near, large), 3932277478106), None]

    async def of(_, account_id, whose):
        asked.append((account_id, whose.journal_fid))
        return places.pop(0)
    monkeypatch.setattr(sell_now, "of", of)

    async def scenario(plugin, times):
        await plugin.sends(j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1), logged=False))
        answers = [await plugin.asks(unsold=True)]
        # Less than is worth a word, by one credit.
        monkeypatch.setattr(sell_now, "WORTH_SAYING", 5 * FRUTEXA + 1)
        answers.append(await plugin.asks(unsold=True, sell=True))
        assert asked == []
        monkeypatch.setattr(sell_now, "WORTH_SAYING", 5 * FRUTEXA)
        return [*answers, await plugin.asks(unsold=True, sell=True), await plugin.asks(unsold=True, sell=True),
                await plugin.asks(sell=True)]

    plain, little, whole, unknown, alone = through_the_plugin(scenario)
    assert plain == little == unknown == {"worth_cr": 5 * FRUTEXA, "samples": 1, "as_of": DAY(1)} and alone is None
    assert whole == {**plain, "sell_at": {"station": "Test Outpost", "system": "Achenar", "distance_ly": 3.3,
                                          "distance_to_arrival_ls": 25_940.2, "largest_pad": "M"},
                     "sell_at_large_pad": {"station": "Abraham Lincoln", "system": "Sol", "distance_ly": 14.4,
                                           "distance_to_arrival_ls": None, "largest_pad": "L"},
                     "sell_from": "3932277478106"}
    assert asked == [(upload.MINE, upload.MY_FID)] * 2


@pytest.mark.db
def test_a_pc_that_did_not_send_what_they_did_there_is_named_as_the_pages_name_it(through_the_plugin, monkeypatch, site):  # noqa: F811
    monkeypatch.setattr(heard, "_boxes", {})
    monkeypatch.setattr(heard, "_berths", {})
    docking = {"timestamp": DAY(3), "event": "Docked", "StationName": "Abraham Lincoln", "StationType": "Orbis", "MarketID": 128016640,
               "SystemAddress": 10477373803}

    async def scenario(plugin, _):
        async with plugin.pool.acquire() as conn, conn.transaction():
            row, key = await keys.make_key(conn, upload.MINE, "laptop")
        laptop = Plugin(plugin.client, key, plugin.pool)

        async def said(fid=upload.MY_FID) -> list[str]:
            """In the plugin's answer. The page has the two times that it goes by, and they say the same."""
            told = (await plugin.asks(fid, unsold=True, sends_exploration=True)).get("not_sent_from", [])
            holding = of({upload.MY_FID: "Test Pilot", SECOND_FID: "Second Pilot"}[fid], (await plugin.client.get(
                "/api/v1/exobiology/my-samples", headers=upload.me())).json()["holdings"])
            async with plugin.pool.acquire() as conn:
                pcs = await heard.of_member(conn, upload.MINE)
            since = holding["samples_since"] and datetime.fromisoformat(holding["samples_since"])
            assert told == [pc.label for pc in pcs.values() for one in pc.commanders if one.name == holding["commander"]
                            and since and one.silent_until and one.silent_until > since]
            return told

        async def plays(at, fid=upload.MY_FID) -> None:
            answer = await plugin.client.post("/api/v1/plugin/events", headers=laptop.bearer, json={
                "fid": fid, "plugin_version": "0.24.0", "events": [{**docking, "timestamp": at}]})
            assert answer.status_code == 200, answer.text
        await laptop.asks(sends_exploration=False)
        await plugin.sends(j.sampled("Frutexa Acus", j.WU_F_A2, DAY(2), logged=False))
        found = [await said()]
        # They were there before it was taken, and then after it. That stays while they go on here.
        await plays(DAY(1))
        found.append(await said())
        await plays(DAY(3))
        found.append(await said())
        await plugin.sends(f.jump(f.YU_P, f.ETA, DAY(4)), j.sampled("Concha Labiata", j.WU_F_A3, DAY(5)))
        found.append(await said())
        assert (await plugin.asks(unsold=True))["worth_cr"] == 5 * FRUTEXA + CONCHA
        # The other commander has something on board too, and was not there.
        await plugin.sends(j.sampled("Frutexa Acus", j.WU_F_A2, DAY(2)), fid=SECOND_FID)
        found.append(await said(SECOND_FID))
        # What is left was all taken since: the sale was before it.
        await plugin.sends(j.sale(["Frutexa Acus"], "2026-12-04T13:00:00Z"))
        found.append(await said())
        # Its box is ticked, and the evening comes.
        await plays(DAY(7))
        found.append(await said())
        await laptop.asks(sends_exploration=True)
        found.append(await said())
        await laptop.sends(f.jump(f.ETA, f.YU_P, DAY(6)))
        found.append(await said())
        return found

    assert through_the_plugin(scenario) == [[], [], ["laptop"], ["laptop"], [], [], ["laptop"], ["laptop"], []]


@pytest.mark.db
def test_which_pc_it_was_cannot_be_read_and_the_sum_is_told_all_the_same(through_the_plugin, monkeypatch):
    async def refused(*_):
        raise asyncpg.exceptions.QueryCanceledError("canceled")
    monkeypatch.setattr(heard, "of_member", refused)

    async def scenario(plugin, _):
        await plugin.sends(j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1), logged=False))
        return await plugin.asks(unsold=True)
    assert through_the_plugin(scenario) == {"worth_cr": 5 * FRUTEXA, "samples": 1, "as_of": DAY(1)}


@pytest.mark.db
def test_an_upload_on_the_account_page_is_heard_too(through_the_plugin):
    async def scenario(plugin, times):
        before = await plugin.asks(unsold=True)
        whose = {"timestamp": "2016-01-01T00:00:00Z", "event": "Commander", "FID": upload.MY_FID, "Name": "Test Pilot"}
        file, events = upload.as_the_page_sends_it([whose, j.sampled("Frutexa Acus", j.WU_F_A2, DAY(1), logged=True)])
        answer = await plugin.client.post(upload.UPLOAD, json=upload.upload(file, events), headers=upload.me())
        assert answer.status_code == 200, answer.text
        return before["worth_cr"], (await plugin.asks(unsold=True))["worth_cr"], len(times)

    assert through_the_plugin(scenario) == (0, FRUTEXA, 2)


@pytest.mark.db
def test_when_it_cannot_be_worked_out_the_stops_are_answered_as_ever(through_the_plugin, monkeypatch):
    monkeypatch.setattr(my_samples, "READ_TO_SQL", "SELECT nothing_there FROM v3_private.no_such_table WHERE $1::uuid <> ALL($2::uuid[])")

    async def scenario(plugin, times):
        return await plugin.asks(unsold=True), await plugin.asks(unsold=True), len(times)
    assert through_the_plugin(scenario) == (None, None, 1)
