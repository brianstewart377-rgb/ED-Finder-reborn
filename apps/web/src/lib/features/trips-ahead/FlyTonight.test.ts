// "Fly these tonight": one press makes the evening's trip, and one takes all of
// it back.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import { auth, type AuthState } from '$lib/auth/auth';
import {
  ONE,
  theRoutes,
  TWO,
} from '$lib/features/route/__fixtures__/the-routes';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import selling from '../../../../cypress/fixtures/journeys/exobiology-where-to-sell.json';
import { theTrips } from './__fixtures__/the-trips';
import { dayToday } from './flown';
import FlyTonightTestHost from './FlyTonightTestHost.svelte';
import { byTheDay } from './trip-ahead';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  ...(await import('./__fixtures__/the-trips')).tripsApi,
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  getTrips: vi.fn(),
  getWhereToSellFrom: vi.fn(),
  removeTrip: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({}) };
});

const PLACES = recorded.places as api.TripsAhead['places'];
const STOPS: api.TripAheadStop[] = recorded.stops
  .slice(0, 6)
  .map(({ system }) => ({ system_id64: system.id64, system: system.name }));
const START = PLACES[recorded.start.id64];
const SELL = selling.samples.nearest;
const TONIGHT = byTheDay([], 'Exobiology');
/** One stop that EDMC had already. */
const SHOPPING: api.RouteStop[] = [
  {
    system_id64: '10477373803',
    system: 'Sol',
    market_id: 128016384,
    station: 'Daedalus',
    goods: [{ symbol: 'steel', name: 'Steel', tonnes: 700 }],
  },
];
const TRIP: api.RouteStop[] = [{ system_id64: '164098653', system: 'Achenar' }];

let flightLog: { trip_id: string; planned: string | null }[] = [];
/** The nearest place that buys samples is so far from the last stop. */
const sellAt = (ly: number) =>
  vi.mocked(api.getWhereToSellFrom).mockResolvedValue({
    ...(selling as api.ExobiologyWhereToSell),
    samples: {
      ...(selling.samples as api.ExobiologyWhereToSell['samples']),
      nearest: { ...SELL, distance_ly: ly } as never,
      own: null,
    },
  });
const open = (more = {}) =>
  render(FlyTonightTestHost, {
    stops: STOPS,
    called: 'Exobiology',
    commander: ONE.journal_fid,
    start: START,
    rangeLy: 40,
    ...more,
  });
const FLY = /^Fly these \d+ tonight/u;
const key = () => screen.findByRole('button', { name: FLY });
const line = () => screen.getByRole('status').textContent!.trim();
const inEdmc = () => theRoutes.routes[0]?.stops.map((one) => one.system);

beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
  theTrips.clear();
  theTrips.places = PLACES;
  theRoutes.clear();
  theRoutes.commanders = [ONE, TWO];
  flightLog = [
    { trip_id: 'another', planned: null },
    { trip_id: 'older', planned: 'older' },
  ];
  (auth as unknown as { set: (state: Partial<AuthState>) => void }).set({
    loading: false,
    authenticated: true,
    user: { account_id: 'me', commander_name: null, is_owner: false },
  });
  sellAt(120);
  // The site starts the trip in the flight log when it is sent.
  vi.mocked(api.getTrips).mockImplementation(
    async () =>
      ({
        ready: true,
        trips: [
          ...flightLog,
          ...theRoutes.started.map(({ planned }) => ({
            trip_id: 'tonight',
            planned,
          })),
        ],
      }) as never,
  );
  vi.mocked(api.removeTrip).mockResolvedValue(undefined);
});
afterEach(cleanup);

