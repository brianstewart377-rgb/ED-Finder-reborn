-- 070: what stations pay for mined goods, and how much of each they want.
--
-- For "Mining for merits": where to mine and where to sell it. The site has kept
-- what stations SELL for builders (034, 061) and nothing of what they BUY. Both
-- sources the site reads say that too, and it was left unread. Two things:
--
-- 1. v3_state.mining_market, a new table with one row for each station: the
--    mined goods it wants, the price of each and how many tonnes. The nightly work
--    fills it from Spansh's stations file while it reads that file for Haul
--    (apps/importer/src/spansh_delta/mining_markets.py). Only stations in a system
--    where some power is at work, and only where a player has looked in the last
--    180 days: about 100,000 rows and 35 MB.
-- 2. Three columns more on v3_observe.market_seen (061), the same three lists as
--    the last player who looked had them. The EDDN listener fills them in the rows
--    it writes already, so there are no more rows: about 9,000, 300 bytes longer
--    each. Empty (NULL) means that nobody has said: the row is from before, or an
--    older listener wrote it.
--
-- The goods are the ones named in shared_contracts/mined_goods.py. A good is in the
-- lists only where the station wants more than one tonne: the game lists a demand
-- of 1 for goods the station itself sells.
--
-- Shape only: one new, empty table with an index, three new columns that are empty
-- in every row, and a rule for them that is not checked against the rows there (NOT
-- VALID), as every one of them is empty. No statement reads or writes a row. Adding
-- the columns needs market_seen for itself for a moment; with lock_timeout it gives
-- up after 5 seconds where somebody is writing, changes nothing, and can be run
-- again. One transaction. Safe to run more than once.
--
-- Safe before or after the builds that use it. The nightly work, the listener and
-- the site each ask whether the table and the columns are there, and do without
-- until they are. The builds from before do not know of them and go on as they did.
--
-- Privacy: nothing of a member's. Who looked at a market is never read, and no
-- column could hold it. Fleet carriers, which are players' own, are left out.
--
-- Seen by:
--   to_regclass('v3_state.mining_market') IS NOT NULL AND EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('v3_observe.market_seen') AND conname = 'market_seen_wanted_ck')
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS v3_state.mining_market (
    -- The game's own number for the station's market.
    market_id bigint PRIMARY KEY CHECK (market_id > 0),
    system_id64 bigint NOT NULL CHECK (system_id64 > 0),
    station_name text NOT NULL CHECK (station_name <> ''),
    station_type text,
    -- The largest landing pad: L, M or S. NULL when Spansh gives none.
    largest_pad text CHECK (largest_pad IN ('L', 'M', 'S')),
    distance_to_arrival_ls real CHECK (distance_to_arrival_ls >= 0),
    -- When the last player looked, by Spansh's file.
    market_updated_at timestamptz NOT NULL,
    -- Each good it wants, by its number in v3_vocab.commodity; what it pays for a
    -- tonne and how many tonnes it wants stand at the same place in the other two.
    goods integer[] NOT NULL,
    sell_prices integer[] NOT NULL CHECK (0 < ALL (sell_prices)),
    demand integer[] NOT NULL CHECK (1 < ALL (demand)),
    -- When the nightly work last wrote the row.
    kept_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT mining_market_lists_ck CHECK (
        cardinality(goods) BETWEEN 1 AND 40 AND cardinality(sell_prices) = cardinality(goods)
        AND cardinality(demand) = cardinality(goods))
);
COMMENT ON TABLE v3_state.mining_market IS
    'One row for each fixed station (no fleet carriers) that wants mined goods, in a system where some power is at '
    'work: what it pays and how many tonnes it wants, from Spansh''s nightly stations file.';
CREATE INDEX IF NOT EXISTS mining_market_system_idx ON v3_state.mining_market (system_id64);
COMMENT ON INDEX v3_state.mining_market_system_idx IS 'Use: who buys mined goods in the systems in reach.';

ALTER TABLE v3_observe.market_seen
    ADD COLUMN IF NOT EXISTS wanted integer[],
    ADD COLUMN IF NOT EXISTS sell_prices integer[],
    ADD COLUMN IF NOT EXISTS demand integer[];
COMMENT ON COLUMN v3_observe.market_seen.wanted IS
    'The mined goods the station wants, by number; sell_prices and demand stand at the same place. NULL: not said.';
ALTER TABLE v3_observe.market_seen DROP CONSTRAINT IF EXISTS market_seen_wanted_ck;
ALTER TABLE v3_observe.market_seen ADD CONSTRAINT market_seen_wanted_ck CHECK (
    (wanted IS NULL AND sell_prices IS NULL AND demand IS NULL)
    OR (wanted IS NOT NULL AND sell_prices IS NOT NULL AND demand IS NOT NULL
        AND cardinality(wanted) <= 40 AND cardinality(sell_prices) = cardinality(wanted)
        AND cardinality(demand) = cardinality(wanted)
        AND 0 < ALL (sell_prices) AND 1 < ALL (demand))) NOT VALID;

COMMIT;
