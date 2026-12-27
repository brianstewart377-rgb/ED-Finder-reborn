// "Add to trip" beside a system, whichever page it is on: what it says, and
// its Undo.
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
import { queryClient } from '$lib/api/query';
import { auth, type AuthState } from '$lib/auth/auth';
import { theTrips } from './__fixtures__/the-trips';
import AddToTripTestHost from './AddToTripTestHost.svelte';
import { byTheDay } from './trip-ahead';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  ...(await import('./__fixtures__/the-trips')).tripsApi,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({}) };
});
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const signedIn = (authenticated: boolean) =>
  session.set({
    loading: false,
    authenticated,
    user: authenticated
      ? { account_id: 'me', commander_name: null, is_owner: false }
      : null,
  });

const [SOL, ACHENAR, LP] = [
  { system_id64: '10477373803', system: 'Sol' },
  { system_id64: '164098653', system: 'Achenar', words: 'Planet 3' },
  { system_id64: '2106354862443', system: 'LP 634-1' },
];
const SYSTEMS = [SOL, ACHENAR, LP];

const at = (name: string) => within(screen.getByTestId(name));
const line = (name: string) =>
  screen.getByTestId(name).querySelector('[role=status]')!.textContent!.trim();
const press = (where: string, key: string | RegExp = /^Add/u) =>
  fireEvent.click(at(where).getByRole('button', { name: key }));
const says = (name: string, words: string) =>
  waitFor(() => expect(line(name)).toBe(words));

beforeEach(() => {
  queryClient.clear();
  theTrips.clear();
  signedIn(true);
});
afterEach(cleanup);

it('puts it in the trip changed last, in one line with the way there and an Undo', async () => {
  theTrips.has({ name: 'An old one' });
  const trip = theTrips.has({ stops: [SOL] });
  render(AddToTripTestHost, { systems: SYSTEMS });
  // Nothing is asked before it is pressed, and nothing is watched.
  expect(theTrips.asked).toBe(0);
  expect(queryClient.getQueryCache().getAll()).toEqual([]);
  const key = at('Achenar').getByRole('button', {
    name: 'Add to trip: Achenar',
  });
  await fireEvent.click(key);
  await says('Achenar', 'Added to Round Carina.');
  expect(theTrips.kept[0].stops).toEqual([SOL, ACHENAR]);
  expect(
    at('Achenar').getByRole('link', { name: 'Open the trip' }),
  ).toHaveAttribute('href', `/map?log=planned-${trip.trip_id}`);
  const { violations } = await axe.run(document.body, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  });
  expect(violations).toEqual([]);

  await press('Achenar', 'Undo');
  await says('Achenar', 'Taken off again.');
  expect(theTrips.systems).toEqual(['Sol']);
  // The keyboard stays where it was, on the key that is still there.
  await waitFor(() => expect(key).toHaveFocus());
  expect(at('Achenar').queryByRole('button', { name: 'Undo' })).toBeNull();
});

it('says it in a box over the page among the keys at its top, and gives the page back', async () => {
  const trip = theTrips.has({ stops: [ACHENAR] });
  render(AddToTripTestHost, { systems: SYSTEMS });
  const box = () => document.querySelector('[data-added-to-trip]');
  const key = at('on top').getByRole('button', { name: 'Add to trip' });
  await press('on top');
  await says('on top', 'Added to Round Carina.');
  expect(box()).toHaveTextContent(
    /^Added to Round Carina\. Open the trip Undo Into a new trip$/u,
  );
  expect(box()!.parentElement).toContainElement(key);
  expect(
    within(box() as HTMLElement).getByRole('link', { name: 'Open the trip' }),
  ).toHaveAttribute('href', `/map?log=planned-${trip.trip_id}`);
  expect(
    (
      await axe.run(document.body, {
        rules: {
          'color-contrast': { enabled: false },
          region: { enabled: false },
        },
      })
    ).violations,
  ).toEqual([]);
  await press('on top', 'Undo');
  await says('on top', 'Taken off again.');
  await waitFor(() => expect(key).toHaveFocus());
  expect(theTrips.systems).toEqual(['Achenar']);
  await fireEvent.keyDown(key, { key: 'Escape' });
  expect(box()).toBeNull();
  // Pressed again it is there again, and a press elsewhere shuts it.
  await press('on top');
  await waitFor(() => expect(box()).toHaveTextContent('Added to'));
  await fireEvent.pointerDown(document.body);
  expect(box()).toBeNull();
});

