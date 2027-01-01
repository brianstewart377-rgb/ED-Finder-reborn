// "Share it between A and B": the stops of Where to buy, for two commanders who
// fly at the same time. Each gets stops and tonnes of their own, and nothing is
// bought twice.
//
// What counts, in this order:
// 1. as few rounds as the two ships together need, and no trip more than that;
// 2. nobody flies for a few tonnes, where that can be helped;
// 3. a station is one commander's, and at most one is both's;
// 4. there, a good is one commander's too, where that comes out.
import type {
  HaulCommander,
  HaulCommanderHold,
  HaulStop,
  MyRoute,
} from '$lib/api/client';
import {
  byName,
  isBringTo,
  sameStops,
  stopsOf,
} from '$lib/features/route/my-route.svelte';
import { isHauler, tripsTogether } from './haul';
import type { InOrder } from './in-order';

/** A commander whose hold is known. */
export interface Flyer {
  /** By their Frontier ID. */
  fid: string;
  name: string;
  hold_t: number;
}

export interface Share {
  who: Flyer;
  /** In the order they had. */
  stops: HaulStop[];
  tonnes: number;
  trips: number;
}

/** And their stops in the order for them, and where that ends (in-order.ts). */
export type ShareInOrder = Share & { flown: InOrder };

/** A last load of less than this part of the hold is hardly worth the flight. */
const THIN = 0.25;
/** With more stops than this only one after the other is tried: the ways to
 * share them out double with each. */
const EVERY_WAY = 10;

const sum = (all: readonly { tonnes: number }[]): number =>
  all.reduce((total, one) => total + one.tonnes, 0);

/** How many trips each flies: the fewest together, in the fewest rounds. More
 * than one answer where it is as good either way round. */
function tripsOf(all: number, a: number, b: number): [number, number][] {
  // The figure Haul's top gives for the two of them together.
  const rounds = tripsTogether(all, [a, b])!;
  let best: [number, number][] = [];
  let fewest = Infinity;
  for (let x = 0; x <= rounds; x += 1)
    for (let y = 0; y <= rounds; y += 1) {
      if (x * a + y * b < all || x + y > fewest) continue;
      if (x + y < fewest) best = [];
      fewest = x + y;
      best.push([x, y]);
    }
  return best;
}

/** One commander's part of a good at a station. "All it has" is said only of
 * all of it: half of what is there is not all the station has. */
const partOf = (
  good: HaulStop['goods'][number],
  tonnes: number,
): HaulStop['goods'][number] => ({
  ...good,
  tonnes,
  short: good.short && tonnes === good.tonnes,
});

/** Which tonnes of a station's goods come out with no good shared, and the last
 * good that makes each of them. */
function wholeGoods(goods: HaulStop['goods']): Int16Array {
  const last = new Int16Array(sum(goods) + 1).fill(-1);
  last[0] = goods.length;
  goods.forEach(({ tonnes }, index) => {
    for (let at = last.length - 1; at >= tonnes; at -= 1)
      if (last[at] < 0 && last[at - tonnes] >= 0) last[at] = index;
  });
  return last;
}

/** One way to share them out. */
interface Way {
  /** For each stop: whether it is the first one's. */
  mine: readonly boolean[];
  /** The stop that is both's, and what the first one buys there. */
  both: { stop: number; tonnes: number; whole: boolean } | null;
  /** Compared one after the other: less is better. */
  cost: readonly number[];
}
const isLess = (a: readonly number[], b: readonly number[]): boolean => {
  const at = a.findIndex((one, index) => one !== b[index]);
  return at >= 0 && a[at] < b[at];
};

/** The stops shared out between two, or null where that brings nothing: there
 * is nothing to buy, or one of them brings it as fast alone. */
