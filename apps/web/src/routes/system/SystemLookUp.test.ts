import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import autocompleteSo from '../../../cypress/fixtures/journeys/autocomplete-so.json';
import autocompleteSol from '../../../cypress/fixtures/journeys/autocomplete-sol.json';
import recordedHd from '../../../cypress/fixtures/journeys/hd-52057-system.json';
import lpBodies from '../../../cypress/fixtures/journeys/lp-634-1/bodies.json';
import lpRings from '../../../cypress/fixtures/journeys/lp-634-1/rings.json';
import lpStations from '../../../cypress/fixtures/journeys/lp-634-1/stations.json';
import lpSystem from '../../../cypress/fixtures/journeys/lp-634-1/system.json';
import recordedSol from '../../../cypress/fixtures/journeys/sol-system.json';
import type { BodyV1, RingV1, StationV1, SystemV1 } from '$lib/api';
import * as api from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { systemDetailFromV3 } from '$lib/api/system-detail';
import type { AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import { recentSystems, rememberSystem } from '$lib/persistence/recent-systems';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import { colonyProjects, selectedSystem } from '$lib/persistence/stores';
import InspectPageTestHost from './InspectPageTestHost.svelte';

const { mockedPage, mockedGoto } = vi.hoisted(() => ({
  mockedPage: {
    url: new URL('http://localhost/system'),
    state: {} as App.PageState,
  },
  mockedGoto: vi.fn(),
}));
// Made first: some modules ask who is signed in as soon as they are read.
const session = await vi.hoisted(async () => {
  const { writable } = await import('svelte/store');
  return writable<AuthState>({
    loading: false,
    authenticated: false,
    user: null,
    ownerClaimAvailable: false,
    error: null,
  });
});
vi.mock('$app/state', () => ({ page: mockedPage }));
vi.mock('$app/navigation', () => ({
  afterNavigate: vi.fn(),
  goto: mockedGoto,
  replaceState: vi.fn(),
}));
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getSystem: vi.fn(),
  getSystemSummary: vi.fn(),
  getSystemEconomies: vi.fn(() => new Promise(() => {})),
  autocompleteSystems: vi.fn(),
  getSystemNotes: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulColonies: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
}));
vi.mock('$lib/auth/auth', () => ({
  auth: {
    subscribe: (run: (value: AuthState) => void) => session.subscribe(run),
  },
}));

const SOL = { id64: parseId64(recordedSol.id64), name: recordedSol.name };
const HD = { id64: parseId64(recordedHd.id64), name: recordedHd.name };
const LP = { id64: parseId64(lpSystem.id64), name: lpSystem.name };
const lpDetail = systemDetailFromV3(
  lpSystem as SystemV1,
  lpBodies as BodyV1[],
  lpRings as RingV1[],
  lpStations as StationV1[],
);

function open(search = '') {
  mockedPage.url = new URL(`http://localhost/inspect${search}`);
  return render(InspectPageTestHost, {
    initialPage: { url: mockedPage.url, state: {} },
  });
}
function wide(matches: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  );
}
const searchBox = () => screen.getByRole('combobox', { name: 'System name' });
const listed = (title: string) =>
  within(screen.getByRole('region', { name: title }))
    .getAllByRole('link')
    .map((link) => [
      link.querySelector('span')!.textContent,
      link.getAttribute('href'),
    ]);
const link = (system: { id64: string; name: string }) => [
  system.name,
  `/system?system=${system.id64}`,
];
async function noViolations(container: HTMLElement): Promise<void> {
  const results = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(results.violations).toEqual([]);
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  queryClient.clear();
  for (const store of [colonyProjects, selectedSystem, recentSystems])
    store.hydrate();
  vi.mocked(api.getSystem).mockResolvedValue(lpDetail);
  vi.mocked(api.getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [],
  });
  vi.mocked(api.getHaulColonies).mockResolvedValue({
    claims_known: true,
    colonies: [],
    planned: [],
    my_commanders: [],
  });
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({ system: null });
  vi.mocked(api.getSystemSummary).mockResolvedValue({
    name: recordedSol.name,
    loadedBodyCount: recordedSol.loaded_body_count,
    sourceBodyCount: recordedSol.source_body_count,
  });
  vi.mocked(api.autocompleteSystems).mockResolvedValue({
    results: autocompleteSol.results.map((hit) => ({
      ...hit,
      id64: parseId64(String(hit.id64)),
    })),
  } as never);
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

