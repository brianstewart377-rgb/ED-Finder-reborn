// The Exobiology page goes along with the member: what it does as they fly, and
// whose place it goes by with two commanders. The answers are the ones of the
// site's own code for real systems (tests/test_exobiology.py holds the files to
// it); where the commanders are is made up.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import type { ExobiologyPlays, ExobiologyTargets } from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import { everySeen, whereNow } from '$lib/features/last-seen/last-seen';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import { pageStays, whosePlace } from '$lib/features/last-seen/whose-place';
import { commanderShown } from '$lib/persistence/stores';
import rules from '../../../../../api/src/edfinder_api/exobiology/rules.json';
import recordedElsewhere from '../../../../cypress/fixtures/journeys/exobiology-high-value.json';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import type BoardShown from './ExobiologyBoard.svelte';
import ExobiologyBoard from './ExobiologyBoardTestHost.svelte';
import { fromHere, MINUTES_PER_JUMP } from './from-here';
import { jumpsText } from './exobiology';
import { leg } from './good-order';
import { BY_ITSELF_EVERY_MS, forgetSearch } from './last-search';
import { nextTargets } from './next-targets';
import { isPoor } from './poor-ones';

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
/** The answer for another place, which has other systems on it. */
const elsewhere = recordedElsewhere as ExobiologyTargets;
const [FIRST, SECOND] = real.stops;
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const asked = vi.mocked(api.getExobiologyTargets);
const lastSeen = vi.mocked(api.getExobiologyLastSeen);
const NOON = Date.parse('2026-12-24T12:00:00Z');
const MINUTE = 60_000;
const JUMP = { ly: 30, at: '2026-12-24T10:00:00Z' };

type Where = { id64: string; name: string };
/** A system that is on no list, 6 ly from the start. */
const BETWEEN: Where = { id64: '4242', name: 'Between Stars' };
const places: ExobiologyTargets['places'] = {
  ...real.places,
  ...elsewhere.places,
  [BETWEEN.id64]: {
    ...real.places[real.start.id64],
    x: real.places[real.start.id64].x + 6,
  },
};
const seen = (system: Where, minutesAgo = 0, ly = JUMP.ly) => ({
  system,
  place: places[system.id64],
  seen_at: new Date(Date.now() - minutesAgo * MINUTE).toISOString(),
  source: 'plugin' as const,
  longest_jump: { ...JUMP, ly },
});
/** Two commanders, the one seen last first. */
function both(
  ...each: {
    who: 'One' | 'Two';
    at: Omit<ReturnType<typeof seen>, 'longest_jump'> & {
      longest_jump: typeof JUMP | null;
    };
    /** On which PC they play since when, or since when they do not. */
    plays?: ExobiologyPlays;
  }[]
) {
  const commanders = each.map(({ who, at, plays }) => ({
    ...at,
    plays,
    commander: `Test Commander ${who}`,
    journal_fid: who === 'One' ? 'F1' : 'F2',
  }));
  return { ...each[0].at, commanders };
}

const targets = () => asked.mock.calls.map(([search]) => search.system);
const box = () => screen.getByLabelText('Where you are');
const line = () => screen.getByTestId('exo-last-place');
const card = () => screen.getByTestId('exo-next');
const names = () =>
  screen
    .getAllByTestId('exo-row')
    .map((row) => within(row).getByRole('heading').textContent);

/** The large figure of each card: credits an hour, in millions. */
const hours = () =>
  screen
    .getAllByTestId('exo-row')
    .map((row) =>
      Number.parseInt(row.querySelector('.worth strong')!.textContent!, 10),
    );
const fallsFrom = (place: number) => {
  const shown = hours().slice(place);
  expect(shown.length).toBeGreaterThan(5);
  expect(shown).toEqual(shown.toSorted((one, other) => other - one));
};
const heading = (name: string) =>
  expect(screen.getByRole('heading', { name })).toBeVisible();

const choice = () => screen.getByTestId('whose-place');
const said = () =>
  within(choice())
    .getAllByRole('button')
    .map((one) => [one.textContent, one.getAttribute('aria-pressed')]);
const press = (name: RegExp) =>
  fireEvent.click(within(choice()).getByRole('button', { name }));

