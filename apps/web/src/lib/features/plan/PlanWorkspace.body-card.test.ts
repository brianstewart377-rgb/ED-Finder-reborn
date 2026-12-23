// The Plan page with a real system, its real plan and Plan's own check of it:
// a body's name in System layout opens the card for that body, in the place
// the site card opens, one card at a time. (The card's own tests are in
// BodyCard.test.ts; this is the page around it.)
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  chooseV3PlanBody,
  evaluateV3Plan,
  getHaul,
  getHaulSites,
  getPlanSystem,
  getV3PlanCatalogue,
  listV3PlanBodies,
  type PlanBodiesV1,
  type PlanEvaluationV1,
  type PlanFacilityV1,
  type PlanRequestV1,
} from '$lib/api';
import { queryClient } from '$lib/api/query';
import type { PlanBodyChoicesV1 } from '$lib/api/client';
import { auth } from '$lib/auth/auth';
import { colonyProjects } from '$lib/persistence/stores';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import ports from './__fixtures__/plan-port-start-real.json';
import choices from './__fixtures__/plan-body-real.json';
import { PORT_START_SITE_ID } from './body-card';
import { plannerToRecord, type PlannerModel, type PlannerSite } from './model';

vi.mock('$lib/api/client', async (loadOriginal) => ({
  ...(await loadOriginal<typeof import('$lib/api/client')>()),
  chooseV3PlanBody: vi.fn(),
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

// A real system and its plan, the check's real answer for that plan, and its
// real answers for a port that is not in the plan (each fixture's `source`
// says how it was made).
const SYSTEM = real.bodies.system_id64;
const WORLD_7 = ports.asks['7'].body_ref;
const WORLD_10_B = ports.asks['10 b'].body_ref;
const model: PlannerModel = {
  system_id64: SYSTEM,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};

// Each test renders the whole page for a real fifty-site plan (see
// PlanWorkspace.sites.test.ts): the default five seconds is too short on CI.
const HEAVY = 20_000;

function mockWidth(wide: boolean) {
  const media = Object.assign(new EventTarget(), {
    matches: wide,
    media: '(min-width: 1100px)',
  });
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue(media));
}

/** The body's name in System layout, once the page has its data. */
async function bodyName(ref: string): Promise<HTMLElement> {
  await screen.findAllByRole('region', { name: 'System layout' });
  const found = document.querySelector<HTMLElement>(
    `[data-plan-body="${ref}"] .body-name`,
  );
  if (!found) throw new Error(`No body ${ref}`);
  return found;
}

function bodyCard(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-plan-body-card]');
}

function siteCard(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-plan-site-card]');
}

/** How often the page asked Plan's check about a port not in the plan here. */
function portAsks(ref: string): number {
  return vi
    .mocked(evaluateV3Plan)
    .mock.calls.filter(
      ([request]) =>
        request.sites[0]?.site_id === PORT_START_SITE_ID &&
        request.sites[0].body_ref === ref,
    ).length;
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
  vi.mocked(evaluateV3Plan).mockImplementation(
    async (request: PlanRequestV1) => {
      if (request.sites[0]?.site_id !== PORT_START_SITE_ID)
        return evaluated.answer as PlanEvaluationV1;
      const ask = Object.values(ports.asks).find(
        (item) => item.body_ref === request.sites[0].body_ref,
      );
      if (!ask) throw new Error('No recorded answer for that body');
      return ask.answer as PlanEvaluationV1;
    },
  );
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
  'opens the body’s card beside the Summary from its name, and pressing the name again closes it',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const name = await bodyName(WORLD_10_B);
    expect(bodyCard()).toBeNull();
    // The small + in the row only selects the body, for its choices.
    await fireEvent.click(
      screen.getByRole('button', {
        name: `Add a build on ${real.system_name} 10 b`,
      }),
    );
    expect(document.querySelector('.facility-picker-dialog')).toBeVisible();
    expect(name).toHaveAttribute('aria-pressed', 'true');
    expect(bodyCard()).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Close picker' }));

    await fireEvent.click(name);
    const opened = bodyCard()!;
    expect(opened).toHaveAccessibleName('Selected body: Body 10 b · Icy body');
    // Selected, as before. "Add a build here" is on the card, once: the
    // body list does not add a second one under the body.
    expect(name).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getAllByRole('button', { name: /^Add a build here/ }),
    ).toEqual([
      within(opened).getByRole('button', { name: 'Add a build here' }),
    ]);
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
    expect(screen.getByTestId('plan-panel-body')).not.toBeVisible();
    await within(opened).findByText(/^If a Coriolis were built here/);

    // Another body's name shows that body instead; pressing it again closes
    // the card and leaves focus on the name.
    const other = await bodyName(WORLD_7);
    await fireEvent.click(other);
    expect(bodyCard()).toHaveAccessibleName(
      'Selected body: Body 7 · Water world',
    );
    expect(other).toHaveAttribute('aria-pressed', 'true');
    expect(name).toHaveAttribute('aria-pressed', 'false');
    await fireEvent.click(other);
    await tick();
    expect(bodyCard()).toBeNull();
    expect(document.querySelector('[data-plan-card-column]')).toBeNull();
    expect(other).toHaveFocus();
    expect(other).toHaveAttribute('aria-pressed', 'true');
  },
  HEAVY,
);

