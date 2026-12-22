-- 048: how the factions of members' own systems have changed.
--
-- v3_state holds the newest picture of every inhabited system and nothing from
-- before. The owner agreed on 22 December 2026 to a history of it, kept from
-- now on, and only for the systems that a member has as their own: claimed,
-- planned or starred on Build, or bookmarked.
--
--   v3_state.faction_reading   one row for each faction in each reading of a
--                              system: at most one reading a night. Only what
--                              anybody can read in the game; nothing in it
--                              says why the system is kept.
--   v3_private.faction_watch   which systems a member has as their own, and
--                              from when. A member is shown readings from then
--                              on and none from before, because older ones
--                              would tell them that somebody else has the
--                              system too.
--
-- The nightly work fills both, straight after the system state has been
-- refreshed (spansh_delta.faction_history), and drops a reading after a year.
--
-- The file creates two empty tables and nothing else: no statement in it reads
-- or writes a row. Safe to apply before or after the build that uses it: an
-- earlier build never looks at them, and a later build checks that they exist
-- and says that history has not started until they do.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_state.faction_reading (
    -- The system, by its number.
    system_id64 bigint NOT NULL CHECK (system_id64 > 0),
    -- When a player's game read these shares, by Spansh's own time for them.
    read_at timestamptz NOT NULL,
    faction_name text NOT NULL,
    -- Its share of the system's influence: 0.42 is 42%.
    influence real NOT NULL,
    -- Whether it ran the system.
    is_controlling boolean NOT NULL,
    -- Also the only index: a system's readings between two times, in order.
    PRIMARY KEY (system_id64, read_at, faction_name)
);
COMMENT ON TABLE v3_state.faction_reading IS
    'Earlier readings of the factions in some systems, for a year. Written by the nightly work; public game data only.';

CREATE TABLE IF NOT EXISTS v3_private.faction_watch (
    -- Whose it is.
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    system_id64 bigint NOT NULL CHECK (system_id64 > 0),
    -- The time of the reading that was the newest one on the first night. The
    -- member is shown readings from then on.
    since timestamptz NOT NULL,
    PRIMARY KEY (owner_account_id, system_id64)
);
COMMENT ON TABLE v3_private.faction_watch IS
    'The systems whose factions are kept for a member, and from when. Private. Worked out again every night '
    'from their claims, plans and bookmarks, and gone with the account.';

COMMIT;
