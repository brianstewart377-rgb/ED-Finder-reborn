// What a member marks, kept on their account. The account here is a stand-in
// that keeps marks as the site does (tests/test_member_marks.py holds the site
// to it): the last mark on a thing is right, and what a browser held before is
// only added.
import { cleanup, render } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type { MarkChange, Marks } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import {
  markedPlanets,
  markPlanets,
  planetMarks,
} from '$lib/features/exobiology/planet-marks';
import {
  buildChoices,
  buildMarks,
  buildsPutBack,
  countBuilds,
  countPlanned,
  plannedTicks,
  putBuildsBack,
  ticksInWords,
} from '$lib/features/haul/build-marks';
import { loadChoices, saveChoices } from '$lib/features/haul/haul';
import { loadTicks, saveTicks } from '$lib/features/haul/planned';
import { loadPutBack, savePutBack } from '$lib/features/haul/put-back';
import { exobiology } from '$lib/persistence/stores';
import { withMarks } from './account-marks';
import MarksTestHost from './MarksTestHost.svelte';

vi.mock('$lib/api/client', async () => ({
  getMemberMarks: vi.fn(),
  sendMemberMarks: vi.fn(),
  MARK_CHANGES_MAX: 1000,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({}) };
});

const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const signIn = (account: string | null) =>
  session.set({
    loading: false,
    authenticated: account !== null,
    user: account
      ? { account_id: account, commander_name: null, is_owner: false }
      : null,
  });
const read = vi.mocked(api.getMemberMarks);
const sent = vi.mocked(api.sendMemberMarks);
const away = new ApiError(503, 'Service Unavailable', { detail: 'away' });

/** What each account has. */
let accounts: Record<string, Marks> = {};
const had = (account: string) => accounts[account] ?? {};
function theSiteAnswers(): void {
  read.mockImplementation(async (account) => had(account));
  sent.mockImplementation(async (account, _kinds, changes, before = false) => {
    const fresh = before
      ? changes.filter(({ kind, thing }) => !had(account)[kind]?.[thing])
      : changes;
    return (accounts[account] = withMarks(had(account), fresh));
  });
}
/** Another device: the same account, and a browser that has nothing. */
function anotherDevice(account = 'me'): void {
  signIn(null);
  localStorage.clear();
  signIn(account);
}
const changesSent = (call: number): MarkChange[] => [
  ...sent.mock.calls[call][2],
];
const P = (body_id: string) => ({ body_id });
const planets = () => get(markedPlanets);
const settled = () => planetMarks.look();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-23T14:00:00Z'));
  accounts = {};
  signIn(null);
  localStorage.clear();
  exobiology.hydrate();
  read.mockReset();
  sent.mockReset();
  theSiteAnswers();
});
afterEach(() => vi.useRealTimers());

