// "Leave empty": free slots the member keeps for themselves. Plan's own
// suggestions (the solver, "What could this body have?", "I want it to sell")
// build in none of them. The member still can.
//
// The marks are kept among the plan's slot counts, under a name of their own
// beside the body's ("keep:<body>"), in the same shape. So they go wherever
// the counts go (this browser, the account, a copy, the plan's file, Undo)
// without the plan's own form changing: a plan from before has none, and a
// page or a server from before passes them on as it finds them.
import type {
  PlanBodiesV1,
  PlanKeepFreeV1,
  PlanRequestV1,
} from '$lib/api/client';
import {
  countLocationSlots,
  locationAliases,
  locationSlots,
  type PlannerModel,
} from './model';

const MARK = 'keep:';
/** Every free slot, however many there are: no body has more. */
export const ALL = 64;

export interface KeptFree {
  orbital: number;
  surface: number;
}

/** Whether a name among the slot counts is a mark, and not a body. */
export const isKeepMark = (ref: string): boolean => ref.startsWith(MARK);
/** The body a mark is for. */
export const markedBody = (mark: string): string => mark.slice(MARK.length);

/** How many free slots of a body are to stay empty. */
export function keptFree(
  model: PlannerModel,
  data: PlanBodiesV1 | undefined,
  bodyRef: string,
): KeptFree {
  const mark = locationAliases(data, bodyRef)
    .map((ref) => model.slots[MARK + ref])
    .find(Boolean);
  return {
    orbital: mark?.orbital_slots ?? 0,
    surface: mark?.surface_slots ?? 0,
  };
}

/** The plan with another number of slots to leave empty on a body. */
export function setKeptFree(
  model: PlannerModel,
  data: PlanBodiesV1 | undefined,
  bodyRef: string,
  change: Partial<KeptFree>,
): PlannerModel {
  const next = { ...keptFree(model, data, bodyRef), ...change };
  const marks = new Set(
    locationAliases(data, bodyRef).map((ref) => MARK + ref),
  );
  const slots = Object.fromEntries(
    Object.entries(model.slots).filter(([ref]) => !marks.has(ref)),
  );
  if (next.orbital || next.surface)
    slots[MARK + bodyRef] = {
      orbital_slots: Math.min(ALL, next.orbital),
      surface_slots: Math.min(ALL, next.surface),
    };
  return { ...model, slots };
}

/** The marks as the site's routes take them, by the request's own bodies. */
export function keepFreeOf(
  model: PlannerModel,
  data: PlanBodiesV1,
  request: PlanRequestV1,
): PlanKeepFreeV1[] {
  if (!Object.keys(model.slots).some(isKeepMark)) return [];
  return (request.bodies ?? []).flatMap(({ body_ref }) => {
    const kept = keptFree(model, data, body_ref);
    return kept.orbital || kept.surface ? [{ body_ref, ...kept }] : [];
  });
}

/** How many free slots that keeps empty, on how many bodies; those whose
 * count nobody knows are not in it. */
export function keptInAll(
  model: PlannerModel,
  data: PlanBodiesV1,
  kept: readonly PlanKeepFreeV1[],
): { slots: number; bodies: number } {
  const each = kept.map((one) => {
    const slots = locationSlots(model, data, one.body_ref);
    const used = countLocationSlots(model, data, one.body_ref);
    const free = (kind: 'orbital' | 'surface') =>
      Math.min(
        one[kind] ?? 0,
        Math.max(0, (slots?.[`${kind}_slots`] ?? 0) - used[`${kind}_slots`]),
      );
    return free('orbital') + free('surface');
  });
  return {
    slots: each.reduce((sum, count) => sum + count, 0),
    bodies: each.filter(Boolean).length,
  };
}
