<script lang="ts">
  // Next, Back and Take it off, for the stops sent to EDMC.
  import Key from '$lib/components/kit/Key.svelte';
  import type { MyRoute } from '$lib/api/client';
  import type { MyRouteState } from './my-route.svelte';

  let {
    route,
    of,
    main = false,
    off = true,
  }: {
    route: MyRouteState;
    /** Which list they are for. */
    of: MyRoute;
    main?: boolean;
    /** With the key that takes the stops off. */
    off?: boolean;
  } = $props();

  const done = $derived(of.done);
  const left = $derived(of.stops.length - done);
  /** Whose, for a screen reader, where there are two lists. */
  const whose = $derived(route.whose(of));
  const label = (words: string) => (whose ? `${words}: ${whose}` : undefined);
</script>

<div class="route-keys">
  {#if left > 0}
    <Key
      kind={main ? 'main' : 'quiet'}
      disabled={route.busy}
      aria-label={label(left === 1 ? 'Done' : 'Next stop')}
      onclick={() => void route.moveTo(of, done + 1)}
      data-testid="route-next">{left === 1 ? 'Done' : 'Next stop'}</Key
    >
  {/if}
  {#if done > 0}
    <Key
      disabled={route.busy}
      aria-label={label('Back')}
      onclick={() => void route.moveTo(of, done - 1)}
      data-testid="route-back">Back</Key
    >
  {/if}
  {#if off}
    <Key
      disabled={route.busy}
      aria-label={label('Take it off')}
      onclick={() => void route.takeOff(of)}
      data-testid="route-off">Take it off</Key
    >
  {/if}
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
