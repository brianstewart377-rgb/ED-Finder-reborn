"""THROWAWAY, never merged: what it costs to find the newest reading of each building site, as it is and by one
look for each site, at sizes of today and of a year or two."""
from __future__ import annotations

import json
import os

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://sizes-test.invalid")

from edfinder_api.exobiology import targets  # noqa: E402
from edfinder_api.haul import builds  # noqa: E402
from tests.helpers.finder_seed import _prepared  # noqa: E402
from tests.test_haul_commanders import *  # noqa: E402,F401,F403
from tests.test_haul_commanders import MINE, MY_FID, READINGS, depot_lists  # noqa: E402

COLUMNS = "market_id, read_at, system_id64, site_name, site_type, progress, complete, failed, needs, journal_fid"
SITE = f"""WITH RECURSIVE site AS (
    (SELECT market_id FROM {READINGS} WHERE owner_account_id = $1 ORDER BY market_id LIMIT 1)
    UNION ALL
    SELECT (SELECT next.market_id FROM {READINGS} next WHERE next.owner_account_id = $1 AND next.market_id > site.market_id
             ORDER BY next.market_id LIMIT 1)
      FROM site WHERE site.market_id IS NOT NULL
)"""
NEWEST = SITE + f"""
SELECT newest.* FROM site CROSS JOIN LATERAL (
    SELECT {COLUMNS} FROM {READINGS} WHERE owner_account_id = $1 AND market_id = site.market_id ORDER BY read_at DESC LIMIT 1) newest
 ORDER BY newest.market_id"""
DOCKED = SITE + f"""
SELECT newest.system_id64::text AS system_id64, newest.read_at AS seen_at FROM site CROSS JOIN LATERAL (
    SELECT system_id64, read_at FROM {READINGS} WHERE owner_account_id = $1 AND market_id = site.market_id
       AND system_id64 IS NOT NULL AND journal_fid = $2 ORDER BY read_at DESC LIMIT 1) newest
 ORDER BY newest.read_at DESC LIMIT 1"""


@pytest.mark.db
def test_sizes(both):  # noqa: F811
    needs = json.dumps([{"symbol": good["Name"].strip("$;").removesuffix("_name"), "required": good["RequiredAmount"],
                         "provided": good["ProvidedAmount"], "payment": good["Payment"]} for good in depot_lists()[1]["ResourcesRequired"]])
    out = ["%d goods, %d letters" % (needs.count("symbol"), len(needs))]
    for sites, each in ((40, 10), (60, 20), (150, 40), (300, 100)):
        with both.transaction(force_rollback=True):
            both.execute("SET LOCAL session_replication_role = replica")
            both.execute("INSERT INTO " + READINGS + " (owner_account_id, market_id, read_at, system_id64, site_name, site_type, progress, "
                         "complete, failed, needs, journal_fid) SELECT account, 1000 + mod(n, %s), now() - n * interval '7 minutes', 1 + mod(n, %s), "
                         "'Orbital Construction Site: Test', 'x', 0, false, false, %s::jsonb, %s FROM (SELECT %s::uuid AS account UNION ALL "
                         "SELECT gen_random_uuid() FROM generate_series(1, 4)) m CROSS JOIN generate_series(1, %s) n ORDER BY n",
                         (sites, sites, needs, MY_FID, MINE, sites * each))
            both.execute("ANALYZE " + READINGS)
            both.execute("SET LOCAL jit = off")
            both.execute("SET LOCAL work_mem = '32MB'")
            both.execute("SET LOCAL random_page_cost = 1.1")
            both.execute("SET LOCAL plan_cache_mode = force_custom_plan")
            size = both.execute("SELECT pg_relation_size(%s) / 8192", (READINGS,)).fetchone()[0]
            out.append("== %d sites, %d readings of theirs; the table has %d pages for five members" % (sites, sites * each, size))
            same = []
            for name, statement, values in (("newest of each, now", builds.newest_readings_sql(True), [MINE]), ("newest of each, by site", NEWEST, [MINE]),
                                            ("newest of all, now", targets.DOCKED_OF_ONE_SQL, [MINE, MY_FID]), ("newest of all, by site", DOCKED, [MINE, MY_FID])):
                same.append(_prepared(both, statement, values, ""))
                times = []
                for _ in range(5):
                    found = _prepared(both, statement, values, "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ")[0][0]
                    found = (json.loads(found) if isinstance(found, str) else found)[0]
                    times.append(found["Execution Time"])
                plan = found["Plan"]
                pages = plan.get("Shared Hit Blocks", 0) + plan.get("Shared Read Blocks", 0)
                kinds = []

                def walk(node):
                    if node.get("Relation Name"):
                        kinds.append("%s %s x%d" % (node["Node Type"], node.get("Index Name", ""), node["Actual Loops"]))
                    for one in node.get("Plans", []):
                        walk(one)
                walk(plan)
                out.append("   %-26s %7.2f ms  %6d pages  planned in %.2f ms  %s" % (name, sorted(times)[2], pages, found["Planning Time"], "; ".join(kinds)[:150]))
            out.append("   the same answers: %s %s" % (sorted(map(str, same[0])) == sorted(map(str, same[1])), str(same[2]) == str(same[3])))
    pytest.fail("\n" + "\n".join("COUNT " + line for line in out), pytrace=False)
