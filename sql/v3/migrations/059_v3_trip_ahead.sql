-- 059: trips a member is planning.
--
-- The named trips of the flight log (046) are of days that were flown. A trip
-- still to be flown is a list of systems to visit, in order, which until now
-- the member had to keep in their head. One small table keeps those lists: they
-- are put in order on the Map page, and sent to EDMC as the route (056).
--
-- One row for each list, a few for each member. The systems are kept by number
-- and name: where they are is looked up when it is asked for.
--
-- The file creates one empty table and its index, and nothing else: no
-- statement in it reads or writes a row. Safe before or after the build that
-- uses it: an earlier build never looks at the table, and a later one asks
-- whether it is there and says "not yet" until it is. Safe to run more than once.
--
-- Seen by:
--   to_regclass('v3_private.trip_ahead') IS NOT NULL
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.trip_ahead (
    trip_id uuid PRIMARY KEY,
    -- Whose it is: the account's, as the route it is sent as is.
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
    -- The systems in order: each one's number and name, and a few words on what
    -- to do there ("Planet D 4 and D 6") where it came with some.
    stops jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (
        CASE WHEN jsonb_typeof(stops) = 'array'
             THEN jsonb_array_length(stops) <= 100 AND octet_length(stops::text) <= 65536
             ELSE false END),
    -- Whether the last system stays the last when the others are put in order.
    ends_there boolean NOT NULL DEFAULT false,
    -- Goes up with every change, so that one of two devices with the same list
    -- open is told that it has changed, and does not write over it.
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    changed_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);
COMMENT ON TABLE v3_private.trip_ahead IS
    'A member''s lists of systems to visit, in order, each with a name. Only theirs. A list that was flown can '
    'be kept as a trip of the flight log (v3_private.trip), which holds its days and not its systems.';
CREATE INDEX IF NOT EXISTS trip_ahead_owner_idx ON v3_private.trip_ahead (owner_account_id);
COMMENT ON INDEX v3_private.trip_ahead_owner_idx IS 'Use: one member''s lists.';

COMMIT;
