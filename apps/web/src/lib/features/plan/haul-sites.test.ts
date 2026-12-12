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
  planStep,
  plainName,
  progressText,
  rememberFollowing,
  sitesBySystem,
  sitesIn,
  statusToSet,
  statusWord,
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
