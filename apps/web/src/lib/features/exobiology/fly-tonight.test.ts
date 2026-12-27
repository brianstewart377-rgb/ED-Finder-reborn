// "Fly these tonight" above the targets: the trip is of those on the page, for
// the commander the list was found for. What the press does and takes back is
// tested with the key itself (trips-ahead/FlyTonight.test.ts). The answers are the
// site's own for real systems; the commanders are made up.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import type { ExobiologyTargets } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import {
  ONE,
  theRoutes,
  TWO,
} from '$lib/features/route/__fixtures__/the-routes';
import { theTrips } from '$lib/features/trips-ahead/__fixtures__/the-trips';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import selling from '../../../../cypress/fixtures/journeys/exobiology-where-to-sell.json';
import ExobiologyBoard from './ExobiologyBoardTestHost.svelte';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  ...(await import('$lib/features/trips-ahead/__fixtures__/the-trips'))
    .tripsApi,
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getSystemNotes: vi.fn(),
  getTrips: vi.fn(),
  getWhereToSellFrom: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

/** A few of them: that is enough to tell whose trip it is. */
const real: ExobiologyTargets = {
  ...(recorded as ExobiologyTargets),
  stops: (recorded as ExobiologyTargets).stops.slice(0, 4),
};
afterEach(cleanup);

it('takes the targets on the page to EDMC, for the one whose list it is', async () => {
  localStorage.clear();
  theTrips.places = real.places;
  // The other one flew last, and is not whom the list was found for.
  theRoutes.commanders = [TWO, ONE];
  (auth as unknown as { set: (state: Partial<AuthState>) => void }).set({
    loading: false,
    authenticated: true,
    user: { account_id: 'me', commander_name: null, is_owner: false },
  });
  vi.mocked(api.getExobiologyTargets).mockResolvedValue(real);
  // As if a station that buys samples were near enough to end there.
  vi.mocked(api.getWhereToSellFrom).mockResolvedValue({
    ...(selling as api.ExobiologyWhereToSell),
    samples: {
      ...(selling.samples as api.ExobiologySellingPlaces),
      nearest: { ...selling.samples.nearest, distance_ly: 120 } as never,
    },
  });
  vi.mocked(api.getTrips).mockResolvedValue({
    ready: true,
    trips: [],
  } as never);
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
      {
        ...here,
        commander: ONE.commander_name,
        journal_fid: ONE.journal_fid,
      },
    ],
  });
  render(ExobiologyBoard);
  await screen.findByTestId('exo-table');
  const onThePage = screen
    .getAllByTestId('exo-row')
    .map((row) => within(row).getByRole('heading').textContent!.trim());
  await fireEvent.click(
    // How many, and how far it is through all of them.
    await screen.findByRole('button', {
      name: /^Fly these 4 tonight, about \d+ jumps$/u,
    }),
  );
  await waitFor(() => expect(theRoutes.routes).toHaveLength(1));
  expect(theRoutes.routes[0]).toMatchObject({
    kind: 'trip',
    commander: ONE.journal_fid,
  });
  expect(theTrips.kept[0].name).toMatch(/^Exobiology, /u);
  // With what to do at each, and a place to sell at the end.
  const stops = theRoutes.routes[0].stops;
  expect(
    stops
      .slice(0, -1)
      .map((one) => one.system)
      .toSorted(),
  ).toEqual(onThePage.toSorted());
  expect(stops.every((one) => one.words)).toBe(true);
  expect(await screen.findByRole('button', { name: 'Undo' })).toBeVisible();
});
