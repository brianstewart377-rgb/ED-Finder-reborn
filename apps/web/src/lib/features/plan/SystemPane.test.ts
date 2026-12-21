import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanBodiesV1, PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import SystemPane from './SystemPane.svelte';
import { compactPlanFixture } from './__fixtures__/compact-plan';
import real from './__fixtures__/plan-propose-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import { economyColour } from './economy-presentation';
import { setSlotCount, type PlannerSite } from './model';

vi.mock('./preview', () => ({
  evaluatePlanPreview: vi.fn(async () => compactPlanFixture(2, 0).evaluation),
}));

function siteGroupsFixture() {
  const fixture = compactPlanFixture(2, 3);
  for (const site of fixture.model.sites) site.body_ref = '2';
  fixture.model.sites[1].slot_kind = 'surface';
  fixture.model.sites[2].slot_kind = 'orbital';
  return fixture;
}

function renderSystem(fixture = siteGroupsFixture(), onselectsite = vi.fn()) {
  return render(SystemPane, {
    ...fixture,
    selectedBody: null,
    stale: false,
    onselectbody: vi.fn(),
    onselectsite,
    onslot: vi.fn(),
    onadd: vi.fn(),
  });
}

function siteButton(step: number) {
  return screen.getByRole('button', { name: new RegExp(`^Step ${step},`) });
}

afterEach(cleanup);

describe('system schematic', () => {
  it('draws the bodies and marks planned builds without adding controls', () => {
    const fixture = compactPlanFixture(3, 2);
    fixture.model.sites[0].body_ref = '2';
    fixture.model.sites[1].body_ref = '3';
    const { container } = renderSystem(fixture);
    const schematic = container.querySelector('[data-plan-schematic]')!;
    expect(schematic).toHaveTextContent('schematic not to scale');
    expect(
      [...schematic.querySelectorAll<HTMLElement>('[data-schematic-body]')].map(
        (el) => el.dataset.schematicBody,
      ),
    ).toEqual(['1', '2', '3', 'belt:1', 'belt:2']);
    expect(schematic).toHaveTextContent('Primary Port');
    // Read-only: the picture adds no buttons or links to the page.
    expect(schematic.querySelectorAll('button, a, input')).toHaveLength(0);
  });

  it('highlights the drawn body that holds the selected moon', () => {
    const fixture = compactPlanFixture(4, 0);
    fixture.bodies.bodies[3].direct_parent_body_id = '2';
    const { container } = render(SystemPane, {
      ...fixture,
      selectedBody: '4',
      stale: false,
      onselectbody: vi.fn(),
      onselectsite: vi.fn(),
      onslot: vi.fn(),
      onadd: vi.fn(),
    });
    const selected = container.querySelectorAll(
      '[data-plan-schematic] .schematic-item.selected',
    );
    expect(selected).toHaveLength(1);
    expect((selected[0] as HTMLElement).dataset.schematicBody).toBe('2');
  });
});

