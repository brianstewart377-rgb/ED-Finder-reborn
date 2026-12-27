"""THROWAWAY, never merged: what it costs to ask where one commander last docked at a site."""
from __future__ import annotations

import json
import os

import pytest

os.environ.setdefault("CORS_ORIGINS", "https://sizes-test.invalid")

from edfinder_api.exobiology import targets  # noqa: E402
from tests.helpers.finder_seed import _prepared  # noqa: E402
from tests.test_haul_commanders import *  # noqa: E402,F401,F403
from tests.test_haul_commanders import MINE, MY_FID, READINGS, SECOND_FID, depot_lists  # noqa: E402

SINCE = targets.DOCKED_OF_ONE_SQL
BEFORE = SINCE.replace(" AND read_at > coalesce($2::timestamptz, '-infinity')", "").replace("$3", "$2")
SITES = f"""WITH RECURSIVE site AS (
    (SELECT market_id FROM {READINGS} WHERE owner_account_id = $1 ORDER BY market_id LIMIT 1)
    UNION ALL
    SELECT (SELECT next.market_id FROM {READINGS} next WHERE next.owner_account_id = $1 AND next.market_id > site.market_id
             ORDER BY next.market_id LIMIT 1)
      FROM site WHERE site.market_id IS NOT NULL
)
SELECT newest.system_id64::text AS system_id64, newest.read_at AS seen_at FROM site CROSS JOIN LATERAL (
    SELECT system_id64, read_at FROM {READINGS} WHERE owner_account_id = $1 AND market_id = site.market_id
       AND system_id64 IS NOT NULL AND read_at > coalesce($2::timestamptz, '-infinity') AND journal_fid = $3 ORDER BY read_at DESC LIMIT 1) newest
 ORDER BY newest.read_at DESC LIMIT 1"""


@pytest.mark.db
def test_sizes(both):  # noqa: F811
    assert BEFORE.count("$") == 2 and "read_at >" not in BEFORE
    needs = json.dumps([{"symbol": good["Name"].strip("$;").removesuffix("_name"), "required": good["RequiredAmount"],
                         "provided": good["ProvidedAmount"], "payment": good["Payment"]} for good in depot_lists()[1]["ResourcesRequired"]])
    out = []
    for sites, each in ((60, 20), (150, 40), (300, 100)):
        with both.transaction(force_rollback=True):
            both.execute("SET LOCAL session_replication_role = replica")
            both.execute("INSERT INTO " + READINGS + " (owner_account_id, market_id, read_at, system_id64, site_name, site_type, progress, "
                         "complete, failed, needs, journal_fid) SELECT account, 1000 + mod(n, %s), now() - n * interval '7 minutes', 1 + mod(n, %s), "
                         "'Orbital Construction Site: Test', 'x', 0, false, false, %s::jsonb, %s FROM (SELECT %s::uuid AS account UNION ALL "
                         "SELECT gen_random_uuid() FROM generate_series(1, 4)) m CROSS JOIN generate_series(1, %s) n ORDER BY n",
                         (sites, sites, needs, MY_FID, MINE, sites * each))
            both.execute("ANALYZE " + READINGS)
            for setting in ("jit = off", "work_mem = '32MB'", "random_page_cost = 1.1"):
                both.execute("SET LOCAL " + setting)
            out.append("== %d sites, %d readings, all of the hauler" % (sites, sites * each))
            for mode in ("force_custom_plan", "force_generic_plan"):
                both.execute("SET LOCAL plan_cache_mode = " + mode)
                for who, fid in (("hauler", MY_FID), ("explorer", SECOND_FID)):
                    for since in (None, "30 days", "1 day", "1 minute"):
                        at = None if since is None else both.execute("SELECT now() - %s::interval", (since,)).fetchone()[0]
                        answers = []
                        for name, statement, values in (("before", BEFORE, [MINE, fid]), ("since", SINCE, [MINE, at, fid]), ("site by site", SITES, [MINE, at, fid])):
                            answers.append(_prepared(both, statement, values, ""))
                            times = []
                            for _ in range(5):
                                found = _prepared(both, statement, values, "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ")[0][0]
                                found = (json.loads(found) if isinstance(found, str) else found)[0]
                                times.append(found["Execution Time"])
                            plan, kinds = found["Plan"], []

                            def walk(node):
                                if node.get("Relation Name"):
                                    kinds.append("%s x%d searches %s" % (node["Node Type"], node["Actual Loops"], node.get("Index Searches", "-")))
                                elif "Index Name" in node:
                                    kinds.append("%s searches %s" % (node["Node Type"], node.get("Index Searches", "-")))
                                for one in node.get("Plans", []):
                                    walk(one)
                            walk(plan)
                            out.append("%-7s %-8s since %-9s %-13s %7.2f ms %6d pages  %s" % (
                                mode[6:13], who, since, name, sorted(times)[2], plan.get("Shared Hit Blocks", 0) + plan.get("Shared Read Blocks", 0), "; ".join(kinds)[:110]))
                        newer = [one for one in answers[0] if at is None or one[1] > at]
                        if not newer == answers[1] == answers[2]:
                            out.append("   NOT THE SAME " + str(answers))
    pytest.fail("\n" + "\n".join("COUNT " + line for line in out), pytrace=False)
