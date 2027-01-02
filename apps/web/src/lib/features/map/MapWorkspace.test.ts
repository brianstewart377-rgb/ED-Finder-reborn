import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { tick } from 'svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import { queryClient, queryKeys } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import {
  recorded,
  SOL as SOL_REFERENCE,
} from '$lib/features/explore/economy-fixtures';
import { jumpsText } from '$lib/features/exobiology/exobiology';
import {
  forgetTargets,
  keepTargets,
  keptTargets,
  reloadTargets,
} from '$lib/features/exobiology/kept-targets';
import { forgetKeptResults } from '$lib/features/explore/kept-results';
import {
  forgetStations,
  keepStations,
  reloadStations,
} from '$lib/features/haul/kept-stations';
import {
  failNextMap,
  FAKE_HOME,
  fakeMaps,
  resetFakeMaps,
  type FakeMap,
} from '$lib/galaxy-map/fake-almanac';
import solBox from '$lib/galaxy-map/fixtures/map-systems-sol-box.json';
import {
  MAP_LAYER_GROUPS,
  MAP_LAYERS,
  MAP_LOOKS,
  type MapLayer,
} from '$lib/galaxy-map/layers';
import { whereToBuyFrom } from '$lib/galaxy-map/where-to-buy';
import { forgetMapLeftAt } from '$lib/galaxy-map/left-at';
import { CLAIM_STATES } from '$lib/features/claims/fixtures';
import { emptyPlan, plannerToRecord } from '$lib/features/plan/model';
import { colonyProjects } from '$lib/persistence/stores';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import exoTargets from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import told from '../../../../cypress/fixtures/journeys/haul/where-to-buy.json';
import FindAndMapTestHost from './FindAndMapTestHost.svelte';

// Find and the Map tab together, as the site runs them: the real pages, one
// at a time by the address. The network and the map's graphics are stood in
// for; Find's answers and the stars around Sol are the live site's.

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
vi.mock('@elite-dangerous-almanac/galaxy-map/nebulae', () => ({
  nebulae: {},
}));
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  autocompleteSystems: vi.fn(),
  findByEconomy: vi.fn(),
  getSystemPlace: vi.fn(),
  getSystemSummary: vi.fn(),
  getCatalogueViewportSystems: vi.fn(),
  getCommanderTravelHeatmap: vi.fn(),
  getCommanderJournalSummary: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulColonies: vi.fn(),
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
  sendMyRoute: vi.fn(),
}));

const ANSWER = recorded('refinery-near-sol');
const ROWS = ANSWER.results;
const THIRD = ROWS[2];
const SOL = { id64: SOL_REFERENCE.id64, name: 'Sol', x: 0, y: 0, z: 0 };
const NEAR_SOL = `/find?page_size=10&by=economy&economy=Refinery&near=${SOL.id64}`;
// The live site's real answer for the 30 ly box around Sol on 13 Nov 2026
// (see the fixture's own note), as the API client hands it on.
const SOL_BOX: api.CatalogueViewportResponse = {
  systems: solBox.response.systems.map((system) => ({
    id64: parseId64(String(system.id64)),
    name: system.name,
    x: system.x,
    y: system.y,
    z: system.z,
    mainStarClass: system.main_star_class,
    populated: system.populated,
  })),
  truncated: false,
};
const ALPHA = SOL_BOX.systems.find((one) => one.name === 'Alpha Centauri')!;

const at = (row: api.ExploreSystem): [number, number, number] => [
  row.coords!.x!,
  row.coords!.y!,
  row.coords!.z!,
];
const detail = (
  system: { id64: string; name: string } & Record<
    'x' | 'y' | 'z',
    number | null
  >,
) =>
  ({
    ...system,
    id64: parseId64(system.id64),
    lifecycleState: 'ACTIVE',
    sourceBodyCount: null,
    loadedBodyCount: 0,
    sourceUpdatedAt: null,
    bodies: [],
    stations: [],
  }) as api.SystemDetail;

let phone = false;
type Entry = { url: URL; state: App.PageState };
let entries: Entry[] = [];
let entry = 0;

/** Open the site at an address, with a history behind it as a browser has. */
function open(path: string, state: App.PageState = {}) {
  entries = [{ url: new URL(path, 'http://localhost'), state }];
  entry = 0;
  mockedGoto.mockImplementation(
    async (destination: string | URL, options = {}) => {
      const next = {
        url: new URL(destination, mockedPage.url),
        state: options.state ?? {},
      };
      if (options.replaceState) entries[entry] = next;
      else entries = [...entries.slice(0, ++entry), next];
      mockedPage.state = next.state;
      mockedPage.url = next.url;
    },
  );
  return render(FindAndMapTestHost, {
    path,
    installPage(model) {
      model.state = state;
      Object.defineProperties(mockedPage, {
        url: {
          configurable: true,
          get: () => model.url,
          set: (url: URL) => (model.url = url),
        },
        state: {
          configurable: true,
          get: () => model.state,
          set: (next: App.PageState) => (model.state = next),
        },
      });
    },
  });
}

/** The browser's own Back. */
function back(): void {
  entry -= 1;
  mockedPage.state = entries[entry].state;
  mockedPage.url = entries[entry].url;
}

async function theMap(nth = 0): Promise<FakeMap> {
  await waitFor(() =>
    expect(document.querySelector('[data-galaxy-map="ready"]')).not.toBeNull(),
  );
  await waitFor(() => expect(fakeMaps.length).toBeGreaterThan(nth));
  return fakeMaps[nth];
}
/** Who the site will say is signed in, once the page asks. */
function aMember(account_id = 'account-a'): void {
  vi.mocked(api.getAuthSession).mockResolvedValue({
    authenticated: true,
    user: { account_id, commander_name: 'CMDR Test', is_owner: false },
  });
}
async function signIn(account_id?: string): Promise<void> {
  aMember(account_id);
  await auth.bootstrap();
}
async function signOut(): Promise<void> {
  vi.mocked(api.getAuthSession).mockResolvedValue({
    authenticated: false,
    user: null,
  });
  await auth.bootstrap();
}
const card = (name: string) => screen.findByRole('region', { name });
const tools = () => document.getElementById('map-tools')!;
const layer = (name: string) => screen.getByRole('switch', { name });
/** The arrow before a layer's name, which opens the rest of it. */
const detailsOf = (name: string) =>
  screen.getByRole('button', { name: `Details of ${name}` });
const group = (name: RegExp) => screen.getByRole('button', { name });
const address = () => `${mockedPage.url.pathname}${mockedPage.url.search}`;
const results = () => screen.findByRole('list', { name: 'System results' });
const line = (list: HTMLElement, row: api.ExploreSystem) =>
  list.querySelector<HTMLElement>(`[data-system-result="${row.id64}"]`)!;

beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
  localStorage.clear();
  sessionStorage.clear();
  resetFakeMaps();
  forgetMapLeftAt();
  forgetKeptResults();
  forgetStations();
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
  vi.stubGlobal('scrollTo', vi.fn());
  vi.mocked(api.findByEconomy).mockResolvedValue(ANSWER);
  vi.mocked(api.autocompleteSystems).mockResolvedValue({ results: [] });
  vi.mocked(api.getSystemPlace).mockResolvedValue(detail(SOL));
  vi.mocked(api.getSystemSummary).mockResolvedValue({
    name: 'Sol',
    loadedBodyCount: 40,
    sourceBodyCount: 40,
  });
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
  vi.mocked(api.getHaulColonies).mockResolvedValue({
    colonies: [],
    claims_known: false,
    planned: [],
  });
  vi.mocked(api.getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [],
  });
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({});
  // What a card asks: nothing is known there (MapViews.test.ts has the rest).
  vi.mocked(api.getExobiologySystem).mockRejectedValue(
    new api.ApiError(404, '', null),
  );
  vi.mocked(api.getSystemFirsts).mockRejectedValue(
    new api.ApiError(503, '', null),
  );
  vi.mocked(api.getSystemsHistory).mockResolvedValue({
    systems: [],
    bodies_on_record: {},
  });
  vi.mocked(api.getSystemNotes).mockResolvedValue([]);
  vi.mocked(api.getMyRoute).mockResolvedValue(undefined);
  vi.mocked(api.getAuthSession).mockResolvedValue({
    authenticated: false,
    user: null,
  });
  vi.mocked(api.getCanClaim).mockReturnValue(new Promise(() => {}));
});

