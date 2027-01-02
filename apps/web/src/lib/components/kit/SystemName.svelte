<script lang="ts">
  // A system's name in the site's lettering, with the button that copies it.
  // Each part of a long name stays whole when the name breaks over two lines,
  // and the button stays beside the last of them. Where a page wants it larger
  // or smaller, it sets --name-size.
  import CopyText from '../CopyText.svelte';

  let {
    name,
    level = 2,
  }: {
    name: string;
    level?: 1 | 2 | 3 | 4;
  } = $props();
</script>

<div class={['kit-system-name', `level-${level}`]}>
  <svelte:element this={`h${level}`}>
    {#each name.split(' ') as part, at (at)}{at ? ' ' : ''}<span>{part}</span
      >{/each}
  </svelte:element><CopyText text={name} />
</div>

<style>
  .kit-system-name {
    min-width: 0;
    font-size: var(--name-size, 1.35rem);
    line-height: 1.1;
    overflow-wrap: anywhere;
  }
  .level-1 {
    font-size: clamp(1.6rem, 2.4vw, 2.15rem);
  }
  .level-3,
  .level-4 {
    font-size: var(--name-size, 1.1rem);
  }
  h1,
  h2,
  h3,
  h4 {
    display: inline;
    margin: 0;
    color: var(--name);
    font-family: var(--font-hud);
    font-size: inherit;
    font-weight: 700;
    line-height: inherit;
  }
  h1 {
    color: var(--title);
  }
  span {
    white-space: nowrap;
  }
  /* The room the button takes: it goes with the last word to the next line,
     so that the button is never alone on one. (Kept for the whole heading,
     Firefox keeps it free on every line.) */
  span:last-child {
    padding-right: 1.75rem;
  }
  .kit-system-name > :global(.copy-text) {
    margin: -0.3rem 0 -0.3rem -1.5rem;
  }
</style>
