"""What a member sold of what they mined, kept and given back: routers/plugin_mining.py, routers/mining_runs.py,
edfinder_api/mining_sales.py and migration 071.

What must hold: a sale is kept once, however often and from however many PCs it comes, and then as what is known of it; only a
linked commander's, with a live key; one that cannot be kept costs the others nothing; nobody gets another member's, and
nothing is added up over members; of each member the newest so many stay; the member can delete all of theirs, and they go with the
account; without the table the plugin is told to wait and the page that it is not ready; how a system stood and the member's own
rates are by the plugin's own rule, and a sale that is not sure teaches none.

What is sold are the sales of a real run (tests/fixtures/mining), as the plugin itself makes them; what is changed in one is said
at the test. The parts marked "db" need RATINGS_V4_VALIDATION_DATABASE_URL.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from functools import cache
import os
from pathlib import Path
import re
import uuid

from fastapi import FastAPI
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://mining-runs-test.invalid")

from edfinder_api import changes, mining_sales  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter  # noqa: E402
from edfinder_api.deps import get_pool, get_readonly_pool  # noqa: E402
from edfinder_api.haul import keys  # noqa: E402
from edfinder_api.routers import mining_runs as page_route, plugin_mining as plugin_route  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402
from tests.test_plugin_events import MINE, MY_FID, SECOND_FID, THEIR_FID, THEIRS, events_database, link_another_commander  # noqa: E402, F401
from tests.test_plugin_mined import mining, real  # noqa: E402
from tests.test_plugin_mining import SALES  # noqa: E402
from tests.test_plugin_mining_sales import GAVE  # noqa: E402

MIGRATION = Path(__file__).resolve().parents[1] / "sql/v3/migrations/071_v3_mining_sale.sql"
SEND, RUNS, RATES = "/api/v1/plugin/mining", "/api/v1/mining/my-runs", "/api/v1/mining/my-rates"
SOL = 10477373803
# A Saturday in the middle of the powers' week, which began on the 5th.
NOON = datetime(2026, 3, 7, 12, tzinfo=timezone.utc)


def stamp(moment: datetime) -> str:
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


@cache
def _the_run() -> tuple[dict, ...]:
    return tuple(real().sent())


def the_run(**changed) -> list[dict]:
    """The real run's seven sales, as the plugin sends them, with these fields changed in each."""
    return [{**sale, **changed} for sale in _the_run()]


def a_run(days: float = 0.0, *, sales: int = 1, rate: int = 2_560, **changed) -> list[dict]:
    """One run on another day, of so many sales of platinum."""
    docked = NOON + timedelta(days=days)
    return [{**_the_run()[1], "docked_at": stamp(docked), "seen_at": stamp(docked - timedelta(hours=1)),
             "at": stamp(docked + timedelta(seconds=60 + number)), "credits": rate * 1_000, "merits": 1_000, **changed}
            for number in range(sales)]


# -- without a database ---------------------------------------------------------------------------


@pytest.mark.parametrize("change, why", [
    ({"at": "yesterday"}, "not a time"), ({"at": "2026-03-04T12:00:00"}, "no time zone"), ({"at": 5}, "at: "), ({"good": "Platinum!"}, "good: "),
    ({"nth": 0}, "nth: "), ({"tons": 0}, "tons: "), ({"tons": True}, "tons: "), ({"credits": -1}, "credits: "), ({"credits": 1.5}, "credits: "),
    ({"system": 2**63}, "system: "), ({"station": ""}, "station: "), ({"station": "a\0b"}, "station: "), ({"merits": -1}, "merits: "),
    ({"came_from": "stolen"}, "came_from: "), ({"mined_in": None}, "does not go with"), ({"came_from": "carrier"}, "does not go with"),
    ({"docked_at": "2026-03-15T12:00:00Z"}, "times cannot be right"), ({"at": "1999-03-05T12:00:00Z", "docked_at": "1999-03-05T12:00:00Z"}, "times cannot be right"),
    ({"at": stamp(datetime.now(timezone.utc) + timedelta(days=3))}, "ahead of the site's clock"), ({"balance": 7}, "balance: "), ({"power": None}, "power: ")], ids=str)
