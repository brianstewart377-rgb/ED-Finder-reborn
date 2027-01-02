import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HaulClaim } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { get } from 'svelte/store';
import { claimMarks, isGone, markClaim } from './claim-marks';
import {
  byWhen,
  clockOf,
  clocksOf,
  dayText,
  isLate,
  timeLeft,
  whoseCount,
} from './first-port';

vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({}) };
});
function signedIn(account: string | null): void {
  (auth as typeof auth & { set: (value: Partial<AuthState>) => void }).set({
    user: account
      ? { account_id: account, commander_name: null, is_owner: false }
      : null,
  });
}

/** Claimed on 20 December, so four weeks end on 17 January. */
const CLAIM: HaulClaim = {
  system_id64: '10477373803',
  system_name: 'Sol',
  claimed_at: '2026-12-20T12:00:00Z',
  first_port: 'waiting',
  due_at: '2027-01-17T12:00:00Z',
};
const on = (year: number, month: number, day: number) =>
  new Date(year, month - 1, day, 22, 30);
const said = (now: Date, claim = CLAIM) => {
  const clock = clockOf(claim, get(claimMarks).value, now);
  return clock && `${byWhen(clock)}: ${timeLeft(clock)}`;
};

describe('the clock of a claim', () => {
  beforeEach(() => {
    localStorage.clear();
    signedIn('one');
  });
  afterEach(() => signedIn(null));

  it('counts whole days to the day it is due', () => {
    expect(said(on(2026, 12, 22))).toBe('about 17 January: 26 days left');
    expect(said(on(2027, 1, 16))).toBe('about 17 January: 1 day left');
    expect(said(on(2027, 1, 17))).toBe('about 17 January: today');
    expect(said(on(2027, 1, 18))).toBe('about 17 January: ');
  });

  it('is amber in the last week and after', () => {
    const late = (day: number) => isLate(clockOf(CLAIM, {}, on(2027, 1, day))!);
    expect([9, 10, 17, 18].map(late)).toEqual([false, true, true, true]);
  });

  it('is gone when nothing is due, and a fortnight after the day', () => {
    const finished = {
      ...CLAIM,
      first_port: 'finished',
      due_at: null,
    } as const;
    expect(said(on(2026, 12, 22), finished)).toBeNull();
    expect(clockOf(null, {}, on(2026, 12, 22))).toBeNull();
    expect(clockOf(CLAIM, {}, on(2027, 1, 31))).not.toBeNull();
    expect(clockOf(CLAIM, {}, on(2027, 2, 1))).toBeNull();
  });

  it('says whose count the four weeks are, and takes the day the game shows', () => {
    const now = on(2026, 12, 22);
    expect(whoseCount(clockOf(CLAIM, {}, now)!)).toContain(
      'Players count four weeks',
    );
    markClaim(CLAIM, { due: '2027-01-14' });
    expect(said(now)).toBe('14 January: 23 days left');
    const own = clockOf(CLAIM, get(claimMarks).value, now)!;
    expect(dayText(own.day)).toBe('2027-01-14');
    expect(whoseCount(own)).toBe(
      'If the first port is not finished by then, you lose the claim. It is the day you set from the game.',
    );
    markClaim(CLAIM, { due: undefined });
    expect(said(now)).toBe('about 17 January: 26 days left');
    expect(get(claimMarks).value).toEqual({});
  });

  it('forgets what was said once the system is claimed again', () => {
    const now = on(2026, 12, 22);
    markClaim(CLAIM, { due: '2027-01-14' });
    markClaim(CLAIM, { gone: true });
    expect(said(now)).toBeNull();
    expect(isGone(get(claimMarks).value, CLAIM)).toBe(true);
    const again = { ...CLAIM, claimed_at: '2026-12-21T08:00:00Z' };
    expect(said(now, again)).toBe('about 17 January: 26 days left');
    markClaim(CLAIM, { gone: undefined });
    expect(said(now)).toBe('14 January: 23 days left');
  });

  it('keeps each member’s apart, and shows nobody’s once signed out', () => {
    markClaim(CLAIM, { gone: true });
    signedIn('two');
    expect(get(claimMarks).value).toEqual({});
    signedIn(null);
    expect(get(claimMarks).value).toEqual({});
    signedIn('one');
    expect(isGone(get(claimMarks).value, CLAIM)).toBe(true);
  });

  it('puts the one that runs out first in front', () => {
    const later = {
      ...CLAIM,
      system_id64: '2',
      due_at: '2027-01-19T12:00:00Z',
    };
    expect(
      clocksOf([later, CLAIM], {}, on(2026, 12, 22)).map(
        ({ claim }) => claim.system_id64,
      ),
    ).toEqual(['10477373803', '2']);
  });
});
