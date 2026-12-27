<script lang="ts">
  // For the first day after a claim: by when its beacon is to be placed, and
  // the way there as the next stop in EDMC. Nothing for any other claim.
  //
  //   <BeaconBy {claim} {now} />
  import type { HaulClaim } from '$lib/api/client';
  import type { Id64 } from '$lib/domain/id64';
  import { claimMarks } from '$lib/features/build/claim-marks';
  import { claimName } from '$lib/features/build/first-port';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import { beaconBy, beaconWords, isSoon } from './beacon';
  import { beaconStop } from './go-and-claim';

  let { claim, now }: { claim: HaulClaim | null | undefined; now: Date } =
    $props();
  const by = $derived(beaconBy(claim, $claimMarks.value, now));
</script>

{#if claim && by}
  <span class="beacon" data-beacon-by>
    <span class:soon={isSoon(by, now)}>{beaconWords(by, now)}</span>
    <!-- The words of the stop that Go and claim it sends: it can be next already. -->
    <NextInEdmc
      stop={beaconStop(claim.system_id64 as Id64, claimName(claim))}
      commander={claim.journal_fid}
    />
  </span>
{/if}

<style>
  .beacon {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 0.9rem;
    max-width: 100%;
  }
  .soon {
    color: var(--warn);
    font-weight: 650;
  }
</style>
