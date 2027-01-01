// "Plan here" from Find: what Find advised stands on the plan, with a way to
// the body and to the solver, and changes nothing by itself. The system and
// its plan are real, as in PlanWorkspace.propose.test.ts; what Find says of it
// is made up from one of its bodies, in the shape the address carries.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { get } from 'svelte/store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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
  findPlannerProject,
  plannerToRecord,
  recordToPlanner,
  type PlannerModel,
  type PlannerSite,
} from './model';
import type { FindAdvice } from './find-advice';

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

// A real system and its plan, with Plan's own routes' answers for them (the
// fixture says how each was asked).
const SYSTEM = real.bodies.system_id64;
const model: PlannerModel = {
  system_id64: SYSTEM,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};

function kept(): PlannerModel {
  const record = findPlannerProject(
    get(colonyProjects).value.state.projects,
    SYSTEM,
  );
  return recordToPlanner(record!);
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
  // The plan's own check is not what is looked at here: it is left waiting.
  vi.mocked(evaluateV3Plan).mockReturnValue(new Promise(() => {}));
  vi.mocked(getHaulSites).mockResolvedValue({ sites: [] });
  vi.mocked(getHaul).mockResolvedValue({
    hold_size_t: 784,
    hold_size_at: '2026-12-01T10:00:00Z',
    carrier_at: null,
    builds: [],
    together: { goods: [], left_t: 0, to_buy_t: 0, trips: null },
  });
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated: true,
    loading: false,
    user: { account_id: 'account-one', commander_name: null, is_owner: false },
    ownerClaimAvailable: false,
    error: null,
  });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
});

// The whole page for a real fifty-site plan: see PlanWorkspace.propose.test.ts.
const HEAVY = 20_000;
const BODY_2 = '252206655919040025';
const advice: FindAdvice = {
  body: BODY_2,
  builds: [{ economy: 'Refinery', facility: 'refinery', count: 3 }],
};
const line = () => screen.findByRole('region', { name: 'From Find' });

it(
  'says what Find advised, shows the body and fills in the solver, and changes no plan',
  async () => {
    const before = kept();
    const onadviceaway = vi.fn();
    render(PlanWorkspaceTestHost, { systemId: SYSTEM, advice, onadviceaway });
    const said = await line();
    expect(said).toHaveTextContent(
      'From Find: Refinery at body 2, a port and 3 Refinery hubs.',
    );
    // The plan has nothing there: see FromFind.test.ts for one that has.
    expect(said.querySelector('[data-from-find-builds]')).toBeNull();
    // Its orbital slots are typed in this plan: nothing is asked for.
    expect(said.querySelector('[data-from-find-orbit]')).toBeNull();
    expect((await axe.run(said)).violations).toEqual([]);

    await fireEvent.click(
      within(said).getByRole('button', { name: 'Show body 2' }),
    );
    await vi.waitFor(() =>
      expect(
        document.querySelector(`[data-plan-body-card="${BODY_2}"]`),
      ).toBeInTheDocument(),
    );

    await fireEvent.click(
      within(said).getByRole('button', { name: 'Work it out for me' }),
    );
    const panel = document.querySelector<HTMLElement>('#plan-panel-propose')!;
    expect(panel).toBeVisible();
    await vi.waitFor(() =>
      expect(
        [...panel.querySelectorAll('select')]
          .slice(0, 2)
          .map((select) => select.value),
      ).toEqual([BODY_2, 'Refinery']),
    );

    await fireEvent.click(
      within(said).getByRole('button', { name: 'Take away what Find said' }),
    );
    expect(onadviceaway).toHaveBeenCalledOnce();
    expect(kept()).toEqual(before);
  },
  HEAVY,
);

it(
  'begins an empty plan with it: one box, and its orange key asks for what Find advised',
  async () => {
    const bare = plannerToRecord({ ...model, sites: [] });
    colonyProjects.set({
      version: 3,
      state: { projects: { [bare.id]: bare } },
    });
    render(PlanWorkspaceTestHost, { systemId: SYSTEM, advice });
    const start = await screen.findByTestId('plan-start');
    expect(
      within(start).getByRole('region', { name: 'From Find' }),
    ).toHaveTextContent('Refinery at body 2, a port and 3 Refinery hubs.');
    expect(start.querySelector('[data-from-find-builds]')).toBeNull();
    expect(start).not.toHaveTextContent(
      'Say what the system should be good at',
    );
    // The bar has the key too; in the box it stands once.
    expect(
      within(start).getAllByRole('button', { name: 'Work it out for me' }),
    ).toHaveLength(1);
    await fireEvent.click(screen.getByTestId('plan-start-propose'));
    const panel = document.querySelector<HTMLElement>('#plan-panel-propose')!;
    const star = (real.bodies as PlanBodiesV1).bodies.find(
      (body) => body.is_main_star,
    )!;
    await fireEvent.change(
      await within(panel).findByLabelText('Where is it?'),
      {
        target: { value: star.body_id },
      },
    );
    await fireEvent.change(within(panel).getByLabelText('What kind of port?'), {
      target: { value: 'coriolis_station' },
    });
    await fireEvent.click(within(panel).getByRole('button', { name: 'Next' }));
    // After the first port Find's advice is still what is asked for.
    await vi.waitFor(() =>
      expect(
        [...panel.querySelectorAll('select')]
          .slice(0, 2)
          .map((select) => select.value),
      ).toEqual([BODY_2, 'Refinery']),
    );
  },
  HEAVY,
);

it(
  'asks for the one count the solver needs, where the body has no ground',
  async () => {
    // Body 9 cannot be landed on, and nobody counted its orbital slots.
    const bare = plannerToRecord({ ...model, sites: [], slots: {} });
    colonyProjects.set({
      version: 3,
      state: { projects: { [bare.id]: bare } },
    });
    render(PlanWorkspaceTestHost, {
      systemId: SYSTEM,
      advice: { ...advice, body: '576465829089715737' },
    });
    const said = await line();
    expect(said).toHaveTextContent('Count its orbital slots in the game');
    expect(
      within(said).queryByRole('button', { name: 'Work it out for me' }),
    ).toBeNull();
    // The key of the box still opens the panel, with nothing filled in.
    await fireEvent.click(screen.getByTestId('plan-start-propose'));
    expect(await screen.findByTestId('plan-propose-first')).toBeVisible();
  },
  HEAVY,
);

it(
  'says nothing of a body the system does not have',
  async () => {
    render(PlanWorkspaceTestHost, {
      systemId: SYSTEM,
      advice: { ...advice, body: '1' },
    });
    await screen.findAllByRole('button', { name: 'Work it out for me' });
    expect(screen.queryByRole('region', { name: 'From Find' })).toBeNull();
  },
  HEAVY,
);
