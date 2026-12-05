import { describe, expect, it } from 'vitest';
import { normalizeAnySearchRow } from '$lib/api/client';
import { parseId64 } from '$lib/domain/id64';
import type { SystemEconomies } from '$lib/api/client';
import type { CompareEntry } from '$lib/persistence/storage';
import {
  buildCompareNotes,
  buildCompareRows,
  comparableOverallScores,
  compareCsv,
  COMPARE_MAX,
  snapshotDistance,
  snapshotCapturedAt,
  snapshotScoreSummary,
  type CompareEconomies,
  type CompareMetricOptions,
} from './compare-metrics';
import { recordedSystemEconomies } from './economy-fixtures';
import { snapshotFromExplore } from './shortlist';
import { snapshotRankingIdentity } from '$lib/persistence/storage';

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
    expect(csv).toContain('"Captured at","Unknown"');
  });
});

const provenance = {
  ranking_version: 'v1',
  ranking_sha256: 'ranking-hash',
  derived_generation_id: 'generation-a',
  publication_sequence: 1,
  archetype_version: 'archetypes-v1',
  archetype_manifest_sha256: 'manifest-a',
  archetype_model_sha256: 'model-hash',
};
const sol = { kind: 'sol', id64: parseId64('10477373803'), name: 'Sol' };
const modern = (id: string, fields: Record<string, unknown> = {}) =>
  entry(id, {
    score_kind: 'overall_potential',
    overall_development_potential: 80,
    ranking_score: 80,
    ranking_tier: 'S',
    ranking_provenance: provenance,
    selected_archetype: null,
    distance_reference: sol,
    distance: 10,
    ...fields,
  });
const metric = (entries: CompareEntry[], label: string) =>
  buildCompareRows(entries, {}).find((row) => row.label === label);

// The watchlist and pins still show a saved system's old score in words
// until step 8 retires them; Compare does not.
describe('saved scores in words, for the watchlist', () => {
  it.each(['S', 'A', 'B', 'C', 'D'] as const)(
    'retains API Tier %s in an Any-mode snapshot summary',
    (tier) => {
      const snapshot = snapshotFromExplore(
        normalizeAnySearchRow(
          {
            id64: '1' as unknown as number,
            name: 'Any-mode system',
            overall_development_potential: 99,
            archetype_score: 99,
            archetype_tier: tier,
          },
          null,
          provenance,
        ),
      );
      expect(snapshot).not.toHaveProperty('best_tier');
      expect(snapshotScoreSummary(snapshot)).toBe(
        `Best Colony Potential 99 · Tier ${tier}`,
      );
    },
  );

  it.each([undefined, 'D'] as const)(
    'keeps the selected-fit tier separate from overall best_tier %s',
    (bestTier) => {
      const snapshot = snapshotFromExplore({
        id64: parseId64('1'),
        name: 'Selected-fit system',
        overall_development_potential: 99,
        ranking_score: 90,
        ranking_tier: 'C',
        score_kind: 'selected_fit',
        selected_archetype: 'paradise',
        ranking_provenance: provenance,
        ...(bestTier ? { best_tier: bestTier } : {}),
      });
      const overall = bestTier ? '99 · Tier D' : '99';
      expect(snapshotScoreSummary(snapshot)).toBe(
        `Best Colony Potential ${overall}; Paradise World fit 90 · Tier C`,
      );
    },
  );

  it.each([
    'ranking_version',
    'ranking_sha256',
    'archetype_version',
    'archetype_model_sha256',
  ])('does not compare scores when %s differs or is missing', (field) => {
    for (const value of ['different', undefined, '']) {
      const entries = [
        modern('1'),
        modern('2', {
          ranking_provenance: { ...provenance, [field]: value },
        }),
      ];
      expect(comparableOverallScores(entries)).toBe(false);
    }
  });

  it('compares identical semantics across generations, and never an unknown mode', () => {
    const next = modern('2', {
      ranking_provenance: {
        ...provenance,
        derived_generation_id: 'generation-b',
        publication_sequence: 2,
        archetype_manifest_sha256: 'manifest-b',
      },
    });
    expect(comparableOverallScores([modern('1'), next])).toBe(true);
    expect(snapshotRankingIdentity(next).ranking_provenance).toMatchObject({
      derived_generation_id: 'generation-b',
      publication_sequence: 2,
      archetype_manifest_sha256: 'manifest-b',
    });
    const unknown = modern('1', { score_kind: 'unknown' });
    expect(comparableOverallScores([unknown, modern('2')])).toBe(false);
  });

  it('retains older stored values without guessing a mode or reference', () => {
    const legacy = entry('1', { archetype_score: 91, distance: 0 });
    expect(snapshotScoreSummary(legacy)).toBe(
      "Stored score 91; Older save: we don't know which search scored it",
    );
    expect(snapshotRankingIdentity(legacy).ranking_provenance).toBeFalsy();
    expect(snapshotDistance(legacy)).toBeNull();
    expect(legacy).not.toHaveProperty('score_kind');
  });
});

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
      'Captured at',
      'Agriculture',
      'Extraction',
      'High Tech',
      'Industrial',
      'Military',
      'Refinery',
      'Tourism',
      'Bodies known',
      'Ground slots',
      'Orbital slots',
      'Distance from Sol',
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
    expect(shown(entries, economiesOfAll, 'Ground slots')).toEqual([
      '41',
      '2',
      '0',
    ]);
    expect(shown(entries, economiesOfAll, 'Orbital slots')).toEqual([
      '46 to 62',
      'Very uncertain',
      '14 to 21',
    ]);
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
    for (const label of ['Agriculture', 'Bodies known', 'Ground slots'])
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

  it('compares a selected Sol distance and an Any Sol anchor using their exact normalized origin', () => {
    const entries = [
      modern('1', {
        score_kind: 'selected_fit',
        selected_archetype: 'paradise',
        distance: 0,
      }),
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
