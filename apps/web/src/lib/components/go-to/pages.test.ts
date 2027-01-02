import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAGES, pagesFor, pagesMeant } from './pages';

const source = (path: string) =>
  readFileSync(resolve(process.cwd(), 'src', path), 'utf8');
const names = (typed: string) =>
  pagesMeant(PAGES, typed).map(({ name }) => name);

describe('the pages that "Go to" lists', () => {
  it('are pages of the site, each once', () => {
    for (const { name, href } of PAGES) {
      const [path] = href.split('?');
      expect(
        existsSync(resolve(process.cwd(), `src/routes${path}/+page.svelte`)),
        `${name} at ${href}`,
      ).toBe(true);
    }
    expect(new Set(PAGES.map(({ href }) => href)).size).toBe(PAGES.length);
  });

  it('name the views that Exobiology has', () => {
    const views = [
      ...source('lib/features/exobiology/ExobiologyViews.svelte').matchAll(
        /\{ id: '(\w+)', label: '([\w ]+)' \}/gu,
      ),
    ].map(([, id, label]) => [label, `/exobiology?view=${id}`]);
    expect(
      PAGES.filter(({ href }) => href.startsWith('/exobiology?view=')).map(
        ({ name, href }) => [name, href],
      ),
    ).toEqual(
      // Its first one goes by the page's own name.
      views.map(([label, href]) => [
        label === 'Targets' ? 'Exobiology' : label,
        href,
      ]),
    );
  });

  it('name the other view that Mining has', () => {
    expect(source('lib/features/mining/MiningViews.svelte')).toContain(
      "{ value: 'runs', text: 'My runs' }",
    );
    expect(PAGES.find(({ name }) => name === 'My runs')?.href).toBe(
      '/mining?view=runs',
    );
  });

  it('are only those that whoever is here can open', () => {
    const of = (member: boolean, owner: boolean) =>
      pagesFor({ member, owner }).map(({ name }) => name);
    expect(of(false, false)).toEqual([
      'Now',
      'Find',
      'Map',
      'System',
      'Build',
      'Exobiology',
      'Account',
    ]);
    expect(of(true, false)).toContain('My codex');
    expect(of(true, false)).not.toContain('Members');
    expect(of(true, true)).toContain('Members');
  });

  it.each([
    ['', PAGES.map(({ name }) => name)],
    ['hau', ['Haul', 'Where to buy']],
    ['MY', ['My runs', 'My samples', 'My codex']],
    // By name first, then by another word for it.
    ['f', ['Find', 'Flight log', 'Factions', 'Flown past', 'Now']],
    ['where buy', ['Where to buy']],
    ['bgs', ['Factions']],
    ['  codex ', ['My codex']],
    // In the middle of a word is not meant.
    ['aul', []],
    ['sol', []],
  ])('typed as "%s" are %j', (typed, meant) => {
    expect(names(typed)).toEqual(meant);
  });
});
