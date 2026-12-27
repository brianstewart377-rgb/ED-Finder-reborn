<script lang="ts">
  // "What the words mean", at the foot of a page: every word of the glossary
  // in one side panel, those of this page first. The others are folded, each
  // group under its page's name.
  import { page } from '$app/state';
  import { wordGroups, wordPageOf } from '$lib/words/glossary';
  import SidePanel from './SidePanel.svelte';

  let open = $state(false);
  const pathname = $derived(page.url.pathname);
  const groups = $derived(wordGroups(wordPageOf(pathname)));
  // Another page has other words of its own.
  $effect(() => {
    void pathname;
    open = false;
  });
</script>

<!-- The panel is in the section too: outside one, its heading would be a second
     heading of the whole page to a screen reader. -->
<section class="words-foot" aria-label="Help with words">
  <button
    type="button"
    aria-expanded={open}
    aria-controls="words-panel"
    onclick={() => (open = true)}>What the words mean</button
  >
  <SidePanel
    id="words-panel"
    heading="What the words mean"
    {open}
    onclose={() => (open = false)}
  >
    {#each groups as { id, name, entries }, at (id)}
      <details open={at === 0} data-words={id}>
        <summary>{name}</summary>
        <dl>
          {#each entries as { word, says } (word)}
            <div>
              <dt>{word}</dt>
              <dd>{says}</dd>
            </div>
          {/each}
        </dl>
      </details>
    {/each}
  </SidePanel>
</section>

<style>
  .words-foot {
    display: flex;
    justify-content: center;
    padding: 0.5rem 1rem;
  }
  /* In the empty space that a page has at its foot, and not under it: Plan's
     column and the like stay in view to the page's end, and a longer page would
     push them up under the bar above them. */
  :global(.product-page) ~ .words-foot {
    position: relative;
    /* No wider than its link: beside it Plan's columns go on, and are pressed. */
    width: fit-content;
    margin: -3.5rem auto 0;
  }
  button {
    min-height: 2.25rem;
    padding: 0 0.6rem;
    border: 0;
    background: none;
    color: var(--text-muted);
    font: inherit;
    font-size: 0.85rem;
    text-decoration: underline;
    text-underline-offset: 0.2rem;
    cursor: pointer;
  }
  button:hover {
    color: var(--neon-hi);
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  details + details {
    margin-top: 0.5rem;
    border-top: 1px solid var(--line);
  }
  summary {
    padding: 0.7rem 0;
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 1.05rem;
    font-weight: 700;
    cursor: pointer;
  }
  summary:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  dl {
    display: grid;
    gap: 0.9rem;
    margin: 0 0 1rem;
  }
  dt {
    color: var(--text);
    font-weight: 700;
  }
  dd {
    margin: 0.15rem 0 0;
    color: var(--text-muted);
    line-height: 1.5;
  }
</style>
