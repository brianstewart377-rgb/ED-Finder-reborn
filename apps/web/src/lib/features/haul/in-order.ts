// The stops of Where to buy in the order they are flown in, for every place that
// shows, numbers or sends them: in Haul, for each of two commanders, for a
// carrier's load, on the map and in EDMC. Where the way begins and ends, and what
// is said of it. The sum itself is shortest-way.ts.
import type {
  HaulCarrier,
  HaulCarrierPlace,
  HaulCommander,
  HaulCommanderHold,
  HaulGood,
  HaulOffer,
  HaulSellersAnswer,
  HaulStop,
  MyRoute,
  RouteStop,
} from '$lib/api/client';
import {
  hasPlace,
  type NoPlace,
  type Seen,
} from '$lib/features/last-seen/last-seen';
import {
  isBringTo,
  isCarrier,
  stopsOf,
} from '$lib/features/route/my-route.svelte';
import { apart, type Place } from '$lib/spatial/apart';
import { carrierToBringTo, isThisList, stillNeeded } from './bring-to';
import { carrierSystem } from './carrier-where';
import { carrierRoom } from './carrier-fit';
import { asOf, isHauler, lightYears, tonnes, tripsText } from './haul';
import { carrierIsOld } from './loads';
import { MOST_STOPS, shortestWay, type StopOnTheWay } from './shortest-way';

/** What is known of who shops, and with what. */
export interface Known {
  /** Where each of them is, as far as it is known, and those of whom it is not;
   * null while that is still being asked. */
  seen: readonly (Seen | NoPlace)[] | null;
  /** The lists in EDMC. */
  lists: readonly MyRoute[];
  commanders: readonly HaulCommander[];
  carriers: readonly HaulCarrierPlace[];
  holds: readonly HaulCommanderHold[];
  /** What is on the carriers and what they can hold, as Haul counts it. */
  rooms?: readonly HaulCarrier[];
  /** What is still to buy of each good now. What has come aboard since the answer
   * takes up room already, and is not to be bought for it again. */
  needs?: readonly Pick<HaulGood, 'symbol' | 'to_buy'>[];
  /** The time, for how old what is known of a carrier is. */
  now?: number;
  /** It is a load for a carrier: where nobody knows where that is, it goes nowhere
   * else for that. */
  load?: boolean;
}

/** The way to a stop from the one before it. */
export interface Leg {
  ly: number;
  /** "stop 2"; of the first "Sol", where they are. Where nobody knows that, it is
   * where the search looked from, which is then no part of the way. */
  from: string;
}

/** Where what is bought goes. */
export interface End {
  /** The stops after the shops: one of the member's carriers, or building sites. */
  bringTo: readonly RouteStop[];
  /** That carrier, where it is known, and whose it is: "Your carrier", or by name. */
  carrier: HaulCarrierPlace | null;
  whose: string;
  /** Why it does not end at their own carrier, or what is not known of the room on
   * it; null where that goes without saying. */
  why: string | null;
  /** The two that they can choose between, by name, and which it is; null where only
   * one is possible. */
  choice: Readonly<{ carrier: string; site: string; atSite: boolean }> | null;
}

export interface InOrder extends End {
  /** The answer, with its stops in that order. */
  answer: HaulSellersAnswer;
  /** What is said of it; null where there is nothing to put in order. */
  words: string | null;
  /** One for each stop, those where it is brought to after the shops; null where
   * one of its two ends is not known, or it is behind them already. */
  legs: readonly (Leg | null)[];
  /** The building sites that need some of it, or the carrier a load is for: what a
   * list in EDMC is known by (isThisList). */
  sites: readonly RouteStop[];
  /** Who shops, by their Frontier ID: the way begins where they are. Null where that
   * is not known. */
  shops: string | null;
}

/** From where the search looked: how far it is there says whether a station is in
 * reach, and nothing of the way from stop to stop. */
export const fromTheSearch = (
  answer: Pick<HaulSellersAnswer, 'near_name' | 'system_name'>,
  station: Pick<HaulOffer, 'distance_ly'>,
): Leg => ({
  ly: station.distance_ly,
  from: answer.near_name ?? answer.system_name ?? 'the build',
});

/** An end, and where that is. */
interface Somewhere extends End {
  /** Null where nobody can say how far it is. */
  place: Place | null;
  name: string | null;
}

const same = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && a.trim() === b?.trim();

