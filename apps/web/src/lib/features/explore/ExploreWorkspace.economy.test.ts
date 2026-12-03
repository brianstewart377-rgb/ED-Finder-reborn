import {
  cleanup,
  fireEvent,
  render as renderComponent,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import { parseId64 } from '$lib/domain/id64';
import { queryClient } from '$lib/api/query';
import { applicationStores } from '$lib/persistence/stores';
import { resetFakeMaps } from '$lib/galaxy-map/fake-almanac';
import { forgetMapLeftAt } from '$lib/galaxy-map/left-at';
import {
  answerTo,
  NOTHING_FOUND,
  recorded,
  RECORDED,
  recordedBeforeItsCount,
  SOL,
} from './economy-fixtures';
import type { ExploreAnchor } from './navigation';
import ExploreWorkspaceTestHost from './ExploreWorkspaceTestHost.svelte';
import { ExploreViewState } from './explore-view-state.svelte';

// Find by economy on the Explore page, answered with what the live site
// answered on 3 December 2026 (./economy-fixtures). The page is the real
// one; only the network and the map's graphics are stood in for, as in
// ExploreWorkspace.test.ts.

const { mockedPage, mockedGoto, featureGate } = vi.hoisted(() => ({
  mockedPage: {
    url: new URL('http://localhost/explore'),
    state: {} as App.PageState,
  },
  mockedGoto: vi.fn().mockResolvedValue(undefined),
  featureGate: { enabled: true },
}));

vi.mock('$app/state', () => ({ page: mockedPage }));
vi.mock('$app/navigation', () => ({ goto: mockedGoto }));
vi.mock('$lib/config', () => ({
  get FINDER_F4_ENABLED() {
    return featureGate.enabled;
  },
}));
vi.mock('$lib/api/client', async (loadOriginal) => {
  const original = await loadOriginal<typeof import('$lib/api/client')>();
  return {
    ...original,
    autocompleteSystems: vi.fn(),
    searchExploreSystems: vi.fn(),
    findByEconomy: vi.fn(),
    getArchetypeRankings: vi.fn(),
    getArchetypeExplanation: vi.fn(),
    getSystem: vi.fn(),
    getSystemSummary: vi.fn(),
    getCatalogueViewportSystems: vi.fn(),
    getCommanderTravelHeatmap: vi.fn(),
    getCommanderJournalSummary: vi.fn(),
    getAuthSession: vi.fn(),
    getWatchlist: vi.fn(),
  };
});
vi.mock(
  '@elite-dangerous-almanac/galaxy-map',
  () => import('$lib/galaxy-map/fake-almanac'),
);
vi.mock('@elite-dangerous-almanac/galaxy-map/nebulae', () => ({
  nebulae: {},
}));

const SOL_ANCHOR: ExploreAnchor = { ...SOL, x: 0, y: 0, z: 0 };
const NEAR_SOL = `near=${SOL.id64}`;
const never = <T>() => new Promise<T>(() => undefined);
/**
 * The recorded answer where there is one; for any other search, an answer
 * that does not come. For tests of what the page asks for, not of what it
 * then shows.
 */
const recordedOrNever: typeof api.findByEconomy = async (request) => {
  try {
    return answerTo(request);
  } catch {
    return never();
  }
};

/** The page at an address, with a history that `goto` moves through. */
function open(query: string, state: App.PageState = {}) {
  const entries = [
    { url: new URL(`http://localhost/explore?${query}`), state },
  ];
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
  renderComponent(ExploreWorkspaceTestHost, {
    viewState: new ExploreViewState(
      () => mockedPage,
      featureGate.enabled,
      applicationStores,
    ),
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
          set: (next: App.PageState) => {
            model.state = next;
          },
        },
      });
    },
  });
}

const GUIDE_SEEN = 'ed-finder:find-guide-seen:v1';
/** What "How to read a result" says first, read from its pop-up, shut after. */
async function guideIntro(): Promise<string> {
  await fireEvent.click(
    screen.getByRole('button', { name: 'How to read a result' }),
  );
  const guide = await screen.findByRole('dialog', {
    name: 'How to read a result',
  });
  const intro = said(guide.querySelector('.intro'));
  await fireEvent.click(within(guide).getByRole('button', { name: 'Got it' }));
  return intro;
}
const said = (element: Element | null): string =>
  (element?.textContent ?? '').replace(/\s+/gu, ' ').trim();
