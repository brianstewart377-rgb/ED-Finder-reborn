<script lang="ts">
  // The next exobiology target, from the member's last search in this browser:
  // its name to copy, with the icon beside it, and what to check once there. How
  // far it is, is from where they are now, once that is known.
  import { resolve } from '$app/paths';
  import Key from '$lib/components/kit/Key.svelte';
  import { jumpsText, millions } from '$lib/features/exobiology/exobiology';
  import { leg } from '$lib/features/exobiology/good-order';
  import SystemTile from '$lib/features/explore/SystemTile.svelte';
  import { ago } from '$lib/features/haul/carrier-link';
  import { lightYears } from '$lib/features/haul/haul';
  import { seenThere } from '$lib/features/last-seen/last-seen';
  import { createLastSeen } from '$lib/features/last-seen/last-seen.svelte';
  import type { NextTargetStop } from '$lib/persistence/storage';

  let {
    stop,
    start,
    foundAt,
    rangeLy,
    whose,
    now,
  }: {
    stop: NextTargetStop;
    /** The system searched around, and when. */
    start: string;
    foundAt: string;
    /** The jump range it was searched with. */
    rangeLy: number | null;
    /** The commander it was for, by their Frontier ID: how far it is, is from
     * where that one is, whoever else flies. */
    whose: string | null;
    now: Date;
  } = $props();

  const LINES = 2;
  const lastSeen = createLastSeen();
  const here = $derived(whose ? lastSeen.of(whose) : lastSeen.chosen);
  const way = $derived(
    here?.place && stop.place && rangeLy
      ? leg(here.place, stop.place, rangeLy)
      : null,
  );
  const worth = $derived(
    stop.planets.reduce((sum, planet) => sum + planet.worth_cr, 0),
  );
  /** The pay when it is found; none in a search kept from before this. */
  const there = $derived(
    stop.planets.reduce((sum, planet) => sum + (planet.there_cr ?? 0), 0),
  );
</script>

<section aria-label="Next exobiology target" data-testid="now-target">
  <SystemTile name={stop.name} star={stop.star}>
    {#snippet above()}<h2>Next target</h2>{/snippet}
    {#snippet under()}{jumpsText((way ?? stop).jumps)} · {lightYears(
        way?.ly ?? stop.distance_ly,
      )}{/snippet}
    {#snippet dial()}{#if worth > 0}<p class="worth">
          <strong>{millions(worth, 0)}</strong>
          <span>{stop.known ? 'on average' : 'if it is there'}</span>
          {#if stop.known && worth < there * 0.9}<small
              >{millions(there, 0)} if {stop.planets.length > 1
                ? 'all of it'
                : 'it'} is there</small
            >{/if}
        </p>{/if}{/snippet}
    <ul>
      {#each stop.planets.slice(0, LINES) as planet (planet.id)}
        <li><strong>Planet {planet.name}</strong>: {planet.check}</li>
      {/each}
      {#if stop.planets.length > LINES}<li>
          and {stop.planets.length - LINES} more
        </li>{/if}
    </ul>
    <p class="from" data-testid="now-target-from">
      {#if way && here}
        From <span>{here.system.name}</span>. {seenThere(here, lastSeen.now)}.
        Found
      {:else}From your search{/if}
      near <span>{start}</span>, {ago(foundAt, now.valueOf())}
    </p>
    {#snippet actions()}
      <Key href={resolve('/exobiology')}>Exobiology</Key>
    {/snippet}
  </SystemTile>
</section>

<style>
  h2 {
    margin: 0 0 0.1rem;
    color: var(--heading-on-plate);
    font-size: 1.05rem;
    line-height: 1.2;
  }
  .worth {
    display: grid;
    align-content: start;
    justify-items: end;
    margin: 0;
    padding-top: 0.15rem;
  }
  .worth strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.7rem;
    line-height: 1;
    text-shadow: var(--number-glow);
  }
  .worth small {
    color: var(--text-on-plate);
    font-size: 0.75rem;
  }
  .worth span {
    order: -1;
    color: var(--text-on-plate);
    font-size: 0.75rem;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 0.88rem;
    line-height: 1.5;
  }
  li strong {
    color: var(--ok);
  }
  .from {
    margin: 0;
    color: var(--text-on-plate);
    font-size: 0.78rem;
  }
  .from span {
    white-space: nowrap;
  }
</style>
