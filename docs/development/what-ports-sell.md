# What a port sells: the evidence

Plan says which of the 55 goods that construction sites ask for a port sells.
The rule is in `apps/api/src/edfinder_api/cpe/goods.py` and its table in
`apps/api/src/edfinder_api/cpe/data/goods.json`. This note says where both come from. The
table is remade with `scripts/dev/measure_what_ports_sell.py`.

It is not part of the rulebook: the rulebook's release tag is part of the
version of Find's facts, so a new one starts a fill of every row on the Pi. A
test holds that the goods cannot do that.

## How it was measured

Spansh's public station search, 22 December 2026: about 35 searches, by kind of port,
distance, people in the system and main economy, 20 seconds apart. 6,810
finished colony ports, 6,027 in orbit and 783 on the ground, each counted once.
No name of a station, system, faction or commander was kept.

- **Only markets read from 10 December 2026.** Farm ports on the ground did not
  sell beer or wine in the markets read up to 8 December, and all of them did
  from the 10th: the game changed. No other good of a top economy moved.
- **Some stations Spansh calls planetary are in orbit.** They have no
  coordinates on the ground and an orbital station's landing pads. With them
  taken out, 550 of 551 ground ports with Refinery on top sell CMM Composite
  (with them in, 88 in 100 seemed to).

## The rule

1. **A good made by one of the port's two strongest economies is on sale**,
   however weak the economy is: 99,816 of 99,934 times (99.88%).
2. **Made by a weaker one, it is on sale if no economy there uses it up**, even
   by one weak link of 5 points. The more its users outweigh its maker, the less
   often it is on sale; the table has that for each good.
3. **Made by none of them, it is not on sale.**

How the goods of each economy stood, by the economy's place (share of its main
goods on sale; ports in brackets):

| Economy | Top two | Level for second | Third | Lower | Not there |
|---|---|---|---|---|---|
| Refinery, orbit | 99.9% (1,444) | 56% (107) | 46% (364) | 25% (929) | 0% (3,183) |
| Refinery, ground | 100% (551) | 81% (14) | 39% (50) | 11% (96) | 0% (72) |
| Industrial, orbit | 100% (2,024) | 81% (120) | 64% (467) | 52% (922) | 0% (2,494) |
| Industrial, ground | 100% (280) | 69% (15) | 59% (125) | 31% (206) | 3% (157) |
| High Tech, orbit | 99.8% (1,414) | 83% (243) | 40% (1,043) | 20% (1,349) | 0% (1,978) |
| High Tech, ground | 100% (143) | 98% (13) | 41% (141) | 27% (366) | 1% (120) |
| Agriculture, orbit | 99.7% (1,466) | 99% (282) | 16% (791) | 8% (1,174) | 1% (2,314) |
| Agriculture, ground | 50% (258) | 4% (20) | 4% (108) | 6% (245) | 4% (152) |
| Military, orbit | 100% (1,036) | 72% (116) | 64% (627) | 65% (1,955) | 25% (2,293) |

Military's one sure good, Non-Lethal Weapons, is made by High Tech too, which
is why it is on sale without Military.

The first rule, tried on what might break it:

| | Ports | Goods of the two strongest on sale |
|---|---|---|
| Outpost | 1,226 | 99.86% |
| Asteroid base | 584 | 99.71% |
| Coriolis | 2,125 | 99.87% |
| Orbis | 576 | 99.99% |
| Ocellus | 351 | 99.89% |
| Dodec | 725 | 99.90% |
| Planetary outpost | 951 | 99.86% |
| Planetary port, Tier 3 | 272 | 99.98% |
| Under 100,000 people in the system | 208 | 99.3% |
| Over a billion | 838 | 99.9% |
| Second economy 5 points or less ahead of the third | 454 | 99.90% |
| Second economy more than 50 points ahead | 2,108 | 99.91% |

Plan's layout solver asks for no more than this since 23 December 2026: an
economy asked for has to lead by 5 points, one weak link's worth (it was 50, and
25 for a second economy), and where it can only be second, second will do. The
two strongest economies of every other port are kept, as those decide what it
sells.

## Tried on ports it was not made from

The table made from 3,114 ports, tried on the 3,696 of the later searches:

| Plan says | Times | On sale |
|---|---|---|
| Sells | 67,349 | 99.85% |
| Perhaps | 29,784 | 31% |
| Too close to call (level for second place) | 4,533 | 74% |
| Will not | 101,614 | 0.25% |

"Perhaps" comes with a figure. Where it said 20 to 29 in 100, 24% were on sale;
50 to 59, 57%; 70 to 79, 68%.

## What else it showed

- **Farm ports on the ground** sell beer, wine and liquor, and never meat or
  fish. 146 of 258 sell grain, tea, coffee and fruit; the others tend to sell
  medicines instead. Nothing in the figures tells which.
- **Battle Weapons** are on sale only under Anarchy, Communism, Confederacy and
  Dictatorship, and **Combat Stabilisers** only under Anarchy and Dictatorship.
- **The criminal outpost's economy** is "Service" on Spansh, usually 100, and it
  sells beer, wine and liquor.
- **Outposts with no market**: of 150 orbital outposts read, 12 had none, and
  every one was scientific, military or criminal. None of 150 Coriolis was
  without. That bears out the catalogue; what opens the market is the
  catalogue's word, not measured here.
- **A system's first port always has its market** (27 December 2026). The three
  kinds of outpost again, first or only port of their colony by the game's own
  market numbers, which rise with time, against those built later:

  | Outpost | First port: market | none | Later port: market | none |
  |---|---|---|---|---|
  | Criminal | 3,111 | 22 | 691 | 274 |
  | Scientific | 961 | 26 | 246 | 333 |
  | Military | 216 | 5 | 83 | 153 |

  40 of the 53 first ports without one stood in a system whose state shuts
  every port's market, and most others in a system where another port is
  missing from the record. So Plan never says it of a first port.
- **A later one may have a market without any of the builds that open it**: 24
  of 36 did, in systems whose builds are all on record, and all 45 that had such
  a build did. So Plan says "Perhaps no market yet", and that those builds open
  it for certain.
- **New ports** have their goods at once, and little of them. Eleven big ports
  with Refinery on top that Spansh first saw within the week had 55,790 to
  439,836 t of aluminium (the middle half), against 712,844 to 1,890,928 t at an
  Orbis.

## What it does not show

- How much is on sale, or how fast it comes back.
- That Plan's economies are right: they match real ports 88 times in 100
  (`p2-rulebook-evidence.md`), and a wrong economy gives wrong goods.
- Ports nobody has visited since 10 December. A port that is visited may be one
  that has something to sell.
