// The Summary's unlocks and haul, on real data only: a real system's 50-site
// plan (plan-propose-real.json: 20 sites complete, 5 being built, 24 planned
// and 1 demolished), Plan's own check of it (plan-stats-real.json,
// plan-evaluate-real.json), the catalogue as Plan's route answers it
// (recorded for the journeys, with the unlocks added in #307), the cargo
// answers of another real system (plan-cargo-real.json), and EDDI's two real
// construction-site lists on two real sites (Haul's real-sites fixture).
// Each fixture's `source` says how it was made.
import { describe, expect, it } from 'vitest';
import type { PlanCargoV1, PlanFacilityV1 } from '$lib/api';
import type { HaulSite } from '$lib/api/client';
import recorded from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import {
  TWO_SITE_SYSTEM,
  depotLists,
  realSites,
} from '$lib/features/haul/__fixtures__/real-sites';
import { tonnes } from '$lib/features/haul/haul';
import realPlan from './__fixtures__/plan-propose-real.json';
import realCheck from './__fixtures__/plan-stats-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import cargoAnswers from './__fixtures__/plan-cargo-real.json';
import type { PlannerSite } from './model';
import { STAT_ROWS } from './stats-presentation';
import {
  UNLOCK_WORDS,
  countedSites,
  inGameProgress,
  inGameProgressText,
  plainUnlock,
  stillToHaul,
  stillToHaulText,
  systemUnlocks,
  unlockParts,
} from './summary-extras';

const facilities = recorded.facilities as PlanFacilityV1[];

function sites(): PlannerSite[] {
  return structuredClone(realPlan.sites) as PlannerSite[];
}

function withStatus(
  ids: readonly string[],
  status: PlannerSite['status'],
): PlannerSite[] {
  return sites().map((site) =>
    ids.includes(site.site_id) ? { ...site, status } : site,
  );
}

describe('the sites each view counts', () => {
  it("are the ones Plan's check adds the system stats up over, in both views", () => {
    // Each counted site's stats from the catalogue, added up, are the
    // check's own totals: the same rule as apps/api/src/edfinder_api/cpe/stats.py.
    const byId = new Map(facilities.map((item) => [item.id, item]));
    for (const view of ['now', 'after_plan'] as const) {
      const totals = Object.fromEntries(
        STAT_ROWS.map(([key]) => [
          key,
          countedSites(sites(), view).reduce(
            (sum, site) =>
              sum + (byId.get(site.facility_id)?.stats?.[key] ?? 0),
            0,
          ),
        ]),
      );
      expect(totals).toEqual(realCheck.evaluation.stats[view]);
    }
  });

  it('are the 20 finished ones now, and every one but the demolished one after the plan', () => {
    expect(countedSites(sites(), 'now')).toHaveLength(20);
    const after = countedSites(sites(), 'after_plan');
    expect(after).toHaveLength(49);
    expect(after.map((site) => site.site_id)).not.toContain('site-07');
  });
});

