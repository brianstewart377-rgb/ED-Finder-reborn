// Where the goods of a shopping list go, as the last stops of the list: the
// building sites that need them, or the carrier that a load is for. A stop with
// nothing to buy. One whose system or number is not known cannot be flown to by
// EDMC, and is left out.
import type {
  HaulBuild,
  HaulCarrierPlace,
  HaulSellersAnswer,
  MyRoute,
  RouteStop,
} from '$lib/api/client';
import { isBringTo } from '$lib/features/route/my-route.svelte';
import { carrierSystem } from './carrier-where';
import { isPlanned } from './planned';

/** The sites that still need something of what is bought, those of one system
 *  after each other. */
export function sitesToBringTo(
  builds: readonly HaulBuild[],
  answer: Pick<HaulSellersAnswer, 'stops'>,
): RouteStop[] {
  const bought = new Set(
    answer.stops.flatMap(({ goods }) => goods.map(({ symbol }) => symbol)),
  );
  const needing = builds.filter(
    (build) =>
      !isPlanned(build) &&
      build.system_id64 &&
      build.system_name &&
      build.site_name &&
      build.needs.goods.some(
        ({ symbol, left }) => left > 0 && bought.has(symbol),
      ),
  );
  const systems = [...new Set(needing.map((build) => build.system_id64))];
  return systems.flatMap((system) =>
    needing
      .filter((build) => build.system_id64 === system)
      .map((build) => ({
        system_id64: build.system_id64!,
        system: build.system_name!,
        market_id: build.market_id,
        station: build.site_name!,
        goods: [],
      })),
  );
}

/** A carrier is docked at under its own number. */
export function carrierToBringTo(
  carrier: HaulCarrierPlace | null | undefined,
): RouteStop[] {
  const system = carrier && carrierSystem(carrier);
  return carrier?.system_id64 && system
    ? [
        {
          system_id64: carrier.system_id64,
          system,
          market_id: Number(carrier.carrier_id),
          station: carrier.callsign,
          goods: [],
        },
      ]
    : [];
}

/** What EDMC has, without the building sites that need nothing more: a site that
 *  is full makes no other list of the one that was sent. */
export function stillNeeded(
  route: MyRoute,
  bringTo: readonly RouteStop[],
): MyRoute {
  const full = (one: RouteStop) =>
    isBringTo(one) &&
    !bringTo.some(({ market_id }) => market_id === one.market_id);
  const stops = route.stops.filter((one) => !full(one));
  return stops.length === route.stops.length
    ? route
    : {
        ...route,
        stops,
        done: route.stops.slice(0, route.done).filter((one) => !full(one))
          .length,
      };
}
