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
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { commanderShown } from '$lib/persistence/stores';
import { forgetKeptResults } from '$lib/features/explore/kept-results';
import {
  failNextMap,
  fakeMaps,
  resetFakeMaps,
  type FakeMap,
} from '$lib/galaxy-map/fake-almanac';
import { FLIGHT_GROUP, systemsOfDay } from '$lib/galaxy-map/flight-log';
import { forgetMapLeftAt } from '$lib/galaxy-map/left-at';
import { TRIP_GROUP } from '$lib/galaxy-map/trip';
import story from '../../../../cypress/fixtures/journeys/flight-log.json';
import trips from '../../../../cypress/fixtures/journeys/trips.json';
import FindAndMapTestHost from './FindAndMapTestHost.svelte';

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
  addTrip: vi.fn(),
  changeTrip: vi.fn(),
  getAuthSession: vi.fn(),
  getCatalogueViewportSystems: vi.fn(),
  getCommanderJournalSummary: vi.fn(),
  getCommanderTravelHeatmap: vi.fn(),
  getFlightDay: vi.fn(),
  getFlightDays: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulColonies: vi.fn(),
  getTrip: vi.fn(),
  getTrips: vi.fn(),
  removeTrip: vi.fn(),
}));

const DAYS = story.days as api.JournalFlightDays;
const [FIRST, SECOND] = DAYS.commanders;
const [ONE, TWO] = [FIRST.commander_id, SECOND.commander_id];
const FLOWN = {
  ...story.day,
  everybody: story.everybody,
} as unknown as Record<string, Record<string, api.JournalFlightDay>>;
const LONG = FLOWN[ONE]['2026-12-20'];
const TRIPS = trips.trips as Record<string, api.JournalTrips>;
const [GOING, WHOLE] = Object.values(
  trips.trip,
) as unknown as api.JournalTripFlown[];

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
  commanderShown.set('all');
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
      (phone && query === '(max-width: 56.25rem)'),
  }));
  vi.stubGlobal('scrollTo', vi.fn());
  vi.mocked(api.getFlightDays).mockResolvedValue(DAYS);
  vi.mocked(api.getFlightDay).mockImplementation(
    async (day, commander) => FLOWN[commander ?? 'everybody'][day],
  );
  vi.mocked(api.getTrips).mockImplementation(
    async (commander) => TRIPS[commander ?? 'everybody'],
  );
  vi.mocked(api.getTrip).mockImplementation(async (id) =>
    [GOING, WHOLE].find((one) => one.trip.trip_id === id)!,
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
    // The browser's own time zone.
    expect(api.getFlightDays).toHaveBeenCalledExactlyOnceWith(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      expect.anything(),
    );
    // The day is asked for in the zone the days were counted in.
    expect(api.getFlightDay).toHaveBeenCalledExactlyOnceWith(
      '2026-12-20',
      null,
      'Europe/London',
      expect.anything(),
    );
    expect(button(/20 Dec 2026/u)).toBeInTheDocument();
  });

  it('says the day in large figures, and each stop in the order flown', async () => {
    open('/map?log=latest');
    await theDay();
    const sums = log().querySelector('[data-flight-sums]')!;
    // One way to start a trip, beside the route it is about.
    expect(button('Start a trip here').closest('.route-head')).not.toBeNull();
    for (const [name, value] of [
      ['Jumps', '6'],
      ['Light years flown', '206'],
      ['on a carrier', '1 of the jumps was on a carrier: 47 more light years'],
      ['Bodies scanned', '13'],
      ['Sold', '72.9 M'],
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
    expect(screen.getByRole('group', { name: 'Layers' })).toBeVisible();
  });

  it('is where My journeys sends a member for one day', async () => {
    open('/map');
    await theMap();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Details of My journeys' }),
    );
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
    expect(card).toHaveTextContent('19:14, Test Pilot, 8 first discoveries');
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
    // And this one is the other commander's.
    await fireEvent.click(button('Older: 30 November 2026'));
    expect(button('No older day')).toBeDisabled();
    // Back leaves the log: it does not go through every day looked at.
    expect(history).toEqual([
      'instead /map?log=2026-12-19',
      'instead /map?log=2026-12-17',
      'instead /map?log=2026-11-30',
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

  it('says from when to when a time of play is missing, also at the day’s end', async () => {
    const hole = {
      from_at: '2026-12-20T17:52:00+00:00',
      to_at: '2026-12-21T11:02:00+00:00',
    };
    const last = LONG.stops.length - 1;
    vi.mocked(api.getFlightDay).mockResolvedValue({
      ...LONG,
      stops: LONG.stops.map((stop, at) =>
        at === 2
          ? { ...stop, joined: false, hole_before: hole }
          : at === last
            ? { ...stop, hole_after: { ...hole, sure: false } }
            : stop,
      ),
    });
    open('/map?log=latest');
    await theDay();
    const said = [...log().querySelectorAll('[data-flight-hole]')];
    const what =
      '20 December, 17:52 to 21 December, 11:02 Press Send past journals in EDMC on the PC you played on, or upload them.';
    expect(
      said.map((one) => one.textContent?.trim().replace(/\s+/gu, ' ')),
    ).toEqual([
      `Missing from your journals: ${what}`,
      // A carrier may have moved them, but a sale proves that lines are missing.
      `Likely missing from your journals: ${what}`,
    ]);
    expect(said[1].nextElementSibling).toBeNull();
    // In place of the line that only says that something is.
    expect(
      within(log()).queryByText('Some of the way is not in your journals'),
    ).toBeNull();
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

describe('named trips', () => {
  const theTrip = (trip: api.JournalTripFlown) =>
    `/map?log=${trip.trip.trip_id}`;
  const sums = () => log().querySelector('[data-trip-sums]')!;
  const box = (name: string | RegExp) => within(log()).getByLabelText(name);
  const type = (name: string, value: string) =>
    fireEvent.input(box(name), { target: { value } });

  it('are listed with their days, and one opens with its sums and its route', async () => {
    open('/map?log=latest');
    const map = await theMap();
    await theDay();
    expect(api.getTrip).not.toHaveBeenCalled();
    await fireEvent.click(button('Trips'));
    // The day's route goes with the day.
    await waitFor(() => expect(map.lines).toHaveLength(0));
    const listed = within(log()).getAllByRole('listitem');
    expect(listed.map((one) => one.textContent!.replace(/\s+/gu, ' '))).toEqual(
      [
        expect.stringContaining(
          'To the nebula Test Pilot · Since 20 Dec 2026 Still going',
        ),
        expect.stringContaining(
          'Carina, the long way Test Pilot · 17 Dec 2026 to 20 Dec 2026',
        ),
      ],
    );
    await fireEvent.click(button(/Carina, the long way/u));
    await waitFor(() => expect(sums()).not.toBeNull());
    for (const [name, value] of [
      ['Jumps', '9'],
      ['Jumps', '1 of them on a carrier'],
      ['Light years flown', '282'],
      ['Light years flown', 'And 47 light years on a carrier'],
      ['Bodies scanned', '14'],
      ['First discoveries', '9'],
      ['Samples', '3'],
      ['Sold for', '72.9 M'],
    ])
      expect(
        [...sums().children].find((one) => one.textContent!.includes(name)),
      ).toHaveTextContent(value);
    // Two lines: the journal between two of its days was lost.
    await waitFor(() => expect(map.lines).toHaveLength(2));
    expect(map.namesIn(TRIP_GROUP)).toHaveLength(6);
    expect(log()).toHaveTextContent('Some of the way is not in your journals.');
    // One flight to the day, and one to all of the trip.
    expect(map.flights).toHaveLength(2);
    expect(button('Show whole route')).toBeInTheDocument();
    expect(history).toEqual([
      'instead /map?log=trips',
      `instead ${theTrip(WHOLE)}`,
    ]);
    expect(api.getTrip).toHaveBeenCalledExactlyOnceWith(
      WHOLE.trip.trip_id,
      'Europe/London',
      expect.anything(),
    );
    expect((await axe.run(log())).violations).toEqual([]);
  });

  it('opens by its address, whosever it is, and goes to one of its days', async () => {
    vi.mocked(api.getTrip).mockResolvedValue({
      ...WHOLE,
      trip: { ...WHOLE.trip, commander_id: TWO },
    });
    vi.mocked(api.getTrips).mockResolvedValueOnce(TRIPS[TWO]);
    open(theTrip(WHOLE));
    const map = await theMap();
    await waitFor(() => expect(map.lines).toHaveLength(2));
    // Their own days with flights: the second flew on none of the trip's.
    expect(log()).toHaveTextContent('Second Pilot · 17 Dec 2026');
    expect(log()).not.toHaveTextContent('days with flights');
    cleanup();
    vi.mocked(api.getTrip).mockResolvedValue(WHOLE);
    queryClient.clear();
    open(theTrip(WHOLE));
    await waitFor(() => expect(sums()).not.toBeNull());
    await fireEvent.click(within(log()).getByText('Its 3 days with flights'));
    await fireEvent.click(button('19 December 2026'));
    await theDay();
    expect(history.at(-1)).toBe('instead /map?log=2026-12-19');
  });

  it('are named from the day that is open, and still going with no last day', async () => {
    vi.mocked(api.addTrip).mockResolvedValue(GOING.trip);
    open('/map?log=2026-12-19');
    await theDay();
    await fireEvent.click(await within(log()).findByText('Start a trip here'));
    expect(box('Name')).toHaveFocus();
    expect(box('First day')).toHaveValue('2026-12-19');
    expect(box(/Last day/u)).toHaveValue('');
    // A name first.
    await fireEvent.click(button('Start trip'));
    expect(within(log()).getByRole('alert')).toHaveTextContent('a name');
    await type('Name', '  To the nebula ');
    await fireEvent.click(button('Start trip'));
    await waitFor(() => expect(sums()).not.toBeNull());
    expect(api.addTrip).toHaveBeenCalledExactlyOnceWith({
      name: 'To the nebula',
      first_day: '2026-12-19',
      last_day: null,
      commander_id: ONE,
    });
    expect(history.at(-1)).toBe(`instead ${theTrip(GOING)}`);
  });

  it('keep what was typed when the site refuses it, and say why', async () => {
    vi.mocked(api.addTrip).mockRejectedValue(
      new ApiError(409, 'conflict', { detail: 'You have 200 trips.' }),
    );
    open('/map?log=2026-12-19');
    await theDay();
    await fireEvent.click(await within(log()).findByText('Start a trip here'));
    await type('Name', 'One more');
    await fireEvent.click(button('Start trip'));
    await waitFor(() =>
      expect(within(log()).getByRole('alert')).toHaveTextContent(
        'You have 200 trips.',
      ),
    );
    expect(box('Name')).toHaveValue('One more');
    await fireEvent.click(button('Cancel'));
    await tick();
    expect(button('Start a trip here')).toHaveFocus();
  });

  it('are shown on each of their days, and one still going can be ended there', async () => {
    vi.mocked(api.changeTrip).mockResolvedValue(GOING.trip);
    open('/map?log=2026-12-20');
    await theDay();
    await waitFor(() => expect(button('To the nebula')).toBeInTheDocument());
    expect(button('Carina, the long way')).toBeInTheDocument();
    // Only the one that is still going can be ended.
    expect(within(log()).queryAllByText('End here')).toHaveLength(1);
    await fireEvent.click(button('End here: To the nebula'));
    expect(api.changeTrip).toHaveBeenCalledExactlyOnceWith(GOING.trip.trip_id, {
      name: 'To the nebula',
      first_day: '2026-12-20',
      last_day: '2026-12-20',
    });
    await waitFor(() => expect(api.getTrips).toHaveBeenCalledTimes(2));
    await fireEvent.click(button('Older: 19 December 2026'));
    await waitFor(() =>
      expect(within(log()).queryByText('To the nebula')).toBeNull(),
    );
    expect(button('Carina, the long way')).toBeInTheDocument();
  });

  it('can be changed, and deleted after a second word', async () => {
    vi.mocked(api.changeTrip).mockResolvedValue(WHOLE.trip);
    vi.mocked(api.removeTrip).mockResolvedValue();
    open(theTrip(WHOLE));
    await waitFor(() => expect(sums()).not.toBeNull());
    await fireEvent.click(button('Change'));
    expect(box('Name')).toHaveValue('Carina, the long way');
    await type('First day', '2026-12-21');
    await fireEvent.click(button('Save'));
    expect(within(log()).getByRole('alert')).toHaveTextContent(
      'The last day is before the first.',
    );
    expect(api.changeTrip).not.toHaveBeenCalled();
    await type('First day', '2026-12-18');
    await type('Name', 'Carina');
    await fireEvent.click(button('Save'));
    await waitFor(() =>
      expect(api.changeTrip).toHaveBeenCalledExactlyOnceWith(
        WHOLE.trip.trip_id,
        { name: 'Carina', first_day: '2026-12-18', last_day: '2026-12-20' },
      ),
    );
    // Its sums are asked for again: they are of other days now.
    await waitFor(() => expect(api.getTrip).toHaveBeenCalledTimes(2));
    await fireEvent.click(await within(log()).findByText('Delete'));
    await waitFor(() => expect(button('Keep it')).toHaveFocus());
    expect(log()).toHaveTextContent('your journals stay');
    expect(api.removeTrip).not.toHaveBeenCalled();
    await fireEvent.click(button('Delete trip'));
    await waitFor(() => expect(history.at(-1)).toBe('instead /map?log=trips'));
    expect(api.removeTrip).toHaveBeenCalledExactlyOnceWith(WHOLE.trip.trip_id);
  });

  it('say when a long route is thinned, when one is too long, and when it is gone', async () => {
    vi.mocked(api.getTrip).mockResolvedValueOnce({ ...WHOLE, one_in: 3 });
    open(theTrip(WHOLE));
    await waitFor(() =>
      expect(log()).toHaveTextContent('the map has every 3rd stop of it'),
    );
    for (const [status, said] of [
      [422, 'too many jumps to add up'],
      [404, 'You have no such trip'],
      [503, 'could not be added up just now'],
    ] as const) {
      cleanup();
      queryClient.clear();
      vi.mocked(api.getTrip).mockRejectedValue(new ApiError(status, 'no', {}));
      open(theTrip(WHOLE));
      await waitFor(() => expect(log()).toHaveTextContent(said));
      expect(sums()).toBeNull();
    }
  });

  it('are not offered while the site has no place for them, and the days work', async () => {
    vi.mocked(api.getTrips).mockResolvedValue({ ready: false, trips: [] });
    open('/map?log=latest');
    await theDay();
    expect(within(log()).queryByText('Start a trip here')).toBeNull();
    await fireEvent.click(button('Trips'));
    expect(log()).toHaveTextContent('Trips are not ready on this site yet.');
  });

  it('go with the sign-in, from the panel and the map', async () => {
    open(theTrip(WHOLE));
    const map = await theMap();
    await waitFor(() => expect(map.lines).toHaveLength(2));
    vi.mocked(api.getFlightDays).mockReturnValue(new Promise(() => {}));
    vi.mocked(api.getTrip).mockReturnValue(new Promise(() => {}));
    await aMember('account-b');
    await waitFor(() => expect(map.lines).toHaveLength(0));
    expect(log()).not.toHaveTextContent('Carina, the long way');
  });

  it('are the chosen commander’s own', async () => {
    open('/map?log=trips');
    await waitFor(() => expect(button(/To the nebula/u)).toBeInTheDocument());
    expect(button(/To the nebula/u)).toHaveTextContent('Test Pilot · Since');
    await fireEvent.click(button('Second Pilot'));
    await waitFor(() => expect(log()).toHaveTextContent('No trips yet.'));
    await fireEvent.click(button('Test Pilot'));
    await waitFor(() => expect(button(/To the nebula/u)).toBeInTheDocument());
    // Whose they are goes without saying now.
    expect(button(/To the nebula/u)).not.toHaveTextContent('Test Pilot');
  });

  it('are asked whose, on a day both flew', async () => {
    const both = story.both as unknown as api.JournalFlightDay;
    vi.mocked(api.getFlightDays).mockResolvedValue({
      ...DAYS,
      commanders: [FIRST, { ...SECOND, days: [both.day] }],
    });
    vi.mocked(api.getFlightDay).mockResolvedValue(both);
    vi.mocked(api.addTrip).mockResolvedValue(GOING.trip);
    open('/map?log=latest');
    await theDay();
    await waitFor(() =>
      expect(button('Start a trip here')).toBeInTheDocument(),
    );
    await fireEvent.click(button('Start a trip here'));
    await fireEvent.change(within(log()).getByLabelText('Whose trip'), {
      target: { value: TWO },
    });
    await fireEvent.input(within(log()).getByLabelText('Name'), {
      target: { value: 'After them' },
    });
    await fireEvent.click(button('Start trip'));
    await waitFor(() =>
      expect(api.addTrip).toHaveBeenCalledExactlyOnceWith({
        name: 'After them',
        first_day: both.day,
        last_day: null,
        commander_id: TWO,
      }),
    );
  });
});

describe('whose log it is', () => {
  it('is of all of them at first, each stop with whose it is', async () => {
    const both = story.both as unknown as api.JournalFlightDay;
    vi.mocked(api.getFlightDay).mockResolvedValue(both);
    open('/map?log=latest');
    const map = await theMap();
    await theDay();
    expect(button('All')).toHaveAttribute('aria-pressed', 'true');
    const whose = [...log().querySelectorAll('[data-flight-whose]')].map(
      (one) => one.textContent,
    );
    expect(whose).toEqual(
      both.stops.map((stop) =>
        stop.commander_id === ONE ? 'Test Pilot' : 'Second Pilot',
      ),
    );
    expect(new Set(whose).size).toBe(2);
    expect(log().querySelector('[data-flight-sums]')).toHaveTextContent('251');
    // A route each, and nothing missing: nobody flew from one to the other.
    await waitFor(() => expect(map.lines).toHaveLength(2));
    expect(log()).not.toHaveTextContent('not in your journals');
    expect((await axe.run(log())).violations).toEqual([]);
  });

  it('changes commander for every page, and stays with them', async () => {
    const { unmount } = open('/map?log=latest');
    await theDay();
    expect(log().querySelector('[data-flight-whose]')).toHaveTextContent(
      'Test Pilot',
    );
    const asked = vi.mocked(api.getFlightDays).mock.calls.length;
    await fireEvent.click(button('Second Pilot'));
    await waitFor(() => expect(button(/30 Nov 2026/u)).toBeInTheDocument());
    // This one lost a ship that day: a sentence in the list, and no warning.
    await waitFor(() =>
      expect(
        [...log().querySelectorAll('[data-flight-death]')].map(
          (line) => line.textContent,
        ),
      ).toEqual([
        'You died here at 13:31. Lost unsold: 1 sample and 2 scanned bodies, worth about 95.3 M.',
      ]),
    );
    expect(log()).toHaveTextContent('You set off again from somewhere else');
    expect(log()).not.toHaveTextContent('not in your journals');
    expect(log().querySelector('[data-flight-whose]')).toBeNull();
    expect(within(log()).queryByRole('alert')).toBeNull();
    // The days came with everybody's in them: nothing is asked again.
    expect(api.getFlightDays).toHaveBeenCalledTimes(asked);
    // The choice Haul, Build and My samples go by.
    expect(get(commanderShown).value).toBe(SECOND.journal_fid);
    unmount();
    open('/map?log=latest');
    await theDay();
    expect(button(/30 Nov 2026/u)).toBeInTheDocument();
  });

  it('is of all of them when the one chosen has left the account', async () => {
    commanderShown.set('F1000009');
    open('/map?log=latest');
    await theDay();
    expect(button('All')).toHaveAttribute('aria-pressed', 'true');
    expect(button(/20 Dec 2026/u)).toBeInTheDocument();
  });

  it('has no choice of commander for one alone', async () => {
    vi.mocked(api.getFlightDays).mockResolvedValue({
      ...DAYS,
      commanders: [FIRST],
    });
    open('/map?log=latest');
    await theDay();
    expect(within(log()).queryByRole('button', { name: 'All' })).toBeNull();
    expect(log().querySelector('[data-flight-whose]')).toBeNull();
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
      ...DAYS,
      commanders: [],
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
