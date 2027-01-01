/**
 * Haul's answer to "Where to buy", handed to the Map page when the member
 * presses Show on map (`$lib/galaxy-map/handed-over.ts`), as Find hands over
 * its results (`../explore/kept-results.ts`).
 */
import {
  all,
  fields,
  finite,
  handedOver,
  named,
  orNull,
  placed,
  text,
} from '$lib/galaxy-map/handed-over';
import type { WhereToBuy } from '$lib/galaxy-map/where-to-buy';
import type { SearchMemory } from './haul';

export type KeptStations = Readonly<{
  /** The account that asked. */
  account: string;
  /** Which search of Haul's it is: a build's market number, or the builds
   *  counted together, or a carrier load. */
  search: string;
  buying: WhereToBuy;
}>;

/** Whether what the tab holds is what this version of the site put there. */
function isKept(value: unknown): value is KeptStations {
  if (!fields(value) || !text(value.account) || !text(value.search))
    return false;
  const { buying } = value;
  return (
    fields(buying) &&
    text(buying.searchedAt) &&
    typeof buying.changed === 'boolean' &&
    orNull(text)(buying.marketsAsOf) &&
    finite(buying.withinLy) &&
    finite(buying.goods) &&
    orNull(named)(buying.build) &&
    orNull(named)(buying.from) &&
    all(buying.left, (one) => text(one.name) && finite(one.tonnes)) &&
    placed(buying.places) &&
    (buying.shopper === undefined || orNull(text)(buying.shopper)) &&
    (buying.then === undefined ||
      all(
        buying.then,
        (one) =>
          text(one.id64) &&
          text(one.name) &&
          orNull(finite)(one.market) &&
          orNull(text)(one.station),
      )) &&
    all(
      buying.stations,
      (one) =>
        finite(one.market) &&
        text(one.name) &&
        text(one.id64) &&
        text(one.system) &&
        finite(one.distanceLy) &&
        (one.leg === undefined ||
          (fields(one.leg) && finite(one.leg.ly) && text(one.leg.from))) &&
        orNull(finite)(one.arrivalLs) &&
        orNull(text)(one.pad) &&
        text(one.updatedAt) &&
        orNull(finite)(one.stop) &&
        orNull(finite)(one.enoughOf) &&
        all(one.goods, (good) => text(good.name) && finite(good.tonnes)),
    )
  );
}

const stations = handedOver('ed-finder:stations-for-map:v1', isKept);

export const keepStations = (
  account: string,
  search: SearchMemory,
  buying: WhereToBuy,
): void => stations.keep({ account, search: String(search), buying });
export const {
  renew: renewStations,
  kept: keptStations,
  take: takeHandedOver,
  forget: forgetStations,
  reload: reloadStations,
} = stations;
