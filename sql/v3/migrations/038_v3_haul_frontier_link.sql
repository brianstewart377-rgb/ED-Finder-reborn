-- 038: the Frontier sign-ins members agree to, so that ED-Finder can read a
-- member's fleet carrier's goods from Frontier itself.
--
-- Today the carrier's goods reach Haul only through EDMC (the plugin sends
-- EDMC's copy of Frontier's list). A member who agrees lets the site ask
-- Frontier for that list too. To do that the site keeps one Frontier refresh
-- key for each commander the member has agreed, locked: only the locked bytes
-- are stored, and the key that locks them is not in the database or in any
-- backup. The owner agreed this table, and these columns, on 13 December 2026.
--
--   v3_private.haul_frontier_link   one row for each commander a member has
--                                   agreed, with the locked key and what the
--                                   site needs to ask again later.
--   v3_identity.oauth_login_state   a third reason for a sign-in, CARRIER:
--                                   the one where the member said yes and the
--                                   key is to be kept. Like LINK, it belongs
--                                   to a signed-in member.
--
-- The file changes the shape of two tables and nothing else: no statement in
-- it reads or writes a row of data. The sign-in table's two rules about the
-- reason have no names, so the file finds them by what they say, checks that
-- there are exactly two, and writes them again with the new reason; every row
-- already there passes them. Safe to apply before or after the build that
-- uses it: the table stays empty until a build writes to it, and an earlier
-- build never looks for it or sends the new reason. A later build checks that
-- the table exists before it offers the button.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.haul_frontier_link (
    account_id uuid NOT NULL REFERENCES v3_identity.account(account_id),
    -- The commander's Frontier ID as the journal writes it (FID): an F and
    -- digits. With account_id it names the row: one row for each commander an
    -- account has agreed.
    journal_fid text NOT NULL CHECK (journal_fid ~ '^F[0-9]{1,20}$'),
    -- The linked Frontier sign-in the key came through. Several commanders can
    -- share one sign-in, so this alone does not name the row.
    external_identity_id uuid NOT NULL REFERENCES v3_identity.external_identity(external_identity_id),
    -- The Frontier refresh key, locked (a version byte, a nonce, the locked
    -- bytes and a tag). Never the key itself.
    sealed_key bytea NOT NULL CHECK (octet_length(sealed_key) BETWEEN 30 AND 16384),
    -- When the member pressed the button, and which wording they saw.
    agreed_at timestamptz NOT NULL,
    consent_version integer NOT NULL CHECK (consent_version > 0),
    -- ready: ask Frontier when wanted. sign_in_needed: Frontier refused the
    -- key, so the member signs in again. no_carrier: the commander has no
    -- fleet carrier (yet).
    state text NOT NULL DEFAULT 'ready' CHECK (state IN ('ready', 'sign_in_needed', 'no_carrier')),
    -- Set when the plugin reports carrier activity; cleared after a read.
    wanted_at timestamptz,
    -- The earliest time the site may ask Frontier again for this commander.
    next_try_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    last_read_at timestamptz,
    -- Tries in a row that failed, so the site waits longer each time.
    failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
    -- A short code such as key_refused or frontier_down. Never text from
    -- Frontier, never a key.
    last_problem text CHECK (last_problem ~ '^[a-z_]{1,40}$'),
    created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    PRIMARY KEY (account_id, journal_fid)
);
COMMENT ON TABLE v3_private.haul_frontier_link IS
    'A member''s agreement that ED-Finder may read one commander''s fleet carrier from Frontier, '
    'with the Frontier refresh key locked in sealed_key (the lock key is not in the database or '
    'in any backup). Removed when the member removes it or unlinks the sign-in.';

-- The sign-in table's two rules about the reason have no names. Find them by
-- what they say, and stop if there are not exactly two.
DO $$
DECLARE
    old_rule record;
    dropped integer := 0;
BEGIN
    FOR old_rule IN
        SELECT conname
          FROM pg_constraint
         WHERE conrelid = 'v3_identity.oauth_login_state'::regclass
           AND contype = 'c'
           AND pg_get_constraintdef(oid) LIKE '%intent%'
    LOOP
        EXECUTE format('ALTER TABLE v3_identity.oauth_login_state DROP CONSTRAINT %I', old_rule.conname);
        dropped := dropped + 1;
    END LOOP;
    IF dropped <> 2 THEN
        RAISE EXCEPTION 'oauth_login_state: expected two rules about intent, found %', dropped;
    END IF;
END
$$;

ALTER TABLE v3_identity.oauth_login_state
    ADD CONSTRAINT oauth_login_state_intent_check
        CHECK (intent IN ('LOGIN', 'LINK', 'CARRIER')),
    ADD CONSTRAINT oauth_login_state_intent_account_check
        CHECK (
            (intent = 'LOGIN' AND account_id IS NULL)
            OR (intent IN ('LINK', 'CARRIER') AND account_id IS NOT NULL)
        );

COMMIT;