describe('what a member marks', () => {
  it('shows at once, and on their other device the next time it is looked at', async () => {
    signIn('me');
    markPlanets([P('1'), P('2')], 'done');
    expect(planets()).toEqual({ 1: 'done', 2: 'done' });
    markPlanets([P('2')], null);
    markPlanets([P('3')], 'skip');
    await settled();
    expect(accounts.me).toEqual({ planet: { 1: 'done', 3: 'skip' } });

    anotherDevice();
    expect(planets()).toEqual({});
    await planetMarks.look();
    expect(planets()).toEqual({ 1: 'done', 3: 'skip' });
    // Put back there, it is back here too.
    accounts.me = { planet: { 1: 'done' } };
    await planetMarks.look();
    expect(planets()).toEqual({ 1: 'done' });
  });

  it('is kept when the account cannot be reached, said so, and sent later', async () => {
    signIn('me');
    accounts.me = { planet: { 1: 'done', 2: 'skip' } };
    await planetMarks.look();
    read.mockRejectedValue(away);
    sent.mockRejectedValue(away);
    markPlanets([P('3')], 'done');
    markPlanets([P('1')], null);
    await planetMarks.look();
    expect(planets()).toEqual({ 2: 'skip', 3: 'done' });
    expect(get(planetMarks).unreachable).toBe(true);
    expect(planetMarks.waits()).toBe(true);

    // The page is closed and opened an hour and a half later.
    vi.setSystemTime(new Date('2026-12-23T15:30:40Z'));
    signIn(null);
    expect(planets()).toEqual({});
    signIn('me');
    expect(planets()).toEqual({ 2: 'skip', 3: 'done' });
    theSiteAnswers();
    sent.mockClear();
    await planetMarks.look();
    expect(changesSent(0)).toEqual([
      { kind: 'planet', thing: '3', mark: 'done', minutes_ago: 90 },
      { kind: 'planet', thing: '1', mark: null, minutes_ago: 90 },
    ]);
    expect(accounts.me).toEqual({ planet: { 2: 'skip', 3: 'done' } });
    expect(get(planetMarks).unreachable).toBe(false);
    expect(planetMarks.waits()).toBe(false);
  });

  it('is not lost when it is made while an earlier one is on its way', async () => {
    signIn('me');
    let arrive = () => {};
    sent.mockImplementationOnce(async (account, _kinds, changes) => {
      await new Promise<void>((done) => (arrive = done));
      return (accounts[account] = withMarks(had(account), changes));
    });
    markPlanets([P('1')], 'done');
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    // The same planet again, and another, before the first has got there.
    vi.setSystemTime(new Date('2026-12-23T14:00:01Z'));
    markPlanets([P('1')], 'skip');
    markPlanets([P('2')], 'done');
    arrive();
    await settled();
    expect(planets()).toEqual({ 1: 'skip', 2: 'done' });
    expect(accounts.me).toEqual({ planet: { 1: 'skip', 2: 'done' } });
  });

  it('is one member’s own in a browser that two use', async () => {
    signIn('me');
    markPlanets([P('1')], 'done');
    await settled();
    signIn('you');
    expect(planets()).toEqual({});
    await planetMarks.look();
    markPlanets([P('2')], 'skip');
    await settled();
    expect(accounts).toEqual({
      me: { planet: { 1: 'done' } },
      you: { planet: { 2: 'skip' } },
    });
    signIn('me');
    expect(planets()).toEqual({ 1: 'done' });
  });

  it('is not shown to the member who signs in while it is asked for', async () => {
    signIn('me');
    let arrive: (marks: Marks) => void = () => {};
    read.mockImplementationOnce(() => new Promise((done) => (arrive = done)));
    const asked = planetMarks.look();
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    accounts.you = { planet: { 5: 'skip' } };
    signIn('you');
    expect(planets()).toEqual({});
    arrive({ planet: { 1: 'done' } });
    await asked;
    // Their own instead, without being asked again.
    expect(planets()).toEqual({ 5: 'skip' });
    signIn('me');
    expect(planets()).toEqual({});
  });
});

describe('what a browser held before', () => {
  const held = {
    jumpRange: '40',
    distance: 50,
    marks: { 1: 'done', 2: 'skip' },
  };
  const hold = () => exobiology.set(structuredClone(held) as never);

  it('is taken over once, and writes over nothing', async () => {
    hold();
    accounts.me = { planet: { 2: 'done', 3: 'done' } };
    signIn('me');
    // It is there before the account has answered.
    expect(planets()).toEqual({ 1: 'done', 2: 'skip' });
    await planetMarks.look();
    expect(planets()).toEqual({ 1: 'done', 2: 'done', 3: 'done' });
    expect(accounts.me).toEqual({
      planet: { 1: 'done', 2: 'done', 3: 'done' },
    });
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0][3]).toBe(true);
    // The rest of what the page remembers stays.
    expect(exobiology.latest()).toEqual({ ...held, marks: {} });
    // Not for the next member in this browser, and not again.
    signIn('you');
    await planetMarks.look();
    signIn('me');
    await planetMarks.look();
    expect(planets()).toEqual({ 1: 'done', 2: 'done', 3: 'done' });
    expect(had('you')).toEqual({});
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('is not the next member’s, who signs in while it is taken over', async () => {
    hold();
    signIn('me');
    let arrive = () => {};
    sent.mockImplementationOnce(async (account, _kinds, changes) => {
      await new Promise<void>((done) => (arrive = done));
      return (accounts[account] = withMarks(had(account), changes));
    });
    const asked = planetMarks.look();
    await vi.waitFor(() => expect(sent).toHaveBeenCalled());
    signIn('you');
    arrive();
    await asked;
    expect(planets()).toEqual({});
    await planetMarks.look();
    expect(planets()).toEqual({});
    expect(had('you')).toEqual({});
    signIn('me');
    await planetMarks.look();
    expect(planets()).toEqual(held.marks);
  });

  it('stays until the account has it, and can be put back meanwhile', async () => {
    hold();
    sent.mockRejectedValue(away);
    signIn('me');
    markPlanets([P('1')], null);
    await settled();
    expect(planets()).toEqual({ 2: 'skip' });
    expect(exobiology.latest().marks).toEqual(held.marks);
    theSiteAnswers();
    await planetMarks.look();
    expect(planets()).toEqual({ 2: 'skip' });
    expect(accounts.me).toEqual({ planet: { 2: 'skip' } });
  });

  it('stays in the browser on a site with no place for marks yet, and nothing is said', async () => {
    hold();
    read.mockResolvedValue(null);
    sent.mockResolvedValue(null);
    signIn('me');
    markPlanets([P('3')], 'done');
    await settled();
    expect(planets()).toEqual({ 1: 'done', 2: 'skip', 3: 'done' });
    expect(get(planetMarks).unreachable).toBe(false);
    // Then the table is there.
    theSiteAnswers();
    await planetMarks.look();
    expect(accounts.me).toEqual({
      planet: { 1: 'done', 2: 'skip', 3: 'done' },
    });
  });

  it('is where marks are kept while it is not known whose they are', async () => {
    markPlanets([P('1')], 'done');
    await planetMarks.look();
    expect(planets()).toEqual({ 1: 'done' });
    expect(exobiology.latest().marks).toEqual({ 1: 'done' });
    expect(sent).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });
});

