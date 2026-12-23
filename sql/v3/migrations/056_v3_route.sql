-- 056: the stops a member has sent to EDMC.
--
-- Haul works out where to buy, and until now the answer stayed on the page:
-- in the game the member had to look back at the browser for the next station.
-- One small table keeps the stops for the member who presses "Send to EDMC",
-- so that the plugin can show the next one, and any browser of theirs can too.
--
-- One row a member at most, and none until they press the button. The next
-- stops they send take the place of the ones before; "Take it off" deletes the
-- row. It is no history: where the member has been is not kept, only how many
-- of these stops are behind them.
--
-- The file creates one empty table and nothing else: no statement in it reads
-- or writes a row. Safe before or after the build that uses it: an earlier
-- build never looks at the table, and a later one asks whether it is there and
-- offers nothing until it is. Safe to run more than once.
--
-- Seen by:
--   to_regclass('v3_private.route') IS NOT NULL
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.route (
    -- Whose it is. By the account and not the commander, as Haul counts builds,
    -- carriers and what is left to buy; whichever commander flies sees it.
    owner_account_id uuid PRIMARY KEY REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    -- A new number each time stops are sent, so that a plugin that still shows
    -- the ones before cannot move these on.
    route_id uuid NOT NULL,
    -- What the stops are for: "buying" now. A word and not a list of them here,
    -- so that another kind needs no migration.
    kind text NOT NULL CHECK (kind ~ '^[a-z]{1,20}$'),
    -- The stops in order. Of one for buying: the system's number and name, the
    -- station's number and name, how far it is from its star, and the goods to
    -- buy there with their tonnes.
    stops jsonb NOT NULL CHECK (octet_length(stops::text) <= 65536),
    -- How many of them are behind the member; all of them once it is done.
    stops_done smallint NOT NULL DEFAULT 0,
    sent_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    CONSTRAINT route_place_ck CHECK (
        CASE WHEN jsonb_typeof(stops) = 'array'
             THEN jsonb_array_length(stops) BETWEEN 1 AND 100 AND stops_done BETWEEN 0 AND jsonb_array_length(stops)
             ELSE false END)
);
COMMENT ON TABLE v3_private.route IS
    'The stops a member has sent to EDMC, in order, and how many are behind them: one row a member at most. '
    'Written when they press "Send to EDMC" and as they go along; "Take it off" deletes it.';

COMMIT;
