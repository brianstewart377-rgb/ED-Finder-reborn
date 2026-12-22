/**
 * Stops with their numbers on the galaxy map, whoever hands them over: Haul's
 * "Where to buy" (`./where-to-buy.ts`) and the Exobiology page's targets
 * (`./exo-targets.ts`). Kept apart from the map itself, as `./map-content.ts`
 * is.
 */
import { asset } from '$app/paths';
import {
  chosenFromFind,
  type MapIcon,
  type MapSystem,
  type Rgb,
} from './map-content';

/** Where each system is, by its number. */
export type Places = Readonly<
  Record<string, Readonly<{ x: number; y: number; z: number }>>
>;

type Named = Readonly<{ id64: string; name: string }>;

/** A picture of ours over a system. The map takes files, and nothing that is
 *  written into the page itself. */
export const picture = (file: string, color: Rgb): MapIcon => ({
  url: asset(`/assets/map/${file}.svg`),
  color,
});

/** A system of the answer, or null when nobody knows where it is. */
export function placeAmong(
  places: Places,
  { id64, name }: Named,
): MapSystem | null {
  return chosenFromFind({ id64, name, coords: places[id64] });
}

/** Those of them that have a place, each system once, in their order. */
export function systemsAmong(
  places: Places,
  named: readonly Named[],
): MapSystem[] {
  const found = new Map<string, MapSystem>();
  for (const one of named) {
    const system = placeAmong(places, one);
    if (system) found.set(system.id64, system);
  }
  return [...found.values()];
}
