// The list of targets as it stands from where the member is now. They fly along
// it, so the list and its order stay as they were found, and the ways to its
// systems are worked out again, as the site does it
// (apps/api/src/edfinder_api/exobiology/ranking.py).
import type { ExobiologyTargets } from '$lib/api/client';
import type { Seen } from '$lib/features/last-seen/last-seen';
import { leg } from './good-order';

/** "minutes_per_jump" in the site's rules.json. */
export const MINUTES_PER_JUMP = 1.2;

/** The same list, with every distance from here. As it was where it is not
 * known where that is. */
export function fromHere(
  answer: ExobiologyTargets,
  { system, place }: Pick<Seen, 'system' | 'place'>,
): ExobiologyTargets {
  if (!place) return answer;
  return {
    ...answer,
    start: { ...system },
    places: { ...answer.places, [system.id64]: { ...place } },
    stops: answer.stops.map((stop) => {
      const there = answer.places[stop.system.id64];
      if (!there) return stop;
      const { jumps, ly } = leg(place, there, answer.jump_range_ly);
      const minutes = stop.minutes + (jumps - stop.jumps) * MINUTES_PER_JUMP;
      return {
        ...stop,
        jumps,
        distance_ly: Math.round(ly * 10) / 10,
        minutes,
        cr_per_hour: (stop.pay_cr / minutes) * 60,
      };
    }),
  };
}
