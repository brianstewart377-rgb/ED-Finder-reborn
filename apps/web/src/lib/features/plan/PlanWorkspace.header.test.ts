// Plan's title row and its Undo and Redo, on a real system, its real plan and
// Plan's own check of it (each fixture's `source` says how it was made). The
// figures' own sums are tested in header.test.ts, and the words for each
// change in history.test.ts; this is the page around them.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { FACILITY_NAMES } from '$lib/words/facilities';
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
import { auth, type AuthState } from '$lib/auth/auth';
import {
  TWO_SITE_MARKETS,
  realSites,
} from '$lib/features/haul/__fixtures__/real-sites';
import * as api from '$lib/api/client';
import { CLAIM_STATES } from '$lib/features/claims/fixtures';
import { colonyProjects } from '$lib/persistence/stores';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
// A smaller real system (the one the journeys open), with no plan here.
import lpBodies from '../../../../cypress/fixtures/journeys/lp-634-1/plan-bodies.json';
import { HISTORY_LIMIT, planKey } from './history';
import {
  exportPlan,
  findPlannerProject,
  plannerToRecord,
  recordToPlanner,
  removeSite,
  setSlotCount,
  type PlannerModel,
  type PlannerSite,
} from './model';

vi.mock('$lib/components/kit/ask', () => ({ ask: vi.fn() }));
beforeEach(() => void vi.mocked(ask).mockReset());
vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  evaluateV3Plan: vi.fn(),
  getCanClaim: vi.fn(),
  getHaul: vi.fn(),
  getHaulColonies: vi.fn(),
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
const LP_634_1 = lpBodies.system_id64;
const NAME = real.system_name;
const facilities = real.facilities as PlanFacilityV1[];
const model: PlannerModel = {
  system_id64: SYSTEM,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};
/** The plan's last step, a planned build, and the name the page gives it. */
const LAST = model.sites.at(-1)!;
const facilityName = (site: PlannerSite) => FACILITY_NAMES[site.facility_id];
const LAST_NAME = facilityName(LAST);
/** The step before it. */
const LAST_NAME_BEFORE = facilityName(model.sites.at(-2)!);

// Each test renders the whole page for a real fifty-site plan (see
// PlanWorkspace.sites.test.ts): the default five seconds is too short on CI.
const HEAVY = 20_000;

const writeText = vi.fn<(text: string) => Promise<void>>();

function seed(plan: PlannerModel, systemName: string | null = NAME) {
  const record = plannerToRecord(plan, undefined, {
    systemName: systemName ?? undefined,
  });
  colonyProjects.set({
    version: 3,
    state: { projects: { [record.id]: record } },
  });
}

function kept(system = SYSTEM): PlannerModel {
  const record = findPlannerProject(
    get(colonyProjects).value.state.projects,
    system,
  );
  return recordToPlanner(record!);
}

/** The page, once it has its bodies and catalogue. */
async function openPage() {
  const view = render(PlanWorkspaceTestHost, { systemId: SYSTEM });
  await screen.findAllByRole('region', { name: 'System layout' });
  return view;
}

// The command bar's own; Build order's panel has the same two at its top.
const inBar = (name: string) =>
  within(
    document.querySelector<HTMLElement>('.plan-header-actions')!,
  ).getByRole('button', { name });
const undo = () => inBar('Undo');
const redo = () => inBar('Redo');
const said = () =>
  document.querySelector('main > p.plan-sr-only[aria-live="polite"]')!;
const balance = (tier: 2 | 3) =>
  document.querySelector<HTMLElement>(`[data-plan-balance="${tier}"]`);
const slotTotal = (kind: 'orbital' | 'surface') =>
  document.querySelector<HTMLElement>(`[data-plan-slot-total="${kind}"]`)!;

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

/** Opens the More menu, and lets the page hear that it is open. */
async function openMore(): Promise<HTMLDetailsElement> {
  const menu = document.querySelector<HTMLDetailsElement>('.plan-more')!;
  await fireEvent.click(menu.querySelector('summary')!);
  // The browser says a <details> opened a moment after it opens.
  await new Promise((resolve) => setTimeout(resolve, 0));
  return menu;
}

