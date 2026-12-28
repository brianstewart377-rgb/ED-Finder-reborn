// The targets once the member has sampled some of them. Both answers are the site's
// own for the same real system (tests/test_exobiology.py and tests/test_in_system.py
// hold the files to the code); what is sampled in them is made up here.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import type {
  ExobiologySample,
  ExobiologySystemLife,
  ExobiologyTargets,
} from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import { ONE, theRoutes } from '$lib/features/route/__fixtures__/the-routes';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import recorded from '../../../../cypress/fixtures/journeys/exobiology-high-value.json';
import recordedStratum from '../../../../cypress/fixtures/journeys/exobiology-near-eta-carinae.json';
import recordedLife from '../../../../cypress/fixtures/journeys/exobiology-system.json';
import ExobiologyBoard from './ExobiologyBoardTestHost.svelte';
import { fromHere } from './from-here';
import { forgetSearch } from './last-search';
import { nextTargets } from './next-targets';
import { lessSampled, renewed } from './renewed';
import { withOnly } from './what-is-left';

vi.mock('$lib/api/client', async (original) => ({
  ...(await original<typeof import('$lib/api/client')>()),
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  ...(await import('$lib/features/trips-ahead/__fixtures__/the-trips'))
    .tripsApi,
  ...(await import('$lib/features/route/__fixtures__/the-routes')).routesApi,
  getChanges: vi.fn(),
  getExobiologySystem: vi.fn(),
  getExobiologyTargets: vi.fn(),
  getExobiologyLastSeen: vi.fn(),
  getSystemNotes: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const all = recorded as ExobiologyTargets;
const stratum = recordedStratum as ExobiologyTargets;
const life = recordedLife as ExobiologySystemLife;
const HERE = all.stops.find(({ system }) => system.id64 === life.system.id64)!;
const [PLANET] = HERE.targets;
const WHEN = '2026-12-22T21:00:00Z';

/** The same planet once these species are sampled there. */
function sampledBy(species: readonly string[]): ExobiologySystemLife {
  const [first, ...others] = life.planets;
  const finds = first.target!.finds.map((find) =>
    species.includes(find.species_id) ? { ...find, sampled_at: WHEN } : find,
  );
  const everything = finds.every((find) => find.sampled_at);
  return {
    ...life,
    planets: [
      {
        ...first,
        sampled: species.length,
        target: {
          ...first.target!,
          finds: finds.map((find) => ({
            ...find,
            counted: everything || !find.sampled_at,
          })),
          kinds: first.target!.kinds.filter(
            ({ genus }) =>
              everything ||
              !finds.some((find) => find.genus === genus && find.sampled_at),
          ),
          sampled_at: everything ? WHEN : null,
        },
      },
      ...others,
    ],
  };
}
const EVERYTHING = life.planets[0].target!.finds.map((find) => find.species_id);
const at = (answer: ExobiologyTargets) =>
  answer.stops.find(({ system }) => system.id64 === HERE.system.id64);

describe('the list, once more is known of one of its systems', () => {
  it('is the very same while nothing has changed there', () => {
    // The site reads a planet of the list and of the System page in one way.
    expect(renewed(all, life)).toBe(all);
    expect(
      renewed(all, { ...life, system: { id64: '1', name: 'Elsewhere' } }),
    ).toBe(all);
  });

  it('counts less, and takes less time, for what is left of a planet', () => {
    const known = renewed(all, sampledBy(['stratum-tectonicas']));
    const [planet] = at(known)!.targets;
    expect(planet.kinds.map(({ genus }) => genus)).not.toContain('Stratum');
    expect(planet.sampled_at).toBeNull();
    expect(known.total).toBe(all.total);
    // The way there is the one the site worked out; only the landing is another.
    const shorter = { ...planet, minutes: planet.minutes - 10 };
    const less = renewed(all, {
      ...life,
      planets: [{ ...life.planets[0], target: shorter }],
    });
    expect(withOnly(at(less)!, [shorter]).minutes).toBeCloseTo(
      HERE.minutes - 10,
      5,
    );
    // From where they are now the way to it is another, for both.
    const place = all.places[HERE.system.id64];
    const there = fromHere(less, { system: HERE.system, place });
    expect(withOnly(at(there)!, [shorter]).minutes).toBeCloseTo(
      HERE.minutes - 10 - HERE.jumps * 1.2,
      5,
    );
  });

  it('has a system done once all of it is sampled, and counts it out', () => {
    const known = renewed(all, sampledBy(EVERYTHING));
    expect(at(known)!.targets[0].sampled_at).toBe(WHEN);
    expect(known.total).toBe(all.total - 1);
    expect(known.total_stops).toBe(all.total_stops - 1);
    // They died, or it was another's: it is back.
    const again = renewed(known, life);
    expect(at(again)!.targets).toEqual(HERE.targets);
    expect([again.total, again.total_stops]).toEqual([
      all.total,
      all.total_stops,
    ]);
  });

  it('is without a planet that has none of it, and has one that was found to', () => {
    const [first, second] = life.planets;
    const found = { ...first.target!, body_id: second.body_id };
    const known = renewed(all, {
      ...life,
      planets: [
        { ...first, target: null },
        { ...second, target: found },
      ],
    });
    expect(at(known)!.targets).toEqual([found]);
    const none = renewed(all, {
      ...life,
      planets: [{ ...first, target: null }],
    });
    // The system stays in the list, for a trip that goes through it.
    expect(at(none)!.targets).toEqual([]);
    expect(none.total_stops).toBe(all.total_stops - 1);
    // Of what would be new in their codex no other planet comes in.
    const onlyNew = { ...all, only_new: true };
    expect(
      renewed(onlyNew, { ...life, planets: [{ ...second, target: found }] })
        .total,
    ).toBe(all.total - 1);
  });

  it('of a list for Stratum alone knows when that is sampled, whatever else is there', () => {
    const list: ExobiologyTargets = {
      ...stratum,
      stops: [
        {
          ...HERE,
          targets: [
            {
              ...PLANET,
              finds: PLANET.finds.slice(0, 1),
              kinds: PLANET.kinds.slice(0, 1),
            },
          ],
        },
      ],
    };
    expect(renewed(list, life)).toBe(list);
    expect(renewed(list, sampledBy(['cactoida-vermis']))).toBe(list);
    const known = renewed(list, sampledBy(['stratum-tectonicas']));
    expect(at(known)!.targets[0].sampled_at).toBe(WHEN);
    expect(at(known)!.targets[0].kinds).toHaveLength(1);
    // Its map shows other life and none of that.
    const [first, ...others] = life.planets;
    const none = renewed(list, {
      ...life,
      planets: [
        {
          ...first,
          target: {
            ...first.target!,
            finds: first.target!.finds.slice(1),
          },
        },
        ...others,
      ],
    });
    expect(at(none)!.targets).toEqual([]);
    expect(none.total_stops).toBe(list.total_stops - 1);
  });

  it('goes by what is on board too, with all three scans of each kind', () => {
    const sample = (name: string, scans = 3): ExobiologySample => ({
      name,
      system_id64: HERE.system.id64,
      system_name: HERE.system.name,
      body_name: PLANET.body_name,
      scans,
      finished: scans === 3,
      scanned_at: WHEN,
      value_cr: 1,
      value_with_bonus_cr: 5,
      bonus: 'yes',
      worth_cr: 5,
      commander: null,
    });
    const names = PLANET.kinds.map(({ species }) => species[0]);
    expect(lessSampled(all, [])).toBe(all);
    expect(
      lessSampled(
        all,
        names.slice(1).map((name) => sample(name)),
      ),
    ).toBe(all);
    expect(
      lessSampled(
        all,
        names.map((name) => sample(name, 2)),
      ),
    ).toBe(all);
    // All three taken and not analysed yet is not done; an answer from before
    // the site said so goes by the three scans.
    expect(
      lessSampled(
        all,
        names.map((name) => ({ ...sample(name), finished: false })),
      ),
    ).toBe(all);
    expect(
      lessSampled(
        all,
        names.map(
          (name) =>
            ({
              ...sample(name),
              finished: undefined,
            }) as never as ExobiologySample,
        ),
      ).total,
    ).toBe(all.total - 1);
    const known = lessSampled(
      all,
      names.map((name) => sample(name)),
    );
    expect(at(known)!.targets[0].sampled_at).toBe(WHEN);
    expect(known.total).toBe(all.total - 1);
    expect(
      lessSampled(
        known,
        names.map((name) => sample(name)),
      ),
    ).toBe(known);
  });
});

describe('the page while they are at a target', () => {
  beforeEach(() => {
    localStorage.clear();
    forgetSearch();
    theAccount.clear();
    theRoutes.clear();
    theRoutes.commanders = [ONE];
    fakeChanges.begin('me');
    vi.mocked(api.getChanges).mockImplementation(fakeChanges.answer);
    vi.useFakeTimers({ now: Date.now(), toFake: ['Date'] });
    (auth as unknown as { set: (state: Partial<AuthState>) => void }).set({
      loading: false,
      authenticated: true,
      user: { account_id: 'me', commander_name: null, is_owner: false },
    });
    vi.mocked(api.getExobiologyTargets).mockReset().mockResolvedValue(all);
    vi.mocked(api.getExobiologySystem).mockReset().mockResolvedValue(life);
    const here = {
      system: HERE.system,
      place: all.places[HERE.system.id64],
      seen_at: new Date().toISOString(),
      source: 'plugin' as const,
      longest_jump: { ly: 30, at: new Date().toISOString() },
    };
    vi.mocked(api.getExobiologyLastSeen).mockResolvedValue({
      ...here,
      commanders: [
        {
          ...here,
          commander: ONE.commander_name,
          journal_fid: ONE.journal_fid,
          plays: { now: true, since: here.seen_at, pc: null },
        },
      ],
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const card = () => screen.getByTestId('exo-next');

  it('goes on to the next one when all is sampled there, says why, and tells Home and EDMC', async () => {
    // They fly to this one first, and then to the best of the list.
    const [best] = all.stops;
    theRoutes.has({
      kind: 'trip',
      commander: ONE.journal_fid,
      stops: [HERE, best].map(({ system }) => ({
        system_id64: system.id64,
        system: system.name,
      })),
    });
    render(ExobiologyBoard);
    await waitFor(() => expect(card()).toHaveTextContent(HERE.system.name));
    expect(api.getExobiologySystem).toHaveBeenCalledExactlyOnceWith(
      HERE.system.id64,
      expect.any(AbortSignal),
    );
    vi.mocked(api.getExobiologySystem).mockResolvedValue(sampledBy(EVERYTHING));
    // Not at every line of their journal: once a minute at most.
    fakeChanges.say('flown');
    await new Promise((done) => setTimeout(done, 50));
    expect(api.getExobiologySystem).toHaveBeenCalledOnce();
    vi.setSystemTime(Date.now() + 61_000);
    fakeChanges.say('flown');
    await waitFor(() => expect(card()).toHaveTextContent(best.system.name));
    expect(card()).toHaveTextContent(
      `Nothing is left for you in ${HERE.system.name}.`,
    );
    expect(screen.getByLabelText('Show the 1 you have sampled')).toBeVisible();
    expect(api.getExobiologyTargets).toHaveBeenCalledOnce();
    const kept = nextTargets.read().value!.stops.map(({ id64 }) => id64);
    expect(kept).not.toContain(HERE.system.id64);
    expect(kept).toHaveLength(all.stops.length - 1);
  });

  it('goes on along the trip from one that turned out to have none of it', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 40rem)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const [best, second] = all.stops;
    const stops = [HERE, second, best].map(({ system }) => ({
      system_id64: system.id64,
      system: system.name,
      words: 'To sample',
    }));
    theRoutes.has({ kind: 'trip', commander: ONE.journal_fid, stops });
    render(ExobiologyBoard);
    await waitFor(() => expect(card()).toHaveTextContent(HERE.system.name));
    // Its map: nothing of what is looked for.
    vi.mocked(api.getExobiologySystem).mockResolvedValue({
      ...life,
      planets: life.planets.map((one) => ({ ...one, target: null })),
    });
    vi.setSystemTime(Date.now() + 61_000);
    fakeChanges.say('flown');
    await waitFor(() => expect(card()).toHaveTextContent(second.system.name));
    expect(card()).toHaveTextContent(
      `Nothing is left for you in ${HERE.system.name}.`,
    );
    // It is no place that the trip has yet to go to, and it is passed over.
    expect(screen.queryByTestId('exo-trip-elsewhere')).toBeNull();
    expect(screen.getAllByTestId('exo-row')).toHaveLength(all.stops.length - 1);
    await fireEvent.click(
      within(card()).getByRole('button', { name: /^Next stop in EDMC/u }),
    );
    await waitFor(() => expect(card()).toHaveTextContent('Next in EDMC'));
    expect(theRoutes.routes[0]).toMatchObject({ done: 1, stops });
    vi.unstubAllGlobals();
  });

  it('keeps it in its place while something is left there', async () => {
    render(ExobiologyBoard);
    await waitFor(() => expect(api.getExobiologySystem).toHaveBeenCalled());
    // The best of the list is marked, so the third of it is where they are.
    const [first, second] = all.stops;
    for (const { system } of [first, second])
      await fireEvent.click(
        screen.getByRole('button', { name: `Done with ${system.name}` }),
      );
    await waitFor(() => expect(card()).toHaveTextContent(HERE.system.name));
    vi.mocked(api.getExobiologySystem).mockResolvedValue(
      sampledBy(EVERYTHING.slice(0, -1)),
    );
    vi.setSystemTime(Date.now() + 61_000);
    fakeChanges.say('flown');
    await waitFor(() =>
      expect(card()).not.toHaveTextContent('Stratum Tectonicas'),
    );
    expect(card()).toHaveTextContent(HERE.system.name);
    expect(card()).toHaveTextContent(PLANET.kinds.at(-1)!.species[0]);
  });
});
