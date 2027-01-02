// What the merits of a sale are worked out with: every figure of the page that is
// not a price or a demand, each with where it comes from and when. Nothing else on
// the site has one of these of its own. The EDMC plugin has the same.
//
// Frontier has never published how many merits a sale gives. It is a straight line:
// twice the credits, twice the merits.

/** How many credits give one merit, in a system that the power holds. Measured in a
 * member's own sales, 38 sales, 2026: two rates and nothing between them. The first
 * was where much was done against the system that week, the other where little was.
 * 4,100 is 1.6 times 2,560, as 1.30 is of 0.80 (SLIDE below), but why is not known: one
 * system paid the best rate while nothing new was done against it for days.
 *
 * `attacked` and `quiet` are names in the code alone. What stands against a strong
 * system is likely for a large part the game's own charge at the turn of the week:
 * within a day of it something stood against 12 of 13 Fortified systems and none of 35
 * Exploited ones, and in Strongholds the figure stands still for days (411 sightings
 * in a member's journals, 2026). So nowhere is it said that anybody attacks. */
export const CREDITS_A_MERIT = { attacked: 2_560, quiet: 4_100 } as const;

/** Of a sale that strengthens a system of the power's own, this is taken off.
 * Frontier, Update 3, 30 April 2025. */
export const STRENGTHENING = -0.35;
/** And then it is less where nobody worked against that system in the last 24 hours,
 * and more the more was done against it, up to this. Frontier, Update 3.4,
 * 3 July 2025. */
export const SLIDE = { quiet: -0.2, attacked: 0.3 } as const;

/** In a free system nothing is taken off or put on (Update 3.4). WORKED OUT, and no
 * sale has shown it: both measured rates without what Frontier does to them, one
 * after the other. They come to 2,163 and 2,132. */
export const CREDITS_A_MERIT_FREE =
  Math.round(
    (CREDITS_A_MERIT.attacked * (1 + STRENGTHENING) * (1 + SLIDE.attacked) +
      CREDITS_A_MERIT.quiet * (1 + STRENGTHENING) * (1 + SLIDE.quiet)) /
      2 /
      50,
  ) * 50;

/** When a system is called well ahead or hard pressed, by what was done for it and
 * against it this week. OURS, a guess: Frontier goes by the last 24 hours, which nobody can see,
 * and does not say how much it takes. */
export const QUIET_BELOW = 0.1;
export const ATTACKED_FROM = 0.5;
/** And no fewer points than this: below it nothing was measured, and a large share of
 * next to nothing presses nobody. The EDMC plugin goes by the same three. */
export const ATTACKED_AT_LEAST = 10_000;

/** So many times what is sold has to be wanted for the price to hold. All players say
 * so, in several guides; how far it drops below that, nobody says. */
export const PRICE_HOLDS_AT = 4;

/** From how far a mine counts for a free system, by what the power has there.
 * Players' rule, on which all agree; Frontier has not written it down. A system that
 * is only Exploited does not count. */
export const REACH_LY = { Fortified: 20, Stronghold: 30 } as const;

/** The points between one level of a system and the next: a held one stands at the part
 * of it that `control_progress` says, with this week's work in it. Stronghold: MEASURED,
 * two systems seen twice in one day, whose progress moved by exactly the week's points
 * over 1,000,000 (Spansh, 1 and 2 January 2027); Exploited: one system, 350,000 to within
 * what the rounding allows. Fortified: two players' guides that agree on all three
 * (newp.io, 23 December 2026, and edpowerplay.com). Inara's guide of 2024 has 333,333. */
export const LEVEL_POINTS = {
  Exploited: 350_000,
  Fortified: 650_000,
  Stronghold: 1_000_000,
} as const;
/** The points that win a free system, on a Thursday, for the power that has the most.
 * Inara's guide (28 December 2024) and newp.io; and MEASURED: 56 shares of it, of real
 * systems, all come to a whole number of points this way (1 January 2027). */
export const POINTS_TO_WIN = 120_000;
/** Merits for one point, before Frontier's percentages: players counted 2.6 when
 * strengthening and 4.2 in a free system in June 2025, when that was 35% off and 5% on,
 * and Inara's guide says 4. So what is taken off is the member's, and the same credits
 * move any system as far. A GUESS as far as today goes: no sale has shown it since. */
export const MERITS_A_POINT = 4;

/** Tons an hour with lasers. A GUESS, with no source: until they type their own. */
export const LASER_TONS_AN_HOUR = 110;

/** Kinds of work that pay about half as many merits again for some powers. Lists that
 * players keep name mining for these three, for strengthening and for a free system
 * (read 1 January 2027). Said on the page and not counted. */
export const MAY_FAVOUR_MINING: readonly string[] = [
  'Edmund Mahon',
  'Felicia Winters',
  'Zemina Torval',
];

/** More credits for mined goods in the power's own systems, at the highest rank.
 * Inara's guide to Powerplay 2.0, 28 December 2024: no other power has it. Said on
 * the page and not counted. */
export const MORE_CREDITS: Readonly<Record<string, number>> = {
  'Nakato Kaine': 50,
  'Zemina Torval': 45,
};

/** The powers there are, as the game writes them (January 2027). */
export const POWERS = [
  'Aisling Duval',
  'Archon Delaine',
  'Arissa Lavigny-Duval',
  'Denton Patreus',
  'Edmund Mahon',
  'Felicia Winters',
  'Jerome Archer',
  'Li Yong-Rui',
  'Nakato Kaine',
  'Pranav Antal',
  'Yuri Grom',
  'Zemina Torval',
] as const;

/** What lasers bring out of a ring, by its type: goods that come with the rest, and
 * those that are worth it only at a hotspot of their own. Two players' guides that
 * agree (Steam, October 2025 and September 2023). Of the goods the site has prices
 * for; a rocky ring gives lasers none of them. */
export const LASER: Readonly<
  Record<string, Readonly<{ hotspot: string[]; common: string[] }>>
> = {
  Metallic: {
    hotspot: ['platinum', 'painite'],
    common: [
      'osmium',
      'palladium',
      'gold',
      'silver',
      'samarium',
      'praseodymium',
      'bertrandite',
    ],
  },
  'Metal Rich': {
    hotspot: [],
    common: [
      'osmium',
      'gold',
      'silver',
      'samarium',
      'praseodymium',
      'bertrandite',
    ],
  },
  Icy: {
    hotspot: ['lowtemperaturediamond', 'bromellite', 'tritium'],
    common: [],
  },
};
/** What is blown out of a rock's core, where there is a hotspot of it. */
export const CORE: readonly string[] = [
  'alexandrite',
  'benitoite',
  'bromellite',
  'grandidierite',
  'lowtemperaturediamond',
  'monazite',
  'musgravite',
  'opal',
  'painite',
  'platinum',
  'rhodplumsite',
  'serendibite',
];

/** What else is in the hold of somebody who mines at a hotspot with lasers, the best
 * paid of it first: the rest is what the hotspot is of. A GUESS, until a member's own
 * runs say. */
export const BESIDE_THE_MAIN = [0.125, 0.085, 0.045] as const;
/** Away from a hotspot: so many goods, and as much of each. A GUESS too. */
export const GOODS_WITHOUT_A_HOTSPOT = 4;
