// The next exobiology targets, for the front page. The search is one of the
// largest questions the site answers, so what the last one found is kept in this
// browser, the best first, with only what the Exobiology page says of a system. What
// has been marked Done or Skip since is left out when it is shown. While somebody
// explores, the front page looks again by itself (home/from-where-they-are.svelte.ts).
import { get } from 'svelte/store';
import type {
  ExobiologyStop,
  ExobiologySystemLife,
  ExobiologyTarget,
  ExobiologyTargets,
} from '$lib/api/client';
import { auth } from '$lib/auth/auth';
import type { NextTargets, NextTargetStop } from '$lib/persistence/storage';
import { createNextTargets } from '$lib/persistence/stores';
import {
  allWithBonus,
  bestChance,
  farOut,
  openPlanets,
  shortBody,
  unsampled,
  whatToDo,
  worthTogether,
  type Marks,
} from './exobiology';
import { codexMark, type Whose } from './codex-mark';
import { pressedIt } from './last-search';
import { isWorthALanding } from './poor-ones';
import { ofOneSpecies } from './renewed';
import { bestFirst, SURE, withOnly } from './what-is-left';

/** Enough for an evening. */
const KEPT_STOPS = 20;
/** By then the member is somewhere else. */
const OLD_AFTER_MS = 14 * 86_400_000;

export const nextTargets = createNextTargets(
  () => get(auth).user?.account_id ?? undefined,
);
auth.subscribe(() => nextTargets.hydrate());

/** A system with these planets, as the front page has it. `named`: what may live
 * there is one of several species. */
export function asKept(
  {
    system,
    evidence,
    main_star,
  }: Pick<ExobiologyStop, 'system' | 'evidence' | 'main_star'>,
  planets: readonly ExobiologyTarget[],
  named: boolean,
  /** They want what is new for the codex: the chance of it is what they fly for. */
  onlyNew = false,
): Pick<
  NextTargetStop,
  'id64' | 'name' | 'star' | 'main_star' | 'known' | 'planets'
> {
  const known = evidence === 'known';
  return {
    id64: system.id64,
    name: system.name,
    star: planets[0].star?.star_class ?? null,
    ...(main_star ? { main_star } : {}),
    known,
    planets: planets.map((planet) => {
      const chance = bestChance([planet])?.chance;
      return {
        id: planet.body_id,
        name: shortBody(planet, system.name),
        check: [
          whatToDo(planet, named),
          ...(farOut(planet) ? [`It is ${farOut(planet)}.`] : []),
        ].join(' '),
        worth_cr: known
          ? worthTogether({ evidence }, [planet])
          : allWithBonus([planet]),
        with_bonus_cr: allWithBonus([planet]),
        genera: planet.kinds.map(({ genus }) => genus),
        ...(chance === undefined ? {} : { chance }),
        ...(onlyNew || isWorthALanding(planet)
          ? { worth_landing: true as const }
          : {}),
      };
    }),
  };
}

export function keepNextTargets(
  found: ExobiologyTargets,
  now: Date,
  /** The commander it was found for, by their Frontier ID. */
  whose: string | null = null,
): void {
  const before = nextTargets.read().value;
  const found_at = now.toISOString();
  nextTargets.set({
    whose,
    found_at,
    // The same list, with less in it by now.
    ...(before?.used_at && before.found_at === found_at
      ? { used_at: before.used_at }
      : {}),
    start: found.start.name,
    range_ly: found.jump_range_ly,
    ...(found.looking_for.species.length === 1
      ? { species: found.looking_for.species[0].id }
      : {}),
    stops: found.stops
      .filter((stop) => unsampled(stop).length > 0)
      .slice(0, KEPT_STOPS)
      .map((stop) => ({
        ...asKept(
          stop,
          unsampled(stop),
          found.looking_for.species.length > 1,
          found.only_new,
        ),
        jumps: stop.jumps,
        distance_ly: stop.distance_ly,
        place: found.places?.[stop.system.id64] ?? null,
      })),
  });
}

/** The same, in the order that the Exobiology page has them in, and less what is
 * marked. `order`: that order, where the page has it already. */
