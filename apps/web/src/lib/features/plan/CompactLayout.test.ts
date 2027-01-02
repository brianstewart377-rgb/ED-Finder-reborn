import { STRONGER } from './stronger-here';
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
      expect(controls.lastElementChild).toHaveClass('add-build');
      expect(controls.querySelectorAll('.slot-box').length).toBeGreaterThan(0);
      expect(controls.querySelector('p, h3, br')).toBeNull();
    }
    for (const body of fixture.bodies.bodies) {
      const bodyLine = system.container.querySelector(
        `[data-plan-body="${body.body_id}"] > .body-line`,
      )!;
      const row = bodyLine.querySelector(
        ':scope > .body-head > .compact-body-row',
      )!;
      expect(
        bodyLine.querySelectorAll('.body-controls .slot-box'),
      ).toHaveLength(2);
      // The builds, in one box beside the body: no headings in it.
      const box = bodyLine.querySelector(':scope > .site-box')!;
      const groups = box.querySelectorAll(':scope > ul.plan-sites');
      expect(groups.length).toBeGreaterThan(0);
      for (const group of groups) {
        expect(row.contains(group)).toBe(false);
        expect(group.querySelector('h3, h4')).toBeNull();
      }
      const sites = box.querySelectorAll('.plan-sites > .plan-site-row');
      expect(sites).toHaveLength(2);
      for (const site of sites) {
        expect(site.tagName).toBe('LI');
        expect(site.children).toHaveLength(1);
        const line = site.firstElementChild!;
        expect(line).toHaveClass('plan-tile');
        expect(line.tagName).toBe('BUTTON');
        // Its name and the mark of its status, then one line: its step and
        // the ring or globe mark.
        expect(line.children[0]).toHaveClass('site-name');
        expect(line.children[1].tagName.toLowerCase()).toBe('svg');
        expect(line.children[2]).toHaveClass('tile-line');
        expect(line.children[2].children[0]).toHaveClass('tile-number');
        expect(line.children[2].children[1]).toHaveClass('tile-kind');
        // Every build here but the first is a High Tech facility, and has
        // its colour. The first is the port, whose economy this evaluation
        // does not give, so it has none.
        if (line.getAttribute('aria-label')!.includes('Primary Outpost'))
          expect(line.querySelector('.economy-square')).toBeNull();
        else
          expect(line.querySelector('.economy-square')).toHaveAttribute(
            'title',
            'High Tech economy',
          );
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

  it('has a sign for what a body is, with its name and what it is good for in the tip', () => {
    const fixture = compactPlanFixture(2, 4);
    const { container } = renderSystem(fixture);
    const row = container.querySelector('[data-plan-body="2"]')!;
    // A sign for each, and no letter: what it is, and what it is good for, is in
    // its tip. Of the signals there is a number too.
    for (const [label, beside] of [
      ['Landable', ''],
      ['Rings', ''],
      [`Geological signals: 2. ${STRONGER.geologicals}`, '2'],
      [`Biological signals: 1. ${STRONGER.organics}`, '1'],
      [`Volcanism: Major Silicate Vapour Geysers. ${STRONGER.volcanism}`, ''],
      ['Atmosphere: Hot thick Argon-rich', ''],
      [
        `Terraformable: Candidate for terraforming. ${STRONGER.terraformable}`,
        '',
      ],
    ]) {
      const marker = within(row as HTMLElement).getByTitle(label);
      expect(marker).toHaveAttribute('aria-label', label);
      expect(marker).toHaveAccessibleName(label);
      expect(marker).toHaveClass('body-feature');
      expect(marker.textContent!.trim()).toBe(beside);
      expect(marker.querySelector('svg')).toHaveAttribute(
        'aria-hidden',
        'true',
      );
    }
    // No two of them are drawn alike.
    const drawn = [...row.querySelectorAll('.body-feature svg')].map(
      (sign) => sign.innerHTML,
    );
    expect(new Set(drawn).size).toBe(7);
    for (const label of ['Metal Rich', 'Rocky', 'Pristine']) {
      for (const marker of screen.getAllByTitle(label)) {
        expect(marker).toHaveAttribute('aria-label', label);
        expect(marker).toHaveAccessibleName(label);
        // Of a belt the word itself stands there.
        expect(marker.textContent!.trim()).toBe(label.toLowerCase());
      }
    }
    expect(
      screen.getByRole('button', {
        name: '2 orbital slots used on Compact Test System A',
      }),
    ).toHaveTextContent('2/?');
    expect(
      screen.getByRole('button', {
        name: '0 surface slots on Compact Test System A',
      }),
    ).toBeDisabled();
  });

  it('uses SVG status and result icons', () => {
    const fixture = compactPlanFixture(2, 4);
    const system = renderSystem(fixture);
    for (const site of fixture.model.sites) {
      const tile = within(system.container).getByRole('button', {
        name: new RegExp(`, ${fixture.model.sites.indexOf(site) + 1}, `),
      });
      expect(tile).toHaveAccessibleName(
        new RegExp(`, ${STATUS_LABELS[site.status]},`),
      );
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
