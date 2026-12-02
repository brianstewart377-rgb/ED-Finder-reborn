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
    expect(within(panel).getByRole('link', { name: 'Open Haul' })).toBeTruthy();
  });

  it('says which step of the plan a site is, and offers to move the plan on', async () => {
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
