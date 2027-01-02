import { describe, expect, it } from 'vitest';
import { parseId64 } from '$lib/domain/id64';
import type { SystemEconomies } from '$lib/api/client';
import type { CompareEntry } from '$lib/persistence/storage';
import {
  buildCompareRows,
  compareCsv,
  COMPARE_MAX,
  savedSince,
  setOut,
  snapshotDistance,
  snapshotCapturedAt,
  type CompareEconomies,
  type CompareMetricOptions,
} from './compare-metrics';
import type { CountedSlots } from '$lib/features/plan/counted-slots';
import {
  HD_16_I,
  hd52057,
  recorded,
  recordedSystemEconomies,
} from './economy-fixtures';
import { economyPercent } from '$lib/features/plan/economy-presentation';
import { upToWords } from './economy-words';
import type { LookedFor } from './looked-for';

const EXTRACTION: LookedFor = {
  economies: ['Extraction'],
  order: 'strongest',
};
const PAIR: LookedFor = {
  economies: ['Industrial', 'Refinery'],
  order: 'strongest',
};

const entry = (
  id: string,
  fields: Record<string, unknown> = {},
): CompareEntry => ({
  id64: parseId64(id),
  name: `System ${id}`,
  ...fields,
});

describe('comparison snapshots', () => {
  it('does not replace an explicitly unknown capture time with the later pin time', () => {
    expect(
      snapshotCapturedAt(
        entry('1', {
          captured_at: null,
          pinned_at: '2026-11-02T12:00:00Z',
        }),
      ),
    ).toBeNull();
  });
  it('writes the people as System does, also just under a million', () => {
    const people = [12_300, 999_999, 14_567_890, 999_950_000, 640];
    expect(
      buildCompareRows(
        people.map((population, at) => entry(String(at + 1), { population })),
        {},
      )
        .find((row) => row.label === 'Population')
        ?.cells.map((cell) => cell.display),
    ).toEqual(['12.3 thousand', '1 million', '15 million', '1 billion', '640']);
  });

  it('gives a saved security level its name in the game', () => {
    const saved = [
      entry('1', { security: 'Anarchy', population: 0 }),
      entry('2', { security: 'Anarchy', population: 1200 }),
      entry('3', { security: 'Low Criminal', population: 1200 }),
      entry('4'),
    ];
    expect(
      buildCompareRows(saved, {})
        .find((row) => row.label === 'Security')
        ?.cells.map((cell) => cell.display),
    ).toEqual([
      'Un-policed',
      'Criminal, level not known yet',
      'Low Criminal',
      'Unknown',
    ]);
  });
  it('says what a claim opens beside the claim, each its own, and once where none opens any', () => {
    const three = ['1', '2', '3'].map((id) => entry(id));
    const row = (opens: CompareMetricOptions['opens']) => {
      const rows = buildCompareRows(three, { opens });
      const found = rows.find(({ label }) => label === 'A claim opens');
      return { found, at: rows.indexOf(found!), out: setOut(rows) };
    };
    // None of them is still to be claimed: there is no such row.
    expect(row({}).found).toBeUndefined();
    const some = row({ '1': 4, '2': null });
    expect(some.at).toBe(1);
    expect(some.found!.cells.map(({ display }) => display)).toEqual([
      '4 systems',
      'Unknown',
      '',
    ]);
    // As many, but not the same ones: never folded away.
    expect(row({ '1': 4, '2': 4, '3': 4 }).out.rows).toContainEqual(
      expect.objectContaining({ label: 'A claim opens' }),
    );
    expect(row({ '1': 0, '2': 0, '3': 0 }).out.alike).toContainEqual({
      label: 'A claim opens',
      words: 'Nothing new known',
    });
    expect(
      row({ '1': undefined, '2': undefined, '3': undefined }).out.alike,
    ).not.toContainEqual(expect.objectContaining({ label: 'A claim opens' }));
  });
  it('keeps the six-system limit', () => {
    expect(COMPARE_MAX).toBe(6);
  });

  it('exports the displayed metrics with CSV escaping and safe spreadsheet text', () => {
    const csv = compareCsv([
      entry('18446744073709551615', {
        name: '=HYPERLINK("bad")',
        captured_at: null,
      }),
    ]);
    expect(csv).toContain('"What","\'=HYPERLINK(""bad"")"');
    // Whether it can be claimed first, when it was saved last.
    const lines = csv.split('\r\n');
    expect(lines[1]).toBe('"Can I claim it?","Unknown"');
    expect(lines.at(-1)).toBe('"Saved on","Unknown"');
  });
});

