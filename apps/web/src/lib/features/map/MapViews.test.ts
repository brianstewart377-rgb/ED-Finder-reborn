// The Map page's views: one press for what he is doing. What has which sign is
// exobiology-view.test.ts's, and how it is drawn marks/draw.test.ts's; here is what
// the page asks, in which order, what it opens on, and what it says with nothing.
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
import { queryClient, queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import {
  forgetTargets,
  keepTargets,
  reloadTargets,
} from '$lib/features/exobiology/kept-targets';
import {
  asKept,
  keepNextTargets,
  nextTargets,
} from '$lib/features/exobiology/next-targets';
import { forgetKeptResults } from '$lib/features/explore/kept-results';
import { whosePlace } from '$lib/features/last-seen/whose-place';
import {
  failNextMap,
  fakeMaps,
  resetFakeMaps,
  type FakeMap,
} from '$lib/galaxy-map/fake-almanac';
import { forgetMapLeftAt } from '$lib/galaxy-map/left-at';
import { mapPanel } from '$lib/persistence/stores';
import rareAnswers from '../../../../cypress/fixtures/journeys/rare-stars.json';
import exploringAnswer from '../../../../cypress/fixtures/journeys/exploring.json';
import flownPast from '../../../../cypress/fixtures/journeys/exobiology-flown-past.json';
import samplesOnMap from '../../../../cypress/fixtures/journeys/exobiology-my-samples-on-map.json';
import nearEtaCarinae from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import systemLife from '../../../../cypress/fixtures/journeys/exobiology-system.json';
import whereToSell from '../../../../cypress/fixtures/journeys/exobiology-where-to-sell.json';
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
// The library's own way to its names, with two of them (nebula-names.test.ts has the real one).
vi.mock('@elite-dangerous-almanac/galaxy-map/nebulae', () => ({
  nebulae: {
    loadSet: async () => ({
      count: 2,
      names: ['Orion Nebula', null],
      positions: new Float32Array([594, -432, -1072, 0, 0, 0]),
      radii: new Float32Array([30, 9]),
    }),
  },
}));
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getRareStars: vi.fn(),
  getSystemPlace: vi.fn(),
  getCatalogueViewportSystems: vi.fn(),
  getCommanderTravelHeatmap: vi.fn(),
  getCommanderJournalSummary: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulColonies: vi.fn(),
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getExobiologySamplesOnMap: vi.fn(),
  getExobiologyWhereToSell: vi.fn(),
  getExobiologyFlownPast: vi.fn(),
  getSystemsHistory: vi.fn(),
  getExobiologySystem: vi.fn(),
  getSystemFirsts: vi.fn(),
  getJournalOnMap: vi.fn(),
  getSystemNotes: vi.fn(),
  getAuthSession: vi.fn(),
  getCanClaim: vi.fn(),
  getMyRoute: vi.fn(),
  getPluginKeys: vi.fn(),
  sendMyRoute: vi.fn(),
}));

const found = nearEtaCarinae as unknown as api.ExobiologyTargets;
const samples = samplesOnMap as unknown as api.ExobiologyMySamples;
const passed = flownPast as unknown as api.ExobiologyFlownPast;
const selling = whereToSell as unknown as api.ExobiologyWhereToSell;
const EXPLORED = exploringAnswer as unknown as api.JournalOnMap;
const RARE_NEAR = rareAnswers.near as api.RareStars;
const RARE_OUTSIDE = rareAnswers.outside as api.RareStars;
const ETA = found.places[found.start.id64];
const SOL = { id64: '10477373803', name: 'Sol' };
const YU_P = 'NGC 3324 Sector YU-P d5-18';
const NOW = () => new Date().toISOString();

const seen = (
  system = found.start,
  place: api.ExobiologyWhereSeen['place'] = ETA,
  ly: number | null = 30,
): api.ExobiologyWhereSeen => ({
  system,
  place,
  seen_at: NOW(),
  source: 'plugin',
  longest_jump: ly === null ? null : { ly, at: NOW() },
});
const two = () => ({
  ...seen(),
  commanders: [
    {
      ...seen(),
      commander: 'Test Commander One',
      journal_fid: 'F1000001',
      plays: { now: true, since: NOW(), pc: null },
    },
    {
      ...seen(SOL, { x: 0, y: 0, z: 0 }, 60),
      commander: 'Test Commander Two',
      journal_fid: 'F1000003',
      plays: { now: false, since: NOW(), pc: null },
    },
  ],
});
const one: api.ExobiologyMySamples = {
  ...samples,
  holdings: [samples.holdings[1]],
};
const nothing: api.ExobiologyMySamples = {
  holdings: [
    {
      ...samples.holdings[1],
      samples: [],
      samples_total: 0,
      samples_cr: 0,
      taken: [],
    },
  ],
  on_map: { places: {}, sold: [] },
};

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
const address = () => `${mockedPage.url.pathname}${mockedPage.url.search}`;
const key = (name: string) => screen.getByRole('button', { name });
const sign = (id: string) =>
  document.querySelector<HTMLElement>(`[data-map-sign="${id}"]`)!;
const many = (id: string) =>
  document.querySelector(`[data-map-many="${id}"]`)?.textContent;
const tools = () => document.getElementById('map-tools')!;
const next = () =>
  [...tools().querySelectorAll('ol.next')][0]?.querySelectorAll('li') ?? [];
const names = (map: FakeMap) => [...map.systems.values()].map((x) => x.name);

function aMember(): void {
  vi.mocked(api.getAuthSession).mockResolvedValue({
    authenticated: true,
    user: {
      account_id: 'account-a',
      commander_name: 'CMDR Test',
      is_owner: false,
    },
  });
}
/** What Show on map on the Exobiology page does. */
const hand = () =>
  keepTargets({
    account: 'account-a',
    shown: {
      lookingFor: found.looking_for.name,
      start: found.start,
      ordered: false,
      targets: found.stops.map((stop) => ({
        id64: stop.system.id64,
        name: stop.system.name,
        way: '2 jumps',
        what: `Stratum Tectonicas in ${stop.system.name}`,
        stop: {
          ...asKept(stop, stop.targets, false),
          place: found.places[stop.system.id64],
        },
      })),
      places: found.places,
    },
  });
const everything = () =>
  waitFor(() => {
    expect(many('passed')).not.toBe('…');
    expect(many('aboard')).not.toBe('…');
  });
