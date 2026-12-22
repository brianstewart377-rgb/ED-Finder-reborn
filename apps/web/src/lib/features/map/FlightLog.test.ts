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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { forgetKeptResults } from '$lib/features/explore/kept-results';
import {
  failNextMap,
  fakeMaps,
  resetFakeMaps,
  type FakeMap,
} from '$lib/galaxy-map/fake-almanac';
import { FLIGHT_GROUP, systemsOfDay } from '$lib/galaxy-map/flight-log';
import { forgetMapLeftAt } from '$lib/galaxy-map/left-at';
import story from '../../../../cypress/fixtures/journeys/flight-log.json';
import FindAndMapTestHost from './FindAndMapTestHost.svelte';
import { forgetFlightCommander } from './flight-log.svelte';

// The flight log on the real Map page. The network and the map's graphics are
// stood in for; the answers are the site's own for a made-up flight between
// real systems (tests/helpers/my_flights.py).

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
  getAuthSession: vi.fn(),
  getCatalogueViewportSystems: vi.fn(),
  getCommanderJournalSummary: vi.fn(),
  getCommanderTravelHeatmap: vi.fn(),
  getFlightDay: vi.fn(),
  getFlightDays: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulColonies: vi.fn(),
  getWatchlist: vi.fn(),
}));

const [ONE, TWO] = Object.keys(story.days) as (keyof typeof story.days)[];
const DAYS = story.days as Record<string, api.JournalFlightDays>;
const FLOWN = story.day as unknown as Record<
  string,
  Record<string, api.JournalFlightDay>
>;
const LONG = FLOWN[ONE]['2026-12-20'];

let phone = false;
const history: string[] = [];

function open(path: string) {
  mockedGoto.mockImplementation(async (to: string, options = {}) => {
    history.push(`${options.replaceState ? 'instead' : 'then'} ${to}`);
    mockedPage.url = new URL(to, 'http://localhost');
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
async function aMember(account_id = 'account-a'): Promise<void> {
  vi.mocked(api.getAuthSession).mockResolvedValue({
    authenticated: true,
    user: { account_id, commander_name: 'CMDR Test', is_owner: false },
  });
  await auth.bootstrap();
}
async function theMap(): Promise<FakeMap> {
  await waitFor(() =>
    expect(document.querySelector('[data-galaxy-map="ready"]')).not.toBeNull(),
  );
  return fakeMaps.at(-1)!;
}
const log = () => screen.getByRole('region', { name: 'Flight log' });
const stops = () => [...log().querySelectorAll('[data-flight-stop]')];
const theDay = () => waitFor(() => expect(stops().length).toBeGreaterThan(0));
const button = (name: string | RegExp) =>
  within(log()).getByRole('button', { name });

beforeEach(async () => {
  vi.clearAllMocks();
  queryClient.clear();
  localStorage.clear();
  sessionStorage.clear();
  resetFakeMaps();
  forgetMapLeftAt();
  forgetKeptResults();
  forgetFlightCommander();
  phone = false;
  history.length = 0;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    },
  );
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches:
      query.includes('reduced-motion') ||
      (phone && query === '(max-width: 900px)'),
  }));
  vi.stubGlobal('scrollTo', vi.fn());
  vi.mocked(api.getFlightDays).mockImplementation(
    async (_, commander) => DAYS[commander ?? ONE],
  );
  vi.mocked(api.getFlightDay).mockImplementation(
    async (day, commander) => FLOWN[commander][day],
  );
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
  vi.mocked(api.getWatchlist).mockImplementation(async (key) => ({
    sync_key: key,
    watchlist: [],
  }));
  await aMember();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('opening the flight log', () => {
  it('is one press from the layers, and shows the newest day', async () => {
    open('/map');
    await theMap();
    expect(api.getFlightDays).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: 'Flight log' }));
    await theDay();
    expect(history).toEqual(['then /map?log=latest']);
    // The browser's own time zone, and nobody chosen yet.
    expect(api.getFlightDays).toHaveBeenCalledExactlyOnceWith(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      null,
      expect.anything(),
    );
    // The day is asked for in the zone the days were counted in.
    expect(api.getFlightDay).toHaveBeenCalledExactlyOnceWith(
      '2026-12-20',
      ONE,
      'Europe/London',
      expect.anything(),
    );
    expect(button(/20 Dec 2026/u)).toBeInTheDocument();
  });

  it('says the day in large figures, and each stop in the order flown', async () => {
    open('/map?log=latest');
    await theDay();
    const sums = log().querySelector('[data-flight-sums]')!;
    for (const [name, value] of [
      ['Jumps', '6'],
      ['Light years', '252'],
      ['Bodies scanned', '13'],
      ['Earned', '72.9 M'],
    ])
      expect(
        [...sums.children].find((one) => one.textContent!.includes(name)),
      ).toHaveTextContent(value);
    expect(stops().map((one) => one.textContent)).toEqual(
      LONG.stops.map((stop) => stop.system_name),
    );
    expect(
      [...log().querySelectorAll('time')].map((one) => one.textContent),
    ).toEqual(['18:58', '19:06', '19:14', '20:22', '21:20', '22:15']);
    expect(log()).toHaveTextContent('Sampled Stratum Tectonicas');
    expect(
      within(log()).getAllByRole('button', { name: 'Copy Eta Carinae' }),
    ).toHaveLength(2);
    expect(button('Times: Europe/London')).toBeInTheDocument();
  });

  it('comes back to the layers, on the system it was opened from', async () => {
    open('/map?system=10477373803');
    await theMap();
    const [layers, flights] = ['Layers', 'Flight log'].map((name) =>
      screen.getByRole('button', { name }),
    );
    await fireEvent.click(flights);
    await theDay();
    await fireEvent.click(layers);
    expect(history).toEqual([
      'then /map?log=latest',
      'then /map?system=10477373803',
    ]);
    expect(screen.getByRole('heading', { name: 'Layers' })).toBeInTheDocument();
  });

  it('is where My journeys sends a member for one day', async () => {
    open('/map');
    await theMap();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Flight log, a day at a time' }),
    );
    await theDay();
    expect(document.querySelector('[data-map-list="journeys"]')).toBeNull();
  });
});

