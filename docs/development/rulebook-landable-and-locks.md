# Rulebook release `edfinder.4`: old scans under thin air, and two tidal locks

The release `cre-knowledge-v0.5.0+edfinder.4` changes two rules about farms. It goes
out together with a third change that is no rule of the rulebook's: which planets
count as landable. All three change what Find has stored, so they are made at once
and the Pi writes Find's facts again once. This page is their evidence (source
EV-0010 in the rulebook). It gives counts only: no system, station or commander.

Measured on 27 December 2026, from Spansh's public records.

## 1. A planet whose last scan is too old to say that it can be landed on

**The fault.** Nobody could land on a planet with air until Odyssey (May 2021), and the
old version of the game went on saying so until Update 14 parted the two on 29
November 2022. A planet last scanned before that day is still on record as one that
cannot be landed on. The site took that as true: too few ground slots, a place too
low in Find's orders, a "Landable" filter that missed the system, and no ground
site to choose in Plan. Always too few, never too many.

**The rule** (`shared_contracts/landable.py`, the one place every reader uses). A planet
counts as landable where all of this is so:

- its record says that it cannot be landed on, and is from before 29 November 2022;
- it is an icy body, a rocky body, a rocky ice world, a high metal content world or
  a metal-rich body;
- the name of its air begins with "Thin ".

| How sure | |
|---|---|
| Such planets that have been scanned again since | 25 of 25 can be landed on |
| Planets of these kinds under thin air, scanned since that day, within 500 ly of Sol | about 470,000 can, 2,288 cannot: 0.48% |
| The same, weighed by what the planets with old scans are (2,091 looked at) | about 11 would be wrong: 1 in 185 |

**Left out on purpose.** A limit on pressure: "Thin" is the game's word for up to a tenth
of an atmosphere (the most seen on 8,006 planets was 0.0987). A limit on gravity: the slot
rule has its own. "Hot thin" air: of the planets scanned since, 358 can be landed on and
745 cannot. Planets without air: the old "no" was right about them as often as a new one.

**What is still wrong.** Most of the 1 in 185 have water vapour in their air. Knowing that
needs a second table read for every system, which it is not worth.

**What it changes**, by the real code before and after, on systems nobody had looked at
before. Each was worked out by the importer's own reading of Spansh's record.

| | Systems | Some stored number changes | Landable bodies | Ground slots | Another best body for some economy |
|---|---|---|---|---|---|
| Drawn by a planet with such a scan | 125 | 125 | 6.6 to 10.4 | 12.2 to 30.4 | 119 |
| Drawn by place alone, round three points | 140 | 1 | 18 to 19 in that one | 31 to 36 in that one | 1 |

In none did a number go down. The systems with such planets were drawn by the planet, so
those with many come up more often: over all of them the gain is smaller. By the
second line, and by how many such planets Spansh has, it is about 1 system in 100.

The page says so where it gives the fact: "Yes, by today's rules. Last scanned in 2021."

## 2. A locked planet that goes round several stars takes the farm loss

The engine looked for the one star a planet goes round. A planet round a pair of stars goes
round the empty point between them, so it had none, and a farm there was given 0.4 too
much. Now its parent is the first star that circles the same point
(`economy_topology` in `plan_economy_facts.py`, which Plan and Find share). The rule
itself (RB-0018) always meant it.

## 3. A moon takes no loss for being locked to a locked planet

Frontier's list and the guide both name one. The game does not take it. Its two
conditions are out of RB-0018.

## What both rest on

**Farms.** Spansh has the game's own figure of a farm by itself, with no links in it: 100 is
1.00, and every boost or loss of its body is 40. 5,996 farms were read, with the bodies they
stand on. A farm that starts below 1.00 is often lifted to 1.00 months later, so only
young ones can tell: 715 were read since May 2025 and within about ten days of being
built, by the game's own numbering of stations, which rises with time.

| The farm's body | Farms | As the rules now give |
|---|---|---|
| A planet of one star, locked to it | 126 | 121, with the loss |
| A planet of one star that turns | 235 | 223, without |
| **A locked planet round several stars** | 5 | **5, with the loss** |
| A planet there that turns | 13 | 13, without |
| **A moon locked to a planet that is locked to its star** | 11 | **11, without the loss** |
| Any other moon | 325 | 315, without |
| All | 715 | 688. Before this release: 672 |

An earlier look, by whole systems, found nine more farms of the first kind in bold and one of
the second, all of them the same.

**Ports.** Two ports at a locked planet round a pair of stars and three at a moon of a
locked planet fit only this way. Over 211 recorded colonies, with the markets read since 1
July 2026, 2,883 of 4,120 figures match, and 2,880 did before: three are mended, and none
is broken.

**Rocky ice bodies.** The loss for farms there was added by the owner's decision, from the
guide's case study. It is measured now: 13 of 14 young farms show it.

**High Tech at a water world.** The boost is in the guide only. Without it figures of
recorded colonies break and none is mended, so it stays.

**How much of Find it touches.** Only Agriculture, alone and in pairs. Of 250 systems
with a whole record some stored number changes in 19. Of the 140 drawn by place it is 1: most systems
have no such planet, or nobody has scanned it.

## Looked at, and left alone

**Low and depleted reserves.** Five colonies with them are known. Their older ports read
1.00 for an economy that the reserves should lower, and their newer ones read 0.60, as Plan
says. The game seems to take the loss at first and lift it later, as it does for farms. No
rule changes.

## What it does not show

- How many of the Pi's systems have such planets. The share above is from small samples.
- Anything read in the game itself for this release.

The farms, with no names, are in `tests/fixtures/real_colonies/farms.json`, and
`tests/test_cpe_real_colonies.py` holds the engine to them. One whole system with old scans
is in `tests/fixtures/old_landable`, and `tests/test_landable.py` holds every reader to the
same answer.
