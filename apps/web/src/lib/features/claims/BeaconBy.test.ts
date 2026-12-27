// "Place the beacon by ...", for the first day after a claim. The system is
// real; the claim is made up.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { HaulClaim } from '$lib/api/client';
import { queryClient } from '$lib/api/query';
import {
  ONE,
  theRoutes,
  TWO,
} from '$lib/features/route/__fixtures__/the-routes';
import { beaconBy, beaconWords, isSoon } from './beacon';
import BeaconByTestHost from './BeaconByTestHost.svelte';

vi.mock('$lib/api/client', async () => ({
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({ user: { account_id: 'account-a' } }) };
});

/** By the member's own clock. */
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute);
const BOUGHT = at(27, 21, 40);
const CLAIM: HaulClaim = {
  system_id64: '2106354862443',
  system_name: 'LP 634-1',
  journal_fid: TWO.journal_fid,
  claimed_at: BOUGHT.toISOString(),
  first_port: 'waiting',
  due_at: new Date(2027, 0, 24, 21, 40).toISOString(),
};
const by = (claim: HaulClaim, now: Date) => beaconBy(claim, {}, now);

beforeEach(() => {
  queryClient.clear();
  theRoutes.clear();
  theRoutes.commanders = [ONE, TWO];
});
afterEach(cleanup);

it('is said for a day, and not once building has begun or the claim is gone', () => {
  const evening = at(27, 22);
  expect(by(CLAIM, evening)).toEqual(at(28, 21, 40));
  expect(by(CLAIM, at(28, 21, 39))).toEqual(at(28, 21, 40));
  expect(by(CLAIM, at(28, 21, 40))).toBeNull();
  expect(by({ ...CLAIM, first_port: 'building' }, evening)).toBeNull();
  expect(by({ ...CLAIM, claimed_at: null }, evening)).toBeNull();
  const gone = { claimed_at: CLAIM.claimed_at!, gone: true as const };
  expect(beaconBy(CLAIM, { [CLAIM.system_id64]: gone }, evening)).toBeNull();
  expect(beaconBy(null, {}, evening)).toBeNull();
});

it('names the hour by the clock where the member is, and is amber near the end', () => {
  const until = at(28, 21, 40);
  expect(beaconWords(until, at(27, 22))).toBe(
    'Place the beacon by 21:40 tomorrow, if you have not yet.',
  );
  expect(beaconWords(until, at(28, 9))).toBe(
    'Place the beacon by 21:40 today, if you have not yet.',
  );
  expect([15, 16].map((hour) => isSoon(until, at(28, hour)))).toEqual([
    false,
    true,
  ]);
});

it('is one press from the next stop in EDMC, for the commander who claimed it', async () => {
  render(BeaconByTestHost, { claim: CLAIM, now: at(28, 9) });
  await fireEvent.click(
    await screen.findByRole('button', {
      name: 'Next stop in EDMC for Test Commander Two: LP 634-1',
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent(
      'Next in EDMC for Test Commander Two',
    ),
  );
  expect(theRoutes.routes[0]).toMatchObject({
    commander: TWO.journal_fid,
    kind: 'trip',
    stops: [
      {
        system_id64: CLAIM.system_id64,
        system: 'LP 634-1',
        words: 'Place the beacon within 24 hours of buying the claim.',
        put_in: true,
      },
    ],
  });
});
