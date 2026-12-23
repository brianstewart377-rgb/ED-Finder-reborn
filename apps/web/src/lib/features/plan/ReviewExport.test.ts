import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/svelte';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlanBodiesV1, PlanEvaluationV1, PlanFacilityV1 } from '$lib/api';
import ReviewExport from './ReviewExport.svelte';
import SummaryPane from './SummaryPane.svelte';
import { compactPlanFixture } from './__fixtures__/compact-plan';
import realPlan from './__fixtures__/plan-propose-real.json';
import realEvaluation from './__fixtures__/plan-evaluate-real.json';
import changedPlans from './__fixtures__/plan-attention-real.json';
import { resolvePlanLocations } from './locations';
import type { PlannerModel, PlannerSite } from './model';

afterEach(() => {
  cleanup();
  document
    .querySelectorAll('[data-review-test-trigger]')
    .forEach((el) => el.remove());
});

function fixture() {
  const fixture = compactPlanFixture(3, 3);
  fixture.model.slots['1'].orbital_slots = null;
  fixture.model.slots['2'].surface_slots = null;
  Object.assign(fixture.bodies.bodies[1], {
    predicted_surface_slots: 5,
    prediction_status: 'predicted',
    prediction_version: 'surface-slots-v1',
  });
  Object.assign(fixture.bodies.bodies[2], {
    prediction_status: 'unknown',
    missing_inputs: ['atmosphere'],
    prediction_reason: 'Atmosphere data is missing.',
  });
  fixture.evaluation.steps[1].reasons = ['Not enough Tier 2 points.'];
  fixture.evaluation.steps[1].rule_ids = ['RB-0012'];
  fixture.evaluation.steps[2].reasons = ['Slot count is unknown.'];
  fixture.evaluation.now = { t2: -3, t3: 9 };
  fixture.evaluation.after_plan = { t2: 14, t3: -2 };
  return fixture;
}

function props() {
  const data = fixture();
  const trigger = document.createElement('button');
  trigger.textContent = 'Review & export';
  trigger.dataset.reviewTestTrigger = '';
  document.body.append(trigger);
  return {
    ...data,
    locations: resolvePlanLocations(data.bodies),
    open: true,
    stale: false,
    pending: false,
    error: '',
    trigger,
    onclose: vi.fn(),
    onexport: vi.fn(),
    onstep: vi.fn(),
    onbody: vi.fn(),
  };
}

/** The one line that all the bodies with missing facts are behind. */
async function openMissing(words: string): Promise<void> {
  const line = screen.getByText(words);
  const fold = line.closest('details')!;
  expect(fold.open).toBe(false);
  await fireEvent.click(line);
  expect(fold.open).toBe(true);
}
/** What is said of a body behind that line. */
function missingRow(name: string): string {
  return screen
    .getByRole('button', { name })
    .nextElementSibling!.textContent!.replace(/\s+/gu, ' ')
    .trim();
}

