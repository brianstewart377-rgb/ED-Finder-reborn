"""Which of a member's commanders a claim and a construction site belong to
(migration 044, edfinder_api/haul/claims.py ``whose``).

A member's account can hold more than one commander. What must hold: a claim
keeps the commander who made it, and a reading the one who was docked; a build
in a claimed system is the claimer's whoever hauls to it, and nobody's while
the claimer is not known; with no claim it is the one's whose docking gave its
newest list; the same lines sent again fill in rows from before the migration
and never change a commander a row has; a member is told only of their own
commanders; a build of the site that is live before the migration works as
before; the migration rewrites no table and changes no row; and each statement
finds the member's own rows by an index.

The claim line, the sites and the depot lists are the real ones
tests/test_haul_claims.py uses; the commanders are made up.

Needs RATINGS_V4_VALIDATION_DATABASE_URL, but for the tests of the rule and of
the file. CI sets EDF_DB_TESTS_REQUIRED=1 so it cannot be skipped there.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from edfinder_api.exobiology import targets
from edfinder_api.haul import builds, claims, readings
from tests.helpers.finder_seed import _prepared, plan_nodes
from tests.test_haul_claims import CLAIMED, claim_at, two_builds
from tests.test_haul_page import database, haul, send, session  # noqa: F401
from tests.test_plugin_events import (  # noqa: F401
    MINE, MY_FID, SECOND_FID, THEIR_FID, THEIRS, depot_lists, events_database, link_another_commander,
    on_the_site, the_site, two_commanders)

MIGRATION = Path(__file__).resolve().parents[1] / "sql" / "v3" / "migrations" / "044_v3_haul_commander.sql"
CLAIMS, READINGS = "v3_private.haul_system_claim", "v3_private.haul_site_reading"
CLAIM_AT = "2026-11-14T01:51:22Z"


# -- the rule and the file, with no database ------------------------------------------------


def test_a_build_is_the_claimers_and_only_with_no_claim_the_one_who_docked():
    claimed = {7: "F1", 8: None}
    assert claims.whose(claimed, 7, "F2") == "F1"
    # Claimed by a commander not known: a docking there does not make it the hauler's.
    assert claims.whose(claimed, 8, "F2") is None
    assert claims.whose(claimed, 9, "F2") == "F2"
    assert claims.whose(None, 7, "F2") == "F2"
    assert claims.whose(claimed, None, None) is None


def test_the_migration_only_adds_an_empty_column_to_two_tables():
    text = MIGRATION.read_text(encoding="utf-8")
    code = "\n".join(line.split("--", 1)[0] for line in text.splitlines())
    assert text.lstrip().startswith("--")
    assert "\nBEGIN;\n" in text and text.rstrip().endswith("COMMIT;")
    assert "SET LOCAL lock_timeout = '5s';" in text
    assert b"\r\n" not in MIGRATION.read_bytes()
    assert re.findall(r"ALTER TABLE (\S+) (.*);", code) == [
        (CLAIMS, "ADD COLUMN IF NOT EXISTS journal_fid text"),
        (READINGS, "ADD COLUMN IF NOT EXISTS journal_fid text")]
    # Any of these would read or write the rows that are there.
    for word in ("INSERT", "UPDATE", "DELETE", "TRUNCATE", "COPY", "DROP", "SELECT", "DEFAULT", "CHECK", "NOT NULL",
                 "REFERENCES", "INDEX"):
        assert not re.search(r"\b%s\b" % word, code), word


# -- keeping the commander ------------------------------------------------------------------


@pytest.fixture
def both(two_commanders, database):  # noqa: F811
    """MINE's account with two commanders, and nothing claimed or read."""
    database.execute("DELETE FROM %s" % CLAIMS)
    return database


def claimers(connection) -> dict:
    return dict(connection.execute(
        "SELECT system_id64, journal_fid FROM %s WHERE owner_account_id = %%s" % CLAIMS, (MINE,)).fetchall())


