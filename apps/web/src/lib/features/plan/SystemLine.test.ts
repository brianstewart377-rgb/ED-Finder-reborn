// System layout as planets on a line, with a real system of 52 bodies, its
// real 50-site plan and Plan's own check of that plan (each fixture's
// `source` says how it was made). How it is laid out in a browser, and that
// a phone does not scroll sideways, is measured by the plan journeys.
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
import { buildBodyTree, flattenBodyTree } from './locations';
import type { PlannerSite } from './model';
import SystemPane from './SystemPane.svelte';

vi.mock('./preview', () => ({
  // The choices' cost previews are not what is tested here.
  evaluatePlanPreview: vi.fn(() => new Promise(() => {})),
}));

const VIEW = 'ed-finder:plan-system-view:v1';
const bodies = real.bodies as unknown as PlanBodiesV1;
const sites = real.sites as PlannerSite[];
const tree = flattenBodyTree(buildBodyTree(bodies));
// Whole real plans: the default five seconds is too short on CI.
const HEAVY = 20_000;

function props(extra: Record<string, unknown> = {}) {
  return {
    bodies,
    model: {
      system_id64: bodies.system_id64,
      sites: structuredClone(sites),
      slots: structuredClone(real.slots),
    },
    systemName: real.system_name,
    facilities: real.facilities as PlanFacilityV1[],
    evaluation: evaluated.answer as unknown as PlanEvaluationV1,
    selectedBody: null,
    stale: false,
    onselectbody: vi.fn(),
    onopenbody: vi.fn(),
    onselectsite: vi.fn(),
    onslot: vi.fn(),
    onadd: vi.fn(),
    ...extra,
  };
}
const line = () => document.querySelector<HTMLElement>('[data-plan-line]')!;
const body = (ref: string) =>
  line().querySelector<HTMLElement>(`[data-plan-body="${ref}"]`)!;
const called = (short: string) =>
  tree.find((row) => row.name === `${real.system_name} ${short}`)!;
