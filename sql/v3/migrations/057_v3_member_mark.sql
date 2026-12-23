-- 057: what a member marks on the site, on their account.
--
-- Until now Exobiology's Done and Skip, and the ticks that say which builds
-- Haul adds up, were kept in one browser. So the phone could show another
-- total than the PC, and EDMC's window could name another next target than the
-- page. This table holds them, so that they are the same everywhere.
--
--   v3_private.member_mark   one row for each thing a member has marked. Gone
--                            when the mark is taken off, and with the account.
--
-- Old marks do not pile up: each time a member marks something, their own
-- marks that are more than a year old go, and so do the oldest where there are
-- more than 5,000 of one kind (MAX_AGE and MAX_OF_A_KIND in
-- edfinder_api/member_marks.py).
--
-- The file creates one table and nothing else: no statement in it reads or
-- writes a row. Safe to apply before or after the build that uses it: an
-- earlier build never looks at the table, and a later build checks that it
-- exists, and until then keeps the marks in the browser as before. Safe to run
-- again.
--
-- Seen by:
--   to_regclass('v3_private.member_mark') IS NOT NULL
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.member_mark (
    -- Whose it is. All of the member's commanders share it.
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    -- What kind of thing is marked: a planet, a build in Haul, a planned build
    -- or a finished one. The site's code says which there are.
    kind text NOT NULL CHECK (char_length(kind) BETWEEN 1 AND 20),
    -- Which one, as the site numbers it: the planet's number, the build's
    -- market number, or the planned step's own id, which is not a number.
    thing text NOT NULL CHECK (char_length(thing) BETWEEN 1 AND 100),
    -- What the member said of it: "done", "skip", "on", "off" or "put_back".
    mark text NOT NULL CHECK (char_length(mark) BETWEEN 1 AND 20),
    -- When they said so. Of two devices, the one that spoke last is right.
    changed_at timestamptz NOT NULL,
    PRIMARY KEY (owner_account_id, kind, thing)
);
COMMENT ON TABLE v3_private.member_mark IS
    'What a member has marked: planets done or skipped, and which builds Haul adds up. One row for each '
    'thing. Private: only the member can read it. Deleted when the mark is taken off, after a year, and '
    'with the account.';

COMMIT;
