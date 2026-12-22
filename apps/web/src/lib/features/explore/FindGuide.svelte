<script lang="ts">
  import { HOW_TO_READ } from './economy-words';

  // What is in the "How to read a result" pop-out.
  let {
    intro,
  }: {
    /** What each result names, for the search on screen. */
    intro: string;
  } = $props();
</script>

<div class="guide" data-find-guide>
  <p class="intro">{intro}</p>
  <ul>
    {#each HOW_TO_READ as point (point.lead)}
      <li><strong>{point.lead}</strong> {point.words}</li>
    {/each}
  </ul>
</div>

<style>
  .guide {
    display: grid;
    gap: 0.75rem;
  }
  p,
  ul {
    margin: 0;
  }
  ul {
    display: grid;
    gap: 0.5rem;
    padding-left: 1.1rem;
    list-style: disc;
  }
  strong {
    color: var(--neon-hi);
  }
  .intro {
    color: var(--text-muted);
  }
</style>
