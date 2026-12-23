import { describe, expect, it } from 'vitest';
import type { PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import {
  facilityKind,
  facilityOptionLabel,
  marketLinks,
  siteFeeds,
} from './site-card';

// The real catalogue, and Plan's own check of a real 50-site plan (each
// fixture's `source` says how it was made).
const facilities = real.facilities as PlanFacilityV1[];
const answer = evaluated.answer as PlanEvaluationV1;

function facility(id: string): PlanFacilityV1 {
  return facilities.find((item) => item.id === id)!;
}

function port(siteId: string, view: 'now' | 'after_plan' = 'after_plan') {
  return answer.economies[view].find((item) => item.site_id === siteId);
}

describe('facility names on the card', () => {
  it('tells apart the facilities the catalogue gives the same name', () => {
    expect(
      ['orbital_installation_military', 'orbital_outpost_military'].map((id) =>
        facilityOptionLabel(facility(id), facilities),
      ),
    ).toEqual(['Military installation · T2', 'Military outpost · T1']);
    expect(
      facilityOptionLabel(facility('military_installation'), facilities),
    ).toBe('Military hub · T2');
    expect(
      facilityOptionLabel(facility('orbital_outpost_civilian'), facilities),
    ).toBe('Civilian outpost, in orbit · T1');
    expect(facilityOptionLabel(facility('coriolis_station'), facilities)).toBe(
      'Coriolis · T2',
    );
  });

  it('gives every facility in the catalogue a label of its own', () => {
    const labels = facilities.map((item) =>
      facilityOptionLabel(item, facilities),
    );
    expect(new Set(labels).size).toBe(facilities.length);
  });

  it('uses the facility picker sections for the kind', () => {
    expect(
      [
        'coriolis_station',
        'orbital_outpost_scientific',
        'orbital_installation_satellite',
        'planetary_port',
        'surface_settlement_tourism_t2_l',
        'surface_hub_scientific',
      ].map((id) => facilityKind(facility(id))),
    ).toEqual([
      'starport',
      'outpost',
      'installation',
      'port',
      'settlement',
      'hub',
    ]);
  });
});

describe('market links counted from the economy items', () => {
  it('counts a port’s strong links by site and its weak links by count', () => {
    // The Coriolis at step 4: a converted port next to it sends it Tourism
    // and Agriculture by strong links; the weak ones come counted.
    const links = marketLinks(port('site-04'));
    expect(links.rows).toEqual([
      { economy: 'Tourism', strong: 1, weak: 11 },
      { economy: 'Agriculture', strong: 1, weak: 6 },
      { economy: 'HighTech', strong: 0, weak: 8 },
      { economy: 'Military', strong: 0, weak: 5 },
      { economy: 'Extraction', strong: 0, weak: 1 },
      { economy: 'Refinery', strong: 0, weak: 1 },
    ]);
    expect(links.strongFrom).toEqual(['site-27']);
  });

  it('lists each strong site once, however many economies it sends', () => {
    const links = marketLinks(port('site-29'));
    expect(links.rows.slice(0, 2)).toEqual([
      { economy: 'HighTech', strong: 3, weak: 5 },
      { economy: 'Military', strong: 1, weak: 4 },
    ]);
    expect(links.strongFrom).toEqual([
      'site-10',
      'site-11',
      'site-12',
      'site-09',
    ]);
  });

  it('has no rows for a port that gets no links', () => {
    expect(marketLinks(port('site-03'))).toEqual({
      rows: [],
      strongFrom: [],
    });
    expect(marketLinks(undefined)).toEqual({ rows: [], strongFrom: [] });
  });
});

describe('the ports a site feeds', () => {
  it('finds the port a facility sends a strong link to, and the weak ones', () => {
    const feeds = siteFeeds('site-49', answer.economies.after_plan);
    expect(feeds.strong).toEqual([
      { portId: 'site-01', economies: ['Extraction'] },
    ]);
    const weak = answer.economies.after_plan.filter(
      (item) =>
        item.site_id !== 'site-01' &&
        item.economies.some((economy) =>
          economy.items.some(
            (link) =>
              link.kind === 'weak_links' &&
              link.source_site_ids.includes('site-49'),
          ),
        ),
    );
    expect(weak.length).toBeGreaterThan(0);
    expect(feeds.weakOnly).toBe(weak.length);
  });

  it('finds what a converted port passes on to its body’s main port', () => {
    expect(siteFeeds('site-27', answer.economies.after_plan).strong).toEqual([
      { portId: 'site-04', economies: ['Tourism', 'Agriculture'] },
    ]);
  });

  it('finds nothing for a site that gives no economy, or is not built yet', () => {
    expect(siteFeeds('site-18', answer.economies.after_plan)).toEqual({
      strong: [],
      weakOnly: 0,
    });
    expect(siteFeeds('site-49', answer.economies.now)).toEqual({
      strong: [],
      weakOnly: 0,
    });
  });
});
