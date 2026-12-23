// The slots a member counted in the game and typed in Plan. For that member
// they are the truth: Find's "Why here?", the System page and Compare show
// them, marked "you counted", where the site otherwise says what it predicts.
// They are read from the plans this browser shows (the account's, signed in).
import type {
  EconomyCardBody,
  EconomyCardPick,
  EconomyCardRoom,
} from '$lib/api/client';
import {
  amount,
  economyLabel,
  groundSlotsWords,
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

/** What the member counted in one system; null where they counted nothing. */
export function countedSlots(
  projects: Record<string, ColonyProjectRecord>,
  systemId: string,
): CountedSlots | null {
  const project = findPlannerProject(projects, systemId);
  if (!project) return null;
  const { slots } = recordToPlanner(project);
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
 * What the member's count changes in Find's advice for one body, in one line;
 * null where it changes nothing. The number is the API's own sum with another
 * count: what the port starts with, and what each build on the ground adds.
 */
export function countChangesWords(
  pick: Pick<EconomyCardPick, 'body' | 'numbers'>,
  counted: CountedSlots | null,
): string | null {
  const mine = counted?.at(pick.body.id).ground ?? null;
  const reckoned = pick.body.ground_slots ?? null;
  const [numbers] = pick.numbers;
  if (mine === null || mine === reckoned || numbers?.ground_adds == null)
    return null;
  const against =
    reckoned === null
      ? 'which Find did not know'
      : `not the ${reckoned} Find reckoned with`;
  const lead = `With your ${slotsWords(mine, 'ground').replace(/^no /u, '0 ')}, ${against},`;
  if (pick.numbers.length > 1)
    return `${lead} there ${mine === 1 ? 'is' : 'are'} ${mine} to share between the two.`;
  const upTo = numbers.port_starts_with + mine * numbers.ground_adds;
  return `${lead} ${economyLabel(numbers.economy)} goes up to ${amount(upTo)}, not ${amount(numbers.ground_part)}.`;
}
