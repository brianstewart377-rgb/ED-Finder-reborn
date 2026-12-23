<script lang="ts">
  // "Yours", beside a station in a system the member has claimed.
  import type { HaulOffer, HaulSellersAnswer } from '$lib/api/client';
  import Badge from '$lib/components/kit/Badge.svelte';

  let {
    answer,
    station,
  }: {
    /** An answer kept on this browser from before has no such list. */
    answer: Pick<HaulSellersAnswer, 'own_systems'>;
    station: Pick<HaulOffer, 'system_id64'>;
  } = $props();
</script>

{#if answer.own_systems?.includes(station.system_id64)}<Badge tone="good"
    >yours</Badge
  >{/if}