const results = () => screen.getByRole('list', { name: 'System results' });
const rows = () => within(results()).getAllByRole('listitem');
const address = () => mockedPage.url.search;
/** The searches the page has made, oldest first. */
const asked = () =>
  vi.mocked(api.findByEconomy).mock.calls.map(([request]) => request);

beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
  localStorage.clear();
  // "How to read a result" opens over the page on a first visit. These
  // tests are of the page beneath it, so the guide counts as seen, except
  // in the one test of the guide itself.
  localStorage.setItem(GUIDE_SEEN, 'seen');
  resetFakeMaps();
  forgetMapLeftAt();
  featureGate.enabled = true;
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
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1446);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(765);
  Object.defineProperties(mockedPage, {
    url: {
      configurable: true,
      writable: true,
      value: new URL('http://localhost/explore'),
    },
    state: { configurable: true, writable: true, value: {} },
  });
  // Each search is answered with what the live site answered for it; a
  // search nothing was recorded for fails the test that made it.
  vi.mocked(api.findByEconomy).mockImplementation(async (request) =>
    answerTo(request),
  );
  vi.mocked(api.autocompleteSystems).mockResolvedValue({ results: [] });
  vi.mocked(api.getSystemSummary).mockReturnValue(never());
  vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue({
    systems: [],
    truncated: false,
  });
  vi.mocked(api.getWatchlist).mockImplementation(async (key) => ({
    sync_key: key,
    watchlist: [],
  }));
  vi.mocked(api.getAuthSession).mockResolvedValue({
    authenticated: false,
    user: null,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Find by economy on the Explore page', () => {
  it('shows the economy picker and searches nothing until asked', async () => {
    open('by=economy');
    expect(
      await screen.findByRole('combobox', { name: 'Economy' }),
    ).toHaveValue('');
    // The colony types belong to the old Find.
    expect(
      screen.queryByRole('combobox', { name: 'Colony type' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Choose an economy, or search for a system above to see what is near it.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: 'Show the systems with the most room',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'System results' })).toBeNull();
    expect(api.findByEconomy).not.toHaveBeenCalled();
    expect(api.searchExploreSystems).not.toHaveBeenCalled();
    expect(api.getArchetypeRankings).not.toHaveBeenCalled();
    expect(address()).toBe('?by=economy');
  });

  it('leaves the old Find as it was when the address does not ask', async () => {
    open('');
    expect(
      await screen.findByRole('combobox', { name: 'Colony type' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('combobox', { name: 'Economy' }),
    ).not.toBeInTheDocument();
    expect(api.findByEconomy).not.toHaveBeenCalled();
  });

  it('lists the best systems for an economy across the band, each with its card', async () => {
    open('page_size=10&by=economy&economy=Refinery');
    expect(
      await screen.findByRole('heading', { name: 'Best for Refinery' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(10));
    // One search, the one the picker stands at, with no system to be near.
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
    const [request, , reference, pageSize] = vi.mocked(api.findByEconomy).mock
      .calls[0];
    expect(request).toEqual(RECORDED['refinery-band']);
    expect(reference).toBeNull();
    expect(pageSize).toBe(10);
    expect(api.searchExploreSystems).not.toHaveBeenCalled();
    // The list is as deep as the answer says, and the page says so.
    expect(
      screen.getByText(
        'Up to 250 LY from inhabited space · the best 20,000 for Refinery · strongest Refinery body first',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Showing 10 of 1,000 (results 1–10)'),
    ).toBeInTheDocument();
    await fireEvent.click(
      screen.getByRole('button', { name: 'How to read a result' }),
    );
    expect(
      said(
        (
          await screen.findByRole('dialog', { name: 'How to read a result' })
        ).querySelector('.intro'),
      ),
    ).toBe(
      'Each result names the body where the economy does best. "Up to" is what a port there starts with, plus a facility on every ground slot it has. Your first port\'s place is fixed by the game: the flag in the system map.',
    );
    // Each result: one line (name, star, the economy, the body, the room),
    // with its details shut.
    const first = rows()[0];
    expect(said(first.querySelector('.result-select'))).toBe(
      'HD 52057 B (Blue-White) Star Refinery up to 9.8 at HD 52057 16 i · 51 bodies · 33 landable pure',
    );
    for (const row of rows()) {
      expect(row.querySelectorAll('[data-economy-summary]')).toHaveLength(1);
      expect(row.querySelector('[data-economy-card]')).toBeNull();
    }
    // The old Find's column headings and scores are not here.
    expect(document.querySelector('.result-columns')).toBeNull();
    expect(screen.queryByText(/Colony potential/iu)).toBeNull();
  });

  it('searches near a system, strongest first and then purest first', async () => {
    open(`page_size=10&by=economy&economy=Refinery&${NEAR_SOL}`, {
      anchor: SOL_ANCHOR,
    });
    expect(
      await screen.findByRole('heading', { name: 'Refinery near Sol' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(asked()).toEqual([RECORDED['refinery-near-sol']]);
    // The rows' distances are from the system searched near.
    expect(vi.mocked(api.findByEconomy).mock.calls[0][2]).toEqual(SOL);
    expect(
      screen.getByText('Within 250 LY of Sol · strongest Refinery body first'),
    ).toBeInTheDocument();
    expect(said(rows()[0].querySelector('.result-select'))).toBe(
      'Col 285 Sector GD-F b26-1 M (Red dwarf) Star 222.38 LY Refinery up to 9.8 at Col 285 Sector GD-F b26-1 2 · 11 bodies · 7 landable',
    );

    await fireEvent.click(screen.getByRole('button', { name: 'Purest' }));
    await waitFor(() =>
      expect(address()).toBe(
        `?page_size=10&by=economy&economy=Refinery&order=purest&${NEAR_SOL}`,
      ),
    );
    expect(
      await screen.findByText(
        'Within 250 LY of Sol · Refinery ports with the fewest third economies first',
      ),
    ).toBeInTheDocument();
    // The line under the picker says what that order is, and is not.
    expect(
      screen.getByText(
        'Purest: the body whose port would have the fewest economies in third place or lower, where they can do harm. One other economy sits second and does none.',
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(asked()).toEqual([
        RECORDED['refinery-near-sol'],
        RECORDED['refinery-purest-near-sol'],
      ]),
    );
    expect(screen.getByRole('button', { name: 'Purest' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // The system searched near came with the visit: it is never looked up.
    expect(api.getSystem).not.toHaveBeenCalled();
  });

  it('searches near a system chosen while results are on screen, without looking it up', async () => {
    // Sol as the suggestions answer for it (cypress/fixtures/journeys/
    // autocomplete-sol.json): its position comes with the suggestion.
    vi.mocked(api.autocompleteSystems).mockResolvedValue({
      results: [{ ...SOL_ANCHOR, population: null, primaryEconomy: null }],
    });
    open('page_size=10&by=economy&economy=Refinery');
    await screen.findByRole('heading', { name: 'Best for Refinery' });
    await waitFor(() => expect(rows()).toHaveLength(10));
    await fireEvent.input(
      screen.getByRole('combobox', { name: 'System name' }),
      {
        target: { value: 'Sol' },
      },
    );
    await fireEvent.click(await screen.findByRole('option', { name: /^Sol/u }));
    expect(
      await screen.findByRole('heading', { name: 'Refinery near Sol' }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(asked()).toEqual([
        RECORDED['refinery-band'],
        RECORDED['refinery-near-sol'],
      ]),
    );
    // Sol is selected, so the map goes to it.
    expect(address()).toBe(
      `?page_size=10&selected=${SOL.id64}&by=economy&economy=Refinery&${NEAR_SOL}`,
    );
    await waitFor(() => expect(rows()).toHaveLength(10));
    // Where Sol is came with the suggestion: nothing more is asked about it.
    expect(api.getSystem).not.toHaveBeenCalled();
  });

  it('pairs a second economy with the first: one body for both', async () => {
    open(`page_size=10&by=economy&economy=Refinery&${NEAR_SOL}`, {
      anchor: SOL_ANCHOR,
    });
    await screen.findByRole('heading', { name: 'Refinery near Sol' });
    await fireEvent.change(
      screen.getByRole('combobox', { name: 'Together with' }),
      { target: { value: 'Industrial' } },
    );
    await waitFor(() =>
      expect(address()).toBe(
        `?page_size=10&by=economy&economy=Industrial+Refinery&${NEAR_SOL}`,
      ),
    );
    expect(
      await screen.findByRole('heading', {
        name: 'Industrial + Refinery near Sol',
      }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(asked().at(-1)).toEqual(RECORDED['industrial-refinery-near-sol']),
    );
    expect(
      screen.getByText(
        'Within 250 LY of Sol · best body for Industrial + Refinery first',
      ),
    ).toBeInTheDocument();
    // A pair has one order of its own: no Strongest or Purest.
    expect(screen.queryByRole('button', { name: 'Purest' })).toBeNull();
    expect(await guideIntro()).toContain(
      'Each result names the one body that suits both economies best. "Up to" is what a port there starts with, plus a facility on every ground slot the economy is given.',
    );
    await waitFor(() =>
      expect(said(rows()[0].querySelector('[data-economy-summary]'))).toBe(
        'Industrial up to 5.0 · Refinery up to 6.2 at Col 285 Sector GD-F b26-1 2 · 11 bodies · 7 landable pure pair',
      ),
    );
    await fireEvent.click(
      within(rows()[0]).getByRole('button', { name: /^Details of /u }),
    );
    expect(
      [...rows()[0].querySelectorAll('tbody tr th')].map((cell) => said(cell)),
    ).toEqual(['Industrial', 'Refinery']);
  });

  it('opens "Why here?" beside a result, from its button or its line', async () => {
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() => expect(rows()).toHaveLength(10));
    await fireEvent.click(
      within(rows()[0]).getByRole('button', { name: 'Why here? HD 52057' }),
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Why here? HD 52057',
    });
    expect(
      within(dialog).getByRole('heading', {
        name: 'Refinery at HD 52057 16 i',
      }),
    ).toBeInTheDocument();
    expect(said(dialog)).toContain(
      'On the ground: 1.2. That is 0.8 for the link, +0.4 for major or pristine reserves in the system. Built as: Refinery hub.',
    );
    // The pop-out is the result's: it selects the system, and offers the
    // map and its page.
    const chosen = rows()[0].getAttribute('data-system-result');
    expect(address()).toContain(`selected=${chosen}`);
    expect(
      within(dialog).getByRole('button', { name: 'Show on map' }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('link', { name: /Inspect/u }),
    ).toHaveAttribute(
      'href',
      // Its page, with the way back to this search.
      expect.stringMatching(
        new RegExp(`^/inspect\\?system=${chosen}&from=.*by%3Deconomy`, 'u'),
      ),
    );
    await fireEvent.click(
      within(dialog).getByRole('button', { name: 'Close' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // A result's line opens the same pop-out for that system.
    const second = rows()[1];
    await fireEvent.click(second.querySelector('.result-select')!);
    expect(
      await screen.findByRole('dialog', {
        name: `Why here? ${said(second.querySelector('.result-title strong'))}`,
      }),
    ).toBeInTheDocument();
  });

  it('looks no further than 250 LY from a system, whatever radius was kept', async () => {
    open(`page_size=10&by=economy&economy=Refinery&${NEAR_SOL}&radius=1000`, {
      anchor: SOL_ANCHOR,
    });
    await screen.findByRole('heading', { name: 'Refinery near Sol' });
    await waitFor(() => expect(rows()).toHaveLength(10));
    // The search is the 250 LY one; the address keeps the member's radius
    // for the old Find.
    expect(asked()).toEqual([RECORDED['refinery-near-sol']]);
    expect(address()).toContain('radius=1000');
    const radius = screen.getByRole('combobox', { name: 'Within' });
    expect(radius).toHaveValue('250');
    expect(
      within(radius)
        .getAllByRole('option')
        .filter((option) => (option as HTMLOptionElement).disabled)
        .map((option) => (option as HTMLOptionElement).value),
    ).toEqual(['500', '1000', '2000']);
    expect(
      screen.getByText(
        'Find looks up to 250 LY from a system. With no system chosen it looks everywhere in reach.',
      ),
    ).toBeInTheDocument();
  });

  it('shows the systems with the most room when asked, two economies each', async () => {
    open('page_size=10&by=economy');
    expect(
      await screen.findByRole('heading', { name: 'Most room to build' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(asked()).toEqual([RECORDED['none-band']]);
    expect(
      screen.getByText(
        'Up to 250 LY from inhabited space · the 20,000 systems with the most ground slots',
      ),
    ).toBeInTheDocument();
    expect(await guideIntro()).toContain(
      'Each result names its strongest economies, and the body where each does best.',
    );
    // Its line names the two, in brief; its details have a table for each
    // body to build on, named for it.
    expect(said(rows()[0].querySelector('[data-economy-summary]'))).toBe(
      'Extraction up to 11.4 · Industrial up to 8.6 at Hypoae Ain RM-Z c27-18 A 3 · 122 bodies · 74 landable',
    );
    for (const row of rows().slice(0, 3)) {
      await fireEvent.click(
        within(row).getByRole('button', { name: /^Details of /u }),
      );
      expect(
        within(row).getAllByRole('table', {
          name: /^Its strongest economies Build at /u,
        }).length,
      ).toBeGreaterThan(0);
    }
  });

  it('asks for the systems with the most room from the button', async () => {
    vi.mocked(api.findByEconomy).mockReturnValue(never());
    open('by=economy');
    await fireEvent.click(
      await screen.findByRole('button', {
        name: 'Show the systems with the most room',
      }),
    );
    await waitFor(() =>
      expect(asked()).toEqual([
        { scope: 'band', economies: [], reach_ly: 250, size: 50, from: 0 },
      ]),
    );
    // The address is the same: what was asked for is kept with the visit.
    expect(address()).toBe('?by=economy');
    expect(mockedPage.state.finderRequested).toBe(true);
    expect(
      screen.queryByRole('button', {
        name: 'Show the systems with the most room',
      }),
    ).toBeNull();
  });

  it('starts another economy from its first page', async () => {
    vi.mocked(api.findByEconomy).mockReturnValue(never());
    open('page_size=10&offset=20&by=economy&economy=Refinery');
    await waitFor(() =>
      expect(asked()).toEqual([{ ...RECORDED['refinery-band'], from: 20 }]),
    );
    await fireEvent.change(screen.getByRole('combobox', { name: 'Economy' }), {
      target: { value: 'Tourism' },
    });
    await waitFor(() =>
      expect(address()).toBe('?page_size=10&by=economy&economy=Tourism'),
    );
    await waitFor(() =>
      expect(asked().at(-1)).toEqual({
        ...RECORDED['refinery-band'],
        economies: ['Tourism'],
      }),
    );
  });

  it('puts a hand-typed address right before it searches', async () => {
    vi.mocked(api.findByEconomy).mockReturnValue(never());
    open('economy=Tourism,HighTech&by=economy&archetype=paradise&min-tier=A');
    await waitFor(() =>
      expect(address()).toBe('?by=economy&economy=HighTech+Tourism'),
    );
    expect(mockedGoto).toHaveBeenCalledWith(
      '/explore?by=economy&economy=HighTech+Tourism',
      expect.objectContaining({ replaceState: true }),
    );
    await waitFor(() =>
      expect(asked()).toEqual([
        {
          scope: 'band',
          economies: ['HighTech', 'Tourism'],
          reach_ly: 250,
          size: 50,
          from: 0,
        },
      ]),
    );
    expect(screen.getByRole('combobox', { name: 'Economy' })).toHaveValue(
      'HighTech',
    );
    expect(screen.getByRole('combobox', { name: 'Together with' })).toHaveValue(
      'Tourism',
    );
  });

  it('says so about an address option it could not use', async () => {
    open('by=economy&economy=Mining');
    await waitFor(() => expect(address()).toBe('?by=economy'));
    expect(
      await screen.findByText('Unsupported link option removed.'),
    ).toBeInTheDocument();
    expect(api.findByEconomy).not.toHaveBeenCalled();
  });

  it('says what the live site found nothing for, and clears the filters', async () => {
    open(
      `page_size=10&by=economy&economy=Refinery&${NEAR_SOL}&bodies=elw_count%3A9-`,
      { anchor: SOL_ANCHOR },
    );
    expect(
      await screen.findByText(
        'No system within 250 LY of Sol both suits Refinery and passes your body filters. Find lists only systems that are free to claim and within 250 LY of inhabited space.',
      ),
    ).toBeInTheDocument();
    expect(asked()).toEqual([NOTHING_FOUND.request]);
    expect(within(results()).queryAllByRole('listitem')).toHaveLength(0);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Clear the body filters' }),
    );
    await waitFor(() =>
      expect(address()).toBe(
        `?page_size=10&by=economy&economy=Refinery&${NEAR_SOL}`,
      ),
    );
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(asked().at(-1)).toEqual(RECORDED['refinery-near-sol']);
  });

  it('passes on what the API says when it cannot answer', async () => {
    const words =
      "Find's facts for each system are still being worked out: 12,000,000 of 41,149,591 systems done so far.";
    vi.mocked(api.findByEconomy).mockRejectedValue(
      new api.ApiError(503, '/api/find/economy', { detail: words }),
    );
    open('page_size=10&by=economy&economy=Refinery');
    const alert = await screen.findByRole('alert');
    expect(
      within(alert).getByRole('heading', {
        name: 'Find cannot answer just now',
      }),
    ).toBeInTheDocument();
    expect(within(alert).getByText(words)).toBeInTheDocument();
    // "Retry" asks again, and the answer then shows.
    vi.mocked(api.findByEconomy).mockImplementation(async (request) =>
      answerTo(request),
    );
    await fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(rows()).toHaveLength(10));
  });

  it('says only that Find did not answer for any other failure', async () => {
    vi.mocked(api.findByEconomy).mockRejectedValue(new Error('offline'));
    open('page_size=10&by=economy&economy=Refinery');
    const alert = await screen.findByRole('alert');
    expect(
      within(alert).getByRole('heading', { name: 'Find did not answer' }),
    ).toBeInTheDocument();
    expect(
      within(alert).getByText(
        'The results could not be loaded. Try again shortly.',
      ),
    ).toBeInTheDocument();
  });

  it('goes on across the band when the system searched near cannot be found', async () => {
    vi.mocked(api.getSystem).mockRejectedValue(
      new api.ApiError(404, '/api/v1/systems/42', { detail: 'Not found' }),
    );
    open('page_size=10&by=economy&economy=Refinery&near=42');
    // A named economy is a search in its own right: it loses its system and
    // says so, and looks across the band.
    await waitFor(() =>
      expect(address()).toBe('?page_size=10&by=economy&economy=Refinery'),
    );
    expect(
      await screen.findByText(
        'Search anchor could not be restored; choose a system again.',
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(asked()).toEqual([RECORDED['refinery-band']]);
  });

  it('lists the nearest systems where no economy is chosen', async () => {
    open(`page_size=10&by=economy&${NEAR_SOL}`, { anchor: SOL_ANCHOR });
    expect(
      await screen.findByRole('heading', { name: 'Near Sol' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(asked()).toEqual([RECORDED['none-near-sol']]);
    expect(
      screen.getByText('Within 250 LY of Sol · nearest first'),
    ).toBeInTheDocument();
    expect(said(rows()[0].querySelector('.result-select'))).toBe(
      "Teegarden's star M (Red dwarf) Star 12.43 LY High Tech or Tourism up to 6.0 at Teegarden's star 2 · 8 bodies · 7 landable",
    );
    // A system none of whose bodies are known says so on its line.
    const unknown = rows().find((row) =>
      said(row).startsWith("Witch's Reach"),
    )!;
    expect(said(unknown.querySelector('[data-economy-summary]'))).toBe(
      'None of its bodies are known yet.',
    );
  });

  it('asks for the next page, and for a page of another size', async () => {
    vi.mocked(api.findByEconomy).mockImplementation(recordedOrNever);
    open(`page_size=10&by=economy&economy=Refinery&${NEAR_SOL}`, {
      anchor: SOL_ANCHOR,
    });
    await waitFor(() => expect(rows()).toHaveLength(10));
    await fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() =>
      expect(address()).toBe(
        `?page_size=10&offset=10&by=economy&economy=Refinery&${NEAR_SOL}`,
      ),
    );
    await waitFor(() =>
      expect(asked().at(-1)).toEqual({
        ...RECORDED['refinery-near-sol'],
        from: 10,
      }),
    );
    // Another page size starts again from the first result.
    const size = screen.getByRole('spinbutton', { name: 'Results per page' });
    await fireEvent.change(size, { target: { value: '25' } });
    await waitFor(() =>
      expect(address()).toBe(
        `?page_size=25&by=economy&economy=Refinery&${NEAR_SOL}`,
      ),
    );
    await waitFor(() =>
      expect(asked().at(-1)).toEqual({
        ...RECORDED['refinery-near-sol'],
        size: 25,
        from: 0,
      }),
    );
  });

  it('looks across the band again when the system searched near is let go', async () => {
    open(`page_size=10&by=economy&economy=Refinery&${NEAR_SOL}`, {
      anchor: SOL_ANCHOR,
    });
    await screen.findByRole('heading', { name: 'Refinery near Sol' });
    await waitFor(() => expect(rows()).toHaveLength(10));
    await fireEvent.click(
      screen.getByRole('button', { name: 'Stop searching near Sol' }),
    );
    await waitFor(() =>
      expect(address()).toBe('?page_size=10&by=economy&economy=Refinery'),
    );
    expect(
      await screen.findByRole('heading', { name: 'Best for Refinery' }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(asked()).toEqual([
        RECORDED['refinery-near-sol'],
        RECORDED['refinery-band'],
      ]),
    );
    expect(
      await screen.findByText('Showing the best systems anywhere in reach.'),
    ).toBeInTheDocument();
  });

  it('looks further from inhabited space when asked', async () => {
    vi.mocked(api.findByEconomy).mockImplementation(recordedOrNever);
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() => expect(rows()).toHaveLength(10));
    await fireEvent.change(
      screen.getByRole('combobox', { name: 'Distance from inhabited space' }),
      { target: { value: '500' } },
    );
    await waitFor(() =>
      expect(address()).toBe(
        '?page_size=10&by=economy&economy=Refinery&reach=500',
      ),
    );
    await waitFor(() =>
      expect(asked().at(-1)).toEqual({
        ...RECORDED['refinery-band'],
        reach_ly: 500,
      }),
    );
  });

  it('shows the cards before a slow count, and asks for the count on its own', async () => {
    let answerCount!: () => void;
    vi.mocked(api.findByEconomy).mockImplementation(async (request) => {
      if (request.wait_for_count)
        return new Promise((resolve) => {
          answerCount = () => resolve(recorded('refinery-near-sol'));
        });
      return recordedBeforeItsCount('refinery-near-sol');
    });
    open(`page_size=10&by=economy&economy=Refinery&${NEAR_SOL}`, {
      anchor: SOL_ANCHOR,
    });
    await screen.findByText('Showing results 1–10');
    expect(screen.getByText('Counting the matches…')).toBeInTheDocument();
    // The cards are there meanwhile, and the next page can be asked for.
    expect(rows()).toHaveLength(10);
    expect(
      within(rows()[0]).getByRole('button', { name: /^Why here\?/u }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    // The same search, told to wait for its count, once.
    await waitFor(() =>
      expect(asked()).toEqual([
        RECORDED['refinery-near-sol'],
        { ...RECORDED['refinery-near-sol'], wait_for_count: true },
      ]),
    );
    answerCount();
    await screen.findByText('Showing 10 of 1,000 (results 1–10)');
    expect(screen.queryByText('Counting the matches…')).toBeNull();
    expect(asked()).toHaveLength(2);
  });

  it('never shows one Find’s rows under the other’s heading', async () => {
    // The old Find's rows: the first ten of what the live site answered for
    // "near Sol" on 20 November 2026 (cypress/fixtures/journeys), with the
    // few facts of each that a result's line shows.
    const near = JSON.parse(
      readFileSync(
        resolve(process.cwd(), 'cypress/fixtures/journeys/find-near-sol.json'),
        'utf8',
      ),
    ) as {
      total: number;
      ranking: Awaited<ReturnType<typeof api.searchExploreSystems>>['ranking'];
      results: {
        id64: number;
        name: string;
        distance: number;
        coords: { x: number; y: number; z: number };
      }[];
    };
    const old = near.results.slice(0, 10);
    vi.mocked(api.searchExploreSystems).mockResolvedValue({
      results: old.map((row) => ({
        id64: parseId64(String(row.id64)),
        name: row.name,
        coords: row.coords,
        distance: row.distance,
      })),
      page: api.pageEnvelope(10, 0, old.length, near.total, {
        source: 'local-search',
        total_is_capped: true,
      }),
      ranking: near.ranking,
    });
    let answerEconomy!: (answer: api.EconomyFindResponse) => void;
    vi.mocked(api.findByEconomy).mockImplementation(
      () =>
        new Promise((answer) => {
          answerEconomy = answer;
        }),
    );
    open(`page_size=10&${NEAR_SOL}`, { anchor: SOL_ANCHOR });
    await screen.findByRole('heading', { name: 'Near Sol' });
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(said(rows()[0])).toContain(old[0].name);

    // To the new Find, whose answer has not come yet: the old rows go.
    await mockedGoto(
      `/explore?page_size=10&by=economy&economy=Refinery&${NEAR_SOL}`,
      { state: { anchor: SOL_ANCHOR } },
    );
    await screen.findByRole('heading', { name: 'Refinery near Sol' });
    await waitFor(() =>
      expect(document.querySelectorAll('[data-system-result]')).toHaveLength(0),
    );
    expect(screen.queryByText(old[0].name)).toBeNull();
    answerEconomy(recorded('refinery-near-sol'));
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(document.querySelectorAll('[data-economy-summary]')).toHaveLength(
      10,
    );

    // And the other way, to a page of the old Find that does not come: the
    // new Find's cards do not stay under the old Find's heading.
    vi.mocked(api.searchExploreSystems).mockReturnValue(never());
    await mockedGoto(`/explore?page_size=10&offset=10&${NEAR_SOL}`, {
      state: { anchor: SOL_ANCHOR },
    });
    await screen.findByRole('heading', { name: 'Near Sol' });
    await waitFor(() =>
      expect(document.querySelectorAll('[data-economy-summary]')).toHaveLength(
        0,
      ),
    );
    expect(document.querySelectorAll('[data-system-result]')).toHaveLength(0);
  });

  it('opens a result’s details under it, and shuts them again', async () => {
    open(`page_size=10&by=economy&economy=Refinery&${NEAR_SOL}`, {
      anchor: SOL_ANCHOR,
    });
    await waitFor(() => expect(rows()).toHaveLength(10));
    const [first, second] = rows();
    const details = within(first).getByRole('button', {
      name: 'Details of Col 285 Sector GD-F b26-1',
    });
    expect(details).toHaveAttribute('aria-expanded', 'false');
    const panel = document.getElementById(
      details.getAttribute('aria-controls')!,
    )!;
    expect(panel).not.toBeVisible();
    await fireEvent.click(details);
    expect(details).toHaveAttribute('aria-expanded', 'true');
    expect(panel).toBeVisible();
    expect(said(panel.querySelector('.build-at'))).toBe(
      'Build at Col 285 Sector GD-F b26-1 2, Rocky Ice world',
    );
    // Pin, Compare and Watch are with the details; Inspect and "Why here?"
    // stay on the line.
    expect(
      within(panel).getByRole('button', { name: /^Pin /u }),
    ).toBeInTheDocument();
    expect(
      within(first).getByRole('link', { name: /^Inspect / }),
    ).toBeInTheDocument();
    // One result's details open; the next one's stay shut.
    expect(second.querySelector('[data-economy-card]')).toBeNull();
    await fireEvent.click(details);
    expect(details).toHaveAttribute('aria-expanded', 'false');
    expect(first.querySelector('[data-economy-card]')).toBeNull();
  });

  it('opens "How to read a result" over the page once, and again from its button', async () => {
    localStorage.removeItem(GUIDE_SEEN);
    open(`page_size=10&by=economy&economy=Refinery&${NEAR_SOL}`, {
      anchor: SOL_ANCHOR,
    });
    await waitFor(() => expect(rows()).toHaveLength(10));
    // The first time, it opens by itself, over the page.
    const guide = await screen.findByRole('dialog', {
      name: 'How to read a result',
    });
    expect(guide).toHaveAttribute('aria-modal', 'true');
    expect(said(guide.querySelector('.intro'))).toBe(
      'Each result names the body where the economy does best. "Up to" is what a port there starts with, plus a facility on every ground slot it has. Your first port\'s place is fixed by the game: the flag in the system map.',
    );
    expect(
      [...guide.querySelectorAll('li strong')].map((lead) => said(lead)),
    ).toEqual([
      'The line.',
      'Details',
      'Why here?',
      'Colours.',
      'Dotted words.',
    ]);
    const gotIt = within(guide).getByRole('button', { name: 'Got it' });
    await waitFor(() => expect(gotIt).toHaveFocus());
    // It takes no room on the page itself: only its button is there.
    const button = screen.getByRole('button', {
      name: 'How to read a result',
    });
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    await fireEvent.click(gotIt);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(localStorage.getItem('ed-finder:find-guide-seen:v1')).toContain(
      'seen',
    );
    // Its button opens it again; Escape shuts it.
    await fireEvent.click(button);
    expect(
      await screen.findByRole('dialog', { name: 'How to read a result' }),
    ).toBeInTheDocument();
    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // On the next visit, it does not open by itself.
    cleanup();
    open(`page_size=10&by=economy&economy=Refinery&${NEAR_SOL}`, {
      anchor: SOL_ANCHOR,
    });
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(
      screen.getByRole('button', { name: 'How to read a result' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not open "How to read a result" by itself on the old Find', async () => {
    open(`page_size=10&${NEAR_SOL}`, { anchor: SOL_ANCHOR });
    await screen.findByRole('heading', { name: 'Near Sol' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'How to read a result' }),
    ).toBeNull();
  });
});
