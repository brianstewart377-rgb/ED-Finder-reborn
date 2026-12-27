// Saving, opening, renaming and deleting named copies on the Plan page, with
// a real system, its real plan and Plan's own check of it. What a copy holds
// and how damaged ones are read are tested in copies.test.ts.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { get } from 'svelte/store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ask } from '$lib/components/kit/ask';
import {
  evaluateV3Plan,
  getPlanSystem,
  getV3PlanCatalogue,
  listV3PlanBodies,
  type PlanBodiesV1,
  type PlanEvaluationV1,
  type PlanFacilityV1,
} from '$lib/api';
import { queryClient } from '$lib/api/query';
import { PERSISTENCE_KEYS } from '$lib/persistence/storage';
import { colonyProjects, planCopies, planLinks } from '$lib/persistence/stores';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import real from './__fixtures__/plan-propose-real.json';
import { MAX_COPIES, readCopies, saveCopy } from './copies';
import { planKey } from './history';
import {
  findPlannerProject,
  plannerToRecord,
  recordToPlanner,
  removeSite,
  type PlannerModel,
  type PlannerSite,
} from './model';

vi.mock('$lib/components/kit/ask', () => ({ ask: vi.fn() }));
beforeEach(() => void vi.mocked(ask).mockReset());
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  evaluateV3Plan: vi.fn(),
  getPlanSystem: vi.fn(),
  getV3PlanCatalogue: vi.fn(),
  listV3PlanBodies: vi.fn(),
}));

const SYSTEM = real.bodies.system_id64;
const model: PlannerModel = {
  system_id64: SYSTEM,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};
/** The plan with its last build taken out: another version of it. */
const shorter = removeSite(model, model.sites.at(-1)!.site_id);
// Each test renders the whole page for a real fifty-site plan.
const HEAVY = 20_000;

function seed(plan: PlannerModel): void {
  const record = plannerToRecord(plan, undefined, {
    systemName: real.system_name,
  });
  colonyProjects.set({
    version: 3,
    state: { projects: { [record.id]: record } },
  });
}
const kept = () =>
  recordToPlanner(
    findPlannerProject(get(colonyProjects).value.state.projects, SYSTEM)!,
  );
const names = () =>
  readCopies(planCopies.read().value, SYSTEM).copies.map((copy) => copy.name);

async function openPage(): Promise<void> {
  render(PlanWorkspaceTestHost, { systemId: SYSTEM });
  await screen.findAllByRole('region', { name: 'System layout' });
}
async function choose(name: string): Promise<void> {
  const menu = document.querySelector<HTMLDetailsElement>('.plan-more')!;
  await fireEvent.click(menu.querySelector('summary')!);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const group = within(menu).getByRole('group', { name: 'Copies' });
  const item = within(group).getByRole('button', { name });
  item.focus();
  await fireEvent.click(item);
}
const panel = () => screen.getByTestId('plan-panel-copies');
const press = (name: string) =>
  fireEvent.click(within(panel()).getByRole('button', { name }));
const openedLine = () => panel().querySelector('[data-plan-copy-opened]');
const undo = () => screen.getByRole('button', { name: 'Undo' });

beforeEach(() => {
  localStorage.clear();
  colonyProjects.hydrate();
  planCopies.hydrate();
  queryClient.clear();
  seed(model);
  vi.mocked(getV3PlanCatalogue).mockResolvedValue({
    rulebook_release: 'test',
    facilities: real.facilities as PlanFacilityV1[],
  });
  vi.mocked(listV3PlanBodies).mockResolvedValue(
    real.bodies as unknown as PlanBodiesV1,
  );
  vi.mocked(getPlanSystem).mockResolvedValue({
    name: real.system_name,
  } as Awaited<ReturnType<typeof getPlanSystem>>);
  vi.mocked(evaluateV3Plan).mockResolvedValue(
    evaluated.answer as PlanEvaluationV1,
  );
  // jsdom has no modal dialogs: the browser's own two calls are stood in for.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
  const dialog = HTMLDialogElement.prototype as Partial<HTMLDialogElement>;
  delete dialog.showModal;
  delete dialog.close;
});

