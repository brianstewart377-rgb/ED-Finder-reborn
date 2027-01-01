/**
 * The names of the nebulae on the map, out of the map library's own file: the one it
 * draws them from, which is in the browser by then. Nothing is copied into ED-Finder.
 *
 * The library's licence (PolyForm Noncommercial 1.0.0) allows that for a noncommercial
 * purpose, and its notice stands under the map. `loadSet` is a member the library keeps
 * for its own use, so this is held to the one version we install (package.json) by
 * ./nebula-names.test.ts: read that when the library is updated.
 */
import type { Label } from './marks/draw';

export async function nebulaNames(): Promise<readonly Label[]> {
  const { nebulae } =
    await import('@elite-dangerous-almanac/galaxy-map/nebulae');
  const { count, names, positions, radii } = await nebulae.loadSet();
  return Array.from({ length: count }, (_, n) => n).flatMap((n) => {
    const words = names[n];
    return words
      ? [
          {
            words,
            radius: radii[n],
            at: [
              positions[n * 3],
              positions[n * 3 + 1],
              positions[n * 3 + 2],
            ] as const,
          },
        ]
      : [];
  });
}
