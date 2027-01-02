import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import axe from 'axe-core';
import { tick } from 'svelte';
import * as api from '$lib/api/client';
import { queryClient, queryKeys } from '$lib/api/query';
import { parseId64 } from '$lib/domain/id64';
import { applicationStores } from '$lib/persistence/stores';
import { GLOSSARY } from '$lib/words/glossary';
import { recorded, recordedNothing } from './economy-fixtures';
import type { ExploreAnchor } from './navigation';
import ExploreWorkspaceTestHost from './ExploreWorkspaceTestHost.svelte';
import { ExploreViewState } from './explore-view-state.svelte';

const { mockedPage, mockedGoto } = vi.hoisted(() => ({
  mockedPage: {
    url: new URL('http://localhost/find'),
    state: {} as App.PageState,
  },
  mockedGoto: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('$app/state', () => ({ page: mockedPage }));
vi.mock('$app/navigation', () => ({ goto: mockedGoto }));
vi.mock('$lib/api/client', async (loadOriginal) => {
  const original = await loadOriginal<typeof import('$lib/api/client')>();
  return {
    ...original,
    autocompleteSystems: vi.fn(),
    findByEconomy: vi.fn(),
    getSystemPlace: vi.fn(),
    getCatalogueViewportSystems: vi.fn(),
    getCommanderTravelHeatmap: vi.fn(),
    getCommanderJournalSummary: vi.fn(),
    getAuthSession: vi.fn(),
  };
});

function stubRuntime(): void {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    },
  );
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
  }));
}

function mockFacadeDefaults(): void {
  localStorage.clear();
  Object.defineProperties(mockedPage, {
    url: {
      configurable: true,
      writable: true,
      value: new URL('http://localhost/find'),
    },
    state: { configurable: true, writable: true, value: {} },
  });
  mockedGoto.mockImplementation(async () => undefined);
  vi.mocked(api.autocompleteSystems).mockResolvedValue({ results: [] });
  mockedPage.url = new URL('http://localhost/find');
  // Find answers nothing until a test says otherwise: the live site's
  // answer to a search it found nothing for.
  vi.mocked(api.findByEconomy).mockResolvedValue(recordedNothing());
  vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue({
    systems: [],
    truncated: false,
  });
  vi.mocked(api.getCommanderTravelHeatmap).mockResolvedValue({
    mode: 'markers',
    visits: [],
    count: 0,
    truncated: false,
  });
  vi.mocked(api.getCommanderJournalSummary).mockResolvedValue({
    imported_files: 1,
  });
  vi.mocked(api.getAuthSession).mockResolvedValue({
    authenticated: false,
    user: null,
  });
}

const anchorA: ExploreAnchor = {
  id64: parseId64('9007199254740993'),
  name: 'Anchor A',
  x: 10,
  y: 20,
  z: 30,
};
const anchorB: ExploreAnchor = {
  id64: parseId64('9007199254740994'),
  name: 'Anchor B',
  x: -10,
  y: -20,
  z: -30,
};
// Find's answers here are the live site's (./economy-fixtures): the first
// three systems of the band with no economy chosen. A test that pages
// through them gets them cut to its page, with the total set to three; no
// other value is changed.
const RECORDED_BAND = recorded('none-band');
const rankedRows = RECORDED_BAND.results.slice(0, 3);
const [FIRST, SECOND] = rankedRows.map((row) => row.name!);
/** A name as it is matched inside a regular expression. */
const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
/** Text that starts with a system's name, as a line's button does. */
const startsWith = (name: string) => new RegExp(`^${escaped(name)}`, 'u');

function finderPage(
  offset: number,
  pageSize = 1,
  total = 3,
): api.EconomyFindResponse {
  return {
    ...RECORDED_BAND,
    results: rankedRows.slice(offset, Math.min(total, offset + pageSize)),
    page: {
      page_size: pageSize,
      offset,
      total,
      navigable_total: total,
      count: Math.max(0, Math.min(pageSize, total - offset)),
      navigation_limit: 1_000,
      truncation: { source: 'local-search' as const, total_is_capped: false },
    },
  };
}

function mockRankedPages(total = 3): void {
  vi.mocked(api.findByEconomy).mockImplementation(
    async (request, _signal, _anchor, pageSize) =>
      finderPage(request.from ?? 0, pageSize ?? request.size ?? 50, total),
  );
}

function anchorDetail(anchor: ExploreAnchor): api.SystemDetail {
  return {
    ...anchor,
    lifecycleState: 'ACTIVE',
    sourceBodyCount: null,
    loadedBodyCount: 0,
    sourceUpdatedAt: null,
    bodies: [],
    stations: [],
  };
}

/**
 * The address of a search as Find writes it: an address without
 * `by=economy` (as these tests write most) is given it, where Find puts it,
 * after the page and the selection. The rest is left exactly as written.
 */
function asFindWritesIt(query: string): string {
  const parts = query ? query.split('&') : [];
  if (parts.some((part) => part.split('=')[0] === 'by')) return query;
  const leading = ['page_size', 'offset', 'selected', 'system'];
  let at = 0;
  while (at < parts.length && leading.includes(parts[at].split('=')[0]))
    at += 1;
  parts.splice(at, 0, 'by=economy');
  return parts.join('&');
}

function renderEnabled(
  rawQuery = 'page_size=1',
  state: App.PageState = {},
  viewState?: ExploreViewState,
) {
  const query = asFindWritesIt(rawQuery);
  const entries = [{ url: new URL(`http://localhost/find?${query}`), state }];
  let index = 0;
  mockedGoto.mockImplementation(
    async (destination: string | URL, options = {}) => {
      const entry = {
        url: new URL(destination, mockedPage.url),
        state: options.state ?? {},
      };
      if (options.replaceState) entries[index] = entry;
      else {
        entries.splice(index + 1);
        entries.push(entry);
        index += 1;
      }
      mockedPage.url = entry.url;
      mockedPage.state = entry.state;
    },
  );
  const stateOwner =
    viewState ?? new ExploreViewState(() => mockedPage, applicationStores);
  const component = render(ExploreWorkspaceTestHost, {
    viewState: stateOwner,
    initialPage: entries[0],
    installPage(model) {
      Object.defineProperties(mockedPage, {
        url: {
          configurable: true,
          get: () => model.url,
          set: (url: URL) => {
            model.url = url;
          },
        },
        state: {
          configurable: true,
          get: () => model.state,
          set: (state: App.PageState) => {
            model.state = state;
          },
        },
      });
    },
  });
  return {
    rerender: component.rerender,
    back() {
      index -= 1;
      mockedPage.url = entries[index].url;
      mockedPage.state = entries[index].state;
    },
    forward() {
      index += 1;
      mockedPage.url = entries[index].url;
      mockedPage.state = entries[index].state;
    },
    restore(query: string, restored: App.PageState = state) {
      mockedPage.url = new URL(
        `http://localhost/find?${asFindWritesIt(query)}`,
      );
      mockedPage.state = restored;
    },
  };
}

async function expectPage(index: number): Promise<void> {
  await waitFor(() =>
    expect(
      within(screen.getByRole('list', { name: 'System results' })).getByText(
        rankedRows[index].name!,
      ),
    ).toBeInTheDocument(),
  );
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty(
      'disabled',
      index === 2,
    ),
  );
  const list = screen.getByRole('list', { name: 'System results' });
  expect(within(list).getAllByRole('listitem')).toHaveLength(1);
  expect(
    within(list).getByRole('heading', { name: rankedRows[index].name! }),
  ).toBeInTheDocument();
  expect(
    screen.getByText(`${index + 1} to ${index + 1} of 3`),
  ).toBeInTheDocument();
}

const emptyResultsPrompt =
  'Choose an economy, or search for a system to see what is near it.';

