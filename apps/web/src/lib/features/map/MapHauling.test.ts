// The Map page's Hauling view: what it asks the site and in which order, what it opens
// on, and what it says with little to show. What has which sign is hauling-view.test.ts's.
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
import { forgetKeptResults } from '$lib/features/explore/kept-results';
import {
  forgetStations,
  keepStations,
  reloadStations,
} from '$lib/features/haul/kept-stations';
import type { BringTo, StationToBuyAt } from '$lib/galaxy-map/where-to-buy';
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
import { buildMarks } from '$lib/features/haul/build-marks';
import HaulBoard from '$lib/features/haul/HaulBoardTestHost.svelte';
import { tableFor } from '$lib/features/haul/haul';
import {
  FACILITIES,
  STEPS,
  cargoFigures,
  planRecord,
} from '$lib/features/haul/__fixtures__/plans';
import evaluated from '../plan/__fixtures__/plan-evaluate-real.json';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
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
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  getHaulPace: vi.fn(),
  listV3PlanBodies: vi.fn(),
  getPluginKeys: vi.fn(),
  getCarrierLink: vi.fn(),
  getPlanCargoFigures: vi.fn(),
  getV3PlanCatalogue: vi.fn(),
  getSystemPlace: vi.fn(),
  getCatalogueViewportSystems: vi.fn(),
  getCommanderTravelHeatmap: vi.fn(),
  getCommanderJournalSummary: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulColonies: vi.fn(),
  getHaul: vi.fn(),
  getHaulSellersOfGoods: vi.fn(),
  getHaulSellersTogether: vi.fn(),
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

const HAULING = '/map?view=hauling';
const ONE = { journal_fid: 'F1000011', commander_name: 'Test Commander One' };
const TWO = { journal_fid: 'F1000013', commander_name: 'Test Commander Two' };
const later = (minutes: number) =>
  new Date(Date.now() + minutes * 60_000).toISOString();
const PLACES: Record<string, { x: number; y: number; z: number }> = {
  '2037701937507': { x: -4.47, y: 11, z: -82.72 },
  '1109989017963': { x: -33.66, y: 72.47, z: -20.66 },
  '77': { x: 20, y: 5, z: 12 },
};
/** Two real stations, with made-up tonnes. */
const STATIONS: StationToBuyAt[] = [
  {
    market: 1,
    name: 'Davy Terminal',
    id64: '2037701937507',
    system: 'Deriv-Dar',
    goods: [{ name: 'CMM Composite', tonnes: 3_868, short: false }],
  },
  {
    market: 2,
    name: 'Crosby Agricultural Hub',
    id64: '1109989017963',
    system: 'Alioth',
    goods: [{ name: 'Water', tonnes: 996, short: false }],
  },
].map((one, n) => ({
  distanceLy: 10,
  arrivalLs: 412,
  pad: 'L',
  updatedAt: later(-180),
  old: false,
  stop: n + 1,
  enoughOf: null,
  ...one,
}));
/** What Show on map in Haul does. */
const hand = (
  stations = STATIONS,
  shopper?: string,
  then?: readonly BringTo[],
) =>
  keepStations('account-a', 'load', {
    searchedAt: later(-30),
    changed: false,
    marketsAsOf: null,
    withinLy: 150,
    build: null,
    from: null,
    goods: 2,
    left: [],
    stations,
    places: PLACES,
    ...(shopper ? { shopper } : {}),
    ...(then ? { then } : {}),
  });
const sent = (
  done = 0,
  { minutes = -10, commander = ONE.journal_fid, stations = STATIONS } = {},
) =>
  vi.mocked(api.getMyRoute).mockResolvedValue({
    commanders: [ONE, TWO],
    routes: [
      {
        route_id: 'sent',
        commander,
        kind: 'buying',
        done,
        sent_at: later(minutes),
        stops: stations.map((one) => ({
          system_id64: one.id64,
          system: one.system,
          market_id: one.market,
          station: one.name,
          arrival_ls: 412,
          goods: one.goods.map(({ name, tonnes }) => ({
            symbol: name,
            name,
            tonnes,
          })),
        })),
      },
    ],
  });
