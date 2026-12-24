-- 063: what each of a member's PCs sends.
--
-- A member with EDMC on two PCs has a key for each. The site knew which key had
-- been used, and when, and nothing more: not whether anything of the game came
-- with it, of which commander, nor that one PC sent the exploration and the other
-- did not. This table has one row for each key and commander, written over, for
-- "Your PCs" on the Account page.
--
-- It holds times and the plugin's version. No system, station or file name, and
-- nothing of what was sent. Ten to twenty members with a PC or two each are some
-- dozens of rows. A row is written at most about once a minute, while that
-- commander plays there with EDMC open.
--
-- The file creates one empty table and nothing else: no statement in it reads or
-- writes a row. Safe before or after the build that uses it: an earlier build
-- never looks at the table, and a later one asks whether it is there and says
-- "not yet known" until it is. Safe to run more than once.
--
-- Seen by:
--   to_regclass('v3_private.plugin_heard') IS NOT NULL
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.plugin_heard (
    -- The PC, by its key. The key says whose it is, and the rows go with it.
    plugin_key_id uuid NOT NULL REFERENCES v3_identity.plugin_key(plugin_key_id) ON DELETE CASCADE,
    -- The commander who plays there, by the journal's FID.
    journal_fid text NOT NULL CHECK (journal_fid ~ '^F[0-9]{1,20}$'),
    -- When this row was last written.
    heard_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    -- The plugin's version there, as it said last. Empty: it has not said yet.
    plugin_version text CHECK (plugin_version ~ '^[0-9]{1,4}(\.[0-9]{1,4}){2}$'),
    -- The game's own time of the newest line that came from there, of any kind.
    game_at timestamptz NOT NULL,
    -- The same of the newest line of exploration. Empty: none has come.
    explored_at timestamptz,
    -- They have flown to another system since this time, and no exploration of
    -- it came: the box is not ticked there. Empty: nothing is missing, as far as
    -- is known.
    unexplored_since timestamptz,
    PRIMARY KEY (plugin_key_id, journal_fid)
);
COMMENT ON TABLE v3_private.plugin_heard IS
    'For each of a member''s plugin keys (a PC each) and each commander played there: the plugin''s version, when '
    'something of the game last came, and when exploration did. One row each, written over. Not a history.';

COMMIT;