/** So many minutes later the site says that they have been seen. */
async function lookAgain(minutes = 1): Promise<void> {
  const before = lastSeen.mock.calls.length;
  vi.setSystemTime(Date.now() + minutes * MINUTE);
  fakeChanges.say('place');
  await waitFor(() =>
    expect(lastSeen.mock.calls.length).toBeGreaterThan(before),
  );
  // The answer has come, and what follows from it is on the page.
  await new Promise((done) => setTimeout(done, 0));
}
async function open(): Promise<void> {
  render(ExobiologyBoard);
  await screen.findByTestId('exo-table');
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOON, toFake: ['Date'] });
  localStorage.clear();
  commanderShown.hydrate();
  whosePlace.pick(null);
  theAccount.clear();
  fakeChanges.begin('me');
  forgetSearch();
  session.set({
    loading: false,
    authenticated: true,
    user: { account_id: 'me', commander_name: null, is_owner: false },
  });
  asked.mockReset().mockImplementation(async ({ system }) =>
    system === real.start.id64
      ? real
      : {
          ...elsewhere,
          start: { id64: system, name: 'Somewhere' },
          jump_range_ly: 30,
        },
  );
  lastSeen.mockReset().mockResolvedValue(seen(real.start, 9));
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('measures from another place as the site does', () => {
  expect(MINUTES_PER_JUMP).toBe(rules.time.minutes_per_jump);
  // From where it was looked for, it is what the site said.
  const same = fromHere(real, {
    system: real.start,
    place: real.places[real.start.id64],
  });
  for (const [at, stop] of same.stops.entries()) {
    expect(stop.jumps).toBe(real.stops[at].jumps);
    expect(stop.distance_ly).toBeCloseTo(real.stops[at].distance_ly, 0);
    expect(stop.minutes).toBe(real.stops[at].minutes);
    expect(stop.cr_per_hour / real.stops[at].cr_per_hour).toBeCloseTo(1, 2);
  }
  // In one of its systems that one is no way at all, and takes less time.
  const there = fromHere(real, {
    system: FIRST.system,
    place: real.places[FIRST.system.id64],
  });
  expect(there.stops[0]).toMatchObject({ jumps: 0, distance_ly: 0 });
  expect(there.stops[0].minutes).toBeLessThan(FIRST.minutes);
  expect(there.stops.map((stop) => stop.system)).toEqual(
    real.stops.map((stop) => stop.system),
  );
  // It is not known where they are: as it was.
  expect(fromHere(real, { system: BETWEEN, place: null })).toBe(real);
});

it('looks again by itself while nothing on the list has been pressed, but not all the time', async () => {
  await open();
  expect(targets()).toEqual([real.start.id64]);
  expect(line()).toHaveTextContent('You are in Eta Carinae now.');
  // The same place again asks nothing.
  await lookAgain();
  expect(targets()).toHaveLength(1);
  // A minute is too soon for another search: the distances go along meanwhile.
  lastSeen.mockResolvedValue(seen(BETWEEN));
  await lookAgain(0.5);
  await waitFor(() =>
    expect(line()).toHaveTextContent(
      'You are in Between Stars now. Distances are from there.',
    ),
  );
  expect(targets()).toHaveLength(1);
  expect(box()).toHaveValue('Between Stars');
  const near = leg(places[BETWEEN.id64], places[FIRST.system.id64], 30);
  expect(card()).toHaveTextContent(
    `${jumpsText(near.jumps)} · ${Math.round(near.ly * 10) / 10} ly`,
  );
  // The old list stays until the new one is there.
  let reply: (found: ExobiologyTargets) => void = () => {};
  asked.mockReturnValueOnce(new Promise((done) => (reply = done)));
  await lookAgain(BY_ITSELF_EVERY_MS / MINUTE);
  await waitFor(() => expect(targets()).toEqual([real.start.id64, '4242']));
  expect(names()[0]).toBe(FIRST.system.name);
  expect(screen.queryByTestId('exo-loading')).toBeNull();
  reply({ ...elsewhere, start: BETWEEN });
  await waitFor(() => expect(names()[0]).toBe(elsewhere.stops[0].system.name));
  expect(line()).not.toHaveTextContent('Distances are from there');
});

it('keeps the list they fly along, measures from where they are, and looks from there when asked', async () => {
  await open();
  const before = names();
  await fireEvent.click(screen.getByTestId('exo-go'));
  // On the way, with time for more than one search.
  lastSeen.mockResolvedValue(seen(BETWEEN));
  await lookAgain(5);
  await waitFor(() => expect(line()).toHaveTextContent('Between Stars'));
  expect(names()).toEqual(before);
  // There: the first one is no way at all, and it is done.
  lastSeen.mockResolvedValue(seen(FIRST.system));
  await lookAgain(5);
  await waitFor(() => expect(card()).toHaveTextContent('You are here'));
  await fireEvent.click(screen.getByTestId('exo-go'));
  await screen.findByText(
    `Done with ${FIRST.system.name}. Copied ${SECOND.system.name}.`,
  );
  // The next one is as far as it is from there.
  const next = leg(places[FIRST.system.id64], places[SECOND.system.id64], 30);
  expect(card()).toHaveTextContent(
    `${next.jumps} ${next.jumps === 1 ? 'jump' : 'jumps'} · ${Math.round(next.ly * 10) / 10} ly`,
  );
  expect(names()).toEqual(expect.arrayContaining(before.slice(1)));
  expect(targets()).toHaveLength(1);
  expect((await axe.run(document.body)).violations).toEqual([]);
  // Only the key looks from where they are.
  await fireEvent.click(
    screen.getByRole('button', { name: 'Look from there' }),
  );
  await waitFor(() => expect(targets()).toHaveLength(2));
  expect(targets()[1]).toBe(FIRST.system.id64);
  await waitFor(() => expect(names()[0]).toBe(elsewhere.stops[0].system.name));
  expect(screen.queryByRole('button', { name: 'Look from there' })).toBeNull();
});

