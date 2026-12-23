"""A member's colony plans on their account: routers/colony_plans.py,
edfinder_api/colony_plans.py and migration 047.

What must hold: only the signed-in member reads or changes their own, from the
site's own pages, and never from a tab that took them for somebody else; a plan
is of the planner's own shape and size and comes back exactly as it was sent; a
plan changed in another browser is never written over, and the browser is given
what is there now; a deleted copy stays deleted; stars and plans live apart; it
all goes with the account; and without the table the site says "not yet".

The database tests go through the addresses themselves against real PostgreSQL
18 with every migration applied, and need RATINGS_V4_VALIDATION_DATABASE_URL.
CI sets EDF_DB_TESTS_REQUIRED=1 so they cannot be skipped there. The plan is
the real one of 50 builds that the planner's own tests use; the members, and
what they call things, are made up.
"""
from __future__ import annotations

import asyncio
import copy
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import uuid

from fastapi import FastAPI
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://colony-plans-test.invalid")

from edfinder_api import colony_plans as plans  # noqa: E402
from edfinder_api.auth import AuthenticatedUser  # noqa: E402
from edfinder_api.config import limiter, settings  # noqa: E402
from edfinder_api.deps import get_pool  # noqa: E402
from edfinder_api.routers import colony_plans as route  # noqa: E402
from tests.test_journal_upload import the_apis_own_pool  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
MIGRATION = ROOT / "sql/v3/migrations/047_v3_colony_plan.sql"
ADDRESS = "/api/v1/my-plans"
THE_SITE = settings.cors_origins.split(",")[0].strip().rstrip("/")
MINE, THEIRS = uuid.uuid4(), uuid.uuid4()
ACCOUNTS = {"mine": MINE, "theirs": THEIRS}
A_COPY = uuid.UUID("5f0c1f0e-6d4b-4a52-9c0e-0d4d2f0a7b11")

_real = json.loads((ROOT / "apps/web/src/lib/features/plan/__fixtures__/plan-propose-real.json").read_text("utf-8"))
HERE, THERE = int(_real["bodies"]["system_id64"]), 10477373803


def a_plan(builds: int | None = None, **changes) -> dict:
    """The real plan, or its first builds, as the browser sends it."""
    sites = [{key: value for key, value in site.items() if key != "schema"} for site in _real["sites"]][:builds]
    return {"system_name": _real["system_name"], "sites": copy.deepcopy(sites),
            "slots": copy.deepcopy(_real["slots"]), "links": {}, **changes}


def named(name: str, builds: int = 2) -> dict:
    return a_plan(builds, kept_as={"name": name, "saved_at": "2026-12-22T14:02:11.123Z"})


def as_kept(plan: dict) -> dict:
    """The same with what was left out said, as the site answers."""
    return {**plan, "kept_as": plan.get("kept_as"),
            "sites": [{**site, "layout": site.get("layout")} for site in plan["sites"]]}


def who_is_asking_from_a_header(monkeypatch) -> None:
    async def who(request):
        account = ACCOUNTS.get(request.headers.get("X-Test-Account", ""))
        return account and AuthenticatedUser(
            account_id=account, commander_name=None, is_owner=False,
            recent_auth_at=datetime.now(timezone.utc), session_id=uuid.uuid4())
    monkeypatch.setattr(route, "get_request_user", who)


