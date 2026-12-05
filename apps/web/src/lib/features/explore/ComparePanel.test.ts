import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { get } from 'svelte/store';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseId64 } from '$lib/domain/id64';
import { ApiError, getSystemEconomies } from '$lib/api/client';
import { refreshCompareSnapshot } from '$lib/api/compare';
import { queryClient } from '$lib/api/query';
import { recordedSystemEconomies } from './economy-fixtures';
import { compare } from '$lib/persistence/stores';
import {
  PERSISTENCE_KEYS,
  SNAPSHOT_SOL_ID64,
  type CompareEntry,
  type SnapshotRankingProvenance,
} from '$lib/persistence/storage';
import CompareTestHost from './CompareTestHost.svelte';

const { feature, mockedPage, mockedGoto } = vi.hoisted(() => ({
  feature: { enabled: false },
  mockedPage: { url: new URL('http://localhost/explore'), state: {} },
  mockedGoto: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('$lib/config', () => ({
  get FINDER_F4_ENABLED() {
    return feature.enabled;
  },
}));
vi.mock('$app/state', () => ({ page: mockedPage }));
vi.mock('$app/navigation', () => ({ goto: mockedGoto }));
vi.mock('$lib/api/compare', () => ({ refreshCompareSnapshot: vi.fn() }));
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getSystemEconomies: vi.fn(),
}));

// One system's economies, as the live site answered on 5 December 2026.
const RECORDED: Readonly<Record<string, string>> = {
  '10477373803': 'sol-economies.json',
  '6131166483162': 'lp-634-1/economies.json',
  '13865093965225': 'lhs-1047-economies.json',
};
function answerRecorded(): void {
  vi.mocked(getSystemEconomies).mockImplementation(async (id64) => {
    const file = RECORDED[id64];
    if (!file) throw new ApiError(404, `/api/find/economy/system/${id64}`, {});
    return recordedSystemEconomies(file);
  });
}

const provenance: SnapshotRankingProvenance = {
  ranking_version: 'ranking-v1',
  ranking_sha256: 'a'.repeat(64),
  archetype_version: 'archetype-v1',
  archetype_model_sha256: 'b'.repeat(64),
  derived_generation_id: 'generation-1',
  publication_sequence: 1,
  archetype_manifest_sha256: 'c'.repeat(64),
};
const solReference = {
  kind: 'sol' as const,
  id64: SNAPSHOT_SOL_ID64,
  name: 'Sol',
};
function savedEntry(
  id: string,
  fields: Partial<CompareEntry> = {},
): CompareEntry {
  return {
    id64: parseId64(id),
    name: `Candidate ${id}`,
    score_kind: 'selected_fit',
    selected_archetype: 'flexible',
    ranking_score: 88,
    ranking_tier: 'B',
    overall_development_potential: 91,
    ranking_provenance: provenance,
    distance_reference: solReference,
    distance: 12,
    primary_archetype: 'flexible',
    ...fields,
  };
}

function metricRow(name: RegExp): HTMLElement {
  return screen.getByRole('rowheader', { name }).closest('tr')!;
}

function captureCsv() {
  const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:compare');
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = vi.fn();
    },
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  return async () => {
    await fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(createObjectURL.mock.calls[0]![0]);
    });
  };
}