afterEach(async () => {
  cleanup();
  await signOut();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Find’s results on the map, and back', () => {
  async function findOpen(): Promise<HTMLElement> {
    open(NEAR_SOL, { anchor: SOL });
    const list = await results();
    await waitFor(() =>
      expect(within(list).getAllByRole('listitem')).toHaveLength(10),
    );
    return list;
  }
  const showThird = async (list: HTMLElement) =>
    fireEvent.click(
      within(line(list, THIRD)).getByRole('link', { name: /^Show on map/ }),
    );

  it('shows the same results on the map with the one asked for picked', async () => {
    await showThird(await findOpen());
    await waitFor(() => expect(address()).toBe(`/map?system=${THIRD.id64}`));
    const map = await theMap();
    // Every row, in Find's order, and the one asked for flown to and picked.
    await waitFor(() =>
      expect(map.namesIn("Find's results")).toEqual(
        ROWS.map((row) => row.name),
      ),
    );
    expect(map.flights.at(-1)!.target).toEqual({
      cursor: at(THIRD),
      distance: 70,
      pitch: 35,
    });
    expect(map.getSelection()?.id64).toBe(THIRD.id64);
    const picked = await card(THIRD.name!);
    expect(picked).toHaveTextContent('Number 3 on the page of results');
    // Find says how far it is from Sol, and so does the card.
    expect(picked).toHaveTextContent(
      `${THIRD.distance!.toFixed(2)} ly from Sol`,
    );
    expect(tools()).toHaveTextContent('10 systems · Refinery near Sol');
    // Where it is came with it.
    expect(api.getSystemPlace).not.toHaveBeenCalled();
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
  });

  it('shows a row pressed while the next search is still loading', async () => {
    const list = await findOpen();
    let finish!: (answer: api.EconomyFindResponse) => void;
    vi.mocked(api.findByEconomy).mockImplementation(
      () => new Promise((resolve) => (finish = resolve)),
    );
    await fireEvent.change(screen.getByRole('combobox', { name: 'Economy' }), {
      target: { value: 'Agriculture' },
    });
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(2));
    // The address is on its way when the new answer comes, without the row.
    const arrive = mockedGoto.getMockImplementation()!;
    mockedGoto.mockImplementationOnce(async (...args) => {
      await arrive(...args);
      const next = recorded('agriculture-near-sol');
      finish({
        ...next,
        results: next.results.filter((row) => row.id64 !== THIRD.id64),
      });
      await waitFor(() => expect(line(list, THIRD)).toBeNull());
    });
    await showThird(list);
    const map = await theMap();
    await waitFor(() => expect(map.getSelection()?.id64).toBe(THIRD.id64));
    await card(THIRD.name!);
    expect(api.getSystemPlace).not.toHaveBeenCalled();
  });

  it('shows them all in one view, with none picked', async () => {
    await findOpen();
    await fireEvent.click(
      screen.getByRole('link', { name: 'Show all on map' }),
    );
    await waitFor(() => expect(address()).toBe('/map?view=layers'));
    const map = await theMap();
    await waitFor(() => expect(map.flights).toHaveLength(1));
    expect(map.getSelection()).toBeNull();
    // Every result is inside the view flown to: a ball that fits a 60 degree
    // view is no more than half as far across as the camera is away.
    const { cursor, distance } = map.flights[0].target;
    for (const row of ROWS) {
      const [x, y, z] = at(row);
      expect(
        Math.hypot(x - cursor![0], y - cursor![1], z - cursor![2]) * 2,
      ).toBeLessThanOrEqual(distance!);
    }
  });

  it('Back to results is the list just as it was, with nothing asked for again', async () => {
    const list = await findOpen();
    // The page scrolled.
    const before = list.textContent;
    vi.stubGlobal('scrollY', 256);
    await showThird(list);
    await theMap();
    // The player looks at another of them meanwhile.
    fakeMaps[0].playerSelects(ROWS[5].id64);

    await fireEvent.click(
      screen.getByRole('link', { name: 'Back to results' }),
    );
    const again = await results();
    expect(address()).toBe(
      NEAR_SOL.replace('?page_size=10', `?page_size=10&selected=${THIRD.id64}`),
    );
    expect(mockedPage.state.anchor).toEqual(SOL);
    expect(again.textContent).toBe(before);
    expect(window.scrollTo).toHaveBeenCalledWith(0, 256);
    expect(line(again, THIRD)).toHaveClass('selected');
    // The list, and nothing over it.
    expect(screen.queryByRole('dialog')).toBeNull();
    // The keyboard is on the link that was pressed.
    await waitFor(() =>
      expect(
        within(line(again, THIRD)).getByRole('link', { name: /^Show on map/ }),
      ).toHaveFocus(),
    );
    await tick();
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
    expect(api.getSystemPlace).not.toHaveBeenCalled();
  });

  it('the browser’s own Back brings the same list back', async () => {
    const list = await findOpen();
    vi.stubGlobal('scrollY', 128);
    await showThird(list);
    await theMap();
    back();
    const again = await results();
    expect(within(again).getAllByRole('listitem')).toHaveLength(10);
    expect(window.scrollTo).toHaveBeenCalledWith(0, 128);
    expect(line(again, THIRD)).toHaveClass('selected');
    expect(api.findByEconomy).toHaveBeenCalledTimes(1);
  });

  it('a reload of the map keeps the results and the way back', async () => {
    const list = await findOpen();
    vi.stubGlobal('scrollY', 256);
    await showThird(list);
    await theMap();
    // The page is loaded afresh: only the tab's own storage is left.
    cleanup();
    queryClient.clear();
    forgetKeptResults();
    resetFakeMaps();
    open(`/map?system=${THIRD.id64}`);
    const map = await theMap();
    await waitFor(() => expect(map.namesIn("Find's results")).toHaveLength(10));
    expect(map.getSelection()?.id64).toBe(THIRD.id64);

    await fireEvent.click(
      screen.getByRole('link', { name: 'Back to results' }),
    );
    const again = await results();
    // The rows were not in memory any more, so they are asked for; the place
    // on the page waits for them.
    await waitFor(() =>
      expect(within(again).getAllByRole('listitem')).toHaveLength(10),
    );
    await waitFor(() => expect(window.scrollTo).toHaveBeenCalledWith(0, 256));
    expect(api.findByEconomy).toHaveBeenCalledTimes(2);
  });

  it('Map in the menu after a search shows that search’s results', async () => {
    await findOpen();
    await mockedGoto('/map');
    const map = await theMap();
    await waitFor(() => expect(map.namesIn("Find's results")).toHaveLength(10));
    expect(
      screen.getByRole('link', { name: 'Back to results' }),
    ).toBeInTheDocument();
  });

  it('shows the results when asked to, though their layer was left off', async () => {
    localStorage.setItem(
      PERSISTENCE_KEYS.mapLayers,
      '{"version":1,"density":true,"journeys":false,"results":false}',
    );
    await showThird(await findOpen());
    const map = await theMap();
    await waitFor(() => expect(map.namesIn("Find's results")).toHaveLength(10));
    expect(layer("Find's results")).toHaveAttribute('aria-checked', 'true');
  });

  it.each([
    'not json',
    '{}',
    '{"pathname":"//elsewhere.test/","search":"","title":"x","systems":[]}',
    '{"pathname":"/find","search":"","title":"x","systems":[{"id64":"1"}]}',
  ])(
    'opens as if there were none where the tab holds rubbish: %s',
    async (raw) => {
      sessionStorage.setItem('ed-finder:results-for-map:v1', raw);
      open('/map');
      const map = await theMap();
      expect(map.systemCount()).toBe(0);
      expect(
        screen.queryByRole('link', { name: 'Back to results' }),
      ).toBeNull();
    },
  );
});

describe('the Map tab by itself', () => {
  it('opens on the whole galaxy, and says how to start', async () => {
    open('/map');
    const map = await theMap();
    expect(map.flights).toHaveLength(0);
    expect(map.getView()).toEqual(FAKE_HOME);
    expect(screen.getByRole('link', { name: 'Map' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(
      screen.getByRole('heading', { level: 1, name: 'Map' }),
    ).toBeVisible();
    expect(tools()).toHaveTextContent('Search in Find first');
    expect(screen.queryByRole('link', { name: 'Back to results' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'All results' })).toBeNull();
    expect(api.getSystemPlace).not.toHaveBeenCalled();
    expect(api.getCatalogueViewportSystems).not.toHaveBeenCalled();
  });

  it('opens on the system in its address, with the real stars within 15 ly', async () => {
    vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue(SOL_BOX);
    open(`/map?system=${SOL.id64}`);
    const map = await theMap();
    await waitFor(() => expect(map.systemCount()).toBe(51));
    expect(map.getSelection()?.name).toBe('Sol');
    expect(api.getCatalogueViewportSystems).toHaveBeenCalledExactlyOnceWith(
      {
        minX: -15,
        maxX: 15,
        minY: -15,
        maxY: 15,
        minZ: -15,
        maxZ: 15,
        limit: 10_000,
      },
      expect.anything(),
    );
    expect(map.namesIn('G class star')).toEqual(
      expect.arrayContaining(['Sol', 'Alpha Centauri']),
    );
    expect(map.spheres).toHaveLength(1);
    expect(document.querySelector('.selection-status')).toHaveTextContent(
      'Sol and the 50 real stars within 15 ly of it.',
    );
    expect(await card('Sol')).toHaveTextContent('50 real stars within 15 ly.');
  });

  it.each([
    ['no place', null, null, null],
    ['the place our data gives for "not known"', 0, 0, 0],
  ])('never draws a system with %s', async (_what, x, y, z) => {
    vi.mocked(api.getSystemPlace).mockResolvedValue(
      detail({ id64: '42', name: 'Nowhere', x, y, z }),
    );
    open('/map?system=42');
    const map = await theMap();
    await waitFor(() =>
      expect(tools()).toHaveTextContent(
        'We do not know where Nowhere is, so it cannot be shown.',
      ),
    );
    expect(map.systemCount()).toBe(0);
    expect(map.flights).toHaveLength(0);
  });

  it.each(['?system=bad', '?system=1&system=2'])(
    'opens on the whole galaxy for an address it cannot read: %s',
    async (search) => {
      open(`/map${search}`);
      const map = await theMap();
      expect(map.flights).toHaveLength(0);
      expect(api.getSystemPlace).not.toHaveBeenCalled();
    },
  );

  it('goes to a system typed in its search box, without looking it up', async () => {
    vi.mocked(api.autocompleteSystems).mockResolvedValue({ results: [SOL] });
    open('/map');
    const map = await theMap();
    await fireEvent.input(
      screen.getByRole('combobox', { name: 'System name' }),
      { target: { value: 'Sol' } },
    );
    await fireEvent.click(await screen.findByRole('option', { name: 'Sol' }));
    await waitFor(() => expect(map.getSelection()?.name).toBe('Sol'));
    expect(address()).toBe(`/map?system=${SOL.id64}`);
    expect(map.flights).toHaveLength(1);
    expect(api.getSystemPlace).not.toHaveBeenCalled();
  });

  it('opens where it was left when the visitor comes back to the same system', async () => {
    open(`/map?system=${SOL.id64}`);
    const first = await theMap();
    await waitFor(() => expect(first.flights).toHaveLength(1));
    first.land();
    await tick();
    first.playerMovesTo({ cursor: [100, 20, 300], distance: 400, yaw: 25 });
    await mockedGoto('/find?by=economy');
    expect(first.disposed).toBe(true);
    back();
    const second = await theMap(1);
    await waitFor(() => expect(second.systemCount()).toBe(1));
    expect(second.flights).toHaveLength(0);
    expect(second.getView()).toMatchObject({ distance: 400, yaw: 25 });
    expect(second.getSelection()?.name).toBe('Sol');
  });

  it('works without a map: the card and its links are there, and no stars are asked for', async () => {
    failNextMap('This map needs WebGL2.');
    vi.mocked(api.autocompleteSystems).mockResolvedValue({ results: [SOL] });
    open('/map');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The galaxy map could not start on this device.',
    );
    await fireEvent.input(
      screen.getByRole('combobox', { name: 'System name' }),
      { target: { value: 'Sol' } },
    );
    await fireEvent.click(await screen.findByRole('option', { name: 'Sol' }));
    const shown = await card('Sol');
    expect(
      within(shown).getByRole('link', { name: 'System page' }),
    ).toHaveAttribute('href', `/system?system=${SOL.id64}`);
    expect(screen.getByRole('button', { name: 'Whole galaxy' })).toBeDisabled();
    expect(api.getCatalogueViewportSystems).not.toHaveBeenCalled();
  });

  it('says on the card whether the picked system can be claimed, asked for that one alone', async () => {
    vi.mocked(api.getAuthSession).mockResolvedValue({
      authenticated: false,
      user: null,
    });
    await auth.bootstrap();
    vi.mocked(api.getCanClaim).mockImplementation(async ([id64]) => [
      { ...CLAIM_STATES[0], system_id64: id64 },
    ]);
    open(`/map?system=${SOL.id64}`);
    await theMap();
    const shown = await card('Sol');
    await fireEvent.click(
      await within(shown).findByRole('button', {
        name: 'You can claim it now',
      }),
    );
    expect(shown).toHaveTextContent('Wregoe ZN-X c28-28');
    expect(
      vi.mocked(api.getCanClaim).mock.calls.map(([asked]) => asked),
    ).toEqual([[SOL.id64]]);
  });

  it('says so when the stars do not load, and tries again when asked', async () => {
    vi.mocked(api.getCatalogueViewportSystems).mockRejectedValue(
      new api.ApiError(503, '/api/map/systems', {}),
    );
    open(`/map?system=${SOL.id64}`);
    const map = await theMap();
    const said = document.querySelector<HTMLElement>('.selection-status')!;
    await waitFor(() => expect(said).toHaveTextContent('did not load'), {
      timeout: 4_000,
    });
    expect(map.systemCount()).toBe(1);
    vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue(SOL_BOX);
    await fireEvent.click(
      within(said).getByRole('button', { name: 'Try again' }),
    );
    await waitFor(() => expect(map.systemCount()).toBe(51));
  });

  it('moves the camera with its buttons, and nothing else', async () => {
    open(`/map?system=${SOL.id64}`);
    const map = await theMap();
    await waitFor(() => expect(map.flights).toHaveLength(1));
    map.land();
    await tick();
    const { cursor, distance, yaw, pitch } = FAKE_HOME;
    await fireEvent.click(screen.getByRole('button', { name: 'Whole galaxy' }));
    expect(map.flights.at(-1)!.target).toEqual({
      cursor,
      distance,
      yaw,
      pitch,
    });
    map.land();
    await tick();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Centre on Sol' }),
    );
    expect(map.flights.at(-1)!.target).toMatchObject({ distance: 70 });
    expect(map.getSelection()?.name).toBe('Sol');
    expect(address()).toBe(`/map?system=${SOL.id64}`);
  });
});

describe('the card of a system pressed on the map', () => {
  beforeEach(() =>
    vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue(SOL_BOX),
  );

  async function pressAlpha(): Promise<{ map: FakeMap; shown: HTMLElement }> {
    open(`/map?system=${SOL.id64}`);
    const map = await theMap();
    await waitFor(() => expect(map.systemCount()).toBe(51));
    map.playerSelects(ALPHA.id64);
    return { map, shown: await card('Alpha Centauri') };
  }

  it('has its name to copy, its distance, and the three ways on', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { shown } = await pressAlpha();
    await fireEvent.click(
      within(shown).getByRole('button', { name: 'Copy Alpha Centauri' }),
    );
    expect(writeText).toHaveBeenCalledWith('Alpha Centauri');
    expect(shown).toHaveTextContent('4.38 ly from Sol');
    expect(shown).toHaveTextContent('G class star');
    expect(
      within(shown)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['System page', `/system?system=${ALPHA.id64}`],
      ['Plan here', `/build/plan?system=${ALPHA.id64}`],
      [
        'Search near here',
        `/find?by=economy&near=${ALPHA.id64}&selected=${ALPHA.id64}&claimable=now`,
      ],
    ]);
  });

  it('Search near here searches there without looking the system up', async () => {
    const { shown } = await pressAlpha();
    vi.mocked(api.getSystemPlace).mockClear();
    await fireEvent.click(
      within(shown).getByRole('link', { name: 'Search near here' }),
    );
    await waitFor(() => expect(api.findByEconomy).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.findByEconomy).mock.calls[0][0]).toMatchObject({
      scope: 'near',
      reference_coords: { x: ALPHA.x, y: ALPHA.y, z: ALPHA.z },
    });
    expect(api.getSystemPlace).not.toHaveBeenCalled();
  });

  it('shows the stars around it when asked, and it is then the chosen one', async () => {
    const { map, shown } = await pressAlpha();
    expect(address()).toBe(`/map?system=${SOL.id64}`);
    await fireEvent.click(
      within(shown).getByRole('button', { name: 'Show the stars around it' }),
    );
    await waitFor(() => expect(address()).toBe(`/map?system=${ALPHA.id64}`));
    await waitFor(() =>
      expect(map.spheres[0]).toMatchObject({
        position: [ALPHA.x, ALPHA.y, ALPHA.z],
      }),
    );
    expect(
      within(await card('Alpha Centauri')).queryByRole('button', {
        name: 'Show the stars around it',
      }),
    ).toBeNull();
  });

  it('is reached and closed with the keyboard alone', async () => {
    const { map } = await pressAlpha();
    // The same card, from the layer's list of systems: real buttons.
    const listed = tools().querySelector<HTMLButtonElement>(
      '[data-map-list="stars"] [data-map-pick]',
    )!;
    const name = listed.textContent!;
    listed.focus();
    await fireEvent.click(listed);
    expect(map.getSelection()?.name).toBe(name);
    const shown = await card(name);
    const close = within(shown).getByRole('button', { name: `Close ${name}` });
    close.focus();
    await fireEvent.keyDown(close, { key: 'Escape' });
    expect(document.querySelector('[data-map-card]')).toBeNull();
    expect(map.getSelection()).toBeNull();
    // Not left nowhere: the keyboard is on the map.
    expect(screen.getByRole('group', { name: 'Galaxy map' })).toHaveFocus();
  });
});

