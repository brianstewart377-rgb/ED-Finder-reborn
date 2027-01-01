/**
 * The Exobiology page's targets on the galaxy map: the first ten numbered, as
 * they are on the page, and the others quieter. Kept apart from the map itself,
 * as `./map-content.ts` is.
 *
 * Nothing is asked of the site for it: the page hands its list over
 * (`$lib/features/exobiology/kept-targets`), and the places came with it.
 */
import type { MapDrawing, MapSystem, Rgb } from './map-content';
import {
  picture,
  placeAmong,
  systemsAmong,
  type Places,
} from './numbered-stops';

/** How many have a number, and a picture of it (static/assets/map). */
export const NUMBERED = 10;

export type TargetOnMap = Readonly<{
  id64: string;
  name: string;
  /** "2 jumps · 45 ly" */
  way: string;
  /** "Stratum Tectonicas on D 4 and D 6, 174 M on average" */
  what: string;
  /** The same in its parts, for the Map's Exobiology view. */
  stop?: TargetStop;
}>;

/** A target as the front page keeps it too (`NextTargetStop`). */
export type TargetStop = Readonly<{
  id64: string;
  name: string;
  /** What it is worth is known to be there, or only can be. */
  known: boolean;
  /** The class of the star they arrive at; none where it is not on record. */
  main_star?: string | null;
  place?: Readonly<{ x: number; y: number; z: number }> | null;
  /** The planets that are left to do. */
  planets: readonly Readonly<{
    id: string;
    name: string;
    worth_cr: number;
    /** The kinds of life it is listed for, where that is kept. */
    genera?: readonly string[];
    /** To be landed on before any other target, for who is in its system. */
    worth_landing?: true;
  }>[];
}>;

export type TargetsOnMap = Readonly<{
  /** "Stratum Tectonicas" */
  lookingFor: string;
  start: Readonly<{ id64: string; name: string }>;
  /** In a good order, or else best first. */
  ordered: boolean;
  /** The commander it was found for, by their Frontier ID. */
  whose?: string | null;
  /** As the page lists them. */
  targets: readonly TargetOnMap[];
  places: Places;
}>;

export const TARGETS_GROUP = 'Targets';
/** Turquoise: no star class has it, and no other layer. */
export const TARGETS_COLOUR: Rgb = [52, 232, 210];
export const MORE_TARGETS_GROUP = 'More targets';
/** The same, much quieter. */
export const MORE_TARGETS_COLOUR: Rgb = [74, 134, 126];

/** Its number, or null for one after the first ten. */
export function targetNumber(
  { targets }: TargetsOnMap,
  id64: string,
): number | null {
  const at = targets.findIndex((one) => one.id64 === id64);
  return at >= 0 && at < NUMBERED ? at + 1 : null;
}

export const targetsPlaces = ({ places, targets }: TargetsOnMap): MapSystem[] =>
  systemsAmong(places, targets);

/** Where the search was made from. */
export const targetsStart = ({
  places,
  start,
}: TargetsOnMap): MapSystem | null => placeAmong(places, start);

/** What is to be in one view: the numbered ones and the start. */
export function targetsToSee(on: TargetsOnMap): MapSystem[] {
  const start = targetsStart(on);
  return [
    ...systemsAmong(on.places, on.targets.slice(0, NUMBERED)),
    ...(start ? [start] : []),
  ];
}

export function targetsDrawing(on: TargetsOnMap): MapDrawing {
  return {
    groups: [
      { name: TARGETS_GROUP, color: TARGETS_COLOUR, markerStyle: 'disc' },
      ...(on.targets.length > NUMBERED
        ? [
            {
              name: MORE_TARGETS_GROUP,
              color: MORE_TARGETS_COLOUR,
              markerStyle: 'disc' as const,
            },
          ]
        : []),
    ],
    systems: targetsPlaces(on).map((system) => {
      const number = targetNumber(on, system.id64);
      return {
        system,
        groups: [number === null ? MORE_TARGETS_GROUP : TARGETS_GROUP],
        icons:
          number === null ? [] : [picture(`target-${number}`, TARGETS_COLOUR)],
      };
    }),
  };
}

/** What the panel's list says under a target. */
export function targetNote(on: TargetsOnMap, id64: string): string | null {
  const target = on.targets.find((one) => one.id64 === id64);
  if (!target) return null;
  const number = targetNumber(on, id64);
  return `${number === null ? '' : `Stop ${number} · `}${target.way} · ${target.what}`;
}

/** What a target's card says. */
export function targetOnCard(on: TargetsOnMap, id64: string): string | null {
  const note = targetNote(on, id64);
  return note && `Exobiology · ${on.lookingFor} · ${note}`;
}
