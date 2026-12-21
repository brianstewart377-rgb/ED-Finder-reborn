// The colour of each body's circle, checked against every real system Plan
// has an answer for: the 50-site plan's system, LP 634-1 (the journeys'
// system), and the System Map's six recorded systems (each file says where
// and when it was recorded). Where the galaxy data's own class of the body is
// recorded beside Plan's answer, the words are checked against it.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PlanBodiesV1 } from '$lib/api';
import {
  answersOf,
  planOf,
  RECORDED,
  type RecordedName,
} from '$lib/system-map/recorded-systems';
import lpBodies from '../../../../cypress/fixtures/journeys/lp-634-1/bodies.json';
import lpPlanBodies from '../../../../cypress/fixtures/journeys/lp-634-1/plan-bodies.json';
import real from './__fixtures__/plan-propose-real.json';
import { bodyCardHeading } from './body-card';
import {
  BODY_COLOURS,
  BODY_KINDS,
  bodyKindWords,
  bodyLook,
  type BodyKind,
} from './body-colours';
import { buildBodyTree, flattenBodyTree } from './locations';

/** Plan's bodies answer, and the galaxy data's class of each body by id. */
const SYSTEMS: {
  name: string;
  plan: PlanBodiesV1;
  classes: Map<string, string>;
}[] = [
  {
    name: real.system_name,
    plan: real.bodies as unknown as PlanBodiesV1,
    classes: new Map(),
  },
  {
    name: 'LP 634-1',
    plan: lpPlanBodies as unknown as PlanBodiesV1,
    classes: new Map(
      (lpBodies as { body_id: string; body_class: string | null }[]).map(
        (body) => [body.body_id, body.body_class ?? ''],
      ),
    ),
  },
  ...(Object.keys(RECORDED) as RecordedName[]).map((name) => ({
    name,
    plan: planOf(name)!,
    classes: new Map(
      (
        answersOf(name).bodies as {
          body_id: string;
          body_class: string | null;
        }[]
      ).map((body) => [body.body_id, body.body_class ?? '']),
    ),
  })),
];

function locationsOf(plan: PlanBodiesV1) {
  return flattenBodyTree(buildBodyTree(plan));
}