describe('the Layers panel', () => {
  it('has a switch for every layer in the list, group by group, and one for each look', async () => {
    await signIn();
    open('/map');
    await theMap();
    const every: readonly MapLayer[] = MAP_LAYERS;
    expect(
      within(tools())
        .getAllByRole('switch')
        .map((one) => [
          one.textContent!.trim(),
          one.getAttribute('aria-checked'),
        ]),
    ).toEqual(
      MAP_LAYER_GROUPS.flatMap(({ id }) =>
        every.filter((one) => one.group === id && !one.there),
      ).map((one) => [one.name, String(one.startsOn)]),
    );
    // How the map looks is folded away at first, and says how much is on.
    const galaxy = group(/^The galaxy/u);
    expect(galaxy).toHaveTextContent('3 on');
    expect(screen.queryByRole('checkbox', { name: 'Grid' })).toBeNull();
    await fireEvent.click(galaxy);
    for (const look of MAP_LOOKS)
      expect(
        (screen.getByRole('checkbox', { name: look.name }) as HTMLInputElement)
          .checked,
      ).toBe(look.startsOn);
  });

  it('shows one line for each layer until its details are opened, and keeps what was opened', async () => {
    vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue(SOL_BOX);
    open(`/map?system=${SOL.id64}`);
    const map = await theMap();
    await waitFor(() => expect(map.systemCount()).toBe(51));
    const about = () => screen.getByText(/The shaded ball is 15 ly/u);
    expect(about()).not.toBeVisible();
    expect(detailsOf('Stars within 15 ly')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    // How many there are is on the line itself.
    expect(layer('Stars within 15 ly')).toHaveTextContent('50');
    await fireEvent.click(detailsOf('Stars within 15 ly'));
    expect(about()).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Alpha Centauri' }),
    ).toBeVisible();
    await fireEvent.click(group(/^Mine/u));
    expect(screen.queryByRole('switch', { name: 'My journeys' })).toBeNull();
    cleanup();
    open(`/map?system=${SOL.id64}`);
    await theMap(1);
    expect(about()).toBeVisible();
    expect(screen.queryByRole('switch', { name: 'My journeys' })).toBeNull();
    // Folding a group switches nothing off.
    await fireEvent.click(group(/^Search/u));
    expect(fakeMaps[1].systemCount()).toBe(51);
  });

  it('never folds away a layer that has something wrong', async () => {
    aMember();
    vi.mocked(api.getHaulColonies).mockRejectedValue(new Error('offline'));
    open('/map');
    await theMap();
    await screen.findByText(/Could not be read just now/u);
    expect(screen.getByText(/Could not be read just now/u)).toBeVisible();
    expect(screen.getByText(/The systems you have claimed/u)).not.toBeVisible();
    await fireEvent.click(group(/^Mine/u));
    // The rest of the group is folded away; this is not.
    expect(screen.getByText(/Could not be read just now/u)).toBeVisible();
    expect(layer('My colonies')).toBeVisible();
    expect(screen.queryByRole('switch', { name: 'My plans' })).toBeNull();
    // It is not said of a layer that is switched off.
    await fireEvent.click(layer('My colonies'));
    expect(screen.queryByRole('switch', { name: 'My colonies' })).toBeNull();
  });

  it('opens with the choices as they were left', async () => {
    open('/map');
    await theMap();
    await fireEvent.click(layer('My journeys'));
    await fireEvent.click(layer('Stars within 15 ly'));
    await fireEvent.click(group(/^The galaxy/u));
    await fireEvent.click(screen.getByRole('checkbox', { name: 'Grid' }));
    cleanup();
    open(`/map?system=${SOL.id64}`);
    const map = await theMap(1);
    expect(layer('My journeys')).toHaveAttribute('aria-checked', 'true');
    expect(layer('Stars within 15 ly')).toHaveAttribute(
      'aria-checked',
      'false',
    );
    expect(map.looks.grid).toBe(true);
    // The chosen system is still marked, and no stars are asked for.
    await waitFor(() => expect(map.systemCount()).toBe(1));
    expect(map.spheres).toHaveLength(0);
    expect(api.getCatalogueViewportSystems).not.toHaveBeenCalled();
  });

  it('switches one star class off by itself', async () => {
    vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue(SOL_BOX);
    open(`/map?system=${SOL.id64}`);
    const map = await theMap();
    await waitFor(() => expect(map.systemCount()).toBe(51));
    await fireEvent.click(detailsOf('Stars within 15 ly'));
    const dwarfs = screen.getByRole('checkbox', { name: /^M class star \(/ });
    await fireEvent.click(dwarfs);
    expect(map.isCategoryVisible('M class star')).toBe(false);
    expect(map.isCategoryVisible('G class star')).toBe(true);
    await fireEvent.click(dwarfs);
    expect(map.isCategoryVisible('M class star')).toBe(true);
  });

  it('hides to give the map the whole window, and comes back, keeping the one map', async () => {
    open('/map');
    await theMap();
    await fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(tools()).toHaveAttribute('hidden');
    const show = screen.getByRole('button', { name: 'Search and layers' });
    await waitFor(() => expect(show).toHaveFocus());
    await fireEvent.click(show);
    expect(tools()).not.toHaveAttribute('hidden');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Hide' })).toHaveFocus(),
    );
    expect(fakeMaps).toHaveLength(1);
  });

  it('on a phone starts out of the map’s way, and gives way to what was chosen', async () => {
    phone = true;
    vi.mocked(api.autocompleteSystems).mockResolvedValue({ results: [SOL] });
    open('/map');
    const map = await theMap();
    expect(tools()).toHaveAttribute('hidden');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Search and layers' }),
    );
    expect(tools()).not.toHaveAttribute('hidden');
    await fireEvent.input(
      screen.getByRole('combobox', { name: 'System name' }),
      { target: { value: 'Sol' } },
    );
    await fireEvent.click(await screen.findByRole('option', { name: 'Sol' }));
    expect(tools()).toHaveAttribute('hidden');
    await waitFor(() => expect(map.getSelection()?.name).toBe('Sol'));
    await card('Sol');
  });

  it.each([false, true])('passes axe, on a phone: %s', async (onPhone) => {
    phone = onPhone;
    vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue(SOL_BOX);
    open(`/map?system=${SOL.id64}`);
    const map = await theMap();
    await waitFor(() => expect(map.systemCount()).toBe(51));
    await card('Sol');
    const result = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });
});