it('says when it is in already, with nothing to undo', async () => {
  theTrips.has({ stops: [SOL] });
  render(AddToTripTestHost, { systems: SYSTEMS });
  await press('Sol');
  await says('Sol', 'Already in Round Carina.');
  expect(at('Sol').getByRole('link')).toBeInTheDocument();
  expect(at('Sol').queryByRole('button', { name: 'Undo' })).toBeNull();
  expect(theTrips.kept[0].version).toBe(1);
});

it('puts all of them in, and takes back only those it put in', async () => {
  theTrips.has({ stops: [ACHENAR], ends_there: true });
  render(AddToTripTestHost, { systems: SYSTEMS });
  await press('all');
  await says('all', '2 added to Round Carina.');
  // Before the end, which stays the end.
  expect(theTrips.systems).toEqual(['Sol', 'LP 634-1', 'Achenar']);
  await press('all', 'Undo');
  await says('all', 'Taken off again.');
  expect(theTrips.systems).toEqual(['Achenar']);
  await press('all');
  await says('all', '2 added to Round Carina.');
  await press('all');
  await says('all', 'All of them are in Round Carina.');
});

it('makes a first trip, once for two quick presses, and Undo takes it away again', async () => {
  render(AddToTripTestHost, { systems: SYSTEMS });
  void press('Sol');
  await press('Achenar');
  await says('Sol', `Added to ${byTheDay([])}.`);
  await says('Achenar', `Added to ${byTheDay([])}.`);
  expect(theTrips.kept).toHaveLength(1);
  expect(theTrips.systems).toEqual(['Sol', 'Achenar']);
  // The other one is still in it, so the trip stays.
  await press('Sol', 'Undo');
  await says('Sol', 'Taken off again.');
  expect(theTrips.systems).toEqual(['Achenar']);
  theTrips.clear();
  queryClient.clear();
  await press('LP 634-1');
  await says('LP 634-1', `Added to ${byTheDay([])}.`);
  await press('LP 634-1', 'Undo');
  await says('LP 634-1', 'Taken off again.');
  expect(theTrips.kept).toEqual([]);
});

it('leaves a trip that was flown alone, and begins another', async () => {
  const older = theTrips.has({ name: 'Still to fly' });
  theTrips.has({ name: 'Flown yesterday', stops: [SOL], flown: true });
  render(AddToTripTestHost, { systems: SYSTEMS });
  await press('Achenar');
  await says('Achenar', 'Added to Still to fly.');
  theTrips.kept = theTrips.kept.filter((one) => one.trip_id !== older.trip_id);
  queryClient.clear();
  await press('LP 634-1');
  await says('LP 634-1', `Added to ${byTheDay([])}.`);
  // It was made for this: nothing to put it out of.
  expect(
    at('LP 634-1').queryByRole('button', { name: /new trip/u }),
  ).toBeNull();
  // The next goes with it.
  await press('Achenar');
  await says('Achenar', `Added to ${byTheDay([])}.`);
  expect(theTrips.systems).toEqual(['LP 634-1', 'Achenar']);
  expect(theTrips.kept[1].stops).toEqual([SOL]);
});

it('puts them into a new trip instead, by one press, and out of that with Undo', async () => {
  theTrips.has({ stops: [SOL] });
  render(AddToTripTestHost, { systems: SYSTEMS });
  await press('all');
  await says('all', '2 added to Round Carina.');
  await press('all', 'Into a new trip');
  await says('all', `3 added to ${byTheDay([])}.`);
  expect(theTrips.kept.map((one) => one.stops.length)).toEqual([3, 1]);
  expect(theTrips.kept[1].stops).toEqual([SOL]);
  await press('all', 'Undo');
  await says('all', 'Taken off again.');
  expect(theTrips.kept.map((one) => one.name)).toEqual(['Round Carina']);
  // Of one that was in it already nothing is taken off.
  await press('Sol');
  await says('Sol', 'Already in Round Carina.');
  await press('Sol', 'Into a new trip');
  await says('Sol', `Added to ${byTheDay([])}.`);
  expect(theTrips.kept.map((one) => one.stops)).toEqual([[SOL], [SOL]]);
});

