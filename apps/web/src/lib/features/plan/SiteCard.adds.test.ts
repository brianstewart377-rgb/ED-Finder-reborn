// "What it adds" on the card for the selected site, on a real system: its
// real 50-site plan (plan-propose-real.json), Plan's own check of that plan
// (plan-evaluate-real.json) and the real catalogue as Plan's route answers
// it (recorded for the journeys, with the fields added in #307). Each
// fixture's `source` says how it was made. The rest of the card is tested in
// SiteCard.test.ts.
import { cleanup, render, screen, within } from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it } from 'vitest';
import type { PlanBodiesV1, PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import recorded from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import { resolvePlanLocations } from './locations';
import type { PlannerModel, PlannerSite } from './model';
import SiteCardTestHost from './SiteCardTestHost.svelte';

const facilities = recorded.facilities as PlanFacilityV1[];
const bodies = real.bodies as PlanBodiesV1;
const evaluation = evaluated.answer as PlanEvaluationV1;
const locations = resolvePlanLocations(bodies);

function plan(): PlannerModel {
  return {
    system_id64: bodies.system_id64,
    sites: structuredClone(real.sites) as PlannerSite[],
    slots: structuredClone(real.slots),
  };
}

function show(
  siteId: string,
  options: Partial<{
    model: PlannerModel;
    facilities: PlanFacilityV1[];
    evaluation: PlanEvaluationV1 | null;
  }> = {},
) {
  return render(SiteCardTestHost, {
    model: plan(),
    siteId,
    facilities,
    locations,
    bodies,
    systemName: real.system_name,
    evaluation,
    ...options,
  });
}

function adds(): HTMLElement {
  return screen.getByRole('region', { name: 'What it adds' });
}

/** Each stat's gauge: its name, its figure, and which side of nothing its
 * needle is on and how far over. */
function statRows() {
  return [...adds().querySelectorAll<HTMLElement>('[data-plan-site-stat]')].map(
    (row) => {
      const gauge = row.querySelector<HTMLElement>('figure')!;
      const share = Number(gauge.style.getPropertyValue('--v'));
      return {
        name: gauge.querySelector('figcaption')?.textContent?.trim(),
        value: gauge.querySelector('strong')?.textContent?.trim(),
        side: share < 0 ? 'minus' : 'plus',
        width: Math.abs(share) * 100,
      };
    },
  );
}

function requirement(): HTMLElement | null {
  return adds().querySelector<HTMLElement>('[data-requirement]');
}

function catalogue(id: string): PlanFacilityV1 {
  return facilities.find((item) => item.id === id)!;
}

afterEach(cleanup);

describe('where the card shows what a build adds', () => {
  it('comes after the construction points and before the economy', () => {
    show('site-04');
    const parts = [
      ...document.querySelectorAll('[data-plan-site-card] .site-card-part h3'),
    ].map((heading) => heading.textContent?.trim());
    expect(parts.slice(0, 3)).toEqual([
      'Construction points',
      'What it adds',
      'Economy · Whole plan built',
    ]);
  });
});

describe('its landing pad', () => {
  it('names the largest pad in words', () => {
    show('site-04');
    expect(catalogue('coriolis_station').pad_size).toBe('L');
    expect(adds().querySelector('[data-plan-site-pad]')).toHaveTextContent(
      /^Largest pad: Large$/u,
    );
    cleanup();
    show('site-01');
    expect(catalogue('orbital_outpost_industrial').pad_size).toBe('M');
    expect(adds().querySelector('[data-plan-site-pad]')).toHaveTextContent(
      /^Largest pad: Medium$/u,
    );
  });

  it('says nothing of a pad where the catalogue gives none', () => {
    show('site-06');
    expect(catalogue('refinery').pad_size).toBeNull();
    expect(within(adds()).queryByText(/^Largest pad/)).toBeNull();
  });
});

describe('the stats it changes', () => {
  it('shows each stat as a signed figure, with full names, and its bar on the side of its sign, scaled to the largest', () => {
    show('site-06');
    // The catalogue's Refinery: −1, +3, +5, −2, +7.
    expect(catalogue('refinery').stats).toEqual({
      security: -1,
      tech_level: 3,
      wealth: 5,
      standard_of_living: -2,
      development_level: 7,
    });
    const rows = statRows();
    expect(
      rows.map(({ name, value, side }) => ({ name, value, side })),
    ).toEqual([
      { name: 'Security', value: '\u22121', side: 'minus' },
      { name: 'Tech level', value: '+3', side: 'plus' },
      { name: 'Wealth', value: '+5', side: 'plus' },
      { name: 'Standard of living', value: '\u22122', side: 'minus' },
      { name: 'Development level', value: '+7', side: 'plus' },
    ]);
    // The largest of the five fills its half; the others are shares of it.
    const widths = rows.map((row) => row.width);
    expect(widths[4]).toBe(100);
    expect(widths[0]).toBeCloseTo((1 / 7) * 100, 5);
    expect(widths[1]).toBeCloseTo((3 / 7) * 100, 5);
    expect(widths[2]).toBeCloseTo((5 / 7) * 100, 5);
    expect(widths[3]).toBeCloseTo((2 / 7) * 100, 5);
  });

  it('shows only the stats it changes, on a scale of its own', () => {
    show('site-49');
    expect(catalogue('orbital_installation_mining_outpost').stats).toEqual({
      security: 0,
      tech_level: 0,
      wealth: 4,
      standard_of_living: -2,
      development_level: 0,
    });
    expect(statRows()).toEqual([
      { name: 'Wealth', value: '+4', side: 'plus', width: 100 },
      {
        name: 'Standard of living',
        value: '\u22122',
        side: 'minus',
        width: 50,
      },
    ]);
    expect(
      within(adds()).queryByText("Changes none of the system's stats."),
    ).toBeNull();
  });

  it('says so when it changes none of them', () => {
    // Every facility in the real catalogue changes at least one stat, so
    // this one case takes the real Coriolis with its five figures at 0.
    const unchanged = facilities.map((item) =>
      item.id === 'coriolis_station'
        ? {
            ...item,
            stats: {
              security: 0,
              tech_level: 0,
              wealth: 0,
              standard_of_living: 0,
              development_level: 0,
            },
          }
        : item,
    );
    show('site-04', { facilities: unchanged });
    expect(statRows()).toEqual([]);
    expect(
      within(adds()).getByText("Changes none of the system's stats."),
    ).toBeVisible();
    expect(adds().querySelector('[data-plan-site-pad]')).toHaveTextContent(
      /^Largest pad: Large$/u,
    );
  });

  it('claims nothing about stats from an older catalogue that sends none', () => {
    // The catalogue as the route answered it on 9 December 2026, before
    // #307 added pads, stats and unlocks.
    const older = real.facilities as PlanFacilityV1[];
    expect(older.find((item) => item.id === 'refinery')).not.toHaveProperty(
      'stats',
    );
    show('site-06', { facilities: older });
    expect(screen.queryByRole('region', { name: 'What it adds' })).toBeNull();
  });
});

describe('what it unlocks', () => {
  it('lists each unlock with whom it is for, in plain words', () => {
    show('site-10');
    const list = within(adds()).getByRole('list', { name: 'Unlocks' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent?.trim()),
    ).toEqual([
      'For the whole system: Outfitting at non-Military Outposts and non-Industrial Tier 1 surface ports',
      'For ports it links to strongly: Shipyard at Tier 1 surface ports',
    ]);
  });

  it('has no unlock list for a build that unlocks nothing', () => {
    show('site-06');
    expect(catalogue('refinery').unlocks).toEqual([]);
    expect(within(adds()).queryByRole('list', { name: 'Unlocks' })).toBeNull();
  });
});

describe('what it needs first, against the plan', () => {
  it('has it where a finished site gives it, even one later in the list', () => {
    // Step 17, a planned Tourism settlement, needs a Satellite: step 18 is
    // a finished one, and Plan's check counts finished sites first.
    show('site-17');
    expect(requirement()).toHaveAttribute('data-requirement', 'met');
    expect(requirement()).toHaveTextContent('✓ Has a Satellite');
  });

  it('needs it where the only one is demolished', () => {
    const model = plan();
    model.sites.find((item) => item.site_id === 'site-18')!.status =
      'demolished';
    show('site-17', { model });
    expect(requirement()).toHaveAttribute('data-requirement', 'missing');
    expect(requirement()).toHaveTextContent('⚠ Needs a Satellite first');
    expect(requirement()).not.toHaveTextContent('later');
  });

  it('needs it first where the plan has it only at a later step', () => {
    const model = plan();
    model.sites.find((item) => item.site_id === 'site-18')!.status = 'planned';
    show('site-17', { model });
    expect(requirement()).toHaveAttribute('data-requirement', 'missing');
    expect(requirement()).toHaveTextContent(
      'Needs a Satellite first (the one in the plan comes later in the build order)',
    );
  });

  it('does not count a planned site whose own step the check blocked', () => {
    // The plan's three Tourism settlements that can be built are
    // demolished, which leaves the three the check blocked for Tier 2
    // points (steps 28, 30 and 32). Step 49 is changed to a Tourist
    // installation, which needs one of them.
    const model = plan();
    for (const item of model.sites) {
      if (['site-17', 'site-19', 'site-34'].includes(item.site_id))
        item.status = 'demolished';
      if (item.site_id === 'site-49') item.facility_id = 'tourism_installation';
    }
    show('site-49', { model });
    expect(requirement()).toHaveAttribute('data-requirement', 'blocked');
    expect(requirement()).toHaveTextContent(
      'Needs a Tourism settlement first (the one in the plan is blocked)',
    );
    cleanup();
    // Before any check is back, the blocked ones still count.
    show('site-49', { model, evaluation: null });
    expect(requirement()).toHaveTextContent('Has a Tourism settlement');
  });

  it('says nothing of what a site needed once it is built', () => {
    // Step 9, a finished Security station: Plan's check never looks again
    // at a built site.
    expect(
      catalogue('orbital_installation_security_station').prerequisites,
    ).toEqual([['orbital_installation_relay_station']]);
    show('site-09');
    expect(requirement()).toBeNull();
  });
});

describe('a demolished site and a blocked step', () => {
  it('says a demolished site adds nothing, and shows none of its figures', () => {
    show('site-07');
    expect(
      within(adds()).getByText('Adds nothing now: demolished.'),
    ).toBeVisible();
    expect(statRows()).toEqual([]);
    expect(within(adds()).queryByRole('list', { name: 'Unlocks' })).toBeNull();
    expect(within(adds()).queryByText(/^Largest pad/)).toBeNull();
  });

  it('says, under the figures, what still counts while the step is blocked', () => {
    show('site-26');
    const note = within(adds()).getByText(
      'Its figures still count in “Whole plan built” while this step is blocked, as its economy does. Its construction points do not.',
    );
    expect(note).toBeVisible();
    const figures = adds().querySelector('figure')!;
    expect(
      figures.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    cleanup();
    // The same Space bar at step 24, which the check let through.
    show('site-24');
    expect(adds().querySelector('[data-plan-site-blocked]')).toBeNull();
  });
});

describe('accessibility', () => {
  it.each(['site-06', 'site-07', 'site-10', 'site-17', 'site-26'])(
    'has no accessibility problems (%s)',
    async (siteId) => {
      show(siteId);
      expect(await axe.run(document.body)).toHaveProperty('violations', []);
    },
  );
});
