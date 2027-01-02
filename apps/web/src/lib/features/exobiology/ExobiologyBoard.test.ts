// The Exobiology page. The answers it shows are the ones the site's own code
// gives for real systems (tests/test_exobiology.py holds the files to it).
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
import { ApiError } from '@ed-finder/api-client/core';
import * as api from '$lib/api/client';
import type {
  ExobiologyOnTheWay,
  ExobiologyTarget,
  ExobiologyTargets,
} from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import { lightYears } from '$lib/features/haul/haul';
import { theTrips } from '$lib/features/trips-ahead/__fixtures__/the-trips';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import recordedAll from '../../../../cypress/fixtures/journeys/exobiology-high-value.json';
import recordedCucumisis from '../../../../cypress/fixtures/journeys/exobiology-cucumisis.json';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import recordedWay from '../../../../cypress/fixtures/journeys/exobiology-on-the-way.json';
import ExobiologyBoard from './ExobiologyBoardTestHost.svelte';
import { inGoodOrder } from './good-order';
import { forgetTargets, keptTargets } from './kept-targets';
import { forgetSearch } from './last-search';
import { withOnly } from './what-is-left';
import {
  betterFurtherOut,
  bonusBadge,
  bestChance,
  bonusReason,
  bonusReasonParts,
  chanceReason,
  chanceReasons,
  chanceText,
  countedNames,
  eachWithItsChance,
  farOut,
  FIRST_ROWS,
  jumpRange,
  lastSeenLine,
  leading,
  leadingStops,
  payInWords,
  paysOf,
  percent,
  planetPay,
  sameForAll,
  searchedLine,
  shortBody,
  starReason,
  surest,
  totalLine,
  notWalkedOn,
  whatSignalsSay,
  whatToCheck,
  whatToDo,
} from './exobiology';

vi.mock('$lib/api/client', async () => ({
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  autocompleteSystems: vi.fn(),
  getSystemNotes: vi.fn(),
  ...(await import('$lib/features/trips-ahead/__fixtures__/the-trips'))
    .tripsApi,
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const real = recorded as ExobiologyTargets;
/** Every high-value species, around another real system. */
const all = recordedAll as ExobiologyTargets;
/** The system of it whose planets have Fumerola Extremus, as if nobody had measured
 * how often it is there, which is so for a few kinds of planet. */
const [CAN_GROW] = all.stops
  .filter(({ targets }) => targets[0].finds[0].name === 'Fumerola Extremus')
  .map((stop) => ({
    ...stop,
    evidence: 'possible' as const,
    targets: stop.targets.map(({ finds: [find], ...target }) => {
      const pay = (find.value_cr * target.pay_if_there_cr) / 29_137_700;
      return {
        ...target,
        evidence: 'possible' as const,
        finds: [{ ...find, chance: null, measured_on: null, sightings: 2208 }],
        kinds: [{ genus: 'Fumerola', species: [find.name], chance: 1 }],
        pay_cr: pay,
        pay_if_there_cr: pay,
      };
    }),
  }));
const withOneThatCanGrow: ExobiologyTargets = {
  ...all,
  stops: [...all.stops.filter(({ rank }) => rank !== CAN_GROW.rank), CAN_GROW],
};
/** Both answers in one, best first: more systems than are shown at first. */
const many: ExobiologyTargets = {
  ...real,
  places: { ...real.places, ...all.places },
  stops: [
    ...real.stops,
    ...all.stops.filter(({ evidence }) => evidence === 'known'),
  ].sort((one, other) => other.cr_per_hour - one.cr_per_hour),
};
const NOW = new Date('2026-12-22T12:00:00Z');
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const asked = vi.mocked(api.getExobiologyTargets);
const lastSeen = vi.mocked(api.getExobiologyLastSeen);
/** Three planets, then one with two, then one with one. */
const [FIRST, SECOND, THIRD] = real.stops;
const PLANETS = real.stops.flatMap((stop) => stop.targets);
const FAR_STOP = real.stops.find(
  ({ system }) => system.name === 'NGC 3324 Sector YU-P d5-18',
)!;
/** Four planets here have Stratum on someone's map of them. */
const MAPPED_STOP = real.stops.find(
  (stop) => stop.targets[0].finds[0].basis === 'genus_list',
)!;
const MAPPED = MAPPED_STOP.targets[0];

const SEEN = {
  system: { id64: real.start.id64, name: real.start.name },
  seen_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  source: 'journal' as const,
};
const copied = vi.fn();

beforeEach(() => {
  localStorage.clear();
  theAccount.clear();
  forgetSearch();
  forgetTargets();
  session.set({ loading: false, authenticated: true });
  asked.mockReset().mockResolvedValue(real);
  lastSeen.mockReset().mockResolvedValue(SEEN);
  copied.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: copied },
  });
});
afterEach(cleanup);

const rowsShown = () => screen.queryAllByTestId('exo-row');
const rowOf = ({ system }: ExobiologyTargets['stops'][number]) =>
  rowsShown().find((row) => row.textContent?.includes(system.name))!;
const kept = () =>
  JSON.parse(localStorage.getItem(PERSISTENCE_KEYS.exobiology) ?? '{}');

async function open(): Promise<void> {
  render(ExobiologyBoard);
  await screen.findByLabelText('Where you are');
}
async function search(range = '30'): Promise<void> {
  await fireEvent.input(screen.getByLabelText('Jump range, ly'), {
    target: { value: range },
  });
  await fireEvent.click(screen.getByRole('button', { name: 'Find targets' }));
}
async function openAndSearch(): Promise<void> {
  await open();
  await search();
  await screen.findByTestId('exo-table');
}

it('keeps what it found for the front page, for this member alone', async () => {
  session.set({
    loading: false,
    authenticated: true,
    user: { account_id: 'me', commander_name: null, is_owner: false },
  });
  await openAndSearch();
  const kept = JSON.parse(
    localStorage.getItem(`${PERSISTENCE_KEYS.nextTargets}:me`)!,
  );
  expect(kept.start).toBe(real.start.name);
  expect(kept.stops[0].name).toBe(FIRST.system.name);
  for (const stop of [FIRST, FAR_STOP])
    expect(
      kept.stops.find(({ id64 }: { id64: string }) => id64 === stop.system.id64)
        ?.planets,
    ).toMatchObject(
      stop.targets.map((planet) => ({
        id: planet.body_id,
        // How far out it is, where that is far.
        check: farOut(planet)
          ? `${whatToCheck(planet)} It is ${farOut(planet)}.`
          : whatToCheck(planet),
      })),
    );
  expect(localStorage.getItem(PERSISTENCE_KEYS.nextTargets)).toBeNull();
});

it('marks the stops the member has a note on, with the note in it', async () => {
  session.set({
    loading: false,
    authenticated: true,
    user: { account_id: 'me', commander_name: null, is_owner: false },
  });
  vi.mocked(api.getSystemNotes).mockResolvedValue(
    [FIRST, SECOND].map((stop) => ({
      system_id64: parseId64(stop.system.id64),
      bookmarked: stop === SECOND,
      note: 'Land by the ridge',
      changed_at: '2026-12-03T10:00:00Z',
    })),
  );
  await openAndSearch();
  await waitFor(() =>
    expect(screen.getAllByRole('button', { name: 'Your note' })).toHaveLength(
      3,
    ),
  );
  expect(
    within(screen.getByTestId('exo-next')).getByRole('button', {
      name: 'Your note',
    }),
  ).toBeVisible();
  const marked = rowsShown().filter((one) => one.querySelector('.note-mark'));
  expect(marked).toHaveLength(2);
  expect(within(marked[1]).getByLabelText('Bookmarked')).toBeVisible();
  await fireEvent.click(
    within(marked[1]).getByRole('button', { name: 'Your note' }),
  );
  expect(screen.getByRole('tooltip')).toHaveTextContent('Land by the ridge');
});

describe('who may look, and where the search starts', () => {
  it('asks a visitor to sign in, and asks the site nothing', () => {
    session.set({ loading: false, authenticated: false });
    render(ExobiologyBoard);
    expect(screen.getByTestId('exo-signed-out')).toHaveTextContent('Sign in');
    expect(screen.queryByLabelText('Where you are')).toBeNull();
    expect(lastSeen).not.toHaveBeenCalled();
  });

  it('asks nobody to sign in while the site does not say who is there', () => {
    session.set({ loading: false, authenticated: false, error: 'HTTP 502' });
    render(ExobiologyBoard);
    expect(screen.getByRole('status')).toHaveTextContent(
      'ED-Finder does not answer just now',
    );
    expect(screen.queryByTestId('exo-signed-out')).toBeNull();
  });

  it('starts from where the member was last seen, and says how it knows', async () => {
    await open();
    expect(screen.getByLabelText('Where you are')).toHaveValue('Eta Carinae');
    expect(screen.getByText('From your journals, 3 days ago.')).toBeVisible();
    // It does not search by itself.
    expect(asked).not.toHaveBeenCalled();
    expect(screen.getByTestId('exo-before')).toBeVisible();
  });

  it('says that of no other system', async () => {
    vi.mocked(api.autocompleteSystems).mockResolvedValue({
      results: [{ id64: parseId64('10477373803'), name: 'Sol' }],
    });
    await open();
    const box = screen.getByLabelText('Where you are');
    await fireEvent.input(box, { target: { value: 'Sol' } });
    await fireEvent.click(await screen.findByRole('option', { name: 'Sol' }));
    expect(box).toHaveValue('Sol');
    expect(screen.queryByText('From your journals, 3 days ago.')).toBeNull();
  });

  it.each([
    ['nothing says where they are', () => Promise.resolve({})],
    ['asking fails', () => Promise.reject(new ApiError(503, '', null))],
  ])('leaves the box empty when %s', async (_, reply) => {
    lastSeen.mockImplementation(reply as typeof api.getExobiologyLastSeen);
    await open();
    expect(screen.getByLabelText('Where you are')).toHaveValue('');
    expect(screen.queryByRole('alert')).toBeNull();
    await search();
    expect(screen.getByText('Choose a system from the list.')).toBeVisible();
    expect(asked).not.toHaveBeenCalled();
  });

  it('forgets everything when the member signs out', async () => {
    await openAndSearch();
    session.set({ loading: false, authenticated: false });
    await screen.findByTestId('exo-signed-out');
    expect(screen.queryByTestId('exo-table')).toBeNull();
  });
});

