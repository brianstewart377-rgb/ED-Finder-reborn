// What lives in one system. The answers are what the site's own code gives for two
// real systems (tests/test_in_system.py holds the files to the code).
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
import type { ExobiologySystemLife } from '$lib/api/client';
import { auth, type AuthState } from '$lib/auth/auth';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-system.json';
import recordedOpen from '../../../../cypress/fixtures/journeys/exobiology-system-not-counted.json';
import {
  KINDS_FOLDED,
  kindsInWords,
  kindsOnPlanet,
  lifeComesFirst,
  lifeInAll,
  lifeOfBody,
  lifeOnPlanet,
  sampledBefore,
} from './system-life';
import SystemLife from './SystemLifeTestHost.svelte';

vi.mock('$lib/api/client', () => ({ getExobiologySystem: vi.fn() }));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

/** Seven kinds of life on one planet, and two more planets with some. */
const real = recorded as ExobiologySystemLife;
/** One planet with Stratum Tectonicas, and two that nobody has counted. */
const open = recordedOpen as ExobiologySystemLife;
const [SEVEN, THREE] = real.planets;
/** Nine names, for a planet with more kinds than the recorded one has. */
const NINE = [
  ...SEVEN.kinds.map(({ name }) => name),
  'Osseus Spiralis',
  'Frutexa Acus',
];
const session = auth as unknown as { set: (state: Partial<AuthState>) => void };
const asked = vi.mocked(api.getExobiologySystem);
const signedIn = (yes: boolean) =>
  session.set({
    loading: false,
    authenticated: yes,
    user: yes ? ({ account_id: 'member' } as AuthState['user']) : null,
  });

