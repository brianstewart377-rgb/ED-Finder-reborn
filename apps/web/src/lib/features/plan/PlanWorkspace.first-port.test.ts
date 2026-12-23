// "This was not the first port" on the page, with a real system, its real
// fifty-build plan and a member's real construction sites (from Haul).
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { get } from 'svelte/store';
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
import {
  plannerToRecord,
  recordToPlanner,
  type PlannerModel,
  type PlannerSite,
} from './model';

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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Each test renders the whole page for a real fifty-site plan, which takes
// seconds on a busy CI runner.
const HEAVY = 20_000;
const LINKS = 'edfinder.plan.joined-sites';
/** The plan as the browser has it. */
const saved = (): PlannerSite[] =>
  recordToPlanner(Object.values(get(colonyProjects).value.state.projects)[0])
    .sites;
const ids = () => saved().map((site) => site.site_id);
const [first, second] = model.sites;

async function openCard(site: PlannerSite): Promise<HTMLElement> {
  await fireEvent.click(
    await waitFor(() => {
      const tile = document.querySelector<HTMLElement>(
        `[data-plan-tile="${site.site_id}"]`,
      );
      expect(tile).not.toBeNull();
      return tile!;
    }),
  );
  return waitFor(() => {
    const card = document.querySelector<HTMLElement>(
      `[data-plan-site-card="${site.site_id}"]`,
    );
    expect(card).not.toBeNull();
    return card!;
  });
}

it(
  'puts the port the member names first, keeps the links, and one Undo takes it back',
  async () => {
    // Both ports are linked to a real site.
    const links = {
      [String(sites[0].market_id)]: first.site_id,
      [String(sites[1].market_id)]: second.site_id,
    };
    localStorage.setItem(LINKS, JSON.stringify(links));
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const card = await openCard(first);
    // Its type and its body are locked, as in the game.
    expect(within(card).getByLabelText('Body')).toBeDisabled();
    await fireEvent.click(
      within(card).getByRole('button', { name: 'This was not the first port' }),
    );
    expect(card).toHaveTextContent('Which one was?');
    const list = within(card).getByRole('list', { name: 'Which one was?' });
    // Every other port of the plan, the finished ones first, and nothing else.
    const offered = [
      ...list.querySelectorAll<HTMLElement>('[data-first-port]'),
    ].map((button) => button.dataset.firstPort);
    const ports = new Set(
      real.facilities.flatMap((one) => (one.is_port ? [one.id] : [])),
    );
    expect([...offered].sort()).toEqual(
      model.sites
        .slice(1)
        .filter(
          (site) => ports.has(site.facility_id) && site.status !== 'demolished',
        )
        .map((site) => site.site_id)
        .sort(),
    );
    expect(offered[0]).toBe(second.site_id);
    const choice = within(list).getAllByRole('button')[0];
    expect(choice).toHaveFocus();
    expect(choice).toHaveTextContent(/^Step 2 Scientific outpost .*Finished$/u);
    await fireEvent.click(choice);

    // The two have changed places, and nothing else has moved or changed.
    const after = [second, first, ...model.sites.slice(2)];
    expect(saved()).toEqual(after);
    // The card stays, says what happened, and can be changed now.
    const said = within(card).getByText(/is the first port now/u);
    expect(said.closest('[role="status"]')).toHaveFocus();
    expect(card).toHaveTextContent(
      'This one is step 2, and you can change it.',
    );
    expect(within(card).getByLabelText('Body')).toBeEnabled();
    expect(JSON.parse(localStorage.getItem(LINKS)!)).toEqual(links);

    await fireEvent.click(screen.getByRole('button', { name: /^Undo/ }));
    expect(saved()).toEqual(model.sites);
    expect(screen.getByRole('button', { name: /^Undo/ })).toBeDisabled();
    expect(
      within(card).getByRole('button', { name: 'This was not the first port' }),
    ).toBeVisible();
  },
  HEAVY,
);

it(
  'still does it after the page is opened again, and protects the new first port',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await openCard(first);
    cleanup();
    colonyProjects.hydrate();
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const card = await openCard(first);
    await fireEvent.click(
      within(card).getByRole('button', { name: 'This was not the first port' }),
    );
    // Cancel leaves it all as it was.
    await fireEvent.click(within(card).getByRole('button', { name: 'Cancel' }));
    expect(ids()).toEqual(model.sites.map((site) => site.site_id));
    const again = within(card).getByRole('button', {
      name: 'This was not the first port',
    });
    expect(again).toHaveFocus();
    await fireEvent.click(again);
    await fireEvent.click(
      card.querySelector<HTMLElement>(`[data-first-port="${second.site_id}"]`)!,
    );
    cleanup();
    colonyProjects.hydrate();
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const now = await openCard(second);
    expect(ids().slice(0, 2)).toEqual([second.site_id, first.site_id]);
    expect(within(now).getByLabelText('Body')).toBeDisabled();
    expect(
      within(now).getByRole('button', { name: 'This was not the first port' }),
    ).toBeVisible();
    const old = await openCard(first);
    expect(within(old).getByLabelText('Body')).toBeEnabled();
    expect(
      within(old).queryByRole('button', {
        name: 'This was not the first port',
      }),
    ).toBeNull();
  },
  HEAVY,
);

it(
  'says what to do when the plan has no other port',
  async () => {
    const record = plannerToRecord({ ...model, sites: [first] });
    colonyProjects.set({
      version: 3,
      state: { projects: { [record.id]: record } },
    });
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const card = await openCard(first);
    await fireEvent.click(
      within(card).getByRole('button', { name: 'This was not the first port' }),
    );
    expect(card).toHaveTextContent('The plan has no other port.');
    await fireEvent.click(within(card).getByRole('button', { name: 'OK' }));
    expect(saved()).toEqual([first]);
  },
  HEAVY,
);
