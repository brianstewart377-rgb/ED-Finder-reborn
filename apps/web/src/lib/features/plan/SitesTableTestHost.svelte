<script lang="ts">
  // The sites table as the page uses it: every edit goes through the plan's
  // own mutations, and a refused one leaves the plan as it was, with the
  // reason.
  import { untrack } from 'svelte';
  import type {
    PlanBodiesV1,
    PlanEvaluationV1,
    PlanFacilityV1,
  } from '$lib/api';
  import type { PlannerLocation } from './locations';
  import {
    removeSite,
    updateSite,
    type PlannerModel,
    type PlannerSite,
  } from './model';
  import SitesTable from './SitesTable.svelte';

  let {
    model: start,
    facilities,
    locations,
    bodies,
    systemName,
    evaluation,
    stale = false,
    selectedSite = null,
    economy = () => null,
    onchange = () => {},
    onselectsite = () => {},
    onshowbodies = () => {},
  }: {
    model: PlannerModel;
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    bodies: PlanBodiesV1;
    systemName: string;
    evaluation: PlanEvaluationV1 | null;
    stale?: boolean;
    selectedSite?: string | null;
    economy?: (site: PlannerSite) => { name: string; label: string } | null;
    /** Each change the table made, as the mutation was called. */
    onchange?: (
      change:
        | { kind: 'update'; id: string; patch: Patch }
        | { kind: 'remove'; id: string },
      model: PlannerModel,
    ) => void;
    onselectsite?: (id: string) => void;
    onshowbodies?: () => void;
  } = $props();
  type Patch = Parameters<typeof updateSite>[2];
  let model = $state(untrack(() => start));
  let refused = $state('');

  function change(
    made: Parameters<typeof onchange>[0],
    action: (current: PlannerModel) => PlannerModel,
  ): boolean {
    try {
      model = action(model);
      refused = '';
      onchange(made, model);
      return true;
    } catch (error) {
      refused = error instanceof Error ? error.message : String(error);
      return false;
    }
  }
</script>

<main class="plan-workspace">
  <SitesTable
    {model}
    {facilities}
    {locations}
    {bodies}
    {systemName}
    {evaluation}
    {stale}
    {selectedSite}
    {economy}
    onupdate={(id, patch) =>
      change({ kind: 'update', id, patch }, (current) =>
        updateSite(current, id, patch),
      )}
    onremove={(id) =>
      change({ kind: 'remove', id }, (current) => removeSite(current, id))}
    {onselectsite}
    {onshowbodies}
  />
  <p data-testid="refused">{refused}</p>
</main>