describe('My journeys on the map', () => {
  const journeysSwitch = () =>
    screen.getByRole('switch', { name: 'My journeys' });

  async function showTravel(): Promise<HTMLElement> {
    if (journeysSwitch().getAttribute('aria-checked') !== 'true')
      await fireEvent.click(journeysSwitch());
    return document.querySelector<HTMLElement>(
      '[data-commander-history-state]',
    )!;
  }

  // Two real systems, with visits that are this test's own: nobody's
  // journal is kept in the repository.
  const visitTo = (
    id64: string | null,
    systemName: string,
    position: [number, number, number],
    visitCount: number,
  ) => ({
    kind: 'marker' as const,
    systemId64: id64 === null ? null : parseId64(id64),
    systemName,
    x: position[0],
    y: position[1],
    z: position[2],
    visitCount,
    firstVisitedAt: '2026-01-01T00:00:00Z',
    lastVisitedAt: '2026-01-02T00:00:00Z',
    cellSizeLy: null,
  });
  const SOL_VISIT = visitTo('10477373803', 'Sol', [0, 0, 0], 3);
  const ALPHA_VISIT = visitTo(
    '1178708478315',
    'Alpha Centauri',
    [3.03125, -0.09375, 3.15625],
    1,
  );
  const travel = (
    visits: ReturnType<typeof visitTo>[],
    truncated = false,
  ): api.CommanderTravelHeatmapResponse => ({
    mode: 'markers',
    visits,
    count: visits.length,
    truncated,
  });

  it('is off until asked for, and asks for nothing while it is off', async () => {
    await signIn();
    open('/map');
    const map = await theMap();
    expect(journeysSwitch()).toHaveAttribute('aria-checked', 'false');
    expect(
      document.querySelector('[data-commander-history-state]'),
    ).toHaveTextContent('My journeys hidden');
    expect(api.getCommanderTravelHeatmap).not.toHaveBeenCalled();
    expect(map.groups.has('My journeys')).toBe(false);
  });

  it('asks a signed-out visitor to sign in and never requests travel', async () => {
    await auth.bootstrap();
    open('/map');
    await theMap();

    const status = await showTravel();

    await waitFor(() =>
      expect(status).toHaveAttribute(
        'data-commander-history-state',
        'signed-out',
      ),
    );
    expect(
      screen.getByRole('link', { name: 'Sign in and import your journals' }),
    ).toHaveAttribute('href', '/account');
    expect(api.getCommanderTravelHeatmap).not.toHaveBeenCalled();
    expect(api.getCommanderJournalSummary).not.toHaveBeenCalled();
  });

  it('offers a retry, not a sign-in prompt, when the account check fails', async () => {
    vi.mocked(api.getAuthSession).mockRejectedValue(
      new api.ApiError(503, '/api/v1/auth/session', {}),
    );
    await auth.bootstrap();
    open('/map');
    await theMap();

    const status = await showTravel();

    await waitFor(() =>
      expect(status).toHaveAttribute(
        'data-commander-history-state',
        'auth-error',
      ),
    );
    expect(
      screen.queryByRole('link', { name: 'Sign in and import your journals' }),
    ).not.toBeInTheDocument();
    expect(api.getCommanderTravelHeatmap).not.toHaveBeenCalled();
    vi.mocked(api.getAuthSession).mockResolvedValue({
      authenticated: false,
      user: null,
    });
    await fireEvent.click(
      Array.from(status.querySelectorAll('button')).find(
        (button) => button.textContent === 'Try again',
      )!,
    );
    await waitFor(() =>
      expect(status).toHaveAttribute(
        'data-commander-history-state',
        'signed-out',
      ),
    );
  });

  it('reads the signed-in account’s visited systems once, for the whole galaxy, and puts them on the map', async () => {
    await signIn();
    vi.mocked(api.getCommanderTravelHeatmap).mockResolvedValue(
      travel([
        SOL_VISIT,
        ALPHA_VISIT,
        // A visit the journal gave no system id for cannot be told apart
        // from other systems, so it is not drawn.
        visitTo(null, 'No id', [9, 9, 9], 1),
      ]),
    );
    open('/map');
    const map = await theMap();

    const status = await showTravel();

    await waitFor(() =>
      expect(status).toHaveAttribute('data-commander-history-state', 'ready'),
    );
    expect(status).toHaveAttribute('data-commander-history-count', '3');
    expect(status.textContent).toMatch(/3 visited\s+systems/u);
    expect(status.textContent).not.toContain('most recent');
    // One marker for each system (zoom 1), for the whole galaxy, as many as
    // the API returns at once.
    expect(api.getCommanderTravelHeatmap).toHaveBeenCalledExactlyOnceWith(
      {
        minX: -100_000,
        maxX: 100_000,
        minY: -100_000,
        maxY: 100_000,
        minZ: -100_000,
        maxZ: 100_000,
        limit: 20_000,
      },
      1,
      expect.anything(),
    );
    await waitFor(() =>
      expect(map.namesIn('My journeys')).toEqual(['Sol', 'Alpha Centauri']),
    );
    expect(map.groups.get('My journeys')).toMatchObject({
      markerStyle: 'disc',
      visible: true,
    });
    // Showing them moves nothing: the camera stays where the player has it.
    expect(map.flights).toHaveLength(0);
    expect(map.getSelection()).toBeNull();
    // The card of a visited system says when and how often.
    map.playerSelects(SOL_VISIT.systemId64!);
    expect(await card('Sol')).toHaveTextContent(
      'You have been here 3 times, first on 1 Jan 2026, last on 2 Jan 2026.',
    );

    // Switched off, they leave the map; switched on again, they come back
    // without being asked for a second time.
    await fireEvent.click(journeysSwitch());
    await waitFor(() => expect(map.groups.has('My journeys')).toBe(false));
    expect(status).toHaveTextContent('My journeys hidden');
    await fireEvent.click(journeysSwitch());
    await waitFor(() =>
      expect(map.namesIn('My journeys')).toEqual(['Sol', 'Alpha Centauri']),
    );
    expect(api.getCommanderTravelHeatmap).toHaveBeenCalledTimes(1);
  });

  it('says so when only the most recently visited systems are shown', async () => {
    await signIn();
    vi.mocked(api.getCommanderTravelHeatmap).mockResolvedValue(
      travel([SOL_VISIT], true),
    );
    open('/map');
    await theMap();
    const status = await showTravel();
    await waitFor(() =>
      expect(status).toHaveAttribute('data-commander-history-state', 'ready'),
    );
    expect(status.textContent).toMatch(/1 visited system · your most recent/u);
  });

  it('draws a long trip as a line, and says the lines are only the trips over 1,000 ly', async () => {
    await signIn();
    // Sol and three real systems on the line towards the galaxy's centre,
    // each within a jump of the next and the last 1,346 ly out (the live
    // site, 15 Nov 2026). When each was first reached is this test's own.
    const trip = [
      SOL_VISIT,
      visitTo('83852530482', 'HIP 86404', [7.0625, 2, 461.90625], 1),
      visitTo('83852530570', 'HIP 86522', [11.90625, -1.125, 898.4375], 1),
      visitTo(
        '3686969379315',
        'Praea Euq EI-B d13-107',
        [-9, -5.0625, 1345.53125],
        1,
      ),
    ].map((visit, day) => ({
      ...visit,
      firstVisitedAt: `2026-03-0${day + 1}T12:00:00Z`,
    }));
    vi.mocked(api.getCommanderTravelHeatmap).mockResolvedValue(travel(trip));
    open('/map');
    const map = await theMap();
    const status = await showTravel();
    await waitFor(() =>
      expect(status).toHaveAttribute('data-commander-history-state', 'ready'),
    );
    expect(status.textContent).toMatch(
      /4 visited\s+systems · lines are trips over 1,000 ly/u,
    );
    await waitFor(() => expect(map.lines).toHaveLength(1));
    expect(map.lines[0]).toMatchObject({
      name: 'Your route from Sol to Praea Euq EI-B d13-107',
      points: [
        [0, 0, 0],
        [-9, -5.0625, 1345.53125],
      ],
      categories: ['My trips over 1,000 ly'],
    });
    // From far out a route is its line: the markers are drawn near where
    // the map looks.
    expect(map.groups.get('My journeys')).toMatchObject({
      maxDrawRange: 1_000,
    });
  });

  it('draws each commander’s trip by itself, though both flew at the same time', async () => {
    await signIn();
    const two = (
      visit: ReturnType<typeof visitTo>,
      ...firstVisits: {
        commander: number;
        at: string;
        visits?: number;
        last_at?: string;
      }[]
    ) => ({ ...visit, firstVisitedAt: firstVisits[0].at, firstVisits });
    vi.mocked(api.getCommanderTravelHeatmap).mockResolvedValue({
      ...travel([
        two(SOL_VISIT, {
          commander: 0,
          at: '2026-03-01T12:00:00Z',
          visits: 3,
          last_at: '2026-03-09T12:00:00Z',
        }),
        two(visitTo('83852530482', 'HIP 86404', [7.0625, 2, 461.90625], 1), {
          commander: 0,
          at: '2026-03-01T12:10:00Z',
        }),
        // The other commander is at Colonia, 22,000 ly away.
        two(
          visitTo(
            '3238296097059',
            'Colonia',
            [-9530.5, -910.28125, 19808.125],
            1,
          ),
          { commander: 1, at: '2026-03-01T12:15:00Z' },
        ),
        two(
          visitTo('83852530570', 'HIP 86522', [11.90625, -1.125, 898.4375], 1),
          { commander: 0, at: '2026-03-01T12:20:00Z' },
        ),
        two(
          visitTo(
            '3686969379315',
            'Praea Euq EI-B d13-107',
            [-9, -5.0625, 1345.53125],
            1,
          ),
          { commander: 0, at: '2026-03-01T12:30:00Z' },
        ),
      ]),
      commanders: ['Test Commander One', 'Test Commander Two'],
    });
    open('/map');
    const map = await theMap();
    const status = await showTravel();
    await waitFor(() =>
      expect(status).toHaveAttribute('data-commander-history-state', 'ready'),
    );
    await waitFor(() => expect(map.lines).toHaveLength(1));
    expect(map.lines[0].name).toBe(
      'Test Commander One: route from Sol to Praea Euq EI-B d13-107',
    );
    // The card says who was there, though only one of them was.
    map.playerSelects(SOL_VISIT.systemId64!);
    expect(await card('Sol')).toHaveTextContent(
      'Test Commander One: 3 times, last 9 Mar 2026.',
    );
  });

  it('says nothing of lines where no trip is long enough to have one', async () => {
    await signIn();
    vi.mocked(api.getCommanderTravelHeatmap).mockResolvedValue(
      travel([SOL_VISIT, ALPHA_VISIT]),
    );
    open('/map');
    const map = await theMap();
    const status = await showTravel();
    await waitFor(() =>
      expect(status).toHaveAttribute('data-commander-history-state', 'ready'),
    );
    await waitFor(() => expect(map.namesIn('My journeys')).toHaveLength(2));
    expect(status.textContent).toMatch(/2 visited\s+systems/u);
    expect(status.textContent).not.toContain('lines');
    expect(map.lines).toEqual([]);
  });

  it('distinguishes an account without imported journals from one with no travel', async () => {
    await signIn();
    vi.mocked(api.getCommanderJournalSummary).mockResolvedValue({
      imported_files: 0,
    });
    open('/map');
    await theMap();
    const status = await showTravel();

    await waitFor(() =>
      expect(status).toHaveTextContent('No imported journals yet'),
    );
    expect(status).toHaveAttribute(
      'data-commander-history-state',
      'no-journals',
    );
    expect(api.getCommanderJournalSummary).toHaveBeenCalled();
  });

  it('retries unavailable journal import metadata independently from the travel request', async () => {
    await signIn();
    vi.mocked(api.getCommanderJournalSummary).mockRejectedValue(
      new api.ApiError(503, '/api/v1/journal/summary', {}),
    );
    open('/map');
    await theMap();
    const status = await showTravel();
    await waitFor(
      () =>
        expect(status).toHaveAttribute(
          'data-commander-history-state',
          'summary-error',
        ),
      { timeout: 3_000 },
    );
    expect(status).toHaveTextContent(
      'Your journals could not be read just now',
    );
    expect(status).not.toHaveTextContent('No imported journals yet');
    const summaryCalls = vi.mocked(api.getCommanderJournalSummary).mock.calls
      .length;
    const travelCalls = vi.mocked(api.getCommanderTravelHeatmap).mock.calls
      .length;
    vi.mocked(api.getCommanderJournalSummary).mockResolvedValue({
      imported_files: 0,
    });

    await fireEvent.click(
      within(status).getByRole('button', { name: 'Try again' }),
    );

    await waitFor(() =>
      expect(status).toHaveTextContent('No imported journals yet'),
    );
    expect(api.getCommanderJournalSummary).toHaveBeenCalledTimes(
      summaryCalls + 1,
    );
    expect(api.getCommanderTravelHeatmap).toHaveBeenCalledTimes(travelCalls);
  });

  it('takes cached private visits off the map when the journal summary reports an expired session', async () => {
    await signIn();
    vi.mocked(api.getCommanderTravelHeatmap).mockResolvedValue(
      travel([SOL_VISIT]),
    );
    open('/map');
    const map = await theMap();
    const status = await showTravel();
    await waitFor(() => expect(map.namesIn('My journeys')).toEqual(['Sol']));
    vi.mocked(api.getCommanderJournalSummary).mockRejectedValue(
      new api.ApiError(401, '/api/v1/journal/summary', {}),
    );

    await queryClient.invalidateQueries({
      queryKey: [...queryKeys.auth(), 'account-a', 'journal-summary'],
    });

    await waitFor(() =>
      expect(status).toHaveAttribute(
        'data-commander-history-state',
        'signed-out',
      ),
    );
    expect(status).toHaveAttribute('data-commander-history-count', '0');
    await waitFor(() => expect(map.systemCount()).toBe(0));
    expect(map.groups.has('My journeys')).toBe(false);
  });

  it('shows an honest empty state, and a sign-in prompt on a 401', async () => {
    await signIn();
    open('/map');
    await theMap();
    const status = await showTravel();
    await waitFor(() =>
      expect(status).toHaveAttribute('data-commander-history-state', 'empty'),
    );
    expect(status.textContent).toContain(
      'No travel in your imported journals yet',
    );
    cleanup();
    queryClient.clear();

    vi.mocked(api.getCommanderTravelHeatmap).mockRejectedValue(
      new api.ApiError(401, '/api/v1/journal/travel-heatmap', {}),
    );
    open('/map');
    await theMap();
    const expired = await showTravel();
    await waitFor(() =>
      expect(expired).toHaveAttribute(
        'data-commander-history-state',
        'signed-out',
      ),
    );
    // Asked again, not answered from the visit before.
    expect(
      vi.mocked(api.getCommanderTravelHeatmap).mock.calls.length,
    ).toBeGreaterThan(1);
  });
});