function expectEmptyResults(): void {
  expect(screen.getByText(emptyResultsPrompt)).toBeInTheDocument();
  expect(
    screen.queryByRole('region', { name: /^(Near|Systems|Galaxy-wide)/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('list', { name: 'System results' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', {
      name: new RegExp(
        `^(Pin|Compare|Watch) (${rankedRows.map((row) => escaped(row.name!)).join('|')})`,
        'u',
      ),
    }),
  ).not.toBeInTheDocument();
}

describe('ExploreWorkspace search intent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    localStorage.clear();
    stubRuntime();
    mockFacadeDefaults();
    mockRankedPages();
    vi.mocked(api.autocompleteSystems).mockResolvedValue({
      results: [anchorA],
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('starts empty without requesting results, even with cached rows', async () => {
    const request: api.EconomyFindRequest = {
      scope: 'band',
      economies: [],
      reach_ly: 250,
      size: 50,
      from: 0,
    };
    queryClient.setQueryData(
      queryKeys.findByEconomy(request, null, 50),
      finderPage(0, request.size),
    );
    renderEnabled('');
    expectEmptyResults();
    expect(api.getCatalogueViewportSystems).not.toHaveBeenCalled();
    expect(api.findByEconomy).not.toHaveBeenCalled();
    expect(
      screen.queryByText(/Searching systems|Building a real-system shortlist/),
    ).not.toBeInTheDocument();
  });

  it('keeps the chosen reach when a system is picked from the suggestions', async () => {
    renderEnabled('reach=500');
    const input = screen.getByRole('combobox', { name: 'System name' });
    await fireEvent.input(input, { target: { value: 'Anchor' } });
    await fireEvent.click(
      await screen.findByRole('option', { name: /Anchor A/ }),
    );
    await screen.findByRole('heading', { name: FIRST });
    expect(mockedPage.url.searchParams.get('reach')).toBe('500');
    expect(vi.mocked(api.findByEconomy).mock.lastCall?.[0].reach_ly).toBe(500);
  });

  it('loads nearby results only after an autocomplete anchor is chosen, then clears the rows', async () => {
    renderEnabled('');
    const input = screen.getByRole('combobox', { name: 'System name' });
    await fireEvent.input(input, { target: { value: 'Anchor' } });
    const option = await screen.findByRole('option', { name: /Anchor A/ });
    expect(api.findByEconomy).not.toHaveBeenCalled();
    await fireEvent.click(option);
    await screen.findByRole('heading', { name: FIRST });
    expect(
      screen.getByRole('heading', { name: 'Near Anchor A' }),
    ).toBeInTheDocument();
    expect(vi.mocked(api.findByEconomy).mock.calls[0][0]).toEqual({
      scope: 'near',
      economies: [],
      reference_coords: { x: 10, y: 20, z: 30 },
      radius_ly: 250,
      reach_ly: 250,
      claimable: true,
      size: 50,
      from: 0,
    });
    const calls = vi.mocked(api.findByEconomy).mock.calls.length;
    await fireEvent.input(input, { target: { value: '' } });
    await waitFor(expectEmptyResults);
    expect(api.findByEconomy).toHaveBeenCalledTimes(calls);
  });

  it('loads an anchor restored from page state and reacts to history restoring or clearing it', async () => {
    const history = renderEnabled('', { anchor: anchorA });
    await screen.findByRole('heading', { name: FIRST });
    expect(
      screen.getByRole('heading', { name: 'Near Anchor A' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'System name' })).toHaveValue(
      'Anchor A',
    );
    history.restore('', { anchor: anchorB });
    await waitFor(() =>
      expect(
        vi.mocked(api.findByEconomy).mock.lastCall?.[0].reference_coords,
      ).toEqual({ x: -10, y: -20, z: -30 }),
    );
    expect(
      screen.getByRole('heading', { name: 'Near Anchor B' }),
    ).toBeInTheDocument();
    history.restore('', {});
    await waitFor(expectEmptyResults);
    expect(api.findByEconomy).toHaveBeenCalledTimes(2);
  });

  it('stays empty when the search is cleared before its response arrives', async () => {
    let finish!: (page: ReturnType<typeof finderPage>) => void;
    vi.mocked(api.findByEconomy).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const navigation = renderEnabled('');
    navigation.restore('', { anchor: anchorA });
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(1));
    await fireEvent.input(
      screen.getByRole('combobox', { name: 'System name' }),
      { target: { value: '' } },
    );
    await waitFor(expectEmptyResults);
    finish(finderPage(0, 50));
    await tick();
    expectEmptyResults();
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
  });
});

describe('ExploreWorkspace results, paging and selection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    localStorage.clear();
    stubRuntime();
    mockFacadeDefaults();
    mockRankedPages();
    vi.mocked(api.getSystemPlace).mockImplementation(async (id64) => ({
      id64,
      name: `Restored ${id64}`,
      lifecycleState: 'ACTIVE',
      x: 50,
      y: 60,
      z: 70,
      sourceBodyCount: null,
      loadedBodyCount: 0,
      sourceUpdatedAt: null,
      bodies: [],
      stations: [],
    }));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(['offset=1', 'offset=0', 'page_size=2'])(
    'loads an explicit Finder deep link without an anchor: %s',
    async (query) => {
      renderEnabled(query);
      await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(1));
      expect(vi.mocked(api.findByEconomy).mock.calls[0][0]).toMatchObject({
        scope: 'band',
        economies: [],
      });
      expect(
        screen.getByRole('heading', { name: 'Most ground to build on' }),
      ).toBeInTheDocument();
      expect(screen.queryByText(emptyResultsPrompt)).not.toBeInTheDocument();
    },
  );

  it.each(['min-tier=A', 'archetype=any', 'archetype=flexible&min-tier=A'])(
    'opens an old colony-type link with nothing chosen, and says its options were removed: %s',
    async (query) => {
      renderEnabled(query);
      await screen.findByText(
        'A part of this link was not understood, and is left out.',
      );
      expect(mockedPage.url.search).toBe(
        `?${asFindWritesIt('by=economy&claimable=now')}`,
      );
      expect(screen.getByText(emptyResultsPrompt)).toBeInTheDocument();
      expect(api.findByEconomy).not.toHaveBeenCalled();
    },
  );

  it('keeps an offset-only deep link active when its last-page correction removes the offset', async () => {
    renderEnabled('offset=9');
    await screen.findByRole('heading', { name: FIRST });
    expect(mockedPage.url.search).toBe(`?${asFindWritesIt('by=economy')}`);
    expect(
      vi.mocked(api.findByEconomy).mock.calls.map(([request]) => request.from),
    ).toEqual([9, 0]);
    expect(
      screen.getByRole('heading', { name: 'Most ground to build on' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(emptyResultsPrompt)).not.toBeInTheDocument();
  });

  it('keeps results when Previous removes the last Finder URL parameter', async () => {
    renderEnabled('offset=1');
    await screen.findByRole('heading', { name: SECOND });
    await fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    await screen.findByRole('heading', { name: FIRST });
    expect(mockedPage.url.search).toBe(`?${asFindWritesIt('by=economy')}`);
    expect(
      vi.mocked(api.findByEconomy).mock.calls.map(([request]) => request.from),
    ).toEqual([1, 0]);
    expect(screen.queryByText(emptyResultsPrompt)).not.toBeInTheDocument();
  });

  it('clears the anchor without another request and restores it with Back', async () => {
    const history = renderEnabled('', { anchor: anchorA });
    await screen.findByRole('heading', { name: FIRST });
    await fireEvent.click(
      screen.getByRole('button', { name: 'Stop searching near Anchor A' }),
    );
    await waitFor(expectEmptyResults);
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
    history.back();
    await screen.findByRole('heading', { name: FIRST });
    expect(
      screen.getByRole('heading', { name: 'Near Anchor A' }),
    ).toBeInTheDocument();
  });

  it('keeps the list empty when a cleared anchor request finishes late', async () => {
    let finish!: (page: ReturnType<typeof finderPage>) => void;
    vi.mocked(api.findByEconomy).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    renderEnabled('', { anchor: anchorA });
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(1));
    await fireEvent.click(
      screen.getByRole('button', { name: 'Stop searching near Anchor A' }),
    );
    await waitFor(expectEmptyResults);
    finish(finderPage(0, 50));
    await tick();
    expectEmptyResults();
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
  });

  it.each([
    [0, '0 results on this page.'],
    [1, '1 result on this page.'],
    [3, '3 results on this page.'],
  ])('announces the correct status for %i rows', async (count, status) => {
    mockRankedPages(count);
    renderEnabled('page_size=3');

    expect(await screen.findByText(status)).toBeInTheDocument();
  });

  /** A page as the API answers it before its matches are counted. */
  function uncountedPage(offset: number, pageSize: number, total = 3) {
    const counted = finderPage(offset, pageSize, total);
    const reaches = offset + counted.page.count;
    return {
      ...counted,
      page: {
        ...counted.page,
        // Not a count: how many matches the page shows there to be.
        total: reaches,
        navigable_total: counted.page.count >= pageSize ? reaches + 1 : reaches,
        truncation: {
          source: 'local-search' as const,
          total_is_capped: false,
          total_is_counted: false,
        },
      },
    };
  }
  const countsAskedFor = () =>
    vi
      .mocked(api.findByEconomy)
      .mock.calls.filter(([request]) => request.wait_for_count === true);

  it('shows the rows before a slow count, asks for the count on its own, and puts it in when it comes', async () => {
    // Seen on the live site on 15 Nov 2026: the first "Manufacturing Hub
    // near Sol" after the weekly backup failed after 18 s, because its count
    // passed the database's time limit, though its rows had been read in
    // under a second. The API now answers the rows without the count.
    let answerCount!: (page: ReturnType<typeof finderPage>) => void;
    vi.mocked(api.findByEconomy).mockImplementation(
      async (request, _signal, _anchor, pageSize) => {
        const size = pageSize ?? request.size ?? 50;
        if (request.wait_for_count)
          return new Promise((resolve) => {
            answerCount = () => resolve(finderPage(request.from ?? 0, size));
          });
        return uncountedPage(request.from ?? 0, size);
      },
    );
    renderEnabled('page_size=1');
    await screen.findByText('1 to 1');
    expect(screen.getByText('Counting the matches…')).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'System results' })).getByText(
        FIRST,
      ),
    ).toBeInTheDocument();
    // The page is full, so the next one can be asked for meanwhile.
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    // The same search, told to wait for its count, once.
    await waitFor(() => expect(countsAskedFor()).toHaveLength(1));
    expect(countsAskedFor()[0][0]).toMatchObject({
      size: 1,
      from: 0,
      wait_for_count: true,
    });

    answerCount(finderPage(0, 1));
    await screen.findByText('1 to 1 of 3');
    expect(screen.queryByText('Counting the matches…')).toBeNull();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    expect(countsAskedFor()).toHaveLength(1);
  });

  it('says so when the matches could not be counted, and still pages to the end', async () => {
    vi.mocked(api.findByEconomy).mockImplementation(
      async (request, _signal, _anchor, pageSize) => {
        const size = pageSize ?? request.size ?? 50;
        // The count, given the whole time limit, still does not come.
        if (request.wait_for_count)
          return uncountedPage(request.from ?? 0, size);
        return uncountedPage(request.from ?? 0, size);
      },
    );
    renderEnabled('page_size=2');
    await screen.findByText('1 to 2');
    await screen.findByText(
      /^At least 2\s+matches; they could not be counted in\s+time\.$/u,
    );
    expect(screen.queryByText('Counting the matches…')).toBeNull();
    const next = screen.getByRole('button', { name: 'Next' });
    expect(next).toBeEnabled();
    await fireEvent.click(next);
    // The second page is short: it holds the last of the three matches,
    // which the API reports as a count.
    vi.mocked(api.findByEconomy).mockImplementation(
      async (request, _signal, _anchor, pageSize) =>
        finderPage(request.from ?? 0, pageSize ?? request.size ?? 50),
    );
    await screen.findByText('3 to 3 of 3');
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('says so, and keeps the rows, when asking for the count fails', async () => {
    vi.mocked(api.findByEconomy).mockImplementation(
      async (request, _signal, _anchor, pageSize) => {
        if (request.wait_for_count)
          throw new api.ApiError(503, '/api/find/economy', {});
        return uncountedPage(request.from ?? 0, pageSize ?? request.size ?? 50);
      },
    );
    renderEnabled('page_size=1');
    await screen.findByText(
      /^At least 1\s+match; they could not be counted in\s+time\.$/u,
    );
    expect(
      within(screen.getByRole('list', { name: 'System results' })).getByText(
        FIRST,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(countsAskedFor()).toHaveLength(1);
  });

  it('asks for no count on its own where the page came with one', async () => {
    renderEnabled('page_size=1');
    await screen.findByText('1 to 1 of 3');
    await new Promise((done) => setTimeout(done, 20));
    expect(countsAskedFor()).toHaveLength(0);
  });

  it('styles both paging buttons and keeps Previous disabled on the first page', async () => {
    renderEnabled('page_size=1');
    await screen.findByText('1 result on this page.');

    const paging = within(
      screen.getByRole('navigation', { name: 'Result pages' }),
    );
    const previous = paging.getByRole('button', { name: 'Previous' });
    const next = paging.getByRole('button', { name: 'Next' });
    expect(previous).toHaveClass('kit-key');
    expect(next).toHaveClass('kit-key');
    expect(previous).toBeDisabled();
    expect(next).toBeEnabled();
  });

  it('keeps one-row page requests, range and list together across three pages', async () => {
    renderEnabled('page_size=1');
    for (let index = 0; index < 3; index += 1) {
      await expectPage(index);
      expect(screen.getByRole('button', { name: 'Previous' })).toHaveProperty(
        'disabled',
        index === 0,
      );
      if (index < 2)
        await fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    }
    expect(
      vi
        .mocked(api.findByEconomy)
        .mock.calls.map(([request, , , pageSize]) => ({
          size: request.size,
          from: request.from,
          pageSize,
        })),
    ).toEqual([0, 1, 2].map((from) => ({ size: 1, from, pageSize: 1 })));
  });

  it('replaces a positive stale offset once and refetches with the committed anchor', async () => {
    renderEnabled(`page_size=1&offset=9&view=cards&near=${anchorA.id64}`, {
      anchor: anchorA,
    });
    await screen.findByText('Page reset to the last available results.');
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(2));
    expect(mockedGoto).toHaveBeenCalledTimes(1);
    expect(mockedGoto).toHaveBeenCalledWith(
      `/find?${asFindWritesIt(`page_size=1&offset=2&view=cards&near=${anchorA.id64}`)}`,
      expect.objectContaining({
        replaceState: true,
        state: { anchor: anchorA, finderRequested: true },
      }),
    );
    expect(
      vi.mocked(api.findByEconomy).mock.calls.map(([request]) => ({
        from: request.from,
        reference: request.reference_coords,
      })),
    ).toEqual([
      { from: 9, reference: { x: 10, y: 20, z: 30 } },
      { from: 2, reference: { x: 10, y: 20, z: 30 } },
    ]);
    await expectPage(2);
    expect(screen.queryByText(/No systems match/)).not.toBeInTheDocument();
  });

  it('resets offset on a page-size commit and resizes the list page', async () => {
    renderEnabled('page_size=1&offset=1');
    await screen.findByRole('heading', { name: SECOND });
    // Results per page sits with Previous and Next, under the list.
    const pageSize = screen.getByRole('spinbutton', {
      name: 'Results per page',
    });
    expect(
      screen.getByRole('navigation', { name: 'Result pages' }),
    ).toContainElement(pageSize);
    await fireEvent.change(pageSize, { target: { value: '2' } });
    await screen.findByText('1 to 2 of 3');
    expect(mockedPage.url.searchParams.has('offset')).toBe(false);
    expect(api.findByEconomy).toHaveBeenLastCalledWith(
      expect.objectContaining({ size: 2, from: 0 }),
      expect.anything(),
      null,
      2,
    );
    expect(
      within(screen.getByRole('list', { name: 'System results' })).getAllByRole(
        'listitem',
      ),
    ).toHaveLength(2);
  });

  it('canonicalizes a fresh huge offset before the first request reaches the API', async () => {
    vi.mocked(api.findByEconomy).mockImplementation(async (request) => ({
      ...finderPage(request.from ?? 0, 1, 1_000),
      results: [rankedRows[0]],
    }));
    renderEnabled('page_size=1&offset=2000000000');
    await screen.findByRole('heading', { name: FIRST });
    expect(mockedGoto).toHaveBeenCalledTimes(1);
    expect(mockedGoto).toHaveBeenCalledWith(
      `/find?${asFindWritesIt('page_size=1&offset=999')}`,
      expect.objectContaining({ replaceState: true }),
    );
    expect(
      vi.mocked(api.findByEconomy).mock.calls.map(([request]) => ({
        from: request.from,
        size: request.size,
      })),
    ).toEqual([{ from: 999, size: 1 }]);
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
  });

  it('canonicalizes a non-finite restored anchor as unanchored before dispatch', async () => {
    renderEnabled('page_size=1', { anchor: { ...anchorA, x: Infinity } });
    await screen.findByRole('heading', { name: FIRST });
    expect(mockedPage.state.anchor).toBeNull();
    expect(mockedGoto).toHaveBeenCalledTimes(1);
    expect(mockedGoto.mock.calls[0][1].replaceState).toBe(true);
    expect(api.findByEconomy).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'band' }),
      expect.anything(),
      null,
      1,
    );
    expect(
      screen.queryByRole('button', { name: /Stop searching near/ }),
    ).not.toBeInTheDocument();
  });

  it('keeps old envelopes visibly updating during history navigation without correcting from placeholder totals', async () => {
    let finish!: (response: api.EconomyFindResponse) => void;
    vi.mocked(api.findByEconomy).mockImplementation((request) => {
      if (request.from === 9)
        return new Promise((resolve) => {
          finish = resolve;
        });
      return Promise.resolve(finderPage(0, 1, 1));
    });
    const history = renderEnabled('page_size=1');
    await screen.findByRole('heading', { name: FIRST });
    history.restore('page_size=1&offset=9&by=economy');
    await screen.findByText(/Updating…/);
    expect(screen.getByRole('heading', { name: FIRST })).toBeInTheDocument();
    expect(mockedGoto).not.toHaveBeenCalled();
    finish({ ...finderPage(9, 1, 10), results: [rankedRows[2]] });
    await screen.findByText('10 to 10 of 10');
    expect(mockedGoto).not.toHaveBeenCalled();
  });

  it('clears anchor state in one push, preserves selection/detail, resets offset and restores anchor with Back', async () => {
    const history = renderEnabled(
      `page_size=1&offset=1&selected=9007199254741001&system=9007199254741002&view=cards&near=${anchorA.id64}`,
      { anchor: anchorA },
    );
    await screen.findByRole('heading', { name: SECOND });
    await fireEvent.click(
      screen.getByRole('button', { name: 'Stop searching near Anchor A' }),
    );
    await screen.findByText(
      'No system is chosen to search from: these are the best anywhere.',
    );
    expect(mockedPage.state.anchor).toBeNull();
    expect(mockedPage.url.search).toBe(
      `?${asFindWritesIt('page_size=1&selected=9007199254741001&system=9007199254741002&view=cards')}`,
    );
    expect(mockedGoto).toHaveBeenCalledTimes(1);
    expect(mockedGoto.mock.calls[0][1].replaceState).toBe(false);
    expect(screen.getByRole('combobox', { name: 'System name' })).toHaveFocus();
    expect(screen.getByRole('combobox', { name: 'System name' })).toHaveValue(
      '',
    );
    expect(
      screen.queryByRole('button', { name: /Stop searching near/ }),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(api.findByEconomy).toHaveBeenLastCalledWith(
        expect.objectContaining({ scope: 'band', from: 0 }),
        expect.anything(),
        null,
        1,
      ),
    );
    history.back();
    await screen.findByRole('button', { name: 'Stop searching near Anchor A' });
    expect(screen.getByRole('combobox', { name: 'System name' })).toHaveValue(
      'Anchor A',
    );
    await waitFor(() =>
      expect(api.findByEconomy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          reference_coords: { x: 10, y: 20, z: 30 },
          from: 1,
        }),
        expect.anything(),
        { id64: anchorA.id64, name: anchorA.name },
        1,
      ),
    );
  });

  it('exposes the search box clear button with no automated accessibility violations', async () => {
    renderEnabled('page_size=1', { anchor: anchorA });
    const clear = await screen.findByRole('button', {
      name: 'Stop searching near Anchor A',
    });
    // An × inside the search box; its name says what it does.
    expect(clear.closest('.search-control')).toContainElement(
      screen.getByRole('combobox', { name: 'System name' }),
    );
    expect(clear.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(clear).toHaveAttribute('type', 'button');
    expect(clear.tabIndex).toBe(0);
    const result = await axe.run(clear.parentElement!, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });

  it('commits anchor B and restores anchor A coordinates, input, selection and offset with Back', async () => {
    vi.mocked(api.autocompleteSystems).mockResolvedValue({
      results: [anchorB],
    });
    const history = renderEnabled(
      'page_size=1&offset=1&selected=9007199254740993',
      { anchor: anchorA },
    );
    await screen.findByRole('heading', { name: SECOND });
    await fireEvent.input(
      screen.getByRole('combobox', { name: 'System name' }),
      { target: { value: 'Anchor B' } },
    );
    await fireEvent.click(
      await screen.findByRole('option', { name: /Anchor B/ }),
    );
    await waitFor(() => expect(mockedPage.state.anchor).toEqual(anchorB));
    expect(mockedPage.url.search).toBe(
      `?${asFindWritesIt('page_size=1&selected=9007199254740994&near=9007199254740994')}`,
    );
    history.back();
    await screen.findByRole('button', { name: 'Stop searching near Anchor A' });
    expect(screen.getByRole('combobox', { name: 'System name' })).toHaveValue(
      'Anchor A',
    );
    expect(mockedPage.url.search).toBe(
      `?${asFindWritesIt('page_size=1&offset=1&selected=9007199254740993&near=9007199254740993')}`,
    );
    await waitFor(() =>
      expect(api.findByEconomy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          reference_coords: { x: 10, y: 20, z: 30 },
          from: 1,
        }),
        expect.anything(),
        { id64: anchorA.id64, name: anchorA.name },
        1,
      ),
    );
  });

  it('clears URL-owned selection when a history entry omits selected while preserving explicit detail', async () => {
    const history = renderEnabled(`page_size=1&selected=${rankedRows[0].id64}`);
    const line = () =>
      screen.getByRole('button', { name: startsWith(FIRST), pressed: true });
    await waitFor(() => expect(line()).toBeInTheDocument());
    history.restore(`page_size=1&system=${rankedRows[0].id64}`);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: startsWith(FIRST) }),
      ).toHaveAttribute('aria-pressed', 'false'),
    );
    expect(mockedPage.url.searchParams.get('system')).toBe(rankedRows[0].id64);
  });

  it('carries the query and committed anchor on result Inspect navigation', async () => {
    renderEnabled('page_size=1&offset=1&economy=Refinery', {
      anchor: anchorA,
    });
    await screen.findByRole('heading', { name: SECOND });
    // From the panel about the result.
    await fireEvent.click(
      screen.getByRole('button', { name: startsWith(SECOND) }),
    );
    const panel = await screen.findByRole('dialog', {
      name: `Why here? ${SECOND}`,
    });
    const origin = mockedPage.url.searchParams.toString();
    mockedGoto.mockResolvedValueOnce(undefined);
    await fireEvent.click(
      within(panel).getByRole('link', { name: 'System page' }),
    );
    const destination = new URL(mockedGoto.mock.lastCall![0], mockedPage.url);
    expect(destination.pathname).toBe('/system');
    expect(destination.searchParams.get('from')).toBe(origin);
    expect(destination.searchParams.get('system')).toBe(rankedRows[1].id64);
    expect(mockedGoto.mock.lastCall![1].state.anchor).toEqual(anchorA);
  });

  it('preserves picker and pagination focus instead of focusing results on ordinary refetches', async () => {
    renderEnabled('page_size=1', { anchor: anchorA });
    await expectPage(0);
    const next = screen.getByRole('button', { name: 'Next' });
    next.focus();
    await fireEvent.click(next);
    await screen.findByRole('heading', { name: SECOND });
    await waitFor(() => expect(next).toHaveFocus());
    const picker = screen.getByRole('combobox', { name: 'Economy' });
    picker.focus();
    await fireEvent.change(picker, { target: { value: 'Refinery' } });
    await waitFor(() =>
      expect(vi.mocked(api.findByEconomy).mock.lastCall?.[0]).toMatchObject({
        economies: ['Refinery'],
      }),
    );
    expect(picker).toHaveFocus();
  });

  it('focuses the first result only after an explicit new anchor', async () => {
    vi.mocked(api.autocompleteSystems).mockResolvedValue({
      results: [anchorA],
    });
    renderEnabled('page_size=1');
    await expectPage(0);
    const input = screen.getByRole('combobox', { name: 'System name' });
    input.focus();
    await fireEvent.input(input, { target: { value: 'Anchor A' } });
    await fireEvent.click(
      await screen.findByRole('option', { name: /Anchor A/ }),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'System results' })).getByRole(
          'button',
          { name: startsWith(FIRST) },
        ),
      ).toHaveFocus(),
    );
    expect(mockedPage.state.anchor).toEqual(anchorA);
  });
});

