<script lang="ts">
  // The card as the page uses it: every edit goes through the plan's own
  // mutations, and a refused one leaves the plan as it was with the reason.
  import { untrack } from 'svelte';
  import type {
    PlanBodiesV1,
    PlanEvaluationV1,
    PlanFacilityV1,
  } from '$lib/api';
  import type { EconomyWhySelection } from './economy-presentation';
  import type { GoodsTable } from './goods';
  import type { WantToSell } from './sell-ways';
  import type { PlannerLocation } from './locations';
  import { removeSite, updateSite, type PlannerModel } from './model';
  import SiteCard from './SiteCard.svelte';

  let {
    model: start,
    siteId,
    facilities,
    locations,
    bodies,
    systemName,
    evaluation,
    goods = null,
    want = null,
    view = 'after_plan',
    stale = false,
    closeButton = true,
    onchange = () => {},
    onclose = () => {},
    onwhy = () => {},
    oneconomywhy = () => {},
  }: {
    model: PlannerModel;
    siteId: string;
    facilities: PlanFacilityV1[];
    locations: PlannerLocation[];
    bodies: PlanBodiesV1;
    systemName: string;
    evaluation: PlanEvaluationV1 | null;
    goods?: GoodsTable | null;
    want?: WantToSell | null;
    view?: 'now' | 'after_plan';
    stale?: boolean;
    closeButton?: boolean;
    onchange?: (model: PlannerModel) => void;
    onclose?: () => void;
    onwhy?: (id: string) => void;
    oneconomywhy?: (selection: EconomyWhySelection) => void;
  } = $props();
  let model = $state(untrack(() => start));
  let shown = $state(untrack(() => siteId));
  let refused = $state('');
  const site = $derived(model.sites.find((item) => item.site_id === shown));

  function change(action: (current: PlannerModel) => PlannerModel): void {
    try {
      model = action(model);
      refused = '';
      onchange(model);
    } catch (error) {
      refused = error instanceof Error ? error.message : String(error);
    }
  }
  type Patch = Parameters<typeof updateSite>[2];
</script>

<main class="plan-workspace">
  {#if site}
    {#key site.site_id}
      <SiteCard
        {site}
        {model}
        {facilities}
        {locations}
        {bodies}
        {systemName}
        {evaluation}
        {goods}
        {want}
        {stale}
        {view}
        {closeButton}
        {onclose}
        onupdate={(id: string, patch: Patch) =>
          change((current) => updateSite(current, id, patch))}
        onremove={(id: string) => change((current) => removeSite(current, id))}
        onselectsite={(id: string) => (shown = id)}
        {onwhy}
        {oneconomywhy}
      />
    {/key}
  {:else}
    <p>No site shown</p>
  {/if}
  <p data-testid="refused">{refused}</p>
  <button type="button">Outside the card</button>
</main>
