<script lang="ts">
  // One press in the box that says where a claim is bought: that station and
  // then the system are the next two stops in EDMC. Nothing where stops cannot
  // be sent (signed out, or the site has no place for them yet).
  import { Check, Route } from '@lucide/svelte';
  import type { ClaimSeller } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import type { Id64 } from '$lib/domain/id64';
  import { createMyRoute } from '$lib/features/route/my-route.svelte';
  import {
    asNextStops,
    claimStops,
    onTheWay,
    whatOfTheRest,
  } from './go-and-claim';

  let {
    system,
    name,
    seller,
  }: {
    /** The system to be claimed. */
    system: Id64;
    name: string;
    seller: ClaimSeller;
  } = $props();

  const route = createMyRoute();
  const stops = $derived(claimStops(seller, system, name));
  const whom = $derived(route.theirs());
  const before = $derived(route.before(whom));
  const next = $derived(asNextStops(before, stops));
  const rest = $derived(whatOfTheRest(before, next.replaces));
  /** Said where there are two of them. */
  const who = $derived(
    route.commanders.length > 1
      ? route.commanders.find((one) => one.journal_fid === whom)?.commander_name
      : undefined,
  );
  const forWhom = $derived(who ? ` for ${who}` : '');

  function send(event: MouseEvent): void {
    // On a card that opens something else when it is pressed.
    event.stopPropagation();
    void route.send(next.stops, {
      kind: 'trip',
      done: next.done,
      ...(whom ? { commander: whom } : {}),
    });
  }
</script>

{#if route.ready}
  {@const sent = onTheWay(before, stops)}
  <span class="go" data-go-and-claim={sent ? 'sent' : 'open'}>
    {#if sent}
      <span class="sent" role="status"
        ><Check aria-hidden="true" size={15} />Next in EDMC{forWhom}</span
      >
    {:else}
      <Key
        disabled={route.busy}
        aria-label={`Go and claim it${forWhom}: ${name}`}
        onclick={send}
        >{#snippet icon()}<Route aria-hidden="true" size={15} />{/snippet}Go and
        claim it</Key
      >
      <span class="quiet"
        >Two stops in EDMC{forWhom}: the station, then this system. {rest}</span
      >
    {/if}
    {#if route.problem}<span role="alert">{route.problem}</span>{/if}
  </span>
{/if}

<style>
  .go {
    display: grid;
    justify-items: start;
    gap: 0.25rem;
    margin-block: 0.45rem;
  }
  .sent {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 2.25rem;
    color: var(--ok);
    font-weight: 650;
  }
  .quiet {
    color: var(--text-muted);
    font-size: 0.8rem;
  }
</style>
