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
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { auth } from '$lib/auth/auth';
import FindAndMapTestHost from '$lib/features/map/FindAndMapTestHost.svelte';
import { fakeMaps, resetFakeMaps } from '$lib/galaxy-map/fake-almanac';
import { forgetMapLeftAt } from '$lib/galaxy-map/left-at';
import { TRIP_AHEAD_GROUP } from '$lib/galaxy-map/trip-ahead';
import {
  ONE,
  theRoutes,
  TWO,
} from '$lib/features/route/__fixtures__/the-routes';
import { sameStops } from '$lib/features/route/my-route.svelte';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import flownTrips from '../../../../cypress/fixtures/journeys/trips.json';
import { whosePlace } from '$lib/features/last-seen/whose-place';
import { cameOfInWords, dayToday } from './flown';
import { commanderShown, exobiology } from '$lib/persistence/stores';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import selling from '../../../../cypress/fixtures/journeys/exobiology-where-to-sell.json';
import {
  byTheDay,
  doneOf,
  isTrip,
  sentAgain,
  toRoute,
  tripPart,
} from './trip-ahead';

// Planned trips on the real Map page. The network and the map's graphics are
// stood in for: the site here keeps what it is sent, as the real one does.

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
  addTripAhead: vi.fn(),
  autocompleteSystems: vi.fn(),
  changeTripAhead: vi.fn(),
  endTrip: vi.fn(),
  getAuthSession: vi.fn(),
  getCanClaim: vi.fn(),
  getCatalogueViewportSystems: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getFlightDay: vi.fn(),
  getFlightDays: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulColonies: vi.fn(),
  getSystemNotes: vi.fn(),
  getTrip: vi.fn(),
  getTrips: vi.fn(),
  getTripsAhead: vi.fn(),
  getWhereToSellFrom: vi.fn(),
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  removeTripAhead: vi.fn(),
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
}));

const PLACES = recorded.places as api.TripsAhead['places'];
const STOPS: api.TripAheadStop[] = recorded.stops
  .slice(0, 6)
  .map(({ system }) => ({ system_id64: system.id64, system: system.name }));
const HERE = recorded.start;
const ID = '00000000-0000-4000-8000-000000000059';
const SELL = selling.samples.nearest;

const trip = (more: Partial<api.TripAhead> = {}): api.TripAhead => ({
  trip_id: ID,
  name: 'Carina, twice',
  stops: STOPS,
  ends_there: false,
  version: 1,
  changed_at: '2026-12-23T12:00:00Z',
  ...more,
});
/** What the site keeps. */
let kept: api.TripAhead[] = [];
let ready = true;

function open(path: string) {
  mockedGoto.mockImplementation(async (to: string) => {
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
async function session(signedIn: boolean): Promise<void> {
  vi.mocked(api.getAuthSession).mockResolvedValue(
    signedIn
      ? {
          authenticated: true,
          user: {
            account_id: 'account-a',
            commander_name: 'Test Commander One',
            is_owner: false,
          },
        }
      : { authenticated: false, user: null },
  );
  await auth.bootstrap();
}
const log = () => screen.getByRole('region', { name: 'Flight log' });
const button = (name: string | RegExp) =>
  within(log()).getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
/** The first system under the box; a list to pick from has options too. */
const suggested = () =>
  waitFor(() => {
    const found = document.querySelector('#system-suggestions [role=option]');
    expect(found).not.toBeNull();
    return found!;
  });
const rows = () => [
  ...log().querySelectorAll<HTMLElement>('[data-planned-stop]'),
];
const names = () =>
  rows().map(
    (row) => row.querySelector('.name')!.firstElementChild!.textContent,
  );
const said = () => log().querySelector('[data-planned-said]')!.textContent;
const whole = () =>
  log()
    .querySelector('[data-planned-whole]')!
    .textContent!.replaceAll(/\s+/gu, ' ')
    .trim();
const theTrip = async (path = `/map?log=planned-${ID}`) => {
  open(path);
  await waitFor(() => expect(rows().length).toBeGreaterThan(0));
};
const drawn = () =>
  waitFor(() => {
    const map = fakeMaps.at(-1);
    expect(map).toBeDefined();
    return map!;
  });

beforeEach(async () => {
  vi.clearAllMocks();
  queryClient.clear();
  localStorage.clear();
  sessionStorage.clear();
  exobiology.set({ ...exobiology.read().value, jumpRange: '' });
  resetFakeMaps();
  forgetMapLeftAt();
  whosePlace.pick(null);
  [kept, ready] = [[trip()], true];
  theRoutes.clear();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    },
  );
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduced-motion'),
  }));
  vi.stubGlobal('scrollTo', vi.fn());
  vi.mocked(api.getTripsAhead).mockImplementation(async () => ({
    ready,
    trips: structuredClone(kept),
    places: PLACES,
  }));
  vi.mocked(api.addTripAhead).mockImplementation(async (_, plan) => {
    const now = trip({
      ...plan,
      trip_id: `00000000-0000-4000-8000-0000000000${60 + kept.length}`,
    });
    kept = [now, ...kept];
    return { saved: true, now, places: PLACES };
  });
  vi.mocked(api.changeTripAhead).mockImplementation(
    async (_, id, was, { name, stops, ends_there }) => {
      const before = kept.find((one) => one.trip_id === id) ?? null;
      if (before?.version !== was)
        return { saved: false, now: before, places: PLACES };
      const now = {
        ...before,
        name,
        stops: [...stops],
        ends_there,
        version: was + 1,
      };
      kept = [now, ...kept.filter((one) => one.trip_id !== id)];
      return { saved: true, now, places: PLACES };
    },
  );
  vi.mocked(api.removeTripAhead).mockImplementation(async (_, id) => {
    kept = kept.filter((one) => one.trip_id !== id);
  });
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
    system: HERE,
    seen_at: '2026-12-23T11:00:00Z',
    source: 'plugin',
    longest_jump: { ly: 30, at: '2026-12-23T11:00:00Z' },
    place: PLACES[HERE.id64],
  });
  vi.mocked(api.getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [
      {
        carrier_id: '3700000000',
        callsign: 'AAA-000',
        system_id64: STOPS[5].system_id64,
        system_name: STOPS[5].system,
        place: PLACES[STOPS[5].system_id64],
      },
    ],
  });
  vi.mocked(api.getFlightDays).mockResolvedValue({
    commanders: [],
    time_zone: 'Europe/London',
  });
  vi.mocked(api.getTrips).mockResolvedValue({ ready: true, trips: [] });
  vi.mocked(api.getHaulColonies).mockResolvedValue({
    colonies: [],
    claims_known: true,
    planned: [],
  });
  vi.mocked(api.getSystemNotes).mockResolvedValue([]);
  vi.mocked(api.getCanClaim).mockRejectedValue(new Error('not asked here'));
  vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue({
    systems: [],
    truncated: false,
  });
  await session(true);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the planned trips', () => {
  it('are under Planned, whatever the journals say, and ask for no day', async () => {
    open('/map?log=trips');
    await waitFor(() => button('Planned'));
    expect(api.getTripsAhead).not.toHaveBeenCalled();
    await press('Planned');
    expect(mockedPage.url.search).toBe('?log=planned');
    await waitFor(() => expect(log()).toHaveTextContent('6 systems'));
    expect(log()).toHaveTextContent('Carina, twice');
    expect(api.getFlightDay).not.toHaveBeenCalled();
    await press(/Carina, twice/u);
    expect(mockedPage.url.search).toBe(`?log=planned-${ID}`);
    expect(names()).toEqual(STOPS.map((one) => one.system));
    await press('All planned trips');
    expect(mockedPage.url.search).toBe('?log=planned');
  });

  it('say which were flown, after the ones still to fly', async () => {
    kept = [
      trip({ flown: true }),
      trip({ trip_id: ID.replace(/.$/u, '8'), name: 'Next week' }),
    ];
    open('/map?log=planned');
    await waitFor(() => button(/Next week/u));
    const rows = [...log().querySelectorAll('[data-planned-trip]')];
    expect(
      rows.map((row) => row.textContent!.replace(/\s+/gu, ' ').trim()),
    ).toEqual(['Next week 6 systems', 'Carina, twice 6 systems Flown']);
  });

  it('start with one press, named by the day, and a second of the day has a name of its own', async () => {
    const first = byTheDay([]);
    expect(first).toMatch(/^Trip of \d{1,2} [A-Z]\p{L}+$/u);
    kept = [trip({ name: first })];
    open('/map?log=planned');
    await waitFor(() => button(/New trip/u));
    await press(/New trip/u);
    await waitFor(() =>
      expect(screen.getByLabelText('Name')).toHaveValue(`${first} (2)`),
    );
    expect(api.addTripAhead).toHaveBeenCalledExactlyOnceWith('account-a', {
      name: `${first} (2)`,
      stops: [],
      ends_there: false,
    });
    // Nothing to order or to send yet.
    expect(log().querySelector('[data-planned-order]')).toBeNull();
    expect(log().querySelector('[data-planned-send]')).toBeNull();
  });

  it('are for members, and wait for the site to have a place for them', async () => {
    await session(false);
    open('/map?log=planned');
    await waitFor(() =>
      expect(log()).toHaveTextContent('Sign in to keep a trip.'),
    );
    expect(api.getTripsAhead).not.toHaveBeenCalled();
    cleanup();
    ready = false;
    await session(true);
    open('/map?log=planned');
    await waitFor(() =>
      expect(log()).toHaveTextContent('Planned trips are not ready on this'),
    );
  });
});

