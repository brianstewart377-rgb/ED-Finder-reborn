// The Plan page's one command bar, on a real system with its real plan, the
// check's real answer for it, and the member's real construction sites (EDDI's
// lists, put in this system): what is in the bar and in what order, that it
// stays at the top, Built so far / Whole plan built driving the whole page, what folds
// into More where the bar is short of room, and the side panels and Review &
// export opening a step's card rather than switching to Build order. Each
// fixture's `source` says how it was made.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseCss } from 'svelte/compiler';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

async function open(
  activeTab: PlanTab = 'system-layout',
  ontabchange = vi.fn(),
) {
  render(PlanWorkspaceTestHost, { systemId: SYSTEM, activeTab, ontabchange });
  await screen.findAllByRole('region', { name: 'System layout' });
  // Plan's check has answered, and Haul has the member's two sites here.
  await vi.waitFor(() => expect(bar()).toHaveTextContent(/T2 \+5|6 blocked/u));
  await vi.waitFor(() =>
    expect(document.getElementById('plan-tool-sites')).not.toBeNull(),
  );
  return ontabchange;
}

const bar = () =>
  document.querySelector<HTMLElement>('[data-plan-command-bar]')!;
const more = () => document.querySelector<HTMLDetailsElement>('.plan-more')!;
const moreButton = () => more().querySelector<HTMLElement>('summary')!;
const siteCard = () =>
  document.querySelector<HTMLElement>('[data-plan-site-card]');
const summary = () =>
  document.querySelector<HTMLElement>('[data-plan-summary]');

/** The bar's own buttons, left to right, leaving out what More holds. */
function barControls(): HTMLElement[] {
  return [...bar().querySelectorAll<HTMLElement>('button, summary')].filter(
    (control) => !control.closest('.plan-more-panel'),
  );
}

/** Opens More, and lets the page hear that it is open. */
async function openMore(): Promise<HTMLDetailsElement> {
  await fireEvent.click(moreButton());
  await new Promise((done) => setTimeout(done, 0));
  expect(more().open).toBe(true);
  return more();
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
      !element.closest('[hidden], [inert], details:not([open]) > div'),
  );
}

/** The page's own stylesheet, its rules outside @media and @container (the
 * browser's widths are a Cypress matter), for jsdom to apply. */
