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
  /* The button stays beside the last word of a name on two lines, as in the
     kit's SystemName. */
  .now-system {
    font-size: 1.3rem;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }
  strong {
    color: var(--name);
    font-family: var(--font-hud);
    font-weight: 700;
  }
  span {
    white-space: nowrap;
  }
  span:last-child {
    padding-right: 1.75rem;
  }
  .now-system :global(.copy-text) {
    margin: -0.3rem 0 -0.3rem -1.5rem;
  }
</style>
