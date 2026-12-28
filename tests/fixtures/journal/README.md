# Real journal lines for the journal upload

`eddi-journal-samples.jsonl`: three lines the game wrote, copied unchanged from
the sample lines in EDDI's source and tests at commit
[`1b927c6d`](https://github.com/EDCD/EDDI/tree/1b927c6d9e15120749ce0347483c5e3c74f480a5)
(`Events/ExplorationDataSoldEvent.cs`, `Tests/JournalMonitorTests.cs` and
`Events/OrganicDataSoldEvent.cs`), with C#'s way of writing quotes undone. EDDI
is under the Apache License 2.0; see `THIRD_PARTY_NOTICES.md`.

`eddi-sales-scans-and-deaths.jsonl`: eight more lines from the same source and
commit, copied unchanged in the same way: a sale of 60 samples and the step
back after a death (`Events/OrganicDataSoldEvent.cs`, `Events/RespawnedEvent.cs`
and `Tests/CrimeMonitorTests.cs`), a mapped planet
(`Events/BodyMappedEvent.cs`), and a sale of scans, two scans and a death
(`Tests/JournalMonitorTests.cs`). They do not follow on from each other, so
`tests/helpers/my_journal.py` changes the time and place of most of them, and
says so.

`both-ways.txt`: one journal file, with the game's line endings, that is read by
the page's upload (`packages/planner-core/src/journal/journalParser.test.ts`) and
by the EDMC plugin (`tests/test_plugin_journal.py`). Its middle is every line of
the two files above and of `../eddn_bodies`, unchanged. PUT TOGETHER for the test
are the first seven lines and the last: a made-up commander, the line of a start of the game
(`Statistics`, in the game's shape and cut short, with numbers that are nobody's), and a jump, a fleet
carrier's jump, a discovery scan and an "all bodies found" in LP 634-1, whose name,
number, position and count of bodies are real (from the live site's own answer).
`both-ways.json` is what the page sends of it, recorded from the page's own reader:
`RECORD_BOTH_WAYS=1` with that Vitest test writes it again.

The scans, samples and codex entries the tests use are in `../eddn_bodies`.

Still wanted as real lines, from a journal of 2025 or later:

- one member's own run of lines: three scans of a species (with `WasLogged`),
  the sale of it, and a death with the unsold samples that went with it. It
  would show whether `WasLogged` tells the bonus, and what a death takes.
- a `Scan` that has `WasFootfalled` in it, once `true` and once `false`. Until
  there is one, the tests put the field on the real `Scan` line and say so.

EDDI has two `CarrierJump` lines too. They are left out because they name one
player's carrier and where it was.
