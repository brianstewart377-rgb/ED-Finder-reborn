<script lang="ts">
  // What a key has to say, in a box by it and over the page: nothing on the page
  // moves for it. A press elsewhere, the focus going elsewhere, or Escape shuts
  // it. It is there for as long as the page renders it:
  //
  //   {#if open}<FloatBox by={() => key} inside={() => all} onclose={...}>
  import { untrack, type Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { floatBy } from '$lib/features/explore/term-place';

  let {
    by,
    inside,
    onclose,
    children,
    ...rest
  }: {
    /** The key it belongs to. */
    by: () => HTMLElement | undefined;
    /** The key and the box: a press in here leaves it open. */
    inside: () => HTMLElement | undefined;
    onclose: () => void;
    children: Snippet;
  } & HTMLAttributes<HTMLSpanElement> = $props();

  $effect(() => {
    const elsewhere = (event: Event): void => {
      if (!(event.target instanceof Node) || !inside()?.contains(event.target))
        onclose();
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // Only this goes, not the panel it may be in.
      event.stopPropagation();
      onclose();
      by()?.focus();
    };
    const heard = [
      ['pointerdown', elsewhere],
      ['focusin', elsewhere],
      ['keydown', escape as (event: Event) => void],
    ] as const;
    return untrack(() => {
      for (const [name, on] of heard) window.addEventListener(name, on, true);
      return () => {
        for (const [name, on] of heard)
          window.removeEventListener(name, on, true);
      };
    });
  });
</script>

<!-- It can have the focus itself: a press on its words would give it to the page
     around it, which means elsewhere. -->
<span class="float" role="group" tabindex="-1" {...rest} {@attach floatBy(by)}>
  <span class="box cut-main">{@render children()}</span>
</span>

<style>
  .float {
    position: fixed;
    inset: auto;
    z-index: 200;
    width: max-content;
    max-width: min(21rem, calc(100vw - 1rem));
    margin: 0;
    padding: 0.35rem 0;
    border: 0;
    overflow: visible;
    background: none;
  }
  .box {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.3rem 0.9rem;
    padding: 0.7rem 0.8rem;
    border: 1.5px solid var(--float-line);
    border-radius: var(--radius-main);
    background: var(--float-face);
    box-shadow: var(--shadow-panel);
    color: var(--text);
    font-size: 0.85rem;
    line-height: 1.45;
    text-align: left;
    white-space: normal;
    overflow-wrap: anywhere;
  }
</style>
