import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlanBodiesV1, PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import SummaryPane from './SummaryPane.svelte';
import { compactPlanFixture } from './__fixtures__/compact-plan';
import realPlan from './__fixtures__/plan-propose-real.json';
import realCheck from './__fixtures__/plan-stats-real.json';
import { resolvePlanLocations } from './locations';
import type { PlannerModel, PlannerSite } from './model';

afterEach(cleanup);

function beforeAnyResult(siteCount: number) {
  const fixture = compactPlanFixture(2, siteCount);
  render(SummaryPane, {
    model: fixture.model,
    bodies: fixture.bodies,
    facilities: fixture.facilities,
    locations: resolvePlanLocations(fixture.bodies),
    evaluation: null,
    view: 'now',
    error: '',
    pending: false,
    stale: true,
    onstep: vi.fn(),
    onbody: vi.fn(),
    onwhy: vi.fn(),
  });
}

it('asks for a Primary Port, once, while the plan is empty', () => {
  beforeAnyResult(0);
  expect(
    screen.getByText(
      "Add a Primary Port to see this plan's construction points.",
    ),
  ).toBeVisible();
  expect(screen.queryByText(/once the plan is worked out/)).toBeNull();
});

it('keeps initial evaluation guidance readable before any result exists', () => {
  beforeAnyResult(1);
  const guidance = screen.getByText(
    'Construction points show here once the plan is worked out.',
  );
  expect(guidance).toBeVisible();
  expect(guidance.closest('.stale')).toBeNull();
});

it('says which body each build in progress is on, so two of a kind can be told apart', () => {
  const fixture = compactPlanFixture(4, 8);
  // Two builds in progress, of the same kind and without a name of their own.
  for (const site of fixture.model.sites) site.name = '';
  render(SummaryPane, {
    model: fixture.model,
    bodies: fixture.bodies,
    facilities: fixture.facilities,
    locations: resolvePlanLocations(fixture.bodies),
    evaluation: fixture.evaluation,
    view: 'now',
    error: '',
    pending: false,
    stale: false,
    onstep: vi.fn(),
    onbody: vi.fn(),
    onwhy: vi.fn(),
    systemName: fixture.systemName,
  });
  const first = screen.getByRole('button', {
    name: 'Building: Research Installation, A',
  });
  const second = screen.getByRole('button', {
    name: 'Building: Research Installation, A 2',
  });
  expect(within(first).getByText('A')).toBeVisible();
  expect(within(second).getByText('A 2')).toBeVisible();
});

it('says Unplaced for a build in progress that has no body yet', () => {
  const fixture = compactPlanFixture(2, 4);
  const building = fixture.model.sites.find(
    (site) => site.status === 'building',
  )!;
  building.body_ref = null;
  render(SummaryPane, {
    model: fixture.model,
    bodies: fixture.bodies,
    facilities: fixture.facilities,
    locations: resolvePlanLocations(fixture.bodies),
    evaluation: fixture.evaluation,
    view: 'now',
    error: '',
    pending: false,
    stale: false,
    onstep: vi.fn(),
    onbody: vi.fn(),
    onwhy: vi.fn(),
    systemName: fixture.systemName,
  });
  expect(
    within(screen.getByRole('button', { name: /^Building: / })).getByText(
      'Unplaced',
    ),
  ).toBeVisible();
});

it('keeps the API Tier 2 and Tier 3 balances separate in Now and After the plan', async () => {
  const fixture = compactPlanFixture(2, 4);
  fixture.evaluation.now = { t2: -3, t3: 9 };
  fixture.evaluation.after_plan = { t2: 14, t3: -2 };
  const original = structuredClone(fixture);
  const { container, rerender } = render(SummaryPane, {
    model: fixture.model,
    bodies: fixture.bodies,
    facilities: fixture.facilities,
    locations: resolvePlanLocations(fixture.bodies),
    evaluation: fixture.evaluation,
    view: 'now',
    error: '',
    pending: false,
    stale: false,
    onstep: vi.fn(),
    onbody: vi.fn(),
    onwhy: vi.fn(),
  });
  const balances = container.querySelector('.plan-totals')!;
  function expectBalance(tier: string, value: number) {
    const label = within(balances as HTMLElement).getByText(tier);
    expect(label.nextElementSibling).toHaveTextContent(
      new RegExp(`^${value}${value < 0 ? 'Deficit' : ''}$`),
    );
    expect(label.parentElement?.classList.contains('negative')).toBe(value < 0);
  }

  expect(screen.getByText('Now')).toBeVisible();
  expect(balances.querySelectorAll('dt')).toHaveLength(2);
  expectBalance('Tier 2', -3);
  expectBalance('Tier 3', 9);
  await rerender({ view: 'after_plan' });
  expect(screen.getByText('After the plan')).toBeVisible();
  expect(balances.querySelectorAll('dt')).toHaveLength(2);
  expectBalance('Tier 2', 14);
  expectBalance('Tier 3', -2);
  await rerender({ view: 'now' });
  expectBalance('Tier 2', -3);
  expectBalance('Tier 3', 9);
  expect(fixture).toEqual(original);
});

