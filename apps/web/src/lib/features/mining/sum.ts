// THE SUM: what a full hold pays in merits. It is the credits of the whole hold,
// divided by the credits for one merit. Here and nowhere else; the figures it goes by
// are in rates.ts, and where the member's own sales say, theirs (my-rates.ts).
import type {
  MiningGood,
  MiningPort,
  MiningRing,
  MiningWay,
} from '$lib/api/client';
import { NO_RATES, type OwnRate, type OwnRates } from './my-rates';
import {
  BESIDE_THE_MAIN,
  CORE,
  CREDITS_A_MERIT,
  FAR_PAST,
  freeAtLeast,
  GOODS_WITHOUT_A_HOTSPOT,
  LASER,
  PAST_ITS_LEVEL,
  PRICE_HOLDS_AT,
} from './rates';

/** How strongly a system is held, as far as the rate goes by it: `near` its level, `past`
 * it or `far` past it. `free` is one that nobody holds. */
export type Stands = 'near' | 'past' | 'far' | 'unknown' | 'free';

const DAY_MS = 24 * 3_600_000;
const WEEK_MS = 7 * DAY_MS;
/** A Thursday, 07:00 by the game's clock: the week's work starts again then
 * (players' rule). */
const A_CHANGE = Date.UTC(2026, 11, 31, 7);
/** When the powers' week began. */
export const weekBegan = (now: number): number =>
  A_CHANGE + Math.floor((now - A_CHANGE) / WEEK_MS) * WEEK_MS;
/** What is known of the power there is from before this week's change. */
export const isLastWeeks = (seenAt: string | null, now: number): boolean =>
  seenAt === null || !(Date.parse(seenAt) >= weekBegan(now));

/** THE RULE of what a system's progress can be. Below 0 is real: it is short of its
 * level. The game writes that as a huge number, its points taken from 2 to the power of
 * 32, and Spansh's file has it as a number below 0: seven systems of the whole galaxy on
 * 2 January 2027, all Exploited, each a clean figure of six decimals once 12,271.335 is
 * put back. What is a whole level below, or the huge number itself, says nothing. Above 1
 * there is no end to speak of: Strongholds of 3 to 5 are real. */
const LEAST_PROGRESS = -1;
const MOST_PROGRESS = 100;
export const isProgress = (progress: number | null): progress is number =>
  progress !== null && progress >= LEAST_PROGRESS && progress <= MOST_PROGRESS;

export function standsOf({
  control_progress,
}: Readonly<{ control_progress: number | null }>): Exclude<Stands, 'free'> {
  if (!isProgress(control_progress)) return 'unknown';
  if (control_progress < PAST_ITS_LEVEL) return 'near';
  return control_progress < FAR_PAST ? 'past' : 'far';
}

export interface InTheHold {
  good: string;
  name: string;
  /** Credits a ton. */
  price: number;
  /** Tons the port wants. */
  wanted: number;
  tons: number;
  /** Tons of it that are wanted there at all: only those are counted. */
  taken: number;
}
/** A full hold from one ring, sold at one port. */
export interface Load {
  /** The best paid first; the first is what they are there for. */
  goods: InTheHold[];
  /** How many hotspots of the first there are; 0 where it is mined without one. */
  hotspots: number;
  core: boolean;
  credits: number;
  /** It wants so much of the first that the price holds. */
  holds: boolean;
  /** It wants less than a quarter of the hold. */
  little: boolean;
}

const sell = (good: MiningGood, tons: number): InTheHold => ({
  good: good.good,
  name: good.name,
  price: good.sell_price,
  wanted: good.demand,
  tons,
  taken: Math.min(tons, good.demand),
});

function load(
  goods: InTheHold[],
  hold: number,
  hotspots: number,
  core: boolean,
): Load {
  const [main] = goods;
  return {
    goods,
    hotspots,
    core,
    credits: goods.reduce((sum, { price, taken }) => sum + price * taken, 0),
    holds: main.wanted >= main.tons * PRICE_HOLDS_AT,
    little:
      (hotspots
        ? main.wanted
        : goods.reduce((sum, { taken }) => sum + taken, 0)) <
      hold / 4,
  };
}

/** At a hotspot: most of the hold is that, with a little of the rest. */
function atHotspot(
  main: MiningGood,
  beside: readonly MiningGood[],
  hold: number,
): InTheHold[] {
  const rest = beside
    .slice(0, BESIDE_THE_MAIN.length)
    .map((good, at) => sell(good, Math.round(hold * BESIDE_THE_MAIN[at])))
    .filter(({ tons }) => tons > 0);
  const left = rest.reduce((tons, one) => tons - one.tons, hold);
  return [sell(main, left), ...rest];
}