describe('Find’s Bookmarks panel and Compare pop-out', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    localStorage.clear();
    stubRuntime();
    mockFacadeDefaults();
    mockRankedPages();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('opens the bookmarks beside the results, and closes it with Escape', async () => {
    renderEnabled('');
    const open = screen.getByRole('button', {
      name: 'Bookmarks',
    });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    // Not on the page until asked for.
    expect(screen.queryByText(/^Reading your bookmarks/)).toBeNull();
    open.focus();
    await fireEvent.click(open);
    const dialog = await screen.findByRole('dialog', {
      name: 'Bookmarks and notes',
    });
    expect(dialog).toHaveClass('side-panel');
    expect(open).toHaveAttribute('aria-expanded', 'true');
    expect(open).toHaveAttribute('aria-controls', dialog.id);
    // One title, the panel's.
    expect(
      within(dialog).getAllByRole('heading', { name: 'Bookmarks and notes' }),
    ).toHaveLength(1);
    expect(within(dialog).getByText(/^Reading your bookmarks/)).toBeVisible();
    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Bookmarks and notes' }),
      ).toBeNull(),
    );
    expect(open).toHaveAttribute('aria-expanded', 'false');
    expect(open).toHaveFocus();
  });

  it('opens the bookmarks at once when the address asks for them', async () => {
    renderEnabled('open=saved');
    expect(
      await screen.findByRole('dialog', { name: 'Bookmarks and notes' }),
    ).toBeVisible();
    // The front page's way in is nothing Find has to put right.
    expect(screen.queryByText(/this link was not understood/u)).toBeNull();
  });

  it('opens Compare at once when the address asks for it, beside its own key', async () => {
    renderEnabled('open=compare');
    const box = await screen.findByRole('dialog', { name: 'Compare systems' });
    expect(box).toBeVisible();
    const key = screen.getByRole('button', { name: /^Compare \(/u });
    expect(key).toHaveAttribute('aria-expanded', 'true');
    // Shut, the keyboard is on that key.
    await fireEvent.click(within(box).getByRole('button', { name: 'Close' }));
    expect(key).toHaveFocus();
    expect(screen.queryByText(/this link was not understood/u)).toBeNull();
  });

  it('opens Compare as a pop-out, leaving the bookmarks open', async () => {
    renderEnabled('');
    await fireEvent.click(screen.getByRole('button', { name: 'Bookmarks' }));
    await screen.findByRole('dialog', { name: 'Bookmarks and notes' });
    await fireEvent.click(screen.getByRole('button', { name: 'Compare (0)' }));
    const compare = await screen.findByRole('dialog', {
      name: 'Compare systems',
    });
    expect(
      within(compare).getAllByRole('heading', { name: 'Compare systems' }),
    ).toHaveLength(1);
    expect(within(compare).getByText(/press Compare on each/)).toBeVisible();
    expect(
      screen.getByRole('dialog', { name: 'Bookmarks and notes' }),
    ).toBeInTheDocument();
  });
});