describe('system unlocks', () => {
  it('lists what the finished builds unlock now, each once, in plain words', () => {
    // Three Research stations, a Satellite, three Comm stations and a Relay
    // station: the stations' Outfitting and the Comm stations' hub once.
    expect(systemUnlocks(sites(), facilities, 'now')).toEqual([
      'Outfitting at non-Military Outposts and non-Industrial Tier 1 surface ports',
      'Tourist Settlements',
      'Exploration Hub',
      'Security Installations',
    ]);
  });

  it('adds what the planned and building builds unlock after the plan, in the order of the build order', () => {
    expect(systemUnlocks(sites(), facilities, 'after_plan')).toEqual([
      'Outfitting at non-Military Outposts and non-Industrial Tier 1 surface ports',
      // Step 17, a Tourism settlement.
      'Tourist Installations',
      'Tourist Settlements',
      'Exploration Hub',
      // Step 22, a Relay station.
      'Security Installations',
      // Step 24, a Space bar: two unlocks in one text of the sheet.
      'Crew Lounge at non-Civilian Tier 1 ports',
      'Commodities at Pirate, Scientific or Military Outposts',
      // Steps 36 to 38, Space farms.
      'Outpost Hub',
      // Steps 39 to 43, Bio settlements.
      'Scientific Installations',
      // Step 49, a Mining outpost.
      'Industrial Hub',
    ]);
  });

  it('says that Mining settlements open the Extraction hub, and Agriculture ones the Civilian hub', () => {
    const [port] = sites();
    const built = ['extraction_t1_s', 'agriculture_t2_l'].map((kind) => ({
      ...port,
      site_id: kind,
      facility_id: `surface_settlement_${kind}`,
    }));
    expect(systemUnlocks([port, ...built], facilities, 'now')).toEqual([
      'Extraction Hub',
      'Civilian Hub',
    ]);
  });

  it('leaves out what a build unlocks only for the ports it links to strongly', () => {
    // The finished Research stations unlock a Shipyard, and the Comm and
    // Relay stations Universal Cartographics and Vista Genomics, only at
    // ports they link to strongly: the site card says so, not the system.
    const shown = systemUnlocks(sites(), facilities, 'after_plan').join('\n');
    expect(shown).not.toMatch(/Shipyard|Universal Cartographics|Vista/);
  });

  it('counts a build being built after the plan, not now', () => {
    const changed = withStatus(['site-49'], 'building');
    expect(systemUnlocks(changed, facilities, 'after_plan')).toContain(
      'Industrial Hub',
    );
    expect(systemUnlocks(changed, facilities, 'now')).not.toContain(
      'Industrial Hub',
    );
  });

  it('never counts a demolished build', () => {
    // Step 7 is a demolished Space farm already; demolish the planned ones
    // too, and nothing unlocks the Outpost Hub.
    const changed = withStatus(['site-36', 'site-37', 'site-38'], 'demolished');
    expect(systemUnlocks(changed, facilities, 'after_plan')).not.toContain(
      'Outpost Hub',
    );
    expect(systemUnlocks(sites(), facilities, 'now')).not.toContain(
      'Outpost Hub',
    );
  });

  it('is empty when nothing counted unlocks anything', () => {
    const planned = sites().map((site) => ({
      ...site,
      status: 'planned' as const,
    }));
    expect(systemUnlocks(planned, facilities, 'now')).toEqual([]);
    // A facility the catalogue does not have unlocks nothing.
    expect(systemUnlocks(sites(), [], 'after_plan')).toEqual([]);
  });

  it('writes out the short forms that can mean only one thing, from one list', () => {
    expect(UNLOCK_WORDS).toEqual([
      ['UC', 'Universal Cartographics'],
      ['VG', 'Vista Genomics'],
      ['T1', 'Tier 1'],
      ['T2', 'Tier 2'],
      ['T3', 'Tier 3'],
    ]);
    expect(plainUnlock('UC at T1 Surface or T2 orbital ports')).toBe(
      'Universal Cartographics at Tier 1 Surface or Tier 2 orbital ports',
    );
    expect(plainUnlock('UC & VG at T1 Surface or T2 orbital ports')).toBe(
      'Universal Cartographics and Vista Genomics at Tier 1 Surface or Tier 2 orbital ports',
    );
    // Only a word of its own: the rest is left as the sheet writes it.
    expect(plainUnlock('Outpost Hub')).toBe('Outpost Hub');
  });

  it('reads every unlock of the real catalogue as the unlocks it names', () => {
    const texts = [
      ...new Set(
        facilities.flatMap((item) =>
          (item.unlocks ?? []).map((unlock) => unlock.text),
        ),
      ),
    ].sort();
    expect(
      texts.map((text) => [text, unlockParts(text).map(plainUnlock)]),
    ).toEqual([
      ['Black Market', ['Black Market']],
      ['Civilian Hub', ['Civilian Hub']],
      [
        'Commodities at Pirate, Scientific or Military Outposts',
        ['Commodities at Pirate, Scientific or Military Outposts'],
      ],
      [
        'Crew Lounge at non-Civilian T1 ports, Commodities at Pirate, Scientific or Military Outposts',
        [
          'Crew Lounge at non-Civilian Tier 1 ports',
          'Commodities at Pirate, Scientific or Military Outposts',
        ],
      ],
      ['Exploration Hub', ['Exploration Hub']],
      ['Extraction Hub', ['Extraction Hub']],
      ['Industrial Hub', ['Industrial Hub']],
      [
        'Military Hub, Shipyard at T1 surface ports, Outfitting at non-Military Outposts and non-Industrial T1 surface ports',
        [
          'Military Hub',
          'Shipyard at Tier 1 surface ports',
          'Outfitting at non-Military Outposts and non-Industrial Tier 1 surface ports',
        ],
      ],
      ['Military Installations', ['Military Installations']],
      [
        'Outfitting at non-Military Outposts and non-Industrial T1 surface ports',
        [
          'Outfitting at non-Military Outposts and non-Industrial Tier 1 surface ports',
        ],
      ],
      ['Outpost Hub', ['Outpost Hub']],
      ['Scientific Installations', ['Scientific Installations']],
      ['Security Installations', ['Security Installations']],
      ['Shipyard at T1 surface ports', ['Shipyard at Tier 1 surface ports']],
      ['Tourist Installations', ['Tourist Installations']],
      ['Tourist Settlements', ['Tourist Settlements']],
      [
        'UC & VG at T1 Surface or T2 orbital ports',
        [
          'Universal Cartographics and Vista Genomics at Tier 1 Surface or Tier 2 orbital ports',
        ],
      ],
      [
        'UC & VG, Commodities at Pirate, Scientific or Military Outposts',
        [
          'Universal Cartographics and Vista Genomics',
          'Commodities at Pirate, Scientific or Military Outposts',
        ],
      ],
      [
        'UC at T1 Surface or T2 orbital ports',
        ['Universal Cartographics at Tier 1 Surface or Tier 2 orbital ports'],
      ],
      [
        'VG at T1 Surface or T2 orbital ports',
        ['Vista Genomics at Tier 1 Surface or Tier 2 orbital ports'],
      ],
    ]);
  });
});

