// Build order's "Put in a buildable order" button, on real plans with Plan's
// own answers to every check it makes (__fixtures__/auto-order-real.ts says
// where they come from). Undo of the new order is in
// PlanWorkspace.auto-order.test.ts; the moves themselves in auto-order.test.ts.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type PlanEvaluationV1 } from '$lib/api';
import AutoOrderTestHost from './AutoOrderTestHost.svelte';
import BuildOrder from './BuildOrder.svelte';
import evaluated from './__fixtures__/plan-evaluate-real.json';
import {
  answerFor,
  bodies,
  facilities,
  lpPlan,
  REAL_END,
  recordedEngine,
  systemName,
} from './__fixtures__/auto-order-real';
import type { CheckPlan } from './auto-order';
import { resolvePlanLocations } from './locations';
import type { PlannerModel } from './model';

afterEach(cleanup);

const button = () =>
  screen.getByRole('button', { name: 'Put in a buildable order' });
const progress = () => screen.queryByTestId('plan-order-progress');
const result = () => screen.queryByTestId('plan-order-result');
/** Build order's own live region. */
const said = () =>
  document.querySelector('#plan-build-order p.plan-sr-only[aria-live]');
const ids = (model: PlannerModel) => model.sites.map((site) => site.site_id);
/** A step's handle, which moves it. */
const stepGrip = (id: string) =>
  document
    .getElementById(`plan-step-${id}`)!
    .querySelector<HTMLButtonElement>('[data-step-grip]')!;

function host(
  options: {
    check?: CheckPlan;
    evaluation?: PlanEvaluationV1 | null;
    stale?: boolean;
    onrearranged?: (model: PlannerModel) => void;
  } = {},
) {
  const engine = recordedEngine('real');
  return {
    engine,
    view: render(AutoOrderTestHost, {
      initial: engine.model,
      facilities,
      bodies,
      systemName,
      evaluation:
        options.evaluation === undefined
          ? (evaluated.answer as PlanEvaluationV1)
          : options.evaluation,
      stale: options.stale ?? false,
      checkPlan: options.check ?? engine.check,
      answerFor: (next) => answerFor('real', next),
      onrearranged: options.onrearranged,
    }),
  };
}

/** A check that answers only when let go, one answer at a time; like the
 * page's own, it gives up when the run is stopped. */
function held(check: CheckPlan) {
  const waiting: (() => void)[] = [];
  const gated = vi.fn<CheckPlan>(async (model, signal) => {
    await new Promise<void>((resolve, reject) => {
      waiting.push(resolve);
      signal?.addEventListener('abort', () => reject(signal.reason));
    });
    return check(model, signal);
  });
  return {
    check: gated,
    /** Lets the oldest waiting check answer. */
    async next() {
      await waitFor(() => expect(waiting.length).toBeGreaterThan(0));
      waiting.shift()!();
    },
  };
}

