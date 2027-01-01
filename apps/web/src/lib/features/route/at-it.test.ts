// Whether they are still at a list they sent to EDMC: the one rule for the front
// page and for Haul. The commanders are made up.
import { expect, it } from 'vitest';
import type { MyRoute } from '$lib/api/client';
import type { Seen } from '$lib/features/last-seen/last-seen';
import { ONE, TWO } from './__fixtures__/the-routes';
import { isAtIt, isShopping, shopsNow } from './at-it';

const SENT = Date.parse('2026-12-20T18:00:00Z');
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const list = (more: Partial<MyRoute> = {}): MyRoute => ({
  route_id: '1',
  kind: 'buying',
  done: 1,
  sent_at: new Date(SENT).toISOString(),
  stops: [
    { system_id64: '10477373803', system: 'Sol' },
    { system_id64: '2106354862443', system: 'LP 634-1' },
  ],
  ...more,
});

it('is until they go exploring, however old the list is', () => {
  expect(isAtIt(list(), 0)).toBe(true);
  expect(isAtIt(list(), SENT - 3 * DAY)).toBe(true);
  // One planet between two loads.
  expect(isAtIt(list(), SENT + 14 * MINUTE)).toBe(true);
  expect(isAtIt(list(), SENT + 15 * MINUTE)).toBe(false);
  expect(isAtIt(list(), SENT + 3 * DAY)).toBe(false);
  expect(isAtIt(list({ done: 2 }), 0)).toBe(false);
  expect(isAtIt(null, 0)).toBe(false);
});

it('is, of two commanders, for the one who is gone by or another who plays', () => {
  const seen = (fid: string, explored: number, now: boolean): Seen => ({
    system: { id64: '10477373803', name: 'Sol' },
    place: null,
    seen_at: new Date(SENT).toISOString(),
    source: 'plugin',
    longest_jump: null,
    commander: fid,
    fid,
    plays: { now, since: new Date(SENT).toISOString(), pc: null },
    explored,
  });
  const shopping = (
    routes: readonly MyRoute[],
    who: Seen | null,
    ...each: Seen[]
  ) =>
    isShopping(
      {
        theirs: (fid) => fid ?? ONE.journal_fid,
        before: (fid) => routes.find((one) => one.commander === fid) ?? null,
      },
      who,
      each,
    );
  const theirs = [list({ commander: TWO.journal_fid })];
  const one = seen(ONE.journal_fid, 0, true);
  const [away, plays, explores] = [
    seen(TWO.journal_fid, 0, false),
    seen(TWO.journal_fid, 0, true),
    seen(TWO.journal_fid, SENT + DAY, true),
  ];
  expect(shopping(theirs, away, away, one)).toBe(true);
  // Left last week by a commander who has not flown since.
  expect(shopping(theirs, one, one, away)).toBe(false);
  expect(shopping(theirs, one, one, plays)).toBe(true);
  expect(shopping(theirs, one, one, explores)).toBe(false);
  // Not known who flies.
  const mine = list({ commander: ONE.journal_fid });
  expect(shopping([mine], null)).toBe(true);
  expect(shopping([{ ...mine, kind: 'trip' }], null)).toBe(false);
});

it('is for one who plays and shops, also where no system of theirs is known', () => {
  const theirs = list({ commander: TWO.journal_fid });
  const route = {
    theirs: (fid?: string | null) => fid ?? ONE.journal_fid,
    before: (fid?: string | null) => (fid === theirs.commander ? theirs : null),
  };
  const two = (now: boolean) => ({
    commander: TWO.commander_name,
    fid: TWO.journal_fid,
    plays: { now, since: '2026-12-20T17:00:00Z', pc: null },
    explored: 0,
    told: '',
  });
  const nobody = { chosen: null, noPlace: null, each: [], without: [] };
  // The one the page goes by, with no system known.
  expect(shopsNow(route, { ...nobody, noPlace: two(true) })).toBe(true);
  // Not the one gone by, and plays.
  expect(shopsNow(route, { ...nobody, without: [two(true)] })).toBe(true);
  expect(shopsNow(route, { ...nobody, without: [two(false)] })).toBe(false);
});