it('switches between Now and After the plan beside its heading', async () => {
  const fixture = compactPlanFixture(2, 1);
  const onview = vi.fn();
  const { rerender } = render(SummaryPane, {
    model: fixture.model,
    bodies: fixture.bodies,
    facilities: fixture.facilities,
    locations: resolvePlanLocations(fixture.bodies),
    evaluation: null,
    view: 'after_plan',
    onview,
    error: '',
    pending: false,
    stale: false,
    onstep: vi.fn(),
    onbody: vi.fn(),
    onwhy: vi.fn(),
  });
  const heading = screen.getByRole('heading', { name: 'Summary' });
  const choice = screen.getByRole('group', { name: 'Points shown' });
  expect(heading.parentElement).toContainElement(choice);
  const now = within(choice).getByRole('button', { name: 'Now' });
  const after = within(choice).getByRole('button', { name: 'After the plan' });
  expect(after).toHaveAttribute('aria-pressed', 'true');
  expect(now).toHaveAttribute('aria-pressed', 'false');
  await fireEvent.click(now);
  expect(onview).toHaveBeenCalledExactlyOnceWith('now');
  await rerender({ view: 'now' });
  expect(now).toHaveAttribute('aria-pressed', 'true');
  expect(after).toHaveAttribute('aria-pressed', 'false');
});

it('uses a retired former belt cluster alias to find known slot totals', async () => {
  const fixture = compactPlanFixture(2, 1);
  const belt = fixture.bodies.belts[0];
  fixture.bodies.bodies.push(
    {
      ...fixture.bodies.bodies[0],
      body_id: 'old-cluster',
      name: `${belt.name} Cluster 1`,
      body_type: 'belt cluster',
      lifecycle_state: 'RETIRED',
    },
    {
      ...fixture.bodies.bodies[0],
      body_id: 'current-cluster',
      name: `${belt.name} Cluster 2`,
      body_type: 'belt cluster',
    },
  );
  fixture.model.sites[0].body_ref = 'current-cluster';
  fixture.model.slots = {
    'old-cluster': { orbital_slots: 2, surface_slots: null },
  };
  const { rerender } = render(SummaryPane, {
    model: fixture.model,
    bodies: fixture.bodies,
    facilities: fixture.facilities,
    locations: resolvePlanLocations(fixture.bodies),
    evaluation: null,
    view: 'now',
    error: '',
    pending: false,
    stale: false,
    onstep: vi.fn(),
    onbody: vi.fn(),
    onwhy: vi.fn(),
  });
  expect(
    screen.queryByRole('button', { name: /unknown slot counts/ }),
  ).not.toBeInTheDocument();
  expect(screen.getByText('No items need attention.')).toBeVisible();

  await rerender({ model: { ...fixture.model, slots: {} } });
  expect(
    screen.getByRole('button', {
      name: '1 body has builds with unknown slot counts',
    }),
  ).toBeVisible();
});

// A real system's plan (20 sites complete, 5 being built, 24 planned and 1
// demolished) and Plan's own check of it; the fixtures say how each was made.
const realBodies = realPlan.bodies as PlanBodiesV1;
const realModel: PlannerModel = {
  system_id64: realBodies.system_id64,
  sites: realPlan.sites as PlannerSite[],
  slots: realPlan.slots,
};
function realEvaluation(): PlanEvaluationV1 {
  return {
    ...structuredClone(
      realCheck.evaluation as Omit<
        PlanEvaluationV1,
        'economies' | 'explanations' | 'cargo'
      >,
    ),
    // Left out of the fixture: the Summary does not read them.
    economies: { now: [], after_plan: [], notes: [] },
    explanations: {},
    cargo: null,
  };
}

