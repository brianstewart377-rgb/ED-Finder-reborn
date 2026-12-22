-- 047: a member's colony plans, kept on their account.
--
-- Until now a plan (Build > Plan) lived in one browser only: not seen in the
-- member's other browser or on their phone, and gone when that browser was
-- cleared. The owner agreed on 22 December 2026 that the site keeps them.
--
--   v3_private.colony_plan   one row for each system a member has a plan in,
--                            and one for each named copy of such a plan.
--
-- The file creates one table and nothing else: no statement in it reads or
-- writes a row. Safe to apply before or after the build that uses it: an
-- earlier build never looks at the table, and a later build checks that it
-- exists before it reads or writes it, and leaves plans in the browser until
-- it does.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS v3_private.colony_plan (
    -- Whose it is.
    owner_account_id uuid NOT NULL REFERENCES v3_identity.account(account_id) ON DELETE CASCADE,
    -- The system the plan is for, by its number.
    system_id64 bigint NOT NULL CHECK (system_id64 > 0),
    -- Which named copy, by the copy's own id; all zeros for the plan itself.
    copy_id uuid NOT NULL,
    -- The builds in order, the slot counts the member entered, which real
    -- construction site each step is, and a copy's name. The site checks its
    -- shape before it is kept and only ever hands it back to the member. NULL
    -- for a deleted copy, so that a browser that was away does not put it
    -- back, and for a system that is only starred.
    plan jsonb CHECK (jsonb_typeof(plan) = 'object' AND octet_length(plan::text) <= 524288),
    -- The star on the system's card. On the plan's own row only.
    favourite boolean NOT NULL DEFAULT false,
    -- A number that is higher each time the plan is written: the time, in
    -- milliseconds. A browser says which one it changed, so that nothing newer
    -- is written over. 0 while there has been no plan, only a star.
    version bigint NOT NULL CHECK (version >= 0),
    -- The number the browser gave the save that wrote it. A browser whose
    -- answer was lost on the way knows its own save by it, and so does not
    -- take it for a change made somewhere else.
    save_id uuid,
    -- When the plan was last written.
    changed_at timestamptz NOT NULL,
    PRIMARY KEY (owner_account_id, system_id64, copy_id)
);
COMMENT ON TABLE v3_private.colony_plan IS
    'A member''s own colony plans and their named copies, one row each. Private: only the member can read it. '
    'A deleted copy keeps its id and no plan. All of it goes with the account.';

COMMIT;
