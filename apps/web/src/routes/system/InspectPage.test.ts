import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { get, writable } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import realPlan from '$lib/features/plan/__fixtures__/plan-propose-real.json';
import * as api from '$lib/api/client';
import type { AuthState } from '$lib/auth/auth';
import { fakeChanges } from '$lib/api/fake-changes';
import { follows } from '$lib/api/pulse';
import { queryClient } from '$lib/api/query';
import { referenceSystemDetail } from '$lib/api/v3-system-fixtures';
import { parseId64 } from '$lib/domain/id64';
import { CLAIM_STATES } from '$lib/features/claims/fixtures';
import {
  HD_16_I,
  hd52057,
  recordedSystemEconomies,
} from '$lib/features/explore/economy-fixtures';
import ExploreWorkspaceTestHost from '$lib/features/explore/ExploreWorkspaceTestHost.svelte';
import {
  inspectHref,
  navigateWithAnchor,
  type ExploreAnchor,
} from '$lib/features/explore/navigation';
import { addSite, emptyPlan, plannerToRecord } from '$lib/features/plan/model';
import { theRoutes } from '$lib/features/route/__fixtures__/the-routes';
import { theTrips } from '$lib/features/trips-ahead/__fixtures__/the-trips';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { colonyProjects, compare } from '$lib/persistence/stores';
import InspectPageTestHost from './InspectPageTestHost.svelte';

const { mockedPage, mockedGoto, mockedReplaceState } = vi.hoisted(() => ({
  mockedPage: {
    url: new URL('http://localhost/system'),
    state: {} as App.PageState,
  },
  mockedGoto: vi.fn(),
  mockedReplaceState: vi.fn(),
}));

vi.mock('$app/state', () => ({ page: mockedPage }));
/** What the browser's address bar shows after the page's last replaceState. */
let addressBar: URL | null = null;
vi.mock('$app/navigation', () => ({
  afterNavigate: (then: () => void) => then(),
  goto: mockedGoto,
  replaceState: mockedReplaceState,
}));
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getSystem: vi.fn(),
  getSystemEconomies: vi.fn(),
  autocompleteSystems: vi.fn(),
  findByEconomy: vi.fn(),
  getCatalogueViewportSystems: vi.fn(),
  getCanClaim: vi.fn(),
  getHaulColonies: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulSites: vi.fn(),
  ...(await import('$lib/features/trips-ahead/__fixtures__/the-trips'))
    .tripsApi,
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
}));
const session = vi.hoisted(() => ({
  set: (() => {}) as (state: Partial<AuthState>) => void,
}));
vi.mock('$lib/auth/auth', () => {
  const auth = writable<Partial<AuthState>>({ loading: false, user: null });
  session.set = auth.set;
  return { auth };
});
vi.mock('$lib/spatial/babylon/adapter', () => ({
  createBabylonSpatialRuntime: () => ({
    getStatus: () => ({ state: 'created' }),
    start: async () => ({ state: 'ready', backend: 'WEBGL2' }),
    dispatch: () => ({ status: 'executed' }),
    subscribe: () => () => {},
    resize: () => {},
    dispose: () => {},
  }),
}));

const inspectedId = parseId64('18446744073709551615');
const originalId = parseId64('9007199254740993');
const anchor: ExploreAnchor = {
  id64: parseId64('128666762'),
  name: 'Achenar',
  x: 67.5,
  y: -12.25,
  z: 42,
};

function arriveFrom(source: string, state: App.PageState = {}): void {
  mockedPage.url = new URL(
    inspectHref(inspectedId, new URL(`http://localhost/find?${source}`)),
    'http://localhost',
  );
  mockedPage.state = state;
}

