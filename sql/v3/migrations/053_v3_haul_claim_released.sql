-- 053: a claim the member has given up, and one word Spansh now uses.
--
-- 1. v3_private.haul_system_claim.released_at: when the member gave the
--    system up, by the game's own line (ColonisationSystemClaimRelease).
--    Until now a claim given up stayed in Haul, on Home's clock, on Build's
--    cards and in My colonies for good. The claim's row stays: a claim is
--    given up while released_at is not before claimed_at, so claiming the
--    system again makes it the member's again.
--    A column that may be empty, with no default: PostgreSQL writes no row
--    for it and does not read the table.
-- 2. One row in v3_vocab.station_service: number 43, "Record Cleaner", a
--    station service since the game's update of December 2026. The galaxy
--    update leaves it out until this row is there.
--
-- Safe before or after the build that uses it. An earlier build never looks
-- at the column, and is not troubled by the extra word. A later one checks for
-- both, and without them works as the site does today.
--
-- If number 43 or the word is taken by something else, it stops and changes
-- nothing. Safe to run more than once.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE v3_private.haul_system_claim ADD COLUMN IF NOT EXISTS released_at timestamptz;
COMMENT ON COLUMN v3_private.haul_system_claim.released_at IS
    'When the member gave the claim up, by the game''s own line. It is given up while this is not before '
    'claimed_at. Empty: never.';

DO $migration$
DECLARE
    new_id constant smallint := 43;
    new_code constant text := 'record_cleaner';
    new_name constant text := 'Record Cleaner';
    taken text;
BEGIN
    SELECT public_code INTO taken FROM v3_vocab.station_service
     WHERE station_service_id = new_id AND public_code <> new_code;
    IF FOUND THEN
        RAISE EXCEPTION '053: station service % is already "%", not "%". Nothing was changed.',
            new_id, taken, new_code;
    END IF;

    SELECT station_service_id::text INTO taken FROM v3_vocab.station_service
     WHERE public_code = new_code AND station_service_id <> new_id;
    IF FOUND THEN
        RAISE EXCEPTION '053: "%" is already station service %, not %. Nothing was changed.',
            new_code, taken, new_id;
    END IF;

    INSERT INTO v3_vocab.station_service (station_service_id, public_code, display_name)
    VALUES (new_id, new_code, new_name)
    ON CONFLICT (station_service_id) DO NOTHING;
END
$migration$;

COMMIT;
