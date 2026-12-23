// Each facility's layouts, against the build types real sites carry in Raven
// Colonial's public data (raven-build-types-seen.json: counts only, nothing
// named) and the importer's own table, and the words a layout is shown in.
import { describe, expect, it } from 'vitest';
import catalogue from '../../../../../api/src/edfinder_api/domain/facility_catalogue_v1.json';
import seen from './__fixtures__/raven-build-types-seen.json';
import {
  FACILITY_LAYOUTS,
  facilityLayouts,
  isFacilityLayout,
  layoutChoiceWords,
  layoutWords,
  ravenLayout,
  withLayout,
} from './layouts';
import { RAVEN_DEFAULT_BUILD_TYPES } from './raven-export';
import { BUILD_TYPES, ravenBuild } from './raven-import';

const counts: Record<string, number> = seen.build_types;
// Every name the importer reads, from its table and from real Raven data,
// without Raven's "?" (a facility with no layout chosen).
const names = [
  ...new Set([...BUILD_TYPES.keys(), ...Object.keys(counts)]),
].filter((name) => !name.endsWith('?') && ravenBuild(name));
// Two other spellings the importer reads: "no truss" is no_truss, and
// "coriolis" names the station, not a layout.
const SPELLINGS = new Set(['no truss', 'coriolis']);

describe('each facility’s layouts', () => {
  it('are the importer’s names for it that real sites carry, the most common first', () => {
    for (const [facility, layouts] of FACILITY_LAYOUTS) {
      const real = names
        .filter(
          (name) =>
            ravenBuild(name)![0] === facility &&
            (counts[name] ?? 0) > 0 &&
            !SPELLINGS.has(name),
        )
        .sort((a, b) => counts[b] - counts[a]);
      expect(layouts, facility).toEqual(real);
      for (const layout of layouts)
        expect(ravenBuild(layout)?.[0], layout).toBe(facility);
    }
  });

  it('start with the one written for Raven when a site has none', () => {
    for (const [facility, layouts] of FACILITY_LAYOUTS)
      expect(layouts[0], facility).toBe(
        RAVEN_DEFAULT_BUILD_TYPES.get(facility),
      );
  });

  it('are listed for every facility the importer knows except the Asteroid base and the Ocellus, and for no other', () => {
    const known = new Set([...BUILD_TYPES.values()].map(([id]) => id));
    expect(
      [...known].filter((facility) => !FACILITY_LAYOUTS.has(facility)),
    ).toEqual(['asteroid_base', 'ocellus_station']);
    for (const facility of FACILITY_LAYOUTS.keys())
      expect(known.has(facility), facility).toBe(true);
    // Raven writes "asteroid" for an asteroid base whichever its layout, and
    // the Ocellus's one name is its own: neither is a layout to choose.
    expect(counts.asteroid).toBeGreaterThan(0);
    expect(counts.ice ?? 0).toBe(0);
    expect(facilityLayouts('asteroid_base')).toEqual([]);
    expect(facilityLayouts('ocellus_station')).toEqual([]);
    // The catalogue's colony ship has no Raven name at all.
    expect(
      catalogue.templates.some((template) => template.id === 'colony_ship'),
    ).toBe(true);
    expect(facilityLayouts('colony_ship')).toEqual([]);
  });

  it('belong to one facility each', () => {
    expect(isFacilityLayout('refinery', 'silenus')).toBe(true);
    expect(isFacilityLayout('coriolis_station', 'quad_truss')).toBe(true);
    expect(isFacilityLayout('dodecahedron_t3', 'quad_truss')).toBe(false);
    expect(isFacilityLayout('refinery', 'Silenus')).toBe(false);
    const all = [...FACILITY_LAYOUTS.values()].flat();
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('the layout of a site imported from Raven', () => {
  it('is Raven’s build type where it is one of the facility’s layouts', () => {
    expect(ravenLayout('refinery', 'silenus')).toBe('silenus');
    expect(ravenLayout('coriolis_station', 'quad_truss')).toBe('quad_truss');
    // A spelling Raven also writes.
    expect(ravenLayout('coriolis_station', 'no truss')).toBe('no_truss');
  });

  it('is none where Raven has the facility but no layout', () => {
    // "euthenia?": a Mining installation of either layout.
    expect(
      ravenLayout('orbital_installation_mining_outpost', 'euthenia?'),
    ).toBe(undefined);
    expect(ravenLayout('coriolis_station', 'coriolis')).toBe(undefined);
    expect(ravenLayout('asteroid_base', 'asteroid')).toBe(undefined);
    expect(ravenLayout('ocellus_station', 'ocellus')).toBe(undefined);
    // Another facility's layout.
    expect(ravenLayout('refinery', 'quad_truss')).toBe(undefined);
  });
});

describe('a layout in words', () => {
  it('is written as the game writes it', () => {
    expect(layoutWords('silenus')).toBe('Silenus');
    expect(layoutWords('no_truss')).toBe('No truss');
    expect(layoutWords('quad_truss')).toBe('Quad truss');
    // Raven's names for the no-truss Dodecahedron and the two hubs' Tellus.
    expect(layoutWords('dodec')).toBe('No truss');
    expect(layoutWords('tellus_e')).toBe('Tellus');
    expect(layoutWords('tellus_i')).toBe('Tellus');
  });

  it('goes after the facility’s name, and nothing goes there without one', () => {
    expect(withLayout('Refinery', 'silenus')).toBe('Refinery (Silenus)');
    expect(withLayout('Coriolis', 'dual_truss')).toBe('Coriolis (Dual truss)');
    expect(withLayout('Coriolis', undefined)).toBe('Coriolis');
  });

  it('marks the most common of several as a choice, and not an only one', () => {
    const coriolis = facilityLayouts('coriolis_station');
    expect(coriolis.map((_, at) => layoutChoiceWords(coriolis, at))).toEqual([
      'No truss (most common)',
      'Quad truss',
      'Dual truss',
    ]);
    expect(layoutChoiceWords(facilityLayouts('refinery'), 0)).toBe('Silenus');
  });
});
