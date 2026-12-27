// An open plan follows the game: a plan on a second screen while the member
// builds. The page is the whole one, with a real system and its real plan.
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
  BODIES,
  FACILITIES,
  PLAN_SYSTEM,
  PLAN_SYSTEM_NAME,
  STEPS,
  cargoFigures,
  depotNeeds,
  planRecord,
  untouched,
} from '$lib/features/haul/__fixtures__/plans';
import {
  evaluateV3Plan,
  getHaul,
  getHaulSites,
  getHaulStanding,
  getPlanCargoFigures,
  getPlanSystem,
  getV3PlanCatalogue,
  listV3PlanBodies,
  type HaulAnswer,
  type HaulSite,
  type PlanBodiesV1,
  type PlanEvaluationV1,
  type StandingHere,
} from '$lib/api/client';
import { fakeChanges } from '$lib/api/fake-changes';
import { follows } from '$lib/api/pulse';
import { queryClient } from '$lib/api/query';
import { auth, type AuthState } from '$lib/auth/auth';
import { colonyProjects, planLinks } from '$lib/persistence/stores';
import standing from '../../../../cypress/fixtures/journeys/haul/standing.json';
import realCheck from './__fixtures__/plan-evaluate-real.json';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import { findPlannerProject, recordToPlanner, type PlannerSite } from './model';
import { nextStep } from './next-step';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  evaluateV3Plan: vi.fn(),
  getHaul: vi.fn(),
  getHaulSites: vi.fn(),
  getHaulStanding: vi.fn(),
  getPlanCargoFigures: vi.fn(),
  getPlanSystem: vi.fn(),
  getV3PlanCatalogue: vi.fn(),
  listV3PlanBodies: vi.fn(),
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const AN_HOUR_AGO = new Date(Date.now() - 3_600_000).toISOString();
const site = (state: HaulSite['state']): HaulSite => ({
  market_id: 7,
  read_at: AN_HOUR_AGO,
  system_id64: PLAN_SYSTEM,
  system_name: PLAN_SYSTEM_NAME,
  site_name: 'Womack Landing',
  site_type: 'SpaceConstructionDepot',
  progress: 0.2,
  state,
  left_t: 100,
});
function keep(steps: PlannerSite[]): void {
  const record = planRecord(steps);
  colonyProjects.set({
    version: 3,
    state: { projects: { [record.id]: record } },
  });
}
const statusOf = (id: string) =>
  recordToPlanner(
    findPlannerProject(get(colonyProjects).value.state.projects, PLAN_SYSTEM)!,
  ).sites.find((step) => step.site_id === id)!.status;

