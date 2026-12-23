# ruff: noqa
"""THROWAWAY: what the newer-reading rule costs at the Pi's sizes. Not to be merged."""
import json
import pytest
from edfinder_api.haul import carrier_fuel, sellers
from tests.helpers.finder_seed import _prepared
from tests.test_haul_page import database  # noqa: F401
from tests.test_haul_sellers import markets, depot_lists, to_buy_of  # noqa: F401
from tests.test_plugin_events import events_database  # noqa: F401

OLD_OFFERS = "\nWITH wanted AS (\n    SELECT c.commodity_id, c.symbol, w.to_buy\n      FROM unnest($4::text[], $5::int[]) AS w(symbol, to_buy)\n      JOIN v3_vocab.commodity c ON c.symbol = w.symbol\n), here AS (\n    SELECT $1::float8 AS x, $2::float8 AS y, $3::float8 AS z, $6::float8 AS r\n), mine AS (\n    SELECT m.system_id64, cube_distance(cube(array[m.x, m.y, m.z]), cube(array[here.x, here.y, here.z])) AS ly\n      FROM here, unnest($16::bigint[], $17::float8[], $18::float8[], $19::float8[]) AS m(system_id64, x, y, z)\n     WHERE NOT EXISTS (SELECT 1 FROM v3_state.reach_anchor known WHERE known.system_id64 = m.system_id64)\n), near AS (\n    SELECT a.system_id64, cube_distance(a.position, cube(array[here.x, here.y, here.z])) AS ly\n      FROM here, v3_state.reach_anchor a\n     WHERE a.position <@ cube(array[here.x - here.r, here.y - here.r, here.z - here.r],\n                              array[here.x + here.r, here.y + here.r, here.z + here.r])\n       AND cube_distance(a.position, cube(array[here.x, here.y, here.z])) <= here.r\n    UNION ALL\n    SELECT mine.system_id64, mine.ly FROM here, mine WHERE mine.ly <= here.r\n), offers AS (\n    SELECT s.market_id, s.station_name, s.station_type, s.system_id64, near.ly,\n           s.distance_to_arrival_ls, s.largest_pad, s.market_updated_at,\n           w.symbol, m.buy_price, m.supply,\n           row_number() OVER (\n               PARTITION BY w.commodity_id\n               ORDER BY (m.supply >= w.to_buy) DESC,\n                        CASE WHEN $9::boolean THEN m.buy_price ELSE 0 END,\n                        near.ly, s.distance_to_arrival_ls NULLS LAST, s.market_id) AS place\n      FROM near\n      JOIN v3_state.haul_market_station s ON s.system_id64 = near.system_id64\n      JOIN v3_state.haul_market m ON m.market_id = s.market_id\n      JOIN wanted w ON w.commodity_id = m.commodity_id\n     WHERE (s.largest_pad = ANY($7::text[]) OR ($10::boolean AND s.largest_pad IS NULL))\n       AND ($8::boolean OR s.market_updated_at >= now() - interval '30 days')\n       AND (NOT $12::boolean OR m.supply >= w.to_buy)\n       AND (NOT $13::boolean OR NOT (lower(coalesce(s.station_type, '')) LIKE ANY ($15::text[])))\n       AND ($14::float8 IS NULL OR s.distance_to_arrival_ls <= $14::float8)\n)\nSELECT market_id, station_name, station_type, system_id64, ly, distance_to_arrival_ls, largest_pad,\n       market_updated_at, symbol, buy_price, supply\n  FROM offers\n WHERE place <= $11::int\n"
OLD_STATIONS = "\nWITH wanted AS (\n    SELECT c.commodity_id, c.symbol, w.to_buy\n      FROM unnest($4::text[], $5::int[]) AS w(symbol, to_buy)\n      JOIN v3_vocab.commodity c ON c.symbol = w.symbol\n), here AS (\n    SELECT $1::float8 AS x, $2::float8 AS y, $3::float8 AS z, $6::float8 AS r\n), mine AS (\n    SELECT m.system_id64, cube_distance(cube(array[m.x, m.y, m.z]), cube(array[here.x, here.y, here.z])) AS ly\n      FROM here, unnest($16::bigint[], $17::float8[], $18::float8[], $19::float8[]) AS m(system_id64, x, y, z)\n     WHERE NOT EXISTS (SELECT 1 FROM v3_state.reach_anchor known WHERE known.system_id64 = m.system_id64)\n), near AS (\n    SELECT a.system_id64, cube_distance(a.position, cube(array[here.x, here.y, here.z])) AS ly\n      FROM here, v3_state.reach_anchor a\n     WHERE a.position <@ cube(array[here.x - here.r, here.y - here.r, here.z - here.r],\n                              array[here.x + here.r, here.y + here.r, here.z + here.r])\n       AND cube_distance(a.position, cube(array[here.x, here.y, here.z])) <= here.r\n    UNION ALL\n    SELECT mine.system_id64, mine.ly FROM here, mine WHERE mine.ly <= here.r\n), found AS (\n    SELECT s.market_id, s.station_name, s.station_type, s.system_id64, near.ly,\n           s.distance_to_arrival_ls, s.largest_pad, s.market_updated_at,\n           w.symbol, m.buy_price, m.supply, w.to_buy\n      FROM near\n      JOIN v3_state.haul_market_station s ON s.system_id64 = near.system_id64\n      JOIN v3_state.haul_market m ON m.market_id = s.market_id\n      JOIN wanted w ON w.commodity_id = m.commodity_id\n     WHERE (s.largest_pad = ANY($7::text[]) OR ($10::boolean AND s.largest_pad IS NULL))\n       AND ($8::boolean OR s.market_updated_at >= now() - interval '30 days')\n       AND (NOT $12::boolean OR m.supply >= w.to_buy)\n       AND (NOT $13::boolean OR NOT (lower(coalesce(s.station_type, '')) LIKE ANY ($15::text[])))\n       AND ($14::float8 IS NULL OR s.distance_to_arrival_ls <= $14::float8)\n), best AS (\n    SELECT market_id\n      FROM found\n     GROUP BY market_id\n     ORDER BY count(*) FILTER (WHERE supply >= to_buy) DESC,\n              sum(least(supply, to_buy)) DESC,\n              CASE WHEN $9::boolean THEN sum(buy_price::float8 * least(supply, to_buy)) ELSE 0 END,\n              min(market_updated_at) < now() - interval '30 days',\n              min(ly), min(distance_to_arrival_ls) NULLS LAST, market_id\n     LIMIT $11::int\n)\nSELECT found.market_id, station_name, station_type, system_id64, ly, distance_to_arrival_ls, largest_pad,\n       market_updated_at, symbol, buy_price, supply, to_buy\n  FROM found\n  JOIN best USING (market_id)\n"
OLD_FUEL = '\nSELECT near.system_id64, near.distance, station.*\n  FROM (SELECT anchor.system_id64, anchor.position <-> cube(array[$1, $2, $3]::float8[]) AS distance\n          FROM v3_state.reach_anchor anchor\n         ORDER BY anchor.position <-> cube(array[$1, $2, $3]::float8[])\n         LIMIT 500) near\n CROSS JOIN LATERAL (\n    SELECT s.market_id, s.station_name, s.largest_pad, s.distance_to_arrival_ls, s.market_updated_at, stock.supply\n      FROM v3_state.haul_market_station s\n      JOIN v3_state.haul_market stock\n        ON stock.market_id = s.market_id\n       AND stock.commodity_id = (SELECT good.commodity_id FROM v3_vocab.commodity good WHERE good.symbol = $4)\n     WHERE s.system_id64 = near.system_id64 AND stock.supply >= $5\n    OFFSET 0\n ) station\n ORDER BY near.distance\n LIMIT 40\n'


