// "One trip finishes it": what the next trip to a build takes from the
// member's own carriers, in whose ship, and whether it is the last one. Worked
// out from what the page has already: what is left, what each carrier holds,
// and the hold of each commander's cargo ship. Nothing is asked for.
//
// Each commander is taken to load from their own carrier only: the game's
// Transfer is the owner's. So goods on both carriers are a trip for each, and
// not one trip in the larger ship.
import type { HaulAnswer, HaulCarrier, HaulTable } from '$lib/api/client';
import { carrierRoom } from './carrier-fit';
import { carrierLabel, isHauler, onCarrier, tonnes, whoseHold } from './haul';

export interface TripGood {
  symbol: string;
  name: string;
  tonnes: number;
}

/** What a trip takes from one carrier, most first. */
export interface TripLoad {
  carrier_id: string;
  /** As the page heads its column. */
  carrier: string;
  goods: TripGood[];
  tonnes: number;
}

/** One commander's next trip. */
export interface Trip {
  /** Their name, where the member has more than one commander. */
  whose: string | null;
  /** The hold of their cargo ship; null when none of theirs has been seen. */
  hold_t: number | null;
  from: TripLoad[];
  tonnes: number;
}

export interface NextTrip {
  /** One for each commander who has something to load, or, with nothing on a
   * carrier, the one whose ship can finish it. Never empty. */
  trips: Trip[];
  /** After these nothing is left to bring. */
  last: boolean;
  /** What is still to buy, most first. */
  buy: TripGood[];
  buy_t: number;
  /** Nothing is left to buy: the carriers hold all of it. */
  aboard: boolean;
}

type Known = Pick<
  HaulAnswer,
  'carriers' | 'commanders' | 'my_commanders' | 'hold_size_t'
>;

const sum = (goods: readonly { tonnes: number }[]): number =>
  goods.reduce((all, one) => all + one.tonnes, 0);
const mostFirst = (goods: TripGood[]): TripGood[] =>
  goods.sort((a, b) => b.tonnes - a.tonnes || a.name.localeCompare(b.name));
const same = (a: string | null | undefined, b: string | null | undefined) =>
  a?.trim() === b?.trim();

interface Ship {
  /** Null where the member has one commander, or it is not known whose. */
  name: string | null;
  hold_t: number | null;
  carriers: { one: HaulCarrier; label: string }[];
}

/** Each commander's cargo ship with the carriers they own. With two
 * commanders, a carrier whose owner is not known is nobody's: it is said to
 * hold what it holds, and no trip is promised from it. */
function shipsOf(known: Known): Ship[] {
  const names = [
    ...(known.my_commanders ?? []).map((one) => one.commander_name),
    ...(known.commanders ?? []).map((one) => one.commander_name),
    ...(known.carriers ?? []).map((one) => one.commander_name),
  ].flatMap((name) => name?.trim() || []);
  const everyone = [...new Set(names)];
  const carriers = (known.carriers ?? []).map((one, index) => ({
    one,
    label: carrierLabel(one, index),
  }));
  if (everyone.length < 2) {
    const own = known.commanders?.[0]?.hold_size_t ?? known.hold_size_t ?? 0;
    return [{ name: null, hold_t: isHauler(own) ? own : null, carriers }];
  }
  const holdOf = (name: string): number | null => {
    const own = known.commanders?.find((one) => same(one.commander_name, name));
    const hold =
      own?.hold_size_t ??
      // One hold is known, and whose it is.
      (same(whoseHold(known), name) ? known.hold_size_t : null);
    return hold && isHauler(hold) ? hold : null;
  };
  const nobodys = carriers.filter(({ one }) => !one.commander_name?.trim());
  return [
    ...everyone.map((name) => ({
      name,
      hold_t: holdOf(name),
      carriers: carriers.filter(({ one }) => same(one.commander_name, name)),
    })),
    ...(nobodys.length > 0
      ? [{ name: null, hold_t: null, carriers: nobodys }]
      : []),
  ];
}

/** The next trip of what `table` is about: one build. `owner` is the commander
 * whose build it is, by name; they go first where either could. Null while
 * nothing is left, or nothing is known that could be said. */
