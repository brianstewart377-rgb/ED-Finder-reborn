<script lang="ts">
  // The stops of an answer: what to buy at each, and the button that sends
  // them to EDMC. In Where to buy, and for each load of a carrier.
  import type { Snippet } from 'svelte';
  import type { HaulBuild, MyRoute, RouteStop } from '$lib/api/client';
  import CopyText from '$lib/components/CopyText.svelte';
  import Badge from '$lib/components/kit/Badge.svelte';
  import SoldOut from '$lib/features/route/SoldOut.svelte';
  import ToEdmc from '$lib/features/route/ToEdmc.svelte';
  import {
    bringHere,
    createMyRoute,
    isCarrier,
    stopsOf,
  } from '$lib/features/route/my-route.svelte';
  import { thisMinute } from '$lib/words/this-minute';
  import { isThisList, stillNeeded } from './bring-to';
  import { jumpLine } from './carrier-where';
  import GoodsToBuy from './GoodsToBuy.svelte';
  import type { InOrder } from './in-order';
  import LongFlight from './LongFlight.svelte';
  import OwnPort from './OwnPort.svelte';
  import { legText, stationAge, stationPlace } from './station-words';
  import TellOthers from './TellOthers.svelte';

  let {
    flown,
    commander = null,
    stale = false,
    tell = null,
    endFor,
    onend,
    quiet = false,
    beside,
  }: {
    /** The answer with its stops in the order they are flown in, and where that
     * ends: at a carrier, or at the building sites. */
    flown: InOrder;
    /** By name, whose carrier they are for: they go to nobody else. */
    commander?: string | null;
    /** What is needed has changed since: they are not to be sent. */
    stale?: boolean;
    /** The one shared build they are for: once they are sent, the others can
     * be told that the member is bringing it. */
    tell?: { build: HaulBuild; ontold: () => void | Promise<void> } | null;
    /** Where the same stops end for another commander, who has a carrier of their
     * own. */
    endFor?: (
      fid: string,
    ) => Readonly<{ bringTo: readonly RouteStop[]; name: string | null }>;
    /** They pick the building site as its end, or their carrier. */
    onend?: (atSite: boolean) => void;
    /** No key of its own while they have not been sent: another one sends them. */
    quiet?: boolean;
    /** Under the keys, until the first stop is behind them. */
    beside?: Snippet;
  } = $props();

  // The stops as they would be sent to EDMC, and whether they are the ones
  // that were.
  const route = createMyRoute();
  const { answer, bringTo, sites, legs, words, carrier, whose, why, choice } =
    $derived(flown);
  const toSend = $derived(stopsOf(answer, bringTo));
  const part = (one: MyRoute) => stillNeeded(one, sites);
  const isSame = (one: MyRoute) => isThisList(one, answer, bringTo, sites);
  /** Where it ends for that one, where it is not where this list does. */
  const endsAt = (fid: string): string | null => {
    const end = endFor?.(fid);
    return end && end.bringTo[0]?.market_id !== bringTo[0]?.market_id
      ? end.name
      : null;
  };
  /** When the carrier they end at leaves, if it is about to. */
  const jump = $derived(carrier && jumpLine(carrier, thisMinute().valueOf()));
  const whom = $derived(
    route.commanders.find((one) => one.commander_name === commander)
      ?.journal_fid,
  );
  // With two commanders they can be with both: the badges are of the one they
  // are for or who is picked, or else of whom they were sent to last.
  const sent = $derived.by(() => {
    const fid = whom ?? route.chosen?.journal_fid;
    const same = route.routes
      .filter(
        (one) =>
          isSame(one) && (!whom || !one.commander || one.commander === whom),
      )
      .map(part);
    return same.find((one) => one.commander === fid) ?? same[0] ?? null;
  });
</script>

