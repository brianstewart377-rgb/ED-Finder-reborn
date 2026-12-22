-- 043: which system each of a member's commanders is in, when they choose to
-- say.
--
-- The Exobiology page starts its search from where the member is. A member who
-- ticks "Tell ED-Finder which system I'm in" in the EDMC plugin's settings
-- (off to start with) has the plugin send the system and the time after each
-- jump. The owner agreed on 22 December 2026 that the site may keep the latest
-- of these for each commander, and nothing older.
--
--   v3_private.commander_position   one row for each commander of a member:
--                                   the system, and when they were there. A
--                                   newer one takes its place. Deleted when
--                                   the member unticks the box, and with the
--                                   account.
--
-- The file creates one table and nothing else: no statement in it reads or
-- writes a row. Safe to apply before or after the build that uses it: an
-- earlier build never looks at the table, and a later build checks that it
-- exists before it reads or writes it.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.commander_position (
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    -- The commander who is there: the journal's FID.
    journal_fid text NOT NULL CHECK (journal_fid ~ '^F[0-9]{1,20}$'),
    -- The system, by its number.
    system_id64 bigint NOT NULL CHECK (system_id64 > 0),
    -- The time of the game's own line that says so.
    seen_at timestamptz NOT NULL,
    PRIMARY KEY (owner_account_id, journal_fid)
);
COMMENT ON TABLE v3_private.commander_position IS
    'The system each of a member''s commanders was last in, sent by the EDMC plugin only while the '
    'member has chosen to. The latest one only: a newer one takes its place. Private: only the member '
    'can read it. Deleted when the member stops, and with the account.';

COMMIT;