it(
  'shows one card at a time: a build on the body opens its site’s card, and a body’s name the body’s',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const name = await bodyName(WORLD_10_B);
    await fireEvent.click(name);
    await fireEvent.click(
      within(bodyCard()!).getByRole('button', {
        name: 'Scientific outpost (step 46)',
      }),
    );
    expect(bodyCard()).toBeNull();
    expect(siteCard()).toHaveAccessibleName(
      'Selected site: Scientific outpost',
    );
    expect(
      document.querySelector('[data-plan-tile="site-46"]'),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(siteCard()!).getByRole('heading', { level: 2 }),
    ).toHaveFocus();

    // The body's name takes the site card's place, and the tile is let go.
    await fireEvent.click(name);
    expect(siteCard()).toBeNull();
    expect(bodyCard()).toHaveAccessibleName(
      'Selected body: Body 10 b · Icy body',
    );
    expect(
      document.querySelector('[data-plan-tile="site-46"]'),
    ).toHaveAttribute('aria-pressed', 'false');

    // And a tile takes the body card's place.
    await fireEvent.click(
      document.querySelector<HTMLElement>('[data-plan-tile="site-49"]')!,
    );
    expect(bodyCard()).toBeNull();
    expect(siteCard()).toHaveAccessibleName('Selected site: Mining Outpost');
  },
  HEAVY,
);

it(
  'closes with Escape or Close, back to the body’s name',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const name = await bodyName(WORLD_10_B);
    await fireEvent.click(name);
    await fireEvent.keyDown(
      within(bodyCard()!).getByRole('heading', { level: 2 }),
      { key: 'Escape' },
    );
    await tick();
    expect(bodyCard()).toBeNull();
    expect(name).toHaveFocus();

    await fireEvent.click(name);
    const close = within(bodyCard()!).getByRole('button', {
      name: 'Close body card',
    });
    close.focus();
    await fireEvent.click(close);
    await tick();
    expect(bodyCard()).toBeNull();
    expect(name).toHaveFocus();
  },
  HEAVY,
);

it(
  'opens the + choices from "Add a build here" on the card, beside the body’s row, and keeps the card',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await fireEvent.click(await bodyName(WORLD_10_B));
    await fireEvent.click(
      within(bodyCard()!).getByRole('button', { name: 'Add a build here' }),
    );
    await tick();
    const picker = document.querySelector<HTMLElement>(
      '.facility-picker-dialog',
    )!;
    expect(picker).toBeVisible();
    expect(picker).toHaveTextContent(
      `Add a facility on ${real.system_name} 10 b`,
    );
    const plus = screen.getByRole('button', {
      name: `Add a build on ${real.system_name} 10 b`,
    });
    expect(plus).toHaveAttribute('aria-expanded', 'true');
    expect(bodyCard()).toHaveAccessibleName(
      'Selected body: Body 10 b · Icy body',
    );
    await fireEvent.click(
      within(picker).getByRole('button', { name: 'Close picker' }),
    );
    expect(document.querySelector('.facility-picker-dialog')).toBeNull();
    expect(plus).toHaveFocus();
  },
  HEAVY,
);

it(
  'closes Build order for "Add a build here" when the card is open beside it',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    await fireEvent.click(await bodyName(WORLD_10_B));
    await fireEvent.click(screen.getByRole('button', { name: /^Build order/ }));
    expect(bodyCard()).toHaveAccessibleName(
      'Selected body: Body 10 b · Icy body',
    );
    await fireEvent.click(
      within(bodyCard()!).getByRole('button', { name: 'Add a build here' }),
    );
    await tick();
    expect(screen.getByTestId('plan-panel-order')).not.toBeVisible();
    expect(document.querySelector('.facility-picker-dialog')).toBeVisible();
  },
  HEAVY,
);

