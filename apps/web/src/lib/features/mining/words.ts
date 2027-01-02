// What the Mining page says of a trip, in words.
import type {
  MiningPlaces,
  MiningRing,
  MiningWay,
  RouteStop,
} from '$lib/api/client';
import { ApiError } from '@ed-finder/api-client/core';
import { inItsWords } from '$lib/api/in-its-words';
import { ago } from '$lib/words/ago';
import { counted, figure, LANGUAGE, millions } from '$lib/words/figures';
import {
  FREE_FIRST_FROM,
  freeGoesFirst,
  type Listed,
  type Trip,
} from './order';
import {
  CREDITS_A_MERIT,
  HIGH_RANK,
  PLAYERS_REPORT_TIMES,
  PRICE_HOLDS_AT,
  REACH_LY,
} from './rates';
import {
  isFloor,
  isLastWeeks,
  isOwn,
  isUsual,
  type Merits,
  type Rate,
} from './sum';

/** "20,100", or "12,200 to 19,900". */
export const meritWords = ([low, high]: Merits): string =>
  low === high ? figure(low) : `${figure(low)} to ${figure(high)}`;

/** The same after "up to", where the port wants too little: the most alone. */
export const ofTrip = ({
  merits,
  load,
}: Pick<Trip, 'merits' | 'load'>): string =>
  load.holds ? meritWords(merits) : figure(merits[1]);

export const WAYS: Readonly<Record<MiningWay, string>> = {
  laser: 'Laser',
  core: 'Core',
  all: 'All',
};
export const MINER: Readonly<Record<MiningWay, string>> = {
  laser: 'a laser miner',
  core: 'a core miner',
  all: 'a miner',
};

/** "Ring A of planet 5", "Ring B of Saturn". */
export function ringName({ name, body }: MiningRing, system: string): string {
  // A planet with a name of its own keeps its number in its rings' names.
  const letter = /\s(\S+) Ring$/u.exec(name)?.[1];
  const ring = name.startsWith(body) ? name.slice(body.length).trim() : name;
  const planet = body.startsWith(`${system} `)
    ? `planet ${body.slice(system.length + 1)}`
    : body === system
      ? 'the star'
      : body;
  return `${letter ? `Ring ${letter}` : ring} of ${planet}`;
}

/** "Metallic, pristine". */
export const ringFacts = ({ type, reserve }: MiningRing): string =>
  [
    type === 'Metal Rich' ? 'Metal-rich' : (type ?? 'Kind not known'),
    reserve ? `${reserve.toLowerCase()}` : 'reserve not known',
  ].join(', ');

/** Little is left in its rocks: no tons an hour are guessed for it. */
export const isPoor = ({ reserve }: MiningRing): boolean =>
  reserve === 'Low' || reserve === 'Depleted';

/** "2 platinum hotspots", or that nobody has looked for any. */
export function spotWords({ ring, load }: Trip): string {
  if (load.hotspots)
    // "Low Temperature Diamonds" is what the market calls it.
    return counted(
      load.hotspots,
      `${load.goods[0].name.toLowerCase().replace(/diamonds$/u, 'diamond')} hotspot`,
    );
  return ring.mapped
    ? 'No hotspot to mine at with lasers'
    : 'Not mapped: there may be hotspots';
}

/** "laser", "laser, or core", "core, or laser for osmium: 9,100 merits". */
export function wayToMine({ load, orElse, rates }: Trip): string {
  const way = load.core ? 'core' : 'laser';
  if (!orElse) return way;
  return orElse.load.core
    ? `${way}, or core`
    : `${way}, or laser for ${orElse.load.goods[0].name.toLowerCase()}: ${bigMerits({ ...orElse, rates }).join('')}`;
}

const PADS = { S: 'Small pad', M: 'Medium pad', L: 'Large pad' } as const;
export const padWords = ({ pad }: Trip['port']): string =>
  pad ? PADS[pad] : 'Pad not known';