/** What is bought at a stop, and where. */
const shop = ({ market_id, goods }: RouteStop): string =>
  `${market_id} ${(goods ?? [])
    .map(({ symbol, tonnes }) => `${symbol} ${tonnes}`)
    .toSorted()
    .join()}`;

/** The list in EDMC that has just these stops, in whatever order: theirs, or else
 * anybody's. One that is flown is never turned round, so its order is theirs. */
function listOf(
  stops: readonly RouteStop[],
  lists: readonly MyRoute[],
  fid: string | null,
): MyRoute | null {
  const key = (all: readonly RouteStop[]) =>
    all
      .filter((stop) => !isBringTo(stop))
      .map(shop)
      .toSorted()
      .join('|');
  return (
    lists
      .filter(({ kind }) => kind === 'buying')
      .toSorted(
        (a, b) => Number(b.commander === fid) - Number(a.commander === fid),
      )
      .find((list) => key(list.stops) === key(stops)) ?? null
  );
}

/** Where a carrier is once they get there: where it is about to jump to, if it is. */
const placeOf = ({ jump, place }: HaulCarrierPlace): Place | null =>
  (jump ? jump.place : place) ?? null;

const carrierAt = (
  stops: readonly RouteStop[],
  carriers: readonly HaulCarrierPlace[],
): HaulCarrierPlace | null =>
  carriers.find(({ carrier_id }) =>
    stops.some(({ market_id }) => market_id === Number(carrier_id)),
  ) ?? null;

const whoseIs = (
  carrier: HaulCarrierPlace | null,
  { commanders }: Known,
): string =>
  commanders.length > 1 && carrier?.commander_name
    ? `${carrier.commander_name}'s carrier`
    : 'Your carrier';

const atCarrier = (
  carrier: HaulCarrierPlace | null,
  bringTo: readonly RouteStop[],
  known: Known,
): Somewhere => {
  const whose = whoseIs(carrier, known);
  const name = commandersName(whose);
  return {
    bringTo,
    carrier,
    whose,
    place: carrier && placeOf(carrier),
    name:
      carrier &&
      (carrier.jump
        ? `${name}, which jumps to ${carrier.jump.system_name ?? `System ${carrier.jump.system_id64}`}`
        : `${name} in ${carrierSystem(carrier)}`),
    why: null,
    choice: null,
  };
};
/** In the middle of a sentence. */
const commandersName = (whose: string): string =>
  whose.replace(/^Your/u, 'your');

/** The tonnes of these stops that are still to buy. */
function stillToBuy(
  stops: HaulSellersAnswer['stops'],
  needs: Known['needs'],
): number {
  const toBuy =
    needs && new Map(needs.map(({ symbol, to_buy }) => [symbol, to_buy]));
  const all = new Map<string, number>();
  for (const { symbol, tonnes } of stops.flatMap(({ goods }) => goods))
    all.set(symbol, (all.get(symbol) ?? 0) + tonnes);
  return [...all].reduce(
    (total, [symbol, amount]) =>
      total + (toBuy ? Math.min(amount, toBuy.get(symbol) ?? 0) : amount),
    0,
  );
}

/** Whether it has room for that, and what is to be said of it. A figure that is not
 * known, or may be out of date, says nothing against it: it is never called full for
 * that. */
function roomFor(
  need: number,
  carrier: HaulCarrierPlace,
  { rooms, now }: Known,
): { full: boolean; says: string | null } {
  const name = carrier.callsign;
  const known = rooms?.find(
    ({ carrier_id }) => carrier_id === carrier.carrier_id,
  );
  const room = known ? carrierRoom(known) : null;
  if (!known || room === null)
    return {
      full: false,
      says: `Haul does not know how much ${name} can hold yet. It learns that when you open Carrier Management in the game while EDMC is running.`,
    };
  if (carrierIsOld(known.read_at, now))
    return {
      full: false,
      says: `${name} had ${tonnes(room)} free, ${asOf(known.read_at!)}. Open Carrier Management in the game to bring this up to date.`,
    };
  return room < need
    ? {
        full: true,
        says: `${name} has no room for ${tonnes(need)}: it has ${tonnes(room)} free.`,
      }
    : { full: false, says: null };
}

/** Where what is bought goes, for the one who shops: the carrier the load is for;
 * else their own, where that is as near as stations were looked for and has room for
 * it, and they have not picked the building sites for this list; else those. */