const THEIRS = [
  api.getExobiologySamplesOnMap,
  api.getExobiologyWhereToSell,
  api.getExobiologyFlownPast,
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
  localStorage.clear();
  sessionStorage.clear();
  mapPanel.hydrate();
  nextTargets.hydrate();
  whosePlace.pick(null);
  resetFakeMaps();
  forgetMapLeftAt();
  forgetKeptResults();
  forgetTargets();
  reloadTargets();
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
  aMember();
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(seen());
  vi.mocked(api.getExobiologySamplesOnMap).mockResolvedValue(one);
  vi.mocked(api.getExobiologyWhereToSell).mockResolvedValue(selling);
  vi.mocked(api.getExobiologyFlownPast).mockResolvedValue(passed);
  vi.mocked(api.getHaulColonies).mockResolvedValue({
    colonies: [],
    claims_known: true,
    planned: [],
  });
  vi.mocked(api.getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [],
  });
  vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue({
    systems: [],
    truncated: false,
  });
  vi.mocked(api.getSystemNotes).mockResolvedValue([]);
  vi.mocked(api.getMyRoute).mockResolvedValue(undefined);
  vi.mocked(api.getPluginKeys).mockResolvedValue([]);
  vi.mocked(api.getRareStars).mockResolvedValue(RARE_OUTSIDE);
  vi.mocked(api.getJournalOnMap).mockImplementation(async (span) => ({
    ...EXPLORED,
    span,
  }));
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
  vi.mocked(api.getCanClaim).mockReturnValue(new Promise(() => {}));
});
afterEach(async () => {
  cleanup();
  vi.mocked(api.getAuthSession).mockResolvedValue({
    authenticated: false,
    user: null,
  });
  await auth.bootstrap();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the Exobiology view', () => {
  it('opens from Show on map on the targets, with what else there is of their life', async () => {
    hand();
    open('/map?buy=targets');
    const map = await theMap();
    await everything();
    expect(key('Exobiology')).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByRole('link', { name: 'Back to Exobiology' }),
    ).toBeVisible();
    expect([...next()].map((row) => row.textContent)).toEqual([
      expect.stringMatching(
        /1 *NGC 3324 Sector WU-F c11-1.*2 jumps · 45\.8 ly.*103 M/u,
      ),
      expect.stringContaining('2'),
      expect.stringContaining('3'),
      expect.stringContaining('4'),
      expect.stringContaining('5'),
    ]);
    expect(screen.getByTestId('map-aboard')).toHaveTextContent('12.0 M');
    expect(screen.getByTestId('map-buyer')).toHaveTextContent('3,118 ly');
    expect(['target', 'aboard', 'lost', 'sold', 'rings'].map(many)).toEqual([
      '10',
      '1',
      '2',
      '1',
      '30 ly',
    ]);
    // Its own signs and names stand in for the map's.
    expect(map.namesVisible).toBe(false);
    expect(map.extras).toEqual({ icons: false, cursor: false });
    expect(document.querySelector('[data-map-marks]')).not.toBeNull();
    // Each star in the group of its class.
    expect([...map.groups.keys()].length).toBeGreaterThan(1);
    expect(names(map)).toContain(YU_P);
    // All ten targets and where they are, in one look.
    expect(map.flights).toHaveLength(1);
    expect((await axe.run(tools())).violations).toEqual([]);
  });

  it('asks one thing after the other, and nothing that only the layers need', async () => {
    localStorage.setItem(
      'ed-finder:map-layers:v1',
      JSON.stringify({ version: 1, density: true, journeys: true }),
    );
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
    vi.mocked(api.getExobiologySamplesOnMap).mockImplementation(
      slowly('samples', one),
    );
    vi.mocked(api.getExobiologyWhereToSell).mockImplementation(
      slowly('selling', selling),
    );
    vi.mocked(api.getExobiologyFlownPast).mockImplementation(
      slowly('passed', passed),
    );
    open('/map?view=exobiology');
    await theMap();
    await everything();
    expect(order).toEqual(['samples', 'selling', 'passed']);
    const others = {
      targets: api.getExobiologyTargets,
      colonies: api.getHaulColonies,
      carriers: api.getHaulCarriers,
      journeys: api.getCommanderTravelHeatmap,
      history: api.getSystemsHistory,
    };
    expect(
      Object.entries(others)
        .filter(([, call]) => vi.mocked(call).mock.calls.length)
        .map(([name]) => name),
    ).toEqual([]);
    // Away and back within five minutes: nothing is asked again.
    await fireEvent.click(key('All layers'));
    await waitFor(() => expect(api.getHaulColonies).toHaveBeenCalledOnce());
    await fireEvent.click(key('Exobiology'));
    await everything();
    expect(order).toHaveLength(3);
  });

  it('asks nothing of Exploring, and nothing of where they flew while the layers are open', async () => {
    const first = open('/map?view=exobiology');
    await theMap();
    await everything();
    first.unmount();
    open('/map?view=layers');
    await theMap(1);
    await waitFor(() => expect(api.getHaulColonies).toHaveBeenCalled());
    expect(api.getJournalOnMap).not.toHaveBeenCalled();
  });

  it('asks nothing of it while another part of the map is open', async () => {
    open('/map');
    await theMap();
    await screen.findByRole('switch', { name: 'My colonies' });
    for (const call of THEIRS) expect(call).not.toHaveBeenCalled();
    expect(key('All layers')).toHaveAttribute('aria-pressed', 'true');
  });

  it('with nothing to sell does not ask where', async () => {
    vi.mocked(api.getExobiologySamplesOnMap).mockResolvedValue(nothing);
    open('/map?view=exobiology');
    await theMap();
    await everything();
    expect(api.getExobiologyWhereToSell).not.toHaveBeenCalled();
    expect(screen.queryByTestId('map-buyer')).toBeNull();
  });

  it('is what the map opens on once it was used last, and All layers brings all of it back', async () => {
    open('/map');
    const map = await theMap();
    await fireEvent.click(key('Exobiology'));
    expect(address()).toBe('/map?view=exobiology');
    await waitFor(() => expect(map.namesVisible).toBe(false));
    cleanup();
    open('/map');
    const second = await theMap(1);
    await waitFor(() => expect(second.namesVisible).toBe(false));
    expect(key('Exobiology')).toHaveAttribute('aria-pressed', 'true');
    await fireEvent.click(key('All layers'));
    expect(await screen.findByRole('group', { name: 'Layers' })).toBeVisible();
    await waitFor(() => expect(second.namesVisible).toBe(true));
    expect(second.extras).toEqual({ icons: true, cursor: true });
    expect(document.querySelector('[data-map-marks]')).toBeNull();
    cleanup();
    open('/map');
    await theMap(2);
    expect(key('All layers')).toHaveAttribute('aria-pressed', 'true');
  });

  it.each([
    ['/map?buy=targets', 'Exobiology'],
    ['/map?view=exploring', 'Exploring'],
  ])('counts as used last when a link opened it: %s', async (path, view) => {
    hand();
    open(path);
    await theMap();
    expect(key(view)).toHaveAttribute('aria-pressed', 'true');
    cleanup();
    open('/map');
    await theMap(1);
    expect(key(view)).toHaveAttribute('aria-pressed', 'true');
  });

  it('comes back with the card that was open, where the map was, and not with one that was shut', async () => {
    hand();
    open('/map?buy=targets');
    const map = await theMap();
    await everything();
    await fireEvent.click(
      next()[4].querySelector<HTMLElement>('[data-map-pick]')!,
    );
    await screen.findByRole('region', { name: YU_P });
    map.playerMovesTo({ cursor: [7400, -100, 2310], distance: 90, yaw: 25 });
    const left = map.getView();
    // To its page and back: what is on the map comes a moment after the map.
    cleanup();
    queryClient.clear();
    open('/map?buy=targets');
    const again = await theMap(1);
    expect(await screen.findByRole('region', { name: YU_P })).toBeVisible();
    expect(again.getSelection()?.name).toBe(YU_P);
    await everything();
    expect(again.getView()).toMatchObject(left);
    expect(again.flights).toHaveLength(0);
    await fireEvent.click(screen.getByRole('button', { name: /^Close/u }));
    cleanup();
    open('/map?buy=targets');
    await theMap(2);
    await everything();
    expect(screen.queryByRole('region', { name: YU_P })).toBeNull();
  });

  it('says that the place could not be read, and not that they made no jump', async () => {
    vi.mocked(api.getExobiologyLastSeen).mockRejectedValue(
      new ApiError(503, '', null),
    );
    open('/map?view=exobiology');
    await theMap();
    await everything();
    const trouble = screen.getByTestId('map-view-trouble');
    expect(trouble).toHaveTextContent('could not be read: where you are.');
    expect(tools()).not.toHaveTextContent('no jump of the last 30 days');
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(seen());
    await fireEvent.click(
      within(trouble).getByRole('button', { name: 'Try again' }),
    );
    await waitFor(() => expect(many('rings')).toBe('30 ly'));
    expect(screen.queryByTestId('map-view-trouble')).toBeNull();
  });

  it.each([
    '/map?system=10477373803',
    '/map?log=latest',
    '/map?buy=123&view=layers',
    '/map?view=layers',
  ])(
    'gives way to what a link asks for, though it was used last: %s',
    async (path) => {
      mapPanel.set({ 'view:exobiology': true });
      open(path);
      await theMap();
      expect(
        document.querySelector('[data-map-view="exobiology"]'),
      ).toHaveAttribute('aria-pressed', 'false');
      expect(document.querySelector('[data-map-sign]')).toBeNull();
      for (const call of THEIRS) expect(call).not.toHaveBeenCalled();
    },
  );

  it.each(['/map?system=10477373803', '/map?buy=123&view=layers'])(
    'gives the layers back with what they were on: %s',
    async (path) => {
      open(path);
      await theMap();
      await fireEvent.click(key('Exobiology'));
      expect(address()).toBe('/map?view=exobiology');
      await fireEvent.click(key('Flight log'));
      await fireEvent.click(key('Exobiology'));
      await fireEvent.click(key('All layers'));
      expect(address()).toBe(path);
    },
  );

  it('says of when what is on board is, where the journals end earlier', async () => {
    open('/map?view=exobiology');
    await theMap();
    await everything();
    expect(screen.getByTestId('map-aboard-on')).toHaveTextContent(
      /^On 22 December( 2026)?, \d\d:30$/u,
    );
    cleanup();
    queryClient.clear();
    vi.mocked(api.getExobiologySamplesOnMap).mockResolvedValue({
      ...one,
      holdings: [{ ...one.holdings[0], read_to: NOW(), by_plugin: true }],
    });
    open('/map?view=exobiology');
    await theMap(1);
    await everything();
    expect(screen.queryByTestId('map-aboard-on')).toBeNull();
  });

  it('says under what is on board that they played since on a PC that did not send it', async () => {
    const until = new Date(
      Date.parse(one.holdings[0].samples_since!) + 3_600_000,
    ).toISOString();
    vi.mocked(api.getExobiologySamplesOnMap).mockResolvedValue({
      // Their journals go to this minute, from the other PC.
      holdings: [
        {
          ...one.holdings[0],
          by_plugin: true,
          read_to: NOW(),
          seen_at: NOW(),
        },
      ],
      on_map: one.on_map,
      plugin_heard_at: NOW(),
      plugin_sends: true,
    });
    vi.mocked(api.getPluginKeys).mockResolvedValue([
      {
        plugin_key_id: '00000000-0000-4000-8000-000000000002',
        label: 'laptop',
        created_at: until,
        last_used_at: until,
        commanders: [
          {
            name: one.holdings[0].commander!,
            game_at: until,
            explored_at: null,
            sends_no_exploration: true,
            silent_until: until,
          },
        ],
      },
    ]);
    open('/map?view=exobiology');
    await theMap();
    await everything();
    await waitFor(() =>
      expect(
        document.querySelector('[data-map-note="aboard"]'),
      ).toHaveTextContent(
        /You played on the laptop until .*, and it sent no exploration\. What you sampled before that may be sold\./u,
      ),
    );
  });

  it('comes back from the flight log, and goes to it', async () => {
    open('/map?view=exobiology');
    await theMap();
    await fireEvent.click(key('Flight log'));
    expect(address()).toBe('/map?log=latest');
    await fireEvent.click(key('Exobiology'));
    expect(address()).toBe('/map?view=exobiology');
    await waitFor(() => expect(sign('target')).toBeVisible());
  });

  it('has the next targets of the front page where none were handed over', async () => {
    await auth.bootstrap();
    keepNextTargets(found, new Date());
    open('/map?view=exobiology');
    await theMap();
    await waitFor(() => expect(many('target')).toBe('10'));
    expect(next()[0]).toHaveTextContent(found.stops[0].system.name);
  });

  const targetOf = (n: number) => ({
    system_id64: found.stops[n].system.id64,
    system: found.stops[n].system.name,
  });
  /** A trip in another order than the list. */
  const aTrip = (commander: string | null, done = 0): api.MyRoutes => ({
    commanders: commander
      ? [
          { journal_fid: 'F1000001', commander_name: 'Test Commander One' },
          { journal_fid: 'F1000003', commander_name: 'Test Commander Two' },
        ]
      : [],
    routes: [
      {
        route_id: '00000000-0000-4000-8000-000000000001',
        kind: 'trip',
        done,
        sent_at: NOW(),
        commander,
        stops: [targetOf(3), targetOf(1), targetOf(4)],
      },
    ],
  });
  const firstOf = (n: number) =>
    expect(next()[0]).toHaveTextContent(found.stops[n].system.name);

  it('goes along the trip in EDMC, and on with it while it is open, with no number before that is known', async () => {
    await auth.bootstrap();
    keepNextTargets(found, new Date());
    let answer: (routes: api.MyRoutes) => void = () => {};
    vi.mocked(api.getMyRoute).mockReturnValue(
      new Promise((done) => (answer = done)),
    );
    open('/map?view=exobiology');
    const map = await theMap();
    await waitFor(() => expect(api.getMyRoute).toHaveBeenCalledOnce());
    expect(many('target')).toBe('…');
    expect(next()).toHaveLength(0);
    expect(screen.queryByTestId('map-no-targets')).toBeNull();
    for (const call of THEIRS) expect(call).not.toHaveBeenCalled();
    // The first look has the targets in it.
    expect(map.flights).toHaveLength(0);
    answer(aTrip(null));
    await everything();
    expect(many('target')).toBe('10');
    firstOf(3);
    expect(map.flights).toHaveLength(1);
    // They jump: EDMC goes on.
    vi.mocked(api.getMyRoute).mockResolvedValue(aTrip(null, 1));
    await queryClient.invalidateQueries({
      queryKey: queryKeys.myRoute('account-a'),
    });
    await waitFor(() => firstOf(1));
    // The camera is left where it is.
    expect(map.flights).toHaveLength(1);
  });

  it('has the list as it was found where the trip could not be read, and says so', async () => {
    await auth.bootstrap();
    keepNextTargets(found, new Date());
    vi.mocked(api.getMyRoute).mockRejectedValue(new ApiError(503, '', null));
    open('/map?view=exobiology');
    await theMap();
    await everything();
    firstOf(0);
    const trouble = screen.getByTestId('map-view-trouble');
    expect(trouble).toHaveTextContent('your trip in EDMC');
    vi.mocked(api.getMyRoute).mockResolvedValue(aTrip(null));
    await fireEvent.click(
      within(trouble).getByRole('button', { name: 'Try again' }),
    );
    await waitFor(() => firstOf(3));
  });

  it('begins with the target they are at', async () => {
    await auth.bootstrap();
    keepNextTargets(found, new Date());
    const { system } = found.stops[2];
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(
      seen(system, found.places[system.id64]),
    );
    open('/map?view=exobiology');
    await theMap();
    await everything();
    firstOf(2);
    expect(next()[0]).toHaveTextContent(/^ *3/u);
  });

  it('names the next stop of the trip where no targets are kept', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue(aTrip(null));
    open('/map?view=exobiology');
    await theMap();
    await everything();
    expect(screen.getByTestId('map-trip-first')).toHaveTextContent(
      `Your trip goes to ${found.stops[3].system.name}.`,
    );
    expect(screen.getByTestId('map-no-targets')).toBeVisible();
  });

  it('goes by the trip of the one the page goes by, and not by the other’s', async () => {
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(two());
    vi.mocked(api.getExobiologySamplesOnMap).mockResolvedValue(samples);
    vi.mocked(api.getMyRoute).mockResolvedValue(aTrip('F1000003'));
    await auth.bootstrap();
    keepNextTargets(found, new Date(), 'F1000001');
    open('/map?view=exobiology');
    await theMap();
    await everything();
    firstOf(0);
    await fireEvent.click(
      screen.getByRole('button', {
        name: /^Test Commander Two/u,
        hidden: true,
      }),
    );
    await waitFor(() => firstOf(3));
  });

  it('switches a sign off and on, and keeps that', async () => {
    hand();
    open('/map?buy=targets');
    const map = await theMap();
    await everything();
    const flown = passed.planets[1].system.name;
    expect(names(map)).toContain(flown);
    await fireEvent.click(sign('passed'));
    expect(sign('passed')).toHaveAttribute('aria-checked', 'false');
    await waitFor(() => expect(names(map)).not.toContain(flown));
    expect(names(map)).toContain(YU_P);
    cleanup();
    open('/map?view=exobiology');
    await theMap(1);
    await waitFor(() =>
      expect(sign('passed')).toHaveAttribute('aria-checked', 'false'),
    );
  });

  it('says on a system’s card what is there, and sends it to EDMC with it', async () => {
    hand();
    vi.mocked(api.getMyRoute).mockResolvedValue({ routes: [], commanders: [] });
    vi.mocked(api.sendMyRoute).mockResolvedValue({
      routes: [],
      commanders: [],
    });
    open('/map?buy=targets');
    const map = await theMap();
    await everything();
    const fifth = next()[4].querySelector<HTMLElement>('[data-map-pick]')!;
    await fireEvent.click(fifth);
    expect(map.getSelection()?.name).toBe(YU_P);
    const card = await screen.findByRole('region', { name: YU_P });
    expect(card).toHaveTextContent(/Target 5: D 4.*Target 5: D 6/u);
    expect(card).toHaveTextContent(
      'D 4 Stratum Tectonicas, lost when you died: take it again 95 M',
    );
    expect(card).toHaveTextContent('35.71 ly from Eta Carinae');
    await fireEvent.click(
      await within(card).findByRole('button', {
        name: `Next stop in EDMC: ${YU_P}`,
      }),
    );
    await waitFor(() => expect(api.sendMyRoute).toHaveBeenCalled());
    expect(vi.mocked(api.sendMyRoute).mock.lastCall![1].stops[0].words).toBe(
      `Stratum Tectonicas in ${YU_P}`,
    );
  });

  it('has every system with a sign in lists, for the keyboard', async () => {
    open('/map?view=exobiology');
    const map = await theMap();
    await everything();
    const all = screen.getByTestId('map-all-signs');
    await fireEvent.click(within(all).getByText('Every system with a sign'));
    const lost = within(all).getByRole('heading', {
      name: 'Lost, take it again',
    });
    const [first] =
      lost.nextElementSibling!.querySelectorAll<HTMLElement>('[data-map-pick]');
    expect(first).toHaveTextContent(/NGC 3324 Sector YU-P d5-18.*95 M/u);
    await fireEvent.click(first);
    expect(map.getSelection()?.name).toBe(YU_P);
  });

  it('looks at where they are when asked, and at all of it again', async () => {
    hand();
    open('/map?buy=targets');
    const map = await theMap();
    await everything();
    await fireEvent.click(key('Where I am'));
    await waitFor(() => expect(map.flights).toHaveLength(2));
    expect(map.flights[1].target.cursor).toEqual([ETA.x, ETA.y, ETA.z]);
    await fireEvent.click(key('All targets'));
    await waitFor(() => expect(map.flights).toHaveLength(3));
    expect(map.flights[2].target).toEqual(map.flights[0].target);
  });
});

