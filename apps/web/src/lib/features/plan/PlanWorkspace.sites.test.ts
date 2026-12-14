// The Plan page with a real system and its real plan, and the member's real
// construction sites (from Haul) shown in a side panel beside it. (The list's
// own tests are in PlanHaulSites.test.ts; this is the page around it.)
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  TWO_SITE_MARKETS,
  realSites,
} from '$lib/features/haul/__fixtures__/real-sites';
import {
  evaluateV3Plan,
  getHaul,
  getHaulSites,
  getPlanSystem,
  getV3PlanCatalogue,
  listV3PlanBodies,
  type PlanBodiesV1,
  type PlanFacilityV1,
} from '$lib/api';
import { queryClient } from '$lib/api/query';
import { auth, type AuthState } from '$lib/auth/auth';
import { colonyProjects } from '$lib/persistence/stores';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import real from './__fixtures__/plan-propose-real.json';
import { plannerToRecord, type PlannerModel, type PlannerSite } from './model';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  evaluateV3Plan: vi.fn(),
  getHaul: vi.fn(),
  getHaulSites: vi.fn(),
  getPlanSystem: vi.fn(),
  getV3PlanCatalogue: vi.fn(),
  listV3PlanBodies: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

// A real system and its plan. The sites are EDDI's real lists, put in this
// system (the lists come from other systems): only the system differs.
const SYSTEM = real.bodies.system_id64;
const model: PlannerModel = {
  system_id64: SYSTEM,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};
const sites = realSites()
  .filter((site) =>
    (TWO_SITE_MARKETS as readonly number[]).includes(site.market_id),
  )
  .map((site) => ({ ...site, system_id64: SYSTEM }));

function signIn(authenticated: boolean): void {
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

beforeEach(() => {
  localStorage.clear();
  colonyProjects.hydrate();
  queryClient.clear();
  const record = plannerToRecord(model);
  colonyProjects.set({
    version: 3,
    state: { projects: { [record.id]: record } },
  });
  vi.mocked(getV3PlanCatalogue).mockResolvedValue({
    rulebook_release: 'test',
    facilities: real.facilities as PlanFacilityV1[],
  });
  vi.mocked(listV3PlanBodies).mockResolvedValue(real.bodies as PlanBodiesV1);
  vi.mocked(getPlanSystem).mockResolvedValue({
    name: real.system_name,
  } as Awaited<ReturnType<typeof getPlanSystem>>);
  vi.mocked(evaluateV3Plan).mockReturnValue(new Promise(() => {}));
  vi.mocked(getHaul).mockResolvedValue({
    hold_size_t: 784,
    hold_size_at: '2026-12-01T10:00:00Z',
    hold_at: null,
    carrier_at: null,
    builds: [],
    together: { goods: [], left_t: 0, to_buy_t: 0, trips: null },
  });
  vi.mocked(getHaulSites).mockResolvedValue({ sites });
  signIn(true);
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
});

// Each test renders the whole page for a real fifty-site plan, three seconds
// on a quiet machine and more than five on a busy CI runner: the default five
// seconds timed out there (main, 14 December).
const HEAVY = 20_000;

it(
  'shows Your sites in the toolbar with a count, and lists them in a panel that opens from it',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const button = await screen.findByRole('button', {
      name: 'Your sites (2)',
    });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('plan-panel-sites')).not.toBeVisible();
    await fireEvent.click(button);
    const panel = screen.getByTestId('plan-panel-sites');
    expect(panel).toBeVisible();
    expect(
      within(panel).getByRole('heading', {
        name: 'Your construction sites here, from Haul (2)',
      }),
    ).toBeVisible();
    expect(within(panel).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByTestId('plan-panel-sites-close')).toHaveFocus();
  },
  HEAVY,
);

it(
  'has no Your sites button for a member with no sites here, or who is signed out',
  async () => {
    vi.mocked(getHaulSites).mockResolvedValue({ sites: [] });
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await screen.findByRole('button', { name: 'Propose builds' });
    expect(screen.queryByRole('button', { name: /^Your sites/ })).toBeNull();
    cleanup();
    vi.mocked(getHaulSites).mockResolvedValue({ sites });
    signIn(false);
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await screen.findByRole('button', { name: 'Propose builds' });
    expect(screen.queryByRole('button', { name: /^Your sites/ })).toBeNull();
  },
  HEAVY,
);

it(
  "closes the panel when a site's step is chosen, and shows that step in the build order",
  async () => {
    // One of the plan's steps carries the name of the first real site.
    const named = {
      ...model,
      sites: model.sites.map((site, index) =>
        index === 3 ? { ...site, name: sites[0].site_name ?? '' } : site,
      ),
    };
    const record = plannerToRecord(named);
    colonyProjects.set({
      version: 3,
      state: { projects: { [record.id]: record } },
    });
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Your sites (2)' }),
    );
    await fireEvent.click(
      within(screen.getByTestId('plan-panel-sites')).getByRole('button', {
        name: 'Step 4 of the plan',
      }),
    );
    expect(screen.getByTestId('plan-panel-sites')).not.toBeVisible();
    expect(screen.getByRole('tab', { name: /Build order/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  },
  HEAVY,
);
