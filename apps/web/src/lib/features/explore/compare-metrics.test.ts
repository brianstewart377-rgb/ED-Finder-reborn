import { describe, expect, it } from 'vitest';
import { parseId64 } from '$lib/domain/id64';
import type { SystemEconomies } from '$lib/api/client';
import type { CompareEntry } from '$lib/persistence/storage';
import {
  buildCompareNotes,
  buildCompareRows,
  compareCsv,
  COMPARE_MAX,
  snapshotDistance,
  snapshotCapturedAt,
  type CompareEconomies,
  type CompareMetricOptions,
} from './compare-metrics';
import type { CountedSlots } from '$lib/features/plan/counted-slots';
import { recordedSystemEconomies } from './economy-fixtures';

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
    expect(csv).toContain('"Metric","\'=HYPERLINK(""bad"")"');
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

  it('shows the seven economies, the room, then only what was saved for some system', () => {
    const rows = buildCompareRows(entries, economiesOfAll);
    expect(rows.map((row) => row.label)).toEqual([
      'Can I claim it?',
      'Agriculture',
      'Extraction',
      'High Tech',
      'Industrial',
      'Military',
      'Refinery',
      'Tourism',
      'Bodies known',
      'Ground slots, whole system',
      'Orbital slots, whole system',
      'Distance from Sol',
      'Saved on',
    ]);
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
      expect(rows.some((row) => row.label === gone)).toBe(false);
    expect(buildCompareNotes(entries)).toEqual([]);
  });

  it('gives what each economy adds up to at its best body, and marks the best', () => {
    expect(
      buildCompareRows(entries, economiesOfAll).find(
        (row) => row.label === 'Extraction',
      )?.cells,
    ).toEqual([
      { display: 'Up to 7.4 at Persephone', csvValue: 7.4, best: true },
      { display: 'Up to 1.6 at LP 634-1 1 a', csvValue: 1.6, best: false },
      { display: 'Up to 0.0 at LHS 1047 1', csvValue: 0, best: false },
    ]);
    // No landable body: no body suits Refinery at LHS 1047.
    expect(shown(entries, economiesOfAll, 'Refinery')).toEqual([
      'Up to 4.0 at Persephone',
      'Up to 1.6 at LP 634-1 1 a',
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
    expect(
      shown(entries, economiesOfAll, 'Orbital slots, whole system'),
    ).toEqual(['46 to 62', 'Very uncertain', '14 to 21']);
    expect(compareCsv(entries, economiesOfAll)).toContain(
      '"Extraction","7.4","1.6","0"',
    );
  });

  it('says where the economies are still loading, not kept, or could not be read', () => {
    const options = withEconomies({
      [solEntry.id64]: { state: 'loading' },
      [lpEntry.id64]: { state: 'unknown' },
      [lhsEntry.id64]: { state: 'unavailable' },
    });
    for (const label of [
      'Agriculture',
      'Bodies known',
      'Ground slots, whole system',
    ])
      expect(shown(entries, options, label)).toEqual([
        'Loading…',
        'No facts kept',
        'Unknown',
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
    expect(shown(counted, economiesOfAll, 'ELW')).toEqual(['1', 'Unknown']);
    expect(rows.some((row) => row.label === 'Landable')).toBe(true);
    expect(rows.some((row) => row.label === 'Water worlds')).toBe(false);
  });

  it('ranks referenced zero against positive distances, in table and CSV', () => {
    const entries = [
      modern('1', { distance: 0 }),
      modern('2', { distance: 2.5 }),
    ];
    expect(metric(entries, 'Distance from Sol')?.cells).toEqual([
      { display: '0.00 LY', csvValue: 0, best: true },
      { display: '2.50 LY', csvValue: 2.5, best: false },
    ]);
    expect(compareCsv(entries, {})).toContain(
      '"Distance from Sol LY","0","2.5"',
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
      expect(buildCompareNotes(entries).join(' ')).toContain(
        'measured from different systems',
      );
    }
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
    ).toEqual(['Unknown', 'Unknown', '-1.00 LY', '0.00 LY']);
    expect(
      metric(entries, 'Distance from Sol')?.cells.map((cell) => cell.best),
    ).toEqual([false, false, true, false]);
    expect(buildCompareNotes([])).toEqual([]);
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
      'No facts kept',
    ]);
    expect(orbital[0]).toMatch(/^\d+ to \d+\. You counted 28 at 2 bodies$/u);
    expect(rows(room.landable_bodies, room.bodies_known)).toEqual([
      ['12, you counted', 'No facts kept'],
      ['28, you counted', 'No facts kept'],
    ]);
  });
});