export const lsWords = (ls: number | null): string =>
  ls === null ? 'Distance from the star not known' : `${figure(ls, 0)} ls out`;

/** "your power's Stronghold", "your power's Fortified system". */
export const holdsWords = (
  state: string,
  /** Another power whose it is. */
  theirs: string | null = null,
): string =>
  `${theirs ? `${theirs}'s` : "your power's"} ${state === 'Stronghold' ? state : `${state} system`}`;

const weekday = new Intl.DateTimeFormat(LANGUAGE, {
  weekday: 'long',
  timeZone: 'UTC',
});
/** When somebody last saw how the power stands there, and that it was before this
 * week's change, if it was. */
export const powerSeen = (
  seenAt: string | null,
  now: number,
  /** Where, if that is not plain. */
  system?: string,
): string =>
  seenAt === null
    ? `Nobody has said how the power stands ${system ? `in ${system}` : 'here'}`
    : `Power${system ? ` in ${system}` : ''} seen ${seenWhen(seenAt, now)}`;

/** "2 hours ago", "on Tuesday, before this week's change". */
function seenWhen(seenAt: string, now: number): string {
  if (!isLastWeeks(seenAt, now)) return ago(seenAt, now);
  const then = Date.parse(seenAt);
  const when =
    now - then < 6 * 24 * 3_600_000
      ? `on ${weekday.format(then)}`
      : ago(seenAt, now);
  return `${when}, before this week's change`;
}

/** How far a free system is from where it is mined for, and whether that counts:
 * that goes by what the power has there. */
export function reachWords(trip: Trip, now: number): string {
  const { state, to_ly, power_seen_at } = trip.mine;
  const from = `${figure(to_ly ?? 0, 1)} ly from your ${state === 'Stronghold' ? 'Stronghold' : 'Fortified system'}`;
  if (!trip.reachOpen)
    return `${from}: within the ${REACH_LY[state as keyof typeof REACH_LY] ?? 0} that count`;
  return power_seen_at === null
    ? `${from}, but nobody has said when that was seen: whether it still counts is not known`
    : `${from}, seen ${seenWhen(power_seen_at, now)}: whether it still counts is not known`;
}

/** Why one is not sure, after "but". */
const whyUnsure = ({ old, load, reachOpen }: Trip): string =>
  reachOpen
    ? "nobody has seen since this week's change whether the mine still counts for it"
    : !load.holds
      ? 'its port wants too little for the price to hold'
      : old
        ? 'its price is older than a week'
        : 'it is left out of the list';

/** "about 8,100", "about 8,100 to 13,000" where it may pay less, and "up to 8,100", the
 * most of it, where the port wants too little. Of what nobody has measured (`floor`) the
 * least, and nothing where the price drops: then no end of it is known. */
export function fullHold(
  [low, high]: Trip['merits'],
  holds: boolean,
  floor = false,
): string {
  if (floor) return holds ? `at least ${figure(low)}` : 'not measured';
  return holds ? `about ${meritWords([low, high])}` : `up to ${figure(high)}`;
}
const holdOf = ({ merits, load, rates }: Trip): string =>
  fullHold(merits, load.holds, isFloor(rates));

/** In a sentence, where there is no large figure. */
export const holdWords = (trip: Trip): string =>
  isFloor(trip.rates) && !trip.load.holds
    ? 'What a full hold gives is not measured.'
    : `A full hold: ${holdOf(trip)} merits.`;
/** The same round a figure in large letters: before it, itself, and after it. */
export function bigMerits(
  trip: Pick<Trip, 'merits' | 'load' | 'rates'>,
): readonly [string, string, string] {
  const { holds } = trip.load;
  if (isFloor(trip.rates))
    return holds
      ? ['at least ', figure(trip.merits[0]), ' merits']
      : ['', 'merits not measured', ''];
  return [holds ? '' : 'up to ', ofTrip(trip), ' merits'];
}

