-- 054: Find's "Only what I can claim now".
--
-- A claim reaches 15 ly from a system with a station that sells one (the
-- "System Colonisation" service). Which stations do is in the galaxy's own
-- station rows, but there it can only be asked system by system.
--
-- 1. v3_state.claim_seller: the systems that sell claims, with their places
--    and an index on them, so that "is one within 15 ly of this system?" is
--    one look-up. About 150,000 rows and 25 MB. The nightly work
--    (apps/importer/src/spansh_delta/claim_sellers.py) keeps it: it compares
--    it with the stations as they are that night and writes what differs, a
--    few thousand rows at a time.
--
-- 2. v3_state.economy_top may hold 36 more lists. Lists 37 to 72 are lists 1
--    to 36 again, of only the systems that can be claimed now. The nightly
--    scoring writes them with the others, in the same table. At most 720,000
--    more rows, about 125 MB.
--
-- 3. v3_state.economy_top_build.claimable_at: when the places that sell claims
--    were worked out for that set of lists. Empty: the set has no such lists.
--
-- Changes shape only. No row is read or written: the wider rule for list
-- numbers allows everything the old one did, so it is added without looking
-- at the rows there (NOT VALID), and holds for every row written from now on.
-- The build and this can go on in either order: without this the build does
-- as before and says that the switch is not ready. Safe to run more than once.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_state.claim_seller (
    system_id64 bigint PRIMARY KEY,
    -- The system's position in light years, as a point.
    position cube NOT NULL
);
CREATE INDEX IF NOT EXISTS claim_seller_position ON v3_state.claim_seller USING gist (position);
COMMENT ON TABLE v3_state.claim_seller IS
    'The inhabited systems with a station that sells claims, with their places, kept each night. '
    'Find''s "Only what I can claim now" goes by them.';

ALTER TABLE v3_state.economy_top_build ADD COLUMN IF NOT EXISTS claimable_at timestamptz;
COMMENT ON COLUMN v3_state.economy_top_build.claimable_at IS
    'When the places that sell claims were worked out for lists 37 to 72, the ones of only what can be '
    'claimed now. NULL: the set has no such lists.';

ALTER TABLE v3_state.economy_top DROP CONSTRAINT IF EXISTS economy_top_list_no_check;
ALTER TABLE v3_state.economy_top
    ADD CONSTRAINT economy_top_list_no_check CHECK (list_no BETWEEN 1 AND 72) NOT VALID;

COMMIT;
