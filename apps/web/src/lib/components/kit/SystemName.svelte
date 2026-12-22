<script lang="ts">
  // A system's name in the site's lettering, with the button that copies it.
  // Each part of a long name stays whole when the name breaks over two lines.
  import CopyText from '../CopyText.svelte';

  let {
    name,
    level = 2,
  }: {
    name: string;
    level?: 1 | 2 | 3;
  } = $props();
</script>

<div class={['kit-system-name', `level-${level}`]}>
  <svelte:element this={`h${level}`}>
    {#each name.split(' ') as part, at (at)}{at ? ' ' : ''}<span>{part}</span
      >{/each}
  </svelte:element>
  <CopyText text={name} />
</div>

<style>
  .kit-system-name {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    min-width: 0;
  }
  h1,
  h2,
  h3 {
    min-width: 0;
    margin: 0;
    color: var(--title);
    font-family: var(--font-hud);
    font-size: 1.35rem;
    font-weight: 700;
    line-height: 1.1;
    overflow-wrap: anywhere;
  }
  h1 {
    font-size: clamp(1.6rem, 2.4vw, 2.15rem);
  }
  h3 {
    font-size: 1.1rem;
  }
  span {
    white-space: nowrap;
  }
</style>