describe('Put in a buildable order', () => {
  it('sits in the heading, and explains what it does while there are steps it can help', () => {
    host();
    const heading = document.querySelector('#plan-build-order .pane-heading')!;
    expect(heading).toContainElement(button());
    expect(button()).toHaveAttribute('aria-disabled', 'false');
    expect(button()).toHaveAttribute(
      'title',
      'Moves planned builds so that each one can be paid for, and has the facility it needs built before it, when its turn comes. Finished builds, builds being built and the Primary Port keep their places. Undo puts the old order back.',
    );
  });

  it('is switched off while the plan is being checked, before its first check, and when nothing is blocked for points or a missing facility', async () => {
    const { view } = host({ stale: true });
    expect(button()).toHaveAttribute('aria-disabled', 'true');
    expect(button()).toHaveAttribute(
      'title',
      'Waiting for the plan to be checked',
    );
    view.unmount();

    const second = host({ evaluation: null });
    expect(button()).toHaveAttribute('aria-disabled', 'true');
    second.view.unmount();

    // LP 634-1 with a Space Bar planned: nothing is blocked.
    const lp = lpPlan();
    const lpCheck = vi.fn<CheckPlan>();
    render(BuildOrder, {
      model: lp.model,
      facilities,
      locations: resolvePlanLocations(lp.bodies),
      bodies: lp.bodies,
      systemName: 'LP 634-1',
      evaluation: lp.answer,
      stale: false,
      selectedBody: null,
      selectedSite: null,
      filter: 'All',
      onfilter: vi.fn(),
      onselectsite: vi.fn(),
      onmoveto: vi.fn(() => true),
      onupdate: vi.fn(),
      checkPlan: lpCheck,
      onrearrange: vi.fn(),
    });
    expect(button()).toHaveAttribute('aria-disabled', 'true');
    expect(button()).toHaveAttribute(
      'title',
      'Nothing to move: no planned build is short of points or waiting for a facility it needs',
    );
    // Pressed anyway, it does nothing.
    await fireEvent.click(button());
    expect(lpCheck).not.toHaveBeenCalled();
    expect(progress()).toBeNull();
  });

  it('is not there without a way to ask Plan’s check', () => {
    render(BuildOrder, {
      model: recordedEngine('real').model,
      facilities,
      locations: resolvePlanLocations(bodies),
      bodies,
      systemName,
      evaluation: evaluated.answer as PlanEvaluationV1,
      stale: false,
      selectedBody: null,
      selectedSite: null,
      filter: 'All',
      onfilter: vi.fn(),
      onselectsite: vi.fn(),
      onmoveto: vi.fn(() => true),
      onupdate: vi.fn(),
    });
    expect(
      screen.queryByRole('button', { name: 'Put in a buildable order' }),
    ).toBeNull();
  });

  it('shows how far it has got while it works, and the page stays usable', async () => {
    const engine = recordedEngine('real');
    const gate = held(engine.check);
    const rearranged = vi.fn();
    host({ check: gate.check, onrearranged: rearranged });
    button().focus();
    await fireEvent.click(button());
    expect(button()).toHaveAttribute('aria-disabled', 'true');
    // Switched off, it keeps the focus.
    expect(button()).toHaveFocus();
    expect(button()).toHaveAttribute('title', 'Working out a buildable order…');
    // A second press while it works starts nothing more.
    await fireEvent.click(button());
    expect(progress()).toHaveTextContent('Checking… 0 moves so far');
    expect(button()).toHaveAttribute('aria-describedby', 'plan-order-progress');
    await gate.next();
    await waitFor(() =>
      expect(progress()).toHaveTextContent('Checking… 1 move so far'),
    );
    await gate.next();
    await waitFor(() =>
      expect(progress()).toHaveTextContent('Checking… 2 moves so far'),
    );
    // The rows are still there to use, in the order they had.
    expect(screen.getAllByRole('button', { name: 'Space Bar' })).toHaveLength(
      2,
    );
    expect(rearranged).not.toHaveBeenCalled();
    for (let left = 8; left > 0; left--) await gate.next();
    await waitFor(() => expect(result()).not.toBeNull());
    expect(progress()).toBeNull();
    expect(gate.check).toHaveBeenCalledTimes(10);
  });

  it('keeps the new order as one change, then says what it did under the heading and in the live region', async () => {
    const rearranged = vi.fn();
    host({ onrearranged: rearranged });
    await fireEvent.click(button());
    const words =
      'Moved 9 steps. Still blocked: Step 48 Dodecahedron — no later step earns Tier 3 points. 1 more step further down is also blocked.';
    await waitFor(() => expect(result()).toHaveTextContent(words));
    expect(rearranged).toHaveBeenCalledTimes(1);
    expect(ids(rearranged.mock.calls[0][0])).toEqual(REAL_END);
    expect(said()).toHaveTextContent(words);
    // The rows are in the new order: step 26 is the Commercial outpost moved
    // up in front of the Space Bar it pays for.
    const rows = [
      ...document.querySelectorAll<HTMLElement>('[data-plan-site]'),
    ].map((row) => row.dataset.planSite);
    expect(rows).toEqual(REAL_END);
    // Still blocked, so it can be pressed again, and would say the same.
    expect(button()).toHaveAttribute('aria-disabled', 'false');
  });

  it('moves nothing, and says so, when the plan is changed while it works', async () => {
    const engine = recordedEngine('real');
    const gate = held(engine.check);
    const rearranged = vi.fn();
    host({ check: gate.check, onrearranged: rearranged });
    await fireEvent.click(button());
    await gate.next();
    await waitFor(() =>
      expect(progress()).toHaveTextContent('Checking… 1 move so far'),
    );
    // The member moves a step meanwhile, with its handle.
    await fireEvent.keyDown(stepGrip('site-30'), { key: 'ArrowDown' });
    await waitFor(() =>
      expect(result()).toHaveTextContent(
        'The plan changed while it was being worked on, so nothing was moved. Press “Put in a buildable order” again.',
      ),
    );
    expect(rearranged).not.toHaveBeenCalled();
    // Its second check, still waiting, was given up.
    expect(gate.check).toHaveBeenCalledTimes(2);
  });

  it('moves nothing, and says so, when Plan’s check cannot be reached', async () => {
    const rearranged = vi.fn();
    host({
      check: vi
        .fn<CheckPlan>()
        .mockRejectedValue(new ApiError(503, '/api/v1/plan/evaluate', null)),
      onrearranged: rearranged,
    });
    await fireEvent.click(button());
    await waitFor(() =>
      expect(result()).toHaveTextContent(
        'Plan’s check could not be reached, so nothing was moved. Try again shortly.',
      ),
    );
    expect(said()).toHaveTextContent('Plan’s check could not be reached');
    expect(rearranged).not.toHaveBeenCalled();
    expect(button()).toHaveAttribute('aria-disabled', 'false');
  });

  it('takes the account away once the plan changes again', async () => {
    host();
    await fireEvent.click(button());
    await waitFor(() => expect(result()).not.toBeNull());
    await fireEvent.keyDown(stepGrip('site-30'), { key: 'ArrowDown' });
    expect(result()).toBeNull();
  });
});
