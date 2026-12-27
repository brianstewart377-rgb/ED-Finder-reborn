<script lang="ts">
  // The next target's large key on a phone. A name that is copied there is of no
  // use to the game on the PC, so it makes the target the next stop in EDMC; and
  // once it is, one press marks it done and sends the one after it. Where stops
  // cannot be sent it is the key the page has at a desk.
  import { Route } from '@lucide/svelte';
  import type { Snippet } from 'svelte';
  import type { RouteStop } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import { createMyRoute } from '$lib/features/route/my-route.svelte';
  import { asNextStop } from '$lib/features/route/next-stop';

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
    /** Marks this one done. */
    ondone: () => void;
    children: Snippet;
  } = $props();

  const route = createMyRoute();
  const whom = $derived(route.theirs(commander));
  const list = $derived(route.before(whom));
  /** It is in the trip as it was sent, with words of its own: a planet that was
   * marked since is still named there. */
  const inTrip = $derived(
    list?.kind === 'trip' &&
      list.stops[list.done]?.system_id64 === stop.system_id64
      ? list.stops[list.done]
      : null,
  );
  const isNext = $derived(inTrip !== null);
  /** The trip has a stop of its own after it, and that comes next: to sell, say. One
   * that was put into a trip from here is followed by the one after it here. */
  const goesOn = $derived.by(() => {
    const then = list?.stops[list.done + 1];
    return (
      inTrip !== null &&
      then !== undefined &&
      (!inTrip.put_in || then.system_id64 === after?.system_id64)
    );
  });
  /** EDMC has gone past it: they are there. One that is still to come in a trip
   * is not. */
  const behind = $derived(
    list?.kind === 'trip' &&
      list.stops
        .slice(0, list.done)
        .some((one) => one.system_id64 === stop.system_id64),
  );

  function goOn(): void {
    const following = after;
    const [now, theirs, on] = [list, isNext, goesOn];
    ondone();
    if (now && on) void route.moveTo(now, now.done + 1);
    else if (following) {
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
  {#if isNext || !behind}
    <NextInEdmc {route} stop={inTrip ?? stop} {commander} main />
  {/if}
  {#if isNext || behind}
    <Key
      kind="main"
      class="exo-go exo-go-on"
      disabled={route.busy}
      onclick={goOn}
      data-testid="exo-go-on"
      >{after || goesOn ? 'Done, send the next' : 'Done'}</Key
    >
  {:else}
    <Key onclick={ondone} data-testid="exo-done">Done</Key>
  {/if}
  {#if route.problem}<span class="problem" role="alert">{route.problem}</span
    >{/if}
{:else if route.asking}
  <!-- Which key it will be is not known yet: nothing changes under a thumb. -->
  <Key kind="main" class="exo-go exo-go-on" disabled
    >{#snippet icon()}<Route aria-hidden="true" size={18} />{/snippet}Next stop
    in EDMC</Key
  >
  <Key onclick={ondone} data-testid="exo-done">Done</Key>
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