class Member:
    """One of the two members, at a page of the site. `plans_of`: whose plans
    the page took itself to have."""

    def __init__(self, client, who: str = "mine", origin: str | None = THE_SITE, plans_of: str | None = None):
        self.client = client
        self.headers = {"X-Test-Account": who, "X-Plans-Of": str(ACCOUNTS.get(plans_of or who, MINE)),
                        **({"Origin": origin} if origin else {})}

    async def list(self):
        return await self.client.get(ADDRESS, headers=self.headers)

    async def read(self, *wanted: tuple[int, uuid.UUID | None]):
        return await self.client.post(f"{ADDRESS}/read", headers=self.headers, json={
            "plans": [{"system_id64": str(system), "copy_id": copy_id and str(copy_id)} for system, copy_id in wanted]})

    async def plan(self, system: int = HERE, copy_id: uuid.UUID | None = None) -> dict | None:
        found = (await self.read((system, copy_id))).json()["plans"]
        return found[0] if found else None

    async def save(self, plan: dict, was: int = 0, system: int = HERE, save_id: uuid.UUID | None = None):
        return await self.client.put(f"{ADDRESS}/{system}/plan", headers=self.headers, json={
            "plan": plan, "was": was, "save_id": str(save_id or uuid.uuid4())})

    async def save_copy(self, plan: dict, was: int = 0, system: int = HERE, copy_id: uuid.UUID = A_COPY):
        return await self.client.put(f"{ADDRESS}/{system}/copies/{copy_id}", headers=self.headers, json={
            "plan": plan, "was": was, "save_id": str(uuid.uuid4())})

    async def delete(self, system: int = HERE, copy_id: uuid.UUID = A_COPY):
        return await self.client.delete(f"{ADDRESS}/{system}/copies/{copy_id}", headers=self.headers)

    async def star(self, on: bool = True, system: int = HERE):
        return await self.client.put(
            f"{ADDRESS}/{system}/favourite", json={"favourite": on}, headers=self.headers)

    async def everything(self):
        return [await self.list(), await self.read((HERE, None)), await self.save(a_plan()),
                await self.save_copy(named("One")), await self.delete(), await self.star()]


def an_app(pool) -> FastAPI:
    app = FastAPI()
    app.state.limiter = limiter
    app.include_router(route.router)
    app.dependency_overrides[get_pool] = lambda: pool
    return app


# -- without a database ---------------------------------------------------------------


class NoDatabase:
    def acquire(self):
        raise AssertionError("the database was asked")


def without_a_database(scenario):
    limiter.reset()

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=an_app(NoDatabase())),
                                     base_url="http://plans.test") as client:
            return await scenario(client)
    return asyncio.run(run())


def test_signed_out_nothing_is_read_or_written(monkeypatch):
    who_is_asking_from_a_header(monkeypatch)
    answers = without_a_database(lambda client: Member(client, "nobody").everything())
    assert [one.status_code for one in answers] == [401] * 6


@pytest.mark.parametrize("origin", [None, "https://somewhere-else.example"])
def test_another_site_cannot_write_them(monkeypatch, origin):
    who_is_asking_from_a_header(monkeypatch)

    async def scenario(client):
        elsewhere = Member(client, origin=origin)
        return [await elsewhere.save(a_plan()), await elsewhere.save_copy(named("One")), await elsewhere.delete(),
                await elsewhere.star()]
    assert [one.status_code for one in without_a_database(scenario)] == [403] * 4


def test_a_tab_that_took_the_plans_for_another_members_is_refused(monkeypatch):
    # Signed in as one member while a tab still has the other's plans open.
    who_is_asking_from_a_header(monkeypatch)
    answers = without_a_database(lambda client: Member(client, "theirs", plans_of="mine").everything())
    assert [(one.status_code, one.json()["detail"]) for one in answers] == [(403, route.SOMEBODY_ELSE)] * 6


def test_every_request_says_whose_plans_it_is_about(monkeypatch):
    who_is_asking_from_a_header(monkeypatch)

    async def scenario(client):
        me = Member(client)
        del me.headers["X-Plans-Of"]
        return await me.everything()
    assert [one.status_code for one in without_a_database(scenario)] == [422] * 6


def _spoilt(change):
    plan = a_plan(3)
    change(plan)
    return plan


