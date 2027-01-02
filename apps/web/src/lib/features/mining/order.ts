// Which place comes first, which come next and why each is another choice, and what
// is left out of the list. What each pays is worked out in sum.ts.
import type {
  MiningFreePlace,
  MiningPlaces,
  MiningPort,
  MiningRing,
  MiningSource,
  MiningWay,
} from '$lib/api/client';
import { NO_RATES, type OwnRates } from './my-rates';
import {
  isOwn,
  isLastWeeks,
  loadsOf,
  meritsFor,
  ratesFor,
  standsOf,
  type Load,
  type Merits,
  type Rate,
  type Stands,
} from './sum';

/** One trip: a ring to mine in, and a port to sell at. */
export interface Trip {
  /** The system to mine in, or for a free one both. */
  id: string;
  mine: Omit<MiningSource, 'to_ly'> & {
    to_ly?: number;
    /** When another power's Stronghold Carrier was last seen there. */
    carrier_seen_at?: string | null;
  };
  /** The free system that it is sold in; null where it is sold where it is mined. */
  free: MiningFreePlace | null;
  ring: MiningRing;
  port: MiningPort;
  load: Load;
  /** The other way to fill the hold in that ring for that port, lasers or a core, where both
   * would do: only where they said that they mine by all of them. */
  orElse: { load: Load; merits: Merits } | null;
  stands: Stands;
  /** What its merits are worked out with. In another power's system without a sale of
   * their own there it is no figure to show: only to weigh one good against another. */
  rates: readonly Rate[];
  merits: Merits;
  /** Its prices are older than a week. */
  old: boolean;
  /** Of a free system: how the power stands where it is mined was last seen before
   * this week's change, so whether the goods still count is not known. */
  reachOpen: boolean;
  /** Why it is not on the list, if it is not. */
  out: 'little' | 'far' | 'settlement' | 'carrier' | null;
}

const DAY_MS = 24 * 3_600_000;
export const OLD_AFTER_DAYS = 7;
/** Further from the star than this is an evening's flight of its own. */
export const FAR_LS = 100_000;
/** A free system goes first only where it promises so many times what the power's own
 * gives: its figure is worked out, and the other is measured. */
export const FREE_FIRST_FROM = 1.25;
/** Once they have sold in one, both are measured: then it goes first where it gives more. */
export const OWN_FREE_FIRST_FROM = 1.01;
const freeFrom = ({ rates }: Trip): number =>
  isOwn(rates) ? OWN_FREE_FIRST_FROM : FREE_FIRST_FROM;

const middle = ([low, high]: Merits): number => (low + high) / 2;

function tripsOf(
  mine: Trip['mine'],
  free: MiningFreePlace | null,
  ports: readonly MiningPort[],
  hold: number,
  how: MiningWay,
  now: number,
  /** The power they are pledged to. */
  power: string,
  own: OwnRates,
): Trip[] {
  const stands = free ? 'free' : standsOf(mine, now);
  const sold = (free ?? mine).system.id64;
  const anothers =
    !free && mine.power !== power ? own('anothers', sold) : undefined;
  const rates: readonly Rate[] =
    anothers === undefined
      ? ratesFor(stands, sold, own)
      : anothers === null
        ? ratesFor(stands)
        : [{ of: 'anothers', credits: anothers.credits, own: anothers }];
  return mine.rings.flatMap((ring) =>
    ports.flatMap((port) =>
      loadsOf(ring, port, hold, how).map((load): Trip => ({
        id: free ? `${mine.system.id64}>${free.system.id64}` : mine.system.id64,
        mine,
        free,
        ring,
        port,
        load,
        orElse: null,
        stands,
        rates,
        merits: meritsFor(load.credits, rates),
        reachOpen: free !== null && isLastWeeks(mine.power_seen_at, now),
        old: !(now - Date.parse(port.seen_at) <= OLD_AFTER_DAYS * DAY_MS),
        out: port.settlement
          ? 'settlement'
          : (port.arrival_ls ?? 0) > FAR_LS || (ring.arrival_ls ?? 0) > FAR_LS
            ? 'far'
            : load.little
              ? 'little'
              : null,
      })),
    ),
  );
}

