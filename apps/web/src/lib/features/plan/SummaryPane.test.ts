import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PlanBodiesV1,
  PlanCargoV1,
  PlanEvaluationV1,
  PlanFacilityV1,
} from '$lib/api';
import type { HaulSite } from '$lib/api/client';
import { GLOSSARY } from '$lib/words/glossary';
import {
  TWO_SITE_SYSTEM,
  realSites,
} from '$lib/features/haul/__fixtures__/real-sites';
import recorded from '../../../../cypress/fixtures/journeys/plan-catalogue.json';
import SummaryPane from './SummaryPane.svelte';
import { compactPlanFixture } from './__fixtures__/compact-plan';
import realPlan from './__fixtures__/plan-propose-real.json';
import realCheck from './__fixtures__/plan-stats-real.json';
import weightedCheck from './__fixtures__/plan-stats-weighted-real.json';
import changedPlans from './__fixtures__/plan-attention-real.json';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import { resolvePlanLocations } from './locations';
import type { PlannerModel, PlannerSite } from './model';
import { nextStep } from './next-step';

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
    onsite: vi.fn(),
    onbody: vi.fn(),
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

it('uses a retired former belt cluster alias to find known slot totals', async () => {
  // Two builds there: the first port alone makes no body need a count.
  const fixture = compactPlanFixture(2, 2);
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
  for (const site of fixture.model.sites) site.body_ref = 'current-cluster';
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
    onsite: vi.fn(),
    onbody: vi.fn(),
  });
  expect(screen.queryByText(/a slot count/)).not.toBeInTheDocument();
  expect(screen.getByText('No items need attention.')).toBeVisible();

  await rerender({ model: { ...fixture.model, slots: {} } });
  expect(screen.getByText('1 body still needs a slot count:')).toBeVisible();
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
    error: '',
    pending: false,
    stale,
    onsite: vi.fn(),
    onbody: vi.fn(),
    systemName: realPlan.system_name,
  });
}