describe('the card of a system', () => {
  const LIFE = systemLife as unknown as api.ExobiologySystemLife;
  const FIFTH = LIFE.planets[0];
  /** Target 5's own system, with the life recorded for another one. */
  const yuP = (id64: string): api.ExobiologySystemLife => ({
    ...LIFE,
    system: { id64, name: YU_P },
    planets: [
      { ...FIFTH, body_name: `${YU_P} D 6` },
      { ...FIFTH, body_id: '2', body_name: `${YU_P} D 8` },
    ],
  });
  const been = (id64: string): api.JournalSystemFirsts => ({
    system_id64: id64,
    visits: 2,
    first_visited_at: '2026-12-01T20:00:00Z',
    last_visited_at: '2026-12-20T20:00:00Z',
    every_body_scanned: true,
    bodies: [
      {
        frontier_body_id: '4',
        body_name: `${YU_P} B 4`,
        star_or_planet: true,
        discovered: { state: 'first', scanned_at: '2026-12-01T20:00:00Z' },
        mapped: null,
        walked: null,
        done: { scanned: true, mapped: false, landed: false, sampled: [] },
        worth_mapping: {
          planet_class: 'Water world',
          terraformable: true,
          adds_cr: 2_700_000,
        },
      },
    ],
  });
  async function openFifth(): Promise<HTMLElement> {
    hand();
    open('/map?buy=targets');
    await theMap();
    await everything();
    expect(api.getExobiologySystem).not.toHaveBeenCalled();
    expect(api.getSystemFirsts).not.toHaveBeenCalled();
    await fireEvent.click(
      next()[4].querySelector<HTMLElement>('[data-map-pick]')!,
    );
    return screen.findByRole('region', { name: YU_P });
  }
  const part = (name: string) =>
    document.querySelector<HTMLElement>(`[data-card-part="${name}"]`);

  it('asks when it is open, the life first and then their journals, and of that system alone', async () => {
    let answer: (life: api.ExobiologySystemLife) => void = () => {};
    vi.mocked(api.getExobiologySystem).mockReturnValue(
      new Promise((done) => (answer = done)),
    );
    vi.mocked(api.getSystemFirsts).mockImplementation(async (id) => been(id));
    const card = await openFifth();
    const id64 = card.dataset.mapCard!;
    await waitFor(() => expect(api.getExobiologySystem).toHaveBeenCalled());
    expect(card).toHaveTextContent('Looking up what is here…');
    // What the view has of it does not wait.
    expect(part('life')).toHaveTextContent('Target 5: D 6');
    expect(api.getSystemFirsts).not.toHaveBeenCalled();
    answer(yuP(id64));
    await waitFor(() => expect(part('exploring')).not.toBeNull());
    expect(
      vi.mocked(api.getExobiologySystem).mock.calls.map(([id]) => id),
    ).toEqual([id64]);
    expect(vi.mocked(api.getSystemFirsts).mock.calls.map(([id]) => id)).toEqual(
      [id64],
    );
    expect(part('life')).toHaveTextContent(
      /Target 5: D 6 Stratum Tectonicas and 6 more.*D 8 Stratum Tectonicas and 6 more *71 M, or 356 M with the bonus/u,
    );
    expect(part('exploring')).toHaveTextContent(
      /B 4 Water world, can be terraformed.*2\.7 M.*Found first by you The body you scanned.*Every body scanned by you.*You have been here 2 times/u,
    );
    expect(card).not.toHaveTextContent('Looking up what is here…');
    expect((await axe.run(card)).violations).toEqual([]);
  });

  it('keeps its keys and what the view knows where nothing could be read, and asks again', async () => {
    vi.mocked(api.getExobiologySystem).mockRejectedValue(
      new ApiError(503, '', null),
    );
    vi.mocked(api.getSystemFirsts).mockRejectedValue(
      new ApiError(503, '', null),
    );
    const card = await openFifth();
    const alert = await within(card).findByRole('alert');
    expect(alert).toHaveTextContent(
      'Just now this could not be read: the life here and your journals.',
    );
    expect(part('life')).toHaveTextContent('Target 5: D 6');
    for (const name of ['System page', 'Plan here', 'Search near here'])
      expect(within(card).getByRole('link', { name })).toBeVisible();
    vi.mocked(api.getExobiologySystem).mockImplementation(async (id) =>
      yuP(id),
    );
    vi.mocked(api.getSystemFirsts).mockImplementation(async (id) => been(id));
    await fireEvent.click(within(alert).getByRole('button'));
    await waitFor(() => expect(part('exploring')).not.toBeNull());
    await waitFor(() => expect(part('failed')).toBeNull());
  });

  it('goes by the same commander as the panel, and names the other', async () => {
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(two());
    vi.mocked(api.getExobiologySystem).mockImplementation(async (id) => {
      const life = yuP(id);
      return {
        ...life,
        planets: life.planets.map((each) => ({
          ...each,
          sampled_kinds: [
            {
              name: 'Stratum Tectonicas',
              fate: 'on_board',
              commander: 'Test Commander Two',
              journal_fid: 'F1000003',
            },
          ],
        })),
      };
    });
    const card = await openFifth();
    await waitFor(() =>
      expect(part('life')).toHaveTextContent(
        'Test Commander Two sampled Stratum Tectonicas: on board',
      ),
    );
    expect(part('life')).not.toHaveTextContent('You sampled');
    expect(card.querySelector('[data-card-line=aboard]')).toBeNull();
  });

  it.each([
    ['on a phone what is to be done there comes first', true],
    ['at a desk where it is comes first', false],
  ])('%s', async (_, small) => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: small && query === '(max-width: 40rem)',
    }));
    vi.mocked(api.getExobiologySystem).mockImplementation(async (id) =>
      yuP(id),
    );
    const card = await openFifth();
    await waitFor(() => expect(part('life')).toHaveTextContent('D 8'));
    const words = card.textContent!;
    expect(words.indexOf('Target 5: D 6') < words.indexOf('ly from Sol')).toBe(
      small,
    );
  });

  it('says so of a system that is in none of their journals, and nothing of one the site does not have', async () => {
    const card = await openFifth();
    await waitFor(() =>
      expect(part('exploring')).toHaveTextContent(
        'Not in the journals you have uploaded.',
      ),
    );
    expect(within(card).queryByRole('alert')).toBeNull();
  });
});

