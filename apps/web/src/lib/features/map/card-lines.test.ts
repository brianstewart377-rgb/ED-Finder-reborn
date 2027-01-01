// What a system's card says of it. The life is the site's own answer, recorded for the
// journeys; what is changed in it is said here. The journals' answer is made up in the
// shape of the site's, with the real names of that system's bodies.
import { describe, expect, it } from 'vitest';
import type {
  ExobiologyPlanetLife,
  ExobiologySystemLife,
  JournalSystemFirsts,
} from '$lib/api/client';
import system from '../../../../cypress/fixtures/journeys/exobiology-system.json';
import notCounted from '../../../../cypress/fixtures/journeys/exobiology-system-not-counted.json';
import {
  foundLines,
  kindOfPlanet,
  lifeLines,
  shortPlanet,
  type CardLine,
} from './card-lines';

const life = system as unknown as ExobiologySystemLife;
const NAME = life.system.name;
const withPlanet = (
  name: string,
  more: Partial<ExobiologyPlanetLife>,
): ExobiologySystemLife => ({
  ...life,
  planets: life.planets.map((one) =>
    one.body_name === `${NAME} ${name}` ? { ...one, ...more } : one,
  ),
});
const sampled = (fate: 'on_board' | 'sold' | 'lost' | 'gone') => [
  { name: 'Bacterium Aurasus', fate },
];
const TARGET: CardLine = {
  sign: 'target',
  number: 5,
  title: 'Target 5: A 4',
  planet: 'A 4',
  says: [],
  pay: '76 M',
  means: 'on average',
};

describe('the life of a system on its card', () => {
  it('is in the words of the system’s page, a line for each planet', () => {
    const { lines, more, open } = lifeLines([], life);
    expect(lines.map(({ sign, title }) => [sign, title])).toEqual([
      ['life', 'A 4'],
      ['life', 'A 7'],
      ['life', 'A 8'],
    ]);
    expect(lines[0].says).toEqual([
      'Stratum Tectonicas and 6 more',
      '71 M, or 356 M with the bonus',
    ]);
    expect([more, open]).toEqual([0, null]);
  });

  it('puts the view’s own line first, with its number and one pay, and says no planet twice', () => {
    const { lines } = lifeLines([TARGET], life);
    expect(lines.map(({ title }) => title)).toEqual([
      'Target 5: A 4',
      'A 7',
      'A 8',
    ]);
    expect(lines[0]).toEqual({
      ...TARGET,
      says: ['Stratum Tectonicas and 6 more'],
    });
  });

  it('stands with what the view knows where no answer came', () => {
    expect(lifeLines([TARGET], null).lines).toEqual([TARGET]);
  });

  it('says what became of their samples, and has the sign of it', () => {
    const line = (more: Partial<ExobiologyPlanetLife>) =>
      lifeLines([], withPlanet('A 7', more)).lines.find(
        ({ planet }) => planet === 'A 7',
      )!;
    expect(
      line({ sampled: 1, sampled_kinds: sampled('on_board') }),
    ).toMatchObject({
      sign: 'aboard',
      says: expect.arrayContaining([
        'You sampled Bacterium Aurasus: on board',
        '1 of 3 sampled',
      ]),
    });
    expect(line({ sampled_kinds: sampled('lost') }).sign).toBe('lost');
    const done = line({
      done: true,
      sampled: 3,
      sampled_kinds: sampled('sold'),
    });
    expect(done.sign).toBe('sold');
    // Nothing is to be had there any more: no pay is named.
    expect(done.says.join()).not.toContain('bonus');
  });

  it('names the other commander, whose sample is none of the one the page goes by', () => {
    const other = withPlanet('A 7', {
      sampled: 1,
      sampled_kinds: [
        {
          name: 'Bacterium Aurasus',
          fate: 'on_board',
          commander: 'Test Commander Two',
          journal_fid: 'F1000003',
        },
      ],
    });
    const of = (whose: string) =>
      lifeLines([], other, whose).lines.find(({ planet }) => planet === 'A 7')!;
    expect(of('F1000001').says).toContain(
      'Test Commander Two sampled Bacterium Aurasus: on board',
    );
    expect(of('F1000001').sign).toBe('life');
    expect(of('F1000003').says).toContain(
      'You sampled Bacterium Aurasus: on board',
    );
    expect(of('F1000003').sign).toBe('aboard');
  });

  it('has what is still to be done before what is done', () => {
    const done = withPlanet('A 4', {
      done: true,
      sampled_kinds: sampled('sold'),
    });
    expect(lifeLines([], done).lines.map(({ title }) => title)).toEqual([
      'A 7',
      'A 8',
      'A 4',
    ]);
  });

  it('does not say once more that they sold here where a planet says it', () => {
    const sold: CardLine = {
      sign: 'sold',
      title: 'Sampled and sold',
      planet: null,
      says: [],
    };
    const told = withPlanet('A 7', {
      done: true,
      sampled_kinds: sampled('sold'),
    });
    expect(
      lifeLines([sold], told).lines.filter(({ sign }) => sign === 'sold'),
    ).toHaveLength(1);
    expect(lifeLines([sold], life).lines[0]).toEqual(sold);
  });

  it('a sample on board keeps its own name, with how far the planet is done', () => {
    const aboard: CardLine = {
      sign: 'aboard',
      title: 'A 7',
      planet: 'A 7',
      says: ['Bacterium Aurasus, on board, not sold'],
      pay: '5 M',
    };
    const answer = withPlanet('A 7', {
      sampled: 1,
      sampled_kinds: sampled('on_board'),
    });
    expect(lifeLines([aboard], answer).lines[0].says).toEqual([
      'Bacterium Aurasus, on board, not sold',
      '1 of 3 sampled',
    ]);
    // The same planet can be a target for the rest: it does not say so again.
    const both = lifeLines([{ ...TARGET, planet: 'A 7' }, aboard], answer);
    expect(both.lines[0].says).toEqual(['likely Bacterium Aurasus and 2 more']);
    expect(both.lines[1].says).toContain('1 of 3 sampled');
  });

  it('lists six planets, never fewer than the view has signs of, and says how many more', () => {
    const [one] = life.planets;
    const many = {
      ...life,
      planets: Array.from({ length: 9 }, (_, n) => ({
        ...one,
        body_name: `${NAME} B ${n + 1}`,
      })),
    };
    const shown = lifeLines([TARGET], many);
    expect(shown.lines).toHaveLength(6);
    expect(shown.more).toBe(4);
  });

  it('says where nobody has counted the life', () => {
    expect(
      lifeLines([], notCounted as unknown as ExobiologySystemLife).open,
    ).toBe('Nobody has counted the life on 3 and 4.');
  });
});

