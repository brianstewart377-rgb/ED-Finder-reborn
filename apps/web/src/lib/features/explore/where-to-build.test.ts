import { describe, expect, it } from 'vitest';
import type { EconomyName, WhereToBuild } from '$lib/api/client';
import { hd52057, recordedSystemEconomies } from './economy-fixtures';
import {
  bodyTitle,
  cleanerWords,
  couldShare,
  marketOf,
  rowsOf,
  strengthOf,
  takenNow,
  whyWords,
  type Row,
  type Taken,
} from './where-to-build';

// HD 52057: a port at body 6 starts with four economies at once; 7 is clean, and 16 i
// is clean, rocky and terraformable, with the most room.
const { where } = hd52057();
const HD = 'HD 52057';
const idOf = (short: string): string =>
  where.bodies.find(({ name }) => name === `${HD} ${short}`)!.id;
const bodyOf = (short: string) =>
  where.bodies.find(({ id }) => id === idOf(short))!;
const use = (economy: EconomyName, short: string): Taken => ({
  economy,
  body: idOf(short),
});
/** Which body each economy is given: "Refinery: 16 i". */
const given = (rows: readonly Row[]) =>
  Object.fromEntries(
    rows.map(({ economy, body }) => [economy, body?.name.slice(HD.length + 1)]),
  );
const rowOf = (rows: readonly Row[], economy: EconomyName): Row =>
  rows.find((row) => row.economy === economy)!;

describe('which body each economy is built on', () => {
  it('names no body twice, though one comes first for four of the seven', () => {
    const firsts = where.economies.map(({ places }) => places[0].body);
    expect(new Set(firsts).size).toBeLessThan(firsts.length - 2);
    for (const answer of [
      where,
      recordedSystemEconomies('sol-economies.json').where,
    ]) {
      const bodies = rowsOf(answer, []).map(({ body }) => body?.id);
      expect(bodies).toHaveLength(7);
      expect(new Set(bodies).size).toBe(7);
    }
  });

  it('gives a body to what it suits, and never to one that wants only its room', () => {
    const rows = rowsOf(where, []);
    expect(given(rows)).toMatchObject({
      Refinery: '16 i',
      Extraction: '7',
      Agriculture: '14 g',
    });
    // By its room 16 i is the first for these two as well.
    for (const economy of ['Industrial', 'Military'] as const) {
      const row = rowOf(rows, economy);
      expect(row.of.places[0].body).toBe(idOf('16 i'));
      expect(row.body?.id).not.toBe(idOf('16 i'));
    }
    // Two are as good for High Tech and for Tourism: one each.
    expect([given(rows).HighTech, given(rows).Tourism].toSorted()).toEqual([
      '6',
      '9',
    ]);
  });

  it('gives a body to the economy that would lose most without it', () => {
    // Agriculture comes first at 16 i too, and is told so.
    expect(rowOf(rowsOf(where, []), 'Refinery').alsoGoodFor).toEqual([
      'Agriculture',
    ]);
    // Nor is 7 a said to be good for Refinery, which has a better one.
    expect(rowOf(rowsOf(where, []), 'Military').alsoGoodFor).toEqual([]);
    // With 16 i given to farms, the next Refinery is a small one.
    const other = rowOf(
      rowsOf(where, [use('Agriculture', '16 i')]),
      'Refinery',
    );
    expect(other.place!.up_to).toBeLessThan(
      rowOf(rowsOf(where, []), 'Refinery').place!.up_to / 2,
    );
  });

  it('lets the economy that was looked for choose first', () => {
    for (const economy of ['Agriculture', 'Military', 'Tourism'] as const) {
      const row = rowOf(rowsOf(where, [], economy), economy);
      expect(row.body?.id).toBe(row.of.places[0].body);
    }
    expect(given(rowsOf(where, [], 'Military')).Refinery).not.toBe('16 i');
  });

  it('works the others out again without a body that is in use, which stands first', () => {
    const rows = rowsOf(where, [use('Extraction', '6')]);
    expect(rows[0].economy).toBe('Extraction');
    expect(rows[0].taken).toEqual(use('Extraction', '6'));
    expect(rows.slice(1).some(({ body }) => body?.id === idOf('6'))).toBe(
      false,
    );
    // 7 was Extraction's, and is free now.
    expect(given(rows)).toMatchObject({ HighTech: '9', Industrial: '7' });
  });

  it('leaves two economies at one body where they were put there on purpose', () => {
    const rows = rowsOf(where, [use('HighTech', '6'), use('Tourism', '6')]);
    expect(rows.slice(0, 2).map(({ shares }) => shares)).toEqual([
      ['Tourism'],
      ['HighTech'],
    ]);
  });

  it('says where nothing good is left, and where nothing is', () => {
    // Every good place for it is in use for something else.
    const good = where.economies
      .find(({ economy }) => economy === 'Extraction')!
      .places.filter((place) => place.good);
    const taken = good.map(({ body }): Taken => ({
      economy: 'Refinery',
      body,
    }));
    const row = rowOf(rowsOf(where, taken), 'Extraction');
    expect(row.place?.good).toBe(false);
    const all = where.bodies.map(({ id }): Taken => ({
      economy: 'Refinery',
      body: id,
    }));
    const none = rowsOf(where, all);
    expect(rowOf(none, 'Extraction').body).toBeNull();
    expect(
      rowsOf(recordedSystemEconomies('lp-634-1/economies.json').where, []).map(
        (one, _at, rows) => couldShare(one, rows)?.with ?? 'its own',
      ),
    ).toEqual(['its own', ...Array(6).fill(['Industrial'])]);
    expect(rowOf(rowsOf(where, all), 'Refinery').alsoAt).toHaveLength(
      where.bodies.length - 1,
    );
  });

  it('takes what was chosen here before what the plan or a port says', () => {
    const has: Taken[] = [
      { ...use('Refinery', '16 i'), from: 'port' },
      { ...use('Extraction', '7'), from: 'plan' },
    ];
    expect(takenNow(has, {})).toEqual(has);
    expect(
      takenNow(has, {
        Extraction: idOf('6'),
        Refinery: '',
        Tourism: idOf('9'),
      }),
    ).toEqual([use('Extraction', '6'), use('Tourism', '9')]);
  });
});

