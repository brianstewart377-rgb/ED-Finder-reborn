// The page shell after the second review, on a real system with its real plan,
// the check's real answer for it, and the member's real construction sites
// (EDDI's lists, put in this system): More on a short screen, Review & export
// closing before a card opens, one count of what needs attention, the blocked
// steps on a phone, the card's head and the side panel's Close staying in
// view, and facilities called by one name. Each fixture's `source` says how
// it was made. How tall a window is, and what is drawn where, is a browser
// matter: here the page's own stylesheet is read for what it says.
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

// Each test renders the whole page for a real fifty-site plan: the default
// five seconds is too short on CI.
const HEAVY = 20_000;

/** A window this many pixels wide: each media query the page asks answers
 * for that width. */
function windowWidth(px: number): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) =>
      Object.assign(new EventTarget(), {
        matches: px >= Number(/min-width:\s*(\d+)px/u.exec(query)?.[1] ?? 0),
        media: query,
      }),
    ),
  );
}

function signIn(): void {
  (auth as typeof auth & { set: (value: AuthState) => void }).set({
    authenticated: true,
    loading: false,
    user: { account_id: 'account-one', commander_name: null, is_owner: false },
    ownerClaimAvailable: false,
    error: null,
  });
}

async function open(): Promise<void> {
  render(PlanWorkspaceTestHost, { systemId: SYSTEM });
  await screen.findAllByRole('region', { name: 'System layout' });
  // Plan's check has answered, and Haul has the member's two sites here.
  await vi.waitFor(() =>
    expect(document.getElementById('plan-tool-order')).toHaveTextContent(
      '(50)',
    ),
  );
  await vi.waitFor(() =>
    expect(
      document.querySelector('[data-plan-summary] .summary-results'),
    ).toHaveTextContent('6 Blocked'),
  );
  await vi.waitFor(() =>
    expect(document.getElementById('plan-tool-sites')).not.toBeNull(),
  );
}

const bar = () =>
  document.querySelector<HTMLElement>('[data-plan-command-bar]')!;
const more = () => document.querySelector<HTMLDetailsElement>('.plan-more')!;
const siteCard = () =>
  document.querySelector<HTMLElement>('[data-plan-site-card]');
const tile = (id: string) =>
  document.querySelector<HTMLElement>(`[data-plan-tile="${id}"]`)!;
const reviewDialog = () =>
  screen.queryByRole('dialog', { name: 'Review & export' });
/** The words of an element, with its spacing made single. */
const words = (element: Element) =>
  (element.textContent ?? '').replace(/\s+/gu, ' ').trim();

async function openMore(): Promise<HTMLDetailsElement> {
  await fireEvent.click(more().querySelector('summary')!);
  await new Promise((done) => setTimeout(done, 0));
  expect(more().open).toBe(true);
  return more();
}