describe('Inspect with no system chosen', () => {
  it.each(['', '?system='])(
    'offers the search box, with no error and no mention of ID64 (%s)',
    async (address) => {
      const { container } = open(address);
      expect(
        screen.getByRole('heading', { level: 1, name: 'Look up a system' }),
      ).toBeVisible();
      expect(searchBox()).toBeVisible();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(container.textContent).not.toMatch(/id64|asked for/i);
      // Nothing kept yet: no empty lists.
      expect(screen.queryAllByRole('heading', { level: 2 })).toEqual([]);
      expect(
        screen.getByRole('link', { name: 'Find systems by what you need' }),
      ).toHaveAttribute('href', '/find?by=economy');
      expect(api.getSystem).not.toHaveBeenCalled();
      await noViolations(container);
    },
    20_000,
  );

  it('has the way to the factions of the member’s own systems', () => {
    open();
    const pages = within(
      screen.getByRole('navigation', { name: 'Look up or Factions' }),
    );
    expect(pages.getByRole('link', { name: 'Look up' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(pages.getByRole('link', { name: 'Factions' })).toHaveAttribute(
      'href',
      '/system/factions',
    );
  });

  it('opens the system chosen in the search box', async () => {
    open();
    await fireEvent.input(searchBox(), { target: { value: 'Sol' } });
    await fireEvent.click(await screen.findByRole('option', { name: 'Sol' }));
    await waitFor(() =>
      expect(mockedGoto).toHaveBeenCalledWith(`/system?system=${SOL.id64}`),
    );
  });

  it.each([
    [true, 'has the search box ready to type in on a wide screen'],
    [false, 'leaves the keyboard down on a phone'],
  ])('%s: %s', async (matches) => {
    wide(matches);
    open();
    if (matches) expect(searchBox()).toHaveFocus();
    else expect(searchBox()).not.toHaveFocus();
  });

  it('lists what this browser keeps, each system once in its list', async () => {
    rememberSystem(SOL);
    rememberSystem(HD);
    const project = (
      id: string,
      system: typeof SOL,
      schema: string,
      archived_at: string | null = null,
    ) => ({
      id,
      system_id64: system.id64,
      system_name: system.name,
      build_plan_placements: [{ schema }],
      selected_body_assignments: {},
      declared_roles: [],
      status: 'draft' as const,
      archived_at,
    });
    colonyProjects.set({
      version: 3,
      state: {
        projects: {
          a: project('a', LP, 'cpe_site_v1'),
          b: project('b', LP, 'cpe_site_v1'),
          c: project('c', SOL, 'cpe_site_v1', '2026-12-01T00:00:00Z'),
          d: project('d', HD, 'some_older_planner'),
        },
      },
    });
    const { container } = open();
    await waitFor(() =>
      expect(listed('Looked at recently')).toEqual([link(HD), link(SOL)]),
    );
    expect(listed('Your colonies and plans')).toEqual([link(LP)]);
    expect(screen.queryByText('Bookmarks and notes')).toBeNull();
    await noViolations(container);
  }, 20_000);

  it('lists the member’s bookmarks and notes, and nobody’s once they have signed out', async () => {
    vi.mocked(api.getSystemNotes).mockResolvedValue([
      {
        system_id64: SOL.id64,
        system_name: SOL.name,
        bookmarked: true,
        note: '',
        changed_at: '2026-12-03T10:00:00Z',
      },
      {
        system_id64: HD.id64,
        system_name: HD.name,
        bookmarked: false,
        note: 'Look again',
        changed_at: '2026-12-02T10:00:00Z',
      },
    ]);
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'me', commander_name: null, is_owner: false },
      ownerClaimAvailable: false,
      error: null,
    });
    open();
    await waitFor(() =>
      expect(listed('Bookmarks and notes')).toEqual([link(SOL), link(HD)]),
    );
    session.set({
      loading: false,
      authenticated: false,
      user: null,
      ownerClaimAvailable: false,
      error: null,
    });
    await waitFor(() =>
      expect(screen.queryByText('Bookmarks and notes')).toBeNull(),
    );
  });

  it('opens on where they are, then their carriers and colonies, each one press away', async () => {
    vi.mocked(api.getSystemNotes).mockResolvedValue([]);
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
      system: SOL,
      seen_at: new Date(Date.now() - 9 * 60_000).toISOString(),
      source: 'plugin',
    });
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [
        {
          carrier_id: '1',
          callsign: 'AAA-000',
          system_id64: HD.id64,
          system_name: HD.name,
        },
      ],
    });
    vi.mocked(api.getHaulColonies).mockResolvedValue({
      claims_known: true,
      colonies: [
        {
          system_id64: LP.id64,
          system_name: LP.name,
          place: null,
          claimed_at: null,
          building: 2,
          complete: 0,
          left_t: 0,
          journal_fids: [],
        },
      ],
      planned: [],
      my_commanders: [],
    });
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'me', commander_name: null, is_owner: false },
      ownerClaimAvailable: false,
      error: null,
    });
    const { container } = open();
    await waitFor(() => expect(listed('Where you are')).toEqual([link(SOL)]));
    expect(
      screen.getByRole('region', { name: 'Where you are' }),
    ).toHaveTextContent('seen 9 minutes ago');
    expect(listed('Your carriers')).toEqual([link(HD)]);
    expect(listed('Your colonies and plans')).toEqual([link(LP)]);
    expect(
      screen
        .getAllByRole('heading', { level: 2 })
        .map((one) => one.textContent),
    ).toEqual(['Where you are', 'Your carriers', 'Your colonies and plans']);
    await noViolations(container);
    session.set({
      loading: false,
      authenticated: false,
      user: null,
      ownerClaimAvailable: false,
      error: null,
    });
    await waitFor(() => expect(screen.queryByText('Where you are')).toBeNull());
  }, 20_000);

  it('puts the selected system first, by name, and leaves it out with no name', async () => {
    rememberSystem(HD);
    selectedSystem.set(SOL.id64);
    const first = open();
    await waitFor(() =>
      expect(listed('Looked at recently')).toEqual([link(SOL), link(HD)]),
    );
    first.unmount();
    queryClient.clear();
    vi.mocked(api.getSystemSummary).mockRejectedValue(
      new api.ApiError(404, `/api/v1/systems/${SOL.id64}`, {}),
    );
    open();
    await waitFor(() => expect(api.getSystemSummary).toHaveBeenCalledTimes(2));
    expect(listed('Looked at recently')).toEqual([link(HD)]);
  });
});

