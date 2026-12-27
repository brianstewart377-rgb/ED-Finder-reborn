// Where a trip can end: the places that buy samples, from its last stop.
import type {
  ExobiologySellingPlaces,
  ExobiologySellingStation,
  RouteStop,
} from '$lib/api/client';
import {
  carrierName,
  carrierStop,
  ownElsewhere,
  sellingStop,
  type SellingCarrier,
} from '$lib/features/exobiology/selling';

export type End = Readonly<{
  /** "The Pipework", or "your carrier AAA-000". */
  name: string;
  system: string;
  /** From the trip's last stop. */
  ly: number;
  stop: RouteStop;
}> &
  (
    | Readonly<{ whose: 'nearest' | 'port'; station: ExobiologySellingStation }>
    | Readonly<{ whose: 'carrier'; carrier: SellingCarrier }>
  );

const atStation = (
  whose: 'nearest' | 'port',
  station: ExobiologySellingStation,
): End => ({
  whose,
  station,
  name: station.name,
  system: station.system.name,
  ly: station.distance_ly,
  stop: sellingStop(station, 'samples'),
});

/** The nearest station, the member's own port and their own carrier, those that
 *  there are, the nearest first. */
export function endsFor(samples: ExobiologySellingPlaces): End[] {
  const { nearest, carrier } = samples;
  const port = ownElsewhere(samples);
  const ends: End[] = [
    ...(nearest ? [atStation('nearest', nearest)] : []),
    ...(port ? [atStation('port', port)] : []),
    ...(carrier
      ? [
          {
            whose: 'carrier' as const,
            carrier,
            name: carrierName(carrier),
            system: carrier.system.name,
            ly: carrier.distance_ly,
            stop: carrierStop(carrier, 'samples'),
          },
        ]
      : []),
  ];
  return ends.sort((a, b) => a.ly - b.ly);
}

/** Further away than this from its last stop, a trip that is to be flown in one
 *  evening does not end there: far out it can be a hundred jumps home. */
export const NEAR_END_LY = 500;

/** The one to end at where nobody is asked: the nearest, and not a carrier that
 *  was asked to jump, for by the end of the evening it is somewhere else. */
export const bestEnd = (ends: readonly End[]): End | null =>
  ends.find((one) => one.whose !== 'carrier' || !one.carrier.jump) ??
  ends[0] ??
  null;