/** What a line says is a guess where its own words do not say so already. */
export const saysGuess = (text: string): boolean =>
  /\b(likely|may|not known)\b/u.test(text);

/** Why one of the power's own may pay less than the usual, in the words of the EDMC plugin.
 * Empty where it pays that, or where their own sales say what it pays. */
export function mayPayLess({ stands, rates }: Trip): string {
  if (stands === 'free' || isOwn(rates) || isUsual(rates)) return '';
  if (stands === 'unknown')
    return 'How strongly it is held is not known: may pay less';
  if (stands === 'near') return `At rank ${HIGH_RANK} and more it may pay less`;
  return rates.length === 1
    ? `Far past its level, and your rank is ${HIGH_RANK} or more: paid less in the one we know`
    : 'Past its level: may pay less';
}
export const WHY_LESS = `Measured in one member's sales. Five systems near their level paid 1 merit for ${figure(CREDITS_A_MERIT.usual)} credits, at ranks up to 69. One far past it paid 1 for ${figure(CREDITS_A_MERIT.less)}, at ranks from 89. Which of the two it is, the level or the rank, is not known.`;
export const RANK_NOT_KNOWN = `Counted for a rank below ${HIGH_RANK}: yours is not known here`;

/** In a few words, beside another one: "Ours, far past its level". */
export const standsShort = ({ stands }: Trip): string =>
  stands === 'free'
    ? 'Free'
    : stands === 'past'
      ? 'Ours, past its level'
      : stands === 'far'
        ? 'Ours, far past its level'
        : 'Ours';

/** What the port does with what they bring. */
export function demandWords({ load, port }: Trip): {
  text: string;
  good: boolean;
} {
  const [main] = load.goods;
  const what = main.name.toLowerCase();
  if (load.holds)
    return {
      good: true,
      text: `The price holds: it wants ${figure(Math.floor(main.wanted / main.tons))} times your ${what}`,
    };
  return {
    good: false,
    text:
      main.taken < main.tons
        ? `${port.name} wants only ${figure(main.wanted)} of your ${figure(main.tons)} t of ${what}: the rest is not counted`
        : `${port.name} wants ${figure(main.wanted)} t and you bring ${figure(main.tons)} t of ${what}: the price drops as you sell`,
  };
}

/** The most letters the site keeps with a stop. */
const WORDS_MAX = 200;
/** What stands beside the system to mine in, in EDMC: "Mine: Ring A of planet 6. Keep:
 * Platinum, Osmium. Sell: al-Haytham City". The plugin reads the goods out of it, each by
 * the name the site has for it, so a good is left out and never cut short. Of a free one the
 * port stands at the second stop: here it would push the system out of the panel over the
 * game, which has three rows for this. */
function toMine({ mine, ring, port, free, load }: Trip): string {
  const words = (goods: readonly string[]): string =>
    `Mine: ${ringName(ring, mine.system.name)}. ${goods.length ? `Keep: ${goods.join(', ')}. ` : ''}${free ? `Sell in ${free.system.name}` : `Sell: ${port.name}`}`;
  const goods = load.goods.map(({ name }) => name);
  while (goods.length && words(goods).length > WORDS_MAX) goods.pop();
  return words(goods).slice(0, WORDS_MAX);
}
/** The trip in EDMC: where to mine, and for a free one where to sell as well. The first
 * is done as they come into another system, and then EDMC has the second. */
export const asStops = (trip: Trip): RouteStop[] => {
  const { mine, free, port } = trip;
  const { id64, name } = mine.system;
  return [
    { system_id64: id64, system: name, words: toMine(trip) },
    ...(free
      ? [
          {
            system_id64: free.system.id64,
            system: free.system.name,
            words: `Sell at ${port.name}`.slice(0, WORDS_MAX),
          },
        ]
      : []),
  ];
};

