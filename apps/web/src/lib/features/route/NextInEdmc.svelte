<script lang="ts">
  // One press: this system is the next stop in EDMC. Nothing where stops
  // cannot be sent (signed out, or the site has no place for them yet).
  import { Check, Route } from '@lucide/svelte';
  import type { RouteStop } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import type { MyRouteState } from './my-route.svelte';
  import { asNextStop, isNextStop } from './next-stop';

  let { route, stop }: { route: MyRouteState; stop: RouteStop } = $props();

  const next = $derived(asNextStop(route.now, stop));

  function send(): void {
    const { stops, done } = next;
    void route.send(stops, { kind: 'trip', done });
  }
</script>

{#if route.ready}
  {#if isNextStop(route.now, stop)}
    <span class="is-next" role="status" data-next-in-edmc="yes"
      ><Check aria-hidden="true" size={15} />Next in EDMC</span
    >
  {:else}
    <Key
      disabled={route.busy}
      aria-label={`Next stop in EDMC: ${stop.system}`}
      title={next.replaces
        ? 'It takes the place of the stops you sent before.'
        : undefined}
      onclick={send}
      data-next-in-edmc="no"
      >{#snippet icon()}<Route aria-hidden="true" size={15} />{/snippet}Next
      stop in EDMC</Key
    >
  {/if}
{/if}

<style>
  .is-next {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 2.25rem;
    color: var(--ok);
    font-size: 0.85rem;
    font-weight: 650;
  }
</style>
