-- 042: a place for what the public game feed says about planets: walked on,
-- mapped, life signals, and species seen.
--
-- The EDDN listener (apps/eddn_v3) already receives every message on the
-- public feed and keeps only station sightings (migration 030). This adds
-- three tables beside those, in the same part of the database (v3_observe),
-- and one view. The owner agreed to them in December 2026. This evidence can
-- only be gathered as it happens, never afterwards.
--
--   body_flag_sighting     what a scan said about one landable planet with an
--                          atmosphere: walked on, mapped, discovered.
--   body_signal_sighting   how many life signals a planet has, and which
--                          kinds of life (genera) where the message said.
--   codex_sighting         a species seen on a planet, or sampled on foot.
--   body_flags_current     (view) each planet's answer now: walked or not,
--                          when first seen walked, when last seen free.
--
-- What each table holds down in size, so that the same news never adds rows
-- for ever, is said beside it below.
--
-- The file creates new, empty things and nothing else: no statement in it
-- reads, writes or locks a row of any table that is there already. It is one
-- transaction: if anything is not as expected it stops and changes nothing,
-- and a second run stops the same way, because the tables are there.
--
-- Safe to apply before or after the build that uses it: an earlier listener
-- never looks at these tables, and a later one asks whether they are there
-- before it writes, and until they are counts what it had to leave out.
--
-- Privacy: who sent a message is never read, and there is deliberately no
-- column that could hold it. What these tables hold is about planets, not
-- people. Internal use only, not redistributed, like the station sightings.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- ---------------------------------------------------------------------------
-- Walked on, mapped, discovered.
-- ---------------------------------------------------------------------------

CREATE TABLE v3_observe.body_flag_sighting (
    -- The feed's own numbers for the system and the body in it. Together they
    -- find the planet in the galaxy tables (system_id64, frontier_body_id),
    -- but nothing here depends on it being there: many are not.
    system_id64 bigint NOT NULL CHECK (system_id64 > 0),
    -- When the game wrote the line, and when the listener received it.
    source_record_ts timestamptz NOT NULL CHECK (source_record_ts >= '2014-01-01T00:00:00Z'),
    observed_at timestamptz NOT NULL,
    body_id smallint NOT NULL CHECK (body_id BETWEEN 0 AND 4095),
    -- Each may be empty. Empty means "not known": the sending app left it out
    -- (or it said "not walked" of a planet already known to be walked on,
    -- which is counted and not kept). It never means "no".
    walked boolean,
    mapped boolean,
    discovered boolean,
    body_name text CHECK (length(body_name) BETWEEN 1 AND 128),
    scan_type text CHECK (length(scan_type) BETWEEN 1 AND 64),
    -- The app that sent it, so that a faulty app's rows can be found.
    software_name text CHECK (length(software_name) BETWEEN 1 AND 128),
    software_version text CHECK (length(software_version) BETWEEN 1 AND 128),
    CHECK (num_nonnulls(walked, mapped, discovered) > 0),
    CHECK (source_record_ts <= observed_at + interval '1 hour'),
    -- The same report twice (a write tried again after a lost connection, or
    -- one scan sent by two apps) is one row. Also the index for "this body".
    CONSTRAINT body_flag_sighting_once
        UNIQUE NULLS NOT DISTINCT (system_id64, body_id, source_record_ts, walked, mapped, discovered)
);
COMMENT ON TABLE v3_observe.body_flag_sighting IS
    'What scans on the public feed said about landable planets with an atmosphere. A row is written '
    'for a planet''s first report, when a flag is first seen true, and for "still not walked" at most '
    'once a week; repeats add nothing. An empty flag means not known, never no. Append-only. No uploader.';

-- ---------------------------------------------------------------------------
-- Life signals.
-- ---------------------------------------------------------------------------

CREATE TABLE v3_observe.body_signal_sighting (
    system_id64 bigint NOT NULL CHECK (system_id64 > 0),
    source_record_ts timestamptz NOT NULL CHECK (source_record_ts >= '2014-01-01T00:00:00Z'),
    observed_at timestamptz NOT NULL,
    body_id smallint NOT NULL CHECK (body_id BETWEEN 0 AND 4095),
    -- The biological signals. A planet with none is not kept.
    biological_count smallint NOT NULL CHECK (biological_count BETWEEN 1 AND 255),
    -- 'system_scan' (FSSBodySignals: a count only) or 'surface_map'
    -- (SAASignalsFound: a count, and usually the genera).
    origin text NOT NULL CHECK (origin IN ('system_scan', 'surface_map')),
    -- In alphabetical order, as the game names them ("Stratum", "Bacterial").
    -- Empty (NULL) means the message did not say.
    genera text[] CHECK (cardinality(genera) BETWEEN 1 AND 32 AND array_position(genera, NULL) IS NULL),
    body_name text CHECK (length(body_name) BETWEEN 1 AND 128),
    software_name text CHECK (length(software_name) BETWEEN 1 AND 128),
    software_version text CHECK (length(software_version) BETWEEN 1 AND 128),
    CHECK (source_record_ts <= observed_at + interval '1 hour'),
    -- One row for each different answer about a planet, ever.
    CONSTRAINT body_signal_sighting_once
        UNIQUE NULLS NOT DISTINCT (system_id64, body_id, origin, biological_count, genera)
);
COMMENT ON TABLE v3_observe.body_signal_sighting IS
    'Life signals reported on the public feed: one row for each different answer (origin, count, '
    'genera) about a planet, at the first time it was seen. Append-only. No uploader.';

