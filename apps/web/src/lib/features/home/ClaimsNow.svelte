<script lang="ts">
  // The claims whose first port is still due, the one that runs out first on a
  // dial of its own. Until the member has docked at its site, a port that is
  // planned is one press from its shopping list. For the first day after a claim,
  // by when its beacon is to be placed.
  import { resolve } from '$app/paths';
  import { ShoppingCart } from '@lucide/svelte';
  import type { HaulClaim } from '$lib/api/client';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import Key from '$lib/components/kit/Key.svelte';
  import {
    byWhen,
    claimName,
    isLate,
    timeLeft,
    whoseCount,
    type Clock,
  } from '$lib/features/build/first-port';
  import { claimMarks } from '$lib/features/build/claim-marks';
  import { beaconBy } from '$lib/features/claims/beacon';
  import BeaconBy from '$lib/features/claims/BeaconBy.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { countPlanned } from '$lib/features/haul/build-marks';
  import { colonyProjects } from '$lib/persistence/stores';
  import NowSystem from './NowSystem.svelte';
  import NowTile from './NowTile.svelte';
  import { plannedFirstPort } from './now';

  let {
    clocks,
    now,
  }: { clocks: readonly { claim: HaulClaim; clock: Clock }[]; now: Date } =
    $props();

  const NAMED = 3;
  const first = $derived(clocks[0]);
  /** The next to run out, and always one whose beacon is still to be placed: that
   * is the newest claim, so the last in this order. */
  const rest = $derived(
    clocks.filter(
      ({ claim }, at) =>
        at > 0 && (at < NAMED || beaconBy(claim, $claimMarks.value, now)),
    ),
  );
  const more = $derived(clocks.length - 1 - rest.length);

  colonyProjects.hydrate();
  /** Not once its day has passed: then it is finished, or the claim is lost. */
  const planned = ({ claim, clock }: { claim: HaulClaim; clock: Clock }) =>
    clock.daysLeft < 0
      ? null
      : plannedFirstPort($colonyProjects.value.state.projects, claim);
  /** Haul, on that planned build; and it counts there from now on. */
  const shopHref = (claim: HaulClaim, step: string) =>
    resolve(
      `/build/haul?system=${claim.system_id64}&step=${encodeURIComponent(step)}` as '/build/haul',
    );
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
  title={first.clock.daysLeft < 0
    ? 'The first port was due'
    : 'Finish the first port, or lose the claim'}
  href={resolve('/build')}
  {dial}
  class={isLate(first.clock) ? 'claim-late' : undefined}
  data-testid="now-claims"
>
  <NowSystem name={claimName(first.claim)} />
  <BeaconBy claim={first.claim} {now} />
  <p class="by">
    {first.clock.daysLeft < 0 ? 'Was due' : 'By'}
    <Term label={byWhen(first.clock)} help={whoseCount(first.clock)} />
  </p>
  {@const port = planned(first)}
  {#if port !== null}
    <div>
      <Key
        href={shopHref(first.claim, port)}
        onclick={() => void countPlanned([port], true)}
        data-testid="now-shop-first-port"
      >
        {#snippet icon()}<ShoppingCart size={17} aria-hidden="true" />{/snippet}
        Shop for the first port</Key
      >
    </div>
  {/if}
  {#each rest as { claim, clock } (claim.system_id64)}
    {@const step = planned({ claim, clock })}
    <p class:late={isLate(clock)}>
      {claimName(claim)}: {timeLeft(clock) || `was due ${byWhen(clock)}`}
      {#if step !== null}<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved above --><a
          href={shopHref(claim, step)}
          aria-label={`Shop for the first port of ${claimName(claim)}`}
          onclick={() => void countPlanned([step], true)}>Shop</a
        >{/if}
    </p>
    <BeaconBy {claim} {now} />
  {/each}
  {#if more > 0}<p>and {more} more</p>{/if}
</NowTile>

<style>
  .by {
    font-size: 0.95rem;
  }
  p a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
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