def test_what_cannot_be_kept_says_why(change, why):
    with pytest.raises(ValueError, match=re.escape(why)):
        mining_sales.row_of({**the_run()[0], **change})
    assert mining_sales.row_of(the_run()[0])


@pytest.mark.parametrize("said", [None, 5, "a sale", [], {}])
def test_what_is_no_sale_at_all_is_refused_by_itself(said):
    with pytest.raises(ValueError):
        mining_sales.row_of(said)


def as_row(sale: dict) -> dict:
    return dict(zip(mining_sales.COLUMNS, mining_sales.row_of(sale), strict=True))


@pytest.mark.parametrize("done_for, against", [(30_000, 30_000), (30_000, 2_000), (30_000, 9_000), (30_000, 0), (0, 0), (100_000, 49_999), (15_000, 9_999),
                                               (None, 5), (5, None), (30_000, 15_000), (100_000, 10_000), (100_001, 10_000)])
@pytest.mark.parametrize("seen", [timedelta(hours=1), timedelta(hours=36), timedelta(days=5), timedelta(days=6), timedelta(days=7), None])
@pytest.mark.parametrize("holder, state", [("Example Power", "Stronghold"), ("Other Power 1", "Fortified"), (None, "Unoccupied"), ("Example Power", "Contested")])
def test_how_a_system_stood_is_by_the_plugins_own_rule(done_for, against, seen, holder, state):
    """On arriving just before the docking, and up to a week before: on the week's first day, and in the week before."""
    words = {"attacked": "hard-pressed", "quiet": "well-ahead", "between": "not-known", "free": "free", "another's": "anothers"}
    sold_at = NOON + timedelta(seconds=90)
    sale = {**a_run()[0], "holder": holder, "state": state, "done_for": done_for, "done_against": against, "at": stamp(sold_at),
            "seen_at": None if seen is None else stamp(NOON - seen)}
    here = mining.Where(1, "Example System", None, holder, state, True, done_for, against, 0.0 if seen is None else (NOON - seen).timestamp())
    why = mining.WINS if here.free() else mining.STRENGTHENS if holder == "Example Power" else mining.WEAKENS
    assert mining_sales.stood(as_row(sale)) == words[mining.kind_of(why, here, sold_at.timestamp())]


def test_the_figures_of_the_rule_are_the_plugins_own():
    assert (mining_sales.PRESSED_FROM, mining_sales.PRESSED_AT_LEAST, mining_sales.AHEAD_UNDER) == (mining.ATTACKED_FROM, mining.ATTACKED_AT_LEAST, mining.QUIET_UNDER)
    assert (mining_sales.TELLS_FROM, mining_sales.RUNS_COUNTED, mining_sales.ALONE_WITHIN) == (mining.TELLS_FROM, mining.VISITS_COUNTED, mining.ALONE_WITHIN)
    assert mining_sales.USUAL == {"hard-pressed": mining.RATES[mining.ATTACKED], "well-ahead": mining.RATES[mining.CALM], "free": mining.RATES[mining.FREE]}
    assert mining_sales.FREE_STATES == mining.FREE_STATES and mining_sales.FIRST_DAY.total_seconds() == mining.FIRST_DAY
    assert (mining_sales.TURN.timestamp() - mining.TURNS) % mining.A_WEEK == 0 and mining_sales.WEEK.total_seconds() == mining.A_WEEK


