import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanBodiesV1, PlanFacilityV1 } from '$lib/api';
import { planOf } from '$lib/system-map/recorded-systems';
import real from './__fixtures__/plan-propose-real.json';
import { classedPlan } from './__fixtures__/recorded-classes';
import { bodyLook } from './body-colours';
import { buildBodyTree, flattenBodyTree } from './locations';
import type { PlannerSite } from './model';
import SystemSchematic from './SystemSchematic.svelte';
import { buildSchematic, type SchematicItem } from './schematic';

const STORED = 'ed-finder:plan-schematic:v1';

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function item(overrides: Partial<SchematicItem>): SchematicItem {
  return {
    body_ref: '1',
    name: 'Tavgi',
    kind: 'body',
    radius_km: 3000,
    ringed: false,
    moons: 0,
    builds: 0,
    marker: null,
    primary: false,
    ...overrides,
  };
}

const items: SchematicItem[] = [
  item({ body_ref: 'star', name: 'Tavgi', kind: 'star', radius_km: 400000 }),
  item({
    body_ref: '1',
    name: 'Tavgi 1',
    builds: 1,
    marker: 'Primary Port',
    primary: true,
    moons: 2,
  }),
  item({ body_ref: '2', name: 'Tavgi 2', builds: 2, marker: '2 builds' }),
  item({ body_ref: 'belt:1', name: 'Tavgi A Belt', kind: 'belt' }),
];

