/**
 * What the words on the site mean: each once, here. `<Term of="t2" />` puts the
 * meaning on a word, and "What the words mean", at the foot of every page, has
 * all of them.
 *
 * Plain words, 40 at most, and nothing that another entry says. A figure in an
 * entry is the code's own: glossary.test.ts holds them together. An explanation
 * with something of the member's own in it (a hold, a date) is not here; it is
 * said where the figure is.
 */

/** The parts of the site a word is met on, by the names the list gives them. */
export const WORD_PAGES = {
  everywhere: 'On many pages',
  find: 'Find and System',
  plan: 'Build: Plan',
  haul: 'Build: Haul',
  exobiology: 'Exobiology',
  mining: 'Mining',
  factions: 'Factions',
} as const;
export type WordPage = keyof typeof WORD_PAGES;

export interface GlossaryEntry {
  /** As it stands on the page. */
  readonly word: string;
  readonly says: string;
  /** Where it is met: the first is where the list has it. */
  readonly on: readonly [WordPage, ...WordPage[]];
}

const entry = (
  word: string,
  says: string,
  ...on: [WordPage, ...WordPage[]]
): GlossaryEntry => ({ word, says, on });

export const GLOSSARY = {
  // -- Plan ------------------------------------------------------------------
  t2: entry(
    'T2',
    'You spend these points on Tier 2 builds: 3 or more for a port, 1 for anything else. Each finished Tier 1 build gives you 1. Below zero, you are short.',
    'plan',
  ),
  t3: entry(
    'T3',
    'You spend these points on Tier 3 ports, 6 or more each. Each finished Tier 2 build gives you 1, a large settlement 2. Below zero, you are short.',
    'plan',
  ),
  tier: entry(
    'Tier',
    'How big a build is. Tier 1 costs no points, Tier 2 costs T2 points, Tier 3 costs T3 points. The first port costs none.',
    'plan',
  ),
  'next-port': entry(
    'Next port',
    'What your next port of this tier costs: today in “Built so far”, after the plan in “Whole plan built”. The first two after the Primary Port have the lowest price. Each later one costs more.',
    'plan',
  ),
  'port-price': entry(
    'Port number for pricing',
    'Tier 2 and Tier 3 ports are counted together, in the order you start them. Numbers 1 and 2 have the lowest price, each later one costs more. The Primary Port is not counted.',
    'plan',
  ),
  'primary-port': entry(
    'Primary Port, first port',
    'The first port of a system. The game says where it goes. It costs no points. Once it is finished it can never be removed.',
    'plan',
    'haul',
  ),
  'strong-link': entry(
    'Strong link',
    'A build helps the port at the same body. Tier 1 adds 40%, Tier 2 adds 80%, to its own kind of economy. What the body is like can make that more or less. A belt counts as its star.',
    'plan',
  ),
  'weak-link': entry(
    'Weak link',
    'A build with an economy also helps every port at the other bodies, by 5% each. Nothing changes that.',
    'plan',
  ),
  'market-links': entry(
    'Market links',
    'How many strong and weak links a port gets, for each economy.',
    'plan',
  ),
  'economy-percent': entry(
    '140%, 175% in all',
    'How strong an economy is in a port. Mostly it starts at 100%, and builds add to it. It is not a share, so the economies of one port can add up to more than 100%.',
    'plan',
  ),
  contraband: entry(
    'Contraband',
    'The economy of a criminal outpost. The game’s own station screen calls it Service.',
    'plan',
    'find',
  ),
  'two-strongest': entry(
    'Its two strongest economies decide this',
    'A port sells what its two strongest economies make, however weak they are. What a third one makes is not sure.',
    'plan',
  ),
  'built-so-far': entry('Built so far', 'Only what is finished.', 'plan'),
  'whole-plan': entry(
    'Whole plan built',
    'What is finished, being built and planned, as if all of it stood.',
    'plan',
  ),
  blocked: entry(
    'Blocked',
    'It cannot be built when its turn comes. Points are short, a slot is missing, or a build it needs is not there yet. “Needs attention” says which.',
    'plan',
  ),
  'needs-info': entry(
    'Needs info',
    'Plan does not know enough about the body to check this build. Mostly it is the number of slots, which you can type.',
    'plan',
  ),
  layout: entry(
    'Layout',
    'The game’s name for the shape of a build, such as Vulcan or No truss. It changes nothing that Plan counts.',
    'plan',
  ),
  'leave-empty': entry(
    'Leave its free slots empty',
    '“Work it out for me” will not build here. You still can.',
    'plan',
  ),
  security: entry(
    'Security',
    'Higher is safer: fewer pirates and more police. The game does not say which figure makes a system low, medium or high.',
    'plan',
  ),
  'tech-level': entry(
    'Tech level',
    'Higher is better for the shipyard and outfitting. Players’ guides say a shipyard needs about 35.',
    'plan',
  ),
  wealth: entry(
    'Wealth',
    'Higher is richer. Nobody has shown for certain what it changes in the game.',
    'plan',
  ),
  'standard-of-living': entry(
    'Standard of living',
    'Higher is better for the people there. Nobody has shown for certain what it changes in the game.',
    'plan',
  ),
  'development-level': entry(
    'Development level',
    'Players think it helps trade grow. Nobody has shown it for certain.',
    'plan',
  ),
  experimental: entry(
    'Experimental',
    'The first build counts for more here and later ones for less, by Frontier’s figures. That the first in your order is the one meant is our guess.',
    'plan',
  ),
  'people-when-full': entry(
    'People when full',
    'People move in slowly until each port is full. How many depends on the kind of port and its body. At 44 of 56 real colonies this was within 10%.',
    'plan',
  ),
  snapshot: entry(
    'Take a snapshot',
    'Keeps these figures as they are now. Beside each one you then see what your next changes do to it.',
    'plan',
  ),

  // -- Find and System ---------------------------------------------------------
  'up-to': entry(
    'Up to',
    'How strong an economy gets with every ground slot of that body. A pair shares them. Where you counted them, your count is used. In per cent, as in the game, which stops at 999%. Builds in orbit add more.',
    'find',
  ),
  pure: entry(
    'Clean market',
    'A port here gets this economy and no other.',
    'find',
  ),
  'take-care': entry(
    'Take care',
    'There is something to know first: a fault in the game, or a place in this list that is out of date. “Why here?” says which.',
    'find',
  ),
  'near-people': entry(
    'People live within',
    'How far a system may be from the nearest one where people live. The nearer it is, the fewer claims you need to get there.',
    'find',
  ),
  'claims-in-a-row': entry(
    'Colonies on the way first',
    'It is too far for one claim, which reaches 15 ly. You would first claim that many systems on the way, one after the other, and finish the first port in each.',
    'find',
  ),
  'show-first': entry(
    'Highest number, Cleanest market',
    'Highest number: where the economy can get strongest, whatever else the port sells. Cleanest market: where the fewest other economies come with it.',
    'find',
  ),
  'orbital-slots': entry(
    'Orbital slots',
    'Places to build in space round a body. The game’s Architect Mode shows how many. For one body ED-Finder never guesses them.',
    'find',
    'plan',
  ),
  'ground-slots': entry(
    'Ground slots, surface slots',
    'Places to build on the ground. Until you have counted them they are our guess: the game’s Architect Mode has the true number, and you can type it in Plan.',
    'find',
    'plan',
  ),
  landable: entry(
    'Landable',
    'Whether you can land there. “By today’s rules”: its last scan is from before anybody could land on a planet with thin air, so the scan says no. Nearly all of those can be landed on now.',
    'find',
    'plan',
  ),
  reserves: entry(
    'Reserves',
    'How rich the system’s rings are. Pristine and Major make Extraction, Industrial and Refinery stronger. Low and Depleted make them weaker.',
    'find',
    'plan',
  ),
  'tidally-locked': entry(
    'Tidally locked',
    'The same side always faces what it goes round. For a planet that is its star, or a pair of stars, and it makes Agriculture weaker there. A moon loses nothing.',
    'find',
    'plan',
  ),

  // -- Exobiology --------------------------------------------------------------
  'first-time-bonus': entry(
    'First-time bonus',
    'You are paid five times as much, such as 95 M in place of 19 M. It goes to the first commander who sells that species from that planet. Where people live there is none.',
    'exobiology',
  ),
  'not-walked-on': entry(
    'Not walked on',
    'Nobody has walked there yet, so the first-time bonus is still to be had. “6 in 10”: of ten planets like this one, six have not been walked on. “Seen 2 days ago”: a player saw it so then.',
    'exobiology',
  ),
  'walked-on': entry(
    'Walked on',
    'Somebody has walked there. The bonus may still be there, about 1 time in 4: it goes to the first who sells.',
    'exobiology',
  ),
  chance: entry(
    'Chance',
    'How often planets like this one have that species, counted on planets that players mapped.',
    'exobiology',
  ),
  'can-grow': entry(
    'Can grow',
    'Players have found it on planets of this kind. How often is not known.',
    'exobiology',
  ),
  'on-average': entry(
    'On average',
    'What a stop like this pays on average. Some planets turn out to have the life and the bonus, some do not.',
    'exobiology',
  ),
  'if-there': entry(
    'If all of it is there',
    'What it pays if you find all the life we expect, and nobody has sold it from there before you.',
    'exobiology',
  ),
  'an-hour': entry(
    'An hour',
    'The average pay for each hour. A landing counts as 27 minutes, from arriving to jumping out. The flight and a map for nothing are counted, pauses and the way to sell are not. Use it to compare.',
    'exobiology',
  ),
  'life-signals': entry(
    'Life signals',
    'How many kinds of life the planet has. The game calls them biological signals, and shows them once you have scanned the system.',
    'exobiology',
  ),
  'star-class': entry(
    'K star, class K',
    'The kind of star. O is the hottest, then B, A, F, G, K and M. Some life hardly ever grows under the wrong one.',
    'exobiology',
    'find',
  ),
  skip: entry(
    'Skip',
    'Takes it off the list for all your commanders, until you put it back.',
    'exobiology',
  ),
  'not-reported': entry(
    'Not reported',
    'No player has sent anything from there. Somebody may still have been there.',
    'exobiology',
  ),
  samples: entry(
    'Samples',
    'Finished samples you have not sold. The bonus is in the sum only where the game gave no sign that somebody was there before you.',
    'exobiology',
  ),
  scans: entry(
    'Scans, a rough guess',
    'Stars and planets you scanned or mapped and have not sold. Players worked out how the game pays for them, so the sum is a guess.',
    'exobiology',
  ),
  'on-board': entry(
    'On board',
    'Not sold yet, as far as ED-Finder was sent your sales and the game’s own count of them. Lose your ship and you lose all of it.',
    'exobiology',
  ),

  // -- Haul ----------------------------------------------------------------------
  'still-to-deliver': entry(
    'Still to deliver',
    'What the site still needs. What is on your carrier is part of it.',
    'haul',
  ),
  'still-to-buy': entry(
    'Still to buy',
    'What the site still needs, less what is on your carriers.',
    'haul',
  ),
  'enough-of': entry(
    'Enough of 9 of 13',
    'You still need 13 goods. This station has enough of 9 of them.',
    'haul',
  ),
  estimate: entry(
    'Planned, an estimate',
    'A real site asks a little more or less. Once you have docked there, the game’s own list takes its place.',
    'haul',
    'plan',
  ),

  // -- Mining --------------------------------------------------------------------
  stronghold: entry(
    'Stronghold',
    'The firmest hold a power has on a system. What you mine there also counts in a free system within 30 ly, players say.',
    'mining',
  ),
  fortified: entry(
    'Fortified',
    'A power holds the system, firmer than Exploited and less than a Stronghold. What you mine there also counts in a free system within 20 ly, players say.',
    'mining',
  ),
  exploited: entry(
    'Exploited',
    'A power’s weakest hold on a system. What you mine there gives merits in that system only, players say, and not in a free one.',
    'mining',
  ),
  hotspot: entry(
    'Hotspot',
    'A part of a ring with more of one mineral than the rest. The game shows it once you have mapped the ring with probes.',
    'mining',
  ),
  'ring-reserve': entry(
    'Pristine, major, low',
    'How much is left in the rocks of a ring: pristine is the most, then major, common, low and depleted. With less in the rocks, the hold likely takes longer to fill.',
    'mining',
  ),
  'hard-pressed': entry(
    'Hard pressed, well ahead',
    'How much was done against the system this week, set against what was done for it. From half and 10,000 points: hard pressed. Below a tenth: well ahead. The lines are our guess. It need not be a rival’s work.',
    'mining',
  ),

  // -- Factions ------------------------------------------------------------------
  influence: entry(
    'Influence',
    'How big a faction’s share of the system is. All of them together are 100%.',
    'factions',
  ),
  lead: entry(
    'Lead, in points',
    'How far the faction in control is ahead of the next one. When two factions have the same share, a war or an election can start.',
    'factions',
  ),
  'needs-a-look': entry(
    'Needs a look',
    'Another faction took over, there is a war or an election, or the lead is small and getting smaller.',
    'factions',
  ),

  // -- On many pages -------------------------------------------------------------
  million: entry(
    'M',
    'Million credits. 120 M is 120,000,000 credits.',
    'everywhere',
    'exobiology',
  ),
  ls: entry(
    'ls',
    'Light seconds from the star where you arrive. Over 10,000 is a long flight, about 5 minutes more than a near one.',
    'everywhere',
    'exobiology',
    'haul',
    'find',
  ),
  g: entry(
    'g',
    'How heavy you are there. 1 g is Earth. From 1 g ED-Finder calls a planet heavy: land slowly.',
    'everywhere',
    'exobiology',
  ),
  pads: entry(
    'S, M, L',
    'The largest landing pad there. S takes small ships only, M small and medium ones, L all ships. An outpost in orbit has no L.',
    'everywhere',
    'haul',
    'plan',
  ),
  journals: entry(
    'Journals',
    'Files the game writes on your PC while you play: every jump, scan and sale.',
    'everywhere',
  ),
  edmc: entry(
    'EDMC',
    'E:D Market Connector, a free program on your gaming PC. ED-Finder’s plugin runs inside it. All that it sends is listed under “What is sent” on your Account page.',
    'everywhere',
  ),
} as const satisfies Record<string, GlossaryEntry>;

