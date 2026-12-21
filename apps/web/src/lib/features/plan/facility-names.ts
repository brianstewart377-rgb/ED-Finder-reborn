// What Plan calls a facility, the same in the facility picker, the site card
// and anywhere else a facility is named: the catalogue's name, with its kind
// added where the catalogue gives more than one facility that name.
import type { PlanFacilityV1 } from '$lib/api';
import { withLayout } from './layouts';

export type FacilityKind =
  'starport' | 'outpost' | 'installation' | 'port' | 'settlement' | 'hub';

/**
 * What kind of facility it is, in the words of the facility picker's sections
 * (Orbital starports, outposts and installations; Surface ports, settlements
 * and hubs), so the card and the picker call a facility the same thing.
 */
export function facilityKind(facility: PlanFacilityV1): FacilityKind {
  if (facility.allowed_location.includes('surface')) {
    if (facility.is_port) return 'port';
    // Most catalogue categories describe economies, so the stable settlement
    // ids tell settlements from hubs within those categories.
    return facility.category === 'settlement' ||
      facility.id.startsWith('surface_settlement_')
      ? 'settlement'
      : 'hub';
  }
  if (facility.is_port) return facility.tier > 1 ? 'starport' : 'outpost';
  return 'installation';
}

/**
 * "Coriolis". Where the catalogue has more than one facility of the same name
 * (three are called "Military"), the kind is added to tell them apart:
 * "Military installation", "Military outpost", "Military hub".
 */
export function facilityName(
  facility: PlanFacilityV1,
  facilities: readonly PlanFacilityV1[],
): string {
  const shared = facilities.some(
    (other) => other.id !== facility.id && other.name === facility.name,
  );
  return shared ? `${facility.name} ${facilityKind(facility)}` : facility.name;
}

/** "Coriolis · T2", "Military installation · T2": a name and its tier, with
 * a site's layout after the name when one is given: "Coriolis (Quad truss) ·
 * T2". */
export function facilityOptionLabel(
  facility: PlanFacilityV1,
  facilities: readonly PlanFacilityV1[],
  layout?: string,
): string {
  return `${withLayout(facilityName(facility, facilities), layout)} · T${facility.tier}`;
}
