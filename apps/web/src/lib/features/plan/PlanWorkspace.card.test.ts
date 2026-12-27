// The Plan page with a real system, its real plan and Plan's own check of it:
// a site's tile in System layout opens the card for that site. (The card's
// own tests are in SiteCard.test.ts; this is the page around it.)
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
  getSystemPorts,
  getV3PlanCatalogue,
  listV3PlanBodies,
  type SystemPorts,
  type PlanBodiesV1,
  type PlanEvaluationV1,
  type PlanFacilityV1,
} from '$lib/api';
import { queryClient } from '$lib/api/query';
import { colonyProjects } from '$lib/persistence/stores';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import ports from '../../../../cypress/fixtures/journeys/ports/system-ports.json';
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
  getSystemPorts: vi.fn(),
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

function mockWidth(wide: boolean) {
  const media = Object.assign(new EventTarget(), {
    matches: wide,
    media: '(min-width: 68.75rem)',
  });
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue(media));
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

/** The card, once Plan has checked the plan and the card has its figures. */
async function checkedCard(): Promise<HTMLElement> {
  await within(card()!).findByText('After this step');
  return card()!;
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
  vi.mocked(getSystemPorts).mockResolvedValue(ports as SystemPorts);
  vi.mocked(getHaulSites).mockResolvedValue({ sites: [] });
  vi.mocked(getHaul).mockReturnValue(new Promise(() => {}));
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it(
  'opens the site’s card beside the Summary from its tile, not Why, and marks the tile chosen',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const mining = await tile('site-49');
    expect(mining).toHaveAttribute('aria-pressed', 'false');
    expect(card()).toBeNull();

    await fireEvent.click(mining);
    const opened = card()!;
    expect(opened).toHaveAccessibleName('Selected site: Mining installation');
    expect(mining).toHaveAttribute('aria-pressed', 'true');
    // On a wide screen it has a column of its own, between the layout and
    // the Summary, which stays where it was; nothing modal opens over the
    // page.
    const column = document.querySelector('[data-plan-card-column]')!;
    expect(column).toContainElement(opened);
    expect(column.nextElementSibling).toHaveClass('plan-aside');
    expect(
      document.querySelector('.plan-aside [data-plan-summary]'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(opened).getByRole('heading', { level: 2 })).toHaveFocus();
    expect(screen.getByTestId('plan-panel-site')).not.toBeVisible();

    // Another tile shows that site instead; pressing it again closes it.
    const port = await tile('site-01');
    await fireEvent.click(port);
    expect(card()).toHaveAccessibleName('Selected site: Industrial outpost');
    expect(port).toHaveAttribute('aria-pressed', 'true');
    expect(mining).toHaveAttribute('aria-pressed', 'false');
    await fireEvent.click(port);
    await tick();
    expect(card()).toBeNull();
    expect(document.querySelector('[data-plan-card-column]')).toBeNull();
    expect(port).toHaveAttribute('aria-pressed', 'false');
  },
  HEAVY,
);

it(
  'opens Why from the card, and Escape closes Why and then the card, back to the tile',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const mining = await tile('site-49');
    await fireEvent.click(mining);
    const opened = await checkedCard();
    const why = within(opened).getByRole('button', { name: 'Why?' });
    why.focus();
    await fireEvent.click(why);
    const drawer = screen.getByRole('dialog', {
      name: 'Step 49: Mining installation',
    });
    await fireEvent.keyDown(drawer, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    // Only Why closed: the card is still open, with focus where it was.
    expect(card()).toBe(opened);
    expect(why).toHaveFocus();

    await fireEvent.keyDown(why, { key: 'Escape' });
    await tick();
    expect(card()).toBeNull();
    expect(mining).toHaveFocus();
    expect(mining).toHaveAttribute('aria-pressed', 'false');
  },
  HEAVY,
);

it(
  'keeps what is changed on the card in the plan, and goes to the linked site',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await fireEvent.click(await tile('site-49'));
    let opened = await checkedCard();
    await fireEvent.change(
      within(opened).getByRole('combobox', { name: 'Status' }),
      { target: { value: 'building' } },
    );
    expect(
      kept().sites.find((site) => site.site_id === 'site-49')?.status,
    ).toBe('building');
    await fireEvent.click(
      within(opened).getByRole('button', { name: /^Change the name/ }),
    );
    const box = within(opened).getByRole('textbox', { name: 'Name' });
    await fireEvent.input(box, { target: { value: 'Ore Run' } });
    await fireEvent.keyDown(box, { key: 'Enter' });
    expect(kept().sites.find((site) => site.site_id === 'site-49')?.name).toBe(
      'Ore Run',
    );
    expect(await tile('site-49')).toHaveTextContent('Ore Run');

    // The port it feeds is a press away, and closing goes back to its tile.
    await fireEvent.click(
      within(opened).getByRole('button', {
        name: 'Industrial outpost (step 1)',
      }),
    );
    opened = card()!;
    expect(opened).toHaveAccessibleName('Selected site: Industrial outpost');
    await fireEvent.click(
      within(opened).getByRole('button', { name: 'Close site card' }),
    );
    await tick();
    expect(card()).toBeNull();
    expect(await tile('site-01')).toHaveFocus();
  },
  HEAVY,
);

