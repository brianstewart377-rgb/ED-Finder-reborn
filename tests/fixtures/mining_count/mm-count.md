# A count on the Pi for mining merits

One command for the Raspberry Pi. **It changes nothing:** it only counts, and the database is told to refuse any change. There are no names in what it prints.

**Why.** It tells how many systems held by a power have a ring with hotspots and a market. That decides how large the new list would be, and whether it is worth building.

**When.** Between 12:00 and 15:30, or in the evening after 19:30, when no nightly job is running.

**How long.** About half a minute, I think. Each of its four parts stops by itself after 90 seconds at the most.

A command to run in a terminal on the Raspberry Pi. It is one long line: copy the whole block, paste it, press Enter once.

```bash
sudo docker exec edfinder-v3-phase4c-full-20260827_r5-postgres psql -X -q -P pager=off -U edfinder_v3 -d edfinder_v3_phase4c_full_20260827_r5 -c "SET default_transaction_read_only = on" -c "SET statement_timeout = '90s'" -c "SET jit = off" -c "SELECT g.relation_schema AS galaxy_the_site_reads FROM v3_meta.current_canonical_generation c JOIN v3_meta.canonical_generation g USING (generation_id)" -c "SELECT coalesce(power_state, 'none') AS power_state, count(*) AS systems, count(*) FILTER (WHERE (field_timestamps->>'powerState')::timestamptz < now() - interval '7 days') AS power_older_than_7_days FROM v3_state.system_state GROUP BY 1 ORDER BY 2" -c "SELECT to_char(started_at AT TIME ZONE 'UTC', 'DD Mon HH24:MI') AS started, to_char(finished_at AT TIME ZONE 'UTC', 'HH24:MI') AS read_to_the_end, stations_read, stations_written FROM v3_state.haul_market_fill ORDER BY fill_id DESC LIMIT 7" -c "WITH chosen AS ( SELECT system_id64, power_state FROM v3_state.system_state WHERE power_state IN ('Stronghold', 'Fortified', 'Exploited') UNION ALL (SELECT system_id64, power_state FROM v3_state.system_state WHERE power_state = 'Unoccupied' ORDER BY md5(system_id64::text) LIMIT 3000) ), looked AS ( SELECT c.power_state, ring.rings, ring.with_hotspots, ring.platinum, market.newest FROM chosen c CROSS JOIN LATERAL ( SELECT count(*) AS rings, count(*) FILTER (WHERE spots.kinds > 0) AS with_hotspots, count(*) FILTER (WHERE spots.platinum > 0) AS platinum FROM v3_gen_phase4c_full_20260827_r5.rings r CROSS JOIN LATERAL ( SELECT count(*) AS kinds, count(*) FILTER (WHERE h.signal_type_id = 110) AS platinum FROM v3_gen_phase4c_full_20260827_r5.ring_signal_current h WHERE h.ring_pk = r.ring_pk AND h.signal_type_id BETWEEN 101 AND 113 AND h.signal_count > 0) spots WHERE r.system_id64 = c.system_id64 AND r.kind = 'RING' AND r.lifecycle_state = 'ACTIVE') ring CROSS JOIN LATERAL ( SELECT max(s.market_updated_at) AS newest FROM v3_state.haul_market_station s WHERE s.system_id64 = c.system_id64) market ) SELECT power_state, count(*) AS systems, count(*) FILTER (WHERE rings > 0) AS with_a_ring, count(*) FILTER (WHERE with_hotspots > 0) AS with_hotspots, count(*) FILTER (WHERE platinum > 0) AS with_platinum, count(*) FILTER (WHERE with_hotspots > 0 AND newest IS NOT NULL) AS hotspots_and_market, count(*) FILTER (WHERE with_hotspots > 0 AND newest > now() - interval '30 days') AS and_seen_in_30_days, sum(rings) AS rings, sum(with_hotspots) AS rings_with_hotspots FROM looked GROUP BY power_state ORDER BY systems"
```

It should print four small tables:

1. **The name of the galaxy the site reads.** One line: `v3_gen_phase4c_full_20260827_r5`. If it is another name, the last table is of an old copy: send it to me all the same.
2. **Systems by power state.** About 1,700 Stronghold, 3,500 Fortified, 16,000 Exploited, and a number for Unoccupied and for none. The last column says how many were last seen over 7 days ago.
3. **The last 7 nights of Haul's markets.** If `read_to_the_end` is empty on a line, that night did not get through the whole file.
4. **Rings and markets.** Four lines, one for each power state. For Unoccupied it looks at 3,000 systems and not at all of them.

If it prints `canceling statement due to statement timeout`, one part took too long. Nothing is broken. Send me what was printed.

Copy all that it prints and send it to me.

---

For the coordinator, not for him:
- Table 4 looks at about 24,000 systems, each by its index (`rings_system_ring_uidx`, `ring_signal_current_pk`, `haul_market_station_system_idx`). The LATERAL counts are there so that PostgreSQL does not read the 94 million rings from end to end. Half a minute is a guess.
- `hotspots_and_market` uses Haul's stations, which sell building goods or tritium. It does not say that the station wants platinum: nothing on the Pi can say that yet.
- Expected from the sample in mm-data.md: with_a_ring about 1,470 / 1,950 / 8,060 for Stronghold / Fortified / Exploited.
- Not run on any database. The SQL was only read by a parser (sqlglot), which found it well formed.