describe('the colour of a body', () => {
  it('gives every body in the real systems the colour of its kind, and the body card’s words for it', () => {
    const seen = new Set<string>();
    for (const system of SYSTEMS) {
      expect(system.plan, system.name).toBeTruthy();
      for (const location of locationsOf(system.plan)) {
        const look = bodyLook(location);
        // The words are the card's heading's, so the two never differ.
        expect(look.words, location.name).toBe(
          bodyCardHeading(location, location.name).kind,
        );
        if (location.kind === 'belt') {
          expect(look).toMatchObject({
            colour: null,
            belt: true,
            words: 'Asteroid belt',
          });
          seen.add('belt');
          continue;
        }
        const kind = location.body!.economy_kind!;
        expect(kind, location.name).toBeTruthy();
        expect(look.kind).toBe(kind);
        expect(look.colour).toBe(BODY_COLOURS[kind]);
        expect(look.words).toBe(bodyKindWords(kind));
        expect(look.star).toBe(location.body!.body_type === 'star');
        expect(look.dark).toBe(kind === 'black_hole');
        seen.add(kind);
      }
    }
    // Every kind of body in the real data: all but ammonia worlds and
    // neutron stars, which none of these systems has.
    expect([...seen].sort()).toEqual(
      [
        'belt',
        'black_hole',
        'brown_dwarf',
        'earth_like_world',
        'gas_giant',
        'high_metal_content_world',
        'icy_body',
        'metal_rich_body',
        'other_star',
        'rocky_body',
        'rocky_ice_body',
        'water_world',
        'white_dwarf',
      ].sort(),
    );
  });

  it('says in words what the galaxy data’s own class of the body says', () => {
    let checked = 0;
    for (const system of SYSTEMS) {
      for (const location of locationsOf(system.plan)) {
        const recorded = system.classes.get(location.body_ref);
        if (!recorded || !location.body) continue;
        // "Icy body" for "Icy body", "Gas giant" for "Class I gas giant",
        // "Rocky ice body" for "Rocky Ice world", "Star" for "G (White-Yellow)
        // Star", "Brown dwarf" for "T (Brown dwarf) Star".
        const words = bodyLook(location)
          .words.toLowerCase()
          .replace(/ (body|world)$/, '');
        expect(recorded.toLowerCase(), location.name).toContain(words);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(150);
  });

  it('draws the stars and the planets in colours of their own, one for each kind', () => {
    const colours = Object.values(BODY_COLOURS);
    expect(new Set(colours).size).toBe(colours.length);
    expect(BODY_KINDS).toHaveLength(14);
    // The colour is a colour, not a word the browser would not draw.
    for (const colour of colours) expect(colour).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('draws a star whose kind the data leaves empty as a star, and a planet of no known kind with no colour', () => {
    // Plan's own answer, with the kind taken away: the data may lack it.
    const [star, planet] = locationsOf(real.bodies as unknown as PlanBodiesV1);
    const unknown = (location: typeof star) => ({
      ...location,
      body: { ...location.body!, economy_kind: null },
    });
    expect(bodyLook(unknown(star))).toMatchObject({
      kind: 'other_star',
      colour: BODY_COLOURS.other_star,
      star: true,
      words: 'Star',
    });
    expect(bodyLook(unknown(planet))).toMatchObject({
      kind: null,
      colour: null,
      star: false,
      words: 'Planet',
    });
  });

  // The hue members know from Raven Colonial's body map, as a range of
  // degrees on the colour wheel (red wraps round 0), and how light it is.
  it.each<[BodyKind, string, number, number]>([
    ['icy_body', 'pale cyan', 180, 200],
    ['water_world', 'blue', 205, 225],
    ['earth_like_world', 'green', 130, 165],
    ['ammonia_world', 'orange', 20, 40],
    ['gas_giant', 'pink-red', 350, 375],
    ['rocky_body', 'brown', 20, 40],
    ['metal_rich_body', 'darker brown', 15, 35],
    ['rocky_ice_body', 'blue-grey', 195, 225],
    ['other_star', 'warm yellow', 30, 50],
    ['brown_dwarf', 'red', 330, 365],
  ])('gives %s its %s', (kind, _hue, from, to) => {
    const { hue } = hsl(BODY_COLOURS[kind]);
    const turned = hue < from ? hue + 360 : hue;
    expect(turned).toBeGreaterThanOrEqual(from);
    expect(turned).toBeLessThanOrEqual(to);
  });

  it('gives high metal content worlds a grey, white dwarfs a white, and metal-rich bodies a darker brown than rocky ones', () => {
    expect(hsl(BODY_COLOURS.high_metal_content_world).saturation).toBeLessThan(
      0.15,
    );
    expect(hsl(BODY_COLOURS.white_dwarf).light).toBeGreaterThan(0.9);
    expect(hsl(BODY_COLOURS.icy_body).light).toBeGreaterThan(0.8);
    expect(hsl(BODY_COLOURS.metal_rich_body).light).toBeLessThan(
      hsl(BODY_COLOURS.rocky_body).light,
    );
    expect(hsl(BODY_COLOURS.rocky_ice_body).saturation).toBeLessThan(0.4);
  });

  // A circle's edge is its colour: it must stand out 3 to 1 (WCAG's figure
  // for shapes) from every surface it is drawn on: the panel (and its
  // lighter top), a chosen body's row, the drawing's sunken box and the
  // shaded part of a box of builds.
  it('keeps every circle’s edge clear of every surface it is drawn on', () => {
    const surfaces = {
      '--panel': token('--panel'),
      '--panel-raised': token('--panel-raised'),
      '--panel-sunken': token('--panel-sunken'),
      '--bg-void': token('--bg-void'),
      '--bg-deep': token('--bg-deep'),
      // .plan-pane's gloss: white at a tenth over the panel, at its top.
      'the panel’s top': mix('#ffffff', token('--panel'), 0.1),
      // .plan-body.selected: the blue at 4% over the panel.
      'a chosen body': mix(token('--neon'), token('--panel'), 0.04),
    };
    for (const [surface, behind] of Object.entries(surfaces))
      for (const [kind, colour] of Object.entries(BODY_COLOURS))
        expect(
          contrast(colour, behind),
          `${kind} on ${surface}`,
        ).toBeGreaterThanOrEqual(3);
  });
});

const appCss = readFileSync(resolve(process.cwd(), 'src/app.css'), 'utf8');
function token(name: string): string {
  const found = appCss.match(
    new RegExp(`(?<![\\w-])${name}:\\s*(#[0-9a-f]{6})`, 'i'),
  );
  if (!found) throw new Error(`No colour for ${name} in app.css`);
  return found[1];
}
function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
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
function hsl(hex: string): { hue: number; saturation: number; light: number } {
  const [r, g, b] = channels(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const light = (max + min) / 2;
  const range = max - min;
  if (range === 0) return { hue: 0, saturation: 0, light };
  const saturation = range / (1 - Math.abs(2 * light - 1));
  const hue =
    max === r
      ? ((g - b) / range + 6) % 6
      : max === g
        ? (b - r) / range + 2
        : (r - g) / range + 4;
  return { hue: hue * 60, saturation, light };
}
