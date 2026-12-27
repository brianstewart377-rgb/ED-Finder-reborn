<script lang="ts">
  // One press: this system is the next stop in EDMC, on the PC the game runs on,
  // whatever the member holds in their hand. Nothing where stops cannot be sent
  // (signed out, or the site has no place for them yet).
  //
  //   <NextInEdmc {stop} />          beside other keys
  //   <NextInEdmc {stop} main />     what the page is for: on a phone, where a
  //                                  copied name is no use, it is the large key
  import { Check, Route } from '@lucide/svelte';
  import { tick } from 'svelte';
  import type { RouteStop } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import { createMyRoute, type MyRouteState } from './my-route.svelte';
  import { asNextStop, isNextStop, ofTheShopping, putNext } from './next-stop';

  let {
    route: given,
    stop,
    commander,
    main = false,
    small = false,
    brief = false,
    over = 0,
  }: {
    /** The page's own, where it shows the stops, or has several of these and
     *  says itself what went wrong. */
    route?: MyRouteState;
    /** The system, and in `words` what to do there: EDMC shows them. */
    stop: RouteStop;
    /** Whose stop it is, by their Frontier ID; none for what all of the
     *  member's commanders have together. */
    commander?: string | null;
    main?: boolean;
    /** Words that are pressed, and no key: in a sentence, or on each row of a
     *  long table. What went wrong is said beside them, wherever the page says
     *  it. */
    small?: boolean;
    /** In a full row of keys: what is said once it is sent is no wider than
     *  the key was, so that the row stays where it is. Whose it is, and when it
     *  is there, are in the hint. */
    brief?: boolean;
    /** How many of the trip's next stops are done with (`putNext`). */
    over?: number;
  } = $props();

  const own = createMyRoute();
  const route = $derived(given ?? own);
  const whom = $derived(route.theirs(commander));
  const now = $derived(route.before(whom));
  /** Said where there are two of them. */
  const name = $derived(
    route.commanders.length > 1
      ? route.commanders.find((one) => one.journal_fid === whom)?.commander_name
      : undefined,
  );
  const forWhom = $derived(name ? ` for ${name}` : '');
  const which = $derived(`${stop.system_id64} ${stop.words ?? ''}`);
  const SOON = 'It is there within a minute.';
  /** What was pressed here just now, and what of it did not work. */
  let pressed = $state<string | null>(null);
  let failed = $state<string | null>(null);
  /** A shopping list would go for good: that is asked first. */
  let asking = $state<string | null>(null);
  let box = $state<HTMLElement>();

  let phone = $state(false);
  // It matters only where it is what the page is for.
  $effect(() => {
    if (!main) return;
    const query = window.matchMedia?.('(max-width: 40rem)');
    if (!query) return;
    const look = () => (phone = query.matches);
    look();
    query.addEventListener('change', look);
    return () => query.removeEventListener('change', look);
  });

  async function press(event: MouseEvent): Promise<void> {
    // On a card that opens something else when it is pressed.
    event.stopPropagation();
    if (!asNextStop(now, stop).replaces) {
      void send();
      return;
    }
    asking = which;
    await tick();
    // The safe answer is the one under the member's hand.
    box?.querySelector<HTMLElement>('[data-leave]')?.focus();
  }
  async function send(event?: MouseEvent): Promise<void> {
    event?.stopPropagation();
    asking = null;
    pressed = which;
    await putNext(route, whom, stop, over);
    failed = route.problem ? pressed : null;
  }
  async function leave(event: MouseEvent): Promise<void> {
    event.stopPropagation();
    asking = null;
    await tick();
    box?.querySelector('button')?.focus();
  }
</script>

{#if route.ready}
  <span
    class="next-in-edmc"
    class:large={main && phone}
    bind:this={box}
    data-next-in-edmc={isNextStop(now, stop) ? 'yes' : 'no'}
  >
    {#if isNextStop(now, stop)}
      {#if brief}
        {@const more = [name && `For ${name}.`, pressed === which && SOON]
          .filter(Boolean)
          .join(' ')}
        <span class="is-next" role="status" title={more || undefined}
          ><Check aria-hidden="true" size={15} /><span>Next in EDMC</span>
          {#if more}<span class="unseen">{more}</span>{/if}</span
        >
      {:else}
        <span class="is-next" role="status"
          ><Check aria-hidden="true" size={15} /><span
            >Next in EDMC{forWhom}</span
          >
          {#if pressed === which}<span class="quiet">{SOON}</span>{/if}</span
        >
      {/if}
    {:else if asking === which}
      <span class="ask" role="group" aria-label={`${stop.system} in EDMC`}>
        <span>{ofTheShopping(now)}</span>
        <Key disabled={route.busy} onclick={send}>Send it</Key>
        <Key onclick={leave} data-leave>Leave it</Key>
      </span>
    {:else if small}
      <button
        type="button"
        class="small"
        disabled={route.busy}
        aria-label={`Next stop in EDMC${forWhom}: ${stop.system}`}
        title={[stop.words, name && `For ${name}`, ofTheShopping(now)]
          .filter(Boolean)
          .join('. ')}
        onclick={press}>Next stop in EDMC</button
      >
    {:else}
      <Key
        kind={main && phone ? 'main' : 'quiet'}
        disabled={route.busy}
        aria-label={`Next stop in EDMC${forWhom}: ${stop.system}`}
        title={ofTheShopping(now) ?? (name && `For ${name}`)}
        onclick={press}
        >{#snippet icon()}<Route
            aria-hidden="true"
            size={main && phone ? 18 : 15}
          />{/snippet}Next stop in EDMC</Key
      >
    {/if}
    {#if (small || !given) && failed === which && route.problem}
      <span class="problem" role="alert">{route.problem}</span>
    {/if}
  </span>
{/if}

<style>
  .next-in-edmc,
  .ask {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 0.6rem;
    max-width: 100%;
  }
  /* The whole width, for a thumb. */
  .large {
    display: flex;
    flex: 1 1 100%;
  }
  .large > :global(.kit-key) {
    flex: 1 1 auto;
    min-height: 3rem;
  }
  .is-next {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 0.35rem;
    min-height: 2.25rem;
    color: var(--ok);
    font-size: 0.85rem;
    font-weight: 650;
    line-height: 1.4;
  }
  /* A screen reader says it; the hint shows it. */
  .unseen {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .quiet {
    color: var(--text-muted);
    font-weight: 400;
  }
  .is-next > :global(svg) {
    flex: none;
  }
  .small {
    min-height: 1.5rem;
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    text-align: left;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  .small:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .ask,
  .problem {
    font-size: 0.85rem;
    line-height: 1.4;
  }
</style>