const needs = (left_t: number, symbol = 'steel') => ({
  goods: left_t
    ? [
        {
          symbol,
          name: symbol,
          required: left_t * 2,
          provided: left_t,
          left: left_t,
          to_buy: left_t,
        },
      ]
    : [],
  delivered: [],
  left_t,
  to_buy_t: left_t,
});
const haul: api.HaulAnswer = {
  builds: [
    {
      market_id: 9,
      read_at: later(-60),
      system_id64: '77',
      system_name: 'Test System',
      site_name: 'Test Landing',
      progress: 0.62,
      needs: needs(8_297),
    },
  ],
  together: needs(8_297),
  carriers: [
    { carrier_id: '11', counted_t: 0, aboard_t: 3_360, capacity_t: 24_660 },
  ],
};
const carriers: api.HaulCarriersAnswer = {
  ready: true,
  carriers: [
    {
      carrier_id: '11',
      callsign: 'ABC-011',
      commander_name: ONE.commander_name,
      system_id64: '77',
      system_name: 'Test System',
      seen_at: later(-20),
      place: PLACES['77'],
      jump: {
        system_id64: '1109989017963',
        system_name: 'Alioth',
        leaves_at: later(40.5),
        place: PLACES['1109989017963'],
      },
    },
  ],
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
const key = (name: string) => screen.getByRole('button', { name });
const many = (id: string) =>
  document.querySelector(`[data-map-many="${id}"]`)?.textContent;
const tools = () => document.getElementById('map-tools')!;
const next = () =>
  [...(tools().querySelector('ol.next')?.querySelectorAll('li') ?? [])].map(
    (row) => row.textContent,
  );
const toBuy = () => screen.getByTestId('map-to-buy').textContent!.trim();
const read = () => waitFor(() => expect(toBuy()).toMatch(/\d/u));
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
  theAccount.clear();
  buildMarks.show();
  mapPanel.hydrate();
  commanderShown.hydrate();
  resetFakeMaps();
  forgetMapLeftAt();
  forgetKeptResults();
  forgetStations();
  reloadStations();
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
  vi.mocked(api.getHaul).mockResolvedValue(haul);
  vi.mocked(api.getHaulCarriers).mockResolvedValue(carriers);
  vi.mocked(api.getHaulColonies).mockImplementation(async (ids = []) => ({
    claims_known: true,
    colonies: [],
    planned: ids.flatMap((id) =>
      PLACES[id]
        ? [{ system_id64: id, system_name: id, place: PLACES[id] }]
        : [],
    ),
  }));
  vi.mocked(api.getCanClaim).mockResolvedValue([]);
  vi.mocked(api.getHaulPace).mockReturnValue(new Promise(() => {}));
  vi.mocked(api.listV3PlanBodies).mockReturnValue(new Promise(() => {}));
  vi.mocked(api.getPluginKeys).mockResolvedValue([]);
  vi.mocked(api.getCarrierLink).mockReturnValue(new Promise(() => {}));
  vi.mocked(api.getSystemNotes).mockResolvedValue([]);
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
    system: { id64: '10477373803', name: 'Sol' },
    place: { x: 0, y: 0, z: 0 },
    seen_at: later(0),
    source: 'plugin',
    longest_jump: null,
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

/** Where stations are looked for: never from here. */
const LOOKS = [api.getHaulSellersOfGoods, api.getHaulSellersTogether] as const;

describe('the Hauling view', () => {
  it('is what Show on map in Haul opens, with the stops in order, the carrier and the build', async () => {
    hand();
    open('/map?buy=load');
    const map = await theMap();
    await read();
    expect(key('Hauling')).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByRole('link', { name: 'Back to Where to buy' }),
    ).toHaveAttribute('href', '/build/haul?buy=load');
    expect(screen.getByText('4,864 t to buy in 2 stops')).toBeVisible();
    expect(toBuy()).toBe('4,864 t');
    expect(screen.getByTestId('map-leaves-in')).toHaveTextContent('41 min');
    expect(next()).toEqual([
      expect.stringMatching(/1 *Davy Terminal.*Deriv-Dar · 412 ls.*3,868 t/u),
      expect.stringMatching(/2 *Crosby Agricultural Hub.*Alioth.*996 t/u),
    ]);
    // The key beside a stop copies its system, which is what the game asks for.
    expect(screen.getByRole('button', { name: 'Copy Alioth' })).toBeVisible();
    expect(['stop', 'carrier', 'waiting'].map(many)).toEqual([
      '2 stops',
      '1',
      '1',
    ]);
    expect([...map.systems.values()].map(({ name }) => name)).toEqual(
      expect.arrayContaining(['Deriv-Dar', 'Alioth', 'Test System', 'Sol']),
    );
    expect(map.flights).toHaveLength(1);
    for (const look of LOOKS) expect(look).not.toHaveBeenCalled();
    expect((await axe.run(tools())).violations).toEqual([]);
  });

  it('keeps all of the layers for that search one press away', async () => {
    hand();
    open('/map?buy=load');
    await theMap();
    await read();
    await fireEvent.click(key('All layers'));
    expect(`${mockedPage.url.pathname}${mockedPage.url.search}`).toBe(
      '/map?buy=load&view=layers',
    );
    expect(
      await screen.findByRole('list', { name: 'Fewest stops' }),
    ).toBeVisible();
    await fireEvent.click(key('Hauling'));
    await read();
    expect(next()).toHaveLength(2);
  });

  it('asks one thing after the other, where systems are only as far as it is not known', async () => {
    sent(1);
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
    const route = await api.getMyRoute();
    vi.mocked(api.getHaul).mockImplementation(slowly('builds', haul));
    vi.mocked(api.getHaulCarriers).mockImplementation(
      slowly('carriers', carriers),
    );
    vi.mocked(api.getMyRoute).mockImplementation(slowly('stops', route));
    open(HAULING);
    await theMap();
    await screen.findByTestId('map-list-from');
    expect(next()).toHaveLength(1);
    expect(order).toEqual(['builds', 'carriers', 'stops']);
    // The one that is left is where the carrier jumps to: its place is known.
    expect(api.getHaulColonies).not.toHaveBeenCalled();
    expect(screen.getByTestId('map-list-from')).toHaveTextContent(
      /^The list in EDMC of Test Commander One, sent at/u,
    );
    expect(document.querySelector('[data-map-note="stop"]')).toHaveTextContent(
      '1 of 2 shops is done.',
    );
    for (const other of [
      api.getHaulSites,
      api.getCanClaim,
      api.getJournalOnMap,
      api.getExobiologySamplesOnMap,
      ...LOOKS,
    ])
      expect(other).not.toHaveBeenCalled();
  });

  it('goes by the list that was sent after the search, and has no stop on a card that is done', async () => {
    hand();
    sent(1);
    open('/map?buy=load');
    await theMap();
    await screen.findByTestId('map-list-from');
    expect(screen.getByTestId('map-list-from')).toHaveTextContent(
      'The list in EDMC of Test Commander One',
    );
    expect(next()).toHaveLength(1);
    await fireEvent.click(
      tools().querySelector<HTMLElement>('ol.next [data-map-pick]')!,
    );
    const card = await screen.findByRole('region', { name: 'Alioth' });
    expect(card).toHaveTextContent('Crosby Agricultural Hub');
    expect(card).toHaveTextContent('Market reported');
    // Haul's own part of the card would say it a second time, as "Stop 2".
    expect(card).not.toHaveTextContent('Stop 2');
  });

  it('has no stop of the search on a card once everyone has been there', async () => {
    // Both in one system.
    const [first, second] = STATIONS;
    const { id64, system } = first;
    hand([first, { ...second, id64, system }]);
    // Only the first of them was sent: a part of what was asked for.
    sent(1, { stations: [first] });
    open('/map?buy=load');
    await theMap();
    await screen.findByTestId('map-list-from');
    await fireEvent.click(
      tools().querySelector<HTMLElement>('ol.next [data-map-pick]')!,
    );
    const card = await screen.findByRole('region', { name: 'Deriv-Dar' });
    expect(card).toHaveTextContent('Stop 2');
    expect(card).not.toHaveTextContent('Stop 1');
  });

  it('ends the list with where the goods go, and says of what it is to buy', async () => {
    hand(STATIONS, undefined, [
      { id64: '77', name: 'Test System', market: 11, station: 'ABC-011' },
    ]);
    open('/map?buy=load');
    await theMap();
    await read();
    expect(next()).toHaveLength(3);
    // The carrier is about to jump: it is where it goes by then.
    expect(next().at(-1)).toMatch(
      /Then to ABC-011 *in Alioth after \d\d:\d\d/u,
    );
    expect(toBuy()).toBe('4,864 t');
    expect(screen.getByText('To buy on this list')).toBeVisible();
    expect(screen.queryByText('Still to buy')).toBeNull();
  });

  it('begins where the one is that the search was made for, and says who', async () => {
    const seen = (one: typeof ONE, id64: string, name: string, x: number) => ({
      place: { x, y: 0, z: 0 },
      system: { id64, name },
      seen_at: later(-5),
      source: 'plugin' as const,
      longest_jump: null,
      ...one,
    });
    const one = seen(ONE, '10477373803', 'Sol', 0);
    const two = seen(TWO, '78', 'Place Of Two', -30);
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
      ...one,
      commanders: [one, two].map(({ commander_name, ...rest }) => ({
        ...rest,
        commander: commander_name,
      })),
    } as never);
    hand(STATIONS, TWO.journal_fid);
    open('/map?buy=load');
    const map = await theMap();
    await read();
    expect(screen.getByTestId('map-goes-by')).toHaveTextContent(
      /Goes by Test Commander One.*These stops are for Test Commander Two: the way begins where that commander was last seen\./u,
    );
    expect(screen.getByTestId('map-list-from')).toHaveTextContent(
      'Your search in Haul for Test Commander Two at',
    );
    expect(document.querySelector('[data-map-note="round"]')).toHaveTextContent(
      'It begins where Test Commander Two was last seen.',
    );
    expect([...map.systems.values()].map(({ name }) => name)).toContain(
      'Place Of Two',
    );
  });

  it('looks up where a stop is that was sent to EDMC from another tab or PC', async () => {
    sent();
    open(HAULING);
    await theMap();
    await waitFor(() => expect(next()).toHaveLength(2));
    await waitFor(() =>
      expect(api.getHaulColonies).toHaveBeenCalledExactlyOnceWith(
        ['2037701937507'],
        expect.anything(),
      ),
    );
    await waitFor(() =>
      expect(document.querySelector('[data-map-note="stop"]')).toBeNull(),
    );
  });

  it('asks nothing of it while another part of the map is open', async () => {
    hand();
    open('/map?buy=load&view=layers');
    await theMap();
    await screen.findByRole('list', { name: 'Fewest stops' });
    expect(api.getHaul).not.toHaveBeenCalled();
  });

  it('says on a card what there is to buy, and asks once whether it can be claimed', async () => {
    hand();
    open('/map?buy=load');
    await theMap();
    await read();
    vi.mocked(api.getCanClaim).mockImplementation(
      (_, signal) =>
        new Promise((_done, stop) =>
          // As a question to the site is: no longer waited for, it is over.
          signal?.addEventListener('abort', () => stop(new Error('stopped'))),
        ),
    );
    await fireEvent.click(
      tools().querySelector<HTMLElement>('ol.next [data-map-pick]')!,
    );
    const card = await screen.findByRole('region', { name: 'Deriv-Dar' });
    expect(card).toHaveTextContent('Stop 1');
    expect(card).toHaveTextContent('CMM Composite');
    await waitFor(() => expect(api.getCanClaim).toHaveBeenCalled());
    // The plugin sends a new list meanwhile: the map is worked out anew.
    vi.mocked(api.getHaul).mockResolvedValue({
      ...haul,
      builds: [{ ...haul.builds[0], needs: needs(7_000) }],
    });
    await queryClient.refetchQueries({
      queryKey: queryKeys.haulNow('account-a'),
    });
    await waitFor(() => expect(api.getHaul).toHaveBeenCalledTimes(2));
    await new Promise((done) => setTimeout(done, 50));
    expect(api.getCanClaim).toHaveBeenCalledOnce();
  });

  it('says on a card what a carrier has free and where it goes, and what the build there needs', async () => {
    hand();
    open('/map?buy=load');
    await theMap();
    await read();
    await fireEvent.click(screen.getByText('Every carrier and build'));
    await fireEvent.click(
      tools().querySelector<HTMLElement>('.all [data-map-pick="77"]')!,
    );
    const card = await screen.findByRole('region', { name: 'Test System' });
    expect(card).toHaveTextContent('Test Landing');
    expect(card).toHaveTextContent('8,297 t to bring');
    expect(card).toHaveTextContent('62%');
    expect(card).toHaveTextContent('ABC-011, Test Commander One');
    expect(card).toHaveTextContent('21,300 t free');
    expect(card).toHaveTextContent(/Leaves for Alioth in 41 min/u);
    expect(within(card).getByRole('link', { name: 'Haul' })).toBeVisible();
    expect((await axe.run(card)).violations).toEqual([]);
  });

  it('is what the map opens on once it was used last', async () => {
    open('/map?view=layers');
    await theMap();
    await fireEvent.click(key('Hauling'));
    cleanup();
    open('/map');
    await theMap(1);
    await waitFor(() =>
      expect(key('Hauling')).toHaveAttribute('aria-pressed', 'true'),
    );
  });
});