describe('the Exploring view', () => {
  const TRIP = EXPLORED.trips[0].trip_id;
  const EXPLORE = '/map?view=exploring';
  const read = () =>
    waitFor(() =>
      expect(screen.getByTestId('map-light-years')).toHaveTextContent('282'),
    );
  const asked = () =>
    vi.mocked(api.getJournalOnMap).mock.calls.map(([span, who]) => [span, who]);
  const group = () => within(screen.getByRole('group', { name: 'Which days' }));

  it('asks for the last thirty days of the one the page goes by, once that is known, and for nothing else', async () => {
    let answer: (seen: api.ExobiologyWhereSeen) => void = () => {};
    vi.mocked(api.getExobiologyLastSeen).mockReturnValue(
      new Promise((done) => (answer = done as typeof answer)),
    );
    open(EXPLORE);
    const map = await theMap();
    await waitFor(() => expect(api.getExobiologyLastSeen).toHaveBeenCalled());
    expect(api.getJournalOnMap).not.toHaveBeenCalled();
    answer(two());
    await read();
    expect(asked()).toEqual([['30-days', 'F1000001']]);
    for (const one of THEIRS) expect(one).not.toHaveBeenCalled();
    expect(api.getCommanderTravelHeatmap).not.toHaveBeenCalled();
    expect(key('Exploring')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('map-firsts')).toHaveTextContent('9');
    expect(['way', 'first', 'unfinished', 'map-it'].map(many)).toEqual([
      '9 jumps',
      '2',
      '1',
      '1',
    ]);
    expect([...next()].map((one) => one.textContent)).toEqual([
      expect.stringMatching(/YU-P d5-18.*D 1: water world.* ly.*2\.8 M/u),
    ]);
    expect(screen.getByTestId('map-read-to')).toHaveTextContent(
      /^Your journals up to 20 December( 2026)?, \d\d:15\.$/u,
    );
    expect(
      screen.getByText('Where you flew, 21 November to 20 December 2026'),
    ).toBeVisible();
    // Signs for systems, and never a point for every jump.
    expect(names(map)).toEqual(
      expect.arrayContaining([YU_P, 'NGC 3324 Sector UU-F c11-4']),
    );
    expect(map.systems.size).toBe(3);
    expect(map.flights).toHaveLength(1);
    expect((await axe.run(tools())).violations).toEqual([]);
  });

  it('goes to a trip and to a year, by an address of its own each, and back to thirty days', async () => {
    open(EXPLORE);
    await theMap();
    await read();
    await fireEvent.click(group().getByRole('button', { name: 'A trip' }));
    expect(address()).toBe(`${EXPLORE}&span=${TRIP}`);
    await waitFor(() => expect(asked().at(-1)![0]).toBe(TRIP));
    expect(
      await screen.findByRole('combobox', { name: 'Which trip' }),
    ).toHaveDisplayValue('Out to Eta Carinae, still going');
    await fireEvent.click(group().getByRole('button', { name: 'A year' }));
    expect(address()).toBe(`${EXPLORE}&span=2026`);
    await waitFor(() => expect(asked().at(-1)![0]).toBe('2026'));
    await fireEvent.click(group().getByRole('button', { name: '30 days' }));
    expect(address()).toBe(EXPLORE);
    await read();
    // It was kept.
    expect(asked()).toHaveLength(3);
  });

  it('takes no days from the address that are none', async () => {
    open(`${EXPLORE}&span=all`);
    await theMap();
    await read();
    expect(asked()[0][0]).toBe('30-days');
  });

  const nearest = () =>
    screen.queryByTestId('map-nearest-rare')?.querySelectorAll('li') ?? [];
  const noteOf = (id: string) =>
    document.querySelector(`[data-map-note="${id}"]`)?.textContent?.trim();

  it('asks for the rare stars round the one the page goes by, after their way, and says where the list ends', async () => {
    let answer: (way: api.JournalOnMap) => void = () => {};
    vi.mocked(api.getJournalOnMap).mockReturnValue(
      new Promise((done) => (answer = done)),
    );
    open(EXPLORE);
    await theMap();
    await waitFor(() => expect(api.getJournalOnMap).toHaveBeenCalled());
    expect(api.getRareStars).not.toHaveBeenCalled();
    answer(EXPLORED);
    await waitFor(() => expect(many('rare')).toBe('not known'));
    expect(vi.mocked(api.getRareStars).mock.calls.map(([at]) => at)).toEqual([
      ETA,
    ]);
    expect(noteOf('rare')).toMatch(
      /^Eta Carinae is 3,756 ly from where people live, and ED-Finder’s list ends at 500 ly\./u,
    );
    expect(nearest()).toHaveLength(0);
    // The names of the nebulae, by the map's own file.
    await waitFor(() => expect(many('nebulae')).toBe('1'));
    expect(noteOf('nebulae')).toMatch(
      /^The nearest to you: Orion Nebula, [\d,]+ ly\.$/u,
    );
  });

  it('near people the list has them: the nearest, their signs, and a card that says it is risky', async () => {
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(
      seen(SOL, { x: 0, y: 0, z: 0 }),
    );
    vi.mocked(api.getRareStars).mockResolvedValue(RARE_NEAR);
    open(EXPLORE);
    const map = await theMap();
    await waitFor(() => expect(many('rare')).toBe('2'));
    expect([...nearest()].map((one) => one.textContent)).toEqual([
      expect.stringMatching(/^ *Sol *2 Earth-like worlds · here/u),
      expect.stringMatching(/^ *LP 634-1 *White dwarf · 37\.9 ly/u),
    ]);
    expect(names(map)).toContain('LP 634-1');
    await fireEvent.click(nearest()[1].querySelector('[data-map-pick]')!);
    const card = await screen.findByRole('region', { name: 'LP 634-1' });
    expect(card.querySelector('[data-card-part="rare"]')).toHaveTextContent(
      /White dwarf.*The star you arrive at.*With a fuel scoop fitted.*Risky: /u,
    );
    expect((await axe.run(tools())).violations).toEqual([]);
  });

  it('asks for them again only past 10 ly and 5 minutes, and keeps the last answer until then', async () => {
    const begun = Date.now();
    const clock = vi.spyOn(Date, 'now');
    /** They are this far along, so long after the map was opened. */
    const flyTo = async (ly: number, minutes: number) => {
      clock.mockReturnValue(begun + minutes * 60_000);
      vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(
        seen({ id64: '9', name: `After ${ly} ly` }, { x: ly, y: 0, z: 0 }),
      );
      await queryClient.invalidateQueries({
        queryKey: queryKeys.lastSeen('account-a'),
      });
      await waitFor(() => expect(nearest()[0]).not.toHaveTextContent('here'));
    };
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(
      seen(SOL, { x: 0, y: 0, z: 0 }),
    );
    vi.mocked(api.getRareStars).mockResolvedValue(RARE_NEAR);
    clock.mockReturnValue(begun);
    open(EXPLORE);
    await theMap();
    await waitFor(() => expect(many('rare')).toBe('2'));
    await flyTo(40, 4);
    await flyTo(9, 6);
    expect(api.getRareStars).toHaveBeenCalledOnce();
    expect(noteOf('rare')).toMatch(/^Within 50 ly of Sol, /u);
    // Past both: the signs stay while it is asked.
    let answer: (stars: api.RareStars) => void = () => {};
    vi.mocked(api.getRareStars).mockReturnValue(
      new Promise((done) => (answer = done)),
    );
    await flyTo(12, 7);
    await waitFor(() => expect(api.getRareStars).toHaveBeenCalledTimes(2));
    expect(api.getRareStars).toHaveBeenLastCalledWith(
      { x: 12, y: 0, z: 0 },
      expect.anything(),
    );
    expect(many('rare')).toBe('2');
    answer(RARE_NEAR);
    await waitFor(() =>
      expect(noteOf('rare')).toMatch(/^Within 50 ly of After 12 ly, /u),
    );
    expect(api.getRareStars).toHaveBeenCalledTimes(2);
  });

  it('says that a trip is gone only where one was chosen', async () => {
    vi.mocked(api.getJournalOnMap).mockRejectedValue(
      new ApiError(404, '', null),
    );
    for (const [n, [path, words]] of (
      [
        [EXPLORE, 'Just now your journals could not be read.'],
        [`${EXPLORE}&span=2026`, 'Just now your journals could not be read.'],
        [
          `${EXPLORE}&span=00000000-0000-4000-8000-000000000009`,
          'That trip is not there any more.',
        ],
      ] as const
    ).entries()) {
      open(path);
      await theMap(n);
      expect(await screen.findByTestId('map-view-trouble')).toHaveTextContent(
        words,
      );
      cleanup();
      queryClient.clear();
    }
  });

  it('asks nothing for a line of the key that is off, and keeps that it is', async () => {
    mapPanel.set({ ...mapPanel.read().value, 'sign:rare': false });
    open(EXPLORE);
    await theMap();
    await read();
    await waitFor(() => expect(many('nebulae')).toBe('1'));
    expect(api.getRareStars).not.toHaveBeenCalled();
    expect(noteOf('rare')).toBeUndefined();
    await fireEvent.click(sign('rare'));
    await waitFor(() => expect(api.getRareStars).toHaveBeenCalledTimes(1));
  });

  it('with no map to read the names of nebulae from, it does not go on waiting', async () => {
    failNextMap('WebGL2 is not available.');
    open(EXPLORE);
    await read();
    await waitFor(() => expect(many('nebulae')).toBe('not read'));
  });

  it('says so where the list could not be read, and the rest stands', async () => {
    vi.mocked(api.getRareStars).mockRejectedValue(new ApiError(503, '', null));
    open(EXPLORE);
    await theMap();
    await read();
    await waitFor(() => expect(many('rare')).toBe('not known'));
    expect(noteOf('rare')).toMatch(/^Just now ED-Finder’s list could not/u);
    expect(many('first')).toBe('2');
  });

  it('has no choice of a trip for who has none', async () => {
    vi.mocked(api.getJournalOnMap).mockResolvedValue({
      ...EXPLORED,
      trips: [],
    });
    open(EXPLORE);
    await theMap();
    await read();
    expect(group().queryByRole('button', { name: 'A trip' })).toBeNull();
    expect(group().getByRole('button', { name: 'A year' })).toBeVisible();
  });

  it('is what the map opens on once it was used last, and keeps which signs are off', async () => {
    const first = open('/map?view=layers');
    await theMap();
    await fireEvent.click(key('Exploring'));
    expect(address()).toBe(EXPLORE);
    await read();
    await fireEvent.click(sign('map-it'));
    expect(sign('map-it')).toHaveAttribute('aria-checked', 'false');
    // What is not finished comes up in its place.
    expect(next()[0]).toHaveTextContent('3 of 11 bodies left to find');
    first.unmount();
    open('/map');
    await theMap(1);
    await read();
    expect(key('Exploring')).toHaveAttribute('aria-pressed', 'true');
    expect(sign('map-it')).toHaveAttribute('aria-checked', 'false');
    expect(sign('first')).toHaveAttribute('aria-checked', 'true');
    // The one view is no other: going to Exobiology, that is the last.
    await fireEvent.click(key('Exobiology'));
    expect(mapPanel.read().value).toMatchObject({
      'view:exobiology': true,
      'view:exploring': false,
    });
  });

  it('says on a system’s card what is left to do there, and sends it to EDMC with it', async () => {
    vi.mocked(api.getMyRoute).mockResolvedValue({ routes: [], commanders: [] });
    vi.mocked(api.sendMyRoute).mockResolvedValue({
      routes: [],
      commanders: [],
    });
    open(EXPLORE);
    await theMap();
    await read();
    await fireEvent.click(next()[0].querySelector('[data-map-pick]')!);
    const card = await screen.findByRole('region', { name: YU_P });
    expect(card).toHaveTextContent(/3 of 11 bodies left to find/u);
    await fireEvent.click(
      await within(card).findByRole('button', {
        name: `Next stop in EDMC: ${YU_P}`,
      }),
    );
    await waitFor(() => expect(api.sendMyRoute).toHaveBeenCalled());
    expect(vi.mocked(api.sendMyRoute).mock.lastCall![1].stops[0].words).toBe(
      'Map D 1: water world, can be terraformed, 2.8 M',
    );
  });

  it('says what it does not know: a PC that did not send, and one flown by the other commander', async () => {
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(two());
    vi.mocked(api.getJournalOnMap).mockResolvedValue({
      ...EXPLORED,
      commander: 'F1000003',
    });
    const until = '2026-12-19T21:30:00Z';
    vi.mocked(api.getPluginKeys).mockResolvedValue([
      {
        plugin_key_id: '00000000-0000-4000-8000-000000000002',
        label: 'laptop',
        created_at: until,
        last_used_at: until,
        commanders: [
          {
            name: 'Test Commander Two',
            game_at: until,
            explored_at: null,
            sends_no_exploration: true,
            silent_until: until,
          },
        ],
      },
    ]);
    open(`${EXPLORE}&span=${TRIP}`);
    await theMap();
    expect(await screen.findByTestId('map-not-sent')).toHaveTextContent(
      /^You played on the laptop until 19 December( 2026)?, \d\d:30, and it sent no exploration: what you flew there is not on this map\.$/u,
    );
    expect(screen.getByTestId('map-flown-by')).toHaveTextContent(
      'Test Commander Two flew this trip.',
    );
  });

  it('says nothing of a PC they played on only after days that are over', async () => {
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(two());
    const until = '2026-12-28T21:30:00Z';
    vi.mocked(api.getPluginKeys).mockResolvedValue([
      {
        plugin_key_id: '00000000-0000-4000-8000-000000000002',
        label: 'laptop',
        created_at: until,
        last_used_at: until,
        commanders: [
          {
            name: 'Test Commander One',
            game_at: until,
            explored_at: null,
            sends_no_exploration: true,
            silent_until: until,
          },
        ],
      },
    ]);
    open(EXPLORE);
    await theMap();
    await read();
    await waitFor(() => expect(api.getPluginKeys).toHaveBeenCalled());
    expect(screen.queryByTestId('map-not-sent')).toBeNull();
  });

  it('says so with no jump in these days, and with no journals at all', async () => {
    const none: api.JournalOnMap['found'] = {
      ...EXPLORED.found!,
      read_to: null,
      jumps: 0,
      carrier_jumps: 0,
      light_years: 0,
      gaps: 0,
      way: [],
      places: {},
      first: { systems: 0, bodies: 0, shown: [] },
      unfinished: { systems: 0, not_counted: 0, not_looked_up: 0, shown: [] },
      worth: { planets: 0, shown: [] },
    };
    vi.mocked(api.getJournalOnMap).mockResolvedValue({
      ...EXPLORED,
      found: none,
    });
    const first = open(EXPLORE);
    await theMap();
    expect(await screen.findByTestId('map-no-jumps')).toHaveTextContent(
      'Your journals have no jump from 21 November to 20 December 2026.',
    );
    expect(many('first')).toBe('none');
    expect(screen.queryByText('Worth going back for')).toBeNull();
    first.unmount();
    queryClient.clear();
    vi.mocked(api.getJournalOnMap).mockResolvedValue({
      ...EXPLORED,
      years: [],
      trips: [],
      found: none,
    });
    open(EXPLORE);
    await theMap(1);
    expect(await screen.findByTestId('map-no-journals')).toHaveTextContent(
      'Send past journals',
    );
    expect(
      screen.getByRole('link', { name: 'Upload journals' }),
    ).toHaveAttribute('href', '/account');
  });

  it('with nothing left says so only where that is known', async () => {
    const left = (not_counted: number): api.JournalOnMap => ({
      ...EXPLORED,
      found: {
        ...EXPLORED.found!,
        unfinished: { systems: 0, not_counted, not_looked_up: 0, shown: [] },
        worth: { planets: 0, shown: [] },
      },
    });
    vi.mocked(api.getJournalOnMap).mockResolvedValue(left(0));
    const first = open(EXPLORE);
    await theMap();
    expect(await screen.findByTestId('map-nothing-left')).toHaveTextContent(
      'Nothing: you left no system half scanned, and no planet that is worth a map.',
    );
    first.unmount();
    queryClient.clear();
    vi.mocked(api.getJournalOnMap).mockResolvedValue(left(3));
    open(EXPLORE);
    await theMap(1);
    expect(await screen.findByTestId('map-nothing-left')).toHaveTextContent(
      'Nothing that is on the map. The lines above say what is not.',
    );
  });

  it('says when it could not be read, and asks again when told to', async () => {
    vi.mocked(api.getJournalOnMap).mockRejectedValueOnce(
      new ApiError(503, '', null),
    );
    open(EXPLORE);
    await theMap();
    const alert = await screen.findByTestId('map-view-trouble');
    expect(alert).toHaveTextContent(
      'Just now your journals could not be read.',
    );
    expect(screen.getByTestId('map-light-years')).toHaveTextContent(
      'not known',
    );
    expect(many('first')).toBe('not known');
    await fireEvent.click(within(alert).getByRole('button'));
    await read();
    expect(screen.queryByTestId('map-view-trouble')).toBeNull();
  });

  it('asks a visitor to sign in, and the site for nothing', async () => {
    vi.mocked(api.getAuthSession).mockResolvedValue({
      authenticated: false,
      user: null,
    });
    await auth.bootstrap();
    open(EXPLORE);
    await theMap();
    expect(await screen.findByTestId('map-view-signed-out')).toHaveTextContent(
      'Sign in to see where you flew',
    );
    expect(api.getJournalOnMap).not.toHaveBeenCalled();
  });
});

