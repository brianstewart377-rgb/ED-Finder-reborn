<script lang="ts">
  // A word with what it means beside it: shown while the pointer is on the
  // word or the word has the keyboard's focus, and shown or hidden by a tap
  // (a phone has no pointer to hold over it). Escape hides it.
  let { label, help }: { label: string; help: string } = $props();

  const id = $props.id();
  let hovered = $state(false);
  let focused = $state(false);
  let tapped = $state(false);
  const open = $derived(hovered || focused || tapped);
</script>

<span class="term">
  <button
    type="button"
    class="term-word"
    aria-describedby={open ? `${id}-help` : undefined}
    aria-expanded={open}
    onclick={() => (tapped = !tapped)}
    onmouseenter={() => (hovered = true)}
    onmouseleave={() => (hovered = false)}
    onfocus={() => (focused = true)}
    onblur={() => {
      focused = false;
      tapped = false;
    }}
    onkeydown={(event) => {
      if (event.key !== 'Escape' || !open) return;
      event.stopPropagation();
      hovered = focused = tapped = false;
    }}>{label}</button
  >{#if open}<span class="term-help" id={`${id}-help`} role="tooltip"
      >{help}</span
    >{/if}
</span>

<style>
  .term {
    position: relative;
    display: inline;
  }
  .term-word {
    display: inline;
    min-height: 0;
    margin: 0;
    padding: 0;
    border: 0;
    border-bottom: 1px dotted currentColor;
    border-radius: 0;
    background: none;
    color: inherit;
    font: inherit;
    letter-spacing: inherit;
    text-transform: inherit;
    cursor: help;
  }
  .term-word:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .term-help {
    position: absolute;
    top: calc(100% + 0.35rem);
    left: 0;
    z-index: 30;
    width: max-content;
    max-width: min(18rem, 80vw);
    padding: 0.5rem 0.65rem;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--panel-raised);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    color: var(--text);
    font-size: 0.8rem;
    font-weight: 400;
    letter-spacing: normal;
    line-height: 1.45;
    text-align: left;
    text-transform: none;
    white-space: normal;
  }
</style>
