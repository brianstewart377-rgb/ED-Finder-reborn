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
import {
  SHIP_MARKET,
  SHIP_SYSTEM,
  TWO_SITE_MARKETS,
  TWO_SITE_SYSTEM,
  realSites,
} from '$lib/features/haul/__fixtures__/real-sites';
import PlanHaulSites from './PlanHaulSitesTestHost.svelte';
import { emptyPlan, type PlannerModel, type PlannerSite } from './model';

vi.mock('$lib/api/client', () => ({ getHaulSites: vi.fn() }));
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
const [newer, older] = TWO_SITE_MARKETS.map((market) =>
  sites.find((site) => site.market_id === market)!,
).reverse();

function step(
  id: string,
  name: string | null | undefined,
  status: PlannerSite['status'],
): PlannerSite {
  return {
    schema: 'cpe_site_v1',
    site_id: id,
    facility_id: 'orbital_outpost_commercial',
    body_ref: null,
    slot_kind: 'orbital',
    status,
    name: name ?? '',
  };
}

function planFor(system: string, steps: PlannerSite[] = []): PlannerModel {
  return { ...emptyPlan(system), sites: steps };
}

function show(
  system: string,
  model: PlannerModel,
  onstatus = vi.fn(),
  onstep = vi.fn(),
) {
  render(PlanHaulSites, {
    systemId: parseId64(system),
    model,
    onstatus,
    onstep,
  });
  return { onstatus, onstep };
}

