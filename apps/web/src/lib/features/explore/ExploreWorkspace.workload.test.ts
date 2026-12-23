import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import * as api from '$lib/api/client';
import { queryClient, queryKeys } from '$lib/api/query';
import { applicationStores } from '$lib/persistence/stores';
import { recorded } from './economy-fixtures';
import ExploreWorkloadTestHost from './ExploreWorkloadTestHost.svelte';
import { ExploreViewState } from './explore-view-state.svelte';

const { page, goto } = vi.hoisted(() => ({
  page: {
    url: new URL('http://localhost/find'),
    state: {} as App.PageState,
  },
  goto: vi.fn(),
}));

vi.mock('$app/state', () => ({ page }));
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  autocompleteSystems: vi.fn(),
  findByEconomy: vi.fn(),
  getCanClaim: vi.fn(async () => []),
  getSystemPlace: vi.fn(),
  getSystemSummary: vi.fn(),
  getCatalogueViewportSystems: vi.fn(),
  getCommanderTravelHeatmap: vi.fn(),
  getCommanderJournalSummary: vi.fn(),
  getAuthSession: vi.fn(),
}));

// Find's answers are the live site's (./economy-fixtures): the first two
// systems of the band with no economy chosen, cut to the page asked for.
const answer = recorded('none-band');
const systems = answer.results.slice(0, 2);
const [first, second] = systems;
const at = (system: api.EconomySystem, dx = 0, dy = 0, dz = 0) => ({
  x: system.coords!.x! + dx,
  y: system.coords!.y! + dy,
  z: system.coords!.z! + dz,
});
function finderResponse(size: number, offset = 0): api.EconomyFindResponse {
  const results = systems.slice(offset, offset + size);
  return {
    ...answer,
    results,
    page: {
      page_size: size,
      count: results.length,
      total: systems.length,
      navigable_total: systems.length,
      offset,
      navigation_limit: 1_000,
      truncation: { source: 'local-search' as const, total_is_capped: false },
    },
  };
}

/**
 * What Find asks of the network through one ordinary visit: open it, search
 * near a star, select a result, page the list, leave.
 *
 * The real Svelte components and TanStack observers run throughout; only the
 * HTTP answers are replaced. The counts were measured by running this file,
 * not worked out from the code. They are here so that a change which makes
 * the page ask twice, or ask for the map's stars again, fails a test.
 */
