<script lang="ts">
  // The next target's large key on a phone. A name that is copied there is of no
  // use to the game on the PC, so it makes the target the next stop in EDMC; and
  // once it is, one press marks it done and sends the one after it. Where stops
  // cannot be sent it is the key the page has at a desk.
  import type { Snippet } from 'svelte';
  import type { RouteStop } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import { createMyRoute } from '$lib/features/route/my-route.svelte';
  import { asNextStop, isNextStop } from '$lib/features/route/next-stop';

  let {
    stop,
    after,
    commander,
    ondone,
    children,
  }: {
    stop: RouteStop;
    /** The one that comes next once this one is done. */
    after: RouteStop | null;
    /** Whose list it is, by their Frontier ID. */
    commander: string | null;
    /** Marks this one done; `sent`: the one after it is on its way to EDMC. */
    ondone: (sent: boolean) => void;
    children: Snippet;
  } = $props();

  const route = createMyRoute();
  const whom = $derived(route.theirs(commander));
  const list = $derived(route.before(whom));
  const isNext = $derived(isNextStop(list, stop));
  /** It was sent, and EDMC has gone past it: they are there. */
  const wasSent = $derived(
    list?.kind === 'trip' &&
      list.stops.some(
        (one) =>
          one.system_id64 === stop.system_id64 && one.words === stop.words,
      ),
  );

  function goOn(): void {
    const following = after;
    const [now, theirs] = [list, isNext];
    ondone(following !== null);
    if (following) {
      // This one is behind them, and what is left of a trip comes after both.
      const { stops, done } = asNextStop(
        now && theirs ? { ...now, done: now.done + 1 } : now,
        following,
      );
      void route.send(stops, {
        kind: 'trip',
        done,
        ...(whom ? { commander: whom } : {}),
      });
    } else if (now && theirs) void route.moveTo(now, now.done + 1);
  }
</script>

{#if route.ready}
  {#if isNext || !wasSent}
    <NextInEdmc {route} {stop} {commander} main />
  {/if}
  {#if wasSent}
    <Key
      kind="main"
      class="exo-go exo-go-on"
      disabled={route.busy}
      onclick={goOn}
      data-testid="exo-go-on">{after ? 'Done, send the next' : 'Done'}</Key
    >
  {:else}
    <Key onclick={() => ondone(false)} data-testid="exo-done">Done</Key>
  {/if}
  {#if route.problem}<span class="problem" role="alert">{route.problem}</span
    >{/if}
{:else}
  {@render children()}
{/if}

<style>
  :global(.kit-key.exo-go-on) {
    flex: 1 1 100%;
  }
  .problem {
    flex-basis: 100%;
  }
</style>
