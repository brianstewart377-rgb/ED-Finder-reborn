// In which order to fly to the stops of Where to buy: THE SUM, and the one place
// it is made. The site gives the stops nearest first from where it looked, which
// says nothing of the way from one to the next.
//
// Every order there is gets looked at, and its whole way is added up as it would
// be flown: to a stop, as often between it and where the goods go as the hold
// asks, and with what is left of the last load on to the next stop. The shortest
// is taken, so it is no guess: five stops have 120 orders.
import { apart, type Place } from '$lib/spatial/apart';

/** As many stops as the site gives at most (STOPS in haul/sellers.py). */
export const MOST_STOPS = 5;
/** A flight in from the star counts as the site weighs it against the way there:
 * 5,000 ls are worth about one jump of a loaded freighter, 10 ly (WORTH_SAVING_LS
 * and FURTHER_FOR_IT_LY in haul/sellers.py). */
export const LS_TO_THE_LY = 500;
/** And one that is not known as just short of a long one (flight_in there). */
const NOT_KNOWN_LS = 10_000;
/** Ways that are as long to the tenth of a light year the page says. Of those the
 * stops stay as they came, so that they do not change places for nothing. */
const AS_LONG_LY = 0.1;

export interface StopOnTheWay {
  /** The system it is in, by its number, and where that is. */
  system: string;
  place: Place;
  /** From the star. */
  arrival_ls: number | null;
  tonnes: number;
}

export interface Around {
  /** Where they are; null where that is not known: the way begins at the first
   * stop then. */
  from: Place | null;
  /** Where the goods go; null where that is not known: it ends at the last. */
  to: Place | null;
  /** What the ship holds; null where that is not known: one load is all. */
  hold_t: number | null;
}

const flightIn = ({ arrival_ls }: StopOnTheWay): number =>
  arrival_ls ?? NOT_KNOWN_LS;

/** The whole way in this order, in light years, a flight in from a star among them. */
export function wayOf(
  stops: readonly StopOnTheWay[],
  { from, to, hold_t }: Around,
): number {
  // With nowhere to bring it nobody can say how far there and back is.
  const hold = to && hold_t ? hold_t : Infinity;
  let way = 0;
  let room = hold;
  let at: Place | null = from;
  let before: StopOnTheWay | null = null;
  for (const stop of stops) {
    if (room === 0) {
      way += apart(at!, to!);
      [at, before, room] = [to, null, hold];
    }
    way += at ? apart(at, stop.place) : 0;
    // From one station to another of the same system nobody goes by the star.
    way +=
      (before?.system === stop.system
        ? Math.abs(flightIn(before) - flightIn(stop))
        : flightIn(stop)) / LS_TO_THE_LY;
    [at, before] = [stop.place, stop];
    if (stop.tonnes <= room) {
      room -= stop.tonnes;
      continue;
    }
    const left = stop.tonnes - room;
    const again = Math.ceil(left / hold);
    way += again * (2 * apart(stop.place, to!) + flightIn(stop) / LS_TO_THE_LY);
    room = again * hold - left;
  }
  return way + (at && to ? apart(at, to) : 0);
}

/** Every order of these, the one they have first. */
function* ordersOf(all: readonly number[]): Generator<number[]> {
  if (all.length === 0) yield [];
  for (const one of all)
    for (const rest of ordersOf(all.filter((other) => other !== one)))
      yield [one, ...rest];
}

/** The stations of each system after one another. */
const areTogether = (stops: readonly StopOnTheWay[]): boolean =>
  new Set(stops.map(({ system }) => system)).size ===
  stops.filter((stop, at) => stop.system !== stops[at - 1]?.system).length;

/** The order to fly them in, as places in `stops`. Of those that are as short as
 * any, one with the stations of each system after one another. With one load there
 * always is one. With more, two of one system can be better apart: one fills the
 * ship, and the other shares a load with the next system. */
export function shortestWay(
  stops: readonly StopOnTheWay[],
  around: Around,
): number[] {
  const asTheyCame = stops.map((_, at) => at);
  if (stops.length < 2 || stops.length > MOST_STOPS) return asTheyCame;
  const ways = [...ordersOf(asTheyCame)].map((order) => {
    const inOrder = order.map((at) => stops[at]);
    return {
      order,
      ly: wayOf(inOrder, around),
      together: areTogether(inOrder),
    };
  });
  const shortest = Math.min(...ways.map(({ ly }) => ly));
  const best = ways.filter(({ ly }) => ly <= shortest + AS_LONG_LY);
  return (best.find(({ together }) => together) ?? best[0]).order;
}
