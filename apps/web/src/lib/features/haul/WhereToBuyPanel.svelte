<script lang="ts">
  // The Where to buy panel slides out from the right of the Haul page, as
  // Raven Colonial's does, rather than sitting at the bottom of it. It does
  // not cover the list of builds on the left, and Escape or the close button
  // shuts it.
  import { onMount, type Snippet } from 'svelte';

  let {
    title,
    onclose,
    children,
  }: { title: string; onclose: () => void; children: Snippet } = $props();

  let closeButton = $state<HTMLButtonElement | null>(null);

  onMount(() => closeButton?.focus());

  function keydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    // Escape inside a field belongs to the field (a list of systems closes).
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement
    )
      return;
    onclose();
  }
</script>

<svelte:window onkeydown={keydown} />

<aside
  class="where-panel"
  aria-label={`Where to buy for ${title}`}
  data-testid="haul-where-panel"
>
  <header>
    <div>
      <h2>Where to buy</h2>
      <p>{title}</p>
    </div>
    <button
      type="button"
      class="secondary-button"
      bind:this={closeButton}
      onclick={onclose}
      aria-label="Close where to buy"
      data-testid="haul-where-close">✕</button
    >
  </header>
  <div class="where-panel-body">
    {@render children()}
  </div>
</aside>

<style>
  .where-panel {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 100;
    display: flex;
    flex-direction: column;
    width: min(52rem, 100vw);
    border-left: 1px solid var(--line);
    background: var(--panel);
    box-shadow: -0.75rem 0 2rem rgb(0 0 0 / 0.45);
  }
  .where-panel header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    padding: 1rem 1.25rem 0.75rem;
    border-bottom: 1px solid var(--line);
  }
  .where-panel h2 {
    margin: 0;
    font-size: 1.3rem;
  }
  .where-panel header p {
    margin: 0.15rem 0 0;
    color: var(--text-muted);
  }
  .where-panel-body {
    flex: 1;
    overflow-y: auto;
    padding: 1rem 1.25rem 2rem;
  }
</style>
