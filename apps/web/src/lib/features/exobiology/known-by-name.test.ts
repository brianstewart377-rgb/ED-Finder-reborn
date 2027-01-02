// "Known by name only", the first list of Not reported. The answer is the one the
// site's own code gives for the real systems near a place far out
// (tests/test_unreported.py holds the file to the code); the commander is made up.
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
import type {
  ExobiologyWhereSeen,
  ExobiologyTargets,
  ExobiologyUnreported,
} from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import { ONE, theRoutes } from '$lib/features/route/__fixtures__/the-routes';
import { theTrips } from '$lib/features/trips-ahead/__fixtures__/the-trips';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { exobiology } from '$lib/persistence/stores';
import { apart } from '$lib/spatial/apart';
import targets from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-unreported.json';
import ExobiologyViews from './ExobiologyViewsTestHost.svelte';
import { rangeOf } from './exobiology';
import { inGoodOrder } from './good-order';
import { asStop, inAll, starOnCard, whatIsListed } from './known-by-name';
import { forgetSearch } from './last-search';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  ...(await import('$lib/features/trips-ahead/__fixtures__/the-trips'))
    .tripsApi,
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getExobiologyUnreported: vi.fn(),
  getSystemNotes: vi.fn(),
  getTrips: vi.fn(),
  getWhereToSellFrom: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const real = recorded as unknown as ExobiologyUnreported;
const KNOWN = real.by_name!;
const [FIRST, SECOND] = KNOWN.systems;
const START = real.places![real.start.id64];
const asked = vi.mocked(api.getExobiologyUnreported);
let member = 0;
let seen: ExobiologyWhereSeen;
function seenIn(
  system: { id64: string; name: string },
  ly: number | null = 30,
): ExobiologyWhereSeen {
  const at = new Date().toISOString();
  const one = {
    system,
    place: real.places![system.id64],
    seen_at: at,
    source: 'plugin' as const,
    longest_jump: ly === null ? null : { ly, at },
  };
  return {
    ...one,
    commanders: [
      { ...one, commander: ONE.commander_name, journal_fid: ONE.journal_fid },
    ],
  };
}

beforeEach(() => {
  localStorage.clear();
  exobiology.hydrate();
  forgetSearch();
  theAccount.clear();
  theTrips.clear();
  theTrips.places = real.places as typeof theTrips.places;
  theRoutes.clear();
  theRoutes.commanders = [ONE];
  // Another member each time: the marks' store is the page's own.
  (auth as unknown as { set: (state: Partial<AuthState>) => void }).set({
    loading: false,
    authenticated: true,
    user: { account_id: `flier ${(member += 1)}` } as AuthState['user'],
  });
  fakeChanges.begin(`flier ${member}`);
  seen = seenIn(real.start);
  asked.mockReset().mockResolvedValue(real);
  vi.mocked(api.getExobiologyLastSeen)
    .mockReset()
    .mockImplementation(async () => seen);
  vi.mocked(api.getExobiologyTargets)
    .mockReset()
    .mockRejectedValue(new Error('nothing'));
  vi.mocked(api.getExobiologyMySamples)
    .mockReset()
    .mockResolvedValue({ holdings: [] });
  vi.mocked(api.getSystemNotes).mockReset().mockResolvedValue([]);
  vi.mocked(api.getTrips)
    .mockReset()
    .mockResolvedValue({ ready: true, trips: [] } as never);
  vi.mocked(api.getWhereToSellFrom)
    .mockReset()
    .mockRejectedValue(new Error('no answer'));
});
afterEach(cleanup);

const rows = () => screen.getAllByTestId('exo-by-name-row');
const names = () =>
  rows().map((row) =>
    within(row).getByRole('heading').textContent!.replace(/\s+/gu, ' ').trim(),
  );
const text = (testId: string) =>
  screen.getByTestId(testId).textContent!.replace(/\s+/gu, ' ').trim();
async function open(): Promise<void> {
  render(ExobiologyViews, { first: 'unreported' });
  await screen.findByTestId('exo-by-name');
}