def dockers(connection, market: int) -> list:
    return [fid for (fid,) in connection.execute(
        "SELECT journal_fid FROM %s WHERE owner_account_id = %%s AND market_id = %%s ORDER BY read_at" % READINGS,
        (MINE, market)).fetchall()]


async def answer(client, address: str = "", who: str = "mine") -> dict:
    found = await client.get("/api/v1/haul" + address, headers={"X-Test-Account": who})
    assert found.status_code == 200
    return found.json()


def test_a_claim_and_a_reading_keep_the_commander_the_plugin_sent_them_as(both):
    events, ship, site = two_builds()

    async def scenario(client, key):
        await send(client, key, [claim_at(CLAIM_AT)])
        await send(client, key, events, fid=SECOND_FID)
    session(both, scenario)
    assert claimers(both) == {CLAIMED: MY_FID}
    assert dockers(both, ship) == dockers(both, site) == [SECOND_FID]


def test_the_newest_claim_says_whose_the_system_is_whatever_order_they_come_in(both):
    async def scenario(client, key):
        seen = []
        for at, fid in ((CLAIM_AT, MY_FID), ("2026-11-20T09:00:00Z", SECOND_FID), ("2026-11-18T09:00:00Z", MY_FID)):
            await send(client, key, [claim_at(at)], fid=fid)
            seen.append(claimers(both)[CLAIMED])
        return seen
    assert session(both, scenario) == [MY_FID, SECOND_FID, SECOND_FID]


def test_sending_past_journals_again_names_rows_from_before_and_never_renames_one(both):
    events, ship, site = two_builds()
    past = [claim_at(CLAIM_AT), *events]

    def rows() -> tuple:
        return tuple(tuple(both.execute("SELECT %s FROM %s ORDER BY 1, 2" % (columns, table)).fetchall()) for columns, table
                     in (("system_id64, claimed_at", CLAIMS), ("market_id, read_at, needs::text", READINGS)))

    async def scenario(client, key):
        await send(client, key, past)
        before = rows()
        # As rows from before the migration are, all but the reading at the ship.
        both.execute("UPDATE %s SET journal_fid = NULL" % CLAIMS)
        both.execute("UPDATE %s SET journal_fid = NULL WHERE market_id = %%s" % READINGS, (site,))
        named = await send(client, key, past, fid=SECOND_FID)
        middle = claimers(both), dockers(both, site), dockers(both, ship)
        # The other commander's journals after that change nothing.
        again = await send(client, key, past)
        assert rows() == before
        return named, middle, again

    named, middle, again = session(both, scenario)
    assert middle == ({CLAIMED: SECOND_FID}, [SECOND_FID], [MY_FID])
    # Each row that was given its commander is counted as kept; the ship's list is not.
    assert (named["kept"], again["kept"]) == (2, 0)
    assert (claimers(both), dockers(both, site), dockers(both, ship)) == middle


def test_an_older_claim_does_not_name_a_newer_one_that_has_no_commander(both):
    async def scenario(client, key):
        await send(client, key, [claim_at("2026-11-20T09:00:00Z")])
        both.execute("UPDATE %s SET journal_fid = NULL" % CLAIMS)
        await send(client, key, [claim_at(CLAIM_AT)], fid=SECOND_FID)
    session(both, scenario)
    assert claimers(both) == {CLAIMED: None}


# -- what the pages are told ----------------------------------------------------------------