@pytest.mark.parametrize("rates", [[2_560], [3_300], [2_000, 2_600], [2_560, 9_000], [2_500, 2_600, 9_000], [1, 2, 3, 4, 5, 6, 7], [7, 6, 5, 4, 3, 2, 1], [2_560] * 9 + [5_000] * 3, []], ids=str)
@pytest.mark.parametrize("kind, word", [("attacked", "hard-pressed"), ("quiet", "well-ahead"), ("free", "free"), ("another's", "anothers")])
@pytest.mark.parametrize("sales", [1, 2])
def test_a_members_own_rate_is_the_one_the_plugin_goes_by(rates, kind, word, sales):
    runs = [mining_sales.Taught(NOON + timedelta(days=number), 1, "Example Power", word, rate * 1_000, 1_000, sales) for number, rate in enumerate(rates)]
    visits = [mining.Visit(float(number), 1, kind, rate * 1_000, 1_000, sales) for number, rate in enumerate(rates)]
    found = mining_sales.rate_of([*runs, mining_sales.Taught(NOON, 1, "Example Power", "anothers" if word == "free" else "free", 5, 5, 2),
                                  *(mining_sales.Taught(NOON + timedelta(days=99), 1, "Other Power 1", word, 5, 5, 2) for _ in range(5))], "Example Power", word)
    assert (found.credits_a_merit if found else None) == mining.own_rate(visits, kind)
    if found:
        counted = rates[-mining.VISITS_COUNTED:]
        assert (found.least, found.most, found.runs) == (min(counted), max(counted), len(counted))


@pytest.mark.parametrize("changed, counts", [
    ({}, True), ({"merits": 0}, False), ({"merits": None}, False), ({"came_from": "mixed", "mined_in": None}, False),
    # Mined elsewhere, a held system gives none by the rule; and a free one only for what was mined elsewhere.
    ({"mined_in": 2}, False), ({"holder": None, "state": "Unoccupied", "mined_in": 2}, True), ({"holder": None, "state": "Unoccupied"}, False),
    ({"holder": "Other Power 1"}, True), ({"credits": 199_999, "merits": 78}, False), ({"done_against": 5_000}, False)], ids=str)
def test_only_a_sale_that_is_sure_teaches_a_rate(changed, counts):
    assert (mining_sales.taught([as_row(a_run(**changed)[0])]) is not None) is counts


def test_the_migration_creates_one_table_with_an_index_and_touches_no_row():
    text = MIGRATION.read_text(encoding="utf-8")
    code = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    statements = [" ".join(part.split())[:26] for part in re.sub(r"'(?:[^']|'')*'", "''", code).split(";") if part.strip()]
    assert statements == ["BEGIN", "SET LOCAL lock_timeout = '", "CREATE TABLE IF NOT EXISTS", "CREATE INDEX IF NOT EXISTS", "COMMENT ON TABLE v3_privat",
                          "COMMENT ON INDEX v3_privat", "COMMIT"]
    assert re.findall(r"\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|SELECT)\b", code) == ["DELETE"] and "ON DELETE CASCADE" in code


class NoDatabase:
    def acquire(self):
        raise AssertionError("the database was asked")


@pytest.mark.parametrize("headers, sent, status", [
    ({}, {}, 401), ({"Authorization": "Basic abc"}, {}, 401), ({"Authorization": "Bearer x"}, {"sales": []}, 422), ({"Authorization": "Bearer x"}, {"fid": ""}, 422),
    ({"Authorization": "Bearer x"}, {"sales": [{}] * (mining_sales.SALES_AT_ONCE + 1)}, 422), ({"Authorization": "Bearer x"}, {"name": "Test Commander One"}, 422)], ids=str)
def test_without_a_key_or_with_too_much_nothing_is_looked_up(headers, sent, status):
    limiter.reset()
    app = FastAPI()
    app.state.limiter = limiter
    app.include_router(plugin_route.router)
    app.dependency_overrides[get_pool] = NoDatabase

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://plugin.test") as client:
            return (await client.post(SEND, json={"fid": MY_FID, "plugin_version": "0.27.0", "sales": the_run(), **sent}, headers=headers)).status_code
    assert asyncio.run(run()) == status


