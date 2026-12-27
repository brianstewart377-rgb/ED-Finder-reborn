// System layout's two views (Bodies and Table) and "Filter bodies", with a
// real system, its real 50-site plan and Plan's own check of that plan
// (each fixture's `source` says how it was made). The table's own tests are
// in SitesTable.test.ts.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ask } from '$lib/components/kit/ask';
import type { PlanBodiesV1, PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import { buildBodyTree, flattenBodyTree } from './locations';
import type { PlannerModel, PlannerSite } from './model';
import { openFilter, openView, viewKey } from './__fixtures__/view-menu';
import SystemPane from './SystemPane.svelte';

vi.mock('$lib/components/kit/ask', () => ({ ask: vi.fn() }));
beforeEach(() => void vi.mocked(ask).mockReset());
vi.mock('./preview', () => ({
  // The choices' cost previews are not what is tested here.
  evaluatePlanPreview: vi.fn(() => new Promise(() => {})),
}));

const VIEW = 'ed-finder:plan-system-view:v1';
const HIDE_EMPTY = 'ed-finder:plan-hide-empty-bodies:v1';
const bodies = real.bodies as unknown as PlanBodiesV1;
const answer = evaluated.answer as unknown as PlanEvaluationV1;
const tree = flattenBodyTree(buildBodyTree(bodies));
// Whole real plans: the default five seconds is too short on CI.
const HEAVY = 20_000;

function plan(sites = real.sites as PlannerSite[]): PlannerModel {
  return {
    system_id64: real.bodies.system_id64,
    sites: structuredClone(sites),
    slots: structuredClone(real.slots),
  };
}

function props(extra: Partial<{ model: PlannerModel }> = {}) {
  return {
    bodies,
    model: plan(),
    systemName: real.system_name,
    facilities: real.facilities as PlanFacilityV1[],
    evaluation: answer,
    selectedBody: null,
    stale: false,
    onselectbody: vi.fn(),
    onselectsite: vi.fn(),
    onslot: vi.fn(),
    onadd: vi.fn(),
    onupdate: vi.fn(),
    onremove: vi.fn(),
    ...extra,
  };
}

function shownBodies(): string[] {
  return [...document.querySelectorAll<HTMLElement>('[data-plan-body]')].map(
    (row) => row.dataset.planBody!,
  );
}
function bodyRow(ref: string): HTMLElement {
  return document.querySelector<HTMLElement>(`[data-plan-body="${ref}"]`)!;
}
/** The names of the marks a body's row shows (Landable, Rings, …). */
function marks(ref: string): string[] {
  return [...bodyRow(ref).querySelectorAll('.body-feature')].map((mark) =>
    mark.getAttribute('aria-label')!,
  );
}
function viewButton(name: 'Bodies' | 'Table') {
  return within(
    screen.getByRole('group', { name: 'Show the system as' }),
  ).getByRole('button', { name });
}
function tickBox(name: string) {
  return screen.getByRole('checkbox', { name });
}
function emptyState() {
  return document.querySelector<HTMLElement>('[data-filter-empty]');
}
function schematicBodies(): string[] {
  return [
    ...document.querySelectorAll<HTMLElement>('[data-schematic-body]'),
  ].map((item) => item.dataset.schematicBody!);
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('Bodies or Table', () => {
  it(
    'opens on Bodies with every body, and switches to a table of the builds, remembered in this browser',
    async () => {
      render(SystemPane, { ...props(), onkey: vi.fn() });
      const marks = () =>
        screen.queryByRole('button', { name: 'What the marks mean' });
      expect(marks()).toBeVisible();
      expect(viewButton('Bodies')).toHaveAttribute('aria-pressed', 'true');
      expect(viewButton('Table')).toHaveAttribute('aria-pressed', 'false');
      expect(shownBodies()).toEqual(tree.map((location) => location.body_ref));
      expect(screen.queryByRole('table')).toBeNull();
      const drawn = schematicBodies();

      await fireEvent.click(viewButton('Table'));
      expect(viewButton('Table')).toHaveAttribute('aria-pressed', 'true');
      expect(localStorage.getItem(VIEW)).toBe('table');
      const table = screen.getByRole('table', { name: /^Builds in the plan/ });
      expect(within(table).getAllByRole('row')).toHaveLength(
        real.sites.length + 1,
      );
      // The table takes the place of the body list and what goes with it,
      // the drawing of the system too: it would only push the table down.
      expect(drawn).toHaveLength(tree.filter((at) => at.depth <= 1).length);
      expect(shownBodies()).toEqual([]);
      expect(marks()).toBeNull();
      expect(screen.queryByRole('button', { name: /^View/u })).toBeNull();
      expect(schematicBodies()).toEqual([]);
      cleanup();

      render(SystemPane, props());
      expect(viewButton('Table')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('table')).toBeVisible();
      await fireEvent.click(viewButton('Bodies'));
      expect(localStorage.getItem(VIEW)).toBe('bodies');
      expect(shownBodies()).toHaveLength(tree.length);
      cleanup();

      // Anything else kept under the name is set aside for the body list.
      localStorage.setItem(VIEW, 'map');
      render(SystemPane, props());
      expect(viewButton('Bodies')).toHaveAttribute('aria-pressed', 'true');
      expect(shownBodies()).toHaveLength(tree.length);
    },
    HEAVY,
  );

  it(
    "passes the table's changes and its card button to the page",
    async () => {
      localStorage.setItem(VIEW, 'table');
      vi.mocked(ask).mockResolvedValue(true);
      const given = props();
      render(SystemPane, given);
      await fireEvent.change(
        screen.getByRole('combobox', { name: 'Status for step 24' }),
        { target: { value: 'building' } },
      );
      expect(given.onupdate).toHaveBeenCalledWith('site-24', {
        status: 'building',
      });
      await fireEvent.click(
        screen.getByRole('button', {
          name: 'Remove build, step 26, Space bar',
        }),
      );
      expect(given.onremove).toHaveBeenCalledWith('site-26');
      await fireEvent.click(
        screen.getByRole('button', { name: 'Step 31: open its card' }),
      );
      expect(given.onselectsite).toHaveBeenCalledWith('site-31');
    },
    HEAVY,
  );

  it(
    "gives a row the same economy square as the site's tile in the body list",
    async () => {
      render(SystemPane, props());
      const tile = document.querySelector(
        '[data-plan-tile="site-31"] .economy-square',
      );
      expect(tile).toHaveAttribute('data-economy', 'Tourism');
      await fireEvent.click(viewButton('Table'));
      const row = document.querySelector<HTMLElement>(
        '[data-plan-row="site-31"]',
      )!;
      expect(
        within(row).getByRole('img', { name: 'Tourism economy' }),
      ).toHaveAttribute('data-economy', 'Tourism');
      // A Satellite gives no economy: no square in the body list, none here.
      expect(
        document.querySelector('[data-plan-row="site-18"] .economy-square'),
      ).toBeNull();
    },
    HEAVY,
  );

  it(
    'says how to add the first build, and goes back to the bodies to do it',
    async () => {
      localStorage.setItem(VIEW, 'table');
      render(SystemPane, props({ model: plan([]) }));
      expect(
        screen.getByText(/No builds yet\. Add one with \+ on a body\./),
      ).toBeVisible();
      await fireEvent.click(
        screen.getByRole('button', { name: 'Show the bodies' }),
      );
      expect(shownBodies()).toHaveLength(tree.length);
      expect(
        screen.getAllByRole('button', { name: /^Add a build on / }).length,
      ).toBe(tree.length);
    },
    HEAVY,
  );

  it(
    "closes a body's choices when the table takes the body list's place",
    async () => {
      render(SystemPane, props());
      const body = tree[1];
      await fireEvent.click(
        screen.getByRole('button', { name: `Add a build on ${body.name}` }),
      );
      expect(screen.getByRole('dialog')).toBeVisible();
      await fireEvent.click(viewButton('Table'));
      expect(screen.queryByRole('dialog')).toBeNull();
    },
    HEAVY,
  );
});

describe('View', () => {
  it(
    'says on the key what is not as it comes, and the browser keeps all of it',
    async () => {
      const stored = (name: string) =>
        localStorage.getItem(`ed-finder:plan-${name}:v1`);
      render(SystemPane, props());
      expect(viewKey()).toHaveAccessibleName('View');
      expect(viewKey()).not.toHaveClass('marked');
      const menu = await openView();
      await fireEvent.click(
        within(menu).getByRole('checkbox', { name: 'Show names' }),
      );
      expect(viewKey()).toHaveAccessibleName('View, No names');
      await fireEvent.change(
        within(menu).getByRole('combobox', { name: 'Charts:' }),
        { target: { value: 'none' } },
      );
      await openFilter();
      await fireEvent.click(tickBox('Rings'));
      await fireEvent.click(tickBox('Landable'));
      await fireEvent.click(
        screen.getByRole('radio', { name: 'Excluding matches' }),
      );
      const said = 'View, 2 filters, Charts: None, No names';
      expect(viewKey()).toHaveAccessibleName(said);
      expect(viewKey()).toHaveClass('marked');
      expect(stored('body-filter')).toBe('excluding:landable,rings');
      expect(stored('show-names')).toBe('no');
      const left = shownBodies();
      expect(left.length).toBeLessThan(tree.length);
      cleanup();

      // The next time it is all as it was, and said with nothing open.
      render(SystemPane, props());
      expect(viewKey()).toHaveAccessibleName(said);
      expect(shownBodies()).toEqual(left);
      expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
      expect(document.querySelector('[data-economy-chart]')).toBeNull();
      await openFilter();
      expect(
        screen.getByRole('radio', { name: 'Excluding matches' }),
      ).toBeChecked();
      expect(tickBox('Landable')).toBeChecked();
      await fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      expect(viewKey()).toHaveAccessibleName('View, Charts: None, No names');
      cleanup();

      // Anything else kept under the name is set aside.
      localStorage.setItem('ed-finder:plan-body-filter:v1', 'only rings');
      render(SystemPane, props());
      expect(shownBodies()).toHaveLength(tree.length);
    },
    HEAVY,
  );

  it(
    'shuts with Escape, with a press elsewhere and when the hand goes on, and Escape shuts nothing else',
    async () => {
      render(SystemPane, props());
      const menu = () => screen.queryByRole('group', { name: 'View' });
      const heard = vi.fn();
      window.addEventListener('keydown', heard);
      await openView();
      expect(viewKey()).toHaveAttribute('aria-controls', menu()!.id);
      const names = screen.getByRole('checkbox', { name: 'Show names' });
      names.focus();
      await fireEvent.keyDown(names, { key: 'Escape' });
      expect(menu()).toBeNull();
      expect(viewKey()).toHaveFocus();
      expect(heard).not.toHaveBeenCalled();
      // With the menu shut it is the page's key again.
      await fireEvent.keyDown(viewKey(), { key: 'Escape' });
      expect(heard).toHaveBeenCalledOnce();
      window.removeEventListener('keydown', heard);

      await openView();
      await fireEvent.pointerDown(names.ownerDocument.body);
      expect(menu()).toBeNull();
      await openView();
      viewButton('Table').focus();
      await vi.waitFor(() => expect(menu()).toBeNull());
      await openView();
      await fireEvent.click(viewKey());
      expect(menu()).toBeNull();
    },
    HEAVY,
  );

  it(
    'has no automated accessibility violations with the menu open and all of it said',
    async () => {
      localStorage.setItem(HIDE_EMPTY, 'yes');
      localStorage.setItem('ed-finder:plan-charts:v1', 'links');
      localStorage.setItem('ed-finder:plan-show-names:v1', 'no');
      const { container } = render(SystemPane, props());
      await openView();
      const result = await axe.run(container, {
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(result.violations).toEqual([]);
    },
    HEAVY,
  );
});

describe('Rows or Columns', () => {
  const TILING = 'ed-finder:plan-tiling:v1';
  const tilingSwitch = () =>
    screen.queryByRole('group', { name: 'Lay the bodies out in' });
  const tiled = () =>
    document.querySelector<HTMLElement>('[data-tiling]')!.dataset.tiling;
  const choice = (name: 'Rows' | 'Columns') =>
    within(tilingSwitch()!).getByRole('button', { name });

  it(
    'opens in columns, goes to rows and back with the same bodies and builds in the same order, and is remembered',
    async () => {
      render(SystemPane, props());
      expect(tiled()).toBe('columns');
      await openView();
      expect(choice('Columns')).toHaveAttribute('aria-pressed', 'true');
      const builds = () =>
        [...document.querySelectorAll<HTMLElement>('[data-plan-tile]')].map(
          (tile) => tile.dataset.planTile,
        );
      const before = builds();
      expect(before).toHaveLength(real.sites.length);
      await fireEvent.click(choice('Rows'));
      expect(tiled()).toBe('rows');
      expect(choice('Rows')).toHaveAttribute('aria-pressed', 'true');
      expect(shownBodies()).toEqual(tree.map((location) => location.body_ref));
      expect(builds()).toEqual(before);
      expect(localStorage.getItem(TILING)).toBe('rows');
      cleanup();

      render(SystemPane, props());
      expect(tiled()).toBe('rows');
      await openView();
      await fireEvent.click(choice('Columns'));
      expect(localStorage.getItem(TILING)).toBe('columns');
      cleanup();
      // Anything else kept under the name is set aside.
      localStorage.setItem(TILING, 'heap');
      render(SystemPane, props());
      expect(tiled()).toBe('columns');
    },
    HEAVY,
  );

  it(
    'is a choice of Bodies only',
    async () => {
      render(SystemPane, props());
      await openView();
      expect(tilingSwitch()).toBeVisible();
      await fireEvent.click(screen.getByRole('button', { name: 'Line' }));
      await openView();
      expect(tilingSwitch()).toBeNull();
    },
    HEAVY,
  );
});

describe('Filter bodies', () => {
  // The rows' own marks, read from the body list with nothing filtered.
  function unfilteredMarks(): Map<string, string[]> {
    return new Map(shownBodies().map((ref) => [ref, marks(ref)]));
  }
  const MARKS: Record<string, (mark: string) => boolean> = {
    Landable: (mark) => mark === 'Landable',
    Rings: (mark) => mark === 'Rings',
    'Biological signals': (mark) => mark.startsWith('Biological '),
    'Geological signals': (mark) => mark.startsWith('Geological '),
    Volcanism: (mark) => mark.startsWith('Volcanism: '),
    Terraformable: (mark) => mark.startsWith('Terraformable: '),
    Atmosphere: (mark) => mark.startsWith('Atmosphere: '),
  };
  const tidallyLocked = new Set(
    bodies.bodies
      .filter((body) => body.tidally_locked === true)
      .map((body) => body.body_id),
  );

  it(
    'opens a panel of ticks from View, with the hand on the first; with none ticked, every body shows',
    async () => {
      render(SystemPane, props());
      const toggle = () =>
        screen.getByRole('button', { name: 'Filter bodies' });
      await openView();
      expect(toggle()).toHaveAttribute('aria-expanded', 'false');
      const panel = await openFilter();
      // The menu has made way; the boxes stay while the bodies are looked at.
      expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
      await vi.waitFor(() =>
        expect(tickBox('Hide empty bodies')).toHaveFocus(),
      );
      await openView();
      expect(toggle()).toHaveAttribute('aria-expanded', 'true');
      expect(toggle()).toHaveAttribute('aria-controls', panel.id);
      expect(
        within(panel)
          .getAllByRole('checkbox')
          .map((box) => box.parentElement!.textContent!.trim()),
      ).toEqual([
        'Hide empty bodies',
        'Landable',
        'Rings',
        'Biological signals',
        'Geological signals',
        'Volcanism',
        'Terraformable',
        'Tidally locked',
        'Atmosphere',
      ]);
      for (const box of within(panel).getAllByRole('checkbox'))
        expect(box).not.toBeChecked();
      expect(
        screen.getByRole('radio', { name: 'Including matches' }),
      ).toBeChecked();
      expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
      expect(shownBodies()).toHaveLength(tree.length);
      expect(document.querySelector('[data-filter-status]')).toBeNull();
      // Its own key shuts it, and so does the one that opened it.
      await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('group', { name: 'Filter bodies' })).toBeNull();
      await vi.waitFor(() => expect(viewKey()).toHaveFocus());
      await openFilter();
      await openView();
      await fireEvent.click(toggle());
      expect(screen.queryByRole('group', { name: 'Filter bodies' })).toBeNull();
    },
    HEAVY,
  );

  it(
    'shows, for each feature ticked, exactly the bodies whose row shows its mark, listed flat; and the drawing is unchanged',
    async () => {
      render(SystemPane, props());
      const before = unfilteredMarks();
      const drawn = schematicBodies();
      await openFilter();
      for (const [label, isMark] of [
        ...Object.entries(MARKS),
        [
          'Tidally locked',
          // No letter for it: from the bodies' own facts.
          null,
        ] as const,
      ]) {
        await fireEvent.click(tickBox(label));
        const expected = tree
          .map((location) => location.body_ref)
          .filter((ref) =>
            isMark ? before.get(ref)!.some(isMark) : tidallyLocked.has(ref),
          );
        expect(shownBodies(), label).toEqual(expected);
        // Listed flat: no body is set in under another.
        expect(document.querySelectorAll('.plan-body.child')).toHaveLength(0);
        if (expected.length) {
          expect(emptyState(), label).toBeNull();
          expect(
            document.querySelector('[data-filter-status]'),
          ).toHaveTextContent(
            `Showing ${expected.length} of ${tree.length} bodies.`,
          );
        } else {
          // This system has no biological signals and nothing terraformable.
          expect(emptyState(), label).toHaveTextContent(
            'No bodies match these filters.',
          );
          expect(emptyState()).toHaveTextContent(
            'Try "Excluding matches" to see the bodies without these features.',
          );
        }
        expect(schematicBodies()).toEqual(drawn);
        await fireEvent.click(tickBox(label));
      }
      expect(shownBodies()).toHaveLength(tree.length);
      // Unfiltered, the tree has its moons set in again.
      expect(
        document.querySelectorAll('.plan-body.child').length,
      ).toBeGreaterThan(0);
    },
    HEAVY,
  );

  it(
    'with Including shows bodies with every ticked feature; with Excluding hides bodies with any',
    async () => {
      render(SystemPane, props());
      const before = unfilteredMarks();
      const has = (ref: string, label: string) =>
        before.get(ref)!.some(MARKS[label]);
      const refs = tree.map((location) => location.body_ref);
      await openFilter();
      await fireEvent.click(tickBox('Landable'));
      await fireEvent.click(tickBox('Geological signals'));
      const both = refs.filter(
        (ref) => has(ref, 'Landable') && has(ref, 'Geological signals'),
      );
      expect(both.length).toBeGreaterThan(0);
      expect(both.length).toBeLessThan(
        refs.filter((ref) => has(ref, 'Landable')).length,
      );
      expect(shownBodies()).toEqual(both);
      expect(
        screen.getByText(
          'Only the bodies with every ticked feature are shown.',
          {
            exact: false,
          },
        ),
      ).toBeVisible();

      await fireEvent.click(
        screen.getByRole('radio', { name: 'Excluding matches' }),
      );
      const neither = refs.filter(
        (ref) => !has(ref, 'Landable') && !has(ref, 'Geological signals'),
      );
      expect(neither.length).toBeGreaterThan(0);
      expect(shownBodies()).toEqual(neither);
      expect(
        screen.getByText('Every body with a ticked feature is left out.', {
          exact: false,
        }),
      ).toBeVisible();

      // Clear unticks the features; Excluding stays chosen for next time.
      await fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      expect(tickBox('Landable')).not.toBeChecked();
      expect(tickBox('Geological signals')).not.toBeChecked();
      expect(shownBodies()).toEqual(refs);
      expect(
        screen.getByRole('radio', { name: 'Excluding matches' }),
      ).toBeChecked();
    },
    HEAVY,
  );

  it(
    'says so when Excluding leaves nothing, and Show every body brings them all back',
    async () => {
      render(SystemPane, props());
      await openFilter();
      await fireEvent.click(
        screen.getByRole('radio', { name: 'Excluding matches' }),
      );
      await fireEvent.click(tickBox('Landable'));
      await fireEvent.click(tickBox('Atmosphere'));
      await fireEvent.click(tickBox('Rings'));
      const left = shownBodies();
      // Belts and stars have none of these.
      expect(left.length).toBeGreaterThan(0);
      for (const ref of left)
        expect(
          marks(ref).filter((mark) =>
            [MARKS.Landable, MARKS.Atmosphere, MARKS.Rings].some((is) =>
              is(mark),
            ),
          ),
        ).toEqual([]);
      await fireEvent.click(
        screen.getByRole('radio', { name: 'Including matches' }),
      );
      expect(shownBodies()).toEqual([]);
      expect(emptyState()).toHaveTextContent('No bodies match these filters.');
      await fireEvent.click(
        within(emptyState()!).getByRole('button', { name: 'Show every body' }),
      );
      expect(shownBodies()).toHaveLength(tree.length);
      expect(viewKey()).toHaveAccessibleName('View');
    },
    HEAVY,
  );

  it(
    'hides the bodies with no builds, keeping a body whose moon has one, and remembers it',
    async () => {
      render(SystemPane, props());
      await openFilter();
      await fireEvent.click(tickBox('Hide empty bodies'));
      expect(localStorage.getItem(HIDE_EMPTY)).toBe('yes');
      const built = new Set(real.sites.map((site) => site.body_ref));
      // A body stays when it, or a body under it in the tree, has a build.
      const expected = tree
        .filter((location, at) => {
          if (built.has(location.body_ref)) return true;
          for (
            let next = at + 1;
            next < tree.length && tree[next].depth > location.depth;
            next++
          )
            if (built.has(tree[next].body_ref)) return true;
          return false;
        })
        .map((location) => location.body_ref);
      expect(shownBodies()).toEqual(expected);
      expect(expected.length).toBeLessThan(tree.length);
      // Planet 14 has no build, but its moon 14 b has: it stays, as the
      // moon's parent, and the tree keeps its shape. Its moon 14 a has none.
      const name = (short: string) =>
        tree.find(
          (location) => location.name === `${real.system_name} ${short}`,
        )!.body_ref;
      expect(built.has(name('14'))).toBe(false);
      expect(shownBodies()).toContain(name('14'));
      expect(shownBodies()).toContain(name('14 b'));
      expect(shownBodies()).not.toContain(name('14 a'));
      expect(bodyRow(name('14 b'))).toHaveClass('child');
      expect(viewKey()).toHaveAccessibleName('View, 1 filter');
      cleanup();

      render(SystemPane, props());
      expect(shownBodies()).toEqual(expected);
      // It is said before anything is opened.
      expect(viewKey()).toHaveAccessibleName('View, 1 filter');
      const panel = await openFilter();
      expect(
        within(panel).getByRole('checkbox', { name: 'Hide empty bodies' }),
      ).toBeChecked();
      await fireEvent.click(tickBox('Hide empty bodies'));
      expect(localStorage.getItem(HIDE_EMPTY)).toBe('no');
      expect(shownBodies()).toHaveLength(tree.length);
    },
    HEAVY,
  );

  it(
    'with a feature ticked too, hides the matching bodies that have no builds',
    async () => {
      render(SystemPane, props());
      const before = unfilteredMarks();
      await openFilter();
      await fireEvent.click(tickBox('Hide empty bodies'));
      await fireEvent.click(tickBox('Rings'));
      const built = new Set(real.sites.map((site) => site.body_ref));
      expect(shownBodies()).toEqual(
        tree
          .map((location) => location.body_ref)
          .filter(
            (ref) => built.has(ref) && before.get(ref)!.some(MARKS.Rings),
          ),
      );
    },
    HEAVY,
  );

  it(
    'says there are no builds yet when hiding the empty bodies leaves none',
    async () => {
      localStorage.setItem(HIDE_EMPTY, 'yes');
      render(SystemPane, props({ model: plan([]) }));
      expect(shownBodies()).toEqual([]);
      expect(emptyState()).toHaveTextContent(
        'There are no builds in this system yet.',
      );
      expect(emptyState()).toHaveTextContent(
        'Untick "Hide empty bodies" to see every body.',
      );
      await fireEvent.click(
        within(emptyState()!).getByRole('button', { name: 'Show every body' }),
      );
      expect(shownBodies()).toHaveLength(tree.length);
      expect(localStorage.getItem(HIDE_EMPTY)).toBe('no');
    },
    HEAVY,
  );

  it(
    "closes a body's choices when a filter hides the body",
    async () => {
      render(SystemPane, props());
      const star = tree[0];
      expect(marks(star.body_ref)).not.toContain('Landable');
      await fireEvent.click(
        screen.getByRole('button', { name: `Add a build on ${star.name}` }),
      );
      expect(screen.getByRole('dialog')).toBeVisible();
      await openFilter();
      await fireEvent.click(tickBox('Landable'));
      expect(shownBodies()).not.toContain(star.body_ref);
      expect(screen.queryByRole('dialog')).toBeNull();
    },
    HEAVY,
  );

  it(
    'brings a body into view when the page asks for it: the body list, and no filter that hides it',
    async () => {
      const { component } = render(SystemPane, props());
      const star = tree[0].body_ref;
      await openFilter();
      await fireEvent.click(tickBox('Landable'));
      await fireEvent.click(tickBox('Hide empty bodies'));
      await fireEvent.click(viewButton('Table'));
      component.showBody(star);
      await Promise.resolve();
      await vi.waitFor(() => expect(shownBodies()).toContain(star));
      expect(viewButton('Bodies')).toHaveAttribute('aria-pressed', 'true');
      // The features were lifted; the star has builds, so hiding the empty
      // bodies can stay.
      expect(localStorage.getItem(HIDE_EMPTY)).toBe('yes');
      // A body with no builds is shown too: hiding the empty bodies goes.
      const empty = tree.find(
        (location) =>
          !real.sites.some((site) => site.body_ref === location.body_ref) &&
          !shownBodies().includes(location.body_ref),
      )!.body_ref;
      component.showBody(empty);
      await vi.waitFor(() => expect(shownBodies()).toContain(empty));
      expect(localStorage.getItem(HIDE_EMPTY)).toBe('no');
      expect(shownBodies()).toHaveLength(tree.length);
    },
    HEAVY,
  );

  it(
    'has no automated accessibility violations with the filter open',
    async () => {
      const { container } = render(SystemPane, props());
      await openFilter();
      await fireEvent.click(tickBox('Volcanism'));
      const result = await axe.run(container, {
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(result.violations).toEqual([]);
    },
    HEAVY,
  );
});