/** Opens a step's card from its name in Build order. */
async function openCard(id: string): Promise<HTMLElement> {
  await fireEvent.click(
    document
      .getElementById(`plan-step-${id}`)!
      .querySelector<HTMLButtonElement>('[data-step-open]')!,
  );
  return waitFor(() => {
    const card = document.querySelector<HTMLElement>(
      `[data-plan-site-card="${id}"]`,
    );
    expect(card).not.toBeNull();
    return card!;
  });
}

/** Takes a step out of the plan from its card, after the page's question. */
async function removeStep(id: string): Promise<void> {
  vi.mocked(ask).mockResolvedValue(true);
  const card = await openCard(id);
  await fireEvent.click(
    within(card).getByRole('button', { name: 'Remove build' }),
  );
}

/** Takes the last step out of the plan. */
async function removeLast(): Promise<void> {
  await removeStep(LAST.site_id);
}

beforeEach(() => {
  localStorage.clear();
  colonyProjects.hydrate();
  queryClient.clear();
  seed(model);
  vi.mocked(getV3PlanCatalogue).mockResolvedValue({
    rulebook_release: 'test',
    facilities,
  });
  vi.mocked(listV3PlanBodies).mockImplementation(
    async (id) =>
      (id === LP_634_1 ? lpBodies : real.bodies) as unknown as PlanBodiesV1,
  );
  vi.mocked(getPlanSystem).mockResolvedValue({
    name: NAME,
  } as Awaited<ReturnType<typeof getPlanSystem>>);
  vi.mocked(evaluateV3Plan).mockResolvedValue(
    evaluated.answer as PlanEvaluationV1,
  );
  vi.mocked(getHaulSites).mockResolvedValue({ sites: [] });
  vi.mocked(getHaul).mockReturnValue(new Promise(() => {}));
  vi.mocked(api.getCanClaim).mockImplementation(async ([id64]) => [
    { ...CLAIM_STATES[0], system_id64: id64 },
  ]);
  vi.mocked(api.getHaulColonies).mockResolvedValue({
    claims_known: true,
    colonies: [],
    planned: [],
    my_commanders: [],
  });
  signIn(false);
  writeText.mockReset();
  writeText.mockResolvedValue();
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it(
  'copies the system’s name and its ID64 from buttons beside them',
  async () => {
    await openPage();
    const name = await screen.findByRole('button', { name: `Copy ${NAME}` });
    expect(name).toHaveAttribute('title', 'Copy the system name');
    await fireEvent.click(name);
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(NAME));
    const id = screen.getByRole('button', { name: `Copy ${SYSTEM}` });
    expect(id).toHaveAttribute('title', 'Copy the ID64');
    await fireEvent.click(id);
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(SYSTEM));
  },
  HEAVY,
);

it(
  'shows the points balance for the view chosen in the command bar, and a balance below nothing as short',
  async () => {
    await openPage();
    // Whole plan built (the Summary's first view): 5 Tier 2 and 6 Tier 3.
    await waitFor(() => expect(balance(2)).toHaveTextContent('T2 +5'));
    expect(balance(3)).toHaveTextContent('T3 +6');
    for (const tier of [2, 3] as const) {
      expect(balance(tier)).not.toHaveClass('short');
      expect(balance(tier)).not.toHaveTextContent('short');
    }
    expect(balance(2)).toHaveAttribute(
      'title',
      'Tier 2 points with the whole plan built: +5',
    );
    expect(balance(2)!.parentElement).toHaveTextContent(
      'Points with the whole plan built:',
    );

    // Now: 1 Tier 2, and Tier 3 is 12 short. (Built so far / Whole plan built is in
    // the command bar, no longer beside the Summary's heading.)
    const bar = document.querySelector<HTMLElement>('[data-plan-command-bar]')!;
    await fireEvent.click(
      within(bar).getByRole('button', { name: 'Built so far' }),
    );
    expect(balance(2)).toHaveTextContent('T2 +1');
    expect(balance(2)).not.toHaveClass('short');
    expect(balance(3)).toHaveTextContent('T3 −12 short');
    expect(balance(3)).toHaveClass('short');
    expect(balance(3)!.querySelector('.plan-sr-only')).toHaveTextContent(
      'short',
    );
    expect(balance(3)).toHaveAttribute(
      'title',
      'Tier 3 points built so far: −12, short by 12',
    );
    expect(balance(2)!.parentElement).toHaveTextContent('Points built so far:');

    await fireEvent.click(
      within(bar).getByRole('button', { name: 'Whole plan built' }),
    );
    expect(balance(3)).toHaveTextContent('T3 +6');
    expect(balance(3)).not.toHaveClass('short');
  },
  HEAVY,
);

