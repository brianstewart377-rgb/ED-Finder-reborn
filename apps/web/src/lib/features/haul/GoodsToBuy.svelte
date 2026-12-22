<script lang="ts">
  // What to buy at one stop, a good to a line with its tonnes at the right: in
  // Haul's Where to buy, in the map's list of stops and on the map's card.
  import { tonnes } from './haul';

  let {
    goods,
    label,
    first = null,
  }: {
    goods: readonly Readonly<{
      name: string;
      tonnes: number;
      /** The station has less than is still to buy. */
      short: boolean;
    }>[];
    label: string;
    /** Show this many until the rest are asked for; null shows them all. */
    first?: number | null;
  } = $props();

  let all = $state(false);
  // One line for "and 1 more" would be no shorter than the good itself.
  const more = $derived(
    first !== null && goods.length > first + 1 ? goods.length - first : 0,
  );
  const shown = $derived(more && !all ? goods.slice(0, first!) : goods);
</script>

<ul class="goods" aria-label={label}>
  {#each shown as good (good.name)}
    <li>
      <span>{good.name}</span>
      <b>{tonnes(good.tonnes)}</b>{#if good.short}
        <small>all it has</small>{/if}
    </li>
  {/each}
</ul>
{#if more}
  <button
    type="button"
    aria-expanded={all}
    onclick={() => (all = !all)}
    data-more-goods>{all ? 'Show fewer' : `and ${more} more`}</button
  >
{/if}

<style>
  /* As many columns as there is room for: one on the map, more in Haul. */
  .goods {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(13rem, 100%), 1fr));
    column-gap: 1.75rem;
    margin: 0.3rem 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.4rem;
    padding: 0.1rem 0;
  }
  b {
    margin-left: auto;
    color: var(--number);
    font-variant-numeric: tabular-nums;
  }
  small {
    flex-basis: 100%;
    color: var(--warn);
    text-align: right;
  }
  button {
    min-height: 1.75rem;
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon);
    font-size: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
</style>
