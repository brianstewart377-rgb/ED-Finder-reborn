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
import changedPlans from './__fixtures__/plan-attention-real.json';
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
  expect(screen.queryByText(/unknown slot counts/)).not.toBeInTheDocument();
  expect(screen.getByText('No items need attention.')).toBeVisible();

  await rerender({ model: { ...fixture.model, slots: {} } });
  expect(
    screen.getByText('1 body has builds with unknown slot counts:'),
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

// Two changed copies of the real plan, and the check's answers to them; the
// fixture lists every change.
function changedModel(name: 'broken' | 'unplaced'): PlannerModel {
  return {
    system_id64: realBodies.system_id64,
    sites: changedPlans[name].sites as PlannerSite[],
    slots: changedPlans[name].slots,
  };
}
function changedCheck(name: 'broken' | 'unplaced'): PlanEvaluationV1 {
  return {
    ...structuredClone(
      changedPlans[name].evaluation as Omit<
        PlanEvaluationV1,
        'economies' | 'explanations' | 'cargo'
      >,
    ),
    economies: { now: [], after_plan: [], notes: [] },
    explanations: {},
    cargo: null,
  };
}
function withPlan(
  model: PlannerModel,
  evaluation: PlanEvaluationV1 | null,
  stale = false,
) {
  const onstep = vi.fn();
  const onbody = vi.fn();
  const view = render(SummaryPane, {
    model,
    bodies: realBodies,
    facilities: realPlan.facilities as PlanFacilityV1[],
    locations: resolvePlanLocations(realBodies),
    evaluation,
    view: 'after_plan',
    onview: vi.fn(),
    error: '',
    pending: false,
    stale,
    onstep,
    onbody,
    onwhy: vi.fn(),
    systemName: realPlan.system_name,
  });
  const list = screen.getByRole('list', { name: 'Needs attention' });
  const lines = [...list.querySelectorAll<HTMLElement>(':scope > li')];
  const line = (text: string) =>
    lines.find((item) => item.textContent?.includes(text))!;
  return { ...view, onstep, onbody, list, lines, line };
}

/** What a button shows on screen, without the words only read out. */
function shownText(element: HTMLElement): string {
  const copy = element.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll('.plan-sr-only')) hidden.remove();
  return copy.textContent!.trim();
}

describe('needs attention', () => {
  it('shows each problem on a line of its own, after a warning mark', () => {
    const { lines } = withPlan(changedModel('broken'), changedCheck('broken'));
    expect(lines).toHaveLength(16);
    for (const item of lines)
      expect(item.querySelector('.attention-mark')).toHaveAttribute(
        'aria-hidden',
        'true',
      );
    expect(lines[0].querySelector('.attention-mark')).toHaveTextContent('⚠');
    expect(lines[0]).toHaveTextContent(
      /^⚠\uFE0E The plan is short of 3 Tier 3 points\.$/,
    );
    expect(lines[11]).toHaveTextContent(
      'More than five sites are under construction. RB-0007',
    );
    expect(lines[11].querySelector('small')).toHaveTextContent(/^RB-0007$/);
  });

  it('names each step by its number and name, and says what it is about', () => {
    const { line } = withPlan(changedModel('broken'), changedCheck('broken'));
    const slot = within(line('No free slot on its body:')).getByRole('button');
    expect(slot).toHaveAccessibleName('Step 36: Space Farm');
    expect(slot).toHaveAccessibleDescription('No free slot on its body:');
    expect(shownText(slot)).toBe('36 Space Farm');
    const points = within(line('Not enough Tier 2 points:')).getByRole(
      'button',
    );
    expect(points).toHaveAccessibleName('Step 47: Asteroid Base, 3 short');
    expect(
      within(line('Missing a prerequisite — needs a Satellite:'))
        .getAllByRole('button')
        .map(shownText),
    ).toEqual([
      '17 Tourism T2 L',
      '19 Tourism T2 L',
      '28 Tourism T2 L',
      '30 Tourism T2 L',
      '32 Tourism T2 L',
      '34 Tourism T2 L',
    ]);
  });

  it('opens a step from its button, and a body in System layout from its', async () => {
    const { line, onstep, onbody } = withPlan(
      changedModel('broken'),
      changedCheck('broken'),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Step 36: Space Farm' }),
    );
    expect(onstep).toHaveBeenCalledExactlyOnceWith('site-36');
    const body = within(
      line('1 body has more orbital builds than orbital slots:'),
    ).getByRole('button', { name: '14 b' });
    expect(body).toHaveAttribute('title', `${realPlan.system_name} 14 b`);
    await fireEvent.click(body);
    expect(onbody).toHaveBeenCalledExactlyOnceWith('2485992071094806041');
    await fireEvent.click(
      within(line('2 bodies have builds with unknown slot counts:')).getByRole(
        'button',
        { name: '12' },
      ),
    );
    expect(onbody).toHaveBeenLastCalledWith('1837473724753454617');
    expect(onstep).toHaveBeenCalledOnce();
  });

  it('shows six of a long line, and the rest when asked', async () => {
    const { line } = withPlan(
      changedModel('unplaced'),
      changedCheck('unplaced'),
    );
    const unplaced = line('Not placed on a body:');
    expect(within(unplaced).getAllByRole('button').map(shownText)).toEqual([
      '17 Tourism T2 L',
      '19 Tourism T2 L',
      '24 Space Bar',
      '26 Space Bar',
      '28 Tourism T2 L',
      '30 Tourism T2 L',
      '+18 more',
    ]);
    // A line of six or fewer has nothing more to show.
    expect(
      within(line('Not enough Tier 2 points:')).queryByRole('button', {
        name: /more$/,
      }),
    ).toBeNull();
    await fireEvent.click(
      within(unplaced).getByRole('button', { name: '+18 more' }),
    );
    const shown = within(unplaced).getAllByRole('button');
    expect(shown).toHaveLength(24);
    expect(shown.at(-1)).toHaveAccessibleName('Step 50: Dodecahedron');
    // The first step it adds takes the focus from the button that is gone.
    expect(shown[6]).toHaveAccessibleName('Step 32: Tourism T2 L');
    expect(shown[6]).toHaveFocus();
    expect(await axe.run(document.body)).toHaveProperty('violations', []);
  });

  it('says so when nothing needs attention', () => {
    // The real plan before it has been checked: every body's slots are
    // known and none has more builds than slots.
    const { lines } = withPlan(realModel, null);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveTextContent(/^No items need attention\.$/);
  });

  it('greys what the check said while a newer check is awaited', () => {
    const { lines } = withPlan(
      changedModel('broken'),
      changedCheck('broken'),
      true,
    );
    expect(
      lines
        .filter((item) => !item.classList.contains('stale'))
        .map((item) => item.dataset.attention),
    ).toEqual(['too-many-orbital', 'too-many-surface', 'unknown-slots']);
  });

  it('can be read with assistive technology', async () => {
    withPlan(changedModel('broken'), changedCheck('broken'));
    expect(await axe.run(document.body)).toHaveProperty('violations', []);
  });
});