describe('what a market will be like', () => {
  it('is clean, has one more, or is mixed; Terraforming sells nothing', () => {
    expect(marketOf(bodyOf('16 i'), 'Refinery', 9.8)).toMatchObject({
      kind: 'clean',
      words: 'Clean',
    });
    expect(marketOf(bodyOf('16 i'), 'Agriculture', 8.4).words).toBe(
      'Also Refinery',
    );
    const mixed = marketOf(bodyOf('6'), 'Extraction', 11.4);
    expect(mixed).toMatchObject({
      kind: 'mixed',
      words: 'Mixed: also Agriculture and Industrial',
    });
    // The tooltip has them all, and what they do.
    expect(mixed.help).toMatch(/Terraforming 100%, wanted or not/u);
    expect(mixed.help).toContain(
      'Your Extraction goods are on sale all the same',
    );
    // It starts ahead of both, so that is so from the first day.
    expect(mixed.help).not.toContain('Once its ground is filled');
    expect(mixed.help).toContain('Goods of the weaker ones may be missing');
    const words = JSON.stringify(mixed);
    expect(words).not.toMatch(/third or lower|second|not sure/u);
  });

  it('promises no goods of an economy that stays behind two others', () => {
    // At 6 a port starts with Extraction 180% and two at 140%.
    expect(marketOf(bodyOf('6'), 'Military', 0.8).help).toContain(
      'Military stays weaker than these',
    );
    expect(marketOf(bodyOf('6'), 'Military', 1.6).help).toContain(
      'on sale all the same',
    );
  });

  it('promises goods only once the ground is filled, where two others start ahead', () => {
    // 15 a starts a port with Extraction 180%, and Industrial and Refinery level.
    const { help } = marketOf(bodyOf('15 a'), 'Industrial', 5);
    expect(help).toContain(
      'Once its ground is filled, your Industrial goods are on sale all the same',
    );
    // With one other alone it is second from its first build.
    expect(marketOf(bodyOf('16 i'), 'Agriculture', 8.4).help).toContain(
      'Your Agriculture goods are on sale all the same',
    );
  });

  it('knows the port that starts with one economy alone, where there is one', () => {
    const mixed = marketOf(bodyOf('6'), 'HighTech', 9.6);
    expect(cleanerWords('HighTech', mixed)).toContain('Scientific outpost');
    expect(cleanerWords('Tourism', mixed)).toBeNull();
    expect(
      cleanerWords('HighTech', marketOf(bodyOf('7'), 'HighTech', 4)),
    ).toBeNull();
  });
});

