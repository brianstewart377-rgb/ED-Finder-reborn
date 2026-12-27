// The next exobiology targets, for the front page. The search is one of the
// largest questions the site answers, so the front page never asks it: what
// the member's last search found is kept in this browser instead, the best
// first, with only what that page says of a system. What has been marked Done
// or Skip since is left out when it is shown.
import { get } from 'svelte/store';
import type { ExobiologyTargets } from '$lib/api/client';
import { auth } from '$lib/auth/auth';
import type { NextTargets, NextTargetStop } from '$lib/persistence/storage';
import { createNextTargets } from '$lib/persistence/stores';
import {
  bestChance,
  farOut,
  shortBody,
  unsampled,
  whatToDo,
  worthTogether,
  type Marks,
} from './exobiology';

/** Enough for an evening. */
const KEPT_STOPS = 20;
/** By then the member is somewhere else. */
const OLD_AFTER_MS = 14 * 86_400_000;

export const nextTargets = createNextTargets(
  () => get(auth).user?.account_id ?? undefined,
);
auth.subscribe(() => nextTargets.hydrate());

export function keepNextTargets(
  found: ExobiologyTargets,
  now: Date,
  /** The commander it was found for, by their Frontier ID. */
  whose: string | null = null,
): void {
  nextTargets.set({
    whose,
    found_at: now.toISOString(),
    start: found.start.name,
    range_ly: found.jump_range_ly,
    stops: found.stops
      .filter((stop) => unsampled(stop).length > 0)
      .slice(0, KEPT_STOPS)
      .map((stop) => {
        const planets = unsampled(stop);
        return {
          id64: stop.system.id64,
          name: stop.system.name,
          jumps: stop.jumps,
          distance_ly: stop.distance_ly,
          place: found.places?.[stop.system.id64] ?? null,
          star: planets[0].star?.star_class ?? null,
          known: stop.evidence === 'known',
          planets: planets.map((planet) => {
            const chance = bestChance([planet])?.chance;
            return {
              id: planet.body_id,
              name: shortBody(planet, stop.system.name),
              check: [
                whatToDo(planet, found.looking_for.species.length > 1),
                ...(farOut(planet) ? [`It is ${farOut(planet)}.`] : []),
              ].join(' '),
              worth_cr: worthTogether(stop, [planet]),
              // As little as the other where it is not as sure as the best.
              there_cr:
                planet.evidence === stop.evidence ? planet.pay_if_there_cr : 0,
              ...(chance === undefined ? {} : { chance }),
            };
          }),
        };
      }),
  });
}

/** Whether nothing is left in a system of the list. */
export const isOver = (
  kept: NextTargets | null,
  marks: Marks,
  system: string,
): boolean =>
  kept?.stops
    .find(({ id64 }) => id64 === system)
    ?.planets.every(({ id }) => marks[id] !== undefined) ?? false;

/** The next stop with a planet that is not marked, holding only those; null
 * when none is left or the search is an old one. `system`: that one, wherever it
 * stands in the list. */
export function nextTarget(
  kept: NextTargets | null,
  marks: Marks,
  now: Date,
  system: string | null = null,
): NextTargetStop | null {
  if (!kept || now.valueOf() - Date.parse(kept.found_at) > OLD_AFTER_MS)
    return null;
  for (const stop of kept.stops) {
    if (system && stop.id64 !== system) continue;
    const planets = stop.planets.filter(({ id }) => marks[id] === undefined);
    if (planets.length > 0) return { ...stop, planets };
  }
  return null;
}
