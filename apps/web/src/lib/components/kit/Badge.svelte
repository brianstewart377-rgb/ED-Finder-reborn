<script lang="ts">
  // A word or two that say how something stands: Finished, pure, Blocked. The
  // words carry the meaning; the colour only repeats it.
  import type { Snippet } from 'svelte';

  let {
    tone = 'plain',
    children,
  }: {
    tone?: 'plain' | 'good' | 'quiet' | 'bad';
    children: Snippet;
  } = $props();
</script>

<span class={['kit-badge', 'cut-key', tone]}>{@render children()}</span>

<style>
  .kit-badge {
    --face: var(--badge-face);
    --edge: var(--badge-line);
    --word: var(--badge-text);
    display: inline-flex;
    align-items: center;
    min-height: 1.4rem;
    padding: 0 0.55rem;
    border: 1.5px solid var(--edge);
    border-radius: var(--radius-pill);
    background: var(--face);
    color: var(--word);
    font-size: 0.75rem;
    font-weight: 650;
    white-space: nowrap;
  }
  .good {
    --face: var(--badge-good-face);
    --edge: var(--badge-good-line);
    --word: var(--badge-good-text);
  }
  .quiet {
    --face: var(--badge-quiet-face);
    --edge: var(--badge-quiet-line);
    --word: var(--badge-quiet-text);
  }
  .bad {
    --face: var(--badge-bad-face);
    --edge: var(--badge-bad-line);
    --word: var(--badge-bad-text);
  }
</style>
