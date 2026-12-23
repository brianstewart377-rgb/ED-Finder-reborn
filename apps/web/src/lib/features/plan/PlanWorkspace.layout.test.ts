// The Plan page with a real system, its real plan and Plan's own check of it:
// where the open card and the Summary go at each width, the strip that opens
// the Summary where it cannot be beside the plan, the Summary's buttons that
// go to a site or a body by opening its card, and the skip links.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { plannerToRecord, type PlannerModel, type PlannerSite } from './model';
import type { PlanTab } from './tabs';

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

// A real system and its plan (20 sites finished, 5 being built, 24 planned
// and 1 demolished), and the check's real answer for that plan: after the
// plan, T2 +5 and T3 +6, with six steps blocked (26, 28, 30 and 32 short of
// Tier 2 points, 48 and 50 of Tier 3). Each fixture's `source` says how it
// was made.
const SYSTEM = real.bodies.system_id64;
const model: PlannerModel = {
  system_id64: SYSTEM,
  sites: real.sites as PlannerSite[],
  slots: real.slots,
};

// Each test renders the whole page for a real fifty-site plan (see
// PlanWorkspace.sites.test.ts): the default five seconds is too short on CI.
const HEAVY = 20_000;

/**
 * A window this many pixels wide: each media query the page asks answers
 * for that width, and `resize` changes the width as the browser would.
 */
function windowWidth(px: number) {
  const queries: (EventTarget & { matches: boolean; media: string })[] = [];
  const fits = (query: string, width: number) =>
    width >= Number(/min-width:\s*(\d+)px/u.exec(query)?.[1] ?? 0);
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

function seed(plan: PlannerModel = model) {
  const record = plannerToRecord(plan);
  colonyProjects.set({
    version: 3,
    state: { projects: { [record.id]: record } },
  });
}

async function open(activeTab: PlanTab = 'system-layout') {
  render(PlanWorkspaceTestHost, { systemId: SYSTEM, activeTab });
  await screen.findAllByRole('region', { name: 'System layout' });
  // Plan's check has answered: the Build order button counts the blocked steps.
  await vi.waitFor(() =>
    expect(document.getElementById('plan-tool-order')).toHaveTextContent(
      '6 blocked',
    ),
  );
}

function tile(siteId: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(
    `[data-plan-tile="${siteId}"]`,
  );
  if (!found) throw new Error(`No tile for ${siteId}`);
  return found;
}

const siteCard = () =>
  document.querySelector<HTMLElement>('[data-plan-site-card]');
const bodyCard = () =>
  document.querySelector<HTMLElement>('[data-plan-body-card]');
const summary = () =>
  document.querySelector<HTMLElement>('[data-plan-summary]');
const strip = () =>
  document.querySelector<HTMLElement>('[data-plan-summary-strip]');
const aside = () => document.querySelector<HTMLElement>('.plan-aside');
const cardColumn = () =>
  document.querySelector<HTMLElement>('[data-plan-card-column]');
const summaryPanel = () => screen.getByTestId('plan-panel-summary');

/** The words of an element, with its spacing made single. */
function words(element: Element | null): string {
  return (element?.textContent ?? '').replace(/\s+/gu, ' ').trim();
}

/** Watches where the page scrolls to. */
function watchScrolling() {
  const scrolled: Element[] = [];
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
    scrolled.push(this);
  });
  return scrolled;
}

/** Everything the Tab key stops at, in order, that is shown. */
function tabStops(): HTMLElement[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      'a[href], button, select, input, textarea, summary, [tabindex]',
    ),
  ].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !(element as HTMLButtonElement).disabled &&
      !element.closest('[hidden], [inert]'),
  );
}