const viewButton = (name: string) =>
  within(screen.getByRole('group', { name: 'Show the system as' })).getByRole(
    'button',
    { name },
  );

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(VIEW, 'line');
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('Line', () => {
  it(
    'is one of the three views, and this browser remembers it',
    async () => {
      localStorage.clear();
      render(SystemPane, props());
      expect(line()).toBeNull();
      await fireEvent.click(viewButton('Line'));
      expect(viewButton('Line')).toHaveAttribute('aria-pressed', 'true');
      expect(localStorage.getItem(VIEW)).toBe('line');
      cleanup();
      render(SystemPane, props());
      expect(line()).not.toBeNull();
      // The drawing of the system belongs to Bodies: this view is one itself.
      expect(document.querySelector('[data-plan-schematic]')).toBeNull();
      await fireEvent.click(viewButton('Table'));
      expect(line()).toBeNull();
    },
    HEAVY,
  );

  it(
    'has every body and every build once, each moon under its planet',
    () => {
      render(SystemPane, props());
      expect(
        [...line().querySelectorAll<HTMLElement>('[data-plan-body]')].map(
          (item) => item.dataset.planBody,
        ),
      ).toEqual(tree.map((row) => row.body_ref));
      expect(line().querySelectorAll('[data-plan-tile]')).toHaveLength(
        sites.length,
      );
      const moons = within(body(called('14').body_ref)).getByRole('list', {
        name: 'Moons of 14',
      });
      expect(
        [...moons.querySelectorAll('.body-name')].map(
          (name) => name.textContent,
        ),
      ).toEqual(['14 a', '14 b', '14 c', '14 c a', '14 d', '14 e']);
    },
    HEAVY,
  );

  it(
    'stands the builds in orbit over their body, and hangs the ones on the ground under it',
    () => {
      render(SystemPane, props());
      const four = body(called('4').body_ref);
      const orbital = within(four).getByRole('list', {
        name: 'Orbital sites on 4',
      });
      const surface = within(four).getByRole('list', {
        name: 'Surface sites on 4',
      });
      const planet = four.querySelector('.orb')!;
      const after = Node.DOCUMENT_POSITION_FOLLOWING;
      expect(orbital.compareDocumentPosition(planet) & after).toBeTruthy();
      expect(planet.compareDocumentPosition(surface) & after).toBeTruthy();
      const here = sites.filter(
        (site) => site.body_ref === called('4').body_ref,
      );
      for (const [list, kind] of [
        [orbital, 'orbital'],
        [surface, 'surface'],
      ] as const)
        expect(
          [...list.querySelectorAll<HTMLElement>('[data-plan-tile]')].map(
            (tile) => tile.dataset.planTile,
          ),
        ).toEqual(
          here
            .filter((site) => site.slot_kind === kind)
            .map((site) => site.site_id),
        );
    },
    HEAVY,
  );

  it(
    'opens a body by its planet or its name, a build by its tile, and adds a build with +',
    async () => {
      const given = props();
      render(SystemPane, given);
      const { body_ref: ref, name } = called('10 a');
      await fireEvent.click(
        within(body(ref)).getByRole('button', { name: '10 a' }),
      );
      expect(given.onopenbody).toHaveBeenLastCalledWith(ref);
      const ten = called('10').body_ref;
      await fireEvent.click(body(ten).querySelector('.orb')!);
      expect(given.onopenbody).toHaveBeenLastCalledWith(ten);
      await fireEvent.click(
        line().querySelector('[data-plan-tile="site-31"]')!,
      );
      expect(given.onselectsite).toHaveBeenCalledExactlyOnceWith('site-31');
      await fireEvent.click(
        screen.getByRole('button', { name: `Add a build on ${name}` }),
      );
      expect(screen.getByRole('dialog')).toHaveAccessibleName(
        'Add a facility on body 10 a',
      );
    },
    HEAVY,
  );

  it(
    'gives the keyboard one stop for each body’s name, not a second for its planet',
    () => {
      render(SystemPane, props());
      for (const orb of line().querySelectorAll<HTMLElement>('.orb')) {
        expect(orb).toHaveAttribute('tabindex', '-1');
        expect(orb).toHaveAttribute('aria-hidden', 'true');
      }
      for (const button of line().querySelectorAll<HTMLButtonElement>(
        '.body-name, .plan-tile, .add-build',
      ))
        expect(button.tabIndex).toBe(0);
      // Each body's type is said in words beside its name.
      expect(body(called('10').body_ref)).toHaveTextContent(/Gas giant/);
    },
    HEAVY,
  );

  it(
    'keeps the filters, the names and the charts',
    async () => {
      const given = props();
      given.model.sites[3].name = 'Kilo Echo';
      render(SystemPane, given);
      expect(line()).toHaveTextContent('Kilo Echo');
      await fireEvent.click(
        screen.getByRole('checkbox', { name: 'Show names' }),
      );
      expect(line()).not.toHaveTextContent('Kilo Echo');
      expect(line().querySelectorAll('.economy-chart').length).toBeGreaterThan(
        5,
      );
      await fireEvent.change(
        screen.getByRole('combobox', { name: /^Charts/ }),
        { target: { value: 'none' } },
      );
      expect(line().querySelectorAll('.economy-chart')).toHaveLength(0);
      await fireEvent.click(
        screen.getByRole('button', { name: 'Filter bodies' }),
      );
      await fireEvent.click(screen.getByRole('checkbox', { name: 'Rings' }));
      expect(
        [...line().querySelectorAll('.body-name')].map(
          (name) => name.textContent,
        ),
      ).toEqual(
        tree
          .filter((row) => row.body?.has_rings)
          .map((row) => row.name.slice(real.system_name.length + 1)),
      );
    },
    HEAVY,
  );

  it(
    'stays when the page points at a body, which it shows by lifting the filter that hides it',
    async () => {
      const { component } = render(SystemPane, props());
      const star = tree[0].body_ref;
      await fireEvent.click(
        screen.getByRole('button', { name: 'Filter bodies' }),
      );
      await fireEvent.click(screen.getByRole('checkbox', { name: 'Rings' }));
      expect(body(star)).toBeNull();
      component.showBody(star);
      await vi.waitFor(() => expect(body(star)).not.toBeNull());
      expect(localStorage.getItem(VIEW)).toBe('line');
    },
    HEAVY,
  );

  it(
    'has no automated accessibility violations',
    async () => {
      const { container } = render(SystemPane, props());
      const result = await axe.run(container, {
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(result.violations).toEqual([]);
    },
    HEAVY,
  );
});
