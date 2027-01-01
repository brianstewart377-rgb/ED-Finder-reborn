// What Where to buy and a carrier's load say of a station.
import type { HaulOffer } from '$lib/api/client';
import { marketAge } from '$lib/galaxy-map/where-to-buy';
import { fromArrival, lightYears } from './haul';
import type { Leg } from './in-order';

/** "12.4 ly from stop 2": whichever way it is, it says from where. */
export const legText = ({ ly, from }: Leg): string =>
  `${lightYears(ly)} from ${from}`;

/** "12.4 ly from Sol · 1,234 ls from the star" */
export function stationPlace(station: HaulOffer, leg: Leg | null): string {
  return [leg && legText(leg), fromArrival(station.distance_to_arrival_ls)]
    .filter(Boolean)
    .join(' · ');
}

/** "Seen 12 minutes ago", or "Market reported today" */
export const stationAge = ({
  market_updated_at,
  old,
  live,
}: HaulOffer): string => marketAge({ updatedAt: market_updated_at, old, live });
