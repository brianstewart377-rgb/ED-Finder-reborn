// Which build of the plan comes next: the first one that is only planned and
// that the plan's check says can be started, in the build order. One that is
// blocked is passed over, as it could not be placed in the game.
import type { PlanEvaluationV1 } from '$lib/api';
import type { PlannerSite } from './model';

/** Null when nothing planned can be started, or while the plan has not been
 * checked: a step is not named that may turn out to be blocked. */
export function nextStep(
  sites: readonly PlannerSite[],
  evaluation: Pick<PlanEvaluationV1, 'steps'> | null,
): PlannerSite | null {
  if (!evaluation) return null;
  const can = new Set(
    evaluation.steps
      .filter((step) => step.result === 'OK')
      .map((step) => step.site_id),
  );
  return (
    sites.find((site) => site.status === 'planned' && can.has(site.site_id)) ??
    null
  );
}
