// The targets while the member flies a trip through them: the page says the same
// next system as EDMC, and one press goes on along the trip without upsetting it.
// The answer is the site's own for real systems (tests/test_exobiology.py holds the
// file to the code); the commander and the trip are made up.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import type { ExobiologyTargets, RouteStop } from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import {
  ONE,
  theRoutes,
  TWO,
} from '$lib/features/route/__fixtures__/the-routes';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import { alongTheTrip, placeInTrip } from './along-the-trip';
import ExobiologyBoard from './ExobiologyBoardTestHost.svelte';
import { forgetSearch } from './last-search';

vi.mock('$lib/api/client', async (original) => ({
  ...(await original<typeof import('$lib/api/client')>()),
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  ...(await import('$lib/features/trips-ahead/__fixtures__/the-trips'))
    .tripsApi,
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  getChanges: vi.fn(),
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getSystemNotes: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const real = {
  ...(recorded as ExobiologyTargets),
  stops: (recorded as ExobiologyTargets).stops.slice(0, 5),
};
const [A, B, C, D, E] = real.stops.map(({ system }) => system);
const SELL: RouteStop = {
  system_id64: '2957217181161',
  system: 'NGC 5315 Sector PD-S b4-1',
  words: 'Sell samples at The Pipework',
};
const asStop = ({ id64, name }: typeof A, words = 'To sample'): RouteStop => ({
  system_id64: id64,
  system: name,
  words,
});
/** In another order than the list, without the best of it. */
const TRIP = [asStop(D), asStop(C), asStop(E), SELL];
let phone = false;

const has = (stops: RouteStop[], done = 0, commander = ONE.journal_fid) =>
  theRoutes.has({ kind: 'trip', stops, done, commander });

beforeEach(() => {
  localStorage.clear();
  forgetSearch();
  theAccount.clear();
  theRoutes.clear();
  theRoutes.commanders = [ONE];
  fakeChanges.begin('me');
  vi.mocked(api.getChanges).mockImplementation(fakeChanges.answer);
  phone = false;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: phone && query === '(max-width: 40rem)',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  (auth as unknown as { set: (state: Partial<AuthState>) => void }).set({
    loading: false,
    authenticated: true,
    user: { account_id: 'me', commander_name: null, is_owner: false },
  });
  vi.mocked(api.getExobiologyTargets).mockResolvedValue(real);
  const here = {
    system: real.start,
    place: real.places[real.start.id64],
    seen_at: new Date().toISOString(),
    source: 'plugin' as const,
    longest_jump: { ly: 30, at: new Date().toISOString() },
  };
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
    ...here,
    commanders: [
      { ...here, commander: ONE.commander_name, journal_fid: ONE.journal_fid },
    ],
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = () => screen.getByTestId('exo-next');
const names = () =>
  screen
    .getAllByTestId('exo-row')
    .map((row) => within(row).getByRole('heading').textContent!.trim());
async function open(): Promise<void> {
  render(ExobiologyBoard);
  await screen.findByTestId('exo-table');
}

it('leads with the next of the trip, also while they are at another of the list', async () => {
  has(TRIP);
  const here = {
    system: B,
    place: real.places[B.id64],
    seen_at: new Date().toISOString(),
    source: 'plugin' as const,
    longest_jump: { ly: 30, at: new Date().toISOString() },
  };
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
    ...here,
    commanders: [
      { ...here, commander: ONE.commander_name, journal_fid: ONE.journal_fid },
    ],
  });
  vi.mocked(api.getExobiologyTargets).mockResolvedValue({
    ...real,
    start: B,
  });
  await open();
  await waitFor(() => expect(card()).toHaveTextContent(D.name));
  expect(card()).toHaveTextContent('Next target');
  expect(names()[0]).toBe(D.name);
  // Without the trip it is where they are: another is hardly better an hour.
  cleanup();
  forgetSearch();
  theRoutes.clear();
  await open();
  await waitFor(() => expect(card()).toHaveTextContent('You are here'));
  expect(card()).toHaveTextContent(B.name);
  expect(names().slice(0, 2)).toEqual([B.name, A.name]);
  // The list says so, as the second has the larger figure.
  expect(
    screen.getByRole('heading', {
      name: 'Where you are first, then most credits an hour',
    }),
  ).toBeVisible();
});

it('stands in the order of the trip, with the same next one as EDMC', async () => {
  has(TRIP);
  await open();
  await waitFor(() => expect(card()).toHaveTextContent(D.name));
  expect(
    screen.getByRole('heading', { name: 'Your trip first' }),
  ).toBeVisible();
  // Those that are not in it come after it, the best first.
  expect(names()).toEqual([D, C, E, A, B].map(({ name }) => name));
  // The way is from stop to stop, as they fly it.
  const [first, second, , fourth] = screen.getAllByTestId('exo-trip');
  expect(first).not.toHaveTextContent('from');
  expect(second).toHaveTextContent('from the stop before');
  expect(fourth).toHaveTextContent(`from ${real.start.name}`);
  // It is in an order already.
  expect(screen.queryByTestId('exo-order')).toBeNull();
  expect((await axe.run(document.body)).violations).toEqual([]);

  // EDMC moves on by itself as they jump: nothing is pressed here.
  has(TRIP, 1);
  fakeChanges.say('stops');
  await waitFor(() => expect(card()).toHaveTextContent(C.name));
  expect(names()).toEqual([C, E, A, B, D].map(({ name }) => name));

  // The trip is over: the best first, as before it.
  has(TRIP, 4);
  fakeChanges.say('stops');
  await waitFor(() => expect(card()).toHaveTextContent(A.name));
  expect(names()).toEqual([A, B, C, D, E].map(({ name }) => name));
  expect(screen.getByTestId('exo-order')).toBeVisible();
});

it('says where the trip goes first when that is no target', async () => {
  has([SELL, ...TRIP.slice(0, 3)]);
  await open();
  expect(await screen.findByTestId('exo-trip-elsewhere')).toHaveTextContent(
    `Your trip goes to ${SELL.system} first.`,
  );
  expect(card()).toHaveTextContent(D.name);
});

it('puts the others in a good order once only the way to sell is left', async () => {
  has(TRIP, 3);
  await open();
  expect(await screen.findByTestId('exo-trip-elsewhere')).toHaveTextContent(
    SELL.system,
  );
  // Those behind them come last, until another order is asked for.
  expect(names()).toEqual([A, B, C, D, E].map(({ name }) => name));
  await fireEvent.click(screen.getByTestId('exo-order'));
  expect(
    screen.getByRole('heading', { name: 'The way with the fewest jumps' }),
  ).toBeVisible();
  const ways = screen
    .getAllByTestId('exo-trip')
    .map((way) => way.textContent!.replace(/.* from /u, ''));
  expect(ways).toEqual([real.start.name, ...Array(4).fill('the stop before')]);
});

it('goes past a stop that they skipped, and says so where EDMC does not', async () => {
  phone = true;
  has(TRIP);
  await open();
  await waitFor(() => expect(card()).toHaveTextContent('Next in EDMC'));
  await fireEvent.click(screen.getByRole('button', { name: `Skip ${C.name}` }));
  await fireEvent.click(
    within(card()).getByRole('button', { name: 'Done, send the next' }),
  );
  // C is passed over: the page and EDMC have E.
  await waitFor(() => expect(card()).toHaveTextContent(E.name));
  expect(theRoutes.routes[0]).toMatchObject({ done: 2, stops: TRIP });
  expect(screen.queryByTestId('exo-trip-elsewhere')).toBeNull();
  // EDMC goes on by itself into the skipped one.
  has(TRIP, 1);
  fakeChanges.say('stops');
  expect(await screen.findByTestId('exo-trip-elsewhere')).toHaveTextContent(
    `Your trip goes to ${C.name} first, which you skipped.`,
  );
  expect(card()).toHaveTextContent(E.name);
});

it('leaves the list alone for the trip of another commander, for shopping and for other systems', async () => {
  theRoutes.commanders = [ONE, TWO];
  has(TRIP, 0, TWO.journal_fid);
  await open();
  await screen.findByRole('button', { name: /^Fly these \d+ tonight/u });
  expect(names()[0]).toBe(A.name);
  const systems = new Set([A.id64, B.id64]);
  expect(
    alongTheTrip({ kind: 'buying', stops: [asStop(A)], done: 0 }, systems),
  ).toBeNull();
  expect(
    alongTheTrip({ kind: 'trip', stops: [SELL], done: 0 }, systems),
  ).toBeNull();
});

it('has nothing to add to a trip that has them all', async () => {
  has(TRIP);
  await open();
  await waitFor(() => expect(card()).toHaveTextContent(D.name));
  expect(
    screen.getByRole('button', { name: 'Add these 5 to trip' }),
  ).toBeVisible();
  cleanup();
  has([D, C, E, B, A].map((one) => asStop(one)));
  await open();
  await waitFor(() => expect(card()).toHaveTextContent(D.name));
  expect(screen.queryByRole('button', { name: /^Add these/u })).toBeNull();
  expect(screen.getByText(/^These are in EDMC already/u)).toBeVisible();
  // Nor to one that has gone past some of them.
  has(
    [D, C, E, B, A].map((one) => asStop(one)),
    2,
  );
  fakeChanges.say('stops');
  await waitFor(() => expect(card()).toHaveTextContent(E.name));
  expect(screen.queryByRole('button', { name: /^Add these/u })).toBeNull();
});

it('goes on along the trip with Done on a phone, to the place to sell too, and changes nothing in it', async () => {
  phone = true;
  has(TRIP);
  await open();
  await waitFor(() => expect(card()).toHaveTextContent('Next in EDMC'));
  const now = () => theRoutes.routes[0];
  for (const [at, next] of [C, E].entries()) {
    await fireEvent.click(
      within(card()).getByRole('button', { name: 'Done, send the next' }),
    );
    await waitFor(() => expect(card()).toHaveTextContent(next.name));
    expect(now()).toMatchObject({ done: at + 1, stops: TRIP });
    await waitFor(() => expect(card()).toHaveTextContent('Next in EDMC'));
  }
  // The last of them: what is left is to sell, and not the best of the others.
  await fireEvent.click(
    within(card()).getByRole('button', { name: 'Done, send the next' }),
  );
  await waitFor(() => expect(now()).toMatchObject({ done: 3, stops: TRIP }));
  await waitFor(() =>
    expect(screen.getByTestId('exo-trip-elsewhere')).toHaveTextContent(
      SELL.system,
    ),
  );
  expect(card()).toHaveTextContent(A.name);
});

it('goes on to the one after a stop that is done with, before EDMC has', async () => {
  phone = true;
  has(TRIP);
  await open();
  await waitFor(() => expect(card()).toHaveTextContent('Next in EDMC'));
  // On its own card further down, so that nothing goes to EDMC by that.
  await fireEvent.click(
    screen.getByRole('button', { name: `Done with ${D.name}` }),
  );
  await waitFor(() => expect(card()).toHaveTextContent(C.name));
  expect(theRoutes.routes[0].done).toBe(0);
  await fireEvent.click(
    within(card()).getByRole('button', { name: /^Next stop in EDMC/u }),
  );
  await waitFor(() => expect(card()).toHaveTextContent('Next in EDMC'));
  expect(theRoutes.routes[0]).toMatchObject({ done: 1, stops: TRIP });
});

it('still knows it as the next one once a part of it is marked', async () => {
  phone = true;
  const [one, ...others] = real.stops[3].targets;
  expect(others, 'a system with one planet').toHaveLength(0);
  const two = real.stops.find(({ targets }) => targets.length > 1)!;
  has([asStop(two.system), asStop(C)]);
  theAccount.has.me = { planet: { [two.targets[0].body_id]: 'done' } };
  await open();
  await waitFor(() => expect(card()).toHaveTextContent('Next in EDMC'));
  expect(card()).toHaveTextContent(two.system.name);
  expect(one).toBeTruthy();
});

it('places each once', () => {
  const trip = alongTheTrip(
    { kind: 'trip', stops: [asStop(A), asStop(B), asStop(A)], done: 1 },
    new Set([A.id64, B.id64, C.id64]),
  )!;
  // They come back to A: that is still to come.
  expect(trip.ahead).toEqual([B.id64, A.id64]);
  expect([...trip.behind]).toEqual([]);
  expect([A, B, C].map(({ id64 }) => placeInTrip(trip, id64))).toEqual([
    1, 0, 2,
  ]);
});