it(
  'has no points balance before there is a plan',
  async () => {
    seed({ ...model, sites: [] });
    await openPage();
    expect(balance(2)).toBeNull();
    // The slots are still added up: none are used.
    expect(slotTotal('orbital')).toHaveTextContent('Orbital 0 / 64');
  },
  HEAVY,
);

it(
  'adds up the system’s slots as each body’s slot editors count them',
  async () => {
    await openPage();
    expect(slotTotal('orbital')).toHaveTextContent('Orbital 34 / 64');
    expect(slotTotal('orbital')).toHaveAttribute(
      'title',
      'Orbital slots: 64, free: 30',
    );
    expect(slotTotal('surface')).toHaveTextContent('Surface 15 / 42');
    expect(slotTotal('surface')).toHaveAttribute(
      'title',
      'Surface slots: 42, free: 27',
    );
    // The same sums from the slot editors in the body list (a belt has one).
    for (const [kind, label] of [
      ['orbital', 'Orbital'],
      ['surface', 'Surface'],
    ] as const) {
      let used = 0;
      let total = 0;
      for (const button of document.querySelectorAll(
        `[data-slot-kind="${kind}"]`,
      )) {
        const found = button
          .getAttribute('aria-label')!
          .match(/^(\d+)(?:\/(\d+))? \w+ slots used on /);
        if (!found) continue;
        used += Number(found[1]);
        total += Number(found[2] ?? 0);
      }
      expect(slotTotal(kind)).toHaveTextContent(`${label} ${used} / ${total}`);
    }
  },
  HEAVY,
);

it(
  'marks a total with "?" when a body with builds has no count',
  async () => {
    // The body with two orbital builds (and one demolished), its count left
    // unknown by the member.
    seed(setSlotCount(model, '396321843994895897', 'orbital', null));
    await openPage();
    expect(slotTotal('orbital')).toHaveTextContent('Orbital 34 / 62?');
    expect(slotTotal('orbital').title).toMatch(
      /^Orbital slots: 62, free: 30\. 1 body with builds has no orbital slot count yet/,
    );
    expect(slotTotal('surface')).toHaveTextContent('Surface 15 / 42');
  },
  HEAVY,
);

it(
  'links to the system on Inara, Spansh and EDSM from More, each in a new tab',
  async () => {
    await openPage();
    const menu = await openMore();
    const link = (site: string) =>
      within(menu).getByRole('link', {
        name: `Open on ${site} (opens in a new tab)`,
      });
    expect(link('Inara')).toHaveAttribute(
      'href',
      `https://inara.cz/starsystem/?search=${encodeURIComponent(NAME)}`,
    );
    expect(link('Spansh')).toHaveAttribute(
      'href',
      `https://spansh.co.uk/system/${SYSTEM}`,
    );
    expect(link('EDSM')).toHaveAttribute(
      'href',
      `https://www.edsm.net/en/system?systemID64=${SYSTEM}`,
    );
    for (const site of ['Inara', 'Spansh', 'EDSM']) {
      expect(link(site)).toHaveAttribute('target', '_blank');
      expect(link(site).getAttribute('rel')).toContain('noopener');
    }
    // A link chosen shuts the menu, as every choice in it does.
    await fireEvent.click(link('Spansh'));
    await tick();
    expect(menu.open).toBe(false);
  },
  HEAVY,
);