describe("a system's real construction sites, beside its plan", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    vi.mocked(api.getHaulSites).mockResolvedValue({ sites });
    sign(true);
  });
  afterEach(() => cleanup());

  it("lists only this system's sites, newest first, with the game's figures", async () => {
    show(TWO_SITE_SYSTEM, planFor(TWO_SITE_SYSTEM));
    const panel = await screen.findByTestId('plan-haul-sites');
    expect(panel).toHaveTextContent(
      'Your construction sites here, from Haul (2)',
    );
    const rows = within(panel).getAllByRole('listitem');
    expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
      `plan-haul-site-${TWO_SITE_MARKETS[1]}`,
      `plan-haul-site-${TWO_SITE_MARKETS[0]}`,
    ]);
    expect(rows[0]).toHaveTextContent('Orbital site');
    // EDDI's second real list is 90.2384% done; its first, 24.1349%.
    expect(rows[0]).toHaveTextContent(
      `90% done, ${newer.left_t.toLocaleString()} t still to deliver`,
    );
    expect(rows[1]).toHaveTextContent(
      `24% done, ${older.left_t.toLocaleString()} t still to deliver`,
    );
    // Nothing in the plan has these names yet.
    expect(
      within(panel).getAllByText('Not in the plan under this name'),
    ).toHaveLength(2);
    expect(screen.queryByTestId(`plan-haul-site-${SHIP_MARKET}`)).toBeNull();
    // The link opens Haul on this system, not on whichever was shown last.
    expect(
      within(panel).getByRole('link', { name: 'Open Haul' }),
    ).toHaveAttribute('href', `/build/haul?system=${TWO_SITE_SYSTEM}`);
  });

  it('says which step of the plan a site is, and offers to move the plan on', async () => {
    localStorage.setItem('edfinder.plan.follow-the-game', 'off');
    const finished = sites.map((site) =>
      site.market_id === older.market_id
        ? { ...site, state: 'complete' as const }
        : site,
    );
    vi.mocked(api.getHaulSites).mockResolvedValue({ sites: finished });
    const { onstatus, onstep } = show(
      TWO_SITE_SYSTEM,
      planFor(TWO_SITE_SYSTEM, [
        step('one', older.site_name, 'building'),
        step('two', 'Somewhere else', 'planned'),
        step('three', newer.site_name, 'building'),
      ]),
    );
    const first = await screen.findByTestId(
      `plan-haul-site-${older.market_id}`,
    );
    expect(first).toHaveTextContent('Finished');
    expect(first).toHaveTextContent('(being built)');
    await fireEvent.click(
      within(first).getByRole('button', { name: 'Step 1 of the plan' }),
    );
    expect(onstep).toHaveBeenCalledExactlyOnceWith('one');
    await fireEvent.click(
      within(first).getByRole('button', {
        name: 'Mark as finished in the plan',
      }),
    );
    expect(onstatus).toHaveBeenCalledExactlyOnceWith('one', 'complete');
    // The other site is being built in the game and in the plan: nothing to move on.
    const second = screen.getByTestId(`plan-haul-site-${newer.market_id}`);
    expect(
      within(second).getByRole('button', { name: 'Step 3 of the plan' }),
    ).toBeTruthy();
    expect(
      within(second).queryByRole('button', { name: /Mark as/ }),
    ).toBeNull();
  });

  it("names the colonisation ship in its own system's plan", async () => {
    localStorage.setItem('edfinder.plan.follow-the-game', 'off');
    const { onstatus } = show(
      SHIP_SYSTEM,
      planFor(SHIP_SYSTEM, [step('port', 'judson depot', 'planned')]),
    );
    const row = await screen.findByTestId(`plan-haul-site-${SHIP_MARKET}`);
    expect(row).toHaveTextContent('Judson Depot');
    expect(row).toHaveTextContent('System Colonisation Ship');
    await fireEvent.click(
      within(row).getByRole('button', {
        name: 'Mark as being built in the plan',
      }),
    );
    expect(onstatus).toHaveBeenCalledExactlyOnceWith('port', 'building');
  });

  it('moves the plan on by itself, once, and says so', async () => {
    const finished = sites.map((site) =>
      site.market_id === older.market_id
        ? { ...site, state: 'complete' as const }
        : site,
    );
    vi.mocked(api.getHaulSites).mockResolvedValue({ sites: finished });
    const { onstatus } = show(
      TWO_SITE_SYSTEM,
      planFor(TWO_SITE_SYSTEM, [
        step('one', older.site_name, 'building'),
        step('two', 'Somewhere else', 'planned'),
        step('three', newer.site_name, 'building'),
      ]),
    );
    const moved = await screen.findByTestId('plan-haul-moved');
    expect(moved).toHaveTextContent(
      'Moved on from the game just now: Step 1 is now finished.',
    );
    // Only the step the game has moved on; the others are left alone.
    expect(onstatus).toHaveBeenCalledExactlyOnceWith('one', 'complete');
    // No buttons to press, and the choice is on, ready to turn off.
    const panel = screen.getByTestId('plan-haul-sites');
    expect(within(panel).queryByRole('button', { name: /Mark as/ })).toBeNull();
    expect(screen.getByTestId('plan-haul-follow')).toBeChecked();
  });

  it('changes nothing when the plan is already where the game is', async () => {
    const { onstatus } = show(
      TWO_SITE_SYSTEM,
      planFor(TWO_SITE_SYSTEM, [
        step('one', older.site_name, 'building'),
        step('three', newer.site_name, 'building'),
        step('gone', 'Elsewhere', 'demolished'),
      ]),
    );
    await screen.findByTestId('plan-haul-sites');
    expect(onstatus).not.toHaveBeenCalled();
    expect(screen.queryByTestId('plan-haul-moved')).toBeNull();
  });

  it('goes back to buttons when the member turns it off, and remembers that', async () => {
    const plan = planFor(SHIP_SYSTEM, [
      step('port', 'judson depot', 'planned'),
    ]);
    const { onstatus } = show(SHIP_SYSTEM, plan);
    await screen.findByTestId('plan-haul-moved');
    expect(onstatus).toHaveBeenCalledExactlyOnceWith('port', 'building');
    cleanup();

    // Turned off: the plan stays as it is and the button comes back.
    onstatus.mockClear();
    localStorage.setItem('edfinder.plan.follow-the-game', 'off');
    show(SHIP_SYSTEM, plan, onstatus);
    const row = await screen.findByTestId(`plan-haul-site-${SHIP_MARKET}`);
    expect(screen.getByTestId('plan-haul-follow')).not.toBeChecked();
    expect(
      within(row).getByRole('button', {
        name: 'Mark as being built in the plan',
      }),
    ).toBeTruthy();
    expect(onstatus).not.toHaveBeenCalled();

    // Turning it on again is remembered, and applies at once.
    await fireEvent.click(screen.getByTestId('plan-haul-follow'));
    expect(localStorage.getItem('edfinder.plan.follow-the-game')).toBe('on');
    await vi.waitFor(() =>
      expect(onstatus).toHaveBeenCalledExactlyOnceWith('port', 'building'),
    );
    await fireEvent.click(screen.getByTestId('plan-haul-follow'));
    expect(localStorage.getItem('edfinder.plan.follow-the-game')).toBe('off');
  });

  describe('saying which step a real site is', () => {
    const plan = () =>
      planFor(TWO_SITE_SYSTEM, [
        step('one', 'Alpha hub', 'planned'),
        step('two', 'Beta hub', 'planned'),
        step('gone', 'Gamma hub', 'demolished'),
      ]);

    it('offers the steps still open, joins the one chosen, and moves the plan on', async () => {
      const { onstatus } = show(TWO_SITE_SYSTEM, plan());
      const choose = await screen.findByTestId(
        `plan-haul-join-${older.market_id}`,
      );
      // A demolished step is not offered.
      expect(
        within(choose)
          .getAllByRole('option')
          .map((option) => option.textContent),
      ).toEqual([
        'Choose a step',
        'Step 1: Alpha hub (orbital_outpost_commercial)',
        'Step 2: Beta hub (orbital_outpost_commercial)',
      ]);
      await fireEvent.change(choose, { target: { value: 'two' } });
      const row = screen.getByTestId(`plan-haul-site-${older.market_id}`);
      expect(
        within(row).getByRole('button', { name: 'Step 2 of the plan' }),
      ).toBeTruthy();
      expect(
        within(row).queryByTestId(`plan-haul-join-${older.market_id}`),
      ).toBeNull();
      // Kept by the site's number, and the plan follows the game at once.
      expect(
        JSON.parse(localStorage.getItem('edfinder.plan.joined-sites') ?? ''),
      ).toEqual({ [String(older.market_id)]: 'two' });
      await vi.waitFor(() =>
        expect(onstatus).toHaveBeenCalledWith('two', 'building'),
      );
      // The step is taken: the other site is no longer offered it.
      const other = screen.getByTestId(`plan-haul-join-${newer.market_id}`);
      expect(
        within(other)
          .getAllByRole('option')
          .map((option) => (option as HTMLOptionElement).value),
      ).toEqual(['', 'one']);
    });

    it('remembers it on the next visit, and lets the member take it back', async () => {
      localStorage.setItem(
        'edfinder.plan.joined-sites',
        JSON.stringify({ [String(older.market_id)]: 'one' }),
      );
      show(TWO_SITE_SYSTEM, plan());
      const row = await screen.findByTestId(
        `plan-haul-site-${older.market_id}`,
      );
      expect(
        within(row).getByRole('button', { name: 'Step 1 of the plan' }),
      ).toBeTruthy();
      await fireEvent.click(
        within(row).getByRole('button', { name: 'Not this step' }),
      );
      expect(
        within(row).getByTestId(`plan-haul-join-${older.market_id}`),
      ).toBeTruthy();
      expect(
        JSON.parse(localStorage.getItem('edfinder.plan.joined-sites') ?? ''),
      ).toEqual({});
    });

    it('forgets a step that has left the plan, and falls back to the name', async () => {
      localStorage.setItem(
        'edfinder.plan.joined-sites',
        JSON.stringify({ [String(older.market_id)]: 'not-in-the-plan' }),
      );
      show(TWO_SITE_SYSTEM, plan());
      const row = await screen.findByTestId(
        `plan-haul-site-${older.market_id}`,
      );
      expect(
        within(row).getByTestId(`plan-haul-join-${older.market_id}`),
      ).toBeTruthy();
    });
  });

  it('shows nothing for a system with no sites, a visitor, or when Haul cannot answer', async () => {
    show('10477373803', planFor('10477373803'));
    await vi.waitFor(() => expect(api.getHaulSites).toHaveBeenCalledOnce());
    expect(screen.queryByTestId('plan-haul-sites')).toBeNull();
    cleanup();

    vi.mocked(api.getHaulSites).mockClear();
    sign(false);
    show(TWO_SITE_SYSTEM, planFor(TWO_SITE_SYSTEM));
    await Promise.resolve();
    expect(api.getHaulSites).not.toHaveBeenCalled();
    expect(screen.queryByTestId('plan-haul-sites')).toBeNull();
    cleanup();

    sign(true);
    vi.mocked(api.getHaulSites).mockRejectedValue(
      new ApiError(503, '/api/v1/haul/sites', {
        detail: 'Haul is not ready on this site yet.',
      }),
    );
    show(TWO_SITE_SYSTEM, planFor(TWO_SITE_SYSTEM));
    await vi.waitFor(() => expect(api.getHaulSites).toHaveBeenCalledOnce());
    expect(screen.queryByTestId('plan-haul-sites')).toBeNull();
  });
});