NOT_A_PLAN = {
    "nothing": {}, "no builds": {"slots": {}, "links": {}},
    "a name for the owner": _spoilt(lambda plan: plan.update(owner_account_id=str(THEIRS))),
    "too many builds": a_plan(1, sites=[{**a_plan(1)["sites"][0], "site_id": str(n)} for n in range(301)]),
    "the same build twice": _spoilt(lambda plan: plan["sites"].append(plan["sites"][0])),
    "a long name": _spoilt(lambda plan: plan["sites"][0].update(name="x" * 65)),
    "no id": _spoilt(lambda plan: plan["sites"][0].update(site_id="")),
    "no body said": _spoilt(lambda plan: plan["sites"][0].pop("body_ref")),
    "an unknown status": _spoilt(lambda plan: plan["sites"][0].update(status="wished for")),
    "an unknown place": _spoilt(lambda plan: plan["sites"][0].update(slot_kind="underground")),
    "something more": _spoilt(lambda plan: plan["sites"][0].update(script="alert(1)")),
    "a character that cannot be kept": _spoilt(lambda plan: plan["sites"][0].update(name="a\x00b")),
    "a slot count too high": a_plan(1, slots={"1": {"orbital_slots": 65, "surface_slots": 0}}),
    "a slot count in words": a_plan(1, slots={"1": {"orbital_slots": "3", "surface_slots": 0}}),
    "half a slot count": a_plan(1, slots={"1": {"orbital_slots": 3}}),
    "too many slot counts": a_plan(1, slots={str(n): {"orbital_slots": 1, "surface_slots": 1} for n in range(2001)}),
    "a site linked to no build": a_plan(1, links={"3700000001": "not in the plan"}),
    "a site that is no number": _spoilt(lambda plan: plan.update(links={"x": plan["sites"][0]["site_id"]})),
    "a copy's name on the plan itself": named("Copy 1"),
}


@pytest.mark.parametrize("plan", NOT_A_PLAN.values(), ids=NOT_A_PLAN)
def test_only_a_plan_of_the_known_shape_is_taken(monkeypatch, plan):
    who_is_asking_from_a_header(monkeypatch)
    assert without_a_database(lambda client: Member(client).save(plan)).status_code == 422


@pytest.mark.parametrize("was", [None, -1, "0", 1.5, True, 2 ** 53])
def test_a_save_says_which_version_it_was_changed_from(monkeypatch, was):
    who_is_asking_from_a_header(monkeypatch)
    assert without_a_database(lambda client: Member(client).save(a_plan(1), was)).status_code == 422


def test_a_copy_has_a_name_and_an_id_of_its_own(monkeypatch):
    who_is_asking_from_a_header(monkeypatch)

    async def scenario(client):
        me = Member(client)
        return [await me.save_copy(a_plan(1)), await me.save_copy(named("")), await me.save_copy(named("x" * 65)),
                await me.save_copy(named("One"), copy_id=plans.THE_PLAN), await me.delete(copy_id=plans.THE_PLAN)]
    assert [one.status_code for one in without_a_database(scenario)] == [422] * 5


def test_only_so_many_are_read_at_once(monkeypatch):
    who_is_asking_from_a_header(monkeypatch)

    async def scenario(client):
        me = Member(client)
        return [await me.read(), await me.read(*[(n, None) for n in range(1, route.MAX_READ + 2)]),
                await me.read((2 ** 63, None))]
    assert [one.status_code for one in without_a_database(scenario)] == [422] * 3


def test_a_plan_too_large_for_the_table_is_refused_before_it_gets_there(monkeypatch):
    who_is_asking_from_a_header(monkeypatch)
    monkeypatch.setattr(plans, "MAX_PLAN_BYTES", 2000)
    answer = without_a_database(lambda client: Member(client).save(a_plan()))
    assert (answer.status_code, answer.json()["detail"]) == (413, route.TOO_LARGE)


