<script lang="ts">
  // The claims whose first port is still due, the one that runs out first on a
  // dial of its own.
  import { resolve } from '$app/paths';
  import type { HaulClaim } from '$lib/api/client';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import {
    byWhen,
    claimName,
    isLate,
    timeLeft,
    whoseCount,
    type Clock,
  } from '$lib/features/build/first-port';
  import Term from '$lib/features/explore/Term.svelte';
  import NowSystem from './NowSystem.svelte';
  import NowTile from './NowTile.svelte';

  let { clocks }: { clocks: readonly { claim: HaulClaim; clock: Clock }[] } =
    $props();

  const NAMED = 3;
  const first = $derived(clocks[0]);
  const rest = $derived(clocks.slice(1, NAMED));
</script>

{#snippet dial()}
  <Gauge
    value={Math.max(0, first.clock.daysLeft)}
    max={28}
    text={String(Math.max(0, first.clock.daysLeft))}
    label={first.clock.daysLeft === 1 ? 'day left' : 'days left'}
  />
{/snippet}

<NowTile
  title="First port due"
  href={resolve('/build')}
  {dial}
  class={isLate(first.clock) ? 'claim-late' : undefined}
  data-testid="now-claims"
>
  <NowSystem name={claimName(first.claim)} />
  <p class="by">
    {first.clock.daysLeft < 0 ? 'Was due' : 'By'}
    <Term label={byWhen(first.clock)} help={whoseCount(first.clock)} />
  </p>
  {#each rest as { claim, clock } (claim.system_id64)}
    <p class:late={isLate(clock)}>
      {claimName(claim)}: {timeLeft(clock) || `was due ${byWhen(clock)}`}
    </p>
  {/each}
  {#if clocks.length > NAMED}<p>and {clocks.length - NAMED} more</p>{/if}
</NowTile>

<style>
  .by {
    font-size: 0.95rem;
  }
  .late,
  :global(.claim-late) .by {
    color: var(--warn);
  }
  :global(.claim-late .kit-gauge) {
    --lit: var(--warn);
    --gauge-number: var(--warn);
  }
</style>
