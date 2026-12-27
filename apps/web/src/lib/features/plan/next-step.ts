// Which build of the plan comes next: the first one that is only planned and
// that the plan's check does not hold back, in the build order. One that is
// blocked is passed over, as it could not be placed in the game. One the check
// needs to know more about is not: mostly nobody has typed in the slots of its
// body yet.
import type { PlanEvaluationV1 } from '$lib/api';
import type { PlannerSite } from './model';

/** Null when nothing planned can come, or while the plan has not been
 * checked: a step is not named that may turn out to be blocked. */
export function nextStep(
  sites: readonly PlannerSite[],
  evaluation: Pick<PlanEvaluationV1, 'steps'> | null,
): PlannerSite | null {
  if (!evaluation) return null;
  const held = new Map(
    evaluation.steps.map((step) => [step.site_id, step.result === 'BLOCKED']),
  );
  return (
    sites.find(
      (site) => site.status === 'planned' && held.get(site.site_id) === false,
    ) ?? null
  );
}

/** Whether the points it costs are only there once what is being built is
 * finished: the check counts those already, and the game does not. */
export function waitsForPoints(
  next: PlannerSite,
  evaluation: Pick<PlanEvaluationV1, 'steps' | 'now'> | null,
): boolean {
  const step = evaluation?.steps.find((one) => one.site_id === next.site_id);
  if (!evaluation || !step) return false;
  const short = (cost: number, have: number) => cost > 0 && cost > have;
  return (
    short(step.cost_t2, evaluation.now.t2) ||
    short(step.cost_t3, evaluation.now.t3)
  );
}

export const ONCE_BUILT = 'once what is being built is finished';