function withPlanStyles(): HTMLStyleElement {
  const source = readFileSync(
    resolve(process.cwd(), 'src/lib/features/plan/plan.css'),
    'utf8',
  );
  const style = document.createElement('style');
  style.textContent = parseCss(source)
    .children.filter(
      (rule) =>
        rule.type === 'Rule' &&
        !source.slice(rule.start, rule.end).split('{')[0].includes(':'),
    )
    .map((rule) => source.slice(rule.start, rule.end))
    .join('\n');
  document.head.append(style);
  return style;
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

describe('at a desk', () => {
  it(
    'has every command in one bar under the title, in Raven Colonial’s order',
    async () => {
      windowWidth(1568);
      await open();
      // Straight under the title, before anything of the plan.
      expect(
        document.querySelector('header.plan-header')!.nextElementSibling,
      ).toBe(bar());
      expect(bar()).toHaveAccessibleName('Plan commands');
      // Build order, Built so far / Whole plan built, the other side panels, then
      // what to do with the plan.
      const names = [
        'Build order (50) · 6 blocked',
        'Built so far',
        'Whole plan built',
        'Your sites (2)',
        'Port economies',
        'Cargo for planned builds',
        'Propose builds',
        'Undo',
        'Redo',
        'Review & export',
        'More plan actions',
      ];
      const controls = barControls();
      expect(controls).toHaveLength(names.length);
      controls.forEach((control, index) =>
        expect(control).toHaveAccessibleName(names[index]),
      );
      const parts = within(bar());
      expect(parts.queryByRole('tab')).toBeNull();
      expect(
        parts.getByRole('group', { name: 'Builds counted' }),
      ).toBeVisible();
      expect(parts.getByRole('group', { name: 'Side panels' })).toBeVisible();
      // The Summary is beside the plan: no Summary in short in the bar, and
      // the bar has no second copy of any command in More.
      expect(bar().querySelector('[data-plan-summary-strip]')).toBeNull();
      expect(
        within(more()).queryByRole('button', { name: 'Port economies' }),
      ).toBeNull();
      expect(
        within(more()).queryByRole('button', { name: 'Built so far' }),
      ).toBeNull();
      // Five side panels are in the bar; the sixth, the plan's named copies,
      // is opened only from More, and the seventh, the key to the marks, from
      // System layout.
      expect(document.querySelectorAll('[id^="plan-tool-"]')).toHaveLength(7);
      expect(
        [...more().querySelectorAll('[id^="plan-tool-"]')].map(({ id }) => id),
      ).toEqual(['plan-tool-copies']);
    },
    HEAVY,
  );

  it(
    'stays at the top of the window while the plan scrolls, with the columns beside the plan below it',
    async () => {
      windowWidth(1568);
      const style = withPlanStyles();
      try {
        await open();
        const placed = getComputedStyle(bar());
        expect(placed.position).toBe('sticky');
        expect(['0', '0px']).toContain(placed.top);
        // Above the plan, under the pop-outs (layers 30 and up).
        expect(Number(placed.zIndex)).toBeGreaterThan(0);
        expect(Number(placed.zIndex)).toBeLessThan(30);
      } finally {
        style.remove();
      }
      // The Summary's column stops below the bar, by the bar's height.
      const css = readFileSync(
        resolve(process.cwd(), 'src/lib/features/plan/plan.css'),
        'utf8',
      );
      expect(css).toMatch(
        /\.plan-aside,\s*\.plan-card-column \{\s*position: sticky;\s*top: calc\(var\(--plan-bar-height[^)]*\) \+ [\d.]+rem\);/u,
      );
    },
    HEAVY,
  );

  it(
    'shows the whole page Built so far or Whole plan built from the bar: the title row, the Summary and the body list',
    async () => {
      windowWidth(1568);
      await open();
      const choice = within(bar()).getByRole('group', {
        name: 'Builds counted',
      });
      const now = within(choice).getByRole('button', { name: 'Built so far' });
      const after = within(choice).getByRole('button', {
        name: 'Whole plan built',
      });
      // Each says which builds it counts, and the choice is named "Show:".
      expect(choice).toHaveTextContent(/^Show:/u);
      expect(now).toHaveAttribute('title', 'Counts finished builds only');
      expect(after).toHaveAttribute(
        'title',
        'Counts finished, being built and planned builds',
      );
      const label = () =>
        summary()!.querySelector('[data-summary-view]')!.textContent;
      const points = () =>
        summary()!.querySelector('[data-summary-points] dd')!.textContent;
      const charts = () =>
        [
          ...document.querySelectorAll<HTMLElement>(
            '#plan-system-layout [aria-label^="Economies "]',
          ),
        ].map((chart) => chart.getAttribute('aria-label')!);
      expect(after).toHaveAttribute('aria-pressed', 'true');
      expect(label()).toBe('Whole plan built');
      expect(points()).toMatch(/T3\s+\+6/u);
      expect(charts().length).toBeGreaterThan(0);
      expect(
        charts().every((chart) =>
          chart.startsWith('Economies with the whole plan built:'),
        ),
      ).toBe(true);

      await fireEvent.click(now);
      expect(now).toHaveAttribute('aria-pressed', 'true');
      expect(after).toHaveAttribute('aria-pressed', 'false');
      // The real plan is 12 Tier 3 points short now.
      expect(label()).toBe('Built so far');
      expect(points()).toMatch(/T3\s+\u221212/u);
      expect(document.querySelector('[data-plan-balance="3"]')).toHaveClass(
        'short',
      );
      expect(
        charts().every((chart) => chart.startsWith('Economies built so far:')),
      ).toBe(true);

      // A card opened now shows the same view.
      await fireEvent.click(
        document.querySelector<HTMLElement>('[data-plan-tile="site-04"]')!,
      );
      const economy = () =>
        within(siteCard()!).getByRole('heading', { name: /^Economy · / });
      expect(economy()).toHaveTextContent('Economy · Built so far');
      await fireEvent.click(after);
      expect(economy()).toHaveTextContent('Economy · Whole plan built');
      expect(label()).toBe('Whole plan built');
      expect(points()).toMatch(/T3\s+\+6/u);
    },
    HEAVY,
  );

  it(
    'opens and closes Build order from the bar, with System layout always the page',
    async () => {
      windowWidth(1568);
      const ontabchange = await open();
      const button = within(bar()).getByRole('button', {
        name: /^Build order/,
      });
      const layout = screen.getByRole('region', { name: 'System layout' });
      expect(button).toHaveAttribute('aria-expanded', 'false');
      await fireEvent.click(button);
      expect(button).toHaveAttribute('aria-expanded', 'true');
      expect(ontabchange).toHaveBeenLastCalledWith('build-order');
      expect(screen.getByRole('dialog', { name: 'Build order' })).toBeVisible();
      expect(layout).toBeVisible();
      await fireEvent.click(button);
      expect(ontabchange).toHaveBeenLastCalledWith('system-layout');
      expect(screen.getByTestId('plan-panel-order')).not.toBeVisible();
      expect(layout).toBeVisible();
    },
    HEAVY,
  );

  it(
    'keeps the skip links first, then the title, then the bar, then the plan, for the keyboard',
    async () => {
      windowWidth(1568);
      await open();
      const stops = tabStops();
      const main = document.querySelector('main')!;
      const inMain = stops.filter((stop) => main.contains(stop));
      expect(inMain.slice(0, 3).map((link) => link.textContent)).toEqual([
        'Skip to bodies',
        'Skip to build order',
        'Skip to Summary',
      ]);
      const firstOfBar = inMain.findIndex((stop) => bar().contains(stop));
      const lastOfBar = inMain.findLastIndex((stop) => bar().contains(stop));
      const lastOfTitle = inMain.findLastIndex((stop) =>
        stop.closest('header.plan-header'),
      );
      const firstOfPlan = inMain.findIndex((stop) =>
        stop.closest('#plan-system-layout'),
      );
      expect(firstOfBar).toBe(lastOfTitle + 1);
      expect(inMain[firstOfBar]).toHaveAccessibleName(/^Build order/);
      expect(inMain[lastOfBar]).toHaveAccessibleName('More plan actions');
      expect(firstOfPlan).toBe(lastOfBar + 1);
    },
    HEAVY,
  );

  it(
    'can be read with assistive technology',
    async () => {
      windowWidth(1568);
      await open();
      const parts = { include: [['[data-plan-command-bar]']] };
      expect((await axe.run(parts)).violations).toEqual([]);
    },
    HEAVY,
  );
});

describe('where the bar is short of room', () => {
  it(
    'on a phone keeps to Build order, the Summary in short, Undo, Redo and More; the rest is in More',
    async () => {
      windowWidth(390);
      await open();
      expect(bar()).toHaveClass('phone');
      // The Summary in short is in the bar, not a second row of its own.
      const strip = bar().querySelector<HTMLElement>(
        '[data-plan-summary-strip]',
      )!;
      expect(strip.parentElement).toBe(bar());
      expect(
        document.querySelectorAll('[data-plan-summary-strip]'),
      ).toHaveLength(1);
      const names = [
        /^Build order \(50\)/,
        /^Summary\s*Points with the whole plan built:.*T2 \+5.*T3 \+6.*6 blocked.*Needs attention: 6/u,
        'Undo',
        'Redo',
        'More plan actions',
      ];
      const controls = barControls();
      expect(controls).toHaveLength(names.length);
      controls.forEach((control, index) =>
        expect(control).toHaveAccessibleName(names[index]),
      );
      // Undo and Redo are their icons, with their names still said.
      for (const [name, title] of [
        ['Undo', 'Nothing to undo'],
        ['Redo', 'Nothing to redo'],
      ]) {
        const button = within(bar()).getByRole('button', { name });
        expect(button).toHaveAttribute('title', title);
        expect(button.querySelector('svg')).toHaveAttribute(
          'aria-hidden',
          'true',
        );
        expect(button.querySelector('.plan-history-word')).toHaveTextContent(
          name,
        );
      }

      // More holds Review & export, Built so far / Whole plan built and the side
      // panels first, then its own choices.
      const menu = await openMore();
      const choices = [
        ...menu.querySelectorAll<HTMLElement>(
          '.plan-more-panel button, .plan-more-panel a',
        ),
      ];
      const expected = [
        'Review & export',
        'Built so far',
        'Whole plan built',
        'Your sites (2)',
        'Port economies',
        'Cargo for planned builds',
        'Propose builds',
        'Export plan (draft)',
        'Download for Raven Colonial',
        'Save a copy…',
        'Open a copy…',
        'Import from Raven',
        'Import a Raven file',
        'Import plan',
      ];
      expected.forEach((name, index) =>
        expect(choices[index]).toHaveAccessibleName(name),
      );
      expect(
        within(menu).getByRole('group', { name: 'Builds counted' }),
      ).toBeVisible();
      expect(
        within(menu).getByRole('group', { name: 'Side panels' }),
      ).toBeVisible();
    },
    HEAVY,
  );

  it(
    'at 1024 px keeps Review & export in the bar, and puts the side panels and Built so far / Whole plan built in More',
    async () => {
      windowWidth(1024);
      await open();
      expect(bar()).toHaveClass('compact');
      expect(bar()).not.toHaveClass('phone');
      expect(
        barControls().map((control) => control.textContent?.trim()),
      ).toContain('Review & export');
      expect(bar().querySelector('.plan-tools')).toBeNull();
      const menu = await openMore();
      expect(
        within(menu).queryByRole('button', { name: 'Review & export' }),
      ).toBeNull();
      expect(
        within(menu).getByRole('button', { name: 'Cargo for planned builds' }),
      ).toBeVisible();
      expect(
        within(menu).getByRole('button', { name: 'Built so far' }),
      ).toBeVisible();
    },
    HEAVY,
  );

  it(
    'opens a side panel from More, which shuts, and gives focus back to More when the panel closes',
    async () => {
      windowWidth(390);
      await open();
      const menu = await openMore();
      await fireEvent.click(
        within(menu).getByRole('button', { name: 'Port economies' }),
      );
      expect(menu.open).toBe(false);
      const panel = screen.getByTestId('plan-panel-economies');
      expect(panel).toBeVisible();
      expect(screen.getByTestId('plan-panel-economies-close')).toHaveFocus();
      await fireEvent.click(screen.getByTestId('plan-panel-economies-close'));
      expect(panel).not.toBeVisible();
      expect(moreButton()).toHaveFocus();
    },
    HEAVY,
  );

  it(
    'shows Now from More, with the menu shut, and the Summary in short says so',
    async () => {
      windowWidth(390);
      await open();
      const menu = await openMore();
      const now = within(menu).getByRole('button', { name: 'Built so far' });
      now.focus();
      await fireEvent.click(now);
      expect(menu.open).toBe(false);
      expect(moreButton()).toHaveFocus();
      const strip = bar().querySelector<HTMLElement>(
        '[data-plan-summary-strip]',
      )!;
      expect(strip).toHaveTextContent('Points built so far:');
      expect(strip.querySelector('[data-plan-strip-balance="3"]')).toHaveClass(
        'short',
      );
      expect(summary()!.querySelector('[data-summary-view]')).toHaveTextContent(
        'Built so far',
      );
    },
    HEAVY,
  );

  it(
    'opens Review & export from More on a phone, and gives focus back to More when it closes',
    async () => {
      windowWidth(390);
      await open();
      const menu = await openMore();
      await fireEvent.click(
        within(menu).getByRole('button', { name: 'Review & export' }),
      );
      await tick();
      await tick();
      expect(menu.open).toBe(false);
      const review = await screen.findByRole('dialog', {
        name: 'Review & export',
      });
      expect(
        within(review).getByRole('button', { name: 'Export plan (draft)' }),
      ).toBeVisible();
      await fireEvent.click(
        within(review).getByRole('button', { name: 'Close' }),
      );
      await tick();
      expect(
        screen.queryByRole('dialog', { name: 'Review & export' }),
      ).toBeNull();
      expect(moreButton()).toHaveFocus();
    },
    HEAVY,
  );

  it(
    'moves the commands into More and back as the window narrows and widens, each one once',
    async () => {
      const width = windowWidth(1568);
      await open();
      await width.resize(390);
      expect(bar().querySelector('.plan-tools')).toBeNull();
      expect(more().querySelector('#plan-tool-economies')).not.toBeNull();
      expect(document.querySelectorAll('#plan-tool-economies')).toHaveLength(1);
      expect(
        document.querySelectorAll(
          '[role="group"][aria-label="Builds counted"]',
        ),
      ).toHaveLength(1);
      await width.resize(1568);
      expect(more().querySelector('#plan-tool-economies')).toBeNull();
      expect(
        bar().querySelector('.plan-tools #plan-tool-economies'),
      ).not.toBeNull();
      expect(bar().querySelector('[data-plan-summary-strip]')).toBeNull();
    },
    HEAVY,
  );

  it(
    'can be read with assistive technology on a phone, with More open',
    async () => {
      windowWidth(390);
      await open();
      await openMore();
      const parts = { include: [['[data-plan-command-bar]']] };
      expect((await axe.run(parts)).violations).toEqual([]);
    },
    HEAVY,
  );
});

describe('going to a step from Review & export and the side panels', () => {
  it(
    'opens a blocked step’s card from Review & export, where the member is, with Build order closed and open, with Review closed first',
    async () => {
      windowWidth(1568);
      const ontabchange = await open();
      const openReview = async () => {
        await fireEvent.click(
          within(bar()).getByRole('button', { name: 'Review & export' }),
        );
        return screen.findByRole('dialog', { name: 'Review & export' });
      };
      let review = await openReview();
      const pill = review.querySelector<HTMLElement>(
        '[data-review-kind="build"][data-site-id="site-26"]',
      )!;
      ontabchange.mockClear();
      let scrolled = watchScrolling();
      await fireEvent.click(pill);
      await vi.waitFor(() =>
        expect(scrolled).toContain(
          document.querySelector('[data-plan-tile="site-26"]'),
        ),
      );
      expect(siteCard()).toHaveAttribute('data-plan-site-card', 'site-26');
      expect(
        within(siteCard()!).getByRole('heading', { level: 2 }),
      ).toHaveFocus();
      expect(ontabchange).not.toHaveBeenCalled();
      // Review has gone, so that it does not cover the card or the tile.
      expect(review).not.toBeInTheDocument();

      // With Build order open the step is brought into view instead.
      await fireEvent.click(
        within(bar()).getByRole('button', { name: /^Build order/ }),
      );
      review = await openReview();
      ontabchange.mockClear();
      scrolled = watchScrolling();
      await fireEvent.click(
        review.querySelector<HTMLElement>(
          '[data-review-kind="build"][data-site-id="site-48"]',
        )!,
      );
      await vi.waitFor(() =>
        expect(scrolled).toContain(
          document.getElementById('plan-step-site-48'),
        ),
      );
      expect(siteCard()).toHaveAttribute('data-plan-site-card', 'site-48');
      expect(
        within(siteCard()!).getByRole('heading', { level: 2 }),
      ).toHaveFocus();
      expect(review).not.toBeInTheDocument();
      expect(ontabchange).not.toHaveBeenCalled();
    },
    HEAVY,
  );

  it(
    'opens a step’s card from Cargo for planned builds, and the panel makes way',
    async () => {
      windowWidth(1568);
      const ontabchange = await open();
      await fireEvent.click(
        within(bar()).getByRole('button', { name: 'Cargo for planned builds' }),
      );
      const panel = screen.getByTestId('plan-panel-cargo');
      const row = panel.querySelector<HTMLElement>(
        '[data-testid^="plan-cargo-site-"]',
      )!;
      const id = row.dataset.testid!.replace('plan-cargo-site-', '');
      const scrolled = watchScrolling();
      await fireEvent.click(
        within(row).getByRole('button', { name: /^Step \d+$/u }),
      );
      await vi.waitFor(() =>
        expect(scrolled).toContain(
          document.querySelector(`[data-plan-tile="${id}"]`),
        ),
      );
      expect(panel).not.toBeVisible();
      expect(siteCard()).toHaveAttribute('data-plan-site-card', id);
      expect(ontabchange).not.toHaveBeenCalled();
    },
    HEAVY,
  );

  it(
    'opens a step’s card from Your sites on a phone, in place of the panel',
    async () => {
      // One of the plan's steps carries the name of the first real site.
      const named = {
        ...model,
        sites: model.sites.map((site, index) =>
          index === 3 ? { ...site, name: sites[0].site_name ?? '' } : site,
        ),
      };
      const record = plannerToRecord(named);
      colonyProjects.set({
        version: 3,
        state: { projects: { [record.id]: record } },
      });
      windowWidth(390);
      const ontabchange = await open();
      const menu = await openMore();
      await fireEvent.click(
        within(menu).getByRole('button', { name: 'Your sites (2)' }),
      );
      await fireEvent.click(
        within(screen.getByTestId('plan-panel-sites')).getByRole('button', {
          name: 'Step 4 of the plan',
        }),
      );
      expect(screen.getByTestId('plan-panel-sites')).not.toBeVisible();
      const panel = screen.getByTestId('plan-panel-site');
      expect(panel).toBeVisible();
      expect(panel).toContainElement(siteCard());
      expect(siteCard()).toHaveAttribute(
        'data-plan-site-card',
        model.sites[3].site_id,
      );
      expect(ontabchange).not.toHaveBeenCalled();
    },
    HEAVY,
  );
});
