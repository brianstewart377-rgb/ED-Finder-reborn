<script lang="ts">
  // The small card about the system picked on the map: what it is, how far,
  // and where to go from it. It lies over the map's corner.
  import { figureTo } from '$lib/words/figures';
  import type { Snippet } from 'svelte';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { X } from '@lucide/svelte';
  import type { SystemNote } from '$lib/api/client';
  import CopyText from '$lib/components/CopyText.svelte';
  import { createOnPhone } from '$lib/components/kit/on-phone.svelte';
  import type { ClaimLine } from '$lib/features/claims/can-claim';
  import CanClaim from '$lib/features/claims/CanClaim.svelte';
  import type { ExploreAnchor } from '$lib/features/explore/navigation';
  import GoodsToBuy from '$lib/features/haul/GoodsToBuy.svelte';
  import { fromArrival, padText } from '$lib/features/haul/haul';
  import LongFlight from '$lib/features/haul/LongFlight.svelte';
  import NoteMark from '$lib/features/notes/NoteMark.svelte';
  import { starGroup, type MapSystem } from '$lib/galaxy-map/map-content';
  import { marketAge, type StationToBuyAt } from '$lib/galaxy-map/where-to-buy';
  import { parseId64 } from '$lib/domain/id64';
  import { stellarPresentation } from '$lib/spatial/stellar-presentation';
  import { findNearHref, leftToBrowser } from './map-href';
  import { apart } from '$lib/spatial/apart';

  let {
    system,
    from,
    facts,
    stops = [],
    search,
    haul = false,
    claim,
    note,
    onaround,
    onclose,
    parts,
    first,
    more,
  }: {
    system: MapSystem;
    /** The systems its distance is given from, Sol last. */
    from: readonly Pick<MapSystem, 'id64' | 'name' | 'x' | 'y' | 'z'>[];
    /** What the layers say of it, a sentence each. */
    facts: readonly string[];
    /** Haul's stops there, each with what to buy at it. */
    stops?: readonly StationToBuyAt[];
    /** Find's last search, for "Search near here"; null for none. */
    search: string | null;
    /** Whether Haul has builds of the member's there. */
    haul?: boolean;
    /** Whether it can be claimed; null while that is on its way. */
    claim: ClaimLine | null;
    /** The member's own bookmark or note on it. */
    note?: SystemNote;
    /** Given when the stars around it are not the ones on the map. */
    onaround?: () => void;
    onclose: () => void;
    /** What is there for the member: the life, and what they found. */
    parts?: Snippet;
    /** What there is to do here, before the ways from it. */
    first?: Snippet;
    /** Another key or two, after the ones that go somewhere. */
    more?: Snippet;
  } = $props();

  /** On a phone two or three lines are in sight: first what there is to do here. */
  const phone = createOnPhone();
  const star = $derived(stellarPresentation({ type: system.star }));
  const rgb = (channels: readonly number[]) =>
    `rgb(${channels.map((one) => Math.round(one * 255)).join(', ')})`;
  const distances = $derived(
    from
      .filter((one) => one.id64 !== system.id64)
      .map((one) => `${figureTo(apart(system, one), 2)} ly from ${one.name}`),
  );
  const nearHref = $derived(findNearHref(system.id64, search));

  /** The system's place goes with the visitor, so Find need not look it up. */
  function findNear(event: MouseEvent): void {
    if (leftToBrowser(event)) return;
    event.preventDefault();
    const { name, x, y, z } = system;
    const anchor: ExploreAnchor = {
      id64: parseId64(system.id64),
      name,
      x,
      y,
      z,
    };
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- findNearHref resolves Find's address
    void goto(nearHref, { state: { anchor } });
  }
</script>