it(
  'saves the plan under a name from the More menu, and leaves the plan as it is',
  async () => {
    await openPage();
    await choose('Save a copy…');
    const box = screen.getByRole('dialog', {
      name: 'Save a copy of this plan',
    });
    const field =
      within(box).getByLabelText<HTMLInputElement>('Name of the copy');
    expect(field).toHaveValue('Copy 1');
    expect(field).toHaveFocus();
    expect(field.maxLength).toBe(64);
    expect(await axe.run(box)).toHaveProperty('violations', []);

    await fireEvent.input(field, { target: { value: ' ' } });
    await fireEvent.submit(field.form!);
    expect(within(box).getByRole('alert')).toHaveTextContent(
      'Give the copy a name.',
    );
    await fireEvent.input(field, { target: { value: 'v3' } });
    // Enter in the field sends the form.
    await fireEvent.submit(field.form!);
    await waitFor(() => expect(box).not.toBeInTheDocument());
    expect(names()).toEqual(['v3']);
    expect(planKey(kept())).toBe(planKey(model));
    expect(undo()).toBeDisabled();
    expect(
      screen.getByText(/^Saved a copy called “v3”\. To see/),
    ).toBeVisible();
    expect(document.querySelector('.plan-more summary')).toHaveFocus();

    // The next one is offered a free name, and Escape saves nothing.
    await choose('Save a copy…');
    const next = screen.getByLabelText('Name of the copy');
    expect(next).toHaveValue('Copy 1');
    await fireEvent.keyDown(next, { key: 'Escape' });
    await waitFor(() => expect(next).not.toBeInTheDocument());
    expect(names()).toEqual(['v3']);
  },
  HEAVY,
);

it(
  'opens a copy only once it is confirmed, as one change that one Undo takes back',
  async () => {
    saveCopy('v3', shorter);
    const confirm = vi.mocked(ask).mockResolvedValue(false);
    await openPage();
    await choose('Open a copy…');
    expect(panel()).toBeVisible();
    expect(within(panel()).getByText(/· 49 builds/)).toBeVisible();
    expect(openedLine()).toBeNull();

    await press('Open v3');
    expect(confirm.mock.lastCall![0].words).toMatch(
      /replaces the current plan \(50 builds\).*49 builds.*Undo brings the current plan back/,
    );
    expect(planKey(kept())).toBe(planKey(model));
    expect(undo()).toBeDisabled();

    confirm.mockResolvedValue(true);
    await press('Open v3');
    expect(planKey(kept())).toBe(planKey(shorter));
    expect(names()).toEqual(['v3']);
    expect(openedLine()).toHaveTextContent(
      'last opened from “v3”. It has not changed since.',
    );
    expect(undo()).toHaveAttribute('title', 'Undo: “v3” opened');

    // One Undo: the plan from before, which came from no copy. Redo again.
    await fireEvent.click(undo());
    expect(planKey(kept())).toBe(planKey(model));
    expect(undo()).toBeDisabled();
    expect(openedLine()).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(planKey(kept())).toBe(planKey(shorter));
    expect(openedLine()).toHaveTextContent('It has not changed since.');

    // A change to the plan is said, and does not reach the copy.
    seed(removeSite(shorter, shorter.sites.at(-1)!.site_id));
    await waitFor(() =>
      expect(openedLine()).toHaveTextContent('It has changed since.'),
    );
    expect(
      planKey(readCopies(planCopies.read().value, SYSTEM).copies[0].plan),
    ).toBe(planKey(shorter));
  },
  HEAVY,
);

it(
  'says why a copy with another Primary Port cannot be opened, before asking',
  async () => {
    saveCopy('other', { ...model, sites: model.sites.slice(1) });
    const confirm = vi.mocked(ask).mockResolvedValue(true);
    await openPage();
    await choose('Open a copy…');
    await press('Open other');
    expect(within(panel()).getByRole('alert')).toHaveTextContent(
      'Primary Port is finished',
    );
    expect(confirm).not.toHaveBeenCalled();
    expect(planKey(kept())).toBe(planKey(model));
  },
  HEAVY,
);