{#if sent || (!stale && !quiet)}
  <div class="to-edmc">
    <ToEdmc
      {route}
      stops={toSend}
      stopsFor={endFor && ((fid) => stopsOf(answer, endFor(fid).bringTo))}
      {endsAt}
      {part}
      {isSame}
      only={stale ? (sent?.commander ?? whom) : whom}
      note="One stop at a time, in EDMC and at the top of this page."
    />
    <!-- Also beside "Send to ... too", as long as nobody has set off. -->
    {#if !sent?.done}{@render beside?.()}{/if}
  </div>
{/if}
{#if tell && sent && !stale}
  <TellOthers build={tell.build} stops={answer.stops} ontold={tell.ontold} />
{/if}
{#if words || why}<p class="order" data-testid="haul-stops-order">
    {[words, why].filter(Boolean).join(' ')}
  </p>{/if}
{#if choice && onend}
  <div
    class="end"
    role="group"
    aria-label="Where it ends"
    data-testid="haul-end"
  >
    <span aria-hidden="true">Ends at</span>
    {#each [[choice.carrier, false], [choice.site, true]] as const as [name, atSite] (atSite)}
      <button
        type="button"
        class="secondary-button"
        aria-pressed={choice.atSite === atSite}
        onclick={() => onend(atSite)}>{name}</button
      >
    {/each}
  </div>
{/if}
<ol class="haul-stops" data-testid="haul-stops">
  {#each answer.stops as stop, index (stop.station.market_id)}
    <li>
      <div class="stop-head">
        <strong>{stop.station.station_name}</strong>
        {#if sent && index < sent.done}<Badge tone="good">Done</Badge>
        {:else if sent && index === sent.done}<Badge>Next</Badge>{/if}
        <OwnPort {answer} station={stop.station} />
        <span
          >{stop.station.system_name ??
            ''}{#if stop.station.system_name}<CopyText
              text={stop.station.system_name}
            />{/if}</span
        >
        <span>{stationPlace(stop.station, legs[index])}</span>
        <LongFlight ls={stop.station.distance_to_arrival_ls} />
        <small class:careful={stop.station.old}
          >{stationAge(stop.station)}</small
        >
      </div>
      {#if !sent || index >= sent.done}
        <SoldOut
          stop={toSend[index]}
          soldOut={route.soldOut}
          after={stop.station.market_updated_at}
        />
      {/if}
      <GoodsToBuy
        goods={stop.goods.map((good) => ({
          name: good.name ?? good.symbol,
          tonnes: good.tonnes,
          short: good.short,
        }))}
        label={`Buy at ${stop.station.station_name}`}
      />
    </li>
  {/each}
  {#each bringTo as one, index (one.market_id)}
    {@const at = answer.stops.length + index}
    {@const leg = legs[at]}
    <li data-testid="haul-bring-to">
      <div class="stop-head">
        <strong>{one.station}</strong>
        {#if sent && sent.stops.length > at}
          {#if at < sent.done}<Badge tone="good">Done</Badge>
          {:else if at === sent.done}<Badge>Next</Badge>{/if}
        {/if}
        <span>{one.system}<CopyText text={one.system} /></span>
        {#if leg}<span
            >{legText(leg)}{isCarrier(one) && carrier?.jump
              ? ' once it has jumped'
              : ''}</span
          >{/if}
      </div>
      {bringHere(one, whose)}{#if jump && isCarrier(one)}. {jump}{/if}
    </li>
  {/each}
</ol>

<style>
  .to-edmc {
    margin: 0.6rem 0 0.8rem;
  }
  .order {
    /* No "t" alone on a line of its own. */
    text-wrap: pretty;
    margin: 0 0 0.5rem;
    color: var(--text-muted);
    font-size: 0.9rem;
    line-height: 1.5;
  }
  .end {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 0.5rem;
    margin: 0 0 0.7rem;
    font-size: 0.9rem;
  }
  .end button {
    min-height: 2.25rem;
    margin: 0;
    padding: 0.3rem 0.8rem;
    font-size: 0.82rem;
  }
  .haul-stops {
    display: grid;
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    counter-reset: stop;
    list-style: none;
  }
  .haul-stops > li {
    position: relative;
    padding: 0.7rem 0.9rem 0.8rem 3.2rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--row-face);
    counter-increment: stop;
  }
  .haul-stops > li::before {
    content: counter(stop);
    position: absolute;
    top: 0.45rem;
    left: 1rem;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.8rem;
    font-weight: 700;
    line-height: 1.1;
  }
  .stop-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.1rem 0.75rem;
    margin-bottom: 0.3rem;
  }
  .stop-head strong {
    font-family: var(--font-hud);
    font-size: 1.1rem;
  }
  .stop-head > span:not([data-long-flight]) {
    color: var(--text-muted);
    font-size: 0.92rem;
  }
  .stop-head small {
    color: var(--text-muted);
    font-size: 0.82rem;
  }
  .stop-head small.careful {
    color: var(--warn);
  }
</style>
