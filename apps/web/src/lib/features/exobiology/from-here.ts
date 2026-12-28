// The list of targets as it stands from where the member is now. They fly along
// it, so the list and its order stay as they were found, and the ways to its
// systems are worked out again, as the site does it
// (apps/api/src/edfinder_api/exobiology/ranking.py).
import type { ExobiologyStop, ExobiologyTargets } from '$lib/api/client';
import type { Seen } from '$lib/features/last-seen/last-seen';
import { leg } from './good-order';
import { wasOf } from './what-is-left';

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
      const fromThere = (one: ExobiologyStop) => {
        const minutes = one.minutes + (jumps - one.jumps) * MINUTES_PER_JUMP;
        return {
          ...one,
          jumps,
          distance_ly: Math.round(ly * 10) / 10,
          minutes,
          // The site's own figure, for the time from here: it says the minutes to a
          // tenth, so dividing the pay by those would be up to 1 in 200 out.
          cr_per_hour: (one.cr_per_hour * one.minutes) / minutes,
        };
      };
      const was = wasOf(stop);
      return {
        ...fromThere(stop),
        ...(was === stop ? {} : { was: fromThere(was) }),
      };
    }),
  };
}
