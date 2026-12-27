// One stop put next in what EDMC has, and what becomes of the rest of it.
import { describe, expect, it } from 'vitest';
import type { RouteStop } from '$lib/api/client';
import type { Before } from './my-route.svelte';
import { sameStops } from './my-route.svelte';
import { asNextStop, isNextStop, ofTheShopping } from './next-stop';
import { tripPart } from '$lib/features/trips-ahead/trip-ahead';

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

describe('of a trip that has it already', () => {
  const todo = { ...LP, words: 'Planet 3: Stratum Tectonicas · a note' };
  const trip = [SOL, HR, todo];
  const list = sent({ kind: 'trip', done: 1, stops: trip });

  it('comes forward with its own words, and the trip stays that trip', () => {
    const forward = { ...todo, put_in: true };
    for (const one of [LP, { ...LP, words: 'Planet 3: Stratum Tectonicas' }]) {
      const now = { ...list, ...asNextStop(list, one) };
      expect(now.stops).toEqual([SOL, forward, HR]);
      expect(isNextStop(now, one)).toBe(true);
      expect(sameStops(tripPart(now, trip), trip)).toBe(true);
    }
    // Something else is to be done there, or something that only begins so.
    for (const words of ['Sell samples at Test Port', 'Planet 3: Stratum']) {
      const other = { ...LP, words };
      expect(asNextStop(list, other).stops).toEqual([
        SOL,
        { ...other, put_in: true },
        HR,
      ]);
    }
  });

  it('is next where nothing more is said of it, also to buy at', () => {
    for (const kind of ['trip', 'buying'] as const) {
      const there = sent({ kind, stops: [todo, HR] });
      expect(isNextStop(there, LP)).toBe(true);
      expect(isNextStop(there, HR)).toBe(false);
      expect(isNextStop({ ...there, done: 2 }, LP)).toBe(false);
      expect(isNextStop(there, { ...LP, words: 'Sell samples' })).toBe(false);
    }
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
