// THE SUM: what a full hold pays in merits. It is the credits of the whole hold,
// divided by the credits for one merit. Here and nowhere else; the figures it goes by
// are in rates.ts, and where the member's own sales say, theirs (my-rates.ts).
import type {
  MiningGood,
  MiningPort,
  MiningRing,
  MiningWay,
} from '$lib/api/client';
import { NO_RATES, type OwnRate, type OwnRates, type RateOf } from './my-rates';
import {
  ATTACKED_AT_LEAST,
  ATTACKED_FROM,
  BESIDE_THE_MAIN,
  CORE,
  CREDITS_A_MERIT,
  CREDITS_A_MERIT_FREE,
  GOODS_WITHOUT_A_HOTSPOT,
  LASER,
  PRICE_HOLDS_AT,
  QUIET_BELOW,
} from './rates';

/** How it goes for a system this week: `free` is one that nobody holds. */
export type Stands = 'attacked' | 'quiet' | 'unknown' | 'free';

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

/** What is done for a system begins at nothing when the week does (so it was in 42 of 43
 * sightings of its first 12 hours). What is done against it does not, in the
 * stronger ones. So of what was seen on the first day the share of the two says nothing,
 * either way, and no sale of a first day is known. */
const isFirstDays = (seenAt: string | null): boolean => {
  const then = Date.parse(seenAt ?? '');
  return then - weekBegan(then) < DAY_MS;
};

/** Whether it is hard pressed, by the week's figures. Between the two, or where they
 * are from last week, that is not known, and both ends are shown. The EDMC plugin has
 * the same rule (edfinder_mining.py, under_attack). */
export function standsOf(
  of: Readonly<{
    reinforcement: number | null;
    undermining: number | null;
    power_seen_at: string | null;
  }>,
  now: number,
): Exclude<Stands, 'free'> {
  const { reinforcement: gained, undermining: lost } = of;
  if (
    gained === null ||
    lost === null ||
    isLastWeeks(of.power_seen_at, now) ||
    isFirstDays(of.power_seen_at)
  )
    return 'unknown';
  if (lost === 0 || lost < gained * QUIET_BELOW) return 'quiet';
  return lost >= ATTACKED_AT_LEAST && lost >= gained * ATTACKED_FROM
    ? 'attacked'
    : 'unknown';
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

/** From the least to the most: the same where it is known how the system stands. */
export type Merits = readonly [number, number];

/** How many credits give one merit, and whose sales say so. */
export interface Rate {
  of: RateOf;
  credits: number;
  /** The member's own; null where it is the page's figure. */
  own: OwnRate | null;
}
const OURS = { ...CREDITS_A_MERIT, free: CREDITS_A_MERIT_FREE } as const;

/** What a sale in that system goes by: one rate, or both where it is not known how the
 * system stands. */
export function ratesFor(
  stands: Stands,
  system = '',
  own: OwnRates = NO_RATES,
): readonly Rate[] {
  const each =
    stands === 'unknown' ? (['quiet', 'attacked'] as const) : [stands];
  return each.map((of) => {
    const theirs = own(of, system);
    return { of, credits: theirs?.credits ?? OURS[of], own: theirs };
  });
}
/** They have sold so themselves: it is measured, each end of it. */
export const isOwn = (rates: readonly Rate[]): boolean =>
  rates.every(({ own }) => own !== null);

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
  return [toHundreds(credits / dear), toHundreds(credits / cheap)];
};
