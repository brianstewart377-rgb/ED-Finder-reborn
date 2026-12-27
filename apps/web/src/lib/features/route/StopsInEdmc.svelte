<script lang="ts">
  // One press, and several stops are the next ones in EDMC, in their order: the
  // key with what they are under it. Nothing where stops cannot be sent (signed
  // out, or the site has no place for them yet).
  import { Check, Route } from '@lucide/svelte';
  import type { RouteStop } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import { createMyRoute } from './my-route.svelte';
  import { areNext, asNextStops, whatOfTheRest } from './next-stop';

  let {
    stops,
    words,
    about,
    what,
    commander,
  }: {
    stops: readonly RouteStop[];
    /** On the key: "Go and claim it". */
    words: string;
    /** What it is about, where the page has several: the system's name. */
    about: string;
    /** "the station, then this system". */
    what: string;
    /** Whose they are, by their Frontier ID or by name; else the one who is
     *  picked, or who flew last. */
    commander?: string | null;
  } = $props();

  const route = createMyRoute();
  const whom = $derived(
    route.theirs(
      route.commanders.find((one) => one.commander_name === commander)
        ?.journal_fid ?? commander,
    ),
  );
  const before = $derived(route.before(whom));
  const next = $derived(asNextStops(before, stops));
  const rest = $derived(whatOfTheRest(before));
  const count = $derived(['One stop', 'Two stops'][stops.length - 1]);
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

{#if route.ready && stops.length}
  {@const sent = areNext(before, stops)}
  <span class="go" data-stops-in-edmc={sent ? 'sent' : 'open'}>
    {#if sent}
      <span class="sent" role="status"
        ><Check aria-hidden="true" size={15} />Next in EDMC{forWhom}</span
      >
    {:else}
      <Key
        disabled={route.busy}
        aria-label={`${words}${forWhom}: ${about}`}
        onclick={send}
        >{#snippet icon()}<Route
            aria-hidden="true"
            size={15}
          />{/snippet}{words}</Key
      >
      <span class="quiet"
        >{count ?? `${stops.length} stops`} in EDMC{forWhom}: {what}. {rest}</span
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
