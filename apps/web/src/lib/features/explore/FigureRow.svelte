<script lang="ts">
  // A few figures side by side, each large with its name under it.
  import type { WordId } from '$lib/words/glossary';
  import Term from './Term.svelte';

  let {
    figures,
  }: {
    figures: ReadonlyArray<{
      label: string;
      text: string;
      /** The glossary's entry that says what the name means. */
      means?: WordId;
      /** To think of first. */
      care?: boolean;
    }>;
  } = $props();
</script>

{#if figures.length}
  <dl class="figures">
    {#each figures as figure (figure.label)}
      <div>
        <dt>
          {#if figure.means}<Term
              of={figure.means}
              label={figure.label}
            />{:else}{figure.label}{/if}
        </dt>
        <dd class:care={figure.care}>{figure.text}</dd>
      </div>
    {/each}
  </dl>
{/if}

<style>
  .figures {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem 1.4rem;
    margin: 0;
  }
  div {
    display: grid;
  }
  dt {
    order: 1;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  dd {
    margin: 0;
    color: var(--text);
    font-family: var(--font-hud);
    font-size: 1.7rem;
    font-weight: 700;
    line-height: 1.05;
  }
  @media (max-width: 30rem) {
    .figures {
      gap: 0.4rem 1rem;
    }
    dt {
      font-size: 0.75rem;
    }
    dd {
      font-size: 1.35rem;
    }
  }
  /* The narrowest phones: Find's four still stand in one row. */
  @media (max-width: 24rem) {
    .figures {
      column-gap: 0.6rem;
    }
  }
  .care {
    color: var(--warn);
  }
</style>