it(
  'has no Inara link or name to copy while the system’s name is not known',
  async () => {
    vi.mocked(getPlanSystem).mockRejectedValue(new Error('not found'));
    seed(model, null);
    await openPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      `System ${SYSTEM}`,
    );
    expect(screen.queryByRole('button', { name: /^Copy System/ })).toBeNull();
    expect(screen.getByRole('button', { name: `Copy ${SYSTEM}` })).toBeTruthy();
    const menu = document.querySelector<HTMLDetailsElement>('.plan-more')!;
    expect(within(menu).queryByRole('link', { name: /Inara/ })).toBeNull();
    expect(within(menu).getByRole('link', { name: /Spansh/ })).toBeTruthy();
  },
  HEAVY,
);

it(
  'undoes and redoes a build removed, says so, and puts focus on the button still of use',
  async () => {
    await openPage();
    expect(undo()).toBeDisabled();
    expect(undo()).toHaveAttribute('title', 'Nothing to undo');
    expect(redo()).toBeDisabled();
    expect(redo()).toHaveAttribute('title', 'Nothing to redo');

    await removeLast();
    expect(kept().sites).toHaveLength(49);
    expect(undo()).toBeEnabled();
    expect(undo()).toHaveAttribute('title', `Undo: ${LAST_NAME} removed`);
    expect(redo()).toBeDisabled();

    undo().focus();
    await fireEvent.click(undo());
    expect(planKey(kept())).toBe(planKey(model));
    await waitFor(() =>
      expect(said()).toHaveTextContent(`Undone: ${LAST_NAME} removed.`),
    );
    expect(undo()).toBeDisabled();
    expect(redo()).toBeEnabled();
    expect(redo()).toHaveAttribute('title', `Redo: ${LAST_NAME} removed`);
    expect(redo()).toHaveFocus();

    await fireEvent.click(redo());
    expect(planKey(kept())).toBe(planKey(removeSite(model, LAST.site_id)));
    await waitFor(() =>
      expect(said()).toHaveTextContent(`Redone: ${LAST_NAME} removed.`),
    );
    expect(redo()).toBeDisabled();
    expect(undo()).toHaveFocus();
  },
  HEAVY,
);

it(
  'undoes and redoes a slot count and a move in the build order',
  async () => {
    await openPage();
    // A slot count, from its editor in System layout.
    await fireEvent.click(
      document.querySelector<HTMLButtonElement>(
        '[data-plan-body="396321843994895897"] [data-slot-kind="orbital"]',
      )!,
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Increase orbital slots' }),
    );
    expect(undo().title).toMatch(/^Undo: Orbital slots on .+ set to 3$/);
    // The order, from Build order: a press of the step's handle gives Move
    // up.
    await fireEvent.click(screen.getByRole('button', { name: /^Build order/ }));
    const step = document.getElementById(`plan-step-${LAST.site_id}`)!;
    await fireEvent.click(
      within(step).getByRole('button', { name: /^Reorder / }),
    );
    await fireEvent.click(
      within(step).getByRole('button', { name: /^Move up/ }),
    );
    expect(undo()).toHaveAttribute(
      'title',
      `Undo: ${LAST_NAME_BEFORE} and ${LAST_NAME} swapped in the build order`,
    );
    const changed = planKey(kept());

    for (let count = 0; count < 2; count++) await fireEvent.click(undo());
    expect(planKey(kept())).toBe(planKey(model));
    expect(undo()).toBeDisabled();
    for (let count = 0; count < 2; count++) await fireEvent.click(redo());
    expect(planKey(kept())).toBe(changed);
  },
  HEAVY,
);

