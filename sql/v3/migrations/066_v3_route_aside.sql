-- 066: a list for EDMC that stands behind the one that is shown.
--
-- A commander has one list of stops at a time (060). When a member shops in the
-- middle of a trip, the shopping takes the trip's place, and with it that of a claim
-- that was bought and has 24 hours to be used. This table keeps the trip as it was,
-- and it is back once the shopping is done. It also keeps the shopping list that has
-- just ended for half an hour, so that "Next" pressed by mistake at the last shop can
-- be taken back.
--
-- At most two rows a commander, and none for most. A row goes when its list is back,
-- when another takes its place, and with the account. It is no history.
--
-- The file creates one empty table and nothing else: no statement in it reads or
-- writes a row. Safe before or after the build that uses it: an earlier build never
-- looks at the table, and a later one asks whether it is there and has nothing wait
-- until it is. Safe to run more than once.
--
-- Seen by:
--   to_regclass('v3_private.route_aside') IS NOT NULL
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.route_aside (
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    -- The commander who flies it, by the journal's FID. Empty: not said yet, as in 060.
    journal_fid text NOT NULL CHECK (journal_fid ~ '^(F[0-9]{1,20})?$'),
    -- "waits": a trip, back when the list before it ends (14 days at most).
    -- "ended": the list that has just ended, back with Back (30 minutes at most).
    why text NOT NULL CHECK (why ~ '^[a-z]{1,20}$'),
    -- The list as it was in 060's table.
    route_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind ~ '^[a-z]{1,20}$'),
    stops jsonb NOT NULL CHECK (octet_length(stops::text) <= 65536),
    stops_done smallint NOT NULL,
    aside_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    PRIMARY KEY (owner_account_id, journal_fid, why),
    CONSTRAINT route_aside_place_ck CHECK (
        CASE WHEN jsonb_typeof(stops) = 'array'
             THEN jsonb_array_length(stops) BETWEEN 1 AND 100 AND stops_done BETWEEN 0 AND jsonb_array_length(stops)
             ELSE false END)
);
COMMENT ON TABLE v3_private.route_aside IS
    'The lists that stand behind what EDMC shows a commander: a trip that waits while they shop, and '
    'the list that has just ended, for Back. Written and deleted as they go along; no history is kept.';

COMMIT;
