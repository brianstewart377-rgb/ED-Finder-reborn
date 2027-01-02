import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { get, type Writable } from 'svelte/store';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseId64 } from '$lib/domain/id64';
import {
  ApiError,
  getCanClaim,
  getClaimOpens,
  getExobiologyLastSeen,
  getSystemEconomies,
  type ExploreSystem,
} from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { auth, type AuthState } from '$lib/auth/auth';
import {
  countedAtHd52057,
  countedNothing,
  HD_16_I,
  hd52057,
  HD_52057,
  recordedSystemEconomies,
} from './economy-fixtures';
import { claimAnswer } from '$lib/features/claims/fixtures';
import recordedOpens from '$lib/features/opens/__fixtures__/claim-opens.json';
import { compare } from '$lib/persistence/stores';
import {
  PERSISTENCE_KEYS,
  SNAPSHOT_SOL_ID64,
  type CompareEntry,
} from '$lib/persistence/storage';
import CompareTestHost from './CompareTestHost.svelte';

const { mockedPage, mockedGoto } = vi.hoisted(() => ({
  mockedPage: { url: new URL('http://localhost/find'), state: {} },
  mockedGoto: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('$app/state', () => ({ page: mockedPage }));
vi.mock('$app/navigation', () => ({ goto: mockedGoto }));
// A visitor, whom the site has already found not to be signed in; a test can have a
// member instead.
const VISITOR = { loading: false, authenticated: false, user: null };
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({ loading: false, user: null }) };
});
const session = auth as unknown as Writable<Partial<AuthState>>;
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getSystemEconomies: vi.fn(),
  getCanClaim: vi.fn(),
  getClaimOpens: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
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