/** Watches what the page brings into view. */
function watchScrolling(): Element[] {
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

const CSS = readFileSync(
  resolve(process.cwd(), 'src/lib/features/plan/plan.css'),
  'utf8',
);

/** The page's own stylesheet, its rules outside @media and @container (the
 * browser's widths are a Cypress matter), for jsdom to apply. */
function withPlanStyles(): HTMLStyleElement {
  const style = document.createElement('style');
  style.textContent = parseCss(CSS)
    .children.filter(
      (rule) =>
        rule.type === 'Rule' &&
        !CSS.slice(rule.start, rule.end).split('{')[0].includes(':'),
    )
    .map((rule) => CSS.slice(rule.start, rule.end))
    .join('\n');
  document.head.append(style);
  return style;
}

type Declarations = Record<string, string>;
/** Each rule of the stylesheet: where it is (the @media or @container it is
 * in, if any), its selectors, and what it sets. */
function cssRules(): { at: string; selectors: string[]; set: Declarations }[] {
  const found: { at: string; selectors: string[]; set: Declarations }[] = [];
  const walk = (nodes: ReturnType<typeof parseCss>['children'], at: string) => {
    for (const node of nodes) {
      if (node.type === 'Atrule') {
        if (node.block)
          walk(
            node.block.children.filter(
              (child) => child.type !== 'Declaration',
            ) as ReturnType<typeof parseCss>['children'],
            `@${node.name} ${node.prelude}`,
          );
        continue;
      }
      found.push({
        at,
        selectors: CSS.slice(node.prelude.start, node.prelude.end)
          .split(',')
          .map((selector) => selector.replace(/\s+/gu, ' ').trim()),
        set: Object.fromEntries(
          node.block.children.flatMap((child) =>
            child.type === 'Declaration'
              ? [[child.property, child.value.replace(/\s+/gu, ' ')]]
              : [],
          ),
        ),
      });
    }
  };
  walk(parseCss(CSS).children, '');
  return found;
}
/** What one selector is given, outside any @media or @container. */
function declared(selector: string): Declarations {
  return Object.assign(
    {},
    ...cssRules()
      .filter((rule) => !rule.at && rule.selectors.includes(selector))
      .map((rule) => rule.set),
  );
}
/** A rule that puts what it matches out of sight (a screen reader still
 * reads it). */
const putsOutOfSight = (set: Declarations) =>
  set['clip-path'] === 'inset(50%)' || set.display === 'none';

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
  signIn();
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('More on a short screen', () => {
  it('is never taller than the window under the bar, and scrolls inside itself', () => {
    const panel = declared('.plan-more-panel');
    // The bar stays at the top of the window: the menu takes the rest of
    // the window's height, less a little, and no more.
    expect(panel['max-height']).toBe(
      'calc(100dvh - var(--plan-bar-height, 3.25rem) - 1rem)',
    );
    expect(panel['overflow-y']).toBe('auto');
    // Brought into view with some room under it, for a browser that scrolls
    // by whole pixels.
    expect(panel['scroll-margin-bottom']).toBe('0.25rem');
    // Only up and down: its choices never scroll sideways.
    expect(panel['overflow-x']).toBe('hidden');
    // Scrolling past its end scrolls the page (which brings the bar to the
    // top): nothing stops it.
    expect(panel['overscroll-behavior']).toBeUndefined();
  });

  it.each([
    [844, 'a phone turned sideways, or a small tablet'],
    [390, 'a phone'],
  ])(
    'at %i px (%s) is brought into view whole as it opens, and every choice in it is a stop of the Tab key, in order',
    async (width) => {
      windowWidth(width);
      const style = withPlanStyles();
      try {
        await open();
        const scrolled = watchScrolling();
        const menu = await openMore();
        const panel = menu.querySelector<HTMLElement>('.plan-more-panel')!;
        expect(getComputedStyle(panel).overflowY).toBe('auto');
        await vi.waitFor(() => expect(scrolled).toContain(panel));
        expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({
          block: 'nearest',
        });
        const choices = [
          ...panel.querySelectorAll<HTMLElement>('button, a'),
        ].filter((choice) => !(choice as HTMLButtonElement).disabled);
        // From Built so far and Whole plan built to the last link: Open on EDSM
        // (Abandon plan is switched off: the Primary Port is finished).
        expect(choices.length).toBeGreaterThan(12);
        expect(choices.at(-1)).toHaveAccessibleName(
          'Open on EDSM (opens in a new tab)',
        );
        expect(tabStops().filter((stop) => panel.contains(stop))).toEqual(
          choices,
        );
      } finally {
        style.remove();
      }
    },
    HEAVY,
  );

  it(
    'does not move the page as it shuts',
    async () => {
      windowWidth(390);
      await open();
      await openMore();
      const scrolled = watchScrolling();
      await fireEvent.click(more().querySelector('summary')!);
      await new Promise((done) => setTimeout(done, 0));
      expect(more().open).toBe(false);
      expect(scrolled).toEqual([]);
    },
    HEAVY,
  );
});

describe('choosing a build or a body in Review & export', () => {
  it.each([
    [1568, 'its own column'],
    [1280, 'the column under the strip'],
    [390, 'a side panel on a phone'],
  ])(
    'at %i px closes Review first, then opens the build’s card (in %s) with focus on its name',
    async (width) => {
      windowWidth(width);
      await open();
      if (width <= 600) {
        const menu = await openMore();
        await fireEvent.click(
          within(menu).getByRole('button', { name: 'Review & export' }),
        );
      } else
        await fireEvent.click(
          within(bar()).getByRole('button', { name: 'Review & export' }),
        );
      const review = await screen.findByRole('dialog', {
        name: 'Review & export',
      });
      const scrolled = watchScrolling();
      await fireEvent.click(
        within(review).getByRole('button', {
          name: 'Step 26: Space bar, needs 1 more',
        }),
      );
      await vi.waitFor(() => expect(scrolled).toContain(tile('site-26')));
      expect(reviewDialog()).toBeNull();
      expect(siteCard()).toHaveAttribute('data-plan-site-card', 'site-26');
      const phone = width <= 600;
      if (phone)
        expect(screen.getByTestId('plan-panel-site')).toContainElement(
          siteCard(),
        );
      // On a phone the card's name is in the panel's own bar.
      expect(
        within(
          phone ? screen.getByTestId('plan-panel-site') : siteCard()!,
        ).getByRole('heading', { level: 2 }),
      ).toHaveFocus();
    },
    HEAVY,
  );

  it(
    'closes Review first for a body too, with focus on that body in its row',
    async () => {
      windowWidth(1568);
      await open();
      await fireEvent.click(
        within(bar()).getByRole('button', { name: 'Review & export' }),
      );
      const review = await screen.findByRole('dialog', {
        name: 'Review & export',
      });
      // The first note about the data: a body the galaxy data says too
      // little about, or a slot count not known.
      const note = within(review)
        .getByRole('list', { name: /^Notes about the data/u })
        .querySelector<HTMLElement>('button[data-body-ref]')!;
      const { bodyRef, slotKind } = note.dataset;
      const slot = document.querySelector<HTMLElement>(
        `[data-plan-body="${bodyRef}"] ${slotKind ? `[data-slot-kind="${slotKind}"]` : '.body-name'}`,
      )!;
      Object.defineProperty(slot, 'scrollIntoView', {
        value: vi.fn(),
        configurable: true,
      });
      await fireEvent.click(note);
      await tick();
      await tick();
      expect(reviewDialog()).toBeNull();
      expect(slot).toHaveFocus();
    },
    HEAVY,
  );
});

describe('one count of what needs attention', () => {
  it(
    'gives the same number in the strip, the Summary and Review & export, beside the blocked steps it lists',
    async () => {
      windowWidth(1280);
      await open();
      // The Summary beside the plan lists six blocked steps on two lines.
      const summary = () =>
        document.querySelector<HTMLElement>('[data-plan-summary]')!;
      expect(
        within(summary()).getByRole('heading', { name: 'Needs attention (6)' }),
      ).toBeVisible();
      expect(
        within(
          within(summary()).getByRole('list', {
            name: 'Needs attention (6)',
          }),
        ).getAllByRole('button', { name: /^Step \d+: / }),
      ).toHaveLength(6);
      // With a card open, the strip over it says the same, not "2".
      await fireEvent.click(tile('site-26'));
      const strip = document.querySelector<HTMLElement>(
        '.plan-aside [data-plan-summary-strip]',
      )!;
      expect(words(strip)).toBe(
        'Summary Points with the whole plan built: T2 +5 T3 +6, 6 blocked, Needs attention: 6›',
      );
      await fireEvent.click(strip);
      expect(
        within(screen.getByTestId('plan-panel-summary')).getByRole('heading', {
          name: 'Needs attention (6)',
        }),
      ).toBeVisible();
      await fireEvent.click(screen.getByTestId('plan-panel-summary-close'));
      await fireEvent.click(
        within(bar()).getByRole('button', { name: 'Review & export' }),
      );
      const review = await screen.findByRole('dialog', {
        name: 'Review & export',
      });
      expect(review.querySelector('[data-review-banner]')).toHaveTextContent(
        /^6 items need attention and \d+ notes about the data/u,
      );
      expect(
        within(review).getByRole('heading', { name: 'Needs attention (6)' }),
      ).toBeVisible();
    },
    HEAVY,
  );

  it(
    'counts the line about the points short as one more, in Built so far',
    async () => {
      windowWidth(1024);
      await open();
      const strip = bar().querySelector<HTMLElement>(
        '[data-plan-summary-strip]',
      )!;
      expect(strip).toHaveTextContent('Needs attention: 6');
      const menu = await openMore();
      await fireEvent.click(
        within(menu).getByRole('button', { name: 'Built so far' }),
      );
      // Now the system is also 12 Tier 3 points short: one line more.
      expect(strip).toHaveTextContent('Needs attention: 7');
      await fireEvent.click(strip);
      expect(
        within(screen.getByTestId('plan-panel-summary')).getByRole('heading', {
          name: 'Needs attention (7)',
        }),
      ).toBeVisible();
    },
    HEAVY,
  );
});

describe('the blocked steps in the bar where it is short of room', () => {
  it(
    'keep the ✗ and the number on a phone, named "6 blocked"',
    async () => {
      windowWidth(390);
      await open();
      const strip = bar().querySelector<HTMLElement>(
        '[data-plan-summary-strip]',
      )!;
      const blocked = strip.querySelector<HTMLElement>(
        '[data-plan-strip-blocked]',
      )!;
      expect(blocked.querySelector('svg')).toHaveAttribute(
        'aria-hidden',
        'true',
      );
      // Read out whole, as part of the strip's name.
      expect(strip).toHaveAccessibleName(
        /T3 \+6\W+6 blocked\W+Needs attention: 6/u,
      );
      // What stays on screen once the word goes, as plan.css does on a
      // phone: the ✗ and "6".
      const word = blocked.querySelector('.plan-summary-strip-blocked-word')!;
      expect(word).toHaveTextContent(/^blocked$/u);
      const shown = blocked.cloneNode(true) as HTMLElement;
      for (const hidden of shown.querySelectorAll(
        '.plan-sr-only, .plan-summary-strip-blocked-word',
      ))
        hidden.remove();
      expect(shown.textContent?.trim()).toBe('6');
      expect(shown.querySelector('svg')).not.toBeNull();
    },
    HEAVY,
  );

  it('put only the word out of sight, never the ✗ and the number', () => {
    const rules = cssRules();
    const hiding = (at: string) =>
      rules
        .filter((rule) => rule.at === at && putsOutOfSight(rule.set))
        .flatMap((rule) => rule.selectors);
    // On a phone (the bar under 26rem) and on a narrow tablet (under 40rem).
    expect(hiding('@container plan-bar (max-width: 26rem)')).toContain(
      '.plan-command-bar.phone .plan-summary-strip-blocked-word',
    );
    expect(hiding('@container plan-bar (max-width: 40rem)')).toContain(
      '.plan-command-bar.compact:not(.phone) .plan-summary-strip-blocked-word',
    );
    // Nowhere is the whole of it put out of sight.
    expect(
      rules
        .filter((rule) => putsOutOfSight(rule.set))
        .flatMap((rule) => rule.selectors)
        .filter((selector) =>
          /\.plan-summary-strip-blocked(?:$|\s|:)/u.test(selector),
        ),
    ).toEqual([]);
    // On a phone the points lose their outline at the same width, to leave
    // it room; on the narrowest it goes under the points rather than off
    // the end.
    expect(
      rules.find(
        (rule) =>
          rule.at === '@container plan-bar (max-width: 26rem)' &&
          rule.selectors.includes(
            '.plan-command-bar.phone .plan-summary-strip.bar .plan-balance-tier',
          ),
      )?.set,
    ).toMatchObject({ 'border-color': 'transparent' });
    expect(
      declared('.plan-command-bar.phone .plan-summary-strip.bar'),
    ).toMatchObject({ 'flex-wrap': 'wrap' });
  });
});

describe('the card’s head and the side panel’s Close', () => {
  /** Heights for jsdom, which lays nothing out: the strip's and the card
   * head's as the browser drew them at 1280 px (Cypress, 21 December). */
  function withHeights(heights: Record<string, number>) {
    const original = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'offsetHeight',
    )!;
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        const known = Object.keys(heights).find((name) =>
          this.classList.contains(name),
        );
        return known ? heights[known] : 0;
      },
    });
    let resized: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized.push(callback);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    return {
      resize() {
        for (const callback of resized) callback();
      },
      restore() {
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', original);
        resized = [];
      },
    };
  }

  it(
    'keeps the head at the top of the card’s own column, and what takes focus there below it',
    async () => {
      windowWidth(1568);
      const style = withPlanStyles();
      const heights = { 'site-card-head': 87, 'body-card-head': 64 };
      const measured = withHeights(heights);
      try {
        await open();
        await fireEvent.click(tile('site-26'));
        await tick();
        await tick();
        const column = document.querySelector<HTMLElement>(
          '[data-plan-card-column]',
        )!;
        const head = siteCard()!.querySelector<HTMLElement>('.site-card-head')!;
        // Its step, Close and name.
        expect(
          within(head).getByRole('button', { name: 'Close site card' }),
        ).toBeVisible();
        expect(within(head).getByRole('heading', { level: 2 })).toBeVisible();
        expect(getComputedStyle(head).position).toBe('sticky');
        expect(column.style.getPropertyValue('--plan-card-head-height')).toBe(
          '87px',
        );
        expect(column.style.getPropertyValue('--plan-strip-height')).toBe(
          '0px',
        );
        // A name typed long enough to take two lines makes the head taller.
        heights['site-card-head'] = 112;
        measured.resize();
        expect(column.style.getPropertyValue('--plan-card-head-height')).toBe(
          '112px',
        );
        // A body's card the same.
        await fireEvent.click(
          document.querySelector<HTMLElement>(
            `[data-plan-body="${real.bodies.bodies[0].body_id}"] .body-name`,
          )!,
        );
        await tick();
        await tick();
        expect(
          getComputedStyle(
            document.querySelector<HTMLElement>(
              '[data-plan-body-card] .body-card-head',
            )!,
          ).position,
        ).toBe('sticky');
        expect(column.style.getPropertyValue('--plan-card-head-height')).toBe(
          '64px',
        );
      } finally {
        measured.restore();
        style.remove();
      }
    },
    HEAVY,
  );

  it(
    'keeps the head under the strip from 1100 to 1399 px',
    async () => {
      windowWidth(1280);
      const style = withPlanStyles();
      const measured = withHeights({
        'plan-summary-strip': 57,
        'site-card-head': 87,
      });
      try {
        await open();
        await fireEvent.click(tile('site-26'));
        await tick();
        await tick();
        const aside = document.querySelector<HTMLElement>('.plan-aside')!;
        expect(aside.firstElementChild).toHaveAttribute(
          'data-plan-summary-strip',
        );
        const head = siteCard()!.querySelector<HTMLElement>('.site-card-head')!;
        expect(getComputedStyle(head).position).toBe('sticky');
        expect(aside.style.getPropertyValue('--plan-strip-height')).toBe(
          '57px',
        );
        expect(aside.style.getPropertyValue('--plan-card-head-height')).toBe(
          '87px',
        );
        expect((await axe.run(aside)).violations).toEqual([]);
      } finally {
        measured.restore();
        style.remove();
      }
    },
    HEAVY,
  );

  it('places the head by those heights, and stops what is brought into view below it', () => {
    for (const holder of ['.plan-card-column', '.plan-aside'])
      for (const card of ['site', 'body'])
        expect(
          declared(`${holder} > .${card}-card > .${card}-card-head`),
        ).toMatchObject({
          position: 'sticky',
          top: 'var(--plan-strip-height, 0px)',
          background: 'var(--panel)',
        });
    expect(declared('.plan-card-column')['scroll-padding-top']).toMatch(
      /var\(--plan-card-head-height/u,
    );
    const underStrip = declared('.plan-aside:has(> .plan-summary-strip)')[
      'scroll-padding-top'
    ];
    expect(underStrip).toMatch(/var\(--plan-strip-height/u);
    expect(underStrip).toMatch(/var\(--plan-card-head-height/u);
  });

  it(
    'on a phone keeps the side panel’s Close in view instead, over the card',
    async () => {
      windowWidth(390);
      const style = withPlanStyles();
      try {
        await open();
        await fireEvent.click(tile('site-26'));
        const panel = screen.getByTestId('plan-panel-site');
        expect(panel).toContainElement(siteCard());
        const close = screen.getByTestId('plan-panel-site-close');
        // Close and the build's name are in the panel's bar, which is not
        // in the part that scrolls; the card has no head of its own as well.
        expect(close.closest('.side-panel-body')).toBeNull();
        expect(siteCard()!.closest('.side-panel-body')).not.toBeNull();
        expect(
          within(close.closest('header')!).getByRole('heading', {
            name: 'Space bar',
          }),
        ).toBeVisible();
        expect(siteCard()!.querySelector('.site-card-head')).toBeNull();
      } finally {
        style.remove();
      }
    },
    HEAVY,
  );
});

describe('one name for each facility', () => {
  it(
    'calls a step in Your sites and a build in Building now as the picker and the card do',
    async () => {
      windowWidth(1568);
      await open();
      // Building now, in the Summary: step 15 is a Scientific outpost (the
      // catalogue has more than one "Scientific").
      expect(
        within(
          document.querySelector<HTMLElement>('[data-plan-summary]')!,
        ).getByRole('button', { name: 'Step 15: Scientific outpost, on 3' }),
      ).toBeVisible();
      await fireEvent.click(
        within(bar()).getByRole('button', { name: 'Your sites (2)' }),
      );
      const steps = [
        ...screen
          .getByTestId('plan-panel-sites')
          .querySelectorAll<HTMLOptionElement>('select option'),
      ].map((option) => option.textContent?.trim());
      expect(steps).toContain('Step 1: Industrial outpost, in orbit');
      expect(steps).toContain('Step 2: Scientific outpost, in orbit');
      expect(steps).toContain('Step 3: Military outpost');
      expect(steps).not.toContain('Step 1: Industrial');
    },
    HEAVY,
  );
});
