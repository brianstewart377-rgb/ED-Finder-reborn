// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The galaxy map's library is by far the heaviest thing on the site. Only the
// Map tab may load it: this follows every import of a page, those made later
// as well as those made at once, and looks for it.
const SRC = path.resolve(process.cwd(), 'src');
const LIBRARY = '@elite-dangerous-almanac/galaxy-map';

/** The file an import names, or null for a package's own. */
function fileOf(name: string, from: string): string | null {
  const base = name.startsWith('$lib/')
    ? path.join(SRC, 'lib', name.slice('$lib/'.length))
    : name.startsWith('.')
      ? path.resolve(path.dirname(from), name)
      : null;
  if (!base) return null;
  const found = [base, `${base}.ts`, `${base}/index.ts`].find((file) =>
    /\.(ts|svelte)$/u.test(file) ? existsSync(file) : false,
  );
  if (!found && !/\.(css|json|svg)$/u.test(base))
    throw new Error(`${from} imports ${name}, which this test cannot find`);
  return found ?? null;
}

function everythingLoadedBy(page: string): Set<string> {
  const seen = new Set<string>();
  const todo = [path.join(SRC, page)];
  for (let file = todo.pop(); file; file = todo.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    // A type is gone from what the browser gets.
    const code = readFileSync(file, 'utf8').replace(
      /^\s*(?:import|export) type [^;]*;/gmu,
      '',
    );
    for (const [, one, other] of code.matchAll(
      /(?:from|import)\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]/gu,
    )) {
      const name = one ?? other;
      const next = fileOf(name, file);
      if (next) todo.push(next);
      else seen.add(name);
    }
  }
  return seen;
}

describe('the galaxy map’s library', () => {
  it('is loaded by the Map tab', () => {
    expect(everythingLoadedBy('routes/map/+page.svelte')).toContain(LIBRARY);
  });

  it.each([
    'routes/find/+page.svelte',
    'routes/+layout.svelte',
    'routes/+page.svelte',
    'routes/system/+page.svelte',
    'routes/build/+page.svelte',
    'routes/build/plan/+page.svelte',
    'routes/build/haul/+page.svelte',
  ])('is not loaded by %s, at once or later', (page) => {
    const loaded = everythingLoadedBy(page);
    // It did follow the page's imports.
    expect(loaded.size).toBeGreaterThan(10);
    expect([...loaded].filter((one) => one.includes(LIBRARY))).toEqual([]);
    expect(
      [...loaded].filter((one) => one.endsWith('GalaxyMap.svelte')),
    ).toEqual([]);
  });
});
