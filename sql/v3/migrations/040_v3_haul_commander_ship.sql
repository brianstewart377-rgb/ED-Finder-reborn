-- 040: a hold size for each commander.
--
-- A member's account can hold more than one commander, and each can fly a
-- different ship. Haul keeps one hold size for the whole account (the one row
-- the member has in v3_private.haul_ship), so its trips are counted at
-- whichever ship was seen last, whoever flew it. The owner agreed on 13
-- December 2026 that each commander should have a hold size of their own, as a
-- second small table change with its SQL read first.
--
--   v3_private.haul_commander_ship   one row for each commander of a member:
--                                    the hold size from that commander's
--                                    newest Loadout of a ship with a cargo
--                                    hold, and the time of that Loadout. The
--                                    commander is the journal's FID.
--
-- The file creates one table and nothing else: no statement in it reads or
-- writes a row. The rows fill as each commander's plugin sends its Loadout
-- lines (and when "send past journals" sends the older ones again). Nothing is
-- worked out for the row already in haul_ship, which is left as it is and is
-- still written, so a build from before this file keeps working. Safe to apply
-- before or after the build that uses it: an earlier build never looks at the
-- table, and a later build checks that it exists before it reads or writes it.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.haul_commander_ship (
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id),
    -- The commander the hold belongs to: the journal's FID.
    journal_fid text NOT NULL CHECK (journal_fid ~ '^F[0-9]{1,20}$'),
    -- The hold size, in tonnes, from the commander's newest Loadout of a ship
    -- with a cargo hold (its CargoCapacity), and the time of that Loadout.
    hold_size_t integer NOT NULL CHECK (hold_size_t BETWEEN 1 AND 100000),
    hold_size_at timestamptz NOT NULL,
    PRIMARY KEY (owner_account_id, journal_fid)
);
COMMENT ON TABLE v3_private.haul_commander_ship IS
    'The hold size of the ship each of a member''s commanders flies, from that commander''s newest '
    'Loadout of a ship with a cargo hold. The newest figure replaces an older one. Private: never '
    'shown to other members.';

COMMIT;
