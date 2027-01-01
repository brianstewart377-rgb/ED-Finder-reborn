<script lang="ts">
  // One press, and several stops are the next ones in EDMC, in their order: the
  // key with what they are under it. Nothing where stops cannot be sent (signed
  // out, or the site has no place for them yet).
  import { Check, Route } from '@lucide/svelte';
  import type { RouteStop } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import { createMyRoute } from './my-route.svelte';
  import {
    areNext,
    asNextStops,
    isNextStop,
    whatOfTheRest,
    without,
  } from './next-stop';

  let {
    stops,
    words,
    about,
    what,
    commander,
    goes = () => false,
    many = false,
    brief = false,
    main = false,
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
    /** Which stops still ahead these take the place of: asked of each, with the
     *  one after it. */
    goes?: Parameters<typeof without>[1];
    /** One of many ways to the last of them: nothing once the first of these is
     *  behind them, for the others end there too. */
    many?: boolean;
    /** A few small words, and no key. */
    brief?: boolean;
    /** What there is to do where it stands. */
    main?: boolean;
  } = $props();

  const route = createMyRoute();
  const whom = $derived(
    route.theirs(
      route.commanders.find((one) => one.commander_name === commander)
        ?.journal_fid ?? commander,
    ),
  );
  const before = $derived(route.before(whom));
  const left = $derived(without(before, goes));
  const next = $derived(asNextStops(left, stops));
  /** A trip that is nothing but these goes nowhere after them. */
  const goesOn = $derived(
    left?.kind !== 'trip' ||
      left.stops
        .slice(left.done)
        .some(
          (one) => !stops.some((stop) => stop.system_id64 === one.system_id64),
        ),
  );
  const rest = $derived(goesOn ? whatOfTheRest(left) : null);
  const sent = $derived(
    many
      ? stops.length > 0 && isNextStop(before, stops[0])
      : areNext(before, stops),
  );
  const over = $derived(many && !sent && areNext(before, stops));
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

{#if route.ready && stops.length && !over}
  {#if sent && brief}
    <span class="sent small" role="status"
      ><Check aria-hidden="true" size={14} />Next in EDMC{forWhom}</span
    >
  {:else if brief}
    <button
      type="button"
      class="small"
      disabled={route.busy}
      aria-label={`${words}${forWhom}: ${about}`}
      title={[`In EDMC${forWhom}: ${what}.`, rest].filter(Boolean).join(' ')}
      onclick={send}>{words}</button
    >
  {:else}
    <span class="go" data-stops-in-edmc={sent ? 'sent' : 'open'}>
      {#if sent}
        <span class="sent" role="status"
          ><Check aria-hidden="true" size={15} />Next in EDMC{forWhom}</span
        >
      {:else}
        <Key
          kind={main ? 'main' : 'quiet'}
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
  .small {
    justify-self: start;
    min-height: 1.75rem;
    font-size: 0.82rem;
  }
  button.small {
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font-family: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  button.small:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