describe('Explore load and interaction work budget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    localStorage.clear();
    sessionStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        disconnect = vi.fn();
        unobserve = vi.fn();
      },
    );
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.mocked(api.autocompleteSystems).mockResolvedValue({ results: [] });
    vi.mocked(api.getSystemSummary).mockResolvedValue({
      name: first.name!,
      loadedBodyCount: 3,
      sourceBodyCount: 3,
    });
    vi.mocked(api.findByEconomy).mockImplementation(async (request) =>
      finderResponse(request.size ?? 50, request.from ?? 0),
    );
    vi.mocked(api.getCommanderTravelHeatmap).mockResolvedValue({
      mode: 'markers',
      visits: [],
      count: 0,
      truncated: false,
    });
    vi.mocked(api.getAuthSession).mockResolvedValue({
      authenticated: false,
      user: null,
    });
    goto.mockImplementation(async (destination: string | URL, options = {}) => {
      page.url = new URL(destination, page.url);
      page.state = options.state ?? {};
    });
  });

  afterEach(() => {
    cleanup();
    queryClient.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('pins real load and interaction counts', async () => {
    const settle = async () => {
      for (let round = 0; round < 4; round += 1) {
        await vi.advanceTimersByTimeAsync(200);
        await tick();
      }
    };
    const work = () => ({
      activeQueries: queryClient
        .getQueryCache()
        .getAll()
        .filter((query) => query.getObserversCount() > 0).length,
      api: {
        finder: vi.mocked(api.findByEconomy).mock.calls.length,
        claims: vi.mocked(api.getCanClaim).mock.calls.length,
        stars: vi.mocked(api.getCatalogueViewportSystems).mock.calls.length,
        selected: vi.mocked(api.getSystemPlace).mock.calls.length,
        summary: vi.mocked(api.getSystemSummary).mock.calls.length,
        autocomplete: vi.mocked(api.autocompleteSystems).mock.calls.length,
        travel: vi.mocked(api.getCommanderTravelHeatmap).mock.calls.length,
        journalSummary: vi.mocked(api.getCommanderJournalSummary).mock.calls
          .length,
        auth: vi.mocked(api.getAuthSession).mock.calls.length,
      },
    });
    const viewState = new ExploreViewState(() => page, applicationStores);
    const mounted = render(ExploreWorkloadTestHost, {
      viewState,
      installPage(model) {
        Object.defineProperties(page, {
          url: {
            configurable: true,
            get: () => model.url,
            set: (value: URL) => {
              model.url = value;
            },
          },
          state: {
            configurable: true,
            get: () => model.state,
            set: (value: App.PageState) => {
              model.state = value;
            },
          },
        });
      },
    });
    await vi.dynamicImportSettled();
    await settle();

    // Opening Find: nothing is asked of it or of the galaxy data.
    expect(
      screen.getByText(
        'Choose an economy, or search for a system to see what is near it.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('list', { name: 'System results' }),
    ).not.toBeInTheDocument();
    const loaded = work();

    vi.mocked(api.autocompleteSystems).mockResolvedValueOnce({
      results: [{ id64: second.id64, name: second.name!, ...at(second) }],
    });
    await fireEvent.input(
      screen.getByRole('combobox', { name: 'System name' }),
      { target: { value: second.name } },
    );
    await settle();
    await fireEvent.click(screen.getByRole('option', { name: second.name! }));
    await settle();
    expect(
      screen.getByRole('heading', { name: `Near ${second.name}` }),
    ).toBeInTheDocument();
    const anchored = work();

    await fireEvent.click(
      within(screen.getByRole('list', { name: 'System results' })).getByRole(
        'button',
        { name: new RegExp(`^${first.name}`, 'u') },
      ),
    );
    await settle();
    const selected = work();
    // The same answers come again: asked for once more.
    await queryClient.invalidateQueries({ queryKey: queryKeys.all });
    await settle();
    const refreshed = work();
    expect({ ...refreshed, api: null }).toEqual({ ...selected, api: null });

    // A quiescent page must not restart work.
    for (let sample = 0; sample < 24; sample += 1) {
      await vi.advanceTimersByTimeAsync(500);
      await tick();
    }
    expect(work()).toEqual(refreshed);

    // Nothing of the map's, and nothing about the visitor's travel.
    const quiet = {
      stars: 0,
      selected: 0,
      summary: 0,
      travel: 0,
      journalSummary: 0,
      auth: 0,
    };
    expect(loaded).toEqual({
      // Watched but not asked: nothing is chosen. The watchlist is not among
      // them until a result's Watch button, or the Saved systems panel,
      // needs it. Two of them are the member's own history and notes, never
      // asked for a visitor.
      activeQueries: 6,
      api: { ...quiet, finder: 0, claims: 0, autocomplete: 0 },
    });
    // Choosing a star to search near: one search, and one question for all of
    // its results together, whether they can be claimed.
    expect(anchored).toEqual({
      activeQueries: 7,
      api: { ...quiet, finder: 1, claims: 1, autocomplete: 1 },
    });
    // Selecting a result: no new search. Its panel opens, whose
    // Watch button watches the watchlist.
    expect(selected).toEqual({
      activeQueries: 8,
      api: { ...quiet, finder: 1, claims: 1, autocomplete: 1 },
    });
    expect(refreshed).toEqual({
      ...selected,
      api: { ...quiet, finder: 2, claims: 2, autocomplete: 2 },
    });

    await fireEvent.change(
      screen.getByRole('spinbutton', { name: 'Results per page' }),
      { target: { value: '1' } },
    );
    await settle();
    await fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await settle();
    await fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    await settle();
    vi.mocked(api.findByEconomy).mockRejectedValueOnce(
      new api.ApiError(500, '/api/find/economy', {}),
    );
    await fireEvent.change(screen.getByRole('combobox', { name: 'Economy' }), {
      target: { value: 'Refinery' },
    });
    await settle();
    expect(
      screen.getByRole('heading', { name: 'Find did not answer' }),
    ).toBeInTheDocument();
    await fireEvent.change(screen.getByRole('combobox', { name: 'Economy' }), {
      target: { value: '' },
    });
    await settle();
    // Five more searches (three pages, the failed economy, back to none), one
    // question about each of the two systems now alone on a page, and nothing
    // else asked for. The result's details shut when its line
    // left the page, and with them its Watch button.
    const left = work();
    expect(left).toEqual({
      ...refreshed,
      activeQueries: refreshed.activeQueries - 1,
      api: { ...refreshed.api, finder: 7, claims: 4 },
    });
    mounted.unmount();
    await settle();
    expect(work()).toEqual({ activeQueries: 0, api: left.api });
    expect(api.getSystemPlace).not.toHaveBeenCalled();
  }, 30_000);
});
