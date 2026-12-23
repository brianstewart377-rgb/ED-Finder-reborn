// The colour of each body's circle in System layout and in the drawing of
// the system, from the kind of body Plan's galaxy data gives, as Raven
// Colonial's body map colours each body by its type. The words for each kind
// are the body card's own (KIND_WORDS, bodyClassWords), so the circle, its
// title and the card say the same thing; the colour is never the only sign
// of the type.
//
// A star is coloured by its class (O to M, and the brown dwarfs L, T and Y)
// and a gas giant by its class (I to V, helium, with life, water giants),
// from the galaxy data's own class of the body, which Plan's bodies answer
// sends with it. An older answer has no class: then every other star shares
// one colour and every gas giant another, as before. (A star's temperature
// does not give its class: in the galaxy data Alpha Centauri, a G2 star, is
// 6,557 K, and LHS 3447, a K4 star, is 3,803 K.)
import type { PlanSystemBodyV1 } from '$lib/api';
import {
  bodyCardHeading,
  bodyClassWords,
  GAS_GIANT_CLASSES,
  KIND_WORDS,
  STAR_CLASSES,
  type BodyClass,
} from './body-card';
import type { PlannerLocation } from './locations';

export type BodyKind = NonNullable<PlanSystemBodyV1['economy_kind']>;

/**
 * One colour for each kind of body. Each hue is the one members know from
 * Raven Colonial's body map (icy pale cyan, rocky brown, high metal content
 * grey, metal-rich darker brown, water blue, gas giant pink-red, Earth-like
 * green, ammonia orange, rocky ice blue-grey; stars warm, white dwarfs white,
 * brown dwarfs red). The values are ED-Finder's own, chosen for the dark
 * theme: each circle's edge stands out at least 3 to 1 from every surface it
 * is drawn on. A black hole is drawn dark, with an edge in its colour.
 */
export const BODY_COLOURS: Readonly<Record<BodyKind, string>> = {
  other_star: '#ffbf4d',
  brown_dwarf: '#e0697f',
  white_dwarf: '#e8f0ff',
  neutron_star: '#c3b5ff',
  black_hole: '#d39a6a',
  earth_like_world: '#4cc38a',
  water_world: '#62a0f2',
  ammonia_world: '#de8a40',
  gas_giant: '#eb9a86',
  // The kind and the class are the same thing here, so the colour is too.
  water_giant: '#9a9cff',
  high_metal_content_world: '#aba69f',
  metal_rich_body: '#b07f5f',
  rocky_body: '#cfa676',
  rocky_ice_body: '#97adc2',
  icy_body: '#bfe8f4',
};

/**
 * One colour for each class of star and of gas giant. The stars run from
 * blue (O) through white and yellow to red (M), as the game draws them, and
 * the brown dwarfs from red-brown (L) through magenta (T) to violet (Y); the
 * gas giants have a hue each: tan (I, ammonia clouds), cream (II, water
 * clouds), sky blue (III, no clouds), olive grey (IV, alkali metal clouds),
 * red-orange (V, silicate clouds), pale lavender (helium), teal (water-based
 * life), ochre (ammonia-based life) and periwinkle (water giant). Values are
 * ED-Finder's own, each clear of every surface it is drawn on, as above, and
 * each far enough from the others of its group to tell apart.
 */
export const CLASS_COLOURS: Readonly<Record<BodyClass, string>> = {
  star_o: '#7d97ff',
  star_b: '#a0c6ff',
  star_a: '#d4d6ff',
  star_f: '#fbf0cf',
  star_g: '#ffe55c',
  star_k: '#ff9a4f',
  star_m: '#ff6b5b',
  star_l: '#d26a4b',
  star_t: '#e65fb8',
  star_y: '#b48cf0',
  gas_giant_i: '#f0b47a',
  gas_giant_ii: '#f2ecdc',
  gas_giant_iii: '#8fd0f5',
  gas_giant_iv: '#a6a777',
  gas_giant_v: '#f0765e',
  helium_gas_giant: '#d5cdea',
  water_life_gas_giant: '#5fd0b6',
  ammonia_life_gas_giant: '#d6b23c',
  water_giant: '#9a9cff',
};

/** A colour of the key: a kind of body, or a class of star or gas giant. */
export type BodyShade = BodyKind | BodyClass;

/** Every colour, by its kind or class. */
export const SHADE_COLOURS: Readonly<Record<BodyShade, string>> = {
  ...BODY_COLOURS,
  ...CLASS_COLOURS,
};

