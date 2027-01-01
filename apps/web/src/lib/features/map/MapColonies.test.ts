// The Map page's Colonies view: what it asks the site and in which order, what it opens
// on, and what it says with little to show. What has which sign is colonies-view.test.ts's.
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
import * as api from '$lib/api/client';
import { ApiError } from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { CLAIM_STATES } from '$lib/features/claims/fixtures';
import {
  forgetKeptResults,
  keepResults,
} from '$lib/features/explore/kept-results';
import { planRecord, untouched } from '$lib/features/haul/__fixtures__/plans';
import recordedOpens from '$lib/features/opens/__fixtures__/claim-opens.json';
import {
  fakeMaps,
  resetFakeMaps,
  type FakeMap,
} from '$lib/galaxy-map/fake-almanac';
import { forgetMapLeftAt } from '$lib/galaxy-map/left-at';
import {
  colonyProjects,
  commanderShown,
  mapPanel,
} from '$lib/persistence/stores';
import FindAndMapTestHost from './FindAndMapTestHost.svelte';

const { mockedPage, mockedGoto } = vi.hoisted(() => ({
  mockedPage: {
    url: new URL('http://localhost/map'),
    state: {} as App.PageState,
  },
  mockedGoto: vi.fn(),
}));
vi.mock('$app/state', () => ({ page: mockedPage }));
vi.mock('$app/navigation', () => ({ goto: mockedGoto }));
vi.mock(
  '@elite-dangerous-almanac/galaxy-map',
  () => import('$lib/galaxy-map/fake-almanac'),
);
vi.mock('@elite-dangerous-almanac/galaxy-map/nebulae', () => ({ nebulae: {} }));
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getSystemPlace: vi.fn(),
  getCatalogueViewportSystems: vi.fn(),
  getCommanderTravelHeatmap: vi.fn(),
  getCommanderJournalSummary: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulColonies: vi.fn(),
  getHaulSites: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getExobiologySamplesOnMap: vi.fn(),
  getExobiologyFlownPast: vi.fn(),
  getSystemsHistory: vi.fn(),
  getExobiologySystem: vi.fn(),
  getSystemFirsts: vi.fn(),
  getJournalOnMap: vi.fn(),
  getSystemNotes: vi.fn(),
  getAuthSession: vi.fn(),
  getCanClaim: vi.fn(),
  getClaimOpens: vi.fn(),
  getMyRoute: vi.fn(),
  sendMyRoute: vi.fn(),
}));

const COLONIES = '/map?view=colonies';
const ONE = { journal_fid: 'F1000011', commander_name: 'Test Commander One' };
const TWO = { journal_fid: 'F1000013', commander_name: 'Test Commander Two' };
/** In reach of Wregoe ZN-X c28-28, which sells its claim; refused; far from any. */
const [NEAR, REFUSED, FAR] = CLAIM_STATES;
const NAMES = {
  [NEAR.system_id64]: 'Wregoe ZN-X c28-29',
  [REFUSED.system_id64]: 'Synuefe XR-H d11-102',
  [FAR.system_id64]: 'LP 634-1',
};
const NEAR_AT = { x: 230.09, y: 28.56, z: 183.47 };
const FAR_AT = { x: -23.34, y: -9.78, z: 28.19 };
const WREGOE = NEAR.seller!;
const later = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString();

/** The colonies of a made-up member. They are laid in systems that the recorded answers
 * name, and are nobody's: one whose port sells claims, and one whose first is being built. */