# -- with one --------------------------------------------------------------------------------------


class Site:
    """The addresses, with a key of each of the two members'."""

    def __init__(self, client, mine, theirs, connection):
        self.client, self.keys, self.connection = client, {"mine": mine, "theirs": theirs}, connection

    async def send(self, sales, who="mine", fid=None, key=None):
        fid = fid or {"mine": MY_FID, "theirs": THEIR_FID}[who]
        return await self.client.post(SEND, json={"fid": fid, "plugin_version": "0.27.0", "sales": sales},
                                      headers={"Authorization": "Bearer %s" % (key or self.keys[who])})

    async def ask(self, address, who="mine", **params):
        answer = await self.client.get(address, params=params, headers={"X-Test-Account": who})
        assert answer.status_code == 200 and answer.headers["cache-control"] == "private, no-store"
        return answer.json()

    async def kept(self, sales, who="mine", fid=None) -> int:
        answer = await self.send(sales, who, fid)
        assert answer.status_code == 200, answer.text
        assert answer.json()["refused"] == 0
        return answer.json()["kept"]


@pytest.fixture
def site(events_database, monkeypatch):  # noqa: F811
    events_database.execute("DELETE FROM v3_private.mining_sale")
    events_database.execute("DELETE FROM v3_identity.plugin_key")

    async def who_is_asking(request):
        account = {"mine": MINE, "theirs": THEIRS}.get(request.headers.get("X-Test-Account", ""))
        request.state.member = account
        return None if account is None else AuthenticatedUser(
            account_id=account, commander_name=None, is_owner=False, recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    monkeypatch.setattr(page_route, "get_request_user", who_is_asking)
    limiter.reset()

    def run(scenario):
        async def whole():
            pool = await the_apis_own_pool(events_database)
            app = FastAPI()
            app.state.limiter = limiter
            app.include_router(plugin_route.router)
            app.include_router(page_route.router)
            app.dependency_overrides[get_pool] = app.dependency_overrides[get_readonly_pool] = lambda: pool
            try:
                async with pool.acquire() as conn, conn.transaction():
                    _, mine = await keys.make_key(conn, MINE, "gaming PC")
                    _, theirs = await keys.make_key(conn, THEIRS, "another PC")
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://runs.test") as client:
                    return await scenario(Site(client, mine, theirs, events_database))
            finally:
                await pool.close()
        return asyncio.run(whole())
    return run


@pytest.mark.db
def test_the_real_run_comes_back_as_it_was_sold(site):
    async def scenario(at):
        before = changes.count(MINE, changes.MINED)
        answer = await at.send(the_run(system=SOL, mined_in=SOL))
        assert answer.json() == {"received": 7, "kept": 7, "refused": 0, "reasons": []}
        assert changes.count(MINE, changes.MINED) == before + 1
        return await at.ask(RUNS), await at.ask(RATES)
    runs, rates = site(scenario)
    credits_, merits, tons = (sum(each) for each in ([one["TotalSale"] for one in SALES], GAVE, [one["Count"] for one in SALES]))
    assert runs["ready"] and runs["older"] is None and runs["all"] == {"runs": 1, "sales": 7, "tons": tons, "credits": credits_, "merits": merits, "merits_not_known": 0}
    run, = runs["runs"]
    sales = run.pop("sales")
    del run["commander"]
    assert run == {"docked_at": "2026-03-02T13:37:42Z", "journal_fid": MY_FID, "system": {"id64": str(SOL), "name": "Sol"}, "market_id": "1", "station": "Example Port",
                   "power": "Example Power", "rank": 12, "stood": "hard-pressed", "holder": "Example Power", "state": "Stronghold", "done_for": 30_000,
                   "done_against": 30_000, "tons": tons, "credits": credits_, "merits": merits, "credits_a_merit": round(credits_ / merits)}
    assert [(one["at"], one["good"], one["tons"], one["credits"], one["price"], one["merits"], one["came_from"], one["mined_in"]) for one in sales] == [
        (line["timestamp"], line["Type"], line["Count"], line["TotalSale"], line["SellPrice"], gave, "mined", {"id64": str(SOL), "name": "Sol"})
        for line, gave in zip(SALES, GAVE, strict=True)]
    rate = {"power": "Example Power", "stood": "hard-pressed", "credits_a_merit": round(credits_ / merits), "least": round(credits_ / merits), "most": round(credits_ / merits),
            "runs": 1, "newest_at": "2026-03-02T13:37:42Z"}
    assert rates == {"ready": True, "rates": [rate], "here": [{**rate, "system_id64": str(SOL)}]}


@pytest.mark.db
def test_it_is_kept_once_from_two_pcs_and_late_and_as_what_is_known_of_it(site):
    """CHANGED: one PC did not see where it was mined, nor the merits, nor the rank."""
    blind = {"came_from": "not-known", "mined_in": None, "rank": None}

    async def scenario(at):
        told = []

        async def sent(**changed):
            kept = await at.kept(the_run(**changed))
            run, = (await at.ask(RUNS))["runs"]
            first = run["sales"][0]
            told.append((kept, len(run["sales"]), first["came_from"], first["mined_in"] and first["mined_in"]["id64"], first["merits"], run["rank"]))
        await sent(**blind, merits=None)
        # Of none of the seven it is known what they gave, which is not that they gave none.
        assert ((await at.ask(RUNS))["all"]["merits_not_known"], (await at.ask(RUNS))["all"]["merits"]) == (7, 0)
        before = changes.count(MINE, changes.MINED)
        await sent(**blind, merits=None)
        assert changes.count(MINE, changes.MINED) == before, "nothing was new"
        await sent(**blind, merits=0)
        assert (await at.ask(RUNS))["all"]["merits_not_known"] == 0
        await sent(**blind, merits=None)
        await sent(merits=5)
        await sent(**blind, merits=0)
        await sent(merits=7, mined_in=2)
        # Each of two PCs knows something: what one knew is not lost with what the other adds.
        for day, one, other in ((20, {"merits": None}, {**blind, "merits": 8}), (21, {**blind, "merits": 8}, {"merits": None}), (22, {**blind, "merits": 8}, {"merits": 0})):
            await at.kept(a_run(day - 20, good="gold", **one))
            await at.kept(a_run(day - 20, good="gold", **other))
        for run in (await at.ask(RUNS))["runs"][:3]:
            assert [(sale["came_from"], sale["mined_in"]["id64"], sale["merits"]) for sale in run["sales"]] == [("mined", "1", 8)]
        # Twice in one call is once.
        assert await at.kept([*a_run(), *a_run()]) == 1
        return told
    assert site(scenario) == [
        (7, 7, "not-known", None, None, None), (0, 7, "not-known", None, None, None), (0, 7, "not-known", None, 0, None), (0, 7, "not-known", None, 0, None),
        (0, 7, "mined", "1", 5, 12), (0, 7, "mined", "1", 5, 12), (0, 7, "mined", "1", 5, 12)]


@pytest.mark.db
def test_one_that_cannot_be_kept_costs_the_others_nothing(site):
    async def scenario(at):
        sales = the_run()
        answer = await at.send([{**sales[0], "tons": 0}, *sales[1:], "nothing", {**sales[0], "at": stamp(NOON), "docked_at": stamp(NOON), "nth": 2}])
        # One that is no sale refuses the call; each other by itself.
        assert answer.status_code == 422
        answer = await at.send([{**sales[0], "tons": 0}, *sales[1:], {"at": 5}])
        return answer.json(), len((await at.ask(RUNS))["runs"][0]["sales"])
    receipt, kept = site(scenario)
    assert (receipt["received"], receipt["kept"], receipt["refused"], len(receipt["reasons"]), kept) == (8, 6, 2, 2, 6)


@pytest.mark.db
def test_nobody_gets_another_members_and_only_a_linked_commanders_are_taken(site):
    async def scenario(at):
        await at.kept(the_run())
        await at.kept(a_run(rate=2_777), who="theirs")
        mine, theirs = await at.ask(RUNS), await at.ask(RUNS, who="theirs")
        assert (mine["all"]["sales"], theirs["all"]["sales"]) == (7, 1)
        assert theirs["runs"][0]["credits"] == 2_777_000 and "2777" not in str(mine)
        # Another member's newer run does not stand in the place of theirs.
        assert len((await at.ask(RUNS, most=1))["runs"]) == 1 and mine["older"] is theirs["older"] is None
        # The rate of each is that of their own one run.
        for who, runs in (("mine", mine), ("theirs", theirs)):
            assert [(one["credits_a_merit"], one["runs"]) for one in (await at.ask(RATES, who=who))["rates"]] == [(runs["runs"][0]["credits_a_merit"], 1)]
        refused = [(await at.send(the_run(), fid=THEIR_FID)).status_code, (await at.send(the_run(), fid="F1")).status_code,
                   (await at.send(the_run(), key="edfp_nobodys")).status_code]
        nobody = [(await at.client.request(how, address)).status_code for how, address in (("GET", RUNS), ("GET", RATES), ("DELETE", RUNS))]
        deleted = await at.client.delete(RUNS, headers={"X-Test-Account": "mine"})
        gone, left = await at.ask(RUNS), await at.ask(RUNS, who="theirs")
        assert (await at.ask(RATES))["rates"] == []
        return refused, nobody, deleted.status_code, gone["all"]["sales"], gone["runs"], left["all"]["sales"]
    assert site(scenario) == ([403, 403, 401], [401, 401, 401], 204, 0, [], 1)


@pytest.mark.db
def test_the_runs_come_in_parts_and_two_commanders_docked_at_one_moment_stay_together(site, events_database):  # noqa: F811
    asyncio.run(link_another_commander(events_database, SECOND_FID, "Test Commander Two"))

    async def scenario(at):
        for day in (0, 1, 2, 3):
            await at.kept(a_run(day, sales=2))
        await at.kept(a_run(1), fid=SECOND_FID)
        found = {}
        for most in (1, 2, 50):
            parts, before = [], None
            while True:
                told = await at.ask(RUNS, most=most, **({"before": before} if before else {}))
                parts.append(sorted((run["docked_at"][8:10], run["journal_fid"], len(run["sales"]), run["commander"]) for run in told["runs"]))
                before = told["older"]
                assert told["all"]["runs"] == 5
                if before is None:
                    break
            found[most] = parts
        return found
    first = site(scenario)
    assert {most: [[(day, fid, many) for day, fid, many, _ in part] for part in parts] for most, parts in first.items()} == {
        1: [[("10", MY_FID, 2)], [("09", MY_FID, 2)], [("08", MY_FID, 2), ("08", SECOND_FID, 1)], [("07", MY_FID, 2)]],
        2: [[("09", MY_FID, 2), ("10", MY_FID, 2)], [("08", MY_FID, 2), ("08", SECOND_FID, 1)], [("07", MY_FID, 2)]],
        50: [[("07", MY_FID, 2), ("08", MY_FID, 2), ("08", SECOND_FID, 1), ("09", MY_FID, 2), ("10", MY_FID, 2)]]}
    assert "Test Commander Two" in {who for part in first[50] for *_, who in part}


@pytest.mark.db
def test_the_rates_are_by_how_the_system_stood_and_for_each_system(site):
    pressed, ahead = {}, {"done_against": 100}
    free, other = {"holder": None, "state": "Unoccupied", "system": 2}, {"holder": "Other Power 1", "system": 3, "mined_in": 3}

    async def scenario(at):
        for number, (day, rate, kind) in enumerate(((0, 2_600, pressed), (1, 2_500, pressed), (-1, 9_000, pressed), (0, 4_000, ahead), (1, 4_300, {**ahead, "system": 2, "mined_in": 2}),
                                (0, 1_500, free), (0, 1_700, {"power": "Other Power 1", "holder": "Other Power 1"}), (0, 2_000, other), (-2, 9_999, {"done_against": 5_000}))):
            # No two at one moment: those would be one run.
            await at.kept(a_run(day + number / 100, sales=2, rate=rate, **kind))
        # Arrived on the week's first day, Thursday at 7 until Friday at 7: it is not known how it stood, and teaches nothing.
        thursday = datetime(2026, 3, 5, 7, tzinfo=timezone.utc)
        for seen in (thursday, thursday + timedelta(hours=23), thursday - timedelta(hours=1)):
            await at.kept(a_run(1.9, sales=2, rate=77, seen_at=stamp(seen), docked_at=stamp(thursday + timedelta(hours=24 + seen.hour)), at=stamp(thursday + timedelta(hours=49 + seen.hour))))
        return await at.ask(RATES)
    told = site(scenario)
    # What was learnt while pledged to another power stands by itself.
    for part in ("rates", "here"):
        assert [(one["stood"], one["credits_a_merit"]) for one in told[part] if one["power"] == "Other Power 1"] == [("hard-pressed", 1_700)]
        told[part] = [one for one in told[part] if one["power"] == "Example Power"]
    assert {one["stood"]: (one["credits_a_merit"], one["runs"]) for one in told["rates"]} == {
        "hard-pressed": (2_600, 3), "well-ahead": (4_000, 2), "free": (1_500, 1), "anothers": (2_000, 1)}
    assert {(one["system_id64"], one["stood"]): one["credits_a_merit"] for one in told["here"]} == {
        ("1", "hard-pressed"): 2_600, ("1", "well-ahead"): 4_000, ("2", "well-ahead"): 4_300, ("2", "free"): 1_500, ("3", "anothers"): 2_000}
    newest = [one["newest_at"] for one in told["here"]]
    assert newest == sorted(newest, reverse=True)


@pytest.mark.db
def test_of_each_member_the_newest_so_many_stay(site, monkeypatch):
    monkeypatch.setattr(mining_sales, "KEPT_MOST", 3)

    async def scenario(at):
        await at.kept(a_run(9), who="theirs")
        for day in (5, 1, 4, 2, 3):
            await at.kept(a_run(day))
        mine, theirs = await at.ask(RUNS), await at.ask(RUNS, who="theirs")
        return [run["docked_at"][8:10] for run in mine["runs"]], theirs["all"]["sales"]
    assert site(scenario) == (["12", "11", "10"], 1)


@pytest.mark.db
def test_without_the_table_the_plugin_waits_and_the_page_is_told_and_then_it_works(site, events_database):  # noqa: F811
    text = MIGRATION.read_text(encoding="utf-8")
    look = re.search(r"-- Seen by:\n--   (.*)\n", text)[1]
    events_database.execute("DROP TABLE v3_private.mining_sale")
    try:
        assert events_database.execute("SELECT " + look).fetchone() == (False,)

        async def before(at):
            deleted = await at.client.delete(RUNS, headers={"X-Test-Account": "mine"})
            runs, rates = await at.ask(RUNS), await at.ask(RATES)
            return (await at.send(the_run())).status_code, runs["ready"], runs["runs"], runs["older"], rates, deleted.status_code
        assert site(before) == (503, False, [], None, {"ready": False, "rates": [], "here": []}, 204)
    finally:
        events_database.execute(text)
        events_database.execute(text)
    assert events_database.execute("SELECT " + look).fetchone() == (True,)
