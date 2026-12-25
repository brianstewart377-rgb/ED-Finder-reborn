<script lang="ts">
  // The regions by name, for a reader, a phone, or whoever likes a list better
  // than a map: where they are first, then where most is found, then the others.
  import type { CodexRegion } from '$lib/api/client';
  import type { Known } from './codex';

  let {
    regions,
    known,
    words,
    here,
    selected,
    onpick,
  }: {
    regions: readonly CodexRegion[];
    known: Known;
    words: (region: number) => string;
    here: number | null;
    selected: number | null;
    onpick: (region: number | null) => void;
  } = $props();
  const foundIn = (id: number) => known.regions.get(id)?.entries.size ?? 0;
  const rows = $derived(
    regions.toSorted(
      (one, other) =>
        Number(other.id === here) - Number(one.id === here) ||
        foundIn(other.id) - foundIn(one.id) ||
        one.name.localeCompare(other.name),
    ),
  );
</script>

<ul aria-label="Regions" data-testid="codex-region-list">
  {#each rows as { id, name } (id)}
    <li>
      <button
        type="button"
        aria-pressed={id === selected}
        onclick={() => onpick(id === selected ? null : id)}
      >
        <strong>{name}</strong>
        <span
          >{#if id === here}<em>You are here.</em>{/if}
          {words(id)}</span
        >
      </button>
    </li>
  {/each}
</ul>

<style>
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(14rem, 100%), 1fr));
    align-content: start;
    gap: 0.3rem;
    /* Under the keys that stand on the picture. */
    height: calc(100% - 3.6rem);
    margin: 3.6rem 0 0;
    padding: 0 0.5rem 0.5rem;
    overflow-y: auto;
    list-style: none;
  }
  button {
    display: grid;
    width: 100%;
    min-height: 2.9rem;
    align-content: center;
    padding: 0.35rem 0.65rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel-sunken);
    box-shadow: none;
    color: var(--text);
    text-align: left;
  }
  button:hover {
    border-color: var(--key-line-lit);
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
  }
  [aria-pressed='true'] {
    border-color: var(--neon);
    background: var(--neon-soft);
  }
  strong {
    font-size: 0.88rem;
    font-weight: 650;
    line-height: 1.25;
  }
  span {
    color: var(--text-muted);
    font-size: 0.76rem;
    font-weight: 450;
    line-height: 1.3;
  }
  em {
    color: var(--ok);
    font-style: normal;
    font-weight: 600;
  }
</style>