describe('still to haul', () => {
  it("is every planned build's tonnes from Plan's check, and how many builds", () => {
    const left = stillToHaul(evaluated.answer.cargo as PlanCargoV1);
    expect(left).toEqual({ tonnes: 715_825, builds: 24 });
    expect(stillToHaulText(left!)).toBe(
      'about 715,825 t (estimate) for 24 planned builds',
    );
  });

  it('counts the first port in while it is still only planned', () => {
    const left = stillToHaul(cargoAnswers.before_building as PlanCargoV1);
    // 21,835 t for the first port and 544,872 t for the 49 others.
    expect(left).toEqual({ tonnes: 566_707, builds: 50 });
    expect(stillToHaulText(left!)).toBe(
      'about 566,707 t (estimate) for 50 planned builds',
    );
  });

  it('is nothing once every build is started, and unknown without cargo', () => {
    expect(stillToHaul(cargoAnswers.all_built as PlanCargoV1)).toEqual({
      tonnes: 0,
      builds: 0,
    });
    expect(stillToHaul(null)).toBeNull();
    expect(stillToHaul(undefined)).toBeNull();
  });
});

describe('being built in the game', () => {
  // EDDI's two real lists, on the two real orbital sites of one system: the
  // newer reading (90% delivered) first, then the older (24%). The page
  // hands the Summary only the sites in the plan's own system.
  const [newer, older] = realSites().filter(
    (site) => site.system_id64 === TWO_SITE_SYSTEM,
  );
  // Two steps of the real plan that are being built.
  const linked = {
    [String(newer.market_id)]: 'site-13',
    [String(older.market_id)]: 'site-14',
  };

  // The day after the newer of the two readings, so that both count.
  const dayAfter = new Date(Date.parse(newer.read_at) + 86_400_000);
  const said = (joined = linked, choices = {}, now = dayAfter) =>
    inGameProgress([newer, older], sites(), joined, choices, now);

  it('says how much of all the tonnes the linked sites take has been delivered, as Haul does', () => {
    const lists = depotLists();
    const all = (key: 'RequiredAmount' | 'ProvidedAmount') =>
      lists
        .flatMap((list) => list.ResourcesRequired)
        .reduce((sum, good) => sum + good[key], 0);
    const percent = Math.floor(
      (100 * all('ProvidedAmount')) / all('RequiredAmount'),
    );
    const left = newer.left_t + older.left_t;
    expect(said()).toEqual({
      builds: 2,
      percent,
      left,
      mayBeFinished: 0,
      unticked: 0,
    });
    expect(inGameProgressText(said()!)).toBe(
      `2 builds, ${percent}% delivered, ${tonnes(left)} to go`,
    );
  });

  it('has a large site weigh as much more as it takes more', () => {
    // The two lists are of one kind of port. With the one at 24% ten times as
    // large, the middle of 90 and 24 would still be 57.
    const large = { ...older, left_t: 10 * older.left_t };
    const both = inGameProgress([newer, large], sites(), linked, {}, dayAfter);
    expect(both!.percent).toBe(
      Math.floor((100 * (newer.progress + 10 * older.progress)) / 11),
    );
    expect(both!.percent).toBe(30);
  });

  it('says one build plainly, and how many Haul leaves out', () => {
    const one = said({ [String(newer.market_id)]: 'site-13' });
    expect(one).toMatchObject({ builds: 1, percent: 90, left: newer.left_t });
    const words = `1 build, 90% delivered, ${tonnes(newer.left_t)} to go`;
    expect(inGameProgressText(one!)).toBe(words);
    // The member has unticked the other one in Haul.
    const off = { [String(older.market_id)]: false };
    expect(inGameProgressText(said(linked, off)!)).toBe(
      `${words}, and 1 unticked in Haul`,
    );
    // Nobody has read it for two weeks.
    const later = new Date(Date.parse(newer.read_at) + 15 * 86_400_000);
    const on = { [String(newer.market_id)]: true };
    expect(inGameProgressText(said(linked, on, later)!)).toBe(
      `${words}, and 1 that may be finished`,
    );
    expect(inGameProgressText(said(linked, {}, later)!)).toBe(
      '2 builds that may be finished: you have not docked there for two weeks',
    );
  });

  it('counts a site with nothing left as wholly delivered, and says so when none count', () => {
    const full = { ...older, progress: 1, left_t: 0 };
    expect(inGameProgress([full], sites(), linked, {}, dayAfter)).toMatchObject(
      { builds: 1, percent: 100, left: 0 },
    );
    expect(
      inGameProgress([newer, full], sites(), linked, {}, dayAfter),
    ).toMatchObject({ builds: 2, percent: 90, left: newer.left_t });
    const none = {
      [String(newer.market_id)]: false,
      [String(older.market_id)]: false,
    };
    expect(inGameProgressText(said(linked, none)!)).toBe(
      '2 builds, unticked in Haul',
    );
  });

  it('is unknown with no linked site, for a visitor, and for a site no longer being built', () => {
    expect(inGameProgress([newer, older], sites(), {})).toBeNull();
    expect(inGameProgress(null, sites(), linked)).toBeNull();
    const finished: HaulSite[] = [
      { ...newer, state: 'complete' },
      { ...older, state: 'failed' },
    ];
    expect(inGameProgress(finished, sites(), linked)).toBeNull();
    // A step since demolished is no step the site can be.
    expect(
      inGameProgress(
        [newer, older],
        withStatus(['site-13', 'site-14'], 'demolished'),
        linked,
      ),
    ).toBeNull();
  });
});
