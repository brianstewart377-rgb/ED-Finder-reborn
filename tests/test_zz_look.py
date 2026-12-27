"""THROWAWAY, never merged: what the ports of a system with very many cost, and what a member's year costs."""
from __future__ import annotations

import asyncio
import gzip
import json
import math
import os
import resource
import time
import tracemalloc
from collections import defaultdict
from datetime import datetime, timedelta, timezone

import asyncpg
import httpx
import pytest
from fastapi import FastAPI

os.environ.setdefault("CORS_ORIGINS", "https://look-test.invalid")

from tests import test_journal_upload as upload  # noqa: E402
from tests.test_journal_upload import database as journals, journal_database  # noqa: E402,F401
from tests.test_ports_seen import (  # noqa: E402,F401
    SITE_SYSTEM, database, events_database, galaxy_schema, get_readonly_pool, limiter, markets, put_the_stations_in, record_of,
    route, the_apis_own_pool)
from edfinder_api.journal import flight_log, year  # noqa: E402
from edfinder_api.journal.event_contract import strip_payload  # noqa: E402
from tests.helpers import my_journal as j  # noqa: E402

MAIA, ALIOTH, SOL = 0, 0, 10477373803
NAMES = ("Maia", "Alioth", "Sol")


def told(out: list[str]) -> None:
    pytest.fail("\n" + "\n".join("COUNT " + line for line in out), pytrace=False)


def watched(monkeypatch, spent: dict) -> None:
    for name in ("fetch", "fetchrow", "fetchval"):
        def timed(real):
            async def one(self, query, *args, **more):
                begun = time.perf_counter()
                found = await real(self, query, *args, **more)
                spent[" ".join(query.split())[:70]].append((time.perf_counter() - begun, len(found) if isinstance(found, list) else 1))
                return found
            return one
        monkeypatch.setattr(asyncpg.Connection, name, timed(getattr(asyncpg.Connection, name)))


