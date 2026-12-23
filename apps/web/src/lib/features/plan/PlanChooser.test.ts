import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '$lib/api/client';
import { ApiError } from '@ed-finder/api-client/core';
import { auth, type AuthState } from '$lib/auth/auth';
import { parseId64 } from '$lib/domain/id64';
import { planAccount } from './account/plan-account.svelte';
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
import axe from 'axe-core';
import type { PlanBodiesV1, PlanEvaluationV1 } from '$lib/api';
import { toPlanRequest } from './model';
import { STAT_ROWS, signedStat } from './stats-presentation';
import real from './__fixtures__/plan-propose-real.json';
import stats from './__fixtures__/plan-stats-real.json';
import weighted from './__fixtures__/plan-stats-weighted-real.json';
import { keep, realModel, realRecord } from './__fixtures__/kept-plan';

const { goto } = vi.hoisted(() => ({ goto: vi.fn() }));
vi.mock('$app/navigation', () => ({ goto }));
vi.mock('$lib/api/client', async (original) => ({
  ...(await original<typeof import('$lib/api/client')>()),
  getHaulSites: vi.fn(),
  autocompleteSystems: vi.fn(),
  evaluateV3Plan: vi.fn(),
  listV3PlanBodies: vi.fn(),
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

function sign(authenticated: boolean): void {
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated,
    loading: false,
    user: authenticated
      ? { account_id: 'account-one', commander_name: null, is_owner: false }
      : null,
    ownerClaimAvailable: false,
    error: null,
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
    vi.mocked(api.getHaulSites).mockResolvedValue({ sites });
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

  it('shows a card for each system the member is building in, with a link to its plan', async () => {
    render(PlanChooser);
    const list = await screen.findByTestId('plan-choose-systems');
    const cards = within(list).getAllByRole('article');
    expect(cards.map((card) => card.dataset.systemCard)).toEqual([
      TWO_SITE_SYSTEM,
      SHIP_SYSTEM,
    ]);
    for (const card of cards)
      expect(
        within(card)
          .getAllByRole('link')
          .map((link) => link.getAttribute('href')),
      ).toEqual(
        Array(2).fill(
          `/build/plan?system=${card.dataset.systemCard}`,
        ) as string[],
      );
    expect(cards[0]).toHaveTextContent('2 being built');
    expect(screen.getByRole('link', { name: 'Factions' })).toHaveAttribute(
      'href',
      '/system/factions',
    );
    // BGS-Tally's colonisation ship is in this system.
    expect(cards[1]).toHaveTextContent('Bleae Thua ED-D c12-5');
    expect(cards[1]).toHaveTextContent('1 being built');
    // No plan: said once, above the cards and not on each, with no made-up
    // figures and nothing asked.
    const said = screen.getAllByText(/Import from Raven/);
    expect(said).toHaveLength(1);
    expect(said[0]).toHaveTextContent('None of these systems has a plan');
    expect(
      said[0].compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    for (const card of cards) {
      expect(card).not.toHaveTextContent(/no plan|Raven/i);
      expect(within(card).getByRole('link', { name: /^Open / })).toBeVisible();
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
    expect(await screen.findByTestId('plan-choose-none')).toHaveTextContent(
      'when you dock there with the ED-Finder plugin running in EDMC',
    );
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
    sign(false);
    render(PlanChooser);
    expect(screen.getByTestId('plan-choose-sign-in')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Factions' })).toBeNull();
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
    const wealth = await vi.waitFor(() => {
      const row = card.querySelector('[data-card-stat=wealth]');
      expect(row).not.toBeNull();
      return row!;
    });
    expect(wealth).toHaveTextContent('+33');
    planStatsWeighting.set('off');
    await vi.waitFor(() => expect(wealth).toHaveTextContent('+44'));
    // One answer holds both: nothing is asked again.
    expect(api.evaluateV3Plan).toHaveBeenCalledOnce();
  });

  it('shows the points and the five stats now for a plan kept in this browser, to a visitor too', async () => {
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
    const now = stats.evaluation.stats.now;
    for (const [key, name] of STAT_ROWS) {
      const row = card.querySelector(`[data-card-stat=${key}]`)!;
      expect(row).toHaveTextContent(name);
      expect(row).toHaveTextContent(signedStat(now[key]));
      // Its needle leans the way of the figure.
      expect(
        Math.sign(
          Number(
            row
              .querySelector<HTMLElement>('.kit-gauge')!
              .style.getPropertyValue('--v'),
          ),
        ),
      ).toBe(Math.sign(now[key]));
    }
    expect(card.querySelector('[data-card-no-plan]')).toBeNull();
    // Every system shown has a plan, so nothing is said of any that has not.
    expect(screen.queryByTestId('plan-no-plan')).toBeNull();
    // 20 of the 49 builds that are still in the plan are finished.
    expect(card).toHaveTextContent('40% finished');
    // What Plan's own list has, in a few words.
    const attention = card.querySelector('[data-card-attention]')!;
    expect(attention).toHaveTextContent(
      'The system is short of 12 Tier 3 points now.',
    );
    expect(attention).toHaveTextContent(/\d+ need attention/);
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

  it('says where a system has no plan yet: in this browser, or on the account', async () => {
    render(PlanChooser);
    expect(await screen.findByText(/Import from Raven/)).toHaveTextContent(
      'None of these systems has a plan in this browser yet.',
    );
    cleanup();
    planAccount.shown = 'a member';
    try {
      render(PlanChooser);
      expect(await screen.findByText(/Import from Raven/)).toHaveTextContent(
        'None of these systems has a plan on your account yet.',
      );
    } finally {
      planAccount.shown = null;
    }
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
      screen.getByRole('combobox', { name: 'System name' }),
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
