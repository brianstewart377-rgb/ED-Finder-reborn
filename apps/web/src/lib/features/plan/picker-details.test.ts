import { describe, expect, it } from 'vitest';
import type { PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import recorded from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import { economyColour } from './economy-presentation';
import type { PlannerSite } from './model';
import {
  allowedLocationWords,
  blockedSteps,
  changedStats,
  facilityEconomy,
  facilityPad,
  facilityStats,
  facilityTypeWords,
  facilityUnlocks,
  pointsWarnings,
  prerequisiteStates,
  requirementName,
  statShortWords,
  statWords,
} from './picker-details';

// The real catalogue, as Plan's own route answers it (recorded for the
// journeys, with the fields added in #307); a real system's 50-site plan; and
// Plan's own check of that plan (each fixture's `source` says how it was made).
const facilities = recorded.facilities as PlanFacilityV1[];
const sites = real.sites as PlannerSite[];
const answer = evaluated.answer as PlanEvaluationV1;

function facility(id: string): PlanFacilityV1 {
  return facilities.find((item) => item.id === id)!;
}

function step(siteId: string) {
  return answer.steps.find((item) => item.site_id === siteId)!;
}

describe('the economy a facility gives', () => {
  it('says a colony port takes the economies of its body, in the colony grey', () => {
    expect(facilityEconomy(facility('coriolis_station'))).toEqual({
      name: 'Colony',
      colour: economyColour('Colony'),
      words: "Takes the body's economies",
    });
    expect(facilityEconomy(facility('planetary_port'))?.words).toBe(
      "Takes the body's economies",
    );
  });

  it('names any other economy in words, in its colour', () => {
    expect(facilityEconomy(facility('orbital_installation_medical'))).toEqual({
      name: 'HighTech',
      colour: economyColour('HighTech'),
      words: 'High Tech',
    });
    expect(
      facilityEconomy(facility('orbital_installation_pirate_base'))?.words,
    ).toBe('Contraband');
    expect(facilityEconomy(facility('orbital_outpost_industrial'))?.words).toBe(
      'Industrial',
    );
  });

  it('gives nothing for a facility with no economy', () => {
    for (const id of [
      'orbital_installation_comm_station',
      'orbital_installation_satellite',
      'surface_hub_civilian',
    ])
      expect(facilityEconomy(facility(id))).toBeNull();
  });
});

describe('the largest landing pad', () => {
  it('gives each size in words', () => {
    expect(facilityPad(facility('coriolis_station'))).toEqual({
      short: 'L',
      words: 'Large',
      title: 'Largest landing pad: Large',
    });
    expect(facilityPad(facility('orbital_outpost_civilian'))?.title).toBe(
      'Largest landing pad: Medium',
    );
    expect(
      facilityPad(facility('surface_settlement_agriculture_t1_s'))?.title,
    ).toBe('Largest landing pad: Small');
  });

  it('shows a settlement with a choice of pads as the catalogue gives it', () => {
    expect(
      facilityPad(facility('surface_settlement_agriculture_t1_m')),
    ).toEqual({
      short: 'S/L',
      words: 'Small or Large',
      title: 'Largest landing pad: Small or Large',
    });
    expect(
      facilityPad(facility('surface_settlement_military_t1_m'))?.words,
    ).toBe('Small or Medium');
  });

  it('gives nothing where the catalogue has no pad', () => {
    expect(facilityPad(facility('orbital_installation_comm_station'))).toBe(
      null,
    );
    expect(facilityPad(facility('surface_hub_outpost'))).toBeNull();
  });
});

describe('what a facility adds to the system', () => {
  it('lists the stats it changes, with full names and short ones', () => {
    const stats = changedStats(facility('coriolis_station'));
    expect(statWords(stats)).toBe(
      'Security \u22122 · Tech level +2 · Wealth +3 · Standard of living +3 · Development level +3',
    );
    expect(statShortWords(stats)).toBe(
      'Security \u22122 · Tech +2 · Wealth +3 · Standard of living +3 · Development +3',
    );
  });

  it('leaves out the stats it does not change', () => {
    expect(statWords(changedStats(facility('military_installation')))).toBe(
      'Security +10',
    );
    expect(
      statWords(changedStats(facility('orbital_installation_space_farm'))),
    ).toBe('Standard of living +5 · Development level +1');
  });

  it('gives all five for the preview, 0 included', () => {
    expect(
      facilityStats(facility('orbital_installation_medical')).map(
        (stat) => `${stat.name} ${stat.value}`,
      ),
    ).toEqual([
      'Security 0',
      'Tech level +3',
      'Wealth 0',
      'Standard of living +5',
      'Development level 0',
    ]);
  });
});

describe('what a facility unlocks', () => {
  it('gives each unlock its kind, and all of it in plain words', () => {
    expect(facilityUnlocks(facility('hightech_research'))).toEqual([
      {
        kind: 'For the whole system',
        text: 'Outfitting at non-Military Outposts and non-Industrial Tier 1 surface ports',
      },
      {
        kind: 'For ports it links to strongly',
        text: 'Shipyard at Tier 1 surface ports',
      },
    ]);
  });

  it('gives nothing for a facility that unlocks nothing', () => {
    expect(facilityUnlocks(facility('coriolis_station'))).toEqual([]);
  });
});

describe('prerequisites', () => {
  it('names every prerequisite in the catalogue in words', () => {
    const named = Object.fromEntries(
      facilities
        .filter((item) => item.prerequisites.length)
        .map((item) => [
          item.id,
          item.prerequisites.map((group) => requirementName(group, facilities)),
        ]),
    );
    expect(named).toEqual({
      extraction_facility: ['Extraction settlement'],
      industrial_facility: ['Mining installation'],
      military_installation: ['Military installation'],
      orbital_installation_military: ['Military settlement'],
      orbital_installation_research_station: ['Bio research settlement'],
      orbital_installation_security_station: ['Relay station'],
      surface_hub_civilian: ['Agriculture settlement'],
      surface_hub_exploration: ['Comm station'],
      surface_hub_outpost: ['Space farm'],
      surface_settlement_tourism_t1_m: ['Satellite'],
      surface_settlement_tourism_t1_s: ['Satellite'],
      surface_settlement_tourism_t2_l: ['Satellite'],
      tourism_installation: ['Tourism settlement'],
    });
  });

  it('says what the real plan has and what it still needs', () => {
    const states = (id: string) =>
      prerequisiteStates(facility(id), facilities, sites).map(
        ({ state, text }) => [state, text],
      );
    // A Relay station is finished.
    expect(states('orbital_installation_security_station')).toEqual([
      ['met', 'Has a Relay station'],
    ]);
    // The Mining installation is only planned: a planned site counts.
    expect(states('industrial_facility')).toEqual([
      ['met', 'Has a Mining installation'],
    ]);
    expect(states('military_installation')).toEqual([
      ['missing', 'Needs a Military installation first'],
    ]);
    expect(states('surface_hub_civilian')).toEqual([
      ['missing', 'Needs an Agriculture settlement first'],
    ]);
    expect(states('tourism_installation')).toEqual([
      ['met', 'Has a Tourism settlement'],
    ]);
  });

  it('does not count a demolished site', () => {
    // The plan has one Space farm demolished and three planned.
    const outpostHub = facility('surface_hub_outpost');
    expect(prerequisiteStates(outpostHub, facilities, sites)[0].state).toBe(
      'met',
    );
    const onlyDemolished = sites.filter(
      (site) =>
        site.facility_id !== 'orbital_installation_space_farm' ||
        site.status === 'demolished',
    );
    expect(prerequisiteStates(outpostHub, facilities, onlyDemolished)).toEqual([
      {
        name: 'Space farm',
        state: 'missing',
        text: 'Needs a Space farm first',
      },
    ]);
  });

  it('does not count a site whose step the server found blocked', () => {
    const blocked = blockedSteps(answer.steps, 'preview-x');
    // The plan's three Tourism settlements that can be built are taken out,
    // which leaves the three whose steps were blocked for Tier 2 points.
    const withoutBuildable = sites.filter(
      (site) => !['site-17', 'site-19', 'site-34'].includes(site.site_id),
    );
    expect(
      prerequisiteStates(
        facility('tourism_installation'),
        facilities,
        withoutBuildable,
        blocked,
      ),
    ).toEqual([
      {
        name: 'Tourism settlement',
        state: 'blocked',
        text: 'Needs a Tourism settlement first (the one in the plan is blocked)',
      },
    ]);
    expect(
      prerequisiteStates(
        facility('tourism_installation'),
        facilities,
        sites,
        blocked,
      )[0].state,
    ).toBe('met');
  });
});

describe('points, from the server’s check', () => {
  it('lists the plan’s blocked steps, leaving out the facility being looked at', () => {
    expect(blockedSteps(answer.steps, 'preview-x')).toEqual([
      'site-26',
      'site-28',
      'site-30',
      'site-32',
      'site-48',
      'site-50',
    ]);
    expect(blockedSteps(answer.steps, 'site-50')).not.toContain('site-50');
  });

  it('says how many more points of which tier a step blocked for points needs', () => {
    expect(pointsWarnings(step('site-26'))).toEqual([
      'Needs 1 more Tier 2 point',
    ]);
    expect(pointsWarnings(step('site-50'))).toEqual([
      'Needs 12 more Tier 3 points',
    ]);
    expect(pointsWarnings(step('site-24'))).toEqual([]);
    expect(pointsWarnings(undefined)).toEqual([]);
  });
});

describe('the preview’s words for catalogue fields', () => {
  it('says where a facility can go', () => {
    expect(allowedLocationWords(facility('asteroid_base'))).toBe(
      'Orbital, around a ringed body or in an asteroid belt',
    );
    expect(allowedLocationWords(facility('coriolis_station'))).toBe(
      'Orbital, not in an asteroid belt',
    );
    expect(allowedLocationWords(facility('planetary_port'))).toBe(
      'Surface, on a landable body',
    );
  });

  it('gives the type as the kind, with the category where it says more', () => {
    expect(
      [
        'coriolis_station',
        'orbital_outpost_civilian',
        'orbital_installation_comm_station',
        'orbital_installation_medical',
        'military_installation',
        'surface_hub_civilian',
        'surface_settlement_military_t1_m',
        'planetary_port',
      ].map((id) => facilityTypeWords(facility(id))),
    ).toEqual([
      'Starport',
      'Outpost',
      'Installation',
      'Installation (High Tech)',
      'Hub (Military)',
      'Hub',
      'Settlement (Military)',
      'Port',
    ]);
  });
});
