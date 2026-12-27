<script lang="ts">
  // One press in the box that says where a claim is bought: that station and
  // then the system are the next two stops in EDMC.
  import type { ClaimSeller } from '$lib/api/client';
  import type { Id64 } from '$lib/domain/id64';
  import StopsInEdmc from '$lib/features/route/StopsInEdmc.svelte';
  import { claimStops } from './go-and-claim';

  let {
    system,
    name,
    seller,
  }: {
    /** The system to be claimed. */
    system: Id64;
    name: string;
    seller: ClaimSeller;
  } = $props();
  const { buy, beacon } = $derived(claimStops(seller, system, name));
</script>

<StopsInEdmc
  stops={[buy, beacon]}
  words="Go and claim it"
  about={name}
  what="the station, then this system"
/>
