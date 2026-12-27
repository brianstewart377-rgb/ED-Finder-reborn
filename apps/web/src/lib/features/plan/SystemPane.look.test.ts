// What the second review of the Plan page asked of System layout, with a
// real system, its real 50-site plan and Plan's own check of that plan (each
// fixture's `source` says how it was made):
// - the row of Show names, Charts and Filter bodies wraps rather than
//   scrolling sideways out of sight on a phone, and holds its hidden words;
// - a build's line says its status and kind in the page's own words;
// - a build's name shows how far along it is;
// - each body's circle is in the colour of its type, said in words, in the
//   body list, the drawing and the key.
// How wide the page is on a phone is measured by the plan journeys.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { parse, type AST } from 'svelte/compiler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanBodiesV1, PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import { classedPlan } from './__fixtures__/recorded-classes';
import {
  BODY_COLOURS,
  bodyKindWords,
  bodyLook,
  SHADE_COLOURS,
  SHADE_GROUPS,
  shadeWords,
  type BodyKind,
} from './body-colours';
import { buildBodyTree, flattenBodyTree } from './locations';
import type { PlannerModel, PlannerSite } from './model';
import { STATUS_LABELS } from './site-card';
import { ECONOMY_COLOURS } from './economy-presentation';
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

function props(extra: Record<string, unknown> = {}) {
  const model: PlannerModel = {
    system_id64: bodies.system_id64,
    sites: structuredClone(sites),
    slots: structuredClone(real.slots),
  };
  return {
    bodies,
    model,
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

// SystemPane's own styles, and those of a build's tile, as Svelte reads them.
function stylesOf(file: string) {
  const source = readFileSync(
    resolve(process.cwd(), `src/lib/features/plan/${file}`),
    'utf8',
  );
  return { source, styles: parse(source, { modern: true }).css! };
}
const { source, styles } = stylesOf('SystemPane.svelte');
const tileStyles = stylesOf('BuildTile.svelte');
/** The declarations of a rule at the top of the styles (not in a @media). */
function rule(selector: string, from = { source, styles }) {
  const found = from.styles.children.find(
    (node): node is AST.CSS.Rule =>
      node.type === 'Rule' &&
      from.source
        .slice(node.prelude.start, node.prelude.end)
        .replace(/\s+/g, ' ')
        .trim() === selector,
  );
  expect(found, selector).toBeDefined();
  return Object.fromEntries(
    found!.block.children.flatMap((node) =>
      node.type === 'Declaration' ? [[node.property, node.value]] : [],
    ),
  ) as Record<string, string>;
}
/** The same, of a build's tile. */
const tileRule = (selector: string) => rule(selector, tileStyles);
/** Every rule anywhere in the styles, @media and @container included. */
function everyRule(nodes = styles.children): AST.CSS.Rule[] {
  return nodes.flatMap((node) =>
    node.type === 'Rule'
      ? [node]
      : node.type === 'Atrule' && node.block
        ? everyRule(node.block.children as typeof styles.children)
        : [],
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('the row of controls after the Bodies / Table switch', () => {
  it('goes onto the next line where it is too narrow, rather than scrolling sideways out of sight', () => {
    // The heading's line wraps, and each control takes its own place in it
    // (the row is not a box of its own), so on a phone only what does not
    // fit beside the switch goes onto the next line.
    expect(rule('.system-heading')['flex-wrap']).toBe('wrap');
    expect(rule('.system-view-controls').display).toBe('contents');
    // Nothing anywhere makes the row a strip that scrolls sideways, or
    // stops it wrapping at some width.
    for (const found of everyRule()) {
      const selector = source.slice(found.prelude.start, found.prelude.end);
      if (!/\.system-(heading|view-controls)\b/.test(selector)) continue;
      for (const node of found.block.children) {
        if (node.type !== 'Declaration') continue;
        expect(`${selector} ${node.property}: ${node.value}`).not.toMatch(
          /overflow(-x)?: (auto|scroll)|flex-wrap: nowrap|white-space: nowrap/,
        );
      }
    }
  });

  it(
    'holds the words kept for screen readers, so a filter that is on cannot widen the page',
    async () => {
      // "Filter bodies, 1 on": the comma is only for screen readers, placed
      // out of the flow. The button it is in is the box it is placed from,
      // not a box far outside the row.
      expect(rule(':global(.plan-workspace) .filter-toggle').position).toBe(
        'relative',
      );
      render(SystemPane, props());
      const filter = screen.getByRole('button', { name: 'Filter bodies' });
      await fireEvent.click(filter);
      await fireEvent.click(
        screen.getByRole('checkbox', { name: 'Hide empty bodies' }),
      );
      expect(filter).toHaveAccessibleName('Filter bodies, 1 on');
      const hidden = filter.querySelector('.plan-sr-only')!;
      expect(hidden.textContent).toBe(',');
      expect(hidden.parentElement).toBe(filter);
      // Every control is in that one row: Show names, Charts and Filter.
      const controls = filter.closest('.system-view-controls')!;
      expect(controls).toContainElement(
        screen.getByRole('checkbox', { name: 'Show names' }),
      );
      expect(controls).toContainElement(
        screen.getByRole('combobox', { name: /^Charts/ }),
      );
    },
    HEAVY,
  );
});

describe('the controls stay in view while the bodies scroll', () => {
  it('keeps the heading, the switch, Charts and Filter bodies, and the filter’s choices, under the command bar', async () => {
    const stuck = rule('.system-controls');
    expect(stuck.position).toBe('sticky');
    expect(stuck.top).toBe('var(--plan-bar-height, 3.25rem)');
    expect(stuck.background).toBe('var(--panel)');
    // Under the command bar (20 in plan.css) and every pop-out (30 up).
    expect(Number(stuck['z-index'])).toBeLessThan(20);
    // What is brought into view stops below the bar and these controls.
    const padding = everyRule().find((found) =>
      source
        .slice(found.prelude.start, found.prelude.end)
        .includes('[data-system-controls]'),
    )!;
    const declared = source.slice(padding.block.start, padding.block.end);
    expect(declared).toMatch(/scroll-padding-top:/);
    expect(declared).toMatch(/--plan-bar-height/);
    expect(declared).toMatch(/--plan-system-controls-height/);

    render(SystemPane, { ...props(), onkey: vi.fn() });
    const controls = document.querySelector('[data-system-controls]')!;
    expect(controls).toContainElement(
      screen.getByRole('heading', { level: 2, name: 'System' }),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Filter bodies' }),
    );
    expect(controls).toContainElement(
      screen.getByRole('group', { name: 'Filter bodies' }),
    );
    // The way to the key is with them; the bodies scroll with the page.
    expect(controls).toContainElement(
      screen.getByRole('button', { name: 'What the marks mean' }),
    );
    expect(controls).not.toContainElement(
      document.querySelector('.plan-body-tree') as HTMLElement,
    );
  });

  it(
    'tells the page how tall the controls are while System layout is shown, and stops when it is hidden',
    async () => {
      const watched: Element[] = [];
      vi.stubGlobal(
        'ResizeObserver',
        class {
          observe(element: Element) {
            watched.push(element);
          }
          unobserve() {}
          disconnect() {}
        },
      );
      try {
        const root = document.documentElement;
        const { rerender } = render(SystemPane, props());
        expect(watched).toContain(
          document.querySelector('[data-system-controls]'),
        );
        expect(
          root.style.getPropertyValue('--plan-system-controls-height'),
        ).toMatch(/^\d+px$/);
        await rerender({ hidden: true });
        expect(
          root.style.getPropertyValue('--plan-system-controls-height'),
        ).toBe('');
      } finally {
        vi.unstubAllGlobals();
      }
    },
    HEAVY,
  );
});

describe('a build’s line, in the page’s own words', () => {
  it(
    'says each build’s status and whether it is orbital or surface as the card and the table do',
    () => {
      render(SystemPane, props());
      const seen = new Set<string>();
      for (const site of sites) {
        const line = tile(site.site_id);
        const spoken = line.getAttribute('aria-label')!;
        // Its words, in the order they stand on it, begin its spoken name.
        const shown = [
          '.site-name',
          '.tile-number',
          '.tile-state',
          '.site-type',
          '.tile-tier',
        ].flatMap(
          (part) =>
            line.querySelector(part)?.textContent?.replace('★', '').trim() ??
            [],
        );
        expect(spoken.startsWith(`${shown.join(', ')}, `), spoken).toBe(true);
        // The pop-up text says the rest the same way.
        for (const said of [
          spoken.split(', '),
          line.getAttribute('title')!.split(', '),
        ]) {
          expect(said).toContain(STATUS_LABELS[site.status]);
          expect(said).toContain(
            site.slot_kind === 'surface' ? 'Surface' : 'Orbital',
          );
          // Not the plan's own codes.
          for (const code of [
            'planned',
            'building',
            'complete',
            'demolished',
            'orbital',
            'surface',
          ])
            expect(said).not.toContain(code);
        }
        seen.add(STATUS_LABELS[site.status]);
      }
      expect([...seen].sort()).toEqual([
        'Being built',
        'Demolished',
        'Finished',
        'Planned',
      ]);
      // Step 13 is being built, on a moon.
      expect(tile('site-13')).toHaveAccessibleName(/, 13, Being built, /);
    },
    HEAVY,
  );

  it(
    'tells a build with no body where to choose one: its card, as there is no edit row here',
    async () => {
      const given = props();
      given.model.sites[40] = { ...given.model.sites[40], body_ref: null };
      render(SystemPane, given);
      expect(
        screen.getByText("Open a build's card and choose the body it is on."),
      ).toBeVisible();
      expect(screen.queryByText(/edit row/)).toBeNull();
    },
    HEAVY,
  );
});

describe('a build’s name shows how far along it is', () => {
  it(
    'marks each build’s line with its status, and keeps the status mark beside the name',
    () => {
      render(SystemPane, props());
      for (const site of sites) {
        const line = tile(site.site_id);
        expect(line).toHaveAttribute('data-status', site.status);
        // Colour is never the only sign: the drawn mark is still there.
        expect(line.querySelector(':scope > svg')).not.toBeNull();
      }
    },
    HEAVY,
  );

  it('sets planned names in italics in a quiet colour, builds being built in a warm one, demolished ones struck out, and finished ones as they are', () => {
    const planned = tileRule(".plan-tile[data-status='planned'] .site-name");
    expect(planned['font-style']).toBe('italic');
    expect(planned.color).toBe('var(--text-muted)');
    const building = tileRule(".plan-tile[data-status='building'] .site-name");
    expect(building.color).toBe('var(--warn)');
    expect(building['font-style']).toBeUndefined();
    const demolished = tileRule(
      ".plan-tile[data-status='demolished'] .site-name",
    );
    expect(demolished['text-decoration']).toBe('line-through');
    // Planned and being built look different from each other and from
    // finished; finished has no rule of its own.
    expect(planned.color).not.toBe(building.color);
    expect(
      tileStyles.styles.children.some(
        (found) =>
          found.type === 'Rule' &&
          /^\.plan-tile\[data-status='complete'\] \.site-name/.test(
            tileStyles.source.slice(found.prelude.start, found.prelude.end),
          ),
      ),
    ).toBe(false);
  });

  it(
    'says in "What the marks mean" how a build’s name looks at each status, drawn the same way',
    async () => {
      render(SystemPane, props());
      render(MarksKey);
      const key = document.querySelector<HTMLElement>('.plan-key')!;
      const words = [...key.querySelectorAll<HTMLElement>('.key-status')].map(
        (word) => [
          word.dataset.status,
          word.closest('dd')!.textContent!.trim(),
        ],
      );
      expect(words).toEqual([
        ['planned', 'Planned: its name in grey italics'],
        [
          'building',
          'Being built: its name in yellow, filled as far as it is built',
        ],
        ['complete', 'Finished'],
        ['demolished', 'Demolished: its name struck out'],
      ]);
      // The key's word looks as the name on a build's line does.
      const keySource = readFileSync(
        resolve(process.cwd(), 'src/lib/features/plan/MarksKey.svelte'),
        'utf8',
      );
      const keyStyles = parse(keySource, { modern: true }).css!;
      for (const status of ['planned', 'building', 'demolished']) {
        const found = keyStyles.children.find(
          (node): node is AST.CSS.Rule =>
            node.type === 'Rule' &&
            keySource.slice(node.prelude.start, node.prelude.end).trim() ===
              `.key-status[data-status='${status}']`,
        )!;
        const declared = Object.fromEntries(
          found.block.children.flatMap((node) =>
            node.type === 'Declaration' ? [[node.property, node.value]] : [],
          ),
        );
        expect(declared, status).toEqual(
          tileRule(`.plan-tile[data-status='${status}'] .site-name`),
        );
      }
    },
    HEAVY,
  );

  // Small text needs 4.5 to 1 (WCAG AA) on everything a build's tile can be
  // painted with, in both looks and in the colour of every economy. (A blocked
  // tile's stripes are --hazard, which tokens.test.ts holds to the same.)
  it.each(['steel', 'hud'] as const)(
    'keeps every word on a tile readable in the %s look, in every economy’s colour',
    (look) => {
      const ground = token('--build-ground', look);
      const share = (name: string) => parseFloat(raw(name, look)) / 100;
      const statusColour = (status: string) =>
        token(
          tileRule(
            `.plan-tile[data-status='${status}'] .site-name`,
          ).color!.match(/^var\((--[\w-]+)\)$/)![1],
          look,
        );
      const least: [string, string, string][] = [
        ['a planned name', statusColour('planned'), ground],
        ['a demolished name', statusColour('demolished'), ground],
        ['a planned line', token('--text-muted', look), ground],
        ['the words of one not finished', token('--text', look), ground],
        ['a name being built', statusColour('building'), ground],
      ];
      const colours = [
        ...Object.entries(ECONOMY_COLOURS),
        // A build that gives no economy.
        ['no economy', token('--text-muted', look)],
      ];
      for (const [economy, colour] of colours) {
        for (const tint of ['--build-tint', '--build-tint-low'])
          least.push([
            `a finished ${economy} build`,
            token('--build-text', look),
            mix(colour, ground, share(tint)),
          ]);
        const stripe = mix(colour, ground, share('--build-stripe'));
        least.push(
          [`${economy} being built`, statusColour('building'), stripe],
          [`${economy}'s line`, token('--text', look), stripe],
        );
      }
      for (const [what, ink, behind] of least)
        expect(contrast(ink, behind), what).toBeGreaterThanOrEqual(4.5);
    },
  );
});

describe('each body in the colour of its type', () => {
  it(
    'colours each body’s circle by its type, and says the type in words for a screen reader and in its pop-up text',
    () => {
      render(SystemPane, props());
      const kinds = new Set<string>();
      for (const location of tree) {
        const disc = bodyRow(location.body_ref).querySelector<HTMLElement>(
          '.body-disc',
        )!;
        if (location.kind === 'belt') {
          expect(disc).toHaveClass('belt');
          expect(disc).toHaveAccessibleName('Asteroid belt');
          expect(disc.style.getPropertyValue('--body-colour')).toBe('');
          continue;
        }
        const kind = location.body!.economy_kind! as BodyKind;
        kinds.add(kind);
        expect(disc).toHaveAttribute('role', 'img');
        expect(disc).toHaveAccessibleName(bodyKindWords(kind));
        expect(disc).toHaveAttribute('title', bodyKindWords(kind));
        expect(disc).toHaveAttribute('data-body-kind', kind);
        expect(disc.style.getPropertyValue('--body-colour')).toBe(
          BODY_COLOURS[kind],
        );
        expect(disc.classList.contains('star')).toBe(kind === 'other_star');
      }
      // This system: a star, high metal content worlds, water worlds, a
      // rocky ice body, gas giants and icy moons, each its own colour.
      expect([...kinds].sort()).toEqual([
        'gas_giant',
        'high_metal_content_world',
        'icy_body',
        'other_star',
        'rocky_ice_body',
        'water_world',
      ]);
      const colours = [...kinds].map((kind) => BODY_COLOURS[kind as BodyKind]);
      expect(new Set(colours).size).toBe(kinds.size);
      // The words are the body card's heading's: "Gas giant", "Icy body".
      const gasGiant = tree.find(
        (location) => location.name === `${real.system_name} 10`,
      )!;
      expect(
        bodyRow(gasGiant.body_ref).querySelector('.body-disc'),
      ).toHaveAccessibleName('Gas giant');
    },
    HEAVY,
  );

  it(
    'draws each body in the drawing in the same colour as in the list, with its type in its name and title',
    () => {
      render(SystemPane, props());
      const drawing = screen.getByRole('toolbar', { name: /^System drawing/ });
      const drawn = [
        ...drawing.querySelectorAll<HTMLElement>('[data-schematic-body]'),
      ];
      expect(drawn.length).toBeGreaterThan(10);
      for (const item of drawn) {
        const ref = item.dataset.schematicBody!;
        const location = tree.find((body) => body.body_ref === ref)!;
        const listed = bodyRow(ref).querySelector<HTMLElement>('.body-disc')!;
        const words = listed.getAttribute('aria-label')!;
        const disc = item.querySelector<HTMLElement>('.schematic-disc')!;
        expect(disc.style.getPropertyValue('--body-colour')).toBe(
          listed.style.getPropertyValue('--body-colour'),
        );
        const button = within(item).getByRole('button');
        expect(button).toHaveAttribute('title', `${location.name}, ${words}`);
        // "Star" is said once of the only star, which is called that here.
        const under = item.querySelector('.schematic-name')!.textContent;
        expect(button.getAttribute('aria-label')).toMatch(
          new RegExp(
            under === words ? `^${under}[,:]` : `^${under}, ${words}[,:]`,
          ),
        );
      }
      // The drawing's key says the circles are in the colour of their type.
      expect(
        screen.getByText(/Body,\s+in the colour of its type/),
      ).toBeInTheDocument();
    },
    HEAVY,
  );

  /** The key's lists of colours, open, and each entry in them. */
  async function keyEntries(): Promise<HTMLElement[]> {
    render(MarksKey);
    const key = document.querySelector<HTMLElement>('.plan-key')!;
    return SHADE_GROUPS.flatMap((group) => [
      ...within(key)
        .getByRole('list', { name: group.label })
        .querySelectorAll<HTMLElement>('li'),
    ]);
  }
  const entryColour = (entry: HTMLElement) =>
    entry
      .querySelector<HTMLElement>('.key-disc')!
      .style.getPropertyValue('--body-colour');
  /** Each circle on the page is in the key, in the same colour and words. */
  function expectEveryCircleInTheKey(entries: HTMLElement[]) {
    const discs = [
      ...document.querySelectorAll<HTMLElement>(
        '.plan-body-tree .body-disc[data-body-kind]:not(.belt)',
      ),
    ];
    expect(discs.length).toBeGreaterThan(5);
    for (const disc of discs) {
      const entry = entries.find((item) =>
        disc.dataset.bodyClass
          ? item.dataset.bodyClass === disc.dataset.bodyClass
          : item.dataset.bodyKind === disc.dataset.bodyKind,
      )!;
      expect(entry, disc.getAttribute('aria-label')!).toBeTruthy();
      expect(entryColour(entry)).toBe(
        disc.style.getPropertyValue('--body-colour'),
      );
      // "K-type star" for "K-type star (yellow-orange)"; "Gas giant, class
      // not known" for "Gas giant".
      const [said, keyed] = [
        disc.getAttribute('aria-label')!.toLowerCase(),
        entry.textContent!.trim().toLowerCase(),
      ];
      expect(said.includes(keyed) || keyed.includes(said), said).toBe(true);
    }
  }

  it(
    'lists every body colour with its words in "What the marks mean", as the circles on the page have them',
    async () => {
      render(SystemPane, props());
      const entries = await keyEntries();
      expect(entries.map((entry) => entry.textContent!.trim())).toEqual([
        ...SHADE_GROUPS.flatMap((group) => group.shades.map(shadeWords)),
        'Not known',
      ]);
      for (const group of SHADE_GROUPS)
        for (const shade of group.shades) {
          const entry = entries.find(
            (item) =>
              item.dataset.bodyKind === shade ||
              item.dataset.bodyClass === shade,
          )!;
          expect(entryColour(entry), shade).toBe(SHADE_COLOURS[shade]);
        }
      // This plan's answer has no class: its circles are the kinds' colours.
      expect(
        document.querySelectorAll('.plan-body-tree [data-body-class]'),
      ).toHaveLength(0);
      expectEveryCircleInTheKey(entries);
    },
    HEAVY,
  );

  it(
    'colours each star and gas giant by its class where Plan’s answer gives one, says the class in words, and has it in the key',
    async () => {
      // Maia, as the live site answered for it, with each body's class: a B
      // star, a black hole, L, T and Y brown dwarfs, a red dwarf, and Class
      // III, IV and V gas giants.
      const maia = classedPlan('maia');
      const { container } = render(
        SystemPane,
        props({
          bodies: maia,
          model: { system_id64: maia.system_id64, sites: [], slots: {} },
          systemName: 'Maia',
          evaluation: null,
        }),
      );
      const classes = new Set<string>();
      for (const location of flattenBodyTree(buildBodyTree(maia))) {
        if (location.kind === 'belt') continue;
        const look = bodyLook(location);
        const disc = bodyRow(location.body_ref).querySelector<HTMLElement>(
          '.body-disc',
        )!;
        expect(disc).toHaveAccessibleName(look.words);
        expect(disc).toHaveAttribute('title', look.words);
        expect(disc.style.getPropertyValue('--body-colour')).toBe(look.colour);
        if (look.bodyClass) {
          classes.add(look.bodyClass);
          expect(disc).toHaveAttribute('data-body-class', look.bodyClass);
        } else expect(disc).not.toHaveAttribute('data-body-class');
      }
      expect([...classes].sort()).toEqual(
        [
          'star_b',
          'star_l',
          'star_m',
          'star_t',
          'star_y',
          'gas_giant_iii',
          'gas_giant_iv',
          'gas_giant_v',
        ].sort(),
      );
      const star = (name: string) =>
        bodyRow(
          flattenBodyTree(buildBodyTree(maia)).find(
            (location) => location.name === name,
          )!.body_ref,
        ).querySelector('.body-disc');
      expect(star('Maia A')).toHaveAccessibleName('B-type star (blue-white)');
      expect(star('Maia A 2')).toHaveAccessibleName('T-type brown dwarf');
      expect(star('Maia B')).toHaveAccessibleName('Black hole');
      expect(star('Maia A 1')).toHaveAccessibleName('Class V gas giant');
      expectEveryCircleInTheKey(await keyEntries());
      const result = await axe.run(container, {
        rules: { 'color-contrast': { enabled: false } },
      });
      expect(result.violations).toEqual([]);
    },
    HEAVY,
  );

  it(
    'has no automated accessibility violations with the circles named, the key open and a filter on',
    async () => {
      const { container } = render(SystemPane, props());
      await fireEvent.click(
        screen.getByRole('button', { name: 'Filter bodies' }),
      );
      await fireEvent.click(
        screen.getByRole('checkbox', { name: 'Hide empty bodies' }),
      );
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

const appCss = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
/** A token's value as written: HUD's own, or else the one both looks have. */
function raw(name: string, look: 'steel' | 'hud'): string {
  const at = appCss.indexOf(":root[data-look='hud'] {");
  const blocks = [appCss.slice(at), appCss.slice(0, at)];
  for (const block of look === 'hud' ? blocks : blocks.slice(1)) {
    const found = block.match(new RegExp(`(?<![\\w-])${name}:\\s*([^;]+);`));
    if (found) return found[1];
  }
  throw new Error(`No ${name} in app.css`);
}
function token(name: string, look: 'steel' | 'hud'): string {
  const value = raw(name, look);
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${name}: ${value}`);
  return value;
}
function channels(hex: string): number[] {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
}
function mix(top: string, under: string, share: number): string {
  const [a, b] = [channels(top), channels(under)];
  return `#${a
    .map((part, at) =>
      Math.round((part * share + b[at] * (1 - share)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}
function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((part) =>
    part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
