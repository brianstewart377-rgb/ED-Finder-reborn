# Real journal lines for the journal upload

`eddi-journal-samples.jsonl`: three lines the game wrote, copied unchanged from
the sample lines in EDDI's source and tests at commit
[`1b927c6d`](https://github.com/EDCD/EDDI/tree/1b927c6d9e15120749ce0347483c5e3c74f480a5)
(`Events/ExplorationDataSoldEvent.cs`, `Tests/JournalMonitorTests.cs` and
`Events/OrganicDataSoldEvent.cs`), with C#'s way of writing quotes undone. EDDI
is under the Apache License 2.0; see `THIRD_PARTY_NOTICES.md`.

The scans, samples and codex entries the tests use are in `../eddn_bodies`.

Still wanted as real lines, from a journal of 2025 or later:

- a `Scan` that has `WasFootfalled` in it, once `true` and once `false`. Until
  there is one, the tests put the field on the real `Scan` line and say so.

EDDI has two `CarrierJump` lines too. They are left out because they name one
player's carrier and where it was.