describe('the day on the map', () => {
  it('is a line with its stops, in one view, and goes with the log', async () => {
    open('/map?log=latest');
    const map = await theMap();
    await waitFor(() => expect(map.lines).toHaveLength(1));
    expect(map.namesIn(FLIGHT_GROUP)).toEqual(
      systemsOfDay(LONG).map((one) => one.name),
    );
    expect(map.flights).toHaveLength(1);
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    await waitFor(() => expect(map.lines).toHaveLength(0));
    expect(map.systemCount()).toBe(0);
  });

  it('looks at a stop that is pressed, and offers its System page', async () => {
    open('/map?log=latest');
    const map = await theMap();
    await waitFor(() => expect(map.lines).toHaveLength(1));
    await fireEvent.click(stops()[3]);
    expect(map.getSelection()?.id64).toBe(LONG.stops[3].system_id64);
    const card = await screen.findByRole('region', {
      name: LONG.stops[3].system_name!,
    });
    expect(
      within(card).getByRole('link', { name: 'System page' }),
    ).toHaveAttribute('href', `/system?system=${LONG.stops[3].system_id64}`);
    expect(card).toHaveTextContent('19:14, 8 first discoveries');
    expect(stops()[3]).toHaveAttribute('aria-current', 'true');
    // And all of it again.
    await fireEvent.click(button('Show whole route'));
    expect(map.flights).toHaveLength(2);
  });

  it('keeps the log while the stars round a stop are shown', async () => {
    open('/map?log=2026-12-20');
    const map = await theMap();
    await waitFor(() => expect(map.lines).toHaveLength(1));
    await fireEvent.click(stops()[1]);
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Show the stars around it' }),
    );
    expect(history).toEqual([
      `then /map?system=${LONG.stops[1].system_id64}&log=2026-12-20`,
    ]);
    await theDay();
    await fireEvent.click(button('Show whole route'));
    expect(history.at(-1)).toBe('then /map?log=2026-12-20');
  });

  it('on a phone gives way to the map', async () => {
    phone = true;
    open('/map');
    const map = await theMap();
    await fireEvent.click(document.querySelector('[data-map-log-show]')!);
    await waitFor(() => expect(map.lines).toHaveLength(1));
    const panel = document.getElementById('map-tools')!;
    expect(panel).not.toHaveAttribute('hidden');
    await fireEvent.click(stops()[2]);
    expect(panel).toHaveAttribute('hidden');
    await screen.findByRole('region', { name: LONG.stops[2].system_name! });
  });

  it('still lists the day where the map cannot start', async () => {
    failNextMap('no graphics card');
    open('/map?log=latest');
    await theDay();
    expect(
      within(log()).queryByRole('button', { name: 'Show whole route' }),
    ).toBeNull();
    await fireEvent.click(stops()[1]);
    await screen.findByRole('region', { name: LONG.stops[1].system_name! });
  });
});

