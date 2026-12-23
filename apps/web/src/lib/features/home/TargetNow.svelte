<script lang="ts">
  // The next exobiology target, from the member's last search in this browser:
  // its name to copy, and what to check once there.
  import { Copy } from '@lucide/svelte';
  import { resolve } from '$app/paths';
  import Key from '$lib/components/kit/Key.svelte';
  import { jumpsText, millions } from '$lib/features/exobiology/exobiology';
  import SystemTile from '$lib/features/explore/SystemTile.svelte';
  import { ago } from '$lib/features/haul/carrier-link';
  import type { NextTargetStop } from '$lib/persistence/storage';

  let {
    stop,
    start,
    foundAt,
    now,
  }: {
    stop: NextTargetStop;
    /** The system searched around, and when. */
    start: string;
    foundAt: string;
    now: Date;
  } = $props();

  const LINES = 2;
  const worth = $derived(
    stop.planets.reduce((sum, planet) => sum + planet.worth_cr, 0),
  );
  let said = $state('');

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(stop.name);
      said = 'Copied';
    } catch {
      said = 'Copy it by hand';
    }
  }
  // Another target is not copied yet. The same one, read again, still is.
  const which = $derived(stop.id64);
  $effect(() => {
    void which;
    said = '';
  });
</script>

<section aria-label="Next exobiology target" data-testid="now-target">
  <SystemTile name={stop.name} star={stop.star}>
    {#snippet above()}<h2>Next target</h2>{/snippet}
    {#snippet under()}{jumpsText(stop.jumps)} · {stop.distance_ly} ly{/snippet}
    {#snippet dial()}{#if worth > 0}<p class="worth">
          <strong>{millions(worth, 0)}</strong>
          <span>{stop.known ? 'worth about' : 'if it is there'}</span>
        </p>{/if}{/snippet}
    <ul>
      {#each stop.planets.slice(0, LINES) as planet (planet.id)}
        <li><strong>Planet {planet.name}</strong>: {planet.check}</li>
      {/each}
      {#if stop.planets.length > LINES}<li>
          and {stop.planets.length - LINES} more
        </li>{/if}
    </ul>
    <p class="from">
      From your search near <span>{start}</span>, {ago(foundAt, now.valueOf())}
    </p>
    {#snippet actions()}
      <Key onclick={() => void copy()} data-testid="now-copy-target">
        {#snippet icon()}<Copy size={16} aria-hidden="true" />{/snippet}
        <span role="status">{said || 'Copy name'}</span>
      </Key>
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