-- ---------------------------------------------------------------------------
-- Species seen, and species sampled on foot.
-- ---------------------------------------------------------------------------

CREATE TABLE v3_observe.codex_sighting (
    system_id64 bigint NOT NULL CHECK (system_id64 > 0),
    source_record_ts timestamptz NOT NULL CHECK (source_record_ts >= '2014-01-01T00:00:00Z'),
    observed_at timestamptz NOT NULL,
    -- The game's number for the codex entry; a sample has none.
    entry_id bigint CHECK (entry_id > 0),
    -- Empty where the message did not say which body.
    body_id smallint CHECK (body_id BETWEEN 0 AND 4095),
    -- The codex region, 1 to 42 ("$Codex_RegionName_18;" is 18).
    region smallint CHECK (region BETWEEN 1 AND 99),
    -- Where on the planet, in degrees, for the first sighting.
    latitude real CHECK (latitude BETWEEN -90 AND 90),
    longitude real CHECK (longitude BETWEEN -180 AND 180),
    -- 'codex' (CodexEntry: seen) or 'sampled' (ScanOrganic: somebody stood
    -- there and sampled it, so the planet has been walked on).
    origin text NOT NULL CHECK (origin IN ('codex', 'sampled')),
    -- The game's own name without its wrapping: "Stratum_07_K" is
    -- "$Codex_Ent_Stratum_07_K_Name;" (the last part is the colour).
    species_code text NOT NULL CHECK (length(species_code) BETWEEN 1 AND 128),
    body_name text CHECK (length(body_name) BETWEEN 1 AND 128),
    software_name text CHECK (length(software_name) BETWEEN 1 AND 128),
    software_version text CHECK (length(software_version) BETWEEN 1 AND 128),
    CHECK (origin <> 'sampled' OR body_id IS NOT NULL),
    CHECK ((latitude IS NULL) = (longitude IS NULL)),
    CHECK (source_record_ts <= observed_at + interval '1 hour')
);
COMMENT ON TABLE v3_observe.codex_sighting IS
    'Species reported on the public feed: one row for each species on each planet, seen and sampled '
    'apart, at the first time it was reported. Append-only. No uploader.';
-- One row for each species on each planet, ever. The body's name counts only
-- where its number was not given.
CREATE UNIQUE INDEX codex_sighting_once ON v3_observe.codex_sighting
    (system_id64, body_id, (CASE WHEN body_id IS NULL THEN body_name END), species_code, origin)
    NULLS NOT DISTINCT;

-- ---------------------------------------------------------------------------
-- History: rows are added and never changed or removed.
-- ---------------------------------------------------------------------------

CREATE FUNCTION v3_observe.reject_body_sighting_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'v3_observe.% is append-only history', TG_TABLE_NAME;
END $$;
CREATE TRIGGER body_flag_sighting_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
    ON v3_observe.body_flag_sighting FOR EACH STATEMENT
    EXECUTE FUNCTION v3_observe.reject_body_sighting_mutation();
CREATE TRIGGER body_signal_sighting_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
    ON v3_observe.body_signal_sighting FOR EACH STATEMENT
    EXECUTE FUNCTION v3_observe.reject_body_sighting_mutation();
CREATE TRIGGER codex_sighting_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
    ON v3_observe.codex_sighting FOR EACH STATEMENT
    EXECUTE FUNCTION v3_observe.reject_body_sighting_mutation();

-- ---------------------------------------------------------------------------
-- Each planet now. "Walked" is final: one report of it outweighs any number
-- of "not walked", and a sample taken on foot is such a report.
-- ---------------------------------------------------------------------------

CREATE VIEW v3_observe.body_flags_current WITH (security_invoker = true) AS
SELECT system_id64, body_id,
       max(body_name) AS body_name,
       bool_or(walked) AS walked,
       min(source_record_ts) FILTER (WHERE walked) AS first_seen_walked_at,
       max(source_record_ts) FILTER (WHERE NOT walked) AS last_seen_free_at,
       bool_or(mapped) AS mapped,
       bool_or(discovered) AS discovered
FROM (
    SELECT system_id64, body_id, body_name, walked, mapped, discovered, source_record_ts
    FROM v3_observe.body_flag_sighting
    UNION ALL
    SELECT system_id64, body_id, body_name, true, NULL, NULL, source_record_ts
    FROM v3_observe.codex_sighting
    WHERE origin = 'sampled'
) AS report
GROUP BY system_id64, body_id;
COMMENT ON VIEW v3_observe.body_flags_current IS
    'Each planet''s flags now: walked is true once any report says so, false if every report that '
    'says anything says not, and empty (not known) otherwise. last_seen_free_at is right to within a '
    'week. Filter on system_id64 so that the indexes are used.';

-- ---------------------------------------------------------------------------
-- The listener's role (migration 030) can read these and add to them, and do
-- nothing else.
-- ---------------------------------------------------------------------------

GRANT SELECT, INSERT ON v3_observe.body_flag_sighting, v3_observe.body_signal_sighting,
    v3_observe.codex_sighting TO v3_station_observer;
GRANT SELECT ON v3_observe.body_flags_current TO v3_station_observer;

COMMIT;