export function nextTrip(
  table: Pick<HaulTable, 'goods'>,
  known: Known,
  owner: string | null = null,
): NextTrip | null {
  const goods = table.goods.filter((good) => good.left > 0);
  if (goods.length === 0) return null;
  const nameOf = new Map(
    goods.map((good) => [good.symbol, good.name ?? good.symbol]),
  );
  const good = (symbol: string, amount: number): TripGood => ({
    symbol,
    name: nameOf.get(symbol)!,
    tonnes: amount,
  });
  const left_t = goods.reduce((all, one) => all + one.left, 0);
  const buy = mostFirst(
    goods
      .filter((one) => one.to_buy > 0)
      .map((one) => good(one.symbol, one.to_buy)),
  );
  const buy_t = sum(buy);
  const every = shipsOf(known);
  // The owner of the build first.
  const ships = [
    ...every.filter((one) => owner !== null && same(one.name, owner)),
    ...every.filter((one) => owner === null || !same(one.name, owner)),
  ];
  /** What is on the carriers and still wanted, good by good. */
  const wanted = new Map(
    goods
      .map((one): [string, number] => [one.symbol, one.left - one.to_buy])
      .filter(([, amount]) => amount > 0),
  );
  const aboard = buy_t === 0;
  const answer = (trips: Trip[], last: boolean): NextTrip => ({
    trips,
    last,
    buy,
    buy_t,
    aboard,
  });

  if (wanted.size === 0) {
    const ship = ships.find(
      (one) => one.hold_t !== null && one.hold_t >= left_t,
    );
    return ship
      ? answer(
          [{ whose: ship.name, hold_t: ship.hold_t, from: [], tonnes: 0 }],
          true,
        )
      : null;
  }

  const has = (ship: Ship, symbol: string): number => {
    const one = goods.find((each) => each.symbol === symbol)!;
    return ship.carriers.reduce(
      (all, carrier) => all + onCarrier(one, carrier.one),
      0,
    );
  };
  /** Takes from a commander's carriers what they hold of `asked`, most first,
   * until the ship is full. */
  function load(ship: Ship, asked: ReadonlyMap<string, number>): Trip {
    let room = ship.hold_t ?? Infinity;
    const from = ship.carriers.map((carrier) => ({
      ...carrier,
      goods: [] as TripGood[],
    }));
    const order = [...asked].sort(([, a], [, b]) => b - a);
    for (const [symbol, amount] of order) {
      const one = goods.find((each) => each.symbol === symbol)!;
      let still = Math.min(amount, room);
      // The carrier with the most of it first: fewer stops.
      for (const carrier of [...from].sort(
        (a, b) => onCarrier(one, b.one) - onCarrier(one, a.one),
      )) {
        const taken = Math.min(still, onCarrier(one, carrier.one));
        if (taken <= 0) continue;
        carrier.goods.push(good(symbol, taken));
        still -= taken;
        room -= taken;
      }
    }
    const loads = from
      .filter((one) => one.goods.length > 0)
      .map((one): TripLoad => ({
        carrier_id: one.one.carrier_id,
        carrier: one.label,
        goods: mostFirst(one.goods),
        tonnes: sum(one.goods),
      }))
      .sort((a, b) => b.tonnes - a.tonnes);
    return {
      whose: ship.name,
      hold_t: ship.hold_t,
      from: loads,
      tonnes: sum(loads),
    };
  }

  // One commander who has all of it, and room for that and what is to buy.
  const alone = ships.find(
    (ship) =>
      ship.hold_t !== null &&
      ship.hold_t >= left_t &&
      [...wanted].every(([symbol, amount]) => has(ship, symbol) >= amount),
  );
  if (alone) return answer([load(alone, wanted)], true);

  // Shared out so that the ships take as much as they can between them. First
  // what the others do not have: all of a good that is on one carrier, and of one
  // that is on several what the others are short of. Of the rest, which any of
  // them could bring, each gets what still fits their ship, the one with the most
  // room first; what fits none stays behind.
  const shares = ships.map((ship) => ({
    ship,
    asked: new Map<string, number>(),
    room: ship.hold_t ?? Infinity,
  }));
  const give = (
    share: (typeof shares)[number],
    symbol: string,
    amount: number,
  ) => {
    const already = share.asked.get(symbol) ?? 0;
    const taken = Math.min(amount, has(share.ship, symbol) - already);
    if (taken <= 0) return 0;
    share.asked.set(symbol, already + taken);
    share.room -= taken;
    return taken;
  };
  for (const [symbol, amount] of wanted) {
    const all = shares.reduce((sum, one) => sum + has(one.ship, symbol), 0);
    for (const share of shares)
      give(share, symbol, amount - (all - has(share.ship, symbol)));
  }
  for (const [symbol, amount] of wanted) {
    let still = amount;
    for (const share of shares) still -= share.asked.get(symbol) ?? 0;
    const byRoom = [...shares].sort((a, b) => b.room - a.room);
    for (const share of byRoom)
      still -= give(share, symbol, Math.min(still, share.room));
    for (const share of byRoom) still -= give(share, symbol, still);
  }
  const trips = shares
    .filter((one) => one.asked.size > 0)
    .map((one) => load(one.ship, one.asked));
  // It is said to be on a carrier, and on none of the ones that are listed.
  if (trips.length === 0) return null;
  const spare = trips.reduce(
    (all, one) => all + Math.max(0, (one.hold_t ?? 0) - one.tonnes),
    0,
  );
  const everything = [...wanted.values()].reduce((all, one) => all + one, 0);
  const last =
    trips.every((one) => one.hold_t !== null) &&
    sum(trips) === everything &&
    buy_t <= spare;
  return answer(trips, last);
}

