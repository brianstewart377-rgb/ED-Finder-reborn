<script lang="ts" generics="T extends string">
  // The key of a view: its signs with how many of each are on the map. Each line is a
  // switch: pressed, its signs go or come back.
  import Sign from '$lib/galaxy-map/marks/Sign.svelte';
  import { SIGNS, type SignId } from '$lib/galaxy-map/marks/signs';
  import type { KeyRow } from './exobiology-view';

  let {
    rows,
    off,
    many,
    onswitch,
  }: {
    rows: readonly KeyRow<T>[];
    off: ReadonlySet<T>;
    /** What stands for a number that is not there. */
    many: (row: T) => string;
    onswitch: (row: T) => void;
  } = $props();
  const signOf = (id: string): SignId | null =>
    id in SIGNS ? (id as SignId) : null;
</script>

<ul class="key">
  {#each rows as row (row.id)}
    {@const sign = row.signs?.[0] ?? signOf(row.id)}
    <li>
      <button
        type="button"
        role="switch"
        aria-checked={!off.has(row.id)}
        aria-describedby={row.note ? `map-note-${row.id}` : undefined}
        title={row.about}
        data-map-sign={row.id}
        onclick={() => onswitch(row.id)}
      >
        <span class="sign">
          {#if sign}<Sign of={sign} size={21} share={row.share} />
          {:else}<span class={row.id} aria-hidden="true"
              >{row.id === 'nebulae' ? 'Aa' : ''}</span
            >{/if}
        </span>
        <span class="name">{row.name}</span>
        {#if row.signs && row.signs.length > 1}<span class="others"
            >{#each row.signs.slice(1) as other (other)}<Sign
                of={other}
                size={15}
              />{/each}</span
          >{/if}
        <span class="many" data-map-many={row.id}
          >{row.count ?? many(row.id)}</span
        >
      </button>
      {#if row.note}<p
          class="note"
          id={`map-note-${row.id}`}
          data-map-note={row.id}
        >
          {row.note}
        </p>{/if}
    </li>
  {/each}
</ul>

<style>
  .key,
  .note {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .key {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--row-face);
  }
  .key li + li {
    border-top: 1px solid var(--line);
  }
  .key button {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    width: 100%;
    min-height: 2.3rem;
    padding: 0.2rem 0.75rem;
    border: 0;
    background: none;
    color: var(--text);
    font-size: 0.86rem;
    text-align: left;
    cursor: pointer;
  }
  .key button:hover .name {
    color: var(--accent-hi);
  }
  .key button[aria-checked='false'] {
    color: var(--text-muted);
  }
  .key button[aria-checked='false'] .name {
    text-decoration: line-through;
  }
  .key button[aria-checked='false'] :is(.sign, .others) {
    opacity: 0.35;
  }
  .note {
    color: var(--text-muted);
    line-height: 1.45;
    padding: 0 0.75rem 0.5rem 2.9rem;
    font-size: 0.76rem;
  }
  .sign {
    display: grid;
    flex: 0 0 1.5rem;
    place-items: center;
  }
  .rings {
    width: 1.45rem;
    height: 0.8rem;
    border: 1.5px solid var(--mark-ring);
    border-radius: 50%;
  }
  .others {
    display: flex;
    gap: 0.2rem;
  }
  .nebulae {
    color: var(--mark-nebula);
    font-size: 0.9rem;
    font-style: italic;
  }
  .many {
    margin-left: auto;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 0.95rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .way {
    width: 1.45rem;
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(90deg, var(--mark-path-old), var(--mark-path));
  }
  .reach {
    width: 1.2rem;
    height: 1.2rem;
    border: 1.5px solid var(--mark-home);
    border-radius: 50%;
    background: color-mix(in srgb, var(--mark-home) 22%, transparent);
  }
  .round {
    width: 1.45rem;
    height: 3px;
    border-radius: 2px;
    background: var(--mark-path-old);
  }
  .chain {
    width: 1.45rem;
    height: 4px;
    border-radius: 2px;
    background: linear-gradient(90deg, var(--mark-path-old), var(--mark-path));
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
</style>
