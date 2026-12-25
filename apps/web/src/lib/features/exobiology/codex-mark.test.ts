// "Codex: new species" on a planet of a list. The planets are the recorded ones of
// the site's own answer; what is new for whom is put on them here.
import { cleanup, render, screen } from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  ExobiologyNew,
  ExobiologyTarget,
  ExobiologyTargets,
} from '$lib/api/client';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-high-value.json';
import { codexMark, newInWords } from './codex-mark';
import PlanetLines from './PlanetLines.svelte';

afterEach(cleanup);

const every = (recorded as ExobiologyTargets).stops.flatMap(
  ({ targets }) => targets,
);
const ONE = every.find(({ kinds }) => kinds.length === 1)!;
const MANY = every.find(({ kinds }) => kinds.length > 2)!;
const PILOT = { fid: 'F1', commander: 'Test Pilot' };

const lime = { name: 'Lime', hue: 'lime' } as const;
const news = (
  what: ExobiologyNew['what'],
  colour: ExobiologyNew['colour'] = null,
  commander: string | null = null,
): ExobiologyNew => ({ what, colour, commander });

/** The planet with this for the first of its kinds, the second, and so on. */
const withNew = (
  target: ExobiologyTarget,
  ...each: ExobiologyNew[][]
): ExobiologyTarget => ({
  ...target,
  kinds: target.kinds.map((kind, at) => ({
    ...kind,
    new_for_codex: each[at] ?? [],
  })),
});

describe('the mark of a planet', () => {
  it('says a new species, a new colour, or nothing', () => {
    const [name] = ONE.kinds[0].species;
    expect(codexMark(withNew(ONE, [news('species', lime)]))).toEqual({
      text: 'Codex: new species',
      help: `${name} (probably Lime) would be a new species for your codex in this region.`,
    });
    expect(codexMark(withNew(ONE, [news('colour')]))).toEqual({
      text: 'Codex: new colour',
      help: `${name} would be a new colour for your codex in this region.`,
    });
    expect(codexMark(withNew(ONE))).toBeNull();
  });

  it('names each of several, and a new species goes before a new colour', () => {
    const [first, second, third] = MANY.kinds.map(({ species }) => species[0]);
    const mark = codexMark(
      withNew(
        MANY,
        [news('colour', lime)],
        [news('species')],
        [news('species')],
      ),
    );
    expect(mark).toEqual({
      text: 'Codex: new species',
      help: `${second} and ${third} would be new species. ${first} (probably Lime) would be a new colour for your codex in this region.`,
    });
  });

  it('goes by the one who is picked, or by all of theirs together', () => {
    const target = withNew(ONE, [news('species', null, 'F1')]);
    expect(codexMark(target)).toBeNull();
    expect(codexMark(target, PILOT)?.help).toContain(
      'for Test Pilot’s codex in this region',
    );
    expect(codexMark(withNew(ONE, [news('species')]), PILOT)).toBeNull();
  });

  it('has nothing to say of a planet that is done, nor of a list kept from before', () => {
    const done = {
      ...withNew(ONE, [news('species')]),
      sampled_at: '2026-12-20T10:00:00Z',
    };
    expect(codexMark(done)).toBeNull();
    const kept = {
      ...ONE,
      kinds: ONE.kinds.map(({ genus, species, chance }) => ({
        genus,
        species,
        chance,
      })),
    };
    expect(codexMark(kept)).toBeNull();
  });
});

it('says the same of one species in the panel', () => {
  const [find] = ONE.finds;
  expect(newInWords({ ...find, new_for_codex: [news('species')] })).toBe(
    'New species for your codex here',
  );
  expect(
    newInWords({ ...find, new_for_codex: [news('colour', lime, 'F1')] }, PILOT),
  ).toBe('New colour for Test Pilot’s codex here (probably Lime)');
  expect(newInWords({ ...find, new_for_codex: [] })).toBeNull();
  expect(
    newInWords({
      ...find,
      new_for_codex: [news('species')],
      sampled_at: '2026-12-20T10:00:00Z',
    }),
  ).toBeNull();
});

it('stands on the planet’s line, with its reason', async () => {
  render(PlanetLines, {
    planets: [withNew(ONE, [news('species', lime)]), MANY],
    system: 'a system',
    now: new Date('2026-12-25T10:00:00Z'),
  });
  expect(screen.getAllByTestId('codex-mark')).toHaveLength(1);
  expect(
    screen.getByRole('button', { name: /^Codex: new species/u }),
  ).toBeVisible();
  // One line of a page, with no page about it.
  const checked = await axe.run(document.body, {
    rules: { region: { enabled: false } },
  });
  expect(checked.violations).toEqual([]);
});
