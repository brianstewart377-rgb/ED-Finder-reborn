// What is on board, on a page that is left open beside the game: "If you die now
// you lose 108 M" is only true until the next sale.
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type {
  ExobiologyMySamples,
  ExobiologyWhereToSell,
} from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { noticeTheWindow } from '$lib/api/while-open';
import { auth, type AuthState } from '$lib/auth/auth';
import { whosePlace } from '$lib/features/last-seen/whose-place';
import { commanderShown } from '$lib/persistence/stores';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-my-samples.json';
import places from '../../../../cypress/fixtures/journeys/exobiology-where-to-sell.json';
import ExobiologyViews from './ExobiologyViewsTestHost.svelte';

vi.mock('$lib/api/client', async () => ({
  getChanges: vi.fn(),
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getExobiologyWhereToSell: vi.fn(),
  getExobiologyFlownPast: vi.fn(),
  sayNothingOnBoard: vi.fn(),
  getPluginKeys: vi.fn(async () => []),
  getMyRoute: vi.fn(),
  sendMyRoute: vi.fn(),
  autocompleteSystems: vi.fn(),
  ...(await import('$lib/features/trips-ahead/__fixtures__/the-trips'))
    .tripsApi,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const MINUTE = 60_000;
/** An hour after the first commander's newest line. */
const NOW = new Date('2026-12-21T21:00:00Z');
const real = recorded as ExobiologyMySamples;
const FIRST = real.holdings[1];
/** The first commander has sold all of it. */
const sold: ExobiologyMySamples = {
  ...real,
  holdings: real.holdings.map((one) => ({
    ...one,
    read_to: '2026-12-21T21:05:00Z',
    samples: [],
    samples_total: 0,
    samples_cr: 0,
    samples_with_bonus: 0,
    unfinished: [],
    older: [],
    scans: { systems: 0, bodies: 0, mapped: 0, worth_cr: 0, complete: true },
    total_cr: 0,
  })),
};
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const asked = vi.mocked(api.getExobiologyMySamples);
const later = (minutes: number) =>
  vi.advanceTimersByTimeAsync(minutes * MINUTE);
const tabIs = (now: DocumentVisibilityState) => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(now);
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
};
const atRisk = () => screen.getByTestId('exo-lose');
const { tell } = fakeChanges;
const beats = vi.mocked(api.getChanges);
const whereToSell = vi.mocked(api.getExobiologyWhereToSell);
const ETA = { id64: '11304103', name: 'Eta Carinae' };
const SOL = { id64: '10477373803', name: 'Sol' };
const ACHENAR = { id64: '164098653', name: 'Achenar' };
const theyAreIn = (system: typeof ETA) =>
  vi.mocked(api.getExobiologyLastSeen).mockImplementation(async () => ({
    system,
    seen_at: new Date(Date.now()).toISOString(),
    source: 'plugin',
  }));

async function openMine(): Promise<void> {
  render(ExobiologyViews, { first: 'mine' });
  await screen.findByTestId('exo-lose');
  await later(0);
}
async function open(): Promise<void> {
  await openMine();
  expect(atRisk()).toHaveTextContent('If you die now you lose about 108 M');
}

beforeEach(() => {
  vi.useFakeTimers({
    now: NOW,
    toFake: ['Date', 'setInterval', 'clearInterval'],
  });
  localStorage.clear();
  commanderShown.set(FIRST.journal_fid!);
  whosePlace.pick(null);
  fakeChanges.begin('one');
  beats.mockReset().mockImplementation(fakeChanges.answer);
  noticeTheWindow();
  session.set({
    loading: false,
    authenticated: true,
    user: { account_id: 'one', commander_name: null, is_owner: false },
  });
  asked.mockReset().mockResolvedValue(real);
  vi.mocked(api.getExobiologyLastSeen).mockReset().mockResolvedValue({});
  vi.mocked(api.getExobiologyWhereToSell)
    .mockReset()
    .mockResolvedValue(places as ExobiologyWhereToSell);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('what is on board, on a page left open', () => {
  it('is gone from it once it has been sold in the game', async () => {
    await open();
    asked.mockResolvedValue(sold);
    tell('sold', 'flown');
    await later(1.3);
    expect(atRisk()).toHaveTextContent('You are carrying nothing to lose');
    expect(document.body).not.toHaveTextContent('108 M');
  });

  it('is asked for six times an hour at most, not while the tab is hidden, and as they come back', async () => {
    await open();
    // They fly: scans come in all the time.
    for (let minute = 0; minute < 60; minute += 2) {
      tell('flown', 'place');
      await later(2);
    }
    expect(asked.mock.calls.length).toBeGreaterThan(4);
    expect(asked.mock.calls.length).toBeLessThanOrEqual(7);
    tabIs('hidden');
    asked.mockClear();
    tell('sold', 'flown');
    await later(120);
    expect(asked).not.toHaveBeenCalled();
    asked.mockResolvedValue(sold);
    tabIs('visible');
    await later(0);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(atRisk()).toHaveTextContent('nothing to lose');
    // Going back and forth between the game and the page asks nothing more.
    for (let press = 0; press < 5; press += 1)
      window.dispatchEvent(new Event('focus'));
    await later(1);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['', async () => structuredClone(real)],
    [
      ', though what they carry cannot be read',
      () => Promise.reject(new Error('away')),
    ],
  ])(
    'asks once where to sell when they come back and have jumped meanwhile%s',
    async (_, answers) => {
      theyAreIn(ETA);
      await open();
      const once = whereToSell.mock.calls.length;
      expect(once).toBeGreaterThan(0);
      tabIs('hidden');
      await later(20);
      theyAreIn(SOL);
      tell('place', 'flown');
      // All of their scans are read for it: it is the slower answer.
      let read = () => {};
      asked
        .mockClear()
        .mockReturnValue(
          new Promise<void>((done) => (read = done)).then(answers),
        );
      tabIs('visible');
      await later(0.1);
      expect(whereToSell).toHaveBeenCalledTimes(once);
      read();
      await later(0.1);
      expect(asked).toHaveBeenCalledTimes(1);
      expect(whereToSell).toHaveBeenCalledTimes(2 * once);
      // Another jump, while the page is in view: only where to sell is new.
      theyAreIn(ETA);
      tell('place');
      await later(0.5);
      expect(asked).toHaveBeenCalledTimes(1);
      expect(whereToSell).toHaveBeenCalledTimes(3 * once);
    },
  );

  it('shows where to sell from the last jump, though the answer for the one before comes later', async () => {
    const from = (system: typeof ETA): ExobiologyWhereToSell => ({
      ...(places as ExobiologyWhereToSell),
      last_seen: { ...(places as ExobiologyWhereToSell).last_seen, system },
    });
    theyAreIn(ETA);
    await open();
    let late: (found: ExobiologyWhereToSell) => void = () => {};
    whereToSell.mockReturnValue(new Promise((done) => (late = done)));
    theyAreIn(SOL);
    tell('place');
    await later(0.3);
    whereToSell.mockResolvedValue(from(ACHENAR));
    theyAreIn(ACHENAR);
    tell('place');
    await later(0.3);
    late(from(SOL));
    await later(0.1);
    expect(document.body).toHaveTextContent('From Achenar');
    expect(document.body).not.toHaveTextContent('From Sol');
  });

  it('sells what both carry from where the same one is, whoever is seen last', async () => {
    const [together, one, two] = real.holdings;
    asked.mockResolvedValue({
      ...real,
      holdings: [together, one, { ...two, total_cr: one.total_cr }],
    });
    commanderShown.set('all');
    const theyFly = (last: typeof one, before: typeof one, playing = 2) =>
      vi.mocked(api.getExobiologyLastSeen).mockImplementation(async () => {
        const commanders = [last, before].map((whose, at) => ({
          system: whose === one ? ETA : SOL,
          seen_at: new Date(Date.now() - at * MINUTE).toISOString(),
          source: 'plugin' as const,
          commander: whose.commander!,
          journal_fid: whose.journal_fid!,
          plays: { now: at < playing, since: '2026-12-21T20:00:00Z' },
        }));
        return { ...commanders[0], commanders };
      });
    theyFly(one, two);
    await openMine();
    theyFly(two, one);
    tell('place');
    await later(5);
    // The page is opened again: by then the site alone would go by Two.
    cleanup();
    whereToSell.mockClear();
    await openMine();
    await later(1);
    expect(whereToSell.mock.lastCall?.[0]).toBe(one.journal_fid);
    // One has stopped, and Two flies.
    theyFly(two, one, 1);
    tell('place');
    await later(0.5);
    expect(whereToSell.mock.lastCall?.[0]).toBe(two.journal_fid);
  });

  it('is of the one who plays, also where no system of theirs is known', async () => {
    const [together, one, two] = real.holdings;
    asked.mockResolvedValue({
      ...real,
      holdings: [together, one, { ...two, total_cr: one.total_cr }],
    });
    commanderShown.set('all');
    const seen = {
      system: ETA,
      seen_at: new Date(Date.now() - 2 * 1440 * MINUTE).toISOString(),
      source: 'plugin' as const,
      commander: one.commander!,
      journal_fid: one.journal_fid!,
      plays: { now: false, since: '2026-12-21T20:00:00Z' },
    };
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
      ...seen,
      commanders: [
        seen,
        {
          commander: two.commander!,
          journal_fid: two.journal_fid!,
          plays: { now: true, since: '2026-12-21T20:00:00Z' },
        },
      ],
    });
    whereToSell.mockClear();
    await openMine();
    await later(1);
    // Not from where the other one was two days ago.
    expect(whereToSell.mock.lastCall?.[0]).toBe(two.journal_fid);
  });

  it('stays while the site does not answer, with what the member has open, and says when the sign-in has ended', async () => {
    await open();
    const all = screen.queryByRole('button', { name: /^Show all/u });
    if (all) await fireEvent.click(all);
    const rows = screen.getAllByTestId('exo-sample').length;
    asked.mockRejectedValue(new Error('away'));
    tell('sold');
    await later(5);
    expect(asked.mock.calls.length).toBeGreaterThan(2);
    expect(atRisk()).toHaveTextContent('108 M');
    expect(screen.getAllByTestId('exo-sample')).toHaveLength(rows);
    expect(screen.queryByTestId('exo-mine-problem')).toBeNull();
    asked.mockRejectedValue(new ApiError(401, 'Unauthorized', {}));
    beats.mockRejectedValue(new ApiError(401, 'Unauthorized', {}));
    await later(0.3);
    expect(screen.getByTestId('not-answered')).toHaveTextContent(
      'Your sign-in has ended, so nothing here changes any more. Sign in again',
    );
    expect(screen.getAllByTestId('exo-sample')).toHaveLength(rows);
    expect(screen.queryByTestId('exo-mine-problem')).toBeNull();
  });

  it('says within a minute that the sign-in has ended, on each view, and after five that the site is away', async () => {
    theyAreIn(ETA);
    await open();
    const line = () => screen.queryByTestId('not-answered');
    const seen = vi.mocked(api.getExobiologyLastSeen);
    const all = [seen, asked, beats];
    for (const one of all) one.mockRejectedValue(new Error('away'));
    await later(3);
    expect(line()).toBeNull();
    await later(4);
    expect(line()).toHaveTextContent('ED-Finder has not answered since');
    for (const one of all)
      one.mockRejectedValue(new ApiError(401, 'Unauthorized', {}));
    await later(0.3);
    expect(line()).toHaveTextContent('Your sign-in has ended');
    // Trying again cannot help: the key for that is not there.
    vi.mocked(api.getExobiologyFlownPast).mockRejectedValue(
      new ApiError(401, 'Unauthorized', {}),
    );
    await fireEvent.click(screen.getByRole('tab', { name: 'Flown past' }));
    const problem = await screen.findByTestId('exo-flown-problem');
    expect(problem).toHaveTextContent(
      /Sign in again to read your journals\.$/u,
    );
    expect(line()).toBeVisible();
    // They have signed in again, in another tab.
    theyAreIn(ETA);
    asked.mockResolvedValue(real);
    beats.mockImplementation(fakeChanges.answer);
    await later(1.1);
    expect(line()).toBeNull();
  });

  it('says it too when it has ended before anything was read', async () => {
    asked.mockRejectedValue(new ApiError(401, 'Unauthorized', {}));
    render(ExobiologyViews, { first: 'mine' });
    expect(await screen.findByTestId('exo-mine-problem')).toHaveTextContent(
      /^Sign in again to read your journals\.$/u,
    );
    expect(screen.getByTestId('not-answered')).toHaveTextContent(
      'Sign in again',
    );
  });
});