/** Every way to fill the hold in that ring with what the port buys. */
export function loadsOf(
  ring: MiningRing,
  port: MiningPort,
  hold: number,
  how: MiningWay,
): Load[] {
  // Of 1 t it wants nothing: the game writes that for what the port sells itself.
  const bought = port.goods
    .filter(({ sell_price, demand }) => sell_price > 0 && demand > 1)
    .toSorted((one, other) => other.sell_price - one.sell_price);
  const spots = (good: string): number =>
    ring.hotspots.find((one) => one.good === good)?.count ?? 0;
  const found: Load[] = [];
  const laser = LASER[ring.type ?? ''];
  if (how !== 'core' && laser) {
    const common = bought.filter(({ good }) => laser.common.includes(good));
    for (const main of bought)
      if (laser.hotspot.includes(main.good) && spots(main.good))
        found.push(
          load(atHotspot(main, common, hold), hold, spots(main.good), false),
        );
    const without = common.slice(0, GOODS_WITHOUT_A_HOTSPOT);
    if (without.length) {
      const tons = Math.floor(hold / without.length);
      const first = hold - tons * (without.length - 1);
      found.push(
        load(
          without.map((good, at) => sell(good, at ? tons : first)),
          hold,
          0,
          false,
        ),
      );
    }
  }
  if (how !== 'laser')
    for (const main of bought)
      if (CORE.includes(main.good) && spots(main.good))
        found.push(load([sell(main, hold)], hold, spots(main.good), true));
  return found;
}

/** From the least to the most: the same where there is one rate. */
export type Merits = readonly [number, number];

/** How many credits give one merit, and whose sales say so. */
export interface Rate {
  /** `floor`: not measured, and at least so many merits. */
  of: 'usual' | 'less' | 'floor';
  credits: number;
  /** The member's own; null where it is the page's figure. */
  own: OwnRate | null;
}
const { usual, less } = CREDITS_A_MERIT;
const USUAL: Rate = { of: 'usual', credits: usual, own: null };
const LESS: Rate = { of: 'less', credits: less, own: null };
const asRate = (own: OwnRate): readonly Rate[] => [
  { of: 'usual', credits: own.credits, own },
];

/** THE TABLE of what a sale goes by: one rate, or both where nobody has sold so. The
 * usual was paid near the level at a rank of up to 69, and less far past it at a rank from
 * 89: each of the two alone is not known. A rank that is not known counts as a low one,
 * and the page says so. The member's own sales go before all of it. The EDMC plugin has
 * the same table (edfinder_mining.py), and both tests the same 35 cases. */
export function ratesFor(
  stands: Stands,
  system = '',
  own: OwnRates = NO_RATES,
): readonly Rate[] {
  const { high } = own;
  if (stands === 'free') {
    const sold = own.here('free', system) ?? own.elsewhere('free');
    const least = freeAtLeast(high ? less : usual);
    return sold ? asRate(sold) : [{ of: 'floor', credits: least, own: null }];
  }
  const alike =
    stands === 'near'
      ? high
        ? 'high-rank'
        : 'usual'
      : stands === 'far' && high
        ? 'far-past'
        : null;
  const sold = own.here('own', system) ?? (alike && own.elsewhere(alike));
  if (sold) return asRate(sold);
  if (alike === 'usual') return [USUAL];
  return alike === 'far-past' ? [LESS] : [LESS, USUAL];
}
/** In another power's system: nobody has a figure but who has sold in one. */
export function ratesForAnothers(
  system: string,
  own: OwnRates,
): readonly Rate[] {
  const sold = own.here('anothers', system) ?? own.elsewhere('anothers');
  // Without one it is only to weigh one good against another, and never shown.
  return sold ? asRate(sold) : [USUAL];
}
/** They have sold so themselves. */
export const isOwn = ([rate]: readonly Rate[]): boolean => rate.own !== null;
/** It pays the usual, as far as anybody knows. */
export const isUsual = (rates: readonly Rate[]): boolean =>
  rates.length === 1 && rates[0].of === 'usual' && !isOwn(rates);
/** Not measured: what it gives is at least that, and no more is known. */
export const isFloor = ([rate]: readonly Rate[]): boolean =>
  rate.of === 'floor';

/** Credits for one merit, the dearest first. */
export const creditsAMerit = (
  rates: readonly Rate[],
): readonly [number, number] => {
  const each = rates.map(({ credits }) => credits);
  return [Math.max(...each), Math.min(...each)];
};

/** Nobody knows it better than to the nearest hundred. */
export const toHundreds = (merits: number): number =>
  Math.round(merits / 100) * 100;

export const meritsFor = (credits: number, rates: readonly Rate[]): Merits => {
  const [dear, cheap] = creditsAMerit(rates);
  if (isFloor(rates)) {
    const least = Math.floor(credits / dear / 100) * 100;
    return [least, least];
  }
  return [toHundreds(credits / dear), toHundreds(credits / cheap)];
};
