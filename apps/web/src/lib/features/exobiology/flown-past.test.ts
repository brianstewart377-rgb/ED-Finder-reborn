// "Flown past". The answer is the one the site's own code gives for real
// planets and real journal lines moved to them (tests/test_flown_past.py holds
// the file to the code).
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
import type { ExobiologyFlownPast } from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import { whosePlace } from '$lib/features/last-seen/whose-place';
import { commanderShown, exobiology } from '$lib/persistence/stores';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-flown-past.json';
import ExobiologyViews from './ExobiologyViewsTestHost.svelte';
import {
  bySystem,
  inOrder,
  leftOut,
  nearLine,
  passedStop,
  totalPassed,
} from './flown-past';

vi.mock('$lib/api/client', () => ({
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getExobiologyMySamples: vi.fn(),
  getExobiologyWhereToSell: vi.fn(),
  getMyRoute: vi.fn(),
  sendMyRoute: vi.fn(),
  getExobiologyFlownPast: vi.fn(),
  autocompleteSystems: vi.fn(),
  saveTripAhead: vi.fn(),
  getTripsAhead: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const real = recorded as ExobiologyFlownPast;
const [FIRST] = real.planets;
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const asked = vi.mocked(api.getExobiologyFlownPast);

beforeEach(() => {
  localStorage.clear();
  exobiology.hydrate();
  session.set({ loading: false, authenticated: true });
  asked.mockReset().mockResolvedValue(real);
  vi.mocked(api.getExobiologyLastSeen).mockReset().mockResolvedValue({});
  vi.mocked(api.getExobiologyMySamples)
    .mockReset()
    .mockResolvedValue({ holdings: [] });
});
afterEach(cleanup);

async function open(): Promise<void> {
  render(ExobiologyViews);
  await fireEvent.click(screen.getByRole('tab', { name: 'Flown past' }));
}
const text = (testId: string) =>
  screen.getByTestId(testId).textContent!.replace(/\s+/gu, ' ').trim();

it('is a view of its own, read when it is opened, the nearest first', async () => {
  render(ExobiologyViews);
  await screen.findByLabelText('Where you are');
  expect(asked).not.toHaveBeenCalled();
  // To the last one, and one back.
  await fireEvent.keyDown(screen.getByRole('tab', { name: 'Targets' }), {
    key: 'End',
  });
  await fireEvent.keyDown(screen.getByRole('tab', { name: 'Not reported' }), {
    key: 'ArrowLeft',
  });
  const list = await screen.findByTestId('exo-flown');
  await waitFor(() =>
    expect(screen.getByRole('tab', { name: 'Flown past' })).toHaveFocus(),
  );
  expect(text('exo-flown-total')).toContain(
    '5 planets with life and no sample of yours, 4 where a high-value species may be',
  );
  expect(text('exo-flown-total')).toContain(
    'Not in the journals ED-Finder has',
  );
  const rows = screen.getAllByTestId('exo-flown-row');
  expect(rows).toHaveLength(4);
  const [near] = inOrder(real, 'near');
  expect(near).not.toBe(FIRST);
  expect(rows[0]).toHaveTextContent(near.system.name);
  expect(rows[0]).toHaveTextContent(/Passed on \d+ \w+ 2026/u);
  // How far it is, is the figure to go by.
  expect(within(rows[0]).getByText(`${near.distance_ly} ly`).tagName).toBe(
    'STRONG',
  );
  expect(rows[0]).toHaveTextContent('Stratum Tectonicas');
  expect(
    within(rows[0]).getByRole('link', {
      name: `Show on map: ${near.system.name}`,
    }),
  ).toHaveAttribute('href', `/map?system=${near.system.id64}`);
  expect(text('exo-flown-near')).toBe(
    '4 within 100 ly of Eta Carinae, where you were last seen.',
  );
  expect(list).toBeVisible();
  const found = await axe.run(document.body, {
    rules: { 'color-contrast': { enabled: false } },
  });
  expect(found.violations.map((one) => one.id)).toEqual([]);
});

it('puts the best paid first when that is chosen', async () => {
  await open();
  await screen.findByTestId('exo-flown');
  const names = () =>
    screen
      .getAllByTestId('exo-flown-row')
      .map((row) => within(row).getByRole('heading').textContent);
  const nearest = names();
  await fireEvent.click(screen.getByRole('button', { name: 'Best paid' }));
  expect(names()).toEqual(real.planets.map((one) => one.system.name));
  const [best] = screen.getAllByTestId('exo-flown-row');
  expect(within(best).getByText('88 M').tagName).toBe('STRONG');
  expect(best).toHaveTextContent(`${FIRST.distance_ly} ly away, passed on`);
  await fireEvent.click(screen.getByRole('button', { name: 'Nearest' }));
  expect(names()).toEqual(nearest);
});

it('is best paid first, with no choice, where nobody knows where they are', async () => {
  asked.mockResolvedValue({
    ...real,
    last_seen: {},
    within_100_ly: null,
    within_1000_ly: null,
    planets: real.planets.map((one) => ({ ...one, distance_ly: null })),
  });
  await open();
  const [first] = await screen.findAllByTestId('exo-flown-row');
  expect(first).toHaveTextContent(FIRST.system.name);
  expect(first).not.toHaveTextContent('ly away');
  expect(screen.queryByRole('button', { name: 'Nearest' })).toBeNull();
  expect(screen.queryByTestId('exo-flown-near')).toBeNull();
});

describe('a way back to one of them', () => {
  const ONE = { journal_fid: 'F1', commander_name: 'Test Commander One' };
  const routes = () =>
    ({ ready: true, routes: [], commanders: [ONE], soldOut: [] }) as never;
  beforeEach(() => {
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: '1' } as never,
    });
    vi.mocked(api.sendMyRoute).mockReset().mockResolvedValue(routes());
    vi.mocked(api.getMyRoute).mockReset().mockResolvedValue(routes());
  });

  it('is their next stop in EDMC, with what to land for', async () => {
    await open();
    const [near] = bySystem(inOrder(real, 'near'), {});
    const [row] = await screen.findAllByTestId('exo-flown-row');
    await fireEvent.click(
      await within(row).findByRole('button', {
        name: `Next stop in EDMC: ${near.name}`,
      }),
    );
    expect(vi.mocked(api.sendMyRoute).mock.lastCall?.[1]).toEqual({
      kind: 'trip',
      done: 0,
      commander: 'F1',
      stops: [{ ...passedStop(near), put_in: true }],
    });
    expect(
      within(row).getByRole('button', { name: `Add to trip: ${near.name}` }),
    ).toBeEnabled();
  });

  it('says so in sight when it could not be sent', async () => {
    vi.mocked(api.sendMyRoute).mockRejectedValue(new Error('offline'));
    await open();
    const [key] = await screen.findAllByRole('button', {
      name: /^Next stop in EDMC/u,
    });
    await fireEvent.click(key);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The site did not answer. Try again.',
    );
  });

  it('says the planets and their pay as the tile does, in one short line', () => {
    const all = bySystem(real.planets, {});
    expect(passedStop(all[0]).words).toBe(
      'Stratum Tectonicas on 1, 88 M on average',
    );
    for (const one of all)
      expect([...passedStop(one).words].length).toBeLessThanOrEqual(200);
    const unsure = { ...all[0], known: false };
    expect(passedStop(unsure).words).toMatch(
      /\d+ M with the bonus if all of it is there$/u,
    );
  });
});