describe('one trip', () => {
  it('says how far it is in all and to each, from where they are', async () => {
    await theTrip();
    await waitFor(() =>
      expect(whole()).toMatch(/^[\d.]+ ly about \d+ jumps$/u),
    );
    // What is set once is one line until it is asked for.
    const setting = log().querySelector('[data-planned-setting]')!;
    const line = setting.querySelector('summary')!;
    expect(line).toHaveTextContent(
      'Carina, twice, from Eta Carinae (where you are), 30 ly a jump',
    );
    const from = screen.getByLabelText('From');
    expect(from).not.toBeVisible();
    await fireEvent.click(line);
    expect(from).toBeVisible();
    expect(from).toHaveValue('here');
    expect(from).toHaveTextContent('Eta Carinae (where you are)');
    expect(rows()[0]).toHaveTextContent('2 jumps');
    // A longer range, kept with the one of the Exobiology page.
    const before = Number(/(\d+) jump/u.exec(whole())![1]);
    await fireEvent.input(screen.getByLabelText('Jump range, ly'), {
      target: { value: '8' },
    });
    await fireEvent.change(screen.getByLabelText('Jump range, ly'));
    expect(Number(/(\d+) jump/u.exec(whole())![1])).toBeGreaterThan(before);
    expect(exobiology.read().value.jumpRange).toBe('8');
    expect(line).toHaveTextContent('8 ly a jump');
    // From the first stop there is no way to it.
    await fireEvent.change(from, { target: { value: 'first' } });
    expect(rows()[0]).not.toHaveTextContent('ly');
  });

  it('begins where the one of two commanders is who flies it, with how far that one jumps', async () => {
    const seen = (at: number, minutesAgo: number, ly: number) => ({
      system: { id64: STOPS[at].system_id64, name: STOPS[at].system },
      place: PLACES[STOPS[at].system_id64],
      seen_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
      source: 'plugin' as const,
      longest_jump: { ly, at: '2026-12-23T11:00:00Z' },
    });
    const one = {
      ...seen(4, 9, 30),
      commander: 'Test Commander One',
      journal_fid: 'F1',
    };
    const two = {
      ...seen(5, 17, 14.2),
      commander: 'Test Commander Two',
      journal_fid: 'F2',
    };
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
      ...one,
      commanders: [one, two],
    });
    await theTrip();
    const line = () =>
      log().querySelector('[data-planned-setting] summary')!.textContent;
    await waitFor(() =>
      expect(line()).toContain(
        `from ${STOPS[4].system} (Test Commander One, 9 minutes ago), 30 ly a jump`,
      ),
    );
    const from = screen.getByLabelText('From');
    expect(
      within(from)
        .getAllByRole('option', { hidden: true })
        .map((option) => option.textContent),
    ).toEqual([
      `${STOPS[4].system} (Test Commander One, 9 minutes ago)`,
      `${STOPS[5].system} (Test Commander Two, 17 minutes ago)`,
      `${STOPS[5].system} (carrier AAA-000)`,
      'The first stop',
    ]);
    // The figure is no setting of the ship's, and the page says what it is.
    const said = () =>
      log()
        .querySelector('[data-planned-range-is]')!
        .textContent!.replaceAll(/\s+/gu, ' ')
        .trim();
    const box = screen.getByLabelText('Jump range, ly');
    expect(box).toHaveAccessibleDescription(said());
    expect(said()).toBe(
      "30 ly is your longest jump lately. Type your ship's own if you fly another.",
    );
    await fireEvent.change(from, { target: { value: 'hereF2' } });
    expect(line()).toContain('(Test Commander Two, 17 minutes ago), 14.2 ly');
    expect(said()).toContain('14.2 ly is your longest jump lately.');
    await fireEvent.input(box, { target: { value: '16' } });
    expect(said()).toBe('Your longest jump lately was 14.2 ly.');
    await fireEvent.input(box, { target: { value: '' } });
    // Unless it is said, it is the one whose place is gone by, and not the one
    // whose builds are looked at.
    cleanup();
    commanderShown.set('F2');
    await theTrip();
    await waitFor(() => expect(line()).toContain('Test Commander One'));
    commanderShown.set('all');
    whosePlace.pick({ fid: 'F2', during: '' });
    await waitFor(() => expect(line()).toContain('Test Commander Two'));
  });

  it('stays with the one it was opened for while the other one is seen too', async () => {
    const seen = (who: 'One' | 'Two', at: number, minutesAgo: number) => ({
      system: { id64: STOPS[at].system_id64, name: STOPS[at].system },
      place: PLACES[STOPS[at].system_id64],
      seen_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
      source: 'plugin' as const,
      longest_jump: { ly: 30, at: '2026-12-23T11:00:00Z' },
      commander: `Test Commander ${who}`,
      journal_fid: who === 'One' ? 'F1' : 'F2',
      plays: { now: playing.includes(who), since: '2026-12-23T11:00:00Z' },
    });
    let playing = ['One', 'Two'];
    const answers = (...commanders: ReturnType<typeof seen>[]) =>
      vi
        .mocked(api.getExobiologyLastSeen)
        .mockResolvedValue({ ...commanders[0], commanders });
    const line = () =>
      log().querySelector('[data-planned-setting] summary')!.textContent;
    const lookAgain = async () => {
      const { calls } = vi.mocked(api.getExobiologyLastSeen).mock;
      const before = calls.length;
      await queryClient.invalidateQueries();
      await waitFor(() => expect(calls.length).toBeGreaterThan(before));
      await new Promise((done) => setTimeout(done, 0));
    };
    answers(seen('One', 4, 0), seen('Two', 5, 1));
    await theTrip();
    await waitFor(() => expect(line()).toContain('Test Commander One'));
    const way = whole();
    for (const minutesAgo of [1, 9]) {
      answers(seen('Two', 5, 0), seen('One', 4, minutesAgo));
      await lookAgain();
      expect(line()).toContain('Test Commander One');
      expect(whole()).toBe(way);
    }
    // That one has stopped, and it is the other one who flies.
    playing = ['Two'];
    answers(seen('Two', 5, 0), seen('One', 4, 1));
    await lookAgain();
    await waitFor(() => expect(line()).toContain('Test Commander Two'));
  });

  it('begins where the one is who has it in EDMC, though the other flew last', async () => {
    const seen = (whose: typeof ONE, at: number, minutesAgo: number) => ({
      system: { id64: STOPS[at].system_id64, name: STOPS[at].system },
      place: PLACES[STOPS[at].system_id64],
      seen_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
      source: 'plugin' as const,
      commander: whose.commander_name,
      journal_fid: whose.journal_fid,
    });
    const commanders = [seen(ONE, 4, 2), seen(TWO, 5, 17)];
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
      ...commanders[0],
      commanders,
    });
    theRoutes.commanders = [ONE, TWO];
    const has = (whose: typeof ONE, done: number) =>
      theRoutes.has({
        kind: 'trip',
        stops: toRoute(STOPS),
        done,
        commander: whose.journal_fid,
      });
    const line = () =>
      log().querySelector('[data-planned-setting] summary')!.textContent;
    const behind = () =>
      rows().filter((row) => row.textContent!.includes('Done')).length;
    has(TWO, 1);
    await theTrip();
    await waitFor(() =>
      expect(line()).toContain(
        `from ${STOPS[5].system} (Test Commander Two, 17 minutes ago)`,
      ),
    );
    expect(behind()).toBe(1);
    // Both have it: whoever flew last, with how far that one is.
    cleanup();
    queryClient.clear();
    has(ONE, 3);
    commanderShown.set(TWO.journal_fid);
    await theTrip();
    await waitFor(() => expect(line()).toContain('Test Commander One'));
    expect(behind()).toBe(3);
    commanderShown.set('all');
  });

  it('looks along the way only once it knows where they set out from', async () => {
    let answer: (seen: api.ExobiologyLastSeen) => void = () => {};
    vi.mocked(api.getExobiologyLastSeen).mockReturnValue(
      new Promise((done) => (answer = done)),
    );
    await theTrip();
    const look = await screen.findByRole('button', {
      name: 'Worth a stop?',
    });
    expect(look).toBeDisabled();
    // Nothing known of where they are: from the first stop, then.
    answer({ system: null });
    await waitFor(() => expect(look).toBeEnabled());
  });

  it('says no jumps where nothing is known of the ship', async () => {
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({ system: null });
    await theTrip();
    await waitFor(() => expect(whole()).toMatch(/^[\d.]+ ly$/u));
    expect(rows()[1]).not.toHaveTextContent('jump');
  });

  it('is put in a good order in one press, and back in another', async () => {
    kept = [
      trip({
        stops: [...STOPS].sort((a, b) => (a.system > b.system ? 1 : -1)),
      }),
    ];
    await theTrip();
    await waitFor(() => expect(whole()).toContain('jumps'));
    const before = names();
    await press('Put in a good order');
    await waitFor(() =>
      expect(said()).toMatch(/^[\d,]+ (jumps|ly) instead of [\d,]+/u),
    );
    const after = names();
    expect(after).not.toEqual(before);
    await waitFor(() =>
      expect(kept[0].stops.map((one) => one.system)).toEqual(after),
    );
    await press('Undo');
    expect(names()).toEqual(before);
    expect(log().querySelector('[data-planned-undo]')).toBeNull();
    await waitFor(() =>
      expect(kept[0].stops.map((one) => one.system)).toEqual(before),
    );
  });

  it('is moved with the keys of its handle, and the keyboard stays on it', async () => {
    await theTrip();
    const [first, second, third] = STOPS.map((one) => one.system);
    const handle = button(`Move ${third}`);
    handle.focus();
    await fireEvent.keyDown(handle, { key: 'ArrowUp' });
    expect(names().slice(0, 3)).toEqual([first, third, second]);
    expect(said()).toBe(`${third} is now stop 2 of 6.`);
    await fireEvent.keyDown(handle, { key: 'End' });
    expect(names().at(-1)).toBe(third);
    await fireEvent.keyDown(handle, { key: 'ArrowDown' });
    expect(said()).toBe(`${third} is the last stop already.`);
    await waitFor(() => expect(button(`Move ${third}`)).toHaveFocus());
    await fireEvent.keyDown(handle, { key: 'Home' });
    expect(names()[0]).toBe(third);
    await press(`Take ${third} off`);
    expect(names().slice(0, 2)).toEqual([first, second]);
    await waitFor(() => expect(button(`Take ${first} off`)).toHaveFocus());
    await press('Undo');
    expect(names()[0]).toBe(third);
    // Several quick ones are kept one after another, and end as the last.
    await waitFor(() =>
      expect(kept[0].stops.map((one) => one.system)).toEqual(names()),
    );
  });

  it('is moved with one press at a time, by whoever cannot drag', async () => {
    await theTrip();
    const [first, second] = STOPS.map((one) => one.system);
    expect(screen.queryByRole('button', { name: /^Move .+ up$/u })).toBeNull();
    await press(`Move ${second}`);
    expect(button(`Move ${second}`)).toHaveAttribute('aria-expanded', 'true');
    await press(`Move ${second} up`);
    expect(names().slice(0, 2)).toEqual([second, first]);
    // At the top there is only down, and the keyboard goes back to the handle.
    expect(button(`Move ${second} up`)).toBeDisabled();
    await waitFor(() => expect(button(`Move ${second}`)).toHaveFocus());
    await press(`Move ${second} down`);
    expect(names().slice(0, 2)).toEqual([first, second]);
    await waitFor(() => expect(button(`Move ${second} down`)).toHaveFocus());
  });

  describe('dragged by its handle', () => {
    // Rows of 40 pixels, one under the other: this browser lays nothing out.
    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(
        40,
      );
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(
        function (this: HTMLElement) {
          return this.dataset.row
            ? 40 * [...this.parentElement!.children].indexOf(this)
            : 0;
        },
      );
    });
    afterEach(() => vi.restoreAllMocks());
    const take = (name: string, clientY: number) =>
      fireEvent.pointerDown(button(`Move ${name}`), {
        pointerId: 1,
        isPrimary: true,
        button: 0,
        clientY,
      });
    const to = (clientY: number) =>
      fireEvent.pointerMove(window, { pointerId: 1, clientY });

    it('stands where it would go, with the figures of that way, and is kept once it is let go', async () => {
      await theTrip();
      const before = names();
      const way = whole();
      await take(before[0], 20);
      await to(150);
      const after = [...before.slice(1, 4), before[0], ...before.slice(4)];
      expect(names()).toEqual(after);
      expect(rows()[3]).toHaveClass('dragged');
      expect(whole()).not.toBe(way);
      expect(api.changeTripAhead).not.toHaveBeenCalled();
      await fireEvent.pointerUp(window, { pointerId: 1, clientY: 150 });
      expect(said()).toBe(`${before[0]} is now stop 4 of 6.`);
      expect(names()).toEqual(after);
      await waitFor(() =>
        expect(kept[0].stops.map((one) => one.system)).toEqual(after),
      );
      // The click that a browser sends after it is not a press of the handle.
      await press(`Move ${before[0]}`);
      expect(button(`Move ${before[0]}`)).toHaveAttribute(
        'aria-expanded',
        'false',
      );
    });

    it('goes back with Escape, and nothing else hears that', async () => {
      await theTrip();
      const before = names();
      await take(before[4], 180);
      await to(10);
      expect(names()[0]).toBe(before[4]);
      const heard = vi.fn();
      document.body.addEventListener('keydown', heard);
      await fireEvent.keyDown(document.body, { key: 'Escape' });
      document.body.removeEventListener('keydown', heard);
      expect(names()).toEqual(before);
      expect(heard).not.toHaveBeenCalled();
      await fireEvent.pointerUp(window, { pointerId: 1, clientY: 10 });
      expect(names()).toEqual(before);
      expect(api.changeTripAhead).not.toHaveBeenCalled();
    });
  });

  it('gets systems by their name, before an end that stays the end', async () => {
    kept = [trip({ stops: STOPS.slice(0, 2), ends_there: true })];
    vi.mocked(api.autocompleteSystems).mockResolvedValue({
      results: [
        { id64: STOPS[2].system_id64, name: STOPS[2].system, x: 0, y: 0, z: 0 },
      ],
    } as unknown as Awaited<ReturnType<typeof api.autocompleteSystems>>);
    await theTrip();
    const box = screen.getByLabelText('Add a system');
    const choose = async () => {
      await fireEvent.input(box, { target: { value: 'NGC' } });
      await fireEvent.click(await suggested());
    };
    await choose();
    expect(names()).toEqual(
      [STOPS[0], STOPS[2], STOPS[1]].map((one) => one.system),
    );
    expect(box).toHaveValue('');
    await choose();
    expect(said()).toBe(`${STOPS[2].system} is in the trip already.`);
    expect(names()).toHaveLength(3);
  });

  it('can end where samples are sold, near its last stop', async () => {
    vi.mocked(api.getWhereToSellFrom).mockResolvedValue({
      ...(selling as api.ExobiologyWhereToSell),
      samples: { nearest: SELL as api.ExobiologySellingStation },
    });
    await theTrip();
    await press('End where I can sell samples');
    await waitFor(() => expect(names()).toHaveLength(7));
    expect(api.getWhereToSellFrom).toHaveBeenCalledExactlyOnceWith(
      STOPS[5].system_id64,
    );
    expect(said()).toContain(`It ends at ${SELL.name} in ${SELL.system.name}`);
    expect(rows()[6]).toHaveTextContent(`Sell samples at ${SELL.name}`);
    expect(screen.getByLabelText('The last one stays last')).toBeChecked();
    // The site here does not know where that is, and it is not counted as Sol.
    await waitFor(() => expect(rows()[6]).toHaveTextContent('No known place'));
    expect(log().querySelector('[data-planned-lost]')).toHaveTextContent(
      '1 system with no known place: not counted.',
    );
  });

  it('can end at their own port instead, with how far each is and when it was seen', async () => {
    vi.mocked(api.getWhereToSellFrom).mockResolvedValue(
      selling as api.ExobiologyWhereToSell,
    );
    await theTrip();
    await press('End where I can sell samples');
    const choice = await screen.findByRole('group', { name: 'Where to end' });
    const [nearest, own] = [...choice.querySelectorAll('p')].map((one) =>
      one.textContent!.replace(/\s+/gu, ' ').trim(),
    );
    expect(nearest).toMatch(/^The nearest The Pipework NGC 5315/u);
    expect(own).toMatch(
      /^Your own port Zhuravleva Landing CPD-65 2513, [\d,.]+ ly from .+ Vista Genomics seen on \d+ \w+ 2026\./u,
    );
    // Nothing is changed before one is chosen.
    expect(names()).toHaveLength(6);
    await press('End here: Zhuravleva Landing');
    await waitFor(() => expect(names()).toHaveLength(7));
    expect(rows()[6]).toHaveTextContent('Sell samples at Zhuravleva Landing');
    expect(screen.queryByRole('group', { name: 'Where to end' })).toBeNull();
  });

  it('can end at their own carrier, with the jump it was asked for', async () => {
    const leaves_at = new Date(Date.now() + 30 * 60_000).toISOString();
    vi.mocked(api.getWhereToSellFrom).mockResolvedValue({
      ...(selling as api.ExobiologyWhereToSell),
      samples: {
        nearest: SELL as api.ExobiologySellingStation,
        carrier: {
          carrier_id: '3700000011',
          callsign: 'ABC-011',
          system: { id64: '1694121347427', name: 'HR 3635' },
          distance_ly: 12.4,
          sold_at: '2026-12-20T20:00:00Z',
          jump: { system: { id64: '10477373803', name: 'Sol' }, leaves_at },
        },
      },
    });
    await theTrip();
    await press('End where I can sell samples');
    const choice = await screen.findByRole('group', { name: 'Where to end' });
    const [mine, nearest] = [...choice.querySelectorAll('p')].map((one) =>
      one.textContent!.replace(/\s+/gu, ' ').trim(),
    );
    // The nearest of them first.
    expect(mine).toMatch(
      /^Your carrier ABC-011 HR 3635, 12\.4 ly from .+ You last sold there on 20 December 2026\. Leaves for Sol/u,
    );
    expect(nearest).toMatch(/^The nearest station The Pipework/u);
    await press('End here: your carrier ABC-011');
    await waitFor(() => expect(names()).toHaveLength(7));
    expect(said()).toContain('It ends at your carrier ABC-011 in HR 3635');
    expect(rows()[6]).toHaveTextContent('Sell samples at your carrier ABC-011');
  });

  it('has a note at each stop, written on the page or brought from the bookmarks', async () => {
    vi.mocked(api.getSystemNotes).mockResolvedValue([
      {
        system_id64: STOPS[3].system_id64,
        note: 'Look at the ring.\r\n\tThen the moon.',
      },
    ] as unknown as api.SystemNote[]);
    vi.mocked(api.autocompleteSystems).mockResolvedValue({
      results: [
        { id64: STOPS[3].system_id64, name: STOPS[3].system, x: 0, y: 0, z: 0 },
      ],
    } as unknown as Awaited<ReturnType<typeof api.autocompleteSystems>>);
    const [first, second] = STOPS;
    kept = [
      trip({ stops: [first, { ...second, words: 'Planet 3' }, STOPS[2]] }),
    ];
    await theTrip();
    const box = (at: number) =>
      within(rows()[at]).getByRole('textbox', {
        name: `Note for ${STOPS[at].system}`,
      });
    const words = () => kept[0].stops.map((one) => one.words);

    await press(`Write a note for ${first.system}`);
    expect(box(0)).toHaveFocus();
    await fireEvent.input(box(0), {
      target: { value: '  Land at\n the lake ' },
    });
    await fireEvent.keyDown(box(0), { key: 'Enter' });
    await waitFor(() =>
      expect(words()).toEqual(['Land at · the lake', 'Planet 3', undefined]),
    );
    expect(rows()[0]).toHaveTextContent('Land at · the lake');
    // The keyboard is back on the pencil.
    expect(button(`Change the note for ${first.system}`)).toHaveFocus();
    // Escape leaves it as it was, and a box that is left keeps what is in it.
    await press(`Change the note for ${second.system}`);
    expect(box(1)).toHaveValue('Planet 3');
    await fireEvent.input(box(1), { target: { value: 'Not this' } });
    await fireEvent.keyDown(box(1), { key: 'Escape' });
    expect(rows()[1]).toHaveTextContent('Planet 3');
    await press(`Change the note for ${second.system}`);
    await fireEvent.input(box(1), { target: { value: '' } });
    await fireEvent.blur(box(1));
    await waitFor(() =>
      expect(words()).toEqual(['Land at · the lake', undefined, undefined]),
    );
    expect(api.changeTripAhead).toHaveBeenCalledTimes(2);

    // One with a note of theirs comes with it, and all of it goes to EDMC.
    await fireEvent.input(screen.getByLabelText('Add a system'), {
      target: { value: 'NGC' },
    });
    await fireEvent.click(await suggested());
    expect(rows()[3]).toHaveTextContent('Look at the ring. · Then the moon.');
    await waitFor(() => button('Send to EDMC'));
    await press('Send to EDMC');
    await waitFor(() => expect(theRoutes.routes).toHaveLength(1));
    expect(theRoutes.routes[0].stops.map((stop) => stop.words)).toEqual([
      'Land at · the lake',
      undefined,
      undefined,
      'Look at the ring. · Then the moon.',
    ]);
  });

  it('says it when another device changed it, and shows that one', async () => {
    await theTrip();
    kept = [trip({ version: 4, stops: STOPS.slice(0, 3) })];
    await press(`Take ${STOPS[5].system} off`);
    await waitFor(() =>
      expect(log()).toHaveTextContent('It was changed on another device'),
    );
    expect(names()).toHaveLength(3);
    expect(kept[0].version).toBe(4);
  });

  it('keeps a change on the screen that could not be kept, to try again', async () => {
    await theTrip();
    vi.mocked(api.changeTripAhead).mockRejectedValueOnce(new Error('offline'));
    await press(`Take ${STOPS[5].system} off`);
    await waitFor(() => button('Try again'));
    expect(names()).toHaveLength(5);
    expect(kept[0].stops).toHaveLength(6);
    await press('Try again');
    await waitFor(() => expect(kept[0].stops).toHaveLength(5));
    await waitFor(() => expect(within(log()).queryByRole('alert')).toBeNull());
  });

  it('is deleted after a question', async () => {
    await theTrip();
    await press('Delete');
    await waitFor(() => expect(button('Keep it')).toHaveFocus());
    expect(api.removeTripAhead).not.toHaveBeenCalled();
    await press('Delete trip');
    await waitFor(() => expect(mockedPage.url.search).toBe('?log=planned'));
    expect(kept).toEqual([]);
  });

  it('has nothing for axe to say', async () => {
    kept = [trip({ ends_there: true })];
    await theTrip();
    const { violations } = await axe.run(log(), {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(violations).toEqual([]);
  });
});

