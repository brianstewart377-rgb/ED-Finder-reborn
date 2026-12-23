-- 062: who runs members' systems, as of the last player who came by.
--
-- Who runs a system, its factions' influence and states and its population come
-- from Spansh's file once a night. The game says them to every player who
-- arrives, and their tools share it at once. This adds one table with one row
-- for each system that some member has as their own, or follows a faction in,
-- which the EDDN listener (apps/eddn_v3) writes over. The site takes the newer
-- of the two (apps/api/src/edfinder_api/factions.py), and gives it to nobody but a member who has
-- the system themselves.
--
-- Some hundreds of rows of about 1 KB, and as many writes a day; the
-- nightly work takes a row out once Spansh's file knows as much, or once the
-- system is on nobody's list. The history of 048 is not touched by it.
--
-- WHICH SYSTEMS. The nightly work writes down for each member which are theirs
-- (v3_private.faction_watch, 048). The listener's role may not read that table,
-- and does not have to: systems_wanted() answers the systems' numbers, without
-- whose they are and without how many have one. It takes nothing in and does
-- nothing else.
--
-- The file creates one new, empty table and a function, and nothing else: no
-- statement in it reads or writes a row that is there. One transaction: if
-- anything is not as expected it stops and changes nothing. Safe to run more
-- than once.
--
-- Safe before or after the builds that use it: the listener and the site ask
-- whether the table is there and do without it until it is.
--
-- Privacy: who came by is never read, and no column could hold it. That a
-- system has a row says that some member has it, so no page or answer may tell
-- anybody but such a member.
--
-- Seen by:
--   to_regclass('v3_observe.system_seen') IS NOT NULL
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS v3_observe.system_seen (
    system_id64 bigint PRIMARY KEY CHECK (system_id64 > 0),
    -- When the player arrived.
    seen_at timestamptz NOT NULL CHECK (seen_at >= '2014-01-01T00:00:00Z'),
    population bigint NOT NULL CHECK (population >= 0),
    -- Empty means that the game named none.
    controlling_faction text CHECK (length(controlling_faction) BETWEEN 1 AND 128),
    -- All of the system's factions as one message gave them, each with its name,
    -- allegiance, government, influence (0.42 is 42%), and the states it is in,
    -- that are coming and that are ending, in the words of the nightly file.
    factions jsonb NOT NULL CHECK (jsonb_typeof(factions) = 'array' AND octet_length(factions::text) <= 32768)
) WITH (fillfactor = 70);
COMMENT ON TABLE v3_observe.system_seen IS
    'One row for each system on some member''s list, written over by the EDDN listener: who ran it, its factions '
    'and its population when a player last came by. Not a history. That a system is here is private. No uploader.';

CREATE OR REPLACE FUNCTION v3_observe.systems_wanted() RETURNS SETOF bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog
AS $$ SELECT DISTINCT watch.system_id64 FROM v3_private.faction_watch AS watch $$;
COMMENT ON FUNCTION v3_observe.systems_wanted() IS
    'The systems whose factions are kept, by number: never whose they are. For the EDDN listener.';
REVOKE ALL ON FUNCTION v3_observe.systems_wanted() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION v3_observe.systems_wanted() TO v3_station_observer;
GRANT SELECT, INSERT, UPDATE ON v3_observe.system_seen TO v3_station_observer;

COMMIT;