{#snippet said()}
  {#each facts as line (line)}<li>{line}</li>{/each}
  {#if note}<li><NoteMark {note} /></li>{/if}
{/snippet}

<section
  class="map-card cut-main"
  aria-labelledby="map-card-name"
  data-map-card={system.id64}
  data-over-map
>
  <header>
    <span
      class="stellar-glyph"
      data-stellar-glyph={star.glyph}
      style:--stellar-core={rgb(star.coreRgb)}
      style:--stellar-halo={rgb(star.haloRgb)}
      aria-hidden="true"
    ></span>
    <h2>
      <span id="map-card-name">{system.name}</span><CopyText
        text={system.name}
      />
    </h2>
    <button
      type="button"
      class="map-card-close"
      aria-label={`Close ${system.name}`}
      onclick={onclose}><X aria-hidden="true" size={18} /></button
    >
  </header>
  <div class="card-body">
    {#if phone.current && !stops.length}{@render parts?.()}{/if}
    <ul class="facts">
      {#if system.star}<li>{starGroup(system.star).name}</li>{/if}
      {#each distances as line (line)}<li>{line}</li>{/each}
      {#if !stops.length}{@render said()}{/if}
    </ul>
    <!-- A place to buy at is lived in: nobody asks to claim it. -->
    {#if !stops.length}<p class="claim">
        <CanClaim line={claim} name={system.name} />
      </p>{/if}
    {#each stops as one (one.market)}
      <div class="stop" data-card-stop={one.stop}>
        <h3><span>Stop {one.stop}</span> {one.name}</h3>
        <p>
          {fromArrival(one.arrivalLs)} · {padText(one.pad)}
          <LongFlight ls={one.arrivalLs} />
        </p>
        <p class:careful={one.old}>{marketAge(one)}</p>
        <GoodsToBuy goods={one.goods} label={`Buy at ${one.name}`} first={5} />
      </div>
    {/each}
    <!-- What to buy comes before the rest that is said of the system. -->
    {#if stops.length && (facts.length || note)}
      <ul class="facts after">{@render said()}</ul>
    {/if}
    {#if !phone.current || stops.length}{@render parts?.()}{/if}
  </div>
  {@render first?.()}
  <nav aria-label={`Where to go from ${system.name}`}>
    <a class="secondary-button" href={resolve(`/system?system=${system.id64}`)}
      >System page</a
    >
    <a
      class="secondary-button"
      href={resolve(`/build/plan?system=${system.id64}`)}>Plan here</a
    >
    {#if haul}
      <a
        class="secondary-button"
        href={resolve(`/build/haul?system=${system.id64}`)}>Haul</a
      >
    {/if}
    <!-- eslint-disable svelte/no-navigation-without-resolve -- findNearHref resolves Find's address -->
    <a class="secondary-button" href={nearHref} onclick={findNear}
      >Search near here</a
    >
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
    {#if onaround}
      <button
        type="button"
        class="secondary-button"
        data-map-around
        onclick={onaround}>Show the stars around it</button
      >
    {/if}
    {@render more?.()}
  </nav>
</section>

<style>
  /* Never taller than the map: what it says scrolls between its name and
     where to go from it. */
  .map-card {
    display: flex;
    flex-direction: column;
    max-height: 100%;
    width: min(21rem, calc(100% - 1.5rem));
    padding: 0.9rem 1rem 1rem;
    border: 1.5px solid var(--float-line);
    border-radius: var(--radius-float);
    background: var(--float-face);
    box-shadow: var(--shadow-panel);
    font-size: 0.85rem;
  }
  header {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  h2 {
    flex: 1;
    min-width: 0;
    margin: 0;
    color: var(--name);
    font-size: 1.3rem;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }
  .stellar-glyph {
    width: 2.1rem;
    height: 2.1rem;
    flex-basis: 2.1rem;
  }
  .map-card-close {
    display: grid;
    place-items: center;
    align-self: flex-start;
    width: 2rem;
    height: 2rem;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    cursor: pointer;
  }
  .map-card-close:hover,
  .map-card-close:focus-visible {
    border-color: var(--accent);
    color: var(--text);
  }
  .claim {
    margin: 0.55rem 0 0;
  }
  .card-body {
    min-height: 0;
    margin: 0.4rem 0 0.65rem;
    overflow-y: auto;
    scrollbar-width: thin;
  }
  .facts {
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--text-muted);
    line-height: 1.5;
  }
  /* What was said before it, on a phone. */
  .card-body > :global(section:first-child) {
    margin-top: 0;
  }
  .card-body > :global(* + .facts) {
    margin-top: 0.7rem;
  }
  .facts.after {
    margin-top: 0.5rem;
  }
  .stop {
    margin-top: 0.5rem;
    padding: 0.5rem 0.7rem 0.55rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--well-face);
    font-size: 0.8rem;
  }
  h3 {
    margin: 0;
    color: var(--text);
    font-size: 1rem;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
  h3 span {
    margin-right: 0.25rem;
    color: var(--number);
  }
  .stop p {
    margin: 0.1rem 0 0;
    color: var(--text-muted);
    line-height: 1.5;
  }
  .stop p.careful {
    color: var(--warn);
  }
  nav {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  /* Three to a line where they can be: what is said of the system needs the room. */
  nav > :global(.secondary-button) {
    min-height: 2.25rem;
    margin: 0;
    padding: 0.3rem 0.5rem;
    font-size: 0.77rem;
  }
  /* On a phone its keys need the whole width to be three to a line. */
  @media (max-width: 30rem) {
    .map-card {
      width: 100%;
      padding-inline: 0.85rem;
    }
  }
</style>
