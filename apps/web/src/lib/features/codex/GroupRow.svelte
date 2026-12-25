<script lang="ts">
  // One genus, or one group of another kind: a line that opens into its species
  // with their colours. Nothing of them is drawn while it is shut: there are
  // some nine hundred.
  import { ChevronRight } from '@lucide/svelte';
  import { millions } from '$lib/words/figures';
  import EntryChip from './EntryChip.svelte';
  import Glyph from './Glyph.svelte';
  import type { GenusRow } from './codex';

  let {
    row,
    kind,
    open,
    pressed,
    ontoggle,
    onentry,
  }: {
    row: GenusRow;
    kind: string;
    open: boolean;
    /** The entry that is open beside the page. */
    pressed: string | null;
    ontoggle: () => void;
    onentry: (key: string) => void;
  } = $props();
  const id = $props.id();
  /** Things without colours are chips of their own, side by side. */
  const plain = $derived(
    row.species.every(({ species }) => species.colours.length === 0),
  );
</script>

<li class={['group', { open, some: row.found > 0 }]} data-testid="codex-group">
  <h3>
    <button
      type="button"
      aria-expanded={open}
      aria-controls={open ? `${id}-in` : undefined}
      style:--share={row.found / row.of}
      onclick={ontoggle}
    >
      <Glyph group={row.genus} {kind} />
      <span class="name">{row.genus}</span>
      <span class="dots" aria-hidden="true"
        >{#each row.hues.slice(0, 9) as hue (hue)}<i style:background={hue}
          ></i>{/each}</span
      >
      <span class="count" title="Of all there are, wherever they are found"
        >{#if row.found > 0}<strong>{row.found}</strong> of {row.of}{:else}{row.of}{/if}</span
      >
      <ChevronRight size={18} aria-hidden="true" class="turn" />
    </button>
  </h3>
  {#if open}
    <div class="in" id={`${id}-in`}>
      {#if plain}
        <div class="chips">
          {#each row.species as { entries } (entries[0].key)}
            <EntryChip
              entry={entries[0]}
              open={pressed === entries[0].key}
              onpress={() => onentry(entries[0].key)}
            />
          {/each}
        </div>
      {:else}
        {#each row.species as { species, entries, found, of } (species.code)}
          <section data-species={species.code}>
            <h4>
              {species.name}
              <small
                >{found} of {of}{#if species.value_cr}<span
                    title="What a sample of it pays"
                    >{millions(species.value_cr)}</span
                  >{/if}</small
              >
            </h4>
            <div class="chips">
              {#each entries as entry (entry.key)}
                <EntryChip
                  {entry}
                  open={pressed === entry.key}
                  onpress={() => onentry(entry.key)}
                />
              {/each}
            </div>
          </section>
        {/each}
      {/if}
    </div>
  {/if}
</li>

<style>
  .group {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--panel);
    overflow: hidden;
  }
  h3 {
    margin: 0;
  }
  h3 button {
    --glyph: 1.75rem;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto auto;
    gap: 0.75rem;
    align-items: center;
    width: 100%;
    min-height: 3.1rem;
    padding: 0.35rem 0.8rem;
    border: 0;
    border-radius: 0;
    background:
      linear-gradient(
          90deg,
          var(--neon) calc(var(--share) * 100%),
          transparent 0
        )
        0 100% / 100% 2px no-repeat,
      var(--row-face);
    box-shadow: none;
    color: var(--text-dim);
    text-align: left;
  }
  .some h3 button {
    color: var(--neon-hi);
  }
  h3 button:hover {
    filter: brightness(1.15);
  }
  h3 button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  /* Nothing of it yet: smaller, and two beside each other (MyCodex). */
  .group:not(.some, .open) h3 button {
    --glyph: 1.35rem;
    min-height: 2.6rem;
    gap: 0.55rem;
  }
  .group:not(.some, .open) .name {
    color: var(--text-muted);
    font-size: 0.95rem;
  }
  .name {
    color: var(--name);
    font-family: var(--font-hud);
    font-size: 1.08rem;
    font-weight: 700;
    line-height: 1.15;
  }
  .count {
    color: var(--text-muted);
    font-size: 0.82rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .count strong {
    color: var(--name);
    font-size: 1rem;
  }
  .dots {
    display: flex;
    flex-wrap: wrap;
    justify-content: end;
  }
  .dots i {
    width: 0.85rem;
    height: 0.85rem;
    margin-left: -0.2rem;
    border: 1.5px solid var(--bg-deep);
    border-radius: 50%;
  }
  h3 :global(.turn) {
    color: var(--text-muted);
    transition: transform 160ms var(--ease);
  }
  .open h3 :global(.turn) {
    transform: rotate(90deg);
  }
  .in {
    display: grid;
    gap: 0.9rem;
    padding: 0.8rem 0.9rem 1rem;
    border-top: 1px solid var(--line);
  }
  h4 {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.7rem;
    margin: 0 0 0.4rem;
    color: var(--name);
    font-size: 0.95rem;
    font-weight: 650;
  }
  small {
    color: var(--text-muted);
    font-size: 0.78rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  small span {
    margin-left: 0.7rem;
    color: var(--neon-hi);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  @media (max-width: 40rem) {
    h3 button {
      gap: 0.55rem;
    }
    .dots i:nth-child(n + 5) {
      display: none;
    }
  }
</style>
