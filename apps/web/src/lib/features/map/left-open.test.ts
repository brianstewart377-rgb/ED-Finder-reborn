import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { queryClient } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import { forgetKeptResults } from '$lib/features/explore/kept-results';
import { fakeMaps, resetFakeMaps } from '$lib/galaxy-map/fake-almanac';
import { forgetMapLeftAt } from '$lib/galaxy-map/left-at';
import { commanderShown } from '$lib/persistence/stores';
import story from '../../../../cypress/fixtures/journeys/flight-log.json';
import FindAndMapTestHost from './FindAndMapTestHost.svelte';

// The Map page left open in a tab beside the game: what the game changes shows
// by itself, and nothing the member has open goes. The network and the map's
// graphics are stood in for.

const { mockedPage } = vi.hoisted(() => ({
  mockedPage: {
    url: new URL('http://localhost/map'),
    state: {} as App.PageState,
  },
}));
vi.mock('$app/state', () => ({ page: mockedPage }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock(
  '@elite-dangerous-almanac/galaxy-map',
  () => import('$lib/galaxy-map/fake-almanac'),
);
vi.mock('@elite-dangerous-almanac/galaxy-map/nebulae', () => ({ nebulae: {} }));
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  getAuthSession: vi.fn(),
  getChanges: vi.fn(),
  getCatalogueViewportSystems: vi.fn(),
  getFlightDay: vi.fn(),
  getFlightDays: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulColonies: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getTrips: vi.fn(),
}));

const MINUTE = 60_000;
const NOW = new Date('2026-12-20T21:30:00Z');
const SOL = { id64: '10477373803', name: 'Sol', x: 0, y: 0, z: 0 };
const ACHENAR = {
  id64: '164098653',
  name: 'Achenar',
  x: 67.5,
  y: -119.46875,
  z: 24.84375,
};
const DAYS = story.days as api.JournalFlightDays;
const DAY = (
  story.everybody as unknown as Record<string, api.JournalFlightDay>
)['2026-12-20'];

const carrier = (
  { id64, name, x, y, z }: typeof SOL,
  minutesAgo: number,
  jump: api.HaulCarrierPlace['jump'] = null,
): api.HaulCarrierPlace => ({
  carrier_id: '3700000007',
  callsign: 'AAA-000',
  commander_name: 'Test Commander One',
  system_id64: id64,
  system_name: name,
  seen_at: new Date(Date.now() - minutesAgo * MINUTE).toISOString(),
  place: { x, y, z },
  jump,
});
const known = (...carriers: api.HaulCarrierPlace[]) =>
  vi.mocked(api.getHaulCarriers).mockResolvedValue({ ready: true, carriers });
const listed = (layer: string) => [
  ...document.querySelectorAll<HTMLElement>(
    `[data-map-list="${layer}"] [data-map-pick]`,
  ),
];
const later = (minutes: number) =>
  vi.advanceTimersByTimeAsync(minutes * MINUTE);

