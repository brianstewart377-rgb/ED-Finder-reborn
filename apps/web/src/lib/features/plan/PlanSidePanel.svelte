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
    children,
  }: {
    id: string;
    /** What the panel is called, for screen readers. */
    label: string;
    open: boolean;
    onclose: () => void;
    children: Snippet;
  } = $props();

  let element = $state<HTMLElement>();

  // Escape closes the panel only while focus is inside it, so it never takes
  // the key from a dialog that is open over the plan.
  function keydown(event: KeyboardEvent): void {
    if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
    if (!element?.contains(document.activeElement)) return;
    event.preventDefault();
    onclose();
  }
</script>

<svelte:window onkeydown={keydown} />

<aside
  {id}
  class="plan-side-panel"
  aria-label={label}
  hidden={!open}
  data-testid={id}
  bind:this={element}
>
  <div class="plan-side-panel-bar">
    <button
      type="button"
      class="plan-side-panel-close"
      data-testid={`${id}-close`}
      onclick={onclose}>Close</button
    >
  </div>
  {@render children()}
</aside>