describe('with little to show', () => {
  it('asks a visitor to sign in, asks the site for nothing, and keeps the map', async () => {
    vi.mocked(api.getAuthSession).mockResolvedValue({
      authenticated: false,
      user: null,
    });
    open('/map?view=exobiology');
    await theMap();
    // Not before it is known that nobody is signed in.
    expect(await screen.findByTestId('map-view-signed-out')).toBeVisible();
    expect(screen.getByTestId('sign-in-here')).toBeVisible();
    expect(key('All layers')).toBeVisible();
    for (const call of [...THEIRS, api.getExobiologyLastSeen])
      expect(call).not.toHaveBeenCalled();
    expect((await axe.run(tools())).violations).toEqual([]);
  });

  it('does not ask a member to sign in while that is checked, nor where it could not be', async () => {
    vi.mocked(api.getAuthSession).mockReturnValue(new Promise(() => {}));
    void auth.bootstrap();
    open('/map?view=exobiology');
    await theMap();
    expect(
      await within(tools()).findByText('Checking your sign-in…'),
    ).toBeVisible();
    expect(screen.queryByTestId('map-view-signed-out')).toBeNull();
    cleanup();
    vi.mocked(api.getAuthSession).mockRejectedValue(new Error('away'));
    await auth.bootstrap();
    open('/map?view=exobiology');
    await theMap(1);
    expect(
      await within(tools()).findByText(/could not be checked/u),
    ).toBeVisible();
    expect(screen.queryByTestId('map-view-signed-out')).toBeNull();
  });

  it('says what there is none of, and where to begin', async () => {
    vi.mocked(api.getExobiologySamplesOnMap).mockResolvedValue(nothing);
    vi.mocked(api.getExobiologyFlownPast).mockResolvedValue({
      ...passed,
      planets: [],
      total: 0,
      with_life: 0,
    });
    open('/map?view=exobiology');
    await theMap();
    await everything();
    expect(screen.getByTestId('map-aboard')).toHaveTextContent('Nothing');
    expect(['target', 'passed', 'aboard', 'lost', 'sold'].map(many)).toEqual(
      Array(5).fill('none'),
    );
    expect(screen.getByTestId('map-no-targets')).toHaveTextContent(
      'No targets yet',
    );
    expect(
      screen.getByRole('link', { name: 'Look for targets' }),
    ).toHaveAttribute('href', '/exobiology');
    expect(screen.queryByTestId('map-all-signs')).toBeNull();
  });

  it('says it where nobody knows where they are, and draws no circle', async () => {
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({});
    open('/map?view=exobiology');
    await theMap();
    await everything();
    expect(screen.getByTestId('place-not-known')).toHaveTextContent(
      'ED-Finder does not know where you are.',
    );
    expect(many('rings')).toBe('not known');
    expect(screen.queryByRole('button', { name: 'Where I am' })).toBeNull();
  });

  it('draws no circle where the ship’s jump is not known, and says why', async () => {
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(
      seen(found.start, ETA, null),
    );
    open('/map?view=exobiology');
    await theMap();
    await waitFor(() => expect(many('rings')).toBe('not known'));
    expect(document.querySelector('[data-map-note="rings"]')).toHaveTextContent(
      'so no circle is drawn',
    );
  });

  it('says so when targets that were asked for are gone', async () => {
    open('/map?buy=targets');
    await theMap();
    await waitFor(() =>
      expect(screen.getByTestId('map-no-targets')).toHaveTextContent(
        'no longer kept in this tab',
      ),
    );
  });

  it('says what could not be read, shows the rest, and asks again when told to', async () => {
    vi.mocked(api.getExobiologySamplesOnMap).mockRejectedValue(
      new ApiError(503, '/api/v1/exobiology/my-samples', 'busy'),
    );
    open('/map?view=exobiology');
    await theMap();
    const trouble = await screen.findByTestId('map-view-trouble', undefined, {
      timeout: 5_000,
    });
    expect(trouble).toHaveTextContent('could not be read: your samples.');
    await waitFor(() => expect(many('passed')).toBe('4'));
    expect(many('aboard')).toBe('not known');
    expect(screen.getByTestId('map-aboard')).toHaveTextContent('not known');
    vi.mocked(api.getExobiologySamplesOnMap).mockResolvedValue(one);
    await fireEvent.click(
      within(trouble).getByRole('button', { name: 'Try again' }),
    );
    await waitFor(() => expect(many('aboard')).toBe('1'));
    expect(screen.queryByTestId('map-view-trouble')).toBeNull();
  });
});

