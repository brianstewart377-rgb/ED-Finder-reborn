<script lang="ts">
  // Lines on a system's card on the map, each with its sign, in one frame.
  import type { Snippet } from 'svelte';
  import Sign from '$lib/galaxy-map/marks/Sign.svelte';
  import type { CardLine } from './card-lines';

  let {
    lines = [],
    more,
  }: {
    lines?: readonly CardLine[];
    /** Lines of another kind after them: each an `li`. */
    more?: Snippet;
  } = $props();
</script>

<ul>
  {#each lines as line, n (n)}
    <li data-card-line={line.sign}>
      <Sign of={line.sign} size={22} number={line.number} share={line.share} />
      <span class="what">
        <b>{line.title}</b>
        {#each line.says as words (words)}<small>{words}</small>{/each}
      </span>
      {#if line.pay}
        <span class="pay"
          >{line.pay}{#if line.means}<small>{line.means}</small>{/if}</span
        >
      {/if}
    </li>
  {/each}
  {@render more?.()}
</ul>

<style>
  ul {
    margin: 0;
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--well-face);
    list-style: none;
  }
  ul > :global(li) {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.4rem 0.6rem;
  }
  ul > :global(li + li) {
    border-top: 1px solid var(--line);
  }
  ul :global(.what) {
    display: grid;
    flex: 1;
    min-width: 0;
    line-height: 1.3;
  }
  b {
    color: var(--name);
    font-size: 0.86rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  ul :global(small) {
    display: block;
    color: var(--text-muted);
    font-size: 0.76rem;
    line-height: 1.35;
  }
  ul :global(small::first-letter) {
    text-transform: uppercase;
  }
  .pay {
    max-width: 6rem;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 600;
    line-height: 1.15;
    text-align: right;
  }
  ul .pay small {
    font-family: var(--font-sans);
    font-size: 0.75rem;
    font-weight: 400;
  }
  ul .pay small::first-letter {
    text-transform: none;
  }
</style>
