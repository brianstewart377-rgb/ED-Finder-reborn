import { describe, expect, it } from 'vitest';
import type { PlanCargoV1, PlanFacilityV1 } from '$lib/api';
import real from './__fixtures__/plan-cargo-real.json';
import {
  allTonnes,
  cargoStep,
  hasCargo,
  tripsPhrase,
  tripsShort,
} from './cargo';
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

  describe('trips in words', () => {
    const at = '2026-12-14T10:00:00Z';
    const one = (name: string | null, hold: number) => ({
      commander_name: name,
      hold_size_t: hold,
      hold_size_at: at,
    });

    it('counts at the one hold the account has', () => {
      const ships = { hold_size_t: 257 };
      expect(tripsPhrase(353_544, ships)).toBe(
        '1,376 trips at your hold of 257 t',
      );
      expect(tripsShort(353_544, ships)).toBe('1,376 trips');
      expect(tripsPhrase(100, ships)).toBe('1 trip at your hold of 257 t');
      // One commander with a hold of their own is still "your hold".
      expect(
        tripsPhrase(1_000, {
          hold_size_t: 500,
          commanders: [one('Test Commander One', 500)],
        }),
      ).toBe('2 trips at your hold of 500 t');
      // There are two, and the other's ship has not been seen.
      const both = ['One', 'Two'].map((who) => ({
        commander_name: `Test Commander ${who}`,
        journal_fid: who,
      }));
      expect(
        tripsPhrase(1_000, {
          hold_size_t: 500,
          commanders: [one('Test Commander One', 500)],
          my_commanders: both,
        }),
      ).toBe("2 trips at Test Commander One's hold of 500 t");
    });

    it("counts at each commander's own hold when two or more have one", () => {
      const ships = {
        // The account's newest ship is the second commander's.
        hold_size_t: 1_168,
        commanders: [
          one('Test Commander One', 1_232),
          one('Test Commander Two', 1_168),
        ],
      };
      // 14,000 t: 12 trips at 1,232 t (11.4), 12 at 1,168 t (11.99). They
      // are two ways to fly it, and never a sum: "or". Both at once is the
      // third, at both holds added up (14,000 / 2,400 is 5.8).
      expect(tripsPhrase(14_000, ships)).toBe(
        "12 trips at Test Commander One's hold of 1,232 t or 12 trips at Test Commander Two's hold of 1,168 t, or up to 6 trips each flying together",
      );
      expect(tripsShort(14_000, ships)).toBe('12 trips');
      // 14,100 t: 12 trips (11.44) and 13 (12.07).
      expect(tripsPhrase(14_100, ships)).toBe(
        "12 trips at Test Commander One's hold of 1,232 t or 13 trips at Test Commander Two's hold of 1,168 t, or up to 6 trips each flying together",
      );
      expect(tripsShort(14_100, ships)).toBe('12 or 13 trips');
      // A first port of 21,835 t at 784 t and 1,232 t: the figure that Haul's
      // top and its share-out give for the two together.
      const haulers = {
        hold_size_t: 784,
        commanders: [
          one('Test Commander One', 784),
          one('Test Commander Two', 1_232),
        ],
      };
      expect(tripsPhrase(21_835, haulers)).toBe(
        "28 trips at Test Commander One's hold of 784 t or 18 trips at Test Commander Two's hold of 1,232 t, or up to 11 trips each flying together",
      );
      // One trip each is not "up to".
      expect(tripsPhrase(1_500, haulers)).toBe(
        "2 trips at Test Commander One's hold of 784 t or 2 trips at Test Commander Two's hold of 1,232 t, or 1 trip each flying together",
      );
      // Three, one of them not named. One of them does it in one trip, so
      // flying together is no fewer and is not said.
      expect(
        tripsPhrase(1_000, {
          hold_size_t: 500,
          commanders: [
            one('Test Commander One', 500),
            one(null, 250),
            one('Test Commander Two', 1_000),
          ],
        }),
      ).toBe(
        "2 trips at Test Commander One's hold of 500 t or 4 trips at A commander's hold of 250 t or 1 trip at Test Commander Two's hold of 1,000 t",
      );
    });

    it('leaves out a commander seen only in a small ship, as Haul counts no trips for one', () => {
      // The account's newest ship is the small one: it is not counted at.
      const ships = {
        hold_size_t: 16,
        commanders: [
          one('Test Commander One', 1_232),
          one('Test Commander Two', 16),
        ],
      };
      expect(tripsPhrase(2_464, ships)).toBe(
        "2 trips at Test Commander One's hold of 1,232 t",
      );
      expect(tripsShort(2_464, ships)).toBe('2 trips');
    });

    it('counts nothing when there is no hold to count by', () => {
      for (const ships of [
        null,
        undefined,
        { hold_size_t: null },
        { hold_size_t: 0 },
        {},
      ]) {
        expect(tripsPhrase(353_544, ships)).toBeNull();
        expect(tripsShort(353_544, ships)).toBeNull();
      }
    });
  });

  it("names a site by its place in the plan and what it is, or the member's name for it", () => {
    const [eleventh] = saved.sites;
    expect(eleventh).toMatchObject({ site_id: 'site-11', tonnes: 8_535 });
    expect(
      cargoStep(eleventh.site_id, eleventh.facility_id, sites, facilities),
    ).toEqual({
      site_id: 'site-11',
      step: 11,
      label: 'Large extraction settlement',
    });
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