/** The trips to fly now from a carrier: those that fill the ship, and any once
 * nothing is left to buy. Half a load is no trip while there is something to
 * buy for the other half. None where a hold is not known: nobody can say how
 * much one trip is. */
export function loadsOf(next: NextTrip | null): Trip[] {
  if (!next) return [];
  return next.trips.filter(
    ({ from, hold_t, tonnes }) =>
      from.length > 0 && hold_t !== null && (next.aboard || tonnes >= hold_t),
  );
}

export interface TripWords {
  /** "One trip finishes it." */
  what: string;
  /** "All of it is on your carrier." */
  where: string | null;
  /** What of that has to be done too, where there is little room: "Bring the 200 t on
   * Test Commander Two's carrier too." */
  too?: string;
}

/** "12 goods, 15,661 t, are still to buy", or of one good "7 t of Tea is still
 * to buy". */
const stillToBuy = (buy: readonly TripGood[], buy_t: number): string =>
  buy.length === 1
    ? `${tonnes(buy_t)} of ${buy[0].name} is still to buy`
    : `${buy.length} goods, ${tonnes(buy_t)}, are still to buy`;

/** One load of a carrier, or one of each, that holds all that is still to
 * buy for a build. */
export interface CarrierLoad {
  /** The carriers to load: one, or every one the member has. */
  carriers: { carrier_id: string; name: string; room_t: number }[];
  /** Whether the member has only this one, which then needs no name. */
  only: boolean;
  buy: TripGood[];
  buy_t: number;
  /** What the build needs of what another carrier of theirs holds, and whose
   * that is: null where the one to load has the rest itself. */
  elsewhere: { tonnes: number; on: string } | null;
}

/** Whether one load of a carrier finishes what `table` is about: a carrier of
 * the member's with room for all that is still to buy (what is on any of their
 * carriers is taken off already, as Fill a carrier counts it). The carrier of
 * `owner`, whose build it is, before another; else the first in the page's
 * order. Where none has the room alone and all of them together have, one load
 * of each. Null with nothing to buy, and where the room does not do or is not
 * known. */
