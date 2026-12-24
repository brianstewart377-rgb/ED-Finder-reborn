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
import { auth, type AuthState } from '$lib/auth/auth';
import { commanderShown } from '$lib/persistence/stores';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-my-samples.json';
import places from '../../../../cypress/fixtures/journeys/exobiology-where-to-sell.json';
import ExobiologyViews from './ExobiologyViewsTestHost.svelte';

vi.mock('$lib/api/client', async () => ({
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getExobiologyWhereToSell: vi.fn(),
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
    scans: null,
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

async function open(): Promise<void> {
  render(ExobiologyViews, { first: 'mine' });
  await screen.findByTestId('exo-lose');
  await later(0);
  expect(atRisk()).toHaveTextContent('If you die now you lose about 108 M');
}

beforeEach(() => {
  vi.useFakeTimers({
    now: NOW,
    toFake: ['Date', 'setInterval', 'clearInterval'],
  });
  localStorage.clear();
  commanderShown.set(FIRST.journal_fid!);
  session.set({ loading: false, authenticated: true });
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
    await later(11);
    expect(atRisk()).toHaveTextContent('You are carrying nothing to lose');
    expect(document.body).not.toHaveTextContent('108 M');
  });

  it('is asked for six times an hour at most, not while the tab is hidden, and as they come back', async () => {
    await open();
    await later(60);
    expect(asked.mock.calls.length).toBeLessThanOrEqual(7);
    tabIs('hidden');
    asked.mockClear();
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

  it('stays while the site does not answer, with what the member has open, and goes when the sign-in has ended', async () => {
    await open();
    const all = screen.queryByRole('button', { name: /^Show all/u });
    if (all) await fireEvent.click(all);
    const rows = screen.getAllByTestId('exo-sample').length;
    asked.mockRejectedValue(new Error('away'));
    await later(25);
    expect(asked.mock.calls.length).toBeGreaterThan(2);
    expect(atRisk()).toHaveTextContent('108 M');
    expect(screen.getAllByTestId('exo-sample')).toHaveLength(rows);
    expect(screen.queryByTestId('exo-mine-problem')).toBeNull();
    asked.mockRejectedValue(new ApiError(401, 'Unauthorized', {}));
    await later(11);
    expect(screen.queryByTestId('exo-lose')).toBeNull();
    expect(screen.getByTestId('exo-mine-problem')).toBeInTheDocument();
  });
});
