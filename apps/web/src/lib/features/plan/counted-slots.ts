// The slots a member counted in the game and typed in Plan. For that member
// they are the truth: Find's "Why here?", the System page and Compare show
// them, marked "you counted", where the site otherwise says what it predicts, and
// their numbers go by them.
// They are read from the plans this browser shows (the account's, signed in).
import type {
  EconomyCardBody,
  EconomyCardPick,
  EconomyCardRoom,
} from '$lib/api/client';
import {
  groundSlotsWords,
  summaryWords,
} from '$lib/features/explore/economy-words';
import type { ColonyProjectRecord } from '$lib/persistence/storage';
import { findPlannerProject, recordToPlanner } from './model';
import { isKeepMark } from './kept-free';

/** What was counted at one body; null for what was not. */
export interface CountedAt {
  readonly ground: number | null;
  readonly orbital: number | null;
}
export interface CountedSum {
  readonly slots: number;
  /** How many bodies that is the sum of. */
  readonly bodies: number;
}
export interface CountedSlots {
  readonly ground: CountedSum;
  readonly orbital: CountedSum;
  readonly at: (bodyId: string) => CountedAt;
}

const NOT_COUNTED: CountedAt = { ground: null, orbital: null };

function slotsOf(
  projects: Record<string, ColonyProjectRecord>,
  systemId: string,
) {
  const project = findPlannerProject(projects, systemId);
  return project ? recordToPlanner(project).slots : null;
}

/** The ground slots they counted, by the body's id, for the API to work out what
 * they come to; null where they counted none. */
export function countedGround(
  projects: Record<string, ColonyProjectRecord>,
  systemId: string,
): Record<string, number> | null {
  const counts = Object.entries(slotsOf(projects, systemId) ?? {}).flatMap(
    ([ref, { surface_slots }]): [string, number][] =>
      surface_slots !== null && /^\d{1,20}$/u.test(ref)
        ? [[ref, surface_slots]]
        : [],
  );
  return counts.length ? Object.fromEntries(counts) : null;
}

/** What the member counted in one system; null where they counted nothing. */
export function countedSlots(
  projects: Record<string, ColonyProjectRecord>,
  systemId: string,
): CountedSlots | null {
  const slots = slotsOf(projects, systemId);
  if (!slots) return null;
  const sum = (kind: 'surface_slots' | 'orbital_slots'): CountedSum => {
    const counts = Object.entries(slots)
      .flatMap(([ref, one]) => (isKeepMark(ref) ? [] : one[kind]))
      .filter((one) => one !== null);
    return {
      slots: counts.reduce((total, one) => total + one, 0),
      bodies: counts.length,
    };
  };
  const ground = sum('surface_slots');
  const orbital = sum('orbital_slots');
  if (!ground.bodies && !orbital.bodies) return null;
  return {
    ground,
    orbital,
    at: (bodyId) =>
      Object.hasOwn(slots, bodyId)
        ? {
            ground: slots[bodyId].surface_slots,
            orbital: slots[bodyId].orbital_slots,
          }
        : NOT_COUNTED,
  };
}

/** Whether every body that can have such slots was counted: the sum is then
 * the system's, and stands in the prediction's place. */
export function allCounted(
  counted: CountedSlots | null,
  room: Pick<EconomyCardRoom, 'landable_bodies' | 'bodies_known'> | null,
): { ground: boolean; orbital: boolean } {
  const all = (bodies: number, of: number | undefined) =>
    of !== undefined && of > 0 && bodies >= of;
  return {
    ground: all(counted?.ground.bodies ?? 0, room?.landable_bodies),
    orbital: all(counted?.orbital.bodies ?? 0, room?.bodies_known),
  };
}

const slotsWords = (count: number, kind: 'ground' | 'orbital'): string =>
  `${count || 'no'} ${kind} ${count === 1 ? 'slot' : 'slots'}`;
const bodiesWords = (count: number): string =>
  `${count} ${count === 1 ? 'body' : 'bodies'}`;

/** "You counted 4 ground slots and 3 orbital slots at LP 634-1 2". */
export function countedHereWords(
  at: CountedAt | undefined,
  name: string,
): string | null {
  const parts = [
    at?.ground != null && slotsWords(at.ground, 'ground'),
    at?.orbital != null && slotsWords(at.orbital, 'orbital'),
  ].filter(Boolean);
  return parts.length ? `You counted ${parts.join(' and ')} at ${name}` : null;
}

/**
 * Find's figure for a body takes its port to stand in orbit there. About 1
 * body in 13 that Find names has no slot in orbit: the port then stands on the
 * ground, takes one of the ground slots, and the figure is lower (840% became
 * 720% in one real case). The figure itself is the nightly work's and is not
 * changed here. This is said only where the member counted no orbital slot at
 * that body, which is all the page has to know it by; null otherwise.
 */
export function noOrbitWords(
  at: CountedAt | undefined,
  body: Pick<EconomyCardBody, 'name' | 'is_landable'>,
): string | null {
  if (at?.orbital !== 0) return null;
  const needs = `The sum below needs one free slot in orbit at ${body.name} for the port, and you counted none.`;
  return body.is_landable === true
    ? `${needs} With the port on the ground it takes one ground slot, and the figure is lower.`
    : needs;
}

/** "You counted 40 ground slots at 9 bodies and 28 orbital slots at 12", or
 * one kind alone where the other is said elsewhere. */
export function countedSystemWords(
  counted: CountedSlots | null,
  kinds: readonly ('ground' | 'orbital')[] = ['ground', 'orbital'],
): string | null {
  const said = kinds.filter((kind) => counted && counted[kind].bodies > 0);
  if (!counted || !said.length) return null;
  const parts = said.map((kind, index) => {
    const { slots, bodies } = counted[kind];
    const where = index === 0 ? bodiesWords(bodies) : String(bodies);
    return `${slotsWords(slots, kind)} at ${where}`;
  });
  return `You counted ${parts.join(' and ')}`;
}

/** A body's room: the member's own count, or else what the site predicts. */
export function bodyRoomWords(
  body: EconomyCardBody,
  counted: CountedSlots | null,
): string {
  const at = counted?.at(body.id);
  const here = countedHereWords(at, body.name);
  if (!here) return groundSlotsWords(body);
  return at?.ground == null && body.is_landable === true
    ? `${groundSlotsWords(body)}; ${here.charAt(0).toLowerCase()}${here.slice(1)}`
    : here;
}

/**
 * What the member's counts change in what Find says of a system; null where they
 * change nothing. Both are the API's own cards: Find's, and the same with their
 * counts in the place of the predicted slots. The best body can be another one.
 */
export function countChangesWords(
  predicted: readonly EconomyCardPick[],
  mine: readonly EconomyCardPick[],
  system: string | null | undefined,
): string | null {
  const before = summaryWords(predicted, system);
  const after = summaryWords(mine, system);
  return before === after ? null : after || 'no body suits it';
}