function renderExplore(): void {
  render(ExploreWorkspaceTestHost, {
    initialPage: { url: mockedPage.url, state: mockedPage.state },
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
}

function renderInspect() {
  return render(InspectPageTestHost, {
    initialPage: { url: mockedPage.url, state: mockedPage.state },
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
}

beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
  Object.defineProperties(mockedPage, {
    url: {
      configurable: true,
      writable: true,
      value: new URL(`http://localhost/system?system=${inspectedId}`),
    },
    state: { configurable: true, writable: true, value: {} },
  });
  mockedGoto.mockImplementation(async (destination, options) => {
    mockedPage.url = new URL(destination, mockedPage.url);
    mockedPage.state = options.state;
  });
  addressBar = null;
  mockedReplaceState.mockImplementation((destination, state) => {
    // As SvelteKit's shallow routing does: the address bar and page.state
    // change, page.url does not.
    addressBar = new URL(destination, mockedPage.url);
    mockedPage.state = state;
  });
  // Keep detail mounted under its real QueryClientProvider without starting a map.
  vi.mocked(api.getSystem).mockImplementation(() => new Promise(() => {}));
  vi.mocked(api.getSystemEconomies).mockResolvedValue(
    recordedSystemEconomies('sol-economies.json'),
  );
  vi.mocked(api.findByEconomy).mockImplementation(() => new Promise(() => {}));
  vi.mocked(api.getCanClaim).mockImplementation(async ([id64]) => [
    { ...CLAIM_STATES[0], system_id64: id64 },
  ]);
  vi.mocked(api.getHaulSites).mockResolvedValue({ sites: [] });
  session.set({ loading: false, user: null });
  colonyProjects.set({ version: 3, state: { projects: {} } });
  vi.mocked(api.autocompleteSystems).mockResolvedValue({ results: [] });
  vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue({
    systems: [],
    truncated: false,
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    },
  );
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

describe('Inspect tab URL state', () => {
  beforeEach(() => {
    vi.mocked(api.getSystem).mockResolvedValue(
      referenceSystemDetail({ id64: inspectedId }),
    );
  });

  it.each([
    ['overview', 'Overview'],
    ['bodies', 'Bodies'],
    ['stations', 'Stations'],
  ])('restores the %s task from a direct link', async (value, name) => {
    mockedPage.url.searchParams.set('tab', value);
    renderInspect();
    expect(await screen.findByRole('tab', { name })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tabpanel', { name })).toBeVisible();
    expect(mockedReplaceState).not.toHaveBeenCalled();
    expect(mockedGoto).not.toHaveBeenCalled();
  });

  it.each([
    ['bodies', true],
    ['overview', false],
    ['stations', false],
  ] as const)(
    'gives the System Map the whole window width on the Bodies task only (%s)',
    async (value, wide) => {
      mockedPage.url.searchParams.set('tab', value);
      const { container } = renderInspect();
      await screen.findByRole('tablist', { name: 'System sections' });
      expect(
        container
          .querySelector('main.inspect-page')
          ?.classList.contains('inspect-wide'),
      ).toBe(wide);
    },
  );

  it('widens the page as soon as Bodies is chosen, and narrows it again for Overview', async () => {
    const { container } = renderInspect();
    const main = () => container.querySelector('main.inspect-page')!;
    await fireEvent.click(await screen.findByRole('tab', { name: 'Bodies' }));
    // page.url is unchanged by the shallow replaceState; the page widens all
    // the same (live, it stayed narrow until a reload).
    expect(mockedPage.url.searchParams.get('tab')).toBeNull();
    expect(addressBar!.searchParams.get('tab')).toBe('bodies');
    await waitFor(() => expect(main()).toHaveClass('inspect-wide'));
    await fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    await waitFor(() => expect(main()).not.toHaveClass('inspect-wide'));
  });

  it.each([null, '', 'unknown', 'BODIES', 'bodies/stations', 'x'.repeat(1024)])(
    'uses Overview for an absent or invalid tab %s',
    async (value) => {
      if (value !== null) mockedPage.url.searchParams.set('tab', value);
      renderInspect();
      expect(
        await screen.findByRole('tab', { name: 'Overview' }),
      ).toHaveAttribute('aria-selected', 'true');
      expect(screen.getAllByRole('tabpanel')).toHaveLength(1);
      expect(screen.getByRole('tabpanel', { name: 'Overview' })).toBeVisible();
      expect(mockedReplaceState).not.toHaveBeenCalled();
    },
  );

  it('is on the tab it was left on after Back, which only the address bar knows', async () => {
    // SvelteKit gives Back the address the page was opened on.
    const before = location.href;
    history.replaceState(
      null,
      '',
      `/system?system=${inspectedId}&tab=stations`,
    );
    try {
      renderInspect();
      expect(
        await screen.findByRole('tab', { name: 'Stations' }),
      ).toHaveAttribute('aria-selected', 'true');
    } finally {
      history.replaceState(null, '', before);
    }
  });

  it('round-trips tab choices on reload while preserving the system, originating URL and navigation state', async () => {
    arriveFrom('archetype=flexible&min-tier=A&page_size=1&campaign=survey', {
      anchor,
    });
    mockedPage.url.searchParams.set('campaign', 'inspect');
    mockedPage.url.hash = '#details';
    const originalFrom = mockedPage.url.searchParams.get('from');
    const mounted = renderInspect();
    const originalState = mockedPage.state;
    await fireEvent.click(await screen.findByRole('tab', { name: 'Bodies' }));
    expect(addressBar!.searchParams.get('tab')).toBe('bodies');
    await fireEvent.click(screen.getByRole('tab', { name: 'Stations' }));
    expect(addressBar!.searchParams.getAll('tab')).toEqual(['stations']);
    // The one a line of "Factions" opens straight on.
    await fireEvent.click(screen.getByRole('tab', { name: 'Factions' }));
    expect(addressBar!.searchParams.getAll('tab')).toEqual(['factions']);
    await fireEvent.click(screen.getByRole('tab', { name: 'Stations' }));
    expect(addressBar!.searchParams.get('system')).toBe(inspectedId);
    expect(addressBar!.searchParams.get('from')).toBe(originalFrom);
    expect(addressBar!.searchParams.get('campaign')).toBe('inspect');
    expect(addressBar!.hash).toBe('#details');
    expect(mockedPage.state).toBe(originalState);
    expect(mockedReplaceState).toHaveBeenCalledTimes(4);
    expect(mockedGoto).not.toHaveBeenCalled();
    expect(api.getSystem).toHaveBeenCalledTimes(1);
    expect(api.getSystemEconomies).toHaveBeenCalledTimes(1);

    // A reload reads the address bar.
    mounted.unmount();
    mockedPage.url = addressBar!;
    renderInspect();
    expect(
      await screen.findByRole('tab', { name: 'Stations' }),
    ).toHaveAttribute('aria-selected', 'true');
    await fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
    expect(addressBar!.searchParams.get('tab') ?? 'overview').toBe('overview');
    expect(screen.getByRole('tabpanel', { name: 'Overview' })).toBeVisible();
    expect(api.getSystem).toHaveBeenCalledTimes(1);
    expect(api.getSystemEconomies).toHaveBeenCalledTimes(1);
  });

  it('responds to a history URL update and evacuates keyboard focus from the hidden task', async () => {
    mockedPage.url.searchParams.set('tab', 'bodies');
    renderInspect();
    const body = await screen.findByRole('button', {
      name: 'Reference System 3 Planet',
    });
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { name: 'Reference System' }),
      ).toHaveFocus(),
    );
    body.focus();
    const destination = new URL(mockedPage.url);
    destination.searchParams.set('tab', 'stations');
    mockedPage.url = destination;
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Stations' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );
    expect(screen.getByRole('tab', { name: 'Stations' })).toHaveFocus();
    expect(body.closest('[role="tabpanel"]')).toHaveAttribute('hidden');
    expect(mockedReplaceState).not.toHaveBeenCalled();
    expect(api.getSystem).toHaveBeenCalledTimes(1);
    expect(api.getSystemEconomies).toHaveBeenCalledTimes(1);
  });
});

describe('the line under the name', () => {
  const stands = () => document.querySelector('[data-system-stands]')!;
  const links = () =>
    [
      ...screen
        .getByRole('navigation', { name: 'System actions' })
        .querySelectorAll('a'),
    ].map((link) => link.textContent?.trim());
  beforeEach(() => {
    vi.mocked(api.getSystem).mockResolvedValue(
      referenceSystemDetail({ id64: inspectedId }),
    );
  });
  const theirs = {
    system_id64: inspectedId,
    system_name: 'Reference System',
    building: 2,
    complete: 4,
    left_t: 100,
  };

  it('is named in the browser’s tab, and passed on: to Compare, to a friend, to the plan', async () => {
    const written = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: written },
    });
    compare.set([]);
    mockedPage.url.searchParams.set('from', 'by=economy&economy=Tourism');
    renderInspect();
    const about = await screen.findByRole('group', { name: /^Pass on /u });
    const name = about.getAttribute('aria-label')!.slice('Pass on '.length);
    await waitFor(() =>
      expect(document.title).toBe(`${name} · System · ED-Finder`),
    );
    await fireEvent.click(
      within(about).getByRole('button', { name: 'Compare' }),
    );
    expect(get(compare).value.map((one) => one.id64)).toEqual([inspectedId]);
    expect(
      within(about).getByRole('link', { name: 'Open Compare' }),
    ).toHaveAttribute('href', '/find?by=economy&open=compare');
    await fireEvent.click(
      within(about).getByRole('button', { name: 'Comparing' }),
    );
    expect(get(compare).value).toEqual([]);
    await waitFor(() =>
      expect(stands()).toHaveTextContent('You can claim it now'),
    );
    await fireEvent.click(
      within(about).getByRole('button', { name: 'Copy for a friend' }),
    );
    expect(about).toHaveTextContent('Copied: paste it into your chat.');
    const lines = written.mock.lastCall![0].split('\n');
    expect(lines[0]).toMatch(new RegExp(`^${name}: .+ up to \\d`, 'u'));
    expect(lines[1]).toMatch(/^You can claim it now: /u);
    expect(lines[2]).toMatch(
      new RegExp(`^https?://.+/system\\?system=${inspectedId}$`, 'u'),
    );
    expect(within(about).getByRole('link', { name: 'Spansh' })).toHaveAttribute(
      'href',
      `https://spansh.co.uk/system/${inspectedId}`,
    );
    // For the economy that was looked for on the way here.
    expect(screen.getByRole('link', { name: 'Plan here' })).toHaveAttribute(
      'href',
      expect.stringMatching(
        new RegExp(
          `^/build/plan\\?system=${inspectedId}&find=\\d+\\.Tourism\\*`,
          'u',
        ),
      ),
    );
  });

  it('takes to Plan what Find said of a pair: one body, with its slots shared', async () => {
    vi.mocked(api.getSystemEconomies).mockResolvedValue({
      ...hd52057('pair'),
      id64: inspectedId,
    });
    arriveFrom('by=economy&economy=Industrial+Refinery');
    render(InspectPageTestHost);
    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Plan here' })).toHaveAttribute(
        'href',
        expect.stringMatching(
          new RegExp(
            `&find=${HD_16_I}\\.Industrial\\*\\w+\\*4\\.Refinery\\*\\w+\\*3$`,
            'u',
          ),
        ),
      ),
    );
  });

  it('tells a visitor whether it can be claimed, and from where', async () => {
    renderInspect();
    await waitFor(() =>
      expect(stands()).toHaveTextContent(
        'You can claim it now: 4.8 ly from Wregoe ZN-X c28-28',
      ),
    );
    expect(api.getHaulColonies).not.toHaveBeenCalled();
    expect(api.getHaulCarriers).not.toHaveBeenCalled();
    expect(api.getHaulSites).not.toHaveBeenCalled();
    expect(document.querySelector('[data-my-place]')).toBeNull();
    expect(links()).not.toContain('Haul');
  });

  it('does not say that a member with a first port to finish can claim it now', async () => {
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'me', commander_name: null, is_owner: false },
    });
    const written = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: written },
    });
    vi.mocked(api.getHaulColonies).mockResolvedValue({
      claims_known: true,
      colonies: [],
      planned: [],
      my_commanders: [],
    });
    const one = {
      journal_fid: 'F1000001',
      commander_name: 'Test Commander One',
    };
    const due = (claims: object[], my_commanders: object[]) =>
      vi.mocked(api.getHaulSites).mockResolvedValue({
        sites: [],
        claims,
        my_commanders,
      } as Awaited<ReturnType<typeof api.getHaulSites>>);
    const claim = {
      system_id64: '164098653',
      system_name: 'Achenar',
      journal_fid: one.journal_fid,
      claimed_at: new Date(Date.now() - 86_400_000).toISOString(),
      due_at: new Date(Date.now() + 27 * 86_400_000).toISOString(),
      first_port: 'waiting',
    };
    due([claim], [one]);
    renderInspect();
    await waitFor(() =>
      expect(stands()).toHaveTextContent(
        'You can claim it after your first port: 4.8 ly from Wregoe ZN-X c28-28',
      ),
    );
    expect(stands()).not.toHaveTextContent('You can claim it now');
    await fireEvent.click(
      screen.getByRole('button', { name: /^You can claim it/u }),
    );
    expect(
      document.querySelector('[data-can-claim-more]')?.textContent?.trim(),
    ).toMatch(
      /^You have a first port to finish in Achenar\. A commander has one claim at a time\./u,
    );
    expect(
      screen.queryByRole('button', { name: /^Go and claim it/u }),
    ).toBeNull();
    // A friend is told of the system, and nothing of who has what to finish.
    await fireEvent.click(
      screen.getByRole('button', { name: 'Copy for a friend' }),
    );
    await waitFor(() => expect(written).toHaveBeenCalled());
    expect(written.mock.lastCall![0]).toContain('You can claim it now: 4.8 ly');
    cleanup();
    queryClient.clear();
    // On another device they have said that it is no longer theirs.
    const second = Math.floor(Date.parse(claim.claimed_at) / 1000);
    theAccount.has.other = {
      claim: { [`gone.${claim.system_id64}.${second}`]: 'gone' },
    };
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'other', commander_name: null, is_owner: false },
    });
    renderInspect();
    await waitFor(() =>
      expect(stands()).toHaveTextContent('You can claim it now: 4.8 ly'),
    );
    cleanup();
    queryClient.clear();
    theAccount.clear();
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'me', commander_name: null, is_owner: false },
    });
    // Their other commander has none: it is theirs to claim.
    due(
      [claim],
      [one, { journal_fid: 'F1000002', commander_name: 'Test Commander Two' }],
    );
    renderInspect();
    await waitFor(() =>
      expect(stands()).toHaveTextContent(
        'Test Commander Two can claim it now: 4.8 ly',
      ),
    );
  });

  it('knows a member’s own colony, their builds, their carrier and their plan', async () => {
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'me', commander_name: null, is_owner: false },
    });
    vi.mocked(api.getHaulColonies).mockResolvedValue({
      claims_known: true,
      colonies: [{ ...theirs, may_be_finished: 1 }],
      planned: [],
      my_commanders: [],
    });
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [
        {
          carrier_id: '1',
          callsign: 'AAA-000',
          system_id64: inspectedId,
          seen_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
        },
      ],
    } as unknown as api.HaulCarriersAnswer);
    const site = {
      market_id: 1,
      read_at: new Date(Date.now() - 86_400_000).toISOString(),
      system_id64: inspectedId,
      system_name: 'Reference System',
      site_name: 'Judson Depot',
      site_type: 'SpaceConstructionDepot',
      progress: 0.62,
      state: 'building' as const,
      left_t: 100,
    };
    vi.mocked(api.getHaulSites).mockResolvedValue({
      sites: [
        site,
        { ...site, market_id: 2, system_id64: '1' },
        // Further along, and not read for a month: it does not count, and is not named.
        {
          ...site,
          market_id: 3,
          site_name: 'Womack Landing',
          progress: 0.9,
          read_at: new Date(Date.now() - 30 * 86_400_000).toISOString(),
        },
      ],
      claims: [
        {
          system_id64: inspectedId,
          claimed_at: new Date(Date.now() - 20 * 86_400_000).toISOString(),
          due_at: new Date(Date.now() + 8 * 86_400_000).toISOString(),
          first_port: 'building',
        },
      ],
      my_commanders: [],
    });
    // Any step makes it a plan; what it is does not matter here.
    const plan = addSite(emptyPlan(inspectedId), realPlan.sites[0] as never);
    const record = plannerToRecord(plan);
    colonyProjects.set({
      version: 3,
      state: { projects: { [record.id]: record } },
    });
    renderInspect();
    await waitFor(() =>
      expect(stands()).toHaveTextContent(
        /^Your colony\s*Your carrier is here, seen 2 hours ago\.$/u,
      ),
    );
    expect(links()).toEqual([
      'Search near here',
      'Show on map',
      'Open your plan',
    ]);
    // One line each for the plan, the builds and the claim's clock, and the
    // first two are the way there.
    const place = screen.getByRole('list', { name: 'Yours here' });
    await waitFor(() =>
      expect(place).toHaveTextContent(/First port due by.*8 days left/u),
    );
    expect(
      within(place)
        .getAllByRole('link')
        .map((link) => [
          link.textContent!.replace(/\s+/gu, ' ').trim(),
          link.getAttribute('href'),
        ]),
    ).toEqual([
      [
        // The real site is no step of the plan, and counts beside it.
        expect.stringMatching(/^Your plan .*2 being built/u),
        `/build/plan?system=${inspectedId}`,
      ],
      [
        'Being built Judson Depot 62%. 100 t still to deliver. 1 more may be finished.',
        `/build/haul?system=${inspectedId}`,
      ],
    ]);
  });

  it('says of builds that may all be finished only that, with the way to Haul', async () => {
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'me', commander_name: null, is_owner: false },
    });
    vi.mocked(api.getHaulColonies).mockResolvedValue({
      claims_known: true,
      colonies: [
        {
          ...theirs,
          building: 0,
          complete: 0,
          left_t: 0,
          may_be_finished: 12,
          unticked: 1,
        },
      ],
      planned: [],
      my_commanders: [],
    });
    renderInspect();
    const place = await screen.findByRole('list', { name: 'Yours here' });
    const link = within(place).getByRole('link');
    expect(link).toHaveTextContent(
      /^Not counted in Haul 12 may be finished and 1 is unticked\.$/u,
    );
    expect(link).toHaveAttribute('href', `/build/haul?system=${inspectedId}`);
    expect(stands()).not.toHaveTextContent('Nothing built yet');
  });

  it('goes along with the game while it is left open: the carrier leaves, and the build gets on', async () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setInterval', 'clearInterval'],
      now: new Date('2026-12-20T21:30:00Z'),
    });
    try {
      session.set({
        loading: false,
        authenticated: true,
        user: { account_id: 'me', commander_name: null, is_owner: false },
      });
      const answer = (left_t: number) => ({
        claims_known: true,
        colonies: [{ ...theirs, left_t }],
        planned: [],
        my_commanders: [],
      });
      const carrier = (system_id64: string, minutesAgo: number) =>
        ({
          ready: true,
          carriers: [
            {
              carrier_id: '1',
              callsign: 'AAA-000',
              system_id64,
              seen_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
            },
          ],
        }) as unknown as api.HaulCarriersAnswer;
      fakeChanges.begin('me');
      follows(queryClient, async () => {});
      vi.mocked(api.getHaulColonies).mockResolvedValue(answer(500));
      vi.mocked(api.getHaulCarriers).mockResolvedValue(carrier(inspectedId, 2));
      renderInspect();
      await waitFor(() =>
        expect(stands()).toHaveTextContent('here, seen 2 minutes ago'),
      );
      await vi.advanceTimersByTimeAsync(60_000);
      expect(stands()).toHaveTextContent('here, seen 3 minutes ago');
      vi.mocked(api.getHaulColonies).mockResolvedValue(answer(100));
      vi.mocked(api.getHaulCarriers).mockResolvedValue(carrier('1', 0));
      fakeChanges.say('haul', 'carriers');
      await vi.advanceTimersByTimeAsync(0);
      expect(stands()).not.toHaveTextContent('Your carrier is here');
      expect(
        screen.getByRole('list', { name: 'Yours here' }),
      ).toHaveTextContent('100 t still to deliver');
    } finally {
      vi.useRealTimers();
    }
  });

  it('says which of two carriers is here', async () => {
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'me', commander_name: null, is_owner: false },
    });
    const carrier = (who: 'One' | 'Two', system_id64: string) => ({
      carrier_id: who,
      callsign: who === 'One' ? 'AAA-000' : 'BBB-000',
      commander_name: `Test Commander ${who}`,
      system_id64,
      seen_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
    });
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [carrier('One', '1'), carrier('Two', inspectedId)],
    } as unknown as api.HaulCarriersAnswer);
    renderInspect();
    await waitFor(() =>
      expect(stands()).toHaveTextContent(
        'Your carrier BBB-000 (Test Commander Two) is here, seen 2 hours ago.',
      ),
    );
  });

  it('shows the clock of a claim with nothing started, and the way to Haul', async () => {
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'me', commander_name: null, is_owner: false },
    });
    vi.mocked(api.getHaulColonies).mockResolvedValue({
      claims_known: true,
      colonies: [{ ...theirs, building: 0, complete: 0, left_t: 0 }],
      planned: [],
      my_commanders: [],
    });
    vi.mocked(api.getHaulCarriers).mockRejectedValue(new Error('away'));
    vi.mocked(api.getHaulSites).mockResolvedValue({
      sites: [],
      claims: [
        {
          system_id64: inspectedId,
          claimed_at: new Date().toISOString(),
          due_at: new Date(Date.now() + 28 * 86_400_000).toISOString(),
          first_port: 'waiting',
        },
      ],
      my_commanders: [],
    });
    renderInspect();
    const place = await screen.findByRole('list', { name: 'Yours here' });
    expect(place).toHaveTextContent(/28 days left/u);
    expect(place).not.toHaveTextContent('Your plan');
    expect(
      within(place).getByRole('link', { name: 'Open Haul' }),
    ).toHaveAttribute('href', `/build/haul?system=${inspectedId}`);
  });

  it('puts the system in a member’s planned trip or next in EDMC, and offers it to nobody else', async () => {
    theTrips.clear();
    theRoutes.clear();
    const mounted = renderInspect();
    await screen.findByRole('tab', { name: 'Overview' });
    expect(screen.queryByRole('button', { name: 'Add to trip' })).toBeNull();
    expect(screen.queryByRole('button', { name: /in EDMC/u })).toBeNull();
    mounted.unmount();
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'me', commander_name: null, is_owner: false },
    });
    vi.mocked(api.getHaulColonies).mockRejectedValue(new Error('away'));
    vi.mocked(api.getHaulCarriers).mockRejectedValue(new Error('away'));
    renderInspect();
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Add to trip' }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole('navigation', { name: 'System actions' }),
      ).toHaveTextContent(/Added to Trip of \d+ \p{L}+\. Open the trip/u),
    );
    expect(theTrips.kept[0].stops).toEqual([
      {
        system_id64: inspectedId,
        system: referenceSystemDetail({ id64: inspectedId }).name,
      },
    ]);
    const { name } = referenceSystemDetail({ id64: inspectedId });
    await fireEvent.click(
      screen.getByRole('button', { name: `Next stop in EDMC: ${name}` }),
    );
    await waitFor(() =>
      expect(theRoutes.routes[0]?.stops).toEqual([
        { system_id64: inspectedId, system: name, put_in: true },
      ]),
    );
  });

  it('knows a system that EDMC has as the next one of a trip, with what is to be done there', async () => {
    theTrips.clear();
    theRoutes.clear();
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'me', commander_name: null, is_owner: false },
    });
    vi.mocked(api.getHaulColonies).mockRejectedValue(new Error('away'));
    vi.mocked(api.getHaulCarriers).mockRejectedValue(new Error('away'));
    const { name } = referenceSystemDetail({ id64: inspectedId });
    const stop = { system_id64: inspectedId, system: name, words: 'Planet 3' };
    theRoutes.has({ kind: 'trip', stops: [stop] });
    renderInspect();
    expect(await screen.findByText('Next in EDMC')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: /^Next stop in EDMC/u }),
    ).toBeNull();
  });

  it('does not call it theirs while no claim of theirs is known', async () => {
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'me', commander_name: null, is_owner: false },
    });
    vi.mocked(api.getHaulColonies).mockResolvedValue({
      claims_known: false,
      colonies: [theirs],
      planned: [],
      my_commanders: [],
    });
    vi.mocked(api.getHaulCarriers).mockRejectedValue(new Error('away'));
    renderInspect();
    await waitFor(() =>
      expect(stands()).toHaveTextContent(
        'Building sites you docked at: 2 being built, 4 finished.',
      ),
    );
    await waitFor(() =>
      expect(stands()).toHaveTextContent('You can claim it now'),
    );
    expect(stands()).not.toHaveTextContent('Your colony');
  });
});

