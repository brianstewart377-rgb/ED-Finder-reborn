<script lang="ts">
  // The build order as the workspace keeps it: a move changes the plan, and
  // the list is drawn again from the changed plan.
  import type {
    PlanBodiesV1,
    PlanEvaluationV1,
    PlanFacilityV1,
  } from '$lib/api';
  import BuildOrder from './BuildOrder.svelte';
  import { resolvePlanLocations } from './locations';
  import { moveSiteTo, type PlannerModel } from './model';

  let {
    initial,
    facilities,
    bodies,
    systemName,
    evaluation,
    filter = 'All',
    onmoved,
  }: {
    initial: PlannerModel;
    facilities: PlanFacilityV1[];
    bodies: PlanBodiesV1;
    systemName: string;
    evaluation: PlanEvaluationV1 | null;
    filter?: string;
    onmoved: (id: string, toIndex: number, model: PlannerModel) => void;
  } = $props();
  // svelte-ignore state_referenced_locally
  let model = $state(initial);
</script>

<BuildOrder
  {model}
  {facilities}
  locations={resolvePlanLocations(bodies)}
  {bodies}
  {systemName}
  {evaluation}
  stale={false}
  selectedBody={null}
  selectedSite={null}
  {filter}
  onfilter={() => {}}
  onwhy={() => {}}
  onmove={() => {}}
  onmoveto={(id, toIndex) => {
    model = moveSiteTo(model, id, toIndex);
    onmoved(id, toIndex, model);
    return true;
  }}
  onupdate={() => {}}
  onremove={() => {}}
/>
