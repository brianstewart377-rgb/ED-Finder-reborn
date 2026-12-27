// One stop put next in what EDMC has, and what becomes of the rest of it.
import { expect, it } from 'vitest';
import type { RouteStop } from '$lib/api/client';
import type { Before } from './my-route.svelte';
import { asNextStop, ofTheShopping } from './next-stop';

const SOL: RouteStop = { system_id64: '10477373803', system: 'Sol' };
const LP: RouteStop = { system_id64: '2106354862443', system: 'LP 634-1' };
const HR: RouteStop = { system_id64: '1694121347427', system: 'HR 3635' };
const next = { ...LP, put_in: true };
const sent = (more: Partial<Before>): Before => ({
  route_id: '1',
  sent_at: '2026-12-22T10:00:00Z',
  kind: 'buying',
  done: 0,
  stops: [SOL, HR],
  ...more,
});

it('goes into a trip, before what is left of it', () => {
  expect(asNextStop(sent({ kind: 'trip', done: 1 }), LP)).toEqual({
    stops: [SOL, next, HR],
    done: 1,
    replaces: false,
  });
});

it('is a list of its own beside shopping, which waits or is gone for good', () => {
  const alone = { stops: [next], done: 0 };
  const [waits, goes] = [sent({ waits: true }), sent({ waits: false })];
  expect(asNextStop(waits, LP)).toEqual({ ...alone, replaces: false });
  expect(ofTheShopping(waits)).toBe(
    'Your shopping waits, and is back after that.',
  );
  expect(asNextStop(goes, LP)).toEqual({ ...alone, replaces: true });
  expect(ofTheShopping(goes)).toBe(
    'It takes the place of the stops you sent before.',
  );
});

it('has nothing to say of a list that is done, or of none', () => {
  for (const before of [null, sent({ done: 2 })]) {
    expect(asNextStop(before, LP).replaces).toBe(false);
    expect(ofTheShopping(before)).toBeNull();
  }
});
