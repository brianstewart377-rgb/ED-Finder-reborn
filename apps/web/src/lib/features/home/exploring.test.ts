// The front page beside the game while somebody explores: what is worth a landing in
// the system they are in comes first, and the targets are looked for from where they
// are, whenever and wherever the Exobiology page was opened last. The answers are the
// site's own for real systems (tests/test_exobiology.py); the commander is made up.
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
  ExobiologyMySamples,
  ExobiologyStop,
  ExobiologySystemLife,
  ExobiologyTargets,
} from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import {
  BY_ITSELF_EVERY_MS,
  forgetSearch,
  lastSearch,
  rememberSearch,
} from '$lib/features/exobiology/last-search';
import {
  keepNextTargets,
  nextTargets,
  useTargets,
} from '$lib/features/exobiology/next-targets';
import { pageStays, whosePlace } from '$lib/features/last-seen/whose-place';
import { theRoutes } from '$lib/features/route/__fixtures__/the-routes';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { exobiology } from '$lib/persistence/stores';
import samples from '../../../../cypress/fixtures/journeys/exobiology-my-samples.json';
import system from '../../../../cypress/fixtures/journeys/exobiology-system.json';
import targets from '../../../../cypress/fixtures/journeys/exobiology-high-value.json';
import HomeNow from './HomeNowTestHost.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/api/client', async (original) => ({
  ...(await original<typeof import('$lib/api/client')>()),
  getChanges: vi.fn(),
  getHaul: vi.fn(),
  getHaulCarriers: vi.fn(),
  getHaulColonies: vi.fn(),
  getSystemNotes: vi.fn(),
  visitHome: vi.fn(),
  getTrips: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getExobiologyTargets: vi.fn(),
  getExobiologySystem: vi.fn(),
  getFlightDays: vi.fn(),
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({}) };
});

const FOUND = targets as unknown as ExobiologyTargets;
/** One planet with four kinds of the well paid life, 150 M on average. */
const LIFE = system as unknown as ExobiologySystemLife;
const [START, NEAR, HERE, , , POOR] = FOUND.stops;
/** From where HERE is, without that system: as if it were known since. */
const LIST: ExobiologyTargets = {
  ...FOUND,
  stops: FOUND.stops.filter((stop) => stop !== HERE),
};
const NOW = new Date('2026-12-27T12:00:00Z');
const MINUTE = 60_000;
const ME = 'F1000001';
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };

/** Where they are, and whether they explore: `explored` minutes ago. */
let at: { system: { id64: string; name: string }; explored: number | null };
const iAm = (stop: ExobiologyStop, explored: number | null = 20) =>
  (at = { system: stop.system, explored });
const ago = (minutes: number) =>
  new Date(Date.now() - minutes * MINUTE).toISOString();
const nothingLives = async (id64: string): Promise<ExobiologySystemLife> => ({
  system: FOUND.stops.find((one) => one.system.id64 === id64)!.system,
  lived_in: false,
  planets: [],
});
/** What is known of a target of the list, as the question about one system has it. */
const lifeOf = (stop: ExobiologyStop): ExobiologySystemLife => ({
  system: stop.system,
  lived_in: false,
  planets: stop.targets.map((target) => ({
    ...LIFE.planets[0],
    body_id: target.body_id,
    body_name: target.body_name,
    target,
  })),
});
/** All that is likely in a system is sampled. */
const sampled = (life: ExobiologySystemLife): ExobiologySystemLife => ({
  ...life,
  planets: life.planets.map((planet) => ({
    ...planet,
    target: planet.target && {
      ...planet.target,
      sampled_at: ago(1),
      finds: planet.target.finds.map((find) => ({
        ...find,
        sampled_at: ago(1),
      })),
    },
  })),
});
/** The page's next beat, so many minutes later. */
async function later(minutes: number): Promise<void> {
  fakeChanges.tell('place', 'flown');
  await vi.advanceTimersByTimeAsync(minutes * MINUTE);
}
const asked = () =>
  vi.mocked(api.getExobiologyTargets).mock.calls.map(([one]) => one.system);
