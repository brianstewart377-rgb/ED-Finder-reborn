// The Plan page with a real system and its real plan: a layout the solver
// proposed is taken into the plan the page keeps. (The pane's own tests are
// in PlanPropose.test.ts; this is the page around it.)
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  evaluateV3Plan,
  getHaul,
  getHaulSites,
  getPlanSystem,
  getV3PlanCatalogue,
  listV3PlanBodies,
  proposeV3Plan,
  type PlanBodiesV1,
  type PlanFacilityV1,
  type PlanEvaluationV1,
  type PlanProposalsV1,
  type PlanProposeRequestV1,
} from '$lib/api';
import { queryClient } from '$lib/api/query';
import { auth, type AuthState } from '$lib/auth/auth';
import { colonyProjects } from '$lib/persistence/stores';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import realEvaluation from './__fixtures__/plan-evaluate-real.json';
import real from './__fixtures__/plan-propose-real.json';
import {
  findPlannerProject,
  plannerToRecord,
  recordToPlanner,
  type PlannerModel,
  type PlannerSite,
} from './model';
import { remember, type Ask } from './propose';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  evaluateV3Plan: vi.fn(),
  getHaul: vi.fn(),
  getHaulSites: vi.fn(),
  getPlanSystem: vi.fn(),
  getV3PlanCatalogue: vi.fn(),
  listV3PlanBodies: vi.fn(),
  proposeV3Plan: vi.fn(),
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
const answer = real.answer as PlanProposalsV1;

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
  vi.mocked(proposeV3Plan).mockResolvedValue(answer);
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated: true,
    loading: false,
    user: { account_id: 'account-one', commander_name: null, is_owner: false },
    ownerClaimAvailable: false,
    error: null,
  });
  // The member asked for these two markets before, with Fill off.
  remember(SYSTEM, {
    asks: real.asks as Ask[],
    switches: { fill: false, keepPlanned: false, usePredicted: true },
  });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
});

// It renders the whole page for a real fifty-site plan, as the tests in
// PlanWorkspace.sites.test.ts do, and took 5.35 s on a CI runner on
// 21 December, past the default five seconds; it gets their time limit.
const HEAVY = 20_000;

it(
  'asks the route with the plan the page keeps, and takes a proposed layout into it',
  async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Propose builds' }),
    );
    await fireEvent.click(await screen.findByTestId('plan-propose-go'));
    await screen.findByTestId('plan-propose-result');
    // The page sent what the route was really asked with for this plan.
    expect(vi.mocked(proposeV3Plan).mock.calls[0][0]).toEqual(
      real.request as PlanProposeRequestV1,
    );
    expect(kept().sites).toHaveLength(50);

    // The slider opens at the strongest layout: 79 new builds.
    await fireEvent.click(screen.getByTestId('plan-propose-take'));
    expect(screen.getByTestId('plan-propose-taken')).toHaveTextContent(
      '79 new builds taken into the plan.',
    );
    // The plan the page keeps now has them: the 24 planned sites that were
    // set aside are gone, and the 79 follow what is built or being built.
    const after = kept();
    const strongest = answer.stops.at(-1)!;
    expect(after.sites).toHaveLength(50 - 24 + 79);
    expect(
      after.sites.some((site) => answer.set_aside.includes(site.site_id)),
    ).toBe(false);
    expect(
      after.sites
        .slice(-79)
        .map((site) => [
          site.facility_id,
          site.body_ref,
          site.slot_kind,
          site.status,
        ]),
    ).toEqual(
      strongest.new_sites.map((site) => [
        site.facility_id,
        site.body_ref,
        site.slot_kind,
        'planned',
      ]),
    );
    expect(after.slots).toEqual(model.slots);
    expect(document.getElementById('plan-tool-order')).toHaveTextContent(
      '(105)',
    );
    // The layouts were worked out for the plan as it was, and say so.
    expect(await screen.findByTestId('plan-propose-stale')).toBeInTheDocument();
    expect(screen.getByTestId('plan-propose-take')).toBeDisabled();
  },
  HEAVY,
);

it(
  'says beside a layout what is built so far, with the number the Summary has for it',
  async () => {
    // Plan's own answer for this very plan.
    vi.mocked(evaluateV3Plan).mockResolvedValue(
      realEvaluation.answer as unknown as PlanEvaluationV1,
    );
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Propose builds' }),
    );
    await fireEvent.click(await screen.findByTestId('plan-propose-go'));
    await vi.waitFor(() =>
      expect(
        screen
          .getByTestId('plan-propose-points')
          .textContent?.replace(/\s+/g, ' ')
          .trim(),
      ).toMatch(/^Built so far T2 \+1 T3 −12 Whole plan built, with these/),
    );
  },
  HEAVY,
);
