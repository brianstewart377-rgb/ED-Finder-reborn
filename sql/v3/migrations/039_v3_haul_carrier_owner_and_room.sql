-- 039: which commander owns each carrier, and how much cargo it can hold.
--
-- A member's account can hold more than one commander, and each commander has
-- a fleet carrier of their own. Haul adds the carriers together today and
-- cannot say which carrier is whose, or how much each can take: a carrier's
-- services and stored ship and module packs use part of its 25,000 t, so two
-- carriers hold different amounts of cargo. The owner agreed these three
-- columns on 13 December 2026.
--
--   v3_private.haul_carrier.journal_fid         the commander who owns the
--                                               carrier (the journal's FID),
--                                               from the commander's own
--                                               status lines and carrier lists.
--   v3_private.haul_carrier.cargo_capacity_t    the most cargo the carrier can
--                                               hold, in tonnes: its free space
--                                               plus the cargo aboard in the
--                                               same status line. It moves only
--                                               when services or packs do, so
--                                               the room left now is this minus
--                                               what Haul counts aboard.
--   v3_private.haul_carrier.cargo_capacity_at   the time of that status line.
--
-- The file changes the shape of one table and nothing else: no statement in it
-- reads or writes a row. The columns start empty and fill as the plugin sends
-- status lines and as the site reads a commander's list from Frontier; nothing
-- is worked out for the rows already there. Safe to apply before or after the
-- build that uses it: an earlier build never looks at the columns, and a later
-- build checks that they exist before it reads or writes them.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE v3_private.haul_carrier
    ADD COLUMN IF NOT EXISTS journal_fid text
        CHECK (journal_fid ~ '^F[0-9]{1,20}$'),
    ADD COLUMN IF NOT EXISTS cargo_capacity_t integer
        CHECK (cargo_capacity_t BETWEEN 0 AND 100000),
    ADD COLUMN IF NOT EXISTS cargo_capacity_at timestamptz
        CHECK ((cargo_capacity_t IS NULL) = (cargo_capacity_at IS NULL));

COMMENT ON COLUMN v3_private.haul_carrier.journal_fid IS
    'The commander who owns the carrier, from that commander''s own carrier status lines and '
    'carrier lists. Empty until one of them arrives.';
COMMENT ON COLUMN v3_private.haul_carrier.cargo_capacity_t IS
    'The most cargo the carrier can hold: its free space plus the cargo aboard, from one status '
    'line. Moves only when services or packs do.';

COMMIT;