/** "10% more merits", "2.1 times as many merits"; empty for less than 1% more. */
const moreMerits = (times: number): string =>
  times >= 2
    ? `${figure(times, 1)} times as many merits`
    : times >= 1.01
      ? `${figure((times - 1) * 100, 0)}% more merits`
      : '';

/** What is known of a free system, where they have sold in none themselves. What the plugin
 * does not send is not known here: the page cannot say that they have not. */
export const NOT_MEASURED =
  'Nobody we know of has measured what a sale in a free system gives.';
export const PLAYERS_REPORT = `Players report about ${PLAYERS_REPORT_TIMES === 2 ? 'twice' : `${PLAYERS_REPORT_TIMES} times`} as many merits as at home for the same credits.`;
export const AT_LEAST = `Frontier takes 35% off a sale at home and puts at most 30% on again, and does neither in a free system. So it should be at least that many. ${NOT_MEASURED}`;

/** Whose sales a figure goes by, where they are the member's own: "One merit for 2,400
 * credits: from your own sales, 4 runs." Empty where they have none of that kind. */
export function ownWords([{ credits, own }]: readonly Rate[]): string {
  return own
    ? `One merit for ${figure(credits)} credits: from your own sales${own.here ? ' here' : ''}, ${counted(own.runs, 'run')}.`
    : '';
}

/** Which of the two to sell in, and why. */
export function whichOne(ours: Trip, free: Trip): { say: string; why: string } {
  // What they have sold in free ones says so, and no percentages of Frontier's.
  const own = isOwn(free.rates);
  const gives = own ? 'gives' : 'should give';
  const credits = free.load.credits - ours.load.credits;
  const money =
    Math.abs(credits) < 1_000_000
      ? ''
      : `, and ${millions(Math.abs(credits))} ${credits < 0 ? 'fewer' : 'more'} credits`;
  // A hold of a ton or two can come to no merits at all.
  const best = Math.max(100, ours.merits[1]);
  const atLeast = free.merits[0] / best;
  const reported =
    (free.load.credits / CREDITS_A_MERIT.usual) * PLAYERS_REPORT_TIMES;
  if (freeGoesFirst(ours, free))
    return {
      say: 'Sell in the free one.',
      why: `It ${gives} at least ${moreMerits(atLeast)}${money}. ${own ? 'That is from your own sales in free ones.' : `That is not measured. ${PLAYERS_REPORT}`}`,
    };
  const say = 'Sell in ours.';
  // By the merits alone it would go first.
  if (atLeast >= FREE_FIRST_FROM)
    return {
      say,
      why: `The free system ${gives} at least ${moreMerits(atLeast)}${money}, but ${whyUnsure(free)}.`,
    };
  const fromAQuarter = 'It goes first here only from a quarter more';
  if (own)
    return {
      say,
      why: moreMerits(atLeast)
        ? `The free system gives ${moreMerits(atLeast)}${money}. ${fromAQuarter}.`
        : `The free system gives no more merits${money}.`,
    };
  if (reported <= best)
    return {
      say,
      why: `The free system gives no more merits even by what players report${money}.`,
    };
  return {
    say,
    why: `The free system may give more merits${money}: ${moreMerits(atLeast) ? `at least ${moreMerits(atLeast)}` : 'how many is not measured'}, and by what players report ${moreMerits(reported / best) || 'a few more'}. ${fromAQuarter} that is sure.`,
  };
}

/** Where the search ran out, a line for each step: how many, and of what. */
export function ranOut(
  { counts, power }: MiningPlaces,
  trips: readonly Trip[],
  hold: number,
  how: MiningWay,
): [number, string][] {
  const own = trips.filter(({ free }) => !free);
  return toTheFirstNone([
    [
      counts.held,
      `${counts.held === 1 ? 'system here belongs' : 'systems here belong'} to ${power}.`,
    ],
    [counts.with_buyer, 'of them have a port that buys mined goods.'],
    [counts.with_ring, 'of those have a ring to mine.'],
    [
      own.length,
      `of those have something in the ring that the port buys, for ${MINER[how]}.`,
    ],
    [
      own.filter(({ out }) => out !== 'little').length,
      `of those ports want at least ${figure(hold / 4, 0)} t. You bring ${figure(hold)} t.`,
    ],
  ]);
}
/** After the first that has none there is nothing more to count. */
export function toTheFirstNone(steps: [number, string][]): [number, string][] {
  const end = steps.findIndex(([count]) => count === 0);
  return end < 0 ? steps : steps.slice(0, end + 1);
}