def test_the_largest_plan_the_planner_can_hold_fits():
    wide = "\U0001f680" * 64
    sites = [{"site_id": str(uuid.UUID(int=n)), "facility_id": "x" * 40, "body_ref": str(2 ** 63), "slot_kind": "surface",
              "status": "demolished", "name": wide, "layout": "x" * 20} for n in range(300)]
    plan = route.ColonyPlanContent(
        system_name=wide, sites=sites, links={str(3 * 10 ** 9 + n): site["site_id"] for n, site in enumerate(sites)},
        slots={str(2 ** 62 + n): {"orbital_slots": 10, "surface_slots": 10} for n in range(1000)})
    assert len(json.dumps(route._to_keep(plan, a_copy=False), ensure_ascii=False).encode()) < plans.MAX_PLAN_BYTES * 0.6


def test_slots_to_leave_empty_are_kept_as_slot_counts_are():
    """The page keeps such marks among the counts, as "keep:" and the body
    (apps/web/src/lib/features/plan/kept-free.ts), so that this check, also as
    it was before there were any, takes them and gives them back."""
    marked = a_plan(slots={**_real["slots"], "keep:1152926581393139225": {"orbital_slots": 64, "surface_slots": 1}})
    assert route._to_keep(route.ColonyPlanContent.model_validate(marked), a_copy=False) == marked


def test_what_is_kept_says_what_is_not_known():
    plan = a_plan(1, slots={"1": {"orbital_slots": None, "surface_slots": 2}})
    plan["sites"][0]["body_ref"] = None
    kept = route._to_keep(route.ColonyPlanContent.model_validate(plan), a_copy=False)
    assert kept == plan


def test_half_an_emoji_does_not_stop_the_rest_being_kept():
    plan = a_plan(1)
    plan["sites"][0]["name"] = "Good \ud83d"
    assert route.ColonyPlanContent.model_validate(plan).sites[0].name.startswith("Good \ufffd")


def test_the_migration_creates_one_table_and_nothing_else():
    text = MIGRATION.read_text(encoding="utf-8")
    assert text.lstrip().startswith("--") and "\nBEGIN;\n" in text and text.rstrip().endswith("COMMIT;")
    assert "SET LOCAL lock_timeout = '5s';" in text and b"\r\n" not in MIGRATION.read_bytes()
    code = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    statements = [" ".join(part.split()) for part in code.split(";") if part.strip()]
    assert [statement.split(" v3_private", 1)[0] for statement in statements] == [
        "BEGIN", "SET LOCAL lock_timeout = '5s'", "CREATE TABLE IF NOT EXISTS", "COMMENT ON TABLE", "COMMIT"]
    # The one DELETE in it is the rule that a row goes with its account.
    assert re.findall(r"\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|COPY|SELECT)\b[ A-Z]*", code) == ["DELETE"]
    assert "ON DELETE CASCADE" in code
    assert f"octet_length(plan::text) <= {plans.MAX_PLAN_BYTES}" in code


# -- with one -------------------------------------------------------------------------

pg = pytest.mark.db


@pytest.fixture(scope="module")
def plans_database():
    from tests import test_v3_derived_product_publication as publication
    from tests.helpers import finder_seed
    from tests.ratings_v4_pg_fixture import canonical_database

    with canonical_database() as database:
        connection = database[0]
        for name in finder_seed.migration_names():
            connection.execute((publication.MIGRATIONS / name).read_text(encoding="utf-8"))
        for account in ACCOUNTS.values():
            connection.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
        yield connection


@pytest.fixture
def database(plans_database, monkeypatch):
    # Again, over a table that is there: the owner may press it twice.
    plans_database.execute(MIGRATION.read_text(encoding="utf-8"))
    plans_database.execute("DELETE FROM v3_private.colony_plan")
    limiter.reset()
    who_is_asking_from_a_header(monkeypatch)
    return plans_database


def through(connection, scenario):
    async def run():
        pool = await the_apis_own_pool(connection)
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=an_app(pool)),
                                         base_url="http://plans.test") as client:
                return await scenario(Member(client), Member(client, "theirs"))
        finally:
            await pool.close()
    return asyncio.run(run())


def version(answer) -> int:
    return answer.json()["now"]["version"]