describe('the search', () => {
  it('asks for what was typed, and remembers it', async () => {
    await open();
    await fireEvent.change(screen.getByLabelText('Within'), {
      target: { value: '100' },
    });
    await search('62,5');
    await screen.findByTestId('exo-table');
    expect(asked.mock.calls[0][0]).toEqual({
      system: real.start.id64,
      radiusLy: 100,
      jumpRangeLy: 62.5,
      species: 'high-value',
    });
    expect(kept()).toMatchObject({ jumpRange: '62,5', distance: 100 });
    cleanup();
    await open();
    expect(screen.getByLabelText('Jump range, ly')).toHaveValue('62,5');
    expect(screen.getByLabelText('Within')).toHaveValue('100');
  });

  it.each(['', '4', '501', 'far', '-30', '1e2'])(
    'does not ask with a jump range of "%s"',
    async (range) => {
      await open();
      await search(range);
      expect(screen.getByText('Type a number from 5 to 500.')).toBeVisible();
      expect(screen.getByLabelText('Jump range, ly')).toBeInvalid();
      expect(asked).not.toHaveBeenCalled();
    },
  );

  it('says it is looking, then shows the list', async () => {
    let reply: (answer: ExobiologyTargets) => void = () => {};
    asked.mockReturnValue(new Promise((done) => (reply = done)));
    await open();
    await search();
    expect(screen.getByTestId('exo-loading')).toHaveTextContent('50 ly');
    expect(screen.getByRole('button', { name: 'Searching…' })).toBeDisabled();
    reply(real);
    await screen.findByTestId('exo-table');
    expect(screen.queryByTestId('exo-loading')).toBeNull();
  });

  // That the line shows only where the page is narrow is the styles', which
  // the journey on a phone looks at.
  it('folds the search into one line once it has found something, and opens it again to change it', async () => {
    await open();
    expect(screen.queryByTestId('searched-for')).toBeNull();
    await search();
    const line = await screen.findByTestId('searched-for');
    expect(line).toHaveTextContent('Near Eta Carinae, 50 ly, Stratum Tecton');
    const change = within(line).getByRole('button', { name: 'Change' });
    expect(change).toHaveAttribute('aria-expanded', 'false');
    const form = document.getElementById(
      change.getAttribute('aria-controls')!,
    )!;
    expect(within(form).getByLabelText('Where you are')).toBeInTheDocument();
    const column = form.parentElement!;
    expect(column).toHaveClass('folded');
    await fireEvent.click(change);
    expect(column).not.toHaveClass('folded');
    expect(change).toHaveAttribute('aria-expanded', 'true');
    expect(change).toHaveTextContent('Hide');
    // The next search folds it again; one that finds nothing leaves it open,
    // because changing it is what comes next.
    await search('40');
    await waitFor(() => expect(column).toHaveClass('folded'));
    asked.mockResolvedValue({ ...real, total: 0, stops: [] });
    await search('50');
    await screen.findByTestId('exo-empty');
    expect(column).not.toHaveClass('folded');
  });

  it('says so when there is nothing near', async () => {
    asked.mockResolvedValue({ ...real, total: 0, total_stops: 0, stops: [] });
    await open();
    await search();
    const none = await screen.findByTestId('exo-empty');
    expect(none).toHaveTextContent(
      'ED-Finder knows of none within 50 ly of Eta Carinae.',
    );
    // What helps is a press away, and no longer once it has been tried.
    asked.mockResolvedValue({
      ...real,
      radius_ly: 100,
      searched_ly: 100,
      total: 0,
      total_stops: 0,
      stops: [],
    });
    await fireEvent.click(
      within(none).getByRole('button', { name: 'Look 100 ly out' }),
    );
    expect(asked.mock.lastCall![0].radiusLy).toBe(100);
    await waitFor(() =>
      expect(screen.getByTestId('exo-empty')).toHaveTextContent(
        'within 100 ly of Eta Carinae. Search again once you have moved on.',
      ),
    );
    expect(
      screen.queryByRole('button', { name: 'Look 100 ly out' }),
    ).toBeNull();
  });

  it.each([
    [new ApiError(503, '', { detail: 'Too long. Go nearer.' }), 'Go nearer.'],
    [new ApiError(429, '', { error: 'x' }), 'a lot of searches'],
    [new ApiError(502, '', '<html>'), 'could not be reached'],
    [new TypeError('fetch failed'), 'could not be reached'],
  ])('says in plain words what went wrong', async (cause, said) => {
    asked.mockRejectedValue(cause);
    await open();
    await search();
    expect(await screen.findByTestId('exo-problem')).toHaveTextContent(said);
    expect(screen.queryByTestId('exo-table')).toBeNull();
  });

  it.each([
    [undefined, 'What you sampled after'],
    ['Test Commander Two', 'What Test Commander Two sampled after'],
  ])('says of whom samples may still be on it: %s', async (sampledBy, said) => {
    render(ExobiologyBoard, { sampledUpTo: '30 November, 12:30', sampledBy });
    await screen.findByLabelText('Where you are');
    await search();
    const line = await screen.findByTestId('exo-sampled-up-to');
    expect(line).toHaveTextContent(
      `${sampledBy ?? 'You'} may have sampled some of these`,
    );
    await fireEvent.click(within(line).getByRole('button'));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      `${said} 30 November, 12:30 is still on this list.`,
    );
  });

  it('says no more than it looked at, where it stopped and found nothing', async () => {
    const nothing = { ...real, stops: [], total: 0, total_stops: 0 };
    asked.mockResolvedValue({
      ...nothing,
      radius_ly: 100,
      searched_ly: 37.2,
      systems_looked_at: 10_000,
    });
    await open();
    await search();
    const said = await screen.findByTestId('exo-empty');
    expect(said).toHaveTextContent('none within 37.2 ly of Eta Carinae');
    expect(said).toHaveTextContent('the nearest 10,000 systems');
    expect(said).not.toHaveTextContent('100 ly');
    expect(said).not.toHaveTextContent('Try a longer distance');
  });

  it('says how far it got when a limit stopped it', async () => {
    asked.mockResolvedValue({ ...real, searched_ly: 38.2 });
    await openAndSearch();
    expect(screen.getByTestId('exo-cut')).toHaveTextContent('stopped at 38.2');
  });

  describe('with people close by', () => {
    /** The list as it would be with people so far from each of its systems. */
    const withPeople = (
      ly: (at: number) => number | null,
      more: Partial<ExobiologyTargets> = {},
    ): ExobiologyTargets => ({
      ...real,
      ...more,
      stops: real.stops.map((stop, at) => ({
        ...stop,
        targets: stop.targets.map((one) => ({
          ...one,
          bonus: { ...one.bonus, people_ly: ly(at) },
        })),
      })),
    });
    const half = real.stops.length / 2;

    it('offers to look further out, and does so in one press', async () => {
      asked.mockResolvedValue(withPeople((at) => (at < half ? 50 : 51)));
      await openAndSearch();
      const offer = screen.getByTestId('exo-further');
      expect(offer).toHaveTextContent(
        'Many of these are close to where people live, and such planets have often been walked on. Looking 100 ly out may find better ones.',
      );
      expect(await axe.run(document.body)).toHaveProperty('violations', []);
      asked.mockResolvedValue(withPeople(() => 12, { radius_ly: 100 }));
      await fireEvent.click(
        within(offer).getByRole('button', { name: 'Look 100 ly out' }),
      );
      await screen.findByTestId('exo-table');
      expect(asked).toHaveBeenCalledTimes(2);
      const [first, second] = asked.mock.calls.map(([search]) => search);
      expect(first.radiusLy).toBe(50);
      expect(second).toEqual({ ...first, radiusLy: 100 });
      expect(screen.getByLabelText('Within')).toHaveValue('100');
      expect(kept().distance).toBe(100);
      expect(screen.queryByTestId('exo-further')).toBeNull();
    }, 20_000);

    it('does not where it would not help, or nobody can say', () => {
      expect(betterFurtherOut(withPeople(() => 12))).toBe(true);
      expect(
        betterFurtherOut(
          withPeople(() => 12, { radius_ly: 25, searched_ly: 25 }),
        ),
      ).toBe(true);
      // Fewer than half.
      expect(
        betterFurtherOut(withPeople((at) => (at < half - 1 ? 12 : 51))),
      ).toBe(false);
      // Not known, or as recorded: thousands of light years away.
      expect(betterFurtherOut(withPeople(() => null))).toBe(false);
      expect(betterFurtherOut(real)).toBe(false);
      // As far out as it goes already, or more than could be looked at.
      expect(
        betterFurtherOut(
          withPeople(() => 12, { radius_ly: 100, searched_ly: 100 }),
        ),
      ).toBe(false);
      expect(
        betterFurtherOut(withPeople(() => 12, { searched_ly: 38.2 })),
      ).toBe(false);
      expect(betterFurtherOut({ ...real, stops: [] })).toBe(false);
    });
  });
});