describe('the same builds and the same figure as Haul', () => {
  const ELSEWHERE = '1109989017963';
  /** Haul opens on the system of the build that was read last, and shows that one's
   * tick boxes alone. So it is said here which that is: with the time asked for once
   * for each build, a millisecond in between was enough for it to be the other one. */
  const READ: Record<string, string> = {
    '77': later(-60),
    [ELSEWHERE]: later(-90),
  };
  const site = (
    market_id: number,
    system_id64: string,
    left: number,
    symbol: string,
  ): api.HaulBuild => ({
    market_id,
    read_at: READ[system_id64],
    system_id64,
    system_name: `Test System ${system_id64}`,
    site_name: `Test Site ${market_id}`,
    progress: 0.5,
    // 100 t of each good are on the carrier. They are taken off once, however many
    // builds wait for it.
    needs: {
      ...needs(left, symbol),
      goods: needs(left, symbol).goods.map((good) => ({
        ...good,
        carrier: 100,
        to_buy: left - 100,
      })),
      to_buy_t: left - 100,
    },
  });
  /** In each of two systems one that is ticked and one that is not, and the ones that
   * are not are far the largest. */
  const builds = [
    site(21, '77', 700, 'steel'),
    site(22, '77', 200_000, 'titanium'),
    site(23, ELSEWHERE, 1_300, 'steel'),
    site(24, ELSEWHERE, 300_000, 'copper'),
  ];
  const ticks = (off: readonly number[]) => {
    theAccount.has['account-a'] = {
      build: Object.fromEntries(off.map((id) => [String(id), 'off'])),
    } as never;
  };
  /** As the site does: it adds up those it is asked for, and all where it is not told. */
  function theSiteHas(more: Partial<api.HaulAnswer> = {}): void {
    vi.mocked(api.getHaul).mockImplementation(async (_, asked) => ({
      ...haul,
      builds,
      together: tableFor(
        builds.filter(({ market_id }) => asked?.includes(market_id) ?? true),
        null,
      ),
      ...more,
    }));
  }
  const figure = async () => {
    await waitFor(() => expect(toBuy()).toMatch(/\d/u));
    return toBuy();
  };
  const haulSays = async () => {
    cleanup();
    await auth.bootstrap();
    render(HaulBoard, {});
    return (await screen.findByTestId('haul-buy-total')).textContent!.trim();
  };

  it('is of what is ticked in both systems, where Haul was never open in this browser', async () => {
    theSiteHas();
    ticks([22, 24]);
    theAccount.takes = 500;
    open(HAULING);
    await theMap();
    await waitFor(() => expect(many('carrier')).toBe('1'));
    // The ticks are still on their way: it does not say what all of them would be.
    expect(toBuy()).toBe('…');
    expect(many('waiting')).toBe('…');
    expect(await figure()).toBe('1,900 t');
    expect(many('waiting')).toBe('2');
    await fireEvent.click(screen.getByText('Every carrier and build'));
    const all = screen.getByTestId('map-all-signs');
    expect(all).toHaveTextContent('700 t');
    expect(all).toHaveTextContent('1,300 t');
    expect(all).not.toHaveTextContent('200,');
    expect(all).not.toHaveTextContent('300,');
    expect(await haulSays()).toBe('1,900 t');
  });

  it('is the same once Haul has been open, and after another tick there', async () => {
    theSiteHas();
    ticks([22, 24]);
    expect(await haulSays()).toBe('1,900 t');
    await fireEvent.click(screen.getByTestId('haul-count-21'));
    await waitFor(() =>
      expect(screen.getByTestId('haul-buy-total')).toHaveTextContent('1,200 t'),
    );
    cleanup();
    open(HAULING);
    await theMap();
    expect(await figure()).toBe('1,200 t');
    expect(many('waiting')).toBe('1');
  });

  it('has a build that was put back in the list, as Haul has', async () => {
    const back = site(25, '77', 50, 'steel');
    theSiteHas({ finished: [back] as never });
    ticks([22, 24]);
    theAccount.has['account-a'].finished = { '25': 'put_back' } as never;
    open(HAULING);
    await theMap();
    expect(await figure()).toBe('1,950 t');
    expect(many('waiting')).toBe('3');
  });

  it('has a step that is ticked and only planned, as Haul has, and asks for plans only then', async () => {
    theSiteHas();
    ticks([22, 24]);
    const record = planRecord(STEPS, '77', 'Test System 77');
    colonyProjects.set({
      version: 3,
      state: { projects: { [record.id]: record } },
    });
    vi.mocked(api.getHaulSites).mockResolvedValue({
      sites: [],
      claims: [],
      my_commanders: [],
    });
    vi.mocked(api.getV3PlanCatalogue).mockResolvedValue({
      rulebook_release: '',
      facilities: FACILITIES,
    });
    vi.mocked(api.getPlanCargoFigures).mockResolvedValue(cargoFigures());
    open(HAULING);
    await theMap();
    expect(await figure()).toBe('1,900 t');
    expect(api.getPlanCargoFigures).not.toHaveBeenCalled();
    cleanup();

    const step = evaluated.answer.cargo.sites[0].site_id;
    theAccount.has['account-a'].planned = { [step]: 'on' } as never;
    queryClient.clear();
    open(HAULING);
    await theMap(1);
    await waitFor(() => expect(many('waiting')).toBe('3'));
    const said = await figure();
    expect(said).not.toBe('1,900 t');
    expect(await haulSays()).toBe(said);
  });

  it('says that it is not known where the ticks could not be read', async () => {
    theSiteHas();
    theAccount.reachable = false;
    open(HAULING);
    await theMap();
    expect(await screen.findByTestId('map-view-trouble')).toHaveTextContent(
      'Just now this could not be read: which builds you ticked.',
    );
    expect(toBuy()).toBe('not known');
    expect(many('waiting')).toBe('not known');
    theAccount.reachable = true;
    ticks([22, 24]);
    await fireEvent.click(key('Try again'));
    expect(await figure()).toBe('1,900 t');
  });
});

