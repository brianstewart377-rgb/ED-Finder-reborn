# Rulebook release `edfinder.2`: the evidence

The rulebook release `cre-knowledge-v0.5.0+edfinder.2` (9 December 2026) changes
rules where the evidence is newer than the Mega Guide (version 2.3.0). This note
holds that evidence, so that the rulebook's sources (EV-0008, PL-0001, FD-0004,
FD-0005) point to something a reader can open.

Nothing here says whose systems or commanders these are. Systems are named only
as data.

## How it was measured

- **Market figures**: Spansh's record of each finished port's market (its
  economy shares, in hundredths: 140 is 1.40), 1,446 figures from 270 ports in
  42 colonised systems, read between 4 August and 8 December 2026 for the
  figures that decide the rules below.
- **Layouts**: Raven Colonial's public record of each system (its bodies, and
  the builds on them). Each build was turned into a facility by the Plan page's
  own Import from Raven table.
- **The test**: Plan's engine worked out each system, and each port's economies
  were set beside the game's. The sweep ran on scratch scripts, not kept in the
  repository. Five of the systems, where every figure matches, are kept as
  `tests/fixtures/real_markets/` and `tests/test_cpe_real_markets.py`.
- **Other planners**: Raven Colonial's public rules (read to confirm what a
  rule means) and the readings the EDCPS planner published. Their code is under
  GPL-3.0, so nothing was copied from either; only figures and meanings were
  read.

## Results

Figures that match, out of 1,446:

| Rules | Match |
|---|---|
| The rulebook as it stood (`edfinder.1`) | 1,208 (84%) |
| Plus the terraformable boost, and the reserve level reaching specialised ports | 1,256 (87%) |
| Plus the body's boosts reaching specialised ports (this release) | 1,268 (88%) |

Leaving out one system whose builds Raven could not place on a body, 1,394
figures remain and about 90 in 100 match.

### The terraformable boost to Agriculture works (RB-0018)

The guide (October 2025) calls it bugged. Readings from August 2026 show it:
a Coriolis on a terraformable body with organic signals reads Agriculture 980
(700 without the boost) in one system, 180 (140) in another, and a planetary
civilian outpost reads 225 (145) in a third. All three are in the fixture.
EDCPS published a matched pair on 18 August 2026: the same layout on a
terraformable and on a non-terraformable body read Agriculture 0.9 against 0.5.

### Specialised ports take the boosts of their body and system (RB-0009, RB-0028)

A specialised port starts its own economy at its baseline and then gains or
loses 0.4 for each modifier that applies, as a colony-type port's own economy
does. Examples: a planetary Industrial outpost in a system with pristine
reserves reads 90 (0.5 and 0.4), and an Asteroid Base in such a system
reads 140 (1.0 and 0.4); both are in the fixture. Orbital Industrial outposts
read 140 in several other systems. Own-economy figures that match, by type: orbital Industrial
14 of 14, Asteroid Base 8 of 8, orbital Military 32 of 33, planetary Industrial
17 of 18, planetary Scientific 10 of 14, orbital Scientific 14 of 18. The misses
are in systems with readings from 2025 and January 2026, or in the system with
unplaced builds. The Criminal outpost's Contraband is not in the market data, so
its baseline stays unmeasured.

### Port costs from the sixth counted port (RB-0003)

Raven Colonial counts a T2 port's cost as the base 3 plus three-quarters of 3
for each counted port after the second, rounded down: 3, 3, 5, 7, 9, 12, 14, 16,
18, 21. The guide's formula gives 11, 13, 15, 17, 19 from the sixth. The first
five agree. No in-game reading of the sixth port exists yet, so this stays
marked as disputed in the rulebook.

### Converted ports send one weak link per economy (RB-0016)

Four other rules were tried against the same figures and each made things
worse: converted ports send none; only their strongest economy; one per body;
and facilities on bodies with no port send none. Each broke between 113 and 269
figures that now match. The rule in the rulebook stays.

### The moon tidal-lock decrease (RB-0018)

Left as the guide and Frontier state it. One EDCPS test (4 August 2026) on three
gas-giant moons showed no decrease. Our own readings are for planets only, so
this is recorded as a contrary reading and not acted on.

### The Dodecahedron's system score (RB-0026)

Raven Colonial's data scores it 15, as it does the Orbis and the Ocellus. The
guide's appendix does not list the Dodecahedron.

### The first port's weighting of system statistics (RB-0030)

Frontier's notes give the figures for the first starport and for later
facilities. Plan offers them as an experimental option beside its plain sums
(the owner's decision, 22 December 2026). The notes do not say which build is the
first starport; Plan takes the first build it counts, of any kind, as Raven
Colonial does. That is not confirmed. Find does not use the figures.

## What is still wrong, and why

The 178 figures that did not match, before this release's last change, by cause:

| Cause | Figures |
|---|---|
| One facility sending one link too many or too few, in four systems | 57 |
| Builds Raven could not place on a body (22 of 60 sites in one system) | 42 |
| Markets read in 2025, before later game changes | 18 |
| Two ports on one body whose order Raven and the game may not share | 12 |
| Unexplained, small | 27 |
| Unexplained, large | 22 |

A Spansh cross-check of bodies found no conflict: where Spansh names a
station's body (352 stations) it agrees with Raven every time. For 236 stations
Spansh gives no body. Moving each of the 80 wrong ports to every other body in
its system, only one port fitted the game's figures better elsewhere (a Coriolis
that Raven puts on a gas giant fits its icy moon); the other 79 fit no body. So a
wrong body is not the main cause. The unexplained figures are for the system
statistics work (roadmap P4).