describe('Choosing a result', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    localStorage.clear();
    stubRuntime();
    mockFacadeDefaults();
    mockRankedPages();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('looks nothing up while its new address is on its way', async () => {
    // Near Anchor A, with Anchor A selected, as after choosing it in the
    // search box: its position came with its suggestion.
    renderEnabled(`near=${anchorA.id64}&selected=${anchorA.id64}&page_size=3`, {
      anchor: anchorA,
    });
    const list = await screen.findByRole('list', { name: 'System results' });
    await within(list).findByRole('button', { name: startsWith(SECOND) });
    // In the browser the address changes a moment after the click.
    const arrive = mockedGoto.getMockImplementation()!;
    let landed = 0;
    mockedGoto.mockImplementation(async (...args) => {
      await new Promise((done) => setTimeout(done, 20));
      await arrive(...args);
      landed += 1;
    });
    vi.mocked(api.getSystemPlace).mockClear();
    await fireEvent.click(
      within(list).getByRole('button', { name: startsWith(SECOND) }),
    );
    await waitFor(() => expect(landed).toBe(1));
    await waitFor(() =>
      expect(
        within(list).getByRole('button', { name: startsWith(SECOND) }),
      ).toHaveAttribute('aria-pressed', 'true'),
    );
    // Neither the system searched near nor the chosen one is looked up:
    // both are already known.
    expect(api.getSystemPlace).not.toHaveBeenCalled();
    expect(mockedPage.url.searchParams.get('selected')).toBe(
      rankedRows[1].id64,
    );
  });
});

