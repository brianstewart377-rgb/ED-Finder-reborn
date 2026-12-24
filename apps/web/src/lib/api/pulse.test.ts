// A page that is left open: the site says what has changed, and that alone is
// asked again. The site, the clock and the tab are stood in for.
import { QueryClient, QueryObserver } from '@tanstack/svelte-query';
import { cleanup, render } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import BeatTestHost from './BeatTestHost.svelte';
import { fakeChanges } from './fake-changes';
import {
  begin,
  forget,
  heard,
  KINDS,
  sureOf,
  whenChanged,
  type Goes,
} from './pulse';
import { noticeTheWindow, whileOpen } from './while-open';

vi.mock('$lib/api/client', () => ({ getChanges: vi.fn() }));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: writable({}) };
});

const MINUTE = 60_000;
const BEAT = 15_000;
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const beats = vi.mocked(api.getChanges);
const tell = fakeChanges.tell;
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms);

let client: QueryClient;
let stops: (() => void)[] = [];
/** A question of an open page, with what it goes with. */
function open(
  goes: Goes,
  answers: () => Promise<unknown> = async () => 'the answer',
  key = JSON.stringify(goes),
) {
  const asked = vi.fn(answers);
  const observer = new QueryObserver(client, {
    queryKey: [key],
    queryFn: asked,
    ...whileOpen(goes),
    retry: false,
  });
  const stop = observer.subscribe(() => {});
  stops.push(stop);
  return Object.assign(asked, { stop, key: [key] });
}
const signIn = (account: string) =>
  session.set({
    loading: false,
    authenticated: true,
    user: { account_id: account, commander_name: null, is_owner: false },
  });
const tabIs = (now: DocumentVisibilityState) => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(now);
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
};
const refusal = (status: number) => new ApiError(status, 'no', {});

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date('2026-12-24T20:00:00Z') });
  beats.mockReset().mockImplementation(fakeChanges.answer);
  // The page is loaded: the sign-in says where the counters stand.
  fakeChanges.begin('one');
  signIn('one');
  client = new QueryClient();
  client.mount();
  noticeTheWindow();
  render(BeatTestHost, { client });
  await later(0);
});
afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  cleanup();
  client.clear();
  client.unmount();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('something has changed', () => {
  it('is asked again within a beat, and nothing else is', async () => {
    const [haul, carriers] = [open({ haul: 0 }), open({ carriers: 0 })];
    await later(5 * MINUTE);
    expect([haul, carriers].map(({ mock }) => mock.calls.length)).toEqual([
      1, 1,
    ]);
    // Several batches within a second.
    for (let batch = 0; batch < 5; batch += 1) tell('haul', 'place');
    await later(BEAT);
    expect(haul).toHaveBeenCalledTimes(2);
    expect(carriers).toHaveBeenCalledTimes(1);
    await later(5 * MINUTE);
    expect(haul).toHaveBeenCalledTimes(2);
  });

  it('asks one that is much to read no oftener than it says, and what was sold sooner', async () => {
    const aboard = open({ sold: 60, flown: 600 });
    await later(0);
    // A flight: scans come all the time.
    for (let at = 0; at < 3_600; at += 15) {
      tell('flown');
      await later(BEAT);
    }
    expect(aboard.mock.calls.length).toBeGreaterThan(5);
    expect(aboard.mock.calls.length).toBeLessThanOrEqual(7);
    aboard.mockClear();
    await later(2 * MINUTE);
    tell('sold');
    await later(BEAT);
    expect(aboard).toHaveBeenCalledTimes(1);
    // Everything is sold in several goes: the last of them is not lost.
    tell('sold');
    await later(BEAT);
    tell('sold');
    await later(BEAT);
    expect(aboard).toHaveBeenCalledTimes(1);
    await later(MINUTE);
    expect(aboard).toHaveBeenCalledTimes(2);
  });

  it('goes along with who is playing, which is a text and no counter', async () => {
    const where = open({ place: 0, playing: 0 });
    await later(MINUTE);
    beats.mockImplementation(async () => ({
      ...(await fakeChanges.answer()),
      playing: 'F1@1',
    }));
    await later(BEAT);
    expect(where).toHaveBeenCalledTimes(2);
    await later(MINUTE);
    expect(where).toHaveBeenCalledTimes(2);
    // That one has stopped: nothing was sent, and only time has passed.
    beats.mockImplementation(fakeChanges.answer);
    await later(BEAT);
    expect(where).toHaveBeenCalledTimes(3);
  });

  it('takes the least that the parts of a page say of the same question', async () => {
    const seldom = open({ haul: 600 }, undefined, 'the sites');
    const often = open({ haul: 0 }, undefined, 'the sites');
    await later(0);
    expect(seldom.mock.calls.length + often.mock.calls.length).toBe(1);
    tell('haul');
    await later(BEAT);
    expect(seldom.mock.calls.length + often.mock.calls.length).toBe(2);
  });

  it('marks what no open part has, and it is asked as soon as one has', async () => {
    const before = open({ notes: 0 }, undefined, 'notes');
    await later(MINUTE);
    before.stop();
    const again = open({ notes: 0 }, undefined, 'notes');
    await later(0);
    expect(again).not.toHaveBeenCalled();
    again.stop();
    tell('notes');
    await later(BEAT);
    const then = open({ notes: 0 }, undefined, 'notes');
    await later(0);
    expect(then).toHaveBeenCalledTimes(1);
  });

  it('does not ask while an answer is on its way, but once it is there: that one may have missed it', async () => {
    let answer: (said: string) => void = () => {};
    const slow = open(
      { haul: 0 },
      () => new Promise<string>((done) => (answer = done)),
    );
    await later(BEAT);
    for (let at = 0; at < 4; at += 1) {
      tell('haul');
      await later(BEAT);
    }
    expect(slow).toHaveBeenCalledTimes(1);
    answer('from before');
    await later(BEAT);
    expect(slow).toHaveBeenCalledTimes(2);
    answer('and after');
    await later(MINUTE);
    expect(slow).toHaveBeenCalledTimes(2);
  });

  it('asks once more after a minute what was not answered, though nothing more changes', async () => {
    const away = open({ haul: 0 });
    await later(0);
    away.mockRejectedValueOnce(refusal(503));
    tell('haul');
    await later(BEAT);
    expect(away).toHaveBeenCalledTimes(2);
    await later(30_000);
    expect(away).toHaveBeenCalledTimes(2);
    await later(45_000);
    expect(away).toHaveBeenCalledTimes(3);
    // What is not there is not asked for again.
    away.mockRejectedValue(refusal(404));
    tell('haul');
    await later(BEAT);
    await later(5 * MINUTE);
    expect(away).toHaveBeenCalledTimes(4);
  });
});

