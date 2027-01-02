-- 071: what a member sold of what they mined, and what merits each sale gave.
--
-- For "My runs" and "My rates" on the Mining page. What a full hold gives in merits
-- the page works out from figures that one member measured. This keeps each member's
-- own sales, so that the page can say what a run of theirs paid, and go by their own
-- figures instead.
--
-- One new, empty table, v3_private.mining_sale: one row for each line of a market
-- where they sold a good that they had mined, while pledged to a power. ED-Finder's
-- plugin for EDMC sends it, from version 0.27.0 on, and only from a PC where the
-- member has ticked a box for it that is not ticked to begin with.
--
-- Its size: about 200 bytes a row. A run is 1 to 8 sales. Of each member at most the
-- newest 10,000 are kept (KEPT_MOST in edfinder_api/mining_sales.py): about 2 MB.
--
-- The file creates one table and an index and nothing else: no statement in it reads
-- or writes a row. Safe before or after the build that uses it: an earlier build
-- never looks at the table, and a later one asks whether it is there, and until it is
-- tells the plugin to wait. Safe to run more than once.
--
-- Privacy: a member's own. Nobody else can read a row, and nothing is counted from
-- all members' together. It goes when the member deletes their runs, and with the
-- account. In "Download everything" and in the personal data registry
-- (sql/v3/governance/personal_data_registry.json).
--
-- Seen by:
--   to_regclass('v3_private.mining_sale') IS NOT NULL
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.mining_sale (
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    -- The commander who sold it, by the journal's FID.
    journal_fid text NOT NULL CHECK (journal_fid ~ '^F[0-9]{1,20}$'),
    -- When, by the game's own line, and the good by the game's own name for it. Of the
    -- same good sold twice in one second the second is number 2.
    sold_at timestamptz NOT NULL CHECK (sold_at >= '2014-01-01T00:00:00Z'),
    good text NOT NULL CHECK (good ~ '^[a-z0-9_]{1,60}$'),
    nth smallint NOT NULL CHECK (nth BETWEEN 1 AND 100),
    tons integer NOT NULL CHECK (tons BETWEEN 1 AND 100000),
    -- For all of them together.
    credits bigint NOT NULL CHECK (credits BETWEEN 1 AND 1000000000000),
    -- Where, and since when they were docked there: all sales of one docking are one run.
    system_id64 bigint NOT NULL CHECK (system_id64 > 0),
    market_id bigint NOT NULL CHECK (market_id > 0),
    station_name text NOT NULL CHECK (char_length(station_name) BETWEEN 1 AND 100),
    docked_at timestamptz NOT NULL CHECK (docked_at <= sold_at),
    -- Where it was mined. "mined": all of it in the system mined_in. Otherwise why that
    -- is not known, in the words of the site's code: on a carrier before, say.
    came_from text NOT NULL CHECK (came_from ~ '^[a-z-]{1,20}$'),
    mined_in bigint CHECK (mined_in > 0),
    -- What it gave. 0: nothing came. NULL: some came at that moment, and whether for this
    -- sale is not known.
    merits integer CHECK (merits >= 0),
    -- The power they were pledged to, and their rank in it if the game had said it.
    power text NOT NULL CHECK (char_length(power) BETWEEN 1 AND 60),
    power_rank integer CHECK (power_rank >= 0),
    -- How the system stood when they last arrived, by the game: who held it, its state,
    -- what was done for it and against it that week, and how far it was from its level to
    -- the next (1: all of it, below 0: short of its level). NULL where that is not known.
    holder text CHECK (char_length(holder) BETWEEN 1 AND 60),
    power_state text CHECK (char_length(power_state) BETWEEN 1 AND 30),
    done_for bigint CHECK (done_for >= 0),
    done_against bigint CHECK (done_against >= 0),
    progress double precision CHECK (progress BETWEEN -1 AND 100),
    seen_at timestamptz,
    received_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    PRIMARY KEY (owner_account_id, journal_fid, sold_at, good, nth),
    CONSTRAINT mining_sale_mined_ck CHECK ((came_from = 'mined') = (mined_in IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS mining_sale_run_idx ON v3_private.mining_sale (owner_account_id, docked_at DESC);
COMMENT ON TABLE v3_private.mining_sale IS
    'What a member sold of what they mined while pledged to a power, line by line, with the merits it gave: sent by '
    'the EDMC plugin only while the member has chosen to. Private: only the member can read it. Deleted when they ask '
    'for it, and with the account.';
COMMENT ON INDEX v3_private.mining_sale_run_idx IS 'Use: a member''s runs, the newest first.';

COMMIT;