describe('sent to EDMC', () => {
  it('goes as a trip, says what it takes the place of, and moves on', async () => {
    theRoutes.has({
      stops: [{ system_id64: '1', system: 'Sol', market_id: 1, station: 'A' }],
    });
    await theTrip();
    await waitFor(() => button('Send to EDMC'));
    expect(log().querySelector('[data-planned-edmc]')).toHaveTextContent(
      'In the place of the stops you sent before.',
    );
    await press('Send to EDMC');
    await waitFor(() =>
      expect(log()).toHaveTextContent('In EDMC: stop 1 of 6 is next.'),
    );
    expect(theRoutes.routes).toMatchObject([
      { kind: 'trip', done: 0, stops: STOPS },
    ]);
    expect(rows()[0]).toHaveTextContent('Next');
    await press('Next stop');
    await waitFor(() => expect(rows()[0]).toHaveTextContent('Done'));
    expect(whole()).toContain('still to go');
  });

  it('keeps what is behind them when it changes and is sent again', async () => {
    theRoutes.has({ kind: 'trip', done: 2, stops: STOPS });
    await theTrip();
    await waitFor(() => expect(rows()[1]).toHaveTextContent('Done'));
    await press(`Take ${STOPS[4].system} off`);
    await press('Send the changes to EDMC');
    await waitFor(() =>
      expect(log()).toHaveTextContent('In EDMC: stop 3 of 5 is next.'),
    );
    expect(theRoutes.routes).toMatchObject([{ kind: 'trip', done: 2 }]);
  });
});

