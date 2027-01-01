<script lang="ts" module>
  /** What the map is for: a view of its own, or every layer by itself. */
  export type MapViewId =
    'exobiology' | 'exploring' | 'colonies' | 'hauling' | 'layers';
</script>

<script lang="ts">
  // What the map is for now, as keys side by side: one press changes all of it. In the
  // panel the map as a whole stands under them: every layer, and the flight log.
  import type { Snippet } from 'svelte';
  import {
    House,
    Layers,
    Package,
    Rocket,
    Route,
    Sprout,
  } from '@lucide/svelte';

  let {
    value,
    whole = true,
    hide,
    onchange,
  }: {
    value: MapViewId | 'log';
    /** The layers and the flight log are among them. */
    whole?: boolean;
    /** The key that hides the panel, at the end of the second row. */
    hide?: Snippet;
    onchange: (view: MapViewId | 'log') => void;
  } = $props();
  const views = [
    { id: 'exobiology' as const, name: 'Exobiology', picture: Sprout },
    { id: 'exploring' as const, name: 'Exploring', picture: Rocket },
    { id: 'colonies' as const, name: 'Colonies', picture: House },
    { id: 'hauling' as const, name: 'Hauling', picture: Package },
  ];
  const wholes = [
    { id: 'layers' as const, name: 'All layers', picture: Layers },
    { id: 'log' as const, name: 'Flight log', picture: Route },
  ];
</script>

{#snippet keys(these: typeof views | typeof wholes)}
  {#each these as { id, name, picture: Picture } (id)}
    <button
      type="button"
      aria-pressed={value === id}
      data-map-view={id}
      onclick={() => onchange(id)}
      ><Picture aria-hidden="true" size={17} />{name}</button
    >
  {/each}
{/snippet}

<div class="all" role="group" aria-label="What the map is for now">
  <div class="views" style:--keys={views.length}>{@render keys(views)}</div>
  {#if whole}
    <div class="second">
      <div class="views whole" style:--keys={wholes.length}>
        {@render keys(wholes)}
      </div>
      {@render hide?.()}
    </div>
  {/if}
</div>

<style>
  .all {
    display: grid;
    gap: 0.4rem;
    min-width: 0;
  }
  .second {
    display: flex;
    gap: 0.5rem;
    justify-content: space-between;
  }
  .views {
    display: grid;
    grid-template-columns: repeat(var(--keys), minmax(max-content, 1fr));
    gap: 0.125rem;
    padding: 0.2rem;
    border-radius: var(--radius);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
  }
  button {
    display: grid;
    gap: 0.1rem;
    align-content: center;
    justify-items: center;
    min-height: 2.65rem;
    min-width: 0;
    padding: 0.2rem 0.1rem;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    font-family: var(--font-hud);
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.1;
    white-space: nowrap;
    cursor: pointer;
  }
  .whole button {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 1.7rem;
    padding-block: 0.1rem;
    padding-inline: 0.6rem;
    font-size: 0.8rem;
  }
  button:hover {
    color: var(--text);
  }
  button[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--neon-soft);
    color: var(--name);
  }
  button[aria-pressed='true'] :global(svg) {
    color: var(--accent-hi);
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
  }
</style>