describe('Explore shareable body search', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    localStorage.clear();
    stubRuntime();
    mockFacadeDefaults();
    mockRankedPages();
    vi.mocked(api.getSystemPlace).mockImplementation(async (id64) =>
      anchorDetail(id64 === anchorB.id64 ? anchorB : anchorA),
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    ['G', 'G star'],
    ['G (White-Yellow) Star', 'G (White-Yellow) Star'],
  ])(
    'renders catalogue star class %s once in the result card',
    async (value, label) => {
      vi.mocked(api.findByEconomy).mockResolvedValue({
        ...finderPage(0, 1),
        results: [{ ...finderPage(0, 1).results[0], main_star_type: value }],
      });
      renderEnabled(`near=${anchorA.id64}`, { anchor: anchorA });
      await screen.findByRole('heading', { name: FIRST });
      const row = within(
        screen.getByRole('list', { name: 'System results' }),
      ).getByRole('listitem');
      expect(within(row).getByText(label, { exact: true })).toBeInTheDocument();
      expect(row).not.toHaveTextContent(/Star star/i);
    },
  );

  it('describes the anchored search scope, bounds the radius choices and includes the radius with card distances', async () => {
    const anchor = { ...anchorA, name: 'Achenar' };
    vi.mocked(api.findByEconomy).mockImplementation(
      async (request, _signal, _anchor, pageSize) => {
        const response = finderPage(
          request.from ?? 0,
          pageSize ?? request.size ?? 50,
        );
        return {
          ...response,
          results: response.results.map((system) => ({
            ...system,
            distance: 12.5,
          })),
        };
      },
    );
    renderEnabled(`near=${anchor.id64}`, { anchor });
    await screen.findByRole('heading', { name: FIRST });

    // Find looks no further than 250 ly from a system, nearest first.
    const scope = 'Within 250 ly of Achenar · nearest first';
    expect(document.getElementById('results-scope')).toHaveTextContent(scope);
    const list = screen.getByRole('list', { name: 'System results' });
    expect(list).toHaveAttribute('aria-describedby', 'results-scope');
    expect(list).toHaveAccessibleDescription(scope);
    // Each line gives its distance; the scope above says how far was searched.
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent(
      '12.50 ly',
    );
    expect(list).not.toHaveTextContent('within');
    const radius = screen.getByRole('combobox', { name: 'Within' });
    expect(radius).toBeEnabled();
    expect(radius).toHaveValue('250');
    expect(
      within(radius)
        .getAllByRole('option')
        .map((option) => ({
          value: (option as HTMLOptionElement).value,
          label: option.textContent,
        })),
    ).toEqual([
      { value: '100', label: '100 ly' },
      { value: '250', label: '250 ly' },
      { value: '500', label: '500 ly' },
      { value: '1000', label: '1,000 ly' },
      { value: '2000', label: '2,000 ly' },
    ]);
    expect(
      within(radius)
        .getAllByRole('option')
        .map((option) => (option as HTMLOptionElement).disabled),
    ).toEqual([false, false, true, true, true]);
    // The explanation is on the word, not on the page.
    expect(screen.queryByText(/How far to look/u)).toBeNull();
    await fireEvent.mouseEnter(screen.getByRole('button', { name: 'Within' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'How far to look from the system you chose: up to 250 ly. With none chosen, Find looks everywhere.',
    );
  });

  it('describes the scope across the band and disables radius without an anchor', async () => {
    renderEnabled('page_size=1');
    await screen.findByRole('heading', { name: FIRST });
    const scope = `Up to 250 ly from where people live · the ${RECORDED_BAND.economy.lists!.depth.toLocaleString('en-US')} systems with the most ground slots`;
    expect(document.getElementById('results-scope')).toHaveTextContent(scope);
    expect(
      screen.getByRole('list', { name: 'System results' }),
    ).toHaveAccessibleDescription(scope);
    const radius = screen.getByRole('combobox', { name: 'Within' });
    expect(radius).toBeDisabled();
    expect(radius).toHaveAccessibleDescription(
      'Only with a system name above.',
    );
  });

  it('commits one radius search, resets pagination and restores its URL on reload', async () => {
    renderEnabled(
      `page_size=1&offset=1&selected=${anchorA.id64}&view=cards&near=${anchorA.id64}`,
      { anchor: anchorA },
    );
    await screen.findByRole('heading', { name: SECOND });
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
    expect(mockedGoto).not.toHaveBeenCalled();

    await fireEvent.change(screen.getByRole('combobox', { name: 'Within' }), {
      target: { value: '100' },
    });
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(2));
    await tick();
    expect(mockedGoto).toHaveBeenCalledTimes(1);
    expect(mockedGoto.mock.calls[0][1].replaceState).toBe(false);
    expect(mockedPage.url.searchParams.get('radius')).toBe('100');
    expect(mockedPage.url.searchParams.has('offset')).toBe(false);
    expect(mockedPage.url.searchParams.get('near')).toBe(anchorA.id64);
    expect(mockedPage.url.searchParams.get('selected')).toBe(anchorA.id64);
    expect(mockedPage.url.searchParams.get('view')).toBe('cards');
    expect(vi.mocked(api.findByEconomy).mock.lastCall?.[0]).toEqual({
      scope: 'near',
      economies: [],
      reference_coords: { x: 10, y: 20, z: 30 },
      radius_ly: 100,
      reach_ly: 250,
      size: 1,
      from: 0,
    });
    expect(document.getElementById('results-scope')).toHaveTextContent(
      'Within 100 ly of Anchor A · nearest first',
    );

    const reloadQuery = mockedPage.url.search.slice(1);
    cleanup();
    queryClient.clear();
    vi.mocked(api.findByEconomy).mockClear();
    mockedGoto.mockClear();
    renderEnabled(reloadQuery);
    await screen.findByRole('heading', { name: FIRST });
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
    expect(mockedGoto).not.toHaveBeenCalled();
    expect(screen.getByRole('combobox', { name: 'Within' })).toHaveValue('100');
    expect(document.getElementById('results-scope')).toHaveTextContent(
      'Within 100 ly of Anchor A · nearest first',
    );
    expect(vi.mocked(api.findByEconomy).mock.lastCall?.[0].radius_ly).toBe(100);
  });

  it('commits one reach search, resets pagination and restores its URL on reload', async () => {
    renderEnabled(`page_size=1&offset=1&view=cards&near=${anchorA.id64}`, {
      anchor: anchorA,
    });
    await screen.findByRole('heading', { name: SECOND });
    const reach = screen.getByRole('combobox', {
      name: 'How near to where people live',
    });
    expect(reach).toBeEnabled();
    expect(reach).toHaveValue('250');
    await fireEvent.mouseEnter(
      screen.getByRole('button', { name: 'People live within' }),
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      GLOSSARY['near-people'].says,
    );
    expect(vi.mocked(api.findByEconomy).mock.lastCall?.[0].reach_ly).toBe(250);

    await fireEvent.change(reach, { target: { value: '500' } });
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(2));
    await tick();
    expect(mockedGoto).toHaveBeenCalledTimes(1);
    expect(mockedPage.url.searchParams.get('reach')).toBe('500');
    expect(mockedPage.url.searchParams.has('offset')).toBe(false);
    expect(mockedPage.url.searchParams.get('view')).toBe('cards');
    expect(vi.mocked(api.findByEconomy).mock.lastCall?.[0]).toEqual({
      scope: 'near',
      economies: [],
      reference_coords: { x: 10, y: 20, z: 30 },
      radius_ly: 250,
      reach_ly: 500,
      size: 1,
      from: 0,
    });

    const reloadQuery = mockedPage.url.search.slice(1);
    cleanup();
    queryClient.clear();
    vi.mocked(api.findByEconomy).mockClear();
    mockedGoto.mockClear();
    renderEnabled(reloadQuery);
    await screen.findByRole('heading', { name: FIRST });
    expect(mockedGoto).not.toHaveBeenCalled();
    expect(
      screen.getByRole('combobox', { name: 'How near to where people live' }),
    ).toHaveValue('500');
    expect(vi.mocked(api.findByEconomy).mock.lastCall?.[0].reach_ly).toBe(500);
  });

  it('keeps the lines of the shown answer while the next radius is loading', async () => {
    // Each recorded system is given a distance of 12.5 ly here (across the
    // band the live site gave none), to see how a line writes a distance.
    const response = {
      ...finderPage(0, 50),
      results: rankedRows.map((system) => ({ ...system, distance: 12.5 })),
    };
    let finish!: (page: typeof response) => void;
    vi.mocked(api.findByEconomy)
      .mockResolvedValueOnce(response)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    renderEnabled(`near=${anchorA.id64}`, {
      anchor: anchorA,
    });
    await screen.findByRole('heading', { name: FIRST });
    const list = screen.getByRole('list', { name: 'System results' });
    // A line gives the system's distance only: no line claims a radius,
    // so none can claim the next one before its answer arrives.
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent(
      '12.50 ly',
    );
    expect(list).not.toHaveTextContent('within');

    await fireEvent.change(screen.getByRole('combobox', { name: 'Within' }), {
      target: { value: '100' },
    });
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(2));
    expect(document.getElementById('results-scope')).toHaveTextContent(
      'Within 100 ly of Anchor A · nearest first',
    );
    const retained = screen.getByRole('list', { name: 'System results' });
    expect(within(retained).getAllByRole('listitem')[0]).toHaveTextContent(
      '12.50 ly',
    );
    expect(retained).not.toHaveTextContent('within');

    finish(response);
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(2));
    expect(
      within(
        await screen.findByRole('list', { name: 'System results' }),
      ).getAllByRole('listitem')[0],
    ).toHaveTextContent('12.50 ly');
  });

  it('clears an invalid radius with the existing notice and searches at the default radius once', async () => {
    renderEnabled(`near=${anchorA.id64}&radius=3000&bodies=elw_count:1-`, {
      anchor: anchorA,
    });
    await screen.findByText(
      'A part of this link was not understood, and is left out.',
    );
    await screen.findByRole('heading', { name: FIRST });
    expect(mockedPage.url.searchParams.has('radius')).toBe(false);
    expect(mockedPage.url.searchParams.get('near')).toBe(anchorA.id64);
    expect(mockedPage.url.searchParams.get('bodies')).toBe('elw_count:1-');
    // The default radius, 500 ly, is more than Find looks from a system.
    expect(screen.getByRole('combobox', { name: 'Within' })).toHaveValue('250');
    expect(document.getElementById('results-scope')).toHaveTextContent(
      'Within 250 ly of Anchor A · nearest first',
    );
    expect(mockedGoto).toHaveBeenCalledTimes(1);
    expect(mockedGoto.mock.calls[0][1].replaceState).toBe(true);
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.findByEconomy).mock.calls[0][0].radius_ly).toBe(250);
  });

  it('restores the anchor and filters from a reload with no history payload', async () => {
    renderEnabled(
      `near=${anchorA.id64}&bodies=elw_count:1-,landable_count:2-5`,
    );
    await screen.findByRole('heading', { name: FIRST });
    expect(screen.getByRole('combobox', { name: 'System name' })).toHaveValue(
      'Anchor A',
    );
    expect(
      screen.getByRole('heading', { name: 'Near Anchor A' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Earth-like ≥ 1')).toBeInTheDocument();
    expect(screen.getByText('Landable 2 to 5')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Body filters' })).toBeEnabled();
    expect(api.getSystemPlace).toHaveBeenCalledWith(
      anchorA.id64,
      expect.anything(),
    );
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.findByEconomy).mock.calls[0][0]).toEqual({
      scope: 'near',
      economies: [],
      reference_coords: { x: 10, y: 20, z: 30 },
      radius_ly: 250,
      reach_ly: 250,
      body_filters: {
        elw_count: { min: 1 },
        landable_count: { min: 2, max: 5 },
      },
      size: 50,
      from: 0,
    });
    expect(mockedPage.url.searchParams.get('near')).toBe(anchorA.id64);
  });

  it('waits for URL resolution and ignores a late response for an earlier anchor', async () => {
    let finish!: (detail: api.SystemDetail) => void;
    vi.mocked(api.getSystemPlace).mockImplementation((id64) =>
      id64 === anchorA.id64
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.resolve(anchorDetail(anchorB)),
    );
    const history = renderEnabled(`near=${anchorA.id64}&bodies=elw_count:1-`);
    await waitFor(() => expect(api.getSystemPlace).toHaveBeenCalledTimes(1));
    expect(api.findByEconomy).not.toHaveBeenCalled();
    expect(document.querySelectorAll('[data-system-result]')).toHaveLength(0);
    history.restore(`near=${anchorB.id64}&bodies=elw_count:1-`, {
      anchor: anchorA,
    });
    await screen.findByRole('heading', { name: FIRST });
    finish(anchorDetail(anchorA));
    await tick();
    expect(
      screen.getByRole('heading', { name: 'Near Anchor B' }),
    ).toBeInTheDocument();
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
    expect(
      vi.mocked(api.findByEconomy).mock.calls[0][0].reference_coords,
    ).toEqual({ x: -10, y: -20, z: -30 });
  });

  it.each(['near=bad', 'near=9007199254740993&near=9007199254740994'])(
    'removes invalid near without reviving stale history: %s',
    async (near) => {
      renderEnabled(`${near}&bodies=elw_count:1-`, { anchor: anchorA });
      await screen.findByText(
        'A part of this link was not understood, and is left out.',
      );
      await waitFor(() =>
        expect(mockedPage.url.searchParams.has('near')).toBe(false),
      );
      expect(mockedPage.state.anchor).toBeNull();
      expect(api.getSystemPlace).not.toHaveBeenCalled();
      expect(api.findByEconomy).not.toHaveBeenCalled();
      expect(screen.getByText('Earth-like ≥ 1')).toBeInTheDocument();
      // Filters are never paused now; with no anchor and no economy asked
      // for, there is simply no search to apply them to yet.
      expect(screen.queryByText('Paused')).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Body filters' }),
      ).toBeEnabled();
    },
  );

  it.each(['error', 'different-id', 'origin', 'coordinates', 'name'])(
    'clears an unresolvable near safely: %s',
    async (failure) => {
      if (failure === 'error')
        vi.mocked(api.getSystemPlace).mockRejectedValue(
          new Error('Missing system'),
        );
      else
        vi.mocked(api.getSystemPlace).mockResolvedValue({
          ...anchorDetail(anchorA),
          ...(failure === 'different-id' ? { id64: anchorB.id64 } : {}),
          ...(failure === 'origin' ? { x: 0, y: 0, z: 0 } : {}),
          ...(failure === 'coordinates' ? { x: undefined } : {}),
          ...(failure === 'name' ? { name: '' } : {}),
        });
      renderEnabled(`near=${anchorA.id64}&bodies=elw_count:1-`);
      await screen.findByText(
        'The system you searched from could not be looked up. Choose it again.',
      );
      expect(mockedPage.url.searchParams.has('near')).toBe(false);
      expect(mockedPage.url.searchParams.get('bodies')).toBe('elw_count:1-');
      expect(api.findByEconomy).not.toHaveBeenCalled();
      expect(screen.queryByText('Paused')).not.toBeInTheDocument();
    },
  );

  it('drops pagination and intent with a malformed near so no search across the band runs', async () => {
    renderEnabled(
      'near=bad&page_size=25&offset=25&bodies=elw_count:1-&selected=9007199254740993',
    );
    await screen.findByText(
      'A part of this link was not understood, and is left out.',
    );
    await waitFor(() =>
      expect(mockedPage.url.searchParams.has('page_size')).toBe(false),
    );
    expect(mockedPage.url.searchParams.has('offset')).toBe(false);
    expect(mockedPage.url.searchParams.has('near')).toBe(false);
    expect(mockedPage.url.searchParams.get('bodies')).toBe('elw_count:1-');
    expect(mockedPage.url.searchParams.get('selected')).toBe(
      '9007199254740993',
    );
    expect(mockedPage.state.finderRequested).not.toBe(true);
    expect(api.findByEconomy).not.toHaveBeenCalled();
  });

  it('drops pagination with an unresolvable near so no search across the band runs', async () => {
    vi.mocked(api.getSystemPlace).mockRejectedValue(
      new Error('Missing system'),
    );
    renderEnabled(
      `near=${anchorA.id64}&page_size=25&offset=25&bodies=elw_count:1-`,
    );
    await screen.findByText(
      'The system you searched from could not be looked up. Choose it again.',
    );
    await waitFor(() =>
      expect(mockedPage.url.searchParams.has('page_size')).toBe(false),
    );
    expect(mockedPage.url.searchParams.has('offset')).toBe(false);
    expect(mockedPage.url.searchParams.has('near')).toBe(false);
    expect(mockedPage.url.searchParams.get('bodies')).toBe('elw_count:1-');
    expect(mockedPage.state.finderRequested).not.toBe(true);
    expect(api.findByEconomy).not.toHaveBeenCalled();
    expect(screen.queryByText('Paused')).not.toBeInTheDocument();
  });

  it('accepts Sol as a real origin anchor', async () => {
    vi.mocked(api.getSystemPlace).mockResolvedValue(
      anchorDetail({
        id64: api.SOL_ID64,
        name: 'Sol',
        x: 0,
        y: 0,
        z: 0,
      }),
    );
    renderEnabled(`near=${api.SOL_ID64}`);
    await screen.findByRole('heading', { name: FIRST });
    expect(
      vi.mocked(api.findByEconomy).mock.calls[0][0].reference_coords,
    ).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('does not search while drafting; Apply, removal and Clear all each search once even with cached results', async () => {
    renderEnabled(`near=${anchorA.id64}`, { anchor: anchorA });
    await screen.findByRole('heading', { name: FIRST });
    const trigger = screen.getByRole('button', { name: 'Body filters' });
    await fireEvent.click(trigger);
    const dialog = within(screen.getByRole('dialog', { name: 'Body filters' }));
    await fireEvent.input(
      dialog.getByRole('slider', { name: 'Earth-like minimum slider' }),
      { target: { value: '1' } },
    );
    await fireEvent.input(
      dialog.getByRole('spinbutton', { name: 'Water worlds maximum' }),
      { target: { value: '3' } },
    );
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
    await fireEvent.click(dialog.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(2));
    expect(mockedPage.url.searchParams.get('bodies')).toBe(
      'elw_count:1-,ww_count:-3',
    );
    expect(trigger).toHaveFocus();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Remove Earth-like filter' }),
    );
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(3));
    expect(
      vi.mocked(api.findByEconomy).mock.lastCall?.[0].body_filters,
    ).toEqual({ ww_count: { max: 3 } });
    await fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(4));
    expect(mockedPage.url.searchParams.has('bodies')).toBe(false);
    expect(vi.mocked(api.findByEconomy).mock.lastCall?.[0]).not.toHaveProperty(
      'body_filters',
    );
    await fireEvent.click(trigger);
    await fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Body filters' })).getByRole(
        'button',
        {
          name: 'Apply',
        },
      ),
    );
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(5));
    expect(trigger).toHaveFocus();
  });

  it('keeps tab keys, draft edits, Reset and Cancel local until Apply', async () => {
    renderEnabled(`near=${anchorA.id64}&bodies=elw_count:1-`, {
      anchor: anchorA,
    });
    await screen.findByRole('heading', { name: FIRST });
    const trigger = screen.getByRole('button', { name: 'Body filters' });
    const applied = screen.getByRole('group', {
      name: 'Applied body filters',
    });
    expect(applied.querySelector('.kit-chip')).toHaveTextContent('Applied');
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    await fireEvent.click(trigger);
    let dialog = screen.getByRole('dialog', { name: 'Body filters' });
    const planets = within(dialog).getByRole('tab', { name: /^Planets\b/ });
    expect(planets).toHaveFocus();
    await fireEvent.keyDown(planets, { key: 'ArrowRight' });
    expect(within(dialog).getByRole('tab', { name: /^Stars\b/ })).toHaveFocus();
    await fireEvent.input(
      within(dialog).getByRole('spinbutton', {
        name: 'Neutron stars minimum',
      }),
      { target: { value: '2' } },
    );
    await fireEvent.keyDown(
      within(dialog).getByRole('tab', { name: /^Stars\b/ }),
      { key: 'Home' },
    );
    await fireEvent.click(
      within(dialog).getByRole('button', { name: 'Reset' }),
    );
    await fireEvent.click(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    );
    expect(trigger).toHaveFocus();
    expect(screen.getByText('Earth-like ≥ 1')).toBeInTheDocument();
    expect(mockedPage.url.searchParams.get('bodies')).toBe('elw_count:1-');
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
    await fireEvent.click(trigger);
    dialog = screen.getByRole('dialog', { name: 'Body filters' });
    expect(
      within(dialog).getByRole('spinbutton', { name: 'Earth-like minimum' }),
    ).toHaveValue(1);
    await fireEvent.input(
      within(dialog).getByRole('spinbutton', { name: 'Earth-like minimum' }),
      { target: { value: '2' } },
    );
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
    await fireEvent.click(
      within(dialog).getByRole('button', { name: 'Apply' }),
    );
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(2));
    expect(trigger).toHaveFocus();
    expect(
      screen.queryByRole('dialog', { name: 'Body filters' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(
      screen
        .getByRole('group', { name: 'Applied body filters' })
        .querySelector('.kit-chip'),
    ).toHaveTextContent('Earth-like ≥ 2');
  });

  it('runs no search from a body-only link, and keeps the filters when clearing the anchor', async () => {
    const history = renderEnabled('bodies=elw_count:1-');
    const trigger = screen.getByRole('button', { name: 'Body filters' });
    expect(trigger).toBeEnabled();
    expect(api.findByEconomy).not.toHaveBeenCalled();
    history.restore(`near=${anchorA.id64}&bodies=elw_count:1-`, {
      anchor: anchorA,
    });
    await screen.findByRole('heading', { name: FIRST });
    await fireEvent.click(
      screen.getByRole('button', { name: 'Stop searching near Anchor A' }),
    );
    await waitFor(() =>
      expect(mockedPage.url.searchParams.has('near')).toBe(false),
    );
    expect(mockedPage.url.searchParams.get('bodies')).toBe('elw_count:1-');
    expect(trigger).toBeEnabled();
    expect(screen.queryByText('Paused')).not.toBeInTheDocument();
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
  });
});

