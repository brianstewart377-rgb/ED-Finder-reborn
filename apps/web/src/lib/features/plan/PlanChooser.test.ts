import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import type { HaulSite } from '$lib/api/client';
import { ApiError } from '@ed-finder/api-client/core';
import { fakeChanges } from '$lib/api/fake-changes';
import { auth, type AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import { claimsMarked } from '$lib/features/build/claim-marks';
import { claimAnswer, CLAIM_STATES } from '$lib/features/claims/fixtures';
import { dayText } from '$lib/features/build/first-port';
import {
  SHIP_SYSTEM,
  TWO_SITE_SYSTEM,
  realSites,
} from '$lib/features/haul/__fixtures__/real-sites';
import {
  colonyProjects,
  commanderShown,
  planFavourites,
  planStatsWeighting,
} from '$lib/persistence/stores';
import PlanChooser from './PlanChooserTestHost.svelte';
import { theAccount } from '$lib/marks/__fixtures__/the-account';
import axe from 'axe-core';
import type { PlanBodiesV1, PlanEvaluationV1 } from '$lib/api';
import { plannerToRecord, toPlanRequest } from './model';
import { leaveOut } from './new-site';
import real from './__fixtures__/plan-propose-real.json';
import stats from './__fixtures__/plan-stats-real.json';
import weighted from './__fixtures__/plan-stats-weighted-real.json';
import { keep, realModel, realRecord } from './__fixtures__/kept-plan';
import lpSystem from '../../../../cypress/fixtures/journeys/lp-634-1/system.json';

const { goto } = vi.hoisted(() => ({ goto: vi.fn() }));
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$lib/api/client', async (original) => ({
  ...(await original<typeof import('$lib/api/client')>()),
  ...(await import('$lib/marks/__fixtures__/the-account')).marksApi,
  getHaulSites: vi.fn(),
  getMyPopulation: vi.fn(),
  autocompleteSystems: vi.fn(),
  evaluateV3Plan: vi.fn(),
  listV3PlanBodies: vi.fn(),
  getSystemNotes: vi.fn(),
  getCanClaim: vi.fn(),
  getHaulColonies: vi.fn(),
}));
// The queue itself is tested alone (polite-queue.test.ts); one is shared by
// the whole page, so here each test has its own.
vi.mock('./polite-queue', async (original) => {
  const { createPoliteQueue } =
    await original<typeof import('./polite-queue')>();
  return { askPolitely: createPoliteQueue(1000) };
});
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

function sign(authenticated: boolean, error: string | null = null): void {
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated,
    loading: false,
    user: authenticated
      ? { account_id: 'account-one', commander_name: null, is_owner: false }
      : null,
    ownerClaimAvailable: false,
    error,
  });
}

const sites = realSites();
const bodies = real.bodies as PlanBodiesV1;
const REAL_SYSTEM = real.bodies.system_id64;

/** A system's card, once it is there. */
async function cardOf(id64: string): Promise<HTMLElement> {
  return vi.waitFor(() => {
    const card = document.querySelector<HTMLElement>(
      `[data-system-card="${id64}"]`,
    );
    expect(card).not.toBeNull();
    return card!;
  });
}

