// The colour of each body's circle in System layout and in the drawing of
// the system, from the kind of body Plan's galaxy data gives, as Raven
// Colonial's body map colours each body by its type. The words for each kind
// are the body card's own (KIND_WORDS), so the circle, its title and the card
// say the same thing; the colour is never the only sign of the type.
//
// Plan's bodies answer says whether a star is a brown dwarf, a white dwarf, a
// neutron star or a black hole, and nothing more: it has no star class. Every
// other star shares one colour. (Its temperature does not give the class
// either: in the galaxy data Alpha Centauri, a G2 star, is 6,557 K, and LHS
// 3447, a K4 star, is 3,803 K.)
import type { PlanSystemBodyV1 } from '$lib/api';
import { bodyCardHeading, KIND_WORDS } from './body-card';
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
  high_metal_content_world: '#aba69f',
  metal_rich_body: '#b07f5f',
  rocky_body: '#cfa676',
  rocky_ice_body: '#97adc2',
  icy_body: '#bfe8f4',
};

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

/** Every kind, in the order the key lists them: stars first, then planets. */
export const BODY_KINDS: readonly BodyKind[] = Object.keys(
  BODY_COLOURS,
) as BodyKind[];

export interface BodyLook {
  /** The kind the colour is for, or null when the kind is not known. */
  kind: BodyKind | null;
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
      colour: null,
      words,
      star: false,
      dark: false,
      belt: true,
    };
  const kind = location.body ? kindOf(location.body) : null;
  return {
    kind,
    colour: kind ? BODY_COLOURS[kind] : null,
    words,
    star: kind !== null && STARS.has(kind),
    dark: kind === 'black_hole',
    belt: false,
  };
}