describe('Inspect with an address that is no system of ours', () => {
  it.each(['not-a-number', '-5', '99999999999999999999999'])(
    'says so plainly for %s, and offers the search box first',
    async (asked) => {
      const { container } = open(`?system=${asked}`);
      expect(
        screen.getByRole('heading', {
          level: 1,
          name: 'We couldn’t find that system.',
        }),
      ).toBeVisible();
      const detail = screen.getByText(asked);
      expect(
        searchBox().compareDocumentPosition(detail) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(container.textContent).not.toMatch(/id64|canonical|unsigned/i);
      expect(api.getSystem).not.toHaveBeenCalled();
      await noViolations(container);
    },
    20_000,
  );

  it.each([404, 422])(
    'says the same when the site has no such system (%s)',
    async (status) => {
      vi.mocked(api.getSystem).mockRejectedValue(
        new api.ApiError(status, '/api/v1/systems/42', {}),
      );
      selectedSystem.set(parseId64('42'));
      const { container } = open('?system=42&tab=bodies&from=by%3Deconomy');
      expect(
        await screen.findByRole('heading', {
          name: 'We couldn’t find that system.',
        }),
      ).toBeVisible();
      // Only the map of a system's bodies takes the whole window.
      expect(container.querySelector('main')).not.toHaveClass('inspect-wide');
      expect(searchBox()).toBeVisible();
      expect(screen.getByText('42')).toBeVisible();
      // The search it was opened from is still there to go back to.
      expect(
        screen.getByRole('link', { name: 'Back to results' }),
      ).toHaveAttribute('href', '/find?by=economy');
      expect(screen.queryByRole('link', { name: 'Plan here' })).toBeNull();
      expect(api.getSystem).toHaveBeenCalledTimes(1);
      expect(recentSystems.read().value).toEqual([]);
    },
  );

  it('keeps other trouble apart: the system may well exist', async () => {
    vi.mocked(api.getSystem).mockRejectedValue(
      new api.ApiError(503, `/api/v1/systems/${LP.id64}`, {}),
    );
    open(`?system=${LP.id64}`);
    expect(
      await screen.findByRole(
        'heading',
        { name: 'This system could not be read' },
        { timeout: 10_000 },
      ),
    ).toBeVisible();
    expect(screen.queryByText('We couldn’t find that system.')).toBeNull();
  }, 15_000);
});

describe('Looked at recently', () => {
  it('remembers a system once Inspect has shown it', async () => {
    open(`?system=${LP.id64}`);
    await screen.findByRole('heading', { level: 1, name: LP.name });
    await waitFor(() => expect(recentSystems.read().value).toEqual([LP]));
  });

  it('keeps the last eight, newest first, each once', () => {
    const found = new Map(
      [...autocompleteSo.results, ...autocompleteSol.results].map((hit) => [
        hit.id64,
        { id64: parseId64(String(hit.id64)), name: hit.name },
      ]),
    );
    const systems = [...found.values()];
    expect(systems.length).toBeGreaterThan(8);
    for (const system of systems) rememberSystem(system);
    const newest = systems.slice().reverse().slice(0, 8);
    expect(recentSystems.read().value).toEqual(newest);
    rememberSystem(newest[3]);
    expect(recentSystems.read().value).toEqual([
      newest[3],
      ...newest.filter((_, at) => at !== 3),
    ]);
  });

  it('starts empty when what is stored is damaged', () => {
    localStorage.setItem(PERSISTENCE_KEYS.recentSystems, '[{"name":"Sol"}]');
    recentSystems.hydrate();
    open();
    expect(screen.queryByText('Looked at recently')).toBeNull();
  });
});
