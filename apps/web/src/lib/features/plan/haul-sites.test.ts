import { describe, expect, it } from 'vitest';
import {
  SHIP_MARKET,
  SHIP_SYSTEM,
  TWO_SITE_MARKETS,
  TWO_SITE_SYSTEM,
  realSites,
} from '$lib/features/haul/__fixtures__/real-sites';
import {
  countsText,
  followsTheGame,
  linkPatch,
  loadJoined,
  planStep,
  plainName,
  progressText,
  rememberFollowing,
  saveJoined,
  siteOfStep,
  siteSlotKind,
  sitesBySystem,
  sitesForStep,
  sitesIn,
  statusToSet,
  statusWord,
  stepsToChoose,
} from './haul-sites';
import type { PlannerSite } from './model';

const sites = realSites();
const ship = sites.find((site) => site.market_id === SHIP_MARKET)!;

function planned(
  name: string,
  status: PlannerSite['status'] = 'planned',
): PlannerSite {
  return {
    schema: 'cpe_site_v1',
    site_id: `site-${name}`,
    facility_id: 'orbital_outpost_commercial',
    body_ref: null,
    slot_kind: 'orbital',
    status,
    name,
  };
}

describe("Plan's view of Haul's sites", () => {
  it('groups the sites by system, newest reading first, and counts their states', () => {
    const finished = sites.map((site) =>
      site.market_id === TWO_SITE_MARKETS[0]
        ? { ...site, state: 'complete' as const }
        : site,
    );
    const systems = sitesBySystem(finished);
    expect(
      systems.map((system) => [
        system.system_id64,
        system.building,
        system.complete,
        system.failed,
      ]),
    ).toEqual([
      [TWO_SITE_SYSTEM, 1, 1, 0],
      [SHIP_SYSTEM, 1, 0, 0],
    ]);
    expect(countsText(systems[0])).toBe('1 being built, 1 finished');
    expect(countsText(systems[1])).toBe('1 being built');
    // A site read with no docking seen has no system, and is left out.
    const unplaced = { ...ship, system_id64: null, system_name: null };
    expect(sitesBySystem([unplaced])).toEqual([]);
  });

  it("picks out one system's sites", () => {
    expect(
      sitesIn(sites, TWO_SITE_SYSTEM).map((site) => site.market_id),
    ).toEqual([TWO_SITE_MARKETS[1], TWO_SITE_MARKETS[0]]);
    expect(sitesIn(sites, SHIP_SYSTEM).map((site) => site.market_id)).toEqual([
      SHIP_MARKET,
    ]);
    expect(sitesIn(sites, '10477373803')).toEqual([]);
  });

  it('matches a site to the step of the plan with its name, whatever the case and spacing', () => {
    expect(plainName('  Judson   Depot ')).toBe('judson depot');
    const plan = [planned('Port One'), planned('JUDSON  depot'), planned('')];
    expect(planStep(ship, plan)).toBe(1);
    expect(planStep(ship, [planned('Judson')])).toBeNull();
    // A demolished step is not the site; a later step with the name is.
    expect(
      planStep(ship, [
        planned('Judson Depot', 'demolished'),
        planned('Judson Depot'),
      ]),
    ).toBe(1);
    // A site the game has not named matches nothing, an unnamed step included.
    expect(planStep({ ...ship, site_name: null }, plan)).toBeNull();
  });

  it('moves the plan on to what the game says, and never back', () => {
    expect(statusToSet('planned', 'building')).toBe('building');
    expect(statusToSet('planned', 'complete')).toBe('complete');
    expect(statusToSet('building', 'complete')).toBe('complete');
    expect(statusToSet('building', 'building')).toBeNull();
    expect(statusToSet('complete', 'building')).toBeNull();
    expect(statusToSet('complete', 'complete')).toBeNull();
    expect(statusToSet('demolished', 'complete')).toBeNull();
    expect(statusToSet('planned', 'failed')).toBeNull();
    expect(statusWord('building')).toBe('being built');
    expect(statusWord('complete')).toBe('finished');
  });

  it("says how far along a site is by the game's own figures", () => {
    // EDDI's first real list: 24.1349% done.
    expect(progressText(ship)).toBe(
      `24% done, ${ship.left_t.toLocaleString()} t still to deliver`,
    );
    expect(ship.left_t).toBeGreaterThan(0);
    expect(progressText({ ...ship, state: 'complete' })).toBe('Finished');
    expect(progressText({ ...ship, state: 'failed' })).toBe('Build failed');
  });
});

