// The Plan page with a real system and its real plan, and the member's real
// construction sites (from Haul) shown in a side panel beside it. (The list's
// own tests are in PlanHaulSites.test.ts; this is the page around it.)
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
import { fits } from '$lib/look/__fixtures__/a-window';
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
  removeHaulBuild,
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
  removeHaulBuild: vi.fn(),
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
        name: 'Your sites (2)',
      }),
    ).toBeVisible();
    expect(panel).toHaveTextContent('Your construction sites here, from Haul');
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
    await screen.findByRole('button', { name: 'Work it out for me' });
    expect(screen.queryByRole('button', { name: /^Your sites/ })).toBeNull();
    cleanup();
    vi.mocked(getHaulSites).mockResolvedValue({ sites });
    signIn(false);
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await screen.findByRole('button', { name: 'Work it out for me' });
    expect(screen.queryByRole('button', { name: /^Your sites/ })).toBeNull();
  },
  HEAVY,
);

it(
  "closes the panel when a site's step is chosen, and opens that step's card",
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
    // The step's card opens where the member is, as from the Summary, and
    // its tile is chosen: Build order does not open for it.
    expect(document.querySelector('[data-plan-site-card] h2')).toHaveFocus();
    expect(
      document.querySelector(
        `[data-plan-site-card="${model.sites[3].site_id}"]`,
      ),
    ).not.toBeNull();
    expect(
      document.querySelector(`[data-plan-tile="${model.sites[3].site_id}"]`),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('plan-panel-order')).not.toBeVisible();
  },
  HEAVY,
);

it(
  'links a planned step to the site just docked at with "Docked? Build it", and Your sites shows and can undo it',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await screen.findByRole('button', { name: 'Your sites (2)' });
    // A step that is planned and in orbit, as both real sites are.
    const at = model.sites.findIndex(
      (site) => site.status === 'planned' && site.slot_kind === 'orbital',
    );
    const step = model.sites[at];
    const [newest] = [...sites].sort((a, b) =>
      b.read_at.localeCompare(a.read_at),
    );
    await fireEvent.click(screen.getByRole('button', { name: /^Build order/ }));
    // Haul has read sites here that are no step yet: the page says so.
    expect(await screen.findByTestId('plan-docked-notice')).toHaveTextContent(
      newest.site_name ?? '',
    );
    // The step's card has the button; the row has none.
    expect(screen.queryByTestId(`plan-docked-${step.site_id}`)).toBeNull();
    await fireEvent.click(
      document
        .getElementById(`plan-step-${step.site_id}`)!
        .querySelector<HTMLElement>('[data-step-open]')!,
    );
    const open = await screen.findByTestId(`plan-docked-${step.site_id}`);
    expect(open.closest('[data-plan-site-card]')).not.toBeNull();
    await fireEvent.click(open);
    const box = screen.getByTestId('plan-docked-box');
    const first = within(box).getAllByRole('radio')[0] as HTMLInputElement;
    expect(Number(first.value)).toBe(newest.market_id);
    await fireEvent.click(within(box).getByTestId('plan-docked-yes'));

    // The plan has moved on and taken the game's name, and it is saved.
    const saved = (): PlannerSite =>
      recordToPlanner(
        Object.values(get(colonyProjects).value.state.projects)[0],
      ).sites.find((site) => site.site_id === step.site_id) as PlannerSite;
    await vi.waitFor(() => expect(saved().status).toBe('building'));
    expect(saved().name).toBe(newest.site_name);
    // The link is kept in this browser.
    expect(
      JSON.parse(localStorage.getItem('edfinder.plan.joined-sites') ?? '{}'),
    ).toEqual({ [String(newest.market_id)]: step.site_id });
    // The step shows the real site in place of the button.
    expect(
      await screen.findByTestId(`plan-real-site-${step.site_id}`),
    ).toHaveTextContent('In game:');
    expect(screen.queryByTestId(`plan-docked-${step.site_id}`)).toBeNull();
    // The card has the site's name as its own by now: said once.
    expect(screen.getByTestId('plan-card-real-site')).toHaveTextContent(
      /^In game \d+% done, /u,
    );

    // Your sites says the same, at once, and can undo it.
    await fireEvent.click(
      screen.getByRole('button', { name: 'Your sites (2)' }),
    );
    const row = screen.getByTestId(`plan-haul-site-${newest.market_id}`);
    expect(
      within(row).getByRole('button', { name: `Step ${at + 1} of the plan` }),
    ).toBeVisible();
    await fireEvent.click(
      within(row).getByRole('button', { name: 'Not this step' }),
    );
    await vi.waitFor(() =>
      expect(
        JSON.parse(localStorage.getItem('edfinder.plan.joined-sites') ?? '{}'),
      ).toEqual({}),
    );
  },
  HEAVY,
);