def test_a_build_is_listed_under_the_claimer_though_the_other_commander_hauls(both):
    events, ship, site = two_builds()

    async def scenario(client, key):
        await send(client, key, [claim_at(CLAIM_AT)])
        await send(client, key, events, fid=SECOND_FID)
        known = await answer(client), await answer(client, "/sites"), await answer(client, "/colonies")
        both.execute("UPDATE %s SET journal_fid = NULL" % CLAIMS)
        return known, await answer(client), await answer(client, "/colonies"), await answer(client, "/sites", "theirs")

    (page, sites, map_), page_unknown, map_unknown, theirs = session(both, scenario)
    commanders = [{"journal_fid": SECOND_FID, "commander_name": "Test Commander Two"},
                  {"journal_fid": MY_FID, "commander_name": "Verified commander " + MY_FID}]
    assert page["my_commanders"] == sites["my_commanders"] == map_["my_commanders"] == commanders
    assert [(one["market_id"], one["journal_fid"]) for one in page["builds"]] == [(ship, MY_FID)]
    # Plan is given the other site too, in a system nobody on the account claimed: whoever docked.
    assert {one["market_id"]: one["journal_fid"] for one in sites["sites"]} == {ship: MY_FID, site: SECOND_FID}
    assert [(one["system_id64"], one["journal_fid"]) for one in sites["claims"]] == [(str(CLAIMED), MY_FID)]
    assert [one["journal_fids"] for one in map_["colonies"]] == [[MY_FID]]
    # With the claimer not known it is nobody's, not the hauler's.
    assert [one["journal_fid"] for one in page_unknown["builds"]] == [None]
    assert [one["journal_fids"] for one in map_unknown["colonies"]] == [[]]
    # Another member is told of their own commander and nothing of these.
    assert theirs == {"sites": [], "claims": [], "my_commanders": [
        {"journal_fid": THEIR_FID, "commander_name": "Verified commander " + THEIR_FID}]}


def test_with_no_claim_a_site_is_the_ones_whose_docking_gave_its_newest_list(both):
    events, ship, site = two_builds()
    # The game's other real list at the same site, an hour later.
    later = on_the_site(depot_lists()[1], the_site(), "2026-11-20T12:01:00Z")

    async def scenario(client, key):
        await send(client, key, events)
        first = {one["market_id"]: one["journal_fid"] for one in (await answer(client))["builds"]}
        await send(client, key, [later], fid=SECOND_FID)
        return first, {one["market_id"]: one["journal_fid"] for one in (await answer(client))["builds"]}

    first, then = session(both, scenario)
    assert first == {ship: MY_FID, site: MY_FID}
    assert then == {ship: MY_FID, site: SECOND_FID}


# -- the migration --------------------------------------------------------------------------


def test_a_build_live_before_the_migration_works_and_the_migration_rewrites_nothing(both, monkeypatch):
    events, ship, site = two_builds()
    past = [claim_at(CLAIM_AT), *events]

    def tables() -> list:
        return both.execute("SELECT relname, relfilenode FROM pg_class WHERE oid IN (%s::regclass, %s::regclass) "
                            "ORDER BY 1", (CLAIMS, READINGS)).fetchall()

    async def scenario(client, key):
        receipt = await send(client, key, past)
        again = await send(client, key, past)
        return receipt, again, await answer(client), await answer(client, "/sites"), await answer(client, "/colonies")

    for table in (CLAIMS, READINGS):
        both.execute("ALTER TABLE %s DROP COLUMN journal_fid" % table)
    monkeypatch.setattr(claims, "_COMMANDER", False)
    try:
        receipt, again, page, sites, map_ = session(both, scenario)
        assert (receipt["kept"], receipt["refused"], again["kept"]) == (3, 0, 0)
        assert [one["journal_fid"] for one in page["builds"]] == [None]
        assert page["my_commanders"] == sites["my_commanders"] == map_["my_commanders"] == []
        before = tables()
    finally:
        both.execute(MIGRATION.read_text(encoding="utf-8"))
        monkeypatch.setattr(claims, "_COMMANDER", False)
    # The same files on the disk: no table was written again. Every row is there, naming nobody.
    assert tables() == before
    assert claimers(both) == {CLAIMED: None} and dockers(both, ship) == dockers(both, site) == [None]
    # Applied again, nothing changes and nothing fails; and the past journals then name them.
    both.execute(MIGRATION.read_text(encoding="utf-8"))
    session(both, scenario)
    assert claimers(both) == {CLAIMED: MY_FID} and dockers(both, ship) == dockers(both, site) == [MY_FID]