export function endOf(
  answer: HaulSellersAnswer,
  sites: readonly RouteStop[],
  known: Known,
  who: string | null,
  atSite = false,
): Somewhere {
  const { commanders, carriers } = known;
  const places = answer.places ?? {};
  if (sites.some(isCarrier))
    return atCarrier(carrierAt(sites, carriers), sites, known);
  if (known.load) return atCarrier(null, sites, known);
  const id64 = sites[0]?.system_id64 ?? answer.system_id64;
  const place = (id64 && places[id64]) || null;
  const system = sites[0]?.system ?? answer.system_name;
  const site: Somewhere = {
    bringTo: sites,
    carrier: null,
    whose: 'Your carrier',
    place,
    name:
      sites.length > 1
        ? `the ${sites.length} building sites`
        : place && system
          ? `the build in ${system}`
          : null,
    why: null,
    choice: null,
  };

  const theirs = carriers.filter(
    (carrier) => commanders.length < 2 || same(carrier.commander_name, who),
  );
  const centre = places[answer.near_id64 ?? answer.system_id64 ?? ''];
  const own = theirs.find((carrier) => {
    const there = placeOf(carrier);
    return there && centre && apart(there, centre) <= answer.radius_ly;
  });
  const stop = carrierToBringTo(own);
  if (!own || !stop.length) {
    const [far] = theirs;
    return far && centre
      ? {
          ...site,
          why: placeOf(far)
            ? `${far.callsign} is further off than the ${answer.radius_ly} ly that were searched.`
            : carrierSystem(far)
              ? `We do not know how far off ${carrierSystem(far)} is, where ${far.callsign} is.`
              : `We do not know where ${far.callsign} is.`,
        }
      : site;
  }
  const room = roomFor(stillToBuy(answer.stops, known.needs), own, known);
  if (room.full) return { ...site, why: room.says };
  const choice = sites.length
    ? {
        carrier: own.callsign,
        site:
          sites.length > 1
            ? `${sites.length} building sites`
            : (sites[0].station ?? sites[0].system),
        atSite,
      }
    : null;
  return choice && atSite
    ? { ...site, choice }
    : { ...atCarrier(own, stop, known), why: room.says, choice };
}

/** What a figure of light years says, to the tenth: so the legs that are shown add
 * up to the whole that is shown. */
const tenth = (ly: number): number => Math.round(ly * 10) / 10;

/** Who shops. */
export interface Shopper {
  /** By their Frontier ID; null where it is not said: it is whoever the carrier is
   * of that the load is for, or else `first`. */
  fid: string | null;
  /** The one the page would send the stops to. */
  first: string | null;
  /** Beside the stops it says already how many trips they are. */
  tripsSaid?: boolean;
  /** They have picked the building site as the end of this list. */
  atSite?: boolean;
}

const nameOf = (known: Known, fid: string | null): string | null =>
  known.commanders.find(({ journal_fid }) => journal_fid === fid)
    ?.commander_name ?? null;

/** The same list for another commander ends where theirs goes. */
export const endFor = (
  answer: HaulSellersAnswer,
  sites: readonly RouteStop[],
  known: Known,
  fid: string,
  atSite = false,
): Pick<Somewhere, 'bringTo' | 'name'> =>
  endOf(answer, sites, known, nameOf(known, fid), atSite);

/** The answer with its stops in the order of the shortest way, for the one who
 * shops, and where it ends. `sites`: the building sites that need some of it, or
 * the carrier that a load is for. */
