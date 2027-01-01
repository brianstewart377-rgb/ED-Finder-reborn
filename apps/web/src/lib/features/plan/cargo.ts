// A plan's cargo for the Plan page: what the planned sites take to build, as
// the check sends it (`cargo` in its answer), and the trips that is.
import { figure } from '$lib/words/figures';
import type { PlanCargoV1, PlanFacilityV1 } from '$lib/api';
import type { HaulAnswer } from '$lib/api/client';
import {
  commanderHolds,
  commanderName,
  fewerTogether,
  isHauler,
  tonnes,
  tripsText,
  whoseHold,
} from '$lib/features/haul/haul';
import { facilityName } from './facility-names';
import type { PlannerSite } from './model';

/** The member's Haul answer, which says the hold size of their ship. */
export const HAUL_HOLD_KEY = ['ed-finder', 'haul-hold'] as const;

/** Whether anything is still to be started. */
export function hasCargo(cargo: PlanCargoV1): boolean {
  return cargo.first_port !== null || cargo.sites.length > 0;
}

/** The first port, where it is still planned, and every other planned site. */
export function allTonnes(cargo: PlanCargoV1): number {
  return cargo.tonnes + (cargo.first_port?.tonnes ?? 0);
}

/** What Haul knows of the member's ships, as far as trips go. */
export type Ships = Pick<
  HaulAnswer,
  'hold_size_t' | 'commanders' | 'my_commanders'
>;

/** The holds to count trips at. When two or more of the member's commanders
 * have a hauler's hold of their own, one for each, named, as on the Haul
 * page. Otherwise the one hold there is: the only commander with a hauler's
 * hold, else the account's newest ship, named where the other has none that is
 * known. A commander seen only in a small ship is left out, as Haul counts no
 * trips for one. Empty when there is no hold to count by. */
function holdsFor(
  haul: Ships | null | undefined,
): { name: string | null; hold: number }[] {
  if (!haul) return [];
  const own = commanderHolds(haul.commanders).filter((one) =>
    isHauler(one.hold_size_t),
  );
  if (own.length >= 2)
    return own.map((one) => ({
      name: commanderName(one),
      hold: one.hold_size_t,
    }));
  const [name, hold] =
    own.length === 1
      ? [own[0].commander_name?.trim() || null, own[0].hold_size_t]
      : [whoseHold(haul), haul.hold_size_t];
  return hold && hold > 0 ? [{ name, hold }] : [];
}

/** The trips to carry that much, in a sentence's words: "12 trips at your
 * hold of 784 t". Two commanders are two ways to fly it, not a sum, so they
 * are joined with "or", and both flying at the same time is the third: "28
 * trips at Test Commander One's hold of 784 t or 18 trips at Test Commander
 * Two's hold of 1,232 t, or up to 11 trips each flying together" (the figure
 * Haul gives for the two together). Null when there is no hold to count by. */
export function tripsPhrase(
  amount: number,
  haul: Ships | null | undefined,
): string | null {
  const holds = holdsFor(haul);
  const parts = holds.map(
    ({ name, hold }) =>
      `${tripsText(Math.ceil(amount / hold))} at ${name === null ? 'your' : `${name}'s`} hold of ${tonnes(hold)}`,
  );
  if (parts.length === 0) return null;
  const together = fewerTogether(
    amount,
    holds.map(({ hold }) => hold),
  );
  return `${parts.join(' or ')}${
    together === null
      ? ''
      : `, or ${together === 1 ? '' : 'up to '}${tripsText(together)} each flying together`
  }`;
}

/** The same count for a table's cell: "12 trips", or with two commanders
 * "12 or 13 trips" (one figure when they come to the same). Null when there
 * is no hold to count by. */
export function tripsShort(
  amount: number,
  haul: Ships | null | undefined,
): string | null {
  const counts = [
    ...new Set(holdsFor(haul).map(({ hold }) => Math.ceil(amount / hold))),
  ];
  if (counts.length === 0) return null;
  if (counts.length === 1) return tripsText(counts[0]);
  return `${counts.map((count) => figure(count)).join(' or ')} trips`;
}

/** A planned site for the page: its place in the plan and what to call it
 * (its own name, else what kind of facility it is). */
export interface CargoStep {
  site_id: string;
  step: number | null;
  label: string;
}

export function cargoStep(
  siteId: string,
  facilityId: string,
  sites: readonly PlannerSite[],
  facilities: readonly PlanFacilityV1[],
): CargoStep {
  const index = sites.findIndex((site) => site.site_id === siteId);
  const facility = facilities.find((item) => item.id === facilityId);
  return {
    site_id: siteId,
    step: index < 0 ? null : index + 1,
    label:
      sites[index]?.name ||
      (facility ? facilityName(facility, facilities) : facilityId),
  };
}