beforeEach(() => {
  localStorage.clear();
  colonyProjects.hydrate();
  queryClient.clear();
  seed();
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('where the card and the Summary go', () => {
  it(
    'at 1568 px: the card opens in a column of its own between the plan and the Summary, which stays as it was',
    async () => {
      windowWidth(1568);
      await open();
      const columns = document.querySelector('.plan-columns')!;
      expect(columns).not.toHaveClass('with-card');
      expect(aside()).toContainElement(summary());
      expect(strip()).toBeNull();

      await fireEvent.click(tile('site-26'));
      expect(columns).toHaveClass('with-card');
      expect(cardColumn()).toContainElement(siteCard());
      // Left to right, and in the order Tab goes: the plan, the card, the
      // Summary with its points and Needs attention, saying which figures
      // they are (Built so far / Whole plan built is chosen in the command bar).
      expect(cardColumn()!.nextElementSibling).toBe(aside());
      expect(aside()).toContainElement(summary());
      expect(summary()!.querySelector('[data-summary-view]')).toHaveTextContent(
        'Whole plan built',
      );
      expect(
        within(summary()!).getByRole('list', { name: 'Needs attention (6)' }),
      ).toBeVisible();
      expect(strip()).toBeNull();
      expect(summaryPanel()).not.toBeVisible();

      // A body's card takes the same column.
      await fireEvent.click(
        document.querySelector<HTMLElement>(
          `[data-plan-body="${real.bodies.bodies[0].body_id}"] .body-name`,
        )!,
      );
      expect(siteCard()).toBeNull();
      expect(cardColumn()).toContainElement(bodyCard());
      expect(aside()).toContainElement(summary());
    },
    HEAVY,
  );

  it(
    'at 1280 px: the card takes the column beside the plan under a strip, and the strip opens the whole Summary',
    async () => {
      windowWidth(1280);
      await open();
      expect(aside()).toContainElement(summary());
      expect(strip()).toBeNull();

      await fireEvent.click(tile('site-26'));
      expect(cardColumn()).toBeNull();
      // The strip first, then the card: the points, the blocked steps and
      // what needs attention stay in view above the card.
      const bar = strip()!;
      expect(aside()!.firstElementChild).toBe(bar);
      expect(aside()).toContainElement(siteCard());
      expect(aside()).not.toContainElement(summary());
      expect(summaryPanel()).not.toBeVisible();
      expect(bar).toHaveAttribute('aria-expanded', 'false');
      expect(words(bar)).toBe(
        'Summary Points with the whole plan built: T2 +5 T3 +6, 6 blocked, Needs attention: 6›',
      );

      // Pressing it opens the Summary as a side panel, a section of it, and
      // Close goes back to the strip.
      await fireEvent.click(bar);
      expect(summaryPanel()).toBeVisible();
      expect(summaryPanel()).toContainElement(summary());
      expect(summary()!.tagName).toBe('SECTION');
      expect(bar).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByTestId('plan-panel-summary-close')).toHaveFocus();
      // The card stays where it was, under the panel.
      expect(aside()).toContainElement(siteCard());
      await fireEvent.click(screen.getByTestId('plan-panel-summary-close'));
      expect(summaryPanel()).not.toBeVisible();
      expect(bar).toHaveFocus();

      // With the card closed the Summary is back beside the plan.
      await fireEvent.click(
        within(siteCard()!).getByRole('button', { name: 'Close site card' }),
      );
      await tick();
      expect(strip()).toBeNull();
      expect(aside()).toContainElement(summary());
      expect(summary()!.tagName).toBe('ASIDE');
    },
    HEAVY,
  );

  it(
    'under 1100 px: the strip is at the top of the page, and the Summary is a side panel, never under every body',
    async () => {
      windowWidth(390);
      await open();
      const bar = strip()!;
      expect(bar).toBeVisible();
      // In the command bar, beside the two views, above the bodies: not a
      // row of its own. No Summary column at all.
      expect(bar.parentElement).toHaveAttribute('data-plan-command-bar');
      expect(bar.previousElementSibling).toHaveAttribute(
        'id',
        'plan-tool-order',
      );
      expect(aside()).toBeNull();
      expect(summaryPanel()).not.toBeVisible();
      expect(summaryPanel()).toContainElement(summary());
      expect(
        screen.queryByRole('complementary', { name: 'Summary' }),
      ).toBeNull();

      await fireEvent.click(bar);
      expect(summaryPanel()).toBeVisible();
      expect(
        within(summaryPanel()).getByText('Needs attention (6)'),
      ).toBeVisible();
      // One panel at a time: a tile's card takes its place.
      await fireEvent.click(tile('site-13'));
      expect(summaryPanel()).not.toBeVisible();
      expect(screen.getByTestId('plan-panel-site')).toBeVisible();
      await fireEvent.click(bar);
      expect(summaryPanel()).toBeVisible();
      expect(screen.getByTestId('plan-panel-site')).not.toBeVisible();
    },
    HEAVY,
  );

  it(
    'moves the Summary back beside the plan when the window grows, with the focus that was in its panel',
    async () => {
      const width = windowWidth(1280);
      await open();
      await fireEvent.click(tile('site-26'));
      await fireEvent.click(strip()!);
      screen.getByTestId('plan-panel-summary-close').focus();
      await width.resize(1568);
      expect(summaryPanel()).not.toBeVisible();
      expect(aside()).toContainElement(summary());
      expect(cardColumn()).toContainElement(siteCard());
      expect(screen.getByRole('heading', { name: 'Summary' })).toHaveFocus();
    },
    HEAVY,
  );

  it(
    'shows how short the plan is in the strip, as the title row does',
    async () => {
      windowWidth(390);
      await open();
      // Now, the real plan is 12 Tier 3 points short. On a phone Now / After
      // the plan is in the command bar's More menu.
      await fireEvent.click(document.querySelector('.plan-more summary')!);
      await fireEvent.click(
        within(document.querySelector<HTMLElement>('.plan-more')!).getByRole(
          'button',
          { name: 'Built so far' },
        ),
      );
      const t3 = strip()!.querySelector('[data-plan-strip-balance="3"]')!;
      expect(t3).toHaveClass('short');
      expect(words(t3)).toBe('T3 \u221212 short');
      expect(strip()).toHaveTextContent('Points built so far:');
    },
    HEAVY,
  );
});

describe('going to a site or a body from the Summary', () => {
  it(
    'opens a blocked step’s card from Needs attention, and brings its tile into view, without leaving System layout or opening Why',
    async () => {
      windowWidth(1568);
      await open();
      const scrolled = watchScrolling();
      const pill = within(summary()!).getByRole('button', {
        name: 'Step 28: Large tourism settlement, needs 1 more',
      });
      await fireEvent.click(pill);
      await tick();
      expect(siteCard()).toHaveAttribute('data-plan-site-card', 'site-28');
      expect(
        within(siteCard()!).getByRole('heading', { level: 2 }),
      ).toHaveFocus();
      expect(tile('site-28')).toHaveAttribute('aria-pressed', 'true');
      expect(scrolled).toContain(tile('site-28'));
      expect(screen.getByTestId('plan-panel-order')).not.toBeVisible();
      expect(screen.queryByRole('dialog')).toBeNull();
      // Why is still a button on the card.
      expect(
        within(siteCard()!).getByRole('button', { name: 'Why?' }),
      ).toBeVisible();
    },
    HEAVY,
  );

  it(
    'with Build order open, brings the step into view instead, and the panel stays',
    async () => {
      windowWidth(1568);
      await open('build-order');
      const scrolled = watchScrolling();
      await fireEvent.click(
        within(summary()!).getByRole('button', {
          name: 'Step 48: Dodecahedron, needs 12 more',
        }),
      );
      const step = document.getElementById('plan-step-site-48')!;
      await vi.waitFor(() => expect(scrolled).toContain(step));
      expect(siteCard()).toHaveAttribute('data-plan-site-card', 'site-48');
      expect(step).toHaveClass('selected');
      expect(screen.getByTestId('plan-panel-order')).toBeVisible();
    },
    HEAVY,
  );

  it(
    'shows the body again when a filter hides the step’s tile',
    async () => {
      windowWidth(1568);
      await open();
      // Only the bodies with rings: step 26's body, world 11, has none.
      await fireEvent.click(
        screen.getByRole('button', { name: 'Filter bodies' }),
      );
      await fireEvent.click(screen.getByRole('checkbox', { name: 'Rings' }));
      expect(document.querySelector('[data-plan-tile="site-26"]')).toBeNull();
      const scrolled = watchScrolling();
      await fireEvent.click(
        within(summary()!).getByRole('button', {
          name: 'Step 26: Space bar, needs 1 more',
        }),
      );
      await vi.waitFor(() => expect(scrolled).toContain(tile('site-26')));
      expect(siteCard()).toHaveAttribute('data-plan-site-card', 'site-26');
    },
    HEAVY,
  );

  it(
    'opens a build in progress’s card from Building now, not Why',
    async () => {
      windowWidth(1568);
      await open();
      const scrolled = watchScrolling();
      const list = within(summary()!).getByRole('list', {
        name: 'Building now',
      });
      await fireEvent.click(
        within(list).getByRole('button', {
          name: 'Step 16: Security station, on 3',
        }),
      );
      await tick();
      expect(siteCard()).toHaveAttribute('data-plan-site-card', 'site-16');
      expect(scrolled).toContain(tile('site-16'));
      expect(screen.queryByRole('dialog')).toBeNull();
    },
    HEAVY,
  );

  it(
    'opens a body’s card from Needs attention, and brings its row into view',
    async () => {
      // The slot counts of step 24's body are not entered, so Needs
      // attention names the body.
      const ref = real.sites[23].body_ref!;
      const slots = structuredClone(real.slots) as PlannerModel['slots'];
      delete slots[ref];
      seed({ ...model, slots });
      windowWidth(1568);
      await open();
      const scrolled = watchScrolling();
      await fireEvent.click(
        summary()!.querySelector<HTMLElement>(`[data-body-ref="${ref}"]`)!,
      );
      await vi.waitFor(() =>
        expect(scrolled).toContain(
          document.querySelector(`[data-plan-body="${ref}"]`),
        ),
      );
      expect(bodyCard()).toHaveAttribute('data-plan-body-card', ref);
      expect(
        within(bodyCard()!).getByRole('heading', { level: 2 }),
      ).toHaveFocus();
    },
    HEAVY,
  );

  it(
    'on a phone, closes the Summary’s panel and opens the card’s in its place',
    async () => {
      windowWidth(390);
      await open();
      await fireEvent.click(strip()!);
      await fireEvent.click(
        within(summary()!).getByRole('button', {
          name: 'Step 50: Dodecahedron, needs 12 more',
        }),
      );
      await tick();
      expect(summaryPanel()).not.toBeVisible();
      const panel = screen.getByTestId('plan-panel-site');
      expect(panel).toBeVisible();
      expect(panel).toContainElement(siteCard());
      expect(siteCard()).toHaveAttribute('data-plan-site-card', 'site-50');
    },
    HEAVY,
  );

  it(
    'at 1280 px, closes the Summary’s panel so that the card it opens is seen',
    async () => {
      windowWidth(1280);
      await open();
      await fireEvent.click(tile('site-26'));
      await fireEvent.click(strip()!);
      await fireEvent.click(
        within(summary()!).getByRole('button', {
          name: 'Step 30: Large tourism settlement, needs 1 more',
        }),
      );
      await tick();
      expect(summaryPanel()).not.toBeVisible();
      expect(aside()).toContainElement(siteCard());
      expect(siteCard()).toHaveAttribute('data-plan-site-card', 'site-30');
    },
    HEAVY,
  );
});

describe('the keyboard', () => {
  it(
    'starts the planner with links past the header to the bodies, the build order and the Summary',
    async () => {
      windowWidth(1568);
      await open();
      const stops = tabStops();
      const main = document.querySelector('main')!;
      const first = stops.filter((stop) => main.contains(stop)).slice(0, 3);
      expect(first.map((link) => link.textContent)).toEqual([
        'Skip to bodies',
        'Skip to build order',
        'Skip to Summary',
      ]);

      await fireEvent.click(first[2]);
      expect(screen.getByRole('heading', { name: 'Summary' })).toHaveFocus();
      await fireEvent.click(first[0]);
      expect(
        document.querySelector('[data-plan-body] .body-name'),
      ).toHaveFocus();
    },
    HEAVY,
  );

  it(
    'opens Build order from its skip link, at the first step, and the Summary’s panel on a phone',
    async () => {
      windowWidth(390);
      await open();
      const toOrder = screen.getByRole('link', { name: 'Skip to build order' });
      await fireEvent.click(toOrder);
      expect(screen.getByTestId('plan-panel-order')).toBeVisible();
      expect(document.getElementById('plan-step-site-01')).toHaveFocus();
      await fireEvent.click(
        screen.getByRole('link', { name: 'Skip to Summary' }),
      );
      expect(summaryPanel()).toBeVisible();
      expect(screen.getByTestId('plan-panel-order')).not.toBeVisible();
      expect(
        within(summaryPanel()).getByRole('heading', { name: 'Summary' }),
      ).toHaveFocus();
    },
    HEAVY,
  );

  it(
    'goes from the plan to the card and on to the Summary with a card open',
    async () => {
      windowWidth(1568);
      await open();
      await fireEvent.click(tile('site-26'));
      const stops = tabStops();
      const card = siteCard()!;
      const lastOfPlan = stops.findLastIndex((stop) =>
        stop.closest('#plan-system-layout'),
      );
      const firstOfCard = stops.findIndex((stop) => card.contains(stop));
      const lastOfCard = stops.findLastIndex((stop) => card.contains(stop));
      const pane = summary()!;
      const firstOfSummary = stops.findIndex((stop) => pane.contains(stop));
      expect(firstOfCard).toBe(lastOfPlan + 1);
      expect(firstOfSummary).toBe(lastOfCard + 1);
    },
    HEAVY,
  );

  it(
    'goes from the plan to the strip and on to the card at 1280 px',
    async () => {
      windowWidth(1280);
      await open();
      await fireEvent.click(tile('site-26'));
      const stops = tabStops();
      const bar = stops.indexOf(strip()!);
      expect(bar).toBe(
        stops.findLastIndex((stop) => stop.closest('#plan-system-layout')) + 1,
      );
      expect(siteCard()).toContainElement(stops[bar + 1]);
    },
    HEAVY,
  );

  it(
    'can be read with assistive technology with the card open beside the Summary',
    async () => {
      windowWidth(1568);
      await open();
      await fireEvent.click(tile('site-26'));
      const parts = {
        include: [
          ['.plan-skip-links'],
          ['[data-plan-card-column]'],
          ['.plan-aside'],
        ],
      };
      expect((await axe.run(parts)).violations).toEqual([]);
    },
    HEAVY,
  );

  it(
    'can be read with assistive technology with the strip over the card at 1280 px, and the Summary’s panel on a phone',
    async () => {
      windowWidth(1280);
      await open();
      await fireEvent.click(tile('site-26'));
      expect(
        (await axe.run({ include: [['.plan-aside']] })).violations,
      ).toEqual([]);
      cleanup();
      windowWidth(390);
      await open();
      await fireEvent.click(strip()!);
      expect(
        (
          await axe.run({
            include: [['[data-plan-summary-strip]'], ['#plan-panel-summary']],
          })
        ).violations,
      ).toEqual([]);
    },
    HEAVY,
  );
});
