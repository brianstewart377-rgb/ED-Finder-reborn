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
import { queryClient } from '$lib/api/query';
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
  fakeMaps,
  resetFakeMaps,
  type FakeMap,
} from '$lib/galaxy-map/fake-almanac';
import { forgetMapLeftAt } from '$lib/galaxy-map/left-at';
import { mapPanel } from '$lib/persistence/stores';
import flownPast from '../../../../cypress/fixtures/journeys/exobiology-flown-past.json';
import samplesOnMap from '../../../../cypress/fixtures/journeys/exobiology-my-samples-on-map.json';
import nearEtaCarinae from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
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
vi.mock('@elite-dangerous-almanac/galaxy-map/nebulae', () => ({ nebulae: {} }));
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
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
    '/map?system=10477373803',
    '/map?log=latest',
    '/map?buy=123',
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

  it.each(['/map?system=10477373803', '/map?buy=123'])(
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
    expect(card).toHaveTextContent('Target 5: Planets D 4 and D 6');
    expect(card).toHaveTextContent(
      'Lost when you died, and there to be taken again: Stratum Tectonicas on planet D 4, 95 M',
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
