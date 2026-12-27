// Build order as a side panel on the whole Plan page, on a real system with
// its real plan and the check's real answer for it: where a step's card goes
// at each width, that the member's place in the order is kept, and that the
// page's address says whether the panel is open. Each fixture's `source`
// says how it was made.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor as waitForPage,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ask } from '$lib/components/kit/ask';
import { fits } from '$lib/look/__fixtures__/a-window';
import {
  TWO_SITE_MARKETS,
  realSites,
} from '$lib/features/haul/__fixtures__/real-sites';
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
import { colonyProjects } from '$lib/persistence/stores';
import PlanWorkspaceTestHost from './PlanWorkspaceTestHost.svelte';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import { plannerToRecord, type PlannerModel, type PlannerSite } from './model';
import type { PlanTab } from './tabs';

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
const model: PlannerModel = {
  system_id64: SYSTEM,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};
const sites = realSites()
  .filter((site) =>
    (TWO_SITE_MARKETS as readonly number[]).includes(site.market_id),
  )
  .map((site) => ({ ...site, system_id64: SYSTEM }));

// Each test renders the whole page for a real fifty-site plan (see
// PlanWorkspace.sites.test.ts): the default five seconds is too short on CI.
const HEAVY = 20_000;

/**
 * A window this many pixels wide: each media query the page asks answers
 * for that width, and `resize` changes the width as the browser would.
 */
function windowWidth(px: number) {
  const queries: (EventTarget & { matches: boolean; media: string })[] = [];
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => {
      const media = Object.assign(new EventTarget(), {
        matches: fits(query, px),
        media: query,
      });
      queries.push(media);
      return media;
    }),
  );
  return {
    async resize(width: number) {
      for (const media of queries) {
        media.matches = fits(media.media, width);
        media.dispatchEvent(new Event('change'));
      }
      await tick();
      await tick();
    },
  };
}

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

/** Longer than the usual second: the whole page is drawn on a busy machine. */
const waitFor = (check: () => void) => waitForPage(check, { timeout: 10_000 });

async function open(activeTab: PlanTab = 'system-layout') {
  const ontabchange = vi.fn();
  const view = render(PlanWorkspaceTestHost, {
    systemId: SYSTEM,
    activeTab,
    ontabchange,
  });
  await waitFor(() => expect(button()).toHaveTextContent('6 blocked'));
  return { ...view, ontabchange };
}

const button = () => document.getElementById('plan-tool-order')!;
const panel = () => screen.getByTestId('plan-panel-order');
/** The part of the panel that scrolls. */
const scroller = () => panel().querySelector<HTMLElement>('.side-panel-body')!;
const cardPanel = () => screen.getByTestId('plan-panel-site');
const siteCard = () =>
  document.querySelector<HTMLElement>('[data-plan-site-card]');