// Score details as the old Find saved them: Compare shows none of them.
const provenance = {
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
    await fireEvent.click(
      screen.getByRole('button', { name: 'Save as a file' }),
    );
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
    mockedPage.url = new URL('http://localhost/find');
    mockedPage.state = {};
    mockedGoto.mockClear();
    vi.mocked(getSystemEconomies).mockReset();
    answerRecorded();
    vi.mocked(getCanClaim).mockReset();
    vi.mocked(getCanClaim).mockImplementation(claimAnswer);
    vi.mocked(getClaimOpens).mockReset();
    vi.mocked(getClaimOpens).mockRejectedValue(
      new ApiError(404, '/api/v1/can-claim/0/opens', {}),
    );
    queryClient.clear();
    localStorage.clear();
    session.set(VISITOR);
    compare.set([]);
    countedNothing();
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
    expect(screen.getByText(/press Compare on each/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Compare the first/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('keeps a single snapshot visible and asks for one more', () => {
    compare.set([{ id64: parseId64('42'), name: 'First candidate' }]);
    render(CompareTestHost);
    expect(screen.getByText(/Add one more system/)).toBeInTheDocument();
    expect(
      screen.getByRole('table', { name: 'System comparison' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('best')).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'First candidate' }),
    ).toHaveAttribute('href', '/system?system=42&from=');
  });

  it('puts what stands on the page side by side with one press', async () => {
    const offer = ['42', '43', '44', '45', '46', '47', '48'].map((id) => ({
      id64: parseId64(id),
      name: `Result ${id}`,
    })) as unknown as ExploreSystem[];
    render(CompareTestHost, { props: { offer } });
    await fireEvent.click(
      screen.getByRole('button', {
        name: 'Compare the first 6 on this page',
      }),
    );
    expect(get(compare).value.map((entry) => entry.id64)).toEqual([
      '42',
      '43',
      '44',
      '45',
      '46',
      '47',
    ]);
    expect(screen.getAllByRole('columnheader')).toHaveLength(6);
    // Cleared and filled again, the old ones are not offered over the new.
    compare.set([{ id64: parseId64('99'), name: 'An old one' }]);
    await fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByRole('button', { name: 'Put back' })).toBeVisible();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Compare the first 6 on this page' }),
    );
    expect(screen.queryByRole('button', { name: 'Put back' })).toBeNull();
  });

  it('says from which day what was saved with them is', async () => {
    const day = 86_400_000;
    const at = (days: number) =>
      new Date(Date.now() - days * day).toISOString();
    compare.set([
      savedEntry('42', { captured_at: at(30), population: 0 }),
      savedEntry('43', { captured_at: at(2), population: 0 }),
    ]);
    render(CompareTestHost);
    await waitFor(() =>
      expect(document.querySelector('[data-compare-since]')).toHaveTextContent(
        `the first on ${new Date(at(30)).getUTCDate()} `,
      ),
    );
    cleanup();
    compare.set([savedEntry('42', { captured_at: at(0), population: 0 })]);
    render(CompareTestHost);
    expect(document.querySelector('[data-compare-since]')).toBeNull();
  });

  it('renders side-by-side snapshots with exact identifiers, opens and removes one', async () => {
    const onOpenDetail = vi.fn();
    const id64 = parseId64('18446744073709551615');
    compare.set([
      { id64, name: 'Far candidate' },
      { id64: parseId64('42'), name: 'Near candidate' },
    ]);
    render(CompareTestHost, { props: { onOpenDetail } });
    expect(
      screen.getByRole('link', { name: 'Far candidate on Spansh' }),
    ).toHaveAttribute('href', `https://spansh.co.uk/system/${id64}`);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Far candidate' }),
    );
    expect(onOpenDetail).toHaveBeenCalledWith(id64);
    await fireEvent.click(
      screen.getByRole('button', {
        name: 'Take Far candidate out of the comparison',
      }),
    );
    expect(get(compare).value.map((entry) => entry.name)).toEqual([
      'Near candidate',
    ]);
    expect(
      JSON.parse(localStorage.getItem(PERSISTENCE_KEYS.compare)!),
    ).toHaveLength(1);
    // Taken out by mistake: one press brings it back where it stood.
    expect(screen.getByText(/Far candidate is taken out\./u)).toBeVisible();
    await fireEvent.click(screen.getByRole('button', { name: 'Put back' }));
    expect(get(compare).value.map((entry) => entry.name)).toEqual([
      'Far candidate',
      'Near candidate',
    ]);
    expect(screen.queryByText(/is taken out/)).not.toBeInTheDocument();
  });

  it('says first whether each can be claimed, asked for once', async () => {
    const [sol, lp] = ['10477373803', '6131166483162'].map(parseId64);
    compare.set([
      { id64: sol, name: 'Sol' },
      { id64: lp, name: 'LP 634-1' },
    ]);
    const readCsv = captureCsv();
    render(CompareTestHost);
    const row = metricRow(/^Can I claim it\?$/);
    await waitFor(() => expect(row).toHaveTextContent('Somebody lives here'));
    expect(
      within(row).getByRole('button', {
        name: 'Too far to claim: 7+ colonies first',
      }),
    ).toBeInTheDocument();
    expect(getCanClaim).toHaveBeenCalledOnce();
    expect(vi.mocked(getCanClaim).mock.calls[0][0]).toEqual([sol, lp]);
    const labels = screen
      .getAllByRole('rowheader')
      .map((header) => header.textContent);
    expect(labels[0]).toBe('Can I claim it?');
    // Only the links to other sites are under it all.
    expect(labels.at(-1)).toBe('Elsewhere');
    expect((await readCsv()).split('\r\n')[1]).toBe(
      '"Can I claim it?","Somebody lives here","Too far to claim: 7+ colonies first, nearest seller 114 ly away"',
    );
  });

  it('says what a claim on each opens, asked only where one is still to be made', async () => {
    const [sol, near, lp] = [
      '10477373803',
      '8055714517754',
      '6131166483162',
    ].map(parseId64);
    compare.set([
      { id64: sol, name: 'Sol' },
      { id64: near, name: 'Wregoe ZN-X c28-29' },
      { id64: lp, name: 'LP 634-1' },
    ]);
    vi.mocked(getClaimOpens).mockImplementation(async (id64) =>
      id64 === near
        ? (recordedOpens['8055714517754'] as Awaited<
            ReturnType<typeof getClaimOpens>
          >)
        : { reach_ly: 15, systems: 0, nothing_known: 0, best: [] },
    );
    const readCsv = captureCsv();
    render(CompareTestHost);
    // Its row is there while nothing is known, so that none moves down for it.
    const row = metricRow(/^A claim opens$/);
    expect(row.previousElementSibling).toBe(metricRow(/^Can I claim it\?$/));
    expect(row).toHaveTextContent(/Loading/u);
    await fireEvent.click(
      await within(row).findByRole('button', { name: '4 systems' }),
    );
    expect(document.querySelector('[data-opens-more]')).toHaveTextContent(
      'Extraction 980%',
    );
    await waitFor(() => expect(row).toHaveTextContent('Nothing new known'));
    // More is not called better.
    expect(row.querySelector('.best')).toBeNull();
    expect(vi.mocked(getClaimOpens).mock.calls.map(([id64]) => id64)).toEqual([
      near,
      lp,
    ]);
    expect((await readCsv()).split('\r\n')[2]).toBe(
      '"A claim opens","","4 systems","Nothing new known"',
    );
  });

  it('goes on from each system: to its plan and to the map', async () => {
    const id64 = parseId64('6131166483162');
    compare.set([{ id64, name: 'LP 634-1' }]);
    render(CompareTestHost);
    // With what Find advises there, once that is known.
    const plan = screen.getByRole('link', { name: 'Plan here: LP 634-1' });
    expect(plan).toHaveAttribute('href', `/build/plan?system=${id64}`);
    await waitFor(() =>
      expect(plan).toHaveAttribute(
        'href',
        expect.stringMatching(
          /^\/build\/plan\?system=6131166483162&find=72063725204411098\.Industrial/u,
        ),
      ),
    );
    await fireEvent.change(
      screen.getByRole('combobox', { name: 'Compare for' }),
      { target: { value: 'Tourism' } },
    );
    expect(plan.getAttribute('href')).toMatch(
      /find=72063725204411098\.Tourism/u,
    );
    const map = screen.getByRole('link', { name: 'Show on map: LP 634-1' });
    expect(map).toHaveAttribute('href', `/map?system=${id64}`);
    await fireEvent.click(map);
    expect(mockedGoto).toHaveBeenCalledWith(`/map?system=${id64}`);
  });

  it('clears them at once, with one press to put them back', async () => {
    compare.set(
      ['42', '43'].map((id) => ({ id64: parseId64(id), name: `C ${id}` })),
    );
    render(CompareTestHost);
    await fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(get(compare).value).toHaveLength(0);
    expect(screen.getByText(/2 systems are taken out/)).toBeInTheDocument();
    await fireEvent.click(screen.getByRole('button', { name: 'Put back' }));
    expect(get(compare).value).toHaveLength(2);
  });

  it('has no automated accessibility violations with a populated comparison', async () => {
    compare.set([
      { id64: parseId64('42'), name: 'Candidate A' },
      { id64: parseId64('43'), name: 'Candidate B' },
    ]);
    const { container } = render(CompareTestHost);
    const result = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });

  it('compares same-reference zero distances and exports them with a reference label', async () => {
    compare.set([
      savedEntry('42', { distance: 0 }),
      savedEntry('43', { distance: 20 }),
    ]);
    const exportCsv = captureCsv();
    render(CompareTestHost);
    const distanceRow = metricRow(/Distance from Sol/);
    expect(within(distanceRow).getAllByRole('cell')[0]).toHaveTextContent(
      /^0\.0 ly best$/u,
    );
    expect(within(distanceRow).getAllByText('best')).toHaveLength(1);
    expect(await exportCsv()).toContain('"Distance from Sol ly","0","20"');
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
  ])('omits distance from the table and CSV for %s', async (_label, fields) => {
    compare.set([savedEntry('42'), savedEntry('43', fields)]);
    const exportCsv = captureCsv();
    render(CompareTestHost);
    expect(
      screen.queryByRole('rowheader', { name: /Distance from/ }),
    ).not.toBeInTheDocument();
    expect(await exportCsv()).not.toMatch(/Distance from/);
  });

  // Found from different places, they are measured from the member.
  it.each([
    ['the other commander, by name', true, 'Test Commander One', '5.0 ly'],
    ['Sol where nobody has a known place', false, 'Sol', '13.0 ly'],
  ])(
    'measures, where the one who plays has no known system, from %s, and says so',
    async (_label, known, from, away) => {
      const achenar = { kind: 'anchor', id64: parseId64('7'), name: 'Achenar' };
      compare.set([
        savedEntry('42', { coords: { x: 0, y: 0, z: 0 } }),
        savedEntry('43', {
          coords: { x: 3, y: 4, z: 12 },
          distance_reference: achenar as CompareEntry['distance_reference'],
        }),
      ]);
      const place = known
        ? {
            system: { id64: '7', name: 'Achenar' },
            place: { x: 0, y: 0, z: 12 },
            seen_at: '2026-12-22T20:00:00Z',
          }
        : {};
      const hour = '2026-12-24T19:00:00Z';
      const commanders = [
        {
          ...place,
          commander: 'Test Commander One',
          journal_fid: 'F1',
          plays: { now: false, since: hour, pc: null },
        },
        {
          commander: 'Test Commander Two',
          journal_fid: 'F2',
          plays: { now: true, since: hour, pc: 'laptop' },
        },
      ];
      vi.mocked(getExobiologyLastSeen).mockResolvedValue({
        ...commanders[0],
        commanders,
      });
      session.set({
        loading: false,
        authenticated: true,
        user: { account_id: 'me', commander_name: null, is_owner: false },
      });
      const exportCsv = captureCsv();
      render(CompareTestHost);
      await screen.findByRole('rowheader', { name: `Distance from ${from}` });
      const row = metricRow(new RegExp(`Distance from ${from}`, 'u'));
      expect(within(row).getAllByRole('cell')[1]).toHaveTextContent(away);
      expect(screen.getByTestId('measured-from')).toHaveTextContent(
        known
          ? /^Test Commander Two is playing on the laptop, .* Distances are from Test Commander One instead, last seen in Achenar /u
          : /^Test Commander Two is playing on the laptop, .* Distances are from Sol\./u,
      );
      expect(await exportCsv()).toContain(`"Distance from ${from} ly"`);
    },
  );

  const seven = () =>
    fireEvent.click(
      screen.getByRole('button', {
        name: /^(Each economy|The other economies)/,
      }),
    );

  it("shows each system's economies from Find's facts, what differs first and the rest at a press", async () => {
    compare.set([
      savedEntry('10477373803', { name: 'Sol', elw_count: 1 }),
      savedEntry('6131166483162', { name: 'LP 634-1', elw_count: 1 }),
      savedEntry('13865093965225', { name: 'LHS 1047', elw_count: 1 }),
    ]);
    const exportCsv = captureCsv();
    render(CompareTestHost, {
      props: { asked: { economies: ['Extraction'], order: 'strongest' } },
    });
    const extraction = await waitFor(() => {
      const row = metricRow(/^Extraction$/);
      expect(row).toHaveTextContent('740% at Persephone');
      return row;
    });
    const cells = within(extraction).getAllByRole('cell');
    expect(cells[0]).toHaveTextContent(/^740% at Persephone best$/u);
    expect(cells[1]).toHaveTextContent(/^160% at body 1 a$/u);
    // Said once under the table, and not a row of it.
    expect(screen.queryByRole('rowheader', { name: /Earth-like/ })).toBeNull();
    expect(document.querySelector('[data-compare-alike]')).toHaveTextContent(
      /The same for all: .*Earth-like worlds 1/u,
    );
    expect(screen.queryByRole('rowheader', { name: 'Refinery' })).toBeNull();
    await seven();
    expect(
      within(metricRow(/^Refinery$/)).getAllByRole('cell')[2],
    ).toHaveTextContent('No body suits it');
    // No colony types, scores or tiers, in the table or under the names.
    expect(document.body).not.toHaveTextContent(
      /Tier [SABCD]|Best Colony Potential|Colony fit|Primary colony type|Buildability/u,
    );
    expect(await exportCsv()).toContain('"Extraction","740%","160%","0%"');
    expect(getSystemEconomies).toHaveBeenCalledTimes(3);
  });

  it('compares for another economy than Find was asked for', async () => {
    compare.set([
      savedEntry('10477373803', { name: 'Sol' }),
      savedEntry('6131166483162', { name: 'LP 634-1' }),
    ]);
    render(CompareTestHost, {
      props: { asked: { economies: ['Extraction'], order: 'strongest' } },
    });
    const chosen = screen.getByRole('combobox', { name: 'Compare for' });
    expect(chosen).toHaveValue('Extraction');
    await fireEvent.change(chosen, { target: { value: 'Refinery' } });
    await waitFor(() =>
      expect(metricRow(/^Refinery$/)).toHaveTextContent('400% at Persephone'),
    );
    expect(screen.queryByRole('rowheader', { name: 'Extraction' })).toBeNull();
    await fireEvent.change(chosen, { target: { value: '' } });
    expect(metricRow(/^Strongest economy$/)).toHaveTextContent(
      'Industrial 260% at body 1 a',
    );
  });

  /** HD 52057 as the site answers what it is asked, with a count or without. */
  function answerHd52057(): void {
    vi.mocked(getSystemEconomies).mockImplementation(
      async (_id64, _signal, { economies = [], ground_slots } = {}) =>
        hd52057(
          ground_slots
            ? economies.length > 1
              ? 'counted_pair'
              : 'counted'
            : economies.length > 1
              ? 'pair'
              : economies.length
                ? 'purest'
                : undefined,
        ),
    );
    compare.set([savedEntry(HD_52057, { name: 'HD 52057' })]);
  }
  const lastAsked = () =>
    vi.mocked(getSystemEconomies).mock.calls.at(-1)?.[2] ?? null;
  const planned = () =>
    new URL(
      screen
        .getByRole('link', { name: 'Plan here: HD 52057' })
        .getAttribute('href')!,
      'http://localhost',
    ).searchParams.get('find');

  it('says of a pair what Find says of it, and takes the same to Plan', async () => {
    answerHd52057();
    render(CompareTestHost, {
      props: {
        asked: { economies: ['Industrial', 'Refinery'], order: 'strongest' },
      },
    });
    await waitFor(() =>
      expect(metricRow(/^Industrial$/)).toHaveTextContent('480% at body 16 i'),
    );
    expect(metricRow(/^Refinery$/)).toHaveTextContent('500% at body 16 i');
    expect(lastAsked()).toEqual({ economies: ['Industrial', 'Refinery'] });
    expect(
      screen.getAllByRole('rowheader', { name: /slots there/ }),
    ).toHaveLength(1);
    // One of the two alone was body 6, with six Industrial hubs.
    expect(planned()).toMatch(
      new RegExp(
        `^${HD_16_I}\\.Industrial\\*\\w+\\*4\\.Refinery\\*\\w+\\*3$`,
        'u',
      ),
    );
    const chosen = screen.getByRole('combobox', { name: 'Compare for' });
    expect(chosen).toHaveDisplayValue('Industrial + Refinery');
    // One of them by itself, and back.
    await fireEvent.change(chosen, { target: { value: 'Refinery' } });
    await waitFor(() =>
      expect(metricRow(/^Refinery$/)).toHaveTextContent('980% at body 16 i'),
    );
    expect(lastAsked()).toEqual({});
    await fireEvent.change(chosen, { target: { value: 'as-asked' } });
    expect(metricRow(/^Refinery$/)).toHaveTextContent('500% at body 16 i');
  });

  it('after Purest names the purest body, and says that it is that', async () => {
    answerHd52057();
    render(CompareTestHost, {
      props: { asked: { economies: ['Extraction'], order: 'purest' } },
    });
    await waitFor(() =>
      expect(metricRow(/^Extraction, cleaner markets$/)).toHaveTextContent(
        '740% at body 7',
      ),
    );
    expect(lastAsked()).toEqual({ economies: ['Extraction'], order: 'purest' });
    const chosen = screen.getByRole('combobox', { name: 'Compare for' });
    expect(chosen).toHaveDisplayValue('Extraction, cleaner markets');
    await fireEvent.change(chosen, { target: { value: 'Extraction' } });
    await waitFor(() =>
      expect(metricRow(/^Extraction$/)).toHaveTextContent('999% at body 6'),
    );
  });

  it('goes by the slots the member counted, and says so', async () => {
    answerHd52057();
    render(CompareTestHost, {
      props: { asked: { economies: ['Refinery'], order: 'strongest' } },
    });
    await waitFor(() =>
      expect(metricRow(/^Refinery$/)).toHaveTextContent('980% at body 16 i'),
    );
    expect(document.querySelector('[data-compare-counted]')).toBeNull();
    countedAtHd52057(2);
    await waitFor(() =>
      expect(metricRow(/^Refinery$/)).toHaveTextContent('720% at body 6'),
    );
    expect(lastAsked()).toEqual({ ground_slots: { [HD_16_I]: 2 } });
    expect(document.querySelector('[data-compare-counted]')).toHaveTextContent(
      'Where you counted ground slots, the numbers go by your count.',
    );
    expect(planned()).toMatch(/^828662331604460109\.Refinery\*\w+\*6$/u);
  });

  it('says where Find keeps no facts for a system, and retries one that could not be read', async () => {
    vi.mocked(getSystemEconomies).mockImplementation(async (id64) => {
      if (id64 === '43')
        throw new ApiError(503, '/api/find/economy/system/43', {});
      throw new ApiError(404, `/api/find/economy/system/${id64}`, {});
    });
    compare.set([savedEntry('42'), savedEntry('43')]);
    render(CompareTestHost);
    expect(
      await screen.findByText(
        'Find knows nothing of its economies: it is over 500 ly from where people live.',
      ),
    ).toBeVisible();
    const economy = metricRow(/^Strongest economy$/);
    await waitFor(
      () =>
        expect(within(economy).getAllByRole('cell')[1]).toHaveTextContent(
          'Unknown',
        ),
      { timeout: 3_000 },
    );
    expect(within(economy).getAllByRole('cell')[0]).toHaveTextContent(
      'We have no economy figures for this one',
    );
    const calls = vi.mocked(getSystemEconomies).mock.calls.length;
    answerRecorded();
    vi.mocked(getSystemEconomies).mockResolvedValueOnce(
      recordedSystemEconomies('sol-economies.json'),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Try Candidate 43 again' }),
    );
    await waitFor(() =>
      expect(within(economy).getAllByRole('cell')[1]).toHaveTextContent(
        /\d% at Persephone|\d% at body/u,
      ),
    );
    expect(vi.mocked(getSystemEconomies).mock.calls.length).toBe(calls + 1);
  });

  it('has no automated accessibility violations for comparison notes and snapshot provenance', async () => {
    compare.set([savedEntry('42'), savedEntry('43', { distance: 0 })]);
    const { container } = render(CompareTestHost);
    const result = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });

  it('carries the originating Explore query and anchor state through the Inspect link', async () => {
    mockedPage.url = new URL(
      'http://localhost/find?archetype=mining&min-tier=A&page_size=1&offset=2&selected=99',
    );
    mockedPage.state = {
      anchor: { id64: '7', name: 'Reference', x: 10, y: 20, z: 30 },
    };
    compare.set([{ id64: parseId64('42'), name: 'Candidate' }]);
    render(CompareTestHost);
    const link = screen.getByRole('link', { name: 'Candidate' });
    const destination = new URL(link.getAttribute('href')!, 'http://localhost');
    expect(destination.pathname).toBe('/system');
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
