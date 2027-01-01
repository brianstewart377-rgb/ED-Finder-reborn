// The stops of Where to buy in the order they are flown in, for every place that
// shows, numbers or sends them: in Haul, for each of two commanders, for a
// carrier's load, on the map and in EDMC. Where the way begins and ends, and what
// is said of it. The sum itself is shortest-way.ts.
import type {
  HaulCarrierPlace,
  HaulCommander,
  HaulCommanderHold,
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
import { isBringTo, stopsOf } from '$lib/features/route/my-route.svelte';
import { apart, type Place } from '$lib/spatial/apart';
import { carrierSystem } from './carrier-where';
import { isHauler, tonnes, tripsText } from './haul';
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
}

export interface InOrder {
  /** The answer, with its stops in that order. */
  answer: HaulSellersAnswer;
  /** What is said of it; null where there is nothing to put in order. */
  words: string | null;
}

interface Somewhere {
  /** Null where nobody can say how far it is. */
  place: Place | null;
  name: string;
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
): RouteStop[] | null {
  const all = stops.map(shop).toSorted().join('|');
  const sent = lists
    .filter(({ kind }) => kind === 'buying')
    .toSorted(
      (a, b) => Number(b.commander === fid) - Number(a.commander === fid),
    )
    .map((list) => list.stops.filter((stop) => !isBringTo(stop)));
  return (
    sent.find((list) => list.map(shop).toSorted().join('|') === all) ?? null
  );
}

/** Where what is bought goes: on the carrier the load is for; else on the carrier
 * of whoever shops, where that is as near as stations were looked for; else to the
 * building site. */
function endOf(
  answer: HaulSellersAnswer,
  bringTo: readonly RouteStop[],
  { commanders, carriers }: Known,
  who: string | null,
): Somewhere | null {
  const places = answer.places ?? {};
  const whose = (carrier: HaulCarrierPlace): Somewhere | null => {
    const system = carrierSystem(carrier);
    return system
      ? {
          place: carrier.place ?? null,
          name: `${commanders.length > 1 && carrier.commander_name ? `${carrier.commander_name}'s` : 'your'} carrier in ${system}`,
        }
      : null;
  };
  const loaded = carrierOf(bringTo, carriers);
  if (loaded) return whose(loaded);
  const centre = places[answer.near_id64 ?? answer.system_id64 ?? ''];
  const own = carriers.find(
    ({ commander_name, place }) =>
      (commanders.length < 2 || same(commander_name, who)) &&
      place &&
      centre &&
      apart(place, centre) <= answer.radius_ly,
  );
  if (own) return whose(own);
  const site = bringTo.find(({ system_id64 }) => places[system_id64]);
  const id64 = site?.system_id64 ?? answer.system_id64;
  const place = id64 ? places[id64] : null;
  const name = site?.system ?? answer.system_name;
  return place && name ? { place, name: `the build in ${name}` } : null;
}

/** The carrier that is docked at last, where there is one. */
const carrierOf = (
  bringTo: readonly RouteStop[],
  carriers: readonly HaulCarrierPlace[],
): HaulCarrierPlace | null =>
  carriers.find(({ carrier_id }) =>
    bringTo.some(({ market_id }) => market_id === Number(carrier_id)),
  ) ?? null;

/** Who shops. */
export interface Shopper {
  /** By their Frontier ID; null where it is not said: it is whoever the carrier is
   * of that the load is for, or else `first`. */
  fid: string | null;
  /** The one the page would send the stops to. */
  first: string | null;
  /** Beside the stops it says already how many trips they are. */
  tripsSaid?: boolean;
}

/** The answer with its stops in the order of the shortest way, for the one who
 * shops. */
export function inOrder(
  answer: HaulSellersAnswer,
  bringTo: readonly RouteStop[],
  known: Known,
  { fid, first, tripsSaid = false }: Shopper,
): InOrder {
  const { stops } = answer;
  if (stops.length < 2) return { answer, words: null };
  const { commanders, seen, holds, carriers } = known;
  const owner = carrierOf(bringTo, carriers)?.commander_name;
  const shops =
    fid ??
    commanders.find(({ commander_name }) => same(commander_name, owner))
      ?.journal_fid ??
    first;
  const who =
    commanders.find(({ journal_fid }) => journal_fid === shops)
      ?.commander_name ?? null;
  const sent = listOf(stopsOf(answer), known.lists, shops);
  if (sent) {
    const inTheirs = (stop: HaulStop) =>
      sent.findIndex(({ market_id }) => market_id === stop.station.market_id);
    return {
      answer: {
        ...answer,
        stops: stops.toSorted((a, b) => inTheirs(a) - inTheirs(b)),
      },
      words: 'In the order you sent them.',
    };
  }
  const places = answer.places ?? {};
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
  // Kept on this browser from before an answer said where its stations are.
  if (placed.length < stops.length || stops.length > MOST_STOPS)
    return { answer, words: 'Nearest first.' };
  const theirs =
    seen?.find((one) => one.fid === shops) ??
    (seen?.length === 1 && commanders.length < 2 ? seen[0] : null);
  const at = theirs && hasPlace(theirs) && theirs.place ? theirs : null;
  const end = endOf(answer, bringTo, known, who);
  const hold =
    holds.find(({ commander_name }) => same(commander_name, who)) ??
    (commanders.length < 2 && holds.length === 1 ? holds[0] : null);
  const hold_t = hold && isHauler(hold.hold_size_t) ? hold.hold_size_t : null;
  const order = shortestWay(placed, {
    from: at?.place ?? null,
    to: end?.place ?? null,
    hold_t,
  });
  const all = stops.reduce((total, stop) => total + stop.tonnes, 0);
  const trips =
    hold_t && end?.place && !tripsSaid ? Math.ceil(all / hold_t) : 1;
  return {
    answer: { ...answer, stops: order.map((place) => stops[place]) },
    words: [
      'In the order of the shortest way',
      at ? ` from ${at.system.name}` : '',
      end?.place ? ` to ${end.name}` : '',
      trips > 1 ? `, in ${tripsText(trips)} of ${tonnes(hold_t!)}` : '',
      '.',
      at || !seen
        ? ''
        : ` We do not know where ${theirs && hasPlace(theirs) ? `${theirs.system.name} is` : commanders.length > 1 && who ? `${who} is` : 'you are'}.`,
    ].join(''),
  };
}
