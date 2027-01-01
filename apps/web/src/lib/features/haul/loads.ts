// "Load by load": what to put on a carrier now, where one load cannot finish
// a site, and who takes what where the member has two carriers. A plain sum
// over what is still to buy, the stops that sell it (Where to buy's own
// answer) and what each carrier has room for. Nothing is kept: every new
// reading of the game's own list is worked out from the start, so a load is
// never counted off by the page itself.
import type { HaulCarrier, HaulGood, HaulSellersAnswer } from '$lib/api/client';

/** A good and how much of it to buy. */
export interface LoadGood {
  symbol: string;
  tonnes: number;
}

/** A carrier with a known size. */
export interface CarrierToFill {
  id: string;
  /** Tonnes it can hold in all. */
  capacityT: number;
  /** Tonnes aboard, of anything. */
  aboardT: number;
  /** What is aboard, good by good, as far as it is known. */
  stock: Readonly<Record<string, number>>;
}

/** What one carrier takes this time. */
export interface CarrierLoad {
  id: string;
  /** What to buy for it, most first. */
  goods: LoadGood[];
  /** The tonnes in `goods`. */
  tonnes: number;
  /** Tonnes the builds need that it holds already. */
  aboardT: number;
}

export interface Loads {
  /** Loads from now until nothing is left, the ones in `now` among them. Null
   * when no carrier would have room even for the next. */
  count: number | null;
  /** The load of each carrier that has one now, in the order given. */
  now: CarrierLoad[];
}

/** A good at one stop. What no stop in reach sells is a stop of its own, and
 * comes last. */
interface Part extends LoadGood {
  /** Its place among the stops, as the site gives them: nearest first. */
  stop: number;
  far: boolean;
}

/** Room for less than this share of a carrier is not worth a stop. */
export const SMALL = 0.02;
/** The most steps the sharing-out takes: a few hundredths of a second at most. */
export const SHARE_LIMIT = 5_000;

const sum = (parts: readonly LoadGood[]): number =>
  parts.reduce((total, one) => total + one.tonnes, 0);

/** What is to buy, by where: the stops' own shares, and the rest. */
function partsOf(
  goods: readonly Pick<HaulGood, 'symbol' | 'to_buy'>[],
  stops: Pick<HaulSellersAnswer, 'stops'>['stops'],
): Part[] {
  const left = new Map(
    goods.map((good) => [good.symbol, Math.max(0, good.to_buy)]),
  );
  const parts = stops.flatMap((stop, index) =>
    stop.goods.flatMap(({ symbol, tonnes: has }): Part[] => {
      const tonnes = Math.min(has, left.get(symbol) ?? 0);
      if (tonnes <= 0) return [];
      left.set(symbol, left.get(symbol)! - tonnes);
      return [{ stop: index, symbol, tonnes, far: false }];
    }),
  );
  let stop = stops.length;
  for (const [symbol, tonnes] of left)
    if (tonnes > 0) parts.push({ stop: stop++, symbol, tonnes, far: true });
  return parts;
}

/** The stop to go to next with this much room left. Of those that fill it by
 * themselves, one that sells a good the carrier has some of already, so that
 * a load that has been begun is gone on with, and then the smallest. With
 * none, the one with the most. */
function nextStop(
  parts: readonly Part[],
  room: number,
  begun: (symbol: string) => boolean,
): number | null {
  const has = new Map<number, { tonnes: number; begun: boolean }>();
  for (const { stop, symbol, tonnes } of parts) {
    const here = has.get(stop) ?? { tonnes: 0, begun: false };
    has.set(stop, {
      tonnes: here.tonnes + tonnes,
      begun: here.begun || begun(symbol),
    });
  }
  const all = [...has];
  const enough = all.filter(([, here]) => here.tonnes >= room);
  const [best] =
    enough.length > 0
      ? enough.sort(
          ([, a], [, b]) =>
            Number(b.begun) - Number(a.begun) || a.tonnes - b.tonnes,
        )
      : all.sort(([, a], [, b]) => b.tonnes - a.tonnes);
  return best?.[0] ?? null;
}

/** Fills one carrier from `parts`, and takes off them what it takes: the
 * fewest stops, and the goods that are another carrier's last. `whole` leaves
 * a good that does not fit whole, where the room can be filled without it. */