function withRealCheck(
  evaluation: PlanEvaluationV1,
  view: 'now' | 'after_plan',
  stale = false,
) {
  return render(SummaryPane, {
    model: realModel,
    bodies: realBodies,
    facilities: realPlan.facilities as PlanFacilityV1[],
    locations: resolvePlanLocations(realBodies),
    evaluation,
    view,
    onview: vi.fn(),
    error: '',
    pending: false,
    stale,
    onstep: vi.fn(),
    onbody: vi.fn(),
    onwhy: vi.fn(),
    systemName: realPlan.system_name,
  });
}

/** Each row's name, its figure as written, and where its bar is drawn. */
function statRows(container: HTMLElement) {
  return [...container.querySelectorAll('[data-plan-stat]')].map((row) => {
    const bar = row.querySelector<HTMLElement>('.stat-bar');
    return {
      name: row.querySelector('dt')?.textContent,
      shown: row.querySelector('dd')?.textContent?.trim(),
      bar: bar
        ? {
            way: bar.parentElement!.classList.contains('plus')
              ? 'right'
              : 'left',
            width: bar.style.width,
          }
        : null,
    };
  });
}

const MINUS = '\u2212';

describe('system stats', () => {
  it("adds up each build's stats, Now and After the plan, as the check sends them", async () => {
    const { container, rerender } = withRealCheck(
      realEvaluation(),
      'after_plan',
    );
    expect(screen.getByRole('heading', { name: 'System stats' })).toBeVisible();
    expect(statRows(container).map(({ name, shown }) => [name, shown])).toEqual(
      [
        ['Security', `${MINUS}6`],
        ['Tech level', '+133'],
        ['Wealth', '+117'],
        ['Standard of living', '+95'],
        ['Development level', '+81'],
      ],
    );
    expect(
      screen.getByText(
        "Each build's figures added up, from DaftMav's sheet. Population and system score are not worked out yet.",
      ),
    ).toBeVisible();
    await rerender({ view: 'now' });
    expect(statRows(container).map(({ name, shown }) => [name, shown])).toEqual(
      [
        ['Security', `${MINUS}4`],
        ['Tech level', '+68'],
        ['Wealth', '+44'],
        ['Standard of living', '+28'],
        ['Development level', '+37'],
      ],
    );
  });

  it('draws plus to the right and minus to the left, every row and both views on one scale', async () => {
    const { container, rerender } = withRealCheck(
      realEvaluation(),
      'after_plan',
    );
    // The largest figure of either view, the tech level after the plan
    // (133), fills its half of the track.
    const share = (value: number) => `${(value / 133) * 100}%`;
    expect(statRows(container).map(({ bar }) => bar)).toEqual([
      { way: 'left', width: share(6) },
      { way: 'right', width: '100%' },
      { way: 'right', width: share(117) },
      { way: 'right', width: share(95) },
      { way: 'right', width: share(81) },
    ]);
    await rerender({ view: 'now' });
    expect(statRows(container).map(({ bar }) => bar)).toEqual([
      { way: 'left', width: share(4) },
      { way: 'right', width: share(68) },
      { way: 'right', width: share(44) },
      { way: 'right', width: share(28) },
      { way: 'right', width: share(37) },
    ]);
    // The bars are drawn for the eye only; the figure is what is read out.
    for (const track of container.querySelectorAll('.stat-track'))
      expect(track).toHaveAttribute('aria-hidden', 'true');
  });

  it('greys the stats with the points while a newer check is awaited', () => {
    withRealCheck(realEvaluation(), 'after_plan', true);
    expect(
      screen.getByRole('heading', { name: 'System stats' }).closest('.stale'),
    ).not.toBeNull();
  });

  it('shows nothing of them when the check sends none, as an older release does', () => {
    const older = realEvaluation();
    delete older.stats;
    const { container } = withRealCheck(older, 'after_plan');
    expect(screen.queryByRole('heading', { name: 'System stats' })).toBeNull();
    expect(container.querySelector('[data-plan-stats]')).toBeNull();
    expect(screen.queryByText(/DaftMav's sheet/)).toBeNull();
    // The points are shown as before.
    expect(screen.getByText('Tier 2').nextElementSibling).toHaveTextContent(
      /^5$/,
    );
  });

  it('can be read with assistive technology', async () => {
    withRealCheck(realEvaluation(), 'after_plan');
    expect(await axe.run(document.body)).toHaveProperty('violations', []);
  });
});
