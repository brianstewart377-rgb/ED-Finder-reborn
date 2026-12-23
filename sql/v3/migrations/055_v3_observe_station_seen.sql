-- 055: when a station was last docked at, and where it stands.
--
-- The station sightings (migration 030) hold a row for each change of a
-- station and nothing for "still so", so the site could say since when a
-- port has been as it is, and not that somebody saw it so yesterday. This
-- adds one small table with one row for each station, which the EDDN listener
-- (apps/eddn_v3) moves on: when somebody last docked there, the planet it
-- stands on, who runs it and whether it is damaged or being built.
--
-- Its size is held by the number of stations: about 60,000 to 100,000 rows,
-- some 20 MB. A station's row is written when one of these changes, and
-- otherwise at most every six hours. It is no history: a row is replaced.
--
-- The file creates one new, empty table and an index, and nothing else: no
-- statement in it reads, writes or locks a row that is there. One transaction:
-- if anything is not as expected it stops and changes nothing, and a second
-- run stops the same way, because the table is there.
--
-- Safe before or after the builds that use it: the listener and the site ask
-- whether the table is there and do without it until it is.
--
-- Privacy: who docked is never read, and no column could hold it. What is
-- here is about stations; fleet carriers, which are players' own, are left out.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE v3_observe.station_seen (
    -- The game's own number for the station.
    market_id bigint PRIMARY KEY CHECK (market_id > 0),
    system_id64 bigint NOT NULL CHECK (system_id64 > 0),
    -- When the game wrote the newest docking there; right to within six hours.
    last_seen_at timestamptz NOT NULL CHECK (last_seen_at >= '2014-01-01T00:00:00Z'),
    -- For a station on the ground: the planet or moon, by its whole name.
    -- Empty means that no docking has said.
    planet text CHECK (length(planet) BETWEEN 1 AND 128),
    -- The faction that runs the station. Empty means not known.
    faction text CHECK (length(faction) BETWEEN 1 AND 128),
    -- The game's own word for a station out of the ordinary ("Construction",
    -- "DamagedHuman"). Empty means nothing out of the ordinary.
    station_state text CHECK (length(station_state) BETWEEN 1 AND 64)
) WITH (fillfactor = 80);
COMMENT ON TABLE v3_observe.station_seen IS
    'One row for each station, moved on by the EDDN listener: when it was last docked at, its planet, '
    'who runs it. Not a history. No uploader.';
CREATE INDEX station_seen_system_idx ON v3_observe.station_seen (system_id64);
COMMENT ON INDEX v3_observe.station_seen_system_idx IS 'Use: the stations of one system.';

GRANT SELECT, INSERT, UPDATE ON v3_observe.station_seen TO v3_station_observer;

COMMIT;