type Body = JournalSystemFirsts['bodies'][number];
const at = '2026-12-20T20:00:00Z';
const body = (name: string, more: Partial<Body> = {}): Body => ({
  frontier_body_id: name,
  body_name: `${NAME} ${name}`,
  star_or_planet: true,
  discovered: { state: 'already', scanned_at: at },
  mapped: null,
  walked: null,
  done: { scanned: true, mapped: false, landed: false, sampled: [] },
  ...more,
});
const first = { discovered: { state: 'first' as const, scanned_at: at } };
const worth = (adds_cr: number, planet_class = 'Water world') => ({
  worth_mapping: { planet_class, terraformable: true, adds_cr },
});
const history = (
  bodies: Body[],
  more: Partial<JournalSystemFirsts> = {},
): JournalSystemFirsts => ({
  system_id64: life.system.id64,
  visits: 1,
  first_visited_at: at,
  last_visited_at: at,
  by_commander: [],
  every_body_scanned: false,
  bodies,
  ...more,
});

describe('what they found in a system, on its card', () => {
  it('counts what they found first among what they scanned, and no belt', () => {
    const belt = body('A Belt Cluster 1', { ...first, star_or_planet: false });
    expect(
      foundLines(
        [],
        history([body('A', first), body('A 1', first), body('A 2'), belt]),
        NAME,
      ).lines,
    ).toEqual([
      {
        sign: 'first',
        title: 'Found first by you',
        planet: null,
        says: ['2 of the 3 bodies you scanned'],
      },
    ]);
    const all = foundLines(
      [],
      history(
        [
          body('A', first),
          body('A 1', {
            ...first,
            mapped: { state: 'first', scanned_at: at },
            walked: { state: 'first', scanned_at: at },
          }),
        ],
        { every_body_scanned: true },
      ),
      NAME,
    ).lines;
    expect(all[0].says).toEqual([
      'All 2 bodies you scanned',
      'Mapped first by you: 1 planet',
      'Walked on first by you: 1 planet',
    ]);
    expect(all[1].title).toBe('Every body scanned by you');
  });

  it('names what is worth a map, the best paid first, as what the map adds', () => {
    const { lines, more } = foundLines(
      [],
      history([
        body('A 2', worth(2_100_000, 'High metal content body')),
        body('A 1', worth(2_812_345)),
        body('A 3'),
      ]),
      NAME,
    );
    expect(lines).toEqual([
      {
        sign: 'map-it',
        title: 'A 1',
        planet: 'A 1',
        says: [
          'Water world, can be terraformed',
          'Not mapped when you scanned it',
        ],
        pay: '2.8 M',
        means: 'for the map',
      },
      expect.objectContaining({ title: 'A 2', pay: '2.1 M' }),
    ]);
    expect(lines[1].says[0]).toBe(
      'High metal content world, can be terraformed',
    );
    expect(more).toBe(0);
  });

  it('has the view’s own lines until their journals answer, and what is not finished after', () => {
    const left: CardLine = {
      sign: 'unfinished',
      title: '3 of 11 bodies left to find',
      planet: null,
      says: [],
    };
    const toMap: CardLine = {
      sign: 'map-it',
      title: 'A 1',
      planet: 'A 1',
      says: [],
    };
    expect(foundLines([toMap, left], null, NAME).lines).toEqual([toMap, left]);
    const now = foundLines(
      [toMap, left],
      history([body('A 1', worth(2_812_345))]),
      NAME,
    ).lines;
    expect(now.map(({ sign }) => sign)).toEqual(['unfinished', 'map-it']);
    // They finished it since.
    expect(
      foundLines([left], history([], { every_body_scanned: true }), NAME).lines,
    ).toEqual([
      expect.objectContaining({ title: 'Every body scanned by you' }),
    ]);
  });

  it('says nothing of a system where they found nothing first', () => {
    expect(foundLines([], history([body('A')]), NAME).lines).toEqual([]);
  });
});

it('the game’s word for a planet and the page’s for where it is are made short', () => {
  expect(kindOfPlanet('Earthlike body')).toBe('Earth-like world');
  expect(kindOfPlanet('Ammonia world')).toBe('Ammonia world');
  expect(shortPlanet('Planet D 4')).toBe('D 4');
  expect(shortPlanet('planet not named in your journals')).toBeNull();
});
