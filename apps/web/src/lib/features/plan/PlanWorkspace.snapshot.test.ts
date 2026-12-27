// Snapshots on the Plan page: they outlast the panes that show them, and are
// no part of the plan. (The displays are tested with the Summary and the card.)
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
  type PlanBodiesV1,
  type PlanFacilityV1,
} from '$lib/api';
import { queryClient } from '$lib/api/query';
import { colonyProjects } from '$lib/persistence/stores';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import real from './__fixtures__/plan-propose-real.json';
import {
  checkAfter,
  checkBefore,
  modelBefore as model,
} from './__fixtures__/snapshot-real';
import {
  findPlannerProject,
  plannerToRecord,
  recordToPlanner,
  type PlannerModel,
} from './model';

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
}));
vi.mock('$lib/auth/auth', async () => {
  const { writable } = await import('svelte/store');
  return { auth: { ...writable({}), signIn: vi.fn() } };
});

const SYSTEM = real.bodies.system_id64;

// Each test renders the whole page for a real fifty-site plan (see
// PlanWorkspace.sites.test.ts): the default five seconds is too short on CI.
const HEAVY = 20_000;

function kept(): PlannerModel {
  const record = findPlannerProject(
    get(colonyProjects).value.state.projects,
    SYSTEM,
  );
  return recordToPlanner(record!);
}

/** The tile of a site in System layout. */
async function tile(siteId: string): Promise<HTMLElement> {
  await screen.findAllByRole('region', { name: 'System layout' });
  const found = document.querySelector<HTMLElement>(
    `[data-plan-tile="${siteId}"]`,
  );
  if (!found) throw new Error(`No tile for ${siteId}`);
  return found;
}

function card(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-plan-site-card]');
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
  vi.mocked(evaluateV3Plan).mockResolvedValue(checkBefore);
  vi.mocked(getHaulSites).mockResolvedValue({ sites: [] });
  vi.mocked(getHaul).mockReturnValue(new Promise(() => {}));
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const clear = (inside: HTMLElement) =>
  within(inside).queryByRole('button', { name: 'Clear snapshot' });
async function takeIn(inside: HTMLElement): Promise<void> {
  const button = within(inside).getByRole('button', {
    name: 'Take a snapshot',
  });
  await vi.waitFor(() => expect(button).toBeEnabled(), { timeout: 10_000 });
  await fireEvent.click(button);
}
const summary = () =>
  document.querySelector<HTMLElement>('[data-plan-summary]')!;

it(
  'keeps a site’s snapshot when its card closes, and drops it when the site is removed, even if Undo brings the site back',
  async () => {
    vi.mocked(ask).mockResolvedValue(true);
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const mining = await tile('site-49');
    await fireEvent.click(mining);
    await takeIn(card()!);
    await fireEvent.click(mining);
    expect(card()).toBeNull();
    await fireEvent.click(mining);
    expect(clear(card()!)).toBeVisible();

    await fireEvent.click(
      within(card()!).getByRole('button', { name: 'Remove build' }),
    );
    await vi.waitFor(() => expect(card()).toBeNull());
    await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await fireEvent.click(await tile('site-49'));
    expect(clear(card()!)).toBeNull();
  },
  HEAVY,
);

it(
  'never changes the plan, what the browser keeps or Undo, and compares with the next check',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await tile('site-49');
    const plan = kept();
    const stored = JSON.stringify({ ...localStorage });
    await takeIn(summary());
    expect(kept()).toEqual(plan);
    expect(JSON.stringify({ ...localStorage })).toBe(stored);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();

    vi.mocked(evaluateV3Plan).mockResolvedValue(checkAfter);
    await fireEvent.click(await tile('site-49'));
    await fireEvent.change(
      within(card()!).getByRole('combobox', { name: 'Status' }),
      { target: { value: 'building' } },
    );
    await vi.waitFor(
      () =>
        expect(
          summary().querySelector('[data-plan-stat="security"]'),
        ).toHaveTextContent('(+3.6)'),
      { timeout: 10_000 },
    );
    // Undo takes back the change to the plan and leaves the snapshot.
    await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(kept()).toEqual(plan);
    expect(clear(summary())).toBeVisible();
  },
  HEAVY,
);
