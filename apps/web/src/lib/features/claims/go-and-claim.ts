// "Go and claim it": the station that sells the claim, then the system, as the
// next two stops in EDMC.
import type { ClaimSeller, RouteStop } from '$lib/api/client';
import type { Id64 } from '$lib/domain/id64';
import { wordsForAStop } from '$lib/features/trips-ahead/trip-ahead';

export interface ClaimStops {
  buy: RouteStop;
  beacon: RouteStop;
}

const BUY = 'Buy the claim at ';

/** Of a list in EDMC: whether a stop buys the claim on this system. Bought at
 *  another station, that is no stop any more. */
export const buysClaimOn =
  (system: Id64) =>
  (stop: RouteStop, then: RouteStop | undefined): boolean =>
    !!stop.put_in &&
    !!stop.words?.startsWith(BUY) &&
    !!then?.put_in &&
    then.system_id64 === system &&
    then.words === beaconStop(system, '').words;

export const beaconStop = (system: Id64, name: string): RouteStop => ({
  system_id64: system,
  system: name,
  words: 'Place the beacon within 24 hours of buying the claim.',
});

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
      `${BUY}${seller.station_name}. The 24 hours start then.`,
    ),
  },
  beacon: beaconStop(system, name),
});