const step = (id: string) =>
  document
    .getElementById(`plan-step-${id}`)!
    .querySelector<HTMLElement>('[data-step-open]')!;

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
  vi.mocked(getHaul).mockReturnValue(new Promise(() => {}));
  vi.mocked(getHaulSites).mockResolvedValue({ sites });
  signIn(true);
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a step’s card on a wide screen', () => {
  it.each([
    [1568, '.plan-card-column'],
    [1280, '.plan-aside'],
  ])(
    'at %i px stands beside the panel, which stays where it was, and closes back to the step',
    async (width, column) => {
      windowWidth(width);
      const { ontabchange } = await open();
      await fireEvent.click(button());
      scroller().scrollTop = 640;
      ontabchange.mockClear();
      step('site-26').focus();
      await fireEvent.click(step('site-26'));
      await waitFor(() =>
        expect(
          within(siteCard()!).getByRole('heading', { level: 2 }),
        ).toHaveFocus(),
      );
      expect(panel()).toBeVisible();
      expect(siteCard()!.closest(column)).toHaveClass('beside-order');
      expect(step('site-26')).toHaveAttribute('aria-pressed', 'true');
      // The next step's name changes the card, down the order card by card.
      await fireEvent.click(step('site-28'));
      await waitFor(() =>
        expect(siteCard()).toHaveAttribute('data-plan-site-card', 'site-28'),
      );
      expect(panel()).toBeVisible();
      // Escape in the card closes the card alone.
      await waitFor(() =>
        expect(siteCard()).toContainElement(
          document.activeElement as HTMLElement,
        ),
      );
      await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      await waitFor(() => expect(step('site-28')).toHaveFocus());
      expect(siteCard()).toBeNull();
      expect(panel()).toBeVisible();
      expect(scroller().scrollTop).toBe(640);
      expect(ontabchange).not.toHaveBeenCalled();
    },
    HEAVY,
  );

  it(
    'goes back to its column, the same card with what is being typed in it, when the panel closes',
    async () => {
      windowWidth(1568);
      await open('build-order');
      await fireEvent.click(step('site-26'));
      await waitFor(() => expect(siteCard()).not.toBeNull());
      const card = siteCard()!;
      await fireEvent.click(
        within(card).getByRole('button', { name: /^Change the name/ }),
      );
      const name = await within(card).findByRole('textbox');
      await fireEvent.input(name, { target: { value: 'Night Lounge' } });
      await fireEvent.click(screen.getByTestId('plan-panel-order-close'));
      expect(panel()).not.toBeVisible();
      expect(siteCard()).toBe(card);
      expect(within(card).getByRole('textbox')).toHaveValue('Night Lounge');
      expect(card.closest('.plan-card-column')).not.toHaveClass('beside-order');
      // The member closed the order themselves: closing the card now does
      // not bring it back.
      await fireEvent.click(
        within(card).getByRole('button', { name: 'Close site card' }),
      );
      await tick();
      expect(panel()).not.toBeVisible();
      expect(
        document.querySelector('[data-plan-tile="site-26"]'),
      ).toHaveFocus();
    },
    HEAVY,
  );
});

describe('a step’s card on a narrow screen', () => {
  it.each([1024, 390])(
    'at %i px takes the panel’s place, and closing it brings the order back at the same step',
    async (width) => {
      windowWidth(width);
      const { ontabchange } = await open();
      await fireEvent.click(button());
      expect(ontabchange).toHaveBeenLastCalledWith('build-order');
      scroller().scrollTop = 640;
      await fireEvent.click(step('site-26'));
      await waitFor(() => expect(cardPanel()).toBeVisible());
      expect(panel()).not.toBeVisible();
      expect(ontabchange).toHaveBeenLastCalledWith('system-layout');
      // A browser may forget how far a panel out of sight was scrolled.
      scroller().scrollTop = 0;
      await fireEvent.click(screen.getByTestId('plan-panel-site-close'));
      await waitFor(() => expect(step('site-26')).toHaveFocus());
      expect(cardPanel()).not.toBeVisible();
      expect(panel()).toBeVisible();
      expect(scroller().scrollTop).toBe(640);
      expect(ontabchange).toHaveBeenLastCalledWith('build-order');
      // Not a trap: Escape shuts the order, and focus is on its button.
      await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(panel()).not.toBeVisible();
      expect(button()).toHaveFocus();
    },
    HEAVY,
  );

  it(
    'opened from its tile closes back to the tile, not to an order the member did not come from',
    async () => {
      windowWidth(390);
      await open();
      await fireEvent.click(button());
      await fireEvent.click(step('site-26'));
      await waitFor(() => expect(cardPanel()).toBeVisible());
      await fireEvent.click(screen.getByTestId('plan-panel-site-close'));
      await waitFor(() => expect(panel()).toBeVisible());
      await fireEvent.click(screen.getByTestId('plan-panel-order-close'));
      const tile = document.querySelector<HTMLElement>(
        '[data-plan-tile="site-26"]',
      )!;
      await fireEvent.click(tile);
      await waitFor(() => expect(cardPanel()).toBeVisible());
      await fireEvent.click(screen.getByTestId('plan-panel-site-close'));
      await waitFor(() => expect(tile).toHaveFocus());
      expect(panel()).not.toBeVisible();
    },
    HEAVY,
  );

  it(
    'brings the order back when the build is removed from its card',
    async () => {
      vi.mocked(ask).mockResolvedValue(true);
      windowWidth(390);
      await open('build-order');
      await fireEvent.click(step('site-49'));
      await waitFor(() => expect(cardPanel()).toBeVisible());
      await fireEvent.click(
        within(siteCard()!).getByRole('button', { name: 'Remove build' }),
      );
      await waitFor(() => expect(panel()).toBeVisible());
      expect(document.getElementById('plan-step-site-49')).toBeNull();
      await waitFor(() =>
        expect(document.getElementById('plan-panel-order-title')).toHaveFocus(),
      );
    },
    HEAVY,
  );

  it(
    'is in front when the window narrows with both open, with the order behind it',
    async () => {
      const at = windowWidth(1568);
      await open('build-order');
      await fireEvent.click(step('site-26'));
      await waitFor(() => expect(siteCard()).not.toBeNull());
      await at.resize(390);
      expect(cardPanel()).toBeVisible();
      expect(panel()).not.toBeVisible();
      await fireEvent.click(screen.getByTestId('plan-panel-site-close'));
      await waitFor(() => expect(panel()).toBeVisible());
    },
    HEAVY,
  );
});

