-- 060: stops for EDMC, a list for each commander.
--
-- 056 keeps one list of stops for a member. A member with two commanders, each
-- with a carrier of their own, sends stops for both, and the second list took
-- the place of the first. This table keeps one for each commander, so the two
-- fly side by side.
--
-- It is a table beside 056's, and not a change to it: a build from before this
-- one writes a list by the account alone, and could not with two rows for it.
-- A list that is in 056's table is taken over from there the next time it is
-- asked for, as one of which it is not said whose it is; it becomes that of the
-- commander who asks for it first, or goes when the member sends new stops.
-- Once every machine runs a build that knows this table, 056's is always empty.
--
-- The file creates one empty table and nothing else: no statement in it reads
-- or writes a row. Safe before or after the build that uses it: an earlier
-- build never looks at the table, and a later one asks whether it is there and
-- keeps one list for a member until it is. Safe to run more than once.
--
-- Seen by:
--   to_regclass('v3_private.commander_route') IS NOT NULL
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.commander_route (
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    -- The commander who flies them, by the journal's FID. Empty: not said yet.
    journal_fid text NOT NULL CHECK (journal_fid ~ '^(F[0-9]{1,20})?$'),
    -- The rest is as in v3_private.route (056).
    route_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind ~ '^[a-z]{1,20}$'),
    stops jsonb NOT NULL CHECK (octet_length(stops::text) <= 65536),
    stops_done smallint NOT NULL DEFAULT 0,
    sent_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    PRIMARY KEY (owner_account_id, journal_fid),
    CONSTRAINT commander_route_place_ck CHECK (
        CASE WHEN jsonb_typeof(stops) = 'array'
             THEN jsonb_array_length(stops) BETWEEN 1 AND 100 AND stops_done BETWEEN 0 AND jsonb_array_length(stops)
             ELSE false END)
);
COMMENT ON TABLE v3_private.commander_route IS
    'The stops a member has sent to EDMC, in order, and how many are behind them: one row at most for each of '
    'their commanders. Written when they press "Send to EDMC" and as they go along; "Take it off" deletes it.';

COMMIT;