it('says how many are near, and lists the first of them all by either order', () => {
  const near = (close: number, further: number) =>
    nearLine({ ...real, within_100_ly: close, within_1000_ly: further });
  expect(near(3, 1200)).toBe(
    '3 within 100 ly of Eta Carinae, where you were last seen, and 1,200 within 1,000 ly.',
  );
  expect(near(0, 7)).toBe(
    'None within 100 ly of Eta Carinae, where you were last seen, and 7 within 1,000 ly.',
  );
  expect(near(0, 0)).toBe(
    'None within 1,000 ly of Eta Carinae, where you were last seen.',
  );
  expect(nearLine(real, 'Test Commander One')).toBe(
    '4 within 100 ly of Eta Carinae, where Test Commander One was last seen.',
  );
  const two = { ...real, listed: 2 };
  expect(inOrder(two, 'best')).toEqual(real.planets.slice(0, 2));
  const ways = inOrder(two, 'near').map((one) => one.distance_ly);
  expect(ways).toEqual(
    real.planets
      .map((one) => one.distance_ly!)
      .toSorted((one, other) => one - other)
      .slice(0, 2),
  );
});

describe('with two commanders, on a page left open', () => {
  const MINUTE = 60_000;
  const NOW = Date.parse('2026-12-24T14:00:00Z');
  const ETA = { id64: '11304103', name: 'Eta Carinae' };
  const SOL = { id64: '10477373803', name: 'Sol' };
  /** One is out exploring, Two hauls and was seen last. */
  const seen = (one: typeof ETA, two: typeof ETA) =>
    vi.mocked(api.getExobiologyLastSeen).mockImplementation(async () => {
      const at = (minutes: number) =>
        new Date(Date.now() - minutes * MINUTE).toISOString();
      const [ONE, TWO] = [
        { system: one, seen_at: at(9), source: 'plugin' as const },
        { system: two, seen_at: at(1), source: 'plugin' as const },
      ];
      return {
        ...TWO,
        commanders: [
          { ...TWO, commander: 'Test Commander Two', journal_fid: 'F2' },
          { ...ONE, commander: 'Test Commander One', journal_fid: 'F1' },
        ],
      };
    });
  beforeEach(() => {
    vi.useFakeTimers({
      now: NOW,
      toFake: ['Date', 'setInterval', 'clearInterval'],
    });
    fakeChanges.begin();
    whosePlace.pick({ fid: 'F1', during: '' });
    seen(ETA, SOL);
  });
  afterEach(() => {
    cleanup();
    commanderShown.set('all');
    whosePlace.pick(null);
    vi.useRealTimers();
  });

  it('measures from the one who is picked, and says from where and whose place it is', async () => {
    await open();
    await screen.findByTestId('exo-flown');
    expect(asked).toHaveBeenCalledExactlyOnceWith('F1', expect.anything());
    expect(text('exo-flown-near')).toBe(
      '4 within 100 ly of Eta Carinae, where Test Commander One was last seen.',
    );
    expect(screen.queryByTestId('exo-flown-moved')).toBeNull();
  });

  it('sends a stop to the one the list was read for, not to whoever flew last', async () => {
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: '1' } as never,
    });
    const there = {
      ready: true,
      routes: [],
      commanders: [
        { journal_fid: 'F2', commander_name: 'Test Commander Two' },
        { journal_fid: 'F1', commander_name: 'Test Commander One' },
      ],
      soldOut: [],
    } as never;
    vi.mocked(api.getMyRoute).mockReset().mockResolvedValue(there);
    vi.mocked(api.sendMyRoute).mockReset().mockResolvedValue(there);
    await open();
    const [key] = await screen.findAllByRole('button', {
      name: /^Next stop in EDMC for Test Commander One: /u,
    });
    await fireEvent.click(key);
    expect(vi.mocked(api.sendMyRoute).mock.lastCall?.[1].commander).toBe('F1');
  });

  it('goes by whoever flew last until a name is pressed, whosever samples are looked at', async () => {
    whosePlace.pick(null);
    commanderShown.set('F1');
    await open();
    await screen.findByTestId('exo-flown');
    expect(asked).toHaveBeenCalledExactlyOnceWith('F2', expect.anything());
  });

  it('stays with the one it was read for while the other one flies too, and says so', async () => {
    whosePlace.pick(null);
    let twoLast = false;
    // One is seen last at first, and then Two each time.
    vi.mocked(api.getExobiologyLastSeen).mockImplementation(async () => {
      const at = (minutes: number) =>
        new Date(Date.now() - minutes * MINUTE).toISOString();
      const commanders = [
        {
          system: ETA,
          seen_at: at(twoLast ? 1 : 0),
          source: 'plugin' as const,
          commander: 'Test Commander One',
          journal_fid: 'F1',
        },
        {
          system: SOL,
          seen_at: at(twoLast ? 0 : 1),
          source: 'plugin' as const,
          commander: 'Test Commander Two',
          journal_fid: 'F2',
        },
      ];
      if (twoLast) commanders.reverse();
      return { ...commanders[0], commanders };
    });
    await open();
    await screen.findByTestId('exo-flown');
    expect(screen.queryByTestId('exo-flown-other')).toBeNull();
    twoLast = true;
    for (let minute = 0; minute < 30; minute += 1) {
      await vi.advanceTimersByTimeAsync(MINUTE);
      fakeChanges.say('place');
      await vi.advanceTimersByTimeAsync(0);
      expect(text('exo-flown-other')).toBe(
        'Test Commander Two is in Sol now. Look from there',
      );
      expect(screen.queryByTestId('exo-flown-moved')).toBeNull();
    }
    expect(asked).toHaveBeenCalledExactlyOnceWith('F1', expect.anything());
    expect((await axe.run(document.body)).violations).toEqual([]);
    asked.mockResolvedValueOnce({
      ...real,
      last_seen: { ...real.last_seen, system: SOL },
    });
    await fireEvent.click(
      screen.getByRole('button', {
        name: 'Look from there, for Test Commander Two',
      }),
    );
    await waitFor(() =>
      expect(text('exo-flown-near')).toContain(
        'of Sol, where Test Commander Two was last seen',
      ),
    );
    expect(asked).toHaveBeenLastCalledWith('F2', expect.anything());
    // Now it is One's place that is the other one.
    expect(screen.queryByTestId('exo-flown-moved')).toBeNull();
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    fakeChanges.say('place');
    await vi.advanceTimersByTimeAsync(0);
    expect(text('exo-flown-other')).toContain('Test Commander One is in');
  });

  it('says that they are elsewhere, keeps the list, and looks from there when asked to', async () => {
    await open();
    await screen.findByTestId('exo-flown');
    await fireEvent.click(screen.getByRole('button', { name: 'Best paid' }));
    const rows = () =>
      screen
        .getAllByTestId('exo-flown-row')
        .map((row) => within(row).getByRole('heading').textContent);
    const before = rows();
    seen(SOL, SOL);
    fakeChanges.say('place', 'flown', 'sold');
    await vi.advanceTimersByTimeAsync(0);
    expect(text('exo-flown-moved')).toBe(
      'Test Commander One is in Sol now. Look from there',
    );
    // Nothing is asked by itself: it is a long question.
    expect(asked).toHaveBeenCalledTimes(1);
    expect(rows()).toEqual(before);
    asked.mockRejectedValueOnce(new Error('away'));
    await fireEvent.click(
      screen.getByRole('button', { name: 'Look from there' }),
    );
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('could not be read'),
    );
    expect(rows()).toEqual(before);
    asked.mockResolvedValueOnce({
      ...real,
      last_seen: { ...real.last_seen, system: SOL },
      within_100_ly: 1,
    });
    await fireEvent.click(
      screen.getByRole('button', { name: 'Look from there' }),
    );
    await waitFor(() =>
      expect(text('exo-flown-near')).toBe(
        '1 within 100 ly of Sol, where Test Commander One was last seen, and 4 within 1,000 ly.',
      ),
    );
    expect(screen.queryByTestId('exo-flown-moved')).toBeNull();
    // The order they chose is still theirs.
    expect(rows()).toEqual(before);
  });

  it('says of whom it is not known what they sampled, and not only the newest line of all', async () => {
    const holding = (commander: string, journal_fid: string, read_to: string) =>
      ({
        commander,
        journal_fid,
        read_to,
        samples: [],
        samples_total: 1,
        samples_cr: 1,
        total_cr: 1,
        unfinished: [],
        income: [],
      }) as unknown as api.ExobiologyHolding;
    const [one, two] = [
      holding('Test Commander One', 'F1', '2026-12-20T15:03:00Z'),
      holding('Test Commander Two', 'F2', '2026-12-24T13:59:00Z'),
    ];
    vi.mocked(api.getExobiologyWhereToSell).mockReturnValue(
      new Promise(() => {}),
    );
    vi.mocked(api.getExobiologyMySamples).mockResolvedValue({
      holdings: [
        { ...two, commander: null, journal_fid: null, total_cr: 2 },
        one,
        two,
      ],
    });
    await open();
    await screen.findByTestId('exo-flown');
    await waitFor(() =>
      expect(text('exo-flown-total')).toMatch(
        /up to 20 December, \d\d:03 for Test Commander One\./u,
      ),
    );
  });
});

