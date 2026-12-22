<script lang="ts">
  // Where each of the member's carriers is, and the jump it is waiting for.
  import type { HaulCarrierPlace } from '$lib/api/client';
  import {
    carrierName,
    carrierSystem,
    jumpLine,
    seenWhen,
  } from '$lib/features/haul/carrier-where';
  import NowSystem from './NowSystem.svelte';
  import NowTile from './NowTile.svelte';

  let {
    carriers,
    href,
    now,
  }: {
    carriers: readonly HaulCarrierPlace[];
    href: string;
    now: Date;
  } = $props();
</script>

<NowTile
  title={carriers.length === 1 ? 'Your carrier' : 'Your carriers'}
  {href}
  data-testid="now-carriers"
>
  {#each carriers as carrier (carrier.carrier_id)}
    {@const system = carrierSystem(carrier)}
    {@const jump = jumpLine(carrier, now.valueOf())}
    <div class="one">
      {#if system}<NowSystem name={system} />{/if}
      {#if jump}<p class="jump">{jump}</p>{/if}
      <p class="who">
        {carrierName(carrier)}{system
          ? `, ${seenWhen(carrier, now.valueOf()) ?? 'last seen here'}`
          : ''}
      </p>
    </div>
  {/each}
</NowTile>

<style>
  .one + .one {
    padding-top: 0.5rem;
    border-top: 1px solid var(--line);
  }
  .jump {
    color: var(--warn);
    font-size: 0.95rem;
    font-weight: 600;
  }
  .who {
    font-size: 0.82rem;
  }
</style>