it(
  'shows the card as a side panel on a narrow screen, which makes way for the + choices',
  async () => {
    mockWidth(false);
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const name = await bodyName(WORLD_10_B);
    await fireEvent.click(name);
    const panel = screen.getByTestId('plan-panel-body');
    expect(panel).toBeVisible();
    expect(panel).toHaveAccessibleName('Selected body: Body 10 b · Icy body');
    // Its bar has the body's name and kind, where the focus goes.
    expect(
      within(panel).getByRole('heading', { name: 'Body 10 b', level: 2 }),
    ).toHaveFocus();
    expect(panel).toHaveTextContent(/^\s*Body 10 b\s*Icy body\s*Close/);
    expect(panel).toContainElement(bodyCard());
    expect(
      document.querySelector('.plan-aside [data-plan-body-card]'),
    ).toBeNull();
    // The panel's own Close is the one there is, and it goes back to the name.
    expect(
      within(panel).queryByRole('button', { name: 'Close body card' }),
    ).toBeNull();
    await fireEvent.click(screen.getByTestId('plan-panel-body-close'));
    await tick();
    expect(panel).not.toBeVisible();
    expect(name).toHaveFocus();

    // Another side panel takes its place, and it takes that one's.
    await fireEvent.click(name);
    // (On a narrow screen its button is in the command bar's More menu.)
    await fireEvent.click(document.querySelector('.plan-more summary')!);
    await fireEvent.click(
      within(document.querySelector<HTMLElement>('.plan-more')!).getByRole(
        'button',
        { name: 'Cargo for planned builds' },
      ),
    );
    expect(bodyCard()).toBeNull();
    expect(screen.getByTestId('plan-panel-cargo')).toBeVisible();
    await fireEvent.click(name);
    expect(screen.getByTestId('plan-panel-cargo')).not.toBeVisible();
    expect(panel).toBeVisible();

    // The panel would cover the choices beside the "+": it closes for them.
    await fireEvent.click(
      within(panel).getByRole('button', { name: 'Add a build here' }),
    );
    await tick();
    expect(panel).not.toBeVisible();
    expect(document.querySelector('.facility-picker-dialog')).toBeVisible();
  },
  HEAVY,
);

it(
  'asks Plan’s check once for each body opened, and has the answer kept for the next time',
  async () => {
    render(PlanWorkspaceTestHost, { systemId: SYSTEM });
    const name = await bodyName(WORLD_7);
    expect(portAsks(WORLD_7)).toBe(0);
    await fireEvent.click(name);
    await within(bodyCard()!).findByText(
      'If a Coriolis were built here, it would start with these economies:',
    );
    expect(portAsks(WORLD_7)).toBe(1);
    // The question was about the port alone, on the system's real bodies.
    const asked = vi
      .mocked(evaluateV3Plan)
      .mock.calls.find(
        ([request]) =>
          request.sites[0]?.site_id === PORT_START_SITE_ID &&
          request.sites[0].body_ref === WORLD_7,
      )![0];
    expect(asked).toEqual(ports.asks['7'].request);

    await fireEvent.click(name);
    await tick();
    expect(bodyCard()).toBeNull();
    await fireEvent.click(name);
    await within(bodyCard()!).findByText(/^If a Coriolis were built here/);
    expect(portAsks(WORLD_7)).toBe(1);
  },
  HEAVY,
);

it(
  'asks what the body could have for the plan as it is, and puts a choice in it that one Undo takes out',
  async () => {
    const recorded = choices.answers['10 b'];
    vi.mocked(chooseV3PlanBody).mockResolvedValue(
      recorded.answer as unknown as PlanBodyChoicesV1,
    );
    const session = auth as unknown as { set: (value: unknown) => void };
    session.set({ authenticated: true });
    try {
      render(PlanWorkspaceTestHost, { systemId: SYSTEM });
      await fireEvent.click(await bodyName(WORLD_10_B));
      const here = model.sites.filter(
        (site) => site.body_ref === recorded.body_ref,
      ).length;
      const ask = 'What could this body have?';
      await fireEvent.click(
        within(bodyCard()!).getByRole('button', { name: ask }),
      );
      const [sent] = vi.mocked(chooseV3PlanBody).mock.calls[0];
      expect(sent.body_ref).toBe(recorded.body_ref);
      expect(sent.plan.sites).toHaveLength(model.sites.length);
      // The guessed ground slots are said to be guesses.
      expect(sent.predicted_surface_slots).toEqual(
        real.request.predicted_surface_slots,
      );
      // The plan as the page last asked Plan's check about it.
      const sites = () =>
        vi
          .mocked(evaluateV3Plan)
          .mock.calls.map(([request]) => request.sites)
          .filter((list) => list[0]?.site_id !== PORT_START_SITE_ID)
          .at(-1)!;
      await fireEvent.click(
        (
          await within(bodyCard()!).findAllByRole('button', {
            name: /^Add to plan: /,
          })
        )[0],
      );
      const [choice] = recorded.answer.choices;
      await waitFor(() =>
        expect(sites()).toHaveLength(model.sites.length + choice.builds.length),
      );
      expect(sites().slice(model.sites.length)).toEqual(
        choice.builds.map((build) =>
          expect.objectContaining({
            facility_id: build.facility_id,
            body_ref: recorded.body_ref,
            status: 'planned',
          }),
        ),
      );
      expect(bodyCard()).toHaveTextContent(
        '1 build added at 10 b. Undo takes it out again.',
      );
      expect(
        document.querySelectorAll('[data-plan-body-card] .body-card-builds li'),
      ).toHaveLength(here + 1);
      await fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      expect(
        document.querySelectorAll('[data-plan-body-card] .body-card-builds li'),
      ).toHaveLength(here);
      expect(bodyCard()).not.toHaveTextContent('added at');
      expect(
        within(bodyCard()!).getByRole('button', { name: ask }),
      ).toBeEnabled();
    } finally {
      session.set({});
    }
  },
  HEAVY,
);