it(
  'undoes and redoes a status and a name changed on a step’s card, one step each',
  async () => {
    await openPage();
    await fireEvent.click(screen.getByRole('button', { name: /^Build order/ }));
    const card = await openCard(LAST.site_id);
    await fireEvent.change(
      within(card).getByRole('combobox', { name: 'Status' }),
      { target: { value: 'building' } },
    );
    expect(undo()).toHaveAttribute(
      'title',
      `Undo: ${LAST_NAME} marked as being built`,
    );
    // The name is saved once, when it is done.
    await fireEvent.click(
      within(card).getByRole('button', { name: /^Change the name/ }),
    );
    const name = within(card).getByRole('textbox', { name: 'Name' });
    for (const typed of ['K', 'Ki', 'Kilo'])
      await fireEvent.input(name, { target: { value: typed } });
    expect(kept().sites.at(-1)!.name).toBe('');
    await fireEvent.keyDown(name, { key: 'Enter' });
    const changed = kept().sites.at(-1)!;
    expect(changed).toMatchObject({ name: 'Kilo', status: 'building' });
    expect(undo()).toHaveAttribute(
      'title',
      `Undo: ${LAST_NAME} renamed to Kilo`,
    );

    await fireEvent.click(undo());
    expect(kept().sites.at(-1)).toMatchObject({ name: '', status: 'building' });
    await fireEvent.click(undo());
    expect(planKey(kept())).toBe(planKey(model));
    expect(undo()).toBeDisabled();
    for (let count = 0; count < 2; count++) await fireEvent.click(redo());
    expect(kept().sites.at(-1)).toEqual(changed);
  },
  HEAVY,
);

it(
  'undoes abandoning the plan, and importing a plan over it',
  async () => {
    // The plan from before its Primary Port was built, which can be abandoned.
    const early: PlannerModel = {
      ...model,
      sites: [
        { ...model.sites[0], status: 'planned' },
        ...model.sites.slice(1),
      ],
    };
    seed(early);
    vi.mocked(ask).mockResolvedValue(true);
    await openPage();
    await openMore();
    await fireEvent.click(screen.getByRole('button', { name: 'Abandon plan' }));
    await waitFor(() => expect(kept().sites).toHaveLength(0));
    expect(undo()).toHaveAttribute('title', 'Undo: Plan abandoned');
    await fireEvent.click(undo());
    expect(planKey(kept())).toBe(planKey(early));
    await waitFor(() =>
      expect(said()).toHaveTextContent('Undone: Plan abandoned.'),
    );

    // A plan file of this system with one build fewer.
    const text = exportPlan(removeSite(early, LAST.site_id));
    const file = new File([text], 'colony-plan.json', {
      type: 'application/json',
    });
    Object.defineProperty(file, 'text', { value: async () => text });
    await fireEvent.change(screen.getByLabelText('Import plan file'), {
      target: { files: [file] },
    });
    await waitFor(() => expect(kept().sites).toHaveLength(49));
    expect(undo()).toHaveAttribute('title', 'Undo: Plan imported from a file');
    await fireEvent.click(undo());
    expect(planKey(kept())).toBe(planKey(early));
    // The abandoning undone before is a step to redo no longer: a new change
    // starts again from the plan as it is.
    expect(undo()).toBeDisabled();
    expect(redo()).toHaveAttribute('title', 'Redo: Plan imported from a file');
  },
  HEAVY,
);

it(
  `keeps the last ${HISTORY_LIMIT} changes, and no more`,
  async () => {
    // The smaller system, with no plan yet, so that a hundred changes are
    // quick: its star's orbital count raised one at a time, once more than
    // is kept.
    render(PlanWorkspaceTestHost, { systemId: LP_634_1 });
    await screen.findAllByRole('region', { name: 'System layout' });
    await fireEvent.click(
      document.querySelector(
        `[data-plan-body="${LP_634_1}"] [data-slot-kind="orbital"]`,
      )!,
    );
    const more = screen.getByRole('button', { name: 'Increase orbital slots' });
    for (let count = 0; count <= HISTORY_LIMIT; count++)
      await fireEvent.click(more);
    const slots = () => kept(LP_634_1).slots[LP_634_1].orbital_slots;
    expect(slots()).toBe(HISTORY_LIMIT + 1);
    let undone = 0;
    while (!undo().hasAttribute('disabled')) {
      await fireEvent.click(undo());
      undone++;
    }
    expect(undone).toBe(HISTORY_LIMIT);
    // The first change is the one that could not be kept.
    expect(slots()).toBe(1);
  },
  HEAVY,
);