/** The power's own Stronghold Carrier: it buys what other ports buy, and nobody has said
 * whether a sale there brings merits. */
export const atCarrier = ({ port }: Trip): boolean =>
  port.name === 'Stronghold Carrier';
/** What is not sure stands behind: an old price, a port that wants less than it takes
 * for the price to hold or of which it is not known whether it counts, or a mine of
 * which that is not known any more. */
export const isUnsure = (trip: Trip): boolean =>
  trip.old || !trip.load.holds || trip.reachOpen || atCarrier(trip);
const behind = (trip: Trip): number => Number(isUnsure(trip));
/** To compare by. What a free system promises is a guess, and counts for less, until
 * they have sold in one. */
const worth = (trip: Trip): number =>
  trip.free ? trip.merits[0] / freeFrom(trip) : middle(trip.merits);

/** Of two rings that pay the same, the one that fills the hold sooner. */
const RESERVES = ['Pristine', 'Major', 'Common', 'Low', 'Depleted'];
const reserve = ({ ring }: Trip): number => {
  const at = RESERVES.indexOf(ring.reserve ?? '');
  return at < 0 ? RESERVES.indexOf('Common') : at;
};

/** Those on the list first, the sure ones before the others, and then by merits. */
const best = (one: Trip, other: Trip): number =>
  Number(one.out !== null) - Number(other.out !== null) ||
  behind(one) - behind(other) ||
  worth(other) - worth(one) ||
  reserve(one) - reserve(other) ||
  one.mine.distance_ly - other.mine.distance_ly ||
  (one.ring.arrival_ls ?? 0) - (other.ring.arrival_ls ?? 0);

/** Of a system's trips the one to show. A core pays more than lasers for the same good, as
 * the whole hold is that, and nothing here says that it takes longer: where lasers would do
 * for it, they are shown. Whatever is shown, the other way is said beside it. */
function theOne(trips: readonly Trip[]): Trip[] {
  const [top] = trips.toSorted(best);
  if (!top) return [];
  const otherWay = trips
    .filter(
      ({ ring, port, load, out }) =>
        ring === top.ring &&
        port === top.port &&
        load.core !== top.load.core &&
        out === null,
    )
    .toSorted(best);
  const same = otherWay.find(
    ({ load }) => load.goods[0].good === top.load.goods[0].good,
  );
  if (top.load.core && same) return [{ ...same, orElse: top }];
  // Of a core beside lasers, only the one of the same good.
  return [{ ...top, orElse: (top.load.core ? otherWay[0] : same) ?? null }];
}

/** The best trip of each system, in their order, those that are left out last. */
export function everyTrip(
  answer: MiningPlaces,
  hold: number,
  how: MiningWay,
  now: number,
  own: OwnRates = NO_RATES,
): Trip[] {
  const { power } = answer;
  const each = [
    ...answer.held.map((place) =>
      tripsOf(place, null, place.ports, hold, how, now, power, own),
    ),
    // Of a free system one trip, whichever of the mines round it that is from.
    ...answer.free.map((free) =>
      free.mines.flatMap((mine) =>
        tripsOf(mine, free, free.ports, hold, how, now, power, own),
      ),
    ),
  ];
  return each.flatMap(theOne).toSorted(best);
}

/** THE RULE of what goes first: the power's own system, unless a free one promises at
 * least a quarter more merits than that can give at the best, or by their own sales in
 * free ones gives more. One that is not sure never
 * passes one of ours that is, for all it promises. */
export const freeGoesFirst = (
  ours: Trip | undefined,
  free: Trip | undefined,
): boolean =>
  free !== undefined &&
  (ours === undefined ||
    (free.merits[0] >= ours.merits[1] * freeFrom(free) &&
      standsBehind(free) <= standsBehind(ours)));

