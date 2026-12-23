-- 058: how much fuel is in a member's fleet carrier.
--
-- Haul says how many jumps a carrier has to a build and about how much
-- tritium they take. This keeps what is in its tank, so that it can say
-- whether that is enough. The game writes it on the carrier's status line,
-- when the owner opens Carrier Management; the plugin sends it from the
-- version that has FuelLevel in its list of what is sent.
--
-- Two columns on v3_private.haul_carrier, the row that already holds the
-- same line's cargo. They may be empty and have no default, so PostgreSQL
-- writes no row. The table has a row for each carrier of a member's.
--
-- Safe before or after the build that uses it: the build asks whether the
-- columns are there, and says nothing of the tank until they are. An earlier
-- build never looks at them. If the table is missing (034 was never applied)
-- it stops and changes nothing. Safe to run more than once.
--
-- Privacy: the member's own, like the rest of the row, and deleted with it.
--
-- Seen by:
--   EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('v3_private.haul_carrier')
--           AND attname = 'fuel_at' AND NOT attisdropped)
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE v3_private.haul_carrier
    ADD COLUMN IF NOT EXISTS fuel_t integer CHECK (fuel_t BETWEEN 0 AND 10000),
    ADD COLUMN IF NOT EXISTS fuel_at timestamptz CHECK ((fuel_t IS NULL) = (fuel_at IS NULL));

COMMENT ON COLUMN v3_private.haul_carrier.fuel_t IS
    'Tonnes of tritium in the carrier''s tank, by its newest status line that says. Not what is in its hold.';
COMMENT ON COLUMN v3_private.haul_carrier.fuel_at IS
    'The time of that line.';

COMMIT;