export function carrierLoad(
  table: Pick<HaulTable, 'goods'>,
  known: Pick<HaulAnswer, 'carriers'>,
  owner: string | null = null,
): CarrierLoad | null {
  const buy = mostFirst(
    table.goods
      .filter((one) => one.left > 0 && one.to_buy > 0)
      .map((one) => ({
        symbol: one.symbol,
        name: one.name ?? one.symbol,
        tonnes: one.to_buy,
      })),
  );
  const buy_t = sum(buy);
  const all = known.carriers ?? [];
  if (buy_t === 0 || all.length === 0) return null;
  const rooms = all.map((one, index) => ({
    carrier_id: one.carrier_id,
    name: one.commander_name?.trim()
      ? `${one.commander_name.trim()}'s carrier`
      : carrierLabel(one, index),
    room_t: carrierRoom(one),
    owners: owner !== null && same(one.commander_name, owner),
  }));
  const shown = (one: (typeof rooms)[number]) => ({
    carrier_id: one.carrier_id,
    name: one.name,
    room_t: one.room_t!,
  });
  const answer = (carriers: CarrierLoad['carriers']): CarrierLoad => ({
    carriers,
    only: all.length === 1,
    buy,
    buy_t,
    elsewhere: carriers.length === 1 ? apart(carriers[0].carrier_id) : null,
  });
  /** What is aboard already, and not on the carrier to load: that one's load
   * alone would not finish the build. */
  const apart = (id: string): CarrierLoad['elsewhere'] => {
    const mine = all.find((one) => one.carrier_id === id)!;
    const short = table.goods
      .map((one) => ({
        one,
        tonnes:
          one.left - one.to_buy - Math.min(one.left, onCarrier(one, mine)),
      }))
      .filter((each) => each.tonnes > 0);
    const on = all.flatMap((carrier, index) =>
      carrier !== mine && short.some(({ one }) => onCarrier(one, carrier) > 0)
        ? [rooms[index].name]
        : [],
    );
    return on.length === 0
      ? null
      : {
          tonnes: sum(short),
          on: on.length === 1 ? on[0] : 'your other carriers',
        };
  };
  const enough = rooms.filter(
    (one) => one.room_t !== null && one.room_t >= buy_t,
  );
  const one = enough.find((each) => each.owners) ?? enough[0];
  if (one) return answer([shown(one)]);
  const together = rooms.reduce((total, each) => total + (each.room_t ?? 0), 0);
  return rooms.length > 1 &&
    rooms.every((each) => each.room_t !== null) &&
    together >= buy_t
    ? answer(rooms.map(shown))
    : null;
}

/** "One load of your carrier finishes it. 12 goods, 15,661 t, are still to
 * buy. It has 24,660 t free." The words are the ones for a ship's last trip.
 * What is on another carrier has to come too, and that is said. `it` is what
 * is finished, where the top is about more than one build. */
export function carrierWords(
  load: CarrierLoad | null,
  it = 'it',
): TripWords | null {
  if (!load) return null;
  const { carriers, only, buy, buy_t, elsewhere } = load;
  const room = carriers.reduce((total, one) => total + one.room_t, 0);
  const too = elsewhere
    ? `Bring the ${tonnes(elsewhere.tonnes)} on ${elsewhere.on} too.`
    : undefined;
  return {
    what:
      carriers.length > 1
        ? `One load of each carrier finishes ${it}.`
        : `One load of ${only ? 'your carrier' : carriers[0].name} finishes ${it}.`,
    where: `${stillToBuy(buy, buy_t)}. ${
      carriers.length > 1
        ? `They have ${tonnes(room)} free together.`
        : `It has ${tonnes(room)} free.`
    }${too ? ` ${too}` : ''}`,
    too,
  };
}

/** A ship's next trip in two short sentences. Null when the figures say it
 * better: something is to buy, and it takes more than a trip each. (Then it is
 * said whether one load of a carrier does it: `nextStep`.) */
export function tripWords(next: NextTrip | null): TripWords | null {
  if (!next) return null;
  const { trips, last, buy, buy_t } = next;
  const carriers = trips.flatMap((one) => one.from);
  const [first] = trips;
  const on =
    carriers.length > 1
      ? 'your carriers'
      : first.whose === null
        ? 'your carrier'
        : trips.length === 1 && last
          ? 'their carrier'
          : `${carriers[0]?.carrier ?? first.whose}'s carrier`;
  if (!last)
    return next.aboard ? { what: `All of it is on ${on}.`, where: null } : null;
  const what =
    trips.length > 1
      ? 'One trip each finishes it.'
      : first.whose
        ? `One trip by ${first.whose} finishes it.`
        : 'One trip finishes it.';
  if (next.aboard) return { what, where: `All of it is on ${on}.` };
  const still = stillToBuy(buy, buy_t);
  return {
    what,
    where: carriers.length === 0 ? null : `${still}. The rest is on ${on}.`,
  };
}

export interface NextStep {
  next: NextTrip | null;
  /** One load of a carrier finishes it, and no ship's trip does. */
  carrier: CarrierLoad | null;
  /** What is said of it; null where the figures say it better. */
  words: TripWords | null;
}

/** What to do next for one build: the one rule of the top of Haul and of the
 * front page, so that the two name the same step. A ship's last trip comes
 * first, and then one load of a carrier that finishes it. */
export function nextStep(
  table: Pick<HaulTable, 'goods'>,
  known: Known,
  owner: string | null = null,
): NextStep {
  const next = nextTrip(table, known, owner);
  const trip = tripWords(next);
  const carrier = trip ? null : carrierLoad(table, known, owner);
  return { next, carrier, words: trip ?? carrierWords(carrier) };
}