@pg
def test_a_plan_comes_back_as_it_was_sent_and_only_to_its_member(database):
    plan = a_plan(links={"3700000001": _real["sites"][0]["site_id"]})
    plan["sites"][0]["name"] = "<img src=x onerror=alert(1)> \U0001f680 '; DROP TABLE colony_plan; --"

    async def scenario(me, them):
        saved = await me.save(plan)
        theirs = [(await them.list()).json(), await them.plan(), (await them.save(a_plan(1))).json()["saved"]]
        return saved, await me.list(), await me.plan(), theirs, (await them.plan())["plan"]["sites"]

    saved, listed, mine, (their_list, their_plan, wrote), their_sites = through(database, scenario)
    assert saved.status_code == 200, saved.text
    assert saved.headers["cache-control"] == listed.headers["cache-control"] == "private, no-store"
    now = saved.json()["now"]
    assert saved.json()["saved"] is True and (now["there"], now["plan"]) == (True, None)
    # The time, so that no number comes back after a backup has.
    assert abs(now["version"] / 1000 - datetime.now(timezone.utc).timestamp()) < 3600
    assert listed.json() == {"ready": True, "favourites": [], "plans": [
        {"system_id64": str(HERE), "copy_id": None, "version": now["version"], "there": True}]}
    assert mine["plan"] == as_kept(plan) and mine["changed_at"] == now["changed_at"]
    assert their_list["plans"] == [] and their_plan is None and wrote is True and len(their_sites) == 1


@pg
def test_a_plan_changed_in_another_browser_is_not_written_over(database):
    async def scenario(me, them):
        first = version(await me.save(a_plan(3)))
        second = version(await me.save(a_plan(4), was=first))
        # The other browser still has the first version, and one has none.
        late = [(await me.save(a_plan(2), was=was)).json() for was in (first, 0, second + 1)]
        return first, second, late, await me.plan(), await me.save(a_plan(2), was=second)

    first, second, late, kept, last = through(database, scenario)
    assert first < second == kept["version"] < version(last) and len(kept["plan"]["sites"]) == 4
    assert [one["saved"] for one in late] == [False] * 3 and all(one["now"] == kept for one in late)
    assert last.json()["saved"] is True


@pg
def test_a_browser_knows_its_own_save_again_when_the_answer_was_lost(database):
    mine, other = uuid.uuid4(), uuid.uuid4()

    async def scenario(me, them):
        first = (await me.save(a_plan(3), save_id=mine)).json()
        again = (await me.save(a_plan(4), save_id=other)).json()
        return first, again, await me.plan()

    first, again, kept = through(database, scenario)
    assert first["saved"] is True and first["now"]["save_id"] == str(mine)
    assert again == {"saved": False, "now": kept} and kept["save_id"] == str(mine)


@pg
def test_a_save_that_changes_nothing_still_outruns_one_sent_before_it(database):
    async def scenario(me, them):
        first = version(await me.save(a_plan(3)))
        # Abandoned, and undone before the first of the two got through.
        undone = await me.save(a_plan(3), was=first)
        return first, version(undone), (await me.save(a_plan(0), was=first)).json()["saved"], await me.plan()

    first, second, late, kept = through(database, scenario)
    assert second > first and late is False and len(kept["plan"]["sites"]) == 3


@pg
def test_a_version_is_always_higher_than_the_one_before(database):
    # The Pi's clock was ahead when the plan was last written.
    ahead = int((datetime.now(timezone.utc).timestamp() + 86400) * 1000)

    async def scenario(me, them):
        await me.save(a_plan(1))
        database.execute("UPDATE v3_private.colony_plan SET version = %s", (ahead,))
        return version(await me.save(a_plan(2), was=ahead))
    assert through(database, scenario) == ahead + 1


