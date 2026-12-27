/**
 * Where the member's commanders are, on the galaxy map: a marker for each, and
 * the first look of a visit. Only the member ever sees any of it.
 */
import { aimAtAll } from './flight-log';
import type { MapAim } from './GalaxyMap.svelte';
import type { MapDrawing, MapSystem, Rgb } from './map-content';
import { picture } from './numbered-stops';

/** One of the member's commanders, where the site last heard of them. */
export type MyPlace = Readonly<{
  /** Null where it goes without saying: the member has one commander. */
  commander: string | null;
  place: MapSystem;
  /** The one the site goes by: who plays, or was picked, or was seen last. */
  first: boolean;
  /** "9 minutes ago", "playing now". */
  heard: string;
  /** The same as a sentence about the system that is named above it. */
  there: string;
}>;

export const ME_GROUP = 'Where I am';
export const OTHER_GROUP = 'My other commander';
/** White, and paler: no layer has them, and each has a picture over it. */
export const ME_COLOUR: Rgb = [255, 255, 255];
export const OTHER_COLOUR: Rgb = [190, 198, 208];

export function myPlaceDrawing(me: readonly MyPlace[]): MapDrawing {
  const group = ({ first }: MyPlace) => (first ? ME_GROUP : OTHER_GROUP);
  return {
    groups: [
      { name: ME_GROUP, color: ME_COLOUR, markerStyle: 'disc' as const },
      { name: OTHER_GROUP, color: OTHER_COLOUR, markerStyle: 'disc' as const },
    ].filter(({ name }) => me.some((one) => group(one) === name)),
    systems: me.map((one) => ({
      system: one.place,
      groups: [group(one)],
      icons: [
        one.first
          ? picture('me', ME_COLOUR)
          : picture('me-other', OTHER_COLOUR),
      ],
    })),
  };
}

const inARow = (parts: readonly (string | null)[]) =>
  parts.filter((part) => part).join(' · ');

/** The systems they are in, each once. */
export const myPlaces = (me: readonly MyPlace[]): MapSystem[] => [
  ...new Map(me.map(({ place }) => [place.id64, place])).values(),
];

/** What the list says of the ones in a system. */
export const myPlaceNote = (
  me: readonly MyPlace[],
  id64: string,
): string | null =>
  me
    .filter(({ place }) => place.id64 === id64)
    .map(({ commander, heard }) => inARow([commander, heard]))
    .join('; ') || null;

/** What a system's card says of it. */
export const myPlaceOnCard = (me: readonly MyPlace[], id64: string): string[] =>
  me.filter(({ place }) => place.id64 === id64).map(({ there }) => `${there}.`);

/** The key of the first look (GalaxyMap's `MapAim`). */
export const ME_AIM = 'me';
/** A carrier further away than this is not in the first look: with it in view
 *  nothing around them could be told apart. */
const CARRIER_WITHIN_LY = 1_000;
/** How far out the camera stops over them alone: what is around them, and the
 *  region they are in. */
const ALONE_LY = 500;
const WITH_CARRIER_LY = 150;

/** Them, and the nearest of their carriers where one is near. */
export function lookAtMe(
  me: readonly MyPlace[],
  carriers: readonly MapSystem[],
  room = 1,
): MapAim | null {
  const own = me.find(({ first }) => first)?.place;
  if (!own) return null;
  const away = (one: MapSystem) =>
    Math.hypot(one.x - own.x, one.y - own.y, one.z - own.z);
  const [carrier] = carriers
    .filter((one) => away(one) <= CARRIER_WITHIN_LY)
    .toSorted((one, other) => away(one) - away(other));
  const aim = aimAtAll(ME_AIM, carrier ? [own, carrier] : [own], room)!;
  return {
    ...aim,
    distance: carrier ? Math.max(aim.distance, WITH_CARRIER_LY) : ALONE_LY,
  };
}
