// Home's On board tile names the PC that sends no exploration, and so does what
// it opens.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import type { ExobiologyMySamples } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import HomeNow from './HomeNowTestHost.svelte';
import samples from '../../../../cypress/fixtures/journeys/exobiology-my-samples.json';
import WHERE from '../../../../cypress/fixtures/journeys/exobiology-where-to-sell.json';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$lib/api/client', async (original) => ({
  ...(await original<typeof import('$lib/api/client')>()),
  getHaul: vi.fn(),
  getHaulCarriers: vi.fn(),
  visitHome: vi.fn(),
  getTrips: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getExobiologyWhereToSell: vi.fn(),
  getPluginKeys: vi.fn(),
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({}) };
});

const { holdings } = samples as unknown as ExobiologyMySamples;

describe('On board, on the front page', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date('2026-12-22T09:00:00Z'),
      toFake: ['Date'],
    });
    vi.mocked(api.getHaul).mockResolvedValue({
      builds: [],
      together: { goods: [], left_t: 0, to_buy_t: 0 },
    });
    vi.mocked(api.getHaulCarriers).mockResolvedValue({
      ready: true,
      carriers: [],
    });
    vi.mocked(api.getExobiologyWhereToSell).mockResolvedValue(
      WHERE as api.ExobiologyWhereToSell,
    );
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue({
      holdings: [{ ...holdings[1], by_plugin: true }],
      plugin_heard_at: '2026-12-22T08:58:00Z',
      plugin_sends: true,
    });
    (auth as typeof auth & { set: (value: Partial<AuthState>) => void }).set({
      loading: false,
      authenticated: true,
      user: {
        account_id: 'one',
        commander_name: 'Test Pilot',
        commander_names: ['Test Pilot', 'Second Pilot'],
        is_owner: false,
      },
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it.each([
    ['laptop', 'laptop'],
    // Named after its commander: the PC is meant, and that is said.
    ['test pilot', 'PC called test pilot'],
  ])('names the PC %s, in one line, with its steps', async (label, name) => {
    vi.mocked(api.getPluginKeys).mockResolvedValue([
      {
        plugin_key_id: '00000000-0000-4000-8000-000000000002',
        label,
        created_at: '2026-11-28T09:30:00Z',
        last_used_at: '2026-12-22T08:58:00Z',
        commanders: [
          {
            name: 'Test Pilot',
            game_at: '2026-12-22T08:55:00Z',
            explored_at: null,
            sends_no_exploration: true,
          },
        ],
      },
    ]);
    render(HomeNow);
    const tile = await screen.findByTestId('now-unsold');
    await waitFor(() =>
      expect(within(tile).getByTestId('sold-since')).toHaveTextContent(
        new RegExp(`^The ${name} sends no exploration\\. Turn it on$`, 'u'),
      ),
    );
    await fireEvent.click(
      within(tile).getByRole('button', { name: 'Turn it on' }),
    );
    const panel = document.querySelector('#bring-up-to-date')!;
    expect(panel).toBeVisible();
    expect(panel).toHaveTextContent(`On the ${name}, in EDMC, open File`);
    expect(panel).toHaveTextContent(`The ${name} sends no exploration.`);
  });

  it('says that samples may be sold on the PC they were at in between', async () => {
    // Every line of the gaming PC comes, to this minute.
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue({
      holdings: [
        { ...holdings[1], by_plugin: true, read_to: '2026-12-22T08:58:00Z' },
      ],
      plugin_heard_at: '2026-12-22T08:58:00Z',
      plugin_sends: true,
    });
    vi.mocked(api.getPluginKeys).mockResolvedValue([
      {
        plugin_key_id: '00000000-0000-4000-8000-000000000002',
        label: 'laptop',
        created_at: '2026-11-28T09:30:00Z',
        last_used_at: '2026-12-20T20:00:00Z',
        commanders: [
          {
            name: 'Test Pilot',
            game_at: '2026-12-20T19:58:00Z',
            explored_at: null,
            sends_no_exploration: true,
            silent_until: '2026-12-20T19:58:00Z',
          },
        ],
      },
    ]);
    render(HomeNow);
    const tile = await screen.findByTestId('now-unsold');
    await waitFor(() =>
      expect(within(tile).getByTestId('played-elsewhere')).toHaveTextContent(
        /^You played on the laptop until 20 December, 19:58, and it sent no exploration\. What you sampled before that may be sold\. Turn it on$/u,
      ),
    );
    expect(tile).toHaveTextContent('108 million credits');
    expect(tile).toHaveTextContent('lost if you die');
    await fireEvent.click(
      within(tile).getByRole('button', { name: 'Turn it on' }),
    );
    const panel = document.querySelector('#bring-up-to-date')!;
    expect(panel).toBeVisible();
    expect(panel).toHaveTextContent('On the laptop, in EDMC, open File');
  });
});
