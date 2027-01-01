// "Not reported". The answer is the one the site's own code gives for the real
// systems near a place far out (tests/test_unreported.py holds the file to the
// code).
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import type {
  ExobiologyLastSeen,
  ExobiologyTargets,
  ExobiologyUnreported,
  MarkChange,
  Marks,
  MyRoute,
} from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import { marksBookCodec } from '$lib/persistence/storage';
import { exobiology } from '$lib/persistence/stores';
import { figure } from '$lib/words/figures';
import targets from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-unreported.json';
import ExobiologyViews from './ExobiologyViewsTestHost.svelte';
import { forgetSearch, rememberSearch } from './last-search';
import { aboutHowFar, howMany, peopleLive, stillToDo } from './unreported';

vi.mock('$lib/api/client', () => ({
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getExobiologyWhereToSell: vi.fn(),
  getExobiologyUnreported: vi.fn(),
  getMyRoute: vi.fn(),
  sendMyRoute: vi.fn(),
  getMemberMarks: vi.fn(),
  sendMemberMarks: vi.fn(),
  MARK_CHANGES_MAX: 1000,
  autocompleteSystems: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const real = recorded as ExobiologyUnreported;
const [FIRST, SECOND] = real.boxes;
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const asked = vi.mocked(api.getExobiologyUnreported);
const seenIn = (system: ExobiologyLastSeen['system']): ExobiologyLastSeen => ({
  system,
  seen_at: new Date().toISOString(),
  source: 'plugin',
});
const ELSEWHERE = { id64: '10477373803', name: 'Sol' };

let kept: Record<string, 'done' | 'skip'>;
let member = 0;
beforeEach(() => {
  localStorage.clear();
  exobiology.hydrate();
  forgetSearch();
  kept = {};
  // Another member each time: the marks' store is the page's own.
  session.set({
    loading: false,
    authenticated: true,
    user: { account_id: `member ${(member += 1)}` } as AuthState['user'],
  });
  asked.mockReset().mockResolvedValue(real);
  vi.mocked(api.getExobiologyLastSeen)
    .mockReset()
    .mockResolvedValue(seenIn(real.start));
  vi.mocked(api.getExobiologyTargets)
    .mockReset()
    .mockRejectedValue(new Error('nothing'));
  vi.mocked(api.getExobiologyMySamples)
    .mockReset()
    .mockResolvedValue({ holdings: [] });
  // The account: of the kinds a page asks for, and of no others.
  const said = (kinds: readonly string[]) =>
    Object.fromEntries(
      kinds.map((kind) => [kind, kind === 'system' ? { ...kept } : {}]),
    ) as Marks;
  vi.mocked(api.getMemberMarks)
    .mockReset()
    .mockImplementation(async (_, kinds) => said(kinds));
  vi.mocked(api.sendMemberMarks)
    .mockReset()
    .mockImplementation(async (_, kinds, changes) => {
      for (const { kind, thing, mark } of changes as MarkChange[]) {
        expect(kind).toBe('system');
        if (mark) kept[thing] = mark as 'done' | 'skip';
        else delete kept[thing];
      }
      return said(kinds);
    });
});
afterEach(cleanup);

async function open(): Promise<HTMLElement[]> {
  render(ExobiologyViews);
  await fireEvent.click(screen.getByRole('tab', { name: 'Not reported' }));
  await screen.findByTestId('exo-unreported');
  return boxes();
}
const boxes = () => screen.getAllByTestId('exo-unreported-box');
const names = (box: HTMLElement) =>
  within(box)
    .getAllByRole('button', { name: /^Copy /u })
    .map((key) => key.getAttribute('aria-label')!.slice(5));
const text = (testId: string) =>
  screen.getByTestId(testId).textContent!.replace(/\s+/gu, ' ').trim();

describe('to EDMC', () => {
  const ONE = { journal_fid: 'F1000001', commander_name: 'Test Commander One' };
  const routes = (...lists: MyRoute[]) => ({
    routes: lists,
    soldOut: [],
    commanders: [ONE],
    waiting: [],
    canWait: [],
  });
  const send = (box: HTMLElement) =>
    within(box).queryByRole('button', {
      name: /^Send (these \d+|it) to EDMC/u,
    });
  const stopsOf = (box: typeof FIRST) =>
    box.systems.map(({ id64, name }) => ({
      system_id64: id64,
      system: name,
      words: 'Nobody has reported it',
    }));

  it('sends the names of one part of space in one press, less those that are marked', async () => {
    vi.mocked(api.getMyRoute).mockReset().mockResolvedValue(routes());
    vi.mocked(api.sendMyRoute)
      .mockReset()
      .mockImplementation(async (_, { stops, done = 0 }) =>
        routes({
          route_id: '1',
          kind: 'trip',
          commander: ONE.journal_fid,
          stops,
          done,
          sent_at: new Date().toISOString(),
        }),
      );
    const [first, second] = await open();
    // With the first, and with one whose names they look at.
    await waitFor(() => expect(send(first)).not.toBeNull());
    expect(send(second)).toBeNull();
    await fireEvent.click(
      within(second).getByRole('button', { name: /^Show \d+ names/u }),
    );
    expect(send(second)).toHaveTextContent(
      `Send these ${SECOND.systems.length} to EDMC`,
    );
    await fireEvent.click(
      within(first).getAllByRole('button', { name: /^Skip /u })[0],
    );
    await waitFor(() =>
      expect(send(first)).toHaveTextContent(
        `Send these ${FIRST.systems.length - 1} to EDMC`,
      ),
    );
    expect((await axe.run(document.body)).violations).toEqual([]);
    await fireEvent.click(send(first)!);
    expect(vi.mocked(api.sendMyRoute).mock.lastCall![1]).toMatchObject({
      kind: 'trip',
      done: 0,
      commander: ONE.journal_fid,
      stops: stopsOf(FIRST).slice(1),
    });
    await waitFor(() => expect(first).toHaveTextContent('Next in EDMC'));
    expect(send(first)).toBeNull();
  });

  it('puts them before what is left of a trip', async () => {
    const trip: MyRoute = {
      route_id: '1',
      kind: 'trip',
      commander: ONE.journal_fid,
      stops: [{ system_id64: '10477373803', system: 'Sol' }],
      done: 0,
      sent_at: new Date().toISOString(),
    };
    vi.mocked(api.getMyRoute).mockReset().mockResolvedValue(routes(trip));
    vi.mocked(api.sendMyRoute).mockReset().mockResolvedValue(routes(trip));
    const [first] = await open();
    await waitFor(() =>
      expect(first).toHaveTextContent('Your trip goes on after them.'),
    );
    await fireEvent.click(send(first)!);
    const { stops } = vi.mocked(api.sendMyRoute).mock.lastCall![1];
    expect(stops.map(({ system }) => system)).toEqual([
      ...FIRST.systems.map(({ name }) => name),
      'Sol',
    ]);
  });
});

it('lists them from where they are, a part of space at a time, when it is opened', async () => {
  render(ExobiologyViews);
  await screen.findByLabelText('Where you are');
  expect(asked).not.toHaveBeenCalled();
  await fireEvent.click(screen.getByRole('tab', { name: 'Not reported' }));
  await screen.findByTestId('exo-unreported');
  expect(asked).toHaveBeenCalledOnce();
  expect(asked.mock.calls[0].slice(0, 2)).toEqual([real.start.id64, 50]);
  expect(text('exo-unreported-total')).toContain(
    `Not even known by name, near ${real.start.name}`,
  );
  expect(real.boxes.length).toBeGreaterThan(6);
  expect(boxes()).toHaveLength(6);
  const [first, second] = boxes();
  expect(first).toHaveTextContent(FIRST.name);
  // The one they are in, and one farther out: never as if it were exact.
  expect(first).toHaveTextContent(
    `Within 34 ly or so. 14 of its first 15 are not reported. The nearest people live about ${figure(FIRST.people_ly!)} ly away.`,
  );
  expect(peopleLive({ ...FIRST, people_ly: null })).toBe('');
  expect(second).toHaveTextContent(
    `About ${Math.round(SECOND.distance_ly)} ly away, give or take 25.`,
  );
  expect(names(first)).toEqual(
    FIRST.systems.slice(0, 3).map(({ name }) => name),
  );
  await fireEvent.click(
    within(first).getByRole('button', {
      name: `Show 14 names in ${FIRST.name}`,
    }),
  );
  expect(names(first)).toEqual(FIRST.systems.map(({ name }) => name));
  await fireEvent.click(
    screen.getByRole('button', {
      name: `Show all ${real.boxes.length} parts of space`,
    }),
  );
  expect(boxes()).toHaveLength(real.boxes.length);
  // What it is for, and what it is not.
  expect(text('exo-unreported-for')).toBe(
    'You may be the first in one of them. Go there for that, or when one lies on your way. The list on Targets earns more.',
  );
  expect(text('exo-unreported-total')).toContain(
    'About 1 in 12 like them has a planet where Stratum can grow. After the honk, those with a K star are worth the full scan.',
  );
  // Nobody can know that nobody was there.
  expect(document.body.textContent).not.toMatch(/nobody has been/iu);
  const found = await axe.run(document.body, {
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(found.violations.map((one) => one.id)).toEqual([]);
});

it('takes one off the list that is done or skipped, on the account, and puts it back', async () => {
  const [first] = await open();
  const [one, two, three, four] = FIRST.systems;
  await fireEvent.click(
    within(first).getByRole('button', { name: `Done with ${one.name}` }),
  );
  await fireEvent.click(
    within(first).getByRole('button', { name: `Skip ${two.name}` }),
  );
  await waitFor(() =>
    expect(kept).toEqual({ [one.id64]: 'done', [two.id64]: 'skip' }),
  );
  expect(names(first).slice(0, 2)).toEqual([three.name, four.name]);
  await fireEvent.click(screen.getByLabelText('Show the 2 you marked'));
  await fireEvent.click(
    within(boxes()[0]).getByRole('button', { name: `Put back ${two.name}` }),
  );
  await waitFor(() => expect(kept).toEqual({ [one.id64]: 'done' }));
  await fireEvent.click(screen.getByLabelText('Show the 1 you marked'));
  expect(names(boxes()[0])[0]).toBe(two.name);
});

it('knows what was marked on another device', async () => {
  kept = Object.fromEntries(FIRST.systems.map(({ id64 }) => [id64, 'done']));
  render(ExobiologyViews);
  await fireEvent.click(screen.getByRole('tab', { name: 'Not reported' }));
  await waitFor(() => expect(boxes()[0]).toHaveTextContent(SECOND.name));
  expect(screen.queryByText(FIRST.name)).toBeNull();
});

it('stays while they fly along it, and looks from there when asked', async () => {
  fakeChanges.begin(`member ${member}`);
  await open();
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(seenIn(ELSEWHERE));
  fakeChanges.say('place');
  await waitFor(() =>
    expect(text('exo-unreported-moved')).toContain('You are in Sol now.'),
  );
  expect(asked).toHaveBeenCalledOnce();
  asked.mockResolvedValue({ ...real, start: ELSEWHERE });
  await fireEvent.click(
    screen.getByRole('button', { name: 'Look from there' }),
  );
  await waitFor(() =>
    expect(screen.queryByTestId('exo-unreported-moved')).toBeNull(),
  );
  expect(asked.mock.lastCall!.slice(0, 2)).toEqual(['10477373803', 50]);
});

it('goes by the start and the distance of the search on Targets', async () => {
  exobiology.set({ ...exobiology.latest(), distance: 100 });
  rememberSearch({
    account: `member ${member}`,
    answer: { ...(targets as unknown as ExobiologyTargets), start: ELSEWHERE },
    now: new Date(),
    start: null,
    filled: null,
    follows: false,
    begun: { fid: null, during: '', pressed: false },
    species: 'stratum-tectonicas',
    order: null,
    aside: null,
  });
  asked.mockResolvedValue({ ...real, start: ELSEWHERE, radius_ly: 100 });
  await open();
  expect(asked.mock.calls[0].slice(0, 2)).toEqual(['10477373803', 100]);
  // A start they typed: where they are has nothing to do with it.
  expect(screen.queryByTestId('exo-unreported-moved')).toBeNull();
  // Nothing is asked again while the search is the same.
  await fireEvent.click(screen.getByRole('tab', { name: 'My samples' }));
  await fireEvent.click(screen.getByRole('tab', { name: 'Not reported' }));
  expect(asked).toHaveBeenCalledOnce();
  await fireEvent.click(screen.getByRole('tab', { name: 'My samples' }));
  exobiology.set({ ...exobiology.latest(), distance: 25 });
  await fireEvent.click(screen.getByRole('tab', { name: 'Not reported' }));
  await waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
  expect(asked.mock.lastCall!.slice(0, 2)).toEqual(['10477373803', 25]);
});

it('says so where there are none, where nobody was seen, and when it fails', async () => {
  asked.mockResolvedValue({ ...real, start: ELSEWHERE, boxes: [] });
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue(seenIn(ELSEWHERE));
  render(ExobiologyViews, { first: 'unreported' });
  await waitFor(() =>
    expect(text('exo-unreported-none')).toContain(
      'None is known within 50 ly of Sol.',
    ),
  );
  cleanup();
  asked.mockRejectedValueOnce(new Error('away'));
  render(ExobiologyViews, { first: 'unreported' });
  await screen.findByTestId('exo-unreported-problem');
  await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByTestId('exo-unreported-none');
  cleanup();
  vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({});
  render(ExobiologyViews, { first: 'unreported' });
  expect(await screen.findByTestId('exo-unreported-nowhere')).toHaveTextContent(
    'ED-Finder does not know where you are. It comes from EDMC after each jump',
  );
});

it('words what is known, and no more', () => {
  expect(aboutHowFar({ ...FIRST, distance_ly: 44.6 }, 25)).toBe(
    'About 45 ly away, give or take 25',
  );
  expect(aboutHowFar({ ...FIRST, distance_ly: 25.4 }, 25)).toBe(
    'Within 50 ly or so',
  );
  expect(howMany({ ...FIRST, missing: 1, highest: 4 })).toBe(
    '1 of its first 4 is not reported',
  );
  const [one] = FIRST.systems;
  const left = stillToDo(
    { ...real, boxes: [{ ...FIRST, systems: [one] }] },
    {
      [one.id64]: 'done',
    },
  );
  expect(left).toEqual([]);
});

it('is no trouble to a page that knows other kinds of marks only', () => {
  // What such a page does with a kind it has not heard of: it leaves every
  // mark of it out.
  const book = marksBookCodec.decode(
    JSON.stringify({
      kept: { planet: { 1: 'done' }, comet: { 1: 'done' } },
      waiting: [{ kind: 'comet', thing: '1', mark: 'skip', at: 1 }],
    }),
  );
  expect(book).toEqual({
    ok: true,
    value: { kept: { planet: { 1: 'done' }, comet: {} }, waiting: [] },
  });
});