function fill(
  parts: Part[],
  roomT: number,
  begun: (symbol: string) => boolean,
  others: (symbol: string) => boolean,
  whole: boolean,
): Part[] {
  const taken: Part[] = [];
  let room = roomT;
  const take = (part: Part): void => {
    const tonnes = Math.min(part.tonnes, room);
    if (tonnes <= 0) return;
    const same = taken.find(
      (one) => one.stop === part.stop && one.symbol === part.symbol,
    );
    if (same) same.tonnes += tonnes;
    else taken.push({ ...part, tonnes });
    part.tonnes -= tonnes;
    room -= tonnes;
  };
  for (const far of [false, true])
    for (const shared of [false, true])
      for (;;) {
        const open = parts.filter(
          (part) =>
            part.tonnes > 0 &&
            part.far === far &&
            others(part.symbol) === shared,
        );
        const stop = room > 0 ? nextStop(open, room, begun) : null;
        if (stop === null) break;
        const here = open
          .filter((part) => part.stop === stop)
          .sort(
            (a, b) =>
              Number(begun(b.symbol)) - Number(begun(a.symbol)) ||
              b.tonnes - a.tonnes,
          );
        if (whole) {
          for (const part of here) if (part.tonnes <= room) take(part);
          if (room <= roomT * SMALL) return taken;
        }
        for (const part of here) take(part);
      }
  return taken;
}

type Stock = CarrierToFill['stock'];
const holds = (stock: Stock, symbol: string): boolean =>
  (stock[symbol] ?? 0) > 0;

/** Each carrier filled after the other, the one with the most room first. A
 * good is another's once that one takes it, or has some and this one none. */
function inTurn(
  parts: readonly Part[],
  rooms: readonly number[],
  stocks: readonly Stock[],
  whole: boolean,
): Part[][] {
  const left = parts.map((part) => ({ ...part }));
  const loads: Part[][] = rooms.map(() => []);
  const goneTo = new Set<string>();
  const order = rooms.map((_, index) => index);
  order.sort((a, b) => rooms[b] - rooms[a]);
  for (const index of order) {
    const begun = (symbol: string) => holds(stocks[index], symbol);
    loads[index] = fill(
      left,
      rooms[index],
      begun,
      (symbol) =>
        goneTo.has(symbol) ||
        (!begun(symbol) && stocks.some((stock) => holds(stock, symbol))),
      whole,
    );
    for (const { symbol } of loads[index]) goneTo.add(symbol);
  }
  return loads;
}

const SPLIT = 1e6;
const STOP = 1e4;
const APART = 1e2;

/** Whether another carrier holds some of a good and this one has none. */
const isApart = (stocks: readonly Stock[], index: number, symbol: string) =>
  !holds(stocks[index], symbol) && stocks.some((stock) => holds(stock, symbol));

/** How good a sharing-out is, the lower the better: first that no good is
 * with two carriers, then the stops in all, then that a good goes where some
 * of it is already, then that nobody has most of the stops. */
function costOf(
  loads: readonly (readonly Part[])[],
  stocks: readonly Stock[],
): number {
  const goods = loads.map((load) => new Set(load.map((part) => part.symbol)));
  const stops = loads.map((load) => new Set(load.map((part) => part.stop)));
  const all = new Set(goods.flatMap((one) => [...one]));
  const apart = goods.flatMap((one, index) =>
    [...one].filter((symbol) => isApart(stocks, index, symbol)),
  );
  const visits = stops.map((one) => one.size);
  return (
    SPLIT * (goods.reduce((total, one) => total + one.size, 0) - all.size) +
    STOP * visits.reduce((total, one) => total + one, 0) +
    APART * apart.length +
    Math.max(0, ...visits)
  );
}

/** Everything that is left goes now: each good to one carrier, in the fewest
 * stops there are. Null when no way was found to give every good to one. */
function wholeGoods(
  parts: readonly Part[],
  rooms: readonly number[],
  stocks: readonly Stock[],
  limit: number,
): Part[][] | null {
  const size = new Map<number, number>();
  for (const { stop, tonnes } of parts)
    size.set(stop, (size.get(stop) ?? 0) + tonnes);
  const items = [...parts].sort(
    (a, b) =>
      size.get(b.stop)! - size.get(a.stop)! ||
      a.stop - b.stop ||
      b.tonnes - a.tonnes,
  );
  const room = [...rooms];
  const to: number[] = [];
  let best: Part[][] | null = null;
  let bestCost = Infinity;
  let steps = 0;
  /** What giving this item to a carrier adds to the cost, besides who has the
   * most stops: that is known at the end. */
  function adds(at: number, carrier: number): number {
    const { stop, symbol } = items[at];
    let here = false;
    for (let before = 0; before < at; before += 1) {
      if (items[before].symbol === symbol && to[before] !== carrier)
        return Infinity;
      if (items[before].stop === stop && to[before] === carrier) here = true;
    }
    return (here ? 0 : STOP) + (isApart(stocks, carrier, symbol) ? APART : 0);
  }
  function walk(at: number, cost: number): void {
    if (cost >= bestCost || steps >= limit) return;
    steps += 1;
    if (at === items.length) {
      const loads = rooms.map((_, carrier) =>
        items.filter((_part, index) => to[index] === carrier),
      );
      const whole = costOf(loads, stocks);
      if (whole < bestCost) [best, bestCost] = [loads, whole];
      return;
    }
    const ways = rooms
      .map((_, carrier) => ({ carrier, more: adds(at, carrier) }))
      .filter(
        ({ carrier, more }) =>
          more < Infinity && room[carrier] >= items[at].tonnes,
      )
      .sort((a, b) => a.more - b.more || room[b.carrier] - room[a.carrier]);
    for (const { carrier, more } of ways) {
      room[carrier] -= items[at].tonnes;
      to[at] = carrier;
      walk(at + 1, cost + more);
      room[carrier] += items[at].tonnes;
    }
    to.length = at;
  }
  walk(0, 0);
  return best;
}