// Real systems. Who has claimed or visited them is this test's own.
const at4 = ({ x, y, z }: { x: number; y: number; z: number }) => ({ x, y, z });
const BARNARD = SOL_BOX.systems.find((one) => one.name === "Barnard's Star")!;
const status = (layerId: string) =>
  document.querySelector<HTMLElement>(`[data-map-status="${layerId}"]`)!;
const listed = (layerId: string) => [
  ...document.querySelectorAll<HTMLElement>(
    `[data-map-list="${layerId}"] [data-map-pick]`,
  ),
];

describe('Where I am, on the map', () => {
  const NOW = () => new Date().toISOString();
  const SIRIUS = SOL_BOX.systems.find((one) => one.name === 'Sirius')!;
  const seen = (
    system: { id64: string; name: string; x: number; y: number; z: number },
    more: Partial<api.ExobiologyWhereSeen> = {},
  ): api.ExobiologyWhereSeen => ({
    system: { id64: system.id64, name: system.name },
    seen_at: NOW(),
    source: 'plugin',
    place: { x: system.x, y: system.y, z: system.z },
    ...more,
  });
  const says = (answer: api.ExobiologyWhereSeen) =>
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(answer);
  const aCarrierAt = (system: typeof ALPHA) =>
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [
        {
          carrier_id: '3700000007',
          callsign: 'AAA-000',
          commander_name: 'Test Pilot',
          system_id64: system.id64,
          system_name: system.name,
          seen_at: NOW(),
          place: at4(system),
        },
      ],
    });
  const mine = 'Where I am';
  const goThere = () => screen.queryByRole('button', { name: mine });

  it('is what a visit opens on, with the carrier that is near', async () => {
    aMember();
    says(seen(SIRIUS));
    aCarrierAt(ALPHA);
    open('/map');
    const map = await theMap();
    await waitFor(() => expect(map.namesIn(mine)).toEqual(['Sirius']));
    await waitFor(() => expect(map.flights).toHaveLength(1));
    const { cursor, distance } = map.flights[0].target;
    expect(cursor).toEqual([
      (SIRIUS.x + ALPHA.x) / 2,
      (SIRIUS.y + ALPHA.y) / 2,
      (SIRIUS.z + ALPHA.z) / 2,
    ]);
    expect(distance).toBe(150);
    // Nothing is picked, and the address stays the map's own.
    expect(map.getSelection()).toBeNull();
    expect(address()).toBe('/map');
    const [line] = listed('me');
    expect(line).toHaveTextContent('Sirius');
    await fireEvent.click(line);
    expect(await card('Sirius')).toHaveTextContent(
      /You were seen there (less than a minute ago|just now)/u,
    );
    expect((await axe.run(tools())).violations).toEqual([]);
  });

  it('does not fly after them when they jump, and does when it is asked', async () => {
    aMember();
    says(seen(SIRIUS));
    open('/map');
    const map = await theMap();
    await waitFor(() => expect(map.flights).toHaveLength(1));
    says(seen(ALPHA));
    await queryClient.invalidateQueries({
      queryKey: queryKeys.lastSeen('account-a'),
    });
    await waitFor(() => expect(map.namesIn(mine)).toEqual(['Alpha Centauri']));
    expect(map.flights).toHaveLength(1);
    await fireEvent.click(goThere()!);
    await waitFor(() => expect(address()).toBe(`/map?system=${ALPHA.id64}`));
    await waitFor(() => expect(map.getSelection()?.id64).toBe(ALPHA.id64));
    expect(goThere()).toBeNull();
  });

  it('is over once they have looked at something else', async () => {
    aMember();
    says(seen(SIRIUS));
    open('/map');
    const map = await theMap();
    await waitFor(() => expect(map.flights).toHaveLength(1));
    await fireEvent.click(screen.getByRole('button', { name: 'Flight log' }));
    expect(address()).toBe('/map?log=latest');
    says(seen(ALPHA));
    await queryClient.invalidateQueries({
      queryKey: queryKeys.lastSeen('account-a'),
    });
    await waitFor(() => expect(map.namesIn(mine)).toEqual(['Alpha Centauri']));
    await fireEvent.click(screen.getByRole('button', { name: 'All layers' }));
    expect(address()).toBe('/map');
    expect(goThere()).not.toBeNull();
    expect(map.flights).toHaveLength(1);
  });

  it('is left alone where something else was asked for, or the map is in their hand', async () => {
    aMember();
    says(seen(SIRIUS));
    vi.mocked(api.getSystemPlace).mockResolvedValue(detail(ALPHA));
    open(`/map?system=${ALPHA.id64}`);
    const map = await theMap();
    await waitFor(() => expect(map.namesIn(mine)).toEqual(['Sirius']));
    await waitFor(() => expect(map.flights).toHaveLength(1));
    expect(map.flights[0].target.cursor).toEqual([ALPHA.x, ALPHA.y, ALPHA.z]);
    cleanup();
    forgetMapLeftAt();
    queryClient.clear();
    let answer!: (seen: api.ExobiologyWhereSeen) => void;
    vi.mocked(api.getExobiologyLastSeen).mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );
    open('/map');
    const other = await theMap(1);
    await fireEvent.wheel(document.querySelector('canvas')!);
    answer(seen(SIRIUS));
    await waitFor(() => expect(other.namesIn(mine)).toEqual(['Sirius']));
    expect(other.flights).toHaveLength(0);
  });

  it('comes back to the view that was left, and looks at them once a visit', async () => {
    aMember();
    says(seen(SIRIUS));
    open('/map');
    const map = await theMap();
    await waitFor(() => expect(map.flights).toHaveLength(1));
    const left = map.getView();
    cleanup();
    open('/map');
    const again = await theMap(1);
    await waitFor(() => expect(again.namesIn(mine)).toEqual(['Sirius']));
    expect(again.flights).toHaveLength(0);
    expect(again.getView()).toEqual(left);
  });

  it('tells two commanders apart, and says who is who', async () => {
    aMember();
    const two = (who: string, fid: string, now: boolean) => ({
      commander: `Test Commander ${who}`,
      journal_fid: fid,
      plays: { now, since: NOW(), pc: null },
    });
    says({
      ...seen(SIRIUS),
      commanders: [
        { ...seen(ALPHA), ...two('One', 'F1000001', false) },
        { ...seen(SIRIUS), ...two('Two', 'F1000002', true) },
      ],
    });
    open('/map');
    const map = await theMap();
    await waitFor(() => expect(map.namesIn(mine)).toEqual(['Sirius']));
    expect(map.namesIn('My other commander')).toEqual(['Alpha Centauri']);
    expect(listed('me').map((one) => one.textContent)).toEqual([
      expect.stringContaining('Test Commander One'),
      expect.stringContaining('Test Commander Two · playing now'),
    ]);
  });

  it('marks nobody as the one who plays where that one has no known system, and says whose is missing', async () => {
    aMember();
    says({
      ...seen(ALPHA),
      commanders: [
        {
          ...seen(ALPHA),
          commander: 'Test Commander One',
          journal_fid: 'F1000001',
          plays: { now: false, since: NOW(), pc: null },
        },
        {
          commander: 'Test Commander Two',
          journal_fid: 'F1000002',
          plays: { now: true, since: NOW(), pc: 'laptop' },
          told_at: NOW(),
        },
      ],
    });
    open('/map');
    const map = await theMap();
    // The other one is on the map as the other one, and not as where they are.
    await waitFor(() =>
      expect(map.namesIn('My other commander')).toEqual(['Alpha Centauri']),
    );
    expect(map.namesIn(mine)).toEqual([]);
    const unknown = document.querySelector('[data-map-status="me-unknown"]');
    expect(unknown).toHaveTextContent(
      'Test Commander Two is playing on the laptop, and ED-Finder does not know in which system.',
    );
    // The box is ticked: EDMC has said a system. Nothing says to tick it.
    expect(document.body.textContent).not.toMatch(/Tick "Tell|tick it/u);
  });

  it('says so where nobody knows, or our data does not have the system', async () => {
    aMember();
    open('/map');
    await theMap();
    const status = () => document.querySelector('[data-map-status="me"]');
    const unknown = () =>
      document.querySelector('[data-map-status="me-unknown"]');
    await waitFor(() =>
      expect(unknown()).toHaveTextContent(
        'ED-Finder does not know where you are.',
      ),
    );
    expect(status()).toBeNull();
    expect(goThere()).toBeNull();
    cleanup();
    queryClient.clear();
    says(seen({ ...SIRIUS, id64: '42', name: 'Nowhere' }, { place: null }));
    open('/map');
    await waitFor(() =>
      expect(status()).toHaveTextContent(
        'You are in Nowhere now. Our galaxy data does not have it, so it is not on the map.',
      ),
    );
  });
});

describe('My carriers on the map', () => {
  const HOUR = 3_600_000;
  const carrier = (
    more: Partial<api.HaulCarrierPlace> = {},
  ): api.HaulCarrierPlace => ({
    carrier_id: '3700000007',
    callsign: 'AAA-000',
    commander_name: 'Test Pilot',
    system_id64: ALPHA.id64,
    system_name: 'Alpha Centauri',
    seen_at: new Date(Date.now() - 2 * HOUR).toISOString(),
    place: at4(ALPHA),
    ...more,
  });
  const known = (...carriers: api.HaulCarrierPlace[]) =>
    vi.mocked(api.getHaulCarriers).mockResolvedValue({ ready: true, carriers });

  it('shows where each was last seen, with a shape of its own, in the list and on the card', async () => {
    aMember();
    known(carrier());
    open('/map');
    const map = await theMap();
    await waitFor(() =>
      expect(map.namesIn('My carriers')).toEqual(['Alpha Centauri']),
    );
    expect(map.lines).toHaveLength(1);
    const [line] = listed('carriers');
    expect(line).toHaveTextContent('AAA-000, Test Pilot · seen 2 hours ago');
    await fireEvent.click(line);
    expect(await card('Alpha Centauri')).toHaveTextContent(
      'Your carrier · AAA-000, Test Pilot · seen 2 hours ago',
    );
    expect((await axe.run(tools())).violations).toEqual([]);
  });

  it('lists one that cannot be drawn, and never at Sol', async () => {
    aMember();
    known(
      carrier({
        system_id64: '1694121347427',
        system_name: 'HR 3635',
        place: null,
      }),
      carrier({
        carrier_id: '3700000011',
        callsign: 'CCC-000',
        system_id64: null,
        system_name: null,
        seen_at: null,
        place: null,
      }),
    );
    open('/map');
    const map = await theMap();
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Details of My carriers' }),
    );
    const left = await screen.findByRole('list', {
      name: 'Carriers that are not on the map',
    });
    const [placeless, unseen] = within(left).getAllByRole('listitem');
    expect(placeless).toHaveTextContent('HR 3635');
    expect(placeless).toHaveTextContent('we do not know where it is');
    expect(unseen).toHaveTextContent('CCC-000');
    expect(unseen).toHaveTextContent('Not seen yet. Dock at it');
    expect(map.namesIn('My carriers')).toEqual([]);
  });

  it('says how to have one known, when the site is not ready, and when it fails', async () => {
    aMember();
    open('/map');
    await theMap();
    await waitFor(() =>
      expect(status('carriers')).toHaveTextContent('Open Carrier Management'),
    );
    cleanup();
    queryClient.clear();
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: false,
      carriers: [],
    });
    open('/map');
    await waitFor(() =>
      expect(status('carriers')).toHaveTextContent('Not ready on this site'),
    );
    cleanup();
    queryClient.clear();
    vi.mocked(api.getHaulCarriers).mockRejectedValue(new Error('away'));
    open('/map');
    await waitFor(() =>
      expect(status('carriers')).toHaveTextContent('Could not be read'),
    );
    known(carrier());
    await fireEvent.click(
      within(status('carriers')).getByRole('button', { name: 'Try again' }),
    );
    await waitFor(() => expect(listed('carriers')).toHaveLength(1));
  });

  it('never leaves one account’s carrier on the map for another', async () => {
    aMember();
    known(carrier());
    open('/map');
    const map = await theMap();
    await waitFor(() => expect(map.namesIn('My carriers')).toHaveLength(1));
    vi.mocked(api.getHaulCarriers).mockReturnValue(new Promise(() => {}));
    await signIn('account-b');
    await waitFor(() => expect(map.namesIn('My carriers')).toHaveLength(0));
    expect(listed('carriers')).toHaveLength(0);
  });
});

