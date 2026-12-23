import { describe, expect, it } from 'vitest';
import type { PlanFacilityV1 } from '$lib/api';
import recorded from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import { FACILITY_NAMES } from '$lib/words/facilities';
import {
  facilityKind,
  facilityName,
  facilityOptionLabel,
  facilitySearch,
  facilityShortName,
  searchFinds,
  stepOnBody,
} from './facility-names';

// The real catalogue, as Plan's own route answers it (recorded for the
// journeys; it has the fields added in #307).
const facilities = recorded.facilities as PlanFacilityV1[];

function facility(id: string): PlanFacilityV1 {
  return facilities.find((item) => item.id === id)!;
}

const named = (id: string) => facilityName(facility(id), facilities);

describe('facility names', () => {
  it('has a plain name for everything the catalogue has, and for nothing else', () => {
    expect(Object.keys(FACILITY_NAMES).sort()).toEqual(
      facilities.map(({ id }) => id).sort(),
    );
    for (const { id } of facilities) {
      const name = named(id);
      // No code of the sheets' ("T2 L"), and only the first word is large.
      expect(name).not.toMatch(/T\d|_/u);
      expect(name.replace('High Tech', '')).toMatch(/^[A-Z]?[a-z ,]+$/u);
    }
  });

  it('says the size first, then what it is', () => {
    expect(named('surface_settlement_industrial_t2_l')).toBe(
      'Large industrial settlement',
    );
    expect(named('surface_settlement_research_bio_t1_s')).toBe(
      'Small bio research settlement',
    );
    expect(named('refinery')).toBe('Refinery hub');
  });

  it('gives every facility a name of its own: where it is tells three pairs apart', () => {
    const names = facilities.map(({ id }) => named(id));
    expect(new Set(names).size).toBe(facilities.length);
    expect(names.filter((name) => name.includes(',')).sort()).toEqual([
      'Civilian outpost, in orbit',
      'Civilian outpost, on the ground',
      'Industrial outpost, in orbit',
      'Industrial outpost, on the ground',
      'Scientific outpost, in orbit',
      'Scientific outpost, on the ground',
    ]);
    // Where the page says it beside the name, once is enough.
    expect(
      facilityShortName(facility('orbital_outpost_civilian'), facilities),
    ).toBe('Civilian outpost');
  });

  it('names a build with its body', () => {
    const on = (facility_id: string, name = '', link?: 'at') =>
      stepOnBody(
        { name, facility_id },
        facility(facility_id),
        facilities,
        'body 2',
        link,
      );
    expect(on('refinery')).toBe('Refinery hub on body 2');
    expect(on('refinery', '', 'at')).toBe('Refinery hub at body 2');
    expect(on('orbital_outpost_civilian')).toBe(
      'Civilian outpost in orbit at body 2',
    );
    expect(on('surface_planetary_port_outpost_civilian')).toBe(
      'Civilian outpost on the ground at body 2',
    );
    expect(on('orbital_outpost_civilian', 'Home port')).toBe(
      'Home port on body 2',
    );
  });

  it('still finds every one by the name the players’ sheets have for it', () => {
    const found = (typed: string) =>
      facilities
        .filter((item) => searchFinds(facilitySearch(item, facilities), typed))
        .map(({ id }) => id);
    for (const item of facilities)
      expect(found(item.name), item.name).toContain(item.id);
    expect(found('industrial t2 l')).toEqual([
      'surface_settlement_industrial_t2_l',
    ]);
    expect(found('mining outpost')).toEqual([
      'orbital_installation_mining_outpost',
    ]);
    // And by its words, in any order.
    expect(found('settlement large').length).toBe(6);
  });

  it('builds the option label from the same name and the tier', () => {
    expect(
      facilityOptionLabel(facility('military_installation'), facilities),
    ).toBe('Military hub · T2');
    expect(facilityKind(facility('military_installation'))).toBe('hub');
  });
});