const theirs = (commanders = [ONE, TWO]): api.HaulColoniesAnswer => ({
  claims_known: true,
  my_commanders: commanders,
  planned: [
    {
      system_id64: NEAR.system_id64,
      system_name: NAMES[NEAR.system_id64],
      place: NEAR_AT,
    },
  ],
  colonies: [
    {
      system_id64: WREGOE.system_id64,
      system_name: WREGOE.system_name,
      place: WREGOE.place,
      claimed_at: later(-90),
      building: 0,
      complete: 3,
      left_t: 0,
      sells_claims: true,
      journal_fids: [ONE.journal_fid],
    },
    {
      system_id64: '77',
      system_name: 'Test System',
      place: { ...WREGOE.place!, x: WREGOE.place!.x + 12 },
      claimed_at: later(-11),
      building: 1,
      complete: 0,
      left_t: 8_297,
      sells_claims: false,
      journal_fids: [ONE.journal_fid],
    },
  ],
});
const sites = (commanders = [ONE, TWO]): api.HaulSitesAnswer => ({
  my_commanders: commanders,
  claims: [
    {
      system_id64: '77',
      system_name: 'Test System',
      journal_fid: ONE.journal_fid,
      claimed_at: later(-11),
      first_port: 'building',
      due_at: later(17),
    },
  ],
  sites: [
    {
      market_id: 4_300_000_201,
      read_at: later(-0.1),
      system_id64: '77',
      system_name: 'Test System',
      site_name: 'Test Landing',
      progress: 0.62,
      state: 'building',
      left_t: 8_297,
    },
  ],
});

let phone = false;
function open(path: string) {
  mockedGoto.mockImplementation(async (destination: string | URL) => {
    mockedPage.url = new URL(destination, mockedPage.url);
  });
  return render(FindAndMapTestHost, {
    path,
    installPage(model) {
      Object.defineProperties(mockedPage, {
        url: {
          configurable: true,
          get: () => model.url,
          set: (url: URL) => (model.url = url),
        },
      });
    },
  });
}
async function theMap(nth = 0): Promise<FakeMap> {
  await waitFor(() =>
    expect(document.querySelector('[data-galaxy-map="ready"]')).not.toBeNull(),
  );
  return fakeMaps[nth];
}
const key = (name: string) => screen.getByRole('button', { name });
const many = (id: string) =>
  document.querySelector(`[data-map-many="${id}"]`)?.textContent;
const tools = () => document.getElementById('map-tools')!;
const next = () =>
  [...(tools().querySelector('ol.next')?.querySelectorAll('li') ?? [])].map(
    (row) => row.textContent,
  );
const today = () => screen.getByTestId('map-claim-today').textContent!.trim();
const read = () => waitFor(() => expect(today()).toMatch(/\d/u));
/** As Find leaves them, for the map. */
const found = (search = '') =>
  keepResults(
    {
      pathname: '/find',
      search,
      anchor: null,
      finderRequested: true,
      title: 'Refinery near Sol',
      systems: [
        {
          id64: FAR.system_id64,
          name: NAMES[FAR.system_id64],
          ...FAR_AT,
          star: 'M',
        },
      ],
    },
    { key: [], data: null, at: 0 },
  );
