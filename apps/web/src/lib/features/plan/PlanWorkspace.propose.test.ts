// The Plan page with a real system and its real plan: a layout the solver
// proposed is taken into the plan the page keeps. (The pane's own tests are
// in PlanPropose.test.ts; this is the page around it.)
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ask } from '$lib/components/kit/ask';
import {
  evaluateV3Plan,
  getHaul,
  getHaulSites,
  getPlanSystem,
  getV3PlanCatalogue,
  listV3PlanBodies,
  proposeV3Plan,
  type PlanBodiesV1,
  type PlanEvaluationV1,
  type PlanFacilityV1,
  type PlanProposalsV1,
  type PlanProposeRequestV1,
} from '$lib/api';
import { queryClient } from '$lib/api/query';
import { auth, type AuthState } from '$lib/auth/auth';
import { colonyProjects } from '$lib/persistence/stores';
import { lateParts } from './late-parts';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import realCheck from './__fixtures__/plan-evaluate-real.json';
import real from './__fixtures__/plan-propose-real.json';
import statGoals from './__fixtures__/plan-stat-goals-real.json';
import {
  findPlannerProject,
  plannerToRecord,
  recordToPlanner,
  type PlannerModel,
  type PlannerSite,
} from './model';
import { remember, type Ask } from './propose';

vi.mock('$lib/components/kit/ask', () => ({ ask: vi.fn() }));
beforeEach(() => void vi.mocked(ask).mockReset());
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

function save(plan: PlannerModel): void {
  const record = plannerToRecord(plan);
  colonyProjects.set({
    version: 3,
    state: { projects: { [record.id]: record } },
  });
}

beforeEach(() => {
  localStorage.clear();
  colonyProjects.hydrate();
  queryClient.clear();
  save(model);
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
    markets: true,
    goals: [],
    switches: {
      fill: false,
      keepPlanned: null,
      usePredicted: null,
      mayDemolish: null,
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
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
    vi.mocked(ask).mockResolvedValue(true);
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Work it out for me' }),
    );
    await fireEvent.click(await screen.findByTestId('plan-propose-go'));
    await screen.findByTestId('plan-propose-result');
    // The page sent what the route was really asked with for this plan.
    expect(vi.mocked(proposeV3Plan).mock.lastCall![0]).toEqual(
      real.request as PlanProposeRequestV1,
    );
    expect(kept().sites).toHaveLength(50);

    // The slider opens at the strongest layout: 79 new builds.
    const people = () =>
      screen
        .getByTestId('plan-propose-people')
        .querySelector('.people-line')
        ?.textContent?.replace(/\s+/g, ' ');
    const before = people();
    expect(before).toMatch(/^People when full About .* Your plan now: /u);
    await fireEvent.click(screen.getByTestId('plan-propose-take'));
    expect(screen.getByTestId('plan-propose-taken')).toHaveTextContent(
      'Done. The 79 builds are in your plan, at the end of the build order.',
    );
    // The button is gone: the focus is on what is said in its place. The
    // builds are not counted a second time on top of the plan that has them.
    await vi.waitFor(() =>
      expect(screen.getByTestId('plan-propose-taken')).toHaveFocus(),
    );
    expect(people()).toBe(before);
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
    // They cannot be added a second time by a second press, and one Undo
    // takes them all out.
    expect(screen.queryByTestId('plan-propose-take')).toBeNull();
    const [undo] = screen.getAllByRole('button', { name: 'Undo' });
    expect(undo).toHaveAttribute('title', 'Undo: 79 worked-out builds added');
    await fireEvent.click(undo);
    await vi.waitFor(() => expect(kept().sites).toHaveLength(50));
  },
  HEAVY,
);