const sol = { kind: 'sol', id64: parseId64('10477373803'), name: 'Sol' };
/** A save that says where its distance was measured from. */
const modern = (id: string, fields: Record<string, unknown> = {}) =>
  entry(id, { distance_reference: sol, distance: 10, ...fields });
const metric = (entries: CompareEntry[], label: string) =>
  buildCompareRows(entries, {}).find((row) => row.label === label);

// As the live site answered on 5 December 2026.
const SOL_ECONOMIES = recordedSystemEconomies('sol-economies.json');
const LP_634_1_ECONOMIES = recordedSystemEconomies('lp-634-1/economies.json');
const LHS_1047_ECONOMIES = recordedSystemEconomies('lhs-1047-economies.json');
const solEntry = modern('10477373803', { name: 'Sol' });
const lpEntry = modern('6131166483162', { name: 'LP 634-1' });
const lhsEntry = modern('13865093965225', { name: 'LHS 1047' });
const available = (answer: SystemEconomies): CompareEconomies => ({
  state: 'available',
  answer,
});
const withEconomies = (
  economies: Record<string, CompareEconomies>,
): CompareMetricOptions => ({ economies });
const economiesOfAll = withEconomies({
  [solEntry.id64]: available(SOL_ECONOMIES),
  [lpEntry.id64]: available(LP_634_1_ECONOMIES),
  [lhsEntry.id64]: available(LHS_1047_ECONOMIES),
});
const shown = (
  entries: CompareEntry[],
  options: CompareMetricOptions,
  label: string,
) =>
  buildCompareRows(entries, options)
    .find((row) => row.label === label)
    ?.cells.map((cell) => cell.display);