function open(path: string): void {
  render(FindAndMapTestHost, {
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

beforeEach(async () => {
  vi.useFakeTimers({
    toFake: ['Date', 'setInterval', 'clearInterval'],
    now: NOW,
  });
  vi.clearAllMocks();
  queryClient.clear();
  localStorage.clear();
  sessionStorage.clear();
  resetFakeMaps();
  forgetMapLeftAt();
  forgetKeptResults();
  commanderShown.set('all');
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    },
  );
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('scrollTo', vi.fn());
  vi.mocked(api.getFlightDays).mockResolvedValue(DAYS);
  vi.mocked(api.getTrips).mockResolvedValue({ ready: true, trips: [] });
  vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue({
    systems: [],
    truncated: false,
  });
  vi.mocked(api.getHaulColonies).mockResolvedValue({
    colonies: [],
    claims_known: true,
    planned: [],
  });
  known();
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({});
  fakeChanges.begin('account-a');
  vi.mocked(api.getChanges).mockImplementation(fakeChanges.answer);
  vi.mocked(api.getAuthSession).mockResolvedValue({
    authenticated: true,
    user: {
      account_id: 'account-a',
      commander_name: 'Test Commander One',
      is_owner: false,
    },
  });
  await auth.bootstrap();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const calls = (what: keyof typeof api) =>
  vi.mocked(api[what] as () => unknown).mock.calls.length;
/** The tab goes behind another one, or comes back. */
function tabIs(visibilityState: DocumentVisibilityState): void {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visibilityState);
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
}

describe('the map left open beside the game', () => {
  const theCarrier = () => listed('carriers')[0]?.textContent ?? 'none';
  const theMap = () => fakeMaps.at(-1)!;

  it('goes along with a carrier that has jumped', async () => {
    known(
      carrier(SOL, 2, {
        system_id64: ACHENAR.id64,
        system_name: ACHENAR.name,
        leaves_at: new Date(NOW.valueOf() + 15 * MINUTE).toISOString(),
      }),
    );
    open('/map');
    await waitFor(() => expect(theCarrier()).toContain('Sol'));
    expect(theCarrier()).toContain('seen 2 minutes ago');
    expect(theCarrier()).toMatch(/Leaves for Achenar in \d/u);
    known(carrier(ACHENAR, 0));
    fakeChanges.tell('carriers');
    await later(1);
    expect(theCarrier()).toContain('Achenar');
    expect(theCarrier()).not.toContain('Leaves for');
    expect(theMap().namesIn('My carriers')).toEqual(['Achenar']);
  });

  it('counts on while nothing is new, and wakes no graphics for that', async () => {
    known(carrier(SOL, 2));
    open('/map');
    await waitFor(() => expect(theCarrier()).toContain('seen 2 minutes ago'));
    await waitFor(() =>
      expect(theMap().namesIn('My carriers')).toEqual(['Sol']),
    );
    // Once for what it was given as it opened.
    await vi.advanceTimersByTimeAsync(100);
    expect(theMap().wakes).toBe(1);
    const { wakes, fills, adds } = theMap();
    await later(5);
    expect(theCarrier()).toContain('seen 7 minutes ago');
    expect(theMap()).toMatchObject({ wakes, fills, adds });
  });

  it('keeps what it has while the site does not answer, and lets go of it once the sign-in has ended', async () => {
    known(carrier(SOL, 2));
    open('/map');
    await waitFor(() => expect(theCarrier()).toContain('Sol'));
    vi.mocked(api.getHaulCarriers).mockRejectedValue(new Error('away'));
    vi.mocked(api.getHaulColonies).mockRejectedValue(new Error('away'));
    fakeChanges.tell('carriers', 'haul');
    await later(10);
    // Once more every minute.
    expect(calls('getHaulCarriers')).toBeGreaterThan(5);
    expect(calls('getHaulCarriers')).toBeLessThan(14);
    expect(theCarrier()).toContain('seen 12 minutes ago');
    expect(document.body).not.toHaveTextContent('Could not be read just now');
    const ended = new ApiError(401, 'Unauthorized', {
      detail: 'Sign-in required',
    });
    vi.mocked(api.getHaulCarriers).mockRejectedValue(ended);
    vi.mocked(api.getChanges).mockRejectedValue(ended);
    await later(1);
    expect(theCarrier()).toBe('none');
    expect(theMap().namesIn('My carriers')).toEqual([]);
  });

  it('asks little in an hour, nothing while its tab is hidden, and at once when it is looked at again', async () => {
    known(carrier(SOL, 2));
    open('/map');
    await waitFor(() => expect(theCarrier()).toContain('Sol'));
    await later(60);
    expect(calls('getChanges')).toBeLessThanOrEqual(242);
    // As it opens, and then every quarter of an hour.
    expect(calls('getHaulCarriers')).toBeLessThanOrEqual(6);
    expect(calls('getHaulColonies')).toBeLessThanOrEqual(6);
    tabIs('hidden');
    const all = () =>
      calls('getChanges') + calls('getHaulCarriers') + calls('getHaulColonies');
    const before = all();
    await later(180);
    expect(all()).toBe(before);
    known(carrier(ACHENAR, 0));
    tabIs('visible');
    await waitFor(() => expect(theCarrier()).toContain('Achenar'));
  });
});

describe('the flight log left open beside the game', () => {
  const stops = () => [
    ...document.querySelectorAll<HTMLElement>('[data-flight-stop]'),
  ];
  const upTo = (count: number): api.JournalFlightDay => ({
    ...DAY,
    stops: DAY.stops.slice(0, count),
  });

  it('gets the stops of the day as they are flown, and shuts nothing', async () => {
    vi.mocked(api.getFlightDay).mockResolvedValue(upTo(2));
    open('/map?log=latest');
    await waitFor(() => expect(stops()).toHaveLength(2));
    await waitFor(() =>
      expect(
        document.querySelector('[data-galaxy-map="ready"]'),
      ).not.toBeNull(),
    );
    await fireEvent.click(stops()[0]);
    const flights = fakeMaps.at(-1)!.flights.length;
    const card = () =>
      document.querySelector<HTMLElement>('[data-map-card]')?.dataset.mapCard;
    await waitFor(() => expect(card()).toBeDefined());
    const picked = card();
    vi.mocked(api.getFlightDay).mockResolvedValue(upTo(4));
    fakeChanges.tell('flown', 'place');
    await later(1.5);
    expect(stops()).toHaveLength(4);
    expect(card()).toBe(picked);
    // The camera stays where the member has it.
    expect(fakeMaps.at(-1)!.flights).toHaveLength(flights);
  });

  it('asks for a day that is over once', async () => {
    vi.mocked(api.getFlightDay).mockResolvedValue(DAY);
    const [, before] = DAYS.commanders
      .flatMap(({ days }) => days)
      .sort()
      .reverse();
    open(`/map?log=${before}`);
    await waitFor(() => expect(stops().length).toBeGreaterThan(0));
    for (let minute = 0; minute < 60; minute += 2) {
      fakeChanges.tell('flown', 'place');
      await later(2);
    }
    expect(calls('getFlightDay')).toBe(1);
    expect(calls('getFlightDays')).toBeLessThanOrEqual(14);
  });
});
