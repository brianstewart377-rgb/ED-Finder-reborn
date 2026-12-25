// "Go and claim it": the station that sells the claim, then the system, as the
// next two stops in EDMC.
import type { ClaimSeller, MyRoute, RouteStop } from '$lib/api/client';
import type { Id64 } from '$lib/domain/id64';
import {
  asNextStop,
  isNextStop,
  type NextStop,
} from '$lib/features/route/next-stop';
import { wordsForAStop } from '$lib/features/trips-ahead/trip-ahead';

export interface ClaimStops {
  buy: RouteStop;
  beacon: RouteStop;
}

/** The 24 hours to place the beacon begin at the station, so both say it. */
export const claimStops = (
  seller: ClaimSeller,
  system: Id64,
  name: string,
): ClaimStops => ({
  buy: {
    system_id64: seller.system_id64,
    system: seller.system_name ?? `System ${seller.system_id64}`,
    words: wordsForAStop(
      `Buy the claim at ${seller.station_name}. The 24 hours start then.`,
    ),
  },
  beacon: {
    system_id64: system,
    system: name,
    words: 'Place the beacon within 24 hours of buying the claim.',
  },
});

/** Both as the next two, before what is left of a trip that is on its way. */
export function asNextStops(
  route: MyRoute | null,
  { buy, beacon }: ClaimStops,
): NextStop {
  const { replaces, ...then } = asNextStop(route, beacon);
  const trip: MyRoute = {
    ...(route ?? { route_id: '', sent_at: '' }),
    kind: 'trip',
    ...then,
  };
  return { ...asNextStop(trip, buy), replaces };
}

/** Whether EDMC has them next: both, or the system once the claim is bought. */
export const onTheWay = (
  route: MyRoute | null,
  { buy, beacon }: ClaimStops,
): boolean =>
  isNextStop(route, beacon) ||
  (isNextStop(route, buy) &&
    isNextStop({ ...route!, done: route!.done + 1 }, beacon));

/** What becomes of what they sent before, said before it is pressed. */
export function whatOfTheRest(
  route: MyRoute | null,
  replaces: boolean,
): string | null {
  if (replaces) return 'They take the place of the stops you sent before.';
  return route?.kind === 'trip' && route.done < route.stops.length
    ? 'Your trip goes on after them.'
    : null;
}
