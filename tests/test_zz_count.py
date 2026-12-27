"""THROWAWAY, never merged: how many questions each address of a page costs the database, and how many
rows they read for how many they give. The same made-up evening (tests/helpers/evening.py) on two builds."""
from __future__ import annotations

import importlib
import json
import os
import pkgutil
import re
from datetime import timedelta

import asyncpg
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://count-test.invalid")

from tests.helpers import evening as told  # noqa: E402
from tests.test_an_evening import clock, evening_database, site, the_evening  # noqa: E402,F401

SMALL = re.compile(r"^\s*(BEGIN|COMMIT|ROLLBACK|SET |SAVEPOINT|RELEASE|START|SELECT set_config|SELECT to_regclass|SELECT EXISTS \(\s*SELECT 1 FROM information_schema)", re.I)
HOME, FAR = told.SYSTEMS["home"], told.SYSTEMS["far"]
PATHS = [
    "/api/v1/changes", "/api/v1/exobiology/last-seen", "/api/v1/exobiology/my-samples", "/api/v1/exobiology/where-to-sell",
    "/api/v1/exobiology/targets?near=here", "/api/v1/exobiology/targets", "/api/v1/exobiology/flown-past", "/api/v1/exobiology/codex",
    "/api/v1/haul", "/api/v1/haul/sites", "/api/v1/haul/carriers", "/api/v1/haul/colonies", "/api/v1/haul/sellers?reach=50",
    "/api/v1/haul/carrier-link", "/api/v1/route", "/api/v1/trips-ahead", "/api/v1/journal/trips", "/api/v1/marks?kinds=planet",
    "/api/v1/plugin/keys", "/api/v1/notes", "/api/v1/my-plans", "/api/v1/my-factions", "/api/v1/auth/commanders"]


def scans(node: dict) -> int:
    read = 0
    if "Relation Name" in node or node.get("Node Type") == "Bitmap Index Scan":
        read = node["Actual Loops"] * (node["Actual Rows"] + node.get("Rows Removed by Filter", 0) + node.get("Rows Removed by Index Recheck", 0))
    return int(read) + sum(scans(one) for one in node.get("Plans", []))


@pytest.mark.db
def test_count(site, clock, tmp_path, monkeypatch):  # noqa: F811
    from edfinder_api import main, routers
    from edfinder_api.deps import get_pool, get_redis
    import httpx

    e = told.Evening(site, clock, tmp_path, 0)
    the_evening(e)
    out = []
    member = importlib.import_module("edfinder_api.routers.haul").get_request_user
    for one in pkgutil.iter_modules(routers.__path__):
        module = importlib.import_module("edfinder_api.routers." + one.name)
        if hasattr(module, "get_request_user"):
            monkeypatch.setattr(module, "get_request_user", member)
    main.app.dependency_overrides[get_pool] = lambda: site.pool
    main.app.dependency_overrides[get_redis] = lambda: None
    site.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://evening.test")
    # Their samples were sold at their own carrier, once; and one trip is planned, one list goes to the carrier.
    db = site.connection
    carrier = db.execute("SELECT carrier_id, callsign, system_id64 FROM v3_private.haul_carrier LIMIT 1").fetchone()
    out.append("carrier %s, member %s" % (carrier is not None, e.me))
    try:
        sold = db.execute("UPDATE v3_private.journal_event SET event_key = event_key || jsonb_build_object('MarketID', %s::bigint) "
                          "WHERE event_type = 'SellOrganicData' AND owner_account_id = %s", (carrier[0], site.accounts[e.me])).rowcount
        out.append("sales at the carrier: %s" % sold)
    except Exception as error:  # noqa: BLE001
        out.append("no sale at the carrier: %s" % str(error)[:150])
    stop = {"system_id64": str(FAR), "system": "Test"}
    for method, path, body in (
            ("POST", "/api/v1/trips-ahead", {"name": "Test trip", "stops": [stop], "ends_there": False}),
            ("PUT", "/api/v1/route", {"kind": "buying", "commander": e.pilots["Two"].fid, "stops": [
                {"system_id64": str(HOME), "system": "Test", "market_id": carrier[0], "station": "AAA-000", "goods": []}]})):
        code, said = site.page(e.me, method, path, body)
        out.append("%s %s: %s %s" % (method, path, code, "" if code < 300 else str(said)[:200]))
    try:
        monkeypatch.setattr(importlib.import_module("edfinder_api.exobiology.sell_now"), "WORTH_SAYING", 0)
    except ImportError:
        pass

    asked: list[tuple[str, tuple]] = []
    plain = asyncpg.Connection.fetchval
    for name in ("fetch", "fetchrow", "fetchval", "execute"):
        method = getattr(asyncpg.Connection, name)

        def counted(real):
            async def one(self, query, *args, **more):
                read = None
                if re.match(r"\s*(SELECT|WITH)", query, re.I) and not SMALL.match(query):
                    try:
                        plan = await plain(self, "EXPLAIN (ANALYZE, FORMAT JSON) " + query, *args)
                        plan = (json.loads(plan) if isinstance(plan, str) else plan)[0]["Plan"]
                        read = scans(plan), int(plan["Actual Rows"])
                    except asyncpg.PostgresError:
                        if self.is_in_transaction():
                            raise
                asked.append((query, read))
                return await real(self, query, *args, **more)
            return one
        monkeypatch.setattr(asyncpg.Connection, name, counted(method))

    def told_of(what: str, code: int) -> None:
        real = [(query, read) for query, read in asked if not SMALL.match(query)]
        rows = sum(read[0] for _, read in real if read)
        out.append("#%s | code %s | questions %d | small ones %d | rows read %d" % (what, code, len(real), len(asked) - len(real), rows))
        for query, read in sorted((one for one in real if one[1]), key=lambda one: -one[1][0])[:4]:
            if read[0] >= 40:
                out.append("    read %d gave %d: %s" % (*read, " ".join(query.split())[:110]))
        asked.clear()

    for path in PATHS:
        asked.clear()
        code, said = site.page(e.me, "GET", path)
        told_of(path, code)
    pc = e.pcs["gaming PC"]
    secret = pc.config.get_str(told.plugin.KEY_SETTING)
    for who_flies in ("One", "Two"):
        for body in ({"fid": e.pilots[who_flies].fid, "playing": True, "sends_exploration": True, "unsold": True, "sell": True, "elsewhere": True},
                     {"fid": e.pilots[who_flies].fid, "playing": True, "sends_exploration": True, "unsold": True}):
            for turn in (1, 2):
                asked.clear()
                clock.put(clock.now + timedelta(seconds=60))
                answer = site.ask("POST", "/api/v1/plugin/route", body, {"Authorization": "Bearer " + secret})
                told_of("plugin asks, %s flies, %s, time %d" % (who_flies, "all" if "sell" in body else "as 0.20", turn), answer.status_code)
                if turn == 2 and answer.status_code == 200:
                    out.append("    says %s" % str({k: v for k, v in answer.json().items() if k in ("unsold", "sent_elsewhere")})[:230])
    main.app.dependency_overrides.clear()
    pytest.fail("\n" + "\n".join("COUNT " + line for line in out), pytrace=False)