export type WordId = keyof typeof GLOSSARY;

/** The part of the site an address belongs to; null where it has no words of
 * its own. */
export function wordPageOf(pathname: string): WordPage | null {
  const under = (path: string) => `${pathname}/`.startsWith(`${path}/`);
  if (under('/build/haul')) return 'haul';
  if (under('/build')) return 'plan';
  if (under('/exobiology')) return 'exobiology';
  if (under('/mining')) return 'mining';
  if (under('/system/factions')) return 'factions';
  if (under('/find') || under('/system')) return 'find';
  return null;
}

export interface WordGroup {
  readonly id: WordPage | 'here';
  readonly name: string;
  readonly entries: readonly GlossaryEntry[];
}

/** Every word once: those of this page first, then the others by their page,
 * each group in the order of the alphabet. */
export function wordGroups(here: WordPage | null): WordGroup[] {
  const all: readonly GlossaryEntry[] = Object.values(GLOSSARY);
  const sorted = (entries: readonly GlossaryEntry[]) =>
    entries.toSorted((a, b) => a.word.localeCompare(b.word, 'en'));
  const isHere = (one: GlossaryEntry) => here !== null && one.on.includes(here);
  const groups: WordGroup[] = [
    { id: 'here', name: 'On this page', entries: sorted(all.filter(isHere)) },
    ...(Object.keys(WORD_PAGES) as WordPage[]).map((id) => ({
      id,
      name: WORD_PAGES[id],
      entries: sorted(all.filter((one) => one.on[0] === id && !isHere(one))),
    })),
  ];
  return groups.filter(({ entries }) => entries.length > 0);
}
