import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import { tick } from 'svelte';
import axe from 'axe-core';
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
      onselectsite: vi.fn(),
      onmoveto: vi.fn(() => true),
      onupdate: vi.fn(),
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

  it.each([
    { kind: 'body', state: 'RETIRED', label: 'retired' },
    {
      kind: 'body',
      state: 'MISSING_CANDIDATE',
      label: 'missing from the latest data',
    },
    { kind: 'belt', state: 'RETIRED', label: 'retired' },
  ] as const)(
    'says a build is still on a saved $state $kind',
    ({ kind, state, label }) => {
      let name = '';
      const { container } = renderWithSteps((fixture) => {
        const location =
          kind === 'body' ? fixture.bodies.bodies[1] : fixture.bodies.belts[0];
        location.lifecycle_state = state;
        name = location.name.slice(fixture.systemName.length + 1);
        fixture.model.sites[0].body_ref = kind === 'body' ? '2' : 'belt:1';
        fixture.model.sites[0].name = '';
      }, 1);
      expect(container.querySelector('.step-description')).toHaveAttribute(
        'title',
        `Primary Outpost · Orbital · ${name} (${label})`,
      );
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
    cardSite: string | null;
    realSites: readonly HaulSite[] | null;
    onlink: (siteId: string, marketId: number) => void;
    askingOffHaul: number | null;
  }> = {},
) {
  const onmoveto = vi.fn<(id: string, toIndex: number) => boolean>(() => true);
  const onselectsite = vi.fn<(id: string) => void>();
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
    onupdate: vi.fn(),
    ...props,
    onselectsite,
    onmoveto,
  });
  return { ...view, onmoveto, onselectsite };
}

