// "Put in a buildable order" on the whole page: the new order is kept as one
// change, which one press of Undo puts back. On a real system's real plan,
// with Plan's own answers to the page's checks and to every check the button
// makes (each fixture's `source` says how it was made).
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
  evaluateV3Plan,
  getHaul,
  getHaulSites,
  getPlanSystem,
  getV3PlanCatalogue,
  listV3PlanBodies,
  type PlanBodiesV1,
  type PlanEvaluationV1,
  type PlanRequestV1,
} from '$lib/api';
import { queryClient } from '$lib/api/query';
import { colonyProjects } from '$lib/persistence/stores';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import {
  bodies,
  facilities,
  REAL_END,
  recorded,
  recordedAnswer,
  reordered,
  starts,
  systemName,
} from './__fixtures__/auto-order-real';
import { planKey } from './history';
import {
  findPlannerProject,
  plannerToRecord,
  recordToPlanner,
  type PlannerModel,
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

const SYSTEM = bodies.system_id64;
// Each test renders the whole page for a real fifty-site plan: the default
// five seconds is too short on CI.
const HEAVY = 30_000;
const { model, request: startRequest } = starts.real();

function kept(): PlannerModel {
  const record = findPlannerProject(
    get(colonyProjects).value.state.projects,
    SYSTEM,
  );
  return recordToPlanner(record!);
}
const order = (plan: PlannerModel) => plan.sites.map((site) => site.site_id);
/** Undo in the panel itself: the panel covers the command bar's own. */
const undo = () =>
  within(screen.getByTestId('plan-panel-order')).getByRole('button', {
    name: 'Undo',
  });
const auto = () =>
  screen.getByRole('button', { name: 'Put in a buildable order' });

/** Plan's check, from the recordings: the page's own check of the plan as
 * it is (the whole answer), and the recorded answer for any order the
 * button asked about. Anything else was never recorded. */
function answer(request: PlanRequestV1): PlanEvaluationV1 {
  const asked = request.sites.map((site) => site.site_id);
  expect(request).toEqual(reordered(startRequest, asked));
  if (asked.join() === order(model).join())
    return structuredClone(evaluated.answer) as PlanEvaluationV1;
  const found = recorded.plans.real.answers.find(
    (item) => item.order.join() === asked.join(),
  );
  if (!found) throw new Error('No answer recorded for this order');
  return recordedAnswer(found.answer);
}

beforeEach(() => {
  localStorage.clear();
  colonyProjects.hydrate();
  queryClient.clear();
  const record = plannerToRecord(model, undefined, { systemName });
  colonyProjects.set({
    version: 3,
    state: { projects: { [record.id]: record } },
  });
  vi.mocked(getV3PlanCatalogue).mockResolvedValue({
    rulebook_release: 'test',
    facilities,
  });
  vi.mocked(listV3PlanBodies).mockResolvedValue(
    bodies as unknown as PlanBodiesV1,
  );
  vi.mocked(getPlanSystem).mockResolvedValue({
    name: systemName,
  } as Awaited<ReturnType<typeof getPlanSystem>>);
  vi.mocked(evaluateV3Plan).mockImplementation(async (request) =>
    answer(request),
  );
  vi.mocked(getHaulSites).mockResolvedValue({ sites: [] });
  vi.mocked(getHaul).mockReturnValue(new Promise(() => {}));
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
});

it(
  'keeps the new order as one change, which one press of Undo puts back',
  async () => {
    render(PlanWorkspaceTestHost, {
      systemId: SYSTEM,
      activeTab: 'build-order',
    });
    // Once the page has checked the plan, there are steps to help.
    await waitFor(
      () => expect(auto()).toHaveAttribute('aria-disabled', 'false'),
      { timeout: 10_000 },
    );
    const before = vi.mocked(evaluateV3Plan).mock.calls.length;
    auto().focus();
    await fireEvent.click(auto());
    const words =
      'Moved 9 steps. Still blocked: Step 48 Dodecahedron — no later step earns Tier 3 points. 1 more step further down is also blocked.';
    await waitFor(
      () =>
        expect(screen.getByTestId('plan-order-result')).toHaveTextContent(
          words,
        ),
      { timeout: 10_000 },
    );
    // Ten checks, each of the plan in an order the button tried.
    expect(
      vi.mocked(evaluateV3Plan).mock.calls.length - before,
    ).toBeGreaterThanOrEqual(10);
    // The plan kept in this browser is in its new order, and nothing else
    // about it changed.
    expect(order(kept())).toEqual(REAL_END);
    expect(kept().slots).toEqual(model.slots);
    expect(undo()).toHaveAttribute('title', 'Undo: Build order rearranged');
    // Focus stayed on the button through the run and the page's new check.
    expect(auto()).toHaveFocus();

    await fireEvent.click(undo());
    expect(planKey(kept())).toBe(planKey(model));
    expect(undo()).toBeDisabled();
    // The account went with the order it was about.
    expect(screen.queryByTestId('plan-order-result')).toBeNull();
  },
  HEAVY,
);

it(
  'keeps working with Build order closed, and has what it did when the panel is opened again',
  async () => {
    render(PlanWorkspaceTestHost, {
      systemId: SYSTEM,
      activeTab: 'build-order',
    });
    await waitFor(
      () => expect(auto()).toHaveAttribute('aria-disabled', 'false'),
      { timeout: 10_000 },
    );
    // The checks it makes wait until the panel is closed.
    let go!: () => void;
    const closed = new Promise<void>((done) => (go = done));
    vi.mocked(evaluateV3Plan).mockImplementation(async (request) => {
      await closed;
      return answer(request);
    });
    await fireEvent.click(auto());
    expect(screen.getByTestId('plan-order-progress')).toBeVisible();
    await fireEvent.click(screen.getByTestId('plan-panel-order-close'));
    expect(screen.getByTestId('plan-panel-order')).not.toBeVisible();
    go();
    await waitFor(() => expect(order(kept())).toEqual(REAL_END), {
      timeout: 10_000,
    });
    await fireEvent.click(document.getElementById('plan-tool-order')!);
    expect(screen.getByTestId('plan-order-result')).toBeVisible();
    expect(screen.getByTestId('plan-order-result')).toHaveTextContent(
      'Moved 9 steps.',
    );
  },
  HEAVY,
);