const card = () => screen.findByTestId('now-flight');
const names = async (name: string) =>
  waitFor(async () =>
    expect(
      within(await card()).getByRole('heading', { level: 2 }),
    ).toHaveTextContent(name),
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({
    now: NOW,
    toFake: ['Date', 'setInterval', 'clearInterval'],
  });
  localStorage.clear();
  forgetSearch();
  whosePlace.pick(null);
  theAccount.clear();
  theRoutes.clear();
  theRoutes.commanders = [
    { commander_name: 'Test Commander One', journal_fid: ME },
  ];
  exobiology.hydrate();
  fakeChanges.begin('one');
  session.set({
    loading: false,
    authenticated: true,
    user: { account_id: 'one', commander_name: null, is_owner: false },
  });
  nextTargets.hydrate();
  vi.mocked(api.getChanges).mockImplementation(fakeChanges.answer);
  vi.mocked(api.getHaul).mockResolvedValue({
    builds: [],
    together: { goods: [], left_t: 0, to_buy_t: 0 },
  });
  vi.mocked(api.getHaulCarriers).mockResolvedValue({
    ready: true,
    carriers: [],
  });
  vi.mocked(api.getSystemNotes).mockResolvedValue([]);
  vi.mocked(api.visitHome).mockResolvedValue({
    lived_in: [],
    fights: [],
    claimed: [],
    shared: [],
  });
  vi.mocked(api.getFlightDays).mockResolvedValue({
    commanders: [],
    time_zone: 'UTC',
  });
  const [, one] = (samples as unknown as ExobiologyMySamples).holdings;
  vi.mocked(api.getExobiologyMySamples).mockResolvedValue({
    holdings: [
      {
        ...one,
        commander: null,
        journal_fid: null,
        samples: [],
        samples_total: 0,
        samples_cr: 0,
        older: [],
        scans: null,
        total_cr: 0,
      },
    ],
  });
  iAm(HERE);
  vi.mocked(api.getExobiologyLastSeen).mockImplementation(async () => ({
    system: at.system,
    place: FOUND.places[at.system.id64],
    seen_at: ago(1),
    source: 'plugin',
    journal_fid: ME,
    longest_jump: { ly: 30, at: ago(9000) },
    plays: { now: true, since: ago(90), pc: null },
    explored_at: at.explored === null ? null : ago(at.explored),
  }));
  vi.mocked(api.getExobiologySystem).mockImplementation(async (id64) =>
    id64 === HERE.system.id64 ? LIFE : nothingLives(id64),
  );
  vi.mocked(api.getExobiologyTargets).mockResolvedValue({
    ...LIST,
    start: HERE.system,
  });
});
afterEach(() => {
  cleanup();
  session.set({ loading: false, authenticated: false, user: null });
  vi.useRealTimers();
});

/** The search of last night in this browser, from another system. */
const lastNight = () =>
  keepNextTargets(LIST, new Date(NOW.valueOf() - 13 * 60 * MINUTE), ME);

it('says first what is worth a landing here, whenever the last search was', async () => {
  lastNight();
  render(HomeNow);
  await names(HERE.system.name);
  const [planet] = LIFE.planets;
  const now = await card();
  expect(now).toHaveTextContent('Exploring now');
  expect(now).toHaveTextContent('1 planet here is worth a landing');
  const lines = within(now).getByTestId('now-planets');
  expect(lines).toHaveTextContent('Planet A 4');
  expect(lines).toHaveTextContent(
    `${Math.round(planet.target!.pay_cr / 1e6)} M`,
  );
  expect(now).not.toHaveTextContent('Next target');
  // They are there: nothing has to be sent to EDMC for it.
  expect(
    within(now).queryByRole('button', { name: /^Next stop in EDMC/u }),
  ).toBeNull();
  expect((await axe.run(document.body)).violations).toEqual([]);
});

it('leaves the list that the other one flies along as it is, once nobody plays', async () => {
  // Two used it and then had no known place; Now is at One's place by itself.
  pageStays.set({ fid: 'F1000002', during: '' });
  keepNextTargets(LIST, new Date(NOW.valueOf() - 30 * MINUTE), 'F1000002');
  useTargets();
  const not = { now: false, since: ago(5), pc: null };
  const one = {
    system: HERE.system,
    place: FOUND.places[HERE.system.id64],
    seen_at: ago(60),
    source: 'plugin' as const,
    longest_jump: { ly: 30, at: ago(9000) },
    explored_at: ago(20),
    commander: 'Test Commander One',
    journal_fid: ME,
    plays: not,
  };
  const two = {
    commander: 'Test Commander Two',
    journal_fid: 'F1000002',
    plays: not,
  };
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
    ...one,
    commanders: [one, two],
  });
  render(HomeNow);
  await waitFor(() =>
    expect(document.body).toHaveTextContent('Test Commander One flew last'),
  );
  await later(1);
  expect(asked()).toEqual([]);
  expect(nextTargets.read().value?.whose).toBe('F1000002');
});

