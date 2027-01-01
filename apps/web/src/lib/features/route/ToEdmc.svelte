<script lang="ts">
  // "Send to EDMC", for stops to buy at and for a trip: the key while they have
  // not been sent, and the place in the list once they have. With two
  // commanders each has a list of their own: they go to the one who is picked
  // for the whole site, and with All each has a key, whoever plays now or
  // played last first.
  import { tick, type Snippet } from 'svelte';
  import { Route as RouteIcon } from '@lucide/svelte';
  import type { HaulCommander, MyRoute, RouteStop } from '$lib/api/client';
  import type { RouteToSend } from '$lib/api/route';
  import Key from '$lib/components/kit/Key.svelte';
  import { placeOf, sameStops, type MyRouteState } from './my-route.svelte';
  import RouteKeys from './RouteKeys.svelte';
  import TripWaits from './TripWaits.svelte';

  let {
    route,
    stops,
    kind = 'buying',
    note,
    only,
    without = [],
    part = (one) => one,
    isSame = (one) => sameStops(part(one), stops),
    stopsFor = () => stops,
    endsAt = () => null,
    again = () => null,
    also,
    more,
    onsent,
  }: {
    route: MyRouteState;
    /** As they are now. */
    stops: RouteStop[];
    kind?: MyRoute['kind'];
    /** What comes of it, said while it takes the place of nothing. */
    note: string;
    /** The commander these are for, by their Frontier ID: nobody is asked for,
     *  and the other one's list is none of these stops' business. */
    only?: string;
    /** The commanders who have them already in another way: a trip that waits.
     *  Null for a list of which it is not said whose it is. */
    without?: readonly (string | null)[];
    /** What of a list are these stops, where another page has put one of its
     *  own among them. */
    part?: (route: MyRoute) => MyRoute;
    /** Whether a list is these stops. */
    isSame?: (route: MyRoute) => boolean;
    /** The same for one of two commanders, by their Frontier ID, where it does not
     *  end at the same place for both; and where it ends for them, in words. */
    stopsFor?: (commander: string) => RouteStop[];
    endsAt?: (commander: string) => string | null;
    /** What a list that has them as they were before a change is sent as now;
     *  null for any other list. */
    again?: (route: MyRoute) => { stops: RouteStop[]; done: number } | null;
    /** Under the key, while there is somebody who does not have them: with
     *  those they would go to, or more than one while it is not known whom. */
    also?: Snippet<[whom: readonly HaulCommander[]]>;
    /** What goes with them the first time, and not with a change to them. */
    more?: () => Partial<RouteToSend>;
    onsent?: () => void;
  } = $props();

  let asking = $state(false);
  let whom = $state<HTMLElement>();

  const lists = $derived(
    route.routes.filter(
      (one) =>
        !without.includes(one.commander ?? null) &&
        (!only || !one.commander || one.commander === only),
    ),
  );
  const sent = $derived(lists.filter(isSame));
  const changed = $derived(
    lists.filter((one) => !sent.includes(one) && again(one) !== null),
  );
  const two = $derived(!only && route.commanders.length > 1);
  /** Those who do not have them, where there are two to choose from. */
  const others = $derived(
    two && !without.includes(null) && !sent.some((one) => !one.commander)
      ? route.commanders.filter(
          ({ journal_fid }) =>
            !without.includes(journal_fid) &&
            ![...sent, ...changed].some((one) => one.commander === journal_fid),
        )
      : [],
  );
  const chosen = $derived(only ?? route.chosen?.journal_fid);

  /** What EDMC shows next, in a list these stops are in: one of them, or first
   *  one of another page's. */
  function next(route: MyRoute): string {
    const { done, stops: list } = part(route);
    const now = route.stops.at(route.done);
    const first = now && !list.includes(now) ? now.system : null;
    if (done < list.length) {
      const here = `stop ${done + 1} of ${list.length}`;
      return first ? `${first} is next, then ${here}.` : `${here} is next.`;
    }
    if (first) return `${first} is next.`;
    return list.length === 1 ? 'the stop is done.' : 'all done.';
  }

  /** `of`: the list that has them as they were. */
  async function send(commander?: string, of?: MyRoute): Promise<void> {
    asking = false;
    const now = of ? again(of) : null;
    await route.send(now?.stops ?? (commander ? stopsFor(commander) : stops), {
      kind,
      done: now?.done ?? 0,
      commander,
      ...(of ? {} : more?.()),
    });
    onsent?.();
  }

  const place = (commander: string | null) => {
    const before = route.before(commander);
    const waits = kind === 'buying' && before?.kind === 'trip' && before.waits;
    // One list waits for each commander: what waits now makes room for it.
    const goes = waits || kind === 'trip';
    return placeOf(
      before,
      waits,
      goes && before ? route.waitsBehind(before) : null,
    );
  };

  /** What to know before it is sent to one of two: what it takes the place of, and
   *  where it ends for them. */
  const about = (commander: string, otherwise: string): string => {
    const end = endsAt(commander);
    return [place(commander) ?? otherwise, end && `Ends at ${end}.`]
      .filter(Boolean)
      .join(' ');
  };

  async function ask(): Promise<void> {
    asking = !asking;
    await tick();
    if (asking) whom?.querySelector('button')?.focus({ preventScroll: true });
  }

  function keydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    asking = false;
  }