describe('what a page asks by its own hand', () => {
  it('goes by the same rule, waits while it may not, and stops when it is told to', async () => {
    const ask = vi.fn((): unknown => undefined);
    const stop = whenChanged({ plans: 0 }, ask);
    tell('haul');
    await later(MINUTE);
    expect(ask).not.toHaveBeenCalled();
    // Somebody is typing.
    ask.mockReturnValueOnce(false);
    tell('plans');
    await later(BEAT);
    expect(ask).toHaveBeenCalledTimes(1);
    await later(MINUTE + BEAT);
    expect(ask).toHaveBeenCalledTimes(2);
    await later(5 * MINUTE);
    expect(ask).toHaveBeenCalledTimes(2);
    ask.mockRejectedValueOnce(new Error('away'));
    tell('plans');
    await later(BEAT);
    await later(MINUTE + BEAT);
    expect(ask).toHaveBeenCalledTimes(4);
    stop();
    tell('plans');
    await later(60 * MINUTE);
    expect(ask).toHaveBeenCalledTimes(4);
  });
});

describe('the tab', () => {
  it('asks nothing for the hour it is hidden, and on coming back only what has changed', async () => {
    const [haul, marks] = [open({ haul: 0 }), open({ marks: 0 })];
    await later(MINUTE);
    beats.mockClear();
    tabIs('hidden');
    tell('haul');
    await later(5 * MINUTE);
    expect(beats).not.toHaveBeenCalled();
    expect(haul).toHaveBeenCalledTimes(1);
    tabIs('visible');
    window.dispatchEvent(new Event('focus'));
    await later(100);
    expect(beats.mock.calls.length).toBeLessThanOrEqual(2);
    expect(haul).toHaveBeenCalledTimes(2);
    expect(marks).toHaveBeenCalledTimes(1);
    // After hours all of it is old, and each is asked once.
    tabIs('hidden');
    await later(120 * MINUTE);
    tell('haul');
    tabIs('visible');
    await later(100);
    expect(haul).toHaveBeenCalledTimes(3);
    expect(marks).toHaveBeenCalledTimes(2);
  });

  it('asks all the same when the member comes back and the site cannot say what has changed', async () => {
    const haul = open({ haul: 0 });
    await later(0);
    tabIs('hidden');
    await later(60 * MINUTE);
    beats.mockRejectedValue(refusal(503));
    tabIs('visible');
    await later(100);
    expect(haul).toHaveBeenCalledTimes(2);
  });

  it('asks every quarter of an hour for what the site cannot tell', async () => {
    const factions = open({});
    await later(60 * MINUTE);
    expect(factions).toHaveBeenCalledTimes(5);
  });
});