/** Shown on asking, as it is left out: behind all the others. */
const standsBehind = (trip: Trip): number =>
  trip.out !== null ? 2 : behind(trip);

export interface Listed {
  first: Trip | null;
  /** The best of each kind, to weigh one against the other. */
  ours: Trip | null;
  free: Trip | null;
  /** The next best, without the one that the first is weighed against. */
  next: Trip[];
  /** Not on the list, and why. */
  out: Trip[];
  /** Said no to by the member. */
  hidden: Trip[];
}

export function listed(
  trips: readonly Trip[],
  {
    picked = null,
    not = new Set<string>(),
    all = false,
  }: Readonly<{
    /** Made the first by a press. */
    picked?: string | null;
    /** "Not this one". */
    not?: ReadonlySet<string>;
    /** Those that are left out too. */
    all?: boolean;
  }> = {},
): Listed {
  const wanted = trips.filter(({ id }) => !not.has(id));
  const shown = wanted.filter(({ out }) => all || out === null);
  const ours = shown.find(({ free }) => !free);
  const free = shown.find((trip) => trip.free);
  const first =
    shown.find(({ id }) => id === picked) ??
    (freeGoesFirst(ours, free) ? free : (ours ?? free)) ??
    null;
  const against = first?.free ? ours : free;
  return {
    first,
    ours: ours ?? null,
    free: free ?? null,
    next: shown.filter((trip) => trip !== first && trip !== against),
    out: wanted.filter(({ out }) => !all && out !== null),
    hidden: trips.filter(({ id }) => not.has(id)),
  };
}

/** The few that are shown at once: the next best, and in the last place the nearest of
 * all of them where that is nearer than the first and would not show otherwise. */
export function theFew(
  next: readonly Trip[],
  first: Trip,
  count: number,
): readonly Trip[] {
  const few = next.slice(0, count);
  const near = (trip: Trip): number => trip.mine.distance_ly;
  const nearest = next
    .filter((trip) => near(trip) < near(first))
    .toSorted((one, other) => near(one) - near(other))
    .at(0);
  return !nearest || few.includes(nearest)
    ? few
    : [...few.slice(0, count - 1), nearest];
}

/** What makes each of the next ones another choice than the first. The nearest of all
 * says so, wherever it stands. */
export function difference(
  trip: Trip,
  first: Trip,
  next: readonly Trip[],
  here: string | null,
): string {
  if (trip.mine.system.id64 === here) return 'Nearest: you are in it';
  const nearest =
    trip.mine.distance_ly < first.mine.distance_ly &&
    next.every(({ mine }) => mine.distance_ly >= trip.mine.distance_ly);
  if (trip.old) return 'Least sure: an old price';
  if (trip.reachOpen) return 'Least sure: it may not count any more';
  if (atCarrier(trip)) return 'Least sure: sold at a Stronghold Carrier';
  const dearer = trip.load.goods[0].price > first.load.goods[0].price;
  if (!trip.load.holds)
    return dearer ? 'Better price, but wants little' : 'Wants little';
  if (trip.free && !first.free) return 'A free system to win';
  if (nearest) return 'Nearest';
  if (trip.stands === 'attacked' && first.stands !== 'attacked')
    return 'Hard pressed';
  if (middle(trip.merits) >= middle(first.merits) * 0.95)
    return 'About as good';
  if (trip.stands === 'unknown' && trip.merits[1] >= first.merits[0])
    return 'May pay as much';
  return trip.mine.distance_ly < first.mine.distance_ly
    ? 'Nearer, and pays less'
    : 'Pays less';
}

/** Jumps to a place so far off. */
export const jumpsTo = (ly: number, rangeLy: number): number =>
  Math.ceil(ly / rangeLy);

/** Merits for a ton, where that is one measured figure. */
export const aTon = (
  price: number,
  [rate, ...more]: readonly Rate[],
): number | null =>
  more.length || (rate.of === 'free' && !rate.own)
    ? null
    : price / rate.credits;