it(
  'says when the plan has changed since, and works it out again',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Work it out for me' }),
    );
    await fireEvent.click(await screen.findByTestId('plan-propose-go'));
    await screen.findByTestId('plan-propose-result');
    expect(screen.queryByTestId('plan-propose-stale')).toBeNull();
    // Another tab takes the last build out of the plan.
    const plan = kept();
    save({ ...plan, sites: plan.sites.slice(0, -1) });
    const stale = await screen.findByTestId('plan-propose-stale');
    expect(stale).toHaveTextContent('Your plan has changed since.');
    expect(screen.getByTestId('plan-propose-take')).toBeDisabled();
    await fireEvent.click(
      within(stale).getByRole('button', { name: 'Work it out again' }),
    );
    await vi.waitFor(() =>
      expect(screen.queryByTestId('plan-propose-stale')).toBeNull(),
    );
    expect(vi.mocked(proposeV3Plan).mock.lastCall![0].plan.sites).toHaveLength(
      49,
    );
    expect(screen.getByTestId('plan-propose-take')).toBeEnabled();
  },
  HEAVY,
);

it(
  '"Improve" beside a low stat in the Summary opens the panel on that stat',
  async () => {
    vi.mocked(evaluateV3Plan).mockResolvedValue({
      ...(realCheck.answer as unknown as PlanEvaluationV1),
      stats: statGoals.stats,
      stats_weighted: statGoals.stats_weighted,
    });
    // The page asks for the plan's check a moment after it has the plan. That
    // time is passed here and not waited for: a search by role goes through all
    // of a fifty-site plan, and made again and again while the page is still
    // being drawn it holds up what it waits for.
    await lateParts.wanted();
    vi.useFakeTimers();
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await vi.advanceTimersByTimeAsync(300);
    vi.useRealTimers();
    expect(evaluateV3Plan).toHaveBeenCalled();
    // Security is the one stat below nothing in this plan.
    const improve = screen.getAllByRole('button', { name: /^Improve/ });
    expect(improve.map((one) => one.getAttribute('aria-label'))).toEqual([
      'Improve security',
    ]);
    await fireEvent.click(improve[0]);
    expect(await screen.findByLabelText('Security: at least')).toHaveValue(5);
    // The markets asked for before are put aside, not thrown away.
    expect(screen.queryByTestId('plan-propose-ask')).toBeNull();
    await fireEvent.click(screen.getByTestId('plan-propose-go'));
    await screen.findByTestId('plan-propose-result');
    const asked = vi.mocked(proposeV3Plan).mock.lastCall![0];
    expect(asked).toEqual({
      ...statGoals.security.request,
      fill: false,
      plan: asked.plan,
    });
    await fireEvent.click(screen.getByTestId('plan-propose-change'));
    await fireEvent.click(screen.getByTestId('plan-propose-markets'));
    expect(screen.getAllByTestId('plan-propose-ask')).toHaveLength(2);
    // Built so far is no guide to what the plan lacks: nothing is offered.
    await fireEvent.click(screen.getByRole('button', { name: 'Built so far' }));
    expect(screen.queryByRole('button', { name: /^Improve/ })).toBeNull();
  },
  HEAVY,
);

it(
  'an empty plan offers it, asks for the first port, and puts that in the plan',
  async () => {
    save({ ...model, sites: [] });
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await fireEvent.click(await screen.findByTestId('plan-start-propose'));
    await screen.findByTestId('plan-propose-first');
    const star = (real.bodies as PlanBodiesV1).bodies.find(
      (body) => body.is_main_star,
    )!;
    await fireEvent.change(screen.getByLabelText('Where is it?'), {
      target: { value: star.body_id },
    });
    await fireEvent.change(screen.getByLabelText('What kind of port?'), {
      target: { value: 'coriolis_station' },
    });
    await fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(
      kept().sites.map((site) => [
        site.facility_id,
        site.body_ref,
        site.status,
      ]),
    ).toEqual([['coriolis_station', star.body_id, 'planned']]);
    // And on to what should get better, with the focus.
    expect(screen.getByText('What should get better?')).toBeInTheDocument();
    await vi.waitFor(() =>
      expect(document.activeElement).toHaveAttribute('data-propose-top'),
    );
  },
  HEAVY,
);

it(
  'says beside a layout what is built so far, with the number the Summary has for it',
  async () => {
    // Plan's own answer for this very plan.
    vi.mocked(evaluateV3Plan).mockResolvedValue(
      realCheck.answer as unknown as PlanEvaluationV1,
    );
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await fireEvent.click(
      await screen.findByRole('button', { name: 'Work it out for me' }),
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