describe('the words', () => {
  it('say what is left in the whole system, in the pair of figures of the targets', () => {
    expect(lifeInAll(real)).toBe(
      '3 planets, 76 to 92 M, or 379 to 458 M with the bonus',
    );
    expect(lifeInAll(open)).toBe('1 planet, 21 M, or 103 M with the bonus');
    // Where people live there is no bonus to speak of.
    expect(lifeInAll({ ...open, lived_in: true })).toBe('1 planet, 21 M');
    const done = { ...SEVEN, sampled: 7, done: true };
    expect(
      lifeInAll({ ...real, planets: [done, ...real.planets.slice(1)] }),
    ).toBe('2 planets left, 5.4 to 20 M, or 27 to 102 M with the bonus');
    expect(
      lifeInAll({ ...open, planets: [{ ...open.planets[0], done: true }] }),
    ).toBe('1 planet, all sampled by you');
    expect(lifeInAll({ ...open, planets: open.planets.slice(1) })).toBeNull();
  });

  it('say what is on a planet: known, likely by its chance, or like others', () => {
    expect(lifeOnPlanet(SEVEN)).toBe('Stratum Tectonicas and 6 more');
    expect(lifeOnPlanet(THREE)).toBe('likely Bacterium Aurasus and 2 more');
    // The same planet before anybody had mapped it.
    const target = SEVEN.target!;
    const [stratum] = target.kinds;
    const byChance = {
      ...SEVEN,
      kinds: [],
      biological_signals: 5,
      target: { ...target, kinds: [{ ...stratum, chance: 0.98 }] },
    };
    byChance.target.finds = target.finds
      .slice(0, 1)
      .map((find) => ({ ...find, basis: 'signals' as const, chance: 0.98 }));
    expect(lifeOnPlanet(byChance)).toBe('Stratum Tectonicas 98% and 4 more');
    expect(lifeOnPlanet({ ...THREE, kinds: [] })).toBe('3 life signals');
  });

  it('name every kind a planet is known to have, and fold only on a phone', () => {
    const seven = kindsOnPlanet(SEVEN)!;
    expect(seven).toEqual({
      names: [
        'Stratum Tectonicas',
        'Cactoida Vermis',
        'Tussock Virgam',
        'Clypeus Margaritus',
        'Concha Renibus',
        'Fungoida',
        'Bacterium',
      ],
      more: 0,
    });
    expect(kindsInWords(seven, false)).toEqual({
      said: 'Stratum Tectonicas, Cactoida Vermis, Tussock Virgam, Clypeus Margaritus, Concha Renibus, Fungoida and Bacterium',
      behind: 0,
    });
    // Seven are four lines on a phone, with or without a fold: they are all said.
    expect(KINDS_FOLDED).toBe(6);
    expect(kindsInWords(seven, true)).toEqual(kindsInWords(seven, false));
    // From eight on the first six, and the rest behind one key. One name alone
    // is never folded away.
    const of = (names: number, more = 0) =>
      kindsInWords({ names: NINE.slice(0, names), more }, true);
    expect(of(8)).toEqual({
      said: 'Stratum Tectonicas, Cactoida Vermis, Tussock Virgam, Clypeus Margaritus, Concha Renibus, Fungoida',
      behind: 2,
    });
    expect(of(9).behind).toBe(3);
    expect(of(7).behind).toBe(0);
    // Signals that no map has named yet are counted behind the names.
    expect(of(2, 3)).toEqual({
      said: 'Stratum Tectonicas, Cactoida Vermis and 3 more',
      behind: 0,
    });
    expect(of(8, 1).behind).toBe(3);
    expect(kindsOnPlanet({ ...SEVEN, biological_signals: 9 })).toMatchObject({
      more: 2,
    });
  });

  it('leave one line where nothing is named for sure, or only one kind is', () => {
    // "Likely": like other planets, not by a map.
    expect(kindsOnPlanet(THREE)).toBeNull();
    expect(kindsOnPlanet({ ...THREE, kinds: [] })).toBeNull();
    expect(
      kindsOnPlanet({ ...SEVEN, kinds: SEVEN.kinds.slice(0, 1) }),
    ).toBeNull();
    // A name that is only likely is not among those that are known.
    const mixed = [
      ...SEVEN.kinds.slice(0, 2),
      { name: 'Bacterium Aurasus', known: false },
    ];
    expect(kindsOnPlanet({ ...SEVEN, kinds: mixed })).toEqual({
      names: ['Stratum Tectonicas', 'Cactoida Vermis'],
      more: 5,
    });
  });

  it('put Life first on a phone only where nobody lives and something is left to sample', () => {
    expect(lifeComesFirst(real, false)).toBe(true);
    expect(lifeComesFirst(null, false)).toBe(false);
    // Somebody lives there, by the page or by the answer itself.
    expect(lifeComesFirst(real, true)).toBe(false);
    expect(lifeComesFirst({ ...real, lived_in: true }, false)).toBe(false);
    // Nobody has counted any life, or all of it is sampled.
    expect(
      lifeComesFirst({ ...open, planets: open.planets.slice(1) }, false),
    ).toBe(false);
    const done = real.planets.map((one) => ({ ...one, done: true }));
    expect(lifeComesFirst({ ...real, planets: done }, false)).toBe(false);
    expect(
      lifeComesFirst(
        { ...real, planets: [real.planets[0], ...done.slice(1)] },
        false,
      ),
    ).toBe(true);
  });

  it('say what became of what they sampled there, on whichever PC', () => {
    const stratum = { name: 'Stratum Tectonicas', fate: 'sold' as const };
    const of = (
      ...sampled_kinds: NonNullable<(typeof THREE)['sampled_kinds']>
    ) => sampledBefore({ ...THREE, sampled_kinds });
    expect(sampledBefore(THREE)).toBeNull();
    expect(of(stratum)).toBe('You sampled Stratum Tectonicas: sold');
    expect(of(stratum, { name: 'Bacterium Aurasus', fate: 'sold' })).toBe(
      'You sampled Stratum Tectonicas and Bacterium Aurasus: sold',
    );
    expect(
      of(
        stratum,
        { name: 'Bacterium Aurasus', fate: 'on_board' },
        { name: 'Tussock Ventusa', fate: 'lost' },
        { name: 'Frutexa Acus', fate: 'gone' },
      ),
    ).toBe(
      'You sampled Stratum Tectonicas: sold; Bacterium Aurasus: on board; Tussock Ventusa: lost, so it is there to sample again; Frutexa Acus: no longer on board',
    );
    // With two commanders the one the page does not go by is named.
    const theirs = {
      ...stratum,
      commander: 'Test Commander One',
      journal_fid: 'F1000001',
    };
    const other = {
      name: 'Bacterium Aurasus',
      fate: 'on_board' as const,
      commander: 'Test Commander Two',
      journal_fid: 'F1000003',
    };
    const both = { ...THREE, sampled_kinds: [theirs, other] };
    expect(sampledBefore(both, 'F1000001')).toBe(
      'You sampled Stratum Tectonicas: sold. Test Commander Two sampled Bacterium Aurasus: on board',
    );
    expect(
      sampledBefore({ ...THREE, sampled_kinds: [other] }, 'F1000001'),
    ).toBe('Test Commander Two sampled Bacterium Aurasus: on board');
    // Both have the same on board: each is told.
    const same = [
      { ...theirs, fate: 'on_board' as const },
      { ...other, name: theirs.name },
    ];
    expect(sampledBefore({ ...THREE, sampled_kinds: same }, 'F1000003')).toBe(
      'You sampled Stratum Tectonicas: on board. Test Commander One sampled Stratum Tectonicas: on board',
    );
    // Nobody knows whom it goes by: both are.
    expect(sampledBefore(both)).toBe(
      'Test Commander One sampled Stratum Tectonicas: sold. Test Commander Two sampled Bacterium Aurasus: on board',
    );
    // An answer from before the site said it.
    const older = { ...THREE, sampled_kinds: undefined };
    expect(sampledBefore(older)).toBeNull();
  });

  it("have one line for a body's own row, and none where nothing is known", () => {
    expect(lifeOfBody(open, open.planets[0].body_id)).toBe(
      'Stratum Tectonicas and 1 more, 21 M, or 103 M with the bonus',
    );
    expect(lifeOfBody(open, open.planets[1].body_id)).toBeNull();
    expect(lifeOfBody(open, 'another')).toBeNull();
  });
});

