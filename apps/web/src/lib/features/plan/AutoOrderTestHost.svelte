<script lang="ts">
  // The build order as the workspace keeps it, for "Put in a buildable
  // order": the new order and a move by a step's handle both change the
  // plan, and the list is drawn again from the changed plan with the check's
  // answer for it.
  import type {
    PlanBodiesV1,
    PlanEvaluationV1,
    PlanFacilityV1,
  } from '$lib/api';
  import type { CheckPlan } from './auto-order';
  import BuildOrder from './BuildOrder.svelte';
  import { resolvePlanLocations } from './locations';
  import { moveSiteTo, updateSite, type PlannerModel } from './model';

  let {
    initial,
    facilities,
    bodies,
    systemName,
    evaluation,
    stale = false,
    checkPlan,
    answerFor = () => null,
    onrearranged = () => {},
  }: {
    initial: PlannerModel;
    facilities: PlanFacilityV1[];
    bodies: PlanBodiesV1;
    systemName: string;
    evaluation: PlanEvaluationV1 | null;
    stale?: boolean;
    checkPlan: CheckPlan;
    /** The check's answer for a plan, once it has been checked. */
    answerFor?: (model: PlannerModel) => PlanEvaluationV1 | null;
    onrearranged?: (model: PlannerModel) => void;
  } = $props();
  // svelte-ignore state_referenced_locally
  let model = $state(initial);
  // svelte-ignore state_referenced_locally
  let checked = $state(evaluation);
</script>

<BuildOrder
  {model}
  {facilities}
  locations={resolvePlanLocations(bodies)}
  {bodies}
  {systemName}
  evaluation={checked}
  {stale}
  selectedBody={null}
  selectedSite={null}
  filter="All"
  onfilter={() => {}}
  onselectsite={() => {}}
  onmoveto={(id, toIndex) => {
    model = moveSiteTo(model, id, toIndex);
    checked = answerFor(model);
    return true;
  }}
  onupdate={(id, patch) => {
    model = updateSite(model, id, patch);
  }}
  {checkPlan}
  onrearrange={(next) => {
    model = next;
    checked = answerFor(next);
    onrearranged(next);
  }}
/>