describe('why a body, and how strong', () => {
  const why = (economy: EconomyName, taken: Taken[] = []) =>
    whyWords(rowOf(rowsOf(where, taken), economy));

  it('names what helps, or what a port starts as, or says it is only the room', () => {
    expect(why('Refinery')).toBe(
      'A port here starts as Refinery, room for 7 or more',
    );
    expect(why('HighTech')).toBe(
      'Geology and life help each build, room for 6',
    );
    expect(why('Agriculture', [use('Agriculture', '16 i')])).toMatch(
      /^Terraformable ground helps each build/u,
    );
    expect(why('Industrial', [use('Industrial', '7')])).toBe(
      'Chosen only for its room for 5',
    );
  });

  it('says nothing of room where a body has no ground', () => {
    // LHS 1047: nothing to land on. Its star is picked for Extraction.
    const lhs = recordedSystemEconomies('lhs-1047-economies.json').where;
    const star = lhs.bodies.find(({ kind }) => kind === 'other_star')!;
    const rows = rowsOf(lhs, [{ economy: 'Extraction', body: star.id }]);
    expect(whyWords(rowOf(rows, 'Extraction'))).toBe(
      'Nothing here helps it, orbit only',
    );
  });

  it('puts a word to the strength, and has the figures behind it', () => {
    const rows = rowsOf(where, [use('Extraction', '7')]);
    const strength = strengthOf(
      rowOf(rows, 'Extraction'),
      (id) => `body ${id}`,
    )!;
    expect(strength.word).toBe('Strong');
    expect(strength.help).toContain('740%');
    // The biggest number any body could reach, and which one.
    expect(strength.help).toContain(`body ${idOf('6')} could reach 999%`);
    expect(strengthOf(rowOf(rows, 'Refinery'), String)!.help).not.toContain(
      'could reach',
    );
    expect(strengthOf(rowOf(rows, 'Military'), String)!.word).toBe('Weak');
  });

  it('calls a body a planet, a moon or a star, and one with a name by its name', () => {
    expect(
      ['7', '7 a', '16'].map((short) => bodyTitle(bodyOf(short), HD)),
    ).toEqual(['Planet 7', 'Moon 7 a', 'Star 16']);
    const sol = recordedSystemEconomies('sol-economies.json').where;
    expect(
      bodyTitle(
        sol.bodies.find(({ name }) => name === 'Ganymede')!,
        'Sol',
      ),
    ).toBe('Ganymede');
  });
});

it('hands bodies out in no time in the biggest system there is', () => {
  // Three times HD 52057's bodies, which has 51.
  const many: WhereToBuild = {
    ...where,
    bodies: [0, 1, 2].flatMap((n) =>
      where.bodies.map((one) => ({ ...one, id: `${n}${one.id}` })),
    ),
    economies: where.economies.map((one) => ({
      ...one,
      places: one.places.flatMap((place) =>
        [0, 1, 2].map((n) => ({ ...place, body: `${n}${place.body}` })),
      ),
    })),
  };
  const before = performance.now();
  expect(rowsOf(many, [])).toHaveLength(7);
  expect(performance.now() - before).toBeLessThan(500);
});
