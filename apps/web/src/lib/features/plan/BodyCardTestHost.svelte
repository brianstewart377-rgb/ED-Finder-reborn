<script lang="ts">
  // The card as the page uses it: a slot count changed on it goes through the
  // plan's own setSlotCount, so the card shows the plan as it then is.
  import { untrack } from 'svelte';
  import type { PlanBodiesV1, PlanFacilityV1 } from '$lib/api';
  import BodyCard from './BodyCard.svelte';
  import type { CouldHave } from './body-could-have';
  import type { PlannerLocation } from './locations';
  import { setKeptFree } from './kept-free';
  import { setSlotCount, type PlannerModel } from './model';

  let {
    model: start,
    location,
    facilities,
    bodies,
    systemName,
    closeButton = true,
    onchange = () => {},
    onclose = () => {},
    onaddbuild = () => {},
    onselectsite = () => {},
    could = null,
  }: {
    model: PlannerModel;
    location: PlannerLocation;
    facilities: PlanFacilityV1[];
    bodies: PlanBodiesV1;
    systemName: string;
    closeButton?: boolean;
    onchange?: (model: PlannerModel) => void;
    onclose?: () => void;
    onaddbuild?: (ref: string) => void;
    onselectsite?: (id: string) => void;
    could?: CouldHave | null;
  } = $props();
  let model = $state(untrack(() => start));
</script>

<main class="plan-workspace">
  <BodyCard
    {location}
    {model}
    {facilities}
    {bodies}
    {systemName}
    {closeButton}
    {onclose}
    onslot={(ref, kind, value) => {
      model = setSlotCount(model, ref, kind, value);
      onchange(model);
    }}
    onkeep={(ref, change) => {
      model = setKeptFree(model, bodies, ref, change);
      onchange(model);
    }}
    {onaddbuild}
    {onselectsite}
    {could}
  />
  <button type="button">Outside the card</button>
</main>