describe('going from day to day', () => {
  it('steps to the days that have something, and stops at the ends', async () => {
    open('/map?log=latest');
    await theDay();
    expect(button('No newer day')).toBeDisabled();
    await fireEvent.click(button('Older: 19 December 2026'));
    // The 18th has nothing in it.
    await fireEvent.click(button('Older: 17 December 2026'));
    await waitFor(() => expect(stops()).toHaveLength(2));
    expect(button('No older day')).toBeDisabled();
    // Back leaves the log: it does not go through every day looked at.
    expect(history).toEqual([
      'instead /map?log=2026-12-19',
      'instead /map?log=2026-12-17',
    ]);
  });

  it('goes to a date from a calendar that offers only days with something', async () => {
    open('/map?log=latest');
    await theDay();
    const date = button(/20 Dec 2026/u);
    await fireEvent.click(date);
    const days = within(log()).getByRole('group', {
      name: 'Days with flights',
    });
    expect(
      within(days)
        .getAllByRole('button')
        .map((one) => one.textContent),
    ).toEqual(['17', '19', '20']);
    expect(
      within(days).getByRole('button', { name: '20 December 2026' }),
    ).toHaveAttribute('aria-current', 'date');
    await fireEvent.click(
      within(days).getByRole('button', { name: '17 December 2026' }),
    );
    await tick();
    expect(date).toHaveAttribute('aria-expanded', 'false');
    expect(date).toHaveFocus();
    expect(date).toHaveTextContent('17 Dec 2026');
  });

  it('shuts the calendar with Escape, and nothing round it', async () => {
    open('/map?log=latest');
    await theDay();
    await fireEvent.click(stops()[1]);
    const date = button(/20 Dec 2026/u);
    await fireEvent.click(date);
    await fireEvent.keyDown(button('19 December 2026'), { key: 'Escape' });
    expect(date).toHaveAttribute('aria-expanded', 'false');
    expect(date).toHaveFocus();
    expect(document.querySelector('[data-map-card]')).not.toBeNull();
  });

  it('opens the nearest day for an address of a day with nothing', async () => {
    open('/map?log=2026-12-18');
    await theDay();
    expect(button(/17 Dec 2026/u)).toBeInTheDocument();
  });

  it('says where some of the way is missing', async () => {
    vi.mocked(api.getFlightDay).mockResolvedValue({
      ...LONG,
      stops: LONG.stops.map((stop, at) =>
        at === 2 ? { ...stop, joined: false } : stop,
      ),
    });
    open('/map?log=latest');
    await theDay();
    expect(
      within(log()).getAllByText('Some of the way is not in your journals'),
    ).toHaveLength(1);
  });

  it('opens a day of hundreds of stops with the first sixty', async () => {
    const many = Array.from(
      { length: 300 },
      (_, at) => LONG.stops[1 + (at % 6)],
    );
    vi.mocked(api.getFlightDay).mockResolvedValue({ ...LONG, stops: many });
    open('/map?log=latest');
    await theDay();
    expect(stops()).toHaveLength(60);
    await fireEvent.click(button('Show all 300'));
    expect(stops()).toHaveLength(300);
  });
});