it('looks for targets from where they are, and the Exobiology page has them too', async () => {
  lastNight();
  render(HomeNow);
  await names(HERE.system.name);
  await waitFor(() =>
    expect(nextTargets.read().value?.start).toBe(HERE.system.name),
  );
  expect(api.getExobiologyTargets).toHaveBeenCalledExactlyOnceWith(
    {
      system: HERE.system.id64,
      radiusLy: 50,
      jumpRangeLy: 30,
      species: 'high-value',
      codexOf: undefined,
    },
    expect.any(AbortSignal),
  );
  expect(lastSearch('one')).toMatchObject({
    answer: { start: HERE.system },
    follows: true,
    begun: { fid: ME, pressed: false },
  });
  // All of it is sampled: the next one is the best of the new search.
  vi.mocked(api.getExobiologySystem).mockResolvedValue(sampled(LIFE));
  await later(1.5);
  await names(START.system.name);
  expect(await card()).toHaveTextContent(/Next target: \d jumps?/u);
  expect(await card()).not.toHaveTextContent('Found');
  expect(asked()).toHaveLength(1);
});

it('is the same on a device that has made no search, and for one who carries samples', async () => {
  const mine = await api.getExobiologyMySamples();
  vi.mocked(api.getExobiologyMySamples).mockResolvedValue({
    holdings: mine.holdings.map((one) => ({ ...one, samples_cr: 19_010_800 })),
  });
  iAm(NEAR, null);
  render(HomeNow);
  await names(START.system.name);
  expect(asked()).toEqual([NEAR.system.id64]);
});

it('asks nothing for one who does not explore', async () => {
  iAm(HERE, null);
  render(HomeNow);
  expect(
    await screen.findByRole('link', { name: 'Look for targets from here' }),
  ).toBeVisible();
  await later(3);
  expect(asked()).toEqual([]);
  expect(api.getExobiologySystem).not.toHaveBeenCalled();
});

it('looks once from each system, and not twice in two minutes', async () => {
  // Nothing of the list is where they fly.
  const elsewhere = (stop: ExobiologyStop) => ({
    ...LIST,
    start: stop.system,
    stops: [START],
  });
  iAm(NEAR);
  vi.mocked(api.getExobiologyTargets).mockImplementation(async (one) =>
    elsewhere(FOUND.stops.find(({ system: { id64 } }) => id64 === one.system)!),
  );
  render(HomeNow);
  await waitFor(() => expect(asked()).toEqual([NEAR.system.id64]));
  await later(3);
  expect(asked()).toEqual([NEAR.system.id64]);
  iAm(POOR);
  await later(1);
  iAm(HERE);
  await later(1);
  expect(asked()).toEqual([NEAR.system.id64, POOR.system.id64]);
  await later(BY_ITSELF_EVERY_MS / MINUTE);
  expect(asked()).toEqual([
    NEAR.system.id64,
    POOR.system.id64,
    HERE.system.id64,
  ]);
});

it('leaves the list alone while they fly along it', async () => {
  iAm(NEAR);
  vi.mocked(api.getExobiologyTargets).mockResolvedValue({
    ...LIST,
    start: NEAR.system,
    stops: [START],
  });
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: { writeText: vi.fn(async () => {}) },
  });
  render(HomeNow);
  await names(START.system.name);
  await fireEvent.click(
    within(await card()).getByRole('button', { name: /^Copy/u }),
  );
  vi.unstubAllGlobals();
  expect(lastSearch('one')?.begun.pressed).toBe(true);
  // On the way there, at none of its systems.
  iAm(POOR);
  await later(4);
  await names(START.system.name);
  expect(asked()).toEqual([NEAR.system.id64]);
});

it('takes no other press on the card for that', async () => {
  iAm(NEAR);
  vi.mocked(api.getExobiologyTargets).mockResolvedValue({
    ...LIST,
    start: NEAR.system,
    stops: [START],
  });
  render(HomeNow);
  await names(START.system.name);
  await fireEvent.click(within(await card()).getByText(/^Exploring now/u));
  await fireEvent.click(
    within(await card()).getByText(START.system.name.split(' ')[0]),
  );
  iAm(POOR);
  await later(4);
  expect(asked()).toEqual([NEAR.system.id64, POOR.system.id64]);
});

it('goes by the trip they fly, and has its planets with no search made', async () => {
  const stops = [HERE, NEAR].map((stop) => ({
    system_id64: stop.system.id64,
    system: stop.system.name,
    words: 'To sample',
  }));
  theRoutes.has({ kind: 'trip', stops, commander: ME });
  render(HomeNow);
  await names(HERE.system.name);
  await waitFor(async () =>
    expect(await card()).toHaveTextContent('You are at your next target'),
  );
  expect(screen.getByTestId('now-planets')).toHaveTextContent('Planet A 4');
  await later(3);
  expect(asked()).toEqual([]);
  // What they pass on the way does not come before it.
  theRoutes.has({ kind: 'trip', stops: [stops[1]], commander: ME });
  fakeChanges.tell('stops');
  await later(1);
  await waitFor(async () =>
    expect(await card()).not.toHaveTextContent('worth a landing'),
  );
  // All of its first stop is sampled: that one is over, for the key as well.
  theRoutes.has({ kind: 'trip', stops, commander: ME });
  vi.mocked(api.getExobiologySystem).mockResolvedValue(sampled(LIFE));
  fakeChanges.tell('stops');
  await later(1.5);
  await names(NEAR.system.name);
  const now = await card();
  expect(now).toHaveTextContent('Next on your trip');
  expect(now).toHaveTextContent('To sample');
  // EDMC goes on as they jump, or now with one press.
  await fireEvent.click(
    within(now).getByRole('button', {
      name: `Next stop in EDMC: ${NEAR.system.name}`,
    }),
  );
  await waitFor(() =>
    expect(theRoutes.routes[0]).toMatchObject({ done: 1, stops }),
  );
});