describe('the site', () => {
  it('is started anew: everything is asked once, and not in a loop', async () => {
    const [haul, aboard] = [open({ haul: 0 }), open({ sold: 60, flown: 600 })];
    await later(5 * MINUTE);
    beats.mockRejectedValue(refusal(502));
    await later(MINUTE);
    fakeChanges.startAnew('the second start');
    beats.mockImplementation(fakeChanges.answer);
    await later(5 * MINUTE);
    expect(haul).toHaveBeenCalledTimes(2);
    expect(aboard).toHaveBeenCalledTimes(2);
    // Should it go on starting, it is a question a minute at most.
    haul.mockClear();
    for (let start = 0; start < 40; start += 1) {
      fakeChanges.startAnew(`start ${start}`);
      await later(BEAT);
    }
    expect(haul.mock.calls.length).toBeLessThanOrEqual(10);
  });

  it('is an older one without the counters: the page asks as often as it used to', async () => {
    beats.mockRejectedValue(refusal(404));
    const [haul, aboard] = [open({ haul: 0 }), open({ sold: 60, flown: 600 })];
    await later(60 * MINUTE);
    expect(haul.mock.calls.length).toBeGreaterThan(20);
    expect(haul.mock.calls.length).toBeLessThanOrEqual(31);
    expect(aboard.mock.calls.length).toBeLessThanOrEqual(7);
    // It is there, and does answer: nothing is said of it.
    expect(get(heard)).toEqual({ trouble: null, at: 0, since: 0 });
    // It is brought up to date: what changed before that is not lost.
    beats.mockImplementation(fakeChanges.answer);
    await later(2 * MINUTE);
    haul.mockClear();
    await later(5 * MINUTE);
    expect(haul).not.toHaveBeenCalled();
  });

  it('says that the sign-in has ended: each part is told once, and all is there again after the next', async () => {
    const parts = KINDS.map((kind) => open({ [kind]: 0 }));
    await later(0);
    beats.mockRejectedValue(refusal(401));
    for (const part of parts) part.mockRejectedValue(refusal(401));
    await later(50 * MINUTE);
    expect(get(heard).trouble).toMatchObject({ status: 401 });
    // Once for it, and then only as seldom as what nobody can tell.
    for (const part of parts)
      expect(part.mock.calls.length).toBeLessThanOrEqual(6);
    beats.mockClear();
    await later(50 * MINUTE);
    expect(beats.mock.calls.length).toBeLessThanOrEqual(51);
    beats.mockImplementation(fakeChanges.answer);
    for (const part of parts) part.mockReset().mockResolvedValue('there');
    await later(MINUTE);
    for (const part of parts) expect(part).toHaveBeenCalledTimes(1);
    expect(get(heard).trouble).toBeNull();
  });

  it('does not answer: what the pages have stays, and when it was heard last is known', async () => {
    const haul = open({ haul: 0 });
    await later(MINUTE);
    const { since } = get(heard);
    expect(since).toBe(Date.now());
    beats.mockRejectedValue(new TypeError('Failed to fetch'));
    tell('haul');
    await later(10 * MINUTE);
    expect(get(heard)).toMatchObject({ since, at: Date.now() });
    expect(haul).toHaveBeenCalledTimes(1);
    beats.mockImplementation(fakeChanges.answer);
    await later(BEAT);
    expect(haul).toHaveBeenCalledTimes(2);
  });
});

describe('two members in one browser', () => {
  it('never takes the counters of one for changes of the other', async () => {
    tell('haul', 'marks');
    await later(BEAT);
    const theirs = open({ haul: 0, marks: 0, place: 0 });
    // The other one has other counters. The sign-in says so first.
    forget();
    begin('two', { start: 'the first start', counts: { haul: 40, place: 7 } });
    beats.mockResolvedValue({
      start: 'the first start',
      counts: { haul: 40, place: 7 },
    });
    signIn('two');
    await later(5 * MINUTE);
    expect(theirs).toHaveBeenCalledTimes(1);
    session.set({ loading: false, authenticated: false, user: null });
    beats.mockClear();
    await later(5 * MINUTE);
    expect(beats).not.toHaveBeenCalled();
  });
});

it('knows up to when an answer holds that was not asked again', async () => {
  const where = open({ place: 0 });
  await later(0);
  const answered = Date.now();
  await later(5 * MINUTE);
  expect(sureOf(client, where.key)).toBeGreaterThan(
    answered + 5 * MINUTE - 2 * BEAT,
  );
  // Not by a beat that says that there is something newer, nor while hidden.
  where.mockReturnValue(new Promise(() => {}));
  const before = sureOf(client, where.key);
  tell('place');
  await later(MINUTE);
  expect(sureOf(client, where.key)).toBeLessThanOrEqual(before + BEAT);
  expect(sureOf(client, ['nobody asks this'])).toBe(0);
});