</script>

{#snippet choose()}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="whom" bind:this={whom} onkeydown={keydown}>
    <p id="edmc-whom">For whom?</p>
    <ul aria-labelledby="edmc-whom">
      {#each others as one (one.journal_fid)}
        {@const instead = about(one.journal_fid, '')}
        <li>
          <Key
            disabled={route.busy}
            onclick={() => void send(one.journal_fid)}
            data-testid="edmc-another">{one.commander_name}</Key
          >
          {#if instead}<small>{instead}</small>{/if}
        </li>
      {/each}
    </ul>
  </div>
{/snippet}

{#if route.ready}
  <div class="to-edmc" data-to-edmc>
    {#each sent as one (one.route_id)}
      <div class="line" data-testid="edmc-sent">
        <p role="status">{route.whose(one) ?? 'In EDMC'}: {next(one)}</p>
        <RouteKeys {route} of={one} />
        <TripWaits {route} of={one} />
      </div>
    {/each}
    {#each changed as one (one.route_id)}
      {@const whose = route.whose(one)}
      <div class="line">
        <Key
          kind="main"
          disabled={route.busy}
          onclick={() => void send(one.commander ?? undefined, one)}
          data-testid="edmc-send">Send the changes to EDMC</Key
        >
        <small
          >{whose ? `For ${whose}. ` : ''}You changed it since you sent it.</small
        >
      </div>
    {/each}
    {#if sent.length + changed.length + without.length > 0}
      {#each others as one (one.journal_fid)}
        <div class="line">
          <Key
            disabled={route.busy}
            onclick={() => void send(one.journal_fid)}
            data-testid="edmc-too">Send to {one.commander_name} too</Key
          >
          <small>{about(one.journal_fid, '')}</small>
        </div>
      {/each}
      {#if others.length}{@render also?.(others)}{/if}
    {:else if two && !chosen}
      {#each others as one, at (one.journal_fid)}
        <div class="line">
          <Key
            kind={at === 0 ? 'main' : 'quiet'}
            disabled={route.busy}
            onclick={() => void send(one.journal_fid)}
            data-testid="edmc-for"
          >
            {#snippet icon()}<RouteIcon
                size={18}
                aria-hidden="true"
              />{/snippet}
            Send to {one.commander_name}
          </Key>
          <small>{about(one.journal_fid, at === 0 ? note : '')}</small>
        </div>
      {/each}
      {@render also?.(route.commanders)}
    {:else}
      <div class="line">
        <Key
          kind="main"
          disabled={route.busy}
          onclick={() => void send(chosen)}
          data-testid="edmc-send"
        >
          {#snippet icon()}<RouteIcon size={18} aria-hidden="true" />{/snippet}
          Send to EDMC
        </Key>
        {#if !asking}
          <small
            >{#if two && route.chosen}For {route.chosen.commander_name}.
              <button type="button" onclick={() => void ask()}
                >For another commander</button
              >{/if}
            {place(chosen ?? null) ?? note}</small
          >
        {/if}
      </div>
      {@render also?.(
        chosen && !asking
          ? route.commanders.filter((one) => one.journal_fid === chosen)
          : route.commanders,
      )}
      {#if asking}{@render choose()}{/if}
    {/if}
    <TripWaits {route} />
    {#if route.problem && !sent.length}<p role="alert">{route.problem}</p>{/if}
  </div>
{/if}

<style>
  .to-edmc {
    display: grid;
    gap: 0.6rem;
    min-width: 0;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.9rem;
  }
  p {
    margin: 0;
    font-size: 0.9rem;
    line-height: 1.5;
  }
  small {
    flex: 1 1 12rem;
    color: var(--text-muted);
    font-size: 0.82rem;
    line-height: 1.5;
  }
  small:empty {
    display: none;
  }
  .line button:not(:global(.kit-key)) {
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  .whom {
    display: grid;
    gap: 0.5rem;
    padding: 0.7rem 0.8rem 0.8rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--well-face);
  }
  ul {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.8rem;
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
