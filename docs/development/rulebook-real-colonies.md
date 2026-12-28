# Rulebook release `edfinder.3`: the rules against real colonies

The release `cre-knowledge-v0.5.0+edfinder.3` changes four rules and marks others
as measured. This page is their evidence (source EV-0009 in the rulebook). It
gives counts only: no system, station or commander.

## How it was measured

22 and 23 December 2026, from public data: Raven Colonial's records say what was
built and where, Spansh what each port's market showed.

- **Whole colonies**: 88 systems with a good record, 494 ports, 2,664 economy
  figures. Plan's engine worked each out and was set beside the game.
- **Single ports**: every big port in the files of 423 systems, for questions one
  body can answer.
- Records lean to careful builders, and markets to ports somebody visits.

| Figures that match (markets read since 1 July 2026) | |
|---|---|
| Release `edfinder.2` | 1,558 of 1,915 |
| This release | 1,589 of 1,915 |

Most of the rest are records: a market read before a later build, or a build
missing or mistyped. 30 figures are large and unexplained. These numbers cannot
be set beside release 2's 88 in 100: the systems are others, and records with
small gaps were let in.

## What changes

| Rule | Was | Now | Ports it rests on |
|---|---|---|---|
| No reserve level on record (RB-0018) | Nothing added | Counts as pristine: 0.4 more for Refinery, Industrial and Extraction | 117 of 117 whose body economy could be read. 3 more showed none of it |
| Water giant (RB-0010, RB-0027) | Not known | High Tech and Industrial, as a gas giant | 16 of 16 |
| Earth-like world (RB-0018) | One Agriculture boost | Two: it counts as terraformable as well | 15 of 15 that can tell. 6 more have farms, which would hide a miss |
| A port's own Agriculture (RB-0028) | Down to 0.6 on an icy or rocky ice body with life, locked to its star | Not below 1.0. Links there still take both decreases | 34 read: 23 at 1.0 to 1.3, none from 0.6 to 0.95, 10 with farms, 1 with no Agriculture. The links: 6 systems |
| Criminal outpost (RB-0009) | 1.0, not measured | 1.0, measured: the market data calls its economy "Service" | 7 of 8. The eighth was read in April 2025 |

No reserve level was on record for 235 of 422 systems, so the first is by far the
widest. Every one of the 187 with a level was pristine. Major cannot be told from
pristine, and no colony with low reserves was found.

Ports read in May and June 2026 do not show the Earth-like and the icy rule yet.
The game changed around the end of June; no patch note was found.

**Now marked as measured, with no figure changed:**

| Rule | Figures that match |
|---|---|
| A small ground port passes its own economies up to the port in orbit (RB-0029) | 52 of 62 |
| A Tier 3 ground port does (RB-0029) | 16 of 18 |
| A second port on a body keeps only its own economy (RB-0020) | 23 of 27 |
| A second port in orbit gives the first a strong link (RB-0020) | 30 of 39 |
| Second ports send weak links (RB-0016) | Without them 240 figures break and 19 are mended |

A second port on the ground stays "not measured": 6 figures, 1 right.

## Retired

RB-0022 and RB-0024 held the guide's figures for population: how fast it grows, and
six measured sizes. Real colonies gave better ones for every kind of port. Those
have one home, outside the rulebook, so that they can change without Find's facts
being written again: `docs/development/population.md`. The two numbers stay in the
rulebook with a pointer to it.

## A base in a star's belt counts at the star

No rule of the rulebook changed by this (27 December 2026): it is where a build
counts. Plan has a star's asteroid belt as a place of its own, with a slot of its
own, and until then its base was also worked out by itself. The game has the
base at the star: it takes the star's economies, it and the star's own ports have
one leader, and every build at the star is a strong link.

Seven systems that had not been looked at before, with a base in a belt and other
builds at that star: of the figures that differ between the two ways, 42 are right
with the base at the star, none with the base by itself, and 4 with neither. In
one of the systems that are exact throughout, the base reads Agriculture 80 for
two space farms at the star, where Plan said 10
(`tests/fixtures/belt_base`, from the page's own request to the engine's answer).

A base in a planet's ring was always at the planet, in the game and in Plan. A
belt whose star is not on record stays a place of its own.

## Seen once, and left alone

One port each is too little to change a rule on. Both were noted in RB-0018, and
release `edfinder.4` settled them
([`rulebook-landable-and-locks.md`](rulebook-landable-and-locks.md)).

- A locked planet that goes around a **pair** of stars takes the Agriculture
  decrease. The engine looks for one star and gives it none.
- A **moon** locked to a locked planet does not take the decrease. The rulebook,
  from the guide and Frontier, says it does. EDCPS found none on three moons.

## What it does not show

- Whether reserves behave so in systems nobody has colonised: there is no port to
  read there.
- Anything read in the game itself for this release.

The figures behind the four rules, with no names, are in
`tests/fixtures/real_colonies`, and `tests/test_cpe_real_colonies.py` holds the
engine to them.