describe('SystemSchematic', () => {
  it('is one labelled row that says it is not to scale, with a button for each body that names its builds', () => {
    render(SystemSchematic, { items });
    const drawing = screen.getByRole('toolbar');
    expect(drawing).toHaveAccessibleName(
      'System drawing, not to scale: choose a body for its card',
    );
    expect(
      within(drawing)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual([
      'Tavgi: no builds',
      'Tavgi 1, +2 moons: Primary Port',
      'Tavgi 2: 2 builds',
      'Tavgi A Belt: no builds',
    ]);
    expect(screen.getByText(/not to scale/)).toBeVisible();
    // A long system scrolls sideways: the keyboard reaches it with one Tab.
    expect(
      within(drawing)
        .getAllByRole('button')
        .map((button) => button.getAttribute('tabindex')),
    ).toEqual(['0', '-1', '-1', '-1']);
  });

  it('leaves the system name off each body on screen, as the body list does, and out of its spoken name, and keeps the full name for the tooltip', () => {
    const { container } = render(SystemSchematic, {
      items,
      systemName: 'Tavgi',
    });
    const names = [
      ...container.querySelectorAll<HTMLElement>('.schematic-name'),
    ];
    // The one main star has the system's own name: "Star" says which it is.
    expect(names.map((el) => el.textContent)).toEqual([
      'Star',
      '1',
      '2',
      'A Belt',
    ]);
    expect(names.map((el) => el.closest('button')!.title)).toEqual([
      'Tavgi',
      'Tavgi 1',
      'Tavgi 2',
      'Tavgi A Belt',
    ]);
    expect(
      screen
        .getAllByRole('button', { name: /: / })
        .map((button) =>
          button.getAttribute('aria-label')!.replace(/[,:].*$/, ''),
        ),
    ).toEqual(['Star', '1', '2', 'A Belt']);
  });

  it('draws every body in order, with a square for each build only where there are some', () => {
    const { container } = render(SystemSchematic, {
      items,
      builds: (ref: string) =>
        ({
          '1': [{ id: 'a', colour: '', status: 'complete', blocked: false }],
          '2': [
            { id: 'b', colour: '', status: 'planned', blocked: true },
            { id: 'c', colour: '', status: 'building', blocked: false },
          ],
        })[ref] ?? [],
    });
    const drawn = [
      ...container.querySelectorAll<HTMLElement>('[data-schematic-body]'),
    ];
    expect(drawn.map((el) => el.dataset.schematicBody)).toEqual([
      'star',
      '1',
      '2',
      'belt:1',
    ]);
    expect(
      drawn.map((el) =>
        [...el.querySelectorAll<HTMLElement>('[data-schematic-builds] i')].map(
          (square) =>
            square.classList.contains('blocked')
              ? 'blocked'
              : square.dataset.status,
        ),
      ),
    ).toEqual([[], ['complete'], ['blocked', 'building'], []]);
    // What is there, and how many moons, is said in words.
    expect(within(drawn[1]).getByRole('button')).toHaveAccessibleName(
      'Tavgi 1, +2 moons: Primary Port',
    );
  });

  it('highlights the selected body and nothing else', () => {
    const { container } = render(SystemSchematic, {
      items,
      selectedRef: '2',
    });
    const selected = container.querySelectorAll('.schematic-item.selected');
    expect(selected).toHaveLength(1);
    expect((selected[0] as HTMLElement).dataset.schematicBody).toBe('2');
  });

  it('says so when nothing is planned', () => {
    render(SystemSchematic, {
      items: [items[0], item({ body_ref: '1', name: 'Tavgi 1' })],
    });
    expect(
      screen
        .getAllByRole('button', { name: /: no builds$/ })
        .map((button) => button.getAttribute('aria-label')),
    ).toEqual(['Tavgi: no builds', 'Tavgi 1: no builds']);
  });
});

// The drawing of a real system with its real 50-site plan, as System layout
// draws it (plan-propose-real.json; its `source` says how it was made).
describe('the drawing of a real system', () => {
  const tree = flattenBodyTree(
    buildBodyTree(real.bodies as unknown as PlanBodiesV1),
  );
  const drawn = buildSchematic(
    tree,
    real.sites as PlannerSite[],
    real.facilities as PlanFacilityV1[],
  );
  const props = (extra: Record<string, unknown> = {}) => ({
    items: drawn,
    systemName: real.system_name,
    onselect: vi.fn(),
    ...extra,
  });
  function toggle() {
    return screen.getByRole('button', { name: 'System drawing' });
  }
  function wideOrPhone(wide: boolean) {
    const media = Object.assign(new EventTarget(), {
      matches: wide,
      media: '(min-width: 641px)',
    });
    const matchMedia = vi.fn().mockReturnValue(media);
    vi.stubGlobal('matchMedia', matchMedia);
    return matchMedia;
  }

  it('is shown on a wide screen, folds away when asked, and stays as this browser left it', async () => {
    wideOrPhone(true);
    render(SystemSchematic, props());
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    const drawing = screen.getByRole('toolbar');
    expect(toggle()).toHaveAttribute('aria-controls', drawing.id);
    expect(within(drawing).getAllByRole('button')).toHaveLength(drawn.length);

    await fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(screen.queryByText(/not to scale/)).toBeNull();
    expect(localStorage.getItem(STORED)).toBe('hidden');
    cleanup();

    // Opened again later: still folded.
    render(SystemSchematic, props());
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('toolbar')).toBeNull();
    await fireEvent.click(toggle());
    expect(screen.getByRole('toolbar')).toBeVisible();
    expect(localStorage.getItem(STORED)).toBe('shown');
  });

  it('starts folded on a phone, where it would push the bodies down, until this browser chooses', async () => {
    const matchMedia = wideOrPhone(false);
    render(SystemSchematic, props());
    expect(matchMedia).toHaveBeenCalledWith('(min-width: 641px)');
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('toolbar')).toBeNull();
    expect(localStorage.getItem(STORED)).toBeNull();
    await fireEvent.click(toggle());
    expect(screen.getByRole('toolbar')).toBeVisible();
    cleanup();
    // Once chosen, the choice holds on a phone too.
    render(SystemSchematic, props());
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
  });

  it('says which body was chosen, by a click or from the keyboard, with one Tab stop for the drawing', async () => {
    const onselect = vi.fn();
    render(
      SystemSchematic,
      props({ onselect, selectedRef: drawn[3].body_ref }),
    );
    const bodies = within(screen.getByRole('toolbar')).getAllByRole('button');
    // The Tab stop is on the chosen body, which the drawing marks.
    expect(bodies.filter((body) => body.tabIndex === 0)).toEqual([bodies[3]]);
    expect(bodies[3]).toHaveAttribute('aria-current', 'true');
    expect(bodies.filter((body) => body.hasAttribute('aria-current'))).toEqual([
      bodies[3],
    ]);

    await fireEvent.click(bodies[1]);
    expect(onselect).toHaveBeenLastCalledWith(drawn[1].body_ref);

    bodies[3].focus();
    await fireEvent.keyDown(bodies[3], { key: 'ArrowRight' });
    expect(bodies[4]).toHaveFocus();
    expect(bodies[4]).toHaveAttribute('tabindex', '0');
    expect(bodies[3]).toHaveAttribute('tabindex', '-1');
    await fireEvent.keyDown(bodies[4], { key: 'End' });
    expect(bodies.at(-1)).toHaveFocus();
    await fireEvent.keyDown(bodies.at(-1)!, { key: 'Home' });
    expect(bodies[0]).toHaveFocus();
    await fireEvent.keyDown(bodies[0], { key: 'ArrowLeft' });
    expect(bodies[0]).toHaveFocus();
    await fireEvent.keyDown(bodies[0], { key: 'Enter' });
    expect(bodies[0]).toHaveFocus();
    expect(onselect).toHaveBeenCalledOnce();
  });

  it('names a lone build the way the picker does: "Military outpost", not "Military"', () => {
    // Two of the plan's real sites: the Primary Port (step 1), and the
    // Military facility on the main star (step 3). The catalogue has three
    // facilities called "Military".
    const sites = (real.sites as PlannerSite[]).filter((site) =>
      ['site-01', 'site-03'].includes(site.site_id),
    );
    render(SystemSchematic, {
      items: buildSchematic(tree, sites, real.facilities as PlanFacilityV1[]),
      systemName: real.system_name,
    });
    expect(
      screen.getByRole('button', {
        name: 'Star: Military outpost',
      }),
    ).toBeVisible();
  });

  it('has no automated accessibility violations, open and folded', async () => {
    const { container } = render(SystemSchematic, props());
    let result = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
    await fireEvent.click(toggle());
    result = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });
});