it.each([1568, 390])(
  'has "Docked? Build it" one press from a build just added: its tile opens its card, at %i px',
  async (width) => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) =>
        Object.assign(new EventTarget(), {
          matches: fits(query, width),
          media: query,
        }),
      ),
    );
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await waitFor(() =>
      expect(document.querySelector('[data-plan-body]')).not.toBeNull(),
    );
    const tiles = () =>
      [...document.querySelectorAll<HTMLElement>('[data-plan-tile]')].map(
        (tile) => tile.dataset.planTile!,
      );
    const before = new Set(tiles());
    await fireEvent.click(
      document.querySelector('[data-plan-body] .add-build:not(:disabled)')!,
    );
    await fireEvent.click(
      document.querySelector(
        '.facility-picker-dialog [data-facility-id="orbital_outpost_civilian"]',
      )!,
    );
    await fireEvent.click(document.querySelector('[data-add-to-plan]')!);
    const [added] = tiles().filter((id) => !before.has(id));
    expect(added).toBeTruthy();
    await fireEvent.click(
      document.querySelector(`[data-plan-tile="${added}"]`)!,
    );
    const card = document.querySelector<HTMLElement>(
      `[data-plan-site-card="${added}"]`,
    )!;
    // Haul knows the member's sites once it has answered.
    const button = await within(card).findByRole('button', {
      name: 'Docked? Build it',
    });
    expect(button).toBeVisible();
    await fireEvent.click(button);
    expect(within(card).getByTestId('plan-docked-box')).toHaveTextContent(
      'Have you placed step 51',
    );
  },
  HEAVY,
);

it(
  "takes a linked step's site off Haul when the step is set to demolished and the member says yes",
  async () => {
    // A step that is being built carries the name of the first real site.
    const at = model.sites.findIndex((site) => site.status === 'building');
    const [gone, stays] = sites;
    const named = {
      ...model,
      sites: model.sites.map((site, index) =>
        index === at ? { ...site, name: gone.site_name ?? '' } : site,
      ),
    };
    const record = plannerToRecord(named);
    colonyProjects.set({
      version: 3,
      state: { projects: { [record.id]: record } },
    });
    // Once it is taken off, Haul answers with the other site alone.
    vi.mocked(removeHaulBuild).mockImplementation(async (marketId) => {
      vi.mocked(getHaulSites).mockResolvedValue({ sites: [stays] });
      return { market_id: marketId, removed_at: '2026-12-21T09:00:00Z' };
    });
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await screen.findByRole('button', { name: 'Your sites (2)' });
    await fireEvent.click(screen.getByRole('button', { name: /^Build order/ }));
    const step = model.sites[at];
    expect(
      await screen.findByTestId(`plan-real-site-${step.site_id}`),
    ).toBeVisible();
    // The member sets it to demolished on its card, which its name opens.
    await fireEvent.click(
      document
        .getElementById(`plan-step-${step.site_id}`)!
        .querySelector<HTMLButtonElement>('[data-step-open]')!,
    );
    const card = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        `[data-plan-site-card="${step.site_id}"]`,
      );
      expect(found).not.toBeNull();
      return found!;
    });
    await fireEvent.change(
      within(card).getByRole('combobox', { name: 'Status' }),
      { target: { value: 'demolished' } },
    );
    const strip = await screen.findByTestId('plan-off-haul');
    // It asks on the card, under Status.
    expect(card.contains(strip)).toBe(true);
    expect(strip).toHaveTextContent(`Take ${gone.site_name} off Haul too?`);
    // The site asked about is not also listed as "not in the plan yet".
    expect(screen.getByTestId('plan-docked-notice')).not.toHaveTextContent(
      gone.site_name ?? '',
    );
    expect(removeHaulBuild).not.toHaveBeenCalled();
    await fireEvent.click(within(strip).getByTestId('plan-off-haul-yes'));
    await vi.waitFor(() =>
      expect(removeHaulBuild).toHaveBeenCalledWith(gone.market_id),
    );
    expect(removeHaulBuild).toHaveBeenCalledTimes(1);
    // The page asked Haul again: one site is left here.
    expect(
      await screen.findByRole('button', { name: 'Your sites (1)' }),
    ).toBeVisible();
    await vi.waitFor(() =>
      expect(screen.getByTestId('plan-off-haul')).toHaveTextContent(
        'is off your Haul list.',
      ),
    );
  },
  HEAVY,
);

it(
  "shows in the Summary's haul how far along the real sites linked to steps are",
  async () => {
    // Both real sites said to be steps being built, in this browser, as
    // "Docked? Build it" or Your sites keeps it; neither step has its name.
    const building = model.sites.filter((site) => site.status === 'building');
    localStorage.setItem(
      'edfinder.plan.joined-sites',
      JSON.stringify({
        [String(sites[0].market_id)]: building[0].site_id,
        [String(sites[1].market_id)]: building[1].site_id,
      }),
    );
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await screen.findByRole('button', { name: 'Your sites (2)' });
    // EDDI's two lists are of April 2025, so Haul counts neither by itself.
    expect(
      document.querySelector(
        '[data-plan-summary] [data-summary-haul="building"] dd',
      ),
    ).toHaveTextContent(
      /^2 builds that may be finished: you have not docked there for two weeks$/,
    );
  },
  HEAVY,
);