it('takes flying to one of the targets for using the list, though nothing was pressed', async () => {
  await open();
  lastSeen.mockResolvedValue(seen(FIRST.system));
  await lookAgain(5);
  await waitFor(() => expect(card()).toHaveTextContent('You are here'));
  // Its name is in the game already: nothing offers to copy it, the large key is
  // for when they are done there, and what lives there is one press away.
  expect(card()).not.toHaveTextContent('Next target');
  expect(card()).not.toHaveTextContent('Copy next target');
  expect(screen.getByTestId('exo-go')).toHaveTextContent(
    'Done here, copy the next',
  );
  expect(screen.getByTestId('exo-life-here')).toHaveAttribute(
    'href',
    `/system?system=${FIRST.system.id64}#life`,
  );
  expect((await axe.run(card())).violations).toEqual([]);
  lastSeen.mockResolvedValue(seen(BETWEEN));
  await lookAgain(5);
  await waitFor(() => expect(line()).toHaveTextContent('Between Stars'));
  // Gone on without sampling: it is the next target again, to copy.
  expect(card()).toHaveTextContent('Next target');
  expect(screen.getByTestId('exo-go')).toHaveTextContent('Copy next target');
  expect(screen.queryByTestId('exo-life-here')).toBeNull();
  expect(targets()).toHaveLength(1);
  // Also after a look at another page.
  cleanup();
  await open();
  await lookAgain(5);
  expect(targets()).toHaveLength(1);
});

it('leads with the system they are in, wherever it stands in the list, and then goes on from the best', async () => {
  await open();
  const before = names();
  const order = () => nextTargets.read().value?.stops.map(({ id64 }) => id64);
  const kept = order();
  const third = real.stops[2];
  lastSeen.mockResolvedValue(seen(third.system));
  await lookAgain(5);
  await waitFor(() => expect(card()).toHaveTextContent('You are here'));
  expect(
    within(card()).getByRole('heading', { name: third.system.name }),
  ).toBeVisible();
  // The list goes by what stands on its cards, which is from there now; and the
  // next one of the front page is the page's.
  expect(names()[0]).toBe(third.system.name);
  expect(names().toSorted()).toEqual(before.toSorted());
  // Two others are a little better from there, by less than 5%.
  fallsFrom(1);
  heading('Where you are first, then most credits an hour');
  expect(order()).not.toEqual(kept);
  expect(order()![0]).toBe(third.system.id64);
  const next = names()[1];
  await fireEvent.click(screen.getByTestId('exo-go'));
  await screen.findByText(`Done with ${third.system.name}. Copied ${next}.`);
  expect(card()).toHaveTextContent('Next target');
  expect(within(card()).getByRole('heading', { name: next! })).toBeVisible();
});

it('keeps the one they copied in front while they fly there, and says so', async () => {
  await open();
  const fourth = real.stops[3].system;
  const [best] = names();
  heading('Most credits an hour first');
  // Its name, from its own card further down. Nothing moves under the finger.
  const before = names();
  await fireEvent.click(
    screen.getByRole('button', { name: `Copy ${fourth.name}` }),
  );
  expect(names()).toEqual(before);
  lastSeen.mockResolvedValue(seen(BETWEEN));
  await lookAgain(5);
  await waitFor(() => expect(line()).toHaveTextContent('Between Stars'));
  heading('The one you copied first, then most credits an hour');
  expect(names()[0]).toBe(fourth.name);
  expect(card()).toHaveTextContent(fourth.name);
  fallsFrom(1);
  expect(targets()).toHaveLength(1);
  // Also after a look at another page.
  cleanup();
  await open();
  await waitFor(() => expect(names()[0]).toBe(fourth.name));
  // Skipped, it leads no more.
  await fireEvent.click(within(card()).getByRole('button', { name: 'Skip' }));
  heading('Most credits an hour first, from Between Stars');
  expect(names()[0]).toBe(best);
  fallsFrom(0);
});

it('does not stop them at one of the list where they would most likely find nothing', async () => {
  const poor = real.stops.find(({ targets }) => isPoor(targets))!;
  await open();
  lastSeen.mockResolvedValue(seen(poor.system));
  await lookAgain(5);
  await waitFor(() => expect(line()).toHaveTextContent(poor.system.name));
  expect(card()).toHaveTextContent('Next target');
  expect(card()).toHaveTextContent(FIRST.system.name);
});

it('does not take the list away that they began to use while it looked', async () => {
  await open();
  let reply: (found: ExobiologyTargets) => void = () => {};
  asked.mockReturnValueOnce(new Promise((done) => (reply = done)));
  lastSeen.mockResolvedValue(seen(BETWEEN));
  await lookAgain(5);
  await waitFor(() => expect(targets()).toHaveLength(2));
  await fireEvent.click(screen.getByTestId('exo-go'));
  reply(elsewhere);
  await screen.findByText(`Copied ${FIRST.system.name}.`);
  expect(names()[0]).toBe(FIRST.system.name);
});

