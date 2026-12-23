<script lang="ts">
  // Next, Back and Take it off, for the stops sent to EDMC.
  import Key from '$lib/components/kit/Key.svelte';
  import type { MyRouteState } from './my-route.svelte';

  let { route, main = false }: { route: MyRouteState; main?: boolean } =
    $props();

  const done = $derived(route.now?.done ?? 0);
  const left = $derived((route.now?.stops.length ?? 0) - done);
</script>

<div class="route-keys">
  {#if left > 0}
    <Key
      kind={main ? 'main' : 'quiet'}
      disabled={route.busy}
      onclick={() => void route.moveTo(done + 1)}
      data-testid="route-next">{left === 1 ? 'Done' : 'Next stop'}</Key
    >
  {/if}
  {#if done > 0}
    <Key
      disabled={route.busy}
      onclick={() => void route.moveTo(done - 1)}
      data-testid="route-back">Back</Key
    >
  {/if}
  <Key
    disabled={route.busy}
    onclick={() => void route.takeOff()}
    data-testid="route-off">Take it off</Key
  >
</div>
{#if route.problem}<p role="alert" class="problem">{route.problem}</p>{/if}

<style>
  .route-keys {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .problem {
    margin: 0.5rem 0 0;
    color: var(--danger);
  }
</style>
