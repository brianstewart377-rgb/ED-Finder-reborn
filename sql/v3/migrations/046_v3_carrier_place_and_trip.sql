-- 046: where each of a member's own fleet carriers is, and a member's named
-- trips.
--
-- The owner agreed on 22 December 2026 that the site keeps both.
--
--   v3_private.haul_carrier.system_id64        the system the carrier is in, by
--                                              its number, from the newest line
--                                              of the game's that says so.
--   v3_private.haul_carrier.system_name        its name, as that line gives it:
--                                              the galaxy tables do not have
--                                              every system.
--   v3_private.haul_carrier.system_seen_at     the time of that line.
--   v3_private.haul_carrier.jump_system_id64   where a jump that was asked for
--                                              goes. Empty when there is none,
--                                              and again when it is called off.
--   v3_private.haul_carrier.jump_system_name   its name, as the game gives it.
--   v3_private.haul_carrier.jump_leaves_at     when that jump leaves.
--   v3_private.haul_carrier.jump_told_at       the time of the newest line that
--                                              asked for a jump or called one
--                                              off, so that an older one, sent
--                                              again, changes nothing.
--   v3_private.trip                            one row for each trip a member has
--                                              named: whose it is, which of their
--                                              commanders flew it, its name, its
--                                              first day and its last. No last
--                                              day: it is still going. Nothing
--                                              of what was done on it is kept
--                                              here: that is added up from the
--                                              member's journals when asked.
--
-- The file changes the shape of one table and creates one, and nothing else:
-- no statement in it reads or changes a row by itself. The columns may be
-- empty and have no default, so the table (one row for each carrier) is not
-- written again. Safe to apply before or after the build that uses it: an
-- earlier build never looks at any of it, and a later build checks that it is
-- there before it reads or writes it. Safe to run again.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE v3_private.haul_carrier
    ADD COLUMN IF NOT EXISTS system_id64 bigint CHECK (system_id64 > 0),
    ADD COLUMN IF NOT EXISTS system_name text CHECK (char_length(system_name) BETWEEN 1 AND 200),
    ADD COLUMN IF NOT EXISTS system_seen_at timestamptz
        CHECK ((system_id64 IS NULL) = (system_seen_at IS NULL)),
    ADD COLUMN IF NOT EXISTS jump_system_id64 bigint CHECK (jump_system_id64 > 0),
    ADD COLUMN IF NOT EXISTS jump_system_name text CHECK (char_length(jump_system_name) BETWEEN 1 AND 200),
    ADD COLUMN IF NOT EXISTS jump_leaves_at timestamptz
        CHECK ((jump_system_id64 IS NULL) = (jump_leaves_at IS NULL)),
    ADD COLUMN IF NOT EXISTS jump_told_at timestamptz
        CHECK (jump_system_id64 IS NULL OR jump_told_at IS NOT NULL);

COMMENT ON COLUMN v3_private.haul_carrier.system_id64 IS
    'The system the carrier is in, from the newest line of the game''s that says so. Empty until one does.';
COMMENT ON COLUMN v3_private.haul_carrier.system_seen_at IS
    'The time of the line that says where the carrier is. A newer one takes its place.';
COMMENT ON COLUMN v3_private.haul_carrier.jump_system_id64 IS
    'Where the jump last asked for goes. Not where the carrier is: that is system_id64.';
COMMENT ON COLUMN v3_private.haul_carrier.jump_told_at IS
    'The time of the newest line that asked for a jump or called one off.';

CREATE TABLE IF NOT EXISTS v3_private.trip (
    trip_id uuid PRIMARY KEY,
    -- Whose it is, and which of their commanders flew it.
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    commander_id uuid NOT NULL REFERENCES v3_identity.commander(commander_id) ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    -- Days as the member's own computer has them, the last one included.
    first_day date NOT NULL,
    last_day date,
    CHECK (last_day >= first_day)
);
CREATE INDEX IF NOT EXISTS trip_owner_idx
    ON v3_private.trip (owner_account_id, commander_id, first_day DESC);
COMMENT ON TABLE v3_private.trip IS
    'The trips a member has named in their flight log: a name and two days, nothing of what was done on '
    'them. Private: only the member can read it. Deleted by the member, and with the account.';

COMMIT;
