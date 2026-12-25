-- 064: pictures for My codex.
--
-- Players' pictures of what the game's codex can log, from the Canonn Research
-- Group, which said they may be used with credit. The nightly work reads Canonn's list once a
-- week, fetches the pictures bit by bit and keeps two small copies of each, that
-- it has drawn anew (apps/importer/src/spansh_delta/codex_pictures.py). The site
-- serves the copies to signed-in members, with the photographer's name beside
-- them. The page never loads anything from Canonn.
--
-- One table: one row for each entry that has a picture on Canonn's list, about 1,000,
-- with some 20 KB of pictures in each: about 20 MB in all. It is in no small
-- backup, as all of it can be fetched again.
--
-- The file creates one empty table and nothing else: no statement in it reads or
-- writes a row. Safe before or after the build that uses it: an earlier build
-- never looks at the table, and a later one asks whether it is there and shows no
-- picture until it is. Safe to run more than once.
--
-- Privacy: the names are those that Canonn gives the photographers, to be
-- credited by. Nothing in it says what a member has found, or whose pictures were
-- fetched first and why.
--
-- Seen by:
--   to_regclass('v3_state.codex_picture') IS NOT NULL
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_state.codex_picture (
    -- The codex's own name for it, small and without its wrapping: "stratum_07_k".
    code text PRIMARY KEY CHECK (code ~ '^[a-z0-9_]{1,80}$'),
    -- Where the picture is. Nothing but the nightly work reads it.
    address text NOT NULL CHECK (length(address) <= 600),
    -- The photographer, as Canonn names them. Text, and never anything else.
    credit text NOT NULL CHECK (length(credit) BETWEEN 1 AND 64 AND credit !~ '[[:cntrl:]]'),
    -- When it was last on Canonn's list. One that is taken off the list goes.
    listed_at timestamptz NOT NULL,
    -- When it was last fetched, or could not be. Empty: not yet.
    tried_at timestamptz,
    -- The two copies, as WebP files, and a short fingerprint of both, which is in
    -- their address on the site. All three or none.
    digest text CHECK (digest ~ '^[0-9a-f]{16}$'),
    picture bytea STORAGE EXTERNAL CHECK (octet_length(picture) BETWEEN 1 AND 200000),
    thumb bytea STORAGE EXTERNAL CHECK (octet_length(thumb) BETWEEN 1 AND 40000),
    CHECK (num_nonnulls(digest, picture, thumb) IN (0, 3))
);
COMMENT ON TABLE v3_state.codex_picture IS
    'Small copies of players'' pictures for My codex, from the Canonn Research Group, each with the photographer''s '
    'name. Kept by the nightly work, which can fetch them all again: in no small backup.';

COMMIT;