it('makes a trip of them, in order and with a place to sell at its end, and EDMC has it', async () => {
  theTrips.has({ name: 'Another one', stops: STOPS.slice(0, 2) });
  open();
  await fireEvent.click(await key());
  await waitFor(() =>
    expect(line()).toMatch(
      new RegExp(
        `^7 stops, about [1-9]\\d* jumps?, ends at ${SELL.name}\\. In EDMC for Test Commander One within a minute\\.$`,
        'u',
      ),
    ),
  );
  // A new one, whatever there was.
  expect(theTrips.kept.map((one) => [one.name, one.ends_there])).toEqual([
    [TONIGHT, true],
    ['Another one', false],
  ]);
  const systems = theTrips.systems;
  expect(systems.at(-1)).toBe(SELL.system.name);
  expect(systems.toSorted()).toEqual(
    [...STOPS.map((one) => one.system), SELL.system.name].sort(),
  );
  expect(theTrips.kept[0].stops.at(-1)!.words).toBe(
    `Sell samples at ${SELL.name}`,
  );
  // Looked for from the last of the systems, in their good order.
  expect(api.getWhereToSellFrom).toHaveBeenCalledExactlyOnceWith(
    theTrips.kept[0].stops.at(-2)!.system_id64,
  );
  expect(inEdmc()).toEqual(systems);
  expect(theRoutes.routes[0]).toMatchObject({
    kind: 'trip',
    commander: ONE.journal_fid,
    done: 0,
  });
  expect(theRoutes.started).toEqual([
    {
      planned: theTrips.kept[0].trip_id,
      first_day: dayToday(),
      commander: ONE.journal_fid,
    },
  ]);
  const link = screen.getByRole('link', { name: 'Open the trip' });
  expect(link).toHaveAttribute(
    'href',
    `/map?log=planned-${theTrips.kept[0].trip_id}`,
  );
  // The key is away, so that nobody makes it twice.
  await waitFor(() => expect(link).toHaveFocus());
  expect(screen.queryByRole('button', { name: FLY })).toBeNull();
  const { violations } = await axe.run(document.body, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  });
  expect(violations).toEqual([]);
});

it.each([
  ['shopping', 'buying' as const, SHOPPING, 'the stops you sent before'],
  ['a trip', 'trip' as const, TRIP, 'the trip you sent before'],
])(
  'takes all of it back in one press, where EDMC had %s',
  async (_, kind, stops, what) => {
    theRoutes.has({ commander: ONE.journal_fid, kind, stops });
    open();
    const pressed = await key();
    await waitFor(() => expect(line()).toBe(`In the place of ${what}.`));
    await fireEvent.click(pressed);
    await fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(line()).toMatch(/^As it was before\./u));
    expect(theRoutes.routes).toHaveLength(1);
    expect(theRoutes.routes[0]).toMatchObject({
      kind,
      stops,
      done: 0,
      commander: ONE.journal_fid,
    });
    expect(theTrips.kept).toEqual([]);
    // Nothing of tonight's comes back once the shopping is done.
    expect(theRoutes.waiting).toEqual([]);
    // Of the flight log only what this has started.
    expect(vi.mocked(api.removeTrip).mock.calls).toEqual([['tonight']]);
    const again = await key();
    await waitFor(() => expect(again).toHaveFocus());
  },
);

it('still brings the shopping back when the first Undo came only half the way', async () => {
  theRoutes.has({ commander: ONE.journal_fid, stops: SHOPPING });
  open();
  await fireEvent.click(await key());
  const undo = await screen.findByRole('button', { name: 'Undo' });
  const send = vi.spyOn(theRoutes, 'has').mockImplementationOnce(() => {
    throw new Error('no answer');
  });
  await fireEvent.click(undo);
  await waitFor(() =>
    expect(line()).toContain('The site did not answer. Try again.'),
  );
  send.mockRestore();
  expect(theRoutes.routes).toEqual([]);
  expect(theTrips.kept).toHaveLength(1);
  await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(line()).toBe('As it was before.'));
  expect(theRoutes.routes.map((one) => one.stops)).toEqual([SHOPPING]);
  expect(theTrips.kept).toEqual([]);
});

it('is not made a second time by who comes back to the page', async () => {
  open();
  await fireEvent.click(await key());
  await screen.findByRole('button', { name: 'Undo' });
  cleanup();
  const { rerender } = open({ stops: STOPS.slice(2) });
  await waitFor(() =>
    expect(line()).toBe('These are in EDMC already: stop 1 of 7 is next.'),
  );
  expect(screen.getByRole('link', { name: 'Your trips' })).toHaveAttribute(
    'href',
    '/map?log=planned',
  );
  expect(screen.queryByRole('button')).toBeNull();
  // Others than those in it are another evening.
  const other = { system_id64: '10477373803', system: 'Sol' };
  await rerender({ stops: [...STOPS.slice(2), other] });
  expect(await key()).toBeEnabled();
});

