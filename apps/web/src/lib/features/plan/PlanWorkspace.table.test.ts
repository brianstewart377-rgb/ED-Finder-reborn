// The Plan page with a real system, its real plan and Plan's own check of it:
// System layout as a table, whose changes go into the plan kept in this
// browser, and the jumps from the Summary that bring the body list back.
// (The table's own tests are in SitesTable.test.ts.)
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { tick } from 'svelte';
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
  type PlanEvaluationV1,
  type PlanFacilityV1,
} from '$lib/api';
import { queryClient } from '$lib/api/query';
import { colonyProjects } from '$lib/persistence/stores';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import {
  findPlannerProject,
  plannerToRecord,
  recordToPlanner,
  type PlannerModel,
  type PlannerSite,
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

// A real system and its plan, and the check's real answer for that plan
// (each fixture's `source` says how it was made).
const SYSTEM = real.bodies.system_id64;
const model: PlannerModel = {
  system_id64: SYSTEM,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};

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

async function showTable(): Promise<HTMLElement> {
  await screen.findAllByRole('region', { name: 'System layout' });
  await fireEvent.click(
    within(
      await screen.findByRole('group', { name: 'Show the system as' }),
    ).getByRole('button', { name: 'Table' }),
  );
  return screen.getByRole('table', { name: /^Builds in the plan/ });
}

function card(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-plan-site-card]');
}

function site(id: string): PlannerSite | undefined {
  return kept().sites.find((item) => item.site_id === id);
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
  vi.mocked(evaluateV3Plan).mockResolvedValue(
    evaluated.answer as PlanEvaluationV1,
  );
  vi.mocked(getHaulSites).mockResolvedValue({ sites: [] });
  vi.mocked(getHaul).mockReturnValue(new Promise(() => {}));
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it(
  'keeps what is changed in the table in the plan, and never removes the Primary Port',
  async () => {
    vi.mocked(ask).mockResolvedValue(true);
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const table = await showTable();
    await fireEvent.change(
      within(table).getByRole('combobox', { name: 'Status for step 24' }),
      { target: { value: 'building' } },
    );
    expect(site('site-24')?.status).toBe('building');
    await fireEvent.click(
      within(table).getByRole('button', {
        name: 'Change the name of step 24',
      }),
    );
    const box = within(table).getByRole('textbox', {
      name: 'Name for step 24',
    });
    await fireEvent.input(box, { target: { value: 'Ore Run' } });
    await fireEvent.keyDown(box, { key: 'Enter' });
    expect(site('site-24')?.name).toBe('Ore Run');

    await fireEvent.click(
      within(table).getByRole('button', {
        name: 'Remove build, step 26, Space bar',
      }),
    );
    expect(site('site-26')).toBeUndefined();
    expect(kept().sites).toHaveLength(49);
    // The Primary Port has no Remove, and its locked fields stay locked.
    expect(
      within(table).queryByRole('button', { name: /^Remove build, step 1,/ }),
    ).toBeNull();
    expect(
      within(table).getByRole('combobox', { name: 'Status for step 1' }),
    ).toBeDisabled();
  },
  HEAVY,
);

it(
  'opens a site’s card from its row, and closing it goes back to the row',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const table = await showTable();
    const name = within(
      table.querySelector<HTMLElement>('[data-plan-row="site-49"]')!,
    ).getByRole('button', { name: 'Mining installation' });
    await fireEvent.click(name);
    expect(card()).toHaveAccessibleName('Selected site: Mining installation');
    expect(name).toHaveAttribute('aria-pressed', 'true');
    await fireEvent.click(
      within(card()!).getByRole('button', { name: 'Close site card' }),
    );
    await tick();
    expect(card()).toBeNull();
    expect(name).toHaveFocus();
  },
  HEAVY,
);

it(
  'brings the body list back when the Summary points at a body, and opens the body’s card',
  async () => {
    // The slot counts of the Space bars' body are not entered yet, so
    // Needs attention names the body.
    const ref = real.sites[23].body_ref!;
    const slots = structuredClone(real.slots) as PlannerModel['slots'];
    delete slots[ref];
    const record = plannerToRecord({ ...model, slots });
    colonyProjects.set({
      version: 3,
      state: { projects: { [record.id]: record } },
    });
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await showTable();
    const summary = document.querySelector<HTMLElement>('[data-plan-summary]')!;
    const pill = await vi.waitFor(() => {
      const found = summary.querySelector<HTMLElement>(
        `[data-body-ref="${ref}"]`,
      );
      if (!found) throw new Error('The body is not named in Needs attention');
      return found;
    });
    await fireEvent.click(pill);
    await tick();
    expect(screen.queryByRole('table')).toBeNull();
    const row = document.querySelector<HTMLElement>(
      `[data-plan-body="${ref}"]`,
    );
    expect(row).not.toBeNull();
    // The body's card opens, as its name does, with focus on its heading.
    const card = document.querySelector<HTMLElement>(
      `[data-plan-body-card="${ref}"]`,
    )!;
    expect(within(card).getByRole('heading', { level: 2 })).toHaveFocus();
    expect(row!.querySelector('.body-name')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(localStorage.getItem('ed-finder:plan-system-view:v1')).toBe(
      'bodies',
    );
  },
  HEAVY,
);

it(
  'brings the body list back for "Add a build here" on a body’s card, and opens its choices',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await screen.findAllByRole('region', { name: 'System layout' });
    const ref = real.sites[23].body_ref!;
    const name = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        `[data-plan-body="${ref}"] .body-name`,
      );
      if (!found) throw new Error('No body list yet');
      return found;
    });
    await fireEvent.click(name);
    const bodyCard = document.querySelector<HTMLElement>(
      '[data-plan-body-card]',
    )!;
    expect(bodyCard).not.toBeNull();
    // The table takes the body list's place; the body's card stays open.
    await showTable();
    expect(document.querySelector(`[data-plan-body="${ref}"]`)).toBeNull();
    await fireEvent.click(
      within(bodyCard).getByRole('button', { name: 'Add a build here' }),
    );
    await tick();
    expect(screen.queryByRole('table')).toBeNull();
    const picker = document.querySelector<HTMLElement>(
      '.facility-picker-dialog',
    );
    expect(picker).not.toBeNull();
    expect(
      document.querySelector(`[data-plan-body="${ref}"] .add-build`),
    ).toHaveAttribute('aria-expanded', 'true');
  },
  HEAVY,
);
