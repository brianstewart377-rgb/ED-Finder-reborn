// How System layout is laid out and marked, with a real system, its real
// 50-site plan and Plan's own check of that plan (each fixture's `source`
// says how it was made): the names on the tiles, the Bodies / Table switch,
// each body's line and box, one mark for one meaning and the key to them,
// and the drawing of the system. Widths are checked by the plan journeys.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanBodiesV1, PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import { economyWords } from './economy-presentation';
import { facilityShortName } from './facility-names';
import { buildBodyTree, flattenBodyTree } from './locations';
import type { PlannerModel, PlannerSite } from './model';
import { resultLabel } from './presentation';
import { STATUS_LABELS } from './site-card';
import MarksKey from './MarksKey.svelte';
import SystemPane from './SystemPane.svelte';

vi.mock('./preview', () => ({
  // The choices' cost previews are not what is tested here.
  evaluatePlanPreview: vi.fn(() => new Promise(() => {})),
}));

const bodies = real.bodies as unknown as PlanBodiesV1;
const facilities = real.facilities as PlanFacilityV1[];
const sites = real.sites as PlannerSite[];
const answer = evaluated.answer as unknown as PlanEvaluationV1;
const tree = flattenBodyTree(buildBodyTree(bodies));
// Whole real plans: the default five seconds is too short on CI.
const HEAVY = 20_000;

function plan(): PlannerModel {
  return {
    system_id64: bodies.system_id64,
    sites: structuredClone(sites),
    slots: structuredClone(real.slots),
  };
}

function props(extra: Record<string, unknown> = {}) {
  return {
    bodies,
    model: plan(),
    systemName: real.system_name,
    facilities,
    evaluation: answer,
    selectedBody: null,
    stale: false,
    onselectbody: vi.fn(),
    onopenbody: vi.fn(),
    onselectsite: vi.fn(),
    onslot: vi.fn(),
    onadd: vi.fn(),
    onupdate: vi.fn(),
    onremove: vi.fn(),
    ...extra,
  };
}

