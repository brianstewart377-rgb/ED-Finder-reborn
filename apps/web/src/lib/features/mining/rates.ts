// What the merits of a sale are worked out with: every figure of the page that is
// not a price or a demand, each with where it comes from and when. Nothing else on
// the site has one of these of its own. The EDMC plugin has the same.
//
// Frontier has never published how many merits a sale gives. It is a straight line:
// twice the credits, twice the merits.

/** How many credits give one merit, in a system that the power holds. Measured in a
 * member's own sales, 43 sales up to January 2027: two rates and nothing between them.
 * `usual` is that of five systems, Exploited ones and Strongholds, at a progress of 0.20 to
 * 0.40 and ranks of 8 to 69. `less` is that of one: a Stronghold at a progress of 3.3 to
 * 3.7, and a rank of 89 to 104.
 *
 * So either a system far past its level pays less, or a high rank does: no sale tells the
 * two apart. What was done for the system and against it in the week has nothing to do with it:
 * the usual rate came with nothing at all against it, and with as much against it as for it. */
export const CREDITS_A_MERIT = { usual: 2_560, less: 4_100 } as const;
/** From what progress a system may pay less, and from where on it did in the one that is
 * known, at a high rank. Between the two nobody has sold: OURS, a guess. The EDMC plugin has the
 * same. */
export const PAST_ITS_LEVEL = 1;
export const FAR_PAST = 3;
/** And from what rank on it may be the rank. OURS too: 69 was paid the usual, 89 less. */
export const HIGH_RANK = 85;

/** Of a sale that strengthens a system of the power's own, this is taken off.
 * Frontier, Update 3, 30 April 2025. */
export const STRENGTHENING = -0.35;
/** And at the most this is put on again. Frontier, Update 3.4, 3 July 2025: it writes that
 * it goes by what was done against the system in the last 24 hours, and the sales above do not
 * show that. */
export const PUT_ON_AT_MOST = 0.3;
/** In a free system neither is done (Update 3.4). NOT MEASURED: no sale has shown what one
 * pays. So this is a floor and no figure: what a sale there would give if at home the
 * most had been put on. Anything else that Frontier may do at home makes it more. */
export const freeAtLeast = (atHome: number): number =>
  Math.ceil((atHome * (1 + STRENGTHENING) * (1 + PUT_ON_AT_MOST)) / 100) * 100;
/** Players report so many times the merits of a sale at home: about 50,000 for one hold of
 * a Type-11 at 200,000 credits a ton and more, which is 1 for about 1,000 to 1,300
 * credits (Reddit, Frontier's forum and Steam, 2025 and 2026). Said, and not counted. */
export const PLAYERS_REPORT_TIMES = 2;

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
/** Merits of a sale at home for one point: players counted 2.6 in June 2025, and 4.2 in a
 * free system, where nothing was taken off. So what is taken off is the member's, and the
 * same credits move any system about as far. A GUESS as far as today goes: no sale has
 * shown it since. */
export const MERITS_A_POINT = 2.6;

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