it('says beside its heading which figures it shows, and leaves the choice to the command bar', async () => {
  const { rerender } = withRealCheck(realEvaluation(), 'after_plan');
  const heading = screen.getByRole('heading', { name: 'Summary' });
  const label = heading.parentElement!.querySelector('[data-summary-view]');
  expect(label).toHaveTextContent('Whole plan built');
  // Built so far / Whole plan built is chosen in the page's command bar, not here.
  expect(screen.queryByRole('group', { name: 'Builds counted' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Built so far' })).toBeNull();
  await rerender({ view: 'now' });
  expect(label).toHaveTextContent('Built so far');
});

/** Each gauge's name, its figure as written, and which way and how far its
 * needle goes: the share of the scale that both its drawings are given. */
function statRows(container: HTMLElement) {
  return [...container.querySelectorAll('[data-plan-stat]')].map((row) => {
    const gauge = row.querySelector<HTMLElement>('figure')!;
    const share = Number(gauge.style.getPropertyValue('--v'));
    return {
      name: gauge.querySelector('figcaption')?.textContent,
      shown: gauge.querySelector('strong')?.textContent,
      bar: share
        ? {
            way: share > 0 ? 'right' : 'left',
            width: `${Math.abs(share) * 100}%`,
          }
        : null,
    };
  });
}

const MINUS = '\u2212';

/** What a word's tooltip says; it is shut again, as a second press does. */
async function helpFor(word: string): Promise<string> {
  const button = screen.getByRole('button', { name: word });
  await fireEvent.click(button);
  const words = screen
    .getByRole('tooltip')
    .textContent!.replace(/\s+/gu, ' ')
    .trim();
  await fireEvent.click(button);
  expect(screen.queryByRole('tooltip')).toBeNull();
  return words;
}

describe('system stats', () => {
  it("adds up each build's stats, Built so far and Whole plan built, as the check sends them", async () => {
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
    expect(await helpFor('System stats')).toBe(
      'All your builds added up. Data by DaftMav.',
    );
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
    // The dials are drawn for the eye only; the figure is what is read out.
    for (const drawing of container.querySelectorAll('[data-plan-stat] svg'))
      expect(drawing).toHaveAttribute('aria-hidden', 'true');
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
    expect(screen.queryByText(/facility data sheet/)).toBeNull();
    // The points are shown as before.
    expect(
      document.querySelector('[data-summary-tier="2"] .said'),
    ).toHaveTextContent(/^\+5$/);
  });

  it('can be read with assistive technology', async () => {
    withRealCheck(realEvaluation(), 'after_plan');
    expect(await axe.run(document.body)).toHaveProperty('violations', []);
  });
});

describe('the experimental weighting of the system stats', () => {
  const STORED = 'ed-finder:plan-stats-weighting:v1';
  const NAME = 'Apply the first-port bonus and later-build reduction';
  const PLAIN = [`${MINUS}6`, '+133', '+117', '+95', '+81'];
  // The route's own answer, whose figures are checked in
  // tests/test_plan_stats.py.
  const WEIGHTED = [`${MINUS}5.4`, '+101.1', '+87.75', '+76', '+74.4'];
  const WEIGHTED_NOW = [`${MINUS}3.6`, '+52.35', '+33', '+22.4', '+34.8'];

  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());
  function weightedEvaluation(): PlanEvaluationV1 {
    return {
      ...realEvaluation(),
      stats_weighted: structuredClone(weightedCheck.stats_weighted),
    };
  }
  const shown = (container: HTMLElement) =>
    statRows(container).map((row) => row.shown);
  it('is on by default, marked as our guess, and says what is not confirmed', async () => {
    const { container, rerender } = withRealCheck(
      weightedEvaluation(),
      'after_plan',
    );
    const box = screen.getByRole('checkbox', { name: NAME });
    expect(box).toBeChecked();
    expect(screen.getByText('Our guess')).toBeVisible();
    expect(box).toHaveAccessibleDescription(
      "Our guess The percentages are Frontier's. Which build counts as the first is our guess: the first one counted in the build order, of any kind.",
    );
    expect(await helpFor('Our guess')).toBe(
      `${GLOSSARY.experimental.says} Turn this off under About these figures.`,
    );
    expect(box.closest('details')!.querySelector('summary')).toHaveTextContent(
      'About these figures',
    );
    expect(shown(container)).toEqual(WEIGHTED);
    await rerender({ view: 'now' });
    expect(shown(container)).toEqual(WEIGHTED_NOW);
    expect(localStorage.getItem(STORED)).toBeNull();
  });

  it('switches the figures, the bars and the note between the two answers', async () => {
    const { container } = withRealCheck(weightedEvaluation(), 'after_plan');
    const box = screen.getByRole('checkbox', { name: NAME });
    const width = () => parseFloat(statRows(container)[1].bar!.width);
    expect(width()).toBeCloseTo(
      (weightedCheck.stats_weighted.after_plan.tech_level / 133) * 100,
    );
    expect(await helpFor('System stats')).toBe(
      "All your builds added up, with the percentages applied. A build's own card shows its figures without them. Data by DaftMav.",
    );
    await fireEvent.click(box);
    expect(box).not.toBeChecked();
    expect(shown(container)).toEqual(PLAIN);
    expect(width()).toBe(100);
    expect(await helpFor('System stats')).toBe(
      'All your builds added up. Data by DaftMav.',
    );
    await fireEvent.click(box);
    expect(shown(container)).toEqual(WEIGHTED);
  });

  it('remembers the choice in this browser', async () => {
    const first = withRealCheck(weightedEvaluation(), 'after_plan');
    await fireEvent.click(screen.getByRole('checkbox', { name: NAME }));
    expect(localStorage.getItem(STORED)).toBe('off');
    first.unmount();
    const second = withRealCheck(weightedEvaluation(), 'after_plan');
    const box = screen.getByRole('checkbox', { name: NAME });
    expect(box).not.toBeChecked();
    expect(shown(second.container)).toEqual(PLAIN);
    await fireEvent.click(box);
    expect(localStorage.getItem(STORED)).toBe('on');
  });

  it('starts from what the browser holds, and is on where that is not a choice', () => {
    localStorage.setItem(STORED, 'off');
    const { container, unmount } = withRealCheck(
      weightedEvaluation(),
      'after_plan',
    );
    expect(shown(container)).toEqual(PLAIN);
    unmount();
    localStorage.setItem(STORED, 'perhaps');
    withRealCheck(weightedEvaluation(), 'after_plan');
    expect(screen.getByRole('checkbox', { name: NAME })).toBeChecked();
  });

  it('shows the plain sums and no choice when the check sends no weighted ones', async () => {
    // As an older release does, though the choice is on.
    const { container } = withRealCheck(realEvaluation(), 'after_plan');
    expect(shown(container)).toEqual(PLAIN);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByText('Our guess')).toBeNull();
    expect(await helpFor('System stats')).toMatch(
      /^All your builds added up\./,
    );
  });

  it('has no accessibility problems, on or off', async () => {
    withRealCheck(weightedEvaluation(), 'after_plan');
    expect(await axe.run(document.body)).toHaveProperty('violations', []);
    await fireEvent.click(screen.getByRole('checkbox', { name: NAME }));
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
  const onsite = vi.fn();
  const onbody = vi.fn();
  const view = render(SummaryPane, {
    model,
    bodies: realBodies,
    facilities: realPlan.facilities as PlanFacilityV1[],
    locations: resolvePlanLocations(realBodies),
    evaluation,
    view: 'after_plan',
    error: '',
    pending: false,
    stale,
    onsite,
    onbody,
    systemName: realPlan.system_name,
  });
  const list = screen.getByRole('list', { name: /^Needs attention \(\d+\)$/ });
  const lines = [...list.querySelectorAll<HTMLElement>(':scope > li')];
  const line = (text: string) =>
    lines.find((item) => item.textContent?.includes(text))!;
  return { ...view, onsite, onbody, list, lines, line };
}

/** What a button shows on screen, without the words only read out. */
function shownText(element: HTMLElement): string {
  const copy = element.cloneNode(true) as HTMLElement;
  for (const hidden of copy.querySelectorAll('.plan-sr-only')) hidden.remove();
  return copy.textContent!.replace(/\s+/g, ' ').trim();
}

it('says beside Security that a criminal faction may turn it round, only where one may', async () => {
  const onsite = vi.fn();
  const { rerender } = render(SummaryPane, {
    model: realModel,
    bodies: realBodies,
    facilities: realPlan.facilities as PlanFacilityV1[],
    locations: resolvePlanLocations(realBodies),
    evaluation: realEvaluation(),
    view: 'after_plan',
    error: '',
    pending: false,
    stale: false,
    onsite,
    onbody: vi.fn(),
  });
  expect(screen.queryByTestId('plan-security-note')).toBeNull();
  await rerender({ criminal: true });
  expect(screen.getByTestId('plan-security-note')).toHaveTextContent(
    'Security: Under a criminal faction this figure may be turned round; it waits for a check in the game.',
  );
});

describe('needs attention', () => {
  it('shows each problem on a line of its own, after a warning mark', () => {
    const { lines } = withPlan(changedModel('broken'), changedCheck('broken'));
    expect(lines).toHaveLength(15);
    for (const item of lines)
      expect(item.querySelector('.attention-mark')).toHaveAttribute(
        'aria-hidden',
        'true',
      );
    expect(lines[0].querySelector('.attention-mark')).toHaveTextContent('⚠');
    expect(lines[0]).toHaveTextContent(
      /^⚠\uFE0E The whole plan is 3 Tier 3 points short\. Add 3 more Tier 2 builds to earn them; a large settlement counts as 2\.$/,
    );
    expect(lines[11]).toHaveTextContent(
      'More than five sites are under construction. RB-0007',
    );
    expect(lines[11].querySelector('small')).toHaveTextContent(/^RB-0007$/);
  });

  it('names each step by its number and name, and says what it is about', () => {
    const { line } = withPlan(changedModel('broken'), changedCheck('broken'));
    const slot = within(line('No free slot on its body:')).getByRole('button');
    expect(slot).toHaveAccessibleName('Step 36: Space farm');
    expect(slot).toHaveAccessibleDescription('No free slot on its body:');
    expect(shownText(slot)).toBe('36 Space farm');
    const points = within(line('Needs more Tier 2 points:')).getByRole(
      'button',
    );
    expect(points).toHaveAccessibleName('Step 47: Asteroid base, needs 3 more');
    expect(shownText(points)).toBe('47 Asteroid base 3 more');
    expect(
      within(line('Missing a prerequisite (needs a Satellite):'))
        .getAllByRole('button')
        .map(shownText),
    ).toEqual([
      '17 Large tourism settlement',
      '19 Large tourism settlement',
      '28 Large tourism settlement',
      '30 Large tourism settlement',
      '32 Large tourism settlement',
      '34 Large tourism settlement',
    ]);
  });

  it('opens a step’s card from its button, and a body’s card from its', async () => {
    const { line, onsite, onbody } = withPlan(
      changedModel('broken'),
      changedCheck('broken'),
    );
    await fireEvent.click(
      screen.getByRole('button', { name: 'Step 36: Space farm' }),
    );
    expect(onsite).toHaveBeenCalledExactlyOnceWith('site-36');
    const body = within(
      line('1 body has more orbital builds than orbital slots:'),
    ).getByRole('button', { name: '14 b' });
    expect(body).toHaveAttribute('title', `${realPlan.system_name} 14 b`);
    await fireEvent.click(body);
    expect(onbody).toHaveBeenCalledExactlyOnceWith('2485992071094806041');
    await fireEvent.click(
      // The main star has a surface build too, but a star has no surface
      // slots to know: the plan's check says what is wrong with that build.
      within(line('1 body still needs a slot count:')).getByRole('button', {
        name: '12',
      }),
    );
    expect(onbody).toHaveBeenLastCalledWith('1837473724753454617');
    // The steps that wait for it are named beside it.
    expect(line('1 body still needs a slot count:')).toHaveTextContent(
      '12 waiting: 37 Space farm, 38 Space farm',
    );
    expect(onsite).toHaveBeenCalledOnce();
  });

  it('shows six of a long line, and the rest when asked', async () => {
    const { line } = withPlan(
      changedModel('unplaced'),
      changedCheck('unplaced'),
    );
    const unplaced = line('Not placed on a body:');
    expect(within(unplaced).getAllByRole('button').map(shownText)).toEqual([
      '17 Large tourism settlement',
      '19 Large tourism settlement',
      '24 Space bar',
      '26 Space bar',
      '28 Large tourism settlement',
      '30 Large tourism settlement',
      '+18 more',
    ]);
    // A line of six or fewer has nothing more to show.
    expect(
      within(line('Needs more Tier 2 points:')).queryByRole('button', {
        name: /^\+\d+ more$/,
      }),
    ).toBeNull();
    await fireEvent.click(
      within(unplaced).getByRole('button', { name: '+18 more' }),
    );
    const shown = within(unplaced).getAllByRole('button');
    expect(shown).toHaveLength(24);
    expect(shown.at(-1)).toHaveAccessibleName('Step 50: Dodecahedron');
    // The first step it adds takes the focus from the button that is gone.
    expect(shown[6]).toHaveAccessibleName('Step 32: Large tourism settlement');
    expect(shown[6]).toHaveFocus();
    expect(await axe.run(document.body)).toHaveProperty('violations', []);
  });

  it('says so when nothing needs attention', () => {
    // The real plan before it has been checked: every body's slots are
    // known and none has more builds than slots.
    const { lines } = withPlan(realModel, null);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveTextContent(/^No items need attention\.$/);
    expect(
      screen.getByRole('heading', { name: 'Needs attention (0)' }),
    ).toBeVisible();
  });

  it('says in its heading how much is listed: each step and body once, and each line about the whole plan', () => {
    // The real plan: two lines, six blocked steps. Six, as the Summary in
    // short says, beside "6 Blocked".
    withRealCheck(realEvaluation(), 'after_plan');
    expect(
      screen.getByRole('heading', { name: 'Needs attention (6)' }),
    ).toBeVisible();
    expect(
      screen.getByRole('list', { name: 'Needs attention (6)' }).children,
    ).toHaveLength(2);
    cleanup();
    // Six of the 24 steps not placed are short of points too, on two lines:
    // 24 steps, each counted once (30 buttons).
    const { list } = withPlan(
      changedModel('unplaced'),
      changedCheck('unplaced'),
    );
    expect(list).toHaveAccessibleName('Needs attention (24)');
    cleanup();
    // 15 steps, three bodies (one with two more steps that wait for its slot
    // count) and two lines about the whole plan.
    expect(
      withPlan(changedModel('broken'), changedCheck('broken')).list,
    ).toHaveAccessibleName('Needs attention (20)');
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

describe('the points, the port costs and the counts', () => {
  it('shows the points of each tier for the view, as the check sends them, and says when a tier is short', async () => {
    const { container, rerender } = withRealCheck(
      realEvaluation(),
      'after_plan',
    );
    const points = container.querySelector<HTMLElement>(
      '[data-summary-points]',
    )!;
    // What is read out: the figure on the screen counts up to it.
    const said = () =>
      [...points.querySelectorAll('[data-summary-tier]')].map(
        (tier) =>
          `${tier.querySelector('.name')!.textContent} ${tier.querySelector('.said')!.textContent}`,
      );
    expect(said()).toEqual(['T2 +5', 'T3 +6']);
    expect(points.querySelector('.negative')).toBeNull();
    // The real plan as it stands now is 12 Tier 3 points short.
    await rerender({ view: 'now' });
    const t3 = points.querySelector<HTMLElement>('[data-summary-tier="3"]')!;
    expect(said()).toEqual(['T2 +1', 'T3 \u221212']);
    expect(t3).toHaveClass('negative');
    expect(t3).toHaveTextContent('12 short. Next port 18');
    expect(points.querySelector('[data-summary-tier="2"]')).not.toHaveClass(
      'negative',
    );
  });

  it('says what the next port costs today in "Built so far", and after the plan in the other view', async () => {
    // Plan's own answer for a first port, nine Comm stations, a finished
    // Coriolis and one more that is only planned (tests/test_cpe_budget.py).
    const evaluation = {
      ...realEvaluation(),
      now: { t2: 7, t3: 1 },
      after_plan: { t2: 4, t3: 2 },
      next_port_cost: { t2: 5, t3: 12 },
      next_port_cost_now: { t2: 3, t3: 6 },
    };
    const { container, rerender } = withRealCheck(evaluation, 'after_plan');
    const notes = () =>
      [2, 3].map(
        (tier) =>
          container
            .querySelector(`[data-summary-tier="${tier}"]`)!
            .querySelector('small')!.textContent,
      );
    // And what the points are of: +6 here beside "12 short" on the system's card
    // read as one of the two being wrong.
    expect(notes()).toEqual([
      'When all is built. Next port 5',
      'When all is built. Next port 12',
    ]);
    await rerender({ view: 'now' });
    expect(notes()).toEqual([
      'Built so far. Next port 3',
      'Built so far. Next port 6',
    ]);
    // An older release of the site does not send today's price.
    await rerender({
      evaluation: { ...evaluation, next_port_cost_now: undefined },
    });
    expect(notes()).toEqual([
      'Built so far. Next port 5',
      'Built so far. Next port 12',
    ]);
  });

  it('says under each tier what its next port costs, and counts the steps by how they stand', () => {
    const { container } = withRealCheck(realEvaluation(), 'after_plan');
    expect(
      [2, 3].map(
        (tier) =>
          container
            .querySelector(`[data-summary-tier="${tier}"]`)!
            .querySelector('small')!.textContent,
      ),
    ).toEqual([
      'When all is built. Next port 7',
      'When all is built. Next port 18',
    ]);
    expect(
      container
        .querySelector('.summary-results')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim(),
    ).toBe('18 OK 6 Blocked 0 Needs info');
  });

  it('goes from the count of blocked steps to what blocks them, and is no button when nothing is blocked', async () => {
    withRealCheck(realEvaluation(), 'after_plan');
    await fireEvent.click(screen.getByRole('button', { name: '6 Blocked' }));
    expect(
      screen.getByRole('heading', { name: 'Needs attention (6)' }),
    ).toHaveFocus();
    cleanup();
    const clear = realEvaluation();
    clear.summary.BLOCKED = 0;
    withRealCheck(clear, 'after_plan');
    expect(screen.queryByRole('button', { name: /Blocked/ })).toBeNull();
  });

  it('keeps the rules release out of sight until asked for, in plain words', async () => {
    const { container } = withRealCheck(realEvaluation(), 'after_plan');
    expect(screen.queryByText(/^Rulebook:/)).toBeNull();
    const about =
      container.querySelector<HTMLDetailsElement>('.summary-about')!;
    expect(about.open).toBe(false);
    expect(within(about).getByText('About these figures')).toBeVisible();
    expect(about).toHaveTextContent(
      'Rules version cre-knowledge-v0.5.0+edfinder.2. System stats from Colonization Construction v3, by DaftMav. Population as real colonies showed it in December 2026. The system score is not worked out yet.',
    );
  });

  it('gives its heading for "Skip to Summary" to move focus to', () => {
    withRealCheck(realEvaluation(), 'after_plan');
    const heading = screen.getByRole('heading', { name: 'Summary', level: 2 });
    expect(heading).toHaveAttribute('id', 'plan-summary-title');
    heading.focus();
    expect(heading).toHaveFocus();
  });

  it('is a section, not a second landmark, inside the side panel', () => {
    render(SummaryPane, {
      model: realModel,
      bodies: realBodies,
      facilities: realPlan.facilities as PlanFacilityV1[],
      locations: resolvePlanLocations(realBodies),
      evaluation: realEvaluation(),
      view: 'after_plan',
      error: '',
      pending: false,
      stale: false,
      onsite: vi.fn(),
      onbody: vi.fn(),
      systemName: realPlan.system_name,
      inPanel: true,
    });
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByRole('region', { name: 'Summary' })).toHaveAttribute(
      'data-plan-summary',
    );
  });
});

describe('building now', () => {
  function building(model: PlannerModel = realModel) {
    const onsite = vi.fn();
    render(SummaryPane, {
      model,
      bodies: realBodies,
      facilities: realPlan.facilities as PlanFacilityV1[],
      locations: resolvePlanLocations(realBodies),
      evaluation: realEvaluation(),
      view: 'after_plan',
      error: '',
      pending: false,
      stale: false,
      onsite,
      onbody: vi.fn(),
      systemName: realPlan.system_name,
    });
    const list = screen.getByRole('list', { name: 'Building now' });
    return { onsite, rows: within(list).getAllByRole('button') };
  }

  it('lists each build in progress on one line: its step, its name, and the body it is on', () => {
    const { rows } = building();
    // The real plan has five builds in progress; two Security stations on
    // one body are told apart by their steps.
    expect(rows.map(shownText)).toEqual([
      '13 Security station on 10',
      '14 Security station on 10',
      // A facility the catalogue names more than once is called as the
      // picker and the card call it.
      '15 Scientific outpost on 3',
      '16 Security station on 3',
      '27 Commercial outpost on 7',
    ]);
    expect(rows[0]).toHaveAccessibleName('Step 13: Security station, on 10');
    // Every one can be pressed, with or without a check of the plan.
    for (const row of rows) expect(row).toBeEnabled();
  });

  it('says "not placed" for a build in progress that has no body yet, not a number', () => {
    const sites = structuredClone(realModel.sites);
    sites[26].body_ref = null;
    const { rows } = building({ ...realModel, sites });
    expect(shownText(rows[4])).toBe('27 Commercial outpost not placed');
    expect(rows[4]).toHaveAccessibleName(
      'Step 27: Commercial outpost, not placed',
    );
  });

  it('opens the build’s card when pressed, not Why', async () => {
    const { rows, onsite } = building();
    await fireEvent.click(rows[2]);
    expect(onsite).toHaveBeenCalledExactlyOnceWith('site-15');
  });

  it('can be read with assistive technology', async () => {
    building();
    expect(await axe.run(document.body)).toHaveProperty('violations', []);
  });
});

// What the builds unlock and the haul, under System stats: the real plan,
// Plan's check of it (its cargo from plan-evaluate-real.json, the same
// plan's evaluate answer), the catalogue as Plan's route answers it
// (recorded for the journeys, with the unlocks of #307), and EDDI's two real
// construction-site lists on two real sites (Haul's real-sites fixture).
describe('system unlocks and the haul', () => {
  const [newer, older] = realSites().filter(
    (site) => site.system_id64 === TWO_SITE_SYSTEM,
  );
  /** The two real sites, said to be two steps being built (13 and 14). */
  const linked = {
    [String(newer.market_id)]: 'site-13',
    [String(older.market_id)]: 'site-14',
  };

  function withCargo(): PlanEvaluationV1 {
    return {
      ...realEvaluation(),
      cargo: structuredClone(evaluated.answer.cargo) as PlanCargoV1,
    };
  }

  function extras(
    view: 'now' | 'after_plan',
    options: Partial<{
      model: PlannerModel;
      evaluation: PlanEvaluationV1 | null;
      stale: boolean;
      realSites: HaulSite[] | null;
      joined: Record<string, string>;
      onsite: (id: string) => void;
    }> = {},
  ) {
    const rendered = render(SummaryPane, {
      model: realModel,
      bodies: realBodies,
      facilities: recorded.facilities as PlanFacilityV1[],
      locations: resolvePlanLocations(realBodies),
      evaluation: withCargo(),
      view,
      error: '',
      pending: false,
      stale: false,
      onsite: vi.fn(),
      onbody: vi.fn(),
      systemName: realPlan.system_name,
      ...options,
    });
    return {
      ...rendered,
      unlocks: () =>
        within(
          rendered.container.querySelector<HTMLElement>('.summary-unlocks')!,
        )
          .getAllByRole('listitem', { hidden: true })
          .map((item) => item.textContent?.trim()),
      haul: (row: 'left' | 'building') =>
        rendered.container.querySelector<HTMLElement>(
          `[data-summary-haul="${row}"]`,
        ),
    };
  }

  /** A row's name and its words, with the spacing made single. */
  function words(row: HTMLElement | null) {
    return [
      row?.querySelector('dt')?.textContent?.trim(),
      row?.querySelector('dd')?.textContent?.replace(/\s+/g, ' ').trim(),
    ];
  }

  it('folds what the builds counted after the plan unlock, with how many, at the foot of the Summary', async () => {
    const { container, unlocks, haul } = extras('after_plan');
    // The figures, which the count of blocked steps leads on from; what may
    // need the member; then what is only to be read.
    expect(
      screen
        .getAllByRole('heading', { level: 3 })
        .map((heading) => heading.textContent!.replace(/\s+/g, ' ').trim()),
    ).toEqual([
      'System stats',
      'Needs attention (6)',
      'Building now',
      'Next',
      'Population',
      'System unlocks (10)',
      'Haul',
    ]);
    const list = container.querySelector('.summary-unlocks');
    expect(list).not.toBeVisible();
    await fireEvent.click(screen.getByText('System unlocks (10)'));
    expect(list).toBeVisible();
    expect(screen.getByRole('list', { name: 'System unlocks (10)' })).toBe(
      list,
    );
    expect(unlocks()).toEqual([
      'Outfitting at non-Military Outposts and non-Industrial Tier 1 surface ports',
      'Tourist Installations',
      'Tourist Settlements',
      'Exploration Hub',
      'Security Installations',
      'Crew Lounge at non-Civilian Tier 1 ports',
      'Commodities at Pirate, Scientific or Military Outposts',
      'Outpost Hub',
      'Scientific Installations',
      'Industrial Hub',
    ]);
    expect(screen.getByRole('heading', { name: 'Haul' })).toBeVisible();
    expect(words(haul('left'))).toEqual([
      'Cargo for planned builds',
      'about 715,825 t (estimate) for 24 planned builds',
    ]);
    // No real site is linked to a step, so nothing is said of one.
    expect(haul('building')).toBeNull();
  });

  it('follows the view: the finished builds now, and the haul only after the plan', async () => {
    const { unlocks, haul, rerender } = extras('after_plan');
    await rerender({ view: 'now' });
    expect(unlocks()).toEqual([
      'Outfitting at non-Military Outposts and non-Industrial Tier 1 surface ports',
      'Tourist Settlements',
      'Exploration Hub',
      'Security Installations',
    ]);
    expect(words(haul('left'))).toEqual([
      'Cargo for planned builds',
      'counted for “Whole plan built” only',
    ]);
  });

  it('names the first planned build that can be started, in either view, and leads to its goods for a member', async () => {
    const evaluation = withCargo();
    const next = nextStep(realModel.sites, evaluation)!;
    const number = realModel.sites.indexOf(next) + 1;
    const onsite = vi.fn();
    const { rerender } = extras('now', { onsite });
    const list = () => screen.getByRole('list', { name: 'Next' });
    const row = within(list()).getByRole('button');
    expect(row).toHaveTextContent(String(number));
    await fireEvent.click(row);
    expect(onsite).toHaveBeenCalledExactlyOnceWith(next.site_id);
    // A visitor has no Haul.
    expect(screen.queryByRole('link', { name: /^Shop for this/u })).toBeNull();
    await rerender({ view: 'after_plan', realSites: [] });
    expect(within(list()).getByRole('button')).toHaveTextContent(
      String(number),
    );
    expect(
      screen.getByRole('link', { name: /^Shop for this: /u }),
    ).toHaveAttribute(
      'href',
      `/build/haul?system=${realModel.system_id64}&buy=plan%3A${next.site_id}`,
    );
    // The game lets it be placed only once its points are there.
    const costs = (cost_t2: number) => ({
      ...evaluation,
      now: { ...evaluation.now, t2: 2 },
      steps: evaluation.steps.map((step) =>
        step.site_id === next.site_id ? { ...step, cost_t2 } : step,
      ),
    });
    await rerender({ evaluation: costs(3) });
    expect(screen.getByTestId('plan-next-waits')).toHaveTextContent(
      'Once what is being built is finished: until then its points are short.',
    );
    await rerender({ evaluation: costs(2) });
    expect(screen.queryByTestId('plan-next-waits')).toBeNull();
    // Before the check has answered, and with nothing planned, none is named.
    await rerender({ evaluation: null });
    expect(screen.queryByRole('list', { name: 'Next' })).toBeNull();
  });

  it('says so when nothing counted unlocks anything', () => {
    const model = {
      ...realModel,
      sites: realModel.sites.map((site) => ({
        ...site,
        status: 'planned' as const,
      })),
    };
    const { container } = extras('now', { model });
    expect(container.querySelector('.summary-unlocks')).toBeNull();
    expect(container.querySelector('[data-summary-unlocks]')).toHaveTextContent(
      /^Nothing unlocked yet\.$/,
    );
  });

  it('says how far along the linked real sites are, from Haul, in either view', async () => {
    const read_at = new Date().toISOString();
    const { haul, rerender } = extras('after_plan', {
      realSites: [
        { ...newer, read_at },
        { ...older, read_at },
      ],
      joined: linked,
    });
    const said = [
      'Being built',
      expect.stringMatching(/^2 builds, \d+% delivered, [\d,]+ t to go$/u),
    ];
    expect(words(haul('building'))).toEqual(said);
    await rerender({ view: 'now' });
    expect(words(haul('building'))).toEqual(said);
    // As they really were read, in 2025, Haul counts neither.
    await rerender({ realSites: [newer, older] });
    expect(words(haul('building'))).toEqual([
      'Being built',
      '2 builds that may be finished: you have not docked there for two weeks',
    ]);
    // Without a link, or for a visitor, nothing is said of them.
    await rerender({ joined: {} });
    expect(haul('building')).toBeNull();
    await rerender({ joined: linked, realSites: null });
    expect(haul('building')).toBeNull();
  });

  it('greys the haul while a newer check is awaited, and not the unlocks, which are the plan itself', () => {
    const { container, haul } = extras('after_plan', { stale: true });
    expect(haul('left')!.closest('.stale')).not.toBeNull();
    expect(
      container.querySelector('.summary-unlocks')!.closest('.stale'),
    ).toBeNull();
  });

  it('leaves the haul out when the check sends no cargo and no real site is linked', () => {
    const answer = withCargo();
    delete answer.cargo;
    const { haul } = extras('after_plan', { evaluation: answer });
    expect(haul('left')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Haul' })).toBeNull();
    // The unlocks are the plan's own, so they are still shown.
    expect(
      screen.getByRole('heading', { name: 'System unlocks (10)' }),
    ).toBeVisible();
  });

  it('is not shown for a plan with no builds', () => {
    beforeAnyResult(0);
    expect(
      screen.queryByRole('heading', { name: /^System unlocks/ }),
    ).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Haul' })).toBeNull();
  });

  it('can be read with assistive technology', async () => {
    extras('after_plan', { realSites: [newer, older], joined: linked });
    expect(await axe.run(document.body)).toHaveProperty('violations', []);
  });
});