it('lists them with how far each is, the best first, and says what that means', async () => {
  await open();
  const total = text('exo-by-name-total');
  expect(total).toContain(
    `63 systems within 50 ly of ${real.start.name} are known by name only`,
  );
  expect(total).toContain('No star and no planet of them is on record.');
  expect(total).toContain('Somebody may still have been there');
  expect(document.body.textContent).not.toMatch(/nobody has been/iu);
  expect(text('exo-by-name-listed')).toBe('The best 50 are listed.');
  // What to do there, step by step; the star is on each card. No letters to puzzle
  // over: those are in the tip.
  expect(
    within(screen.getByTestId('exo-by-name-total'))
      .getAllByRole('listitem')
      .map((step) => step.textContent),
  ).toEqual([
    'Jump in and honk.',
    'Is it the star its card says? Scan every planet.',
    'Another star? Move on.',
  ]);
  expect(total).not.toMatch(/\ba [cd]\b/u);
  expect(FIRST.letter).toBe('c');
  expect(rows()[0]).toHaveTextContent('Look for an orange star (K)');
  expect(starOnCard({ ...FIRST, letter: 'd' })).toBe(
    'Look for an orange (K) or yellow-white (F) star',
  );
  // 95 of 1,958, as the tip has it.
  expect(starOnCard({ ...FIRST, letter: 'b' })).toBe(
    `A long shot: about 1 in ${Math.floor(1958 / 95)}, any star`,
  );
  expect(starOnCard({ ...FIRST, letter: null })).toBeNull();
  expect(names()).toEqual(KNOWN.systems.slice(0, 15).map(({ name }) => name));
  expect(rows()[0]).toHaveTextContent(
    `1 jump · ${Math.round(FIRST.distance_ly * 10) / 10} ly`,
  );
  // One jump of 30 ly does not reach it.
  const far = KNOWN.systems
    .slice(0, 15)
    .findIndex((one) => one.distance_ly > 30);
  expect(rows()[far]).toHaveTextContent('2 jumps · ');
  await fireEvent.click(
    screen.getByRole('button', { name: 'Show all 50 systems' }),
  );
  expect(names()).toHaveLength(50);
});

// By itself: on a slow machine the check of a page takes seconds.
it('can be used by everybody', async () => {
  // A few of them: each has the same things on it.
  asked.mockResolvedValue({
    ...real,
    boxes: real.boxes.slice(0, 1),
    by_name: { ...KNOWN, systems: KNOWN.systems.slice(0, 3) },
  });
  await open();
  await screen.findByRole('button', { name: /^Fly these 3 tonight/u });
  expect((await axe.run(document.body)).violations).toEqual([]);
});

it('makes the evening’s trip of them in one press, in EDMC with what to look at', async () => {
  await open();
  await fireEvent.click(
    screen.getByRole('button', { name: 'First 10 with the fewest jumps' }),
  );
  // Down the page in the order they are flown in.
  const search = { places: real.places!, start: real.start, jump_range_ly: 30 };
  const inOrder = inGoodOrder(
    search,
    KNOWN.systems.map(({ id64 }) => id64),
  )!.systems.map(
    (id64) => KNOWN.systems.find((one) => one.id64 === id64)!.name,
  );
  expect(names().slice(0, 10)).toEqual(inOrder);
  expect(inOrder).not.toEqual(
    KNOWN.systems.slice(0, 10).map(({ name }) => name),
  );
  expect(rows()[1]).toHaveTextContent('from the one before');
  await fireEvent.click(
    await screen.findByRole('button', {
      name: /^Fly these 10 tonight, about \d+ jumps$/u,
    }),
  );
  await waitFor(() => expect(theRoutes.routes).toHaveLength(1));
  const [{ kind, commander, stops }] = theRoutes.routes;
  expect({ kind, commander }).toEqual({
    kind: 'trip',
    commander: ONE.journal_fid,
  });
  expect(theTrips.kept[0].name).toMatch(/^Not reported, /u);
  expect(stops.map(({ system }) => system)).toEqual(inOrder);
  expect(stops[0].words).toBe(
    'Known by name only. Worth the full scan if it has a K star',
  );
  // One of them alone, to a trip.
  expect(
    screen.getByRole('button', { name: `Add to trip: ${FIRST.name}` }),
  ).toBeEnabled();
});

it('goes along with them: one they have come to is off the list, and the rest is from there', async () => {
  await open();
  seen = seenIn(FIRST);
  fakeChanges.say('place');
  await waitFor(() => expect(names()[0]).toBe(SECOND.name));
  expect(names()).not.toContain(FIRST.name);
  const place = real.places![SECOND.id64];
  const ly = apart(real.places![FIRST.id64], place);
  expect(ly).not.toBeCloseTo(apart(START, place), 1);
  expect(rows()[0]).toHaveTextContent(
    `${Math.ceil(ly / 30)} jump${ly > 30 ? 's' : ''} · ${Math.round(ly * 10) / 10} ly`,
  );
  // Nothing was asked for it.
  expect(asked).toHaveBeenCalledOnce();
});

