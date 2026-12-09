-- 036: Ratings V4's tables go.
--
-- "Ratings rebuild — design", "Step 8, the last part: freeing Find from
-- Ratings V4". The owner agreed the design on 5 December 2026.
--
-- Nothing reads or writes these tables any more. Since 9 December 2026 the
-- nightly work writes each Find row from the galaxy tables alone
-- (apps/importer/src/spansh_delta/find_rows.py), and the API's list of a
-- system's bodies stopped reading body_mechanics in pull request #211. On the
-- Raspberry Pi they hold about 89 GB, which comes back as soon as this file
-- has run.
--
-- Dropped:
--   * the four tables of scores and colony types: v3_derived.system_rating_vector,
--     v3_derived.body_mechanics, v3_derived.economy_opportunity and
--     v3_derived.system_archetype;
--   * the three records of how they were built: v3_derived.build_chunk,
--     v3_derived.search_build_chunk and v3_derived.archetype_build_chunk;
--   * the four views that read them: v3_derived.system_economy_rating and
--     v3_app.system_economy_rating (which reads that one),
--     v3_app.system_archetype and v3_app.system_archetype_summary.
--
-- Kept: the Find table (v3_derived.system_search) and every view over it,
-- and the record of the published generation and of its two Finder products
-- in v3_meta, which the API checks before it answers. The old functions in
-- v3_meta for the governed purge, and the guard functions the dropped tables'
-- own triggers used, still name these tables in their code; nothing calls
-- them now, and they are left as they are.
--
-- One table that stays had a rule tying it to Ratings V4: each row of
-- v3_spatial.cluster_member (Find's clusters, which the site no longer
-- uses) had to have a row in system_rating_vector. That rule is removed first, as
-- migration 035 removed the Find table's.
--
-- It changes the shape of the database and nothing else. No row is read or
-- written: a dropped table's files are simply deleted (the DO block below
-- reads only PostgreSQL's own list of rules). Nothing is dropped with
-- CASCADE: if anything not named here still depended on these tables, the
-- file would stop with an error, having changed nothing.
--
-- Apply it only after a fresh full backup, and only once the build that is
-- live has pull request #211 in it: before that, the list of a system's
-- bodies still reads body_mechanics. Dropping the tables takes a lock on
-- each of them for a moment; if a backup or anything else is using one just
-- then, the file gives up after five seconds having changed nothing, and can
-- be run again. Safe to run more than once.

BEGIN;
SET LOCAL lock_timeout = '5s';

DROP VIEW IF EXISTS v3_app.system_archetype_summary;
DROP VIEW IF EXISTS v3_app.system_archetype;
DROP VIEW IF EXISTS v3_app.system_economy_rating;
DROP VIEW IF EXISTS v3_derived.system_economy_rating;

DO $$
DECLARE
    rule name;
BEGIN
    IF to_regclass('v3_derived.system_rating_vector') IS NOT NULL THEN
        FOR rule IN
            SELECT c.conname
              FROM pg_catalog.pg_constraint c
             WHERE c.contype = 'f'
               AND c.conrelid = 'v3_spatial.cluster_member'::regclass
               AND c.confrelid = 'v3_derived.system_rating_vector'::regclass
        LOOP
            EXECUTE format('ALTER TABLE v3_spatial.cluster_member DROP CONSTRAINT %I', rule);
        END LOOP;
    END IF;
END
$$;

DROP TABLE IF EXISTS
    v3_derived.economy_opportunity,
    v3_derived.body_mechanics,
    v3_derived.system_archetype,
    v3_derived.system_rating_vector,
    v3_derived.search_build_chunk,
    v3_derived.archetype_build_chunk,
    v3_derived.build_chunk;

COMMIT;
