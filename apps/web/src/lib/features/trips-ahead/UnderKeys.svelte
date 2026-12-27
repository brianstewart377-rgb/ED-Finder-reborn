<script lang="ts">
  // What a key has done, in one line under all the keys it stands among,
  // whatever the page has every key be: the words, and what can be done now.
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  let {
    words,
    children,
    line = $bindable(),
    ...rest
  }: {
    words: string;
    children?: Snippet;
    line?: HTMLElement;
  } & HTMLAttributes<HTMLSpanElement> = $props();
</script>

<span bind:this={line} class="said" class:nothing={!words} {...rest}>
  <span role="status">{words}</span>
  {@render children?.()}
</span>

<style>
  /* As wide as the keys it is under, and it asks for no width of its own: a
     long line would throw the keys of a page's header under its title. */
  .said {
    display: flex;
    flex: 1 0 auto !important;
    width: 0;
    min-width: 100%;
    flex-wrap: wrap;
    grid-column: 1 / -1;
    order: 1;
    gap: 0.1rem 0.7rem;
    padding: 0 !important;
    color: var(--text-muted);
    font-size: 0.8rem;
    line-height: 1.5;
    text-align: left;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .said.nothing {
    position: absolute;
  }
  .said :global(:is(a, button)) {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
  .said :global(button) {
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    cursor: pointer;
  }
  /* For a finger, as app.css has it for links. */
  @media (pointer: coarse) {
    .said :global(button) {
      padding-block: 0.4rem;
      margin-block: -0.4rem;
    }
  }
  .said :global(:is(a, button):focus-visible) {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
