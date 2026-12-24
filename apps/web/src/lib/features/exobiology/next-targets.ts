// The next exobiology targets, for the front page. The search is one of the
// largest questions the site answers, so the front page never asks it: what
// the member's last search found is kept in this browser instead, the best
// first, with only what that page says of a system. What has been marked Done
// or Skip since is left out when it is shown.
import { get } from 'svelte/store';
import type { ExobiologyTargets } from '$lib/api/client';
import { auth } from '$lib/auth/auth';
import type { Begun } from '$lib/features/last-seen/last-seen';
import type { NextTargets, NextTargetStop } from '$lib/persistence/storage';
import { createNextTargets } from '$lib/persistence/stores';
import {
  shortBody,
  unsampled,
  whatToCheck,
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
          planets: planets.map((planet) => ({
            id: planet.body_id,
            name: shortBody(planet, stop.system.name),
            check: whatToCheck(planet),
            worth_cr: worthTogether(stop, [planet]),
          })),
        };
      }),
  });
}

/** For whom it was, and whether they fly along it. */
export const begunOf = ({ whose, pressed_at }: NextTargets): Begun => ({
  fid: whose ?? null,
  at: pressed_at ?? 0,
  pressed: typeof pressed_at === 'number',
});

/** Something on the list has been pressed: it stays with its commander for
 * longer, on the front page too. */
export function usedNextTargets(at: number): void {
  const kept = nextTargets.latest();
  if (kept) nextTargets.set({ ...kept, pressed_at: at });
}

/** The next stop with a planet that is not marked, holding only those; null
 * when none is left or the search is an old one. */
export function nextTarget(
  kept: NextTargets | null,
  marks: Marks,
  now: Date,
): NextTargetStop | null {
  if (!kept || now.valueOf() - Date.parse(kept.found_at) > OLD_AFTER_MS)
    return null;
  for (const stop of kept.stops) {
    const planets = stop.planets.filter(({ id }) => marks[id] === undefined);
    if (planets.length > 0) return { ...stop, planets };
  }
  return null;
}
