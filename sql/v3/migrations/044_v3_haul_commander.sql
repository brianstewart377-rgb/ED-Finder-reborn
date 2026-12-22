-- 044: which commander claimed a system, and which commander's docking gave
-- each reading of a construction site.
--
-- A member's account can hold more than one commander. Haul keeps the claims
-- and the site readings for the account, so the site cannot say which
-- commander a colony is, or show one commander's builds alone. The plugin has
-- always sent every batch as one commander (the journal's FID); until now
-- these two tables did not keep it. The owner agreed these two columns on 22
-- December 2026.
--
--   v3_private.haul_system_claim.journal_fid   the commander who made the
--                                              newest claim of the system.
--   v3_private.haul_site_reading.journal_fid   the commander who was docked
--                                              at the site for the reading.
--
-- The file changes the shape of two tables and nothing else: no statement in
-- it reads or writes a row. A column that may be empty, with no default, is
-- added without writing the table again. It has no CHECK, on purpose: adding
-- one would make PostgreSQL read every row while nobody else can use the
-- table. The site keeps only the FID of a commander linked to the member's
-- account, which it has checked already.
--
-- Rows from before stay empty ("not known"). They fill in when "send past
-- journals" sends the same lines again; a row that names a commander is never
-- given another by that. Safe to apply before or after the build that uses
-- it: an earlier build never looks at the columns, and a later one checks
-- that they are there before it reads or writes them. Safe to run again.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE v3_private.haul_system_claim ADD COLUMN IF NOT EXISTS journal_fid text;
ALTER TABLE v3_private.haul_site_reading ADD COLUMN IF NOT EXISTS journal_fid text;

COMMENT ON COLUMN v3_private.haul_system_claim.journal_fid IS
    'The member''s commander who made the newest claim of the system. Empty until known.';
COMMENT ON COLUMN v3_private.haul_site_reading.journal_fid IS
    'The member''s commander who was docked at the site for this reading: not always whose site it '
    'is. Empty until known.';

COMMIT;