describe('the list', () => {
  it('has one entry for each system, with its planets under it', async () => {
    await openAndSearch();
    expect(screen.getByTestId('exo-total')).toHaveTextContent(
      '23 planets in 14 systems within 50 ly of Eta Carinae',
    );
    expect(rowsShown()).toHaveLength(real.stops.length);
    const first = screen.getAllByTestId('exo-stop')[0];
    expect(
      within(first).getByRole('heading', { name: FIRST.system.name }),
    ).toBeVisible();
    expect(
      within(first).getByRole('button', { name: `Copy ${FIRST.system.name}` }),
    ).toBeVisible();
    // Large is what the list is sorted by, and then two sums and the time. Each
    // planet's own sums are in its panel, and not six of them on a card.
    expect(
      screen.getByRole('heading', { name: 'Most credits an hour first' }),
    ).toBeVisible();
    expect(rowsShown()[0]).toHaveTextContent('3 planets on one trip');
    expect(rowsShown()[0]).toHaveTextContent(
      '171 M an hour 103 M on average, 285 M at best, in about 35 minutes',
    );
    const large = screen
      .getAllByTestId('exo-stop')
      .map((row) =>
        Number.parseInt(row.querySelector('.worth strong')!.textContent!),
      );
    expect(large).toEqual(large.toSorted((one, other) => other - one));
    expect(new Set(large).size).toBeGreaterThan(3);
    // The same above it.
    expect(
      [...screen.getByTestId('exo-next').querySelectorAll('dl > div')].map(
        (one) => one.textContent!.replace(/\s+/gu, ' ').trim(),
      ),
    ).toEqual(['an hour 171 M', 'on average 103 M', 'at best 285 M']);
    expect(screen.getByTestId('exo-next')).toHaveTextContent(
      /2 jumps · .+ ly · about 35 minutes in all/u,
    );
    expect(rowsShown()[0]).toHaveTextContent('2 jumps');
    const planets = within(first).getAllByTestId('exo-planet');
    expect(planets).toHaveLength(3);
    expect(planets[0]).toHaveTextContent('Planet A 4');
    expect(planets[0]).toHaveTextContent('69%');
    // How sure it is that nobody has walked there.
    expect(planets[0]).toHaveTextContent('5 x pay: likely');
    expect(planets[0].querySelector('.bonus')).toHaveAttribute(
      'title',
      expect.stringContaining('had been walked on'),
    );
    expect(planets[0]).not.toHaveTextContent('with the bonus');
    // An old record cannot say whether the planet can be landed on.
    expect(FIRST.targets[0].landing).toBe('old_record');
    expect(planets[0]).toHaveTextContent('check you can land');
    // One planet alone stays on one line.
    const alone = screen.getAllByTestId('exo-stop')[2];
    expect(within(alone).queryAllByTestId('exo-planet')).toHaveLength(0);
    expect(alone).toHaveTextContent('Planet B 6');
    expect(alone).toHaveTextContent('157 M an hour 80 M on average, ');
    cleanup();
    asked.mockResolvedValue(many);
    await openAndSearch();
    expect(rowsShown()).toHaveLength(FIRST_ROWS);
    await fireEvent.click(screen.getByTestId('exo-every-row'));
    expect(rowsShown()).toHaveLength(many.stops.length);
  });

  describe('for a member whose account keeps them', () => {
    const signIn = (...commander_names: string[]) =>
      session.set({
        loading: false,
        authenticated: true,
        user: {
          account_id: 'me',
          commander_name: commander_names[0] ?? null,
          commander_names,
          is_owner: false,
        },
      });
    const next = () => screen.getByTestId('exo-next');

    it('leaves out what was marked on another device, and marks for it', async () => {
      theAccount.has.me = {
        planet: Object.fromEntries(
          FIRST.targets.map((planet) => [planet.body_id, 'done']),
        ),
      };
      signIn('Test Commander One');
      await openAndSearch();
      await waitFor(() => expect(next()).toHaveTextContent(SECOND.system.name));
      const skip = within(next()).getByRole('button', { name: 'Skip' });
      expect(skip).toHaveAccessibleDescription(
        'Takes it off the list until you put it back.',
      );
      await fireEvent.click(skip);
      expect(next()).toHaveTextContent(THIRD.system.name);
      await waitFor(() =>
        expect(theAccount.has.me.planet?.[SECOND.targets[0].body_id]).toBe(
          'skip',
        ),
      );
      expect(screen.queryByTestId('marks-unreachable')).toBeNull();
      // Put back on the other one, it is back on this one.
      theAccount.has.me = {};
      fakeChanges.begin('me');
      fakeChanges.say('marks');
      await waitFor(() => expect(next()).toHaveTextContent(FIRST.system.name));
    });

    it('goes on when the account cannot be reached, and says so', async () => {
      signIn('Test Commander One', 'Test Commander Two');
      theAccount.reachable = false;
      await openAndSearch();
      const skip = within(next()).getByRole('button', { name: 'Skip' });
      expect(skip).toHaveAccessibleDescription(
        'Takes it off the list for all your commanders, until you put it back.',
      );
      await fireEvent.click(skip);
      expect(next()).toHaveTextContent(SECOND.system.name);
      expect(await screen.findByTestId('marks-unreachable')).toHaveTextContent(
        'Your account cannot be reached. Done and Skip are kept in this browser until it can.',
      );
      expect((await axe.run(document.body)).violations).toEqual([]);
      theAccount.reachable = true;
      window.dispatchEvent(new Event('online'));
      await waitFor(() =>
        expect(screen.queryByTestId('marks-unreachable')).toBeNull(),
      );
      expect(Object.values(theAccount.has.me.planet ?? {})).toEqual(
        FIRST.targets.map(() => 'skip'),
      );
    });
  });

  it('keeps done and skipped in this browser, and can put them back', async () => {
    await openAndSearch();
    await fireEvent.click(
      screen.getByRole('button', { name: `Done with ${FIRST.system.name}` }),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: `Skip ${THIRD.system.name}` }),
    );
    const names = () => rowsShown().map((row) => row.textContent);
    expect(names().some((name) => name?.includes(FIRST.system.name))).toBe(
      false,
    );
    expect(kept().marks).toEqual({
      [FIRST.targets[0].body_id]: 'done',
      [FIRST.targets[1].body_id]: 'done',
      [FIRST.targets[2].body_id]: 'done',
      [THIRD.targets[0].body_id]: 'skip',
    });
    // The next visit remembers.
    cleanup();
    await openAndSearch();
    await fireEvent.click(screen.getByLabelText('Show the 4 you marked'));
    expect(rowsShown()[0]).toHaveTextContent('Done');
    expect(rowsShown()[2]).toHaveTextContent('Skipped');
    await fireEvent.click(
      screen.getByRole('button', {
        name: `Put back ${FIRST.system.name}`,
      }),
    );
    expect(kept().marks).toEqual({ [THIRD.targets[0].body_id]: 'skip' });
  });

  it('counts only the planets left once one of them is marked', async () => {
    localStorage.setItem(
      PERSISTENCE_KEYS.exobiology,
      JSON.stringify({ marks: { [FIRST.targets[0].body_id]: 'done' } }),
    );
    await openAndSearch();
    const row = rowOf(FIRST);
    expect(row).toHaveTextContent('2 planets');
    expect(row).toHaveTextContent('41 M on average');
    // The hour is that of the trip to those that are left.
    const { cr_per_hour } = withOnly(FIRST, FIRST.targets.slice(1));
    const anHour = Math.round(cr_per_hour / 1e6);
    expect(cr_per_hour).toBeLessThan(FIRST.cr_per_hour);
    expect(row).toHaveTextContent(`${anHour} M an hour`);
    expect(row).not.toHaveTextContent('Planet A 4');
  });

  it('puts a system down once its good planet is skipped, here and at home', async () => {
    const good = real.stops.findIndex(
      ({ targets }) =>
        targets.map(({ finds }) => finds[0].chance).join() === '0.69,0.28,0.18',
    );
    const { system, targets } = real.stops[good];
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'me', commander_name: null, is_owner: false },
    });
    localStorage.setItem(
      PERSISTENCE_KEYS.exobiology,
      JSON.stringify({ marks: { [targets[0].body_id]: 'skip' } }),
    );
    await openAndSearch();
    const listed = screen
      .getAllByTestId('exo-stop')
      .map((one) => one.dataset.stop);
    expect(listed.indexOf(system.id64)).toBeGreaterThan(good);
    const home = JSON.parse(
      localStorage.getItem(`${PERSISTENCE_KEYS.nextTargets}:me`)!,
    ).stops.map(({ id64 }: { id64: string }) => id64);
    expect(home).toEqual(listed.slice(0, home.length));
  });
});

