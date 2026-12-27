// The rows of the "Compare all" table, worked out from the real catalogue as
// Plan's own route answers it (recorded for the journeys, with the fields
// added in #307). The table itself is tested in FacilityTable.test.ts.
import { describe, expect, it } from 'vitest';
import type { PlanFacilityV1 } from '$lib/api';
import recorded from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import {
  DEFAULT_FACILITY_SORT,
  NO_ECONOMY,
  NO_FACILITY_FILTERS,
  economyChoices,
  facilityTableRows,
  filterFacilityRows,
  nextFacilitySort,
  sortFacilityRows,
  type FacilityFilters,
  type FacilitySortKey,
  type FacilityTableRow,
} from './facility-table';

const facilities = recorded.facilities as PlanFacilityV1[];
const rows = facilityTableRows(facilities);

function row(facilityId: string): FacilityTableRow {
  return rows.find((item) => item.facility.id === facilityId)!;
}

function ids(list: readonly FacilityTableRow[]): string[] {
  return list.map((item) => item.facility.id);
}

function filter(filters: Partial<FacilityFilters>): string[] {
  return ids(filterFacilityRows(rows, { ...NO_FACILITY_FILTERS, ...filters }));
}

function isSurface(facility: PlanFacilityV1): boolean {
  return facility.allowed_location.includes('surface');
}

describe('a row of the table', () => {
  it('has one row for every facility of the catalogue', () => {
    expect(rows).toHaveLength(55);
    expect(ids(rows).sort()).toEqual(facilities.map((item) => item.id).sort());
  });

  it('names a facility as the picker does, with its kind where names are shared', () => {
    expect(row('coriolis_station').name).toBe('Coriolis');
    expect(row('orbital_installation_military').name).toBe(
      'Military installation',
    );
    expect(row('orbital_outpost_military').name).toBe('Military outpost');
    expect(row('military_installation').name).toBe('Military hub');
  });

  it('says where it goes, and the kind of place it needs, in words', () => {
    expect(row('asteroid_base')).toMatchObject({
      where: 'Orbital starport',
      whereDetail: 'ring or belt',
      whereWords: 'Orbital, around a ringed body or in an asteroid belt',
      surface: false,
    });
    expect(row('coriolis_station')).toMatchObject({
      where: 'Orbital starport',
      whereDetail: '',
      whereWords: 'Orbital, not in an asteroid belt',
    });
    expect(row('orbital_outpost_civilian').where).toBe('Orbital outpost');
    expect(row('orbital_installation_satellite').where).toBe(
      'Orbital installation',
    );
    expect(row('planetary_port')).toMatchObject({
      where: 'Surface port',
      whereDetail: 'landable body',
      surface: true,
    });
    expect(row('surface_settlement_tourism_t2_l').where).toBe(
      'Surface settlement',
    );
    expect(row('surface_hub_exploration').where).toBe('Surface hub');
  });

  it("gives the catalogue's points with true minus signs, and marks the ports whose price goes up", () => {
    expect(row('coriolis_station')).toMatchObject({
      costs: '\u22123 T2',
      earns: '+1 T3',
      rises: true,
    });
    expect(row('orbis_t3')).toMatchObject({
      costs: '\u22126 T3',
      earns: '',
      rises: true,
    });
    expect(row('planetary_port').rises).toBe(true);
    expect(row('asteroid_base').rises).toBe(true);
    // A Tier 1 port and the installations are not counted as ports.
    expect(row('orbital_outpost_civilian')).toMatchObject({
      costs: '',
      earns: '+1 T2',
      rises: false,
    });
    expect(row('surface_settlement_agriculture_t2_l')).toMatchObject({
      costs: '\u22121 T2',
      earns: '+2 T3',
      rises: false,
    });
    expect(rows.filter((item) => item.rises)).toHaveLength(
      facilities.filter((item) => item.escalating_port_tier != null).length,
    );
  });

  it('gives its pad, economy, stats, what it needs first and what it unlocks in words', () => {
    const military = row('orbital_installation_military');
    expect(military.pad).toBeNull();
    expect(military.economy?.words).toBe('Military');
    expect(military.needs).toEqual(['Military settlement']);
    expect(military.stats.map((stat) => [stat.key, stat.value])).toEqual([
      ['security', '+7'],
      ['tech_level', '0'],
      ['wealth', '0'],
      ['standard_of_living', '0'],
      ['development_level', '0'],
    ]);
    expect(military.unlocks).toEqual([
      {
        kind: 'For the whole system',
        text: 'Military Hub, Shipyard at Tier 1 surface ports, Outfitting at non-Military Outposts and non-Industrial Tier 1 surface ports',
      },
    ]);
    expect(row('coriolis_station').economy?.words).toBe(
      "Takes the body's economies",
    );
    expect(row('surface_settlement_agriculture_t1_m').pad?.words).toBe(
      'Small or Large',
    );
    expect(row('surface_hub_outpost').needs).toEqual(['Space farm']);
  });
});

