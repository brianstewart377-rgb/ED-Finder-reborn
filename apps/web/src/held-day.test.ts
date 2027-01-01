// The day is held for every Vitest test (vitest-setup.ts, held-day.ts). This
// fails when the set-up lets go of it: tests with a recorded date in them then
// go by the real day again, and fail on some later one.
import { expect, it, onTestFinished, vi } from 'vitest';
import { HELD_DAY, holdTheDay } from './held-day';

const A_MINUTE = 60_000;

it('starts every test on the held day, and the clock goes on from there', async () => {
  const first = Date.now();
  expect(first - HELD_DAY).toBeGreaterThanOrEqual(0);
  expect(first - HELD_DAY).toBeLessThan(A_MINUTE);
  expect(new Date().getTime() - HELD_DAY).toBeLessThan(A_MINUTE);
  expect(Date()).toContain('2027');
  await new Promise((done) => setTimeout(done, 20));
  expect(Date.now()).toBeGreaterThan(first);
});

it('leaves a date that is made from a value as it is', () => {
  expect(new Date('2026-12-10T08:00:00Z').toISOString()).toBe(
    '2026-12-10T08:00:00.000Z',
  );
  expect(new Date(2026, 11, 10).getFullYear()).toBe(2026);
  expect(Date.UTC(2026, 11, 10)).toBe(1_796_860_800_000);
  expect(new Date() instanceof Date).toBe(true);
});

it('gives a test its own day, and the held one back after it', () => {
  const own = Date.parse('2026-12-23T10:00:00Z');
  vi.useFakeTimers({ toFake: ['Date'], now: own });
  onTestFinished(() => void vi.useRealTimers());
  expect(Date.now()).toBe(own);
  vi.useRealTimers();
  expect(Date.now() - HELD_DAY).toBeLessThan(A_MINUTE);
});

it('can be let go of', () => {
  const where = { Date };
  const letGo = holdTheDay(where, Date.UTC(2030, 5, 1));
  expect(new where.Date().getUTCFullYear()).toBe(2030);
  letGo();
  expect(where.Date).toBe(Date);
});