export function keepBestFirst(
  answer: ExobiologyTargets,
  marks: Marks,
  now: Date,
  whose: string | null,
  order: readonly string[] = bestFirst(
    answer.stops.map((stop) => ({ stop, open: openPlanets(stop, marks) })),
    marks,
    answer.start.id64,
  ),
): void {
  const byId = new Map(answer.stops.map((one) => [one.system.id64, one]));
  keepNextTargets(
    {
      ...answer,
      stops: order.map((id64) => {
        const stop = byId.get(id64)!;
        return withOnly(stop, openPlanets(stop, marks));
      }),
    },
    now,
    whose,
  );
}

/** Written down again after this long: every press is one. */
const USED_AGAIN_MS = 5 * 60_000;
/** They are flying along the list: it is not changed for another by itself. */
export function useTargets(): void {
  pressedIt();
  const kept = nextTargets.read().value;
  const now = Date.now();
  if (kept && !(now - Date.parse(kept.used_at ?? '') < USED_AGAIN_MS))
    nextTargets.set({ ...kept, used_at: new Date(now).toISOString() });
}

/** The planets of one system where something well paid is left for who is there now, the
 * best first, as a stop of the list. Null where there are none, and where people live: the
 * first-time bonus is gone there. */
export function targetHere(
  { system, lived_in: livedIn, planets: all }: ExobiologySystemLife,
  marks: Marks,
  place: NextTargetStop['place'],
  {
    species,
    newFor,
    onlyGood = false,
  }: Readonly<{
    /** The one species that they look for. */
    species?: string | null;
    /** They want only what is new in a codex. The chance of it is what they fly for. */
    newFor?: Readonly<{ whose: Whose | null }>;
    /** Only those that are worth a landing before any other target: not where they would
     * most likely find nothing, or nobody knows how likely it is. */
    onlyGood?: boolean;
  }> = {},
): NextTargetStop | null {
  if (livedIn) return null;
  const isGood = (one: ExobiologyTarget) =>
    newFor !== undefined || isWorthALanding(one);
  const planets = all
    .flatMap(({ target }) => target ?? [])
    .filter(
      (one) =>
        !one.sampled_at &&
        marks[one.body_id] === undefined &&
        (!species || ofOneSpecies(species, one.body_id, all) === null) &&
        (!newFor || codexMark(one, newFor.whose) !== null) &&
        (!onlyGood || isGood(one)),
    )
    .toSorted((one, other) => other.pay_cr - one.pay_cr);
  const evidence = SURE.find((sure) =>
    planets.some((planet) => planet.evidence === sure),
  );
  return evidence
    ? {
        ...asKept({ system, evidence }, planets, true),
        jumps: 0,
        distance_ly: 0,
        place,
      }
    : null;
}

/** Whether there was something for them in this system, and they have sampled or
 * marked all of it. */
export const isOverHere = (
  { planets }: ExobiologySystemLife,
  marks: Marks,
): boolean => {
  const targets = planets.flatMap(({ target }) => target ?? []);
  return (
    targets.length > 0 &&
    targets.every(
      ({ body_id, sampled_at }) => sampled_at || marks[body_id] !== undefined,
    )
  );
};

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

/** All the stops with a planet that is not marked, each holding only those: none
 * where the search is an old one. */
export const stopsLeft = (
  kept: NextTargets | null,
  marks: Marks,
  now: Date,
): NextTargetStop[] =>
  !kept || now.valueOf() - Date.parse(kept.found_at) > OLD_AFTER_MS
    ? []
    : kept.stops.flatMap((stop) => {
        const planets = stop.planets.filter(
          ({ id }) => marks[id] === undefined,
        );
        return planets.length > 0 ? [{ ...stop, planets }] : [];
      });

/** The next stop with a planet that is not marked, holding only those; null
 * when none is left or the search is an old one. `system`: that one, wherever it
 * stands in the list. */
export function nextTarget(
  kept: NextTargets | null,
  marks: Marks,
  now: Date,
  system: string | null = null,
): NextTargetStop | null {
  const left = stopsLeft(kept, marks, now);
  return (system ? left.find(({ id64 }) => id64 === system) : left[0]) ?? null;
}