function planned(): void {
  const plan = planRecord(
    untouched(),
    NEAR.system_id64,
    NAMES[NEAR.system_id64],
  );
  colonyProjects.set({
    state: { projects: { [plan.id]: plan } },
    version: 3,
  });
}
function signedIn(is: boolean): void {
  vi.mocked(api.getAuthSession).mockResolvedValue(
    is
      ? {
          authenticated: true,
          user: {
            account_id: 'account-a',
            commander_name: 'CMDR Test',
            is_owner: false,
          },
        }
      : { authenticated: false, user: null },
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  queryClient.clear();
  localStorage.clear();
  sessionStorage.clear();
  mapPanel.hydrate();
  colonyProjects.hydrate();
  commanderShown.hydrate();
  resetFakeMaps();
  forgetMapLeftAt();
  forgetKeptResults();
  phone = false;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    },
  );
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: phone && query === '(max-width: 56.25rem)',
  }));
  // As it is when a page opens: nobody knows yet who is there.
  signedIn(false);
  await auth.bootstrap();
  vi.mocked(api.getAuthSession).mockReturnValue(new Promise(() => {}));
  void auth.bootstrap();
  signedIn(true);
  vi.mocked(api.getHaulColonies).mockResolvedValue(theirs());
  vi.mocked(api.getHaulSites).mockResolvedValue(sites());
  vi.mocked(api.getCanClaim).mockImplementation(async (ids) =>
    ids.flatMap(
      (id) => CLAIM_STATES.find((one) => one.system_id64 === id) ?? [],
    ),
  );
  vi.mocked(api.getClaimOpens).mockResolvedValue(
    recordedOpens['168288845'] as api.ClaimOpens,
  );
  vi.mocked(api.getSystemNotes).mockResolvedValue([
    {
      system_id64: REFUSED.system_id64,
      system_name: NAMES[REFUSED.system_id64],
      place: { x: 357.34, y: -49.34, z: -74.75 },
      bookmarked: true,
      note: '',
      changed_at: later(-3),
    },
  ]);
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
    system: { id64: '10477373803', name: 'Sol' },
    place: { x: 0, y: 0, z: 0 },
    seen_at: later(0),
    source: 'plugin',
    longest_jump: null,
  });
  vi.mocked(api.getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [],
  });
  vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue({
    systems: [],
    truncated: false,
  });
  vi.mocked(api.getMyRoute).mockResolvedValue({
    commanders: [ONE, TWO],
    routes: [],
  } as never);
  vi.mocked(api.getExobiologySystem).mockRejectedValue(
    new ApiError(404, '', null),
  );
  vi.mocked(api.getSystemFirsts).mockImplementation(async (id64) => ({
    system_id64: id64,
    visits: 0,
    first_visited_at: null,
    last_visited_at: null,
    every_body_scanned: false,
    bodies: [],
  }));
});
afterEach(async () => {
  cleanup();
  signedIn(false);
  await auth.bootstrap();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the Colonies view', () => {
  it('has their systems, what they planned and saved, and Find’s last results, and what to claim next', async () => {
    planned();
    found();
    open(COLONIES);
    const map = await theMap();
    await read();
    expect(today()).toBe('1');
    expect(screen.getByText('Test Commander Two can claim now')).toBeVisible();
    expect(screen.getByTestId('map-first-port-due')).toHaveTextContent(
      '17 days',
    );
    expect(['colony', 'building', 'reach', 'flag', 'result'].map(many)).toEqual(
      ['1', '1', '15 ly', '2', '1'],
    );
    expect(next()).toEqual([
      expect.stringMatching(
        /Wregoe ZN-X c28-29.*from Soundproof Hidden Basement Dungeon.*4\.8 ly/u,
      ),
    ]);
    expect(key('Colonies')).toHaveAttribute('aria-pressed', 'true');
    expect([...map.systems.values()].map(({ name }) => name)).toEqual(
      expect.arrayContaining(['Test System', 'LP 634-1']),
    );
    expect(map.flights).toHaveLength(1);
    expect((await axe.run(tools())).violations).toEqual([]);
  });

  it('asks one thing after the other, all the systems in one question, and nothing of the other views', async () => {
    planned();
    found();
    const order: string[] = [];
    let busy = 0;
    const slowly =
      <T>(name: string, answer: T) =>
      async () => {
        order.push(name);
        busy += 1;
        expect(busy).toBe(1);
        await new Promise((done) => setTimeout(done, 20));
        busy -= 1;
        return answer;
      };
    vi.mocked(api.getHaulColonies).mockImplementation(
      slowly('colonies', theirs()),
    );
    vi.mocked(api.getHaulSites).mockImplementation(slowly('sites', sites()));
    vi.mocked(api.getCanClaim).mockImplementation(
      slowly('claims', [NEAR, REFUSED, FAR]),
    );
    open(COLONIES);
    await theMap();
    await read();
    expect(order).toEqual(['colonies', 'sites', 'claims']);
    expect([...vi.mocked(api.getCanClaim).mock.calls[0][0]].sort()).toEqual(
      [NEAR, REFUSED, FAR].map((one) => one.system_id64).sort(),
    );
    const others = {
      carriers: api.getHaulCarriers,
      exobiology: api.getExobiologySamplesOnMap,
      passed: api.getExobiologyFlownPast,
      exploring: api.getJournalOnMap,
      journeys: api.getCommanderTravelHeatmap,
      history: api.getSystemsHistory,
      opens: api.getClaimOpens,
    };
    expect(
      Object.entries(others)
        .filter(([, call]) => vi.mocked(call).mock.calls.length)
        .map(([name]) => name),
    ).toEqual([]);
  });

  it('asks nothing of it while another part of the map is open', async () => {
    found();
    open('/map?view=layers');
    await theMap();
    await waitFor(() => expect(api.getHaulColonies).toHaveBeenCalled());
    await new Promise((done) => setTimeout(done, 30));
    expect(api.getHaulSites).not.toHaveBeenCalled();
    expect(api.getCanClaim).not.toHaveBeenCalled();
  });

  it('is what the map opens on once it was used last, with its signs as they were left', async () => {
    found();
    open('/map?view=layers');
    await theMap();
    await fireEvent.click(key('Colonies'));
    expect(`${mockedPage.url.pathname}${mockedPage.url.search}`).toBe(COLONIES);
    await read();
    await fireEvent.click(
      document.querySelector<HTMLElement>('[data-map-sign="chain"]')!,
    );
    cleanup();
    open('/map');
    await theMap(1);
    await waitFor(() =>
      expect(key('Colonies')).toHaveAttribute('aria-pressed', 'true'),
    );
    expect(document.querySelector('[data-map-sign="chain"]')).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await fireEvent.click(key('All layers'));
    expect(
      await screen.findByRole('switch', { name: 'My colonies' }),
    ).toBeVisible();
  });

  it('says on a card where the claim is sold, what a port would open, and goes there for the one who may', async () => {
    planned();
    open(COLONIES);
    await theMap();
    await read();
    const before = vi.mocked(api.getCanClaim).mock.calls.length;
    await fireEvent.click(
      tools().querySelector<HTMLElement>('ol.next [data-map-pick]')!,
    );
    const card = await screen.findByRole('region', {
      name: NAMES[NEAR.system_id64],
    });
    const inCard = within(card);
    expect(
      inCard.getByRole('button', {
        name: 'Test Commander Two can claim it now',
      }),
    ).toBeVisible();
    await inCard.findByRole('button', { name: '8 systems' });
    expect(card).toHaveTextContent('Soundproof Hidden Basement Dungeon');
    expect(card).toHaveTextContent('in Wregoe ZN-X c28-28: buy the claim here');
    expect(card).toHaveTextContent('Last seen selling claims on 3 September');
    expect(card).toHaveTextContent(/Your plan: \d+ builds/u);
    // What the view knows already is not asked again for the card.
    expect(api.getCanClaim).toHaveBeenCalledTimes(before);
    expect(api.getClaimOpens).toHaveBeenCalledOnce();
    // The life there is asked for after that.
    await waitFor(() => expect(api.getSystemFirsts).toHaveBeenCalled());
    await fireEvent.click(
      await inCard.findByRole('button', {
        name: /^Go and claim it for Test Commander Two/u,
      }),
    );
    await waitFor(() => expect(api.sendMyRoute).toHaveBeenCalled());
    expect(JSON.stringify(vi.mocked(api.sendMyRoute).mock.calls[0])).toContain(
      'Buy the claim at Soundproof Hidden Basement Dungeon',
    );
    expect((await axe.run(card)).violations).toEqual([]);
  });

  it('asks nothing of what a port would open where a system cannot be claimed, or is theirs', async () => {
    open(COLONIES);
    await theMap();
    await read();
    await fireEvent.click(screen.getByText('Every system with a sign'));
    for (const name of ['Test System', NAMES[REFUSED.system_id64]]) {
      await fireEvent.click(
        [...tools().querySelectorAll<HTMLElement>('.all [data-map-pick]')].find(
          (row) => row.textContent!.includes(name),
        )!,
      );
      const card = await screen.findByRole('region', { name });
      await waitFor(() => expect(api.getSystemFirsts).toHaveBeenCalled());
      expect(
        within(card).queryByRole('button', { name: /^Go and claim it/u }),
      ).toBeNull();
    }
    expect(api.getClaimOpens).not.toHaveBeenCalled();
  });
});

