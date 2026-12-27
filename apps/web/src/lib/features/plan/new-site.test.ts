import { beforeEach, describe, expect, it } from 'vitest';
import {
  FACILITIES,
  STEPS,
  cargoFigures,
  depotNeeds,
  untouched,
} from '$lib/features/haul/__fixtures__/plans';
import type { PlannerSite } from './model';
import {
  askedFor,
  leaveOut,
  likelyStep,
  sitesLeftOut,
  stepsItCouldBe,
  takeBackIn,
} from './new-site';
import { facilityOf } from './what-stands';

const figures = cargoFigures();
const step = (id: string, facility: string, more = {}): PlannerSite => ({
  schema: 'cpe_site_v1',
  site_id: id,
  facility_id: facility,
  body_ref: null,
  slot_kind: 'orbital',
  status: 'planned',
  name: '',
  ...more,
});

describe('which step a new site probably is', () => {
  it("is told by the game's own list: both real ones are an outpost that is a first port", () => {
    const plan = untouched();
    expect(plan[0].facility_id).toBe('orbital_outpost_industrial');
    const all = plan.map((_, index) => index);
    for (const which of [0, 1] as const) {
      const asked = askedFor({ needs: depotNeeds(which) });
      expect(Object.keys(asked)).toHaveLength(19);
      expect(likelyStep(asked, all, plan, figures)).toBe(0);
      // The same outposts built later take a sixth less: none is near.
      expect(likelyStep(asked, all.slice(1), plan, figures)).toBeNull();
      expect(
        likelyStep(asked, [0], [step('a', 'coriolis_station')], figures),
      ).toBeNull();
    }
  });

  it('is an Outpost hub by the list a real one asks for, 9,922 t with its polymers', () => {
    const asked = {
      surfacestabilisers: 1061,
      evacuationshelter: 49,
      survivalequipment: 29,
      foodcartridges: 174,
      fruitandvegetables: 87,
      ceramiccomposites: 145,
      polymers: 724,
      buildingfabricators: 290,
      emergencypowercells: 49,
      powergenerators: 25,
      aluminium: 2797,
      copper: 78,
      steel: 4051,
      computercomponents: 25,
      structuralregulators: 338,
    };
    expect(Object.values(asked).reduce((sum, one) => sum + one)).toBe(9922);
    const plan = [
      step('port', 'coriolis_station'),
      step('refinery', 'refinery', { slot_kind: 'surface' }),
      step('civilian', 'surface_hub_civilian', { slot_kind: 'surface' }),
      step('outpost', 'surface_hub_outpost', { slot_kind: 'surface' }),
    ];
    expect(likelyStep(asked, [1, 2, 3], plan, figures)).toBe(3);
    expect(likelyStep(asked, [1, 2], plan, figures)).toBeNull();
    // And among all that could be built on the ground, for one that stands
    // already and is not in the plan.
    expect(
      facilityOf(
        {
          finished: true,
          place: 'surface',
          first: false,
          economies: [],
          asked,
        },
        FACILITIES,
        figures,
      ).known,
    ).toBe('surface_hub_outpost');
  });

  it('is the first in the plan of several alike', () => {
    const takes = figures.facilities.refinery.goods;
    const plan = [
      step('port', 'coriolis_station'),
      step('comms', 'orbital_installation_comm_station'),
      step('one', 'refinery'),
      step('two', 'refinery'),
    ];
    expect(likelyStep(takes, [1, 2, 3], plan, figures)).toBe(2);
    expect(likelyStep(takes, [1, 3], plan, figures)).toBe(3);
    expect(likelyStep(takes, [], plan, figures)).toBeNull();
  });

  it('is only one that is not finished, not another site, and in orbit or on the surface as the site is', () => {
    const plan = [
      step('port', 'coriolis_station', { status: 'complete' }),
      step('one', 'orbital_outpost_civilian'),
      step('two', 'orbital_outpost_civilian', { status: 'building' }),
      step('three', 'refinery', { slot_kind: 'surface' }),
      step('four', 'orbital_outpost_civilian', { name: 'Womack Landing' }),
      step('gone', 'orbital_outpost_civilian', { status: 'demolished' }),
    ];
    const site = { market_id: 1, site_type: 'SpaceConstructionDepot' };
    const others = [
      { market_id: 1, site_name: 'Judson Depot' },
      { market_id: 2, site_name: 'Womack Landing' },
    ];
    expect(stepsItCouldBe(site, plan, others, {})).toEqual([1, 2]);
    expect(stepsItCouldBe(site, plan, others, { '3': 'one' })).toEqual([2]);
    expect(
      stepsItCouldBe(
        { ...site, site_type: 'PlanetaryConstructionDepot' },
        plan,
        others,
        {},
      ),
    ).toEqual([3]);
    expect(
      stepsItCouldBe({ ...site, site_type: null }, plan, others, {}),
    ).toEqual([1, 2, 3]);
    expect(
      stepsItCouldBe(
        site,
        STEPS.map((one) => ({ ...one, status: 'complete' })),
        others,
        {},
      ),
    ).toEqual([]);
  });
});

describe('a site that is not in the plan', () => {
  beforeEach(() => localStorage.clear());
  it('is remembered, so that it is asked about once', () => {
    expect(sitesLeftOut(localStorage)).toEqual([]);
    expect(leaveOut(localStorage, 7)).toEqual([7]);
    leaveOut(localStorage, 8);
    leaveOut(localStorage, 7);
    expect(sitesLeftOut(localStorage)).toEqual([7, 8]);
    // Until the member thinks again.
    expect(takeBackIn(localStorage, [7])).toEqual([8]);
    expect(sitesLeftOut(localStorage)).toEqual([8]);
    localStorage.setItem('edfinder.plan.not-in-plan', 'nonsense');
    expect(sitesLeftOut(localStorage)).toEqual([]);
  });
});