export function shareOut(
  stops: readonly HaulStop[],
  [one, other]: readonly [Flyer, Flyer],
): [Share, Share] | null {
  const [a, b] = [one.hold_t, other.hold_t];
  const tonnes = stops.map((stop) => sum(stop.goods));
  const all = tonnes.reduce((total, each) => total + each, 0);
  if (all <= 0 || a <= 0 || b <= 0) return null;
  const ways = tripsOf(all, a, b);
  if (ways.some(([x, y]) => x === 0 || y === 0)) return null;

  const found: { best: Way | null } = { best: null };
  const better = (way: Way): void => {
    if (!found.best || isLess(way.cost, found.best.cost)) found.best = way;
  };
  /** How the last loads come out when the first one brings so much. */
  function lastLoads([x, y]: [number, number], first: number) {
    const parts = [(first - (x - 1) * a) / a, (all - first - (y - 1) * b) / b];
    return {
      thin: parts.filter((part) => part < THIN).length,
      least: Math.min(...parts),
    };
  }
  const reach = stops.map((stop) => wholeGoods(stop.goods));

  function tryOut(mine: readonly boolean[]): void {
    const has = tonnes.reduce(
      (total, each, at) => total + (mine[at] ? each : 0),
      0,
    );
    for (const way of ways) {
      const from = Math.max(1, all - way[1] * b);
      const to = Math.min(all - 1, way[0] * a);
      if (has >= from && has <= to) {
        const { thin, least } = lastLoads(way, has);
        better({ mine, both: null, cost: [thin, 0, 0, -least] });
      }
      // One of the first one's stations is both's: they buy less there.
      mine.forEach((isMine, stop) => {
        if (!isMine) return;
        const rest = has - tonnes[stop];
        const low = Math.max(1, from - rest);
        const high = Math.min(tonnes[stop] - 1, to - rest);
        if (low > high) return;
        for (let here = low; here <= high; here += 1) {
          if (reach[stop][here] < 0) continue;
          const { thin, least } = lastLoads(way, rest + here);
          better({
            mine,
            both: { stop, tonnes: here, whole: true },
            cost: [thin, 1, 0, -least],
          });
        }
        // Where that does not come out, one good is both's too, and the two
        // last loads are equally full.
        const [full, others] = [(way[0] - 1) * a, (way[1] - 1) * b];
        const even = full + ((all - full - others) * a) / (a + b);
        const here = Math.min(high, Math.max(low, Math.round(even) - rest));
        const { thin, least } = lastLoads(way, rest + here);
        better({
          mine,
          both: { stop, tonnes: here, whole: false },
          cost: [thin, 1, 1, -least],
        });
      });
    }
  }
  if (stops.length <= EVERY_WAY)
    for (let bits = 1; bits < 2 ** stops.length; bits += 1)
      tryOut(stops.map((_, at) => (bits & (1 << at)) !== 0));
  else
    for (let cut = 1; cut <= stops.length; cut += 1) {
      tryOut(stops.map((_, at) => at < cut));
      tryOut(stops.map((_, at) => at >= stops.length - cut));
    }
  if (!found.best) return null;
  const { mine, both } = found.best;

  /** What the first one buys at the station that is both's, by the good's place
   * there. */
  const taken = new Map<number, number>();
  if (both) {
    const { goods } = stops[both.stop];
    let left = both.tonnes;
    if (both.whole)
      while (left > 0) {
        const index = reach[both.stop][left];
        taken.set(index, goods[index].tonnes);
        left -= goods[index].tonnes;
      }
    // Most first, so that only the last of them is both's.
    else
      for (const index of [...goods.keys()].sort(
        (x, y) => goods[y].tonnes - goods[x].tonnes,
      )) {
        const some = Math.min(left, goods[index].tonnes);
        if (some > 0) taken.set(index, some);
        left -= some;
      }
  }
  const part = (isFirst: boolean): HaulStop[] =>
    stops.flatMap((stop, at): HaulStop[] => {
      if (both?.stop !== at) return mine[at] === isFirst ? [stop] : [];
      const goods = stop.goods.flatMap((good, index) => {
        const first = taken.get(index) ?? 0;
        const own = isFirst ? first : good.tonnes - first;
        return own > 0 ? [partOf(good, own)] : [];
      });
      return [{ ...stop, goods, tonnes: sum(goods) }];
    });
  const share = (who: Flyer, own: HaulStop[]): Share => {
    const brought = own.reduce((total, stop) => total + sum(stop.goods), 0);
    return {
      who,
      stops: own,
      tonnes: brought,
      trips: Math.ceil(brought / who.hold_t),
    };
  };
  return [share(one, part(true)), share(other, part(false))];
}