def rows_read(node: dict) -> int:
    own = node["Actual Loops"] * (node["Actual Rows"] + node.get("Rows Removed by Filter", 0)) if "Relation Name" in node else 0
    return int(own) + sum(rows_read(one) for one in node.get("Plans", []))


@pytest.mark.parametrize("with_commander", [True, False])
def test_the_newest_reading_of_each_site_is_found_without_reading_the_others(both, with_commander):
    """As picked out of all of them, for a member with many, one with one, and one with none."""
    # Sizes only, and no two readings of a site at one time: that is the table's key.
    plainly = """SELECT DISTINCT ON (market_id) market_id, read_at, system_id64, site_name, site_type, progress, complete,
                        failed, needs, {} FROM {} WHERE owner_account_id = $1 ORDER BY market_id, read_at DESC""".format(
        "journal_fid" if with_commander else "NULL::text AS journal_fid", READINGS)
    one, none = "00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"
    with both.transaction(force_rollback=True):
        both.execute("SET LOCAL session_replication_role = replica")
        both.execute("DELETE FROM " + READINGS)
        # 40 sites with 1 to 60 readings each, the newest of one the oldest of another; and a stranger's of the same sites.
        both.execute("INSERT INTO " + READINGS + " (owner_account_id, market_id, read_at, progress, complete, failed, needs, journal_fid) "
                     "SELECT account, 9007199254740000 + site * 7, now() - (site * 37 %% 41 + n * 3) * interval '1 minute', n / 100.0, "
                     "false, false, '[]', 'F' || n FROM (VALUES (%s::uuid), (gen_random_uuid())) AS whose(account) "
                     "CROSS JOIN generate_series(1, 40) AS site CROSS JOIN generate_series(1, 60) AS n WHERE n <= 1 + site * 3 %% 60", (MINE,))
        both.execute("INSERT INTO " + READINGS + " (owner_account_id, market_id, read_at, progress, complete, failed, needs) "
                     "VALUES (%s, 5, now(), 0, false, false, '[]')", (one,))
        both.execute("ANALYZE " + READINGS)
        mine = both.execute("SELECT count(*) FROM " + READINGS + " WHERE owner_account_id = %s", (MINE,)).fetchone()[0]
        for account, sites in ((MINE, 40), (one, 1), (none, 0)):
            found = _prepared(both, builds.newest_readings_sql(with_commander), [account], "")
            assert found == _prepared(both, plainly, [account], "") and len(found) == sites
        plan = _prepared(both, builds.newest_readings_sql(with_commander), [MINE], "EXPLAIN (ANALYZE, FORMAT JSON) ")[0][0]
        read = rows_read((json.loads(plan) if isinstance(plan, str) else plan)[0]["Plan"])
        assert mine > 1_000 and read <= 2 * 40


