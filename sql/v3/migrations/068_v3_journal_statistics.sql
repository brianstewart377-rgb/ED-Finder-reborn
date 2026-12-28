-- 068: the journal table takes one more kind of line, "Statistics".
--
-- At each start the game writes how many samples a commander has ever sold, what
-- those paid, and how many ships they have lost. Kept beside a member's other
-- lines, these three numbers say what was sold or lost on a PC that sends nothing
-- to ED-Finder, so that "samples on board" no longer counts what is gone
-- (apps/api/src/edfinder_api/exobiology/my_samples.py). The plugin and the Account
-- page's upload send those three numbers of the line and nothing else of it, and
-- the site keeps nothing else: the line also holds a member's money, fines and
-- crimes. About one row for each start of the game: a few hundred a year for a
-- member.
--
-- v3_private.journal_event has a rule that names the 30 kinds of line it takes.
-- This puts a rule with 31 in its place: the same 30 and 'Statistics'.
--
-- Changes shape only. No row is read or written: the wider rule allows everything
-- the old one did, so it is added without looking at the rows there (NOT VALID),
-- and holds for every row written from now on. Swapping a rule needs the table for
-- itself for a moment; with lock_timeout it gives up after 5 seconds where
-- somebody is writing, changes nothing, and can be run again.
--
-- Safe before or after the build that uses it. Before the build: nothing sends
-- such a line, and the old build refuses one before it reaches the table. After
-- the build and before this: the build asks whether the rule takes the line, and
-- until it does leaves that one line out and keeps the rest of what was sent
-- (journal/store.py, takes_statistics); samples on board are then worked out as
-- before. So the build may go first. Safe to run more than once.
--
-- Privacy: the three numbers are a member's own, kept with their own journal lines
-- and seen by them alone. Listed in sql/v3/governance/personal_data_registry.json
-- under v3_private.journal_event.
--
-- Seen by:
--   EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('v3_private.journal_event') AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%''Statistics''%')
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE v3_private.journal_event DROP CONSTRAINT IF EXISTS journal_event_event_type_check;
ALTER TABLE v3_private.journal_event
    ADD CONSTRAINT journal_event_event_type_check CHECK (event_type IN (
        'ApproachBody', 'CarrierJump', 'CodexEntry', 'Commander', 'Died',
        'Disembark', 'Docked', 'Embark', 'Fileheader', 'FSDJump', 'FSDTarget',
        'FSSAllBodiesFound', 'FSSBodySignals', 'FSSDiscoveryScan', 'LeaveBody',
        'Liftoff', 'LoadGame', 'Location', 'MultiSellExplorationData',
        'NavRoute', 'NavRouteClear', 'Resurrect', 'SAAScanComplete',
        'SAASignalsFound', 'Scan', 'ScanOrganic', 'Screenshot',
        'SellExplorationData', 'SellOrganicData', 'Statistics', 'Touchdown'
    )) NOT VALID;

COMMIT;