/** The two who can share it: those with a hold that is known, by the names the
 * site has them under. In the order of their names, as everywhere: whose turn
 * it is to play turns nothing round. */
export function flyersOf(
  commanders: readonly HaulCommander[],
  holds: readonly HaulCommanderHold[] | null | undefined,
): [Flyer, Flyer] | null {
  const [one, other] = byName(commanders).flatMap(
    ({ journal_fid: fid, commander_name: name }): Flyer[] => {
      const own = holds?.find((each) => each.commander_name === name);
      return own && isHauler(own.hold_size_t)
        ? [{ fid, name, hold_t: own.hold_size_t }]
        : [];
    },
  );
  return one && other ? [one, other] : null;
}

const shopsOf = (list: Pick<MyRoute, 'stops'>) =>
  list.stops.filter((stop) => !isBringTo(stop));

/** Whether this list in EDMC is the part that is meant for them, wherever it
 * goes. */
export const isTheirs = (list: MyRoute, share: Share): boolean =>
  list.commander === share.who.fid &&
  sameStops({ stops: shopsOf(list) }, stopsOf(share));

/** Whether one of the two still flies for these stops, or for a part of them:
 * all that is in their list is among them. */
export const isFlown = (
  stops: readonly HaulStop[],
  lists: readonly MyRoute[],
  flyers: readonly [Flyer, Flyer],
): boolean =>
  lists.some(
    (list) =>
      list.kind === 'buying' &&
      list.done < list.stops.length &&
      flyers.some(({ fid }) => fid === list.commander) &&
      shopsOf(list).length > 0 &&
      shopsOf(list).every(({ market_id, goods }) => {
        const stop = stops.find((one) => one.station.market_id === market_id);
        return (goods ?? []).every(({ symbol, tonnes }) =>
          stop?.goods.some(
            (good) => good.symbol === symbol && good.tonnes >= tonnes,
          ),
        );
      }),
  );

/** How these stops were shared out when they were sent, by what each has in
 * EDMC: together they buy all of it, and nothing twice. That stays as it was
 * though a hold is another since, and until the second of them is through. Null
 * where they were not. */
export function sharesSent(
  stops: readonly HaulStop[],
  lists: readonly MyRoute[],
  flyers: readonly [Flyer, Flyer],
): [Share, Share] | null {
  const key = (market: number | null | undefined, symbol: string) =>
    `${market} ${symbol}`;
  const open = new Map(
    stops.flatMap(({ station, goods }) =>
      goods.map((good) => [key(station.market_id, good.symbol), good.tonnes]),
    ),
  );
  const theirs = lists.filter(
    ({ kind, commander }) =>
      kind === 'buying' && flyers.some(({ fid }) => fid === commander),
  );
  if (!theirs.some((one) => one.done < one.stops.length)) return null;
  const shares = flyers.map((who): Share | null => {
    const list = theirs.find((one) => one.commander === who.fid);
    const shops = list ? shopsOf(list) : [];
    const own: HaulStop[] = [];
    for (const { market_id, goods } of shops) {
      const stop = stops.find((one) => one.station.market_id === market_id);
      if (!stop) return null;
      const bought = (goods ?? []).flatMap(({ symbol, tonnes }) => {
        const at = key(market_id, symbol);
        open.set(at, (open.get(at) ?? 0) - tonnes);
        const good = stop.goods.find((one) => one.symbol === symbol);
        return good ? [partOf(good, tonnes)] : [];
      });
      own.push({ ...stop, goods: bought, tonnes: sum(bought) });
    }
    const tonnes = sum(own);
    return own.length
      ? { who, stops: own, tonnes, trips: Math.ceil(tonnes / who.hold_t) }
      : null;
  });
  const [one, other] = shares;
  return one && other && [...open.values()].every((left) => left === 0)
    ? [one, other]
    : null;
}