describe('Haul’s ticks', () => {
  it('are taken over, all three kinds, and are the same on both devices', async () => {
    saveChoices(localStorage, { 7: true, 9: false });
    saveTicks(localStorage, ['step-1']);
    savePutBack(localStorage, [5]);
    signIn('me');
    await buildMarks.look();
    expect(accounts.me).toEqual({
      build: { 7: 'on', 9: 'off' },
      planned: { 'step-1': 'on' },
      finished: { 5: 'put_back' },
    });
    expect([
      loadChoices(localStorage),
      loadTicks(localStorage),
      loadPutBack(localStorage),
    ]).toEqual([{}, [], []]);
    await countBuilds([9], true);
    await countPlanned(['step-1'], false);
    await putBuildsBack([5], false);

    anotherDevice();
    await buildMarks.look();
    expect(get(buildChoices)).toEqual({ 7: true, 9: true });
    expect(get(plannedTicks)).toEqual([]);
    expect(get(buildsPutBack)).toEqual([]);
  });

  it('on a step with an id the account cannot take stay here, and hold up nothing', async () => {
    saveTicks(localStorage, ['a step of my own', 'step-1']);
    signIn('me');
    await buildMarks.look();
    await countPlanned(['ein Schritt'], true);
    await countBuilds([7], true);
    expect(accounts.me).toEqual({
      build: { 7: 'on' },
      planned: { 'step-1': 'on' },
    });
    expect(get(plannedTicks).toSorted()).toEqual(
      ['a step of my own', 'ein Schritt', 'step-1'].toSorted(),
    );
    expect(buildMarks.waits()).toBe(false);
  });

  it('are the same whatever order they come in', () => {
    expect(ticksInWords({ 7: true, 9: false }, [2, 1])).toBe(
      ticksInWords({ 9: false, 7: true }, [1, 2]),
    );
    expect(ticksInWords({ 7: true }, [])).not.toBe(
      ticksInWords({ 7: false }, []),
    );
  });
});

it('sends no more at once than the site takes', async () => {
  const many = Object.fromEntries(
    Array.from({ length: 1500 }, (_, at) => [String(at + 1), 'done']),
  );
  exobiology.set({ jumpRange: '', distance: null, marks: many as never });
  signIn('me');
  await planetMarks.look();
  expect(sent.mock.calls.map((call) => call[2].length)).toEqual([1000, 500]);
  expect(Object.keys(accounts.me.planet ?? {})).toHaveLength(1500);
});

describe('a page that shows marks and is left open', () => {
  const MINUTE = 60_000;
  const tabIs = (visible: DocumentVisibilityState) => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(visible);
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  };
  beforeEach(() => {
    vi.useRealTimers();
    vi.useFakeTimers({
      now: new Date('2026-12-23T14:00:00Z'),
      toFake: ['Date', 'setInterval', 'clearInterval'],
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows what is skipped in EDMC, asks nothing while hidden, and at once when it is looked at again', async () => {
    signIn('me');
    render(MarksTestHost, { marks: planetMarks });
    await vi.advanceTimersByTimeAsync(0);
    expect(planets()).toEqual({});
    accounts.me = { planet: { 1: 'skip' } };
    await vi.advanceTimersByTimeAsync(4 * MINUTE);
    expect(planets()).toEqual({ 1: 'skip' });

    read.mockClear();
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(read.mock.calls.length).toBeGreaterThan(15);
    expect(read.mock.calls.length).toBeLessThanOrEqual(20);
    tabIs('hidden');
    read.mockClear();
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(read).not.toHaveBeenCalled();
    accounts.me = { planet: { 1: 'skip', 2: 'done' } };
    tabIs('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(planets()).toEqual({ 1: 'skip', 2: 'done' });
    // Back from the game, which had the keyboard: the page was in view.
    accounts.me = { planet: { 2: 'done' } };
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(0);
    expect(planets()).toEqual({ 2: 'done' });
  });
});