it('leaves EDMC alone on Undo once something else was sent', async () => {
  open();
  await fireEvent.click(await key());
  const undo = await screen.findByRole('button', { name: 'Undo' });
  // From the other device; heard with the next answer.
  theRoutes.has({ commander: ONE.journal_fid, stops: SHOPPING });
  await queryClient.refetchQueries();
  await fireEvent.click(undo);
  await waitFor(() => expect(theTrips.kept).toEqual([]));
  expect(theRoutes.routes[0].stops).toEqual(SHOPPING);
});

it('says that what waited is lost, before the press and after the Undo', async () => {
  const shopping = theRoutes.has({
    commander: ONE.journal_fid,
    stops: SHOPPING,
  });
  theRoutes.waiting = [
    { commander: shopping.commander, kind: 'trip', done: 1, stops: 4 },
  ];
  open();
  const pressed = await key();
  await waitFor(() =>
    expect(line()).toBe(
      'In the place of the stops you sent before, and of your trip that waits.',
    ),
  );
  await fireEvent.click(pressed);
  await fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(() =>
    expect(line()).toContain(
      'As it was before, but your trip no longer waits.',
    ),
  );
});

it.each([
  ['at their own carrier where that is nearer', null, 'your carrier ABC-011'],
  [
    'not at a carrier that is about to jump',
    {
      system: { id64: '10477373803', name: 'Sol' },
      leaves_at: '2026-12-27T21:00:00Z',
    },
    SELL.name,
  ],
])('ends %s', async (_, jump, name) => {
  vi.mocked(api.getWhereToSellFrom).mockResolvedValue({
    ...(selling as api.ExobiologyWhereToSell),
    samples: {
      ...(selling.samples as api.ExobiologySellingPlaces),
      nearest: { ...SELL, distance_ly: 120 } as never,
      carrier: {
        carrier_id: '3700000011',
        callsign: 'ABC-011',
        system: { id64: '1694121347427', name: 'HR 3635' },
        distance_ly: 12.4,
        sold_at: '2026-12-20T20:00:00Z',
        jump,
      },
    },
  });
  open();
  await fireEvent.click(await key());
  await waitFor(() => expect(line()).toContain(`ends at ${name}.`));
  expect(theRoutes.routes[0].stops.at(-1)!.words).toBe(
    `Sell samples at ${name}`,
  );
});

it('does not end thousands of light years away, and says how far that is', async () => {
  sellAt(SELL.distance_ly);
  open();
  await fireEvent.click(await key());
  await waitFor(() =>
    expect(line()).toMatch(
      /^6 stops, about \d+ jumps\. The nearest place to sell is 3,119 ly from its last stop, so it is not in the trip\. In EDMC for/u,
    ),
  );
  expect(theTrips.kept[0]).toMatchObject({ ends_there: false });
  expect(theTrips.systems).not.toContain(SELL.system.name);
});

it('says how far it is through them, where the page knows where they are', async () => {
  open({ places: { ...PLACES, [STOPS[1].system_id64]: undefined } });
  expect((await key()).textContent!.trim()).toBe('Fly these 6 tonight');
  cleanup();
  // Nor "about 0 jumps", where the only one is where they are.
  open({
    stops: [STOPS[0]],
    start: PLACES[STOPS[0].system_id64],
    places: PLACES,
  });
  expect(
    await screen.findByRole('button', { name: 'Fly this one tonight' }),
  ).toBeVisible();
  cleanup();
  open({ places: PLACES });
  const words = (await key()).textContent!.trim();
  expect(words).toMatch(/^Fly these 6 tonight, about \d+ jumps$/u);
  // The same as is said of the trip that comes of it.
  sellAt(SELL.distance_ly);
  await fireEvent.click(await key());
  await waitFor(() => expect(line()).toContain(words.split(', ')[1]));
});