describe('one trip, planned and flown', () => {
  const IDS = { [ONE.journal_fid]: 'one', [TWO.journal_fid]: 'two' };
  const FLOWN_ID = '00000000-0000-4000-8000-000000000046';
  const logged = (more: Partial<api.JournalTrip> = {}): api.JournalTrip => ({
    trip_id: FLOWN_ID,
    commander_id: 'one',
    journal_fid: ONE.journal_fid,
    name: 'Carina, twice',
    first_day: '2026-12-20',
    last_day: null,
    planned: ID,
    ...more,
  });
  /** What came of it, as the site's own code said it (tests/test_journal_trips.py). */
  const CAME = Object.values(flownTrips.trip).find(
    (one) => one.stops_planned !== null,
  ) as unknown as api.JournalTripFlown;
  let flightLog: api.JournalTrip[];

  beforeEach(() => {
    theAccount.clear();
    flightLog = [];
    theRoutes.commanders = [ONE];
    vi.mocked(api.getFlightDays).mockImplementation(async () => ({
      commanders: theRoutes.commanders.map((one) => ({
        commander_id: IDS[one.journal_fid],
        journal_fid: one.journal_fid,
        name: one.commander_name,
        days: [],
      })),
      time_zone: 'Europe/London',
    }));
    // The site starts one where none of that commander's is going.
    vi.mocked(api.getTrips).mockImplementation(async () => {
      for (const one of theRoutes.started.splice(0))
        if (
          one.commander &&
          !flightLog.some(
            (is) => is.journal_fid === one.commander && !is.last_day,
          )
        )
          flightLog.unshift(
            logged({
              trip_id: FLOWN_ID.replace('46', `4${flightLog.length}`),
              commander_id: IDS[one.commander],
              journal_fid: one.commander,
              first_day: one.first_day,
              planned: one.planned,
            }),
          );
      return { ready: true, trips: structuredClone(flightLog) };
    });
    vi.mocked(api.endTrip).mockImplementation(async (id) => {
      flightLog = flightLog.map((one) =>
        one.trip_id === id ? { ...one, last_day: '2026-12-22' } : one,
      );
      return flightLog.find((one) => one.trip_id === id)!;
    });
    vi.mocked(api.getTrip).mockImplementation(async (id) => ({
      ...CAME,
      trip: flightLog.find((one) => one.trip_id === id)!,
    }));
  });
  const tickBox = () =>
    within(log()).findByRole('checkbox', {
      name: 'Start it in the flight log too',
    });
  const noTick = () => log().querySelector('[data-planned-start]');
  const inTheLog = () =>
    [...log().querySelectorAll('[data-in-the-log]')].map((one) =>
      one.textContent!.replaceAll(/\s+/gu, ' ').trim(),
    );

  const others = () =>
    [...log().querySelectorAll('[data-planned-other]')].map((one) =>
      one.textContent!.replaceAll(/\s+/gu, ' ').trim(),
    );

  it('is started in the flight log as it is sent to EDMC', async () => {
    await theTrip();
    expect(await tickBox()).toBeChecked();
    await press('Send to EDMC');
    await waitFor(() => expect(flightLog).toHaveLength(1));
    expect(flightLog[0]).toMatchObject({
      first_day: dayToday(),
      planned: ID,
    });
    await waitFor(() =>
      expect(inTheLog()[0]).toMatch(/^in the flight log since .* Open it$/u),
    );
    // Said once: no box, and no other key for it.
    expect(noTick()).toBeNull();
    expect(log().querySelector('[data-planned-log]')).toBeNull();
    // A change on the way is not another trip.
    await press('Next stop');
    await waitFor(() => expect(rows()[0]).toHaveTextContent('Done'));
    await press(`Take ${STOPS[4].system} off`);
    await press('Send the changes to EDMC');
    await waitFor(() => expect(log()).toHaveTextContent('stop 2 of 5 is next'));
    expect(theRoutes.started).toEqual([]);
    expect(flightLog).toHaveLength(1);
  });

  it('is only sent when they say no, and can be started later', async () => {
    await theTrip();
    await fireEvent.click(await tickBox());
    await press('Send to EDMC');
    await waitFor(() => expect(log()).toHaveTextContent('stop 1 of 6 is next'));
    expect(flightLog).toEqual([]);
    vi.mocked(api.addTrip).mockResolvedValue(logged());
    await press('Start it in the flight log');
    await press('Start trip');
    await waitFor(() =>
      expect(api.addTrip).toHaveBeenCalledExactlyOnceWith({
        name: 'Carina, twice',
        first_day: dayToday(),
        last_day: null,
        commander_id: 'one',
        planned: ID,
      }),
    );
  });

  it('is not started beside another that is going, and says so', async () => {
    flightLog = [logged({ name: 'All winter', planned: null })];
    await theTrip();
    await waitFor(() =>
      expect(log()).toHaveTextContent(
        '“All winter” is still going in the flight log, so this one is not started there.',
      ),
    );
    expect(noTick()).toBeNull();
    await press('Send to EDMC');
    await waitFor(() => expect(log()).toHaveTextContent('stop 1 of 6 is next'));
    expect(flightLog).toHaveLength(1);
    expect(inTheLog()).toEqual([]);
    // It is not to be looked for there.
    expect(others()).toEqual([
      '“All winter” is still going in the flight log, so this one is not started there.',
    ]);
  });

  it('says whose other trip is going where there are two, before it is sent and after', async () => {
    theRoutes.commanders = [ONE, TWO];
    flightLog = [logged({ name: 'All winter', planned: null })];
    await theTrip();
    // Two would start it.
    await tickBox();
    const ones =
      'Test Commander One: “All winter” is still going in the flight log, so this one is not started there.';
    expect(others()).toEqual([ones]);
    await press('Send to Test Commander One');
    await waitFor(() => expect(log()).toHaveTextContent('stop 1 of 6 is next'));
    expect(others()).toEqual([ones]);
    expect(await tickBox()).toBeChecked();
    await press('Send to Test Commander Two too');
    await waitFor(() =>
      expect(inTheLog()[0]).toContain('Test Commander Two: in the flight log'),
    );
    expect(others()).toEqual([ones]);
  });

  it('is started for the commander it is sent to, and each has their own', async () => {
    theRoutes.commanders = [ONE, TWO];
    await theTrip();
    await tickBox();
    await press('Send to Test Commander Two');
    await waitFor(() =>
      expect(inTheLog()[0]).toContain('Test Commander Two: in the flight log'),
    );
    await press('Send to Test Commander One too');
    await waitFor(() => expect(inTheLog()).toHaveLength(2));
    expect(flightLog.map((one) => one.commander_id)).toEqual(['one', 'two']);
  });

  it('asks once whether it ends at the last stop, and says what came of it', async () => {
    flightLog = [logged()];
    const { route_id } = theRoutes.has({
      kind: 'trip',
      stops: toRoute(STOPS),
      done: 5,
      commander: ONE.journal_fid,
    });
    await theTrip();
    await waitFor(() => expect(inTheLog()).toHaveLength(1));
    const question = () => log().querySelector('[data-end-trip]');
    expect(question()).toBeNull();
    await press('Done');
    await waitFor(() =>
      expect(question()).toHaveTextContent('End the trip here?'),
    );
    // Which says that it is going.
    expect(inTheLog()).toEqual([]);
    const { violations } = await axe.run(log(), {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(violations).toEqual([]);
    await press('End it');
    await waitFor(() => expect(question()).toBeNull());
    expect(api.endTrip).toHaveBeenCalledExactlyOnceWith(
      FLOWN_ID,
      STOPS[5].system_id64,
      'Europe/London',
    );
    await waitFor(() =>
      expect(inTheLog()).toEqual([
        '4 stops planned, at least 3 visited, at least 105 M sampled flown 20 Dec 2026 to 22 Dec 2026. Open it',
      ]),
    );
    expect(theRoutes.routes[0]).toMatchObject({ route_id, done: 6 });
  });

  it('is not asked again after not yet, on this device or another', async () => {
    flightLog = [logged()];
    theRoutes.has({ kind: 'trip', stops: toRoute(STOPS), done: 6 });
    await theTrip();
    await waitFor(() => button('Not yet'));
    await press('Not yet');
    await waitFor(() =>
      expect(
        within(log()).queryByRole('button', { name: 'End it' }),
      ).toBeNull(),
    );
    expect(theAccount.has['account-a']).toEqual({
      news: { [`trip.${FLOWN_ID}`]: 'seen' },
    });
    expect(api.endTrip).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(inTheLog()[0]).toContain('in the flight log since 20 Dec 2026'),
    );
  });

  it('says of what came of it only what the journals know', () => {
    // The story's journals have a part of the way missing; here they have not.
    const whole = CAME.route.map((stop) => ({ ...stop, joined: true }));
    const said = (more: Partial<api.JournalTripFlown>) =>
      cameOfInWords({ ...CAME, route: whole, ...more });
    // Of one sample the game did not say whether the first-time bonus is there.
    expect(said({})).toBe('4 stops planned, 3 visited, at least 105 M sampled');
    expect(said({ sampled_is_least: false })).toBe(
      '4 stops planned, 3 visited, 105 M sampled',
    );
    // Not one jump of these days is there.
    expect(said({ stops_visited: null, sampled_cr: 0, route: [] })).toBe(
      '4 stops planned',
    );
    expect(said({ stops_planned: 1, stops_visited: 1, sampled_cr: 0 })).toBe(
      '1 stop planned, 1 visited',
    );
    expect(
      said({
        stops_planned: null,
        stops_visited: null,
        sampled_cr: 2_981_833,
        sampled_is_least: false,
      }),
    ).toBe('3.0 M sampled');
    expect(
      said({ stops_planned: null, stops_visited: null, sampled_cr: 0 }),
    ).toBeNull();
    // They may have been at the others where the journals are missing.
    expect(said({ route: CAME.route })).toContain('at least 3 visited');
    expect(said({ route: CAME.route, stops_visited: 4 })).toContain(
      ', 4 visited',
    );
  });
});

describe('stops put before its next one, from another page', () => {
  const PLAN = trip();
  const [one, two, three, ...rest] = toRoute(STOPS);
  const at = (stops: api.RouteStop[], done: number) =>
    ({ kind: 'trip', stops, done }) as api.MyRoute;
  const SOLD = { system_id64: '9', system: 'Sol', words: 'Sell samples at A' };
  const LIFE = {
    system_id64: '7',
    system: 'Achenar',
    words: 'Stratum Tectonicas on A 5, 47 M on average',
  };
  const put = (...stops: api.RouteStop[]) =>
    stops.map((stop) => ({ ...stop, put_in: true }));
  const claim = (seller: api.RouteStop, system: api.RouteStop) => [
    { ...seller, words: 'Buy the claim at A. The 24 hours start then.' },
    {
      ...system,
      words: 'Place the beacon within 24 hours of buying the claim.',
    },
  ];
  /** How many of it are done, by the page: null where it is no longer the trip
   *  as it was sent. */
  const doneBy = (stops: api.RouteStop[], done: number, plan = PLAN) => {
    const list = at(stops, done);
    expect(isTrip(list, plan, [plan])).toBe(true);
    return sameStops(tripPart(list, plan.stops), toRoute(plan.stops))
      ? doneOf(list, plan.stops)
      : null;
  };

  it('are no change of the trip, and none of its stops', () => {
    const all = [three, ...rest];
    for (const more of [
      put(SOLD),
      put(LIFE),
      put(...claim(SOLD, LIFE)),
      // Sent before the site kept that they were put in.
      [SOLD],
      claim(SOLD, LIFE),
    ]) {
      const stops = [one, ...more, two, ...all];
      expect(tripPart(at(stops, 1), STOPS)).toEqual(at([one, two, ...all], 1));
      // Behind the member, they are not some of the trip's own that are done.
      expect(doneBy(stops, 1 + more.length)).toBe(1);
      expect(doneBy(stops, 2 + more.length)).toBe(2);
      expect(doneBy(stops, stops.length)).toBe(STOPS.length);
      // Back, to before them.
      expect(doneBy(stops, 0)).toBe(0);
    }
    // The trip's own end is one of its stops.
    const end = { ...SOLD, system_id64: '10' };
    const ends = at([one, end], 0);
    expect(tripPart(ends, [STOPS[0], end])).toBe(ends);
    expect(tripPart(at([one, ...put(LIFE), end], 1), [one, end])).toEqual(
      at([one, end], 1),
    );
    expect(tripPart(null, STOPS)).toBeNull();
  });

  it('may be a later stop of the trip itself', () => {
    // The station of a claim is its last stop, and the system its third.
    const last = rest.at(-1)!;
    const mid = rest.slice(0, -1);
    const stops = [one, ...put(...claim(last, three)), two, ...mid];
    // With the second behind them, so is the third.
    expect([1, 2, 3, 4, 5].map((done) => doneBy(stops, done))).toEqual([
      1, 1, 1, 3, 4,
    ]);
    expect(doneBy(stops, stops.length)).toBe(STOPS.length);
    // Pressed under Flown past, for a system that is in the trip with the same words.
    const plan = trip({ stops: [one, two, LIFE, three] });
    const early = [one, ...put(LIFE), two, three];
    expect(doneBy(early, 1, plan)).toBe(1);
    expect(doneBy(early, 3, plan)).toBe(3);
  });

  it('are told from a stop that was taken off, moved or added since', () => {
    const sent = at(toRoute(STOPS), 1);
    for (const stops of [
      STOPS.toSpliced(1, 1),
      STOPS.toSpliced(3, 1),
      [STOPS[0], STOPS[2], STOPS[1], ...STOPS.slice(3)],
      [STOPS[0], LIFE, ...STOPS.slice(1)],
      [...STOPS, LIFE],
    ]) {
      expect(tripPart(sent, stops)).toBe(sent);
      expect(isTrip(sent, trip({ stops }), [trip({ stops })])).toBe(true);
      expect(sentAgain(sent, stops)).toEqual({
        stops: toRoute(stops),
        done: 1,
      });
    }
  });

  it('stay next when the trip has changed and is sent again', () => {
    const less = [one, two, ...rest];
    for (const more of [put(LIFE), put(...claim(SOLD, LIFE)), [SOLD]]) {
      const list = at([one, ...more, two, three, ...rest], 1);
      const again = sentAgain(list, less);
      expect(again).toEqual({ stops: [one, ...more, two, ...rest], done: 1 });
      expect(doneBy(again.stops, again.done, trip({ stops: less }))).toBe(1);
      // Behind them, they have been.
      expect(sentAgain({ ...list, done: 1 + more.length }, less)).toEqual({
        stops: less,
        done: 1,
      });
    }
    // One that is a later stop of the trip is not flown to twice: it is behind
    // them now, before the second.
    const claimed = put(...claim(SOLD, three));
    const list = at([one, ...claimed, two, ...rest], 3);
    const again = sentAgain(list, [...STOPS, LIFE]);
    expect(again).toEqual({ stops: [one, three, two, ...rest, LIFE], done: 2 });
    expect(doneBy(again.stops, 2, trip({ stops: [...STOPS, LIFE] }))).toBe(1);
  });

  it('are no more than the site keeps', () => {
    const many = Array.from({ length: api.TRIP_STOPS_MAX }, (_, id) => ({
      system_id64: String(id + 100),
      system: `System ${id}`,
    }));
    const list = at([...many.slice(0, 3), ...put(LIFE), ...many.slice(3)], 3);
    const { stops, done } = sentAgain(list, many);
    expect([stops.length, done]).toEqual([many.length, 2]);
    expect(stops.slice(0, 4)).toEqual([
      many[1],
      many[2],
      ...put(LIFE),
      many[3],
    ]);
    expect(stops.at(-1)).toEqual(many.at(-1));
  });

  it('do not make it another trip that shares a system with them', () => {
    const other = trip({
      trip_id: '00000000-0000-4000-8000-000000000060',
      stops: [one, LIFE],
    });
    const sent = at([one, two, three, ...rest], 1);
    expect(isTrip(sent, PLAN, [other, PLAN])).toBe(true);
    expect(isTrip(sent, other, [other, PLAN])).toBe(false);
  });

  it('leave its page as it was, and in EDMC they are next', async () => {
    const stops = [one, two, ...put(LIFE), three, ...rest];
    theRoutes.has({ kind: 'trip', done: 2, stops });
    await theTrip();
    await waitFor(() => expect(rows()[1]).toHaveTextContent('Done'));
    expect(log()).toHaveTextContent('Achenar is next, then stop 3 of 6.');
    expect(log()).not.toHaveTextContent('You changed it since you sent it.');
    await press('Next stop');
    await waitFor(() =>
      expect(log()).toHaveTextContent('In EDMC: stop 3 of 6 is next.'),
    );
    expect(rows()[1]).toHaveTextContent('Done');
    expect(rows()[2]).not.toHaveTextContent('Done');
  });

  it('are kept by Send the changes to EDMC', async () => {
    const stops = [...put(...claim(SOLD, LIFE)), one, two, three, ...rest];
    theRoutes.has({ kind: 'trip', done: 0, stops });
    await theTrip();
    await waitFor(() =>
      expect(log()).toHaveTextContent('Sol is next, then stop 1 of 6.'),
    );
    await press(`Take ${two.system} off`);
    await waitFor(() => button('Send the changes to EDMC'));
    await press('Send the changes to EDMC');
    await waitFor(() =>
      expect(log()).toHaveTextContent('Sol is next, then stop 1 of 5.'),
    );
    expect(theRoutes.routes[0].stops).toEqual([
      ...put(...claim(SOLD, LIFE)),
      one,
      three,
      ...rest,
    ]);
  });
});

describe('while it waits for other stops', () => {
  const SHOP = [
    { system_id64: '1', system: 'Sol', market_id: 1, station: 'A', goods: [] },
  ];
  const waits = (commander: string | null = null) => ({
    commander,
    trip_id: ID,
    name: 'Carina, twice',
    // Another page had put one in, and that is behind them too.
    done: 3,
    stops: STOPS.length + 1,
    behind: [kept[0].stops[0], { system_id64: '7' }, kept[0].stops[1]].map(
      (one) => one.system_id64,
    ),
  });
  const inOrder = () => kept[0].stops.map((one) => one.system);

  it('leaves what is behind them where it is when it is put in a good order', async () => {
    theRoutes.has({ stops: SHOP });
    kept = [trip({ stops: STOPS.toReversed() })];
    theRoutes.waiting = [waits()];
    const before = inOrder();
    await theTrip();
    await waitFor(() => expect(rows()[1]).toHaveTextContent('Done'));
    expect(rows()[2]).not.toHaveTextContent('Done');
    expect(log()).toHaveTextContent('waits at stop 4 of 7');
    await press('Put in a good order');
    await waitFor(() => expect(inOrder()).not.toEqual(before));
    expect(inOrder().slice(0, 2)).toEqual(before.slice(0, 2));
  });

  it('still knows what is behind them when a stop of it is taken off', async () => {
    theRoutes.has({ stops: SHOP });
    theRoutes.waiting = [waits()];
    await theTrip();
    await waitFor(() => expect(rows()[1]).toHaveTextContent('Done'));
    await press(`Take ${STOPS[0].system} off`);
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(rows()[0]).toHaveTextContent('Done');
    expect(rows()[1]).not.toHaveTextContent('Done');
  });

  it('is still there for the other commander who is on it', async () => {
    theRoutes.commanders = [ONE, TWO];
    theRoutes.has({ stops: SHOP, commander: ONE.journal_fid });
    theRoutes.waiting = [waits(ONE.journal_fid)];
    const other = theRoutes.has({
      kind: 'trip',
      done: 3,
      stops: STOPS,
      commander: TWO.journal_fid,
    });
    await theTrip();
    const edmc = () => log().querySelector('[data-planned-edmc]')!;
    await waitFor(() =>
      expect(edmc()).toHaveTextContent('Your trip “Carina, twice” waits'),
    );
    expect(edmc()).toHaveTextContent(ONE.commander_name);
    expect(edmc()).toHaveTextContent(
      `${TWO.commander_name}: stop 4 of 6 is next.`,
    );
    expect(edmc()).not.toHaveTextContent('Send');
    await press(`Next stop: ${TWO.commander_name}`);
    await waitFor(() =>
      expect(edmc()).toHaveTextContent(
        `${TWO.commander_name}: stop 5 of 6 is next.`,
      ),
    );
    expect(
      theRoutes.routes.find((one) => one.route_id === other.route_id)?.done,
    ).toBe(4);
  });

  it('can be sent to the other commander, and not over the stops in its place', async () => {
    theRoutes.commanders = [ONE, TWO];
    theRoutes.has({ stops: SHOP, commander: ONE.journal_fid });
    theRoutes.waiting = [waits(ONE.journal_fid)];
    await theTrip();
    await waitFor(() => button(`Send to ${TWO.commander_name} too`));
    expect(
      within(log()).queryByRole('button', { name: 'Send to EDMC' }),
    ).toBeNull();
    await press(`Send to ${TWO.commander_name} too`);
    await waitFor(() =>
      expect(log()).toHaveTextContent(
        `${TWO.commander_name}: stop 1 of 6 is next.`,
      ),
    );
    expect(theRoutes.routes).toHaveLength(2);
  });
});

describe('on the map', () => {
  it('is numbered stops and one line through them, and goes with the log', async () => {
    await theTrip();
    const map = await drawn();
    await waitFor(() => expect(map.groups.has(TRIP_AHEAD_GROUP)).toBe(true));
    // The member's carrier is on the map as well, with a line of its own.
    const ours = () =>
      map.lines.filter((one) => one.name === 'The way of Carina, twice');
    await waitFor(() => expect(ours()).toHaveLength(1));
    expect(ours()[0].points).toEqual(
      STOPS.map((one) => {
        const { x, y, z } = PLACES[one.system_id64];
        return [x, y, z];
      }),
    );
    await fireEvent.click(screen.getByRole('button', { name: 'All layers' }));
    await waitFor(() => expect(ours()).toHaveLength(0));
    expect(map.groups.has(TRIP_AHEAD_GROUP)).toBe(false);
  });

  it('adds the system of a card to the trip that is open', async () => {
    kept = [
      trip({ stops: STOPS.slice(0, 2) }),
      trip({ trip_id: ID.replace('59', '58'), name: 'Another', stops: [] }),
    ];
    await theTrip();
    // A stop's own card says which it is, and has no "Add to trip".
    await press(STOPS[1].system);
    const card = () => document.querySelector<HTMLElement>('[data-map-card]')!;
    await waitFor(() =>
      expect(card()).toHaveTextContent('Carina, twice: stop 2 of 2'),
    );
    expect(card().querySelector('[data-add-to-trip]')).toBeNull();
  });
});

describe('Add to trip, on a card', () => {
  const card = () => document.querySelector<HTMLElement>('[data-map-card]')!;
  const SYSTEM = STOPS[3];
  async function theCard(): Promise<void> {
    const { x, y, z } = PLACES[SYSTEM.system_id64];
    vi.mocked(api.getCatalogueViewportSystems).mockResolvedValue({
      systems: [
        {
          id64: SYSTEM.system_id64,
          name: SYSTEM.system,
          x,
          y,
          z,
          mainStarClass: 'K',
          populated: false,
        },
      ],
      truncated: false,
    } as unknown as api.CatalogueViewportResponse);
    vi.mocked(api.autocompleteSystems).mockResolvedValue({
      results: [{ id64: SYSTEM.system_id64, name: SYSTEM.system, x, y, z }],
    } as unknown as Awaited<ReturnType<typeof api.autocompleteSystems>>);
    open('/map');
    await fireEvent.input(await screen.findByLabelText('System name'), {
      target: { value: 'Bleia' },
    });
    await fireEvent.click(await suggested());
    await waitFor(() => expect(card()).not.toBeNull());
  }
  const add = () =>
    fireEvent.click(
      within(card()).getByRole('button', { name: 'Add to trip' }),
    );
  const answer = () => card().querySelector('[data-added-to-trip]');

  it('asks for nothing before it is pressed, and says where it went', async () => {
    kept = [trip({ stops: STOPS.slice(0, 2) })];
    await theCard();
    expect(api.getTripsAhead).not.toHaveBeenCalled();
    await add();
    await waitFor(() =>
      expect(answer()).toHaveTextContent('Added to Carina, twice'),
    );
    expect(
      within(card()).getByRole('link', { name: 'Open the trip' }),
    ).toHaveAttribute('href', `/map?log=planned-${ID}`);
    expect(kept[0].stops).toEqual([...STOPS.slice(0, 2), SYSTEM]);
    await add();
    await waitFor(() =>
      expect(answer()).toHaveTextContent('Already in Carina, twice'),
    );
    expect(kept[0].stops).toHaveLength(3);
  });

  it('goes before the end of a trip that ends somewhere', async () => {
    kept = [trip({ stops: STOPS.slice(0, 2), ends_there: true })];
    await theCard();
    await add();
    await waitFor(() =>
      expect(kept[0].stops).toEqual([STOPS[0], SYSTEM, STOPS[1]]),
    );
  });

  it('makes a first trip where there is none', async () => {
    kept = [];
    await theCard();
    await add();
    const name = byTheDay([]);
    await waitFor(() => expect(answer()).toHaveTextContent(`Added to ${name}`));
    expect(kept[0]).toMatchObject({ name, stops: [SYSTEM] });
  });

  it('adds it to what another device made of the trip meanwhile', async () => {
    kept = [trip({ stops: STOPS.slice(0, 2) })];
    await theCard();
    await add();
    await waitFor(() => expect(kept[0].stops).toHaveLength(3));
    kept = [trip({ version: 9, stops: STOPS.slice(4) })];
    // Still the old one, as far as this page knows; it is the site that says.
    await waitFor(() => expect(answer()).not.toBeNull());
    await add();
    await waitFor(() => expect(answer()).toHaveTextContent('Already in'));
    queryClient.setQueryData(
      ['ed-finder', 'auth', 'account-a', 'trips-ahead'],
      {
        ready: true,
        trips: [trip({ version: 1, stops: STOPS.slice(0, 2) })],
        places: PLACES,
      },
    );
    await add();
    await waitFor(() =>
      expect(kept[0].stops).toEqual([...STOPS.slice(4), SYSTEM]),
    );
    expect(kept[0].version).toBe(10);
  });

  it('says why when there is no room, or nobody is signed in', async () => {
    kept = [];
    vi.mocked(api.addTripAhead).mockRejectedValue(
      new ApiError(409, 'Conflict', { detail: 'You have 100 planned trips.' }),
    );
    await theCard();
    await add();
    await waitFor(() =>
      expect(answer()).toHaveTextContent('You have 100 planned trips.'),
    );
    await session(false);
    await tick();
    expect(card().querySelector('[data-add-to-trip]')).toBeNull();
  });
});
