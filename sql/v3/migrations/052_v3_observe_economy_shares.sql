-- 052: let the station sightings hold an economy's share over 100%.
--
-- The game gives each economy of a port a strength: 0.8 is 80%, and 1.55 is
-- 155%. Half the stations players dock at have one over 100%. Migration 030
-- took a share for a part of 1 and refused more, and so did the listener,
-- which dropped every docking at such a station: about two in five.
--
-- What it does: it replaces the rule that table's rows are checked by,
-- v3_observe.economies_bounded, with a wider one. Up to 16 economies (it was
-- 8; nine is the most seen in 310,000 real dockings) and shares from 0 to 100,
-- which is 10,000% (it was 1; the largest seen is 9.99).
--
-- It reads and writes no row and changes no table. PostgreSQL does not check
-- the rows that are there again when a rule's function is replaced, and need
-- not: whatever the old rule let in, this one does.
--
-- Before it or after it, either listener works: the old one never sends more
-- than 1; the new one asks this rule about each such docking, and keeps it
-- without its economies while the answer is no.
--
-- Bringing back a backup: the weekly full one holds the rule as well as the
-- rows, and puts the rule back first. The nightly small one holds rows only
-- and goes into a database whose migrations have been applied: this one must
-- be among them, or the rows with more than 1 are refused.
--
-- One transaction. If the rule is not there (030 was never applied) it stops
-- and changes nothing. Safe to run more than once.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $$
BEGIN
    IF to_regprocedure('v3_observe.economies_bounded(jsonb)') IS NULL THEN
        RAISE EXCEPTION 'v3_observe.economies_bounded is missing: migration 030 has not been applied';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION v3_observe.economies_bounded(economies jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
    SELECT jsonb_typeof(economies) = 'array'
       AND jsonb_array_length(economies) <= 16
       AND NOT EXISTS (
           SELECT 1 FROM jsonb_array_elements(economies) AS item
           WHERE jsonb_typeof(item) <> 'object'
              OR (SELECT count(*) FROM jsonb_object_keys(item)) <> 2
              OR jsonb_typeof(item->'name') IS DISTINCT FROM 'string'
              OR length(item->>'name') NOT BETWEEN 1 AND 128
              OR jsonb_typeof(item->'proportion') IS DISTINCT FROM 'number'
              OR (item->>'proportion')::numeric NOT BETWEEN 0 AND 100)
$$;
COMMENT ON FUNCTION v3_observe.economies_bounded(jsonb) IS
    'An array of at most 16 {"name": 1-128 chars, "proportion": 0..100} objects. A proportion of 1.55 is 155%.';

COMMIT;
