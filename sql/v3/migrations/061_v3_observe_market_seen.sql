-- 061: what each station has in stock for builders, as of the last player who looked.
--
-- The site's markets (v3_state.haul_market, migration 034) come from Spansh's
-- file once a night. Players' tools share the same markets all day. This adds
-- one table with one row for each station, which the EDDN listener
-- (apps/eddn_v3) writes over: the goods building sites ask for, and tritium,
-- with price and stock, and when a player saw them. The site takes the newer
-- of the two (apps/api/src/edfinder_api/haul/markets.py). An empty list says that none of them was left.
--
-- Its size: about 9,000 stations are seen in a day, some 400 bytes each, and
-- the nightly work takes a row out once Spansh's file knows as much, so it
-- stays at a few MB. About 20,000 rows are written over in a day. The pages
-- are left 30% empty and no index has anything in it that changes, so a row is
-- written over where it is.
--
-- The listener may also read the site's list of goods (v3_vocab.commodity),
-- which says which goods are for building. Nothing of a member's is in it.
--
-- The file creates one new, empty table and an index and gives those two
-- rights, and nothing else: no statement in it reads or writes a row that is
-- there. One transaction: if anything is not as expected it stops and changes
-- nothing. Safe to run more than once.
--
-- Safe before or after the builds that use it: the listener and the site ask
-- whether the table is there and do without it until it is.
--
-- Privacy: who looked at a market is never read, and no column could hold it.
-- Fleet carriers, which are players' own, are left out. Which stations members
-- are interested in is nowhere here: every ordinary station is kept alike.
--
-- Seen by:
--   to_regclass('v3_observe.market_seen') IS NOT NULL
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS v3_observe.market_seen (
    -- The game's own number for the station's market.
    market_id bigint PRIMARY KEY CHECK (market_id > 0),
    system_id64 bigint NOT NULL CHECK (system_id64 > 0),
    -- When the player looked.
    market_at timestamptz NOT NULL CHECK (market_at >= '2014-01-01T00:00:00Z'),
    -- The station as its newest docking had it, for one the nightly file has not
    -- got; its type in that file's words.
    station_name text NOT NULL CHECK (length(station_name) BETWEEN 1 AND 128),
    station_type text CHECK (length(station_type) BETWEEN 1 AND 64),
    largest_pad text CHECK (largest_pad IN ('L', 'M', 'S')),
    distance_to_arrival_ls real CHECK (distance_to_arrival_ls >= 0),
    -- Each good on the shelf, by its number in v3_vocab.commodity; its price
    -- and its stock stand at the same place in the other two lists.
    goods integer[] NOT NULL,
    buy_prices integer[] NOT NULL CHECK (0 <= ALL (buy_prices)),
    stock integer[] NOT NULL CHECK (0 < ALL (stock)),
    CONSTRAINT market_seen_lists_ck CHECK (
        cardinality(goods) <= 100 AND cardinality(buy_prices) = cardinality(goods)
        AND cardinality(stock) = cardinality(goods))
) WITH (fillfactor = 70);
COMMENT ON TABLE v3_observe.market_seen IS
    'One row for each station, written over by the EDDN listener: the building goods and tritium it had in '
    'stock when a player last looked. Not a history; taken out once the nightly file knows as much. No uploader.';
CREATE INDEX IF NOT EXISTS market_seen_system_idx ON v3_observe.market_seen (system_id64);
COMMENT ON INDEX v3_observe.market_seen_system_idx IS 'Use: the markets of one system, and of the systems in reach.';

GRANT SELECT, INSERT, UPDATE ON v3_observe.market_seen TO v3_station_observer;
GRANT USAGE ON SCHEMA v3_vocab TO v3_station_observer;
GRANT SELECT ON v3_vocab.commodity TO v3_station_observer;

COMMIT;