describe('Review & export', () => {
  it('opens as a non-modal tool, focuses it, and returns focus on Close', async () => {
    const input = props();
    const { rerender } = render(ReviewExport, { ...input, open: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    input.trigger.focus();
    await rerender({ open: true });
    const dialog = screen.getByRole('dialog', { name: 'Review & export' });
    expect(dialog).toHaveAttribute('aria-modal', 'false');
    await waitFor(() => expect(dialog).toHaveFocus());
    await fireEvent.click(
      within(dialog).getByRole('button', { name: 'Close' }),
    );
    expect(input.onclose).toHaveBeenCalledOnce();
    expect(input.trigger).toHaveFocus();
    await rerender({ open: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('closes only the topmost tool with Escape and returns its opener focus', async () => {
    const bottom = props();
    render(ReviewExport, bottom);
    const top = props();
    const { rerender } = render(ReviewExport, top);
    await waitFor(() => expect(screen.getAllByRole('dialog')[1]).toHaveFocus());

    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(top.onclose).toHaveBeenCalledOnce();
    expect(bottom.onclose).not.toHaveBeenCalled();
    expect(top.trigger).toHaveFocus();
    await rerender({ open: false });
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(bottom.onclose).toHaveBeenCalledOnce();
    expect(bottom.trigger).toHaveFocus();
  });

  it('lists each reported unresolved kind and routes each item to its editor or build', async () => {
    const input = props();
    const original = structuredClone({
      model: input.model,
      evaluation: input.evaluation,
    });
    const { container } = render(ReviewExport, input);
    const unknowns = container.querySelectorAll<HTMLButtonElement>(
      '[data-review-kind="unknown-slot"]',
    );
    // The star and both belt orbital totals are unknown; a star/belt surface
    // is unavailable, while the prediction and entered totals stay distinct.
    expect(unknowns).toHaveLength(3);
    for (const button of unknowns) {
      await fireEvent.click(button);
      expect(input.onbody).toHaveBeenLastCalledWith(
        button.dataset.bodyRef,
        button.dataset.slotKind,
      );
    }

    await openMissing('1 body has facts that are not known');
    await fireEvent.click(screen.getByRole('button', { name: 'A 2' }));
    expect(input.onbody).toHaveBeenLastCalledWith('3');
    expect(missingRow('A 2')).toMatch(
      /^Not known: atmosphere\. Atmosphere data is missing\./,
    );

    await fireEvent.click(
      screen.getByRole('button', {
        name: 'Prediction-only surface slots: Compact Test System A 1',
      }),
    );
    expect(input.onbody).toHaveBeenLastCalledWith('2', 'surface');
    expect(
      screen.getByText(
        'Source: predicted · surface-slots-v1. Verify in Architect Mode.',
      ),
    ).toBeVisible();

    // Each step a "Needs attention" line is about opens that step.
    await fireEvent.click(
      screen.getByRole('button', { name: 'Step 2: Colony site 2' }),
    );
    expect(input.onstep).toHaveBeenLastCalledWith('site-2');
    await fireEvent.click(
      screen.getByRole('button', { name: 'Step 3: Colony site 3' }),
    );
    expect(input.onstep).toHaveBeenLastCalledWith('site-3');

    expect(input.onclose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeVisible();
    expect({ model: input.model, evaluation: input.evaluation }).toEqual(
      original,
    );
  });

  it('updates the current unresolved list after a slot total is entered', async () => {
    const input = props();
    const { rerender } = render(ReviewExport, input);
    expect(
      screen.getByRole('button', { name: /Prediction-only surface slots/ }),
    ).toBeVisible();
    await rerender({
      model: {
        ...input.model,
        slots: {
          ...input.model.slots,
          '2': { orbital_slots: 2, surface_slots: 5 },
        },
      },
    });
    expect(
      screen.queryByRole('button', { name: /Prediction-only surface slots/ }),
    ).not.toBeInTheDocument();
  });

  it('summarises what needs attention and the notes in a banner whose button moves to the first listed item', async () => {
    const input = props();
    const { container } = render(ReviewExport, input);
    // The tool takes focus on opening; the jump happens after that.
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveFocus());
    const count = (name: RegExp) =>
      Number(
        /\((\d+)\)/.exec(
          screen.getByRole('heading', { name }).textContent ?? '',
        )?.[1],
      );
    const attention = count(/^Needs attention \(\d+\)$/);
    const notes = count(/^Notes about the data \(\d+\)$/);
    expect(attention).toBeGreaterThan(1);
    expect(notes).toBeGreaterThan(1);
    const banner = container.querySelector('[data-review-banner]');
    expect(banner).toHaveTextContent(
      `${attention} items need attention and ${notes} notes about the data, each listed below.`,
    );
    const first = container.querySelector<HTMLButtonElement>(
      '.review-unresolved-list button:not(:disabled)',
    );
    await fireEvent.click(
      within(banner as HTMLElement).getByRole('button', {
        name: 'Go to first item',
      }),
    );
    expect(first).toHaveFocus();
    // Only moving focus: nothing is opened or changed until the item is used.
    expect(input.onbody).not.toHaveBeenCalled();
    expect(input.onstep).not.toHaveBeenCalled();
  });

  it('shows no banner when nothing is listed, and no jump button while editors are unavailable', () => {
    const empty = props();
    const first = render(ReviewExport, {
      ...empty,
      bodies: undefined,
      locations: [],
      evaluation: null,
    });
    expect(first.container.querySelector('[data-review-banner]')).toBeNull();
    first.unmount();

    const offline = props();
    const second = render(ReviewExport, { ...offline, canNavigate: false });
    expect(
      second.container.querySelector('[data-review-banner]'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Go to first item' }),
    ).not.toBeInTheDocument();
  });

  it('keeps the system, item counts and separate Now/After Tier 2 and Tier 3 balances', () => {
    render(ReviewExport, props());
    expect(screen.getByText('Compact Test System')).toBeVisible();
    expect(screen.getByText('3 builds')).toBeVisible();
    const counts = screen.getByRole('list', { name: 'Builds by status' });
    // The words the site card, the table and Build order use.
    expect(
      within(counts)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Planned: 1', 'Being built: 1', 'Finished: 1', 'Demolished: 0']);
    for (const [name, t2, t3] of [
      ['Built so far', -3, 9],
      ['Whole plan built', 14, -2],
    ] as const) {
      const balances = screen.getByRole('region', { name });
      expect(balances.querySelectorAll('dt')).toHaveLength(2);
      for (const [tier, value] of [
        ['Tier 2', t2],
        ['Tier 3', t3],
      ] as const) {
        const term = within(balances).getByText(tier);
        expect(term.nextElementSibling).toHaveTextContent(
          new RegExp(`^${value}${value < 0 ? 'Deficit' : ''}$`),
        );
        expect(term.parentElement?.classList.contains('negative')).toBe(
          value < 0,
        );
      }
    }
    expect(screen.getByText('Next Tier 2 port cost')).toBeVisible();
    expect(screen.getByText('Next Tier 3 port cost')).toBeVisible();
    expect(screen.getByText('Rulebook: compact-layout-test')).toBeVisible();
  });

  it('keeps pending, failed and last-good evaluation context without eligibility wording', () => {
    const input = props();
    render(ReviewExport, {
      ...input,
      pending: true,
      stale: true,
      error: 'Check data could not be refreshed.',
    });
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Working out the plan…');
    expect(dialog).toHaveTextContent(
      'Showing the results from before your last change.',
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Check data could not be refreshed.',
    );
    expect(dialog.textContent).not.toMatch(
      /eligib|approved|ready to build|safe to build/i,
    );
  });

  it('keeps review open when interacting outside and labels the download as a draft', async () => {
    const input = props();
    render(ReviewExport, input);
    const download = screen.getByRole('button', {
      name: 'Export plan (draft)',
    });
    expect(download).toHaveAttribute('aria-label', 'Export plan (draft)');
    expect(download).toHaveTextContent('Export plan (draft)');
    await fireEvent.click(download);
    expect(input.onexport).toHaveBeenCalledOnce();
    await fireEvent.click(document.body);
    expect(input.onclose).not.toHaveBeenCalled();
  });

  it('does not show removed builds from a last-good evaluation', () => {
    const input = props();
    input.model.sites = [input.model.sites[0]];
    render(ReviewExport, { ...input, stale: true });
    expect(
      document.querySelector(
        '[data-review-kind="build"]:is([data-site-id="site-2"], [data-site-id="site-3"])',
      ),
    ).toBeNull();
  });

  it('shows reported missing body facts and unknown prediction reasons without inferring from null fields', async () => {
    const input = props();
    input.bodies.bodies[2].missing_inputs = [];
    input.evaluation.economies.notes = [
      {
        code: 'unknown_body_kind',
        body_ref: '2',
        site_id: null,
        message: 'Body kind is unknown; no inherited own economies.',
      },
      {
        code: 'floor_applied',
        body_ref: '1',
        site_id: 'site-1',
        message: 'Rulebook minimum applied.',
      },
    ];
    render(ReviewExport, input);
    await openMissing('2 bodies have facts that are not known');
    await fireEvent.click(screen.getByRole('button', { name: 'A 1' }));
    expect(input.onbody).toHaveBeenLastCalledWith('2');
    expect(missingRow('A 1')).toBe('Not known: body kind.');
    expect(screen.getByRole('button', { name: 'A 2' })).toBeVisible();
    expect(
      [...document.querySelectorAll('[data-review-kind="missing-data"]')]
        .length,
    ).toBe(2);
  });

  it('explains unavailable body data and evaluation instead of implying the review is complete', () => {
    const input = props();
    render(ReviewExport, {
      ...input,
      bodies: undefined,
      locations: [],
      evaluation: null,
    });
    expect(
      screen.getByText(
        'System body data is unavailable; body and slot information cannot be reviewed yet.',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Construction points show here once the plan is worked out.',
      ),
    ).toBeVisible();
    expect(screen.queryByText('Nothing needs attention.')).toBeNull();
    expect(
      screen.queryByText('Nothing about the data is missing.'),
    ).not.toBeInTheDocument();
  });

  it('links every current invalid build and preserves each reported issue without inventing a target for global issues', async () => {
    const input = props();
    render(ReviewExport, {
      ...input,
      evaluation: null,
      error: 'The current plan has invalid items.',
      issues: [
        {
          site_id: 'site-2',
          code: 'UNKNOWN_BODY',
          message: 'Site body reference must name a body in this plan.',
        },
        {
          site_id: 'site-2',
          code: 'UNKNOWN_FACILITY',
          message: 'Facility id must be in the planner catalogue.',
        },
        {
          site_id: 'site-3',
          code: 'PRIMARY_ORDER',
          message: 'This site cannot be placed here.',
        },
        {
          site_id: 'removed-site',
          code: 'UNKNOWN_FACILITY',
          message: 'No longer in the plan.',
        },
        { site_id: null, code: 'BODY_COUNT', message: 'Too many bodies.' },
      ],
    });
    const builds = screen.getAllByRole('button', { name: /^Invalid build:/ });
    expect(builds).toHaveLength(2);
    await fireEvent.click(builds[0]);
    expect(input.onstep).toHaveBeenLastCalledWith('site-2');
    await fireEvent.click(builds[1]);
    expect(input.onstep).toHaveBeenLastCalledWith('site-3');
    expect(
      screen.getByText(
        'Site body reference must name a body in this plan. (UNKNOWN_BODY)',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Facility id must be in the planner catalogue. (UNKNOWN_FACILITY)',
      ),
    ).toBeVisible();
    expect(screen.queryByText(/No longer in the plan/)).not.toBeInTheDocument();
    expect(input.onclose).not.toHaveBeenCalled();
  });

  it('disables every target while editors are unavailable, keeping the draft export', async () => {
    const input = props();
    const { container } = render(ReviewExport, {
      ...input,
      canNavigate: false,
      issues: [
        {
          site_id: 'site-2',
          code: 'UNKNOWN_FACILITY',
          message: 'Facility id must be in the planner catalogue.',
        },
      ],
    });
    const targets = container.querySelectorAll<HTMLButtonElement>(
      'button[data-review-kind]',
    );
    expect(
      new Set([...targets].map((target) => target.dataset.reviewKind)),
    ).toEqual(
      new Set([
        'unknown-slot',
        'missing-data',
        'prediction',
        'build',
        'body',
        'invalid-build',
      ]),
    );
    for (const target of targets) expect(target).toBeDisabled();
    expect(
      screen.getByText(
        'Body and build editors are unavailable until planner data loads successfully.',
      ),
    ).toBeVisible();
    const download = screen.getByRole('button', {
      name: 'Export plan (draft)',
    });
    expect(download).toBeEnabled();
    await fireEvent.click(download);
    expect(input.onexport).toHaveBeenCalledOnce();
    expect(input.onbody).not.toHaveBeenCalled();
    expect(input.onstep).not.toHaveBeenCalled();
  });

  it('offers Overview, Build order and Export tabs with the arrow keys, starting on Overview', async () => {
    render(ReviewExport, props());
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'Overview',
      'Build order',
      'Export',
    ]);
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tablist')).toHaveAccessibleName('Review sections');
    // Only the selected tab is in the tab order.
    expect(tabs.map((tab) => tab.getAttribute('tabindex'))).toEqual([
      '0',
      '-1',
      '-1',
    ]);

    // The pop-out moves focus to itself when it opens; wait for that first.
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveFocus());
    tabs[0].focus();
    await fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Build order' })).toHaveFocus();
    expect(screen.getByRole('tab', { name: 'Build order' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await fireEvent.keyDown(document.activeElement as Element, {
      key: 'End',
    });
    expect(screen.getByRole('tab', { name: 'Export' })).toHaveFocus();
    await fireEvent.keyDown(document.activeElement as Element, {
      key: 'ArrowRight',
    });
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveFocus();
    await fireEvent.keyDown(document.activeElement as Element, {
      key: 'ArrowLeft',
    });
    expect(screen.getByRole('tab', { name: 'Export' })).toHaveFocus();
    await fireEvent.keyDown(document.activeElement as Element, {
      key: 'Home',
    });
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveFocus();
  });

  it('shows only the selected tab panel and keeps Export plan (draft) in the footer on every tab', async () => {
    render(ReviewExport, props());
    const panels = ['overview', 'build-order', 'export'].map(
      (id) => document.getElementById(`plan-review-panel-${id}`) as HTMLElement,
    );
    for (const [index, name] of [
      'Overview',
      'Build order',
      'Export',
    ].entries()) {
      await fireEvent.click(screen.getByRole('tab', { name }));
      panels.forEach((panel, panelIndex) => {
        expect(panel.hidden).toBe(panelIndex !== index);
      });
      expect(screen.getByRole('tabpanel', { name })).toBe(panels[index]);
      expect(
        screen.getByRole('button', { name: 'Export plan (draft)' }),
      ).toBeEnabled();
    }
  });

  it('lists the builds in order with location, status and check result', async () => {
    render(ReviewExport, props());
    await fireEvent.click(screen.getByRole('tab', { name: 'Build order' }));
    // The table can scroll sideways on a narrow screen, so keyboard users must
    // be able to reach it.
    expect(
      screen.getByRole('region', { name: 'Planned builds table' }),
    ).toHaveAttribute('tabindex', '0');
    const table = screen.getByRole('table', {
      name: /Planned builds in order/,
    });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getAllByRole('cell')[0]).toHaveTextContent('1');
    expect(within(rows[0]).getByRole('rowheader')).toHaveTextContent(
      'Colony site 1',
    );
    expect(rows[0]).toHaveTextContent(/Finished/);
    expect(rows[1]).toHaveTextContent(/Being built/);
    expect(rows[2]).toHaveTextContent(/Planned/);
    const results = rows.map((row) => within(row).getAllByRole('cell')[3]);
    expect(results[0]).toHaveTextContent('OK');
    expect(results[1]).toHaveTextContent('Blocked');
    expect(results[2]).toHaveTextContent('Needs info');
  });

  it('says a build has not been evaluated instead of guessing a check result', async () => {
    render(ReviewExport, { ...props(), evaluation: null });
    await fireEvent.click(screen.getByRole('tab', { name: 'Build order' }));
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    for (const row of rows) expect(row).toHaveTextContent('Not evaluated');
  });

  it('shows an empty note instead of a table when the plan has no builds', async () => {
    const input = props();
    render(ReviewExport, {
      ...input,
      model: { ...input.model, sites: [] },
    });
    await fireEvent.click(screen.getByRole('tab', { name: 'Build order' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText('No builds are in this plan yet.')).toBeVisible();
  });

  it('explains what the export file holds and leaves out, without eligibility wording', async () => {
    render(ReviewExport, props());
    await fireEvent.click(screen.getByRole('tab', { name: 'Export' }));
    const panel = screen.getByRole('tabpanel', { name: 'Export' });
    expect(
      within(panel).getByRole('heading', { name: 'Before you export' }),
    ).toBeVisible();
    expect(panel).toHaveTextContent('stays in this browser');
    expect(panel).toHaveTextContent('system ID64');
    expect(panel).toHaveTextContent('slot counts you have entered');
    expect(panel).toHaveTextContent('leaves out the catalogue facts');
    expect(panel).toHaveTextContent('colony-plan-DRAFT-42.json');
    expect(panel).toHaveTextContent('Import plan');
    expect(panel.textContent).not.toMatch(/eligible|approved|ready to build/i);
  });

  it('returns to the Overview when the pop-out is closed and opened again', async () => {
    const input = props();
    const { rerender } = render(ReviewExport, input);
    await fireEvent.click(screen.getByRole('tab', { name: 'Export' }));
    expect(screen.getByRole('tab', { name: 'Export' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await rerender({ open: false });
    await rerender({ open: true });
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('jumps back to the Overview before focusing the first unresolved item', async () => {
    render(ReviewExport, props());
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveFocus());
    await fireEvent.click(screen.getByRole('tab', { name: 'Export' }));
    await fireEvent.click(
      screen.getByRole('button', { name: 'Go to first item' }),
    );
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute(
        'aria-selected',
        'true',
      ),
    );
    await waitFor(() =>
      expect(document.activeElement).toHaveAttribute('data-review-kind'),
    );
  });
});

// A real system's 50-site plan and Plan's own check of it, and a changed
// copy of it with the check's answer (each fixture's source says how).
describe('Review & export on a real plan', () => {
  const bodies = realPlan.bodies as PlanBodiesV1;
  const facilities = realPlan.facilities as PlanFacilityV1[];
  const star = bodies.bodies.find((body) => body.body_type === 'star')!;

  function changedModel(): PlannerModel {
    return structuredClone({
      system_id64: bodies.system_id64,
      sites: changedPlans.broken.sites as PlannerSite[],
      slots: changedPlans.broken.slots,
    });
  }
  function changedCheck(): PlanEvaluationV1 {
    return {
      ...structuredClone(
        changedPlans.broken.evaluation as Omit<
          PlanEvaluationV1,
          'economies' | 'explanations' | 'cargo'
        >,
      ),
      // Left out of that fixture: neither list reads them.
      economies: { now: [], after_plan: [], notes: [] },
      explanations: {},
      cargo: null,
    };
  }
  function realModel(): PlannerModel {
    return structuredClone({
      system_id64: bodies.system_id64,
      sites: realPlan.sites as PlannerSite[],
      slots: realPlan.slots,
    });
  }
  function review(model: PlannerModel, evaluation: PlanEvaluationV1) {
    return render(ReviewExport, {
      model,
      bodies,
      facilities,
      locations: resolvePlanLocations(bodies),
      evaluation,
      systemName: realPlan.system_name,
      stale: false,
      pending: false,
      error: '',
      open: true,
      onclose: vi.fn(),
      onexport: vi.fn(),
      onstep: vi.fn(),
      onbody: vi.fn(),
    });
  }

  it('lists the same "Needs attention" lines as the Summary, as many and in the same order, then the notes about the data', () => {
    const model = changedModel();
    const evaluation = changedCheck();
    const summary = render(SummaryPane, {
      model,
      bodies,
      facilities,
      locations: resolvePlanLocations(bodies),
      evaluation,
      view: 'after_plan',
      error: '',
      pending: false,
      stale: false,
      onsite: vi.fn(),
      onbody: vi.fn(),
      systemName: realPlan.system_name,
    });
    const inSummary = [
      ...summary.container.querySelectorAll<HTMLElement>('[data-attention]'),
    ].map((line) => [
      line.dataset.attention,
      line.querySelector('.attention-text > span')!.textContent,
    ]);
    summary.unmount();
    const { container } = review(model, evaluation);
    const inReview = [
      ...container.querySelectorAll<HTMLElement>('[data-review-attention]'),
    ].map((line) => [
      line.dataset.reviewAttention,
      line.firstElementChild!.textContent,
    ]);
    expect(inReview).toEqual(inSummary);
    expect(inReview).toHaveLength(15);
    // Counted as the Summary counts them: 15 lines about 15 steps (13
    // blocked, 2 waiting for information), three bodies, one of them with the
    // two steps that wait for its slot count, and two lines about the whole
    // plan. The banner says the same number.
    expect(changedCheck().summary).toMatchObject({
      BLOCKED: 13,
      NEEDS_INFO: 4,
    });
    expect(
      screen.getByRole('heading', { name: 'Needs attention (20)' }),
    ).toBeVisible();
    expect(container.querySelector('[data-review-banner]')).toHaveTextContent(
      /^20 items need attention and \d+ notes? about the data/u,
    );
    // A body whose slot count is missing stands with the steps that wait.
    const body = container.querySelector(
      '[data-review-attention="unknown-slots"] [data-review-kind="body"]',
    )!;
    expect(body.parentElement).toHaveTextContent(
      /^12 waiting: 37 Space farm, 38 Space farm$/u,
    );
    // A step short of points says how many more it needs, as Build order does.
    const points = container.querySelector<HTMLElement>(
      '[data-review-attention="blocked-INSUFFICIENT_T2"]',
    )!;
    expect(points.firstElementChild).toHaveTextContent(
      'Needs more Tier 2 points:',
    );
    expect(
      within(points).getByRole('button', {
        name: 'Step 47: Asteroid base, needs 3 more',
      }),
    ).toBeVisible();
    // The notes about the data come after, under their own heading.
    const notes = screen.getByRole('list', { name: /^Notes about the data/ });
    expect(
      notes.compareDocumentPosition(
        screen.getByRole('list', { name: /^Needs attention/ }),
      ) & Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();
    expect(
      within(notes).queryAllByRole('button', { name: /^Step / }),
    ).toHaveLength(0);
  });

  it('counts a build the check could not read once, with the steps already listed', () => {
    render(ReviewExport, {
      model: realModel(),
      bodies,
      facilities,
      locations: resolvePlanLocations(bodies),
      evaluation: realEvaluation.answer as unknown as PlanEvaluationV1,
      systemName: realPlan.system_name,
      stale: false,
      pending: false,
      error: '',
      // Step 26 is listed already (short of a Tier 2 point); step 1 is not.
      issues: ['site-26', 'site-01'].map((site_id) => ({
        site_id,
        code: 'INVALID_LOCATION',
        message: 'This build location needs checking.',
      })),
      open: true,
      onclose: vi.fn(),
      onexport: vi.fn(),
      onstep: vi.fn(),
      onbody: vi.fn(),
    });
    expect(
      screen.getAllByRole('button', { name: /^Invalid build:/u }),
    ).toHaveLength(2);
    // The six blocked steps, and step 1.
    expect(
      screen.getByRole('heading', { name: 'Needs attention (7)' }),
    ).toBeVisible();
  });

  it('never calls the surface slots of a star unknown, nor shows the engine’s words for a body with no surface prediction', () => {
    const { container } = review(
      realModel(),
      realEvaluation.answer as unknown as PlanEvaluationV1,
    );
    expect(
      container.querySelector(
        `[data-review-kind="unknown-slot"][data-body-ref="${star.body_id}"][data-slot-kind="surface"]`,
      ),
    ).toBeNull();
    expect(container).not.toHaveTextContent(
      'surface prediction is not applicable',
    );
    expect(container).not.toHaveTextContent('Unresolved');
  });

  it('says each build’s status as the rest of the page does, and no "Counted" beside Finished or Being built', async () => {
    review(realModel(), realEvaluation.answer as unknown as PlanEvaluationV1);
    await fireEvent.click(screen.getByRole('tab', { name: 'Build order' }));
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    const cells = (at: number) =>
      within(rows[at])
        .getAllByRole('cell')
        .map((cell) => cell.textContent!.trim());
    // Step 13 is being built, step 2 finished, step 7 demolished, step 17
    // planned (and OK).
    expect(cells(12).slice(2)).toEqual(['Being built', '-Counted']);
    expect(cells(1).slice(2)).toEqual(['Finished', '-Counted']);
    expect(cells(6).slice(2)).toEqual(['Demolished', '-Ignored']);
    expect(cells(16).slice(2)).toEqual(['Planned', 'OK']);
    // The names are the picker's.
    expect(within(rows[2]).getByRole('rowheader')).toHaveTextContent(
      'Military outpost',
    );
  });

  it('has nothing axe finds wrong, with the real plan’s lists', async () => {
    review(changedModel(), changedCheck());
    expect(await axe.run(document.body)).toHaveProperty('violations', []);
  });
});