describe('My colonies on the map', () => {
  const ALPHA_COLONY = {
    system_id64: ALPHA.id64,
    system_name: 'Alpha Centauri',
    place: at4(ALPHA),
    claimed_at: '2026-11-14T01:51:22Z',
    building: 2,
    complete: 1,
    left_t: 12_345,
  };
  const colonies = (
    more: Partial<api.HaulColoniesAnswer> = {},
  ): api.HaulColoniesAnswer => ({
    colonies: [ALPHA_COLONY],
    claims_known: true,
    planned: [],
    ...more,
  });

  it('tells a signed-out visitor in one line, with no layer and nothing asked', async () => {
    await signOut();
    open(`/map?system=${SOL.id64}`);
    await theMap();
    const hint = document.querySelector('[data-map-signed-out]')!;
    expect(hint.textContent!.replace(/\s+/gu, ' ').trim()).toBe(
      'Sign in to see your colonies, your carriers and where you’ve been.',
    );
    expect(within(tools()).getAllByRole('switch')).toHaveLength(
      MAP_LAYERS.filter((one) => !('signedInOnly' in one)).length,
    );
    expect(screen.queryByRole('switch', { name: 'My colonies' })).toBeNull();
    expect(api.getHaulColonies).not.toHaveBeenCalled();
    expect(api.getHaulCarriers).not.toHaveBeenCalled();
    expect(api.getExobiologyLastSeen).not.toHaveBeenCalled();
    expect(api.getSystemsHistory).not.toHaveBeenCalled();
  });

  it('shows each with a ring, a line in the list, and a card with its three pages', async () => {
    aMember();
    vi.mocked(api.getHaulColonies).mockResolvedValue(colonies());
    open('/map');
    const map = await theMap();
    await waitFor(() =>
      expect(map.namesIn('My colonies')).toEqual(['Alpha Centauri']),
    );
    expect(map.lines).toHaveLength(1);
    expect(document.querySelector('[data-map-signed-out]')).toBeNull();
    expect(status('colonies')).toHaveTextContent(
      '1 system · 2 being built · 12,345 t still to deliver',
    );
    const [line] = listed('colonies');
    expect(line).not.toBeVisible();
    await fireEvent.click(detailsOf('My colonies'));
    expect(line).toBeVisible();
    expect(line).toHaveTextContent(
      'Claimed 14 Nov 2026 · 2 being built · 1 finished · 12,345 t still to deliver',
    );
    await fireEvent.click(line);
    const shown = await card('Alpha Centauri');
    expect(shown).toHaveTextContent('Your colony · Claimed 14 Nov 2026');
    await waitFor(() =>
      expect(shown.querySelector('[data-can-claim]')).toHaveTextContent(
        'Your colony',
      ),
    );
    const link = (name: string) => within(shown).getByRole('link', { name });
    expect(link('System page')).toHaveAttribute(
      'href',
      `/system?system=${ALPHA.id64}`,
    );
    expect(link('Plan here')).toHaveAttribute(
      'href',
      `/build/plan?system=${ALPHA.id64}`,
    );
    expect(link('Haul')).toHaveAttribute(
      'href',
      `/build/haul?system=${ALPHA.id64}`,
    );
    expect(api.getHaulColonies).toHaveBeenCalledTimes(1);
    expect((await axe.run(tools())).violations).toEqual([]);
  });

  it('says how many may be finished, and keeps the way to Haul for them', async () => {
    aMember();
    vi.mocked(api.getHaulColonies).mockResolvedValue(
      colonies({
        colonies: [
          { ...ALPHA_COLONY, building: 0, left_t: 0, may_be_finished: 12 },
        ],
      }),
    );
    open('/map');
    await theMap();
    await waitFor(() =>
      expect(status('colonies')).toHaveTextContent(
        '1 system · 0 being built · 0 t still to deliver · 12 not counted: not read for two weeks, they may be finished',
      ),
    );
    expect(listed('colonies')[0]).toHaveTextContent(
      'Claimed 14 Nov 2026 · 1 finished · 12 may be finished',
    );
    await fireEvent.click(listed('colonies')[0]);
    expect(
      within(await card('Alpha Centauri')).getByRole('link', { name: 'Haul' }),
    ).toHaveAttribute('href', `/build/haul?system=${ALPHA.id64}`);
  });

  it('has no Haul link where nothing is being built', async () => {
    aMember();
    vi.mocked(api.getHaulColonies).mockResolvedValue(
      colonies({ colonies: [{ ...ALPHA_COLONY, building: 0, left_t: 0 }] }),
    );
    open('/map');
    await theMap();
    await waitFor(() => expect(listed('colonies')).toHaveLength(1));
    await fireEvent.click(listed('colonies')[0]);
    expect(
      within(await card('Alpha Centauri')).queryByRole('link', {
        name: 'Haul',
      }),
    ).toBeNull();
  });

  it('lists one whose place is not known, and never puts it at Sol', async () => {
    aMember();
    vi.mocked(api.getHaulColonies).mockResolvedValue(
      colonies({
        colonies: [
          { ...ALPHA_COLONY, place: null },
          { ...ALPHA_COLONY, system_id64: '5', place: { x: 0, y: 0, z: 0 } },
        ],
      }),
    );
    open('/map');
    const map = await theMap();
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Details of My colonies' }),
    );
    const list = await screen.findByRole('list', {
      name: 'Colonies that are not on the map',
    });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(list).toHaveTextContent('we do not know where it is');
    expect(map.namesIn('My colonies')).toEqual([]);
    expect(map.lines).toEqual([]);
  });

  it('says how to begin with none, and warns while no claim is known', async () => {
    aMember();
    open('/map');
    await theMap();
    await waitFor(() =>
      expect(status('colonies')).toHaveTextContent('Send past journals'),
    );
    expect(document.querySelector('[data-map-claims-unknown]')).toBeNull();
    cleanup();
    queryClient.clear();
    vi.mocked(api.getHaulColonies).mockResolvedValue(
      colonies({ claims_known: false }),
    );
    open('/map');
    await theMap(1);
    await waitFor(() =>
      expect(
        document.querySelector('[data-map-claims-unknown]'),
      ).toHaveTextContent('other commanders’ systems'),
    );
  });

  it('shows one commander’s alone, on the map and in the list, and says what it leaves out', async () => {
    aMember();
    const ONE = { journal_fid: 'F1000011', commander_name: 'Test One' };
    const TWO = { journal_fid: 'F1000013', commander_name: 'Test Two' };
    const BARNARD_COLONY = {
      ...ALPHA_COLONY,
      system_id64: BARNARD.id64,
      system_name: BARNARD.name,
      place: at4(BARNARD),
    };
    vi.mocked(api.getHaulColonies).mockResolvedValue(
      colonies({
        colonies: [
          { ...ALPHA_COLONY, journal_fids: [ONE.journal_fid] },
          { ...BARNARD_COLONY, journal_fids: [] },
        ],
        my_commanders: [ONE, TWO],
      }),
    );
    open('/map');
    const map = await theMap();
    await waitFor(() => expect(listed('colonies')).toHaveLength(2));
    expect(listed('colonies')[0]).toHaveTextContent(
      'Test One · Claimed 14 Nov 2026',
    );
    await fireEvent.click(detailsOf('My colonies'));
    const pick = (name: string) =>
      fireEvent.click(within(tools()).getByRole('button', { name }));
    await pick('Test One');
    await waitFor(() =>
      expect(map.namesIn('My colonies')).toEqual(['Alpha Centauri']),
    );
    expect(listed('colonies')).toHaveLength(1);
    expect(status('colonies')).toHaveTextContent('1 system · 2 being built');
    expect(
      document.querySelector('[data-map-whose-not-known]'),
    ).toHaveTextContent('1 system is only under All');
    expect((await axe.run(tools())).violations).toEqual([]);
    await pick('Test Two');
    await waitFor(() => expect(map.namesIn('My colonies')).toEqual([]));
    expect(status('colonies')).toHaveTextContent(
      "None of your colonies is Test Two's.",
    );
    await pick('All');
    await waitFor(() => expect(listed('colonies')).toHaveLength(2));
    expect(document.querySelector('[data-map-whose-not-known]')).toBeNull();
  });

  it('says so when they could not be read, and tries again when asked', async () => {
    aMember();
    vi.mocked(api.getHaulColonies).mockRejectedValueOnce(new Error('offline'));
    vi.mocked(api.getHaulColonies).mockResolvedValue(colonies());
    open('/map');
    const map = await theMap();
    await waitFor(() =>
      expect(status('colonies')).toHaveTextContent('Could not be read'),
    );
    await fireEvent.click(
      within(status('colonies')).getByRole('button', { name: 'Try again' }),
    );
    await waitFor(() => expect(map.namesIn('My colonies')).toHaveLength(1));
  });

  it('never leaves one account’s colonies on the map for another', async () => {
    aMember('account-a');
    vi.mocked(api.getHaulColonies).mockResolvedValue(colonies());
    open('/map');
    const map = await theMap();
    await waitFor(() => expect(map.namesIn('My colonies')).toHaveLength(1));
    vi.mocked(api.getHaulColonies).mockReturnValue(new Promise(() => {}));
    await signIn('account-b');
    await waitFor(() => expect(map.namesIn('My colonies')).toHaveLength(0));
    expect(listed('colonies')).toHaveLength(0);
    await signOut();
    await waitFor(() =>
      expect(screen.queryByRole('switch', { name: 'My colonies' })).toBeNull(),
    );
  });

  it('My plans adds the systems with only a plan in this browser', async () => {
    aMember();
    for (const system of [ALPHA, BARNARD]) {
      const record = plannerToRecord({
        ...emptyPlan(system.id64),
        sites: [
          {
            schema: 'cpe_site_v1',
            site_id: 'one',
            facility_id: 'orbital_outpost_commercial',
            body_ref: null,
            slot_kind: 'orbital',
            status: 'planned',
            name: '',
          },
        ],
      });
      colonyProjects.set({
        ...get(colonyProjects).value,
        state: {
          projects: {
            ...get(colonyProjects).value.state.projects,
            [record.id]: record,
          },
        },
      });
    }
    vi.mocked(api.getHaulColonies).mockImplementation(async (planned = []) =>
      colonies({
        planned: [ALPHA, BARNARD]
          .filter((one) => planned.includes(one.id64))
          .map((one) => ({
            system_id64: one.id64,
            system_name: one.name,
            place: at4(one),
          })),
      }),
    );
    open('/map');
    const map = await theMap();
    await waitFor(() => expect(map.namesIn('My colonies')).toHaveLength(1));
    // Not told which systems are planned until it is asked to show them.
    expect(vi.mocked(api.getHaulColonies).mock.calls[0][0]).toEqual([]);
    await fireEvent.click(layer('My plans'));
    // The colony is not there twice.
    await waitFor(() =>
      expect(map.namesIn('Planned')).toEqual(["Barnard's Star"]),
    );
    expect(map.namesIn('My colonies')).toEqual(['Alpha Centauri']);
    map.playerSelects(BARNARD.id64);
    expect(await card("Barnard's Star")).toHaveTextContent('1 build planned');
  });
});

