<script lang="ts">
  // The one figure a panel is about, such as the points left in a tier, with
  // how far it goes towards the next thing under it. A new value counts up or
  // down to itself; a screen reader hears only where it ends.
  import { untrack } from 'svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import type { WordId } from '$lib/words/glossary';

  let {
    label,
    means,
    value,
    format = (figure: number) => String(figure),
    towards,
    note,
    quiet = false,
  }: {
    label: string;
    /** The glossary's entry that says what the label means. */
    means?: WordId;
    value: number;
    format?: (figure: number) => string;
    /** The figure that fills the bar. Without it there is no bar. */
    towards?: number;
    note?: string;
    /** Not a figure of now: it does not glow. */
    quiet?: boolean;
  } = $props();

  const SWEEP_MS = 450;
  let shown = $state(untrack(() => value));
  $effect(() => {
    const [from, to] = [untrack(() => shown), value];
    const still =
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (from === to || still) {
      shown = to;
      return;
    }
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const part = Math.min(1, Math.max(0, now - start) / SWEEP_MS);
      // Fast first, then settling.
      shown = part === 1 ? to : from + (to - from) * (1 - (1 - part) ** 3);
      if (part < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  });
  const share = $derived(
    towards ? Math.max(0, Math.min(1, value / towards)) : 0,
  );
</script>

<div class="kit-big-number cut-key" class:quiet style:--v={share}>
  <span class="name"
    >{#if means}<Term of={means} {label} />{:else}{label}{/if}</span
  >
  <strong aria-hidden="true">{format(Math.round(shown))}</strong>
  <span class="said">{format(value)}</span>
  {#if towards}<i aria-hidden="true"><b></b></i>{/if}
  {#if note}<small>{note}</small>{/if}
</div>

<style>
  .kit-big-number {
    position: relative;
    display: grid;
    min-width: 0;
    padding: 0.5rem 0.7rem 0.6rem;
    border: 1px solid var(--number-line);
    border-radius: var(--radius);
    background: var(--number-face);
    box-shadow: var(--shadow-well);
  }
  .name {
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 0.95rem;
    font-weight: 700;
  }
  strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: var(--big-number-size, 3.4rem);
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    line-height: 0.92;
    white-space: nowrap;
    text-shadow: var(--number-glow);
  }
  .quiet :is(.name, strong) {
    color: var(--text-muted);
    text-shadow: none;
  }
  i {
    display: block;
    height: 0.5rem;
    margin-top: 0.5rem;
    overflow: hidden;
    border-radius: var(--bar-radius);
    background: var(--bar-rest);
    mask-image: var(--bar-cut);
  }
  b {
    display: block;
    height: 100%;
    background: var(--bar-face);
    transform: scaleX(var(--v));
    transform-origin: 0 0;
    transition: transform 0.45s var(--ease);
  }
  small {
    margin-top: 0.3rem;
    /* A commander's name can be 22 letters with no space. */
    overflow-wrap: anywhere;
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .said {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  @media (prefers-reduced-motion: reduce) {
    b {
      transition: none;
    }
  }
</style>