it('leaves a start they typed alone', async () => {
  vi.mocked(api.autocompleteSystems).mockResolvedValue({
    results: [{ id64: parseId64('10477373803'), name: 'Sol' }],
  });
  await open();
  await fireEvent.input(box(), { target: { value: 'Sol' } });
  await fireEvent.click(await screen.findByRole('option', { name: 'Sol' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Find targets' }));
  await waitFor(() => expect(targets()).toHaveLength(2));
  await waitFor(() => expect(names()[0]).toBe(elsewhere.stops[0].system.name));
  const way = card().textContent;
  lastSeen.mockResolvedValue(seen(BETWEEN));
  await lookAgain(5);
  await lookAgain(5);
  expect(box()).toHaveValue('Sol');
  expect(targets()).toHaveLength(2);
  expect(card().textContent).toBe(way);
  expect(screen.queryByTestId('exo-last-place')).toBeNull();
});

it('goes by the commander seen last, says whose place it is, and lets them choose', async () => {
  lastSeen.mockResolvedValue(
    both(
      { who: 'One', at: seen(real.start, 9, 71.5) },
      { who: 'Two', at: seen(BETWEEN, 17, 14.2) },
    ),
  );
  await open();
  expect(said()).toEqual([
    ['Whoever is playing', 'true'],
    ['Test Commander One, here 9 minutes ago', 'false'],
    ['Test Commander Two, 17 minutes ago', 'false'],
  ]);
  expect(line()).toHaveTextContent('Test Commander One is in Eta Carinae now.');
  // How far they jump is their own.
  expect(screen.getByLabelText('Jump range, ly')).toHaveValue('71.5');
  expect((await axe.run(document.body)).violations).toEqual([]);
  // Even with the list in use: they asked for the other one's place.
  await fireEvent.click(screen.getByTestId('exo-go'));
  await press(/Commander Two/u);
  await waitFor(() => expect(targets()).toEqual([real.start.id64, '4242']));
  expect(asked.mock.calls[1][0].jumpRangeLy).toBe(14.2);
  expect(box()).toHaveValue('Between Stars');
  expect(said()[2]).toEqual([
    'Test Commander Two, here 17 minutes ago',
    'true',
  ]);
  // Whose samples and builds are looked at is another question.
  expect(commanderShown.read().value).toBe('all');
  lastSeen.mockResolvedValue(
    both(
      { who: 'One', at: seen(FIRST.system, 0) },
      { who: 'Two', at: seen(BETWEEN, 20) },
    ),
  );
  await lookAgain(5);
  await waitFor(() =>
    expect(said()[1][0]).toBe('Test Commander One, 5 minutes ago'),
  );
  expect(box()).toHaveValue('Between Stars');
  expect(targets()).toHaveLength(2);
});

it('is not moved by whose samples or builds are looked at', async () => {
  commanderShown.set('F2');
  lastSeen.mockResolvedValue(
    both(
      { who: 'One', at: seen(real.start, 9) },
      { who: 'Two', at: seen(BETWEEN, 17) },
    ),
  );
  await open();
  expect(targets()).toEqual([real.start.id64]);
  expect(box()).toHaveValue(real.start.name);
  expect(said()[0]).toEqual(['Whoever is playing', 'true']);
  const way = card().textContent;
  commanderShown.set('F1');
  commanderShown.set('F2');
  await lookAgain(5);
  expect(card().textContent).toBe(way);
  expect(targets()).toHaveLength(1);
});

it('keeps to the one who was picked while two fly at once, also after a reload of the tab', async () => {
  const flying = (last: 'One' | 'Two', two: Where) => {
    const one = {
      who: 'One' as const,
      at: seen(BETWEEN, last === 'One' ? 0 : 1),
    };
    const other = {
      who: 'Two' as const,
      at: seen(two, last === 'Two' ? 0 : 1),
    };
    return last === 'One' ? both(one, other) : both(other, one);
  };
  lastSeen.mockResolvedValue(flying('One', real.start));
  await open();
  await press(/Commander Two/u);
  await waitFor(() => expect(box()).toHaveValue(real.start.name));
  // One jump after the other, for two hours.
  for (const last of ['One', 'Two', 'One', 'Two', 'One'] as const) {
    vi.setSystemTime(Date.now() + 24 * MINUTE);
    lastSeen.mockResolvedValue(flying(last, real.start));
    await lookAgain(0.5);
    expect(box()).toHaveValue(real.start.name);
    const [picked] = said().find(([, on]) => on === 'true')!;
    expect(picked).toContain('Test Commander Two, here');
  }
  cleanup();
  await open();
  await screen.findByTestId('whose-place');
  expect(box()).toHaveValue(real.start.name);
  expect(said()[0][1]).toBe('false');
});

const plays = (pc: string): ExobiologyPlays => ({
  now: true,
  since: '2026-12-24T11:00:00Z',
  pc,
});
/** They have one PC for each: both are heard of within the last minute. Two has
 * no known jump. */
const bothFly = (last: 'One' | 'Two', one: Where, two: Where) => {
  const ofOne = {
    who: 'One' as const,
    at: seen(one, last === 'One' ? 0 : 1),
    plays: plays('gaming PC'),
  };
  const ofTwo = {
    who: 'Two' as const,
    at: { ...seen(two, last === 'Two' ? 0 : 1), longest_jump: null },
    plays: plays('laptop'),
  };
  return last === 'One' ? both(ofOne, ofTwo) : both(ofTwo, ofOne);
};
const otherLine = () => screen.queryByTestId('exo-other-place');

it('says of one who plays that their place is an old one, the same in the switch and under the heading', async () => {
  // The PC they play on sends no place: the last one is of the night before.
  const oldPlace = (minutesAgo: number) =>
    both(
      {
        who: 'One',
        at: seen(real.start, minutesAgo),
        plays: plays('gaming PC'),
      },
      {
        who: 'Two',
        at: seen(BETWEEN, 36 * 60),
        plays: { now: false, since: '2026-12-24T11:00:00Z' },
      },
    );
  lastSeen.mockResolvedValue(oldPlace(20 * 60));
  await open();
  expect(said()[1][0]).toBe(
    'Test Commander One, playing now, here 20 hours ago',
  );
  expect(line()).toHaveTextContent(
    `Test Commander One is playing on the gaming PC, and was in ${real.start.name} 20 hours ago. Why so old?`,
  );
  const why = within(line()!).getByRole('button', { name: 'Why so old?' });
  await fireEvent.click(why);
  expect(document.body).toHaveTextContent(
    'No newer place has come from EDMC on the gaming PC.',
  );
  expect((await axe.run(document.body)).violations).toEqual([]);
  // One has come: they are there, and there is nothing to ask about.
  lastSeen.mockResolvedValue(oldPlace(0));
  await lookAgain(1);
  await waitFor(() =>
    expect(said()[1][0]).toBe('Test Commander One, here playing now'),
  );
  expect(line()).toHaveTextContent(`in ${real.start.name}.`);
  expect(screen.queryByText('Why so old?')).toBeNull();
});

it.each([true, false])(
  'leaves the list with its commander while both fly for half an hour (pressed: %s)',
  async (pressed) => {
    lastSeen.mockImplementation(async () =>
      both({ who: 'One', at: seen(real.start, 0) }),
    );
    await open();
    if (pressed) await fireEvent.click(screen.getByTestId('exo-go'));
    const way = card().textContent;
    const range = () => screen.getByLabelText('Jump range, ly');
    expect(range()).toHaveValue('30');
    for (let minutes = 0; minutes < 30; minutes += 3) {
      const last = minutes % 2 ? 'One' : 'Two';
      lastSeen.mockImplementation(async () =>
        bothFly(last, real.start, BETWEEN),
      );
      await lookAgain(3);
      await waitFor(() =>
        expect(otherLine()).toHaveTextContent(
          'Test Commander Two is playing on the laptop, in Between Stars.',
        ),
      );
      expect(card().textContent).toBe(way);
      expect(range()).toHaveValue('30');
      expect(box()).toHaveValue(real.start.name);
      expect(line()).toHaveTextContent(
        `Test Commander One is playing on the gaming PC, in ${real.start.name}.`,
      );
    }
    expect(targets()).toEqual([real.start.id64]);
    // Home goes by the same one.
    expect(nextTargets.read().value).toMatchObject({
      whose: 'F1',
      start: real.start.name,
    });
    // Only the key makes a list for the other one, and that one keeps it.
    await fireEvent.click(
      screen.getByRole('button', {
        name: 'Look from there, for Test Commander Two',
      }),
    );
    await waitFor(() => expect(targets()).toEqual([real.start.id64, '4242']));
    await waitFor(() =>
      expect(names()[0]).toBe(elsewhere.stops[0].system.name),
    );
    // Nothing is known of how far Two jumps: what is in the box stays.
    expect(asked.mock.calls[1][0].jumpRangeLy).toBe(30);
    expect(range()).toHaveValue('30');
    expect(nextTargets.read().value?.whose).toBe('F2');
    lastSeen.mockImplementation(async () =>
      bothFly('One', real.start, BETWEEN),
    );
    await lookAgain(5);
    await waitFor(() =>
      expect(otherLine()).toHaveTextContent('Test Commander One is playing'),
    );
    expect(targets()).toHaveLength(2);
    expect(box()).toHaveValue('Between Stars');
  },
);

it('goes over a pick when the key of the other one is pressed', async () => {
  lastSeen.mockImplementation(async () => bothFly('One', real.start, BETWEEN));
  await open();
  await press(/Commander One/u);
  await waitFor(() => expect(box()).toHaveValue(real.start.name));
  await lookAgain(3);
  await waitFor(() => expect(otherLine()).not.toBeNull());
  expect((await axe.run(document.body)).violations).toEqual([]);
  await fireEvent.click(
    screen.getByRole('button', {
      name: 'Look from there, for Test Commander Two',
    }),
  );
  await waitFor(() => expect(box()).toHaveValue('Between Stars'));
  await lookAgain(1);
  expect(box()).toHaveValue('Between Stars');
  expect(said().find(([, on]) => on === 'true')![0]).toContain('Two, here');
});

it('stays with its commander after a look at another page', async () => {
  lastSeen.mockImplementation(async () =>
    both({ who: 'One', at: seen(real.start) }),
  );
  await open();
  await fireEvent.click(screen.getByTestId('exo-go'));
  cleanup();
  lastSeen.mockImplementation(async () => bothFly('Two', real.start, BETWEEN));
  await open();
  await lookAgain(5);
  await waitFor(() => expect(otherLine()).not.toBeNull());
  expect(targets()).toHaveLength(1);
  expect(box()).toHaveValue(real.start.name);
});

// One PC for both: the other one has not been seen since now.
function changedOver(to: 'One' | 'Two', one: Where = real.start) {
  const left = Date.now();
  const since = new Date(left).toISOString();
  const now = { now: true, since, pc: 'gaming PC' };
  const not = { now: false, since };
  return async () => {
    const minutes = (Date.now() - left) / MINUTE;
    const ofOne = {
      who: 'One' as const,
      at: seen(one, to === 'One' ? 0 : minutes),
      plays: to === 'One' ? now : not,
    };
    const ofTwo = {
      who: 'Two' as const,
      at: seen(BETWEEN, to === 'Two' ? 0 : minutes, 14.2),
      plays: to === 'Two' ? now : not,
    };
    return to === 'One' ? both(ofOne, ofTwo) : both(ofTwo, ofOne);
  };
}
const back = (who: string) =>
  screen.queryByRole('button', {
    name: `Back to Test Commander ${who}'s list`,
  });

it.each([true, false])(
  'goes over at once when they change commander on the same PC (pressed: %s)',
  async (pressed) => {
    lastSeen.mockImplementation(async () =>
      both({ who: 'One', at: seen(real.start) }),
    );
    await open();
    const before = names();
    // They fly to the fourth of it.
    const fourth = real.stops[3].system.name;
    if (pressed)
      await fireEvent.click(
        screen.getByRole('button', { name: `Copy ${fourth}` }),
      );
    lastSeen.mockImplementation(changedOver('Two'));
    await lookAgain(0.5);
    await waitFor(() => expect(targets()).toEqual([real.start.id64, '4242']));
    expect(asked.mock.calls[1][0].jumpRangeLy).toBe(14.2);
    await waitFor(() =>
      expect(line()).toHaveTextContent(
        'Test Commander Two is playing on the gaming PC, in Between Stars.',
      ),
    );
    expect(box()).toHaveValue('Between Stars');
    expect(nextTargets.read().value?.whose).toBe('F2');
    if (!pressed) {
      expect(back('One')).toBeNull();
      return;
    }
    // The list they flew along is not thrown away.
    expect(screen.getByTestId('exo-aside')).toHaveTextContent(
      'This list is for Test Commander Two.',
    );
    expect((await axe.run(document.body)).violations).toEqual([]);
    await fireEvent.click(back('One')!);
    await waitFor(() => expect(names()).toEqual(before));
    expect(back('One')).toBeNull();
    expect(nextTargets.read().value?.whose).toBe('F1');
    // It was asked for, so it stays, though it is Two who flies.
    await lookAgain(5);
    expect(names()).toEqual(before);
    expect(box()).toHaveValue(real.start.name);
    expect(otherLine()).toHaveTextContent('Test Commander Two is playing');
    // One flies again, and is left again.
    lastSeen.mockImplementation(changedOver('One', FIRST.system));
    await lookAgain(5);
    // The same list, by what it pays from there, and still to the fourth first.
    expect(names().toSorted()).toEqual(before.toSorted());
    expect(names()[0]).toBe(fourth);
    fallsFrom(1);
    lastSeen.mockImplementation(changedOver('Two', FIRST.system));
    await lookAgain(5);
    await waitFor(() => expect(targets()).toHaveLength(3));
    await waitFor(() => expect(back('One')).not.toBeNull());
  },
);

describe('one of them flies along a list into a system that nobody has reported', () => {
  /** Two's list is used, then Two has no known place. One was seen an hour ago, and
   * has a jump range. */
  const since = () => new Date(Date.now() - MINUTE).toISOString();
  const nowhere = (one: 'plays' | 'not', two: 'plays' | 'not') => async () => {
    const [ofOne] = both({
      who: 'One',
      at: seen(BETWEEN, one === 'plays' ? 0 : 60),
      plays: { now: one === 'plays', since: since(), pc: 'gaming PC' },
    }).commanders;
    return {
      ...ofOne,
      commanders: [
        ofOne,
        {
          commander: 'Test Commander Two',
          journal_fid: 'F2',
          plays: { now: two === 'plays', since: since(), pc: 'laptop' },
        },
      ],
    } as Awaited<ReturnType<typeof api.getExobiologyLastSeen>>;
  };
  async function fliesAlong(pressed: boolean): Promise<(string | null)[]> {
    lastSeen.mockImplementation(async () =>
      both({
        who: 'Two',
        at: seen(real.start),
        plays: { now: true, since: since(), pc: 'laptop' },
      }),
    );
    await open();
    const before = names();
    if (pressed) await fireEvent.click(screen.getByTestId('exo-go'));
    lastSeen.mockImplementation(nowhere('not', 'plays'));
    await lookAgain(5);
    return before;
  }

  it('keeps the list they fly along once they have stopped, and looks for no other', async () => {
    const before = await fliesAlong(true);
    lastSeen.mockImplementation(nowhere('not', 'not'));
    await lookAgain(5);
    await lookAgain(5);
    expect(names()).toEqual(before);
    expect(targets()).toEqual([real.start.id64]);
    // The other pages are at One's place by then.
    expect(get(pageStays)?.fid).toBe('F1');
    expect(screen.getByTestId('exo-list-of')).toHaveTextContent(
      'This list is for Test Commander Two.',
    );
    // Also after a look at another page.
    cleanup();
    await open();
    await lookAgain(5);
    expect(names()).toEqual(before);
    expect(targets()).toHaveLength(1);
    expect((await axe.run(document.body)).violations).toEqual([]);
  });

  it('goes over to the other one where the list was not used', async () => {
    await fliesAlong(false);
    lastSeen.mockImplementation(nowhere('not', 'not'));
    await lookAgain(5);
    await waitFor(() =>
      expect(targets()).toEqual([real.start.id64, BETWEEN.id64]),
    );
    expect(box()).toHaveValue('Between Stars');
  });

  it('has the key back to their list, and goes back to it by itself when they play again', async () => {
    const before = await fliesAlong(true);
    lastSeen.mockImplementation(nowhere('plays', 'not'));
    await lookAgain(5);
    await waitFor(() => expect(targets()).toHaveLength(2));
    await waitFor(() => expect(back('Two')).not.toBeNull());
    await fireEvent.click(back('Two')!);
    await waitFor(() => expect(names()).toEqual(before));
    // One starts again, and then Two plays again, still with no known place.
    lastSeen.mockImplementation(nowhere('not', 'not'));
    await lookAgain(5);
    lastSeen.mockImplementation(nowhere('plays', 'not'));
    await lookAgain(5);
    await waitFor(() => expect(back('Two')).not.toBeNull());
    lastSeen.mockImplementation(nowhere('not', 'plays'));
    await lookAgain(5);
    await waitFor(() => expect(names()).toEqual(before));
    expect(back('Two')).toBeNull();
  });
});

it('goes on with the list of the first one when they change back', async () => {
  lastSeen.mockImplementation(async () =>
    both({ who: 'One', at: seen(real.start) }),
  );
  await open();
  const before = names();
  await fireEvent.click(screen.getByTestId('exo-go'));
  lastSeen.mockImplementation(changedOver('Two'));
  await lookAgain(1);
  await waitFor(() => expect(back('One')).not.toBeNull());
  // Also after a look at another page.
  cleanup();
  await open();
  await waitFor(() => expect(back('One')).not.toBeNull());
  lastSeen.mockImplementation(changedOver('One'));
  await lookAgain(1);
  await waitFor(() => expect(names()).toEqual(before));
  expect(targets()).toHaveLength(2);
  expect(box()).toHaveValue(real.start.name);
  // Two's was not in use: it is looked for again when it is Two's turn.
  expect(screen.queryByTestId('exo-aside')).toBeNull();
});

it('lets go of a pick at once too, but not of one made after they had stopped', async () => {
  lastSeen.mockImplementation(changedOver('One'));
  await open();
  await press(/Commander One/u);
  const pickedAt = () => said().findIndex(([, on]) => on === 'true');
  expect(pickedAt()).toBe(1);
  lastSeen.mockImplementation(changedOver('Two'));
  await lookAgain(1);
  await waitFor(() => expect(pickedAt()).toBe(0));
  await waitFor(() => expect(box()).toHaveValue('Between Stars'));
  // They look at the one's place, though it is the other one who flies.
  await press(/Commander One/u);
  await lookAgain(5);
  await lookAgain(400);
  expect(said()[pickedAt()][0]).toContain('Test Commander One');
  expect(said().map(([one]) => one)).toContain(
    'Test Commander Two, playing now',
  );
  expect(box()).toHaveValue(real.start.name);
  // Until anybody starts or stops.
  lastSeen.mockImplementation(changedOver('Two'));
  await lookAgain(1);
  await waitFor(() => expect(pickedAt()).toBe(0));
});

it('begins afresh after a reload, with whoever was seen last or was picked', async () => {
  const page = async () => {
    // What a reload leaves of it all is what the tab has stored.
    vi.resetModules();
    const { whosePlace: picked, pageStays: stays } =
      await import('$lib/features/last-seen/whose-place');
    return [get(picked)?.fid ?? null, get(stays)];
  };
  lastSeen.mockImplementation(async () => bothFly('One', real.start, BETWEEN));
  await open();
  await lookAgain(1);
  expect(get(pageStays)?.fid).toBe('F1');
  expect(await page()).toEqual([null, null]);
  await press(/Commander Two/u);
  expect(await page()).toEqual(['F2', null]);
});

it('names nobody where there is one commander, and only those seen somewhere', () => {
  const one = seen(BETWEEN, 60 * 24 * 3);
  expect(everySeen(undefined)).toEqual([]);
  expect(everySeen({ system: null })).toEqual([]);
  const [alone] = everySeen(one);
  expect(whereNow(alone, Date.now())).toEqual([
    'You were in',
    'Between Stars',
    ' 3 days ago',
  ]);
  const each = everySeen({
    ...one,
    commanders: [
      { ...one, commander: 'Test Commander One', journal_fid: 'F1' },
      { commander: 'Test Commander Two', journal_fid: 'F2' },
    ],
  });
  expect(each.map(({ commander }) => commander)).toEqual([
    'Test Commander One',
  ]);
});

it('counts what is new for the codex of the one who is picked, and says whose', async () => {
  lastSeen.mockResolvedValue(
    both(
      { who: 'One', at: seen(real.start, 0) },
      { who: 'Two', at: seen(BETWEEN, 17) },
    ),
  );
  asked.mockImplementation(async ({ codexOf, onlyNew }) => ({
    ...real,
    new_for_codex: codexOf === 'F1' ? 6 : 4,
    only_new: onlyNew ?? false,
  }));
  await open();
  const keys = () => screen.getByTestId('exo-codex-switch');
  const forOne = /^New for Test Commander One’s codex: 6$/u;
  expect(keys()).toHaveTextContent('New for my codex: 4');
  // The same place for the same commander, but no longer both of theirs.
  await press(/Commander One/u);
  await waitFor(() => expect(keys()).toHaveTextContent('codex: 6'));
  expect(asked).toHaveBeenCalledTimes(2);
  // Pressed again it is the same list.
  await press(/Commander One/u);
  expect(asked).toHaveBeenCalledTimes(2);
  await fireEvent.click(within(keys()).getByRole('button', { name: forOne }));
  await waitFor(() => expect(asked).toHaveBeenCalledTimes(3));
  expect(asked.mock.lastCall![0]).toMatchObject({
    onlyNew: true,
    codexOf: 'F1',
  });
  await waitFor(() =>
    expect(
      within(keys()).getByRole('button', { name: forOne }),
    ).toHaveAttribute('aria-pressed', 'true'),
  );
  await press(/Whoever/u);
  await waitFor(() => expect(keys()).toHaveTextContent('New for my codex: 4'));
  expect(asked.mock.lastCall![0]).toMatchObject({ onlyNew: true });
  expect(asked.mock.lastCall![0].codexOf).toBeUndefined();
});

it('does not lose the order they fly in for the figure on the switch', async () => {
  lastSeen.mockResolvedValue(
    both(
      { who: 'One', at: seen(real.start, 0) },
      { who: 'Two', at: seen(BETWEEN, 17) },
    ),
  );
  asked.mockResolvedValue({ ...real, new_for_codex: 4 });
  await open();
  await fireEvent.click(screen.getByTestId('exo-order'));
  const inOrder = names();
  await press(/Commander One/u);
  expect(asked).toHaveBeenCalledTimes(1);
  expect(names()).toEqual(inOrder);
  expect(screen.getByTestId('exo-codex-switch')).toHaveTextContent(
    'New for my codex: 4',
  );
});

it('stays with the codex they came from, whoever flies, until they pick one', async () => {
  lastSeen.mockResolvedValue(
    both(
      { who: 'One', at: seen(real.start, 0) },
      { who: 'Two', at: seen(BETWEEN, 17) },
    ),
  );
  asked.mockImplementation(async ({ codexOf, onlyNew }) => ({
    ...real,
    new_for_codex: codexOf === 'F2' ? 5 : 4,
    only_new: onlyNew ?? false,
  }));
  const page = render(ExobiologyBoard);
  await screen.findByTestId('exo-table');
  const { component } = page as unknown as {
    component: Pick<BoardShown, 'newNearMe'>;
  };
  component.newNearMe({ fid: 'F2', commander: 'Test Commander Two' });
  const keys = () => screen.getByTestId('exo-codex-switch');
  await waitFor(() =>
    expect(keys()).toHaveTextContent('New for Test Commander Two’s codex: 5'),
  );
  // From where the one is who flies.
  expect(asked.mock.lastCall![0]).toMatchObject({
    system: real.start.id64,
    codexOf: 'F2',
  });
  // Also after a look at another page.
  page.unmount();
  await open();
  expect(keys()).toHaveTextContent('New for Test Commander Two’s codex: 5');
  await screen.findByTestId('whose-place');
  await press(/Commander One/u);
  await waitFor(() =>
    expect(asked.mock.lastCall![0]).toMatchObject({ codexOf: 'F1' }),
  );
});
