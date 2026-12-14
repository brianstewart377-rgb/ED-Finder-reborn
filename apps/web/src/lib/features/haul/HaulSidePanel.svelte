<script lang="ts">
  // The slide-out the Haul page's panels share (Where to buy, Fill a carrier).
  // It slides in from the right of the page, as Raven Colonial's do, rather
  // than sitting at the bottom of it. It does not cover the list of builds on
  // the left, and Escape or the close button shuts it. Opening it moves focus
  // to its close button; shutting it gives focus back to the button that
  // opened it, so someone using the keyboard is where they were.
  import { onMount, type Snippet } from 'svelte';

  let {
    heading,
    subtitle,
    label,
    closeLabel,
    testid,
    closeTestid,
    onclose,
    children,
  }: {
    /** The panel's title, and the line under it. */
    heading: string;
    subtitle: string;
    /** What a screen reader calls the panel, and its close button. */
    label: string;
    closeLabel: string;
    testid: string;
    closeTestid: string;
    onclose: () => void;
    children: Snippet;
  } = $props();

  let closeButton = $state<HTMLButtonElement | null>(null);

  onMount(() => {
    // Whatever has focus as the panel opens is the button that opened it.
    const opener =
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
        ? document.activeElement
        : null;
    closeButton?.focus();
    return () => {
      // By now the panel is off the page, so a button that was focused in it
      // has left focus nowhere. Only then give focus back: if it has moved on
      // (another panel took it, or a build was chosen), leave it be.
      const now = document.activeElement;
      const nowhere = now === null || now === document.body;
      if (nowhere && opener?.isConnected) opener.focus();
    };
  });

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

<aside class="side-panel" aria-label={label} data-testid={testid}>
  <header>
    <div>
      <h2>{heading}</h2>
      <p>{subtitle}</p>
    </div>
    <button
      type="button"
      class="secondary-button"
      bind:this={closeButton}
      onclick={onclose}
      aria-label={closeLabel}
      data-testid={closeTestid}>✕</button
    >
  </header>
  <div class="side-panel-body">
    {@render children()}
  </div>
</aside>

<style>
  .side-panel {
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
  .side-panel header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    padding: 1rem 1.25rem 0.75rem;
    border-bottom: 1px solid var(--line);
  }
  .side-panel h2 {
    margin: 0;
    font-size: 1.3rem;
  }
  .side-panel header p {
    margin: 0.15rem 0 0;
    color: var(--text-muted);
  }
  .side-panel-body {
    flex: 1;
    overflow-y: auto;
    padding: 1rem 1.25rem 2rem;
  }
</style>
