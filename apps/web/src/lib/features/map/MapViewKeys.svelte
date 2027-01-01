<script lang="ts" module>
  /** What the map is for: a view of its own, or every layer by itself. */
  export type MapViewId = 'exobiology' | 'exploring' | 'layers';
</script>

<script lang="ts">
  // What the map is for now, as keys side by side: one press changes all of it.
  // The flight log stands beside them in the panel. A view that is built later
  // (Colonies, Hauling) has no key before it is there.
  import { Layers, Rocket, Route, Sprout } from '@lucide/svelte';

  let {
    value,
    log = true,
    onchange,
  }: {
    value: MapViewId | 'log';
    /** The flight log's key is among them. */
    log?: boolean;
    onchange: (view: MapViewId | 'log') => void;
  } = $props();
  const keys = $derived([
    { id: 'exobiology' as const, name: 'Exobiology', picture: Sprout },
    { id: 'exploring' as const, name: 'Exploring', picture: Rocket },
    { id: 'layers' as const, name: 'All layers', picture: Layers },
    ...(log
      ? [{ id: 'log' as const, name: 'Flight log', picture: Route }]
      : []),
  ]);
</script>

<div
  class="views"
  role="group"
  aria-label="What the map is for now"
  style:--keys={keys.length}
>
  {#each keys as { id, name, picture: Picture } (id)}
    <button
      type="button"
      aria-pressed={value === id}
      data-map-view={id}
      onclick={() => onchange(id)}
      ><Picture aria-hidden="true" size={17} />{name}</button
    >
  {/each}
</div>

<style>
  .views {
    display: grid;
    grid-template-columns: repeat(var(--keys), auto);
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
    min-height: 2.75rem;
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
