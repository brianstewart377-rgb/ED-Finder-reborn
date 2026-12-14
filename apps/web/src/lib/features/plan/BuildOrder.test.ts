import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BuildOrder from './BuildOrder.svelte';
import { compactPlanFixture } from './__fixtures__/compact-plan';
import { resolvePlanLocations } from './locations';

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
      onupdate: vi.fn(),
      onremove: vi.fn(),
    });
  }

  it('writes what a build costs and earns only when it is not nothing', () => {
    const { container } = renderWithSteps((fixture) => {
      Object.assign(fixture.evaluation.steps[0], {
        cost_t2: 0,
        cost_t3: 0,
        reward_t2: 1,
        reward_t3: 0,
      });
      Object.assign(fixture.evaluation.steps[1], {
        cost_t2: 3,
        cost_t3: 0,
        reward_t2: 0,
        reward_t3: 0,
      });
    });
    const [first, second] = [
      ...container.querySelectorAll<HTMLElement>('[data-plan-site]'),
    ];
    expect(first).not.toHaveTextContent('Cost');
    expect(first).toHaveTextContent('Earns 1 T2 / 0 T3');
    expect(second).toHaveTextContent('Cost 3 T2 / 0 T3');
    expect(second).not.toHaveTextContent('Earns');
    // The running balance is there on every row.
    expect(first).toHaveTextContent(/After: \d+ T2 \/ \d+ T3/);
    expect(second).toHaveTextContent(/After: \d+ T2 \/ \d+ T3/);
  });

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
    // The row says Complete, so "Counted" is not said again.
    expect(complete.querySelector('.step-state')).toHaveTextContent('complete');
    expect(complete.querySelector('.evaluation-value')).toBeNull();
    // Still being built is counted but not finished, so that is kept.
    expect(building.querySelector('.evaluation-value')).toHaveTextContent(
      'Counted',
    );
    // Whether a planned build can go ahead is the point of the label.
    expect(planned.querySelector('.evaluation-value')).toHaveTextContent(
      'Blocked',
    );
    // The row says Demolished, so "Ignored" is not said again.
    expect(demolished.querySelector('.step-state')).toHaveTextContent(
      'demolished',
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
    expect(description.textContent).toMatch(/^\s*orbital · /);
    // The tooltip still has all of it.
    expect(description.getAttribute('title')).toMatch(
      /^Primary Outpost · orbital · /,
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
    { facility_id: 'surface-port', name: 'Surface Port' },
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
          name: `${name} — choose a valid facility`,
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
        `Primary Outpost · orbital · ${locationLabel}`,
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
