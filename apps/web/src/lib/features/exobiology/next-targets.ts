// The next exobiology targets, for the front page. The search is one of the
// largest questions the site answers, so the front page never asks it: what
// the member's last search found is kept in this browser instead, the best
// first, with only what that page says of a system. What has been marked Done
// or Skip since is left out when it is shown.
import { get } from 'svelte/store';
import type { ExobiologySystemLife, ExobiologyTargets } from '$lib/api/client';
import { auth } from '$lib/auth/auth';
import type { NextTargets, NextTargetStop } from '$lib/persistence/storage';
import { createNextTargets } from '$lib/persistence/stores';
import {
  allWithBonus,
  bestChance,
  farOut,
  shortBody,
  unsampled,
  whatToDo,
  worthTogether,
  type Marks,
} from './exobiology';
import { ofOneSpecies } from './renewed';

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
    ...(found.looking_for.species.length === 1
      ? { species: found.looking_for.species[0].id }
      : {}),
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
              worth_cr:
                stop.evidence === 'known'
                  ? worthTogether(stop, [planet])
                  : allWithBonus([planet]),
              with_bonus_cr: allWithBonus([planet]),
              ...(chance === undefined ? {} : { chance }),
            };
          }),
        };
      }),
  });
}

/** Takes out what they have sampled by now in the system they are in, and what
 * turned out not to be there, as the list itself does (renewed.ts). The system
 * stays, with nothing left in it. */
export function takeOutSampled({
  system,
  planets,
}: ExobiologySystemLife): void {
  const kept = nextTargets.read().value;
  const stop = kept?.stops.find(({ id64 }) => id64 === system.id64);
  if (!kept || !stop) return;
  const left = stop.planets.filter(({ id }) => {
    if (kept.species) return ofOneSpecies(kept.species, id, planets) === null;
    const now = planets.find(({ body_id }) => body_id === id);
    return now?.target && !now.target.sampled_at;
  });
  if (left.length === stop.planets.length) return;
  nextTargets.set({
    ...kept,
    stops: kept.stops.map((one) =>
      one === stop ? { ...one, planets: left } : one,
    ),
  });
}

/** Whether nothing is left in a system of the list: all of it is marked or
 * sampled. */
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
