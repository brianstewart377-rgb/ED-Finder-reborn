<script lang="ts">
  // A system's name on the front page, large enough to read beside the game,
  // with its copy button.
  import CopyText from '$lib/components/CopyText.svelte';

  let { name }: { name: string } = $props();
</script>

<!-- Each part of a long name stays whole when it breaks over two lines. -->
<p class="now-system">
  <strong
    >{#each name.split(' ') as part, at (at)}{at ? ' ' : ''}<span>{part}</span
      >{/each}</strong
  ><CopyText text={name} />
</p>

<style>
  .now-system {
    display: flex;
    align-items: center;
    gap: 0.15rem;
  }
  strong {
    min-width: 0;
    color: var(--title);
    font-family: var(--font-hud);
    font-size: 1.3rem;
    font-weight: 700;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }
  span {
    white-space: nowrap;
  }
  /* Room for a thumb. */
  .now-system :global(.copy-text) {
    flex: none;
    width: 2.25rem;
    height: 2.25rem;
    margin-block: -0.35rem;
  }
  .now-system :global(.copy-text svg) {
    width: 1.1rem;
    height: 1.1rem;
  }
</style>