describe('SystemSchematic, each body in the colour of its type', () => {
  // Maia as the live site's builder answered for it (recorded-systems.ts):
  // a B star, a black hole, brown dwarfs, a red dwarf and planets.
  const maia = planOf('maia')!;
  const tree = flattenBodyTree(buildBodyTree(maia));
  const drawn = buildSchematic(tree, [], real.facilities as PlanFacilityV1[]);
  const looks = new Map(
    tree.map((location) => [location.body_ref, bodyLook(location)]),
  );

  it('colours each drawn body as the body list does, names its type, and draws a black hole dark and every star as a star', () => {
    render(SystemSchematic, {
      items: drawn,
      systemName: 'Maia',
      looks: (ref: string) => looks.get(ref) ?? null,
    });
    const seen = new Set<string>();
    for (const item of drawn) {
      const look = looks.get(item.body_ref)!;
      const cell = document.querySelector<HTMLElement>(
        `[data-schematic-body="${CSS.escape(item.body_ref)}"]`,
      )!;
      const disc = cell.querySelector<HTMLElement>('.schematic-disc')!;
      expect(disc.style.getPropertyValue('--body-colour')).toBe(
        look.colour ?? '',
      );
      expect(disc.classList.contains('star')).toBe(look.star);
      expect(disc.classList.contains('dark')).toBe(look.dark);
      const button = within(cell).getByRole('button');
      expect(button).toHaveAttribute('title', `${item.name}, ${look.words}`);
      // Its spoken name begins with the one under it: "Star A".
      const under = cell.querySelector('.schematic-name')!.textContent;
      expect(button.getAttribute('aria-label')).toMatch(
        new RegExp(`^${under}, ${look.words}[,:]`),
      );
      seen.add(look.words);
    }
    // The stars Plan tells apart, each in its own colour.
    expect(seen).toContain('Black hole');
    expect(seen).toContain('Brown dwarf');
    expect(seen).toContain('Star');
    const colours = drawn
      .map((item) => looks.get(item.body_ref)!)
      .filter((look) => look.star)
      .map((look) => look.colour);
    expect(new Set(colours).size).toBeGreaterThanOrEqual(3);
  });

  it('keeps the name and title as they were when it is given no colours', () => {
    render(SystemSchematic, { items: drawn });
    const first = screen.getAllByRole('button', { name: /: no builds$/ })[0];
    expect(first).toHaveAttribute('title', drawn[0].name);
    expect(
      document
        .querySelector<HTMLElement>('.schematic-disc')!
        .style.getPropertyValue('--body-colour'),
    ).toBe('');
  });

  it('has no automated accessibility violations with the colours drawn', async () => {
    const { container } = render(SystemSchematic, {
      items: drawn,
      looks: (ref: string) => looks.get(ref) ?? null,
    });
    const result = await axe.run(container);
    expect(result.violations).toEqual([]);
  });

  it('draws each star and gas giant in the colour of its class, and names the class, where Plan’s answer gives it', async () => {
    // Maia again, with each body's class as Plan's answer now sends it.
    const classed = flattenBodyTree(buildBodyTree(classedPlan('maia')));
    const classedLooks = new Map(
      classed.map((location) => [location.body_ref, bodyLook(location)]),
    );
    const { container } = render(SystemSchematic, {
      items: drawn,
      systemName: 'Maia',
      looks: (ref: string) => classedLooks.get(ref) ?? null,
    });
    const starColours = new Set<string>();
    const words = new Set<string>();
    for (const item of drawn) {
      const look = classedLooks.get(item.body_ref)!;
      const cell = document.querySelector<HTMLElement>(
        `[data-schematic-body="${CSS.escape(item.body_ref)}"]`,
      )!;
      const disc = cell.querySelector<HTMLElement>('.schematic-disc')!;
      expect(disc.style.getPropertyValue('--body-colour')).toBe(
        look.colour ?? '',
      );
      if (look.bodyClass)
        expect(disc).toHaveAttribute('data-body-class', look.bodyClass);
      else expect(disc).not.toHaveAttribute('data-body-class');
      expect(within(cell).getByRole('button')).toHaveAttribute(
        'title',
        `${item.name}, ${look.words}`,
      );
      if (look.star) starColours.add(look.colour!);
      words.add(look.words);
    }
    expect(words).toContain('B-type star (blue-white)');
    expect(words).toContain('Y-type brown dwarf');
    expect(words).toContain('Black hole');
    // Without the class, Plan told three kinds of star apart; with it, more.
    const before = new Set(
      drawn
        .map((item) => looks.get(item.body_ref)!)
        .filter((look) => look.star)
        .map((look) => look.colour),
    );
    expect(starColours.size).toBeGreaterThan(before.size);
    const result = await axe.run(container);
    expect(result.violations).toEqual([]);
  });
});