@pytest.mark.db
def test_time_it(markets):  # noqa: F811
    db = markets
    import time, psycopg
    began = time.monotonic()
    db.execute("SET session_replication_role = replica")
    db.execute("INSERT INTO v3_state.reach_anchor (system_id64, position) SELECT 5000000000000 + n, cube(array["
               "300 * r * sin(b) * cos(a), 120 * r * cos(b), 300 * r * sin(b) * sin(a)]::float8[]) FROM (SELECT n, power(random(), 0.45) r, "
               "6.2832 * random() a, 3.1416 * random() b FROM generate_series(1, 100000) n) made")
    db.execute("INSERT INTO v3_state.haul_market_station (market_id, system_id64, station_name, station_type, largest_pad, "
               "distance_to_arrival_ls, market_updated_at, seen_fill_id) SELECT 6000000000000 + n, 5000000000000 + 1 + (n % 100000), "
               "'Made up ' || n, 'Outpost', (ARRAY['L','M','S'])[1 + n % 3], random() * 5000, now() - random() * interval '200 days', "
               "(SELECT max(fill_id) FROM v3_state.haul_market_fill) FROM generate_series(1, 250000) n")
    db.execute("INSERT INTO v3_state.haul_market (market_id, commodity_id, buy_price, supply) SELECT 6000000000000 + n, c.commodity_id, 100, "
               "1 + (random() * 9000)::int FROM generate_series(1, 250000) n CROSS JOIN (SELECT commodity_id, row_number() OVER () k "
               "FROM v3_vocab.commodity WHERE construction OR symbol = 'tritium') c WHERE (n * 7 + c.k * 13) % 10 < 2")
    lines = ["filled in %d s" % (time.monotonic() - began)]
    db.execute("SET statement_timeout = '20s'")
    def look(count):
        db.execute("TRUNCATE v3_observe.market_seen")
        db.execute("INSERT INTO v3_observe.market_seen SELECT 6000000000000 + n * 7, 5000000000000 + 1 + (n * 7 %% 100000), now(), 'Made up', "
                   "'Outpost', 'L', 5, g.a, g.p, g.s FROM generate_series(1, %d) n CROSS JOIN (SELECT array_agg(commodity_id::int) a, "
                   "array_agg(100) p, array_agg(500) s FROM (SELECT commodity_id FROM v3_vocab.commodity WHERE construction LIMIT 17) x) g" % count)
        db.execute("VACUUM ANALYZE v3_observe.market_seen")
    db.execute("VACUUM ANALYZE v3_state.haul_market_station, v3_state.haul_market, v3_state.reach_anchor")
    wanted = to_buy_of(depot_lists()[0])
    names = sorted(wanted)
    def ask(reach, goods, cap):
        return [0.0, 0.0, 0.0, goods, [wanted[g] for g in goods], float(reach), ["L"], True, False, False, cap, False, False, None,
                ["%planetary%", "%settlement%"], [], [], [], []]
    def timed(label, sql, params):
        ms = []
        for _ in range(3):
            try:
                found = _prepared(db, sql, params, "EXPLAIN (ANALYZE, FORMAT JSON) ")[0][0]
            except psycopg.errors.QueryCanceled:
                lines.append("%-44s over 20 s" % label)
                return None
            ms.append(round(found[0]["Execution Time"] + found[0]["Planning Time"], 1))
        lines.append("%-44s %s ms, rows %s" % (label, ms, found[0]["Plan"]["Actual Rows"]))
        return found
    for count in (0, 12000, 40000):
        look(count)
        size = db.execute("SELECT pg_size_pretty(pg_relation_size('v3_observe.market_seen')), pg_size_pretty(pg_total_relation_size("
                          "'v3_observe.market_seen'))").fetchone()
        lines.append("== %d rows of the feed, %s, with indexes %s; goods to buy %d" % (count, *size, len(names)))
        for reach, goods in ((50, names), (150, names), (500, names[:3])):
            for what, before, after, cap in (("offers", OLD_OFFERS, sellers.offers_sql, 50), ("stations", OLD_STATIONS, sellers.stations_sql, 60)):
                if not count:
                    timed("%s %d ly, main" % (what, reach), before, ask(reach, goods, cap))
                    timed("%s %d ly, before 061" % (what, reach), after(False), ask(reach, goods, cap))
                timed("%s %d ly, with 061" % (what, reach), after(True), ask(reach, goods, cap))
        if not count:
            timed("fuel, main", OLD_FUEL, [0.0, 0.0, 0.0, "tritium", 500])
            timed("fuel, before 061", carrier_fuel.nearest_sql(False), [0.0, 0.0, 0.0, "tritium", 500])
        last = timed("fuel, with 061", carrier_fuel.nearest_sql(True), [0.0, 0.0, 0.0, "tritium", 500])
    lines.append("in reach of 150 ly: %d systems; goods rows %d" % (db.execute("SELECT count(*) FROM v3_state.reach_anchor WHERE "
                 "cube_distance(position, cube(array[0,0,0]::float8[])) <= 150").fetchone()[0], db.execute("SELECT count(*) FROM v3_state.haul_market").fetchone()[0]))
    raise AssertionError("TIMES\n" + "\n".join(lines))