describe('with two commanders', () => {
  it('goes by the one the site goes by, says so, and goes over to the other when picked', async () => {
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(two());
    vi.mocked(api.getExobiologySamplesOnMap).mockResolvedValue(samples);
    await auth.bootstrap();
    keepNextTargets(found, new Date(), 'F1000001');
    open('/map?view=exobiology');
    await theMap();
    await everything();
    expect(screen.getByTestId('map-goes-by')).toHaveTextContent(
      'Goes by Test Commander One',
    );
    expect(
      screen.getByText(
        'Life near Test Commander One, and what they have of it',
      ),
    ).toBeVisible();
    expect(many('lost')).toBe('2');
    expect(many('rings')).toBe('30 ly');
    expect(api.getExobiologyFlownPast).toHaveBeenLastCalledWith(
      'F1000001',
      expect.anything(),
    );
    expect(screen.queryByTestId('map-found-for')).toBeNull();
    await fireEvent.click(
      screen.getByRole('button', {
        name: /^Test Commander Two/u,
        hidden: true,
      }),
    );
    await waitFor(() => expect(many('rings')).toBe('60 ly'));
    await waitFor(() => expect(many('lost')).toBe('none'));
    expect(screen.getByTestId('map-goes-by')).toHaveTextContent(
      'Goes by Test Commander Two',
    );
    await waitFor(() =>
      expect(api.getExobiologyWhereToSell).toHaveBeenLastCalledWith(
        'F1000003',
        expect.anything(),
      ),
    );
    // The targets are the first one's, and that is said.
    expect(screen.getByTestId('map-found-for')).toHaveTextContent(
      'Found for Test Commander One.',
    );
  });
});

describe('on a phone', () => {
  it('has the keys of the views over the map, and its key and list one press away', async () => {
    phone = true;
    hand();
    open('/map?buy=targets');
    const map = await theMap();
    expect(tools()).not.toBeVisible();
    const keys = screen.getByRole('group', { name: 'What the map is for now' });
    expect(within(keys).getByText('Exobiology')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await fireEvent.click(key('Key and list'));
    expect(address()).toBe('/map?buy=targets');
    await waitFor(() => expect(tools()).toBeVisible());
    await everything();
    // What is done with starts off: there is little room.
    expect(sign('sold')).toHaveAttribute('aria-checked', 'false');
    await fireEvent.click(next()[0].querySelector('[data-map-pick]')!);
    expect(tools()).not.toBeVisible();
    expect(map.getSelection()?.name).toBe(found.stops[0].system.name);
  });
});
