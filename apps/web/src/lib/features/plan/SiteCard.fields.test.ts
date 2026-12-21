// The card's Facility, Body and Status lists, and the Primary Port's locks,
// on the small layout fixture. These were the tests of Build order's own
// "Edit" form; the card is now the one place a build is changed, so they
// are its tests. The card on a real plan is in SiteCard.test.ts.
import { cleanup, render, screen, within } from '@testing-library/svelte';
import { fireEvent } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compactPlanFixture } from './__fixtures__/compact-plan';
import { resolvePlanLocations } from './locations';
import {
  primaryPortLocks,
  PRIMARY_PORT_PROTECTION,
  updateSite,
  type PlannerModel,
} from './model';
import SiteCard from './SiteCard.svelte';

type Fixture = ReturnType<typeof compactPlanFixture>;

function facilityFixture(): Fixture {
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

function props(fixture: Fixture, siteId: string, model: PlannerModel) {
  return {
    site: model.sites.find((site) => site.site_id === siteId)!,
    model,
    facilities: fixture.facilities,
    locations: resolvePlanLocations(fixture.bodies),
    bodies: fixture.bodies,
    systemName: fixture.systemName,
    evaluation: null,
    stale: false,
    view: 'after_plan' as const,
  };
}

function showCard(fixture = facilityFixture(), siteId = 'site-1') {
  const onupdate = vi.fn();
  const view = render(SiteCard, {
    ...props(fixture, siteId, fixture.model),
    onclose: vi.fn(),
    onupdate,
    onremove: vi.fn(),
    onselectsite: vi.fn(),
    onwhy: vi.fn(),
    oneconomywhy: vi.fn(),
  });
  return { ...view, onupdate };
}

function field(name: 'Facility' | 'Body' | 'Status'): HTMLSelectElement {
  return screen.getByRole('combobox', { name }) as HTMLSelectElement;
}

function optionValues(container: HTMLElement) {
  return within(container)
    .queryAllByRole('option')
    .map((option) => option.getAttribute('value'));
}

afterEach(cleanup);

describe('the facilities a card offers', () => {
  it('offers only ports of both slot kinds for a planned Primary Port on a landable body, keeping their order within each group', () => {
    showCard();
    const select = field('Facility');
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

  it('offers only orbital ports on a body that is not landable', () => {
    const fixture = facilityFixture();
    fixture.bodies.bodies[1].is_landable = false;
    showCard(fixture);
    expect(optionValues(field('Facility'))).toEqual([
      'primary-port',
      'ringed-port',
    ]);
  });

  it('still needs rings for an asteroid base', () => {
    const fixture = facilityFixture();
    fixture.bodies.bodies[1].has_rings = false;
    showCard(fixture);
    expect(optionValues(field('Facility'))).toEqual([
      'primary-port',
      'surface-port',
      'surface-outpost',
    ]);
  });

  it('offers every facility to an Unplaced build, and only ports to the Primary Port', () => {
    const fixture = facilityFixture();
    fixture.model.sites[0].body_ref = null;
    fixture.model.sites.push({
      ...fixture.model.sites[0],
      site_id: 'site-2',
      name: 'Colony site 2',
      facility_id: 'installation',
    });
    showCard(fixture, 'site-1');
    expect(optionValues(field('Facility'))).toEqual([
      'primary-port',
      'ringed-port',
      'surface-port',
      'surface-outpost',
    ]);
    cleanup();
    showCard(fixture, 'site-2');
    expect(optionValues(field('Facility'))).toEqual([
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
    'keeps $facility_id shown, but not chosen again, where it no longer fits',
    ({ facility_id, name }) => {
      const fixture = facilityFixture();
      fixture.model.sites[0].facility_id = facility_id;
      fixture.model.sites[0].slot_kind = 'surface';
      fixture.bodies.bodies[1].is_landable = false;
      showCard(fixture);
      const select = field('Facility');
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
    'switches a planned Primary Port from $initial to $slot_kind with one change',
    async ({ initial, chosen, slot_kind }) => {
      const fixture = facilityFixture();
      fixture.model.sites[0].slot_kind = initial;
      fixture.model.sites[0].facility_id =
        initial === 'surface' ? 'surface-port' : 'primary-port';
      const { onupdate } = showCard(fixture);
      await fireEvent.change(field('Facility'), { target: { value: chosen } });
      expect(onupdate).toHaveBeenCalledExactlyOnceWith('site-1', {
        facility_id: chosen,
        slot_kind,
      });
    },
  );

  it.each(['building', 'complete'] as const)(
    'keeps the facility of a placed Primary Port that is %s',
    (status) => {
      const fixture = facilityFixture();
      fixture.model.sites[0].status = status;
      showCard(fixture);
      expect(field('Facility')).toBeDisabled();
    },
  );
});

describe('the bodies a card offers', () => {
  it('keeps a finished outpost on the belt it was built on, though a belt now takes only an asteroid base', () => {
    const fixture = facilityFixture();
    fixture.model.sites[0].body_ref = 'belt:1';
    fixture.model.sites[0].status = 'complete';
    showCard(fixture);
    expect(field('Body')).toHaveValue('belt:1');
    expect(optionValues(field('Body'))).not.toContain('belt:2');
  });

  it('keeps a surface build of a facility the catalogue no longer has off a body known not to be landable', () => {
    // As Build order's Edit did: the star is not landable.
    const fixture = facilityFixture();
    fixture.model.sites[0].facility_id = 'unknown-port';
    fixture.model.sites[0].slot_kind = 'surface';
    showCard(fixture);
    expect(optionValues(field('Body'))).toEqual(['', '2']);
    cleanup();
    // In orbit, it can go round the star too.
    fixture.model.sites[0].slot_kind = 'orbital';
    showCard(fixture);
    expect(optionValues(field('Body'))).toEqual([
      '',
      '1',
      '2',
      'belt:1',
      'belt:2',
    ]);
  });

  it.each([
    { kind: 'body', state: 'RETIRED', label: 'retired' },
    {
      kind: 'body',
      state: 'MISSING_CANDIDATE',
      label: 'missing from the latest data',
    },
    { kind: 'belt', state: 'RETIRED', label: 'retired' },
  ] as const)(
    'keeps a saved $state $kind shown while the status can change and it can move to a current one',
    async ({ kind, state, label }) => {
      const fixture = facilityFixture();
      const location =
        kind === 'body' ? fixture.bodies.bodies[1] : fixture.bodies.belts[0];
      location.lifecycle_state = state;
      const ref = kind === 'body' ? '2' : 'belt:1';
      fixture.model.sites[0].body_ref = ref;
      const { onupdate } = showCard(fixture);
      const locationLabel = `${location.name.slice(fixture.systemName.length + 1)} (${label})`;
      const body = field('Body');
      expect(body).toBeEnabled();
      expect(body).toHaveValue(ref);
      expect(
        within(body).getByRole('option', {
          name: `${locationLabel} — no longer current`,
        }),
      ).toBeDisabled();
      expect(
        within(body)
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
      expect(field('Status')).toBeEnabled();
      await fireEvent.change(field('Status'), {
        target: { value: 'building' },
      });
      expect(onupdate).toHaveBeenLastCalledWith('site-1', {
        status: 'building',
      });
      await fireEvent.change(body, { target: { value: '1' } });
      expect(onupdate).toHaveBeenLastCalledWith('site-1', { body_ref: '1' });
    },
  );
});

describe('the Primary Port on its card', () => {
  it('lets a finished Primary Port with no body gain one, then keeps its body and status', async () => {
    const fixture = compactPlanFixture(2, 4);
    fixture.model.sites[0].body_ref = null;
    const { onupdate, rerender } = showCard(fixture);
    expect(field('Body')).toBeEnabled();
    expect(field('Body')).toHaveValue('');
    expect(field('Status')).toBeEnabled();
    expect(field('Status')).toHaveValue('complete');
    expect(field('Facility')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Remove build' })).toBeNull();
    expect(screen.getByText(PRIMARY_PORT_PROTECTION)).toBeVisible();

    await fireEvent.change(field('Body'), { target: { value: '1' } });
    expect(onupdate).toHaveBeenLastCalledWith('site-1', { body_ref: '1' });
    const placed = updateSite(fixture.model, 'site-1', { body_ref: '1' });
    await rerender(props(fixture, 'site-1', placed));
    expect(field('Body')).toHaveValue('1');
    expect(field('Body')).toBeDisabled();
    expect(field('Status')).toHaveValue('complete');
    expect(field('Status')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Remove build' })).toBeNull();
  });

  it.each([
    { status: 'planned', body_ref: null },
    { status: 'planned', body_ref: '1' },
    { status: 'building', body_ref: null },
    { status: 'building', body_ref: '1' },
    { status: 'complete', body_ref: null },
    { status: 'complete', body_ref: '1' },
    { status: 'demolished', body_ref: null },
    { status: 'demolished', body_ref: '1' },
  ] as const)(
    'uses the Primary Port locks for a $status Primary Port on body $body_ref',
    ({ status, body_ref }) => {
      const fixture = compactPlanFixture(2, 4);
      const primary = fixture.model.sites[0];
      primary.status = status;
      primary.body_ref = body_ref;
      const locks = primaryPortLocks(primary);
      showCard(fixture);
      for (const [name, locked] of [
        ['Facility', locks.facility],
        ['Body', locks.body],
        ['Status', locks.status],
      ] as const) {
        if (locked) expect(field(name)).toBeDisabled();
        else expect(field(name)).toBeEnabled();
      }
      expect(
        screen.getByRole('button', { name: /^Change the name/ }),
      ).toBeEnabled();
      expect(screen.queryByRole('button', { name: 'Remove build' })).toBeNull();
      expect(screen.getByText(PRIMARY_PORT_PROTECTION)).toBeVisible();
      expect(optionValues(field('Status'))).toEqual([
        'planned',
        'building',
        'complete',
      ]);
      expect(optionValues(field('Facility'))).toEqual(['primary-port']);
    },
  );

  it('keeps a later build changeable and removable, with all four statuses', () => {
    showCard(compactPlanFixture(2, 4), 'site-2');
    for (const name of ['Facility', 'Body', 'Status'] as const)
      expect(field(name)).toBeEnabled();
    expect(optionValues(field('Status'))).toEqual([
      'planned',
      'building',
      'complete',
      'demolished',
    ]);
    expect(screen.getByRole('button', { name: 'Remove build' })).toBeEnabled();
    expect(screen.queryByText(PRIMARY_PORT_PROTECTION)).toBeNull();
  });
});