describe('the filters', () => {
  it('lets everything through with no filter on', () => {
    expect(filter({})).toEqual(ids(rows));
  });

  it('keeps orbital or surface facilities, with ringed orbits as orbital', () => {
    const orbital = filter({ where: 'orbital' });
    const surface = filter({ where: 'surface' });
    expect(orbital).toHaveLength(24);
    expect(surface).toHaveLength(31);
    expect(orbital).toContain('asteroid_base');
    expect(
      orbital.every((id) => !isSurface(row(id).facility)) &&
        surface.every((id) => isSurface(row(id).facility)),
    ).toBe(true);
  });

  it('keeps one tier', () => {
    for (const [tier, count] of [
      [1, 23],
      [2, 28],
      [3, 4],
    ]) {
      const kept = filter({ tier });
      expect(kept).toHaveLength(count);
      expect(kept.every((id) => row(id).facility.tier === tier)).toBe(true);
    }
  });

  it('keeps one economy, colony ports and facilities with none included', () => {
    expect(filter({ economy: 'HighTech' })).toHaveLength(10);
    expect(filter({ economy: 'Colony' })).toEqual(
      ids(rows.filter((item) => item.facility.economy === 'Colony')),
    );
    expect(filter({ economy: NO_ECONOMY }).sort()).toEqual([
      'orbital_installation_comm_station',
      'orbital_installation_government',
      'orbital_installation_satellite',
      'surface_hub_civilian',
      'surface_hub_outpost',
    ]);
  });

  it('keeps only what passes every filter at once', () => {
    expect(
      filter({ where: 'surface', tier: 2, economy: 'Tourism' }).sort(),
    ).toEqual([
      'surface_hub_exploration',
      'surface_settlement_tourism_t1_m',
      'surface_settlement_tourism_t1_s',
      'surface_settlement_tourism_t2_l',
    ]);
    expect(
      filter({ where: 'surface', tier: 2, economy: 'Tourism', search: 'hub' }),
    ).toEqual(['surface_hub_exploration']);
    expect(filter({ where: 'orbital', tier: 3, economy: 'Tourism' })).toEqual(
      [],
    );
  });

  it('searches names and kinds, whatever their case', () => {
    expect(filter({ search: '  MILITARY ' }).sort()).toEqual([
      'military_installation',
      'orbital_installation_military',
      'orbital_outpost_military',
      'surface_settlement_military_t1_m',
      'surface_settlement_military_t1_s',
      'surface_settlement_military_t2_l',
    ]);
    expect(filter({ search: 'starport' }).sort()).toEqual([
      'asteroid_base',
      'coriolis_station',
      'dodecahedron_t3',
      'ocellus_station',
      'orbis_t3',
    ]);
    expect(filter({ search: 'hub' })).toEqual(
      ids(rows.filter((item) => item.kind === 'hub')),
    );
  });

  it('offers each economy of the catalogue once, in words, then none', () => {
    expect(economyChoices(rows)).toEqual([
      { value: 'Agriculture', label: 'Agriculture' },
      { value: 'Contraband', label: 'Contraband' },
      { value: 'Extraction', label: 'Extraction' },
      { value: 'HighTech', label: 'High Tech' },
      { value: 'Industrial', label: 'Industrial' },
      { value: 'Military', label: 'Military' },
      { value: 'Refinery', label: 'Refinery' },
      { value: 'Colony', label: "Takes the body's economies" },
      { value: 'Tourism', label: 'Tourism' },
      { value: NO_ECONOMY, label: 'No economy' },
    ]);
  });
});