describe('comparison panel', () => {
  beforeEach(() => {
    feature.enabled = false;
    mockedPage.url = new URL('http://localhost/explore');
    mockedPage.state = {};
    mockedGoto.mockClear();
    vi.mocked(refreshCompareSnapshot).mockReset();
    vi.mocked(getSystemEconomies).mockReset();
    answerRecorded();
    queryClient.clear();
    localStorage.clear();
    compare.set([]);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('explains how to start with an empty browser comparison', () => {
    render(CompareTestHost);
    expect(
      screen.getByRole('heading', { name: 'Compare systems' }),
    ).toBeInTheDocument();
    expect(screen.getByText('0 / 6 systems')).toBeInTheDocument();
    expect(
      screen.getByText(/Choose Compare on at least two systems/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('keeps a single snapshot visible and asks for one more', () => {
    compare.set([{ id64: parseId64('42'), name: 'First candidate' }]);
    render(CompareTestHost);
    expect(screen.getByText(/Add one more system/)).toBeInTheDocument();
    expect(
      screen.getByRole('table', { name: 'System comparison' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Best value')).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'First candidate' }),
    ).toHaveAttribute('href', '/inspect?system=42');
  });

  it('shows capture times and refreshes each candidate exactly once only on request', async () => {
    const capturedAt = '2026-11-01T10:11:12Z';
    const refreshedAt = '2026-11-02T12:13:14Z';
    compare.set([
      savedEntry('42', { captured_at: capturedAt }),
      savedEntry('43'),
    ]);
    vi.mocked(refreshCompareSnapshot).mockImplementation(async (entry) => ({
      ...entry,
      captured_at: refreshedAt,
      overall_development_potential: 95,
    }));
    render(CompareTestHost);
    expect(metricRow(/Captured at/)).toHaveTextContent(
      '2026-11-01 10:11:12 UTC Unknown',
    );
    await fireEvent.focus(window);
    expect(refreshCompareSnapshot).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByText('Comparison refreshed.');
    expect(refreshCompareSnapshot).toHaveBeenCalledTimes(2);
    expect(
      vi.mocked(refreshCompareSnapshot).mock.calls.map(([entry]) => entry.id64),
    ).toEqual(['42', '43']);
    expect(metricRow(/Captured at/)).toHaveTextContent(
      '2026-11-02 12:13:14 UTC 2026-11-02 12:13:14 UTC',
    );
    await fireEvent.focus(window);
    expect(refreshCompareSnapshot).toHaveBeenCalledTimes(2);
  });

  it('keeps failed snapshots and retries only the unavailable candidate once', async () => {
    compare.set([savedEntry('42'), savedEntry('43')]);
    vi.mocked(refreshCompareSnapshot).mockImplementation(async (entry) => {
      if (entry.id64 === '42') throw new ApiError(503, '/compare', null);
      return { ...entry, captured_at: '2026-11-02T12:00:00Z' };
    });
    render(CompareTestHost);
    await fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    const retry = await screen.findByRole('button', {
      name: 'Retry Candidate 42',
    });
    expect(retry.closest('[data-unavailable-fields]')).toHaveAttribute(
      'data-availability',
      'unavailable',
    );
    expect(retry.closest('[data-unavailable-fields]')).toHaveTextContent(
      'Temporarily unavailable',
    );
    expect(get(compare).value[0].captured_at).toBeUndefined();
    vi.mocked(refreshCompareSnapshot).mockResolvedValueOnce(
      savedEntry('42', { captured_at: '2026-11-02T13:00:00Z' }),
    );
    await fireEvent.click(retry);
    await waitFor(() => expect(retry).not.toBeInTheDocument());
    expect(refreshCompareSnapshot).toHaveBeenCalledTimes(3);
    expect(vi.mocked(refreshCompareSnapshot).mock.calls[2][0].id64).toBe('42');
  });

  it('marks a source with no current system value Unknown without presenting a retryable failure', async () => {
    compare.set([savedEntry('42')]);
    vi.mocked(refreshCompareSnapshot).mockRejectedValue(
      new ApiError(404, '/compare', null),
    );
    render(CompareTestHost);
    await fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    const unknown = await screen.findByText(/Unknown — the published source/);
    expect(unknown).toHaveAttribute('data-availability', 'unknown');
    expect(
      screen.queryByRole('button', { name: /Retry/ }),
    ).not.toBeInTheDocument();
    expect(get(compare).value).toHaveLength(1);
  });

  it('never restores a candidate removed during refresh and blocks duplicate refresh requests', async () => {
    const original = savedEntry('42');
    compare.set([original]);
    let finish!: (entry: CompareEntry) => void;
    vi.mocked(refreshCompareSnapshot).mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    render(CompareTestHost);
    const refresh = screen.getByRole('button', { name: 'Refresh' });
    await fireEvent.click(refresh);
    expect(refresh).toBeDisabled();
    await fireEvent.click(refresh);
    expect(refreshCompareSnapshot).toHaveBeenCalledOnce();
    await fireEvent.click(
      screen.getByRole('button', {
        name: 'Remove Candidate 42 from comparison',
      }),
    );
    finish({ ...original, captured_at: '2026-11-02T12:00:00Z' });
    await screen.findByText('Comparison refreshed.');
    expect(get(compare).value).toEqual([]);
  });

  it('does not attach a pending failure to a replacement snapshot with the same identifier', async () => {
    compare.set([savedEntry('42')]);
    let fail!: (error: Error) => void;
    vi.mocked(refreshCompareSnapshot).mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    render(CompareTestHost);
    await fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await fireEvent.click(
      screen.getByRole('button', {
        name: 'Remove Candidate 42 from comparison',
      }),
    );
    compare.set([savedEntry('42', { name: 'Replacement snapshot' })]);
    fail(new Error('Old request failed'));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled(),
    );
    expect(
      screen.getByRole('link', { name: 'Replacement snapshot' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Temporarily unavailable/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Retry/ }),
    ).not.toBeInTheDocument();
  });

  it('shows a separate capture time for an anchored distance retained during refresh', () => {
    compare.set([
      savedEntry('42', {
        captured_at: '2026-11-02T12:00:00Z',
        distance_captured_at: '2026-11-01T11:00:00Z',
      }),
    ]);
    render(CompareTestHost);
    expect(metricRow(/^Captured at$/)).toHaveTextContent(
      '2026-11-02 12:00:00 UTC',
    );
    expect(metricRow(/^Distance captured at$/)).toHaveTextContent(
      '2026-11-01 11:00:00 UTC',
    );
  });

  it('renders side-by-side snapshots, exact identifiers, and text best-value indicators', async () => {
    const onOpenDetail = vi.fn();
    const id64 = parseId64('18446744073709551615');
    compare.set([
      {
        id64,
        name: 'Far candidate',
        archetype_score: 91,
        distance: 20,
        purity_score: 75,
        primary_archetype: 'refinery_industrial',
      },
      {
        id64: parseId64('42'),
        name: 'Near candidate',
        archetype_score: 75,
        distance: 12,
        purity_score: 65,
      },
    ]);
    render(CompareTestHost, { props: { onOpenDetail } });
    const scoreRow = screen.getByRole('row', { name: /Development score/ });
    expect(within(scoreRow).getByText('S 91')).toBeInTheDocument();
    expect(within(scoreRow).getByText('Best value')).toBeInTheDocument();
    expect(
      screen.getByRole('row', { name: /Distance from ref/ }),
    ).toHaveTextContent('12.00 LY Best value');
    expect(
      screen.getByText('Refinery / Industrial Megacomplex'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Far candidate on Spansh' }),
    ).toHaveAttribute('href', `https://spansh.co.uk/system/${id64}`);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Far candidate' }),
    );
    expect(onOpenDetail).toHaveBeenCalledWith(id64);
    await fireEvent.click(
      screen.getByRole('button', {
        name: 'Remove Far candidate from comparison',
      }),
    );
    expect(get(compare).value.map((entry) => entry.name)).toEqual([
      'Near candidate',
    ]);
    expect(
      JSON.parse(localStorage.getItem(PERSISTENCE_KEYS.compare)!),
    ).toHaveLength(1);
  });

  it('confirms clearing all snapshots and exports CSV', async () => {
    compare.set([{ id64: parseId64('42'), name: 'Candidate', population: 0 }]);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:compare');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = createObjectURL;
        static revokeObjectURL = revokeObjectURL;
      },
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    render(CompareTestHost);
    await fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(click).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:compare');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Clear comparison' }),
    );
    expect(get(compare).value).toHaveLength(1);
    confirm.mockReturnValue(true);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Clear comparison' }),
    );
    expect(get(compare).value).toHaveLength(0);
    expect(screen.getByText('0 / 6 systems')).toBeInTheDocument();
  });

  it('has no automated accessibility violations with a populated comparison', async () => {
    compare.set([
      { id64: parseId64('42'), name: 'Candidate A', archetype_score: 88 },
      { id64: parseId64('43'), name: 'Candidate B', archetype_score: 70 },
    ]);
    const { container } = render(CompareTestHost);
    const result = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });

  it('compares same-reference zero distances and exports them with a reference label in F4', async () => {
    feature.enabled = true;
    compare.set([
      savedEntry('42', { distance: 0 }),
      savedEntry('43', { distance: 20 }),
    ]);
    const exportCsv = captureCsv();
    render(CompareTestHost);
    const distanceRow = metricRow(/Distance from Sol/);
    expect(within(distanceRow).getByText('0.00 LY')).toBeInTheDocument();
    expect(within(distanceRow).getAllByRole('cell')[0]).toHaveTextContent(
      '0.00 LY Best value',
    );
    expect(within(distanceRow).getAllByText('Best value')).toHaveLength(1);
    expect(await exportCsv()).toContain('"Distance from Sol LY","0","20"');
  });

  it.each([
    ['legacy zero', { distance: 0, distance_reference: null }],
    [
      'another anchor',
      {
        distance_reference: {
          kind: 'anchor',
          id64: parseId64('7'),
          name: 'Achenar',
        },
      },
    ],
  ])(
    'omits distance from the F4 table and CSV for %s',
    async (_label, fields) => {
      feature.enabled = true;
      compare.set([savedEntry('42'), savedEntry('43', fields)]);
      const exportCsv = captureCsv();
      render(CompareTestHost);
      expect(
        screen.queryByRole('rowheader', { name: /Distance from/ }),
      ).not.toBeInTheDocument();
      expect(await exportCsv()).not.toMatch(/Distance from/);
    },
  );

  it("shows each system's economies from Find's facts, side by side, with the best marked, and no old scores", async () => {
    feature.enabled = true;
    compare.set([
      savedEntry('10477373803', { name: 'Sol' }),
      savedEntry('6131166483162', { name: 'LP 634-1' }),
      savedEntry('13865093965225', { name: 'LHS 1047' }),
    ]);
    const exportCsv = captureCsv();
    render(CompareTestHost);
    const extraction = await waitFor(() => {
      const row = metricRow(/^Extraction$/);
      expect(row).toHaveTextContent('Up to 7.4 at Persephone');
      return row;
    });
    const cells = within(extraction).getAllByRole('cell');
    expect(cells[0]).toHaveTextContent('Up to 7.4 at Persephone Best value');
    expect(cells[1]).toHaveTextContent(/^Up to 1\.6 at LP 634-1 1 a$/u);
    expect(cells[2]).toHaveTextContent(/^Up to 0\.0 at LHS 1047 1$/u);
    expect(
      within(metricRow(/^Refinery$/)).getAllByRole('cell')[2],
    ).toHaveTextContent('No body suits it');
    expect(metricRow(/Ground slots/)).toHaveTextContent('41 Best value');
    // No colony types, scores or tiers, in the table or under the names.
    for (const gone of [
      /Best Colony Potential/,
      /Colony fit/,
      /Primary colony type/,
      /Buildability/,
    ])
      expect(screen.queryByRole('rowheader', { name: gone })).toBeNull();
    expect(document.body).not.toHaveTextContent(/Tier [SABCD]/u);
    expect(document.body).not.toHaveTextContent(/Best Colony Potential/u);
    expect(await exportCsv()).toContain('"Extraction","7.4","1.6","0"');
    expect(getSystemEconomies).toHaveBeenCalledTimes(3);
  });

  it('Refresh reads the economies again, and does not ask for the old scores', async () => {
    feature.enabled = true;
    compare.set([
      savedEntry('10477373803', { name: 'Sol' }),
      savedEntry('6131166483162', { name: 'LP 634-1' }),
    ]);
    render(CompareTestHost);
    await waitFor(() =>
      expect(metricRow(/^Tourism$/)).toHaveTextContent('Up to 6.0'),
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('Economies read again.')).toBeVisible();
    expect(getSystemEconomies).toHaveBeenCalledTimes(4);
    expect(refreshCompareSnapshot).not.toHaveBeenCalled();
  });

  it('says where Find keeps no facts for a system, and retries one that could not be read', async () => {
    feature.enabled = true;
    vi.mocked(getSystemEconomies).mockImplementation(async (id64) => {
      if (id64 === '43')
        throw new ApiError(503, '/api/find/economy/system/43', {});
      throw new ApiError(404, `/api/find/economy/system/${id64}`, {});
    });
    compare.set([savedEntry('42'), savedEntry('43')]);
    render(CompareTestHost);
    expect(
      await screen.findByText(
        'Find keeps no facts for this system: it is not within 500 ly of an inhabited system.',
      ),
    ).toBeVisible();
    const agriculture = metricRow(/^Agriculture$/);
    await waitFor(
      () =>
        expect(within(agriculture).getAllByRole('cell')[1]).toHaveTextContent(
          'Unknown',
        ),
      { timeout: 3_000 },
    );
    expect(within(agriculture).getAllByRole('cell')[0]).toHaveTextContent(
      'No facts kept',
    );
    const calls = vi.mocked(getSystemEconomies).mock.calls.length;
    answerRecorded();
    vi.mocked(getSystemEconomies).mockResolvedValueOnce(
      recordedSystemEconomies('sol-economies.json'),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Retry Candidate 43' }),
    );
    await waitFor(() =>
      expect(within(agriculture).getAllByRole('cell')[1]).toHaveTextContent(
        'Up to 2.0 at Persephone',
      ),
    );
    expect(vi.mocked(getSystemEconomies).mock.calls.length).toBe(calls + 1);
  });

  it('has no automated accessibility violations for F4 comparison notes and snapshot provenance', async () => {
    feature.enabled = true;
    compare.set([savedEntry('42'), savedEntry('43', { distance: 0 })]);
    const { container } = render(CompareTestHost);
    const result = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });

  it('carries the originating Explore query and anchor state through the F4 Inspect link', async () => {
    feature.enabled = true;
    mockedPage.url = new URL(
      'http://localhost/explore?archetype=mining&min-tier=A&page_size=1&offset=2&selected=99',
    );
    mockedPage.state = {
      anchor: { id64: '7', name: 'Reference', x: 10, y: 20, z: 30 },
    };
    compare.set([{ id64: parseId64('42'), name: 'Candidate' }]);
    render(CompareTestHost);
    const link = screen.getByRole('link', { name: 'Candidate' });
    const destination = new URL(link.getAttribute('href')!, 'http://localhost');
    expect(destination.pathname).toBe('/inspect');
    expect(destination.searchParams.get('system')).toBe('42');
    expect(destination.searchParams.get('from')).toBe(
      mockedPage.url.searchParams.toString(),
    );
    await fireEvent.click(link);
    expect(mockedGoto).toHaveBeenCalledWith(
      link.getAttribute('href'),
      expect.objectContaining({ state: mockedPage.state }),
    );
  });
});
