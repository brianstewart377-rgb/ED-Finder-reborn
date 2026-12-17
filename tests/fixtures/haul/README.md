# Real journal lines for Haul's tests

`eddi-colonisation-samples.jsonl`: five journal lines the game wrote in April
2025 (three `ColonisationContribution`, two `ColonisationConstructionDepot`),
copied unchanged from the sample lines in EDDI's source,
[`Events/ColonisationContributionEvent.cs`](https://github.com/EDCD/EDDI/blob/a3572ab7a3a541c4b1834738d1d85c6f69dd4202/Events/ColonisationContributionEvent.cs)
and
[`Events/ColonisationConstructionDepotEvent.cs`](https://github.com/EDCD/EDDI/blob/a3572ab7a3a541c4b1834738d1d85c6f69dd4202/Events/ColonisationConstructionDepotEvent.cs)
at commit `a3572ab7`. EDDI is under the Apache License 2.0; see
`THIRD_PARTY_NOTICES.md`.

`eddi-loadout-samples.jsonl`: two `Loadout` lines the game wrote (August 2024
and June 2026), copied unchanged from EDDI's tests,
[`Tests/ShipMonitorTests.cs`](https://github.com/EDCD/EDDI/blob/a3572ab7a3a541c4b1834738d1d85c6f69dd4202/Tests/ShipMonitorTests.cs)
(lines 704 and 187, in that order) at the same commit, with the doubled quotes of C#'s
verbatim strings made single. Haul takes the hold size (`CargoCapacity`) from
them.

`eddi-fighter-loadout.jsonl`: a `Loadout` line the game wrote for a ship-launched
fighter (May 2018), with no `CargoCapacity`, copied unchanged onto one line from
EDDI's `Tests/Properties/fighterLoadout.json` at the same commit.

`bgs-tally-colonisation-ship-docked.jsonl`: the game's `Docked` line at a
system's colonisation ship, the first `Docked` at one in BGS-Tally's test
journal
[`tests/journal_config/colonisation_build_events.json`](https://github.com/aussig/BGS-Tally/blob/a1b9491689d0a511d4e7403b26702f7f20766933/tests/journal_config/colonisation_build_events.json)
(MIT), copied unchanged onto one line. The game names the ship with a key
first (`$EXT_PANEL_ColonisationShip; ...`) and reports a wrong `StationType`.
It has no `timestamp`; the tests give it one when they send it.

`tests/test_plugin_events.py` sends them as ED-Finder's EDMC plugin would.

`bgs-tally-system-claim.jsonl`: the game's `ColonisationSystemClaim` line from
the same BGS-Tally test journal (commit `a1b9491689d0a511d4e7403b26702f7f20766933`,
MIT), copied unchanged onto one line. It claims the system the colonisation
ship above is in. It has no `timestamp`; the tests give it one when they send
it. `tests/test_haul_claims.py` sends it.

`carrier-journal-samples.jsonl`: eight journal lines the game wrote on one
morning in November 2026 for a fleet carrier: five `CargoTransfer` lines
(copied unchanged; they name nothing but goods and tonnes) and three
`CarrierStats` lines (the carrier's number, call sign and name replaced with
made-up ones, and its money and crew sections removed, because they say
whose it is; the cargo and fuel figures and the `SpaceUsage` block are
unchanged). In time order the transfers put 1,232 t of steel and two lots of
1,232 t of titanium on the carrier, take 1,232 t of steel off it, then take
512 t of steel, 661 t of titanium, 44 t of polymers and 15 t of food
cartridges off it. The carrier's own total (`SpaceUsage.Cargo`) is 18,777 t,
far more than these lines account for: the journal never lists a carrier's
cargo good by good. `tests/test_haul_carrier.py` sends them.

`squadron-carrier-status.jsonl`: one `CarrierStats` line the game wrote in
November 2026 for a squadron's carrier (`CarrierType` is `SquadronCarrier`),
with the carrier's number, call sign and name replaced with made-up ones and
its money, crew and pack sections removed, as above. The made-up call sign has
the real one's shape (four characters, no dash), and the `SpaceUsage` block is
unchanged: no cargo, and far more room than a fleet carrier has.
`tests/test_haul_page.py` sends it.

`hold-journal-samples.jsonl`: three `Cargo` lines the game wrote for a ship
in November and December 2026, copied unchanged (they name nothing but goods
and tonnes): one that lists the goods in the hold, as the first of a session
does; one that gives only the count, as every later one does; and one for an
empty hold. `hold-cargo-file.json` is the game's `Cargo.json` file of the same
moment as the second line (on one line here; the game writes it over several):
the list that line leaves out. `tests/test_haul_hold.py` sends the lines and
`tests/test_edmc_plugin.py` has the plugin put the two together.