it(
  'undoes and redoes with Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y and ⌘, but not while typing in a box',
  async () => {
    await openPage();
    await removeLast();
    const removed = planKey(removeSite(model, LAST.site_id));
    const original = planKey(model);
    const press = async (
      init: KeyboardEventInit,
      target: Element = document.body,
    ) => fireEvent.keyDown(target, init);

    await press({ key: 'z', ctrlKey: true });
    expect(planKey(kept())).toBe(original);
    await press({ key: 'Z', ctrlKey: true, shiftKey: true });
    expect(planKey(kept())).toBe(removed);
    await press({ key: 'z', metaKey: true });
    expect(planKey(kept())).toBe(original);
    await press({ key: 'y', ctrlKey: true });
    expect(planKey(kept())).toBe(removed);
    await press({ key: 'z', ctrlKey: true });
    await press({ key: 'Z', metaKey: true, shiftKey: true });
    expect(planKey(kept())).toBe(removed);

    // In a name box, Ctrl+Z is the box's own undo: the plan is left alone.
    const card = await openCard(model.sites.at(-2)!.site_id);
    await fireEvent.click(
      within(card).getByRole('button', { name: /^Change the name/ }),
    );
    const name = within(card).getByRole('textbox', { name: 'Name' });
    name.focus();
    const typing = new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    name.dispatchEvent(typing);
    await tick();
    expect(typing.defaultPrevented).toBe(false);
    expect(planKey(kept())).toBe(removed);
    // So is a slot editor, which shows its own figures.
    await fireEvent.click(
      document.querySelector(
        '[data-plan-body="396321843994895897"] [data-slot-kind="orbital"]',
      )!,
    );
    await press(
      { key: 'z', ctrlKey: true },
      screen.getByRole('button', { name: 'Increase orbital slots' }),
    );
    expect(planKey(kept())).toBe(removed);
    // A list to choose from is left alone too.
    await press(
      { key: 'z', ctrlKey: true },
      within(card).getByRole('combobox', { name: 'Status' }),
    );
    expect(planKey(kept())).toBe(removed);
    // A side panel is part of the page: the keys work in it.
    await fireEvent.click(document.getElementById('plan-tool-order')!);
    await press(
      { key: 'z', ctrlKey: true },
      screen.getByTestId('plan-panel-order-close'),
    );
    expect(planKey(kept())).toBe(original);
  },
  HEAVY,
);

