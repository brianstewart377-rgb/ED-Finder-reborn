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
    expect(rows[0]).toHaveTextContent('Stratum Tectonicas and 6 more');
    expect(rows[0]).toHaveTextContent('Not walked on: 1 in 10');
    await fireEvent.click(within(rows[1]).getByRole('button', { name: 'A 7' }));
    expect(onbody).toHaveBeenCalledExactlyOnceWith(THREE.body_id);
    expect(screen.queryByTestId('system-life-open')).toBeNull();
    expect((await axe.run(document.body)).violations).toEqual([]);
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