describe('the key to the marks', () => {
  it('explains every mark in the list, folded until asked for', async () => {
    const { container } = renderSystem();
    const key = container.querySelector<HTMLDetailsElement>('.plan-key')!;
    expect(key.open).toBe(false);
    await fireEvent.click(within(key).getByText('What the marks mean'));
    expect(key.open).toBe(true);
    const marks = [...key.querySelectorAll('dt')].map((dt) =>
      dt.textContent!.replace(/\s+/g, ' ').trim(),
    );
    expect(marks).toEqual([
      '◌ 0/3',
      '◍ 0/2',
      'L',
      'A',
      'V',
      'T',
      '◎Ring mark',
      'G2, B1',
      '+',
      'Colour square',
      'Bar under a port',
    ]);
    expect(key).toHaveTextContent('Orbital slots: used / total.');
    expect(key).toHaveTextContent('the body is not landable.');
    // The slot mark is decoration; the numbers are read.
    expect(key.querySelector('dt span')).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('surface slot sources', () => {
  it.each([0, 5])(
    'labels an API surface prediction of %s, leaving orbital slots unknown',
    (count) => {
      const fixture = compactPlanFixture(2, 0);
      fixture.model.slots = {};
      Object.assign(fixture.bodies.bodies[1], {
        predicted_surface_slots: count,
        prediction_status: 'predicted',
      });
      renderSystem(fixture);
      const surface = screen.getByRole('button', {
        name: `Surface slots on Compact Test System A 1: 0 used, ${count} total`,
      });
      expect(surface).toHaveTextContent(`0/${count}`);
      expect(surface).toHaveAccessibleDescription('predicted');
      expect(screen.getByText('predicted')).toBeVisible();
      expect(
        screen.getByRole('button', {
          name: 'Orbital slots on Compact Test System A 1: 0 used, unknown total',
        }),
      ).toHaveTextContent('0/?');
    },
  );

  it('lets an entered zero win, keeps it editable, and offers the prediction again when cleared', async () => {
    const fixture = compactPlanFixture(2, 0);
    fixture.model.slots = {};
    Object.assign(fixture.bodies.bodies[1], {
      predicted_surface_slots: 5,
      prediction_status: 'predicted',
    });
    const { rerender } = renderSystem(fixture);
    const onslot = vi.fn();
    const model = setSlotCount(fixture.model, '2', 'surface', 0);
    await rerender({ model, onslot });
    const surface = screen.getByRole('button', {
      name: 'Surface slots on Compact Test System A 1: 0 used, 0 total',
    });
    expect(surface).toHaveAccessibleDescription('entered by you');
    expect(screen.getByText('entered by you')).toBeVisible();
    expect(screen.queryByText('predicted')).not.toBeInTheDocument();
    await fireEvent.click(surface);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Increase surface slots' }),
    );
    expect(onslot).toHaveBeenLastCalledWith('2', 'surface', 1);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Use prediction' }),
    );
    expect(onslot).toHaveBeenLastCalledWith('2', 'surface', null);
    await rerender({ model: setSlotCount(model, '2', 'surface', null) });
    expect(surface).toHaveTextContent('0/5');
    expect(surface).toHaveAccessibleDescription('predicted');
    expect(screen.getByLabelText('Surface slot total')).toHaveTextContent('5');
    expect(
      screen.getByText(
        /Predicted slots — high-accuracy algorithm, not guaranteed/,
      ),
    ).toHaveTextContent('Verify in Architect Mode.');
  });

  it('shows an unknown prediction as unknown without a predicted source label', async () => {
    const fixture = compactPlanFixture(2, 0);
    fixture.model.slots = {};
    Object.assign(fixture.bodies.bodies[1], {
      predicted_surface_slots: null,
      prediction_status: 'unknown',
      missing_inputs: ['atmosphere'],
    });
    renderSystem(fixture);
    const surface = screen.getByRole('button', {
      name: 'Surface slots on Compact Test System A 1: 0 used, unknown total',
    });
    expect(surface).toHaveTextContent('0/?');
    expect(screen.queryByText('predicted')).not.toBeInTheDocument();
    expect(screen.queryByText('entered by you')).not.toBeInTheDocument();
    await fireEvent.click(surface);
    expect(screen.getByRole('button', { name: 'Unknown' })).toBeVisible();
    expect(screen.getByText(/Surface slots are unknown/)).toHaveTextContent(
      'Verify in Architect Mode.',
    );
  });
});

describe('System pane site groups', () => {
  it('shows two orbital sites before one surface site in named lists beneath the body row', () => {
    const { container } = renderSystem();
    const body = container.querySelector<HTMLElement>('[data-plan-body="2"]')!;
    const orbital = within(body).getByRole('list', {
      name: 'Orbital sites on A 1',
    });
    const surface = within(body).getByRole('list', {
      name: 'Surface sites on A 1',
    });
    expect(within(body).getAllByRole('list')).toEqual([orbital, surface]);
    expect(within(orbital).getAllByRole('listitem')).toHaveLength(2);
    expect(within(surface).getAllByRole('listitem')).toHaveLength(1);
    expect(within(orbital).getAllByRole('button')).toEqual([
      siteButton(1),
      siteButton(3),
    ]);
    expect(within(surface).getAllByRole('button')).toEqual([siteButton(2)]);
    expect(body.firstElementChild).toHaveClass('compact-body-row');
    for (const [name, list] of [
      ['Orbital', orbital],
      ['Surface', surface],
    ] as const) {
      const group = list.parentElement!;
      const heading = within(group).getByRole('heading', { name });
      expect(group.children[0]).toBe(heading);
      expect(group.children[1]).toBe(list);
      expect(heading.querySelector('svg')).toHaveAttribute(
        'aria-hidden',
        'true',
      );
      expect(heading.querySelector('svg')).toHaveAttribute(
        'focusable',
        'false',
      );
    }
    expect(surface.parentElement).toHaveClass('surface');
    expect(orbital.parentElement).not.toHaveClass('surface');
  });

  it('renders only the surface group for a body with no orbital sites', () => {
    const fixture = siteGroupsFixture();
    for (const site of fixture.model.sites) site.slot_kind = 'surface';
    renderSystem(fixture);

    expect(screen.queryByRole('heading', { name: 'Orbital' })).toBeNull();
    expect(screen.queryByRole('list', { name: /Orbital sites/ })).toBeNull();
    const surface = screen.getByRole('list', { name: 'Surface sites on A 1' });
    expect(within(surface).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('heading', { name: 'Surface' })).toBeVisible();
  });

  it('does not add empty site groups beneath a body with no sites', () => {
    const { container } = renderSystem();
    const body = container.querySelector<HTMLElement>('[data-plan-body="1"]')!;
    expect(within(body).queryByRole('list')).toBeNull();
    expect(within(body).queryByRole('heading')).toBeNull();
  });

  it('places the full station name before its muted facility type and tier', () => {
    const fixture = siteGroupsFixture();
    const name = 'Deep Space Communications and Exploration Anchorage';
    fixture.model.sites[2].name = name;
    fixture.facilities[1].name = 'Communication Installation';
    renderSystem(fixture);

    const button = siteButton(3);
    const label = button.querySelector('.tile-label')!;
    expect(label.children).toHaveLength(2);
    expect(label.children[0]).toHaveClass('site-name');
    expect(label.children[0].tagName).toBe('STRONG');
    expect(label.children[0]).toHaveTextContent(name);
    expect(label.children[1]).toHaveClass('site-type');
    expect(label.children[1]).toHaveTextContent('Communication Installation');
    expect(label.children[1]).toHaveAttribute(
      'title',
      'Communication Installation',
    );
    expect(label.nextElementSibling).toHaveClass('plan-chip');
    expect(label.nextElementSibling).toHaveTextContent('T2');
    const fullLabel = `Step 3, planned, ${name}, Communication Installation, High Tech economy, orbital, Needs info`;
    expect(button).toHaveAccessibleName(fullLabel);
    expect(button).toHaveAttribute('title', fullLabel);
  });

  it('uses the facility type once in the name position when the station has no name', () => {
    const fixture = siteGroupsFixture();
    fixture.model.sites[1].name = '';
    renderSystem(fixture);

    const button = siteButton(2);
    expect(button.querySelector('.site-name')).toHaveTextContent(
      'Research Installation',
    );
    expect(button.querySelector('.site-type')).toBeNull();
    expect(within(button).getAllByText('Research Installation')).toHaveLength(
      1,
    );
    expect(button).toHaveAccessibleName(
      'Step 2, building, Research Installation, High Tech economy, surface',
    );
    expect(button).toHaveAttribute(
      'title',
      'Step 2, building, Research Installation, High Tech economy, surface',
    );
  });

  it('switches to Types only without repeating types, and restores station names', async () => {
    const fixture = siteGroupsFixture();
    renderSystem(fixture);
    const toggle = screen.getByRole('button', { name: 'Names and types' });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await fireEvent.click(toggle);

    expect(toggle).toHaveAccessibleName('Types only');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    for (const [index, site] of fixture.model.sites.entries()) {
      const button = siteButton(index + 1);
      const facility = fixture.facilities.find(
        (entry) => entry.id === site.facility_id,
      )!;
      expect(button.querySelector('.site-name')).toHaveTextContent(
        facility.name,
      );
      expect(button.querySelector('.site-type')).toBeNull();
      expect(screen.queryByText(site.name)).toBeNull();
      expect(button.getAttribute('aria-label')).not.toContain(site.name);
      expect(button.getAttribute('title')).not.toContain(site.name);
    }
    expect(siteButton(1)).toHaveAccessibleName(
      'Step 1, Primary Port, complete, Primary Outpost, orbital',
    );
    await fireEvent.click(toggle);
    expect(toggle).toHaveAccessibleName('Names and types');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    for (const site of fixture.model.sites) {
      expect(screen.getByText(site.name)).toBeVisible();
    }
  });

  it('starts the primary accessible name with its step and Primary Port, and selects the site for its card', async () => {
    const onselectsite = vi.fn();
    renderSystem(siteGroupsFixture(), onselectsite);
    const button = siteButton(1);
    const fullLabel =
      'Step 1, Primary Port, complete, Colony site 1, Primary Outpost, orbital';
    expect(button).toHaveAccessibleName(fullLabel);
    expect(button).toHaveAttribute('title', fullLabel);
    expect(button.querySelector('.tile-number')).toHaveTextContent(/^★\s*1$/);
    expect(within(button).getByText('★')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    expect(button.querySelectorAll('svg')).toHaveLength(1);
    expect(siteButton(3).querySelectorAll('svg')).toHaveLength(2);

    await fireEvent.click(button);
    expect(onselectsite).toHaveBeenCalledExactlyOnceWith('site-1');
  });

  it('shows which tile’s card is open', async () => {
    const view = renderSystem();
    for (const step of [1, 2, 3])
      expect(siteButton(step)).toHaveAttribute('aria-pressed', 'false');
    await view.rerender({ selectedSite: 'site-2' });
    expect(siteButton(2)).toHaveAttribute('aria-pressed', 'true');
    expect(siteButton(2)).toHaveAttribute('data-plan-tile', 'site-2');
    expect(siteButton(1)).toHaveAttribute('aria-pressed', 'false');
    expect(siteButton(3)).toHaveAttribute('aria-pressed', 'false');
  });

  it('groups null and unresolved Unplaced locations by slot kind in the same order', () => {
    const fixture = siteGroupsFixture();
    fixture.model.sites[0].body_ref = null;
    fixture.model.sites[1].body_ref = 'unknown-body';
    fixture.model.sites[2].body_ref = null;
    renderSystem(fixture);

    expect(screen.getByRole('heading', { name: 'Unplaced' })).toBeVisible();
    const orbital = screen.getByRole('list', {
      name: 'Orbital sites in Unplaced',
    });
    const surface = screen.getByRole('list', {
      name: 'Surface sites in Unplaced',
    });
    expect(screen.getAllByRole('list', { name: /sites in Unplaced$/ })).toEqual(
      [orbital, surface],
    );
    expect(within(orbital).getAllByRole('listitem')).toHaveLength(2);
    expect(within(surface).getAllByRole('listitem')).toHaveLength(1);
    expect(within(orbital).getAllByRole('button')).toEqual([
      siteButton(1),
      siteButton(3),
    ]);
    expect(within(surface).getAllByRole('button')).toEqual([siteButton(2)]);
    expect(surface.parentElement).toHaveClass('surface');
    expect(screen.queryByRole('list', { name: /sites on / })).toBeNull();
  });

  it('keeps retired and missing locations in their own muted group above Unplaced, and selects their sites', async () => {
    const fixture = compactPlanFixture(4, 4);
    const retiredBody = fixture.bodies.bodies[1];
    retiredBody.lifecycle_state = 'RETIRED';
    const missingBody = fixture.bodies.bodies[2];
    missingBody.lifecycle_state = 'MISSING_CANDIDATE';
    const retiredBelt = fixture.bodies.belts[0];
    retiredBelt.lifecycle_state = 'RETIRED';
    fixture.model.sites[0].body_ref = retiredBody.body_id;
    fixture.model.sites[1].body_ref = missingBody.body_id;
    fixture.model.sites[1].slot_kind = 'surface';
    fixture.model.sites[2].body_ref = `belt:${retiredBelt.belt_id}`;
    fixture.model.sites[3].body_ref = null;
    const savedSites = structuredClone(fixture.model.sites);
    const onselectsite = vi.fn();
    renderSystem(fixture, onselectsite);

    const heading = screen.getByRole('heading', {
      name: 'No longer in the galaxy data',
    });
    expect(heading).toBeVisible();
    expect(heading).toHaveClass('plan-muted');
    const headings = screen.getAllByRole('heading');
    expect(headings.indexOf(heading)).toBeLessThan(
      headings.indexOf(screen.getByRole('heading', { name: 'Unplaced' })),
    );
    const orbital = screen.getByRole('list', {
      name: 'Orbital sites on locations no longer in the galaxy data',
    });
    const surface = screen.getByRole('list', {
      name: 'Surface sites on locations no longer in the galaxy data',
    });
    expect(within(orbital).getAllByRole('button')).toEqual([
      siteButton(1),
      siteButton(3),
    ]);
    expect(within(surface).getAllByRole('button')).toEqual([siteButton(2)]);
    for (const [step, location, state] of [
      [1, retiredBody.name, 'retired'],
      [2, missingBody.name, 'missing from the latest data'],
      [3, retiredBelt.name, 'retired'],
    ] as const) {
      const button = siteButton(step);
      expect(button).toHaveClass('plan-tile');
      expect(button).toHaveAccessibleName(
        expect.stringContaining(
          `${location}, ${state}, location no longer current`,
        ),
      );
      expect(button.getAttribute('aria-label')).toMatch(
        /, location no longer current$/,
      );
      expect(within(button).getByText(`${location} · ${state}`)).toBeVisible();
      await fireEvent.click(button);
      expect(onselectsite).toHaveBeenLastCalledWith(`site-${step}`);
    }
    expect(
      within(
        screen.getByRole('list', { name: 'Surface sites in Unplaced' }),
      ).getAllByRole('button'),
    ).toEqual([siteButton(4)]);
    expect(fixture.model.sites).toEqual(savedSites);
  });

  it('shows a belt slot total and usage saved under a cluster the belt no longer selects', () => {
    // The belt's first cluster was retired after a site and a slot total were
    // saved on it, so the belt row now uses cluster 2. The row must show the
    // same capacity and occupancy as the plan check, not "0/?".
    const fixture = compactPlanFixture(2, 1);
    const belt = fixture.bodies.belts[0];
    const cluster = (id: string, number: number, lifecycle_state: string) => ({
      ...fixture.bodies.bodies[1],
      body_id: id,
      name: `${belt.name} Cluster ${number}`,
      body_type: 'belt cluster',
      direct_parent_body_id: '1',
      lifecycle_state,
    });
    fixture.bodies.bodies.push(
      cluster('c1', 1, 'RETIRED'),
      cluster('c2', 2, 'ACTIVE'),
    );
    fixture.model.sites[0] = {
      ...fixture.model.sites[0],
      body_ref: 'c1',
      slot_kind: 'orbital',
      status: 'complete',
    };
    fixture.model.slots = {
      c1: { orbital_slots: 2, surface_slots: null },
    };
    renderSystem(fixture);
    expect(
      screen.getByRole('button', {
        name: `Orbital slots on ${belt.name}: 1 used, 2 total`,
      }),
    ).toBeVisible();
  });

  it('offers the facility picker only on current locations', async () => {
    const fixture = compactPlanFixture(3, 0);
    fixture.bodies.bodies[1].lifecycle_state = 'RETIRED';
    fixture.bodies.bodies[2].lifecycle_state = 'MISSING_CANDIDATE';
    fixture.bodies.belts[0].lifecycle_state = 'RETIRED';
    renderSystem(fixture);

    for (const name of [
      fixture.bodies.bodies[1].name,
      fixture.bodies.bodies[2].name,
      fixture.bodies.belts[0].name,
    ]) {
      expect(
        screen.queryByRole('button', { name: `Add a build on ${name}` }),
      ).toBeNull();
    }
    const currentBody = fixture.bodies.bodies[0];
    await fireEvent.click(
      screen.getByRole('button', {
        name: `Add a build on ${currentBody.name}`,
      }),
    );
    expect(
      screen.getByRole('region', {
        name: `Facilities for ${currentBody.name}`,
      }),
    ).toBeVisible();
    expect(
      screen.getByRole('heading', {
        name: `Add a facility on ${currentBody.name}`,
      }),
    ).toBeVisible();
  });
});

describe('System pane facility popup', () => {
  it('opens a labelled non-modal dialog outside the body list and focuses the selected tab', async () => {
    const fixture = compactPlanFixture(2, 0);
    renderSystem(fixture);
    const opener = screen.getByRole('button', {
      name: `Add a build on ${fixture.bodies.bodies[1].name}`,
    });
    opener.focus();
    await fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', {
      name: `Add a facility on ${fixture.bodies.bodies[1].name}`,
    });
    expect(dialog).toHaveAttribute('aria-modal', 'false');
    expect(dialog.closest('.plan-body-tree')).toBeNull();
    expect(opener).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() =>
      expect(
        within(dialog).getByRole('tab', { name: 'Orbital' }),
      ).toHaveFocus(),
    );
  });

  it('limits the popup to the visible viewport while a mobile keyboard shrinks it', async () => {
    const listeners = new Map<string, EventListener>();
    const visualViewport = {
      width: 390,
      height: 300,
      offsetLeft: 0,
      offsetTop: 0,
      addEventListener: (type: string, listener: EventListener) =>
        listeners.set(type, listener),
      removeEventListener: (type: string) => listeners.delete(type),
    };
    const original = Object.getOwnPropertyDescriptor(window, 'visualViewport');
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: visualViewport,
    });
    try {
      const fixture = compactPlanFixture(2, 0);
      renderSystem(fixture);
      await fireEvent.click(
        screen.getByRole('button', {
          name: `Add a build on ${fixture.bodies.bodies[1].name}`,
        }),
      );
      const dialog = screen.getByRole('dialog');
      await waitFor(() =>
        expect(dialog.style.maxHeight).toBe('min(38rem, 284px)'),
      );
      // The keyboard closes: the visible height grows and the limit follows.
      visualViewport.height = 700;
      listeners.get('resize')?.(new Event('resize'));
      await waitFor(() =>
        expect(dialog.style.maxHeight).toBe('min(38rem, 684px)'),
      );
    } finally {
      if (original) Object.defineProperty(window, 'visualViewport', original);
      else delete (window as { visualViewport?: unknown }).visualViewport;
    }
  });

  it.each(['Escape', 'Close', 'outside'] as const)(
    'closes with %s and returns focus to the add button',
    async (method) => {
      const fixture = compactPlanFixture(2, 0);
      renderSystem(fixture);
      const opener = screen.getByRole('button', {
        name: `Add a build on ${fixture.bodies.bodies[1].name}`,
      });
      opener.focus();
      await fireEvent.click(opener);
      await waitFor(() =>
        expect(screen.getByRole('tab', { name: 'Orbital' })).toHaveFocus(),
      );
      if (method === 'Escape')
        await fireEvent.keyDown(window, { key: 'Escape' });
      else if (method === 'Close')
        await fireEvent.click(
          screen.getByRole('button', { name: /Close picker/ }),
        );
      else
        await fireEvent.click(screen.getByRole('heading', { name: 'System' }));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(opener).toHaveAttribute('aria-expanded', 'false');
      expect(opener).toHaveFocus();
    },
  );

  it('switches to a second body with one popup and returns focus to its opener', async () => {
    const fixture = compactPlanFixture(2, 0);
    renderSystem(fixture);
    const first = screen.getByRole('button', {
      name: `Add a build on ${fixture.bodies.bodies[0].name}`,
    });
    const second = screen.getByRole('button', {
      name: `Add a build on ${fixture.bodies.bodies[1].name}`,
    });
    await fireEvent.click(first);
    await fireEvent.click(second);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      `Add a facility on ${fixture.bodies.bodies[1].name}`,
    );
    expect(first).toHaveAttribute('aria-expanded', 'false');
    expect(second).toHaveAttribute('aria-expanded', 'true');
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Orbital' })).toHaveFocus(),
    );
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(second).toHaveFocus();
  });

  it('previews without adding, then explicitly adds to its body, announces, closes, and restores the opener', async () => {
    const fixture = compactPlanFixture(2, 0);
    const onadd = vi.fn();
    render(SystemPane, {
      ...fixture,
      selectedBody: null,
      stale: false,
      onselectbody: vi.fn(),
      onselectsite: vi.fn(),
      onslot: vi.fn(),
      onadd,
    });
    const opener = screen.getByRole('button', {
      name: `Add a build on ${fixture.bodies.bodies[1].name}`,
    });
    await fireEvent.click(opener);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Primary Outpost' }),
    );
    expect(onadd).not.toHaveBeenCalled();
    expect(
      screen.getByRole('region', { name: 'Preview: Primary Outpost' }),
    ).toBeVisible();
    await fireEvent.click(screen.getByRole('button', { name: 'Add to plan' }));
    expect(onadd).toHaveBeenCalledExactlyOnceWith(fixture.facilities[0], '2');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Primary Outpost added to plan on Compact Test System A 1.',
    );
  });

  it('dismisses the preview before the picker with Escape and never adds', async () => {
    const fixture = compactPlanFixture(2, 0);
    const onadd = vi.fn();
    const { rerender } = renderSystem(fixture);
    await rerender({ onadd });
    const opener = screen.getByRole('button', {
      name: `Add a build on ${fixture.bodies.bodies[1].name}`,
    });
    await fireEvent.click(opener);
    const choice = screen.getByRole('button', { name: 'Primary Outpost' });
    await fireEvent.click(choice);
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(
      screen.queryByRole('region', { name: 'Preview: Primary Outpost' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeVisible();
    expect(choice).toHaveFocus();
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(onadd).not.toHaveBeenCalled();
  });

  it('keeps a rejected addition open without announcing success', async () => {
    const fixture = compactPlanFixture(2, 0);
    const { rerender } = renderSystem(fixture);
    const onadd = vi.fn(() => false);
    await rerender({ onadd });
    await fireEvent.click(
      screen.getByRole('button', {
        name: `Add a build on ${fixture.bodies.bodies[1].name}`,
      }),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Primary Outpost' }),
    );
    const add = screen.getByRole('button', { name: 'Add to plan' });
    add.focus();
    await fireEvent.click(add);
    expect(onadd).toHaveBeenCalledExactlyOnceWith(fixture.facilities[0], '2');
    expect(
      screen.getByRole('region', { name: 'Preview: Primary Outpost' }),
    ).toBeVisible();
    expect(add).toHaveFocus();
    expect(screen.getByRole('status').textContent?.trim()).toBe('');
  });

  it('keeps a slot editor mounted while its task panel is hidden and suspends global keyboard handling', async () => {
    const { rerender } = renderSystem(compactPlanFixture(2, 0));
    const trigger = screen.getByRole('button', {
      name: /^Orbital slots on Compact Test System A 1:/,
    });
    await fireEvent.click(trigger);
    await fireEvent.click(
      screen.getByRole('button', { name: 'Increase orbital slots' }),
    );
    const editor = screen.getByRole('dialog', {
      name: 'Orbital slots on Compact Test System A 1',
    });
    expect(screen.getByLabelText('Orbital slot total')).toHaveTextContent('3');
    await rerender({ hidden: true });
    expect(editor).not.toBeVisible();
    const tab = document.createElement('button');
    document.body.append(tab);
    tab.focus();
    const key = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    window.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(false);
    await fireEvent.keyDown(window, { key: 'Escape' });
    await fireEvent.pointerDown(tab);
    expect(tab).toHaveFocus();
    await rerender({ hidden: false });
    expect(editor).toBeVisible();
    expect(screen.getByLabelText('Orbital slot total')).toHaveTextContent('3');
    tab.remove();
  });
});

describe('System pane "Add a build here" button', () => {
  function renderSelected(
    fixture: ReturnType<typeof compactPlanFixture>,
    selectedBody: string | null,
    onadd = vi.fn(),
  ) {
    return render(SystemPane, {
      ...fixture,
      selectedBody,
      stale: false,
      onselectbody: vi.fn(),
      onselectsite: vi.fn(),
      onslot: vi.fn(),
      onadd,
    });
  }
  const here = /^Add a build here/;

  it('is in words under the selected body only, and names that body', () => {
    const fixture = compactPlanFixture(3, 0);
    const second = fixture.bodies.bodies[1];
    const { container } = renderSelected(fixture, '2');
    const buttons = screen.getAllByRole('button', { name: here });
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAccessibleName(
      `Add a build here, on ${second.name}`,
    );
    expect(buttons[0]).toHaveTextContent('+ Add a build here');
    expect(buttons[0]).toBeVisible();
    const row = container.querySelector('[data-plan-body="2"]')!;
    expect(row.contains(buttons[0])).toBe(true);
    // It comes after the row that holds the name and the small "+".
    const heading = row.querySelector('.compact-body-row')!;
    expect(
      heading.compareDocumentPosition(buttons[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(heading.contains(buttons[0])).toBe(false);
    for (const other of ['1', '3', 'belt:1', 'belt:2'])
      expect(
        container.querySelector(`[data-plan-body="${other}"] .add-build-here`),
      ).toBeNull();
  });

  it('is not shown while no body is selected, and the small + stays on every body', () => {
    const fixture = compactPlanFixture(3, 0);
    const { container } = renderSelected(fixture, null);
    expect(screen.queryByRole('button', { name: here })).toBeNull();
    const rows = container.querySelectorAll('[data-plan-body]');
    expect(rows.length).toBeGreaterThan(3);
    expect(
      screen.getAllByRole('button', { name: /^Add a build on / }),
    ).toHaveLength(rows.length);
  });

  it('follows the selection from one body to the next', async () => {
    const fixture = compactPlanFixture(3, 0);
    const { container, rerender } = renderSelected(fixture, '2');
    expect(
      container.querySelectorAll('[data-plan-body="2"] .add-build-here'),
    ).toHaveLength(1);
    await rerender({ selectedBody: '3' });
    expect(container.querySelectorAll('.add-build-here')).toHaveLength(1);
    expect(
      container.querySelector('[data-plan-body="3"] .add-build-here'),
    ).not.toBeNull();
  });

  it('opens the same choices as the small + for that body, and a second press closes them', async () => {
    const fixture = compactPlanFixture(3, 0);
    const second = fixture.bodies.bodies[1];
    renderSelected(fixture, '2');
    const here_ = screen.getByRole('button', { name: here });
    const plus = screen.getByRole('button', {
      name: `Add a build on ${second.name}`,
    });
    expect(here_).toHaveAttribute('aria-haspopup', 'dialog');
    expect(here_).toHaveAttribute('aria-expanded', 'false');
    await fireEvent.click(here_);
    expect(
      screen.getByRole('dialog', { name: `Add a facility on ${second.name}` }),
    ).toBeVisible();
    expect(here_).toHaveAttribute('aria-expanded', 'true');
    expect(here_).toHaveAttribute(
      'aria-controls',
      screen.getByRole('dialog').id,
    );
    expect(plus).toHaveAttribute('aria-expanded', 'true');
    await fireEvent.click(here_);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(here_).toHaveAttribute('aria-expanded', 'false');
    expect(plus).toHaveAttribute('aria-expanded', 'false');
  });

  it('stays open when its own button is pressed, though a real click lets the page redraw before the window sees it', async () => {
    // A scripted click runs every listener before the page redraws; a click
    // from a person lets it redraw between one listener and the next, and the
    // window's "click outside closes the choices" then sees the open choices.
    // Redraw by hand after the page's own handler to do the same here.
    const fixture = compactPlanFixture(3, 0);
    renderSelected(fixture, '2');
    const redraw = () => flushSync();
    document.body.addEventListener('click', redraw);
    try {
      await fireEvent.click(screen.getByRole('button', { name: here }));
    } finally {
      document.body.removeEventListener('click', redraw);
    }
    expect(screen.getByRole('dialog')).toBeVisible();
  });

  it('adds the chosen build to its body', async () => {
    const fixture = compactPlanFixture(3, 0);
    const onadd = vi.fn();
    renderSelected(fixture, '2', onadd);
    await fireEvent.click(screen.getByRole('button', { name: here }));
    await fireEvent.click(
      screen.getByRole('button', { name: 'Primary Outpost' }),
    );
    await fireEvent.click(screen.getByRole('button', { name: 'Add to plan' }));
    expect(onadd).toHaveBeenCalledExactlyOnceWith(fixture.facilities[0], '2');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives focus back to the small + when the choices close, which is there even if the selection has moved on', async () => {
    const fixture = compactPlanFixture(3, 0);
    const second = fixture.bodies.bodies[1];
    const { rerender } = renderSelected(fixture, '2');
    const plus = screen.getByRole('button', {
      name: `Add a build on ${second.name}`,
    });
    const here_ = screen.getByRole('button', { name: here });
    here_.focus();
    await fireEvent.click(here_);
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Orbital' })).toHaveFocus(),
    );
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(plus).toHaveFocus();
    // The same when another body is picked while the choices are open: the
    // button under the old body is gone, the "+" is not.
    await fireEvent.click(screen.getByRole('button', { name: here }));
    await rerender({ selectedBody: '3' });
    expect(here_.isConnected).toBe(false);
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(plus).toHaveFocus();
  });

  it('is greyed out at the 300-build limit, like the small +, which says why', () => {
    const fixture = compactPlanFixture(2, 300);
    renderSelected(fixture, '2');
    expect(screen.getByRole('button', { name: here })).toBeDisabled();
    expect(
      screen.getByRole('button', {
        name: `Add a build on ${fixture.bodies.bodies[1].name}`,
      }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        '300-site limit reached. Remove a site before adding another.',
      ),
    ).toBeVisible();
  });
});

describe('economies on the system layout', () => {
  // A real system's plan, bodies and catalogue (plan-propose-real.json), and
  // Plan's own evaluate answer for that plan (plan-evaluate-real.json).
  const answer = evaluated.answer as unknown as PlanEvaluationV1;
  const STORED = 'ed-finder:plan-charts:v1';

  function realProps(
    extra: Partial<{
      view: 'now' | 'after_plan';
      stale: boolean;
      evaluation: PlanEvaluationV1 | null;
    }> = {},
  ) {
    return {
      bodies: real.bodies as unknown as PlanBodiesV1,
      model: {
        system_id64: real.bodies.system_id64,
        sites: real.sites as PlannerSite[],
        slots: real.slots,
      },
      systemName: real.system_name,
      facilities: real.facilities as PlanFacilityV1[],
      evaluation: answer,
      selectedBody: null,
      stale: false,
      onselectbody: vi.fn(),
      onselectsite: vi.fn(),
      onslot: vi.fn(),
      onadd: vi.fn(),
      ...extra,
    };
  }
  function square(step: number) {
    return siteButton(step).querySelector<HTMLElement>('.economy-square');
  }
  function bars(container: HTMLElement) {
    return [...container.querySelectorAll<HTMLElement>('[data-economy-chart]')];
  }
  function barFor(container: HTMLElement, siteId: string) {
    return container.querySelector<HTMLElement>(
      `[data-economy-chart][data-site-id="${siteId}"]`,
    );
  }
  function segments(bar: HTMLElement) {
    return [...bar.querySelectorAll<HTMLElement>('.chart-segment')].map(
      (segment) => [segment.title, segment.style.width],
    );
  }
  function ports(view: 'now' | 'after_plan', role?: string) {
    return answer.economies[view]
      .filter((port) => !role || port.role === role)
      .map((port) => port.site_id)
      .sort();
  }
  function chooseCharts(label: string) {
    const select = screen.getByRole('combobox', { name: /^Charts:/ });
    const option = within(select).getByRole<HTMLOptionElement>('option', {
      name: label,
    });
    return fireEvent.change(select, { target: { value: option.value } });
  }

  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it("gives a port the square of its strongest economy in the Summary's view, and follows Now and After the plan", async () => {
    const { rerender } = render(SystemPane, realProps({ view: 'now' }));
    expect(square(31)).toHaveAttribute('data-economy', 'Extraction');
    expect(square(31)).toHaveAttribute('title', 'Extraction economy');
    // The words are in the line's own name, which a screen reader reads;
    // the square itself is only seen.
    expect(square(31)).toHaveAttribute('aria-hidden', 'true');
    expect(square(31)!.style.getPropertyValue('--economy-colour')).toBe(
      economyColour('Extraction'),
    );
    expect(siteButton(31)).toHaveAccessibleName(
      'Step 31, complete, Commercial, Extraction economy, orbital',
    );
    // Planned, so not there now.
    expect(square(44)).toBeNull();

    await rerender(realProps({ view: 'after_plan' }));
    expect(square(31)).toHaveAttribute('data-economy', 'Tourism');
    expect(square(31)!.style.getPropertyValue('--economy-colour')).toBe(
      economyColour('Tourism'),
    );
    expect(siteButton(31)).toHaveAccessibleName(
      'Step 31, complete, Commercial, Tourism economy, orbital',
    );
    expect(square(44)).toHaveAttribute('title', 'Tourism economy');
  });

  it('says which economies stand level with the strongest one', () => {
    render(SystemPane, realProps());
    expect(square(5)).toHaveAttribute('data-economy', 'HighTech');
    expect(square(5)).toHaveAttribute(
      'title',
      'High Tech economy, level with Industrial',
    );
  });

  it('gives a facility the economy it gives out in either view, and none to one that gives none', async () => {
    const { rerender } = render(SystemPane, realProps({ view: 'now' }));
    // Step 6 is a Refinery; step 18 a Satellite, which gives no economy.
    expect(square(6)).toHaveAttribute('title', 'Refinery economy');
    expect(square(18)).toBeNull();
    expect(siteButton(18).getAttribute('aria-label')).not.toContain('economy');
    await rerender(realProps({ view: 'after_plan' }));
    expect(square(6)).toHaveAttribute('title', 'Refinery economy');
    expect(square(18)).toBeNull();
  });

  it("shows no port square or bar without a result for this system, but keeps each facility's", () => {
    render(SystemPane, realProps({ evaluation: null }));
    expect(square(31)).toBeNull();
    expect(square(6)).toHaveAttribute('title', 'Refinery economy');
    expect(document.querySelector('[data-economy-chart]')).toBeNull();
    cleanup();
    render(
      SystemPane,
      realProps({ evaluation: { ...answer, system_id64: '1' } }),
    );
    expect(square(31)).toBeNull();
    expect(document.querySelector('[data-economy-chart]')).toBeNull();
  });

  it('draws a bar under the main port of each body by default, with each economy at its share', () => {
    const { container } = render(SystemPane, realProps());
    expect(
      screen.getByRole('combobox', { name: /^Charts:/ }),
    ).toHaveDisplayValue('Main ports');
    expect(
      bars(container)
        .map((bar) => bar.dataset.siteId)
        .sort(),
    ).toEqual(ports('after_plan', 'main'));
    const bar = barFor(container, 'site-31')!;
    // Under its own line, in its own row of the list.
    expect(bar.previousElementSibling).toBe(siteButton(31));
    expect(bar).toHaveAccessibleName(
      'Economies after the plan: Tourism 290%, Extraction 185%, Industrial 140%, High Tech 40%, Agriculture 35%, Military 25%, Refinery 5%',
    );
    const total = 2.9 + 1.85 + 1.4 + 0.4 + 0.35 + 0.25 + 0.05;
    expect(segments(bar)).toEqual(
      [
        ['Tourism 290%', 2.9],
        ['Extraction 185%', 1.85],
        ['Industrial 140%', 1.4],
        ['High Tech 40%', 0.4],
        ['Agriculture 35%', 0.35],
        ['Military 25%', 0.25],
        ['Refinery 5%', 0.05],
      ].map(([title, strength]) => [
        title,
        `${((strength as number) / total) * 100}%`,
      ]),
    );
    expect(
      bar
        .querySelector<HTMLElement>('[data-economy-name="Tourism"]')!
        .style.getPropertyValue('--economy-colour'),
    ).toBe(economyColour('Tourism'));
    // A converted port and a facility have no bar.
    expect(barFor(container, 'site-03')).toBeNull();
    expect(barFor(container, 'site-06')).toBeNull();
  });

  it("follows the Summary's Now: bars only for the ports there now", async () => {
    const { container, rerender } = render(
      SystemPane,
      realProps({ view: 'now' }),
    );
    expect(
      bars(container)
        .map((bar) => bar.dataset.siteId)
        .sort(),
    ).toEqual(ports('now', 'main'));
    expect(barFor(container, 'site-44')).toBeNull();
    expect(barFor(container, 'site-31')).toHaveAccessibleName(
      /^Economies now: Extraction 180%, Industrial 140%/,
    );
    await rerender(realProps({ view: 'after_plan' }));
    expect(barFor(container, 'site-44')).not.toBeNull();
  });

  it('adds a bar under every other port with All ports', async () => {
    const { container } = render(SystemPane, realProps());
    await chooseCharts('All ports');
    expect(
      bars(container)
        .map((bar) => bar.dataset.siteId)
        .sort(),
    ).toEqual(ports('after_plan'));
    expect(segments(barFor(container, 'site-03')!)).toEqual([
      ['Military 100%', '100%'],
    ]);
  });

  it('draws strong and weak links with Market links, one strong as wide as eight weak', async () => {
    const { container } = render(SystemPane, realProps());
    await chooseCharts('Market links');
    const linked = answer.economies.after_plan
      .filter((port) =>
        port.economies.some((economy) =>
          economy.items.some((item) => item.kind !== 'own'),
        ),
      )
      .map((port) => port.site_id)
      .sort();
    expect(
      bars(container)
        .map((bar) => bar.dataset.siteId)
        .sort(),
    ).toEqual(linked);
    // A converted port with only its own economy receives no links.
    expect(barFor(container, 'site-03')).toBeNull();
    const bar = barFor(container, 'site-31')!;
    expect(bar).toHaveAttribute('data-economy-chart', 'links');
    expect(bar).toHaveAccessibleName(
      'Market links after the plan: Tourism — strong 2, weak 10; High Tech — strong 0, weak 8; Agriculture — strong 0, weak 7; Military — strong 0, weak 5; Extraction — strong 0, weak 1; Refinery — strong 0, weak 1',
    );
    // Tourism: 2 strong × 8 + 10 weak = 26 of 48.
    expect(segments(bar)[0]).toEqual([
      'Tourism — strong 2, weak 10',
      `${(26 / 48) * 100}%`,
    ]);
    expect(segments(bar)[1]).toEqual([
      'High Tech — strong 0, weak 8',
      `${(8 / 48) * 100}%`,
    ]);
  });

  it('hides every bar with None, and keeps the squares', async () => {
    const { container } = render(SystemPane, realProps());
    await chooseCharts('None');
    expect(bars(container)).toEqual([]);
    expect(square(31)).toHaveAttribute('data-economy', 'Tourism');
  });

  it('greys the bars and says so while the result is from before the last change', () => {
    const { container } = render(SystemPane, realProps({ stale: true }));
    expect(bars(container).length).toBeGreaterThan(0);
    for (const bar of bars(container)) {
      expect(bar).toHaveClass('stale');
      expect(bar.getAttribute('aria-label')).toMatch(
        /\. From before your last change$/,
      );
    }
    expect(siteButton(31)).toHaveClass('stale');
    cleanup();
    const fresh = render(SystemPane, realProps());
    for (const bar of bars(fresh.container))
      expect(bar).not.toHaveClass('stale');
  });

  it('remembers the chosen chart in this browser', async () => {
    render(SystemPane, realProps());
    await chooseCharts('Market links');
    expect(localStorage.getItem(STORED)).toBe('links');
    cleanup();

    const { container } = render(SystemPane, realProps());
    expect(
      screen.getByRole('combobox', { name: /^Charts:/ }),
    ).toHaveDisplayValue('Market links');
    expect(barFor(container, 'site-31')).toHaveAttribute(
      'data-economy-chart',
      'links',
    );
    cleanup();

    // Anything else kept under the name is set aside for the default.
    localStorage.setItem(STORED, 'pie');
    const again = render(SystemPane, realProps());
    expect(
      screen.getByRole('combobox', { name: /^Charts:/ }),
    ).toHaveDisplayValue('Main ports');
    expect(barFor(again.container, 'site-31')).toHaveAttribute(
      'data-economy-chart',
      'main',
    );
  });

  it('has no automated accessibility violations with squares and bars', async () => {
    const { container } = render(SystemPane, realProps());
    await chooseCharts('Market links');
    const result = await axe.run(container, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  }, 20_000);
});
