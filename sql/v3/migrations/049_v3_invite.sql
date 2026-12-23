-- 049: the owner's invite links.
--
-- The site is meant for invited players, but until now anyone who signed in
-- with Frontier was given an account. From this migration's build on, a new
-- account needs an invite link that the owner made. The owner agreed on 22
-- December 2026 to the tables this needs.
--
--   v3_identity.invite              one row for each invite link.
--   v3_identity.oauth_login_state   two columns on the short-lived row of a
--                                   sign-in under way: which invite it was
--                                   begun with, and whether the member asked
--                                   to bring over the empty account that the
--                                   commander they are linking already has.
--
-- The file changes the shape of two tables and nothing else: no statement in
-- it reads or writes a row. The two new columns are empty or false on every
-- row there is, which takes no rewriting. Safe to apply before or after the
-- build that uses it: an earlier build never looks at the table or the
-- columns, and a later build checks that they exist. Until they do, nobody
-- new gets in (the owner always does), and everybody with an account signs in
-- as before.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_identity.invite (
    invite_id uuid PRIMARY KEY,
    -- The SHA-256 of the secret in the link. The secret itself is shown once,
    -- when the link is made, and never kept.
    secret_sha256 bytea NOT NULL UNIQUE CHECK (octet_length(secret_sha256) = 32),
    -- The owner who made it.
    made_by_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    -- Who it is for, in the owner's words, if they said. Only the owner reads it.
    note text CHECK (char_length(note) BETWEEN 1 AND 80),
    made_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    -- After this it lets nobody in.
    expires_at timestamptz NOT NULL,
    -- When the owner took it back.
    cancelled_at timestamptz,
    -- When somebody came in with it, and the account that was made for them.
    -- One link, one account: a used invite is never used again.
    used_at timestamptz,
    used_by_account_id uuid REFERENCES v3_identity.account(account_id) ON DELETE SET NULL,
    CHECK (expires_at > made_at),
    CHECK (used_at IS NULL OR cancelled_at IS NULL),
    CHECK (used_by_account_id IS NULL OR used_at IS NOT NULL)
);
COMMENT ON TABLE v3_identity.invite IS
    'The owner''s invite links: each lets one new player make an account, until it runs out or is taken back. '
    'Only the SHA-256 of a link''s secret is kept.';

ALTER TABLE v3_identity.oauth_login_state
    -- The invite the sign-in was begun with. It is spent only when the sign-in
    -- makes an account.
    ADD COLUMN IF NOT EXISTS invite_id uuid REFERENCES v3_identity.invite(invite_id) ON DELETE CASCADE,
    -- For a sign-in that links a second commander: the member was told that
    -- the commander has an empty account of its own, and asked to bring the
    -- commander over and close that account.
    ADD COLUMN IF NOT EXISTS bring_account boolean NOT NULL DEFAULT false;

COMMIT;