describe('Explore view-state remount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    localStorage.clear();
    stubRuntime();
    mockFacadeDefaults();
    mockRankedPages();
    vi.mocked(api.autocompleteSystems).mockResolvedValue({
      results: [anchorB],
    });
    vi.mocked(api.getSystemPlace).mockImplementation(async (id64) =>
      anchorDetail(id64 === anchorB.id64 ? anchorB : anchorA),
    );
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('retains a URL-only anchor, draft and results beyond query garbage-collection time', async () => {
    const viewState = new ExploreViewState(() => mockedPage, applicationStores);
    const host = renderEnabled(
      `page_size=3&near=${anchorA.id64}`,
      {},
      viewState,
    );
    await screen.findByRole('heading', { name: FIRST });
    const list = screen.getByRole('list', { name: 'System results' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    const resultText = list.textContent;
    expect(api.getSystemPlace).toHaveBeenCalledWith(
      anchorA.id64,
      expect.anything(),
    );
    await fireEvent.input(
      screen.getByRole('combobox', { name: 'System name' }),
      { target: { value: 'Retained URL-only draft' } },
    );
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await host.rerender({ mounted: false });
    await vi.advanceTimersByTimeAsync(300_001);
    vi.useRealTimers();
    await host.rerender({ mounted: true });

    const restoredList = await screen.findByRole('list', {
      name: 'System results',
    });
    expect(restoredList.textContent).toBe(resultText);
    expect(within(restoredList).getAllByRole('listitem')).toHaveLength(3);
    expect(
      screen.getByRole('heading', { name: 'Near Anchor A' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'System name' })).toHaveValue(
      'Retained URL-only draft',
    );
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
  });

  it('retains the draft, committed search, and selection without repeating a stale search', async () => {
    const viewState = new ExploreViewState(() => mockedPage, applicationStores);
    const host = renderEnabled(
      `page_size=3&near=${anchorA.id64}&radius=250&bodies=elw_count:1-`,
      { anchor: anchorA },
      viewState,
    );
    await screen.findByRole('heading', { name: FIRST });
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.findByEconomy).mock.calls[0][0]).toEqual({
      scope: 'near',
      economies: [],
      reference_coords: { x: 10, y: 20, z: 30 },
      radius_ly: 250,
      reach_ly: 250,
      body_filters: { elw_count: { min: 1 } },
      size: 3,
      from: 0,
    });
    const list = screen.getByRole('list', { name: 'System results' });
    await fireEvent.click(
      within(list).getByRole('button', {
        name: startsWith(SECOND),
      }),
    );
    await fireEvent.input(
      screen.getByRole('combobox', { name: 'System name' }),
      { target: { value: 'Unsubmitted next destination' } },
    );
    const resultText = list.textContent;
    const committedUrl = mockedPage.url.href;

    await host.rerender({ mounted: false });
    // A fresh TanStack cache alone must not mask an accidental search on
    // remount. A layout change also preserves results older than staleTime.
    const cachedResults = queryClient
      .getQueryCache()
      .getAll()
      .filter((cached) => cached.queryKey[2] === 'by-economy');
    expect(cachedResults).toHaveLength(1);
    for (const cached of cachedResults) {
      queryClient.setQueryData(cached.queryKey, cached.state.data, {
        updatedAt: 1,
      });
    }

    await host.rerender({ mounted: true });
    await screen.findByRole('list', { name: 'System results' });
    const restoredList = screen.getByRole('list', { name: 'System results' });
    expect(restoredList.textContent).toBe(resultText);
    expect(screen.getByRole('combobox', { name: 'System name' })).toHaveValue(
      'Unsubmitted next destination',
    );
    expect(screen.getByRole('combobox', { name: 'Within' })).toHaveValue('250');
    expect(screen.getByText('Earth-like ≥ 1')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Near Anchor A' }),
    ).toBeInTheDocument();
    expect(
      within(restoredList).getByRole('button', {
        name: startsWith(SECOND),
      }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(mockedPage.url.href).toBe(committedUrl);
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);

    await fireEvent.input(
      screen.getByRole('combobox', { name: 'System name' }),
      { target: { value: 'Anchor B' } },
    );
    await fireEvent.click(
      await screen.findByRole('option', { name: /Anchor B/ }),
    );
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.findByEconomy).mock.lastCall?.[0]).toEqual({
      scope: 'near',
      economies: [],
      reference_coords: { x: -10, y: -20, z: -30 },
      radius_ly: 250,
      reach_ly: 250,
      body_filters: { elw_count: { min: 1 } },
      size: 3,
      from: 0,
    });
    // The star now searched near is the selected one.
    expect(mockedPage.url.searchParams.get('selected')).toBe(anchorB.id64);
  });
});

