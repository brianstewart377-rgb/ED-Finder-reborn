<script lang="ts">
  // What a page says where there is nothing to show: nothing is there yet, a
  // sign-in is wanted, or an answer did not come. It looks the same on every
  // page: a frame with a title, a sentence, and the key that helps.
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import Panel from './Panel.svelte';

  let {
    title,
    level,
    trouble = false,
    children,
    keys,
    also,
    ...rest
  }: {
    title: string;
    level?: 2 | 3;
    /** Something went wrong: the title is red, and a screen reader says it at
     * once. */
    trouble?: boolean;
    /** The sentence. */
    children: Snippet;
    /** What can be done about it, the main one first. */
    keys?: Snippet;
    /** Something else that somebody may have come for. */
    also?: Snippet;
  } & Omit<HTMLAttributes<HTMLElement>, 'title' | 'class'> = $props();
</script>

<Panel
  {title}
  {level}
  role={trouble ? 'alert' : undefined}
  {...rest}
  class={['kit-nothing', { trouble }]}
>
  <p>{@render children()}</p>
  {#if keys}<div class="keys">{@render keys()}</div>{/if}
  {#if also}<p class="also">{@render also()}</p>{/if}
</Panel>

<style>
  :global(.kit-nothing.trouble) {
    --heading: var(--danger);
  }
  p {
    max-width: 46rem;
    margin: 0;
    color: var(--text);
    font-size: 0.95rem;
    line-height: 1.5;
  }
  .also {
    margin-top: 0.9rem;
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    margin-top: 0.9rem;
  }
</style>