it('leaves them where they are when a new trip cannot be made', async () => {
  theTrips.has({ stops: [SOL] });
  render(AddToTripTestHost, { systems: SYSTEMS });
  await press('Achenar');
  await says('Achenar', 'Added to Round Carina.');
  const make = vi.spyOn(theTrips, 'has').mockImplementationOnce(() => {
    throw new Error('no answer');
  });
  await press('Achenar', 'Into a new trip');
  await says(
    'Achenar',
    'Added to Round Carina. That could not be kept just now. Try again.',
  );
  expect(theTrips.systems).toEqual(['Sol', 'Achenar']);
  make.mockRestore();
  await press('Achenar', 'Into a new trip');
  await says('Achenar', `Added to ${byTheDay([])}.`);
  // The next goes with it.
  await press('LP 634-1');
  await says('LP 634-1', `Added to ${byTheDay([])}.`);
  expect(theTrips.systems).toEqual(['Achenar', 'LP 634-1']);
  expect(theTrips.kept).toHaveLength(2);
});

it('names a new trip by what the page is for', () => {
  const day = new Date(2026, 11, 27);
  expect(byTheDay([], undefined, day)).toBe('Trip of 27 December');
  expect(byTheDay([], 'Exobiology', day)).toBe('Exobiology, 27 December');
  const taken = ['', ' (2)'].map((more) => ({
    name: `Trip of 27 December${more}`,
  }));
  expect(byTheDay(taken, undefined, day)).toBe('Trip of 27 December (3)');
});

it('says how many had room', async () => {
  const many = Array.from({ length: 98 }, (_, one) => ({
    system_id64: String(one + 1),
    system: `Number ${one + 1}`,
  }));
  theTrips.has({ stops: many });
  render(AddToTripTestHost, { systems: SYSTEMS });
  await press('all');
  await says('all', '2 added to Round Carina. A trip has at most 100 systems.');
  expect(theTrips.systems.slice(-2)).toEqual(['Sol', 'Achenar']);
  await press('LP 634-1');
  await says('LP 634-1', 'A trip has at most 100 systems.');
  expect(theTrips.kept[0].stops).toHaveLength(100);
});

it('says so when it could not be kept, and does not show it as if it were', async () => {
  theTrips.has({ stops: [SOL] });
  render(AddToTripTestHost, { systems: SYSTEMS });
  await press('Sol');
  await says('Sol', 'Already in Round Carina.');
  theTrips.reachable = false;
  await press('Achenar');
  await says('Achenar', 'That could not be kept just now. Try again.');
  expect(at('Achenar').queryByRole('link')).toBeNull();
  theTrips.reachable = true;
  await press('Achenar');
  await says('Achenar', 'Added to Round Carina.');
  expect(theTrips.systems).toEqual(['Sol', 'Achenar']);
  // An Undo that is not kept says so, and is there to press again.
  theTrips.reachable = false;
  await press('Achenar', 'Undo');
  await says(
    'Achenar',
    'Added to Round Carina. That could not be kept just now. Try again.',
  );
  theTrips.reachable = true;
  await press('Achenar', 'Undo');
  await says('Achenar', 'Taken off again.');
  expect(theTrips.systems).toEqual(['Sol']);
});

it('looks again at the site later, also after one that could not be kept', async () => {
  const trip = theTrips.has({ stops: [SOL] });
  render(AddToTripTestHost, { systems: SYSTEMS });
  await press('Sol');
  await says('Sol', 'Already in Round Carina.');
  theTrips.reachable = false;
  await press('Achenar');
  await says('Achenar', 'That could not be kept just now. Try again.');
  theTrips.reachable = true;
  // A minute later, and named otherwise on the phone meanwhile.
  theTrips.kept = [{ ...trip, name: 'Round the Rosette', version: 2 }];
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 });
  try {
    await press('Sol');
    await says('Sol', 'Already in Round the Rosette.');
  } finally {
    vi.useRealTimers();
  }
});

it('is for members, and waits for the site to have a place for trips', async () => {
  theTrips.ready = false;
  render(AddToTripTestHost, { systems: SYSTEMS });
  await press('Sol');
  await says('Sol', 'Planned trips are not ready on this site yet.');
  signedIn(false);
  await waitFor(() =>
    expect(document.querySelector('[data-add-to-trip]')).toBeNull(),
  );
});