/** What each carrier takes now, and how many loads there are from now on.
 *
 * `goods` is what the builds still need, with what is on all the member's
 * carriers taken off in `to_buy`; `stops` is what Where to buy answers for it,
 * and may be empty when that is not known. */
export function loadByLoad(
  goods: readonly Pick<HaulGood, 'symbol' | 'left' | 'to_buy'>[],
  stops: HaulSellersAnswer['stops'],
  carriers: readonly CarrierToFill[],
  limit: number = SHARE_LIMIT,
): Loads {
  // What is aboard and needed, each tonne of it counted for one carrier.
  const needed = new Map(goods.map((good) => [good.symbol, good.left]));
  const useful = carriers.map(({ stock }) =>
    Object.entries(stock).reduce((total, [symbol, tonnes]) => {
      const counts = Math.min(tonnes, needed.get(symbol) ?? 0);
      if (counts <= 0) return total;
      needed.set(symbol, needed.get(symbol)! - counts);
      return total + counts;
    }, 0),
  );
  // As good as full of what is needed: it goes as it is.
  const rooms = carriers.map(({ capacityT, aboardT }, index) => {
    const room = Math.max(0, Math.floor(capacityT - aboardT));
    return useful[index] > 0 && room < capacityT * SMALL ? 0 : room;
  });
  const parts = partsOf(goods, stops);
  const toBuy = sum(parts);
  const roomT = rooms.reduce((total, room) => total + room, 0);
  const stocks = carriers.map((carrier) => carrier.stock);
  const ways = [inTurn(parts, rooms, stocks, false)];
  if (carriers.length > 1) {
    if (toBuy > roomT) ways.push(inTurn(parts, rooms, stocks, true));
    else {
      const each = wholeGoods(parts, rooms, stocks, limit);
      if (each) ways.push(each);
    }
  }
  const best = ways.reduce((a, b) =>
    costOf(b, stocks) < costOf(a, stocks) ? b : a,
  );

  const now = best.flatMap((load, index): CarrierLoad[] => {
    const byGood = new Map<string, number>();
    for (const { symbol, tonnes } of load)
      byGood.set(symbol, (byGood.get(symbol) ?? 0) + tonnes);
    const tonnes = sum(load);
    if (tonnes === 0 && useful[index] === 0) return [];
    return [
      {
        id: carriers[index].id,
        goods: [...byGood]
          .map(([symbol, amount]) => ({ symbol, tonnes: amount }))
          .sort(
            (a, b) => b.tonnes - a.tonnes || (a.symbol < b.symbol ? -1 : 1),
          ),
        tonnes,
        aboardT: useful[index],
      },
    ];
  });

  // The loads after these, with each carrier's room once it has unloaded.
  let left = toBuy - now.reduce((total, load) => total + load.tonnes, 0);
  const empty = carriers
    .map(({ capacityT, aboardT }, index) =>
      Math.floor(capacityT - aboardT + useful[index]),
    )
    .filter((room) => room > 0);
  if (left > 0 && empty.length === 0) return { count: null, now };
  const round = empty.reduce((total, room) => total + room, 0);
  const rounds = round > 0 ? Math.floor(left / round) : 0;
  let count = now.length + rounds * empty.length;
  left -= rounds * round;
  // The one with the most room goes first, so that no load is one too many.
  for (const room of empty.sort((a, b) => b - a)) {
    if (left <= 0) break;
    left -= room;
    count += 1;
  }
  return { count, now };
}

/** A carrier as this sum takes it; null while what it can hold is not known. */
export function toFill(
  carrier: HaulCarrier,
  aboardT: number,
): CarrierToFill | null {
  if (carrier.capacity_t === null || carrier.capacity_t === undefined)
    return null;
  return {
    id: carrier.carrier_id,
    capacityT: carrier.capacity_t,
    aboardT,
    stock: carrier.goods ?? {},
  };
}

const HOUR = 3_600_000;

/** Whether what is known of a carrier is over two days old: it may have been
 * filled or emptied since, with EDMC not running. */
export function carrierIsOld(
  readAt: string | null | undefined,
  now: number = Date.now(),
): boolean {
  return !!readAt && now - Date.parse(readAt) > 48 * HOUR;
}