it('leaves out what the member marked under Targets, and says so', async () => {
  localStorage.setItem(
    PERSISTENCE_KEYS.exobiology,
    JSON.stringify({
      jumpRange: '',
      distance: 50,
      marks: { [FIRST.target.body_id]: 'skip' },
    }),
  );
  exobiology.hydrate();
  await open();
  await waitFor(() =>
    expect(screen.getAllByTestId('exo-flown-row')).toHaveLength(3),
  );
  expect(text('exo-flown-note')).toBe(
    'Left out: 1 planet you marked under Targets.',
  );
});

it('can be asked again after a failure', async () => {
  asked.mockRejectedValueOnce(new Error('503'));
  await open();
  await screen.findByTestId('exo-flown-problem');
  await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByTestId('exo-flown')).toBeVisible();
});

it('says so where there are no journals, or no life left behind', async () => {
  const nothing = { ...real, planets: [], total: 0, with_life: 0 };
  asked.mockResolvedValue({ ...nothing, read_to: null });
  await open();
  expect(await screen.findByTestId('exo-flown-empty')).toHaveTextContent(
    'Upload your journals',
  );
  expect(totalPassed(nothing)).toBe('No life left behind');
  expect(totalPassed({ ...nothing, with_life: 1 })).toBe(
    '1 planet with life and no sample of yours, none where a high-value species may be',
  );
});

it('puts the planets of one system together, and says what it leaves out', () => {
  const second = {
    ...FIRST,
    passed_at: '2026-12-31T00:00:00Z',
    target: { ...FIRST.target, body_id: '1' },
  };
  const [system, ...others] = bySystem([...real.planets, second], {});
  expect(others).toHaveLength(3);
  expect(system.planets).toHaveLength(2);
  expect(system.worthCr).toBe(2 * FIRST.target.pay_cr);
  expect(system.passedOn).toBe('31 December 2026');
  expect(system.away).toBe(`${FIRST.distance_ly} ly`);
  const [unplaced] = bySystem([{ ...FIRST, distance_ly: null }], {});
  expect(unplaced.away).toBeNull();
  expect(leftOut(real, 'near', 0)).toBeNull();
  const more = { ...real, total: 90, complete: false };
  expect(leftOut(more, 'near', 0)).toBe(
    'These are the nearest 50. There are more in your journals: the nearest were looked at.',
  );
  expect(leftOut({ ...more, within_100_ly: null }, 'best', 0)).toBe(
    'These are the best 50. There are more in your journals: the newest were looked at.',
  );
});