const WHY_OUT = {
  carrier: (n: number) =>
    `${counted(n, 'Stronghold')} where a Stronghold Carrier of theirs was seen`,
  little: (n: number) =>
    `${counted(n, 'place')} where less than a quarter of your hold is wanted`,
  far: (n: number) => `${figure(n)} over 100,000 ls from the star`,
  settlement: (n: number) => `${counted(n, 'settlement')} on the ground`,
} as const;
/** "Left out: 6 places where ..., 2 settlements on the ground." */
export function leftOut(out: readonly Trip[]): string {
  const parts = (['little', 'far', 'settlement', 'carrier'] as const).flatMap(
    (why) => {
      const count = out.filter((trip) => trip.out === why).length;
      return count ? [WHY_OUT[why](count)] : [];
    },
  );
  return `Left out: ${parts.join(', ')}.`;
}

const ONLY_OUT = {
  carrier: 'Only Strongholds with a Stronghold Carrier of theirs',
  little: 'No port here wants a quarter of your hold',
  far: 'Only places over 100,000 ls from the star',
  settlement: 'Only settlements on the ground',
} as const;
/** Why there is nothing on the list: nothing pays, or what does was left out, or they
 * said no to it. */
export function whyNothing(
  { out, hidden }: Pick<Listed, 'out' | 'hidden'>,
  how: MiningWay,
  reach: number,
  /** What there is none of, where it is not about merits. */
  none = 'pays merits',
): string {
  if (out.length) {
    const why = new Set(out.map((trip) => trip.out!));
    const one = why.size === 1 ? ONLY_OUT[[...why][0]] : null;
    return `${one ?? 'Only places that are far out, settlements, or want too little'}, within ${reach} ly`;
  }
  if (hidden.length)
    return hidden.length === 1
      ? 'You said no to the only place'
      : `You said no to all ${figure(hidden.length)} places`;
  return `No place within ${reach} ly ${none} for ${MINER[how]}`;
}

/** Why there is no list. An old site does not know the address at all. */
export function whyNoPlaces(cause: unknown): {
  title: string;
  say: string;
  /** Something went wrong: an old site is no trouble. */
  wrong: boolean;
} {
  if (cause instanceof ApiError) {
    if (
      cause.status === 501 ||
      (cause.status === 404 && [null, 'Not Found'].includes(inItsWords(cause)))
    )
      return {
        title: 'Mining comes with the next version of the site',
        say: 'This page is newer than the rest of ED-Finder just now. Nothing is wrong, and there is nothing for you to do.',
        wrong: false,
      };
    if (cause.status === 429)
      return {
        title: 'The places could not be looked up',
        say: 'That is a lot of searches in one minute. Wait a moment, then press Look again.',
        wrong: true,
      };
  }
  return {
    title: 'The places could not be looked up',
    say:
      inItsWords(cause) ??
      'The site could not be reached. Press Look again in a minute.',
    wrong: true,
  };
}

/** Whether the port takes the holds of both of their commanders. */
export function twoHolds({ load }: Trip): string {
  const [main] = load.goods;
  const what = main.name.toLowerCase();
  const both = main.tons * 2;
  if (main.wanted >= both * PRICE_HOLDS_AT)
    return `this port wants enough ${what} for two such holds.`;
  return main.wanted >= both
    ? `this port takes the ${what} of two such holds, but the price drops as you sell.`
    : `this port does not want the ${what} of two such holds. Sell the second one elsewhere.`;
}
