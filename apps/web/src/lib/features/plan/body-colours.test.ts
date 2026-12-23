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
import { CLASSED, classedPlan } from './__fixtures__/recorded-classes';
import {
  bodyCardHeading,
  bodyClassWords,
  bodyTypeWords,
  GAS_GIANT_CLASSES,
  STAR_CLASSES,
  type BodyClass,
} from './body-card';
import {
  BODY_COLOURS,
  BODY_KINDS,
  bodyKindWords,
  bodyLook,
  CLASS_COLOURS,
  SHADE_COLOURS,
  SHADE_GROUPS,
  shadeWords,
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

  it('draws the stars and the planets in colours of their own, one for each kind and class', () => {
    const colours = Object.values(SHADE_COLOURS);
    expect(new Set(colours).size).toBe(colours.length);
    expect(BODY_KINDS).toHaveLength(15);
    // A water giant is a kind and a class by one name, with one colour.
    expect(BODY_COLOURS.water_giant).toBe(SHADE_COLOURS.water_giant);
    expect(colours).toHaveLength(14 + 10 + 9);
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
      for (const [kind, colour] of Object.entries(SHADE_COLOURS))
        expect(
          contrast(colour, behind),
          `${kind} on ${surface}`,
        ).toBeGreaterThanOrEqual(3);
  });
});