describe('the panel', () => {
  it(
    'stays open when Escape puts a dragged step back, and moves can be undone from its top',
    async () => {
      windowWidth(1568);
      await open('build-order');
      const row = document.getElementById('plan-step-site-50')!;
      const grip = row.querySelector<HTMLElement>('[data-step-grip]')!;
      grip.focus();
      await fireEvent.pointerDown(grip, {
        pointerId: 7,
        isPrimary: true,
        pointerType: 'mouse',
        button: 0,
        clientY: 100,
      });
      expect(row).toHaveClass('dragging');
      await fireEvent.keyDown(grip, { key: 'Escape' });
      expect(row).not.toHaveClass('dragging');
      expect(panel()).toBeVisible();

      const undo = within(panel()).getByRole('button', { name: 'Undo' });
      expect(undo).toBeDisabled();
      await fireEvent.keyDown(grip, { key: 'ArrowUp' });
      const ids = () =>
        [...panel().querySelectorAll<HTMLElement>('li[data-plan-site]')].map(
          (item) => item.dataset.planSite,
        );
      expect(ids().slice(-2)).toEqual(['site-50', 'site-49']);
      undo.focus();
      await fireEvent.click(undo);
      await waitFor(() =>
        expect(ids().slice(-2)).toEqual(['site-49', 'site-50']),
      );
      // Nothing more to undo: the hand goes to Redo beside it.
      await waitFor(() =>
        expect(
          within(panel()).getByRole('button', { name: 'Redo' }),
        ).toHaveFocus(),
      );
    },
    HEAVY,
  );

  it(
    'follows the address, and does not ask for a new one itself',
    async () => {
      windowWidth(1568);
      const view = await open('build-order');
      expect(panel()).toBeVisible();
      await view.rerender({ activeTab: 'system-layout' });
      expect(panel()).not.toBeVisible();
      await view.rerender({ activeTab: 'build-order' });
      expect(panel()).toBeVisible();
      expect(view.ontabchange).not.toHaveBeenCalled();
    },
    HEAVY,
  );

  it.each([1568, 390])(
    'can be read with assistive technology at %i px, and so can a card opened from it',
    async (width) => {
      windowWidth(width);
      await open('build-order');
      const check = async (selector: string) =>
        expect((await axe.run({ include: [[selector]] })).violations).toEqual(
          [],
        );
      // The six blocked steps: every row is the same, and the whole list is
      // checked in BuildOrder.test.ts.
      await fireEvent.click(
        within(panel()).getByRole('button', { name: 'Blocked' }),
      );
      await check('#plan-panel-order');
      await fireEvent.click(step('site-26'));
      await waitFor(() => expect(siteCard()).not.toBeNull());
      await check(width === 390 ? '#plan-panel-site' : '.plan-card-column');
    },
    HEAVY * 2,
  );
});