function tile(id: string): HTMLElement {
  return document.querySelector<HTMLElement>(`[data-plan-tile="${id}"]`)!;
}
function bodyRow(ref: string): HTMLElement {
  return document.querySelector<HTMLElement>(`[data-plan-body="${ref}"]`)!;
}
function viewButton(name: 'Bodies' | 'Line' | 'Table') {
  return within(
    screen.getByRole('group', { name: 'Show the system as' }),
  ).getByRole('button', { name });
}
/** A drawn mark, as the browser has it: the same drawing is the same mark. */
function drawing(svg: Element | null | undefined): string {
  expect(svg?.tagName.toLowerCase()).toBe('svg');
  return svg!.innerHTML.replace(/<!---->/g, '').trim();
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('names on the tiles', () => {
  it(
    'calls each facility what the picker calls it, so "Military" says which',
    () => {
      render(SystemPane, props());
      // Steps 2 and 3, on the main star: one of three "Scientific" and one
      // of three "Military" facilities in the catalogue.
      for (const id of ['site-02', 'site-03']) {
        const site = sites.find((item) => item.site_id === id)!;
        const facility = facilities.find(
          (item) => item.id === site.facility_id,
        )!;
        // The tile's own mark says that it is in orbit.
        const name = facilityShortName(facility, facilities);
        expect(name).not.toBe(facility.name);
        expect(tile(id).querySelector('.site-name')).toHaveTextContent(
          new RegExp(`^${name}$`),
        );
        expect(tile(id)).toHaveAccessibleName(
          expect.stringContaining(`, ${name}, `),
        );
      }
      expect(tile('site-03').querySelector('.site-name')).toHaveTextContent(
        'Military outpost',
      );
    },
    HEAVY,
  );
});

describe('a site’s layout on its tile', () => {
  // Steps 4 and 6 as Raven's record of the system has them
  // (raven-system-real.json): a quad_truss Coriolis and a silenus Refinery,
  // the Refinery given a name.
  const withLayouts = (): PlannerModel => {
    const model = plan();
    model.sites[3] = { ...model.sites[3], layout: 'quad_truss' };
    model.sites[5] = {
      ...model.sites[5],
      layout: 'silenus',
      name: 'Kilo Echo',
    };
    return model;
  };

  it(
    'is in the tile’s title and name, after the facility, but not in its text',
    () => {
      render(SystemPane, props({ model: withLayouts() }));
      expect(tile('site-04')).toHaveAttribute(
        'title',
        expect.stringContaining(', Coriolis (Quad truss), '),
      );
      expect(tile('site-04')).toHaveAccessibleName(
        expect.stringContaining(', Coriolis (Quad truss), '),
      );
      expect(tile('site-04').querySelector('.site-name')).toHaveTextContent(
        /^Coriolis$/,
      );
      expect(tile('site-06')).toHaveAttribute(
        'title',
        expect.stringContaining(', Kilo Echo, Refinery hub (Silenus), '),
      );
      const type = tile('site-06').querySelector('.site-type')!;
      expect(type).toHaveTextContent(/^Refinery hub$/);
      expect(type).toHaveAttribute('title', 'Refinery hub (Silenus)');
      // A tile with no layout chosen is as it was.
      expect(tile('site-05')).toHaveAttribute(
        'title',
        expect.stringContaining(', Commercial outpost, '),
      );
    },
    HEAVY,
  );

  it(
    'is added with a build chosen in the picker, and said when it is added',
    async () => {
      const onadd = vi.fn();
      render(SystemPane, props({ onadd }));
      // The body of step 4, a Coriolis.
      const ref = sites[3].body_ref!;
      const name = tree.find((location) => location.body_ref === ref)!.name;
      await fireEvent.click(
        screen.getByRole('button', { name: `Add a build on ${name}` }),
      );
      await fireEvent.click(screen.getByRole('button', { name: 'Coriolis' }));
      const preview = screen.getByRole('region', { name: 'Preview: Coriolis' });
      await fireEvent.click(
        within(
          within(preview).getByRole('group', { name: 'Layout' }),
        ).getByRole('button', { name: 'Dual truss' }),
      );
      await fireEvent.click(
        screen.getByRole('button', { name: 'Add to plan' }),
      );
      expect(onadd).toHaveBeenCalledExactlyOnceWith(
        facilities.find((item) => item.id === 'coriolis_station'),
        ref,
        'dual_truss',
      );
      expect(screen.getByRole('status')).toHaveTextContent(
        'Coriolis (Dual truss) added to plan on body 7.',
      );
    },
    HEAVY,
  );
});

describe('the Bodies / Table switch', () => {
  it(
    'stays straight after the heading in both views, with nothing before it that changes',
    async () => {
      render(SystemPane, props());
      const heading = screen.getByRole('heading', { level: 2, name: 'System' });
      const row = heading.parentElement!;
      const switchGroup = screen.getByRole('group', {
        name: 'Show the system as',
      });
      const before = [...row.children].slice(0, 2);
      expect(before).toEqual([heading, switchGroup]);
      // What only the bodies have comes after it.
      expect(switchGroup.nextElementSibling).toContainElement(
        screen.getByRole('checkbox', { name: 'Show names' }),
      );

      await fireEvent.click(viewButton('Table'));
      expect([...row.children]).toEqual([heading, switchGroup]);
      expect(viewButton('Table')).toHaveAttribute('aria-pressed', 'true');

      await fireEvent.click(viewButton('Bodies'));
      expect([...row.children].slice(0, 2)).toEqual([heading, switchGroup]);
    },
    HEAVY,
  );

  it(
    'has "Show names" the same small size as Charts beside it, as a tick box',
    () => {
      render(SystemPane, props());
      const names = screen.getByRole('checkbox', { name: 'Show names' });
      const charts = screen.getByRole('combobox', { name: /^Charts:/ });
      // Both are labels of the same kind in the same group.
      expect(names.closest('label')!.parentElement).toBe(
        charts.closest('label')!.parentElement,
      );
      expect(names.closest('label')).toHaveClass('names-choice');
      expect(
        screen.queryByRole('button', {
          name: /^(Names and types|Types only)$/,
        }),
      ).toBeNull();
    },
    HEAVY,
  );
});

describe("each body's line", () => {
  it(
    'puts a body with builds on one line with a box of its builds, and a body without on one short line',
    () => {
      render(SystemPane, props());
      const builtOn = new Set(sites.map((site) => site.body_ref));
      for (const location of tree) {
        const row = bodyRow(location.body_ref);
        const line = row.querySelector(':scope > .body-line')!;
        const parts = [...line.children];
        expect(parts[0]).toHaveClass('body-head');
        const [name, controls] = parts[0].children;
        expect(name).toHaveClass('compact-body-row');
        expect(controls).toHaveClass('body-controls');
        // The slot counts, then the "+" at the end, on every body alike.
        expect(controls.firstElementChild).toHaveClass('body-slots');
        expect(controls.lastElementChild).toHaveClass('add-build');
        const box = row.querySelector('[data-site-box]');
        if (builtOn.has(location.body_ref)) {
          expect(parts).toHaveLength(2);
          expect(parts[1]).toBe(box);
          expect(line).toHaveClass('has-sites');
          const here = sites.filter(
            (site) => site.body_ref === location.body_ref,
          );
          expect(box!.querySelectorAll('[data-plan-tile]')).toHaveLength(
            here.length,
          );
        } else {
          expect(parts).toHaveLength(1);
          expect(box).toBeNull();
          expect(line).not.toHaveClass('has-sites');
        }
        expect(row.querySelector('h3, h4')).toBeNull();
      }
    },
    HEAVY,
  );
});

describe('one mark for one meaning', () => {
  it(
    'draws Demolished as a struck-out circle, not the cross that is Blocked',
    () => {
      render(SystemPane, props());
      // Step 7 is demolished; step 48 is planned and blocked.
      const demolished = tile('site-07');
      const blocked = tile('site-48');
      expect(demolished).toHaveAccessibleName(/^Step 7, Demolished, /);
      expect(blocked).toHaveAccessibleName(/, Blocked$/);
      const statusMark = drawing(demolished.querySelector(':scope > svg'));
      const blockedMark = drawing(
        blocked.querySelector(':scope > svg:last-child'),
      );
      expect(statusMark).not.toBe(blockedMark);
      expect(statusMark).toContain('<circle');
    },
    HEAVY,
  );

  it(
    'marks a landable body with a drawn mark, not the "L" of a large pad, and a tier in words, not the "T2" of the points',
    () => {
      render(SystemPane, props());
      const landable = tree.find(
        (location) => location.body?.is_landable === true,
      )!;
      const mark = bodyRow(landable.body_ref).querySelector(
        '.body-feature[aria-label="Landable"]',
      )!;
      expect(mark).toHaveAccessibleName('Landable');
      expect(mark.textContent!.trim()).toBe('');
      expect(mark.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
      for (const row of document.querySelectorAll('.body-feature'))
        expect(row.textContent!.trim()).not.toBe('L');

      for (const site of sites) {
        const facility = facilities.find(
          (item) => item.id === site.facility_id,
        )!;
        expect(
          tile(site.site_id).querySelector('.tile-tier'),
        ).toHaveTextContent(new RegExp(`^Tier ${facility.tier}$`));
        expect(tile(site.site_id).querySelector('.plan-chip')).toBeNull();
      }
    },
    HEAVY,
  );

  it(
    'lists in "What the marks mean" every mark on the tiles, each drawn as on the tiles and said in the same words',
    async () => {
      render(SystemPane, props());
      render(MarksKey);
      const key = document.querySelector<HTMLElement>('.plan-key')!;
      const entries = [...key.querySelectorAll('dl > div')].map((entry) => ({
        mark: entry.querySelector('dt svg')
          ? drawing(entry.querySelector('dt svg'))
          : null,
        words: entry.querySelector('dd')!.textContent!.trim(),
      }));
      const said = (mark: string) =>
        entries.filter((entry) => entry.mark === mark).map((e) => e.words);

      // Each drawn mark in the key is there once, for one meaning.
      const drawn = entries.flatMap((entry) =>
        entry.mark ? [entry.mark] : [],
      );
      expect(new Set(drawn).size).toBe(drawn.length);

      const steps = new Map(answer.steps.map((step) => [step.site_id, step]));
      const seen = new Set<string>();
      for (const site of sites) {
        const line = tile(site.site_id);
        // The ring or the globe.
        const kind = drawing(line.querySelector('.tile-kind svg'));
        expect(said(kind)).toEqual([
          expect.stringMatching(
            site.slot_kind === 'surface'
              ? /^A surface build: /
              : /^An orbital build: /,
          ),
        ]);
        // How far along it is.
        const status = drawing(line.querySelector(':scope > svg'));
        // Its word, and how its name looks at that status.
        expect(said(status)).toHaveLength(1);
        expect(said(status)[0]).toMatch(
          new RegExp(`^${STATUS_LABELS[site.status]}(: its name |$)`),
        );
        seen.add(site.status);
        // Plan's check, on a planned build.
        const step = steps.get(site.site_id)!;
        if (site.status === 'planned') {
          const result = drawing(line.querySelector(':scope > svg:last-child'));
          expect(said(result)).toHaveLength(1);
          expect(said(result)[0]).toMatch(
            new RegExp(`^${resultLabel[step.result]}, on a planned build\\.`),
          );
          seen.add(step.result);
        }
        // Its economy's colour, with the economy's name.
        const square = line.querySelector<HTMLElement>('.economy-square');
        if (square) {
          const name = economyWords(square.dataset.economy!);
          const colour = square.style.getPropertyValue('--economy-colour');
          const listed = [
            ...key.querySelectorAll<HTMLElement>('.key-colours li'),
          ].find((item) => item.textContent!.includes(name));
          expect(listed, name).toBeDefined();
          expect(
            listed!
              .querySelector<HTMLElement>('.key-square')!
              .style.getPropertyValue('--economy-colour'),
          ).toBe(colour);
        }
      }
      // The real plan has builds of every status, and blocked and OK steps.
      expect([...seen].sort()).toEqual([
        'BLOCKED',
        'OK',
        'building',
        'complete',
        'demolished',
        'planned',
      ]);
      const words = entries.map((entry) => entry.words);
      for (const text of [
        'Its step in the build order',
        'The Primary Port: the first step',
        "The facility's tier: 1, 2 or 3",
        'Landable',
        'Add a build on that body',
      ])
        expect(words).toContain(text);
    },
    HEAVY,
  );
});

describe('the drawing of the system', () => {
  it(
    "opens a body's card from the drawing, as its name in the list does, and marks a moon's planet",
    async () => {
      const given = props();
      const { rerender } = render(SystemPane, given);
      const toolbar = screen.getByRole('toolbar', { name: /^System drawing/ });
      const planet = tree.find(
        (location) =>
          location.depth === 1 &&
          tree.some((moon) => moon.parent_ref === location.body_ref),
      )!;
      const moon = tree.find((item) => item.parent_ref === planet.body_ref)!;
      // Its name, its type in the body card's words (body 10 is a gas
      // giant), and its moons.
      expect(planet.name).toBe(`${real.system_name} 10`);
      const button = within(toolbar).getByRole('button', {
        name: new RegExp(`^${planet.name}, Gas giant, \\+\\d+ moons?: `),
      });
      await fireEvent.click(button);
      expect(given.onopenbody).toHaveBeenCalledExactlyOnceWith(planet.body_ref);
      expect(given.onselectbody).not.toHaveBeenCalled();

      // A moon chosen in the list: its planet is the one marked.
      await rerender({ selectedBody: moon.body_ref });
      expect(button).toHaveAttribute('aria-current', 'true');
      expect(
        within(toolbar)
          .getAllByRole('button')
          .filter((item) => item.hasAttribute('aria-current')),
      ).toEqual([button]);
    },
    HEAVY,
  );

  it(
    'brings back a body a filter hides before opening its card',
    async () => {
      localStorage.setItem('ed-finder:plan-hide-empty-bodies:v1', 'yes');
      const given = props();
      render(SystemPane, given);
      const empty = tree.find(
        (location) =>
          location.depth === 1 &&
          !sites.some((site) => site.body_ref === location.body_ref) &&
          !tree.some((moon) => moon.parent_ref === location.body_ref),
      )!;
      expect(bodyRow(empty.body_ref)).toBeNull();
      await fireEvent.click(
        within(screen.getByRole('toolbar')).getByRole('button', {
          // Body 1, a high metal content world.
          name: `${empty.name}, High metal content world: no builds`,
        }),
      );
      expect(bodyRow(empty.body_ref)).not.toBeNull();
      expect(given.onopenbody).toHaveBeenCalledExactlyOnceWith(empty.body_ref);
    },
    HEAVY,
  );

  it(
    'has no automated accessibility violations with the key open and the drawing shown',
    async () => {
      const { container } = render(SystemPane, props());
      const key = render(MarksKey);
      for (const part of [container, key.container]) {
        const result = await axe.run(part, {
          rules: { 'color-contrast': { enabled: false } },
        });
        expect(result.violations).toEqual([]);
      }
    },
    HEAVY,
  );
});
