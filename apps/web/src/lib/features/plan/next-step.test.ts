import { describe, expect, it } from 'vitest';
import type { PlanEvaluationV1 } from '$lib/api';
import checked from './__fixtures__/plan-evaluate-real.json';
import real from './__fixtures__/plan-propose-real.json';
import type { PlannerSite } from './model';
import { nextStep } from './next-step';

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

  it('is not named before the plan has been checked, or when nothing is planned', () => {
    expect(nextStep(sites, null)).toBeNull();
    const done = sites.filter((site) => site.status !== 'planned');
    expect(nextStep(done, evaluation)).toBeNull();
  });
});
