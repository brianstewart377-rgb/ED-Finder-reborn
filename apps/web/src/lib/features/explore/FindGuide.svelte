<script lang="ts">
  import { HOW_TO_READ } from './economy-words';

  // What is in the "How to read a result" pop-out.
  let {
    intro,
    list = null,
    gauges = null,
  }: {
    /** What each result names, for the search on screen. */
    intro: string;
    /** What a phone's page leaves out: where the list looks and in what order,
     * and why the gauges show what they show. */
    list?: string | null;
    gauges?: string | null;
  } = $props();
</script>

<div class="guide" data-find-guide>
  {#if list}<p data-guide-list>
      <strong>This list:</strong>
      {list[0].toLowerCase()}{list.slice(1)}
    </p>{/if}
  <p class="intro">{intro}</p>
  {#if gauges}<p data-guide-gauges>{gauges}</p>{/if}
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