@pg
def test_of_two_saves_at_the_same_moment_one_is_told(database):
    async def scenario(me, them):
        answers = await asyncio.gather(me.save(a_plan(2)), me.save(a_plan(3)))
        return [one.json() for one in answers], await me.plan()

    answers, kept = through(database, scenario)
    assert sorted(one["saved"] for one in answers) == [False, True]
    assert next(one for one in answers if not one["saved"])["now"] == kept


@pg
def test_an_abandoned_plan_is_a_version_like_any_other(database):
    empty = a_plan(0)

    async def scenario(me, them):
        first = version(await me.save(a_plan(3)))
        await me.save(empty, was=first)
        # A browser that was away has changed the plan as it was.
        return (await me.save(a_plan(4), was=first)).json(), await me.plan()

    late, kept = through(database, scenario)
    assert late == {"saved": False, "now": kept} and kept["plan"] == as_kept(empty)


@pg
def test_a_deleted_copy_stays_deleted(database):
    async def scenario(me, them):
        await me.save(a_plan(3))
        renamed = await me.save_copy(named("Two"), was=version(await me.save_copy(named("One"))))
        # Another member's copy of the same id is another row.
        await them.save_copy(named("Theirs"))
        deleted = [(await me.delete()).status_code, (await me.delete()).status_code]
        gone = (await me.save_copy(named("Two"))).json()
        back = [gone] + [(await me.save_copy(named("Two"), was=was)).json()
                         for was in (version(renamed), gone["now"]["version"])]
        never = await me.delete(copy_id=uuid.UUID(int=5))
        late = (await me.save_copy(named("Late"), copy_id=uuid.UUID(int=5))).json()
        return renamed, deleted, back, never.status_code, late, (await me.list()).json()["plans"], (
            await me.plan(), await them.plan(copy_id=A_COPY))

    renamed, deleted, back, never, late, listed, (plan, theirs) = through(database, scenario)
    assert renamed.json()["saved"] is True and deleted == [204] * 2 and never == 204
    for one in (*back, late):
        assert one["saved"] is False and (one["now"]["there"], one["now"]["plan"]) == (False, None)
    assert {(one["copy_id"], one["there"]) for one in listed} == {
        (None, True), (str(A_COPY), False), (str(uuid.UUID(int=5)), False)}
    assert len(plan["plan"]["sites"]) == 3 and theirs["plan"]["kept_as"]["name"] == "Theirs"


@pg
def test_only_the_newest_ids_of_deleted_copies_are_remembered(database, monkeypatch):
    monkeypatch.setattr(plans, "MAX_DELETED", 2)
    ids = [uuid.UUID(int=n) for n in range(1, 5)]

    async def scenario(me, them):
        await me.save(a_plan(1))
        await me.star(system=THERE)
        await them.delete(copy_id=ids[0])
        for one in ids:
            await me.delete(copy_id=one)
        return (await me.list()).json(), (await them.list()).json()["plans"]

    mine, theirs = through(database, scenario)
    assert [one["copy_id"] for one in mine["plans"]] == [None, str(ids[2]), str(ids[3])]
    assert mine["favourites"] == [str(THERE)] and len(theirs) == 1


@pg
def test_a_star_and_a_plan_live_apart(database):
    async def scenario(me, them):
        steps = []

        async def look(answer) -> int:
            listed = (await me.list()).json()
            steps.append((answer.status_code, listed["favourites"], [one["version"] for one in listed["plans"]]))
            return version(answer) if answer.content else 0
        await look(await me.star())
        # Starred before there was a plan: the first plan is still a new one.
        first = await look(await me.save(a_plan(2)))
        await look(await me.star(False))
        await look(await me.star())
        second = await look(await me.save(a_plan(3), was=first))
        await look(await me.star(system=THERE))
        await look(await me.star(False, system=THERE))
        await look(await me.star(False, system=THERE))
        return steps, first, second, (await them.list()).json()["favourites"]

    steps, first, second, theirs = through(database, scenario)
    here, there = str(HERE), str(THERE)
    assert steps == [
        (204, [here], []), (200, [here], [first]), (204, [], [first]), (204, [here], [first]), (200, [here], [second]),
        (204, sorted([here, there], key=int), [second]), (204, [here], [second]), (204, [here], [second])]
    assert theirs == []
    assert database.execute("SELECT count(*) FROM v3_private.colony_plan").fetchone()[0] == 1, "no star, no row"