beforeEach(() => {
  fakeChanges.begin('account-one');
  follows(queryClient, async () => {});
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear();
  queryClient.clear();
  planLinks.set({});
  vi.mocked(getV3PlanCatalogue).mockResolvedValue({
    rulebook_release: 'test',
    facilities: FACILITIES,
  });
  vi.mocked(listV3PlanBodies).mockResolvedValue(
    BODIES as unknown as PlanBodiesV1,
  );
  vi.mocked(getPlanSystem).mockResolvedValue({
    name: PLAN_SYSTEM_NAME,
  } as Awaited<ReturnType<typeof getPlanSystem>>);
  vi.mocked(evaluateV3Plan).mockReturnValue(new Promise(() => {}));
  vi.mocked(getPlanCargoFigures).mockResolvedValue(cargoFigures());
  vi.mocked(getHaulStanding).mockResolvedValue({
    ...standing,
    builds: [],
  } as StandingHere);
  vi.mocked(getHaul).mockResolvedValue({
    builds: [{ ...site('building'), needs: depotNeeds(1) }],
  } as unknown as HaulAnswer);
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
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const HEAVY = 30_000;

it(
  'says what comes next once a build is finished, with the way to its goods, and nothing while it is only begun',
  async () => {
    const step = STEPS.find(
      (one) => one.status === 'building' && one.slot_kind === 'orbital',
    )!;
    const checked = realCheck.answer as unknown as PlanEvaluationV1;
    vi.mocked(evaluateV3Plan).mockResolvedValue(checked);
    keep(STEPS);
    planLinks.set({ '7': step.site_id });
    vi.mocked(getHaulSites).mockResolvedValue({ sites: [site('building')] });
    render(PlanWorkspaceTestHost, { systemId: PLAN_SYSTEM });
    await screen.findByRole('button', { name: 'Your sites (1)' });
    // Its tile is filled as far as the game says it is built, and says so.
    const tile = document.querySelector<HTMLElement>(
      `[data-plan-tile="${step.site_id}"]`,
    )!;
    await waitFor(() => expect(tile).toHaveTextContent('20% done'));
    expect(tile.parentElement!.style.getPropertyValue('--built')).toBe('20%');

    vi.mocked(getHaulSites).mockResolvedValue({ sites: [site('complete')] });
    fakeChanges.say('haul');
    await vi.advanceTimersByTimeAsync(0);
    const line = await screen.findByTestId('plan-moved');
    const next = nextStep(STEPS, checked)!;
    await waitFor(() =>
      expect(line).toHaveTextContent(
        `is now finished. Next in your plan: step ${STEPS.indexOf(next) + 1}, `,
      ),
    );
    expect(
      within(line).getByRole('link', { name: /^Shop for this: step /u }),
    ).toHaveAttribute(
      'href',
      `/build/haul?system=${PLAN_SYSTEM}&buy=plan%3A${next.site_id}`,
    );
  },
  HEAVY,
);

it(
  'says at the top what the game moved on, within a beat, and leaves it alone once it is undone',
  async () => {
    const step = STEPS.find(
      (one) => one.status === 'building' && one.slot_kind === 'orbital',
    )!;
    keep(STEPS);
    planLinks.set({ '7': step.site_id });
    vi.mocked(getHaulSites).mockResolvedValue({ sites: [site('building')] });
    const { unmount } = render(PlanWorkspaceTestHost, {
      systemId: PLAN_SYSTEM,
    });
    await screen.findByRole('button', { name: 'Your sites (1)' });
    expect(screen.queryByTestId('plan-moved')).toBeNull();
    const asked = vi.mocked(getHaulSites).mock.calls.length;

    // The member finishes it in the game, with the plan open beside it.
    vi.mocked(getHaulSites).mockResolvedValue({ sites: [site('complete')] });
    fakeChanges.say('haul');
    await vi.advanceTimersByTimeAsync(0);
    const line = await screen.findByTestId('plan-moved');
    expect(vi.mocked(getHaulSites).mock.calls.length).toBe(asked + 1);
    expect(line).toHaveTextContent(
      new RegExp(
        `^From the game: Step ${STEPS.indexOf(step) + 1}, .+, is now finished\\.`,
        'u',
      ),
    );
    expect(statusOf(step.site_id)).toBe('complete');

    // Taken out of the plan meanwhile, in another tab: it is not "Step 0".
    keep(STEPS.filter((one) => one !== step));
    await waitFor(() => expect(screen.queryByTestId('plan-moved')).toBeNull());
    keep(
      STEPS.map((one) => (one === step ? { ...one, status: 'complete' } : one)),
    );
    await screen.findByTestId('plan-moved');

    await fireEvent.click(screen.getByTestId('plan-moved-undo'));
    expect(statusOf(step.site_id)).toBe('building');
    expect(screen.queryByTestId('plan-moved')).toBeNull();
    fakeChanges.say('haul');
    await vi.advanceTimersByTimeAsync(0);
    expect(statusOf(step.site_id)).toBe('building');
    // Nor when the plan is opened again: the member said no.
    unmount();
    queryClient.clear();
    render(PlanWorkspaceTestHost, { systemId: PLAN_SYSTEM });
    await screen.findByRole('button', { name: 'Your sites (1)' });
    expect(statusOf(step.site_id)).toBe('building');
    expect(screen.queryByTestId('plan-moved')).toBeNull();
  },
  HEAVY,
);

it(
  'asks which step a new site is, and one press of Undo takes the answer back',
  async () => {
    const plan = untouched();
    keep(plan);
    vi.mocked(getHaulSites).mockResolvedValue({ sites: [site('building')] });
    render(PlanWorkspaceTestHost, { systemId: PLAN_SYSTEM });
    const question = await screen.findByTestId('new-site');
    expect(question).toHaveTextContent(
      /^From the game: New site: Womack Landing\. Is it step 1, Industrial outpost in orbit at body 9/u,
    );
    expect(statusOf(plan[0].site_id)).toBe('planned');
    await fireEvent.click(screen.getByTestId('new-site-yes'));
    await waitFor(() => expect(statusOf(plan[0].site_id)).toBe('building'));
    expect(get(planLinks).value).toEqual({ '7': plan[0].site_id });
    expect(screen.queryByTestId('new-site')).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(get(planLinks).value).toEqual({}));
    expect(statusOf(plan[0].site_id)).toBe('planned');
  },
  HEAVY,
);

it(
  'has all the news from the game in one box under the bar, which goes with its last line',
  async () => {
    const step = STEPS.find(
      (one) => one.status === 'building' && one.slot_kind === 'orbital',
    )!;
    keep(STEPS);
    planLinks.set({ '7': step.site_id });
    const second = {
      ...site('building'),
      market_id: 8,
      site_name: 'Second Landing',
    };
    vi.mocked(getHaulSites).mockResolvedValue({
      sites: [site('building'), second],
    });
    vi.mocked(getHaulStanding).mockResolvedValue({
      ...standing,
      builds: standing.builds.filter(({ name }) => name === 'Test Port 1'),
    } as StandingHere);
    render(PlanWorkspaceTestHost, { systemId: PLAN_SYSTEM });
    const box = () => screen.queryByRole('region', { name: 'From the game' });
    const lines = () =>
      [...box()!.children]
        .filter((line) => line.matches('.news-line, .new-site'))
        .map((line) => (line as HTMLElement).dataset.testid);
    /** Where it is from is said once, by the first line. */
    const saysOnce = () => {
      expect(box()!.textContent!.match(/From the game:/gu)).toHaveLength(1);
      expect(box()!.querySelector('p')).toHaveTextContent(/^From the game: /u);
    };
    await screen.findByTestId('new-site');
    await screen.findByTestId('plan-standing');
    expect(lines()).toEqual(['new-site', 'plan-standing']);
    saysOnce();
    // The bar stands over it, and does not move when there is news.
    expect(
      document.querySelector('[data-plan-command-bar]')!.nextElementSibling,
    ).toBe(box());

    vi.mocked(getHaulSites).mockResolvedValue({
      sites: [site('complete'), second],
    });
    fakeChanges.say('haul');
    await vi.advanceTimersByTimeAsync(0);
    const line = await screen.findByTestId('plan-moved');
    expect(lines()).toEqual(['plan-moved', 'new-site', 'plan-standing']);
    saysOnce();

    await fireEvent.click(within(line).getByRole('button', { name: 'Got it' }));
    await fireEvent.click(screen.getByTestId('new-site-leave'));
    expect(lines()).toEqual(['plan-standing']);
    saysOnce();
    await fireEvent.click(screen.getByRole('button', { name: 'Leave out' }));
    expect(lines()).toEqual(['plan-standing-left']);
    saysOnce();
    await fireEvent.click(
      within(box()!).getByRole('button', { name: 'Got it' }),
    );
    await waitFor(() => expect(box()).toBeNull());
    expect(screen.getByTestId('plan-news')).not.toHaveClass('kit-panel');
  },
  HEAVY,
);
