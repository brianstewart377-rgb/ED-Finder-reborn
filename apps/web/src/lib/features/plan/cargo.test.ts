import { describe, expect, it } from 'vitest';
import type { PlanCargoV1, PlanFacilityV1 } from '$lib/api';
import real from './__fixtures__/plan-cargo-real.json';
import { allTonnes, cargoStep, hasCargo, tripsAt } from './cargo';
import type { PlannerSite } from './model';

// What Plan's own check answered for a real system's plan (the fixture says
// how it was asked): as saved, before anything was built, and all built.
const saved: PlanCargoV1 = real.saved;
const beforeBuilding: PlanCargoV1 = real.before_building;
const allBuilt: PlanCargoV1 = real.all_built;
const facilities = real.facilities as PlanFacilityV1[];
const sites = real.sites.map((site): PlannerSite => ({
  ...(site as Omit<PlannerSite, 'schema' | 'name'>),
  schema: 'cpe_site_v1',
  name: '',
}));

describe("a plan's cargo", () => {
  it('is there to show while a site is still to be started', () => {
    expect(hasCargo(saved)).toBe(true);
    expect(hasCargo(beforeBuilding)).toBe(true);
    expect(hasCargo(allBuilt)).toBe(false);
  });

  it('adds a planned first port to the rest for everything planned', () => {
    // The saved plan's first port is built: its 39 planned sites are all.
    expect(saved.first_port).toBeNull();
    expect(allTonnes(saved)).toBe(353_544);
    // Before anything was built: the first port's 21,835 t and 544,872 t.
    expect(beforeBuilding.first_port?.tonnes).toBe(21_835);
    expect(allTonnes(beforeBuilding)).toBe(566_707);
    expect(allTonnes(allBuilt)).toBe(0);
  });

  it('counts trips at a hold size, a part load being one more trip', () => {
    expect(tripsAt(353_544, 257)).toBe(1_376);
    expect(tripsAt(257, 257)).toBe(1);
    expect(tripsAt(258, 257)).toBe(2);
    expect(tripsAt(0, 257)).toBe(0);
    // Without a hold size there is nothing to count trips at.
    expect(tripsAt(353_544, null)).toBeNull();
    expect(tripsAt(353_544, 0)).toBeNull();
  });

  it("names a site by its place in the plan and what it is, or the member's name for it", () => {
    const [eleventh] = saved.sites;
    expect(eleventh).toMatchObject({ site_id: 'site-11', tonnes: 8_535 });
    expect(
      cargoStep(eleventh.site_id, eleventh.facility_id, sites, facilities),
    ).toEqual({ site_id: 'site-11', step: 11, label: 'Extraction T2 L' });
    const named = sites.map((site) =>
      site.site_id === 'site-11' ? { ...site, name: 'North mine' } : site,
    );
    expect(
      cargoStep(eleventh.site_id, eleventh.facility_id, named, facilities)
        .label,
    ).toBe('North mine');
    // A site or a facility the page does not have is still named.
    expect(cargoStep('gone', 'refinery', sites, [])).toEqual({
      site_id: 'gone',
      step: null,
      label: 'refinery',
    });
  });
});