@pg
def test_there_is_a_most_and_it_says_so(database, monkeypatch):
    monkeypatch.setattr(plans, "MAX_ROWS", 2)

    async def scenario(me, them):
        first = version(await me.save(a_plan(1)))
        await me.save_copy(named("One"))
        full = [await me.save(a_plan(1), system=THERE), await me.star(system=THERE),
                await me.save_copy(named("Two"), copy_id=uuid.UUID(int=9))]
        # What is there can still be changed, and a deleted copy makes room.
        room = [await me.save(a_plan(2), was=first), await me.star(), await me.delete(), await me.star(system=THERE)]
        monkeypatch.setattr(plans, "MAX_ROOM_BYTES", 10)
        return full, room, await me.save(a_plan(3), was=version(room[0]))

    full, room, large = through(database, scenario)
    assert [(one.status_code, one.json()["detail"]) for one in (*full, large)] == [(409, route.FULL)] * 4
    assert [one.status_code for one in room] == [200, 204, 204, 204]


@pg
def test_they_go_with_the_account_and_nobody_elses_do(database):
    account = uuid.uuid4()
    database.execute("INSERT INTO v3_identity.account (account_id) VALUES (%s)", (account,))
    for owner in (account, THEIRS):
        database.execute("INSERT INTO v3_private.colony_plan VALUES (%s, %s, %s, '{}', true, 1, NULL, now())",
                         (owner, HERE, plans.THE_PLAN))
    database.execute("DELETE FROM v3_identity.account WHERE account_id = %s", (account,))
    assert database.execute("SELECT owner_account_id FROM v3_private.colony_plan").fetchall() == [(THEIRS,)]


@pg
@pytest.mark.parametrize("plan", ["[]", "3", "\"words\"", json.dumps({"x": "x" * plans.MAX_PLAN_BYTES})],
                         ids=["a list", "a number", "words", "too large"])
def test_the_table_itself_holds_only_a_plan_of_a_size(database, plan):
    import psycopg
    with pytest.raises(psycopg.errors.CheckViolation):
        database.execute("INSERT INTO v3_private.colony_plan VALUES (%s, %s, %s, %s, false, 1, NULL, now())",
                         (MINE, HERE, plans.THE_PLAN, plan))


@pg
def test_a_members_list_is_found_by_the_key(database):
    # A table of a few pages is read whole, whatever keys it has: the question
    # is whether the key serves the statement once there is more of it.
    with database.transaction():
        database.execute("SET LOCAL enable_seqscan = off")
        explained = "\n".join(row[0] for row in database.execute(
            "EXPLAIN SELECT system_id64, copy_id, version, plan IS NOT NULL, favourite "
            "FROM v3_private.colony_plan WHERE owner_account_id = %s ORDER BY system_id64, copy_id",
            (MINE,)).fetchall())
    assert "colony_plan_pkey" in explained and "Seq Scan" not in explained, explained


@pg
def test_without_the_table_the_site_says_not_yet_and_takes_it_up_without_a_restart(database):
    async def scenario(me, them):
        database.execute("DROP TABLE v3_private.colony_plan")
        listed, *others = await me.everything()
        database.execute(MIGRATION.read_text(encoding="utf-8"))
        return listed.json(), others, (await me.save(a_plan(1))).json()["saved"], (await me.list()).json()["ready"]

    listed, others, saved, ready = through(database, scenario)
    assert listed == {"ready": False, "plans": [], "favourites": []}
    assert [(one.status_code, one.json()["detail"]) for one in others] == [(503, route.NOT_READY)] * 5
    assert saved is True and ready is True