/** The key's words for a class: its letter or number, without the colour. */
const CLASS_KEY_WORDS: Readonly<Record<BodyClass, string>> = {
  ...(Object.fromEntries(
    STAR_CLASSES.map((key) => {
      const letter = key.slice(-1).toUpperCase();
      return [
        key,
        /[LTY]/.test(letter)
          ? `${letter}-type brown dwarf`
          : `${letter}-type star`,
      ];
    }),
  ) as Record<(typeof STAR_CLASSES)[number], string>),
  gas_giant_i: 'Class I gas giant',
  gas_giant_ii: 'Class II gas giant',
  gas_giant_iii: 'Class III gas giant',
  gas_giant_iv: 'Class IV gas giant',
  gas_giant_v: 'Class V gas giant',
  helium_gas_giant: 'Helium-rich gas giant',
  water_life_gas_giant: 'Gas giant with water-based life',
  ammonia_life_gas_giant: 'Gas giant with ammonia-based life',
  water_giant: 'Water giant',
};

/**
 * What a colour means, in "What the marks mean". The kinds a class takes the
 * place of say so: they are seen only for a body of no known class.
 */
export function shadeWords(shade: BodyShade): string {
  if (Object.hasOwn(CLASS_KEY_WORDS, shade))
    return CLASS_KEY_WORDS[shade as BodyClass];
  if (shade === 'other_star') return 'Any other star, or class not known';
  if (shade === 'brown_dwarf') return 'Brown dwarf, class not known';
  if (shade === 'gas_giant') return 'Gas giant, class not known';
  return bodyKindWords(shade as BodyKind);
}

/** The key's colours, in three lists: stars, gas giants, other bodies. */
export const SHADE_GROUPS: readonly {
  name: string;
  label: string;
  shades: readonly BodyShade[];
}[] = [
  {
    name: 'Stars',
    label: 'Star colours',
    shades: [
      ...STAR_CLASSES,
      'white_dwarf',
      'neutron_star',
      'black_hole',
      'other_star',
      'brown_dwarf',
    ],
  },
  {
    name: 'Gas giants',
    label: 'Gas giant colours',
    shades: [...GAS_GIANT_CLASSES, 'gas_giant'],
  },
  {
    name: 'Other bodies',
    label: 'Other body colours',
    shades: [
      'earth_like_world',
      'water_world',
      'ammonia_world',
      'high_metal_content_world',
      'metal_rich_body',
      'rocky_body',
      'rocky_ice_body',
      'icy_body',
    ],
  },
];

/** The kinds that are stars, drawn with a glow. */
const STARS: ReadonlySet<BodyKind> = new Set([
  'other_star',
  'brown_dwarf',
  'white_dwarf',
  'neutron_star',
  'black_hole',
]);

/** The kind's words: the body card's, and "Star" for any other star. */
export function bodyKindWords(kind: BodyKind): string {
  return KIND_WORDS[kind] ?? 'Star';
}

/** Every kind of body: stars first, then planets. */
export const BODY_KINDS: readonly BodyKind[] = Object.keys(
  BODY_COLOURS,
) as BodyKind[];

export interface BodyLook {
  /** The kind of body, or null when the kind is not known. */
  kind: BodyKind | null;
  /** The class the colour is for, where Plan's answer gives one. */
  bodyClass: BodyClass | null;
  /** The circle's colour; null for a belt, or a body of a kind not known. */
  colour: string | null;
  /** What the body is, in the body card's words. */
  words: string;
  star: boolean;
  /** A black hole: a dark circle with a bright edge. */
  dark: boolean;
  belt: boolean;
}

function kindOf(body: PlanSystemBodyV1): BodyKind | null {
  if (body.economy_kind) return body.economy_kind;
  // A star whose kind the data leaves empty is still a star.
  return body.body_type?.trim().toLowerCase() === 'star' ? 'other_star' : null;
}

/** How a body's circle is drawn, and what it is in words. */
export function bodyLook(location: PlannerLocation): BodyLook {
  const words = bodyCardHeading(location, location.name).kind ?? 'Not known';
  if (location.belt || location.kind === 'belt')
    return {
      kind: null,
      bodyClass: null,
      colour: null,
      words,
      star: false,
      dark: false,
      belt: true,
    };
  const kind = location.body ? kindOf(location.body) : null;
  const bodyClass = location.body
    ? (bodyClassWords(location.body)?.key ?? null)
    : null;
  return {
    kind,
    bodyClass,
    colour: bodyClass
      ? CLASS_COLOURS[bodyClass]
      : kind
        ? BODY_COLOURS[kind]
        : null,
    words,
    star:
      (kind !== null && STARS.has(kind)) ||
      (STAR_CLASSES as readonly string[]).includes(bodyClass ?? ''),
    dark: kind === 'black_hole',
    belt: false,
  };
}
