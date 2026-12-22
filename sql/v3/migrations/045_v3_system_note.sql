-- 045: a member's own notes and bookmarks on systems.
--
-- Until now a system could only be saved in one browser (a pin), or on the
-- site under that browser's own code (the watchlist). The owner agreed on 22
-- December 2026 that the site keeps a member's bookmarks and notes on their
-- account, so that they are there on every PC and phone they use.
--
--   v3_private.system_note   one row for each system a member has bookmarked
--                            or written about. Gone when it is neither, and
--                            with the account.
--
-- The file creates one table and nothing else: no statement in it reads or
-- writes a row. Safe to apply before or after the build that uses it: an
-- earlier build never looks at the table, and a later build checks that it
-- exists before it reads or writes it.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.system_note (
    -- Whose it is.
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    -- The system, by its number.
    system_id64 bigint NOT NULL CHECK (system_id64 > 0),
    -- Whether it is one of the member's bookmarks. A note needs none.
    bookmarked boolean NOT NULL,
    -- What they wrote, as plain text; empty for a bookmark alone.
    note text NOT NULL CHECK (char_length(note) <= 4000),
    -- When either of the two last changed.
    changed_at timestamptz NOT NULL,
    PRIMARY KEY (owner_account_id, system_id64),
    -- A row says something: a bookmark, a note, or both.
    CHECK (bookmarked OR note <> '')
);
COMMENT ON TABLE v3_private.system_note IS
    'A member''s own bookmarks and notes on systems, one row for each system. Private: only the member '
    'can read it. Deleted when it is neither bookmark nor note, and with the account.';

COMMIT;
