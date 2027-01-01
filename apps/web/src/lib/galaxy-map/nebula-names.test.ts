// The names of the nebulae come out of the real map library's own file, of the version
// that is installed. IF THIS FAILS AFTER AN UPDATE of the library: it keeps `loadSet` for
// its own use, so look whether it still hands out names and places, and read its licence
// and its notices again before the names are used.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { nebulaNames } from './nebula-names';

const LIBRARY = resolve(
  process.cwd(),
  'node_modules/@elite-dangerous-almanac/galaxy-map',
);

afterEach(() => vi.unstubAllGlobals());

it('reads the names and places that the library draws its nebulae from', async () => {
  const assets = resolve(LIBRARY, 'dist/assets');
  const file = readdirSync(assets).find((name) =>
    /^nebulae-.*\.json$/u.test(name),
  )!;
  const asked = vi.fn(
    async (url: string) =>
      new Response(
        url.includes('nebulae-')
          ? readFileSync(resolve(assets, file), 'utf8')
          : null,
      ),
  );
  vi.stubGlobal('fetch', asked);
  const names = await nebulaNames();
  expect(asked).toHaveBeenCalledOnce();
  // Those without a name are left out.
  expect(names).toHaveLength(190);
  expect(names.every(({ words, radius }) => words && radius > 0)).toBe(true);
  const orion = names.find(({ words }) => words === 'Orion Nebula')!;
  expect(orion.radius).toBe(30);
  expect(orion.at.map(Math.round)).toEqual([594, -432, -1072]);
});

it('is still under the licence that allows it, with its notice under the map', () => {
  const read = (path: string) => readFileSync(path, 'utf8');
  const licence = read(resolve(LIBRARY, 'LICENSE.md'));
  expect(licence).toContain('# PolyForm Noncommercial License 1.0.0');
  const notice = /Required Notice: Copyright \d+ Dark Session/u.exec(licence)!;
  expect(
    read(resolve(process.cwd(), 'src/lib/galaxy-map/GalaxyMap.svelte')),
  ).toContain(notice[0]);
});
