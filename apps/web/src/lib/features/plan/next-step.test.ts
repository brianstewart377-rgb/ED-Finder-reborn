import { describe, expect, it } from 'vitest';
import type { PlanEvaluationV1 } from '$lib/api';
import checked from './__fixtures__/plan-evaluate-real.json';
import real from './__fixtures__/plan-propose-real.json';
import type { PlannerSite } from './model';
import { nextStep, waitsForPoints } from './next-step';

const sites = real.sites as unknown as PlannerSite[];
const evaluation = checked.answer as unknown as PlanEvaluationV1;
const at = (site: PlannerSite | null) => site && sites.indexOf(site) + 1;

describe('the build that comes next', () => {
  const planned = sites.flatMap((site, index) =>
    site.status === 'planned' ? [index + 1] : [],
  );
  const blocked = evaluation.steps.flatMap((step) =>
    step.result === 'BLOCKED'
      ? [sites.findIndex((site) => site.site_id === step.site_id) + 1]
      : [],
  );

  it('is the first planned one of a real plan that can be started', () => {
    expect(at(nextStep(sites, evaluation))).toBe(
      planned.find((step) => !blocked.includes(step)),
    );
  });

  it('passes over the ones that are blocked, and is none when all are', () => {
    const [first, second] = planned;
    const stopped = (steps: readonly number[]) => ({
      steps: evaluation.steps.map((step) =>
        steps.includes(
          sites.findIndex((site) => site.site_id === step.site_id) + 1,
        )
          ? { ...step, result: 'BLOCKED' as const }
          : step,
      ),
    });
    expect(at(nextStep(sites, stopped([first])))).toBe(second);
    expect(nextStep(sites, stopped(planned))).toBeNull();
  });

  it('is one the check needs to know more about: nobody has typed in its slots yet', () => {
    const [first] = planned;
    expect(
      at(
        nextStep(sites, {
          steps: evaluation.steps.map((step) =>
            step.site_id === sites[first - 1].site_id
              ? { ...step, result: 'NEEDS_INFO' as const }
              : step,
          ),
        }),
      ),
    ).toBe(first);
  });

  it('waits for what is being built where its points are not there without it', () => {
    const next = nextStep(sites, evaluation)!;
    const waits = (cost: object, now: object) =>
      waitsForPoints(next, {
        now: { ...evaluation.now, t2: 3, t3: 0, ...now },
        steps: evaluation.steps.map((step) =>
          step.site_id === next.site_id
            ? { ...step, cost_t2: 0, cost_t3: 0, ...cost }
            : step,
        ),
      });
    expect(waits({ cost_t2: 3 }, {})).toBe(false);
    expect(waits({ cost_t2: 3 }, { t2: 2 })).toBe(true);
    expect(waits({ cost_t3: 6 }, { t3: 5 })).toBe(true);
    // It costs none, however short the system is of them.
    expect(waits({}, { t2: -1, t3: -12 })).toBe(false);
  });

  it('is not named before the plan has been checked, or when nothing is planned', () => {
    expect(nextStep(sites, null)).toBeNull();
    const done = sites.filter((site) => site.status !== 'planned');
    expect(nextStep(done, evaluation)).toBeNull();
  });
});