it('is done with one, on the account, with the keyboard on the next', async () => {
  await open();
  const key = screen.getByRole('button', { name: `Skip ${FIRST.name}` });
  key.focus();
  await fireEvent.click(key);
  await waitFor(() => expect(names()[0]).toBe(SECOND.name));
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: `Skip ${SECOND.name}` }),
    ).toHaveFocus(),
  );
  await waitFor(() =>
    expect(theAccount.has[`flier ${member}`]?.system).toEqual({
      [FIRST.id64]: 'skip',
    }),
  );
  await fireEvent.click(screen.getByLabelText('Show the 1 you marked'));
  await fireEvent.click(screen.getByRole('button', { name: /^Show all 50/u }));
  await fireEvent.click(
    screen.getByRole('button', { name: `Put back ${FIRST.name}` }),
  );
  await waitFor(() => expect(names()[0]).toBe(FIRST.name));
});

it('says no jumps where it is not known how far they jump, and offers no order', async () => {
  seen = seenIn(real.start, null);
  await open();
  expect(rows()[0]).not.toHaveTextContent('jump');
  expect(rows()[0]).toHaveTextContent(
    `${Math.round(FIRST.distance_ly * 10) / 10} ly`,
  );
  expect(screen.queryByTestId('exo-by-name-order')).toBeNull();
});

it('goes by the range they typed, and by none where that is no range', () => {
  const jumped = { longest_jump: { ly: 30, at: '2026-12-14T10:00:00Z' } };
  expect(rangeOf('', jumped)).toBe(30);
  expect(rangeOf('42.5', jumped)).toBe(42.5);
  expect(rangeOf('far', jumped)).toBeNull();
  expect(rangeOf(' ', { longest_jump: null })).toBeNull();
  expect(rangeOf('', null)).toBeNull();
});

it('says so where it took too long, and has the rest of the page', async () => {
  asked.mockResolvedValue({ ...real, by_name: null });
  render(ExobiologyViews, { first: 'unreported' });
  expect(await screen.findByTestId('exo-by-name-late')).toBeVisible();
  expect(screen.getAllByTestId('exo-unreported-box')).toHaveLength(6);
  expect(screen.queryByTestId('exo-by-name-total')).toBeNull();
});

it('says nothing of them where the site does not know that list yet', async () => {
  asked.mockResolvedValue({ ...real, by_name: undefined, places: undefined });
  render(ExobiologyViews, { first: 'unreported' });
  expect(await screen.findAllByTestId('exo-unreported-box')).toHaveLength(6);
  expect(screen.queryByTestId('exo-by-name-late')).toBeNull();
});

it('is one press away where Targets has nothing', async () => {
  const { start, ...none } = targets as unknown as ExobiologyTargets;
  vi.mocked(api.getExobiologyTargets).mockResolvedValue({
    ...none,
    start,
    stops: [],
    total: 0,
    total_stops: 0,
  });
  render(ExobiologyViews);
  await screen.findByTestId('exo-empty');
  await fireEvent.click(
    screen.getByRole('button', { name: 'Where nobody has reported' }),
  );
  expect(await screen.findByTestId('exo-by-name')).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Not reported' })).toHaveFocus();
});

it('words how many there are, and what is left out', () => {
  expect(inAll({ ...KNOWN, total: 1 }, 'Sol')).toBe(
    '1 system within 50 ly of Sol is known by name only',
  );
  expect(inAll({ ...KNOWN, total: 3000, more: true }, 'Sol')).toBe(
    'More than 3,000 systems within 50 ly of Sol are known by name only',
  );
  const all = { ...KNOWN, total: 50 };
  expect(whatIsListed(all)).toBeNull();
  expect(whatIsListed({ ...all, locked: 1 })).toBe(
    '1 more needs a permit and is left out.',
  );
  expect(whatIsListed({ ...KNOWN, locked: 12 })).toMatch(
    /^The best 50 are listed\. 12 more need a permit and are left out\.$/u,
  );
  const words = (letter: string | null) => asStop({ ...FIRST, letter }).words;
  expect(words('d')).toBe(
    'Known by name only. Worth the full scan if it has an F or K star',
  );
  expect(words('b')).toBe('Known by name only');
  expect(words(null)).toBe('Known by name only');
});