@pytest.mark.parametrize("mode", ["force_custom_plan", "force_generic_plan"])
def test_where_one_docked_last_is_asked_only_of_the_readings_since_they_were_seen(both, mode):
    """The plugin asks each minute (exobiology/targets.py ``last_seen``). Sizes only: five members with 1,200
    readings of 40 sites each, a minute apart, as long as a real one; every third is the other commander's."""
    needs = json.dumps([{"symbol": good["Name"], "required": good["RequiredAmount"], "provided": good["ProvidedAmount"],
                         "payment": good["Payment"]} for good in depot_lists()[1]["ResourcesRequired"]])
    plainly = """SELECT system_id64::text, read_at FROM {} WHERE owner_account_id = $1 AND journal_fid = $2
                  ORDER BY read_at DESC LIMIT 1""".format(READINGS)
    with both.transaction(force_rollback=True):
        both.execute("SET LOCAL session_replication_role = replica")
        both.execute("SET LOCAL plan_cache_mode = " + mode)
        both.execute("DELETE FROM " + READINGS)
        both.execute("INSERT INTO " + READINGS + " (owner_account_id, market_id, read_at, system_id64, progress, complete, failed, needs, journal_fid) "
                     "SELECT account, 9007199254740000 + n %% 40, now() - n * interval '1 minute', n, 0, false, false, %s::jsonb, "
                     "CASE WHEN n %% 3 = 1 THEN %s ELSE %s END FROM (SELECT %s::uuid AS account UNION ALL "
                     "SELECT gen_random_uuid() FROM generate_series(1, 4)) AS whose CROSS JOIN generate_series(1, 1200) AS n",
                     (needs, SECOND_FID, MY_FID, MINE))
        both.execute("ANALYZE " + READINGS)
        ago = {n: both.execute("SELECT now() - %s * interval '1 minute'", (n,)).fetchone()[0] for n in (1, 2, 5)}
        for fid, newest in ((MY_FID, 2), (SECOND_FID, 1)):
            for since in (None, ago[5]):
                found = _prepared(both, targets.DOCKED_OF_ONE_SQL, [MINE, since, fid], "")
                assert found == _prepared(both, plainly, [MINE, fid], "") == [(str(newest), ago[newest])]
            # The place known already is as new: at that very second it is the better one.
            assert _prepared(both, targets.DOCKED_OF_ONE_SQL, [MINE, ago[newest], fid], "") == []
        plan = _prepared(both, targets.DOCKED_OF_ONE_SQL, [MINE, ago[5], MY_FID], "EXPLAIN (ANALYZE, FORMAT JSON) ")[0][0]
        assert rows_read((json.loads(plan) if isinstance(plan, str) else plan)[0]["Plan"]) <= 4


@pytest.mark.parametrize("mode", ["force_custom_plan", "force_generic_plan"])
def test_each_statement_finds_the_members_own_rows_by_an_index(both, mode):
    """Sizes only: twenty members, each with 500 claims and 2,000 readings of 200 sites."""
    with both.transaction(force_rollback=True):
        both.execute("SET LOCAL session_replication_role = replica")
        members = ("(SELECT %s::uuid AS account UNION ALL SELECT gen_random_uuid() FROM generate_series(1, 19)) AS members "
                   "CROSS JOIN generate_series(1, %s) AS n ORDER BY 1, 2")
        both.execute("INSERT INTO " + CLAIMS + " (owner_account_id, system_id64, system_name, claimed_at) "
                     "SELECT account, n, 'x', now() FROM " + members, (MINE, 500))
        both.execute("INSERT INTO " + READINGS + " (owner_account_id, market_id, read_at, progress, complete, failed, needs) "
                     "SELECT account, 1 + n / 10, now() - n * interval '1 minute', 0, false, false, '[]' FROM " + members,
                     (MINE, 2000))
        both.execute("ANALYZE " + CLAIMS)
        both.execute("ANALYZE " + READINGS)
        both.execute("SET LOCAL jit = off")
        both.execute("SELECT set_config('plan_cache_mode', %s, true)", (mode,))
        for statement, values in (
                (claims.claims_sql(True), [MINE]), (builds.newest_readings_sql(True), [MINE]),
                (readings.NAME_THE_COMMANDER_SQL, [MINE, 7, "2026-11-20T12:01:00Z", MY_FID])):
            found = _prepared(both, statement, values, "EXPLAIN (FORMAT JSON) ")[0][0]
            nodes = list(plan_nodes((json.loads(found) if isinstance(found, str) else found)[0]["Plan"]))
            assert "Seq Scan" not in {node["Node Type"] for node in nodes}
            looks = [node for node in nodes if node.get("Index Name")]
            assert looks and all("owner_account_id" in node["Index Cond"] for node in looks)