describe('all the high-value species', () => {
  async function searchForAll(answer = all): Promise<void> {
    asked.mockResolvedValue(answer);
    await open();
    await search();
    await screen.findByTestId('exo-table');
  }
  const planetsOf = (stop: ExobiologyTargets['stops'][number]) =>
    within(
      screen
        .getAllByTestId('exo-stop')
        .find((one) => one.dataset.stop === stop.system.id64)!,
    );

  it('is what the page looks for, and Stratum Tectonicas alone stays a choice of theirs', async () => {
    await searchForAll();
    expect(asked.mock.calls[0][0].species).toBe('high-value');
    expect(
      screen.getByText(
        /These 12 species pay 14.3 M to 20.0 M, or 71.6 M to 100.0 M/u,
      ),
    ).toBeVisible();
    expect(kept().lookFor).toBeNull();
    await fireEvent.change(screen.getByLabelText('Looking for'), {
      target: { value: 'stratum-tectonicas' },
    });
    await search();
    expect(asked.mock.lastCall![0].species).toBe('stratum-tectonicas');
    // The next visit remembers it.
    cleanup();
    forgetSearch();
    await open();
    expect(screen.getByLabelText('Looking for')).toHaveValue(
      'stratum-tectonicas',
    );
  });

  it('says of a system with one planet what that pays, too', async () => {
    await searchForAll();
    const one = all.stops.find(({ targets }) => targets.length === 1)!;
    const card = screen
      .getAllByTestId('exo-stop')
      .find((row) => row.dataset.stop === one.system.id64)!;
    const { most_with_bonus_cr } = paysOf(one.targets[0]);
    expect(card).toHaveTextContent(
      `${Math.round(most_with_bonus_cr / 1e6)} M at best`,
    );
  });

  it('names each kind of life on a planet with its own chance', async () => {
    await searchForAll();
    const [stop] = all.stops.filter(
      ({ targets }) => targets[0].kinds.length === 2,
    );
    const [planet] = planetsOf(stop).getAllByTestId('exo-planet');
    expect(planet).toHaveTextContent(
      'Fumerola Extremus 99%, Osseus Discus 45%',
    );
    // Four signals: all the life there, as EDMC says it, in the planet's panel.
    await fireEvent.click(within(planet).getByTestId('exo-open'));
    expect(screen.getByTestId('exo-panel')).toHaveTextContent(
      '23 to 33 M, or 117 to 165 M with the bonus',
    );
  });

  it('gives no percentage where nobody has measured one', async () => {
    await searchForAll(withOneThatCanGrow);
    const row = rowsShown().at(-1)!;
    expect(row).toHaveTextContent('2 planets on one trip');
    expect(row).toHaveTextContent(/\d+ M at best/u);
    expect(row).not.toHaveTextContent('an hour');
    expect(row).not.toHaveTextContent('minutes');
    const [planet] = planetsOf(CAN_GROW).getAllByTestId('exo-planet');
    expect(planet).toHaveTextContent('Fumerola Extremus');
    expect(planet).toHaveTextContent(/Can grow · \d+ life signals/u);
    expect(planet).not.toHaveTextContent('%');
  });

  it('counts a kind that is one of several species once', async () => {
    // A planet the trip's list has: some Recepta is there, one of two.
    const stop = (recordedWay as unknown as ExobiologyOnTheWay[])[0].stops.find(
      ({ targets }) => targets[0].finds[0].genus === 'Recepta',
    )!;
    const [target] = stop.targets;
    expect(target.finds.filter(({ counted }) => counted)).toHaveLength(2);
    expect(countedNames(target)).toBe('a Recepta');
    expect(chanceText(leading(target))).toBe('99%');
    expect(target.finds.map(chanceText)).toEqual(['71%', '28%']);
    expect(whatToCheck(target)).toBe('land. Recepta is on its map.');
    asked.mockResolvedValue({ ...all, stops: [stop] });
    await openAndSearch();
    await fireEvent.click(screen.getAllByTestId('exo-open')[0]);
    const panel = screen.getByTestId('exo-panel');
    expect(panel).toHaveTextContent('A planet has one Recepta at most');
    expect(panel).toHaveTextContent('three samples at least 150 m apart');
  });

  it('says a reason once where it is the same for several species', () => {
    const [{ targets }] = (
      recordedWay as unknown as ExobiologyOnTheWay[]
    )[0].stops.filter(({ targets: [one] }) => one.kinds.length === 5);
    const [first, ...others] = chanceReasons(targets[0]);
    expect(first).toBe(chanceReason(targets[0], targets[0].finds[0]));
    expect(first).toContain('Measured on 3,738 mapped planets.');
    expect(others).toEqual([
      'Measured on 1,576 mapped planets.',
      'Measured on 1,383 mapped planets.',
      '',
      'Measured on 1,586 mapped planets.',
    ]);
    expect(eachWithItsChance(targets[0])).toBe(
      'Tussock Virgam 98%, Clypeus Margaritus 99%, Cactoida Vermis 68%, Stratum Tectonicas 45%, Osseus Discus 42%',
    );
  });

  it('names three kinds of life and counts the rest', () => {
    const [{ targets }] = (
      recordedWay as unknown as ExobiologyOnTheWay[]
    )[0].stops.filter(({ targets: [one] }) => one.kinds.length === 5);
    expect(countedNames(targets[0])).toBe(
      'Tussock Virgam, Clypeus Margaritus, Cactoida Vermis and 2 more',
    );
    expect(whatToCheck({ ...targets[0], landing: 'yes' })).toBe(
      'land if it has life.',
    );
  });

  it('says what the flight to a far planet adds, and nothing of it for a near one', async () => {
    const far = real.stops.find((one) => one.targets[0].far_minutes)!;
    await openAndSearch();
    for (const [stop, said] of [
      [far, true],
      [FIRST, false],
    ] as const) {
      await fireEvent.click(
        screen.getAllByRole('button', {
          name: new RegExp(`${stop.system.name}: why this one`, 'u'),
        })[0],
      );
      const panel = await screen.findByTestId('exo-panel');
      expect(panel).toHaveTextContent(stop.targets[0].body_name);
      const words =
        'included, with 5 minutes more for a planet this far from the star:';
      expect(panel.textContent!.replace(/\s+/gu, ' ').includes(words)).toBe(
        said,
      );
    }
  });

  it('says in the panel what is known of each species on a planet', async () => {
    await searchForAll();
    const stop = all.stops.find((one) => one.targets[0].finds.length === 4)!;
    await fireEvent.click(
      screen.getByRole('button', {
        name: new RegExp(`${stop.system.name}: why this one`, 'u'),
      }),
    );
    const panel = await screen.findByTestId('exo-panel');
    expect(panel).toHaveTextContent('A map of this planet lists Cactoida.');
    expect(panel).toHaveTextContent(
      'three samples of each at least 500 m (Stratum), 300 m (Cactoida), 200 m (Tussock), 150 m (Clypeus) apart',
    );
    expect(await axe.run(document.body)).toHaveProperty('violations', []);
  });

  it('says for which species the chance is, in the help of its column', async () => {
    await searchForAll();
    await fireEvent.click(screen.getByRole('button', { name: 'Chance' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'The dial is for the surest planet there',
    );
  });
});

describe('only what is new for their codex', () => {
  const shown = () => screen.queryByTestId('exo-codex-switch');

  it('is asked of the site, which chooses before it cuts the list, and undone', async () => {
    asked.mockResolvedValue({ ...real, new_for_codex: 7 });
    await openAndSearch();
    await fireEvent.click(
      within(shown()!).getByRole('button', { name: 'New for my codex: 7' }),
    );
    expect(asked.mock.lastCall![0]).toMatchObject({
      system: real.start.id64,
      onlyNew: true,
    });
    // What the site chose is what is on the page.
    asked.mockResolvedValue({
      ...real,
      stops: [SECOND],
      total: 2,
      total_stops: 1,
      new_for_codex: 2,
      only_new: true,
    });
    await search();
    await waitFor(() => expect(rowsShown()).toHaveLength(1));
    expect(
      within(shown()!).getByRole('button', { name: 'New for my codex: 2' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect((await axe.run(document.body)).violations).toEqual([]);
    // It is chosen on the next visit too, as how far and what for are.
    cleanup();
    forgetSearch();
    await openAndSearch();
    expect(asked.mock.lastCall![0].onlyNew).toBe(true);
    asked.mockResolvedValue(real);
    await fireEvent.click(
      within(shown()!).getByRole('button', { name: 'All targets' }),
    );
    expect(asked.mock.lastCall![0].onlyNew).toBeUndefined();
    await waitFor(() => expect(rowsShown()).toHaveLength(real.stops.length));
  });

  it('is not offered where nothing would be new, or the codex was not read', async () => {
    for (const new_for_codex of [0, null]) {
      asked.mockResolvedValue({ ...real, new_for_codex });
      await openAndSearch();
      expect(shown()).toBeNull();
      cleanup();
    }
  });

  it('says so where there is none, with a way back', async () => {
    asked.mockResolvedValue({
      ...real,
      stops: [],
      total: 0,
      total_stops: 0,
      new_for_codex: 0,
      only_new: true,
    });
    await open();
    await search();
    const said = await screen.findByTestId('exo-nothing-new');
    expect(said).toHaveTextContent(
      'Of what is looked for, nothing within 50 ly of Eta Carinae is sure to be new in your codex.',
    );
    // On a phone that is what they came for, and not the search.
    expect(
      within(screen.getByTestId('searched-for')).getByRole('button', {
        name: 'Change',
      }),
    ).toHaveAttribute('aria-expanded', 'false');
    asked.mockResolvedValue(real);
    await fireEvent.click(
      within(said).getByRole('button', { name: 'Show all targets' }),
    );
    await screen.findByTestId('exo-table');
  });

  it('can be left when their codex could not be read', async () => {
    asked.mockResolvedValue({ ...real, new_for_codex: 7 });
    await openAndSearch();
    asked.mockRejectedValue(
      new ApiError(503, '', { detail: 'Your codex could not be read.' }),
    );
    await fireEvent.click(
      within(shown()!).getByRole('button', { name: 'New for my codex: 7' }),
    );
    expect(await screen.findByTestId('exo-problem')).toHaveTextContent(
      'Your codex could not be read.',
    );
    asked.mockResolvedValue(real);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Show all targets' }),
    );
    await screen.findByTestId('exo-table');
    expect(asked.mock.lastCall![0].onlyNew).toBeUndefined();
  });
});

describe('the next stop', () => {
  const go = () => screen.getByTestId('exo-go');
  const card = () => screen.getByTestId('exo-next');
  const said = () => document.querySelector<HTMLElement>('.exo-said')!;

  it('is one line, what to check, and one button that keeps moving on', async () => {
    await openAndSearch();
    expect(card()).toHaveTextContent(`${FIRST.system.name} 2 jumps`);
    expect(card()).toHaveTextContent(
      'Planet A 4: check you can land, then land if it has 2 or more life signals',
    );
    expect(go()).toHaveTextContent('Copy next target');
    await fireEvent.click(go());
    expect(copied).toHaveBeenLastCalledWith(FIRST.system.name);
    expect(card()).toHaveTextContent(`Copied ${FIRST.system.name}.`);
    expect(kept().marks ?? {}).toEqual({});
    // Now the same button finishes the stop and copies the one after it.
    for (const [before, after] of [
      [FIRST, SECOND],
      [SECOND, THIRD],
    ]) {
      expect(go()).toHaveTextContent('Done, copy the next');
      await fireEvent.click(go());
      expect(copied).toHaveBeenLastCalledWith(after.system.name);
      await screen.findByText(
        `Done with ${before.system.name}. Copied ${after.system.name}.`,
      );
      expect(card()).toHaveTextContent(
        `${after.system.name} ${after.jumps} jump`,
      );
    }
    expect(Object.keys(kept().marks)).toHaveLength(
      FIRST.targets.length + SECOND.targets.length,
    );
  });

  it('names the life to look for, where the list is about more than one species', async () => {
    // The system whose first planet has two of them, and what comes after it.
    const two = all.stops.find(({ targets: [first] }) =>
      first.body_name.endsWith(' 1 c a'),
    )!;
    asked.mockResolvedValue({
      ...all,
      stops: all.stops.slice(all.stops.indexOf(two)),
    });
    await openAndSearch();
    const { targets } = two;
    expect(whatToDo(targets[0], true)).toBe(
      'Fumerola Extremus 99%, Osseus Discus 45%. Land. It has 4 life signals.',
    );
    expect(card()).toHaveTextContent(
      'Planet 1 c a: Fumerola Extremus 99%, Osseus Discus 45%. Land. It has 4 life signals.',
    );
    expect(whatToDo(targets[0], false)).toBe(whatToCheck(targets[0]));
  });

  it('comes before how much was found', async () => {
    await openAndSearch();
    const total = screen.getByTestId('exo-total');
    expect(
      card().compareDocumentPosition(total) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('takes the second half of a double click for what it is', async () => {
    await openAndSearch();
    await fireEvent.click(go(), { detail: 1 });
    await fireEvent.click(go(), { detail: 2 });
    expect(kept().marks ?? {}).toEqual({});
  });

  it('can be undone', async () => {
    await openAndSearch();
    await fireEvent.click(go());
    await fireEvent.click(go());
    await fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(kept().marks).toEqual({});
    expect(card()).toHaveTextContent(FIRST.system.name);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('can be skipped, which copies nothing', async () => {
    await openAndSearch();
    await fireEvent.click(within(card()).getByRole('button', { name: 'Skip' }));
    expect(kept().marks[FIRST.targets[0].body_id]).toBe('skip');
    expect(copied).not.toHaveBeenCalled();
    expect(go()).toHaveTextContent('Copy next target');
    expect(said()).toHaveTextContent(`Skipped ${FIRST.system.name}.`);
  });

  it('says for whom it is skipped, wherever that was pressed, with the way back beside it', async () => {
    session.set({
      loading: false,
      authenticated: true,
      user: {
        commander_names: ['Test Commander One', 'Test Commander Two'],
      } as AuthState['user'],
    });
    await openAndSearch();
    await fireEvent.click(
      screen.getByRole('button', { name: `Skip ${SECOND.system.name}` }),
    );
    expect(said()).toHaveTextContent(
      `Skipped ${SECOND.system.name} for all your commanders.`,
    );
    expect(rowsShown()).toHaveLength(real.stops.length - 1);
    await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(rowsShown()).toHaveLength(real.stops.length);
  });

  it('says how to copy by hand where copying is refused', async () => {
    copied.mockRejectedValue(new Error('no'));
    await openAndSearch();
    await fireEvent.click(go());
    await screen.findByText(/copy it by hand/u);
    expect(go()).toHaveTextContent('Done, copy the next');
  });

  it('says so when every target is marked', async () => {
    asked.mockResolvedValue({ ...real, total: 1, stops: [THIRD] });
    await openAndSearch();
    await fireEvent.click(go());
    expect(go()).toHaveTextContent(/^\s*Done\s*$/u);
    await fireEvent.click(go());
    expect(screen.getByTestId('exo-all-marked')).toBeVisible();
    expect(screen.queryByTestId('exo-go')).toBeNull();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible();
    // On to more of them, with one press.
    await fireEvent.click(
      within(screen.getByTestId('exo-next')).getByRole('button', {
        name: 'Look 100 ly out',
      }),
    );
    expect(asked.mock.lastCall![0].radiusLy).toBe(100);
  });
});

describe('one target', () => {
  const [TARGET] = FIRST.targets;
  async function openFirst(): Promise<HTMLElement> {
    await openAndSearch();
    await fireEvent.click(screen.getAllByTestId('exo-open')[0]);
    return screen.findByTestId('exo-panel');
  }

  it('says why it is listed and what to check, in one press', async () => {
    const panel = await openFirst();
    expect(panel).toHaveTextContent(TARGET.body_name);
    expect(
      within(panel).getByRole('heading', { name: 'Why this one' }),
    ).toBeVisible();
    expect(panel).toHaveTextContent('It pays 19.0 M, or 95.1 M with the bonus');
    expect(panel).toHaveTextContent('Class K, which suits it.');
    expect(panel).toHaveTextContent('no record of who has walked here');
    expect(panel).toHaveTextContent(
      'The nearest people live 3,155 ly away. Of planets like this one that far from people, about 1 in 10 had been walked on.',
    );
    expect(panel).toHaveTextContent('2 more planets in this system');
    // Written as the way to sell is: to five minutes, and in hours when long.
    expect(Math.round(FIRST.minutes)).toBe(36);
    expect(panel).toHaveTextContent(
      'About 35 minutes on average, the way there included: roughly',
    );
    expect(within(panel).getByTestId('exo-checklist')).toHaveTextContent(
      'Check the system map says you can land',
    );
    expect(
      within(panel).getByRole('link', { name: 'System page' }),
    ).toHaveAttribute('href', `/system?system=${FIRST.system.id64}`);
  });

  it('keeps each row to its fact and one short sentence, with how it is worked out under one fold', async () => {
    // The real stop, with the time of a planet far out: 310 minutes.
    asked.mockResolvedValue({
      ...real,
      stops: [{ ...FIRST, minutes: 310 }, ...real.stops.slice(1)],
    });
    const panel = await openFirst();
    const fold =
      within(panel).getByTestId<HTMLDetailsElement>('exo-worked-out');
    expect(fold.open).toBe(false);
    expect(within(fold).getByText('How this is worked out')).toBeTruthy();
    const rows = within(panel).getByRole('heading', {
      name: 'Why this one',
    }).nextElementSibling!;
    expect(rows.contains(fold)).toBe(false);
    const row = (name: string) =>
      [...rows.querySelectorAll('dt')]
        .find((term) => term.textContent.trim() === name)!
        .nextElementSibling!.textContent.replace(/\s+/gu, ' ')
        .trim();
    // Hours, as the rest of the page writes a long time, and no "310 minutes".
    expect(row('The trip')).toMatch(
      /^2 more planets in this system, on the same trip\. About 5 hours on average, the way there included: roughly [\d.]+ M an hour\.$/u,
    );
    expect(row('First-time bonus')).toMatch(
      /^5 x pay: (likely|maybe|unlikely)\. An estimate: ED-Finder has no record of who has walked here\.$/u,
    );
    expect(row('Worth')).toMatch(
      /^[\d.]+ M, or [\d.]+ M with the bonus\. About [\d.]+ M on average\.$/u,
    );
    // What was taken out of the rows is all under the fold.
    expect(fold).toHaveTextContent(
      'The nearest people live 3,155 ly away. Of planets like this one that far from people, about 1 in 10 had been walked on.',
    );
    expect(fold).toHaveTextContent(
      'Nobody has counted the life here: the worth is the well paid species alone. The average counts in how likely the life is to be there, and the odds of the bonus.',
    );
    expect(fold).toHaveTextContent(
      'The time and the pay an hour are a rough guide, and on the high side: pauses and the way to sell are not in them. Use them to compare.',
    );
  });

  it('says what an old record cannot tell, and what a light planet needs', async () => {
    const checklistOf = async (planet: ExobiologyTarget, name: string) => {
      await fireEvent.click(
        screen.getByRole('button', {
          name: `Planet ${shortBody(planet, name)}, ${name}: why this one`,
        }),
      );
      return screen.findByTestId('exo-checklist');
    };
    await openAndSearch();
    const old = await checklistOf(FIRST.targets[0], FIRST.system.name);
    expect(old).toHaveTextContent('Check the system map says you can land');
    expect(old).toHaveTextContent(
      "Look at the planet's biological signals. With 2 or more Stratum is very likely there. With 1 the chance is 49%. With none, move on.",
    );
    await fireEvent.keyDown(window, { key: 'Escape' });
    const light = await checklistOf(FAR_STOP.targets[0], FAR_STOP.system.name);
    expect(light).toHaveTextContent(
      'With 4 or more Stratum is very likely there. With 3 the chance is 25%, and with fewer it is less.',
    );
  });

  it('says from how many life signals on to land, by the figures of the site', () => {
    const planet: ExobiologyTarget = {
      ...FIRST.targets[0],
      landing: 'yes',
      biological_signals: null,
    };
    const says = (from: number | null, fewer: number | null = null) => {
      const one = {
        ...planet,
        land_from_signals: from,
        chance_with_one_fewer: fewer,
      };
      return [whatToCheck(one), whatSignalsSay(one)];
    };
    // Under carbon dioxide-rich air one is enough, and the page said two.
    expect(says(1)).toEqual([
      'land if it has life.',
      '1 is enough: Stratum is nearly always there. With none, move on.',
    ]);
    expect(says(2, 0.49)).toEqual([
      'land if it has 2 or more life signals.',
      'With 2 or more Stratum is very likely there. With 1 the chance is 49%. With none, move on.',
    ]);
    expect(says(4, 0.25)).toEqual([
      'land if it has 4 or more life signals.',
      'With 4 or more Stratum is very likely there. With 3 the chance is 25%, and with fewer it is less.',
    ]);
    // A list from before the site said it, and air where only a map can tell.
    const onAMap = 'if it has life, map it, and land for Stratum.';
    expect(says(null)).toEqual([onAMap, null]);
    const wet = { ...planet, atmosphere: 'Thin Water', land_from_signals: 7 };
    expect([whatToCheck(wet), whatSignalsSay(wet)]).toEqual([onAMap, null]);
  });

  it('says to land where one signal was counted and that is enough', () => {
    const [target] = FIRST.targets;
    const counted = (chance: number): ExobiologyTarget => ({
      ...target,
      landing: 'yes',
      biological_signals: 1,
      finds: [{ ...target.finds[0], basis: 'signals', chance }],
    });
    expect(whatToCheck(counted(0.99))).toBe('land. It has 1 life signal.');
    expect(whatToCheck(counted(0.49))).toBe('map it, and land for Stratum.');
  });

  it('shuts on Escape and gives the focus back', async () => {
    await openAndSearch();
    const button = screen.getAllByTestId('exo-open')[0];
    button.focus();
    await fireEvent.click(button);
    await screen.findByTestId('exo-panel');
    await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('exo-panel')).toBeNull());
    expect(button).toHaveFocus();
  });

  it('can be marked from its panel, which then shuts', async () => {
    const panel = await openFirst();
    await fireEvent.click(within(panel).getByRole('button', { name: 'Done' }));
    expect(screen.queryByTestId('exo-panel')).toBeNull();
    // The other planets of the system are still to do.
    expect(kept().marks).toEqual({ [TARGET.body_id]: 'done' });
    expect(rowOf(FIRST)).toHaveTextContent('2 planets');
  });

  it('has nothing axe finds wrong, list and panel', async () => {
    await openFirst();
    expect(await axe.run(document.body)).toHaveProperty('violations', []);
  }, 20_000);
});

describe('the words', () => {
  const as = (change: Partial<ExobiologyTarget>) => ({ ...MAPPED, ...change });

  const seen_at = '2026-12-20T10:00:00Z';
  const free = (when: string, chance: number, visited_since = false) =>
    as({
      walked: { state: 'no', seen_at: when, visited_since },
      bonus: { chance, basis: 'not_walked_on' },
    });

  it('never calls a chance certain', () => {
    expect(MAPPED.finds[0].chance).toBe(1);
    expect(chanceText(MAPPED.finds[0])).toBe('99%');
    expect(percent(0.21)).toBe('21%');
  });

  it('is plain about whether anyone has walked there', () => {
    expect(new Set(PLANETS.map((one) => one.walked.state))).toEqual(
      new Set(['unknown']),
    );
    const walked = as({
      walked: { state: 'yes', seen_at },
      bonus: { chance: 0.25, basis: 'walked_on' },
    });
    expect(bonusBadge(walked, NOW)).toEqual({
      text: '5 x pay: probably gone',
      tone: 'poor',
    });
    expect(bonusReason(walked)).toBe(
      'Someone has walked here, seen 20 December 2026. The bonus goes to the first to sell, so it may still be there: about 1 time in 4.',
    );
    expect(bonusBadge(free(seen_at, 0.999), NOW)).toEqual({
      text: '5 x pay: nobody had walked here 2 days ago',
      tone: 'good',
    });
    // Last night is not today, the next morning.
    const evening = new Date(2026, 11, 26, 21, 30).toISOString();
    expect(
      bonusBadge(free(evening, 0.999), new Date(2026, 11, 27, 9)).text,
    ).toBe('5 x pay: nobody had walked here yesterday');
    expect(bonusReason(free(seen_at, 0.999))).toContain(
      'Nobody had walked here on 20 December 2026. That counts for a little less each day',
    );
    expect(bonusBadge(free('2026-03-01T10:00:00Z', 0.86), NOW)).toEqual({
      text: '5 x pay: nobody had walked here in March 2026',
      tone: 'fair',
    });
    // Someone mapped it since: no longer said, but reckoned.
    const since = free(seen_at, 0.692, true);
    expect(bonusBadge(since, NOW)).toEqual({
      text: '5 x pay: maybe',
      tone: 'fair',
    });
    expect(bonusReason(since)).toContain('logged life here since');
    // Under the fold the sentence stands alone: it names what it is about.
    expect(bonusReasonParts(free(seen_at, 0.999))).toEqual({
      short: 'Nobody had walked here on 20 December 2026.',
      more: 'That counts for a little less each day, for two years.',
      alone:
        'A record that nobody had walked here counts for a little less each day, for two years.',
    });
    expect(bonusReasonParts(since).alone).toBe(
      'Someone has mapped this planet or logged life on it since the record that nobody had walked here, so it counts like a planet with no record.',
    );
    const { more, alone } = bonusReasonParts(walked);
    expect(alone).toBe(more);
  });

  it('gives what is known of a planet as the reason for the odds, with the count behind them', () => {
    const odds = (basis: ExobiologyTarget['bonus']['basis']) =>
      bonusReason(
        as({
          bonus: { chance: 0.52, basis, measured_walked: 31, measured: 48 },
        }),
      );
    expect(odds('mapped')).toBe(
      'An estimate: ED-Finder has no record of who has walked here. The game says someone has mapped this planet. Of 48 planets like this one, 31 had been walked on.',
    );
    for (const one of ['signals', 'recent_upload', 'nothing_recent'] as const)
      expect(odds(one)).not.toContain('mapped');
  });

  it('says how near people live, and how many like it had been walked on', () => {
    const said = (more: Partial<ExobiologyTarget['bonus']>) =>
      bonusReason(
        as({ bonus: { chance: 0.5, basis: 'nothing_recent', ...more } }),
      ).replace(/^.* in two years\. /u, '');
    // Reckoned from all that was counted.
    expect(said({ walked_share: 0.6 })).toBe(
      'Of planets like this one, about 6 in 10 had been walked on.',
    );
    expect(said({ people_ly: 12.4, walked_share: 0.65 })).toBe(
      'The nearest people live 12 ly away. Of planets like this one that far from people, about 7 in 10 had been walked on.',
    );
    expect(said({ people_ly: 3118.4, walked_share: 0.1 })).toBe(
      'The nearest people live 3,118 ly away. Of planets like this one that far from people, about 1 in 10 had been walked on.',
    );
    expect(said({ walked_share: 0.95 })).toContain('more than 9 in 10');
    expect(said({ walked_share: 0.9 })).toContain('about 9 in 10');
    expect(said({ walked_share: 0.02 })).toContain('about 1 in 10');
    // Counted by its sign alone, with the distance reckoned in where it is known.
    const counted = { measured_walked: 18, measured: 34 };
    expect(said(counted)).toBe(
      'Of 34 planets like this one, 18 had been walked on.',
    );
    expect(said({ ...counted, people_ly: 12.4, walked_share: 0.71 })).toBe(
      'Of 34 planets like this one, 18 had been walked on. The nearest people live 12 ly away. That makes it about 7 in 10 walked on here.',
    );
  });

  it('says of ten planets like it how many nobody has walked on', () => {
    const share = (walked_share: number | undefined, chance = 0.5) =>
      as({ bonus: { basis: 'signals', chance, walked_share } });
    // The two halves of one sentence never come to more than ten.
    for (const walked of [0.1, 0.15, 0.35, 0.5, 0.65, 0.95]) {
      const said = bonusReason(share(walked));
      const [, more, ten] = /(more than|about) (\d) in 10/u.exec(said)!;
      expect(notWalkedOn(share(walked)) + Number(ten)).toBe(10);
      expect(more === 'more than').toBe(walked > 0.9);
    }
    // Where only its sign was counted, by the odds of the bonus.
    expect(notWalkedOn(share(undefined, 0.25))).toBe(1);
    expect(notWalkedOn(share(undefined, 0.625))).toBe(5);
    expect(notWalkedOn(share(undefined, 1))).toBe(9);
    const tone = (walked: number) => bonusBadge(share(walked), NOW).tone;
    expect([0.1, 0.2, 0.3, 0.6, 0.7].map(tone)).toEqual([
      'good',
      'good',
      'fair',
      'fair',
      'poor',
    ]);
    // In a word or two; how many of ten is in the tip.
    const words = (walked: number) => bonusBadge(share(walked), NOW).text;
    expect([0.2, 0.3, 0.6, 0.7].map(words)).toEqual([
      '5 x pay: likely',
      '5 x pay: maybe',
      '5 x pay: maybe',
      '5 x pay: unlikely',
    ]);
  });

  it('says it once where it is the same for all of them', async () => {
    const [stop] = real.stops;
    expect(sameForAll(stop.targets, NOW)).toBe('5 x pay: likely');
    expect(sameForAll(stop.targets.slice(0, 2), NOW)).toBeNull();
    expect(sameForAll(PLANETS, NOW)).toBeNull();
    const walked = as({ walked: { state: 'yes', seen_at } });
    expect(sameForAll([walked, walked, walked], NOW)).toBeNull();
    asked.mockResolvedValue({ ...real, stops: [stop], total_stops: 1 });
    await openAndSearch();
    expect(screen.getByTestId('exo-same-bonus')).toHaveTextContent(
      '5 x pay: likely, for each of these',
    );
    expect(rowsShown()[0]).not.toHaveTextContent('5 x pay');
  });

  it('says where to look for Fumerola: at the vents, if the planet has any', async () => {
    const steps = async (geological_signals: number | null) => {
      const stop = CAN_GROW;
      asked.mockResolvedValue({
        ...all,
        stops: [
          {
            ...stop,
            targets: stop.targets.map((one) => ({
              ...one,
              geological_signals,
            })),
          },
        ],
      });
      await openAndSearch();
      await fireEvent.click(screen.getAllByTestId('exo-open')[0]);
      const said = screen.getByTestId('exo-vents').textContent;
      cleanup();
      return said?.replace(/\s+/gu, ' ').trim();
    };
    expect(await steps(3)).toBe(
      "Fumerola grows on fumaroles: land at one of the planet's geological sites, where the vents are. Not every vent has it.",
    );
    expect(await steps(null)).toBe(await steps(3));
    expect(await steps(0)).toBe(
      'No geological signals were counted here, and Fumerola grows on fumaroles, the vents at such a site. So do not expect it.',
    );
    const [target] = CAN_GROW.targets;
    expect(whatToCheck({ ...target, geological_signals: 0 })).toBe(
      'map it, and land for Fumerola.',
    );
  });

  it('gives no such place for the species that have none', async () => {
    await openAndSearch();
    await fireEvent.click(screen.getAllByTestId('exo-open')[0]);
    expect(screen.getByTestId('exo-checklist')).toBeVisible();
    expect(screen.queryByTestId('exo-vents')).toBeNull();
  });

  it('says what "probably gone" means only where the site keeps a record of it', async () => {
    for (const walks_recorded of [false, true]) {
      asked.mockResolvedValue({ ...real, walks_recorded });
      await openAndSearch();
      await fireEvent.click(screen.getByRole('button', { name: '5 x pay' }));
      expect(screen.getByRole('tooltip')).toHaveTextContent(
        'Likely: of ten planets like this one, eight or more have not been walked on.',
      );
      expect(
        screen.queryAllByRole('button', { name: '5 x pay: probably gone' }),
      ).toHaveLength(walks_recorded ? 1 : 0);
      cleanup();
    }
  });

  it('says how often a Stratum on a map is the one that is looked for', () => {
    const [{ targets, evidence }] = (recordedCucumisis as ExobiologyTargets)
      .stops;
    const [target] = targets;
    const find = target.finds.find((one) => one.name === 'Stratum Cucumisis')!;
    expect(evidence).toBe('known');
    expect(chanceText(find)).toBe('53%');
    expect(chanceReason(target, find)).toBe(
      'A map of this planet lists Stratum. Where players logged a Stratum on planets of this kind, it was this one 53% of the time.',
    );
  });

  it('gives each kind of evidence its own reason and its own check', () => {
    const said = new Map(
      [...real.stops, ...all.stops]
        .flatMap((stop) => stop.targets)
        .map((one) => [
          `${one.finds[0].name} ${one.finds[0].basis} ${one.biological_signals}`,
          [chanceReason(one, one.finds[0]), whatToCheck(one)],
        ]),
    );
    const [mapped, checkMapped] = said.get('Stratum Tectonicas genus_list 5')!;
    expect(mapped).toContain('A map of this planet lists Stratum.');
    expect(checkMapped).toBe('land. Stratum is on its map.');
    const [single, checkSingle] = said.get('Stratum Tectonicas signals 1')!;
    expect(single).toContain('1 life signal.');
    expect(checkSingle).toBe('map it, and land for Stratum.');
    const [two, checkTwo] = said.get('Stratum Tectonicas signals 2')!;
    expect(two).toContain('2 life signals');
    expect(checkTwo).toBe('land. It has 2 life signals.');
    // Under water vapour it takes far more signals, and then a map.
    const inWater = as({
      biological_signals: 6,
      atmosphere: 'Thin Water',
      finds: [{ ...PLANETS[0].finds[0], basis: 'signals', chance: 0.18 }],
    });
    expect(chanceReason(inWater, inWater.finds[0])).toBe(
      'It has 6 life signals. Of planets as warm as this, with that many and the same air, 18% have it.',
    );
    expect(whatToCheck(inWater)).toBe('map it, and land for Stratum.');
    expect(
      whatToCheck({
        ...inWater,
        biological_signals: null,
        landing: 'yes',
      }),
    ).toBe('if it has life, map it, and land for Stratum.');
    expect(said.get('Stratum Tectonicas gravity null')![0]).toContain(
      'Nobody has told of any life here.',
    );
    const [target] = CAN_GROW.targets;
    expect(chanceReason(target, target.finds[0])).toContain(
      'Players have found it on 2,208 planets of this kind.',
    );
    expect(whatToCheck(target)).toBe(
      'map it, and land at a geological site for Fumerola.',
    );
    expect(whatToCheck({ ...target, biological_signals: null })).toBe(
      'if it has life, map it, and land at a geological site for Fumerola.',
    );
    const logged = as({
      finds: [{ ...MAPPED.finds[0], basis: 'seen', seen_at }],
    });
    expect(chanceText(logged.finds[0])).toBe('Seen there');
    expect(chanceReason(logged, logged.finds[0])).toBe(
      'A player logged it here on 20 December 2026.',
    );
    expect(whatToCheck(logged)).toBe(
      'land. Stratum Tectonicas was seen there.',
    );
  });

  it('says what the star means', () => {
    expect(
      starReason(as({ star: { state: 'unknown', star_class: null } })),
    ).toContain('Not known');
    expect(
      starReason(as({ star: { state: 'unknown', star_class: 'G or K' } })),
    ).toContain('cannot tell');
    expect(
      starReason(as({ star: { state: 'blocked', star_class: 'G' } })),
    ).toContain('seen here all the same');
  });

  it('gives small things their plain form', () => {
    expect(shortBody(MAPPED, MAPPED_STOP.system.name)).toBe('A 5');
    expect(jumpRange(' 30 ')).toBe(30);
    expect(jumpRange('30ly')).toBeNull();
    expect(searchedLine(real)).toBeNull();
    expect(totalLine({ ...real, total: 200, total_stops: 90 })).toBe(
      '200 planets in 90 systems within 50 ly of Eta Carinae, the best 14 listed',
    );
    const now = NOW;
    expect(
      lastSeenLine(
        { seen_at: '2026-12-22T09:00:00Z', source: 'construction_site' },
        now.valueOf(),
      ),
    ).toBe('The last construction site you docked at, 3 hours ago.');
    expect(
      lastSeenLine(
        { seen_at: '2026-12-22T11:51:00Z', source: 'plugin' },
        now.valueOf(),
      ),
    ).toBe('From the plugin, 9 minutes ago.');
  });
});

describe('the figures', () => {
  const everything = (answer: ExobiologyTargets) =>
    answer.stops.map((stop) => ({ stop, open: stop.targets }));

  it('says what a stop pays on average, and with the bonus what its planets say together', () => {
    for (const stop of [...real.stops, ...all.stops]) {
      const words = payInWords(stop, stop.targets);
      const [, average, all] = words.match(
        /^(\d+) M on average, (\d+) M with the bonus if all of it is there$/u,
      )!;
      expect(Number(average)).toBe(Math.round(stop.pay_cr / 1e6));
      // The second figure of each planet's own line, which EDMC has too.
      const own = stop.targets.map((planet) =>
        Number(planetPay(planet).match(/([\d.]+) M with the bonus$/u)![1]),
      );
      const sum = own.reduce((one, other) => one + other, 0);
      expect(Math.abs(Number(all) - sum), words).toBeLessThanOrEqual(
        own.length,
      );
    }
    // Where no chance is known there is no average.
    expect(payInWords(CAN_GROW, CAN_GROW.targets)).toMatch(
      /^\d+ M with the bonus if all of it is there$/u,
    );
  });

  it('says what a planet pays as one pair of figures, the same as in EDMC', () => {
    const named = (name: string) =>
      [...real.stops, ...all.stops]
        .flatMap(({ targets }) => targets)
        .find((one) => one.body_name === name)!;
    for (const [name, words] of [
      // Its two signals can be one sum only.
      ['Bleia Eork XF-L d9-8 B 6', '21 M, or 104 M with the bonus'],
      ['Stock 14 Sector RJ-P b6-1 A 4', '27 M, or 133 M with the bonus'],
      // One signal, which may be Stratum Tectonicas or a Bacterium.
      [
        'NGC 3324 Sector WP-F c11-4 2',
        '1.7 to 19 M, or 8.5 to 95 M with the bonus',
      ],
      // Few planets like it had what is looked for: it can still be there.
      [
        'NGC 3324 Sector WZ-P d5-21 A 3',
        '1.7 to 19 M, or 8.5 to 95 M with the bonus',
      ],
      // Nobody has counted its life: what is looked for.
      ['NGC 3324 Sector WU-F c11-1 A 4', '19 M, or 95 M with the bonus'],
    ])
      expect(planetPay(named(name)), name).toBe(words);
    // Two kinds are looked for, and not counted: the surest alone, up to both.
    const two = named('Stock 14 Sector MS-T c3-0 1 c a');
    expect(planetPay({ ...two, all_life: null })).toBe(
      '16 to 29 M, or 81 to 146 M with the bonus',
    );
  });

  it('says how far out a planet is where that is far', () => {
    const FAR = PLANETS.find(
      (one) => one.body_name === 'NGC 3324 Sector YU-P d5-18 D 4',
    )!;
    expect(farOut(FAR)).toBe('37,885 ls from the star');
    expect(farOut({ ...FAR, distance_to_arrival_ls: 9_000 })).toBe(null);
    // What it says there, and what the site adds for the flight, begin at the same distance.
    for (const one of PLANETS) expect(!!one.far_minutes).toBe(!!farOut(one));
    expect(farOut({ ...FAR, distance_to_arrival_ls: null })).toBeNull();
  });

  it('says that it was seen there, and not the chance on the planet beside it', () => {
    const low = PLANETS.find((one) => one.finds[0].chance === 0.15)!;
    const as = (find: Partial<(typeof low.finds)[0]>) => ({
      ...low,
      finds: [{ ...low.finds[0], ...find }],
    });
    const seen = as({ basis: 'seen', chance: 1 });
    const onMap = as({ basis: 'genus_list', chance: null });
    const canGrow = as({ basis: 'signals', chance: null });
    expect(bestChance([low, seen])).toBeNull();
    expect(surest([low, seen])).toBe(seen);
    expect(surest([low, onMap, canGrow])).toBe(onMap);
    expect(surest([canGrow, low])).toBe(low);
    expect(surest([])).toBeNull();
  });

  it('takes the best chance that was measured, and none where none was', () => {
    expect(bestChance(FIRST.targets)).toMatchObject({ text: '69%' });
    const chances = PLANETS.map((one) => one.finds[0].chance ?? 0);
    expect(Math.min(...chances)).toBeLessThan(0.5);
    expect(bestChance(PLANETS)).toMatchObject({
      chance: Math.max(...chances),
    });
    expect(bestChance(CAN_GROW.targets)).toBeNull();
    expect(bestChance([])).toBeNull();
  });

  it('names the stops that lead the rest', () => {
    expect(
      leadingStops(everything(all)).map(({ what, figure }) => [what, figure]),
    ).toEqual([
      ['Pays most', '172 M'],
      ['Best chance', '99%'],
      ['Nearest', '15.1 ly'],
    ]);
    expect(leadingStops(everything(all).slice(0, 2))).toEqual([]);
  });

  it('opens one of them, with its card marked, from beside the list', async () => {
    await openAndSearch();
    const [lead] = leadingStops(everything(real));
    await fireEvent.click(
      screen.getByRole('button', {
        name: `${lead.what} ${lead.name} ${lead.figure}`,
      }),
    );
    expect(await screen.findByTestId('exo-panel')).toHaveTextContent(lead.name);
    expect(
      rowsShown().find((row) => row.classList.contains('picked')),
    ).toHaveTextContent(lead.name);
  });

  it('says why the next stop is next, in one press', async () => {
    await openAndSearch();
    await fireEvent.click(
      screen.getByRole('button', { name: 'Why this one?' }),
    );
    expect(await screen.findByTestId('exo-panel')).toHaveTextContent(
      FIRST.targets[0].body_name,
    );
  });
});

describe('planets the member has sampled already', () => {
  const WHEN = '2026-12-18T20:05:00Z';
  /** The recorded answer, as it is for a member who has sampled ``these``. */
  const withSampled = (...these: string[]): ExobiologyTargets => ({
    ...real,
    total: real.total - these.length,
    stops: real.stops.map((stop) => ({
      ...stop,
      targets: stop.targets.map((target) =>
        these.includes(target.body_id)
          ? {
              ...target,
              sampled_at: WHEN,
              finds: target.finds.map((find) => ({
                ...find,
                sampled_at: WHEN,
              })),
            }
          : target,
      ),
    })),
  });
  const alone = real.stops.find((stop) => stop.targets.length === 1)!;
  const box = () => screen.queryByRole('checkbox', { name: /^Show the/u });

  it('leaves them out, and shows them with the day when asked', async () => {
    asked.mockResolvedValue(withSampled(FIRST.targets[0].body_id));
    await openAndSearch();
    const planet = FIRST.targets[0].body_name.slice(
      FIRST.system.name.length + 1,
    );
    const name = `Planet ${planet}, ${FIRST.system.name}: why this one`;
    expect(screen.queryByRole('button', { name })).toBeNull();
    const row = rowOf(FIRST);
    expect(row).toHaveTextContent('2 planets on one trip');
    // The trip's own worth is the site's, so its pay an hour still stands.
    expect(row).toHaveTextContent('an hour');
    expect(screen.getByTestId('exo-next')).not.toHaveTextContent(
      `Planet ${planet}:`,
    );
    await fireEvent.click(screen.getByLabelText('Show the 1 you have sampled'));
    expect(screen.getByTestId('exo-sampled')).toHaveTextContent(
      'you sampled it on 18 December 2026',
    );
    // How likely it is, and the odds of the bonus, are no use to them now.
    const line = screen
      .getByRole('button', { name })
      .closest('[data-testid=exo-planet]')!;
    expect(line).not.toHaveTextContent(/%|Bonus/u);
    await fireEvent.click(screen.getByRole('button', { name }));
    const panel = within(screen.getByTestId('exo-panel'));
    expect(panel.getByText(/Nothing is left for you to sample/u)).toBeVisible();
    expect(panel.queryByTestId('exo-checklist')).toBeNull();
    expect(panel.queryByRole('button', { name: 'Done' })).toBeNull();
  });

  it('says a system is sampled, with nothing to put back', async () => {
    asked.mockResolvedValue(withSampled(alone.targets[0].body_id));
    await openAndSearch();
    await fireEvent.click(box()!);
    const row = rowsShown().find((one) =>
      one.textContent?.includes(alone.system.name),
    )!;
    expect(row).toHaveTextContent('Sampled');
    expect(within(row).queryByRole('button', { name: /Put/u })).toBeNull();
  });

  it('counts what is marked and what is sampled together', async () => {
    asked.mockResolvedValue(withSampled(alone.targets[0].body_id));
    await openAndSearch();
    await fireEvent.click(
      screen.getByRole('button', { name: `Skip ${SECOND.system.name}` }),
    );
    expect(box()).toHaveAccessibleName(
      `Show the ${SECOND.targets.length + 1} you marked or have sampled`,
    );
  });

  it('says so when nothing is left near', async () => {
    asked.mockResolvedValue({
      ...withSampled(...PLANETS.map((target) => target.body_id)),
      total: 0,
      total_stops: 0,
    });
    await openAndSearchAllSampled();
    expect(screen.getByTestId('exo-total')).toHaveTextContent(
      'You have sampled every likely planet within 50 ly of Eta Carinae',
    );
    expect(screen.queryByTestId('exo-next')).toBeNull();
    expect(box()).toBeInTheDocument();
  });

  async function openAndSearchAllSampled(): Promise<void> {
    await open();
    await search();
    await screen.findByTestId('exo-total');
  }
});

const MEMBER = { account_id: 'me', commander_name: null, is_owner: false };
const signedIn = () =>
  session.set({ loading: false, authenticated: true, user: MEMBER });

describe('a page that knows where they are', () => {
  const JUMP = { ly: 65.3, at: '2026-12-03T10:00:00Z' };
  const hoursAgo = (hours: number) =>
    new Date(Date.now() - hours * 3_600_000).toISOString();
  const seenLately = {
    ...SEEN,
    seen_at: hoursAgo(20),
    longest_jump: JUMP,
  };

  it('looks for targets by itself, once, and not again on coming back', async () => {
    signedIn();
    lastSeen.mockResolvedValue(seenLately);
    await open();
    expect(await screen.findByTestId('exo-table')).toBeVisible();
    expect(asked.mock.calls.map(([search]) => search)).toEqual([
      {
        system: real.start.id64,
        radiusLy: 50,
        jumpRangeLy: 65.3,
        species: 'high-value',
      },
    ]);
    // Nobody pressed anything, so the keyboard stays where it was.
    expect(document.body).toHaveFocus();
    cleanup();
    await open();
    expect(await screen.findByTestId('exo-table')).toBeVisible();
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('does not look by itself for a member who went straight to another view, and does when they come to Targets', async () => {
    signedIn();
    lastSeen.mockResolvedValue(seenLately);
    const { rerender } = render(ExobiologyBoard, { shown: false });
    // Where they are is known, and filled in: nothing is searched from it.
    await waitFor(() =>
      expect(screen.getByLabelText('Where you are')).toHaveValue(
        real.start.name,
      ),
    );
    await new Promise((later) => setTimeout(later, 50));
    expect(asked).not.toHaveBeenCalled();
    await rerender({ shown: true });
    expect(await screen.findByTestId('exo-table')).toBeVisible();
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('has that first search as one line from the moment it opens: nothing jumps on a phone', async () => {
    signedIn();
    lastSeen.mockResolvedValue(seenLately);
    let reply: (answer: ExobiologyTargets) => void = () => {};
    asked.mockReturnValue(new Promise((done) => (reply = done)));
    await open();
    const line = await screen.findByTestId('searched-for');
    const said = 'Near Eta Carinae, 50 ly, ';
    expect(line).toHaveTextContent(`${said}All high-value species`);
    expect(screen.getByTestId('exo-loading')).toBeVisible();
    expect(line.parentElement).toHaveClass('folded');
    reply(real);
    await screen.findByTestId('exo-table');
    expect(line).toHaveTextContent(said);
    expect(line.parentElement).toHaveClass('folded');
    expect(document.body).toHaveFocus();
    // An answer that does not come leaves the search to be tried again.
    cleanup();
    forgetSearch();
    asked.mockRejectedValue(new ApiError(503, '', null));
    await open();
    await screen.findByTestId('exo-problem');
    expect(screen.queryByTestId('searched-for')).toBeNull();
  });

  it('asks once even where the answer did not come', async () => {
    signedIn();
    lastSeen.mockResolvedValue(seenLately);
    asked.mockRejectedValue(new ApiError(503, '', null));
    await open();
    await screen.findByTestId('exo-problem');
    cleanup();
    await open();
    expect(await screen.findByTestId('exo-before')).toBeVisible();
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['they were seen there more than a day ago', { seen_at: hoursAgo(25) }],
    ['nothing says how far they jump', { longest_jump: null }],
    ['nobody knows where they are', { system: null, seen_at: null }],
  ])('waits to be asked where %s', async (_, change) => {
    lastSeen.mockResolvedValue({ ...seenLately, ...change });
    await open();
    expect(await screen.findByTestId('exo-before')).toBeVisible();
    expect(asked).not.toHaveBeenCalled();
  });

  it('goes by a jump range that was typed', async () => {
    localStorage.setItem(
      PERSISTENCE_KEYS.exobiology,
      JSON.stringify({ jumpRange: '40', distance: 25, marks: {} }),
    );
    lastSeen.mockResolvedValue({ ...seenLately, longest_jump: null });
    await open();
    await screen.findByTestId('exo-table');
    expect(asked.mock.calls[0][0]).toMatchObject({
      jumpRangeLy: 40,
      radiusLy: 25,
    });
  });
});

describe('the jump range, filled in', () => {
  const JUMP = { ly: 65.3, at: '2026-12-03T10:00:00Z' };
  const box = () => screen.getByLabelText('Jump range, ly');

  it('is the longest jump lately, and is not kept as if it was typed', async () => {
    lastSeen.mockResolvedValue({ ...SEEN, longest_jump: JUMP });
    await open();
    await waitFor(() => expect(box()).toHaveValue('65.3'));
    expect(box()).toHaveAccessibleDescription(
      'Your longest jump lately, on 3 December 2026',
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Find targets' }));
    await screen.findByTestId('exo-table');
    expect(asked.mock.calls[0][0].jumpRangeLy).toBe(65.3);
    expect(kept().jumpRange).toBe('');
  });

  it('gives way to what was typed, and can still be had', async () => {
    localStorage.setItem(
      PERSISTENCE_KEYS.exobiology,
      JSON.stringify({ jumpRange: '40', distance: 50, marks: {} }),
    );
    lastSeen.mockResolvedValue({ ...SEEN, longest_jump: JUMP });
    await open();
    await screen.findByText(/Your longest jump lately was 65.3 ly/u);
    expect(box()).toHaveValue('40');
    await fireEvent.click(screen.getByRole('button', { name: 'Use it' }));
    expect(box()).toHaveValue('65.3');
  });

  it('is empty where the journals have no jump', async () => {
    await open();
    expect(box()).toHaveValue('');
    expect(screen.queryByText(/longest jump/u)).toBeNull();
  });
});

describe('into a planned trip', () => {
  const member = () =>
    session.set({
      loading: false,
      authenticated: true,
      user: { account_id: 'me', commander_name: null, is_owner: false },
    });
  beforeEach(() => {
    theTrips.clear();
    member();
  });

  it('goes one target, with the planets still to land on as its words', async () => {
    await openAndSearch();
    const row = rowsShown()[0];
    await fireEvent.click(
      within(row).getByRole('button', {
        name: `Add to trip: ${FIRST.system.name}`,
      }),
    );
    await waitFor(() =>
      expect(row).toHaveTextContent(/Added to Exobiology, \d+ \p{L}+\./u),
    );
    const [stop] = theTrips.kept[0].stops;
    expect(stop).toMatchObject({
      system_id64: FIRST.system.id64,
      system: FIRST.system.name,
    });
    for (const planet of FIRST.targets)
      expect(stop.words).toContain(shortBody(planet, FIRST.system.name));
    // Their own note on the system comes along behind them.
    expect(stop.words).toMatch(
      /^Stratum Tectonicas on .+, \d+ M on average, \d+ M with the bonus if all of it is there · Land by the ridge$/u,
    );
  });

  it('go all that are on the screen, or the ten of the good order in it', async () => {
    asked.mockResolvedValue(many);
    await openAndSearch();
    await fireEvent.click(
      screen.getByRole('button', { name: `Add these ${FIRST_ROWS} to trip` }),
    );
    await waitFor(() =>
      expect(theTrips.systems).toEqual(
        many.stops.slice(0, FIRST_ROWS).map((stop) => stop.system.name),
      ),
    );
    await fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(theTrips.kept).toEqual([]));
    await fireEvent.click(screen.getByTestId('exo-order'));
    await fireEvent.click(
      screen.getByRole('button', { name: 'Add these 10 to trip' }),
    );
    const order = inGoodOrder(
      many,
      many.stops.map((stop) => stop.system.id64),
    )!;
    await waitFor(() =>
      expect(theTrips.kept[0]?.stops.map((stop) => stop.system_id64)).toEqual(
        order.systems,
      ),
    );
  });
});

describe('the list in a good order', () => {
  const names = () =>
    rowsShown().map((row) => within(row).getByRole('heading').textContent);
  const wanted = inGoodOrder(
    real,
    real.stops.map((stop) => stop.system.id64),
  )!;
  const nameOf = (id64: string) =>
    real.stops.find((stop) => stop.system.id64 === id64)!.system.name;

  it('puts the first ten in it, says the jumps saved, and goes back', async () => {
    await openAndSearch();
    const before = names();
    expect(before).toEqual(real.stops.map((stop) => stop.system.name));
    await fireEvent.click(
      screen.getByRole('button', { name: 'First 10 with the fewest jumps' }),
    );
    expect(names().slice(0, 10)).toEqual(wanted.systems.map(nameOf));
    // The others stay where they were.
    expect(names().slice(10)).toEqual(before.slice(10));
    expect(screen.getByTestId('exo-order-said')).toHaveTextContent(
      `10 stops, ${wanted.after} jumps`,
    );
    expect(screen.getAllByTestId('exo-trip')[0]).toHaveTextContent(
      `from ${real.start.name}`,
    );
    expect(screen.getAllByTestId('exo-trip')[1]).toHaveTextContent(
      'from the stop before',
    );
    // The next stop is the first of them.
    expect(screen.getByTestId('exo-next')).toHaveTextContent(
      nameOf(wanted.systems[0]),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Back to the best first' }),
    );
    expect(names()).toEqual(before);
    expect(screen.getByTestId('exo-order-said')).toBeEmptyDOMElement();
  });

  it('keeps the order as stops are done, and leaves one skipped off the way', async () => {
    await openAndSearch();
    await fireEvent.click(screen.getByTestId('exo-order'));
    const [first, second, third] = wanted.systems.map(nameOf);
    await fireEvent.click(
      screen.getByRole('button', { name: `Done with ${first}` }),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: `Skip ${second}` }),
    );
    expect(names()[0]).toBe(third);
    const [one, , three] = wanted.systems.map((id64) => real.places[id64]);
    const ly = Math.hypot(one.x - three.x, one.y - three.y, one.z - three.z);
    expect(screen.getAllByTestId('exo-trip')[0]).toHaveTextContent(
      `${lightYears(ly)} from the stop before`,
    );
  });

  it('is not offered for two', async () => {
    asked.mockResolvedValue({ ...real, stops: real.stops.slice(0, 2) });
    await openAndSearch();
    expect(screen.queryByTestId('exo-order')).toBeNull();
  });
});

describe('the list on the map', () => {
  it.each([
    [false, [true, true, false]],
    [true, [true, true, true]],
  ])(
    'says what is worth a landing first; of a search for what is new (%s) that is all of it',
    async (only_new, landed) => {
      signedIn();
      // The last planet CHANGED to one where most likely nothing is found.
      asked.mockResolvedValue({
        ...real,
        only_new,
        stops: [
          {
            ...FIRST,
            targets: FIRST.targets.map((one, n) => ({
              ...one,
              kinds: one.kinds.map((kind) => ({
                ...kind,
                chance: n === 2 ? 0.05 : kind.chance,
              })),
            })),
          },
        ],
      });
      await openAndSearch();
      const link = screen.getByRole('link', { name: 'Show on map' });
      link.addEventListener('click', (event) => event.preventDefault());
      await fireEvent.click(link);
      expect(
        keptTargets()!.shown.targets[0].stop!.planets.map(
          ({ worth_landing }) => worth_landing === true,
        ),
      ).toEqual(landed);
    },
  );

  it('is handed over as it stands, and is still there on coming back', async () => {
    signedIn();
    await openAndSearch();
    await fireEvent.click(
      screen.getByRole('button', { name: `Skip ${FIRST.system.name}` }),
    );
    const link = screen.getByRole('link', { name: 'Show on map' });
    expect(link).toHaveAttribute('href', '/map?buy=targets');
    link.addEventListener('click', (event) => event.preventDefault());
    await fireEvent.click(link);
    const { account, shown } = keptTargets()!;
    expect(account).toBe('me');
    expect(shown.targets).toHaveLength(real.stops.length - 1);
    expect(shown.targets[0]).toEqual({
      id64: SECOND.system.id64,
      name: SECOND.system.name,
      way: `${SECOND.jumps === 1 ? '1 jump' : `${SECOND.jumps} jumps`} · ${SECOND.distance_ly} ly`,
      what: expect.stringMatching(
        /^Stratum Tectonicas on .+, \d+ M on average, \d+ M with the bonus if all of it is there$/u,
      ),
      // The same in its parts, for the map's own view of it.
      stop: expect.objectContaining({
        id64: SECOND.system.id64,
        known: true,
        place: real.places[SECOND.system.id64],
        planets: SECOND.targets.map((one) =>
          expect.objectContaining({ id: one.body_id, worth_cr: one.pay_cr }),
        ),
      }),
    });
    cleanup();
    await open();
    expect(await screen.findByTestId('exo-table')).toBeVisible();
    expect(asked).toHaveBeenCalledTimes(1);
    // On a phone the search is one line again, so that the next target is where
    // it was left.
    expect(
      within(screen.getByTestId('searched-for')).getByRole('button', {
        name: 'Change',
      }),
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('is gone for somebody else, and after signing out', async () => {
    signedIn();
    await openAndSearch();
    cleanup();
    session.set({
      loading: false,
      authenticated: true,
      user: { ...MEMBER, account_id: 'you' },
    });
    await open();
    expect(screen.queryByTestId('exo-table')).toBeNull();
  });
});
