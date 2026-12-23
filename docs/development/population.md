# People in a colony: the evidence

Plan says about how many people a system has once its ports are full. The sums are
in `apps/web/src/lib/features/plan/population.ts`, worked out in the browser. The
figures have one home, `population-figures.ts` beside it. This
page says where the figures come from. Counts only: no system, station or
commander.

They are not part of the rulebook, on purpose: a new rulebook release makes the
nightly work write Find's facts again. The rulebook's own population rules
(RB-0022 and RB-0024, from the guide) are not used any more: these figures take
their place, on Plan and on Find's cards.

## How it was measured

Spansh's public search and system files, 22 and 23 December 2026: 21,070 colonised
systems with their people, their ports and their bodies, most of them whole
shells of space, so that nothing was picked. For 56 of them every build was known,
from Raven Colonial's public records.

The age of a port comes from the number the game gives it: the newest number seen
on each of 48 dates makes a clock, good to about a week. A port on the ground
keeps the number its site had, so its age counts from when the site was placed.

## What it showed

**A system's people are the sum of its ports.** Each port heads for a size of its
own and stays there.

| Port | People when full |
|---|---|
| Industrial, Military, Scientific or Criminal outpost | 200,000 |
| Civilian or Commercial outpost | 400,000 |
| Coriolis, asteroid base | 2 million |
| Ground outpost, any kind | 48 million |
| Orbis, Ocellus | 60 million |
| Dodecahedron | 140 million |
| Tier 3 ground port | 340 million |

| At | Times |
|---|---|
| Icy, high metal content, metal-rich; white dwarf, neutron star, black hole | 1 |
| Rocky; stars A, B, F, G, K, T Tauri and Y | 1.1 |
| Stars M, L and T | 0.8 |
| Rocky ice | 1.25 |
| Ammonia world | 1.5 |
| Gas giant, water giant | 2 |
| Water world | 30 |
| Earth-like world | 50 |

**How sure.** Of 56 systems with every build known, 1 to 30 ports each, 36 came
within 5% and 44 within 10%. Systems with one port, by body: 2,944 of 3,173 within
5% at the seven commonest kinds.

**Few read:** the Tier 3 ground port (about 10 systems), ammonia worlds (5 ports),
black holes and neutron stars (6). The page says so when a plan has one. Stars of
other classes (O, Wolf-Rayet, carbon) were not read at all and count as bright
stars.

**Growing.** Every port follows one curve: about 20% on day 15, then
`1 / (1 + 4 x 0.25^((day - 15) / (half day - 15)))`. Half full on day 113 (Dodec,
356 ports), 116 (Orbis, 113), 119 (Coriolis, 595), 127 (asteroid base, 33), 132
(ground outpost, 100) and 142 (outpost, 990). Sooner by two to three weeks at a
water world or an Earth-like world.

**Settlements** add about 5,000 people each: 343 systems with some beside 3,234
without, with the same one port. Hubs and installations add nothing that can be
seen. Plan counts neither.

## What it does not show

- Why 12 of the 56 are more than 10% out.
- Whether anything a player does, such as standard of living, changes a port's
  size. In 53 systems it did not go with it.
- What happens when a port is taken down.
