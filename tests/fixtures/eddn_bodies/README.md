# Real journal lines for the planet part of the EDDN listener

`eddi-journal-samples.jsonl`: sixteen lines the game wrote between 2019 and
2026, copied unchanged from the sample lines in EDDI's source and tests at
commit
[`1b927c6d`](https://github.com/EDCD/EDDI/tree/1b927c6d9e15120749ce0347483c5e3c74f480a5)
(`Events/CodexEntryEvent.cs`, `Events/ScanOrganicEvent.cs`,
`Events/SurfaceSignalsEvent.cs`, `Events/RingHotspotsEvent.cs` and
`Tests/JournalMonitorTests.cs`), with the doubled quotes of C#'s verbatim
strings made single. EDDI is under the Apache License 2.0; see
`THIRD_PARTY_NOTICES.md`. In the one `Scan` line EDDI's authors had already
replaced the system's name and number.

These are journal lines, not recorded messages from the live feed: this repo
has none of those about planets. The tests turn a line into a message by the
feed's own published rules (`https://eddn.edcd.io/schemas/`: the `_Localised`
names and the personal fields go, `Body` becomes `BodyID`) and put a made-up
header on it.

Not in any source we may copy from, so still wanted as real recordings:

- a `Scan` that has `WasFootfalled` in it (true, and false);
- a `Scan` of a planet that can be landed on and has an atmosphere;
- an `FSSBodySignals` with a biological count.

The tests of those take the real line of the same kind and change the fields
in question, and say so where they do it.
