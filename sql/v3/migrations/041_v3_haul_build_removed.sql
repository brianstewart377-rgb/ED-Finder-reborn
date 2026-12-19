-- 041: the builds a member has removed from their Haul list.
--
-- Haul lists a construction site until the game's own list for it says it is
-- finished or has failed. The game writes nothing when a site is demolished:
-- there is no journal line for it. So a site a member put down by mistake and
-- demolished stays in their list for good, at its last reading. The owner
-- agreed on 19 December 2026 to one new small table, so that a member can
-- remove such a build themselves.
--
--   v3_private.haul_build_removed   one row for each build a member has
--                                   removed: the site's market number and
--                                   when they removed it.
--
-- A removed build is left out of the member's list for as long as its newest
-- reading is no newer than the removal. Its readings are not deleted, and
-- "send past journals" sends only readings older than the removal, so it
-- stays out. A reading newer than the removal (the member has docked there
-- again, so the site is still standing) brings it back.
--
-- The file creates one table and nothing else: no statement in it reads or
-- writes a row. Safe to apply before or after the build that uses it: an
-- earlier build never looks at the table, and a later build checks that it
-- exists before it reads or writes it (until then nothing is removed, and the
-- page's button says the site is not ready for it).
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.haul_build_removed (
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id),
    -- The site's market number (the journal's MarketID), as in haul_site_reading.
    market_id bigint NOT NULL CHECK (market_id > 0),
    -- When the member removed it. Never earlier than the newest reading the
    -- member had of the site at that moment.
    removed_at timestamptz NOT NULL,
    PRIMARY KEY (owner_account_id, market_id)
);
COMMENT ON TABLE v3_private.haul_build_removed IS
    'The construction sites a member has removed from their Haul list (a site demolished in the game, '
    'which the journal never says). A build stays out while its newest reading is no newer than '
    'removed_at. Private: never shown to other members.';

COMMIT;
