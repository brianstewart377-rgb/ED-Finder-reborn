import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TWO_SITE_MARKETS,
  TWO_SITE_SYSTEM,
  realSites,
} from '$lib/features/haul/__fixtures__/real-sites';
import type { HaulSite } from '$lib/api/client';
import type { PlanBodiesV1, PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import BuildOrder from './BuildOrder.svelte';
import BuildOrderTestHost from './BuildOrderTestHost.svelte';
import { compactPlanFixture } from './__fixtures__/compact-plan';
import realPlan from './__fixtures__/plan-propose-real.json';
import realEvaluation from './__fixtures__/plan-evaluate-real.json';
import { resolvePlanLocations } from './locations';
import type { PlannerModel, PlannerSite } from './model';

function facilityFixture() {
  const fixture = compactPlanFixture(2, 1);
  fixture.model.sites[0].status = 'planned';
  fixture.model.sites[0].body_ref = '2';
  const [port, installation] = fixture.facilities;
  fixture.facilities = [
    {
      ...port,
      id: 'surface-port',
      name: 'Surface Port',
      allowed_location: 'surface',
    },
    port,
    {
      ...port,
      id: 'surface-outpost',
      name: 'Surface Outpost',
      allowed_location: 'surface',
    },
    {
      ...port,
      id: 'ringed-port',
      name: 'Asteroid Base',
      allowed_location: 'orbital_ringed',
    },
    { ...installation, allowed_location: 'orbital' },
    {
      ...installation,
      id: 'surface-installation',
      name: 'Surface Installation',
      allowed_location: 'surface',
    },
  ];
  return fixture;
}

function renderOrder(fixture = facilityFixture(), onupdate = vi.fn()) {
  return render(BuildOrder, {
    model: fixture.model,
    facilities: fixture.facilities,
    locations: resolvePlanLocations(fixture.bodies),
    bodies: fixture.bodies,
    systemName: fixture.systemName,
    evaluation: null,
    stale: false,
    selectedBody: null,
    selectedSite: null,
    filter: 'All',
    onfilter: vi.fn(),
    onwhy: vi.fn(),
    onmove: vi.fn(),
    onmoveto: vi.fn(() => true),
    onupdate,
    onremove: vi.fn(),
  });
}

function optionValues(container: HTMLElement) {
  return within(container)
    .queryAllByRole('option')
    .map((option) => option.getAttribute('value'));
}

afterEach(cleanup);

describe('build order rows', () => {
  function renderWithSteps(
    change: (fixture: ReturnType<typeof compactPlanFixture>) => void,
    siteCount = 2,
  ) {
    const fixture = compactPlanFixture(2, siteCount);
    change(fixture);
    return render(BuildOrder, {
      model: fixture.model,
      facilities: fixture.facilities,
      locations: resolvePlanLocations(fixture.bodies),
      bodies: fixture.bodies,
      systemName: fixture.systemName,
      evaluation: fixture.evaluation,
      stale: false,
      selectedBody: null,
      selectedSite: null,
      filter: 'All',
      onfilter: vi.fn(),
      onwhy: vi.fn(),
      onmove: vi.fn(),
      onmoveto: vi.fn(() => true),
      onupdate: vi.fn(),
      onremove: vi.fn(),
    });
  }

  it('leaves off a result label that only repeats what the row already says', () => {
    const { container } = renderWithSteps((fixture) => {
      // The fixture's statuses go complete, building, planned, demolished.
      // The engine counts a finished site, counts one being built, checks a
      // planned one, and ignores a demolished one.
      const results = ['COUNTED', 'COUNTED', 'BLOCKED', 'IGNORED'] as const;
      fixture.evaluation.steps.forEach((step, index) => {
        step.result = results[index];
      });
    }, 4);
    const [complete, building, planned, demolished] = [
      ...container.querySelectorAll<HTMLElement>('[data-plan-site]'),
    ];
    // The row says Finished, so "Counted" is not said again.
    expect(complete.querySelector('.step-state')).toHaveTextContent('Finished');
    expect(complete.querySelector('.step-state')).toHaveAttribute(
      'title',
      'Finished',
    );
    expect(complete.querySelector('.evaluation-value')).toBeNull();
    // Nor on one being built: "Being built" already says it is counted.
    expect(building.querySelector('.step-state')).toHaveTextContent(
      'Being built',
    );
    expect(building.querySelector('.evaluation-value')).toBeNull();
    // Whether a planned build can go ahead is the point of the label.
    expect(planned.querySelector('.evaluation-value')).toHaveTextContent(
      'Blocked',
    );
    // The row says Demolished, so "Ignored" is not said again.
    expect(demolished.querySelector('.step-state')).toHaveTextContent(
      'Demolished',
    );
    expect(demolished.querySelector('.evaluation-value')).toBeNull();
  });

  it('does not say the facility twice when the title is the facility', () => {
    const { container } = renderWithSteps((fixture) => {
      const site = fixture.model.sites[0];
      site.name = '';
    });
    const description = container.querySelector('.step-description')!;
    expect(description.textContent).not.toContain('Primary Outpost');
    expect(description.textContent).toMatch(/^\s*Orbital · /);
    // The tooltip still has all of it.
    expect(description.getAttribute('title')).toMatch(
      /^Primary Outpost · Orbital · /,
    );
  });
});

describe('build order facility editing', () => {
  it('keeps a completed outpost shown on the belt it was built on, though a belt now takes only an asteroid base', async () => {
    const fixture = facilityFixture();
    fixture.model.sites[0].body_ref = 'belt:1';
    fixture.model.sites[0].status = 'complete';
    renderOrder(fixture);
    await fireEvent.click(screen.getByLabelText('Edit Colony site 1'));
    const bodySelect = screen.getByRole('combobox', {
      name: 'Body for step 1',
    });
    expect(bodySelect).toHaveValue('belt:1');
    // The other belt is not offered to the outpost.
    expect(
      within(bodySelect)
        .getAllByRole('option')
        .map((option) => (option as HTMLOptionElement).value),
    ).not.toContain('belt:2');
  });

  it('offers only ports of both slot kinds for a planned Primary Port on a landable body, preserving order within each group', async () => {
    renderOrder();
    await fireEvent.click(screen.getByLabelText('Edit Colony site 1'));
    const select = screen.getByRole('combobox', {
      name: 'Facility for step 1',
    });
    expect(select).toBeEnabled();
    expect(select).toHaveValue('primary-port');
    expect(
      within(select)
        .getAllByRole('group')
        .map((group) => group.getAttribute('label')),
    ).toEqual(['Orbital', 'Surface']);
    expect(
      optionValues(within(select).getByRole('group', { name: 'Orbital' })),
    ).toEqual(['primary-port', 'ringed-port']);
    expect(
      optionValues(within(select).getByRole('group', { name: 'Surface' })),
    ).toEqual(['surface-port', 'surface-outpost']);
  });

  it('offers only orbital ports on a non-landable body', async () => {
    const fixture = facilityFixture();
    fixture.bodies.bodies[1].is_landable = false;
    renderOrder(fixture);
    await fireEvent.click(screen.getByLabelText('Edit Colony site 1'));
    const select = screen.getByRole('combobox', {
      name: 'Facility for step 1',
    });
    expect(optionValues(select)).toEqual(['primary-port', 'ringed-port']);
    expect(
      within(select)
        .getAllByRole('group')
        .map((group) => group.getAttribute('label')),
    ).toEqual(['Orbital']);
  });

  it('still requires rings for an orbital_ringed port', async () => {
    const fixture = facilityFixture();
    fixture.bodies.bodies[1].has_rings = false;
    renderOrder(fixture);
    await fireEvent.click(screen.getByLabelText('Edit Colony site 1'));
    expect(
      optionValues(
        screen.getByRole('combobox', { name: 'Facility for step 1' }),
      ),
    ).toEqual(['primary-port', 'surface-port', 'surface-outpost']);
  });

  it('offers every facility to Unplaced sites, restricted to ports for the primary', async () => {
    const fixture = facilityFixture();
    fixture.model.sites[0].body_ref = null;
    fixture.model.sites.push({
      ...fixture.model.sites[0],
      site_id: 'site-2',
      name: 'Colony site 2',
      facility_id: 'installation',
    });
    renderOrder(fixture);
    await fireEvent.click(screen.getByLabelText('Edit Colony site 1'));
    await fireEvent.click(screen.getByLabelText('Edit Colony site 2'));
    expect(
      optionValues(
        screen.getByRole('combobox', { name: 'Facility for step 1' }),
      ),
    ).toEqual([
      'primary-port',
      'ringed-port',
      'surface-port',
      'surface-outpost',
    ]);
    expect(
      optionValues(
        screen.getByRole('combobox', { name: 'Facility for step 2' }),
      ),
    ).toEqual([
      'primary-port',
      'ringed-port',
      'installation',
      'surface-port',
      'surface-outpost',
      'surface-installation',
    ]);
  });

  it.each([
    { facility_id: 'surface-port', name: 'Surface Port · T1' },
    { facility_id: 'unknown-port', name: 'unknown-port' },
  ])(
    'keeps the disabled invalid-current-value option for $facility_id',
    async ({ facility_id, name }) => {
      const fixture = facilityFixture();
      fixture.model.sites[0].facility_id = facility_id;
      fixture.model.sites[0].slot_kind = 'surface';
      fixture.bodies.bodies[1].is_landable = false;
      renderOrder(fixture);
      await fireEvent.click(screen.getByLabelText('Edit Colony site 1'));
      const select = screen.getByRole('combobox', {
        name: 'Facility for step 1',
      });
      expect(select).toHaveValue(facility_id);
      expect(
        within(select).getByRole('option', {
          name: `${name} — choose one that fits`,
        }),
      ).toBeDisabled();
      expect(optionValues(select)).toEqual([
        facility_id,
        'primary-port',
        'ringed-port',
      ]);
    },
  );

  it.each([
    { initial: 'orbital', chosen: 'surface-port', slot_kind: 'surface' },
    { initial: 'surface', chosen: 'primary-port', slot_kind: 'orbital' },
  ] as const)(
    'switches a planned Primary Port from $initial to $slot_kind with one update',
    async ({ initial, chosen, slot_kind }) => {
      const fixture = facilityFixture();
      fixture.model.sites[0].slot_kind = initial;
      fixture.model.sites[0].facility_id =
        initial === 'surface' ? 'surface-port' : 'primary-port';
      const onupdate = vi.fn();
      renderOrder(fixture, onupdate);
      await fireEvent.click(screen.getByLabelText('Edit Colony site 1'));
      await fireEvent.change(
        screen.getByRole('combobox', { name: 'Facility for step 1' }),
        { target: { value: chosen } },
      );
      expect(onupdate).toHaveBeenCalledExactlyOnceWith('site-1', {
        facility_id: chosen,
        slot_kind,
      });
    },
  );

  it.each(['building', 'complete'] as const)(
    'keeps the Facility select disabled for a placed %s Primary Port',
    async (status) => {
      const fixture = facilityFixture();
      fixture.model.sites[0].status = status;
      renderOrder(fixture);
      await fireEvent.click(screen.getByLabelText('Edit Colony site 1'));
      expect(
        screen.getByRole('combobox', { name: 'Facility for step 1' }),
      ).toBeDisabled();
    },
  );

  it.each([
    { kind: 'body', state: 'RETIRED', label: 'retired' },
    {
      kind: 'body',
      state: 'MISSING_CANDIDATE',
      label: 'missing from the latest data',
    },
    { kind: 'belt', state: 'RETIRED', label: 'retired' },
  ] as const)(
    'keeps a saved $state $kind visible while allowing status changes and a move to a current location',
    async ({ kind, state, label }) => {
      const fixture = facilityFixture();
      const location =
        kind === 'body' ? fixture.bodies.bodies[1] : fixture.bodies.belts[0];
      location.lifecycle_state = state;
      const ref = kind === 'body' ? '2' : 'belt:1';
      fixture.model.sites[0].body_ref = ref;
      const onupdate = vi.fn();
      const { container } = renderOrder(fixture, onupdate);
      const locationLabel = `${location.name.slice(fixture.systemName.length + 1)} (${label})`;

      expect(container.querySelector('.step-description')).toHaveTextContent(
        `Primary Outpost · Orbital · ${locationLabel}`,
      );
      await fireEvent.click(screen.getByLabelText('Edit Colony site 1'));
      const bodySelect = screen.getByRole('combobox', {
        name: 'Body for step 1',
      });
      expect(bodySelect).toBeEnabled();
      expect(bodySelect).toHaveValue(ref);
      expect(
        within(bodySelect).getByRole('option', {
          name: `${locationLabel} — location no longer current`,
        }),
      ).toBeDisabled();
      expect(
        within(bodySelect)
          .getAllByRole('option')
          .filter((option) => !(option as HTMLOptionElement).disabled)
          .map((option) => (option as HTMLOptionElement).value),
      ).toEqual([
        '',
        ...resolvePlanLocations(fixture.bodies)
          // A star's asteroid belt takes only an asteroid base, not an outpost.
          .filter((entry) => entry.kind !== 'belt')
          .map((entry) => entry.body_ref),
      ]);
      const status = screen.getByRole('combobox', {
        name: 'Status for step 1',
      });
      expect(status).toBeEnabled();
      await fireEvent.change(status, { target: { value: 'building' } });
      expect(onupdate).toHaveBeenLastCalledWith('site-1', {
        status: 'building',
      });
      await fireEvent.change(bodySelect, { target: { value: '1' } });
      expect(onupdate).toHaveBeenLastCalledWith('site-1', { body_ref: '1' });
      expect(fixture.model.sites[0].body_ref).toBe(ref);
    },
  );
});

// A real 50-site plan of a real system, and the engine's real answer for it
// (plan-evaluate-real.json says how it was made). Its steps are built,
// building, demolished and planned, mixed; some planned ones are blocked for
// want of Tier 2 or Tier 3 points, and two big ports pay a raised price.
const real: PlannerModel = {
  system_id64: realPlan.bodies.system_id64,
  sites: realPlan.sites as PlannerSite[],
  slots: realPlan.slots,
};
const realBodies = realPlan.bodies as PlanBodiesV1;
const realFacilities = realPlan.facilities as PlanFacilityV1[];
const evaluation = realEvaluation.answer as unknown as PlanEvaluationV1;

function renderReal(
  props: Partial<{
    evaluation: PlanEvaluationV1 | null;
    filter: string;
    model: PlannerModel;
  }> = {},
) {
  const onmoveto = vi.fn<(id: string, toIndex: number) => boolean>(() => true);
  const view = render(BuildOrder, {
    model: real,
    facilities: realFacilities,
    locations: resolvePlanLocations(realBodies),
    bodies: realBodies,
    systemName: realPlan.system_name,
    evaluation,
    stale: false,
    selectedBody: null,
    selectedSite: null,
    filter: 'All',
    onfilter: vi.fn(),
    onwhy: vi.fn(),
    onmove: vi.fn(),
    onupdate: vi.fn(),
    onremove: vi.fn(),
    ...props,
    onmoveto,
  });
  return { ...view, onmoveto };
}

function row(id: string): HTMLElement {
  return document.getElementById(`plan-step-${id}`)!;
}
/** What a row shows in its four point columns, as a sighted member reads them. */
function shownPoints(id: string) {
  const cell = (selector: string) =>
    row(id).querySelector(`${selector} > [aria-hidden="true"]`)?.textContent;
  return [
    cell('[data-tier="2"]'),
    cell('[data-tier="3"]'),
    cell('[data-total="2"]'),
    cell('[data-total="3"]'),
  ];
}
function tierCell(id: string, tier: 2 | 3): HTMLElement {
  return row(id).querySelector<HTMLElement>(`[data-tier="${tier}"]`)!;
}
function rowOrder(container: HTMLElement): string[] {
  return [...container.querySelectorAll<HTMLElement>('li[data-plan-site]')].map(
    (item) => item.dataset.planSite!,
  );
}
function liveRegion(container: HTMLElement): HTMLElement {
  return container.querySelector<HTMLElement>('[aria-live="polite"]')!;
}

describe('build order points columns', () => {
  it('shows what each step costs (−) and earns (+), and the totals after it', () => {
    renderReal();
    // The Primary Port is free and earns a Tier 2 point.
    expect(shownPoints('site-01')).toEqual(['+1', '0', '1', '0']);
    // A Coriolis costs 3 Tier 2 points and earns a Tier 3 point.
    expect(shownPoints('site-04')).toEqual(['−3', '+1', '0', '1']);
    expect(tierCell('site-04', 2)).toHaveTextContent('Costs 3 Tier 2 points.');
    expect(tierCell('site-04', 3)).toHaveTextContent('Earns 1 Tier 3 point.');
    // A planned settlement: the engine counts it after every built site.
    expect(shownPoints('site-17')).toEqual(['−1', '+2', '2', '−7']);
    const total = row('site-17').querySelector('[data-total="3"]')!;
    expect(total).toHaveClass('negative');
    expect(total).toHaveTextContent('Tier 3 total after: −7.');
    expect(row('site-17').querySelector('[data-total="2"]')).not.toHaveClass(
      'negative',
    );
    // A demolished site is not counted, so it has no figures.
    expect(shownPoints('site-07')).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(row('site-07')).toHaveTextContent('Not counted.');
  });

  it('puts a raised big-port price in bold, with which extra big port it is', () => {
    renderReal();
    // The Coriolis and the first Dodecahedron are the 1st and 2nd big ports
    // after the Primary Port, and pay the catalogue's price.
    for (const id of ['site-04', 'site-20'])
      for (const tier of [2, 3] as const) {
        expect(tierCell(id, tier)).not.toHaveClass('raised');
        expect(tierCell(id, tier)).not.toHaveAttribute('title');
      }
    // The Ocellus is the 3rd, and pays 12 Tier 3 points, not 6.
    expect(shownPoints('site-35')[1]).toBe('−12');
    expect(tierCell('site-35', 3)).toHaveClass('raised');
    expect(tierCell('site-35', 3)).toHaveAttribute(
      'title',
      'Higher price: this is the 3rd extra big port',
    );
    expect(tierCell('site-35', 3)).toHaveTextContent(
      'Costs 12 Tier 3 points. Higher price: this is the 3rd extra big port.',
    );
    expect(tierCell('site-35', 2)).not.toHaveClass('raised');
    // The two planned Dodecahedrons are blocked, so neither is counted: each
    // would be the 4th, and the engine prices each at 18.
    for (const id of ['site-48', 'site-50']) {
      expect(shownPoints(id)[1]).toBe('−18');
      expect(tierCell(id, 3)).toHaveClass('raised');
      expect(tierCell(id, 3).getAttribute('title')).toContain(
        'Higher price: this would be the 4th extra big port',
      );
    }
  });

  it('shows a step blocked for want of points in the danger colour, with how many it needs', () => {
    const { container } = renderReal();
    // site-26 needs 1 Tier 2 point and has none left.
    expect(tierCell('site-26', 2)).toHaveClass('short');
    expect(tierCell('site-26', 2)).toHaveAttribute(
      'title',
      'Needs 1 more Tier 2 point',
    );
    expect(tierCell('site-26', 2)).toHaveTextContent(
      'Costs 1 Tier 2 point. Needs 1 more Tier 2 point.',
    );
    expect(tierCell('site-26', 3)).not.toHaveClass('short');
    expect(row('site-26').querySelector('.step-shortfall')).toHaveTextContent(
      /^Needs 1 more Tier 2 point$/,
    );
    // site-48 has 6 Tier 3 points and its raised price is 18.
    expect(tierCell('site-48', 3)).toHaveClass('short');
    expect(tierCell('site-48', 3)).toHaveAttribute(
      'title',
      'Needs 12 more Tier 3 points. Higher price: this would be the 4th extra big port',
    );
    expect(row('site-48').querySelector('.step-shortfall')).toHaveTextContent(
      /^Needs 12 more Tier 3 points$/,
    );
    // Only the six blocked steps say so; the others are not marked.
    expect(
      [...container.querySelectorAll('.step-shortfall')].map(
        (item) => item.closest('li')!.dataset.planSite,
      ),
    ).toEqual([
      'site-26',
      'site-28',
      'site-30',
      'site-32',
      'site-48',
      'site-50',
    ]);
    expect(container.querySelectorAll('.step-cell.short')).toHaveLength(6);
    expect(row('site-17').querySelector('.step-cell.short')).toBeNull();
  });

  it('ends with the totals after the plan', async () => {
    const { container, rerender } = renderReal();
    expect(screen.getByTestId('build-order-total')).toHaveTextContent(
      /^Total after the plan: T2 5 · T3 6$/,
    );
    expect(
      container.querySelector('[data-testid="build-order-total"] .negative'),
    ).toBeNull();
    await rerender({ evaluation: null });
    expect(screen.queryByTestId('build-order-total')).not.toBeInTheDocument();
    expect(row('site-17')).toHaveTextContent('Awaiting evaluation');
    expect(row('site-17').querySelector('.step-points')).toBeNull();
  });
});

describe('a step being built', () => {
  it('shows, muted, what it will earn once finished, so each column adds up to the total after the plan', () => {
    const { container } = renderReal();
    // site-13, a Security Station being built: it has cost its Tier 2
    // point, and earns its Tier 3 point once finished (the catalogue's).
    // The plan check counts that point in "After the plan" but not on the
    // step, so its running totals stay as they are.
    expect(shownPoints('site-13')).toEqual(['−1', '+1', '−4', '6']);
    expect(tierCell('site-13', 3).querySelector('.later')).toHaveTextContent(
      /^\+1$/,
    );
    expect(tierCell('site-13', 2).querySelector('.later')).toBeNull();
    expect(tierCell('site-13', 3)).toHaveAttribute(
      'title',
      '+1 T3 when finished: counted in the total after the plan',
    );
    expect(tierCell('site-13', 3)).toHaveTextContent(
      'Earns 1 Tier 3 point when finished, counted in the total after the plan.',
    );
    expect(row('site-13').querySelector('[data-step-later]')).toHaveTextContent(
      /^\+1 T3 when finished$/,
    );
    // site-15, a Scientific outpost being built, earns a Tier 2 point.
    expect(shownPoints('site-15')).toEqual(['+1', '0', '−5', '6']);
    expect(row('site-15').querySelector('[data-step-later]')).toHaveTextContent(
      /^\+1 T2 when finished$/,
    );
    // Only the five steps being built say so.
    expect(
      [...container.querySelectorAll('[data-step-later]')].map(
        (item) => item.closest('li')!.dataset.planSite,
      ),
    ).toEqual(['site-13', 'site-14', 'site-15', 'site-16', 'site-27']);
    // Down each column, every step the plan counts (not a blocked or a
    // demolished one) adds up to the total after the plan.
    const sums = { 2: 0, 3: 0 };
    for (const item of container.querySelectorAll<HTMLElement>(
      'li[data-plan-site]:not(.blocked)',
    ))
      for (const tier of [2, 3] as const) {
        const cell = item.querySelector(
          `[data-tier="${tier}"] > [aria-hidden="true"]`,
        );
        for (const part of cell?.textContent?.split(' ') ?? [])
          sums[tier] += Number(part.replace('\u2212', '-'));
      }
    expect(sums).toEqual({
      2: evaluation.after_plan.t2,
      3: evaluation.after_plan.t3,
    });
    expect(screen.getByTestId('build-order-total')).toHaveTextContent(
      /T2 5 · T3 6$/,
    );
  });

  it('says nothing to come for a finished or a planned step', () => {
    renderReal();
    for (const id of ['site-04', 'site-17', 'site-26'])
      expect(row(id).querySelector('[data-step-later], .later')).toBeNull();
  });
});

describe('the words of a row', () => {
  it('says each status as the site card and the table do, in its mark and in Edit', async () => {
    renderReal();
    for (const [id, words] of [
      ['site-02', 'Finished'],
      ['site-13', 'Being built'],
      ['site-17', 'Planned'],
      ['site-07', 'Demolished'],
    ]) {
      const mark = row(id).querySelector('.step-state')!;
      expect(mark).toHaveAttribute('title', words);
      expect(mark).toHaveTextContent(words);
    }
    await fireEvent.click(row('site-13').querySelector('.step-edit summary')!);
    const status = screen.getByRole('combobox', { name: 'Status for step 13' });
    expect(status).toHaveValue('building');
    expect(
      within(status)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Planned', 'Being built', 'Finished', 'Demolished']);
    // The body is called Body, as on the card and in the table.
    const body = screen.getByRole('combobox', { name: 'Body for step 13' });
    expect(body.closest('label')!.firstChild!.textContent!.trim()).toBe('Body');
  });

  it('names a facility as the picker does, where the catalogue has more than one of a name', async () => {
    renderReal();
    // The catalogue has three facilities called "Military".
    expect(row('site-03').querySelector('h3')).toHaveTextContent(
      /^Military outpost$/,
    );
    expect(row('site-02').querySelector('h3')).toHaveTextContent(
      /^Scientific outpost$/,
    );
    expect(row('site-03').querySelector('.step-description')).toHaveAttribute(
      'title',
      `Military outpost · Orbital · ${realPlan.system_name}`,
    );
    await fireEvent.click(row('site-04').querySelector('.step-edit summary')!);
    const facility = screen.getByRole('combobox', {
      name: 'Facility for step 4',
    });
    expect(facility).toHaveDisplayValue('Coriolis · T2');
    expect(
      within(facility).getByRole('option', { name: 'Military outpost · T1' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Remove Coriolis')).toHaveTextContent(
      'Remove build',
    );
  });

  it('says a site’s layout after its facility, in the title of an unnamed one and under a named one', () => {
    // Steps 4 and 6 as Raven's record of the system has them
    // (raven-system-real.json): a quad_truss Coriolis and a silenus
    // Refinery; step 6 is given a name.
    renderReal({
      model: {
        ...real,
        sites: real.sites.map((site, index) =>
          index === 3
            ? { ...site, layout: 'quad_truss' }
            : index === 5
              ? { ...site, layout: 'silenus', name: 'Kilo Echo' }
              : site,
        ),
      },
    });
    expect(row('site-04').querySelector('h3')).toHaveTextContent(
      /^Coriolis \(Quad truss\)$/,
    );
    const coriolis = row('site-04').querySelector('.step-description')!;
    expect(coriolis.textContent).not.toContain('Coriolis');
    expect(coriolis).toHaveAttribute(
      'title',
      expect.stringMatching(/^Coriolis \(Quad truss\) · Orbital · /),
    );
    expect(row('site-06').querySelector('h3')).toHaveTextContent(/^Kilo Echo$/);
    expect(row('site-06').querySelector('.step-description')).toHaveTextContent(
      /^Refinery \(Silenus\) · Surface · /,
    );
    // A site with no layout chosen is as it was.
    expect(row('site-05').querySelector('h3')).toHaveTextContent(
      /^Commercial$/,
    );
  });

  it('counts builds, the word the rest of the page uses', () => {
    renderReal();
    expect(
      document.querySelector('#plan-build-order .pane-heading span'),
    ).toHaveTextContent(/^50 builds$/);
  });

  it('names each of its figures, for a phone, where the column names are far up the list', () => {
    renderReal();
    // Shown only where the list is narrow (a container query), before each
    // figure: "T2 −1  T3 +2  after 2 / −7".
    expect(
      [
        ...row('site-17').querySelectorAll<HTMLElement>(
          '.step-cell > [aria-hidden="true"]',
        ),
      ].map((cell) => `${cell.dataset.label} ${cell.textContent}`),
    ).toEqual(['T2 −1', 'T3 +2', 'after 2', '/ −7']);
  });
});

describe('build order drag and keyboard moves', () => {
  /** Rows 12 px tall from 60 px down, in the order they are drawn: all inside the window. */
  function layOutRows() {
    return vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const rows = this.matches('li[data-plan-site]')
          ? [...this.parentElement!.children]
          : [];
        const top = 60 + rows.indexOf(this) * 12;
        return {
          top,
          bottom: top + 12,
          height: 12,
          left: 0,
          right: 300,
          width: 300,
          x: 0,
          y: top,
          toJSON: () => ({}),
        } as DOMRect;
      });
  }
  const middleOf = (index: number) => 60 + index * 12 + 6;
  const pointer = { pointerId: 7, isPrimary: true, pointerType: 'mouse' };
  function grip(id: string): HTMLButtonElement {
    return row(id).querySelector<HTMLButtonElement>('[data-step-grip]')!;
  }

  afterEach(() => vi.restoreAllMocks());

  it('gives a handle only to planned steps after the Primary Port', () => {
    const { container } = renderReal();
    const handles = [...container.querySelectorAll('[data-step-grip]')];
    expect(handles).toHaveLength(24);
    for (const handle of handles) {
      const id = handle.closest('li')!.dataset.planSite!;
      expect(real.sites.find((site) => site.site_id === id)!.status).toBe(
        'planned',
      );
      expect(handle.tagName).toBe('BUTTON');
      expect(handle).toHaveAttribute('aria-describedby', 'plan-order-hint');
    }
    expect(grip('site-01')).toBeNull();
    expect(grip('site-13')).toBeNull(); // building
    expect(grip('site-35')).toBeNull(); // complete
    expect(grip('site-17')).toHaveAccessibleName('Reorder Tourism T2 L');
  });

  it('moves a dragged step as it passes planned rows, past built ones, and saves once on drop', async () => {
    layOutRows();
    const { container, onmoveto } = renderReal();
    const before = rowOrder(container);
    await fireEvent.pointerDown(grip('site-17'), {
      ...pointer,
      button: 0,
      clientY: middleOf(16),
    });
    // Over the complete site-18 below it: nothing moves yet.
    await fireEvent.pointerMove(grip('site-17'), {
      ...pointer,
      clientY: middleOf(17),
    });
    expect(rowOrder(container)).toEqual(before);
    // Past the middle of site-19, the next planned row: they change places,
    // and site-18 stays where it is.
    await fireEvent.pointerMove(grip('site-17'), {
      ...pointer,
      clientY: middleOf(18) + 1,
    });
    let order = rowOrder(container);
    expect(order.slice(16, 19)).toEqual(['site-19', 'site-18', 'site-17']);
    expect(row('site-17')).toHaveClass('dragging');
    expect(row('site-17').querySelector('.step-number')).toHaveTextContent(
      '19',
    );
    // One long move passes site-24 and site-26 together.
    await fireEvent.pointerMove(grip('site-17'), {
      ...pointer,
      clientY: middleOf(25) + 5,
    });
    order = rowOrder(container);
    expect(order[25]).toBe('site-17');
    expect(order[23]).toBe('site-26');
    expect(onmoveto).not.toHaveBeenCalled();
    await fireEvent.pointerUp(grip('site-17'), {
      ...pointer,
      clientY: middleOf(25) + 5,
    });
    expect(onmoveto).toHaveBeenCalledTimes(1);
    expect(onmoveto).toHaveBeenCalledWith('site-17', 25);
    expect(liveRegion(container)).toHaveTextContent(
      'Moved Tourism T2 L to step 26',
    );
    expect(container.querySelector('.dragging')).toBeNull();
  });

  it('keeps the moved order once the plan is changed, and the handle keeps focus', async () => {
    layOutRows();
    const onmoved = vi.fn();
    const { container } = render(BuildOrderTestHost, {
      initial: real,
      facilities: realFacilities,
      bodies: realBodies,
      systemName: realPlan.system_name,
      evaluation,
      onmoved,
    });
    await fireEvent.pointerDown(grip('site-50'), {
      ...pointer,
      button: 0,
      clientY: middleOf(49),
    });
    // Dragged above the whole list, it stops at the first planned place:
    // never above the built steps' places or the Primary Port.
    await fireEvent.pointerMove(grip('site-50'), { ...pointer, clientY: 50 });
    await fireEvent.pointerUp(grip('site-50'), { ...pointer, clientY: 50 });
    expect(onmoved).toHaveBeenCalledTimes(1);
    expect(onmoved.mock.calls[0].slice(0, 2)).toEqual(['site-50', 16]);
    expect(rowOrder(container)[16]).toBe('site-50');
    expect(rowOrder(container)[0]).toBe('site-01');
    // Keyboard: the handle moves it one planned place at a time.
    grip('site-50').focus();
    await fireEvent.keyDown(grip('site-50'), { key: 'ArrowDown' });
    await tick();
    expect(rowOrder(container)[18]).toBe('site-50');
    expect(rowOrder(container)[16]).toBe('site-17');
    expect(grip('site-50')).toHaveFocus();
    expect(liveRegion(container)).toHaveTextContent(
      'Moved Dodecahedron to step 19',
    );
  });

  it('puts the step back when a drag is cancelled', async () => {
    layOutRows();
    const { container, onmoveto } = renderReal();
    const before = rowOrder(container);
    for (const end of ['escape', 'cancel'] as const) {
      await fireEvent.pointerDown(grip('site-17'), {
        ...pointer,
        button: 0,
        clientY: middleOf(16),
      });
      await fireEvent.pointerMove(grip('site-17'), {
        ...pointer,
        clientY: middleOf(40),
      });
      expect(rowOrder(container)).not.toEqual(before);
      if (end === 'escape') await fireEvent.keyDown(window, { key: 'Escape' });
      else await fireEvent.pointerCancel(grip('site-17'), pointer);
      expect(rowOrder(container)).toEqual(before);
      await fireEvent.pointerUp(grip('site-17'), pointer);
    }
    expect(onmoveto).not.toHaveBeenCalled();
  });

  it('does not drag on another mouse button, or from a second finger', async () => {
    layOutRows();
    const { container, onmoveto } = renderReal();
    const before = rowOrder(container);
    for (const start of [
      { ...pointer, button: 2 },
      { ...pointer, button: 0, isPrimary: false, pointerType: 'touch' },
    ]) {
      await fireEvent.pointerDown(grip('site-17'), {
        ...start,
        clientY: middleOf(16),
      });
      await fireEvent.pointerMove(grip('site-17'), {
        ...start,
        clientY: middleOf(40),
      });
      expect(rowOrder(container)).toEqual(before);
      await fireEvent.pointerUp(grip('site-17'), start);
    }
    expect(onmoveto).not.toHaveBeenCalled();
  });

  it('drags among the rows a filter shows', async () => {
    layOutRows();
    const { container, onmoveto } = renderReal({ filter: 'BLOCKED' });
    expect(rowOrder(container)).toEqual([
      'site-26',
      'site-28',
      'site-30',
      'site-32',
      'site-48',
      'site-50',
    ]);
    // Up past the middle of site-48, the row drawn above it.
    await fireEvent.pointerDown(grip('site-50'), {
      ...pointer,
      button: 0,
      clientY: middleOf(5),
    });
    await fireEvent.pointerMove(grip('site-50'), {
      ...pointer,
      clientY: middleOf(4) - 1,
    });
    expect(rowOrder(container).slice(4)).toEqual(['site-50', 'site-48']);
    await fireEvent.pointerUp(grip('site-50'), pointer);
    expect(onmoveto).toHaveBeenCalledExactlyOnceWith('site-50', 47);
  });

  it('scrolls the page on while a step is held near the top or bottom of the window', async () => {
    layOutRows();
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => {
      frames.push(frame);
      return frames.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    renderReal();
    await fireEvent.pointerDown(grip('site-17'), {
      ...pointer,
      button: 0,
      clientY: middleOf(16),
    });
    frames.shift()!(0);
    expect(scrollBy).not.toHaveBeenCalled();
    await fireEvent.pointerMove(grip('site-17'), {
      ...pointer,
      clientY: window.innerHeight - 4,
    });
    frames.shift()!(0);
    expect(scrollBy).toHaveBeenLastCalledWith(0, 11);
    await fireEvent.pointerMove(grip('site-17'), { ...pointer, clientY: 8 });
    frames.shift()!(0);
    expect(scrollBy).toHaveBeenLastCalledWith(0, -10);
    await fireEvent.pointerUp(grip('site-17'), pointer);
    // Once dropped it stops.
    frames.shift()?.(0);
    expect(scrollBy).toHaveBeenCalledTimes(2);
  });

  it('drags with a finger too', async () => {
    layOutRows();
    const { onmoveto } = renderReal();
    const touch = { pointerId: 3, isPrimary: true, pointerType: 'touch' };
    await fireEvent.pointerDown(grip('site-24'), {
      ...touch,
      button: 0,
      clientY: middleOf(23),
    });
    await fireEvent.pointerMove(grip('site-24'), {
      ...touch,
      clientY: middleOf(18) - 1,
    });
    await fireEvent.pointerUp(grip('site-24'), touch);
    expect(onmoveto).toHaveBeenCalledWith('site-24', 18);
  });

  it('moves with the arrow keys, Home and End, and says where it went', async () => {
    const { container, onmoveto } = renderReal();
    const cases: [string, string, number, string][] = [
      ['site-19', 'ArrowUp', 16, 'step 17'],
      ['site-17', 'ArrowDown', 18, 'step 19'],
      ['site-50', 'Home', 16, 'step 17'],
      ['site-17', 'End', 49, 'step 50'],
    ];
    for (const [id, key, to, step] of cases) {
      onmoveto.mockClear();
      grip(id).focus();
      await fireEvent.keyDown(grip(id), { key });
      expect(onmoveto).toHaveBeenCalledExactlyOnceWith(id, to);
      expect(liveRegion(container)).toHaveTextContent(`to ${step}`);
    }
  });

  it('says so when a step is already first or last, and leaves other keys alone', async () => {
    const { container, onmoveto } = renderReal();
    for (const [id, key, said] of [
      ['site-17', 'ArrowUp', 'Tourism T2 L is already the first planned step'],
      ['site-17', 'Home', 'Tourism T2 L is already the first planned step'],
      ['site-50', 'ArrowDown', 'Dodecahedron is already the last planned step'],
      ['site-50', 'End', 'Dodecahedron is already the last planned step'],
    ]) {
      await fireEvent.keyDown(grip(id), { key });
      expect(liveRegion(container)).toHaveTextContent(said);
    }
    const other = new KeyboardEvent('keydown', {
      key: 'ArrowLeft',
      cancelable: true,
      bubbles: true,
    });
    grip('site-17').dispatchEvent(other);
    expect(other.defaultPrevented).toBe(false);
    expect(onmoveto).not.toHaveBeenCalled();
  });

  it('keeps the up and down buttons, which swap only neighbouring planned steps', () => {
    renderReal();
    // site-19 sits under a complete site: ↑ cannot swap it, the handle can move it.
    expect(
      within(row('site-19')).getByRole('button', {
        name: 'Move up Tourism T2 L',
      }),
    ).toBeDisabled();
    expect(grip('site-19')).toBeEnabled();
  });
});

describe('"Docked? Build it": saying on a step which real site it is', () => {
  // EDDI's two real construction-site lists, on the two real orbital sites of
  // one system: the newer reading first.
  const [newer, older] = realSites().filter(
    (site) => site.system_id64 === TWO_SITE_SYSTEM,
  );

  function renderWith(
    realSitesHere: readonly HaulSite[] | null,
    {
      joined = {},
      change = () => {},
      onlook,
    }: {
      joined?: Record<string, string>;
      change?: (fixture: ReturnType<typeof compactPlanFixture>) => void;
      onlook?: () => void;
    } = {},
  ) {
    const fixture = compactPlanFixture(2, 3);
    fixture.model.sites.forEach((site) => {
      site.status = 'planned';
      site.slot_kind = 'orbital';
    });
    change(fixture);
    const onupdate = vi.fn();
    const onlink = vi.fn();
    render(BuildOrder, {
      model: fixture.model,
      facilities: fixture.facilities,
      locations: resolvePlanLocations(fixture.bodies),
      bodies: fixture.bodies,
      systemName: fixture.systemName,
      evaluation: null,
      stale: false,
      selectedBody: null,
      selectedSite: null,
      filter: 'All',
      onfilter: vi.fn(),
      onwhy: vi.fn(),
      onmove: vi.fn(),
      onmoveto: vi.fn(),
      onupdate,
      onremove: vi.fn(),
      realSites: realSitesHere,
      joined,
      onlink,
      onlook,
    });
    return { fixture, onupdate, onlink };
  }
  const opener = (siteId: string) =>
    screen.getByTestId(`plan-docked-${siteId}`);

  it('is on every planned step for a member, on a step being built only when Haul has a site it could be, and a visitor has none', () => {
    const { fixture } = renderWith([newer, older], {
      change: (made) => {
        made.model.sites[1].status = 'building';
        made.model.sites[2].status = 'complete';
      },
    });
    const [first, second, third] = fixture.model.sites;
    for (const site of [first, second]) {
      const button = opener(site.site_id);
      expect(button).toHaveTextContent('Docked? Build it');
      expect(button).toHaveAttribute('aria-expanded', 'false');
      // Beside the step's own name.
      expect(button.closest('.step-site')).not.toBeNull();
      expect(button.closest('li')).toHaveAttribute(
        'data-plan-site',
        site.site_id,
      );
    }
    // A finished step has nothing to start.
    expect(screen.queryByTestId(`plan-docked-${third.site_id}`)).toBeNull();
    expect(screen.queryByTestId('plan-docked-box')).toBeNull();
    cleanup();
    // With no site of the member's here, only the planned steps have it.
    const none = renderWith([], {
      change: (made) => {
        made.model.sites[1].status = 'building';
      },
    });
    expect(opener(none.fixture.model.sites[0].site_id)).toBeTruthy();
    expect(
      screen.queryByTestId(
        `plan-docked-${none.fixture.model.sites[1].site_id}`,
      ),
    ).toBeNull();
    cleanup();
    // Not signed in, or the sites not known yet: no button at all.
    const visitor = renderWith(null);
    expect(
      screen.queryByTestId(
        `plan-docked-${visitor.fixture.model.sites[0].site_id}`,
      ),
    ).toBeNull();
    expect(screen.queryByTestId('plan-docked-notice')).toBeNull();
  });

  it('says once, above the steps, which sites being built here are not in the plan yet', () => {
    renderWith([newer, older]);
    const notice = screen.getByTestId('plan-docked-notice');
    expect(notice).toHaveTextContent(
      'Haul has read 2 construction sites of yours here that are not in the plan yet:',
    );
    expect(notice).toHaveTextContent(newer.site_name ?? '');
    expect(notice).toHaveTextContent(older.site_name ?? '');
    expect(notice).toHaveTextContent('press “Docked? Build it”');
    // Above the list, not in any step.
    expect(notice.closest('li')).toBeNull();
    cleanup();
    // One left once the other is a step.
    const { fixture } = renderWith([newer, older]);
    cleanup();
    renderWith([newer, older], {
      joined: { [String(newer.market_id)]: fixture.model.sites[0].site_id },
    });
    const one = screen.getByTestId('plan-docked-notice');
    expect(one).toHaveTextContent(
      'Haul has read a construction site of yours here that is not in the plan yet:',
    );
    expect(one).not.toHaveTextContent(newer.site_name ?? '');
    cleanup();
    // None when every site is a step, or the only one left is finished.
    renderWith([{ ...older, state: 'complete' }]);
    expect(screen.queryByTestId('plan-docked-notice')).toBeNull();
    cleanup();
    renderWith([]);
    expect(screen.queryByTestId('plan-docked-notice')).toBeNull();
  });

  it('opens under its step, offers the site docked at last first, and links it on "Yes, this is it"', async () => {
    const { fixture, onupdate, onlink } = renderWith([older, newer]);
    const step = fixture.model.sites[1];
    await fireEvent.click(opener(step.site_id));
    const box = screen.getByTestId('plan-docked-box');
    expect(box.closest('li')).toHaveAttribute('data-plan-site', step.site_id);
    expect(opener(step.site_id)).toHaveAttribute('aria-expanded', 'true');
    expect(box).toHaveTextContent('Have you placed step 2');
    const choices = within(box).getAllByRole('radio') as HTMLInputElement[];
    expect(choices.map((choice) => Number(choice.value))).toEqual([
      newer.market_id,
      older.market_id,
    ]);
    // The newest is chosen already, and the hand is on it.
    expect(choices[0].checked).toBe(true);
    await vi.waitFor(() => expect(choices[0]).toHaveFocus());
    // Nothing is linked by opening it.
    expect(onlink).not.toHaveBeenCalled();
    expect(onupdate).not.toHaveBeenCalled();
    await fireEvent.click(within(box).getByTestId('plan-docked-yes'));
    expect(onlink).toHaveBeenCalledTimes(1);
    expect(onlink).toHaveBeenCalledWith(step.site_id, newer.market_id);
    // The step is now being built, and has the game's name for it.
    expect(onupdate).toHaveBeenCalledWith(step.site_id, {
      status: 'building',
      name: newer.site_name,
    });
    expect(screen.queryByTestId('plan-docked-box')).toBeNull();
  });

  it("links the other site when the member picks it, and keeps the step's own name when asked", async () => {
    const { fixture, onupdate, onlink } = renderWith([older, newer]);
    const step = fixture.model.sites[2];
    await fireEvent.click(opener(step.site_id));
    await fireEvent.click(
      screen.getByTestId(`plan-docked-site-${older.market_id}`),
    );
    await fireEvent.click(screen.getByTestId('plan-docked-rename'));
    await fireEvent.click(screen.getByTestId('plan-docked-yes'));
    expect(onlink).toHaveBeenCalledWith(step.site_id, older.market_id);
    expect(onupdate).toHaveBeenCalledWith(step.site_id, {
      status: 'building',
    });
  });

  it('is left alone by Cancel and by Escape, and the hand goes back to the button', async () => {
    const { fixture, onupdate, onlink } = renderWith([newer]);
    const step = fixture.model.sites[0];
    await fireEvent.click(opener(step.site_id));
    await fireEvent.click(screen.getByTestId('plan-docked-no'));
    expect(screen.queryByTestId('plan-docked-box')).toBeNull();
    await vi.waitFor(() => expect(opener(step.site_id)).toHaveFocus());
    await fireEvent.click(opener(step.site_id));
    await fireEvent.keyDown(screen.getByTestId('plan-docked-yes'), {
      key: 'Escape',
    });
    expect(screen.queryByTestId('plan-docked-box')).toBeNull();
    expect(onlink).not.toHaveBeenCalled();
    expect(onupdate).not.toHaveBeenCalled();
  });

  it('says what to do when Haul has no site for the step, and can look again', async () => {
    const onlook = vi.fn();
    // The only site here is in orbit, and the step is on the surface.
    const { fixture, onlink } = renderWith([newer], {
      onlook,
      change: (made) => {
        made.model.sites[1].slot_kind = 'surface';
      },
    });
    const step = fixture.model.sites[1];
    await fireEvent.click(opener(step.site_id));
    const box = screen.getByTestId('plan-docked-box');
    expect(box).toHaveTextContent(
      'Haul has no construction site of yours in this system that is not already a step of the plan.',
    );
    expect(box).toHaveTextContent(
      '1 other site here is in orbit, and this step is on the surface, so it cannot be this step.',
    );
    expect(box).toHaveTextContent('Dock at the site with EDMC running');
    expect(within(box).queryByTestId('plan-docked-yes')).toBeNull();
    await fireEvent.click(within(box).getByTestId('plan-docked-look'));
    expect(onlook).toHaveBeenCalledTimes(1);
    expect(onlink).not.toHaveBeenCalled();
  });

  it('shows on a linked step how far along the real site is, in place of the button', () => {
    const { fixture } = renderWith([newer, older], {
      change: (made) => {
        made.model.sites[1].status = 'building';
      },
      joined: {},
    });
    cleanup();
    const linked = renderWith([newer, older], {
      change: (made) => {
        made.model.sites[1].status = 'building';
      },
      joined: {
        [String(newer.market_id)]: fixture.model.sites[1].site_id,
      },
    });
    const step = linked.fixture.model.sites[1];
    const chip = screen.getByTestId(`plan-real-site-${step.site_id}`);
    expect(chip).toHaveTextContent(
      `In game: ${Math.floor(newer.progress * 100 + 1e-9)}%`,
    );
    expect(chip.getAttribute('title')).toContain(newer.site_name);
    expect(screen.queryByTestId(`plan-docked-${step.site_id}`)).toBeNull();
    // The other steps still have the button, and the other site to offer.
    expect(opener(linked.fixture.model.sites[0].site_id)).toBeTruthy();
    expect(screen.getByTestId('plan-docked-notice')).toHaveTextContent(
      older.site_name ?? '',
    );
    expect(TWO_SITE_MARKETS).toContain(newer.market_id);
  });
});

describe('setting a linked step to "demolished" offers to take its site off Haul', () => {
  const [newer, older] = realSites().filter(
    (site) => site.system_id64 === TWO_SITE_SYSTEM,
  );

  function renderLinked(
    site: HaulSite,
    // null: a page that cannot take a site off Haul.
    onoffhaul: ((marketId: number) => Promise<void>) | null = vi
      .fn<(marketId: number) => Promise<void>>()
      .mockResolvedValue(),
  ) {
    const fixture = compactPlanFixture(2, 3);
    fixture.model.sites.forEach((step) => {
      step.status = 'building';
      step.slot_kind = 'orbital';
    });
    const onupdate = vi.fn();
    render(BuildOrder, {
      model: fixture.model,
      facilities: fixture.facilities,
      locations: resolvePlanLocations(fixture.bodies),
      bodies: fixture.bodies,
      systemName: fixture.systemName,
      evaluation: null,
      stale: false,
      selectedBody: null,
      selectedSite: null,
      filter: 'All',
      onfilter: vi.fn(),
      onwhy: vi.fn(),
      onmove: vi.fn(),
      onmoveto: vi.fn(),
      onupdate,
      onremove: vi.fn(),
      realSites: [site, older === site ? newer : older],
      // The second step is the site.
      joined: { [String(site.market_id)]: fixture.model.sites[1].site_id },
      onlink: vi.fn(),
      onoffhaul: onoffhaul ?? undefined,
    });
    return { fixture, onupdate, onoffhaul };
  }
  const setStatus = (step: number, status: string) =>
    fireEvent.change(screen.getByLabelText(`Status for step ${step}`), {
      target: { value: status },
    });

  it('asks under the step, takes the site off Haul on "Yes", and says it has', async () => {
    const { fixture, onupdate, onoffhaul } = renderLinked(newer);
    const step = fixture.model.sites[1];
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
    await setStatus(2, 'demolished');
    // The plan is changed at once, as before.
    expect(onupdate).toHaveBeenCalledWith(step.site_id, {
      status: 'demolished',
    });
    const strip = screen.getByTestId('plan-off-haul');
    expect(strip.closest('li')).toHaveAttribute('data-plan-site', step.site_id);
    expect(strip).toHaveTextContent(`Take ${newer.site_name} off Haul too?`);
    expect(strip).toHaveTextContent(
      'The game does not tell Haul when a site is demolished',
    );
    // Nothing is taken off until the member says so.
    expect(onoffhaul).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByTestId('plan-off-haul-yes'));
    await vi.waitFor(() =>
      expect(onoffhaul).toHaveBeenCalledWith(newer.market_id),
    );
    expect(onoffhaul).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(screen.getByTestId('plan-off-haul')).toHaveTextContent(
        `${newer.site_name} is off your Haul list.`,
      ),
    );
    await fireEvent.click(screen.getByTestId('plan-off-haul-ok'));
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
  });

  it('leaves the site in Haul when the member says so, or presses Escape', async () => {
    const { onoffhaul } = renderLinked(newer);
    await setStatus(2, 'demolished');
    await fireEvent.click(screen.getByTestId('plan-off-haul-no'));
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
    await setStatus(2, 'building');
    await setStatus(2, 'demolished');
    await fireEvent.keyDown(screen.getByTestId('plan-off-haul-yes'), {
      key: 'Escape',
    });
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
    expect(onoffhaul).not.toHaveBeenCalled();
  });

  it('says why when the site will not, and can be tried again', async () => {
    const onoffhaul = vi
      .fn<(marketId: number) => Promise<void>>()
      .mockRejectedValue(new Error('Removing a build is not set up yet.'));
    renderLinked(newer, onoffhaul);
    await setStatus(2, 'demolished');
    await fireEvent.click(screen.getByTestId('plan-off-haul-yes'));
    expect(
      await screen.findByTestId('plan-off-haul-problem'),
    ).toHaveTextContent('Removing a build is not set up yet.');
    expect(screen.getByTestId('plan-off-haul-yes')).not.toBeDisabled();
    expect(screen.getByTestId('plan-off-haul')).not.toHaveTextContent(
      'is off your Haul list',
    );
  });

  it('does not ask for a step with no real site, for a finished site, for another status, or with nothing to take it off', async () => {
    // The first step is no real site.
    const plain = renderLinked(newer);
    await setStatus(1, 'demolished');
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
    // Another status of the linked step asks nothing, and takes a question
    // that was open away.
    await setStatus(2, 'demolished');
    expect(screen.getByTestId('plan-off-haul')).toBeTruthy();
    await setStatus(2, 'complete');
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
    expect(plain.onoffhaul).not.toHaveBeenCalled();
    cleanup();
    // A finished site is not in Haul's list of builds: nothing to take off.
    renderLinked({ ...newer, state: 'complete' });
    await setStatus(2, 'demolished');
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
    cleanup();
    // A page that cannot take it off (a visitor's) does not ask.
    renderLinked(newer, null);
    await setStatus(2, 'demolished');
    expect(screen.queryByTestId('plan-off-haul')).toBeNull();
  });
});