describe('whose log it is', () => {
  it('changes commander, and stays with them after another page', async () => {
    const { unmount } = open('/map?log=latest');
    await theDay();
    await fireEvent.change(
      within(log()).getByRole('combobox', { name: 'Commander' }),
      {
        target: { value: TWO },
      },
    );
    await waitFor(() => expect(button(/30 Nov 2026/u)).toBeInTheDocument());
    unmount();
    open('/map?log=latest');
    await theDay();
    expect(button(/30 Nov 2026/u)).toBeInTheDocument();
  });

  it('asks again without a commander who has left the account', async () => {
    open('/map?log=latest');
    await theDay();
    vi.mocked(api.getFlightDays).mockImplementation(async (_, commander) => {
      if (commander)
        throw new api.ApiError(404, '/api/v1/journal/flight-log/days', {});
      return DAYS[ONE];
    });
    await fireEvent.change(
      within(log()).getByRole('combobox', { name: 'Commander' }),
      {
        target: { value: TWO },
      },
    );
    await waitFor(() => expect(button(/20 Dec 2026/u)).toBeInTheDocument());
  });

  it('has no choice of commander for one alone', async () => {
    vi.mocked(api.getFlightDays).mockResolvedValue({
      ...DAYS[ONE],
      commanders: DAYS[ONE].commanders.slice(0, 1),
    });
    open('/map?log=latest');
    await theDay();
    expect(within(log()).queryByRole('combobox')).toBeNull();
  });

  it('never shows one account’s day to the next', async () => {
    open('/map?log=latest');
    const map = await theMap();
    await waitFor(() => expect(map.lines).toHaveLength(1));
    vi.mocked(api.getFlightDays).mockReturnValue(new Promise(() => {}));
    await aMember('account-b');
    await waitFor(() => expect(map.lines).toHaveLength(0));
    expect(stops()).toHaveLength(0);
  });

  it('is one line to a visitor who is not signed in, and asks nothing', async () => {
    vi.mocked(api.getAuthSession).mockResolvedValue({
      authenticated: false,
      user: null,
    });
    await auth.bootstrap();
    open('/map?log=latest');
    await theMap();
    await waitFor(() =>
      expect(log()).toHaveTextContent(
        /^\s*Sign in to see your flights, a day at a time\.\s*$/u,
      ),
    );
    expect(within(log()).getByRole('link')).toHaveAttribute('href', '/account');
    expect(api.getFlightDays).not.toHaveBeenCalled();
    expect(api.getFlightDay).not.toHaveBeenCalled();
  });

  it('says how to fill an empty log', async () => {
    vi.mocked(api.getFlightDays).mockResolvedValue({
      ...DAYS[ONE],
      commanders: [],
      commander_id: null,
      days: [],
    });
    open('/map?log=latest');
    await waitFor(() => expect(log()).toHaveTextContent('No flights yet.'));
    expect(log()).toHaveTextContent('tick “Send my exploration to ED-Finder”');
    expect(
      within(log()).getByRole('link', { name: 'Account page' }),
    ).toHaveAttribute('href', '/account');
    expect(api.getFlightDay).not.toHaveBeenCalled();
  });

  it('takes a day off the page when the site stops answering, and tries again', async () => {
    vi.mocked(api.getFlightDay).mockRejectedValueOnce(
      new api.ApiError(503, '/api', {}),
    );
    open('/map?log=latest');
    await waitFor(() =>
      expect(log()).toHaveTextContent('That day could not be read just now.'),
    );
    await fireEvent.click(button('Try again'));
    await theDay();
    const map = await theMap();
    await waitFor(() => expect(map.lines).toHaveLength(1));
    vi.mocked(api.getFlightDays).mockRejectedValue(
      new api.ApiError(401, '/api', {}),
    );
    await queryClient.invalidateQueries();
    await waitFor(() => expect(log()).toHaveTextContent('Sign in'));
    expect(stops()).toHaveLength(0);
    // Nor is the route left on the map.
    await waitFor(() => expect(map.lines).toHaveLength(0));
  });
});

it.each([false, true])(
  'passes axe with the calendar open, on a phone: %s',
  async (onPhone) => {
    phone = onPhone;
    open('/map?log=latest');
    await theMap();
    if (onPhone)
      await fireEvent.click(document.querySelector('[data-map-log-show]')!);
    await theDay();
    await fireEvent.click(button(/20 Dec 2026/u));
    const result = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  },
);