describe('with little to show', () => {
  it('has the way to Haul where no stops are kept or sent', async () => {
    open(HAULING);
    await theMap();
    expect(await screen.findByTestId('map-no-stops')).toHaveTextContent(
      'No stops yet',
    );
    expect(screen.getByRole('link', { name: 'Where to buy' })).toHaveAttribute(
      'href',
      '/build/haul',
    );
    // What the builds need is known all the same: it is the figure that Haul has.
    expect(screen.getByText('Still to buy')).toBeVisible();
    expect(toBuy()).toBe('8,297 t');
    expect(many('stop')).toBe('none');
  });

  it('says so of a search that the tab no longer has, and goes to that one in Haul', async () => {
    open('/map?buy=load');
    await theMap();
    expect(await screen.findByTestId('map-no-stops')).toHaveTextContent(
      'no longer kept in this tab',
    );
    expect(screen.getByRole('link', { name: 'Where to buy' })).toHaveAttribute(
      'href',
      '/build/haul?buy=load',
    );
  });

  it('says so when all the stops are done', async () => {
    sent(2);
    open(HAULING);
    await theMap();
    expect(await screen.findByTestId('map-no-stops')).toHaveTextContent(
      '2 shops done: nothing is left to buy on this list.',
    );
  });

  it('tells a new member what brings their hauling here', async () => {
    vi.mocked(api.getHaul).mockResolvedValue({
      builds: [],
      together: needs(0),
    });
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [],
    });
    open(HAULING);
    await theMap();
    expect(await screen.findByTestId('map-nothing-to-haul')).toHaveTextContent(
      'Dock at a construction site of yours',
    );
  });

  it('asks a visitor to sign in, and the site for nothing', async () => {
    signedIn(false);
    open(HAULING);
    await theMap();
    await screen.findByTestId('map-view-signed-out');
    for (const call of [
      api.getHaul,
      api.getHaulCarriers,
      api.getMyRoute,
      api.getHaulColonies,
    ])
      expect(call).not.toHaveBeenCalled();
    expect((await axe.run(tools())).violations).toEqual([]);
  });

  it('says what could not be read, shows the rest, and asks again when told to', async () => {
    hand();
    vi.mocked(api.getHaul).mockRejectedValue(new ApiError(503, '', null));
    open('/map?buy=load');
    await theMap();
    await read();
    expect(screen.getByTestId('map-view-trouble')).toHaveTextContent(
      'Just now this could not be read: your builds.',
    );
    expect(many('waiting')).toBe('not known');
    expect(many('carrier')).toBe('1');
    expect(next()).toHaveLength(2);
    vi.mocked(api.getHaul).mockResolvedValue(haul);
    await fireEvent.click(key('Try again'));
    await waitFor(() => expect(many('waiting')).toBe('1'));
    expect(screen.queryByTestId('map-view-trouble')).toBeNull();
  });
});

describe('on a phone', () => {
  it('has the four keys over the map’s foot', async () => {
    phone = true;
    hand();
    open('/map?buy=load');
    await theMap();
    expect(
      [...document.querySelectorAll('.on-phone [data-map-view]')].map(
        (one) => one.textContent,
      ),
    ).toEqual(['Exobiology', 'Exploring', 'Colonies', 'Hauling']);
  });
});
