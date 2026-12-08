// A plan's cargo for the Plan page: what the planned sites take to build, as
// the check sends it (`cargo` in its answer), and the trips that is.
import type { PlanCargoV1, PlanFacilityV1 } from '$lib/api';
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

/** Trips to carry that much at `hold` tonnes a trip; none where the hold
 * size is not known. */
export function tripsAt(tonnes: number, hold: number | null): number | null {
  return hold !== null && hold > 0 ? Math.ceil(tonnes / hold) : null;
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
  return {
    site_id: siteId,
    step: index < 0 ? null : index + 1,
    label:
      sites[index]?.name ||
      facilities.find((facility) => facility.id === facilityId)?.name ||
      facilityId,
  };
}