describe('whether the plan follows the game', () => {
  it('is on until the member turns it off in this browser', () => {
    localStorage.clear();
    expect(followsTheGame(localStorage)).toBe(true);
    rememberFollowing(localStorage, false);
    expect(followsTheGame(localStorage)).toBe(false);
    rememberFollowing(localStorage, true);
    expect(followsTheGame(localStorage)).toBe(true);
    // Anything but "off" leaves it on.
    localStorage.setItem('edfinder.plan.follow-the-game', 'maybe');
    expect(followsTheGame(localStorage)).toBe(true);
  });

  it('copes with storage that cannot be reached', () => {
    expect(followsTheGame(null)).toBe(true);
    expect(() => rememberFollowing(null, false)).not.toThrow();
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(followsTheGame(broken)).toBe(true);
    expect(() => rememberFollowing(broken, false)).not.toThrow();
  });
});

describe('saying which step a real site is', () => {
  const site = sites[0];
  const steps = [
    planned('one'),
    planned('two'),
    planned('three', 'demolished'),
    planned(plainName(site.site_name) || 'by name'),
  ];

  it('prefers the step the member said, while it is still in the plan', () => {
    const said = { [String(site.market_id)]: steps[1].site_id };
    expect(planStep(site, steps, said)).toBe(1);
    // A step that has left the plan, or been demolished, is not used.
    expect(planStep(site, steps, { [String(site.market_id)]: 'gone' })).toBe(
      planStep(site, steps),
    );
    expect(
      planStep(site, steps, { [String(site.market_id)]: steps[2].site_id }),
    ).toBe(planStep(site, steps));
  });

  it('offers every step still in the plan that is not another site’s', () => {
    expect(stepsToChoose(site, steps, {})).toEqual([0, 1, 3]);
    expect(stepsToChoose(site, steps, { '123': steps[0].site_id })).toEqual([
      1, 3,
    ]);
    // Its own choice stays on offer, so it can be changed.
    expect(
      stepsToChoose(site, steps, {
        [String(site.market_id)]: steps[0].site_id,
      }),
    ).toEqual([0, 1, 3]);
  });

  it('keeps what was said in this browser, and copes with what cannot be read', () => {
    localStorage.clear();
    expect(loadJoined(localStorage)).toEqual({});
    saveJoined(localStorage, { '5': 'one' });
    expect(loadJoined(localStorage)).toEqual({ '5': 'one' });
    localStorage.setItem(
      'edfinder.plan.joined-sites',
      JSON.stringify({ '5': 'one', '6': 7 }),
    );
    expect(loadJoined(localStorage)).toEqual({ '5': 'one' });
    for (const kept of ['{not json', '[1]', 'null', '"x"']) {
      localStorage.setItem('edfinder.plan.joined-sites', kept);
      expect(loadJoined(localStorage)).toEqual({});
    }
    expect(loadJoined(null)).toEqual({});
    expect(() => saveJoined(null, { '5': 'one' })).not.toThrow();
  });

  describe('saying which real site a step is, from the step ("Docked? Build it")', () => {
    const [newer, older] = sitesIn(sites, TWO_SITE_SYSTEM);
    const surface = (name: string): PlannerSite => ({
      ...planned(name),
      slot_kind: 'surface',
    });

    it('knows whether the game says a site is in orbit or on the surface', () => {
      expect(siteSlotKind('SpaceConstructionDepot')).toBe('orbital');
      expect(siteSlotKind('PlanetaryConstructionDepot')).toBe('surface');
      // A system's first port is built at its colonisation ship, in orbit.
      expect(siteSlotKind('ColonisationShip')).toBe('orbital');
      expect(siteSlotKind(null)).toBeNull();
      expect(siteSlotKind('SomethingNew')).toBeNull();
    });

    it('offers a step the sites that are no step yet and of its kind, the one read last first', () => {
      const plan = [planned('Home port'), planned('Second'), surface('Farm')];
      expect(newer.read_at > older.read_at).toBe(true);
      // Whatever order the site sends them in.
      const found = sitesForStep(plan[1], [older, newer], plan, {});
      expect(found.fits.map((site) => site.market_id)).toEqual([
        newer.market_id,
        older.market_id,
      ]);
      expect(found.otherKind).toBe(0);
      // Both are in orbit: neither can be a step on the surface.
      expect(sitesForStep(plan[2], [older, newer], plan, {})).toEqual({
        fits: [],
        otherKind: 2,
      });
      // A site the game gave no kind for can be either.
      const unknown = { ...older, site_type: null };
      expect(
        sitesForStep(plan[2], [unknown, newer], plan, {}).fits.map(
          (site) => site.market_id,
        ),
      ).toEqual([older.market_id]);
    });

    it('does not offer a site that is already a step, by what the member said or by its name, or a failed build', () => {
      const plan = [
        planned('Home port'),
        planned(older.site_name ?? ''),
        planned('Third'),
      ];
      // The older site has a step of its name already.
      expect(
        sitesForStep(plan[2], [newer, older], plan, {}).fits.map(
          (site) => site.market_id,
        ),
      ).toEqual([newer.market_id]);
      // And the newer one once the member has said which step it is.
      const joined = { [String(newer.market_id)]: plan[0].site_id };
      expect(sitesForStep(plan[2], [newer, older], plan, joined).fits).toEqual(
        [],
      );
      const failed = { ...newer, state: 'failed' as const };
      expect(sitesForStep(plan[2], [failed], plan, {})).toEqual({
        fits: [],
        otherKind: 0,
      });
    });

    it('finds the real site a step is', () => {
      const plan = [planned('Home port'), planned(older.site_name ?? '')];
      expect(siteOfStep(1, [newer, older], plan, {})?.market_id).toBe(
        older.market_id,
      );
      expect(siteOfStep(0, [newer, older], plan, {})).toBeNull();
      const joined = { [String(newer.market_id)]: plan[0].site_id };
      expect(siteOfStep(0, [newer, older], plan, joined)?.market_id).toBe(
        newer.market_id,
      );
    });

    it("moves the step on to what the game says and takes the site's name only when asked", () => {
      const step = planned('My outpost');
      expect(linkPatch(step, newer, true)).toEqual({
        status: 'building',
        name: newer.site_name,
      });
      expect(linkPatch(step, newer, false)).toEqual({ status: 'building' });
      // Never backwards, and a finished site finishes the step.
      expect(linkPatch(planned('x', 'building'), newer, false)).toEqual({});
      expect(linkPatch(step, { ...newer, state: 'complete' }, false)).toEqual({
        status: 'complete',
      });
      // No name from the game, or the same name: nothing to rename.
      expect(linkPatch(step, { ...newer, site_name: null }, true)).toEqual({
        status: 'building',
      });
      expect(
        linkPatch(planned(newer.site_name ?? '', 'building'), newer, true),
      ).toEqual({});
      // A step's name is 64 characters at most.
      expect(
        linkPatch(step, { ...newer, site_name: 'N'.repeat(80) }, true).name,
      ).toHaveLength(64);
    });
  });
});