export function inOrder(
  answer: HaulSellersAnswer,
  sites: readonly RouteStop[],
  known: Known,
  { fid, first, tripsSaid = false, atSite = false }: Shopper,
): InOrder {
  const { stops } = answer;
  const { commanders, seen, holds, carriers } = known;
  const places = answer.places ?? {};
  const owner = carrierAt(sites, carriers)?.commander_name;
  const shops =
    fid ??
    commanders.find(({ commander_name }) => same(commander_name, owner))
      ?.journal_fid ??
    first;
  const who = nameOf(known, shops);
  const theirs =
    seen?.find((one) => one.fid === shops) ??
    (seen?.length === 1 && commanders.length < 2 ? seen[0] : null);
  const at = theirs && hasPlace(theirs) && theirs.place ? theirs : null;
  const sent = listOf(stopsOf(answer), known.lists, shops);

  /** What is shown of these stops, in this order, with this end. */
  const shown = (
    order: readonly HaulStop[],
    end: End & { place: Place | null },
    done: number,
  ) => {
    const ends = end.bringTo.map((stop) =>
      isCarrier(stop) ? end.place : (places[stop.system_id64] ?? null),
    );
    const all = [
      ...order.map(({ station }) => places[station.system_id64] ?? null),
      ...ends,
    ];
    const legs = all.map((place, index): Leg | null => {
      if (index > 0) {
        const before = all[index - 1];
        return place && before
          ? { ly: tenth(apart(before, place)), from: `stop ${index}` }
          : null;
      }
      if (done > 0) return null;
      return at && place
        ? { ly: tenth(apart(at.place!, place)), from: at.system.name }
        : order.length
          ? fromTheSearch(answer, order[0].station)
          : null;
    });
    const { bringTo, carrier, whose, why, choice } = end;
    return {
      answer: { ...answer, stops: [...order] },
      bringTo,
      carrier,
      whose,
      why,
      choice,
      legs,
      sites,
      shops,
    };
  };

  if (sent) {
    const inTheirs = (stop: HaulStop) =>
      sent.stops.findIndex(
        ({ market_id }) => market_id === stop.station.market_id,
      );
    const order = stops.toSorted((a, b) => inTheirs(a) - inTheirs(b));
    const end = endOf(answer, sites, known, who, atSite);
    const now = { ...answer, stops: order };
    const list = stillNeeded(sent, sites);
    const bringTo = list.stops.filter(isBringTo);
    const carrier = carrierAt(bringTo, carriers);
    return {
      ...shown(
        order,
        isThisList(sent, now, end.bringTo, sites) && bringTo.length
          ? {
              bringTo,
              carrier,
              whose: whoseIs(carrier, known),
              place: carrier && placeOf(carrier),
              why: null,
              choice: null,
            }
          : // It is flown already: there is nothing to choose.
            { ...end, why: null, choice: null },
        list.done,
      ),
      words: stops.length > 1 ? 'In the order you sent them.' : null,
    };
  }

  const placed = stops.flatMap(({ station, tonnes }): StopOnTheWay[] =>
    places[station.system_id64]
      ? [
          {
            system: station.system_id64,
            place: places[station.system_id64],
            arrival_ls: station.distance_to_arrival_ls ?? null,
            tonnes,
          },
        ]
      : [],
  );
  const end = endOf(answer, sites, known, who, atSite);
  // Kept on this browser from before an answer said where its stations are.
  if (placed.length < stops.length || stops.length > MOST_STOPS)
    return {
      ...shown(stops, end, 0),
      words: stops.length > 1 ? 'Nearest first.' : null,
    };
  const hold =
    holds.find(({ commander_name }) => same(commander_name, who)) ??
    (commanders.length < 2 && holds.length === 1 ? holds[0] : null);
  const hold_t = hold && isHauler(hold.hold_size_t) ? hold.hold_size_t : null;
  const order = shortestWay(placed, {
    from: at?.place ?? null,
    to: end.place,
    hold_t,
  });
  const found = shown(
    order.map((place) => stops[place]),
    end,
    0,
  );
  if (stops.length < 2) return { ...found, words: null };
  const all = stops.reduce((total, stop) => total + stop.tonnes, 0);
  const trips = hold_t && end.place ? Math.ceil(all / hold_t) : 1;
  // From the first stop on, where it is not known where they are. Without a stop
  // where it is brought to, as for a build that is only planned, the way there is no
  // leg that is shown: then no whole is said, as it would be too short.
  const legs = at ? found.legs : found.legs.slice(1);
  const shownToTheEnd = end.bringTo.length > 0 || !end.place;
  const whole =
    shownToTheEnd && legs.every((leg) => leg !== null)
      ? legs.reduce((total, leg) => total + leg!.ly, 0)
      : null;
  return {
    ...found,
    words: [
      'In the order of the shortest way',
      at ? ` from ${at.system.name}` : '',
      end.place && end.name ? ` to ${end.name}` : '',
      whole === null
        ? ''
        : `: ${lightYears(whole)}${at ? '' : ' from stop 1'}${trips > 1 ? ' once through' : ''}`,
      '.',
      trips > 1 && !tripsSaid
        ? ` It takes ${tripsText(trips)} of ${tonnes(hold_t!)}.`
        : '',
      at || !seen
        ? ''
        : ` We do not know where ${theirs && hasPlace(theirs) ? `${theirs.system.name} is` : commanders.length > 1 && who ? `${who} is` : 'you are'}.`,
    ].join(''),
  };
}