it(
  'undoes linking a real site to a step, with the step change that came with it, and taking the link off',
  async () => {
    // A signed-in member with two real construction sites here: EDDI's real
    // lists, put in this system (see PlanWorkspace.sites.test.ts).
    const sites = realSites()
      .filter((site) =>
        (TWO_SITE_MARKETS as readonly number[]).includes(site.market_id),
      )
      .map((site) => ({ ...site, system_id64: SYSTEM }));
    vi.mocked(getHaulSites).mockResolvedValue({ sites });
    signIn(true);
    const links = () =>
      JSON.parse(localStorage.getItem('edfinder.plan.joined-sites') ?? '{}');
    await openPage();
    await screen.findByRole('button', { name: 'Your sites (2)' });
    const at = model.sites.findIndex(
      (site) => site.status === 'planned' && site.slot_kind === 'orbital',
    );
    const step = model.sites[at];
    const [newest] = [...sites].sort((a, b) =>
      b.read_at.localeCompare(a.read_at),
    );
    const said = `${newest.site_name} linked to ${facilityName(step)}`;

    // "Docked? Build it": the link, and the step being built under the
    // site's name, are one step to undo.
    await fireEvent.click(screen.getByRole('button', { name: /^Build order/ }));
    await openCard(step.site_id);
    await fireEvent.click(
      await screen.findByTestId(`plan-docked-${step.site_id}`),
    );
    await fireEvent.click(
      within(screen.getByTestId('plan-docked-box')).getByTestId(
        'plan-docked-yes',
      ),
    );
    const linked = { [String(newest.market_id)]: step.site_id };
    await waitFor(() => expect(links()).toEqual(linked));
    const after = kept().sites[at];
    expect(after).toMatchObject({ status: 'building', name: newest.site_name });
    expect(undo()).toHaveAttribute('title', `Undo: ${said}`);
    await fireEvent.click(undo());
    expect(links()).toEqual({});
    expect(planKey(kept())).toBe(planKey(model));
    expect(undo()).toBeDisabled();
    await fireEvent.click(redo());
    expect(links()).toEqual(linked);
    expect(kept().sites[at]).toEqual(after);

    // "Not this step" in Your sites takes the link off, and back.
    await fireEvent.click(
      screen.getByRole('button', { name: 'Your sites (2)' }),
    );
    await fireEvent.click(
      within(
        screen.getByTestId(`plan-haul-site-${newest.market_id}`),
      ).getByRole('button', { name: 'Not this step' }),
    );
    expect(links()).toEqual({});
    expect(undo()).toHaveAttribute(
      'title',
      `Undo: ${newest.site_name} unlinked from ${facilityName(step)}`,
    );
    await fireEvent.click(undo());
    expect(links()).toEqual(linked);
    // Only the link changed: the plan is as it was.
    expect(kept().sites[at]).toEqual(after);
  },
  HEAVY,
);

it(
  'forgets the steps when another system is opened, or the plan is changed in another tab',
  async () => {
    const view = await openPage();
    await removeLast();
    expect(undo()).toBeEnabled();
    // Another real system, with no plan here.
    await view.rerender({ systemId: LP_634_1 });
    await tick();
    expect(undo()).toBeDisabled();
    await view.rerender({ systemId: SYSTEM });
    await tick();
    expect(undo()).toBeDisabled();

    await removeStep(model.sites.at(-2)!.site_id);
    expect(undo()).toBeEnabled();
    // Another tab puts the whole plan back.
    seed(model);
    await tick();
    expect(undo()).toBeDisabled();
    expect(redo()).toBeDisabled();
  },
  HEAVY,
);

it(
  'has a header with no accessibility faults, with Undo and Redo of use and More open',
  async () => {
    await openPage();
    await waitFor(() => expect(balance(3)).toHaveTextContent('T3 +6'));
    await removeLast();
    await fireEvent.click(undo());
    await openMore();
    const header = document.querySelector<HTMLElement>('.plan-header')!;
    expect(await axe.run(header)).toHaveProperty('violations', []);
  },
  HEAVY,
);

it(
  'says in the title whether the system can be claimed, until it is theirs',
  async () => {
    signIn(true);
    const first = await openPage();
    const header = () => document.querySelector<HTMLElement>('.plan-header')!;
    expect(
      await within(header()).findByRole('button', {
        name: 'You can claim it now',
      }),
    ).toBeInTheDocument();
    first.unmount();
    queryClient.clear();
    vi.mocked(api.getHaulColonies).mockResolvedValue({
      claims_known: true,
      colonies: [
        {
          system_id64: SYSTEM,
          system_name: NAME,
          building: 0,
          complete: 0,
          left_t: 0,
        },
      ],
      planned: [],
      my_commanders: [],
    });
    await openPage();
    await waitFor(() =>
      expect(header().querySelector('[data-can-claim]')).toBeNull(),
    );
    expect(header()).not.toHaveTextContent('claim');
  },
  HEAVY,
);
