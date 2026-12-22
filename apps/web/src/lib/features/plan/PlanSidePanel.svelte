<script lang="ts">
  // A panel that slides in beside the plan and leaves it usable: no backdrop,
  // so the member can keep editing the layout while they read the panel.
  // The panel stays mounted when closed (only hidden), so what is in it, such
  // as a proposal that has been worked out, is not lost by closing it.
  import type { Snippet } from 'svelte';

  let {
    id,
    label,
    open,
    onclose,
    wide = false,
    actions,
    children,
  }: {
    id: string;
    /** What the panel is called, for screen readers. */
    label: string;
    open: boolean;
    onclose: () => void;
    /** For a panel whose columns need the room (Build order). */
    wide?: boolean;
    /** Buttons at the panel's top, before Close. */
    actions?: Snippet;
    children: Snippet;
  } = $props();

  let element = $state<HTMLElement>();

  // Escape closes the panel only while focus is inside it, or nowhere (after
  // a press on plain text, or a link that opened the page with the panel) with
  // no dialog open, so it never takes the key from a dialog over the plan.
  function keydown(event: KeyboardEvent): void {
    if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
    const nowhere =
      document.activeElement === document.body &&
      !document.querySelector('[role="dialog"], dialog[open]');
    if (!nowhere && !element?.contains(document.activeElement)) return;
    event.preventDefault();
    onclose();
  }
</script>

<svelte:window onkeydown={keydown} />

<aside
  {id}
  class="plan-side-panel"
  class:wide
  aria-label={label}
  hidden={!open}
  data-testid={id}
  bind:this={element}
>
  <div class="plan-side-panel-bar">
    {#if actions}<div class="plan-side-panel-actions">
        {@render actions()}
      </div>{/if}
    <button
      type="button"
      class="plan-side-panel-close"
      data-testid={`${id}-close`}
      onclick={onclose}>Close</button
    >
  </div>
  {@render children()}
</aside>
