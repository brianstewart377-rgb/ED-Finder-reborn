<script lang="ts">
  // One press in the box that says where a claim is bought: that station and
  // then the system are the next two stops in EDMC. Where the claim is bought
  // says whose the colony will be, so each of the stations has it.
  import type { ClaimSeller } from '$lib/api/client';
  import type { Id64 } from '$lib/domain/id64';
  import StopsInEdmc from '$lib/features/route/StopsInEdmc.svelte';
  import { buysClaimOn, claimStops } from './go-and-claim';

  let {
    system,
    name,
    seller,
    commander,
    there = false,
    brief = false,
    main = false,
  }: {
    /** The system to be claimed. */
    system: Id64;
    name: string;
    seller: ClaimSeller;
    /** Who claims it, where only one of theirs may. */
    commander?: string;
    /** It is one of several places to buy it: said on the key. */
    there?: boolean;
    /** One of the many. */
    brief?: boolean;
    /** What there is to do where it stands. */
    main?: boolean;
  } = $props();
  const { buy, beacon } = $derived(claimStops(seller, system, name));
</script>

<StopsInEdmc
  stops={[buy, beacon]}
  words={brief ? 'Buy it there' : `Go and claim it${there ? ' there' : ''}`}
  about={there || brief ? seller.station_name : name}
  what={there || brief
    ? `${seller.station_name}, then this system`
    : 'the station, then this system'}
  {commander}
  goes={buysClaimOn(system)}
  many={there || brief}
  {brief}
  {main}
/>