describe('choosing the system to plan', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    colonyProjects.hydrate();
    planFavourites.hydrate();
    commanderShown.hydrate();
    planStatsWeighting.hydrate();
    theAccount.clear();
    claimsMarked.show();
    vi.mocked(api.getHaulSites).mockResolvedValue({ sites });
    vi.mocked(api.getMyPopulation).mockResolvedValue({ systems: [] });
    vi.mocked(api.listV3PlanBodies).mockResolvedValue(bodies);
    vi.mocked(api.evaluateV3Plan).mockResolvedValue(
      stats.evaluation as unknown as PlanEvaluationV1,
    );
    sign(true);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('says on each card how many people live there, from one question', async () => {
    vi.mocked(api.getMyPopulation).mockResolvedValue({
      systems: [
        {
          system_id64: TWO_SITE_SYSTEM,
          population: 12_400,
          population_then: 9_300,
          since: '2020-12-03T18:00:00Z',
        },
      ],
    });
    render(PlanChooser);
    const card = await cardOf(TWO_SITE_SYSTEM);
    await vi.waitFor(() =>
      expect(card.querySelector('[data-card-people]')).toHaveTextContent(
        '12,400 people, up 3,100 since 3 December 2020',
      ),
    );
    // The others have no such line, and there are others.
    expect(document.querySelectorAll('[data-card-people]')).toHaveLength(1);
    expect(
      document.querySelectorAll('[data-system-card]').length,
    ).toBeGreaterThan(1);
    expect(api.getMyPopulation).toHaveBeenCalledTimes(1);
    // They go with the sign-in.
    sign(false);
    await vi.waitFor(() =>
      expect(document.querySelector('[data-card-people]')).toBeNull(),
    );
  });

  it('says of a system that is only planned whether it can be claimed, and from where', async () => {
    vi.mocked(api.getCanClaim).mockImplementation(claimAnswer);
    const [free] = CLAIM_STATES;
    const real = realModel();
    /** The real plan with nothing built yet, for another system. */
    const planFor = (system_id64: string, systemName: string) =>
      plannerToRecord(
        {
          ...real,
          system_id64,
          sites: real.sites.map((site) => ({ ...site, status: 'planned' })),
        },
        undefined,
        {
          id: `plan-${system_id64}`,
          now: '2026-12-01T12:00:00.000Z',
          systemName,
        },
      );
    colonyProjects.set({
      version: 3,
      state: {
        projects: {
          free: planFor(free.system_id64, 'LHS 1047'),
          theirs: planFor(TWO_SITE_SYSTEM, 'Theirs'),
          // 20 builds of this one are finished: it is a colony already.
          standing: realRecord(),
        },
      },
    });
    render(PlanChooser);
    const card = await cardOf(free.system_id64);
    await fireEvent.click(
      await within(card).findByRole('button', { name: 'You can claim it now' }),
    );
    expect(card).toHaveTextContent('Soundproof Hidden Basement Dungeon');
    // Not of one they build in, though more is planned there: it is theirs.
    await cardOf(TWO_SITE_SYSTEM);
    expect(document.querySelectorAll('[data-can-claim]')).toHaveLength(1);
    expect(vi.mocked(api.getCanClaim).mock.calls.map(([ids]) => ids)).toEqual([
      [free.system_id64],
    ]);
    // Whose they are is known from their sites and claims.
    expect(api.getHaulColonies).not.toHaveBeenCalled();
    cleanup();
    // With a first port to finish they can claim nothing else.
    vi.mocked(api.getCanClaim).mockClear();
    const day = 86_400_000;
    vi.mocked(api.getHaulSites).mockResolvedValue({
      sites,
      claims: [
        {
          system_id64: SHIP_SYSTEM,
          system_name: null,
          journal_fid: 'F1000001',
          claimed_at: new Date(Date.now() - day).toISOString(),
          first_port: 'building',
          due_at: new Date(Date.now() + 27 * day).toISOString(),
        },
      ],
      my_commanders: [
        { journal_fid: 'F1000001', commander_name: 'Test Commander One' },
      ],
    });
    render(PlanChooser);
    const waiting = await cardOf(free.system_id64);
    await cardOf(TWO_SITE_SYSTEM);
    expect(waiting.querySelector('[data-can-claim]')).toBeNull();
    expect(api.getCanClaim).not.toHaveBeenCalled();
  });

  describe('the key to the next system', () => {
    const NOW = Date.parse('2026-12-15T00:00:00Z');
    const DAY = 86_400_000;
    const ONE = {
      journal_fid: 'F1000001',
      commander_name: 'Test Commander One',
    };
    const TWO = {
      journal_fid: 'F1000002',
      commander_name: 'Test Commander Two',
    };
    const done = (
      system_id64: string,
      claimed_at: string,
      journal_fid: string | null = null,
    ) => ({
      system_id64,
      system_name: null,
      journal_fid,
      claimed_at,
      first_port: 'finished' as const,
      due_at: null,
    });
    /** Claimed two days ago, with its first port still to finish. */
    const due = (system_id64: string, journal_fid: string | null) => ({
      system_id64,
      system_name: 'LP 634-1',
      journal_fid,
      claimed_at: new Date(NOW - 2 * DAY).toISOString(),
      first_port: 'building' as const,
      due_at: new Date(NOW + 26 * DAY).toISOString(),
    });
    const key = () => screen.queryByTestId('build-find-next');
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('is there with builds under way and a plan kept, once no first port is due', async () => {
      // The real plan, with 24 builds still planned, and sites being built.
      keep(realRecord());
      vi.mocked(api.getHaulSites).mockResolvedValue({
        sites,
        claims: [
          done(TWO_SITE_SYSTEM, '2026-10-01T12:00:00Z'),
          done(SHIP_SYSTEM, '2026-11-01T12:00:00Z'),
        ],
      });
      render(PlanChooser);
      await cardOf(REAL_SYSTEM);
      await cardOf(TWO_SITE_SYSTEM);
      expect(
        await screen.findByRole('link', { name: 'Find the next one' }),
      ).toHaveAttribute(
        'href',
        `/find?by=economy&claimable=now&near=${SHIP_SYSTEM}`,
      );
      expect(key()).toHaveAttribute(
        'title',
        'What you can claim now, near the colony you claimed last',
      );
    });

    it('is not there while the one commander has a first port to finish', async () => {
      vi.mocked(api.getHaulSites).mockResolvedValue({
        sites,
        claims: [
          done(TWO_SITE_SYSTEM, '2026-10-01T12:00:00Z', ONE.journal_fid),
          due(SHIP_SYSTEM, ONE.journal_fid),
        ],
        my_commanders: [ONE],
      });
      render(PlanChooser);
      await cardOf(SHIP_SYSTEM);
      await cardOf(TWO_SITE_SYSTEM);
      expect(key()).toBeNull();
    });

    it('names the commander who may claim where the other has a first port to finish', async () => {
      const answer = (busy: typeof ONE) => ({
        sites,
        claims: [
          done(TWO_SITE_SYSTEM, '2026-10-01T12:00:00Z', ONE.journal_fid),
          done(REAL_SYSTEM, '2026-11-20T12:00:00Z', TWO.journal_fid),
          due(SHIP_SYSTEM, busy.journal_fid),
        ],
        my_commanders: [ONE, TWO],
      });
      vi.mocked(api.getHaulSites).mockResolvedValue(answer(ONE));
      render(PlanChooser);
      await cardOf(SHIP_SYSTEM);
      // Near the colony that commander claimed last, not the newest of all.
      expect(
        await screen.findByRole('link', {
          name: 'Find the next one for Test Commander Two',
        }),
      ).toHaveAttribute(
        'href',
        `/find?by=economy&claimable=now&near=${REAL_SYSTEM}`,
      );
      expect(key()).toHaveAttribute(
        'title',
        'What can be claimed now, near the colony Test Commander Two claimed last',
      );
      expect((await axe.run(document.body)).violations).toEqual([]);
      cleanup();
      vi.mocked(api.getHaulSites).mockResolvedValue(answer(TWO));
      render(PlanChooser);
      await cardOf(SHIP_SYSTEM);
      expect(
        await screen.findByRole('link', {
          name: 'Find the next one for Test Commander One',
        }),
      ).toHaveAttribute(
        'href',
        `/find?by=economy&claimable=now&near=${TWO_SITE_SYSTEM}`,
      );
    });

    it('is not there when both have a first port to finish, or whose it is is not known', async () => {
      const answer = (...whose: (string | null)[]) => ({
        sites,
        claims: whose.map((fid, index) =>
          due([SHIP_SYSTEM, TWO_SITE_SYSTEM][index], fid),
        ),
        my_commanders: [ONE, TWO],
      });
      vi.mocked(api.getHaulSites).mockResolvedValue(
        answer(ONE.journal_fid, TWO.journal_fid),
      );
      render(PlanChooser);
      await cardOf(SHIP_SYSTEM);
      await cardOf(TWO_SITE_SYSTEM);
      expect(key()).toBeNull();
      cleanup();
      vi.mocked(api.getHaulSites).mockResolvedValue(answer(null));
      render(PlanChooser);
      await cardOf(SHIP_SYSTEM);
      expect(key()).toBeNull();
    });
  });

  it('ends a card that has a plan in the same keys as one that has none: Haul, then Plan', async () => {
    keep(realRecord());
    render(PlanChooser);
    for (const id of [REAL_SYSTEM, TWO_SITE_SYSTEM]) {
      const card = await cardOf(id);
      const keys = card.querySelectorAll<HTMLAnchorElement>(
        '.card-foot > .card-keys > a',
      );
      expect([...keys].map((one) => one.textContent)).toEqual(['Haul', 'Plan']);
      expect(keys[1]).toHaveAccessibleName(/^Plan /);
      expect(keys[1]).toHaveAttribute('href', `/build/plan?system=${id}`);
    }
    // The one with the plan is the one with its points worked out.
    expect(
      (await cardOf(REAL_SYSTEM)).querySelector('[data-card-no-plan]'),
    ).toBeNull();
    expect(
      (await cardOf(TWO_SITE_SYSTEM)).querySelector('[data-card-no-plan]'),
    ).not.toBeNull();
  });

  it('has its cards without the people when those could not be read, and asks nothing for a visitor', async () => {
    vi.mocked(api.getMyPopulation).mockRejectedValue(new Error('offline'));
    render(PlanChooser);
    await cardOf(TWO_SITE_SYSTEM);
    await vi.waitFor(() => expect(api.getMyPopulation).toHaveBeenCalled());
    expect(document.querySelector('[data-card-people]')).toBeNull();
    cleanup();
    vi.mocked(api.getMyPopulation).mockClear();
    sign(false);
    render(PlanChooser);
    await screen.findByTestId('plan-choose-sign-in');
    expect(api.getMyPopulation).not.toHaveBeenCalled();
  });

  it('says of a build another player docked at finished that it is, and from when', async () => {
    const [first] = realSites().filter(
      (site) => site.system_id64 === TWO_SITE_SYSTEM,
    );
    vi.mocked(api.getHaulSites).mockResolvedValue({
      sites: realSites().map((site) =>
        site.market_id === first.market_id
          ? {
              ...site,
              state: 'complete',
              finished_at: '2026-12-19T10:00:00Z',
            }
          : site,
      ),
    });
    render(PlanChooser);
    const card = await cardOf(TWO_SITE_SYSTEM);
    const finished = within(card).getByRole('list', {
      name: 'Finished since you were there',
    });
    expect(within(finished).getAllByRole('listitem')).toHaveLength(1);
    expect(finished).toHaveTextContent('Finished: seen 19 December');
    // The other is still being built, and has its bar.
    expect(
      within(
        within(card).getByRole('list', { name: 'Being built' }),
      ).getAllByRole('listitem'),
    ).toHaveLength(1);
  });

  it('goes along with the game while it is left open, and keeps its cards when the site does not answer', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    fakeChanges.begin();
    try {
      render(PlanChooser);
      await cardOf(TWO_SITE_SYSTEM);
      // A member is looking at their favourites, with the keyboard on a star.
      const star = (await cardOf(TWO_SITE_SYSTEM)).querySelector<HTMLElement>(
        '[data-card-star]',
      )!;
      star.focus();
      vi.mocked(api.getHaulSites).mockResolvedValue({
        sites: realSites().map((site) => ({ ...site, progress: 0.97 })),
      });
      vi.setSystemTime(Date.now() + 60_000);
      fakeChanges.say('haul');
      await vi.advanceTimersByTimeAsync(0);
      expect(await cardOf(TWO_SITE_SYSTEM)).toHaveTextContent('97%');
      expect(document.activeElement).toBe(star);
      vi.mocked(api.getHaulSites).mockRejectedValue(new Error('away'));
      vi.setSystemTime(Date.now() + 60_000);
      fakeChanges.say('haul');
      await vi.advanceTimersByTimeAsync(20 * 60_000);
      expect(await cardOf(TWO_SITE_SYSTEM)).toHaveTextContent('97%');
      expect(screen.queryByTestId('plan-choose-no-haul')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('says the same share of a build as Haul does: 29% for the 28.999999 the site keeps', async () => {
    vi.mocked(api.getHaulSites).mockResolvedValue({
      sites: realSites().map((site) => ({
        ...site,
        progress: Math.fround(0.29),
      })),
    });
    render(PlanChooser);
    const building = within(await cardOf(TWO_SITE_SYSTEM)).getByRole('list', {
      name: 'Being built',
    });
    const links = within(building).getAllByRole('link');
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toHaveTextContent('29%');
      expect(link).toHaveAccessibleName(/, 29%: its goods in Haul$/);
    }
  });

  it('shows a card for each system the member is building in, with a link to its plan', async () => {
    render(PlanChooser);
    const list = await screen.findByTestId('plan-choose-systems');
    const cards = within(list).getAllByRole('article');
    expect(cards.map((card) => card.dataset.systemCard)).toEqual([
      TWO_SITE_SYSTEM,
      SHIP_SYSTEM,
    ]);
    // The card and its key open the plan. Each site leads to its goods in Haul,
    // and so does the key beside it.
    for (const card of cards) {
      const id = card.dataset.systemCard;
      const here = sites
        .filter((site) => site.system_id64 === id)
        .sort((a, b) => b.progress - a.progress);
      expect(
        within(card)
          .getAllByRole('link')
          .map((link) => link.getAttribute('href')),
      ).toEqual([
        `/build/plan?system=${id}`,
        ...here.map(
          (site) => `/build/haul?system=${id}&build=${site.market_id}`,
        ),
        `/build/haul?system=${id}`,
        `/build/plan?system=${id}`,
      ]);
    }
    expect(cards[0]).toHaveTextContent('2 being built');
    expect(screen.getByRole('link', { name: 'Factions' })).toHaveAttribute(
      'href',
      '/system/factions',
    );
    // BGS-Tally's colonisation ship is in this system.
    expect(cards[1]).toHaveTextContent('Bleae Thua ED-D c12-5');
    expect(cards[1]).toHaveTextContent('1 being built');
    // No plan: no made-up figures and nothing asked.
    for (const card of cards) {
      expect(within(card).getByRole('link', { name: /^Plan / })).toBeVisible();
      // How far along each site is: the game's own share, at the last docking.
      const here = sites.filter(
        (site) => site.system_id64 === card.dataset.systemCard,
      );
      const bars = within(
        within(card).getByRole('list', { name: 'Being built' }),
      ).getAllByRole('listitem');
      expect(bars.map((bar) => bar.textContent?.match(/\d+%/)?.[0])).toEqual(
        here
          .map((site) => Math.floor(site.progress * 100))
          .sort((a, b) => b - a)
          .map((share) => `${share}%`),
      );
      expect(card).not.toHaveTextContent(/finished|planned|T2|Security/);
    }
    expect(api.evaluateV3Plan).not.toHaveBeenCalled();
    const totals = screen.getByTestId('plan-choose-totals');
    expect(totals).toHaveTextContent(/2\s+systems/);
    expect(totals).toHaveTextContent(/3\s+being built/);
  });

  describe('with two commanders on one account', () => {
    const ONE = { journal_fid: 'F1000011', commander_name: 'Test One' };
    const TWO = { journal_fid: 'F1000013', commander_name: 'Test Two' };
    /** The two-site system is One's by claim, though Two docked there last. */
    const answer = (
      ship: string | null = TWO.journal_fid,
    ): api.HaulSitesAnswer => ({
      sites: sites.map((site) => ({
        ...site,
        journal_fid: site.system_id64 === SHIP_SYSTEM ? ship : ONE.journal_fid,
      })),
      claims: [{ system_id64: TWO_SITE_SYSTEM, journal_fid: ONE.journal_fid }],
      my_commanders: [ONE, TWO],
    });
    const cards = () =>
      [...document.querySelectorAll<HTMLElement>('[data-system-card]')].map(
        (card) => card.dataset.systemCard,
      );
    const pick = async (name: string) => {
      const row = await screen.findByRole('group', {
        name: 'Whose systems to show',
      });
      await fireEvent.click(within(row).getByRole('button', { name }));
    };

    it('shows one commander’s systems, counts those alone, and remembers', async () => {
      vi.mocked(api.getHaulSites).mockResolvedValue(answer());
      render(PlanChooser);
      expect(await cardOf(TWO_SITE_SYSTEM)).toHaveTextContent(
        /Test One\s*Last/,
      );
      // Nobody on the account claimed this one: that is all that is known.
      expect(await cardOf(SHIP_SYSTEM)).toHaveTextContent(
        'Test Two docked here',
      );
      await pick('Test Two');
      expect(cards()).toEqual([SHIP_SYSTEM]);
      expect(screen.getByTestId('plan-choose-totals')).toHaveTextContent(
        /1\s+system /,
      );
      expect(screen.queryByTestId('plan-under-all')).toBeNull();
      expect((await axe.run(document.body)).violations).toEqual([]);
      cleanup();
      render(PlanChooser);
      await cardOf(SHIP_SYSTEM);
      expect(cards()).toEqual([SHIP_SYSTEM]);
      await pick('All');
      expect(cards()).toHaveLength(2);
    });

    it('says what is only under All: a system nobody is known for, and a plan with no claim', async () => {
      keep(realRecord());
      vi.mocked(api.getHaulSites).mockResolvedValue(answer(null));
      render(PlanChooser);
      await cardOf(REAL_SYSTEM);
      expect(screen.queryByTestId('plan-under-all')).toBeNull();
      await pick('Test Two');
      expect(cards()).toEqual([]);
      expect(screen.getByTestId('plan-choose-none-picked')).toHaveTextContent(
        "None of these systems is Test Two's.",
      );
      const note = screen.getByTestId('plan-under-all');
      expect(note).toHaveTextContent(
        '1 system is only under All, because it is not known yet whose it is. To find out, press Send past journals in the plugin once.',
      );
      expect(note).toHaveTextContent(
        '1 plan is only under All: no claim of yours there is known.',
      );
    });

    it('lists a plan with no site yet under the commander who claimed its system', async () => {
      keep(realRecord());
      const claimed = answer();
      claimed.claims!.push({
        system_id64: REAL_SYSTEM,
        journal_fid: TWO.journal_fid,
      });
      vi.mocked(api.getHaulSites).mockResolvedValue(claimed);
      commanderShown.set(TWO.journal_fid);
      render(PlanChooser);
      expect(await cardOf(REAL_SYSTEM)).toHaveTextContent('Test Two');
      expect(cards()).toHaveLength(2);
    });

    it('has no switch and names nobody with one commander, or for another account’s choice', async () => {
      commanderShown.set(TWO.journal_fid);
      vi.mocked(api.getHaulSites).mockResolvedValue({
        ...answer(),
        my_commanders: [ONE],
      });
      render(PlanChooser);
      await cardOf(SHIP_SYSTEM);
      expect(cards()).toHaveLength(2);
      expect(screen.queryByTestId('commander-switch')).toBeNull();
      expect(document.querySelector('[data-card-whose]')).toBeNull();
    });
  });

  it('says so when Haul has no sites yet, when it cannot answer, and to a visitor', async () => {
    vi.mocked(api.getHaulSites).mockResolvedValue({ sites: [] });
    render(PlanChooser);
    const none = await screen.findByTestId('plan-choose-none');
    expect(none).toHaveTextContent('No systems yet Find a system to build in');
    expect(
      within(none).getByRole('link', { name: 'Find a system' }),
    ).toHaveAttribute('href', '/find?by=economy');
    cleanup();

    vi.mocked(api.getHaulSites).mockRejectedValue(
      new ApiError(503, '/api/v1/haul/sites', {
        detail: 'Haul is not ready on this site yet.',
      }),
    );
    render(PlanChooser);
    const failed = await screen.findByTestId('plan-choose-no-haul');
    vi.mocked(api.getHaulSites).mockResolvedValue({ sites });
    await fireEvent.click(
      within(failed).getByRole('button', { name: 'Try again' }),
    );
    expect(await screen.findByTestId('plan-choose-systems')).toBeTruthy();
    cleanup();

    vi.mocked(api.getHaulSites).mockClear();
    // While the site does not say who is there, no button is pointed at.
    sign(false, 'HTTP 502');
    render(PlanChooser);
    expect(screen.queryByTestId('plan-choose-sign-in')).toBeNull();
    expect(screen.getByText(/does not answer just now/u)).toBeTruthy();
    cleanup();
    sign(false);
    render(PlanChooser);
    expect(screen.getByTestId('plan-choose-sign-in')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Factions' })).toBeNull();
    expect(screen.queryByTestId('build-saved')).toBeNull();
    const choice = within(
      screen.getByRole('navigation', { name: 'Plan or Haul' }),
    );
    expect(choice.getByRole('link', { name: 'Plan' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(choice.getByRole('link', { name: 'Haul' })).toHaveAttribute(
      'href',
      '/build/haul',
    );
    expect(api.getHaulSites).not.toHaveBeenCalled();
  });

  it('follows the Summary’s choice of the experimental weighting', async () => {
    keep(realRecord());
    vi.mocked(api.evaluateV3Plan).mockResolvedValue({
      ...stats.evaluation,
      stats_weighted: weighted.stats_weighted,
    } as unknown as PlanEvaluationV1);
    render(PlanChooser);
    const card = await cardOf(REAL_SYSTEM);
    const tech = await vi.waitFor(() => {
      const row = card.querySelector('[data-card-stat=tech_level]');
      expect(row).not.toBeNull();
      return row!;
    });
    expect(tech).toHaveTextContent(
      `Tech level ${Math.round(weighted.stats_weighted.now.tech_level)}:`,
    );
    planStatsWeighting.set('off');
    await vi.waitFor(() =>
      expect(tech).toHaveTextContent(
        `Tech level ${Math.round(stats.evaluation.stats.now.tech_level)}:`,
      ),
    );
    // One answer holds both: nothing is asked again.
    expect(api.evaluateV3Plan).toHaveBeenCalledOnce();
  });

  it('shows the points, and the two stats that matter, now for a plan kept in this browser, to a visitor too', async () => {
    keep(realRecord());
    sign(false);
    render(PlanChooser);
    const card = await cardOf(REAL_SYSTEM);
    // The plan's own steps: one more is demolished, and is not counted.
    expect(card).toHaveTextContent('20 finished');
    expect(card).toHaveTextContent('5 being built');
    expect(card).toHaveTextContent('24 planned');
    await vi.waitFor(() =>
      expect(card.querySelector('[data-card-points]')).toHaveTextContent(
        /T2\s+\+1\s+so far\s+T3\s+−12\s+short/,
      ),
    );
    // The two stats that do something, with what: no dials, no decimals.
    const { security, tech_level } = stats.evaluation.stats.now;
    expect(security).toBeLessThan(-0.5);
    expect(tech_level).toBeGreaterThan(35);
    expect(
      [...card.querySelectorAll('[data-card-stat]')].map((row) =>
        row.textContent!.replace(/\s+/gu, ' ').trim(),
      ),
    ).toEqual([
      `Security \u2212${Math.abs(Math.round(security))}: below zero. A security station raises it`,
      `Tech level ${Math.round(tech_level)}: enough for a shipyard (players say about 35)`,
    ]);
    expect(card.querySelector('[data-card-no-plan]')).toBeNull();
    // Every system shown has a plan, so nothing is said of any that has not.
    expect(screen.queryByTestId('plan-no-plan')).toBeNull();
    // 20 of the 49 builds that are still in the plan are finished.
    expect(card).toHaveTextContent('40% finished');
    // What Plan's own list has, in a few words.
    const attention = card.querySelector('[data-card-attention]')!;
    // Waiting for points is no fault of the plan: not in red, and how to get them.
    expect(attention.querySelector('.kit-badge')).toHaveTextContent(
      '6 planned builds wait for points',
    );
    expect(
      [...attention.querySelectorAll('p')].map((line) => line.textContent),
    ).toEqual([
      '4 for Tier 2 points: finish more Tier 1 builds',
      '2 for Tier 3 points: finish more Tier 2 builds',
    ]);
    expect(attention.querySelector('.kit-badge.bad')).toBeNull();
    expect(api.evaluateV3Plan).toHaveBeenCalledOnce();
    expect(vi.mocked(api.evaluateV3Plan).mock.calls[0][0]).toEqual(
      toPlanRequest(realModel(), bodies),
    );
  });

  it('asks again when the figures cannot be had, and shows no zeros meanwhile', async () => {
    keep(realRecord());
    sign(false);
    vi.mocked(api.evaluateV3Plan).mockRejectedValueOnce(
      new ApiError(503, '/api/v1/plan/evaluate', {}),
    );
    render(PlanChooser);
    const card = await cardOf(REAL_SYSTEM);
    const again = await within(card).findByRole('button', {
      name: /^Try again/,
    });
    expect(card).toHaveTextContent('could not be worked out just now');
    expect(card).not.toHaveTextContent('T2');
    await fireEvent.click(again);
    await vi.waitFor(() => expect(card).toHaveTextContent('T2 +1'));
  });

  it('says to open a plan the check refuses, with no Try again', async () => {
    keep(realRecord());
    sign(false);
    vi.mocked(api.evaluateV3Plan).mockRejectedValue(
      new ApiError(400, '/api/v1/plan/evaluate', { error: 'plan_invalid' }),
    );
    render(PlanChooser);
    const card = await cardOf(REAL_SYSTEM);
    await vi.waitFor(() =>
      expect(card).toHaveTextContent('needs putting right'),
    );
    expect(
      within(card).queryByRole('button', { name: /^Try again/ }),
    ).toBeNull();
  });

  describe('with a claim whose first port is still due', () => {
    const DAY = 86_400_000;
    /** Claimed so many days ago, with nothing read there. */
    const claim = (
      days: number,
      more: Partial<api.HaulClaim> = {},
    ): api.HaulClaim => {
      const at = Date.now() - days * DAY;
      return {
        system_id64: REAL_SYSTEM,
        system_name: 'Test claim',
        claimed_at: new Date(at).toISOString(),
        first_port: 'waiting',
        due_at: new Date(at + 28 * DAY).toISOString(),
        ...more,
      };
    };

    it('has its card at once, before any docking, with the day and the days left', async () => {
      vi.mocked(api.getHaulSites).mockResolvedValue({
        sites: [],
        claims: [claim(2)],
      });
      render(PlanChooser);
      const card = await cardOf(REAL_SYSTEM);
      expect(card).toHaveTextContent('Test claim');
      expect(card).toHaveTextContent(/First port due by\s+about \d+ \w+/);
      expect(card).toHaveTextContent('26 days left');
      expect(card).toHaveTextContent('Yours, with nothing built yet.');
      expect(card).toHaveTextContent(/Claimed \w/);
      // Haul knowing no site is not the news here.
      expect(screen.queryByTestId('plan-choose-none')).toBeNull();
      expect(within(card).getByTestId('first-port-clock')).not.toHaveClass(
        'late',
      );
      expect((await axe.run(document.body)).violations).toEqual([]);
    });

    it('says by when its beacon is to be placed, for the first day', async () => {
      const claimedAgo = (days: number) =>
        vi.mocked(api.getHaulSites).mockResolvedValue({
          sites: [],
          claims: [claim(days)],
        });
      claimedAgo(0.5);
      render(PlanChooser);
      expect(await cardOf(REAL_SYSTEM)).toHaveTextContent(
        /Place the beacon by \d\d:\d\d (today|tomorrow), if you have not yet\. .*First port due by/u,
      );
      cleanup();
      claimedAgo(2);
      render(PlanChooser);
      expect(await cardOf(REAL_SYSTEM)).not.toHaveTextContent('beacon');
    });

    it('turns amber in the last week, and takes the day the game shows', async () => {
      vi.mocked(api.getHaulSites).mockResolvedValue({
        sites: [],
        claims: [claim(22)],
      });
      render(PlanChooser);
      const card = await cardOf(REAL_SYSTEM);
      const clock = within(card).getByTestId('first-port-clock');
      expect(clock).toHaveClass('late');
      expect(clock).toHaveTextContent('6 days left');
      await fireEvent.click(
        within(card).getByRole('button', { name: 'Set the date' }),
      );
      const box = within(card).getByLabelText('The day in the game');
      expect(box).toHaveFocus();
      const day = new Date(Date.now() + 10 * DAY);
      await fireEvent.input(box, { target: { value: dayText(day) } });
      await fireEvent.click(within(card).getByRole('button', { name: 'Set' }));
      expect(clock).toHaveTextContent('10 days left');
      expect(clock).not.toHaveTextContent('about');
      cleanup();
      // It is kept, and can be taken back.
      render(PlanChooser);
      const again = await cardOf(REAL_SYSTEM);
      expect(again).toHaveTextContent('10 days left');
      await fireEvent.click(
        within(again).getByRole('button', { name: 'Change the date' }),
      );
      await fireEvent.click(
        within(again).getByRole('button', { name: 'Back to four weeks' }),
      );
      expect(again).toHaveTextContent('6 days left');
    });

    it('shows the clock on the card of the first port, and none once it is finished', async () => {
      const ship = claim(2, {
        system_id64: SHIP_SYSTEM,
        first_port: 'building',
      });
      vi.mocked(api.getHaulSites).mockResolvedValue({
        sites,
        claims: [
          ship,
          { ...claim(9), system_id64: TWO_SITE_SYSTEM, due_at: null },
        ],
      });
      render(PlanChooser);
      expect(await cardOf(SHIP_SYSTEM)).toHaveTextContent('26 days left');
      expect(await cardOf(TWO_SITE_SYSTEM)).not.toHaveTextContent('First port');
    });

    it('takes a claim that is no longer the member’s away, and puts it back', async () => {
      vi.mocked(api.getHaulSites).mockResolvedValue({
        sites,
        claims: [claim(2, { system_id64: SHIP_SYSTEM })],
      });
      render(PlanChooser);
      await fireEvent.click(
        within(await cardOf(SHIP_SYSTEM)).getByRole('button', {
          name: /^No longer mine/,
        }),
      );
      const ids = () =>
        screen.queryAllByRole('article').map((card) => card.dataset.systemCard);
      expect(ids()).toEqual([TWO_SITE_SYSTEM]);
      const gone = screen.getByTestId('plan-no-longer-mine');
      expect(gone).toHaveTextContent('Test claim: no longer yours.');
      await fireEvent.click(
        within(gone).getByRole('button', { name: 'Put back' }),
      );
      expect(ids()).toContain(SHIP_SYSTEM);
      expect(screen.queryByTestId('plan-no-longer-mine')).toBeNull();
    });
  });

  it('asks about a plan only once its card has stayed on the screen', async () => {
    const observed: ((on: boolean) => void)[] = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(tell: (entries: { isIntersecting: boolean }[]) => void) {
          observed.push((on) => tell([{ isIntersecting: on }]));
        }
        observe() {}
        disconnect() {}
      },
    );
    keep(realRecord());
    sign(false);
    render(PlanChooser);
    await cardOf(REAL_SYSTEM);
    const wait = () => new Promise((done) => setTimeout(done, 400));
    await wait();
    expect(api.evaluateV3Plan).not.toHaveBeenCalled();
    // Scrolled past.
    observed[0](true);
    observed[0](false);
    await wait();
    expect(api.evaluateV3Plan).not.toHaveBeenCalled();
    observed[0](true);
    await vi.waitFor(() => expect(api.evaluateV3Plan).toHaveBeenCalledOnce());
  });

  it('waits for Haul before asking, so that a plan is asked about once', async () => {
    let answer!: (value: { sites: typeof sites }) => void;
    vi.mocked(api.getHaulSites).mockReturnValue(
      new Promise((resolve) => (answer = resolve)),
    );
    keep(realRecord());
    render(PlanChooser);
    const card = await cardOf(REAL_SYSTEM);
    await new Promise((done) => setTimeout(done, 50));
    expect(card).toHaveTextContent('Working out the points');
    expect(api.evaluateV3Plan).not.toHaveBeenCalled();
    answer({ sites });
    await vi.waitFor(() => expect(card).toHaveTextContent('T2 +1'));
    expect(api.evaluateV3Plan).toHaveBeenCalledOnce();
  });

  it('keeps favourites first, remembers them, and shows only them when asked', async () => {
    const ids = () =>
      screen.queryAllByRole('article').map((card) => card.dataset.systemCard);
    render(PlanChooser);
    const card = await cardOf(SHIP_SYSTEM);
    expect(ids()).toEqual([TWO_SITE_SYSTEM, SHIP_SYSTEM]);
    const star = within(card).getByRole('button', { name: /^Favourite/ });
    expect(star).toHaveAttribute('aria-pressed', 'false');
    await fireEvent.click(star);
    expect(star).toHaveAttribute('aria-pressed', 'true');
    expect(ids()).toEqual([SHIP_SYSTEM, TWO_SITE_SYSTEM]);
    await vi.waitFor(() => expect(star).toHaveFocus());
    const only = screen.getByRole('switch', { name: 'Favourites only' });
    await fireEvent.click(only);
    expect(ids()).toEqual([SHIP_SYSTEM]);
    expect(screen.getByTestId('plan-choose-totals')).toHaveTextContent(
      /1\s+system\b/,
    );
    cleanup();

    // Opened again, in the same browser.
    render(PlanChooser);
    const kept = await cardOf(SHIP_SYSTEM);
    expect(ids()).toEqual([SHIP_SYSTEM]);
    // The last star off: the card goes, and focus is not lost with it.
    await fireEvent.click(
      within(kept).getByRole('button', { name: /^Favourite/ }),
    );
    expect(ids()).toEqual([]);
    expect(screen.getByTestId('plan-choose-no-favourites')).toBeTruthy();
    const again = screen.getByRole('switch', { name: 'Favourites only' });
    await vi.waitFor(() => expect(again).toHaveFocus());
    await fireEvent.click(again);
    expect(ids()).toEqual([TWO_SITE_SYSTEM, SHIP_SYSTEM]);
  });

  it('has one line for a system where nothing goes on, under the cards, and a card for it once it has a star', async () => {
    const [done, ...rest] = realSites().filter(
      (site) => site.system_id64 === TWO_SITE_SYSTEM,
    );
    const ship = realSites().filter((site) => site.system_id64 === SHIP_SYSTEM);
    // The member has been there since: it is no news.
    const over: Pick<HaulSite, 'state' | 'progress'> = {
      state: 'complete',
      progress: 1,
    };
    vi.mocked(api.getHaulSites).mockResolvedValue({
      sites: [done, ...rest].map((site) => ({ ...site, ...over })).concat(ship),
    });
    vi.mocked(api.getMyPopulation).mockResolvedValue({
      systems: [
        {
          system_id64: TWO_SITE_SYSTEM,
          population: 12_400,
          population_then: null,
          since: null,
        },
      ],
    });
    const { container } = render(PlanChooser);
    const lines = await screen.findByRole('list', {
      name: 'Systems with nothing going on',
    });
    expect(within(lines).getAllByRole('listitem')).toHaveLength(1);
    expect(lines).toHaveTextContent('2 finished');
    await vi.waitFor(() => expect(lines).toHaveTextContent('12,400 people'));
    const cards = () =>
      screen.getAllByRole('article').map((card) => card.dataset.systemCard);
    expect(cards()).toEqual([SHIP_SYSTEM]);
    // Its name opens its plan, as a card does.
    expect(within(lines).getByRole('link')).toHaveAttribute(
      'href',
      `/build/plan?system=${TWO_SITE_SYSTEM}`,
    );
    // It is counted with the others.
    expect(screen.getByTestId('plan-choose-totals')).toHaveTextContent(
      /2\s+systems/,
    );
    const result = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);

    await fireEvent.click(
      within(lines).getByRole('button', { name: /^Favourite: / }),
    );
    expect(cards()).toEqual([TWO_SITE_SYSTEM, SHIP_SYSTEM]);
    expect(screen.queryByTestId('plan-choose-lines')).toBeNull();
    // The hand stays on its star.
    await vi.waitFor(() =>
      expect(
        within(screen.getAllByRole('article')[0]).getByRole('button', {
          name: /^Favourite: /,
        }),
      ).toHaveFocus(),
    );
  });

  describe('sites of the member’s that the plan does not have', () => {
    const outside = (market_id: number) => ({
      ...sites[0],
      market_id,
      system_id64: REAL_SYSTEM,
      system_name: real.system_name,
      site_name: `Test Site ${market_id}`,
      state: 'complete' as const,
    });

    it('need attention, and are the first of what does', async () => {
      keep(realRecord());
      vi.mocked(api.getHaulSites).mockResolvedValue({
        sites: [outside(1), outside(2)],
      });
      render(PlanChooser);
      const card = await cardOf(REAL_SYSTEM);
      await vi.waitFor(() => expect(card).toHaveTextContent('T2 +1'));
      const attention = card.querySelector<HTMLElement>(
        '[data-card-attention]',
      )!;
      expect(within(attention).getAllByRole('listitem')[0]).toHaveTextContent(
        /^2 of your sites here are not in the plan$/u,
      );
      expect(attention).not.toHaveTextContent('Nothing needs attention');
      const count = Number(/(\d+) need/u.exec(attention.textContent)![1]);
      cleanup();

      // Those the member has said are not to be in it are asked about no more.
      leaveOut(localStorage, 1);
      leaveOut(localStorage, 2);
      render(PlanChooser);
      const again = await cardOf(REAL_SYSTEM);
      await vi.waitFor(() => expect(again).toHaveTextContent('T2 +1'));
      expect(again).not.toHaveTextContent('not in the plan');
      const left = /(\d+) needs? attention/u.exec(again.textContent);
      expect(left ? Number(left[1]) : 0).toBe(count - 2);
    });

    it('are said on the line of a system where nothing goes on, too', async () => {
      const done = realModel();
      for (const site of done.sites) site.status = 'complete';
      keep(
        plannerToRecord(done, undefined, {
          now: '2025-01-01T00:00:00.000Z',
          systemName: real.system_name,
        }),
      );
      vi.mocked(api.getHaulSites).mockResolvedValue({
        sites: [1, 2].map((market) => ({
          ...outside(market),
          state: 'complete',
          progress: 1,
        })),
      });
      leaveOut(localStorage, 2);
      render(PlanChooser);
      const line = await cardOf(REAL_SYSTEM);
      await vi.waitFor(() =>
        expect(line).toHaveTextContent('1 not in the plan'),
      );
      expect(line).toHaveAttribute('data-system-line');
    });
  });

  it('has the bookmarks a press away, each with whether it can be claimed, and asks nothing of them before', async () => {
    const saved = lpSystem as { id64: string; name: string };
    vi.mocked(api.getCanClaim).mockImplementation(claimAnswer);
    vi.mocked(api.getSystemNotes).mockResolvedValue([
      {
        system_id64: parseId64(saved.id64),
        system_name: saved.name,
        place: { x: lpSystem.x_ly, y: lpSystem.y_ly, z: lpSystem.z_ly },
        bookmarked: true,
        note: '',
        changed_at: '2026-12-03T10:00:00Z',
      },
    ]);
    render(PlanChooser);
    await cardOf(TWO_SITE_SYSTEM);
    expect(api.getSystemNotes).not.toHaveBeenCalled();
    const key = screen.getByRole('button', { name: 'Bookmarks' });
    key.focus();
    await fireEvent.click(key);
    const panel = screen.getByRole('dialog', { name: 'Bookmarks and notes' });
    expect(
      await within(panel).findByRole('heading', { name: saved.name }),
    ).toBeVisible();
    await vi.waitFor(() =>
      expect(
        panel.querySelector('[data-can-claim]:not([data-can-claim=waiting])'),
      ).not.toBeNull(),
    );
    expect(vi.mocked(api.getCanClaim).mock.calls[0][0]).toEqual([saved.id64]);
    await fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(panel).not.toBeVisible();
    expect(key).toHaveFocus();
  });

  it('tells somebody with no plan yet how to bring one from Raven Colonial, and nobody else', async () => {
    const { unmount } = render(PlanChooser);
    await cardOf(TWO_SITE_SYSTEM);
    expect(await screen.findByTestId('plan-choose-raven')).toHaveTextContent(
      'Planned on Raven Colonial already? Open the system and press Import from Raven.',
    );
    unmount();
    keep(realRecord());
    render(PlanChooser);
    await cardOf(REAL_SYSTEM);
    expect(screen.queryByTestId('plan-choose-raven')).toBeNull();
  });

  it('has no axe violations, with and without a plan', async () => {
    keep(realRecord());
    const { container } = render(PlanChooser);
    const card = await cardOf(REAL_SYSTEM);
    await cardOf(SHIP_SYSTEM);
    await vi.waitFor(() => expect(card).toHaveTextContent('T2 +1'));
    const result = await axe.run(container, {
      // jsdom draws nothing, so it cannot judge colours.
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  }, 30_000);

  it('opens any system picked by name, and shows a problem it is given', async () => {
    vi.mocked(api.autocompleteSystems).mockResolvedValue({
      results: [
        { id64: parseId64('10477373803'), name: 'Sol', x: 0, y: 0, z: 0 },
      ],
    } as Awaited<ReturnType<typeof api.autocompleteSystems>>);
    render(PlanChooser, {
      problem: 'That is not a system number. Choose a system below.',
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'That is not a system number.',
    );
    await fireEvent.input(
      screen.getByRole('combobox', { name: 'Plan any system' }),
      { target: { value: 'Sol' } },
    );
    await fireEvent.click(await screen.findByRole('option', { name: /Sol/ }));
    await vi.waitFor(() =>
      expect(goto).toHaveBeenCalledExactlyOnceWith(
        '/build/plan?system=10477373803',
      ),
    );
  });
});
