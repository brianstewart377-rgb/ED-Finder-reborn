import { economyPercent } from '$lib/features/plan/economy-presentation';
import {
  cleanup,
  fireEvent,
  render as renderComponent,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { CLAIM_STATES } from '$lib/features/claims/fixtures';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { applicationStores, compare } from '$lib/persistence/stores';
import {
  answerTo,
  countedAtHd52057,
  countedNothing,
  HD_16_I,
  hd52057,
  HD_52057,
  NOTHING_FOUND,
  recorded,
  RECORDED,
  recordedBeforeItsCount,
  SOL,
} from './economy-fixtures';
import { findStart } from './find-start';
import {
  upToWords,
  economyLabel,
  landableWords,
  orbitalWords,
} from './economy-words';
import type { ExploreAnchor } from './navigation';
import ExploreWorkspaceTestHost from './ExploreWorkspaceTestHost.svelte';
import { ExploreViewState } from './explore-view-state.svelte';

// Find by economy on the Explore page, answered with what the live site
// answered on 3 December 2026 (./economy-fixtures). The page is the real
// one; only the network and the map's graphics are stood in for, as in
// ExploreWorkspace.test.ts.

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
    getSystemSummary: vi.fn(),
    getCatalogueViewportSystems: vi.fn(),
    getCommanderTravelHeatmap: vi.fn(),
    getCommanderJournalSummary: vi.fn(),
    getAuthSession: vi.fn(),
    getCanClaim: vi.fn(),
    getSystemEconomies: vi.fn(),
    getClaimPlaces: vi.fn(),
    getHaulSites: vi.fn(),
    ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  };
});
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
  renderComponent(ExploreWorkspaceTestHost, {
    viewState: new ExploreViewState(() => mockedPage, applicationStores),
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

/** What "How to read a result" says first, read from its pop-out, shut after. */
async function guideIntro(): Promise<string> {
  await fireEvent.click(
    screen.getByRole('button', { name: 'How to read a result' }),
  );
  const guide = await screen.findByRole('dialog', {
    name: 'How to read a result',
  });
  const intro = said(guide.querySelector('.intro'));
  await fireEvent.click(within(guide).getByRole('button', { name: 'Close' }));
  return intro;
}
const said = (element: Element | null): string =>
  (element?.textContent ?? '').replace(/\s+/gu, ' ').trim();
const results = () => screen.getByRole('list', { name: 'System results' });
const rows = () => within(results()).getAllByRole('listitem');
/** Presses a result's line, and gives the panel about it. */
async function openPanel(row: HTMLElement): Promise<HTMLElement> {
  const line = row.querySelector<HTMLElement>('.result-select')!;
  // A real press puts the focus on the line first; the test's does not.
  line.focus();
  await fireEvent.click(line);
  return screen.findByRole('dialog', {
    name: `Why here? ${said(row.querySelector('h2, h3'))}`,
  });
}
const address = () => mockedPage.url.search;
/** The searches the page has made, oldest first. */
const asked = () =>
  vi.mocked(api.findByEconomy).mock.calls.map(([request]) => request);

beforeEach(async () => {
  vi.clearAllMocks();
  queryClient.clear();
  localStorage.clear();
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
      value: new URL('http://localhost/find'),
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
  vi.mocked(api.getCanClaim).mockReturnValue(never());
  vi.mocked(api.getClaimPlaces).mockReturnValue(never());
  vi.mocked(api.getSystemEconomies).mockReturnValue(never());
  vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue({
    systems: [],
    truncated: false,
  });
  vi.mocked(api.getAuthSession).mockResolvedValue({
    authenticated: false,
    user: null,
  });
  await auth.bootstrap();
});

afterEach(() => {
  cleanup();
  compare.set([]);
  countedNothing();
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
        'Choose an economy, or search for a system to see what is near it.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', {
        name: /^Not sure yet/u,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'System results' })).toBeNull();
    expect(api.findByEconomy).not.toHaveBeenCalled();
    expect(address()).toBe('?by=economy&claimable=now');
  });

  it('opens on an older address, one saved before the colony types went', async () => {
    open('');
    expect(
      await screen.findByRole('combobox', { name: 'Economy' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('combobox', { name: 'Colony type' }),
    ).not.toBeInTheDocument();
    await waitFor(() => expect(address()).toBe('?by=economy&claimable=now'));
    expect(api.findByEconomy).not.toHaveBeenCalled();
  });

  it('lists the best systems for an economy across the band, each with its card', async () => {
    open('page_size=10&by=economy&economy=Refinery');
    expect(
      await screen.findByRole('heading', {
        name: 'Refinery: highest number',
      }),
    ).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(10));
    // One search, the one the picker stands at, with no system to be near.
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
    const [request, , reference, pageSize] = vi.mocked(api.findByEconomy).mock
      .calls[0];
    expect(request).toEqual(RECORDED['refinery-band']);
    expect(reference).toBeNull();
    expect(pageSize).toBe(10);
    // The list is as deep as the answer says, and the page says so.
    expect(
      screen.getByText(
        'Up to 250 ly from where people live · the best 20,000 for Refinery',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('1 to 10 of more than 1,000')).toBeInTheDocument();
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
      'Each result names the body to build at, and what a port there is from day one. "Up to" is what a port there starts with, plus a facility on every ground slot it has. Your first port\'s place is fixed by the game: the flag in the system map.',
    );
    // Each result says why it is good in one line.
    const first = rows()[0];
    expect(said(first.querySelector('[data-economy-summary]'))).toBe(
      'Refinery up to 980% at HD 52057 16 i, rocky body Clean',
    );
    expect(said(first.querySelector('[data-port-start=good]'))).toBe(
      'A Refinery port from day one',
    );
    expect(first).toHaveTextContent('B (Blue-White) Star');
    for (const row of rows())
      expect(row.querySelectorAll('[data-economy-summary]')).toHaveLength(1);
    // The old Find's column headings and scores are not here.
    expect(document.querySelector('.result-columns')).toBeNull();
    expect(screen.queryByText(/Colony potential/iu)).toBeNull();
  });

  it('searches near a system, strongest first and then purest first', async () => {
    open(`page_size=10&by=economy&economy=Refinery&${NEAR_SOL}`, {
      anchor: SOL_ANCHOR,
    });
    expect(
      await screen.findByRole('heading', {
        name: 'Refinery near Sol: highest number',
      }),
    ).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(asked()).toEqual([RECORDED['refinery-near-sol']]);
    // The rows' distances are from the system searched near.
    expect(vi.mocked(api.findByEconomy).mock.calls[0][2]).toEqual(SOL);
    expect(screen.getByText('Within 250 ly of Sol')).toBeInTheDocument();
    expect(rows()[0]).toHaveTextContent(
      'Col 285 Sector GD-F b26-1 M (Red dwarf) Star 222.38 ly',
    );
    expect(said(rows()[0].querySelector('[data-economy-summary]'))).toBe(
      'Refinery up to 980% at Col 285 Sector GD-F b26-1 2, rocky ice body Also Industrial',
    );
    // The fifth has no Refinery at all to begin with.
    expect(said(rows()[4].querySelector('[data-port-start=care]'))).toBe(
      'Starts as Extraction 180% and Industrial 140%. Refinery leads from your second build there.',
    );

    await fireEvent.click(
      screen.getByRole('button', { name: 'Cleaner markets' }),
    );
    await waitFor(() =>
      expect(address()).toBe(
        `?page_size=10&by=economy&economy=Refinery&order=purest&${NEAR_SOL}`,
      ),
    );
    expect(
      await screen.findByRole('heading', {
        name: 'Refinery near Sol: cleaner markets first',
      }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(asked()).toEqual([
        RECORDED['refinery-near-sol'],
        RECORDED['refinery-purest-near-sol'],
      ]),
    );
    expect(
      screen.getByRole('button', { name: 'Cleaner markets' }),
    ).toHaveAttribute('aria-pressed', 'true');
    // The system searched near came with the visit: it is never looked up.
    expect(api.getSystemPlace).not.toHaveBeenCalled();
  });

  it('searches near a system chosen while results are on screen, without looking it up', async () => {
    // Sol as the suggestions answer for it (cypress/fixtures/journeys/
    // autocomplete-sol.json): its position comes with the suggestion.
    vi.mocked(api.autocompleteSystems).mockResolvedValue({
      results: [{ ...SOL_ANCHOR, population: null, primaryEconomy: null }],
    });
    open('page_size=10&by=economy&economy=Refinery');
    await screen.findByRole('heading', {
      name: 'Refinery: highest number',
    });
    await waitFor(() => expect(rows()).toHaveLength(10));
    await fireEvent.input(
      screen.getByRole('combobox', { name: 'System name' }),
      {
        target: { value: 'Sol' },
      },
    );
    await fireEvent.click(await screen.findByRole('option', { name: /^Sol/u }));
    expect(
      await screen.findByRole('heading', {
        name: 'Refinery near Sol: highest number',
      }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(asked()).toEqual([
        RECORDED['refinery-band'],
        RECORDED['refinery-near-sol'],
      ]),
    );
    expect(address()).toBe(
      `?page_size=10&selected=${SOL.id64}&by=economy&economy=Refinery&${NEAR_SOL}`,
    );
    await waitFor(() => expect(rows()).toHaveLength(10));
    // Where Sol is came with the suggestion: nothing more is asked about it.
    expect(api.getSystemPlace).not.toHaveBeenCalled();
  });

  it('pairs a second economy with the first: one body for both', async () => {
    open(`page_size=10&by=economy&economy=Refinery&${NEAR_SOL}`, {
      anchor: SOL_ANCHOR,
    });
    await screen.findByRole('heading', {
      name: 'Refinery near Sol: highest number',
    });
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
        name: 'Industrial + Refinery near Sol: cleaner markets first',
      }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(asked().at(-1)).toEqual(RECORDED['industrial-refinery-near-sol']),
    );
    expect(
      screen.getByText('Within 250 ly of Sol · one body for both'),
    ).toBeInTheDocument();
    // A pair has one order of its own: no Strongest or Purest.
    expect(
      screen.queryByRole('button', { name: 'Cleaner markets' }),
    ).toBeNull();
    expect(await guideIntro()).toContain(
      'Each result names one body for both economies. "Up to" is what a port there starts with, plus a facility on every ground slot the economy is given.',
    );
    await waitFor(() =>
      expect(said(rows()[0].querySelector('[data-economy-summary]'))).toBe(
        'Industrial up to 500% · Refinery up to 620% at Col 285 Sector GD-F b26-1 2, rocky ice body',
      ),
    );
    const panel = await openPanel(rows()[0]);
    expect(
      [...panel.querySelectorAll('[data-why-sum] h4')].map((name) =>
        said(name),
      ),
    ).toEqual(['Industrial', 'Refinery']);
  });

  it('has on each card only what is needed to choose, and where to go', async () => {
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() => expect(rows()).toHaveLength(10));
    for (const row of rows()) {
      const name = said(row.querySelector('h2, h3'));
      // What copies the name, what opens the panel about it, and what puts
      // it beside others.
      expect(
        within(row)
          .getAllByRole('button')
          // A word that says what it means is no key.
          .filter((button) => !button.matches('.term-word'))
          .map((button) => button.getAttribute('aria-label')),
      ).toEqual([`Copy ${name}`, `${name}: Why here?`, `Compare ${name}`]);
      expect(row.querySelector('.result-select')).toHaveAttribute(
        'aria-haspopup',
        'dialog',
      );
      expect(
        within(row)
          .getAllByRole('link')
          .map((link) => link.getAttribute('aria-label')),
      ).toEqual([`System page: ${name}`, `Show on map: ${name}`]);
      // The name it has on the map's card and on Exobiology.
      expect(
        within(row).getByRole('link', { name: /^System page/u }),
      ).toHaveTextContent('System page');
    }
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('puts a result into Compare and takes it out by the key on its card, six at most', async () => {
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() => expect(rows()).toHaveLength(10));
    const key = (at: number) =>
      rows()[at].querySelector<HTMLButtonElement>('[data-result-compare]')!;
    for (let at = 0; at < 6; at += 1) await fireEvent.click(key(at));
    expect(
      screen.getByRole('button', { name: 'Compare (6)' }),
    ).toBeInTheDocument();
    expect(key(5)).toHaveAttribute('aria-pressed', 'true');
    // A seventh has no room, and the ones in it can still be taken out.
    expect(key(6)).toBeDisabled();
    expect(key(5)).toBeEnabled();
    await fireEvent.click(key(5));
    expect(key(6)).toBeEnabled();
    expect(
      screen.getByRole('button', { name: 'Compare (5)' }),
    ).toBeInTheDocument();
    // None of the presses opened the panel about a result.
    expect(screen.queryByRole('dialog')).toBeNull();
    // For the economy that is looked for.
    await fireEvent.click(screen.getByRole('button', { name: 'Compare (5)' }));
    expect(
      await screen.findByRole('combobox', { name: 'Compare for' }),
    ).toHaveValue('Refinery');
    // Cleared, the box offers what stands on the page.
    await fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await fireEvent.click(
      screen.getByRole('button', { name: 'Compare the first 6 on this page' }),
    );
    expect(screen.getByRole('button', { name: 'Compare (6)' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getAllByRole('columnheader')).toHaveLength(6);
  });

  it('puts the best one first and large, and compares the rest by their room where all score the same', async () => {
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() => expect(rows()).toHaveLength(10));
    const [best, second] = rows();
    expect(best.querySelector('h2')).toHaveTextContent('HD 52057');
    expect(said(best.querySelector('.kit-gauge'))).toBe(
      '980% with all 7 ground slots built',
    );
    expect(rows().filter((row) => row.querySelector('h2'))).toEqual([best]);
    expect(said(second.querySelector('.kit-gauge'))).toBe('87+ ground slots');
    expect(
      screen.getByText(
        'All 10 here can reach the same, 980%. So look at the flight in, the claim and the room.',
      ),
    ).toBeVisible();
  });

  it('says on each card whether it can be claimed, asked for once a page, and again beside the list', async () => {
    const [near, , far] = CLAIM_STATES;
    // The first is in reach, the second taken since, the third not known.
    vi.mocked(api.getCanClaim).mockImplementation(
      async ([one, two, , ...rest]) => [
        { ...near, system_id64: one },
        {
          ...near,
          system_id64: two,
          status: 'being_claimed',
          building: true,
          seller: null,
          claims: null,
          station_seen_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
        },
        ...rest.map((system_id64) => ({ ...far, system_id64 })),
      ],
    );
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() => expect(rows().length).toBeGreaterThan(3));
    const said = () =>
      rows().map((one) =>
        one.querySelector('[data-can-claim]')?.textContent?.trim(),
      );
    await waitFor(() =>
      expect(said().slice(0, 4)).toEqual([
        'You can claim it now: 4.8 ly from Wregoe ZN-X c28-28',
        'Being claimed, seen 3 days ago',
        'Not known if it can be claimed',
        'Too far to claim: 7+ colonies first',
      ]),
    );
    const asked = vi.mocked(api.getCanClaim).mock.calls;
    expect(asked).toHaveLength(1);
    expect(asked[0][0]).toEqual(
      rows().map((one) => one.getAttribute('data-system-result')),
    );
    // Its own press does not open "Why here?".
    await fireEvent.click(
      within(rows()[0]).getByRole('button', { name: /^You can claim/u }),
    );
    expect(document.querySelector('#explore-result')).toBeNull();
  });

  it('does not say so to who has a first port to finish: a commander has one claim at a time', async () => {
    const [near, , far] = CLAIM_STATES;
    vi.mocked(api.getCanClaim).mockImplementation(async (ids) =>
      ids.map((system_id64, at) => ({ ...(at ? far : near), system_id64 })),
    );
    vi.mocked(api.getAuthSession).mockResolvedValue({
      authenticated: true,
      user: { account_id: 'one', commander_name: null, is_owner: false },
    });
    await auth.bootstrap();
    const claimedAt = Date.now() - 86_400_000;
    vi.mocked(api.getHaulSites).mockResolvedValue({
      sites: [],
      claims: [
        {
          system_id64: '164098653',
          system_name: 'Achenar',
          claimed_at: new Date(claimedAt).toISOString(),
          due_at: new Date(Date.now() + 27 * 86_400_000).toISOString(),
          first_port: 'waiting',
        },
      ],
      my_commanders: [],
    });
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() =>
      expect(rows()[0]?.querySelector('[data-can-claim]')).toHaveTextContent(
        'You can claim it after your first port: 4.8 ly from Wregoe ZN-X c28-28',
      ),
    );
    // The system can be claimed: other ones would be no better for them.
    expect(document.querySelector('[data-none-now]')).toBeNull();
    expect(api.getHaulSites).toHaveBeenCalledOnce();
    // On another device they have said that it is no longer theirs.
    cleanup();
    queryClient.clear();
    theAccount.has.two = {
      claim: { [`gone.164098653.${Math.floor(claimedAt / 1000)}`]: 'gone' },
    };
    vi.mocked(api.getAuthSession).mockResolvedValue({
      authenticated: true,
      user: { account_id: 'two', commander_name: null, is_owner: false },
    });
    await auth.bootstrap();
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() =>
      expect(rows()[0]?.querySelector('[data-can-claim]')).toHaveTextContent(
        'You can claim it now: 4.8 ly',
      ),
    );
    theAccount.clear();
  });

  describe('only what I can claim now', () => {
    const [near, , far] = CLAIM_STATES;
    const FIVE_HOURS_AGO = new Date(Date.now() - 5 * 3_600_000).toISOString();
    const SWITCH = 'Only what I can claim now';
    const theSwitch = () => screen.getByRole('checkbox', { name: SWITCH });
    /** The recorded answers, for a search of either kind: which systems they
     *  are is the API's own test (tests/test_find_claimable.py). */
    const eitherKind: typeof api.findByEconomy = async ({
      claimable,
      ...request
    }) => {
      const answer = answerTo(request);
      return claimable
        ? {
            ...answer,
            economy: {
              ...answer.economy,
              claimable: { worked_out_at: FIVE_HOURS_AGO },
            },
          }
        : answer;
    };

    it('offers the last search on the empty page, for who made it', async () => {
      vi.mocked(api.findByEconomy).mockImplementation(eitherKind);
      open('page_size=10&by=economy&economy=Refinery&claimable=now&selected=1');
      await waitFor(() => expect(rows()).toHaveLength(10));
      await waitFor(() =>
        expect(localStorage.getItem('ed-finder:find-last:v1')).not.toBeNull(),
      );
      cleanup();
      open('by=economy');
      const again = await screen.findByRole('link', {
        name: /^Your last search:/u,
      });
      expect(again).toHaveTextContent(
        'Your last search: Up to 250 ly from where people live, Refinery, only what I can claim now',
      );
      expect(again.getAttribute('href')).toBe(
        '/find?page_size=10&by=economy&economy=Refinery&claimable=now',
      );
      // Not another member's on this browser.
      cleanup();
      const kept = JSON.parse(localStorage.getItem('ed-finder:find-last:v1')!);
      localStorage.setItem(
        'ed-finder:find-last:v1',
        JSON.stringify({ ...kept, account: 'somebody else' }),
      );
      open('by=economy');
      await screen.findByText('What will you build?');
      expect(screen.queryByText(/^Your last search/u)).toBeNull();
    });

    it('is off until it is pressed, then searches again and says so everywhere', async () => {
      vi.mocked(api.findByEconomy).mockImplementation(eitherKind);
      open('page_size=10&by=economy&economy=Refinery');
      await waitFor(() => expect(rows()).toHaveLength(10));
      expect(theSwitch()).not.toBeChecked();
      expect(theSwitch()).toHaveAccessibleDescription(
        'Within 15 ly of a place that sells claims.',
      );
      expect(asked()).toEqual([RECORDED['refinery-band']]);
      expect(document.querySelector('[data-claimable-age]')).toBeNull();

      await fireEvent.click(theSwitch());
      await waitFor(() =>
        expect(address()).toBe(
          '?page_size=10&by=economy&economy=Refinery&claimable=now',
        ),
      );
      expect(
        await screen.findByText(
          'What can be claimed was worked out 5 hours ago.',
        ),
      ).toBeVisible();
      expect(asked().at(-1)).toEqual({
        ...RECORDED['refinery-band'],
        claimable: true,
      });
      expect(theSwitch()).toBeChecked();
      expect(said(document.querySelector('#results-scope'))).toContain(
        'only what can be claimed now',
      );
      expect(
        screen.getAllByText(/Refinery, only what I can claim now$/u).length,
      ).toBeGreaterThan(0);

      await fireEvent.click(theSwitch());
      await waitFor(() =>
        expect(address()).toBe('?page_size=10&by=economy&economy=Refinery'),
      );
      expect(theSwitch()).not.toBeChecked();
    });

    it('stays on when the place, the radius or the economy is changed', async () => {
      vi.mocked(api.findByEconomy).mockImplementation(eitherKind);
      open(
        `page_size=10&by=economy&economy=Refinery&${NEAR_SOL}&claimable=now`,
        { anchor: SOL_ANCHOR },
      );
      await waitFor(() => expect(rows()).toHaveLength(10));
      await fireEvent.click(
        screen.getByRole('button', { name: 'Stop searching near Sol' }),
      );
      await waitFor(() =>
        expect(address()).toBe(
          '?page_size=10&by=economy&economy=Refinery&claimable=now',
        ),
      );
      await waitFor(() =>
        expect(asked().at(-1)).toEqual({
          ...RECORDED['refinery-band'],
          claimable: true,
        }),
      );
    });

    it('is offered where nothing on the page can be claimed today', async () => {
      vi.mocked(api.findByEconomy).mockImplementation(eitherKind);
      vi.mocked(api.getCanClaim).mockImplementation(async (ids) =>
        ids.map((system_id64) => ({ ...far, system_id64 })),
      );
      open('page_size=10&by=economy&economy=Refinery');
      const offer = (
        await screen.findByText('You can claim none of these 10 today.')
      ).closest<HTMLElement>('[data-none-now]')!;
      // Its room is there before the answer is, and nothing to read or press in
      // it: the list does not sink when it comes.
      expect(offer).not.toBeVisible();
      expect(offer).toHaveAttribute('data-none-now', 'waiting');
      await waitFor(() => expect(offer).toBeVisible());
      await fireEvent.click(
        within(offer).getByRole('button', {
          name: 'Show the ones I can claim',
        }),
      );
      await waitFor(() => expect(theSwitch()).toBeChecked());
      expect(offer).not.toBeInTheDocument();
      expect(address()).toContain('claimable=now');
    });

    it('is not offered where one of them can be, or where nobody knows', async () => {
      // Answered, not on their way: nothing is offered before that either.
      const tones = () =>
        rows().map((one) =>
          one.querySelector('[data-can-claim]')?.getAttribute('data-can-claim'),
        );
      vi.mocked(api.getCanClaim).mockImplementation(async ([one, ...rest]) => [
        { ...near, system_id64: one },
        ...rest.map((system_id64) => ({ ...far, system_id64 })),
      ]);
      open('page_size=10&by=economy&economy=Refinery');
      await waitFor(() =>
        expect(tones()).toEqual(['yes', ...Array(9).fill('not-yet')]),
      );
      expect(document.querySelector('[data-none-now]')).toBeNull();
      cleanup();
      queryClient.clear();
      vi.mocked(api.getCanClaim).mockRejectedValue(new Error('offline'));
      open('page_size=10&by=economy&economy=Refinery');
      await waitFor(() => expect(tones()).toEqual(Array(10).fill('not-known')));
      expect(document.querySelector('[data-none-now]')).toBeNull();
    });

    it('says so where there is none, with one key to those further away', async () => {
      vi.mocked(api.findByEconomy).mockImplementation(
        async ({ claimable, ...request }) =>
          claimable
            ? answerTo(NOTHING_FOUND.request)
            : eitherKind({ claimable, ...request }),
      );
      open(
        `page_size=10&by=economy&economy=Refinery&${NEAR_SOL}&claimable=now`,
        { anchor: SOL_ANCHOR },
      );
      const none = (
        await screen.findByText(
          'No system within 250 ly of Sol suits Refinery and can be claimed now.',
        )
      ).closest<HTMLElement>('[data-economy-empty]')!;
      expect(within(none).getAllByRole('button')).toHaveLength(1);
      await fireEvent.click(
        within(none).getByRole('button', { name: 'Show those further away' }),
      );
      await waitFor(() => expect(rows()).toHaveLength(10));
      expect(theSwitch()).not.toBeChecked();
      // For this search, and not for the next one.
      expect(findStart().claimable).toBe(true);
    });

    it('asks once, and not again and again, for the most ground while nobody knows', async () => {
      vi.mocked(api.findByEconomy).mockImplementation(async (request) => {
        if (request.claimable)
          throw new api.ApiError(503, '/api/find/economy', {
            detail: 'What can be claimed now is not worked out yet.',
          });
        return answerTo({ ...request, size: 10 });
      });
      // This search has the address that Find is opened with.
      open('by=economy');
      await fireEvent.click(
        await screen.findByRole('button', { name: /^Not sure yet/u }),
      );
      await waitFor(() =>
        expect(
          document.querySelector('[data-claims-not-known]'),
        ).not.toBeNull(),
      );
      expect(address()).toBe('?by=economy');
      expect(asked().map(({ claimable }) => claimable ?? false)).toEqual([
        true,
        false,
      ]);
    });

    it('shows every system, and why, while nobody knows which can be claimed', async () => {
      vi.mocked(api.findByEconomy).mockImplementation(async (request) => {
        if (request.claimable)
          throw new api.ApiError(503, '/api/find/economy', {
            detail: 'What can be claimed now is not worked out yet.',
          });
        return answerTo(request);
      });
      vi.mocked(api.getCanClaim).mockImplementation(async (ids) =>
        ids.map((system_id64) => ({ ...far, system_id64 })),
      );
      open('page_size=10&by=economy&economy=Refinery&claimable=now');
      await waitFor(() => expect(rows()).toHaveLength(10));
      expect(
        document.querySelector('[data-claims-not-known]'),
      ).toHaveTextContent(
        'Which ones can be claimed is not known just now, so these are all of them.',
      );
      expect(screen.queryByRole('alert')).toBeNull();
      expect(theSwitch()).not.toBeChecked();
      // Back does not lead to the question that had no answer, and the key that
      // would ask it again is not offered.
      expect(mockedGoto).toHaveBeenLastCalledWith(
        expect.not.stringContaining('claimable'),
        expect.objectContaining({ replaceState: true }),
      );
      expect(document.querySelector('[data-none-now]')).toBeNull();
      expect(findStart().claimable).toBe(true);
    });
  });

  it('opens one of those to look at first from beside the list', async () => {
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() => expect(rows()).toHaveLength(10));
    const among = screen.getByRole('region', { name: 'Look at these first' });
    const press = within(among).getByRole('button', {
      name: 'Most ground to build on Graea Hypue OM-H b15-19 87+',
    });
    press.focus();
    await fireEvent.click(press);
    const panel = await screen.findByRole('dialog', {
      name: 'Why here? Graea Hypue OM-H b15-19',
    });
    expect(rows()[1]).toHaveClass('selected');
    await fireEvent.keyDown(within(panel).getByText('Close'), {
      key: 'Escape',
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(press).toHaveFocus();
  });

  describe('a search that is begun', () => {
    const box = () =>
      screen.getByRole('checkbox', { name: 'Only what I can claim now' });
    const pick = async (economy: RegExp) =>
      fireEvent.click(
        within(
          await screen.findByRole('region', { name: 'What will you build?' }),
        ).getByRole('button', { name: economy }),
      );

    it('starts with the cleaner markets and what can be claimed now', async () => {
      open('by=economy');
      await waitFor(() => expect(box()).toBeChecked());
      // No step of its own: Back leaves Find.
      expect(mockedGoto).toHaveBeenLastCalledWith(
        expect.stringContaining('claimable=now'),
        expect.objectContaining({ replaceState: true }),
      );
      await pick(/^Refinery/u);
      await waitFor(() =>
        expect(address()).toBe(
          '?by=economy&economy=Refinery&order=purest&claimable=now',
        ),
      );
      expect(
        screen.getByRole('button', { name: 'Cleaner markets' }),
      ).toHaveAttribute('aria-pressed', 'true');
      // A pair has one order; the first economy alone starts again with it.
      const second = screen.getByRole('combobox', { name: 'Together with' });
      await fireEvent.change(second, { target: { value: 'Industrial' } });
      await waitFor(() => expect(address()).not.toContain('order='));
      await fireEvent.change(
        screen.getByRole('combobox', { name: 'Together with' }),
        { target: { value: '' } },
      );
      await waitFor(() => expect(address()).toContain('order=purest'));
    });

    it('starts as they chose themselves last time', async () => {
      open('by=economy&economy=Refinery&order=purest&claimable=now');
      await waitFor(() => expect(box()).toBeChecked());
      await fireEvent.click(box());
      await fireEvent.click(
        screen.getByRole('button', { name: 'Highest number' }),
      );
      await waitFor(() => expect(address()).not.toContain('order='));
      cleanup();
      open('by=economy');
      await screen.findByRole('region', { name: 'What will you build?' });
      await pick(/^Refinery/u);
      expect(address()).toBe('?by=economy&economy=Refinery');
      expect(box()).not.toBeChecked();
    });

    it('unticked before the search stays unticked', async () => {
      open('by=economy');
      await waitFor(() => expect(box()).toBeChecked());
      await fireEvent.click(box());
      await waitFor(() => expect(address()).toBe('?by=economy'));
      await pick(/^Not sure yet/u);
      expect(address()).not.toContain('claimable');
      expect(box()).not.toBeChecked();
    });

    it('leaves a link as it was sent', async () => {
      open('page_size=10&by=economy&economy=Refinery');
      await waitFor(() => expect(rows()).toHaveLength(10));
      expect(box()).not.toBeChecked();
      expect(
        screen.getByRole('button', { name: 'Highest number' }),
      ).toHaveAttribute('aria-pressed', 'true');
      expect(address()).toBe('?page_size=10&by=economy&economy=Refinery');
    });
  });

  it('starts a search from the economies on the empty page', async () => {
    open('by=economy');
    const choice = await screen.findByRole('region', {
      name: 'What will you build?',
    });
    await fireEvent.click(
      within(choice).getByRole('button', { name: /^Refinery/u }),
    );
    expect(address()).toBe(
      '?by=economy&economy=Refinery&order=purest&claimable=now',
    );
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Refinery: cleaner markets first',
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Economy' })).toHaveValue(
      'Refinery',
    );
  });

  it('opens one side panel for a result: the answer first, then every number, and where to go', async () => {
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() => expect(rows()).toHaveLength(10));
    const panel = await openPanel(rows()[0]);
    expect(panel).toHaveClass('side-panel');
    expect(panel).toHaveAccessibleName('Why here? HD 52057');
    expect(said(panel.querySelector('header p'))).toBe('B (Blue-White) Star');
    expect(
      within(panel).getByRole('heading', { name: 'Refinery at body 16 i' }),
    ).toBeInTheDocument();
    expect(said(panel)).toContain(
      'On the ground: 120%. That is 80% for the build itself, +40% for major or pristine reserves in the system. Built as: Refinery hub.',
    );
    // The answer stands before the full sums, which are folded.
    const verdict = panel.querySelector('[data-why-verdict]')!;
    const sums = panel.querySelector('[data-why-economy]')!;
    expect(
      verdict.compareDocumentPosition(sums) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(verdict).toBeVisible();
    expect(sums).not.toBeVisible();
    await fireEvent.click(within(panel).getByText('How the 980% adds up'));
    expect(sums).toBeVisible();
    // The panel is the result's: it selects the system, and has everything
    // that can be done with it.
    const chosen = rows()[0].getAttribute('data-system-result');
    expect(address()).toContain(`selected=${chosen}`);
    // No step in the browser's history: one press of Back leaves the list.
    expect(mockedGoto).toHaveBeenLastCalledWith(
      expect.stringContaining(`selected=${chosen}`),
      expect.objectContaining({ replaceState: true }),
    );
    const go = within(panel).getByRole('navigation', {
      name: 'Where to go from HD 52057',
    });
    expect(
      within(go).getByRole('link', { name: 'Show on map' }),
    ).toHaveAttribute('href', `/map?system=${chosen}`);
    expect(within(go).getByRole('link', { name: 'Plan here' })).toHaveAttribute(
      'href',
      // With what is said here: the body, and the Refinery hubs on it.
      expect.stringMatching(
        new RegExp(
          `^/build/plan\\?system=${chosen}&find=\\d+\\.Refinery\\*refinery\\*\\d$`,
          'u',
        ),
      ),
    );
    expect(
      within(go).getByRole('link', { name: 'System page' }),
    ).toHaveAttribute(
      'href',
      // Its page, with the way back to this search.
      expect.stringMatching(
        new RegExp(`^/system\\?system=${chosen}&from=.*by%3Deconomy`, 'u'),
      ),
    );
    // Signed out, there is no list to keep it on.
    expect(
      within(panel).getByRole('button', { name: 'Compare HD 52057' }),
    ).toBeVisible();
    expect(
      within(panel).queryByRole('button', { name: /^(Pin|Watch|Bookmark)/u }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Bookmarks' }),
    ).toBeInTheDocument();
  });

  it('says beside its own numbers what the slots the member counted come to, and explains those', async () => {
    countedAtHd52057(2);
    vi.mocked(api.getSystemEconomies).mockResolvedValue(hd52057('counted'));
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() => expect(rows()).toHaveLength(10));
    const [first] = rows();
    // The list is the same for everybody. Of ten systems one is asked about.
    expect(said(first)).toContain('Refinery up to 980% at');
    await waitFor(() =>
      expect(said(first.querySelector('[data-by-my-counts]'))).toBe(
        'With your counts: Refinery up to 720% at body 6.',
      ),
    );
    expect(document.querySelectorAll('[data-by-my-counts]')).toHaveLength(1);
    expect(api.getSystemEconomies).toHaveBeenCalledExactlyOnceWith(
      HD_52057,
      expect.any(AbortSignal),
      { ground_slots: { [HD_16_I]: 2 } },
    );
    const panel = await openPanel(first);
    expect(said(panel.querySelector('[data-you-counted]'))).toBe(
      'You counted 2 ground slots at 1 body. That makes it Refinery up to 720% at body 6. In the list it goes by our own guess: Refinery up to 980% at body 16 i.',
    );
    expect(
      within(panel).getByRole('heading', { name: 'Refinery at body 6' }),
    ).toBeInTheDocument();
    expect(said(panel)).toContain('= up to 720%');
    expect(said(panel)).not.toContain('= up to 980%');
    expect(
      within(panel).getByRole('link', { name: 'Plan here' }),
    ).toHaveAttribute(
      'href',
      expect.stringMatching(/&find=828662331604460109\.Refinery\*\w+\*6$/u),
    );
  });

  it('says that the numbers go by its own guess where the counts could not be worked out', async () => {
    countedAtHd52057(2);
    vi.mocked(api.getSystemEconomies).mockRejectedValue(
      new api.ApiError(422, '/api/find/economy/system/168288845', {}),
    );
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() => expect(rows()).toHaveLength(10));
    const panel = await openPanel(rows()[0]);
    await waitFor(() =>
      expect(said(panel.querySelector('[data-count-changes]'))).toBe(
        'What that changes could not be worked out just now: the numbers here go by our own guess.',
      ),
    );
    expect(said(panel)).toContain('= up to 980%');
  });

  it('shows another result in the same place, and gives the keyboard back to its line', async () => {
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() => expect(rows()).toHaveLength(10));
    const [first, second] = rows();
    await openPanel(first);
    const panel = await openPanel(second);
    expect(screen.getAllByRole('dialog')).toEqual([panel]);
    expect(second).toHaveClass('selected');
    expect(first).not.toHaveClass('selected');
    const close = within(panel).getByRole('button', { name: 'Close' });
    expect(close).toHaveFocus();
    await fireEvent.keyDown(close, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(second.querySelector('.result-select')).toHaveFocus();
    // The bookmarks take its place: one panel at a time.
    await openPanel(first);
    await fireEvent.click(screen.getByRole('button', { name: /^Bookmarks/u }));
    expect(
      screen.getAllByRole('dialog').map((each) => each.getAttribute('id')),
    ).toEqual(['explore-saved-systems']);
  });

  it('looks no further than 250 ly from a system, whatever radius was kept', async () => {
    open(`page_size=10&by=economy&economy=Refinery&${NEAR_SOL}&radius=1000`, {
      anchor: SOL_ANCHOR,
    });
    await screen.findByRole('heading', {
      name: 'Refinery near Sol: highest number',
    });
    await waitFor(() => expect(rows()).toHaveLength(10));
    // The search is the 250 ly one; the address keeps the member's radius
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
  });

  it('shows the systems with the most room when asked, two economies each', async () => {
    open('page_size=10&by=economy');
    expect(
      await screen.findByRole('heading', { name: 'Most ground to build on' }),
    ).toBeInTheDocument();
    await waitFor(() => expect(rows()).toHaveLength(10));
    expect(asked()).toEqual([RECORDED['none-band']]);
    expect(
      screen.getByText(
        'Up to 250 ly from where people live · the 20,000 systems with the most ground slots',
      ),
    ).toBeInTheDocument();
    expect(await guideIntro()).toContain(
      'Each result names its strongest economies, and the body where each does best.',
    );
    // Its line names the two, in brief; "Why here?" has a part for each.
    expect(said(rows()[0].querySelector('[data-economy-summary]'))).toBe(
      'Extraction up to 999% · Industrial up to 860% at Hypoae Ain RM-Z c27-18 A 3: not both',
    );
    for (const row of rows().slice(0, 3)) {
      const panel = await openPanel(row);
      expect(
        within(panel)
          .getAllByRole('heading', { level: 3 })
          .map((heading) => said(heading)),
      ).toHaveLength(2);
    }
  });

  it('has every figure of a result in words, also for who cannot see its gauges', async () => {
    const drawn = (element: Element) => [
      ...element.querySelectorAll('[aria-hidden="true"]'),
    ];
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() => expect(rows()).toHaveLength(10));
    const answer = recorded('refinery-band');
    for (const [at, row] of rows().entries()) {
      const { card } = answer.results[at];
      const [numbers] = card!.picks[0].numbers;
      const panel = await openPanel(row);
      // What is only for the eye holds no figure, but for the place in the
      // list, on the star's ball.
      for (const each of [...drawn(row), ...drawn(panel)])
        if (!each.matches('.star-ball')) expect(said(each)).not.toMatch(/\d/u);
      expect(said(row)).toContain(`up to ${upToWords(numbers.ground_part)}`);
      const text = said(panel);
      for (const figure of [
        `Each facility adds ${economyPercent(numbers.each_facility_adds)}.`,
        `A port here starts with ${economyPercent(numbers.port_starts_with)}.`,
        `Up to ${upToWords(numbers.ground_part)}:`,
        ...card!.picks[0].also_at_that_port.map(
          (other) =>
            `${economyLabel(other.economy)} ${economyPercent(other.value)}.`,
        ),
        landableWords(card!.room),
        orbitalWords(card!.room),
      ])
        expect(text).toContain(figure);
    }
  });

  it('asks for the systems with the most room from the button', async () => {
    vi.mocked(api.findByEconomy).mockReturnValue(never());
    open('by=economy');
    await fireEvent.click(
      await screen.findByRole('button', {
        name: /^Not sure yet/u,
      }),
    );
    await waitFor(() =>
      expect(asked()).toEqual([
        {
          scope: 'band',
          economies: [],
          reach_ly: 250,
          claimable: true,
          size: 50,
          from: 0,
        },
      ]),
    );
    // The address is the same: what was asked for is kept with the visit.
    expect(address()).toBe('?by=economy&claimable=now');
    expect(mockedPage.state.finderRequested).toBe(true);
    expect(
      screen.queryByRole('button', {
        name: /^Not sure yet/u,
      }),
    ).toBeNull();
  });

  // That the line shows only where the page is narrow is the styles', which
  // the journeys on a phone look at.
  it('folds the search into one line with the results, and leaves it open while it is being changed', async () => {
    open('');
    const column = document.querySelector('.search-column')!;
    expect(screen.queryByTestId('searched-for')).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: /^Refinery/u }));
    const line = await screen.findByTestId('searched-for');
    expect(line).toHaveTextContent(
      'Up to 250 ly from where people live, Refinery',
    );
    await waitFor(() => expect(column).toHaveClass('folded'));
    await fireEvent.click(within(line).getByRole('button', { name: 'Change' }));
    expect(column).not.toHaveClass('folded');
    vi.mocked(api.findByEconomy).mockImplementation(recordedOrNever);
    await fireEvent.change(
      screen.getByRole('combobox', { name: 'How near to where people live' }),
      { target: { value: '500' } },
    );
    await waitFor(() =>
      expect(line).toHaveTextContent(/^Up to 500 ly .* Refinery/u),
    );
    expect(column).not.toHaveClass('folded');
    await fireEvent.click(within(line).getByRole('button', { name: 'Hide' }));
    expect(column).toHaveClass('folded');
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
      '/find?by=economy&economy=HighTech+Tourism',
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
    await waitFor(() => expect(address()).toBe('?by=economy&claimable=now'));
    expect(
      await screen.findByText(
        'A part of this link was not understood, and is left out.',
      ),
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
        'No system within 250 ly of Sol both suits Refinery and passes your body filters. Find lists only systems that are free to claim and within 250 ly of where people live.',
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
    // "Try again" asks again, and the answer then shows.
    vi.mocked(api.findByEconomy).mockImplementation(async (request) =>
      answerTo(request),
    );
    await fireEvent.click(
      within(alert).getByRole('button', { name: 'Try again' }),
    );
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
    vi.mocked(api.getSystemPlace).mockRejectedValue(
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
        'The system you searched from could not be looked up. Choose it again.',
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
      screen.getByText('Within 250 ly of Sol · nearest first'),
    ).toBeInTheDocument();
    expect(rows()[0]).toHaveTextContent(
      "Teegarden's star M (Red dwarf) 12.43 ly",
    );
    expect(said(rows()[0].querySelector('[data-economy-summary]'))).toBe(
      "High Tech or Tourism up to 600% at Teegarden's star 2: not both",
    );
    // By distance none of them is the best, and none is shown as that.
    expect(rows().some((row) => row.classList.contains('best'))).toBe(false);
    // EE Leonis gives High Tech 0%: that is not named.
    expect(
      said(
        rows()
          .find((row) => said(row).includes('EE Leonis'))!
          .querySelector('[data-economy-summary]'),
      ),
    ).toBe('Military up to 100% at EE Leonis');
    // A system none of whose bodies are known says so on its line.
    const unknown = rows().find((row) => said(row).includes("Witch's Reach"))!;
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
    await screen.findByRole('heading', {
      name: 'Refinery near Sol: highest number',
    });
    await waitFor(() => expect(rows()).toHaveLength(10));
    await fireEvent.click(
      screen.getByRole('button', { name: 'Stop searching near Sol' }),
    );
    await waitFor(() =>
      expect(address()).toBe('?page_size=10&by=economy&economy=Refinery'),
    );
    expect(
      await screen.findByRole('heading', {
        name: 'Refinery: highest number',
      }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(asked()).toEqual([
        RECORDED['refinery-near-sol'],
        RECORDED['refinery-band'],
      ]),
    );
    expect(
      await screen.findByText(
        'No system is chosen to search from: these are the best anywhere.',
      ),
    ).toBeInTheDocument();
  });

  it('looks further from inhabited space when asked', async () => {
    vi.mocked(api.findByEconomy).mockImplementation(recordedOrNever);
    open('page_size=10&by=economy&economy=Refinery');
    await waitFor(() => expect(rows()).toHaveLength(10));
    await fireEvent.change(
      screen.getByRole('combobox', { name: 'How near to where people live' }),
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
    await screen.findByText('1 to 10');
    expect(screen.getByText('Counting the matches…')).toBeInTheDocument();
    // The cards are there meanwhile, and the next page can be asked for.
    expect(rows()).toHaveLength(10);
    expect(rows()[0].querySelector('.result-select')).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
    // The same search, told to wait for its count, once.
    await waitFor(() =>
      expect(asked()).toEqual([
        RECORDED['refinery-near-sol'],
        { ...RECORDED['refinery-near-sol'], wait_for_count: true },
      ]),
    );
    answerCount();
    await screen.findByText('1 to 10 of more than 1,000');
    expect(screen.queryByText('Counting the matches…')).toBeNull();
    expect(asked()).toHaveLength(2);
  });

  describe('on a phone', () => {
    beforeEach(() => {
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query === '(max-width: 40rem)',
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }));
    });
    const bar = () => said(document.querySelector('.results-bar'));

    it('says the search once and how many in a few words, and leaves the rest to the guide', async () => {
      open('page_size=10&by=economy&economy=Refinery');
      await waitFor(() => expect(rows()).toHaveLength(10));
      // The line that the search folds into says it. The one under the title is
      // still read out: it describes the list.
      const scope = document.querySelector('#results-scope')!;
      expect(scope.firstElementChild).toHaveClass('sr-only');
      expect(said(screen.getByTestId('searched-for'))).toContain(
        'Up to 250 ly from where people live, Refinery',
      );
      expect(screen.getByRole('link', { name: 'All on map' })).toBeVisible();
      expect(bar()).toContain('10 of 1,000+');
      expect(bar()).not.toMatch(/Showing|listed|All 10/u);

      await fireEvent.click(
        screen.getByRole('button', { name: 'How to read a result' }),
      );
      const guide = await screen.findByRole('dialog', {
        name: 'How to read a result',
      });
      expect(said(guide.querySelector('[data-guide-list]'))).toBe(
        'This list: up to 250 ly from where people live · the best 20,000 for Refinery',
      );
      expect(said(guide.querySelector('[data-guide-gauges]'))).toBe(
        'All 10 here can reach the same, 980%. So look at the flight in, the claim and the room.',
      );
    });

    it('says what there is to choose before anything was searched for', () => {
      open('');
      const scope = document.querySelector('#results-scope')!;
      expect(said(scope)).toContain('Choose an economy');
      expect(scope.firstElementChild).not.toHaveClass('sr-only');
    });

    it('says once that nothing was found', async () => {
      vi.mocked(api.findByEconomy).mockResolvedValue(
        await answerTo(NOTHING_FOUND.request),
      );
      open('page_size=10&by=economy&economy=Refinery');
      expect(await screen.findByText('None found')).toBeVisible();
      expect(document.querySelector('.ranking-summary')).toBeNull();
    });
  });

  it('opens "How to read a result" only from its button', async () => {
    open(`page_size=10&by=economy&economy=Refinery&${NEAR_SOL}`, {
      anchor: SOL_ANCHOR,
    });
    await waitFor(() => expect(rows()).toHaveLength(10));
    // A first visit, and nothing is in the way.
    expect(screen.queryByRole('dialog')).toBeNull();
    const button = screen.getByRole('button', {
      name: 'How to read a result',
    });
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await fireEvent.click(button);
    const guide = await screen.findByRole('dialog', {
      name: 'How to read a result',
    });
    expect(button).toHaveAttribute('aria-expanded', 'true');
    // The page beside it stays usable.
    expect(guide).toHaveAttribute('aria-modal', 'false');
    expect(said(guide.querySelector('.intro'))).toBe(
      'Each result names the body to build at, and what a port there is from day one. "Up to" is what a port there starts with, plus a facility on every ground slot it has. Your first port\'s place is fixed by the game: the flag in the system map.',
    );
    expect(guide.querySelectorAll('li')).toHaveLength(6);
    // The page itself says these at a desk.
    expect(guide.querySelector('[data-guide-list]')).toBeNull();
    expect(guide.querySelector('[data-guide-gauges]')).toBeNull();
    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(button).toHaveFocus();
  });
});