describe("Compare with Find by economy: each system's economies side by side", () => {
  const entries = [solEntry, lpEntry, lhsEntry];

  const labels = (options: CompareMetricOptions) =>
    buildCompareRows(entries, options).map((row) => row.label);
  const SEVEN = [
    'Agriculture',
    'Extraction',
    'High Tech',
    'Industrial',
    'Military',
    'Refinery',
    'Tourism',
  ];

  it('says first of the economy that is looked for how far in it is, and the room and the company there', () => {
    const rows = buildCompareRows(entries, {
      ...economiesOfAll,
      looking: EXTRACTION,
    });
    expect(rows.map((row) => row.label)).toEqual([
      'Can I claim it?',
      'Extraction',
      'From the main star',
      'Ground slots there',
      'Also at that port',
      'Distance from Sol',
      'Ground slots, whole system',
      'Orbital slots, whole system',
      'Landable bodies',
      'Bodies known',
      ...SEVEN.filter((one) => one !== 'Extraction'),
      'Saved on',
    ]);
    const of = (label: string) =>
      rows.find((row) => row.label === label)?.cells;
    expect(of('Extraction')).toEqual([
      { display: '740% at Persephone', csvValue: '740%', best: true },
      { display: '160% at body 1 a', csvValue: '160%', best: false },
      { display: '0% at body 1', csvValue: '0%', best: false },
    ]);
    // Each at the body it can be built up at.
    const at = (answer: SystemEconomies) =>
      answer.card.picks.find((one) => one.economies[0] === 'Extraction')!;
    const all = [SOL_ECONOMIES, LP_634_1_ECONOMIES, LHS_1047_ECONOMIES].map(at);
    expect(of('From the main star')?.map((cell) => cell.csvValue)).toEqual(
      all.map(({ body }) => body.distance_from_arrival_ls),
    );
    expect(of('From the main star')?.[1]).toMatchObject({
      display: '907 ls',
      arrivalLs: 907.379655,
    });
    // The nearest is the best of these, and not the furthest.
    expect(of('From the main star')?.map((cell) => cell.best)).toEqual([
      false,
      false,
      true,
    ]);
    expect(of('Also at that port')?.map((cell) => cell.display)).toEqual(
      all.map(
        (pick) =>
          pick.also_at_that_port
            .map((one) => `${one.economy} ${economyPercent(one.value)}`)
            .join(', ') || 'Nothing: a clean market',
      ),
    );
  });

  it('with nothing looked for, says what each is strongest in', () => {
    const rows = buildCompareRows(entries, economiesOfAll);
    expect(rows.slice(1, 3).map((row) => row.label)).toEqual([
      'Strongest economy',
      'From the main star',
    ]);
    expect(rows[1].cells[1].display).toBe('Industrial 260% at body 1 a');
    expect(labels(economiesOfAll)).toEqual(expect.arrayContaining(SEVEN));
    // No colony types, scores or rows nothing is known for.
    for (const gone of [
      'Best Colony Potential',
      'Primary colony type',
      'Buildability',
      'Purity',
      'Estimated slots',
      'Primary economy',
      'Population',
      'Security',
      'Allegiance',
    ])
      expect(labels(economiesOfAll)).not.toContain(gone);
  });

  const hd = entry('168288845', { name: 'HD 52057' });
  const hdRows = (answer: SystemEconomies, options: CompareMetricOptions) =>
    buildCompareRows([hd], {
      economies: { [hd.id64]: available(answer) },
      ...options,
    })
      .slice(1, 7)
      .map(({ label, cells }) => `${label}: ${cells[0].display}`);

  it('calls none of two best that the game would both show at 999%', () => {
    const high = hd52057().card.picks.find(
      (pick) => pick.economies[0] === 'Extraction',
    )!;
    expect(high.numbers[0].ground_part).toBe(11.4);
    const at = (ground_part: number): CompareEconomies => ({
      state: 'available',
      answer: {
        ...hd52057(),
        card: {
          ...hd52057().card,
          // As recorded, but for how far its best one goes.
          picks: [{ ...high, numbers: [{ ...high.numbers[0], ground_part }] }],
        },
      },
    });
    const cells = (...reached: number[]) =>
      buildCompareRows(
        reached.map((_, index) => entry(String(index + 1))),
        {
          looking: EXTRACTION,
          economies: Object.fromEntries(
            reached.map((each, index) => [String(index + 1), at(each)]),
          ),
        },
      ).find(({ label }) => label === 'Extraction')!.cells;
    expect(cells(11.4, 13).map(({ csvValue }) => csvValue)).toEqual([
      '999%',
      '999%',
    ]);
    expect(cells(11.4, 13, 2.6, 2.6).map(({ best }) => best)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    expect(cells(11.4, 9.8).map(({ best }) => best)).toEqual([true, false]);
  });

  it('says of a pair what Find says: both at one body, with its ground slots shared', () => {
    // By itself each had all the slots of its own best body: 8.6 at body 6 and
    // 9.8 at body 16 i, which cannot both be had.
    expect(hdRows(hd52057('pair'), { looking: PAIR })).toEqual([
      'Industrial: 480% at body 16 i',
      'Refinery: 500% at body 16 i',
      'From the main star: 5,921 ls',
      'Ground slots there: 7+',
      'Also at that port: Nothing: a clean market',
      'Ground slots, whole system: 81+',
    ]);
    // The others stay as they are by themselves.
    expect(
      buildCompareRows([hd], {
        economies: { [hd.id64]: available(hd52057('pair')) },
        looking: PAIR,
      }).find(({ label }) => label === 'Extraction')?.cells[0].display,
    ).toBe('999% at body 6');
    // Every system Find listed for the pair, by the numbers on its card.
    const found = recorded('industrial-refinery-near-sol').results;
    const rows = buildCompareRows(
      found.map(({ id64, name }) => entry(id64, { name })),
      {
        looking: PAIR,
        economies: Object.fromEntries(
          found.map(({ id64, card }) => [
            id64,
            available({ ...LP_634_1_ECONOMIES, asked: card }),
          ]),
        ),
      },
    );
    found.forEach(({ card }, at) =>
      expect(rows.slice(1, 3).map(({ cells }) => cells[at].csvValue)).toEqual(
        card!.picks[0].numbers.map((numbers) => upToWords(numbers.ground_part)),
      ),
    );
  });

  it('marks each economy of a pair by itself, so two systems can each have a "best"', () => {
    const marks = (
      list: 'industrial-refinery-near-sol' | 'hightech-tourism-band',
      ...names: string[]
    ) => {
      const { results } = recorded(list);
      const economies =
        list === 'hightech-tourism-band'
          ? ['HighTech', 'Tourism']
          : ['Industrial', 'Refinery'];
      const two = names.map((name) =>
        results.find((one) => one.name === name)!,
      );
      return buildCompareRows(
        two.map(({ id64, name }) => entry(id64, { name })),
        {
          looking: { economies, order: 'strongest' } as LookedFor,
          economies: Object.fromEntries(
            two.map(({ id64, card }) => [
              id64,
              available({ ...LP_634_1_ECONOMIES, asked: card }),
            ]),
          ),
        },
      )
        .slice(1, 3)
        .map(({ label, cells }) => [label, ...cells.map((cell) => cell.best)]);
    };
    expect(marks('hightech-tourism-band', 'Eol Prou GG-Y f32')[0][0]).toBe(
      'High Tech',
    );
    // Find lists the first of these two above the second: its weaker economy
    // goes to 4.8, the other's to 3.8. Each goes further in one of the two.
    expect(
      marks(
        'industrial-refinery-near-sol',
        'Col 285 Sector OC-V d2-86',
        'Col 285 Sector NU-C b27-10',
      ),
    ).toEqual([
      ['Industrial', true, false],
      ['Refinery', false, true],
    ]);
    // Level in one and ahead in the other: one mark, at the one Find lists first.
    expect(
      marks(
        'industrial-refinery-near-sol',
        'Col 285 Sector GD-F b26-1',
        'Pegasi Sector ZF-O b6-0',
      ),
    ).toEqual([
      ['Industrial', false, false],
      ['Refinery', true, false],
    ]);
    // Every two systems of both lists, side by side: the one Find lists lower
    // never has a mark while the one above it has none.
    for (const list of [
      'industrial-refinery-near-sol',
      'hightech-tourism-band',
    ] as const) {
      const names = recorded(list).results.map(({ name }) => name!);
      names.forEach((first, at) =>
        names.slice(at + 1).forEach((lower) => {
          const [one, other] = marks(list, first, lower);
          const has = (place: 1 | 2) =>
            one[place] === true || other[place] === true;
          expect(has(2) && !has(1), `${first} above ${lower}`).toBe(false);
        }),
      );
    }
  });

  it('after Purest names the purest body, and calls none the best that has more beside it', () => {
    const looking: LookedFor = { ...EXTRACTION, order: 'purest' };
    // By Strongest it is 11.4 at body 6, with two more economies at the port.
    expect(hdRows(hd52057('purest'), { looking }).slice(0, 2)).toEqual([
      'Extraction, cleanest market: 740% at body 7',
      expect.stringMatching(/^From the main star: /u),
    ]);
    // Find puts the fewest other economies first. As if another system went as
    // far as body 6 does, with what it has beside it.
    const [strongest] = hd52057().card.picks;
    expect(strongest.numbers[0].ground_part).toBe(11.4);
    const best = (third_economies: number, starts = true) =>
      buildCompareRows([hd, solEntry], {
        looking,
        economies: {
          [hd.id64]: available(hd52057('purest')),
          [solEntry.id64]: available({
            ...SOL_ECONOMIES,
            asked: {
              ...SOL_ECONOMIES.card,
              picks: [
                {
                  ...strongest,
                  third_economies,
                  numbers: strongest.numbers.map((numbers) => ({
                    ...numbers,
                    port_start: starts ? numbers.port_start : null,
                  })),
                },
              ],
            },
          }),
        },
      })[1].cells.map((cell) => cell.best);
    expect(strongest.third_economies).toBeGreaterThan(0);
    expect(best(strongest.third_economies)).toEqual([false, false]);
    expect(best(0)).toEqual([false, true]);
    // Then a port that starts with it, before one that has to be given it.
    expect(best(0, false)).toEqual([false, false]);
  });

  it('says nothing of what an answer does not hold, and that no body suits a pair', () => {
    expect(hdRows(hd52057(), { looking: PAIR }).slice(0, 2)).toEqual([
      'Industrial: Unknown',
      'Refinery: Unknown',
    ]);
    const none = { ...LHS_1047_ECONOMIES.card, picks: [] };
    expect(
      hdRows({ ...LHS_1047_ECONOMIES, asked: none }, { looking: PAIR }).slice(
        0,
        2,
      ),
    ).toEqual([
      'Industrial: No body suits both',
      'Refinery: No body suits both',
    ]);
  });

  it('goes by the slots the member counted, and the best body with it', () => {
    const counted: CompareMetricOptions['counted'] = {
      [hd.id64]: {
        ground: { slots: 2, bodies: 1 },
        orbital: { slots: 0, bodies: 0 },
        at: (id) => ({ ground: id === HD_16_I ? 2 : null, orbital: null }),
      },
    };
    // 9.8 at body 16 i with the seven slots that are predicted there, 3.8 with
    // two: body 6 is now the better one, and what is said is of that.
    expect(
      hdRows(hd52057('counted'), {
        counted,
        looking: { economies: ['Refinery'], order: 'strongest' },
      }).slice(0, 3),
    ).toEqual([
      'Refinery: 720% at body 6',
      expect.stringMatching(/^From the main star: /u),
      'Ground slots there: 6',
    ]);
    expect(
      hdRows(hd52057('counted_pair'), { counted, looking: PAIR }).slice(0, 2),
    ).toEqual(['Industrial: 240% at body 7 a', 'Refinery: 140% at body 7 a']);
  });

  it('gives the room as the cards do, and no body for an economy none suits', () => {
    // No landable body: no body suits Refinery at LHS 1047.
    expect(shown(entries, economiesOfAll, 'Refinery')).toEqual([
      '400% at Persephone',
      '160% at body 1 a',
      'No body suits it',
    ]);
    expect(shown(entries, economiesOfAll, 'Bodies known')).toEqual([
      '40 of 40',
      '5 of 5',
      '11 of 11',
    ]);
    expect(
      shown(entries, economiesOfAll, 'Ground slots, whole system'),
    ).toEqual(['41', '2', '0']);
    // "or more", where a body may have more than the rule can predict.
    const { card } = SOL_ECONOMIES;
    const room = { ...card.room, ground_slots_at_limit: true };
    expect(
      shown(
        [solEntry],
        withEconomies({
          [solEntry.id64]: available({
            ...SOL_ECONOMIES,
            card: { ...card, room },
          }),
        }),
        'Ground slots, whole system',
      ),
    ).toEqual(['41+']);
    expect(
      shown(entries, economiesOfAll, 'Orbital slots, whole system'),
    ).toEqual(['46 to 62', 'Very uncertain', '14 to 21']);
    expect(compareCsv(entries, economiesOfAll)).toContain(
      '"Extraction","740%","160%","0%"',
    );
  });

  it('says where the economies are still loading, not kept, or could not be read', () => {
    const options = withEconomies({
      [solEntry.id64]: { state: 'loading' },
      [lpEntry.id64]: { state: 'unknown' },
      [lhsEntry.id64]: { state: 'unavailable' },
    });
    // That we have none is said once, in the first row that would show one.
    const rows = [
      'Strongest economy',
      'Ground slots, whole system',
      'Agriculture',
    ];
    expect(rows.map((label) => shown(entries, options, label))).toEqual([
      ['Loading…', 'We have no economy figures for this one', 'Unknown'],
      ['Loading…', '', 'Unknown'],
      ['Loading…', '', 'Unknown'],
    ]);
    expect(
      buildCompareRows(entries, options)
        .find((row) => row.label === 'Agriculture')
        ?.cells.some((cell) => cell.best),
    ).toBe(false);
    // Nothing asked yet counts as loading.
    expect(shown([solEntry], {}, 'Tourism')).toEqual(['Loading…']);
  });

  it('keeps a saved fact row where any system has it', () => {
    const counted = [
      { ...solEntry, elw_count: 1, landable_count: 28 },
      lpEntry,
    ];
    const rows = buildCompareRows(counted, economiesOfAll);
    expect(shown(counted, economiesOfAll, 'Earth-like worlds')).toEqual([
      '1',
      'Unknown',
    ]);
    expect(rows.some((row) => row.label === 'Water worlds')).toBe(false);
  });

  it('ranks referenced zero against positive distances, in table and CSV', () => {
    const entries = [
      modern('1', { distance: 0 }),
      modern('2', { distance: 2.5 }),
    ];
    expect(metric(entries, 'Distance from Sol')?.cells).toEqual([
      { display: '0.0 ly', csvValue: 0, best: true },
      { display: '2.5 ly', csvValue: 2.5, best: false },
    ]);
    expect(compareCsv(entries, {})).toContain(
      '"Distance from Sol ly","0","2.5"',
    );
    const legacyZero = [...entries, entry('3', { distance: 0 })];
    expect(metric(legacyZero, 'Distance from Sol')).toBeUndefined();
    expect(compareCsv(legacyZero, {})).not.toContain('Distance from');
  });

  it('compares a distance from Sol with one from a system searched near that is Sol', () => {
    const entries = [
      modern('1', { distance: 0 }),
      modern('2', {
        distance_reference: { ...sol, kind: 'anchor', name: 'Sol anchor' },
      }),
    ];
    expect(metric(entries, 'Distance from Sol')?.cells[0].best).toBe(true);
  });

  it('labels an exact named anchor and excludes mixed, unknown or invalid references', () => {
    const anchor = { kind: 'anchor', id64: parseId64('50'), name: 'Achenar' };
    const first = modern('1', { distance_reference: anchor });
    expect(
      metric(
        [first, modern('2', { distance_reference: anchor })],
        'Distance from Achenar',
      ),
    ).toBeDefined();
    for (const reference of [
      sol,
      null,
      { ...anchor, id64: '51' },
      { ...anchor, kind: 'sol' },
      { ...anchor, kind: 'unknown' },
    ]) {
      const entries = [first, modern('2', { distance_reference: reference })];
      expect(
        buildCompareRows(entries, {}).some((row) =>
          row.label.startsWith('Distance'),
        ),
      ).toBe(false);
    }
  });

  it('measures from the member where the searches were made from different places', () => {
    const at = (x: number) => ({ coords: { x, y: 0, z: 0 } });
    const mixed = [
      modern('1', at(3)),
      entry('2', at(10)),
      entry('3', { coords: { x: null, y: null, z: null } }),
    ];
    const from = { from: 'Test Commander One', place: { x: 1, y: 0, z: 0 } };
    expect(
      buildCompareRows(mixed, { from }).find(
        (row) => row.label === 'Distance from Test Commander One',
      )?.cells,
    ).toEqual([
      { display: '2.0 ly', csvValue: 2, best: true },
      { display: '9.0 ly', csvValue: 9, best: false },
      { display: 'Unknown', csvValue: 'Unknown', best: false },
    ]);
    // One place for all of them stands.
    const near = [modern('1', at(3)), modern('2', at(10))];
    expect(
      buildCompareRows(near, { from })
        .map((row) => row.label)
        .filter((label) => label.startsWith('Distance')),
    ).toEqual(['Distance from Sol']);
  });

  it('takes a saved distance as known only where the save says what it was measured from', () => {
    expect(snapshotDistance(modern('1', { distance: 0 }))).toBe(0);
    expect(snapshotDistance(entry('2', { distance: 0 }))).toBeNull();
    expect(
      snapshotDistance(
        modern('3', { distance_reference: { kind: 'unknown' } }),
      ),
    ).toBeNull();
  });

  it('uses only finite measured distances and accepts every finite value with a reference', () => {
    const entries = [
      modern('1', { distance: NaN }),
      modern('2', { distance: Infinity }),
      modern('3', { distance: -1 }),
      modern('4', { distance: 0 }),
    ];
    expect(
      metric(entries, 'Distance from Sol')?.cells.map((cell) => cell.display),
    ).toEqual(['Unknown', 'Unknown', '-1.0 ly', '0.0 ly']);
    expect(
      metric(entries, 'Distance from Sol')?.cells.map((cell) => cell.best),
    ).toEqual([false, false, true, false]);
  });
});

describe('what is set out, and what is left out', () => {
  const same = { elw_count: 0, main_star_type: 'M (Red dwarf) Star' };
  const three = [
    modern('10477373803', { ...same, name: 'Sol', ww_count: 0 }),
    modern('6131166483162', { ...same, name: 'LP 634-1', ww_count: 2 }),
    modern('13865093965225', { ...same, name: 'LHS 1047', ww_count: 0 }),
  ];
  const set = setOut(
    buildCompareRows(three, { ...economiesOfAll, looking: EXTRACTION }),
  );

  it('says once what is the same for all, and leaves it out of the rows', () => {
    const rows = set.rows.map((row) => row.label);
    expect(rows).toContain('Water worlds');
    for (const alike of ['Earth-like worlds', 'Main star', 'Distance from Sol'])
      expect(rows).not.toContain(alike);
    expect(set.alike).toEqual([
      { label: 'Also at that port', words: 'Industrial 100%' },
      { label: 'Distance from Sol', words: '10.0 ly' },
      { label: 'Earth-like worlds', words: '0' },
      { label: 'Main star', words: 'M (Red dwarf) Star' },
    ]);
    // When they were put in decides nothing: it is in the file.
    expect(rows).not.toContain('Saved on');
  });

  it('keeps the claim and what is looked for, and puts the other economies aside', () => {
    expect(set.rows.slice(0, 2).map((row) => row.label)).toEqual([
      'Can I claim it?',
      'Extraction',
    ]);
    expect(set.aside.map((row) => row.label)).toEqual([
      'Agriculture',
      'High Tech',
      'Industrial',
      'Military',
      'Refinery',
      'Tourism',
    ]);
    // Two copies of one system: the same in all, and still there.
    const twins = setOut(
      buildCompareRows([three[1], { ...three[1] }], {
        ...economiesOfAll,
        looking: EXTRACTION,
      }),
    );
    expect(twins.rows.map((row) => row.label)).toEqual([
      'Can I claim it?',
      'Extraction',
    ]);
  });

  it('leaves in a row what reads otherwise, though the figure is the same', () => {
    const twins = ['1', '2'].map((id) => entry(id, { name: 'LP 634-1' }));
    const counted: CountedSlots = {
      ground: { slots: 2, bodies: 1 },
      orbital: { slots: 0, bodies: 0 },
      at: () => ({ ground: null, orbital: null }),
    };
    const both = {
      '1': available(LP_634_1_ECONOMIES),
      '2': available(LP_634_1_ECONOMIES),
    };
    const of = (options: CompareMetricOptions) =>
      setOut(buildCompareRows(twins, { economies: both, ...options }));
    const SLOTS = 'Ground slots, whole system';
    expect(of({}).alike).toContainEqual({ label: SLOTS, words: '2' });
    // 2 is 2, but one of them was counted in the game.
    const mine = of({ counted: { '1': counted } });
    expect(mine.alike.some((one) => one.label === SLOTS)).toBe(false);
    expect(
      mine.rows
        .find((row) => row.label === SLOTS)
        ?.cells.map((cell) => cell.display),
    ).toEqual(['2, you counted', '2']);
    // An economy goes by how far it goes, and none is an answer too.
    expect(of({}).alike).toContainEqual({
      label: 'Refinery',
      words: '160% at body 1 a',
    });
    const lhs = available(LHS_1047_ECONOMIES);
    expect(of({ economies: { '1': lhs, '2': lhs } }).alike).toContainEqual({
      label: 'Refinery',
      words: 'No body suits it',
    });
  });

  it('knows since when what was saved with them stands there', () => {
    const now = Date.parse('2026-12-20T12:00:00Z');
    const put = (id: string, captured_at: string | null) =>
      entry(id, { captured_at, population: 0 });
    const days = [
      put('1', '2026-12-10T12:00:00Z'),
      put('2', '2026-12-03T12:00:00Z'),
      put('3', null),
    ];
    expect(savedSince(days, now)).toBe('3 December');
    expect(savedSince([put('1', '2026-12-20T09:00:00Z')], now)).toBeNull();
    expect(savedSince([put('1', null)], now)).toBeNull();
    expect(setOut(buildCompareRows(days, {})).asSaved).toBe(true);
    // From a bookmark: nothing was saved with it but its name.
    expect(setOut(buildCompareRows([entry('4')], {})).asSaved).toBe(false);
  });

  it('calls nothing the best where most of them have it, nor more signals', () => {
    const many = [3, 3, 1].map((ww_count, at) =>
      modern(String(at + 1), { ww_count, geo_signal_total: at }),
    );
    const of = (label: string) =>
      metric(many, label)?.cells.map((cell) => cell.best);
    expect(of('Water worlds')).toEqual([false, false, false]);
    expect(of('Geo signals')).toEqual([false, false, false]);
  });

  it('has the notes of the member, where they wrote one', () => {
    const notes = { '6131166483162': 'Keep 1 a free' };
    const row = buildCompareRows(three, { notes }).find(
      (one) => one.label === 'Your note',
    );
    expect(row?.cells.map((cell) => cell.display)).toEqual([
      '',
      'Keep 1 a free',
      '',
    ]);
    expect(
      buildCompareRows(three, {}).some((one) => one.label === 'Your note'),
    ).toBe(false);
  });
});

describe('the slots the member counted in the game', () => {
  const answer = recordedSystemEconomies('sol-economies.json');
  const { room } = answer.card;
  const [a, b] = [entry('10477373803'), entry('2')];
  const rows = (ground: number, orbital: number) => {
    const counted: CountedSlots = {
      ground: { slots: 12, bodies: ground },
      orbital: { slots: 28, bodies: orbital },
      at: () => ({ ground: null, orbital: null }),
    };
    const all = buildCompareRows([a, b], {
      economies: {
        [a.id64]: { state: 'available', answer },
        [b.id64]: { state: 'unknown' },
      },
      counted: { [a.id64]: counted },
    });
    return ['Ground', 'Orbital'].map((kind) =>
      all
        .find((row) => row.label === `${kind} slots, whole system`)!
        .cells.map((cell) => cell.display),
    );
  };

  it('stand beside the prediction, and in its place once all are counted', () => {
    const [ground, orbital] = rows(1, 2);
    expect(ground).toEqual([
      `${room.ground_slots}. You counted 12 at 1 body`,
      '',
    ]);
    expect(orbital[0]).toMatch(/^\d+ to \d+\. You counted 28 at 2 bodies$/u);
    expect(rows(room.landable_bodies, room.bodies_known)).toEqual([
      ['12, you counted', ''],
      ['28, you counted', ''],
    ]);
  });
});
