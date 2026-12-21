import { cleanup, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BuildOrder from './BuildOrder.svelte';
import SystemPane from './SystemPane.svelte';
import { compactPlanFixture } from './__fixtures__/compact-plan';
import { resolvePlanLocations } from './locations';
import { STATUS_LABELS } from './site-card';

type Fixture = ReturnType<typeof compactPlanFixture>;

function renderSystem(fixture: Fixture) {
  return render(SystemPane, {
    ...fixture,
    selectedBody: null,
    stale: false,
    onselectbody: vi.fn(),
    onselectsite: vi.fn(),
    onslot: vi.fn(),
    onadd: vi.fn(),
  });
}

function renderOrder(fixture: Fixture) {
  return render(BuildOrder, {
    model: fixture.model,
    facilities: fixture.facilities,
    locations: resolvePlanLocations(fixture.bodies),
    systemName: fixture.systemName,
    evaluation: fixture.evaluation,
    stale: false,
    selectedBody: null,
    selectedSite: null,
    filter: 'All',
    onfilter: vi.fn(),
    onselectsite: vi.fn(),
    onmoveto: vi.fn(() => true),
    onupdate: vi.fn(),
  });
}

afterEach(cleanup);

describe('compact planner layout', () => {
  it('keeps 40 bodies, two belts and 80 sites in compact body rows, individual site lines and two-line closed steps', () => {
    const fixture = compactPlanFixture();
    const system = renderSystem(fixture);
    const bodyRows = system.container.querySelectorAll('.compact-body-row');
    expect(bodyRows).toHaveLength(42);
    for (const row of bodyRows) {
      expect(row.querySelectorAll('.body-name')).toHaveLength(1);
      expect(row.querySelectorAll('.body-features')).toHaveLength(1);
      expect(row.querySelector('p, h3, br')).toBeNull();
      // The + and the slot counts come straight after, on the same line.
      const controls = row.nextElementSibling!;
      expect(controls).toHaveClass('body-controls');
      expect(controls.firstElementChild).toHaveClass('add-build');
      expect(controls.querySelectorAll('.slot-box').length).toBeGreaterThan(0);
      expect(controls.querySelector('p, h3, br')).toBeNull();
    }
    for (const body of fixture.bodies.bodies) {
      const bodyLine = system.container.querySelector(
        `[data-plan-body="${body.body_id}"] > .body-line`,
      )!;
      const row = bodyLine.querySelector(':scope > .compact-body-row')!;
      expect(
        bodyLine.querySelectorAll('.body-controls .slot-box'),
      ).toHaveLength(2);
      // The builds, in one box beside the body: no headings in it.
      const box = bodyLine.querySelector(':scope > .site-box')!;
      const groups = box.querySelectorAll('.plan-site-group');
      expect(groups.length).toBeGreaterThan(0);
      for (const group of groups) {
        expect(row.contains(group)).toBe(false);
        expect(group.querySelector('h3, h4')).toBeNull();
        expect(group.querySelectorAll('ul.plan-sites')).toHaveLength(1);
      }
      const sites = box.querySelectorAll('.plan-sites > .plan-site-row');
      expect(sites).toHaveLength(2);
      for (const site of sites) {
        expect(site.tagName).toBe('LI');
        expect(site.children).toHaveLength(1);
        const line = site.firstElementChild!;
        expect(line).toHaveClass('plan-tile');
        expect(line.tagName).toBe('BUTTON');
        expect(line.children[0]).toHaveClass('tile-number');
        // The ring or globe mark, then the status.
        expect(line.children[1]).toHaveClass('tile-kind');
        expect(line.children[2].tagName.toLowerCase()).toBe('svg');
        // Every build here but the first is a High Tech facility, whose
        // colour square comes before its name. The first is the port, whose
        // economy this evaluation does not give, so it has no square.
        if (line.getAttribute('aria-label')!.includes('Primary Outpost')) {
          expect(line.querySelector('.economy-square')).toBeNull();
          expect(line.children[3]).toHaveClass('tile-label');
        } else {
          expect(line.children[3]).toHaveClass('economy-square');
          expect(line.children[3]).toHaveAttribute(
            'title',
            'High Tech economy',
          );
          expect(line.children[4]).toHaveClass('tile-label');
        }
        expect(line.querySelectorAll('.site-name')).toHaveLength(1);
        expect(line.querySelectorAll('.site-type')).toHaveLength(1);
        expect(line.querySelectorAll('.tile-tier')).toHaveLength(1);
        expect(line.querySelector('p, h3, h4, br')).toBeNull();
      }
    }
    expect(system.container.querySelectorAll('.plan-site-row')).toHaveLength(
      80,
    );
    expect(system.container.querySelectorAll('.plan-tile')).toHaveLength(80);

    const order = renderOrder(fixture);
    const steps = order.container.querySelectorAll('.build-step');
    expect(steps).toHaveLength(80);
    for (const [index, step] of [...steps].entries()) {
      expect(step).toHaveClass('compact-step');
      expect(step.children).toHaveLength(2);
      expect(step.children[0]).toHaveClass('step-title');
      expect(step.children[1]).toHaveClass('step-detail-row');
      expect(step.children[0].querySelector('h3')).toHaveTextContent(
        fixture.model.sites[index].name,
      );
      expect(
        step.children[0].querySelector('.evaluation-value'),
      ).toBeInTheDocument();
      // The name opens the card; the row has no editor and no other buttons
      // of its own.
      expect(
        step.children[0].querySelector('h3 [data-step-open]'),
      ).toHaveTextContent(fixture.model.sites[index].name);
      const detailRow = step.children[1];
      expect(detailRow.querySelector('button, summary, details')).toBeNull();
    }
  }, 15_000);

  it('retains full feature names and slot names alongside short visible markers', () => {
    const fixture = compactPlanFixture(2, 4);
    const { container } = renderSystem(fixture);
    const row = container.querySelector('[data-plan-body="2"]')!;
    for (const label of [
      'Landable',
      'Rings',
      'Geological 2',
      'Biological 1',
      'Volcanism: Major Silicate Vapour Geysers',
      'Atmosphere: Hot thick Argon-rich',
      'Terraformable: Candidate for terraforming',
    ]) {
      const marker = within(row as HTMLElement).getByTitle(label);
      expect(marker).toHaveAttribute('aria-label', label);
      expect(marker).toHaveAccessibleName(label);
      expect(marker).toHaveClass('body-feature');
      if (label === 'Landable') {
        // A drawn mark, not the letter L, which is the large pad elsewhere.
        expect(marker.textContent!.trim()).toBe('');
        expect(marker.querySelector('svg')).toHaveAttribute(
          'aria-hidden',
          'true',
        );
        continue;
      }
      expect(marker.textContent!.trim()).not.toBe('');
      expect(marker.textContent!.length).toBeLessThan(label.length);
    }
    for (const label of ['Metal Rich', 'Rocky', 'Pristine']) {
      for (const marker of screen.getAllByTitle(label)) {
        expect(marker).toHaveAttribute('aria-label', label);
        expect(marker).toHaveAccessibleName(label);
      }
    }
    expect(
      screen.getByRole('button', {
        name: 'Orbital slots on Compact Test System A: 2 used, unknown total',
      }),
    ).toHaveTextContent('2/?');
    expect(
      screen.getByRole('button', {
        name: 'Surface slots on Compact Test System A: not available',
      }),
    ).toBeDisabled();
  });

  it('uses SVG status and result icons', () => {
    const fixture = compactPlanFixture(2, 4);
    const system = renderSystem(fixture);
    for (const site of fixture.model.sites) {
      const tile = within(system.container).getByRole('button', {
        name: new RegExp(
          `^Step ${fixture.model.sites.indexOf(site) + 1}, ${fixture.model.sites.indexOf(site) === 0 ? 'Primary Port, ' : ''}${STATUS_LABELS[site.status]},`,
        ),
      });
      expect(tile.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    }
    const order = renderOrder(fixture);
    const resultWords = ['OK', 'Blocked', 'Needs info', 'OK'];
    for (const [index, step] of [
      ...order.container.querySelectorAll('.build-step'),
    ].entries()) {
      expect(step.querySelector('.step-state svg')).toHaveAttribute(
        'aria-hidden',
        'true',
      );
      expect(step.querySelector('.step-state')).toHaveTextContent(
        STATUS_LABELS[fixture.model.sites[index].status],
      );
      expect(step.querySelector('.evaluation-value svg')).toHaveAttribute(
        'aria-hidden',
        'true',
      );
      expect(step.querySelector('.evaluation-value')).toHaveTextContent(
        resultWords[index],
      );
    }
    // The Primary Port keeps its place: it has no handle.
    expect(
      order.container
        .querySelector('.build-step [data-step-grip]')
        ?.closest('li'),
    ).not.toBe(order.container.querySelector('.build-step'));
  });
});