describe('sorting', () => {
  /** What a column is sorted by, for checking the order. */
  const value: Record<FacilitySortKey, (item: FacilityTableRow) => unknown> = {
    name: (item) => item.name,
    where: (item) => item.where,
    tier: (item) => item.facility.tier,
    pad: (item) => item.pad?.short ?? '',
    economy: (item) => item.economy?.words ?? '',
    costs: (item) => [
      item.facility.green_cp_cost,
      item.facility.yellow_cp_cost,
    ],
    earns: (item) => [
      item.facility.green_cp_generated,
      item.facility.yellow_cp_generated,
    ],
    security: (item) => item.facility.stats?.security,
    tech_level: (item) => item.facility.stats?.tech_level,
    wealth: (item) => item.facility.stats?.wealth,
    standard_of_living: (item) => item.facility.stats?.standard_of_living,
    development_level: (item) => item.facility.stats?.development_level,
    needs: (item) => item.needs.join(' and '),
    unlocks: (item) => item.unlocks.map((unlock) => unlock.text).join(' · '),
  };

  function sorted(key: FacilitySortKey, descending = false) {
    return sortFacilityRows(rows, { key, descending });
  }

  it('opens by kind, as the picker lists them: starports first, the highest tier first, then by name', () => {
    const order = sortFacilityRows(rows, DEFAULT_FACILITY_SORT);
    expect(ids(order.slice(0, 5))).toEqual([
      'dodecahedron_t3',
      'ocellus_station',
      'orbis_t3',
      'coriolis_station',
      'asteroid_base',
    ]);
    expect(order.map((item) => item.kind)).toEqual(
      [...order.map((item) => item.kind)].sort(
        (a, b) =>
          [
            'starport',
            'outpost',
            'installation',
            'port',
            'settlement',
            'hub',
          ].indexOf(a) -
          [
            'starport',
            'outpost',
            'installation',
            'port',
            'settlement',
            'hub',
          ].indexOf(b),
      ),
    );
    expect(order.at(-1)?.kind).toBe('hub');
  });

  it('sorts by name, A to Z and back', () => {
    const names = sorted('name').map((item) => item.name);
    expect(names[0]).toBe('Asteroid base');
    expect(names.at(-1)).toBe('Tourist installation');
    expect(names).toEqual(
      [...names].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
    );
    expect(sorted('name', true).map((item) => item.name)).toEqual(
      [...names].reverse(),
    );
  });

  it('sorts numbers from the lowest, and the lowest last the second time', () => {
    const tiers = sorted('tier').map((item) => item.facility.tier);
    expect(tiers).toEqual([...tiers].sort((a, b) => a - b));
    expect(sorted('tier', true)[0].facility.tier).toBe(3);
    const security = sorted('security').map(
      (item) => item.facility.stats?.security ?? 0,
    );
    expect(security[0]).toBe(-4);
    expect(security.at(-1)).toBe(10);
    expect(security).toEqual([...security].sort((a, b) => a - b));
    expect(sorted('security', true)[0].facility.id).toBe(
      'military_installation',
    );
  });

  it('sorts pads by the largest of each facility, none first', () => {
    const pads = sorted('pad').map((item) => item.pad?.short ?? '');
    const largest = (pad: string) =>
      Math.max(0, ...pad.split('/').map((size) => ' SML'.indexOf(size)));
    expect(pads.map(largest)).toEqual(
      [...pads.map(largest)].sort((a, b) => a - b),
    );
    expect(pads[0]).toBe('');
    expect(largest(pads.at(-1)!)).toBe(3);
    // "S/L" can have a large pad, so it is among the large ones.
    expect(pads.indexOf('S/L')).toBeGreaterThan(pads.lastIndexOf('M'));
  });

  it('sorts points by Tier 3 points first, then Tier 2', () => {
    const costs = sorted('costs');
    expect(costs[0].costs).toBe('');
    expect(ids(costs.slice(-4)).sort()).toEqual([
      'dodecahedron_t3',
      'ocellus_station',
      'orbis_t3',
      'planetary_port',
    ]);
    // The Tier 2 ports' 3 points come after every 1-point facility.
    expect(ids(costs.slice(-6, -4)).sort()).toEqual([
      'asteroid_base',
      'coriolis_station',
    ]);
    expect(sorted('earns', true)[0].earns).toBe('+2 T3');
  });

  it('turns every column round exactly the second time', () => {
    for (const key of Object.keys(value) as FacilitySortKey[]) {
      expect(ids(sorted(key, true)), key).toEqual(ids(sorted(key)).reverse());
    }
  });

  it('keeps each column in order, ties as the picker lists them', () => {
    for (const key of [
      'tier',
      'wealth',
      'development_level',
    ] as FacilitySortKey[]) {
      const order = sorted(key);
      const numbers = order.map((item) => value[key](item) as number);
      expect(numbers, key).toEqual([...numbers].sort((a, b) => a - b));
    }
    for (const key of ['economy', 'needs', 'unlocks'] as FacilitySortKey[]) {
      const texts = sorted(key).map((item) => value[key](item) as string);
      expect(texts, key).toEqual(
        [...texts].sort((a, b) =>
          a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }),
        ),
      );
      // A facility with nothing to show is among the lowest.
      expect(texts[0], key).toBe('');
    }
  });

  it('sorts a new column from the lowest, and turns the same column round', () => {
    expect(nextFacilitySort(DEFAULT_FACILITY_SORT, 'tier')).toEqual({
      key: 'tier',
      descending: false,
    });
    expect(
      nextFacilitySort({ key: 'tier', descending: false }, 'tier'),
    ).toEqual({ key: 'tier', descending: true });
    expect(nextFacilitySort({ key: 'tier', descending: true }, 'tier')).toEqual(
      {
        key: 'tier',
        descending: false,
      },
    );
    expect(nextFacilitySort({ key: 'tier', descending: true }, 'name')).toEqual(
      {
        key: 'name',
        descending: false,
      },
    );
  });
});