it(
  'removes a build from the card, and puts focus on its body',
  async () => {
    vi.mocked(ask).mockResolvedValue(true);
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await fireEvent.click(await tile('site-49'));
    await fireEvent.click(
      within(card()!).getByRole('button', { name: 'Remove build' }),
    );
    await tick();
    await tick();
    expect(card()).toBeNull();
    expect(kept().sites.map((site) => site.site_id)).not.toContain('site-49');
    expect(kept().sites).toHaveLength(49);
    expect(document.querySelector('[data-plan-tile="site-49"]')).toBeNull();
    const body = document.querySelector<HTMLElement>(
      '[data-plan-body="576465829089715737"] .body-name',
    );
    expect(body).toHaveFocus();
  },
  HEAVY,
);

it(
  'shows the card as a side panel on a narrow screen, one panel at a time',
  async () => {
    mockWidth(false);
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const mining = await tile('site-49');
    await fireEvent.click(mining);
    const panel = screen.getByTestId('plan-panel-site');
    expect(panel).toBeVisible();
    expect(panel).toHaveAccessibleName('Selected site: Mining installation');
    expect(panel).toHaveTextContent(
      /^\s*Mining installation\s*Step 49\s*Close/,
    );
    expect(panel).toContainElement(card());
    expect(
      document.querySelector('.plan-aside [data-plan-site-card]'),
    ).toBeNull();
    // The panel's own Close is the one there is.
    expect(
      within(panel).queryByRole('button', { name: 'Close site card' }),
    ).toBeNull();

    // Another side panel takes its place.
    // (On a narrow screen its button is in the command bar's More menu.)
    await fireEvent.click(document.querySelector('.plan-more summary')!);
    await fireEvent.click(
      within(document.querySelector<HTMLElement>('.plan-more')!).getByRole(
        'button',
        { name: 'Cargo for planned builds' },
      ),
    );
    expect(card()).toBeNull();
    expect(panel).not.toBeVisible();
    expect(screen.getByTestId('plan-panel-cargo')).toBeVisible();

    // And the card takes that one's place; its Close goes back to the tile.
    await fireEvent.click(mining);
    expect(screen.getByTestId('plan-panel-cargo')).not.toBeVisible();
    expect(panel).toBeVisible();
    await fireEvent.click(screen.getByTestId('plan-panel-site-close'));
    await tick();
    expect(panel).not.toBeVisible();
    expect(mining).toHaveFocus();
  },
  HEAVY,
);

it(
  'keeps the layout chosen on the card, which Undo and Redo take back and bring again, and never sends it to the check',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const mining = await tile('site-49');
    await fireEvent.click(mining);
    const opened = await checkedCard();
    const checks = vi.mocked(evaluateV3Plan).mock.calls.length;
    await fireEvent.change(
      within(opened).getByRole('combobox', { name: 'Layout' }),
      { target: { value: 'phorcys' } },
    );
    const site = () => kept().sites.find((item) => item.site_id === 'site-49');
    expect(site()?.layout).toBe('phorcys');
    expect(card()).toHaveAccessibleName(
      'Selected site: Mining installation (Phorcys)',
    );
    expect(mining).toHaveAccessibleName(
      expect.stringMatching(/^Mining installation, 49, .+, Phorcys layout, /),
    );
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo).toHaveAttribute(
      'title',
      'Undo: Mining installation layout set to Phorcys',
    );
    // The check is asked again (the plan changed), with no layout in it.
    await vi.waitFor(() =>
      expect(vi.mocked(evaluateV3Plan).mock.calls.length).toBeGreaterThan(
        checks,
      ),
    );
    for (const [request] of vi.mocked(evaluateV3Plan).mock.calls)
      expect(JSON.stringify(request)).not.toContain('phorcys');

    await fireEvent.click(undo);
    expect(site()).not.toHaveProperty('layout');
    expect(
      within(card()!).getByRole('combobox', { name: 'Layout' }),
    ).toHaveValue('');
    await fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(site()?.layout).toBe('phorcys');
    expect(
      within(card()!).getByRole('combobox', { name: 'Layout' }),
    ).toHaveValue('phorcys');
  },
  HEAVY,
);

it(
  'says on a finished port’s card what it is in the game, asks once, and changes nothing in the plan',
  async () => {
    // Step 8 is a finished port on the ground; here it has the name of a
    // port that players have docked at.
    const sites = model.sites.map((site) =>
      site.site_id === 'site-08' ? { ...site, name: 'Test Port 5' } : site,
    );
    const record = plannerToRecord({ ...model, sites });
    colonyProjects.set({
      version: 3,
      state: { projects: { [record.id]: record } },
    });
    // The tests above opened finished ports too.
    vi.mocked(getSystemPorts).mockClear();
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    // Not finished: nothing is asked.
    await fireEvent.click(await tile('site-49'));
    await checkedCard();
    expect(getSystemPorts).not.toHaveBeenCalled();

    const before = JSON.stringify(kept().sites);
    await fireEvent.click(await tile('site-08'));
    const part = await within(card()!).findByRole('region', {
      name: 'In the game',
    });
    expect(getSystemPorts).toHaveBeenCalledWith(SYSTEM, expect.anything());
    // The plan's own figure for what is built so far: Refinery 120%.
    const refinery = part.querySelector('[data-economy="Refinery"]')!;
    expect(refinery).toHaveTextContent('365%');
    expect(refinery).toHaveTextContent('120%');

    // Another finished port, with no name yet: the same answer serves it.
    await fireEvent.click(await tile('site-01'));
    expect(
      await within(card()!).findByText(/Give this build the port's name/),
    ).toBeVisible();
    expect(getSystemPorts).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(kept().sites)).toBe(before);
  },
  HEAVY,
);
