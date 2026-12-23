<script lang="ts">
  // One press: this system is the next stop in EDMC. Nothing where stops
  // cannot be sent (signed out, or the site has no place for them yet).
  import { Check, Route } from '@lucide/svelte';
  import type { RouteStop } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import type { MyRouteState } from './my-route.svelte';
  import { asNextStop, isNextStop } from './next-stop';

  let {
    route,
    stop,
    commander,
  }: {
    route: MyRouteState;
    stop: RouteStop;
    /** Whose stop it is, by their Frontier ID; none for what all of the
     *  member's commanders have together. */
    commander?: string | null;
  } = $props();

  const whom = $derived(route.theirs(commander));
  const now = $derived(route.before(whom));
  const next = $derived(asNextStop(now, stop));
  /** Said where there are two of them. */
  const name = $derived(
    route.commanders.length > 1
      ? route.commanders.find((one) => one.journal_fid === whom)?.commander_name
      : undefined,
  );

  function send(): void {
    const { stops, done } = next;
    void route.send(stops, {
      kind: 'trip',
      done,
      ...(whom ? { commander: whom } : {}),
    });
  }
</script>

{#if route.ready}
  {#if isNextStop(now, stop)}
    <span class="is-next" role="status" data-next-in-edmc="yes"
      ><Check aria-hidden="true" size={15} />Next in EDMC{name
        ? ` for ${name}`
        : ''}</span
    >
  {:else}
    <Key
      disabled={route.busy}
      aria-label={`Next stop in EDMC${name ? ` for ${name}` : ''}: ${stop.system}`}
      title={next.replaces
        ? 'It takes the place of the stops you sent before.'
        : name && `For ${name}`}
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
