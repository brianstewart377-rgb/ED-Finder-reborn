// When a page looks for targets by itself: one rule for Exobiology and for the front
// page, which share the last answer too.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Seen } from '$lib/features/last-seen/last-seen';
import {
  BY_ITSELF_EVERY_MS,
  forgetSearch,
  lookedFrom,
  looksByItself,
} from './last-search';

const NOW = new Date('2026-12-27T12:00:00Z');
const seen = (id64: string, minutesAgo = 1): Seen => ({
  system: { id64, name: `System ${id64}` },
  place: null,
  seen_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  source: 'plugin',
  longest_jump: null,
  commander: null,
  fid: 'F1',
  plays: null,
  explored: 0,
});
const looks = (
  one: Seen,
  { range = 30 as number | null, used = false, over = false } = {},
) => looksByItself('me', one, range, used, over);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  forgetSearch();
});
afterEach(() => vi.useRealTimers());

it('is where somebody was seen lately, with a jump range, and no list in use', () => {
  expect(looks(seen('1'))).toBe(true);
  expect(looks(seen('1', 25 * 60))).toBe(false);
  expect(looks(seen('1'), { range: null })).toBe(false);
  expect(looks(seen('1'), { used: true })).toBe(false);
  // The list is another one's, and that one has stopped.
  expect(looks(seen('1'), { used: true, over: true })).toBe(true);
});

it('is once from each place, and not twice in two minutes', () => {
  lookedFrom('me', '1');
  expect(looks(seen('2'))).toBe(false);
  vi.setSystemTime(NOW.valueOf() + BY_ITSELF_EVERY_MS);
  expect(looks(seen('1'))).toBe(false);
  expect(looks(seen('2'))).toBe(true);
});

it('is still to come where the page was left before the answer', () => {
  lookedFrom('me', '1');
  vi.setSystemTime(NOW.valueOf() + BY_ITSELF_EVERY_MS);
  const neverMind = lookedFrom('me', '2');
  neverMind();
  expect(looks(seen('2'))).toBe(true);
  expect(looks(seen('1'))).toBe(false);
  // Another page has asked since: that one stands.
  const late = lookedFrom('me', '2');
  lookedFrom('me', '3');
  late();
  expect(looks(seen('3'))).toBe(false);
});
