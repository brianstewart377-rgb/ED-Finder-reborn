// What kind of thing a facility is, and its name on the Plan and Haul pages.
// The names themselves are the site's ($lib/words/facilities.ts); one that is
// not there yet has the catalogue's own.
import type { PlanFacilityV1 } from '$lib/api';
import { FACILITY_NAMES, facilityPlace } from '$lib/words/facilities';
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

/** The catalogue's name, with the kind where it gives several that name. */
function catalogueName(
  facility: PlanFacilityV1,
  facilities: readonly PlanFacilityV1[],
): string {
  const shared = facilities.some(
    (other) => other.id !== facility.id && other.name === facility.name,
  );
  return shared ? `${facility.name} ${facilityKind(facility)}` : facility.name;
}

/** "Civilian outpost", for where the page says beside it whether it is in
 * orbit or on the ground. Everywhere else: `facilityName`. */
export function facilityShortName(
  facility: PlanFacilityV1,
  facilities: readonly PlanFacilityV1[],
): string {
  return FACILITY_NAMES[facility.id] ?? catalogueName(facility, facilities);
}

/** "Refinery hub"; and "Civilian outpost, in orbit", as there is one on the
 * ground too. */
export function facilityName(
  facility: PlanFacilityV1,
  facilities: readonly PlanFacilityV1[],
): string {
  const place = facilityPlace(facility.id);
  const name = facilityShortName(facility, facilities);
  return place ? `${name}, ${place}` : name;
}

/** A build with where it stands: "Refinery hub on body 2", "Civilian outpost in
 * orbit at body 2", or the member's own name for it, "Home port on body 2". */
export function stepOnBody(
  step: { name: string; facility_id: string },
  facility: PlanFacilityV1 | undefined,
  facilities: readonly PlanFacilityV1[],
  body: string | null,
  link: 'on' | 'at' = 'on',
): string {
  if (step.name || !facility) {
    const name = step.name || step.facility_id;
    return body ? `${name} ${link} ${body}` : name;
  }
  const place = facilityPlace(facility.id);
  const name = facilityShortName(facility, facilities);
  if (!body) return facilityName(facility, facilities);
  return place ? `${name} ${place} at ${body}` : `${name} ${link} ${body}`;
}

/** Everything a search may find it by, in small letters: its name, and the
 * catalogue's ("Industrial T2 L"), which is the one the players' sheets have. */
export function facilitySearch(
  facility: PlanFacilityV1,
  facilities: readonly PlanFacilityV1[],
): string {
  return [
    facilityName(facility, facilities),
    facility.name,
    `${facility.name} ${facilityKind(facility)}`,
  ]
    .join(' | ')
    .toLowerCase();
}
/** Whether that has what was typed: as it stands, or word by word ("large
 * settlement"). A word of one or two letters is in too many names to count. */
export function searchFinds(words: string, typed: string): boolean {
  const wanted = typed.trim().toLowerCase();
  const each = wanted.split(/\s+/u);
  return (
    words.includes(wanted) ||
    each.every((word) => word.length > 2 && words.includes(word))
  );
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
