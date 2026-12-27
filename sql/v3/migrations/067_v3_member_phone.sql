-- 067: the phones a member wants messages on.
--
-- A member can have two kinds of message on a phone: "Your carrier can jump again"
-- and "Your claim runs out in 2 days". They are off until the member switches them on,
-- on that phone. This table has one row for each phone where they are on.
--
-- A message goes through the company behind the phone's browser: Google for Chrome,
-- Mozilla for Firefox, Apple for an iPhone. That is why a row has the phone's address
-- with that company, and the two keys that the phone's browser made to pack a message
-- with, so that only that phone can read it.
--
-- A few rows: one or two a member, and none for most. A row goes when the messages are
-- switched off, when the member signs out on that phone or everywhere, when that sign-in
-- is ended from another device, when the company says that the phone is gone, and with the
-- account. It is no history: what was sent is
-- not kept.
--
-- The file creates one empty table and nothing else: no statement in it reads or
-- writes a row. Safe before or after the build that uses it: an earlier build never
-- looks at the table, and a later one asks whether it is there and says on the page that
-- messages are not there yet. Safe to run more than once.
--
-- Seen by:
--   to_regclass('v3_private.member_phone') IS NOT NULL
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.member_phone (
    phone_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    -- What the member sees it by, "My phone".
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    -- Which messages are wanted.
    carrier boolean NOT NULL,
    claim boolean NOT NULL,
    -- The phone shows "ED-Finder has news" and not what it is about.
    says_little boolean NOT NULL DEFAULT false,
    -- Where the company takes a message for this phone. Whoever is signed in on the
    -- phone has it, so there is one row for it and not one for each member. The site
    -- calls no address but those of the companies it knows (the build has the list).
    push_address text NOT NULL UNIQUE
        CHECK (push_address ~ '^https://[a-z0-9.-]+/' AND octet_length(push_address) <= 1000),
    -- The two keys that the phone's browser made: a point on the curve P-256, and 16 bytes.
    phone_key bytea NOT NULL CHECK (octet_length(phone_key) = 65),
    phone_secret bytea NOT NULL CHECK (octet_length(phone_secret) = 16),
    added_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    -- When the member signed in on this phone. With whose it is that is the sign-in itself
    -- (v3_identity.session, created_at: it stays while the key of a sign-in is changed), so
    -- a sign-in that is ended takes its phone with it. Empty: not known.
    signed_in_at timestamptz,
    -- What fell due up to this moment is behind this phone, sent or not. Written before a
    -- message is sent, so that none comes twice.
    told_until timestamptz NOT NULL DEFAULT transaction_timestamp(),
    -- When the company last took a message for it. Empty: never yet.
    reached_at timestamptz
);
COMMENT ON TABLE v3_private.member_phone IS
    'The phones a member wants messages on: which messages, and where and how to send them. One row for '
    'each phone where they are switched on. Private. Deleted when they are switched off, when the phone '
    'is gone, and with the account.';

COMMIT;