describe('with two commanders', () => {
  it('shows one’s systems when picked, and still says who may claim', async () => {
    planned();
    open(COLONIES);
    await theMap();
    await read();
    await fireEvent.click(screen.getByText('all your commanders'));
    await fireEvent.click(key('Test Commander Two'));
    await waitFor(() => expect(many('colony')).toBe('none'));
    expect(screen.queryByTestId('map-first-port-due')).toBeNull();
    expect(today()).toBe('1');
    expect(screen.getByText('Test Commander Two can claim now')).toBeVisible();
  });

  it('with one, who has a first port to finish, says what that keeps from them', async () => {
    planned();
    vi.mocked(api.getHaulColonies).mockResolvedValue(theirs([ONE]));
    vi.mocked(api.getHaulSites).mockResolvedValue(sites([ONE]));
    open(COLONIES);
    await theMap();
    await read();
    expect(today()).toBe('0');
    expect(screen.getByTestId('map-claim-waits')).toHaveTextContent(
      'You have a first port to finish in Test System. A commander has one claim at a time: these are for after that.',
    );
    expect(next()).toHaveLength(1);
  });
});

describe('with little to show', () => {
  it('asks a visitor to sign in, asks nothing of a member, and shows what Find found', async () => {
    signedIn(false);
    found('?offset=20');
    open(COLONIES);
    const map = await theMap();
    await read();
    expect(screen.getByTestId('map-view-signed-out')).toHaveTextContent(
      'Sign in to see your colonies here',
    );
    expect(many('result')).toBe('1');
    // Of their own there is nothing to say, not even that it is none.
    expect(many('colony')).toBeUndefined();
    expect([...map.systems.values()].map(({ name }) => name)).toEqual([
      'LP 634-1',
    ]);
    for (const call of [
      api.getHaulColonies,
      api.getHaulSites,
      api.getSystemNotes,
    ])
      expect(call).not.toHaveBeenCalled();
    expect((await axe.run(tools())).violations).toEqual([]);
  });

  it('asks a visitor with no search only to sign in', async () => {
    signedIn(false);
    open(COLONIES);
    await theMap();
    await screen.findByTestId('map-view-signed-out');
    expect(many('colony')).toBeUndefined();
    expect(api.getCanClaim).not.toHaveBeenCalled();
  });

  it('says to a new member how their systems come here, and where to begin', async () => {
    vi.mocked(api.getHaulColonies).mockResolvedValue({
      claims_known: false,
      colonies: [],
      planned: [],
      my_commanders: [ONE],
    });
    vi.mocked(api.getHaulSites).mockResolvedValue({
      sites: [],
      claims: [],
      my_commanders: [ONE],
    });
    vi.mocked(api.getSystemNotes).mockResolvedValue([]);
    open(COLONIES);
    await theMap();
    await read();
    expect(screen.getByTestId('map-no-colonies')).toHaveTextContent(
      'press Send past journals',
    );
    expect(screen.getByTestId('map-nothing-to-claim')).toHaveTextContent(
      'Nothing planned, saved or found in Find yet.',
    );
    expect(
      screen.getByRole('link', { name: 'Find one you can claim now' }),
    ).toHaveAttribute('href', '/find?by=economy&claimable=now');
  });

  it('says what could not be read, calls nothing claimable or not, and asks again when told to', async () => {
    planned();
    vi.mocked(api.getCanClaim).mockRejectedValue(new ApiError(503, '', null));
    open(COLONIES);
    await theMap();
    expect(await screen.findByTestId('map-view-trouble')).toHaveTextContent(
      'Just now this could not be read: what can be claimed.',
    );
    expect(today()).toBe('not known');
    // Not read is not "nobody can tell".
    expect(document.querySelector('[data-map-note="flag"]')).toBeNull();
    expect(many('flag')).toBe('2');
    expect(screen.queryByTestId('map-nothing-to-claim')).toBeNull();
    vi.mocked(api.getCanClaim).mockResolvedValue([NEAR, REFUSED]);
    await fireEvent.click(key('Try again'));
    await read();
    expect(today()).toBe('1');
    expect(screen.queryByTestId('map-view-trouble')).toBeNull();
  });

  it('does not say that they can claim where their first ports could not be read', async () => {
    planned();
    vi.mocked(api.getHaulSites).mockRejectedValue(new ApiError(503, '', null));
    open(COLONIES);
    await theMap();
    await read();
    expect(screen.getByTestId('map-view-trouble')).toHaveTextContent(
      'how your first ports stand',
    );
    // It keeps nobody from a claim, by the rule of the site.
    expect(today()).toBe('1');
    expect(screen.getByText('Where you can claim next')).toBeVisible();
    expect(screen.queryByText(/can claim now$/u)).toBeNull();
  });

  it('says of one in reach that the game may refuse only that it cannot be claimed', async () => {
    open(COLONIES);
    await theMap();
    await read();
    expect(screen.getByTestId('map-nothing-to-claim')).toHaveTextContent(
      'Nothing you planned, saved or last found in Find can be claimed today. Press one to see why.',
    );
  });

  it('asks about 200 at once, and says of the rest that it is not known', async () => {
    vi.mocked(api.getSystemNotes).mockResolvedValue([]);
    keepResults(
      {
        pathname: '/find',
        search: '',
        anchor: null,
        finderRequested: true,
        title: 'Many',
        systems: Array.from({ length: 205 }, (_, n) => ({
          id64: String(1_000 + n),
          name: `Test ${n}`,
          ...FAR_AT,
          star: null,
        })),
      },
      { key: [], data: null, at: 0 },
    );
    vi.mocked(api.getCanClaim).mockImplementation(async (ids) =>
      ids.map((system_id64) => ({ ...FAR, system_id64 })),
    );
    open(COLONIES);
    await theMap();
    await read();
    expect(today()).toBe('0');
    expect(vi.mocked(api.getCanClaim).mock.calls[0][0]).toHaveLength(200);
    expect(
      document.querySelector('[data-map-note="result"]'),
    ).toHaveTextContent('Of 5 of them it is not known');
  });

  it('goes on where their systems could not be read', async () => {
    found();
    vi.mocked(api.getHaulColonies).mockRejectedValue(
      new ApiError(503, '', null),
    );
    open(COLONIES);
    await theMap();
    await read();
    expect(screen.getByTestId('map-view-trouble')).toHaveTextContent(
      'your systems',
    );
    expect(many('colony')).toBe('not known');
    expect(many('result')).toBe('1');
  });
});

describe('on a phone', () => {
  it('has its key over the map’s foot, and the results that cannot be claimed on a line of their own', async () => {
    phone = true;
    found();
    open(COLONIES);
    await theMap();
    expect(
      [...document.querySelectorAll('.on-phone [data-map-view]')].map(
        (one) => one.textContent,
      ),
    ).toEqual(['Exobiology', 'Exploring', 'Colonies', 'Hauling']);
    await fireEvent.click(key('Key and list'));
    await waitFor(() => expect(many('result-not-yet')).toBe('1'));
    const line = document.querySelector<HTMLElement>(
      '[data-map-sign="result-not-yet"]',
    )!;
    expect(line).toHaveAttribute('aria-checked', 'false');
    await fireEvent.click(line);
    expect(line).toHaveAttribute('aria-checked', 'true');
  });
});