describe('Find as the results page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    localStorage.clear();
    stubRuntime();
    mockFacadeDefaults();
    mockRankedPages();
  });

  afterEach(() => {
    cleanup();
    queryClient.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('holds no map, before a search or after one, and asks for no stars', async () => {
    renderEnabled('');
    expectEmptyResults();
    expect(document.querySelector('canvas')).toBeNull();
    cleanup();
    renderEnabled(
      `page_size=3&near=${anchorA.id64}&selected=${rankedRows[1].id64}`,
      { anchor: anchorA },
    );
    await screen.findByRole('list', { name: 'System results' });
    expect(document.querySelector('canvas')).toBeNull();
    for (const name of ['Hide Finder', 'Show Finder', 'Show results'])
      expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(api.getCatalogueViewportSystems).not.toHaveBeenCalled();
    expect(api.getSystemPlace).not.toHaveBeenCalled();
  });

  it('offers Show on map beside each result and for them all, as links a new tab can open', async () => {
    renderEnabled('page_size=3');
    const list = await screen.findByRole('list', { name: 'System results' });
    await within(list).findByRole('heading', { name: FIRST });
    for (const row of rankedRows)
      expect(
        within(list).getByRole('link', { name: `Show on map: ${row.name}` }),
      ).toHaveAttribute('href', `/map?system=${row.id64}`);
    expect(
      screen.getByRole('link', { name: 'Show all on map' }),
    ).toHaveAttribute('href', '/map?view=layers');
  });

  it('does not offer a system whose place is not known', async () => {
    vi.mocked(api.findByEconomy).mockResolvedValue({
      ...finderPage(0, 3),
      results: [{ ...rankedRows[0], coords: undefined }, rankedRows[1]],
    });
    renderEnabled('page_size=3');
    const list = await screen.findByRole('list', { name: 'System results' });
    await within(list).findByRole('heading', { name: FIRST });
    expect(
      within(list)
        .getAllByRole('link', { name: /^Show on map/ })
        .map((link) => link.getAttribute('aria-label')),
    ).toEqual([`Show on map: ${SECOND}`]);
  });

  it.each(['loading', 'empty'] as const)(
    'dismisses %s autocomplete on Escape',
    async (state) => {
      if (state === 'loading')
        vi.mocked(api.autocompleteSystems).mockImplementation(
          () => new Promise(() => {}),
        );
      else
        vi.mocked(api.autocompleteSystems).mockResolvedValue({ results: [] });
      renderEnabled('');
      const input = screen.getByRole('combobox', { name: 'System name' });
      input.focus();
      await fireEvent.input(input, { target: { value: 'Qzz' } });
      await screen.findByText(
        state === 'loading' ? 'Looking for it…' : 'No matching systems.',
      );
      expect(input).toHaveAttribute('aria-expanded', 'true');
      await fireEvent.keyDown(input, { key: 'Escape' });
      expect(input).toHaveAttribute('aria-expanded', 'false');
      expect(input).toHaveFocus();
      expect(
        screen.queryByRole('listbox', { name: 'System suggestions' }),
      ).not.toBeInTheDocument();
      await fireEvent.keyDown(input, { key: 'Escape' });
      expect(input).toHaveFocus();
      expect(input).toHaveValue('Qzz');
      expect(api.findByEconomy).not.toHaveBeenCalled();
    },
  );

  it('passes axe across the whole page', async () => {
    renderEnabled(`page_size=3&near=${anchorA.id64}`, { anchor: anchorA });
    await screen.findByRole('list', { name: 'System results' });
    await screen.findByRole('heading', { name: FIRST });
    // Landmark rules need the real document root (the page's <main>).
    const result = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });
});