describe('the panel', () => {
  beforeEach(() => {
    signedIn(true);
    asked.mockReset().mockResolvedValue(real);
  });
  afterEach(cleanup);
  const panel = () => screen.findByTestId('system-life');

  it('has a line for each planet with life, and shows the body that is pressed', async () => {
    const onbody = vi.fn();
    render(SystemLife, { id64: real.system.id64, onbody });
    const shown = await panel();
    expect(asked.mock.lastCall![0]).toBe(real.system.id64);
    const rows = within(shown).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('A 4');
    // At a desk every kind the map names is there, and nothing to unfold.
    expect(within(rows[0]).getByTestId('system-life-kinds')).toHaveTextContent(
      'Stratum Tectonicas, Cactoida Vermis, Tussock Virgam, Clypeus Margaritus, Concha Renibus, Fungoida and Bacterium',
    );
    expect(screen.queryByTestId('system-life-more')).toBeNull();
    expect(rows[1]).toHaveTextContent('likely Bacterium Aurasus and 2 more');
    expect(rows[0]).toHaveTextContent('Not walked on: 1 in 10');
    await fireEvent.click(within(rows[1]).getByRole('button', { name: 'A 7' }));
    expect(onbody).toHaveBeenCalledExactlyOnceWith(THREE.body_id);
    expect(screen.queryByTestId('system-life-open')).toBeNull();
    expect((await axe.run(document.body)).violations).toEqual([]);
  });

  it('folds a long row of kinds on a phone, and one press shows them all', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 40rem)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const nine = {
      ...SEVEN,
      biological_signals: 9,
      kinds: NINE.map((name) => ({ name, known: true })),
    };
    asked.mockResolvedValue({
      ...real,
      planets: [nine, ...real.planets.slice(1)],
    });
    render(SystemLife, { id64: real.system.id64 });
    const [row] = within(await panel()).getAllByRole('listitem');
    const kinds = () => within(row).getByTestId('system-life-kinds');
    expect(kinds().textContent!.replace(/\s+/gu, ' ')).toBe(
      'Stratum Tectonicas, Cactoida Vermis, Tussock Virgam, Clypeus Margaritus, Concha Renibus, Fungoida and 3 more',
    );
    expect((await axe.run(document.body)).violations).toEqual([]);
    // It is called by the words on it, and what they are of comes after.
    await fireEvent.click(
      within(row).getByRole('button', {
        name: 'and 3 more on A 4: show them',
      }),
    );
    expect(kinds()).toHaveTextContent(
      'Stratum Tectonicas, Cactoida Vermis, Tussock Virgam, Clypeus Margaritus, Concha Renibus, Fungoida, Bacterium, Osseus Spiralis and Frutexa Acus',
    );
    expect(screen.queryByTestId('system-life-more')).toBeNull();
    // The seven of the recorded planet are all there on a phone, with no key.
    cleanup();
    asked.mockResolvedValue(real);
    render(SystemLife, { id64: real.system.id64 });
    expect(
      within(await panel()).getAllByTestId('system-life-kinds')[0],
    ).toHaveTextContent('Concha Renibus, Fungoida and Bacterium');
    expect(screen.queryByTestId('system-life-more')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('names the planets nobody has counted, and what is sampled already', async () => {
    const [first, ...rest] = open.planets;
    asked.mockResolvedValue({
      ...open,
      planets: [{ ...first, sampled: 1 }, ...rest],
    });
    render(SystemLife, { id64: open.system.id64 });
    expect(await panel()).toHaveTextContent('1 of 2 sampled');
    expect(screen.queryByTestId('system-life-before')).toBeNull();
    expect(screen.getByTestId('system-life-open')).toHaveTextContent(
      'Nobody has counted the life on 3 and 4.',
    );
  });

  it('says on a planet what became of the samples they took there before', async () => {
    const [first, ...rest] = open.planets;
    const sampled_kinds = [
      { name: 'Stratum Tectonicas', fate: 'sold' as const },
    ];
    asked.mockResolvedValue({
      ...open,
      planets: [{ ...first, sampled: 1, sampled_kinds }, ...rest],
    });
    render(SystemLife, { id64: open.system.id64 });
    const [row] = within(await panel()).getAllByRole('listitem');
    expect(within(row).getByTestId('system-life-before')).toHaveTextContent(
      'You sampled Stratum Tectonicas: sold',
    );
    expect(row).toHaveTextContent('1 of 2 sampled');
    expect((await axe.run(document.body)).violations).toEqual([]);
  });

  it('says that the bonus is gone where people live, on no planet of its own', async () => {
    asked.mockResolvedValue({ ...real, lived_in: true });
    render(SystemLife, { id64: real.system.id64 });
    expect(await panel()).toHaveTextContent(
      'People live here, so the first-time bonus is gone.',
    );
    expect(await panel()).not.toHaveTextContent('Not walked on');
    expect(await panel()).not.toHaveTextContent('with the bonus');
  });

  it('says that nobody knows of the bonus where somebody only builds', async () => {
    asked.mockResolvedValue({
      ...real,
      lived_in: true,
      nobody_lives_yet: true,
    });
    render(SystemLife, { id64: real.system.id64 });
    expect(await panel()).toHaveTextContent(
      'There is a station or a building site here. Whether the first-time bonus still pays is not known.',
    );
    expect(await panel()).not.toHaveTextContent('bonus is gone');
    expect(await panel()).not.toHaveTextContent('with the bonus');
  });

  it('is not there signed out, nor where there is nothing to say', async () => {
    signedIn(false);
    render(SystemLife, { id64: real.system.id64 });
    expect(asked).not.toHaveBeenCalled();
    expect(screen.queryByTestId('system-life')).toBeNull();
    cleanup();
    signedIn(true);
    asked.mockResolvedValue({ ...real, planets: [] });
    render(SystemLife, { id64: real.system.id64 });
    await waitFor(() => expect(asked).toHaveBeenCalled());
    expect(screen.queryByTestId('system-life')).toBeNull();
  });

  it('can be asked again when it could not be read', async () => {
    asked.mockRejectedValueOnce(new Error('away'));
    render(SystemLife, { id64: real.system.id64 });
    expect(await panel()).toHaveTextContent('could not be read just now');
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByTestId('system-life-sum');
  });
});
