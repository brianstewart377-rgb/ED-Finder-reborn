import { describe, expect, it } from 'vitest';
import type { PlanFacilityV1 } from '$lib/api';
import recorded from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import {
  facilityKind,
  facilityName,
  facilityOptionLabel,
} from './facility-names';

// The real catalogue, as Plan's own route answers it (recorded for the
// journeys; it has the fields added in #307).
const facilities = recorded.facilities as PlanFacilityV1[];

function facility(id: string): PlanFacilityV1 {
  return facilities.find((item) => item.id === id)!;
}

describe('facility names', () => {
  it('adds the kind only where the catalogue gives more than one facility a name', () => {
    expect(
      [
        'orbital_installation_military',
        'orbital_outpost_military',
        'military_installation',
        'orbital_outpost_civilian',
        'surface_hub_civilian',
        'orbital_outpost_scientific',
        'surface_hub_scientific',
        'orbital_outpost_industrial',
        'industrial_facility',
        'coriolis_station',
        'extraction_facility',
        'orbital_installation_relay_station',
      ].map((id) => facilityName(facility(id), facilities)),
    ).toEqual([
      'Military installation',
      'Military outpost',
      'Military hub',
      'Civilian outpost',
      'Civilian hub',
      'Scientific outpost',
      'Scientific hub',
      'Industrial outpost',
      'Industrial hub',
      'Coriolis',
      'Extraction',
      'Relay Station',
    ]);
  });

  it('gives every facility in the catalogue a name of its own', () => {
    const names = facilities.map((item) => facilityName(item, facilities));
    expect(new Set(names).size).toBe(facilities.length);
  });

  it('builds the option label from the same name and the tier', () => {
    expect(
      facilityOptionLabel(facility('military_installation'), facilities),
    ).toBe('Military hub · T2');
    expect(facilityKind(facility('military_installation'))).toBe('hub');
  });
});