function row(id: string): HTMLElement {
  return document.getElementById(`plan-step-${id}`)!;
}
function grip(id: string): HTMLButtonElement {
  return row(id).querySelector<HTMLButtonElement>('[data-step-grip]')!;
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
    // The row stays one line: the words are the Blocked mark's pop-up, and
    // on the card.
    const blocked = row('site-26').querySelector('.evaluation-value')!;
    expect(blocked).toHaveTextContent('Blocked');
    expect(row('site-26')).not.toHaveTextContent(/Needs 1 more Tier 2 point$/);
    expect(blocked).toHaveAttribute('title', 'Needs 1 more Tier 2 point');
    // site-48 has 6 Tier 3 points and its raised price is 18.
    expect(tierCell('site-48', 3)).toHaveClass('short');
    expect(tierCell('site-48', 3)).toHaveAttribute(
      'title',
      'Needs 12 more Tier 3 points. Higher price: this would be the 4th extra big port',
    );
    expect(row('site-48').querySelector('.evaluation-value')).toHaveAttribute(
      'title',
      'Needs 12 more Tier 3 points',
    );
    // Only the six blocked steps say so; the others are not marked.
    expect(
      [...container.querySelectorAll('.evaluation-value[title]')].map(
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
  it('says each status as the site card and the table do, in its mark', () => {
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
  });

  it('names a facility as the picker does, where the catalogue has more than one of a name', () => {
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

  it('has no Move up or Move down in a row until its handle is pressed', async () => {
    const { container, onmoveto } = renderReal();
    const moves = () => container.querySelectorAll('[data-step-move]');
    expect(moves()).toHaveLength(0);
    expect(
      screen.queryByRole('button', { name: /^Move (up|down) / }),
    ).toBeNull();
    // A press of the handle that does not drag: a finger or a mouse that
    // cannot drag, or a screen reader on a phone, which has no arrow keys.
    await fireEvent.click(grip('site-19'));
    expect(grip('site-19')).toHaveAttribute('aria-expanded', 'true');
    const group = screen.getByRole('group', { name: 'Move Tourism T2 L' });
    expect(group.closest('li')).toBe(row('site-19'));
    expect(grip('site-19')).toHaveAttribute('aria-controls', group.id);
    expect(moves()).toHaveLength(2);
    // site-19 sits under a finished site: Move up passes it, as the up arrow
    // does, to the planned place above.
    await fireEvent.click(
      within(group).getByRole('button', { name: 'Move up Tourism T2 L' }),
    );
    expect(onmoveto).toHaveBeenCalledExactlyOnceWith('site-19', 16);
    expect(liveRegion(container)).toHaveTextContent(
      'Moved Tourism T2 L to step 17',
    );
    // Another step's handle takes them; pressed again, it puts them away.
    await fireEvent.click(grip('site-24'));
    expect(moves()).toHaveLength(2);
    expect(row('site-19').querySelector('[data-step-move]')).toBeNull();
    expect(grip('site-19')).toHaveAttribute('aria-expanded', 'false');
    await fireEvent.click(grip('site-24'));
    expect(moves()).toHaveLength(0);
  });

  it('moves a step one planned place a press, keeps the hand there, and stops at either end', async () => {
    const onmoved = vi.fn();
    const { container } = render(BuildOrderTestHost, {
      initial: real,
      facilities: realFacilities,
      bodies: realBodies,
      systemName: realPlan.system_name,
      evaluation,
      onmoved,
    });
    const button = (direction: 'up' | 'down') =>
      within(row('site-19')).getByRole('button', {
        name: `Move ${direction} Tourism T2 L`,
      });
    await fireEvent.click(grip('site-19'));
    expect(button('up')).toBeEnabled();
    button('up').focus();
    await fireEvent.click(button('up'));
    await tick();
    // The first planned place; the finished site-18 keeps its place.
    expect(rowOrder(container).slice(16, 19)).toEqual([
      'site-19',
      'site-18',
      'site-17',
    ]);
    expect(button('up')).toBeDisabled();
    // Move up is switched off there, so the hand goes to the handle.
    expect(grip('site-19')).toHaveFocus();
    button('down').focus();
    await fireEvent.click(button('down'));
    await tick();
    expect(rowOrder(container).slice(16, 19)).toEqual([
      'site-17',
      'site-18',
      'site-19',
    ]);
    expect(button('down')).toHaveFocus();
    expect(onmoved).toHaveBeenCalledTimes(2);
    // The last planned step cannot go down.
    await fireEvent.click(grip('site-50'));
    expect(
      within(row('site-50')).getByRole('button', {
        name: 'Move down Dodecahedron',
      }),
    ).toBeDisabled();
  });

  it('does not take a drag for a press of the handle', async () => {
    layOutRows();
    const { container } = renderReal();
    await fireEvent.pointerDown(grip('site-17'), {
      ...pointer,
      button: 0,
      clientY: middleOf(16),
    });
    await fireEvent.pointerMove(grip('site-17'), {
      ...pointer,
      clientY: middleOf(18) + 1,
    });
    await fireEvent.pointerUp(grip('site-17'), {
      ...pointer,
      clientY: middleOf(18) + 1,
    });
    // The click the browser sends at the end of the drag.
    await fireEvent.click(grip('site-17'));
    expect(container.querySelector('[data-step-move]')).toBeNull();
    // A press that does not move is a press.
    await fireEvent.pointerDown(grip('site-17'), {
      ...pointer,
      button: 0,
      clientY: middleOf(16),
    });
    await fireEvent.pointerUp(grip('site-17'), {
      ...pointer,
      clientY: middleOf(16),
    });
    await fireEvent.click(grip('site-17'));
    expect(container.querySelectorAll('[data-step-move]')).toHaveLength(2);
  });
});

describe('a row as lean as Raven Colonial’s Order list', () => {
  // EDDI's real construction site, said to be in this plan's system: the
  // member has a site here that is not in the plan yet.
  const [newer] = realSites().filter(
    (site) => site.system_id64 === TWO_SITE_SYSTEM,
  );
  const here: HaulSite = { ...newer, system_id64: realBodies.system_id64 };

  it('holds the handle, step, state, name with what and where, the result and the figures, and nothing more to press than "Docked? Build it"', () => {
    const { container } = renderReal({ realSites: [here], onlink: vi.fn() });
    const planned = row('site-17');
    expect(
      [...planned.querySelectorAll('button')].map((button) =>
        button.getAttribute('aria-label'),
      ),
    ).toEqual(['Reorder Tourism T2 L', null, 'Docked? Build it: Tourism T2 L']);
    expect(planned.querySelector('.step-number')).toHaveTextContent(/^17$/);
    expect(planned.querySelector('.step-state')).toHaveTextContent('Planned');
    expect(planned.querySelector('h3 button')).toHaveTextContent(
      /^Tourism T2 L$/,
    );
    expect(planned.querySelector('.step-description')).toHaveTextContent(
      'Surface · 12 e',
    );
    expect(planned.querySelector('.evaluation-value')).toHaveTextContent('OK');
    expect(shownPoints('site-17')).toEqual(['−1', '+2', '2', '−7']);
    // "Docked? Build it" is last, after the figures.
    const end = planned.querySelector('.step-end')!;
    expect(end.querySelector('.docked-open')).not.toBeNull();
    expect(
      planned.querySelector('.step-points')!.compareDocumentPosition(end) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(end.nextElementSibling).toBeNull();
    // Down the whole list, each row has only its handle, its name and that
    // link to press: no Why?, Edit, Move up or Move down, and no form.
    for (const item of container.querySelectorAll<HTMLElement>(
      'li[data-plan-site]',
    ))
      for (const button of item.querySelectorAll('button'))
        expect(
          button.matches('[data-step-grip], [data-step-open], .docked-open'),
          `${item.dataset.planSite}: ${button.textContent}`,
        ).toBe(true);
    expect(
      container.querySelector(
        'li details, li select, li input, li summary, .step-actions, .step-shortfall',
      ),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: /^(Why\?|Edit|Remove)/ }),
    ).toBeNull();
  });

  it('opens a step’s card from its name, shown pressed while that card is open', async () => {
    const onselectsite = vi.fn();
    render(BuildOrderTestHost, {
      initial: real,
      facilities: realFacilities,
      bodies: realBodies,
      systemName: realPlan.system_name,
      evaluation,
      onselectsite,
    });
    const name = within(row('site-04')).getByRole('button', {
      name: 'Coriolis',
    });
    expect(name).toHaveAttribute('aria-pressed', 'false');
    expect(name).toHaveAttribute('title', 'Coriolis: open its card');
    // The name is still the row's heading.
    expect(name.closest('h3')).not.toBeNull();
    await fireEvent.click(name);
    expect(onselectsite).toHaveBeenCalledExactlyOnceWith('site-04');
    expect(name).toHaveAttribute('aria-pressed', 'true');
    expect(row('site-04')).toHaveClass('selected');
    // Another step's name moves the card to that step.
    await fireEvent.click(
      within(row('site-13')).getByRole('button', { name: 'Security Station' }),
    );
    expect(name).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('card-open')).toHaveTextContent('site-13');
  });

  it('has no accessibility problems, with "Docked? Build it" on the rows and a step’s Move up and Move down shown', async () => {
    renderReal({ realSites: [here], onlink: vi.fn(), cardSite: 'site-17' });
    await fireEvent.click(grip('site-26'));
    // On the page the build order is inside the page's landmarks.
    expect(
      await axe.run(document.getElementById('plan-build-order')!, {
        rules: { region: { enabled: false } },
      }),
    ).toHaveProperty('violations', []);
  }, 30_000);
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
      onselectsite: vi.fn(),
      onmoveto: vi.fn(),
      onupdate,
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
      // A quiet link at the row's end, after the figures.
      expect(button.closest('.step-end')).not.toBeNull();
      expect(button.closest('.step-site')).toBeNull();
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

describe('a site the card is asking about taking off Haul', () => {
  // EDDI's two real construction-site lists, on the two real orbital sites
  // of one system.
  const [newer, older] = realSites().filter(
    (site) => site.system_id64 === TWO_SITE_SYSTEM,
  );

  it('is not listed meanwhile as a site not in the plan yet', () => {
    // The card of a step set to demolished asks about it (SiteCard tests);
    // the build order must not also say it is not in the plan.
    const fixture = compactPlanFixture(2, 3);
    fixture.model.sites.forEach((step) => {
      step.status = 'planned';
      step.slot_kind = 'orbital';
    });
    const props = {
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
      onselectsite: vi.fn(),
      onmoveto: vi.fn(),
      onupdate: vi.fn(),
      realSites: [newer, older],
      onlink: vi.fn(),
    };
    const { rerender } = render(BuildOrder, {
      ...props,
      askingOffHaul: newer.market_id,
    });
    const notice = screen.getByTestId('plan-docked-notice');
    expect(notice).toHaveTextContent(
      'Haul has read a construction site of yours here that is not in the plan yet:',
    );
    expect(notice).toHaveTextContent(older.site_name ?? '');
    expect(notice).not.toHaveTextContent(newer.site_name ?? '');
    // Once the card has its answer, it is listed again if it is still there.
    void rerender({ ...props, askingOffHaul: null });
    return tick().then(() =>
      expect(screen.getByTestId('plan-docked-notice')).toHaveTextContent(
        newer.site_name ?? '',
      ),
    );
  });
});
