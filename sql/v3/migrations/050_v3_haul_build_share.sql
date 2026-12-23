-- 050: a build shared with a friend.
--
-- Everything in Haul has been the member's own until now: nobody else could
-- see a build of theirs. Two members who build together could not see what the
-- other had brought. These two tables are the smallest that make it possible.
--
--   v3_private.haul_build_share    who a member lets see one of their builds:
--                                  one row for each commander they named, or
--                                  one row for all members.
--   v3_private.haul_build_helper   who has ticked a build that was shared with
--                                  them, and what each is bringing to it.
--
-- No row in the first table means that a build is seen by its owner alone,
-- which is how every build starts.
--
-- The file creates two tables and nothing else: no statement in it reads or
-- writes a row. Safe to apply before or after the build that uses them: an
-- earlier build never looks at the tables, and a later build checks that they
-- exist (until then nothing can be shared, and the page does not offer it).
-- Safe to run again.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.haul_build_share (
    -- Whose build it is: the member who shares it.
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    -- The site's market number (the journal's MarketID), as in haul_site_reading.
    market_id bigint NOT NULL CHECK (market_id > 0),
    -- The commander it is shared with; empty for all members. A commander and
    -- not an account, because that is who the member named: whichever account
    -- the commander is on sees the build, and nobody does once it is on none.
    with_commander_id uuid REFERENCES v3_identity.commander(commander_id) ON DELETE CASCADE,
    shared_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
    -- One row for each commander, and one at most for all members.
    UNIQUE NULLS NOT DISTINCT (owner_account_id, market_id, with_commander_id)
);
COMMENT ON TABLE v3_private.haul_build_share IS
    'Who a member lets see one of their Haul builds: a commander, or (empty) all members. No row: nobody '
    'but the member. Stopping deletes the rows.';

CREATE TABLE IF NOT EXISTS v3_private.haul_build_helper (
    -- The build, as in haul_build_share.
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    market_id bigint NOT NULL CHECK (market_id > 0),
    -- The member who has ticked it. The owner has a row too, once they say
    -- what they are bringing.
    helper_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    -- What they say they are bringing, by the good's symbol: the tonnes, what
    -- the site had of it then, and when they said so. The site stops showing
    -- an entry once it is delivered, or after two days.
    bringing jsonb NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(bringing) = 'object' AND octet_length(bringing::text) <= 65536),
    PRIMARY KEY (owner_account_id, market_id, helper_account_id)
);
COMMENT ON TABLE v3_private.haul_build_helper IS
    'Who has ticked a build shared with them, and what each is bringing. By ticking it they let those who '
    'see the build use their newest docking there. Unticking, or an end to the sharing, deletes the row.';

COMMIT;