describe('with some that the page would rather leave out', () => {
  const POOR = STOPS.slice(4).map((one) => one.system_id64);
  const leaveOut = { systems: new Set(POOR), why: 'a poor chance' };
  const said = () =>
    document.querySelector('[data-left-out] [role=status]')?.textContent;
  const flown = () =>
    theRoutes.routes[0].stops
      .slice(0, STOPS.length)
      .map((one) => one.system_id64);

  it('does without them, and says how many', async () => {
    open({ places: PLACES, leaveOut });
    const words = (await key()).textContent!.trim();
    expect(words).toMatch(/^Fly these 4 tonight, about \d+ jumps$/u);
    expect(said()).toBe('Leaves out 2 with a poor chance.');
    const { violations } = await axe.run(document.body, {
      rules: {
        'color-contrast': { enabled: false },
        region: { enabled: false },
      },
    });
    expect(violations).toEqual([]);
    await fireEvent.click(await key());
    await waitFor(() => expect(line()).toMatch(/^5 stops, about /u));
    expect(flown().filter((one) => POOR.includes(one))).toEqual([]);
    // It is about the key, which is away.
    expect(said()).toBeUndefined();
    await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(said()).toMatch(/^Leaves out 2/u));
  });

  it('takes them too in one press, and leaves them out again in one', async () => {
    open({ places: PLACES, leaveOut });
    await key();
    const turn = screen.getByRole('button', { name: 'Take them too' });
    turn.focus();
    await fireEvent.click(turn);
    expect((await key()).textContent).toMatch(/Fly these 6 tonight/u);
    expect(said()).toBe('With 2 that have a poor chance.');
    // The same key, so the keyboard has not lost it.
    expect(turn).toHaveFocus();
    expect(turn).toHaveTextContent('Leave them out');
    await fireEvent.click(turn);
    expect((await key()).textContent).toMatch(/Fly these 4 tonight/u);
    await fireEvent.click(turn);
    await fireEvent.click(await key());
    await waitFor(() => expect(line()).toMatch(/^7 stops, about /u));
    expect(flown()).toEqual(expect.arrayContaining(POOR));
  });

  it('asks again for others than those that were taken', async () => {
    const { rerender } = open({ leaveOut });
    await key();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Take them too' }),
    );
    await rerender({
      leaveOut: {
        ...leaveOut,
        systems: new Set(STOPS.slice(3).map((one) => one.system_id64)),
      },
    });
    expect(said()).toBe('Leaves out 1 with a poor chance.');
    expect((await key()).textContent).toMatch(/Fly these 5 tonight/u);
    await fireEvent.click(screen.getByRole('button', { name: 'Take it too' }));
    expect(said()).toBe('With 3 that have a poor chance.');
  });

  it('knows a trip without them as the one they are flying', async () => {
    open({ leaveOut });
    await fireEvent.click(await key());
    await screen.findByRole('button', { name: 'Undo' });
    cleanup();
    open({ leaveOut });
    await waitFor(() =>
      expect(line()).toBe('These are in EDMC already: stop 1 of 5 is next.'),
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});

it('is a trip without an end where the site cannot say who buys samples', async () => {
  vi.mocked(api.getWhereToSellFrom).mockRejectedValue(new Error('no answer'));
  open({ rangeLy: null });
  await fireEvent.click(await key());
  await waitFor(() =>
    expect(line()).toMatch(/^6 stops, about [\d,]+ ly\. In EDMC/u),
  );
  expect(theTrips.kept[0].ends_there).toBe(false);
});

it('keeps the trip and says so when EDMC did not get it', async () => {
  open();
  const pressed = await key();
  const send = vi.spyOn(theRoutes, 'has').mockImplementationOnce(() => {
    throw new Error('out of reach');
  });
  await fireEvent.click(pressed);
  await waitFor(() =>
    expect(line()).toContain(
      'EDMC did not get it. Open the trip and send it from there.',
    ),
  );
  send.mockRestore();
  expect(theTrips.kept.map((one) => one.name)).toEqual([TONIGHT]);
  await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(line()).toBe('As it was before.'));
  expect(theTrips.kept).toEqual([]);
});

it('makes nothing while the site is out of reach', async () => {
  open();
  const pressed = await key();
  theTrips.reachable = false;
  await fireEvent.click(pressed);
  await waitFor(() =>
    expect(line()).toContain('That could not be kept just now. Try again.'),
  );
  expect(theTrips.kept).toEqual([]);
  expect(theRoutes.routes).toEqual([]);
});

it('has its key again once there are others to fly', async () => {
  const { rerender } = open({ stops: STOPS.slice(0, 3) });
  await fireEvent.click(await key());
  await screen.findByRole('link', { name: 'Open the trip' });
  // One of them is done: the others are still the trip.
  await rerender({ stops: STOPS.slice(1, 3) });
  expect(screen.queryByRole('button', { name: FLY })).toBeNull();
  await rerender({ stops: STOPS.slice(2, 5) });
  expect(await key()).toBeEnabled();
});