it(
  'renames a copy, and deletes one only after asking',
  async () => {
    saveCopy('v3', model, '2026-12-20T10:00:00.000Z');
    saveCopy('v4', shorter, '2026-12-21T10:00:00.000Z');
    const confirm = vi.mocked(ask).mockResolvedValue(false);
    await openPage();
    await choose('Open a copy…');
    expect(
      within(panel())
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent),
    ).toEqual(['v4', 'v3']);
    expect(await axe.run(panel())).toHaveProperty('violations', []);

    await press('Rename v3');
    const field =
      within(panel()).getByLabelText<HTMLInputElement>('New name for “v3”');
    await waitFor(() => expect(field).toHaveFocus());
    await fireEvent.input(field, { target: { value: 'v4' } });
    await fireEvent.submit(field.form!);
    expect(within(panel()).getByRole('alert')).toHaveTextContent(
      'already a copy called “v4”',
    );
    await fireEvent.input(field, { target: { value: 'Two ports' } });
    await fireEvent.submit(field.form!);
    expect(names()).toEqual(['v4', 'Two ports']);
    await waitFor(() =>
      expect(
        within(panel()).getByRole('button', { name: 'Rename Two ports' }),
      ).toHaveFocus(),
    );
    // Escape leaves the name as it was, and the panel open.
    await press('Rename v4');
    const again = within(panel()).getByLabelText('New name for “v4”');
    await fireEvent.keyDown(again, { key: 'Escape' });
    expect(panel()).toBeVisible();
    expect(names()).toEqual(['v4', 'Two ports']);

    await press('Delete v4');
    expect(confirm).toHaveBeenCalledOnce();
    expect(names()).toEqual(['v4', 'Two ports']);
    confirm.mockResolvedValue(true);
    await press('Delete v4');
    expect(names()).toEqual(['Two ports']);
    expect(planKey(kept())).toBe(planKey(model));
  },
  HEAVY,
);

it(
  'says what copies are for when there are none, reports a damaged one, and says when full',
  async () => {
    await openPage();
    await choose('Open a copy…');
    expect(within(panel()).getByText(/^No copies yet\./)).toBeVisible();
    expect(
      within(panel()).getByText(
        'Kept in this browser only. Export plan (draft) makes a file.',
      ),
    ).toBeVisible();
    expect(await axe.run(panel())).toHaveProperty('violations', []);

    for (let n = 1; n <= MAX_COPIES; n++) saveCopy(`Copy ${n}`, model);
    const held = JSON.parse(localStorage.getItem(PERSISTENCE_KEYS.planCopies)!);
    held.state.copies.bad = { system_id64: SYSTEM, name: 'v0' };
    localStorage.setItem(PERSISTENCE_KEYS.planCopies, JSON.stringify(held));
    planCopies.hydrate();
    await waitFor(() =>
      expect(panel()).toHaveTextContent('1 saved copy could not be read'),
    );
    expect(within(panel()).getAllByRole('listitem')).toHaveLength(MAX_COPIES);
    expect(
      within(panel()).getByRole('button', { name: 'Save a copy…' }),
    ).toBeDisabled();
    await choose('Save a copy…');
    const box = screen.getByRole('dialog', {
      name: 'Save a copy of this plan',
    });
    expect(box).toHaveTextContent('This system has 20 copies');
    expect(within(box).queryByRole('textbox')).toBeNull();
  },
  HEAVY,
);

it(
  'brings back which real site a build was, with the copy that said so, and Undo takes it off',
  { timeout: HEAVY },
  async () => {
    const step = model.sites[1].site_id;
    planLinks.set({ '3700000001': step, '3700000002': 'of another plan' });
    expect(saveCopy('v3', model)).toBe('');
    planLinks.set({ '3700000002': 'of another plan' });
    seed(shorter);
    vi.mocked(ask).mockResolvedValue(true);
    await openPage();
    await choose('Open a copy…');
    await press('Open v3');
    await waitFor(() => expect(planKey(kept())).toBe(planKey(model)));
    expect(planLinks.latest()).toEqual({
      '3700000001': step,
      '3700000002': 'of another plan',
    });
    await fireEvent.click(undo());
    expect(planKey(kept())).toBe(planKey(shorter));
    expect(planLinks.latest()).toEqual({ '3700000002': 'of another plan' });
  },
);
