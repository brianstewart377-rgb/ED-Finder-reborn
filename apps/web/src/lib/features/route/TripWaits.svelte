<script lang="ts">
  // Beside stops that took the place of a trip, or of a shopping list: how far
  // that is, that it comes back by itself, and the key that brings it back now.
  // And once it is back, one line that says so.
  import type { MyRoute } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import { whatWaits, type MyRouteState } from './my-route.svelte';

  let { route, of }: { route: MyRouteState; of?: MyRoute } = $props();
  const waiting = $derived(of ? route.waitsBehind(of) : null);
</script>

{#if of && waiting}
  <div class="waits" data-testid="trip-waits">
    <p>
      {whatWaits(waiting)} waits at stop {waiting.done + 1} of {waiting.stops}.
      It is back once {of.stops.length - of.done === 1
        ? 'this is'
        : 'these are'} done.
    </p>
    <Key
      disabled={route.busy}
      onclick={() => void route.takeOff(of)}
      data-testid="trip-back"
      >Back to your {waiting.kind === 'buying' ? 'shopping' : 'trip'} now</Key
    >
  </div>
{:else if !of && route.cameBack}
  <p role="status" class="back" data-testid="trip-came-back">
    {route.cameBack}
  </p>
{/if}

<style>
  .waits {
    display: flex;
    flex: 1 0 100%;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 0.9rem;
  }
  p {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.9rem;
    line-height: 1.5;
  }
  .back {
    margin-block: 0.2rem 0.8rem;
    color: var(--text);
    font-weight: 600;
  }
</style>
