// The line on a system's Overview that says how many people live there, and how
// that has changed. The answer is 32 Lyncis's, from December 2026; the other
// numbers are only to look at the words.
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import lyncis from '../../../../cypress/fixtures/journeys/factions/32-lyncis-population.json';
import Host from './FactionsTestHost.svelte';
import { peopleOnCard, peopleSince } from './people';

vi.mock('$lib/api/client', async () => ({
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  getPopulationSince: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const now = new Date('2027-01-20T09:00:00Z');
const asked = vi.mocked(api.getPopulationSince);
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const signedIn = (authenticated: boolean) =>
  session.set({
    loading: false,
    authenticated,
    user: authenticated ? { account_id: 'one' } : null,
  } as unknown as Partial<AuthState>);
const line = () =>
  document
    .querySelector('[data-population-since] dd')
    ?.textContent?.replace(/\s+/gu, ' ')
    .trim();

describe('in words', () => {
  const told = {
    ready: true,
    mine: true,
    population: 12_400,
    read_at: '2027-01-19T18:00:00Z',
    since: '2027-01-03T18:00:00Z',
    population_then: 9_300,
  };
  const words = (change: Partial<typeof told> | Record<string, unknown>) => {
    const said = peopleSince({ ...told, ...change }, now);
    return said && `${said.people}, ${said.since}`;
  };

  it('says how many there are and how many more or fewer than at first', () => {
    expect(words({})).toBe('12,400 people, up 3,100 since 3 January');
    expect(words({ population_then: 13_000 })).toBe(
      '12,400 people, down 600 since 3 January',
    );
    // Last year's day has its year.
    expect(words({ since: '2026-12-25T18:00:00Z' })).toBe(
      '12,400 people, up 3,100 since 25 December 2026',
    );
  });

  it('says honestly when there is nothing to compare yet', () => {
    expect(words({ since: null, population_then: null })).toBe(
      '12,400 people, counted from tonight on',
    );
    const same = { population_then: 12_400 };
    expect(words({ ...same, since: told.read_at })).toBe(
      '12,400 people, counted since 19 January',
    );
    expect(words(same)).toBe('12,400 people, the same since 3 January');
  });

  it('has the people alone on a card while there is nothing to compare', () => {
    expect(peopleOnCard(told, now)).toBe(
      '12,400 people, up 3,100 since 3 January',
    );
    for (const change of [
      { since: null, population_then: null },
      { population_then: 12_400 },
    ])
      expect(peopleOnCard({ ...told, ...change }, now)).toBe('12,400 people');
    expect(peopleOnCard({ ...told, population: 0 }, now)).toBeNull();
  });

  it('says nothing where there is nothing to say', () => {
    for (const change of [
      { mine: false },
      { ready: false },
      { population: null },
      { population: 0 },
    ])
      expect(words(change)).toBeNull();
    expect(peopleSince(undefined, now)).toBeNull();
  });
});

describe('on the Overview', () => {
  const system = parseId64('182276082019');
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T09:00Z') });
    asked.mockReset().mockResolvedValue(lyncis);
    signedIn(true);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('is there for a member who has the system', async () => {
    render(Host, { system, now, part: 'population' });
    await waitFor(() =>
      expect(line()).toBe('65,975,162 people, counted since 21 December'),
    );
    expect(screen.getByRole('button', { name: 'Population' })).toBeVisible();
  });

  it('asks nothing for a visitor, and goes with the sign-in', async () => {
    signedIn(false);
    render(Host, { system, now, part: 'population' });
    await Promise.resolve();
    expect(asked).not.toHaveBeenCalled();
    signedIn(true);
    await waitFor(() => expect(line()).toBeTruthy());
    signedIn(false);
    await waitFor(() => expect(line()).toBeUndefined());
  });

  it('is not there when it could not be read', async () => {
    asked.mockReset().mockRejectedValue(new Error('offline'));
    render(Host, { system, now, part: 'population' });
    await waitFor(() => expect(asked).toHaveBeenCalled());
    expect(line()).toBeUndefined();
  });
});
