-- 065: how many people lived in members' own systems, over time.
--
-- v3_state holds the newest population of every inhabited system and nothing
-- from before. This keeps the earlier figures of the systems that some member
-- has as their own, or follows a faction in, from now on. Which those are, and
-- from when a member is shown them, is in v3_private.faction_watch (048) already.
--
-- The nightly work writes it, straight after the factions' history
-- (spansh_delta.population_history): at most one row a system a night, and only
-- when the figure is another one than in its last row. The rows of a system go
-- as soon as it is on nobody's list. Some hundreds of rows on the first night,
-- a few a night after that.
--
-- The file creates one empty table and nothing else: no statement in it reads
-- or writes a row. Safe to apply before or after the build that uses it: an
-- earlier build never looks at it, and a later one asks whether it is there and
-- says nothing of it until it is. Safe to run more than once.
--
-- Privacy: only what anybody can read in the game, and nothing says why a system
-- is in it. That one is there says that some member has it, so no page or answer
-- may tell anybody but such a member, and them only from the day they had it.
--
-- Seen by:
--   to_regclass('v3_state.population_reading') IS NOT NULL
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_state.population_reading (
    -- The system, by its number.
    system_id64 bigint NOT NULL CHECK (system_id64 > 0),
    -- When a player's game read the figure, by Spansh's own time for it.
    read_at timestamptz NOT NULL,
    -- How many people lived there then.
    population bigint NOT NULL CHECK (population > 0),
    -- Also the only index: a system's figures, in order.
    PRIMARY KEY (system_id64, read_at)
);
COMMENT ON TABLE v3_state.population_reading IS
    'Earlier populations of some systems, a row for each change. Written by the nightly work; public game data only, '
    'but that a system is here is private.';

COMMIT;