describe('Where to buy on the map', () => {
  // The site's own answers for a real depot list among real stations
  // (tests/test_haul_sellers.py). Around Sol: four stops in three systems.
  const FAR = told.within_150 as api.HaulSellersAnswer;
  const SITE = String(FAR.market_id);
  const hand = ({
    ago = 0,
    changed = false,
    account = 'account-a',
    answer = FAR,
  } = {}) =>
    keepStations(
      account,
      FAR.market_id!,
      whereToBuyFrom(
        answer,
        new Date(Date.now() - ago).toISOString(),
        changed,
      )!,
    );
  const HAUL = `/build/haul?system=${FAR.system_id64}&buy=${SITE}`;
  const DAY = 86_400_000;
  const stops = () => screen.getByRole('list', { name: 'Fewest stops' });
  const stop = (at: number) =>
    document.querySelector<HTMLElement>(`[data-buying-stop="${at}"]`)!;

  it('opens on the numbered stops, with what to buy at each, and asks the site for nothing', async () => {
    aMember();
    hand();
    open(`/map?buy=${SITE}&view=layers`);
    const map = await theMap();
    await waitFor(() => expect(map.namesIn('Stops')).toHaveLength(3));
    expect(map.namesIn('The build')).toEqual([FAR.system_name]);
    expect(map.namesIn('Other stations').length).toBeGreaterThan(1);
    // All the stops, and Sol, in one view.
    expect(map.flights).toHaveLength(1);
    expect(map.flights[0].target.distance).toBeGreaterThan(100);
    expect(stops()).toBeVisible();
    expect(within(stops()).getAllByText(/Market .+ old/u)).toHaveLength(4);
    FAR.stops.forEach(({ goods }, at) => {
      for (const good of goods)
        expect(stop(at + 1)).toHaveTextContent(
          `${good.name} ${good.tonnes.toLocaleString()} t`,
        );
      expect(stop(at + 1)).toHaveTextContent('large pad');
    });
    expect(
      screen.getByRole('link', { name: 'Back to Where to buy' }),
    ).toHaveAttribute('href', HAUL);
    expect(document.querySelector('[data-buying-old]')).toBeNull();
    expect((await axe.run(tools())).violations).toEqual([]);

    const [third] = [FAR.stops[2].station];
    await fireEvent.click(
      stop(3).querySelector<HTMLElement>('[data-map-pick]')!,
    );
    expect(map.getSelection()?.id64).toBe(third.system_id64);
    const shown = await card(third.system_name!);
    expect(shown).toHaveTextContent('Stop 3');
    expect(shown).toHaveTextContent('Fruit and Vegetables 51 t');
    expect(shown).toHaveTextContent(/ ly from Sol/u);
    expect(address()).toBe(`/map?buy=${SITE}&view=layers`);
    expect(api.getSystemPlace).not.toHaveBeenCalled();
    expect(api.getCatalogueViewportSystems).not.toHaveBeenCalled();
  });

  it('says which stop is a long flight from its star, and lists five of its goods until the rest are asked for', async () => {
    aMember();
    hand();
    open(`/map?buy=${SITE}&view=layers`);
    await theMap();
    await waitFor(() => expect(stops()).toBeVisible());
    const { station, goods } = FAR.stops[3];
    expect(station.distance_to_arrival_ls).toBe(124_809);
    expect(goods).toHaveLength(9);
    // In the list: that stop alone, with all nine.
    expect(stops().querySelectorAll('[data-long-flight]')).toHaveLength(1);
    expect(stop(4)).toHaveTextContent('124,809 ls');
    expect(stop(4)).toHaveTextContent('A long flight in');
    expect(within(stop(4)).getAllByRole('listitem')).toHaveLength(9);

    await fireEvent.click(
      stop(4).querySelector<HTMLElement>('[data-map-pick]')!,
    );
    // Found by what they are marked with: a search by role takes long here.
    const here = (await card(station.system_name!)).querySelector(
      '[data-card-stop="4"]',
    )!;
    expect(here.querySelector('[data-long-flight]')).toBeVisible();
    expect(here).toHaveTextContent('124,809 ls from the star');
    const buy = () =>
      [...here.querySelectorAll('li')].map((good) =>
        good.textContent!.replace(/\s+/gu, ' ').trim(),
      );
    const lines = goods.map(
      (good) => `${good.name} ${good.tonnes.toLocaleString()} t`,
    );
    expect(buy()).toEqual(lines.slice(0, 5));
    const more = here.querySelector('[data-more-goods]')!;
    expect(more).toHaveTextContent('and 4 more');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await fireEvent.click(more);
    expect(buy()).toEqual(lines);
    expect(more).toHaveTextContent('Show fewer');
    await fireEvent.click(more);
    expect(buy()).toHaveLength(5);
  });

  it('is on when it comes from Haul, though it was left off, and stays off after that', async () => {
    aMember();
    hand();
    open('/map');
    await theMap();
    await screen.findByRole('switch', { name: 'Where to buy' });
    await fireEvent.click(layer('Where to buy'));
    cleanup();
    open('/map');
    const second = await theMap(1);
    await screen.findByRole('switch', { name: 'Where to buy' });
    expect(layer('Where to buy')).toHaveAttribute('aria-checked', 'false');
    expect(second.namesIn('Stops')).toEqual([]);
    cleanup();
    hand();
    open(`/map?buy=${SITE}&view=layers`);
    const third = await theMap(2);
    await waitFor(() => expect(third.namesIn('Stops')).toHaveLength(3));
  });

  it('is there after a reload, and while another system is looked at, and goes back to all the stops', async () => {
    aMember();
    hand();
    reloadStations();
    open(`/map?system=${SOL.id64}`);
    const map = await theMap();
    await waitFor(() => expect(map.namesIn('Stops')).toHaveLength(3));
    await fireEvent.click(screen.getByRole('button', { name: 'All stops' }));
    expect(address()).toBe(`/map?buy=${SITE}&view=layers`);
    await waitFor(() =>
      expect(map.flights.at(-1)!.target.distance).toBeGreaterThan(100),
    );
    // The flight log takes the panel's place, and gives it back.
    await fireEvent.click(screen.getByRole('button', { name: 'Flight log' }));
    expect(address()).toBe('/map?log=latest');
    await fireEvent.click(screen.getByRole('button', { name: 'All layers' }));
    expect(address()).toBe(`/map?buy=${SITE}&view=layers`);
  });

  it.each([
    ['a night has passed', { ago: 2 * DAY }, 'have been read again'],
    ['the build needs something else', { changed: true }, 'has changed'],
  ])('says so when %s, with the way back', async (_, how, words) => {
    aMember();
    hand(how);
    open(`/map?buy=${SITE}&view=layers`);
    await theMap();
    await waitFor(() =>
      expect(document.querySelector('[data-buying-old]')).toHaveTextContent(
        words,
      ),
    );
    expect(
      screen.getByRole('link', { name: 'Search again in Haul' }),
    ).toHaveAttribute('href', HAUL);
  });

  it.each([false, true])(
    'says when the answer is gone, on a phone: %s, and has no layer then',
    async (onPhone) => {
      phone = onPhone;
      aMember();
      open('/map?buy=together&view=layers');
      await theMap();
      const gone = await screen.findByText(/no longer kept in this tab/u);
      expect(gone).toBeVisible();
      expect(
        screen.getByRole('link', { name: 'Open Where to buy' }),
      ).toHaveAttribute('href', '/build/haul?buy=together');
      expect(screen.queryByRole('switch', { name: 'Where to buy' })).toBeNull();
      expect((await axe.run(tools())).violations).toEqual([]);
    },
  );

  it('is nobody else’s: not another account’s, and not there signed out', async () => {
    aMember('account-b');
    hand({ account: 'account-a' });
    open('/map');
    const map = await theMap();
    await screen.findByRole('switch', { name: 'My colonies' });
    expect(screen.queryByRole('switch', { name: 'Where to buy' })).toBeNull();
    expect(map.namesIn('Stops')).toEqual([]);
    await waitFor(() =>
      expect(
        sessionStorage.getItem('ed-finder:stations-for-map:v1'),
      ).toBeNull(),
    );
    hand({ account: 'account-b' });
    cleanup();
    open('/map');
    const second = await theMap(1);
    await waitFor(() => expect(second.namesIn('Stops')).toHaveLength(3));
    await signOut();
    await waitFor(() => expect(second.namesIn('Stops')).toEqual([]));
  });

  it('keeps the map as it is with no answer: no layer, and Find’s results as before', async () => {
    aMember();
    open('/map');
    await theMap();
    await screen.findByRole('switch', { name: 'My colonies' });
    expect(screen.queryByRole('switch', { name: 'Where to buy' })).toBeNull();
    expect(document.querySelector('[data-buying-gone]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'All stops' })).toBeNull();
  });
});

describe('Exobiology’s targets on the map', () => {
  // The site's own answer for real systems (tests/test_exobiology.py).
  const found = exoTargets as api.ExobiologyTargets;
  const hand = (account = 'account-a') =>
    keepTargets({
      account,
      shown: {
        lookingFor: found.looking_for.name,
        start: found.start,
        ordered: false,
        targets: found.stops.map((stop) => ({
          id64: stop.system.id64,
          name: stop.system.name,
          way: jumpsText(stop.jumps),
          what: 'Planet A 1',
        })),
        places: found.places,
      },
    });
  beforeEach(() => {
    forgetTargets();
    reloadTargets();
  });

  it('has them among all the layers, numbered, with their list, and asks the site for nothing', async () => {
    aMember();
    hand();
    // Show on map opens their own view (MapViews.test.ts).
    open('/map?buy=targets');
    await fireEvent.click(
      await screen.findByRole('button', { name: 'All layers' }),
    );
    expect(address()).toBe('/map?buy=targets&view=layers');
    const map = await theMap();
    await waitFor(() => expect(map.namesIn('Targets')).toHaveLength(10));
    expect(map.namesIn('More targets')).toHaveLength(found.stops.length - 10);
    // The numbered ones and the start, in one view.
    expect(map.flights).toHaveLength(1);
    const list = document.querySelector<HTMLElement>(
      '[data-map-list="targets"]',
    )!;
    expect(list).toBeVisible();
    expect(list).toHaveTextContent('Stop 1 · 2 jumps · Planet A 1');
    expect(
      screen.getByRole('link', { name: 'Back to Exobiology' }),
    ).toHaveAttribute('href', '/exobiology');
    expect((await axe.run(tools())).violations).toEqual([]);
    const [first] = found.stops;
    await fireEvent.click(list.querySelector<HTMLElement>('[data-map-pick]')!);
    expect(map.getSelection()?.id64).toBe(first.system.id64);
    expect(await card(first.system.name)).toHaveTextContent(
      'Exobiology · Stratum Tectonicas · Stop 1',
    );
    expect(api.getSystemPlace).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: 'All targets' }));
    expect(address()).toBe('/map?buy=targets&view=layers');
  });

  it('sends the one on the card to EDMC with what is to be done there, as a trip has it', async () => {
    aMember();
    hand();
    const [{ system }] = found.stops;
    const stop = { system_id64: system.id64, system: system.name };
    const trip = {
      route_id: '1',
      sent_at: '2026-12-22T10:00:00Z',
      kind: 'trip' as const,
      done: 0,
    };
    const sol = { system_id64: SOL.id64, system: SOL.name };
    const routes = (...stops: api.RouteStop[]) => ({
      routes: [{ ...trip, stops }],
      commanders: [],
    });
    const more = { ...stop, words: 'Planet A 1 · Look at the rings' };
    vi.mocked(api.getMyRoute).mockResolvedValue(routes(sol, more));
    vi.mocked(api.sendMyRoute).mockResolvedValue(routes(more, sol));
    open('/map?buy=targets');
    await theMap();
    await waitFor(() =>
      expect(document.querySelector('[data-map-pick]')).not.toBeNull(),
    );
    await fireEvent.click(document.querySelector('[data-map-pick]')!);
    const picked = await card(system.name);
    await fireEvent.click(
      await within(picked).findByRole('button', {
        name: `Next stop in EDMC: ${system.name}`,
      }),
    );
    expect(await within(picked).findByText('Next in EDMC')).toBeVisible();
    expect(vi.mocked(api.sendMyRoute).mock.lastCall![1].stops).toEqual([
      { ...more, put_in: true },
      sol,
    ]);
  });

  it('says when they are gone, and never shows them to another account', async () => {
    aMember('account-b');
    hand('account-a');
    open('/map?buy=targets&view=layers');
    const map = await theMap();
    expect(
      await screen.findByText(/targets are no longer kept/u),
    ).toBeVisible();
    expect(
      screen.queryByRole('switch', { name: 'Exobiology targets' }),
    ).toBeNull();
    expect(map.namesIn('Targets')).toEqual([]);
    await waitFor(() => expect(keptTargets()).toBeNull());
  });
});

