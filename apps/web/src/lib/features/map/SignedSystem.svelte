<script lang="ts">
  // One system with its sign in the lists beside the map: pressed, its card opens.
  import CopyText from '$lib/components/CopyText.svelte';
  import Sign from '$lib/galaxy-map/marks/Sign.svelte';
  import type { Listed } from './exobiology-view';

  let {
    row,
    picked,
    onpick,
  }: {
    row: Listed;
    picked: string | null;
    onpick: (id64: string) => void;
  } = $props();
</script>

<li class:picked={row.id64 === picked}>
  <button
    type="button"
    data-map-pick={row.id64}
    onclick={() => onpick(row.id64)}
  >
    <Sign of={row.sign} size={23} number={row.number} share={row.share} />
    <span class="what">
      <b>{row.name}</b>
      {#if row.words}<small>{row.words}</small>{/if}
      {#if row.more}<small>{row.more}</small>{/if}
    </span>
    {#if row.pay}<span class="pay">{row.pay}</span>{/if}
  </button>
  <CopyText text={row.copy ?? row.name} />
</li>

<style>
  li {
    display: flex;
    align-items: center;
    min-width: 0;
    padding-right: 0.3rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--row-face);
  }
  li.picked {
    border-color: var(--accent);
  }
  button[data-map-pick] {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
    min-height: 2.7rem;
    padding: 0.25rem 0.3rem 0.25rem 0.6rem;
    border: 0;
    background: none;
    color: var(--text);
    text-align: left;
    cursor: pointer;
  }
  .what {
    display: grid;
    flex: 1;
    min-width: 0;
    line-height: 1.3;
  }
  .what b {
    overflow: hidden;
    color: var(--name);
    font-size: 0.84rem;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .what small {
    color: var(--text-muted);
    font-size: 0.75rem;
  }
  .pay {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 600;
    white-space: nowrap;
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
</style>
