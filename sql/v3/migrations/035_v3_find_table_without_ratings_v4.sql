-- 035: the Find table (v3_derived.system_search) stops requiring a Ratings V4
-- row beside each of its rows.
--
-- "Ratings rebuild — design", "Step 8, the last part: freeing Find from
-- Ratings V4". The owner agreed the design on 5 December 2026.
--
-- Find by economy and the system-name search read the Find table. Since
-- migration 004 the database has refused a Find row for a system that has no
-- row in v3_derived.system_rating_vector, Ratings V4's main table. That rule
-- is the one thing in the database that ties the Find table to Ratings V4.
-- This file removes it, so that a later build of the nightly work can write
-- Find rows from the galaxy tables alone, and a later migration can drop the
-- Ratings V4 tables.
--
-- It changes the shape of one table and nothing else: one rule is removed.
-- No row is read or written (the DO block below reads only PostgreSQL's own
-- list of rules, to find this one whatever name it was given). Every column,
-- every other rule and every index of the Find table stay as they are.
--
-- The build that is live does not notice: it goes on writing a Ratings V4
-- row before each Find row, as the rule asked. So this file can be applied
-- before the nightly work changes, and has to be: the changed nightly work
-- needs the rule gone. Removing the rule takes a lock on the Find table for
-- a moment; if a search or the nightly work is using the table just then,
-- the file gives up after five seconds having changed nothing, and can be
-- run again. Safe to run more than once.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
    rule name;
BEGIN
    FOR rule IN
        SELECT c.conname
          FROM pg_catalog.pg_constraint c
         WHERE c.contype = 'f'
           AND c.conrelid = 'v3_derived.system_search'::regclass
           AND c.confrelid = 'v3_derived.system_rating_vector'::regclass
    LOOP
        EXECUTE format('ALTER TABLE v3_derived.system_search DROP CONSTRAINT %I', rule);
    END LOOP;
END
$$;

COMMIT;