@pytest.mark.db
def test_ports(markets, monkeypatch):  # noqa: F811
    from tests.test_haul_sellers import records
    out = []
    held = {record["name"]: record["id64"] for record in records()}
    schema = galaxy_schema(markets)
    for name in (*NAMES, None):
        system = SITE_SYSTEM if name is None else held[name]
        put_the_stations_in(markets, record_of(system))
        markets.execute("DELETE FROM v3_observe.station_sighting")
        markets.execute(
            f"""INSERT INTO v3_observe.station_sighting (source, market_id, system_id64, system_name, station_name, station_type, economies,
                       services, landing_pads, state_sha256, source_record_ts, gateway_ts, observed_at, first_seen_at)
                SELECT 'eddn', s.market_id, s.system_id64, 'Test', s.name, 'Coriolis',
                       '[{{"name": "Industrial", "proportion": 0.8}}, {{"name": "Refinery", "proportion": 0.4}}, {{"name": "Extraction", "proportion": 0.2}}]',
                       ARRAY['dock','autodock','commodities','contacts','exploration','missions','outfitting','crewlounge','rearm','refuel','repair','shipyard',
                             'engineer','missionsgenerated','facilitator','flightcontroller','stationoperations','powerplay','searchrescue','stationMenu','shop'],
                       '{{"small": 4, "medium": 8, "large": 4}}', decode(md5(s.market_id::text || n) || md5(n::text), 'hex'),
                       now() - n * interval '5 hours', now() - n * interval '5 hours', now() - n * interval '5 hours', now()
                  FROM {schema}.stations s CROSS JOIN generate_series(1, 150) n WHERE s.market_id IS NOT NULL AND NOT s.is_fleet_carrier""")
        for table in ("v3_observe.station_sighting", schema + ".stations", schema + ".station_service_current", schema + ".station_economy_current",
                      "v3_state.haul_market", "v3_state.haul_market_station"):
            markets.execute("ANALYZE " + table)
        spent: dict = defaultdict(list)

        async def run():
            pool = await the_apis_own_pool(markets)
            app = FastAPI()
            app.state.limiter = limiter
            app.include_router(route.router)
            app.dependency_overrides[get_readonly_pool] = lambda: pool
            times = []
            try:
                async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://ports.test") as client:
                    for turn in range(8):
                        limiter.reset()
                        if turn == 3:
                            spent.clear()
                        begun = time.perf_counter()
                        answer = await client.get(f"/api/v1/systems/{system}/ports")
                        times.append((time.perf_counter() - begun) * 1000)
                return answer, times
            finally:
                await pool.close()
        with monkeypatch.context() as during:
            watched(during, spent)
            answer, times = asyncio.run(run())
        said = answer.json()
        out.append("== %s: %d ports, %d goods, %d kB (%d kB packed); first %.0f ms, then %.0f ms (middle of 5), code %d" % (
            name or "a colony", len(said["ports"]), sum(len(one["goods"]) for one in said["ports"]), len(answer.content) // 1024,
            len(gzip.compress(answer.content, 5)) // 1024, times[0], sorted(times[3:])[2], answer.status_code))
        for query, runs in sorted(spent.items(), key=lambda one: -sum(t for t, _ in one[1])):
            if (each := sorted(t for t, _ in runs)[len(runs) // 2] * 1000) >= 0.4:
                out.append("     %6.1f ms %6d rows  %s" % (each, runs[-1][1], query))
    told(out)


def a_busy_year(jumps: int):
    """Made-up flying with the real lines' own fields: the kinds the year reads, and others between them."""
    begins = datetime(2026, 1, 20, tzinfo=timezone.utc)
    step = timedelta(days=330) / jumps
    scan, mapped = strip_payload("Scan", j.PLANET)[0], strip_payload("SAAScanComplete", j.MAPPED)[0]
    species = ["Stratum Tectonicas", "Frutexa Acus", "Concha Labiata", "Tubus Compagibus", "Osseus Spiralis", "Tussock Cultro"]
    organic = {(one, stage): strip_payload("ScanOrganic", j.sampled(one, j.YU_P_D4, "2026-12-18T19:45:00Z", stage))[0]
               for one in species for stage in ("Log", "Sample", "Analyse")}
    for n in range(jumps):
        at, system = begins + step * n, 10**12 + n
        spot = [9000 * math.sin(n / 900), 60 * math.sin(n / 7), n * 2.2]
        yield "FSDJump", {"SystemAddress": str(system), "n": n}, {
            "SystemAddress": system, "StarSystem": "NGC 3324 Sector %d" % n, "StarPos": spot, "JumpDist": 41.2, "FuelUsed": 4.1, "FuelLevel": 20.2,
            "Body": "NGC 3324 Sector %d A" % n, "BodyID": 1}, at
        for body in range(6):
            yield "Scan", {"SystemAddress": str(system), "BodyID": str(body)}, {
                **scan, "SystemAddress": system, "BodyID": body, "WasDiscovered": n % 3 == 0, "WasMapped": False}, at + step * (0.1 + body * 0.1)
        for other in ("FSSDiscoveryScan", "FSSBodySignals"):
            yield other, {"SystemAddress": str(system), "n": n}, {"SystemAddress": system, "BodyCount": 20, "NonBodyCount": 3}, at + step * 0.05
        if n % 3 == 0:
            yield "SAAScanComplete", {"SystemAddress": str(system), "BodyID": "2"}, {**mapped, "SystemAddress": system, "BodyID": 2}, at + step * 0.75
        if n % 8 == 0:
            one = species[n // 8 % len(species)]
            yield "Disembark", {"SystemAddress": str(system), "BodyID": "2"}, {
                "SystemAddress": system, "BodyID": 2, "OnPlanet": True, "OnStation": False}, at + step * 0.8
            for turn, stage in enumerate(("Log", "Sample", "Analyse")):
                yield "ScanOrganic", {"SystemAddress": str(system), "BodyID": "2", "Species": organic[one, stage].get("Species"), "s": stage}, {
                    **organic[one, stage], "SystemAddress": system, "Body": 2}, at + step * (0.82 + turn * 0.02)


@pytest.mark.db
def test_year(journals, monkeypatch):  # noqa: F811
    me, out = upload.MINE, []
    monkeypatch.setattr(limiter, "enabled", False)

    async def commanders(_conn, _account):
        return [{"commander_id": me, "journal_fid": "F1", "commander_name": "Test Commander One"}]
    monkeypatch.setattr(flight_log, "verified_commanders", commanders)
    for jumps in (3_000, 13_000):
        lines = list(a_busy_year(jumps))
        with journals.transaction():
            journals.execute("SET LOCAL session_replication_role = replica")
            journals.execute("DELETE FROM v3_private.journal_event")
            with journals.cursor() as cursor, cursor.copy(
                    "COPY v3_private.journal_event (journal_event_id, owner_account_id, owner_commander_id, private_import_id, journal_file_id, "
                    "source_run_id, event_type, event_key, event_payload, event_timestamp, source_record_hash, source_offset) FROM STDIN") as copy:
                import uuid
                for offset, (kind, key, payload, at) in enumerate(lines):
                    copy.write_row((uuid.uuid4(), me, me, me, me, me, kind, json.dumps(key), json.dumps(payload), at, b"0" * 32, offset))
        journals.execute("VACUUM ANALYZE v3_private.journal_event")
        size = journals.execute("SELECT pg_relation_size('v3_private.journal_event') / 1048576, "
                                "(SELECT round(avg(pg_column_size(event_payload))) FROM v3_private.journal_event WHERE event_type = 'Scan')").fetchone()
        read = sum(kind in year.KINDS for kind, *_ in lines)
        out.append("== %d jumps: %d lines, %d of the kinds a year reads; the table %d MB, a scan %d bytes" % (jumps, len(lines), read, *size))
        for zone in ("Europe/London",):
            for how in ("time", "memory"):
                spent: dict = defaultdict(list)

                async def run():
                    pool = await upload.the_apis_own_pool(journals)
                    gaps, going = [], True

                    async def ticks():
                        last = time.perf_counter()
                        while going:
                            await asyncio.sleep(0.001)
                            now = time.perf_counter()
                            gaps.append(now - last)
                            last = now
                    ticker = asyncio.create_task(ticks())
                    year._kept.clear()
                    try:
                        begun = time.perf_counter()
                        if how == "memory":
                            tracemalloc.start()
                        found = await year.year(pool, me, "2026", None, zone, None)
                        first = time.perf_counter() - begun
                        peak = tracemalloc.get_traced_memory()[1] if how == "memory" else 0
                        begun = time.perf_counter()
                        await year.year(pool, me, "2026", None, zone, None)
                        again = time.perf_counter() - begun
                        going = False
                        await ticker
                        return found, first, again, sorted(gaps), peak
                    finally:
                        await pool.close()
                with monkeypatch.context() as during:
                    if how == "time":
                        watched(during, spent)
                    found, first, again, gaps, peak = asyncio.run(run())
                if how == "time":
                    out.append("   first look %.2f s, the next %.0f ms; everybody else waited at most %.0f ms at once, %d waits over 50 ms, %.2f s in all" % (
                        first, again * 1000, gaps[-1] * 1000, sum(one > 0.05 for one in gaps), sum(one for one in gaps if one > 0.02)))
                    for query, runs in sorted(spent.items(), key=lambda one: -sum(t for t, _ in one[1]))[:6]:
                        out.append("     %3d x, %7.0f ms in all, the longest %6.0f ms, %7d rows  %s" % (
                            len(runs), sum(t for t, _ in runs) * 1000, max(t for t, _ in runs) * 1000, sum(n for _, n in runs), query))
                    out.append("   the answer: %d jumps, %d samples, %d kB, %d points" % (found["jumps"], found["samples"], len(json.dumps(
                        found, default=str)) // 1024, sum(len(line) for one in found["routes"] for line in one["lines"])))
                else:
                    kept = tracemalloc.get_traced_memory()[0]
                    year._kept.clear()
                    import gc
                    gc.collect()
                    out.append("   memory: %.0f MB at the most while it is read, %.1f MB kept for the day; the process at most %d MB" % (
                        peak / 1048576, (kept - tracemalloc.get_traced_memory()[0]) / 1048576, resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024))
                    tracemalloc.stop()
    told(out)