describe('the colour and words of a star’s class and a gas giant’s', () => {
  const lookOf = (name: string, body: string) => {
    const location = locationsOf(classedPlan(name)).find(
      (item) => item.name === body,
    )!;
    expect(location, body).toBeTruthy();
    return bodyLook(location);
  };

  it('colours every body of the real systems by its class where Plan’s answer gives one, as its kind says', () => {
    const seen = new Set<string>();
    let classed = 0;
    for (const system of CLASSED) {
      for (const location of locationsOf(system.plan)) {
        if (location.kind === 'belt') continue;
        const body = location.body!;
        const look = bodyLook(location);
        const found = bodyClassWords(body);
        expect(look.words, location.name).toBe(
          bodyCardHeading(location, location.name).kind,
        );
        expect(look.bodyClass).toBe(found?.key ?? null);
        expect(look.colour, location.name).toBe(
          found?.key
            ? CLASS_COLOURS[found.key]
            : BODY_COLOURS[body.economy_kind!],
        );
        if (found) {
          classed += 1;
          expect(look.words).toBe(found.words);
        }
        // Plan's own kind of the body, worked out by the API from the same
        // class, agrees with the class the page reads.
        const key = found?.key ?? '';
        if (/^star_[obafgkm]$/.test(key))
          expect(body.economy_kind).toBe('other_star');
        if (/^star_[lty]$/.test(key))
          expect(body.economy_kind).toBe('brown_dwarf');
        if (key && !key.startsWith('star_'))
          expect(body.economy_kind).toBe('gas_giant');
        if (!key && body.body_type === 'star')
          expect(body.economy_kind).not.toBe('other_star');
        expect(look.star).toBe(body.body_type === 'star');
        if (key) seen.add(key);
      }
    }
    // Every one of the 34 stars and gas giants of the seven systems.
    expect(classed).toBe(34);
    // The classes these real systems have: all but O stars, Class II,
    // helium and water giants, which none of them has.
    expect([...seen].sort()).toEqual(
      [
        'star_a',
        'star_b',
        'star_f',
        'star_g',
        'star_k',
        'star_l',
        'star_m',
        'star_t',
        'star_y',
        'gas_giant_i',
        'gas_giant_iii',
        'gas_giant_iv',
        'gas_giant_v',
        'water_life_gas_giant',
        'ammonia_life_gas_giant',
      ].sort(),
    );
  });

  it.each([
    ['sol', 'Sol', 'G-type star (white-yellow)', 'star_g'],
    ['lhs3447', 'LHS 3447', 'K-type star (yellow-orange)', 'star_k'],
    ['polaris', 'Polaris A', 'F-type star (white supergiant)', 'star_f'],
    ['altair', 'Altair', 'A-type star (blue-white)', 'star_a'],
    ['maia', 'Maia A', 'B-type star (blue-white)', 'star_b'],
    ['alphaCentauri', 'Proxima Centauri', 'M-type star (red dwarf)', 'star_m'],
    ['maia', 'Maia A 6', 'L-type brown dwarf', 'star_l'],
    ['maia', 'Maia A 2', 'T-type brown dwarf', 'star_t'],
    ['maia', 'Maia B 1', 'Y-type brown dwarf', 'star_y'],
    ['maia', 'Maia B', 'Black hole', null],
    ['LP 634-1', 'LP 634-1', 'DA-type white dwarf', null],
    ['sol', 'Jupiter', 'Class I gas giant', 'gas_giant_i'],
    ['polaris', 'Polaris B 1', 'Class III gas giant', 'gas_giant_iii'],
    ['maia', 'Maia A 5 a', 'Class IV gas giant', 'gas_giant_iv'],
    ['maia', 'Maia A 1', 'Class V gas giant', 'gas_giant_v'],
    [
      'lhs3447',
      'LHS 3447 B 1',
      'Gas giant with water-based life',
      'water_life_gas_giant',
    ],
    [
      'lhs3447',
      'LHS 3447 B 2',
      'Gas giant with ammonia-based life',
      'ammonia_life_gas_giant',
    ],
    ['sol', 'Earth', 'Earth-like world', null],
  ])('says %s’s %s is a %s', (system, name, words, key) => {
    const look = lookOf(system, name);
    expect(look.words).toBe(words);
    expect(look.bodyClass).toBe(key);
    if (key) expect(look.colour).toBe(CLASS_COLOURS[key as BodyClass]);
  });

  it('looks exactly as before when Plan’s answer has no class, as an older API’s has not', () => {
    let compared = 0;
    for (const system of CLASSED) {
      const classed = locationsOf(system.plan);
      for (const old of [
        // The answer as recorded, without the two fields at all.
        system.plan.bodies.map(
          (body) =>
            Object.fromEntries(
              Object.entries(body).filter(
                ([field]) =>
                  field !== 'body_class' && field !== 'spectral_class',
              ),
            ) as typeof body,
        ),
        // And with them sent empty.
        system.plan.bodies.map((body) => ({
          ...body,
          body_class: null,
          spectral_class: null,
        })),
      ]) {
        const before = locationsOf({ ...system.plan, bodies: old });
        for (const [at, location] of before.entries()) {
          const look = bodyLook(location);
          expect(look.bodyClass).toBeNull();
          if (location.kind === 'belt') continue;
          const kind = location.body!.economy_kind!;
          expect(look).toMatchObject({
            kind,
            colour: BODY_COLOURS[kind],
            words: bodyKindWords(kind),
          });
          expect(bodyTypeWords(location.body!)).not.toMatch(/-type|Class /);
          // With the class, the stars and gas giants look different.
          if (bodyLook(classed[at]).bodyClass) {
            expect(bodyLook(classed[at]).colour).not.toBe(look.colour);
            compared += 1;
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(40);
  });

  // Every class Spansh's galaxy file can give a body, as the importer lists
  // them from Spansh's own schema (with the Frontier spellings it accepts),
  // and the class the importer itself gives each star.
  const vocabulary = readFileSync(
    resolve(
      process.cwd(),
      '../importer/src/v3_spansh_classified/classification.py',
    ),
    'utf8',
  );
  function pythonDict(name: string): [string, string][] {
    const block = vocabulary.match(
      new RegExp(`^${name}: dict\\[str, str\\] = \\{\\n([\\s\\S]*?)^\\}`, 'm'),
    );
    if (!block) throw new Error(`No ${name} in the importer`);
    return [...block[1].matchAll(/^\s+"([^"]+)": "([^"]+)",$/gm)].map(
      (found) => [found[1], found[2]],
    );
  }
  const starSubTypes = pythonDict('STAR_SUBTYPE_TO_SPECTRAL_CLASS');
  const planetSubTypes = pythonDict('PLANET_CLASS_TO_PUBLIC_CODE');

  it('gives every star sub-type in Spansh’s galaxy file the class the importer gives it, in plain words', () => {
    expect(starSubTypes).toHaveLength(43);
    const words: Record<string, string> = {};
    for (const [subType, family] of starSubTypes) {
      const found = bodyClassWords({
        body_type: 'star',
        body_class: subType,
        spectral_class: null,
      });
      expect(found, subType).not.toBeNull();
      // The importer's class: a letter for an ordinary star or a brown
      // dwarf, which has a colour of its own; a name for any other.
      expect(found!.key, subType).toBe(
        /^[OBAFGKMLTY]$/.test(family) ? `star_${family.toLowerCase()}` : null,
      );
      words[subType] = found!.words;
    }
    expect(words).toEqual({
      'A (Blue-White super giant) Star': 'A-type star (blue-white supergiant)',
      'A (Blue-White) Star': 'A-type star (blue-white)',
      'B (Blue-White super giant) Star': 'B-type star (blue-white supergiant)',
      'B (Blue-White) Star': 'B-type star (blue-white)',
      'Black Hole': 'Black hole',
      'C Star': 'C star',
      'CJ Star': 'CJ star',
      'CN Star': 'CN star',
      'F (White super giant) Star': 'F-type star (white supergiant)',
      'F (White) Star': 'F-type star (white)',
      'G (White-Yellow super giant) Star':
        'G-type star (white-yellow supergiant)',
      'G (White-Yellow) Star': 'G-type star (white-yellow)',
      'Herbig Ae/Be Star': 'Herbig Ae/Be star',
      'K (Yellow-Orange giant) Star': 'K-type star (yellow-orange giant)',
      'K (Yellow-Orange) Star': 'K-type star (yellow-orange)',
      'L (Brown dwarf) Star': 'L-type brown dwarf',
      'M (Red dwarf) Star': 'M-type star (red dwarf)',
      'M (Red giant) Star': 'M-type star (red giant)',
      'M (Red super giant) Star': 'M-type star (red supergiant)',
      'MS-type Star': 'MS-type star',
      'Neutron Star': 'Neutron star',
      'O (Blue-White) Star': 'O-type star (blue-white)',
      'S-type Star': 'S-type star',
      'Supermassive Black Hole': 'Supermassive black hole',
      'T (Brown dwarf) Star': 'T-type brown dwarf',
      'T Tauri Star': 'T Tauri star',
      'White Dwarf (D) Star': 'D-type white dwarf',
      'White Dwarf (DA) Star': 'DA-type white dwarf',
      'White Dwarf (DAB) Star': 'DAB-type white dwarf',
      'White Dwarf (DAV) Star': 'DAV-type white dwarf',
      'White Dwarf (DAZ) Star': 'DAZ-type white dwarf',
      'White Dwarf (DB) Star': 'DB-type white dwarf',
      'White Dwarf (DBV) Star': 'DBV-type white dwarf',
      'White Dwarf (DBZ) Star': 'DBZ-type white dwarf',
      'White Dwarf (DC) Star': 'DC-type white dwarf',
      'White Dwarf (DCV) Star': 'DCV-type white dwarf',
      'White Dwarf (DQ) Star': 'DQ-type white dwarf',
      'Wolf-Rayet C Star': 'Wolf-Rayet C star',
      'Wolf-Rayet N Star': 'Wolf-Rayet N star',
      'Wolf-Rayet NC Star': 'Wolf-Rayet NC star',
      'Wolf-Rayet O Star': 'Wolf-Rayet O star',
      'Wolf-Rayet Star': 'Wolf-Rayet star',
      'Y (Brown dwarf) Star': 'Y-type brown dwarf',
    });
  });

  it('gives every gas giant sub-type in Spansh’s galaxy file its class, and every other planet none', () => {
    expect(planetSubTypes).toHaveLength(30);
    const found = Object.fromEntries(
      planetSubTypes.map(([subType]) => [
        subType,
        bodyClassWords({
          body_type: 'planet',
          body_class: subType,
          spectral_class: null,
        }),
      ]),
    );
    const giant = (key: BodyClass, words: string) => ({ key, words });
    expect(found).toEqual({
      'Ammonia world': null,
      'Class I gas giant': giant('gas_giant_i', 'Class I gas giant'),
      'Class II gas giant': giant('gas_giant_ii', 'Class II gas giant'),
      'Class III gas giant': giant('gas_giant_iii', 'Class III gas giant'),
      'Class IV gas giant': giant('gas_giant_iv', 'Class IV gas giant'),
      'Class V gas giant': giant('gas_giant_v', 'Class V gas giant'),
      'Earth-like world': null,
      'Gas giant with ammonia-based life': giant(
        'ammonia_life_gas_giant',
        'Gas giant with ammonia-based life',
      ),
      'Gas giant with water-based life': giant(
        'water_life_gas_giant',
        'Gas giant with water-based life',
      ),
      'Helium gas giant': giant('helium_gas_giant', 'Helium gas giant'),
      'Helium-rich gas giant': giant(
        'helium_gas_giant',
        'Helium-rich gas giant',
      ),
      'High metal content world': null,
      'Icy body': null,
      'Metal-rich body': null,
      'Rocky Ice world': null,
      'Rocky body': null,
      'Water giant': giant('water_giant', 'Water giant'),
      'Water world': null,
      'Earthlike body': null,
      'High metal content body': null,
      'Metal rich body': null,
      'Rocky ice body': null,
      'Gas giant with water based life': giant(
        'water_life_gas_giant',
        'Gas giant with water-based life',
      ),
      'Gas giant with ammonia based life': giant(
        'ammonia_life_gas_giant',
        'Gas giant with ammonia-based life',
      ),
      'Sudarsky class I gas giant': giant('gas_giant_i', 'Class I gas giant'),
      'Sudarsky class II gas giant': giant(
        'gas_giant_ii',
        'Class II gas giant',
      ),
      'Sudarsky class III gas giant': giant(
        'gas_giant_iii',
        'Class III gas giant',
      ),
      'Sudarsky class IV gas giant': giant(
        'gas_giant_iv',
        'Class IV gas giant',
      ),
      'Sudarsky class V gas giant': giant('gas_giant_v', 'Class V gas giant'),
      'Helium rich gas giant': giant(
        'helium_gas_giant',
        'Helium-rich gas giant',
      ),
    });
    // Each class of gas giant is in the list.
    expect(
      new Set(Object.values(found).map((item) => item?.key ?? null)),
    ).toEqual(new Set([null, ...GAS_GIANT_CLASSES]));
  });

  it.each<[string, BodyClass | null, string | undefined]>([
    // As Spansh's file gives a star's spectral class, and as the importer
    // stores it from Spansh's sub-type (its own value for each).
    ['G2', 'star_g', 'G-type star'],
    ['K4', 'star_k', 'K-type star'],
    ['B6', 'star_b', 'B-type star'],
    ['L3', 'star_l', 'L-type brown dwarf'],
    ['Y3', 'star_y', 'Y-type brown dwarf'],
    ['DA6', null, 'DA-type white dwarf'],
    ['N0', null, 'Neutron star'],
    ['H0', null, 'Black hole'],
    ...[...new Set(starSubTypes.map(([, family]) => family))].map(
      (family) =>
        [
          family,
          (/^[OBAFGKMLTY]$/.test(family)
            ? `star_${family.toLowerCase()}`
            : null) as BodyClass | null,
          (
            {
              O: 'O-type star',
              B: 'B-type star',
              A: 'A-type star',
              F: 'F-type star',
              G: 'G-type star',
              K: 'K-type star',
              M: 'M-type star',
              L: 'L-type brown dwarf',
              T: 'T-type brown dwarf',
              Y: 'Y-type brown dwarf',
              'black-hole': 'Black hole',
              'supermassive-black-hole': 'Supermassive black hole',
              neutron: 'Neutron star',
              'white-dwarf': 'White dwarf',
              carbon: 'Carbon star',
              'wolf-rayet': 'Wolf-Rayet star',
              'T Tauri': 'T Tauri star',
              AeBe: 'Herbig Ae/Be star',
            } as Record<string, string | undefined>
          )[family],
        ] as [string, BodyClass | null, string | undefined],
    ),
  ])(
    'reads a star of no sub-type by its spectral class %s',
    (spectral, key, words) => {
      expect(words).toBeTruthy();
      expect(
        bodyClassWords({
          body_type: 'star',
          body_class: null,
          spectral_class: spectral,
        }),
      ).toEqual({ key, words });
      // A planet has no spectral class to go by.
      expect(
        bodyClassWords({
          body_type: 'planet',
          body_class: null,
          spectral_class: spectral,
        }),
      ).toBeNull();
    },
  );

  it('says the class in the body card’s Type line once, with what the body is', () => {
    const type = (name: string, body: string) =>
      bodyTypeWords(
        locationsOf(classedPlan(name)).find((item) => item.name === body)!
          .body!,
      );
    expect(type('lhs3447', 'LHS 3447')).toBe('K-type star (yellow-orange)');
    expect(type('maia', 'Maia A 6')).toBe('L-type brown dwarf (star)');
    expect(type('LP 634-1', 'LP 634-1')).toBe('DA-type white dwarf (star)');
    expect(type('sol', 'Jupiter')).toBe('Class I gas giant (planet)');
    expect(type('sol', 'Earth')).toBe('Earth-like world (planet)');
  });

  it('colours the stars from blue (O) to red (M), and each class apart from the others of its group', () => {
    // Warmer at each step: more red than green and blue.
    const warmth = (colour: string) => {
      const [r, g, b] = channels(colour);
      return r - (g + b) / 2;
    };
    const ordinary = STAR_CLASSES.slice(0, 7).map((key) => CLASS_COLOURS[key]);
    for (const [at, colour] of ordinary.entries())
      if (at > 0)
        expect(warmth(colour), STAR_CLASSES[at]).toBeGreaterThan(
          warmth(ordinary[at - 1]),
        );
    expect(hsl(CLASS_COLOURS.star_o).hue).toBeGreaterThan(200);
    expect(hsl(CLASS_COLOURS.star_o).hue).toBeLessThan(240);
    expect(hsl(CLASS_COLOURS.star_g).hue).toBeGreaterThan(45);
    expect(hsl(CLASS_COLOURS.star_g).hue).toBeLessThan(60);
    expect(hsl(CLASS_COLOURS.gas_giant_iii).hue).toBeGreaterThan(190);
    expect(hsl(CLASS_COLOURS.water_life_gas_giant).hue).toBeGreaterThan(150);
    // Each colour of a group is told apart from the rest of the group by at
    // least 15 (the distance between two colours as the eye sees them,
    // CIELAB), the kinds a class takes the place of included.
    for (const group of SHADE_GROUPS)
      for (const [at, one] of group.shades.entries())
        for (const other of group.shades.slice(at + 1))
          expect(
            distance(SHADE_COLOURS[one], SHADE_COLOURS[other]),
            `${one} and ${other}`,
          ).toBeGreaterThanOrEqual(15);
  });

  it('says in the key what each colour is, and that the kind a class replaces is for a body of no known class', () => {
    expect(SHADE_GROUPS.flatMap((group) => group.shades).sort()).toEqual(
      Object.keys(SHADE_COLOURS).sort(),
    );
    expect(SHADE_GROUPS.map((group) => group.shades.map(shadeWords))).toEqual([
      [
        'O-type star',
        'B-type star',
        'A-type star',
        'F-type star',
        'G-type star',
        'K-type star',
        'M-type star',
        'L-type brown dwarf',
        'T-type brown dwarf',
        'Y-type brown dwarf',
        'White dwarf',
        'Neutron star',
        'Black hole',
        'Any other star, or class not known',
        'Brown dwarf, class not known',
      ],
      [
        'Class I gas giant',
        'Class II gas giant',
        'Class III gas giant',
        'Class IV gas giant',
        'Class V gas giant',
        'Helium-rich gas giant',
        'Gas giant with water-based life',
        'Gas giant with ammonia-based life',
        'Water giant',
        'Gas giant, class not known',
      ],
      [
        'Earth-like world',
        'Water world',
        'Ammonia world',
        'High metal content world',
        'Metal-rich body',
        'Rocky body',
        'Rocky ice body',
        'Icy body',
      ],
    ]);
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
function distance(a: string, b: string): number {
  const lab = (hex: string) => {
    const [r, g, b] = channels(hex).map((part) =>
      part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4,
    );
    const f = (t: number) =>
      t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
    const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const [one, other] = [lab(a), lab(b)];
  return Math.hypot(...one.map((part, at) => part - other[at]));
}
