-- 037: the systems a member has claimed, so that Haul lists the member's own
-- builds and not every construction site they have ever docked at.
--
-- The game's depot line (ColonisationConstructionDepot) never says whose site
-- it is, and any commander can dock at any construction site, so Haul listed
-- other commanders' sites too. The game does write a line when a commander
-- claims a system (ColonisationSystemClaim: the system's name and
-- SystemAddress). ED-Finder's plugin already sends it; until now Haul left it
-- unread. This one table keeps it. The owner agreed the table, and these
-- columns, on 12 December 2026.
--
--   v3_private.haul_system_claim  one row for each system a member has
--                                 claimed, with the time of the newest claim.
--
-- The file only creates a table: no statement in it reads or writes a row.
-- The table fills as the plugin sends claim lines, and "send past journals"
-- sends the old ones again. A release of a claim is not kept: no real
-- release line has been seen to build against. Safe to apply before or after
-- the build that reads it: the build checks that the table exists, and an
-- earlier build never looks for it.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.haul_system_claim (
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id),
    -- The journal's SystemAddress.
    system_id64 bigint NOT NULL CHECK (system_id64 > 0),
    -- The journal's StarSystem, as the game wrote it.
    system_name text NOT NULL CHECK (system_name <> ''),
    -- The journal's time for the newest claim of this system.
    claimed_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    PRIMARY KEY (owner_account_id, system_id64)
);
COMMENT ON TABLE v3_private.haul_system_claim IS
    'The systems a member has claimed, from the game''s ColonisationSystemClaim line, so that Haul '
    'lists the member''s own builds. Releases of a claim are not kept.';

COMMIT;