describe('Inspect Explore navigation', () => {
  it('places the action row above what the system page says', async () => {
    render(InspectPageTestHost);
    const actions = screen.getByRole('navigation', { name: 'System actions' });
    const card = await waitFor(() => {
      const found = document.querySelector('[data-system-id64]');
      expect(found).not.toBeNull();
      return found as Element;
    });
    expect(
      [...actions.querySelectorAll('a')].map((link) =>
        link.textContent?.trim(),
      ),
    ).toEqual(['Search near here', 'Show on map', 'Plan here']);
    expect(screen.getByRole('link', { name: 'Show on map' })).toHaveAttribute(
      'href',
      `/map?system=${inspectedId}`,
    );
    // There from the start, in the header, before anything is known of it.
    expect(card.querySelector('header')).toContainElement(actions);
  });

  it('Search near here keeps the search, centred on and selecting this system', async () => {
    arriveFrom(
      `archetype=flexible&min-tier=A&page_size=1&offset=2&near=${originalId}&selected=${originalId}&selected=42&system=43&system=44&campaign=survey`,
      { anchor },
    );
    render(InspectPageTestHost);
    await fireEvent.click(
      screen.getByRole('link', { name: 'Search near here' }),
    );
    expect(mockedPage.url.pathname).toBe('/find');
    expect(mockedPage.url.searchParams.getAll('near')).toEqual([inspectedId]);
    expect(mockedPage.url.searchParams.getAll('selected')).toEqual([
      inspectedId,
    ]);
    // A new search: from its first page, with no detail overlay open.
    expect(mockedPage.url.searchParams.has('offset')).toBe(false);
    expect(mockedPage.url.searchParams.has('system')).toBe(false);
    expect(Object.fromEntries(mockedPage.url.searchParams)).toMatchObject({
      archetype: 'flexible',
      'min-tier': 'A',
      page_size: '1',
      campaign: 'survey',
    });
    expect(mockedGoto).toHaveBeenCalledWith(expect.any(String), {
      state: expect.anything(),
      replaceState: false,
      keepFocus: true,
      noScroll: true,
    });
  });

  it('hands Explore the position Inspect already has, so the system is not looked up again', async () => {
    const detail = referenceSystemDetail({ id64: inspectedId });
    vi.mocked(api.getSystem).mockResolvedValue(detail);
    arriveFrom('archetype=flexible', { anchor });
    render(InspectPageTestHost);
    await screen.findByRole('heading', { name: detail.name, level: 1 });
    await fireEvent.click(
      screen.getByRole('link', { name: 'Search near here' }),
    );
    expect(mockedPage.state.anchor).toEqual({
      id64: inspectedId,
      name: detail.name,
      x: detail.x,
      y: detail.y,
      z: detail.z,
    });
  });

  it('opened with no search to go back to, offers none, and a search near the system', () => {
    render(InspectPageTestHost);
    // The way to Find is the menu's.
    expect(screen.queryByRole('link', { name: /^Back to/u })).toBeNull();
    expect(screen.getByRole('link', { name: 'Find' })).toHaveAttribute(
      'href',
      '/find?by=economy',
    );
    expect(
      screen.getByRole('link', { name: 'Search near here' }),
    ).toHaveAttribute(
      'href',
      `/find?by=economy&near=${inspectedId}&selected=${inspectedId}&claimable=now`,
    );
  });

  it('Search near here, opened from Find by economy, keeps its economy', () => {
    arriveFrom(
      `by=economy&economy=HighTech+Tourism&near=${originalId}&selected=${originalId}&offset=50`,
      { anchor },
    );
    render(InspectPageTestHost);
    expect(
      screen.getByRole('link', { name: 'Search near here' }),
    ).toHaveAttribute(
      'href',
      `/find?by=economy&economy=HighTech+Tourism&near=${inspectedId}&selected=${inspectedId}`,
    );
  });

  it('Back to results restores the search, page and anchor without selecting the inspected system', async () => {
    const source = 'page_size=1&offset=2&by=economy&economy=Refinery';
    mockedPage.url = new URL(`http://localhost/find?${source}`);
    mockedPage.state = { anchor };
    const originalState = mockedPage.state;
    await navigateWithAnchor(inspectHref(inspectedId, mockedPage.url));
    expect(mockedPage.state).toBe(originalState);
    const mounted = render(InspectPageTestHost);
    await fireEvent.click(
      screen.getByRole('link', { name: 'Back to results' }),
    );
    expect(mockedPage.url.searchParams.toString()).toBe(source);
    expect(mockedPage.url.searchParams.has('selected')).toBe(false);
    expect(mockedPage.url.searchParams.has('system')).toBe(false);
    expect(mockedPage.state).toBe(originalState);
    mounted.unmount();
    renderExplore();
    // With the anchor back, the economy is searched near it, on the same page.
    await waitFor(() =>
      expect(api.findByEconomy).toHaveBeenCalledWith(
        {
          scope: 'near',
          economies: ['Refinery'],
          order: 'strongest',
          reference_coords: { x: 67.5, y: -12.25, z: 42 },
          radius_ly: 250,
          reach_ly: 250,
          size: 1,
          from: 2,
        },
        expect.any(AbortSignal),
        { id64: anchor.id64, name: anchor.name },
        1,
      ),
    );
    expect(screen.getByRole('combobox', { name: 'Economy' })).toHaveValue(
      'Refinery',
    );
    expect(screen.getByRole('combobox', { name: 'System name' })).toHaveValue(
      'Achenar',
    );
    expect(mockedPage.url.searchParams.has('selected')).toBe(false);
  });

  it('Back replays a prior passive selection without replacing it with the inspected system', async () => {
    const source = `page_size=1&offset=2&selected=${originalId}`;
    arriveFrom(source, { anchor });
    render(InspectPageTestHost);
    await fireEvent.click(
      screen.getByRole('link', { name: 'Back to results' }),
    );
    expect(mockedPage.url.searchParams.toString()).toBe(source);
    expect(mockedPage.url.searchParams.getAll('selected')).toEqual([
      originalId,
    ]);
    expect(mockedPage.url.searchParams.has('system')).toBe(false);
  });
});
