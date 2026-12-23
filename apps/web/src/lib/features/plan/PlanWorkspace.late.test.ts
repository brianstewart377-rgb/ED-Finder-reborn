// The Plan page before the parts that a press opens are there
// (late-parts.ts). Every other test of the page has them from the start.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { get } from 'svelte/store';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  evaluateV3Plan,
  getPlanSystem,
  getV3PlanCatalogue,
  listV3PlanBodies,
  type PlanBodiesV1,
  type PlanFacilityV1,
} from '$lib/api';
import { queryClient } from '$lib/api/query';
import { LatePart, late } from '$lib/components/late-part.svelte';
import { loadPageAgain } from '$lib/components/load-page-again';
import { colonyProjects } from '$lib/persistence/stores';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import real from './__fixtures__/plan-propose-real.json';
import {
  plannerToRecord,
  recordToPlanner,
  type PlannerModel,
  type PlannerSite,
} from './model';

type Parts = typeof import('./late-code');
const site = vi.hoisted(() => ({
  part: null as unknown,
  newBuild: vi.fn<() => Promise<boolean>>(),
}));
vi.mock('./late-parts', async () => {
  const { LatePart: Part } = await import('$lib/components/late-part.svelte');
  site.part = new Part(() => import('./late-code'));
  return {
    get lateParts() {
      return site.part;
    },
  };
});
vi.mock('$app/state', () => ({ updated: { check: site.newBuild } }));
vi.mock('$lib/components/load-page-again', () => ({ loadPageAgain: vi.fn() }));
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  evaluateV3Plan: vi.fn(),
  getPlanSystem: vi.fn(),
  getV3PlanCatalogue: vi.fn(),
  listV3PlanBodies: vi.fn(),
}));

let code: Parts;
beforeAll(async () => {
  code = await import('./late-code');
});

// A real system, and the first two builds of its real plan.
const SYSTEM = real.bodies.system_id64;
const model: PlannerModel = {
  system_id64: SYSTEM,
  sites: (real.sites as PlannerSite[]).slice(0, 2),
  slots: real.slots,
};
/** The parts' file, on its way until `arrives`, or not to be had. */
let arrives: () => void;
let fails: () => void;
let asked: number;

beforeEach(() => {
  asked = 0;
  site.part = new LatePart(() => {
    asked += 1;
    return new Promise<Parts>((resolve, reject) => {
      arrives = () => resolve(code);
      fails = () => reject(new TypeError('Failed to fetch the module'));
    });
  });
  late.missing = false;
  site.newBuild.mockReset().mockResolvedValue(false);
  vi.mocked(loadPageAgain).mockReset();
  localStorage.clear();
  colonyProjects.hydrate();
  const record = plannerToRecord(model);
  colonyProjects.set({
    version: 3,
    state: { projects: { [record.id]: record } },
  });
  queryClient.clear();
  vi.mocked(getV3PlanCatalogue).mockResolvedValue({
    rulebook_release: 'test',
    facilities: real.facilities as PlanFacilityV1[],
  });
  vi.mocked(listV3PlanBodies).mockResolvedValue(real.bodies as PlanBodiesV1);
  vi.mocked(getPlanSystem).mockResolvedValue({
    name: real.system_name,
  } as Awaited<ReturnType<typeof getPlanSystem>>);
  vi.mocked(evaluateV3Plan).mockReturnValue(new Promise(() => {}));
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

const kept = () =>
  recordToPlanner(Object.values(get(colonyProjects).value.state.projects)[0])
    .sites;
async function thePlan(): Promise<void> {
  render(PlanWorkspaceTestHost, { systemId: SYSTEM });
  await screen.findByRole('region', { name: 'System layout' });
}
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));
const tile = (id: string) =>
  document.querySelector<HTMLElement>(`[data-plan-tile="${id}"]`)!;

describe('before a press', () => {
  it('the plan stands there without them, and they come by themselves once the browser is idle', async () => {
    let idle = () => {};
    vi.stubGlobal(
      'requestIdleCallback',
      vi.fn((call: () => void) => ((idle = call), 1)),
    );
    vi.stubGlobal('cancelIdleCallback', vi.fn());
    await thePlan();
    expect(tile(model.sites[0].site_id)).toBeVisible();
    expect(asked).toBe(0);
    idle();
    expect(asked).toBe(1);
  });
});

describe('a press before they are there', () => {
  it('opens the panel at once, and what is in it follows', async () => {
    await thePlan();
    await press(/^Port economies/);
    const panel = screen.getByRole('dialog', { name: 'Port economies' });
    expect(asked).toBe(1);
    const body = panel.querySelector('.side-panel-body')!;
    expect(body.children).toHaveLength(0);
    arrives();
    await waitFor(() => expect(body.children.length).toBeGreaterThan(0));
    expect(asked).toBe(1);
  });

  it('opens a build’s card as soon as it can, with the focus on its name', async () => {
    const [first] = model.sites;
    await thePlan();
    await fireEvent.click(tile(first.site_id));
    expect(document.querySelector('[data-plan-site-card]')).toBeNull();
    arrives();
    const card = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        `[data-plan-site-card="${first.site_id}"]`,
      );
      expect(found).not.toBeNull();
      return found!;
    });
    await waitFor(() =>
      expect(within(card).getAllByRole('heading')[0]).toHaveFocus(),
    );
  });

  it('opens Review and export', async () => {
    await thePlan();
    await press('Review & export');
    arrives();
    expect(await screen.findByRole('dialog', { name: /Review/ })).toBeVisible();
  });
});

describe('when they cannot be fetched', () => {
  it('loads the page again over a new build, with the plan kept', async () => {
    site.newBuild.mockResolvedValue(true);
    await thePlan();
    const before = kept();
    await press(/^Cargo/);
    fails();
    await waitFor(() => expect(loadPageAgain).toHaveBeenCalledOnce());
    expect(before).toHaveLength(2);
    expect(kept()).toEqual(before);
    expect(screen.queryByText(/could not be opened/)).toBeNull();
  });

  it('says so for a build’s card too', async () => {
    await thePlan();
    await fireEvent.click(tile(model.sites[0].site_id));
    fails();
    expect(await screen.findByText(/could not be opened/)).toBeVisible();
    expect(document.querySelector('[data-plan-site-card]')).toBeNull();
  });

  it('says it until the panel is closed', async () => {
    await thePlan();
    await press(/^Cargo/);
    fails();
    await screen.findByText(/could not be opened/);
    await fireEvent.click(screen.getByTestId('plan-panel-cargo-close'));
    expect(screen.queryByText(/could not be opened/)).toBeNull();
  });

  it('says so otherwise, and the next press tries again', async () => {
    await thePlan();
    await press(/^Cargo/);
    fails();
    expect(
      await screen.findByText(
        'This part of Plan could not be opened. Your plan is kept.',
      ),
    ).toBeVisible();
    expect(loadPageAgain).not.toHaveBeenCalled();
    await press(/^Port economies/);
    expect(asked).toBe(2);
    arrives();
    await waitFor(() =>
      expect(screen.queryByText(/could not be opened/)).toBeNull(),
    );
  });
});