it('calls nothing the next target by an old search while it looks, and says how old it is where there is no answer', async () => {
  lastNight();
  iAm({ ...HERE, system: { id64: '10477373803', name: 'Between two stars' } });
  vi.mocked(api.getExobiologyLastSeen).mockImplementation(async () => ({
    system: at.system,
    place: FOUND.places[HERE.system.id64],
    seen_at: ago(1),
    source: 'plugin',
    journal_fid: ME,
    longest_jump: { ly: 30, at: ago(9000) },
    plays: { now: true, since: ago(90), pc: null },
    explored_at: ago(20),
  }));
  vi.mocked(api.getExobiologySystem).mockRejectedValue(new Error('no answer'));
  let refuse = () => {};
  vi.mocked(api.getExobiologyTargets).mockReturnValue(
    new Promise((_, no) => (refuse = () => no(new Error('no answer')))),
  );
  render(HomeNow);
  await waitFor(async () =>
    expect(await card()).toHaveTextContent('Looking for targets from here…'),
  );
  expect(await card()).not.toHaveTextContent('Next target');
  refuse();
  await waitFor(async () =>
    expect(await card()).toHaveTextContent('Next target'),
  );
  expect(await card()).toHaveTextContent('Found 13 hours ago.');
});

it('says so where nothing is near, and leads on', async () => {
  iAm(NEAR);
  vi.mocked(api.getExobiologyTargets).mockResolvedValue({
    ...LIST,
    start: NEAR.system,
    stops: [],
    total: 0,
    total_stops: 0,
  });
  render(HomeNow);
  await waitFor(async () =>
    expect(await card()).toHaveTextContent(
      'There is no target left near here.',
    ),
  );
  expect(
    screen.getByRole('link', { name: 'Look further on Exobiology' }),
  ).toHaveAttribute('href', '/exobiology');
  expect(
    screen.getByRole('link', { name: 'Where nobody has reported' }),
  ).toHaveAttribute('href', '/exobiology?view=unreported');
});

it('does not stop them for a planet with hardly a chance', async () => {
  iAm(POOR);
  vi.mocked(api.getExobiologySystem).mockResolvedValue(lifeOf(POOR));
  vi.mocked(api.getExobiologyTargets).mockResolvedValue({
    ...FOUND,
    start: POOR.system,
  });
  render(HomeNow);
  await names(START.system.name);
  expect(await card()).not.toHaveTextContent('worth a landing');
});

it('leaves nothing owed where the page is left before the answer', async () => {
  iAm(NEAR);
  const answer = { ...LIST, start: NEAR.system };
  vi.mocked(api.getExobiologyTargets).mockReturnValueOnce(
    new Promise(() => {}),
  );
  render(HomeNow);
  await waitFor(() => expect(asked()).toHaveLength(1));
  const [[, signal]] = vi.mocked(api.getExobiologyTargets).mock.calls;
  cleanup();
  expect(signal?.aborted).toBe(true);
  vi.mocked(api.getExobiologyTargets).mockResolvedValue(answer);
  render(HomeNow);
  // Where they are: another is hardly better an hour.
  await names(NEAR.system.name);
  expect(asked()).toHaveLength(2);
});

it.each([
  ['around a system that they typed', false, ME],
  ['that another one of theirs flies along', true, 'F1000002'],
])('keeps the list of the Exobiology page %s', async (_, follows, fid) => {
  const list = {
    account: 'one',
    answer: FOUND,
    now: NOW,
    start: null,
    filled: null,
    follows,
    begun: { fid, during: '', pressed: true },
    species: 'high-value',
    order: null,
    aside: null,
  };
  rememberSearch(list);
  iAm(NEAR);
  vi.mocked(api.getExobiologyTargets).mockResolvedValue({
    ...LIST,
    start: NEAR.system,
  });
  render(HomeNow);
  await waitFor(() =>
    expect(nextTargets.read().value?.start).toBe(NEAR.system.name),
  );
  if (follows)
    expect(lastSearch('one')).toMatchObject({
      begun: { fid: ME },
      aside: { begun: { fid }, answer: { start: FOUND.start } },
    });
  else expect(lastSearch('one')).toBe(list);
});