describe('Bookmarks on the map', () => {
  const note = (
    system: { id64: string; name: string; x: number; y: number; z: number },
    more: Partial<api.SystemNote> = {},
  ): api.SystemNote => ({
    system_id64: parseId64(system.id64),
    system_name: system.name,
    place: at4(system),
    bookmarked: true,
    note: '',
    changed_at: '2026-12-03T10:00:00Z',
    ...more,
  });
  const ribbons = (map: FakeMap) =>
    [...map.systems.values()].filter((one) => one.icons).map((one) => one.name);

  it('starts off, and shows them with a ribbon, and the note in the list and on the card', async () => {
    aMember();
    vi.mocked(api.getSystemNotes).mockResolvedValue([
      note(ALPHA),
      note(BARNARD, { bookmarked: false, note: 'Two rings.\nCheck A 1' }),
      note({ ...SOL, id64: '1694121347427', name: 'HR 3635' }, { place: null }),
    ]);
    open('/map');
    const map = await theMap();
    await screen.findByRole('switch', { name: 'Bookmarks' });
    expect(layer('Bookmarks')).toHaveAttribute('aria-checked', 'false');
    expect(map.systemCount()).toBe(0);
    await fireEvent.click(layer('Bookmarks'));
    expect(map.namesIn('Bookmarks')).toEqual([
      'Alpha Centauri',
      "Barnard's Star",
    ]);
    // A note by itself is not a bookmark.
    expect(ribbons(map)).toEqual(['Alpha Centauri']);
    expect(layer('Bookmarks')).toHaveTextContent('3');
    await fireEvent.click(detailsOf('Bookmarks'));
    expect(
      screen.getByRole('list', { name: 'Bookmarks that are not on the map' }),
    ).toHaveTextContent('HR 3635');
    const [, second] = listed('bookmarks');
    expect(second).toHaveTextContent('Two rings. · Check A 1');
    expect((await axe.run(tools())).violations).toEqual([]);
    await fireEvent.click(second);
    expect(
      within(await card("Barnard's Star")).getByRole('button', {
        name: 'Your note',
      }),
    ).toBeVisible();
    // The card's mark and the layer are one question.
    expect(api.getSystemNotes).toHaveBeenCalledTimes(1);
  });

  it('says how to begin with none, and when they could not be read', async () => {
    aMember();
    open('/map');
    await theMap();
    await fireEvent.click(
      await screen.findByRole('switch', { name: 'Bookmarks' }),
    );
    const words = await screen.findByText(/None yet. Press Bookmark/u);
    expect(words).toBeVisible();
    cleanup();
    queryClient.clear();
    vi.mocked(api.getSystemNotes).mockRejectedValue(new Error('offline'));
    open('/map');
    await waitFor(() =>
      expect(status('bookmarks')).toHaveTextContent('Could not be read'),
    );
    expect(status('bookmarks')).toBeVisible();
  });

  it('keeps room among the map’s pictures for the numbers of the stops', async () => {
    aMember();
    vi.mocked(api.getSystemNotes).mockResolvedValue(
      SOL_BOX.systems.slice(0, 40).map((one) => note(one)),
    );
    open('/map');
    const map = await theMap();
    await fireEvent.click(
      await screen.findByRole('switch', { name: 'Bookmarks' }),
    );
    await waitFor(() => expect(map.namesIn('Bookmarks')).toHaveLength(40));
    expect(ribbons(map)).toHaveLength(25);
  });
});

describe('Where I’ve been', () => {
  const history = (
    system: { id64: string },
    more: Partial<api.JournalSystemsHistory['systems'][number]> = {},
  ) => ({
    system_id64: system.id64,
    visits: 2,
    first_visited_at: '2026-12-01T10:00:00Z',
    last_visited_at: '2026-12-04T10:00:00Z',
    bodies_scanned: 3,
    every_body_scanned: false,
    ...more,
  });
  const beenSwitch = () => layer("Where I've been");

  it('marks the stars around the chosen system and lists what is still to scan', async () => {
    aMember();
    vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue(SOL_BOX);
    vi.mocked(api.getSystemsHistory).mockResolvedValue({
      systems: [history(SOL, { every_body_scanned: true }), history(ALPHA)],
      bodies_on_record: { [ALPHA.id64]: 6, [BARNARD.id64]: 0 },
    });
    open(`/map?system=${SOL.id64}`);
    const map = await theMap();
    await waitFor(() => expect(map.systemCount()).toBe(51));
    expect(api.getSystemsHistory).not.toHaveBeenCalled();
    await fireEvent.click(beenSwitch());
    await waitFor(() =>
      expect(map.namesIn('Visited')).toEqual(['Alpha Centauri']),
    );
    expect(map.namesIn('Every body scanned by you')).toEqual(['Sol']);
    expect(map.namesIn('Not in your journals')).toHaveLength(49);
    // One question for all 51.
    expect(api.getSystemsHistory).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.getSystemsHistory).mock.calls[0][0]).toHaveLength(51);
    expect(status('been')).toHaveTextContent(
      '1 visited · 1 with every body scanned · 49 not in the journals you have uploaded',
    );
    // The live site's answer has a system called "Test" 1 ly from Sol.
    await fireEvent.click(detailsOf("Where I've been"));
    const [, first, second] = listed('been');
    expect(first).toHaveTextContent(
      'Alpha Centauri4.38 ly · visited, 3 scanned · 6 bodies on record',
    );
    expect(second).toHaveTextContent(
      "Barnard's Star5.95 ly · not in your journals · no bodies on record",
    );
    expect(
      within(second.closest('li')!).getByRole('button', {
        name: "Copy Barnard's Star",
      }),
    ).toBeInTheDocument();
    await fireEvent.click(second);
    expect(await card("Barnard's Star")).toHaveTextContent(
      'Not in the journals you have uploaded',
    );
    expect(document.body.textContent).not.toMatch(/never visited/iu);
  });

  it('left on, asks once: when the stars are in, not before', async () => {
    aMember();
    let arrive!: (box: api.CatalogueViewportResponse) => void;
    vi.mocked(api.getCatalogueViewportSystems).mockReturnValue(
      new Promise((resolve) => (arrive = resolve)),
    );
    localStorage.setItem(
      PERSISTENCE_KEYS.mapLayers,
      '{"version":1,"density":true,"journeys":false,"been":true}',
    );
    open(`/map?system=${SOL.id64}`);
    const map = await theMap();
    await waitFor(() =>
      expect(status('been')).toHaveTextContent('Reading your journals'),
    );
    expect(api.getSystemsHistory).not.toHaveBeenCalled();
    arrive(SOL_BOX);
    await waitFor(() =>
      expect(map.namesIn('Not in your journals')).toHaveLength(51),
    );
    expect(api.getSystemsHistory).toHaveBeenCalledTimes(1);
  });

  it('works with the layer of stars switched off', async () => {
    aMember();
    vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue(SOL_BOX);
    open(`/map?system=${SOL.id64}`);
    const map = await theMap();
    await fireEvent.click(layer('Stars within 15 ly'));
    await fireEvent.click(beenSwitch());
    await waitFor(() =>
      expect(map.namesIn('Not in your journals')).toHaveLength(51),
    );
    expect(map.spheres).toHaveLength(0);
    expect(status('been')).toHaveTextContent(
      'None of these is in the journals you have uploaded.',
    );
  });

  it('says so when the journals could not be read, and marks nothing', async () => {
    aMember();
    vi.mocked(api.getSystemsHistory).mockRejectedValue(new Error('offline'));
    open(`/map?system=${SOL.id64}`);
    const map = await theMap();
    await fireEvent.click(beenSwitch());
    await waitFor(() =>
      expect(status('been')).toHaveTextContent('could not be read'),
    );
    expect(map.groups.has('Not in your journals')).toBe(false);
    expect(listed('been')).toHaveLength(0);
  });

  it('still lists the chosen system where the map cannot start', async () => {
    aMember();
    failNextMap('WebGL2 is not available.');
    open(`/map?system=${SOL.id64}`);
    await screen.findByRole('alert');
    await fireEvent.click(beenSwitch());
    await waitFor(() => expect(listed('been')).toHaveLength(1));
    expect(listed('been')[0]).toHaveTextContent('Sol');
    expect(api.getSystemsHistory).toHaveBeenCalledTimes(1);
  });

  it('tags Find’s results, with one question for the page, and marks them on the map', async () => {
    aMember();
    vi.mocked(api.getSystemsHistory).mockResolvedValue({
      systems: [history(THIRD)],
      bodies_on_record: {},
    });
    open(NEAR_SOL, { anchor: SOL });
    const list = await results();
    const tag = await within(list).findByText("You've been here");
    expect(tag.closest('[data-system-result]')).toBe(line(list, THIRD));
    expect(tag.closest('[data-been-here]')).toHaveAttribute(
      'title',
      expect.stringContaining('last on 4 Dec 2026'),
    );
    expect(within(list).getAllByText("You've been here")).toHaveLength(1);
    expect(api.getSystemsHistory).toHaveBeenCalledExactlyOnceWith(
      ROWS.map((row) => row.id64),
      expect.anything(),
    );
    await fireEvent.click(
      screen.getByRole('link', { name: 'Show all on map' }),
    );
    const map = await theMap();
    await fireEvent.click(beenSwitch());
    await waitFor(() => expect(map.namesIn('Visited')).toEqual([THIRD.name]));
    expect(map.namesIn('Not in your journals')).toHaveLength(9);
  });

  it('marks the member’s notes on Find’s results and on the map’s card, with one question, and nobody else’s', async () => {
    aMember('account-a');
    vi.mocked(api.getSystemNotes).mockResolvedValue([
      {
        system_id64: THIRD.id64,
        bookmarked: true,
        note: 'Good <b>moons</b>',
        changed_at: '2026-12-03T10:00:00Z',
      },
    ]);
    open(NEAR_SOL, { anchor: SOL });
    const list = await results();
    const mark = await within(list).findByRole('button', { name: 'Your note' });
    expect(mark.closest('[data-system-result]')).toBe(line(list, THIRD));
    expect(within(list).getAllByLabelText('Bookmarked')).toHaveLength(1);
    await fireEvent.click(mark);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Good <b>moons</b>');
    await fireEvent.click(
      within(line(list, THIRD)).getByRole('link', { name: /Show on map/u }),
    );
    expect(
      within(await card(THIRD.name!)).getByRole('button', {
        name: 'Your note',
      }),
    ).toBeVisible();
    expect(api.getSystemNotes).toHaveBeenCalledTimes(1);
    vi.mocked(api.getSystemNotes).mockResolvedValue([]);
    await signIn('account-b');
    expect(screen.queryByRole('button', { name: 'Your note' })).toBeNull();
  });

  it('tags nothing in Find for another account, or signed out', async () => {
    aMember('account-a');
    vi.mocked(api.getSystemsHistory).mockResolvedValue({
      systems: [history(THIRD)],
      bodies_on_record: {},
    });
    open(NEAR_SOL, { anchor: SOL });
    const list = await results();
    await within(list).findByText("You've been here");
    vi.mocked(api.getSystemsHistory).mockReturnValue(new Promise(() => {}));
    await signIn('account-b');
    await waitFor(() =>
      expect(within(list).queryByText("You've been here")).toBeNull(),
    );
    const asked = vi.mocked(api.getSystemsHistory).mock.calls.length;
    await signOut();
    expect(within(list).queryByText("You've been here")).toBeNull();
    expect(api.getSystemsHistory).toHaveBeenCalledTimes(asked);
  });
});
