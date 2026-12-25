<script lang="ts">
  // What there is to look at, a key for each kind, with how much of it is found.
  import { figure } from '$lib/words/figures';
  import { KINDS, type Counts, type Kind } from './codex';
  import Glyph from './Glyph.svelte';

  let {
    kind,
    of,
    onpick,
  }: {
    kind: Kind;
    of: ReadonlyMap<Kind, Counts>;
    onpick: (kind: Kind) => void;
  } = $props();
</script>

<div class="kinds" role="group" aria-label="What to look at">
  {#each KINDS as { id, text } (id)}
    {@const { found = 0, of: all = 0 } = of.get(id) ?? {}}
    <button
      type="button"
      class="cut-key"
      aria-pressed={id === kind}
      onclick={() => onpick(id)}
      style:--share={all ? found / all : 0}
      data-testid={`codex-kind-${id}`}
    >
      <Glyph group="" kind={id} />
      <span class="name">{text}</span>
      <span class="count"
        ><strong>{figure(found)}</strong> of {figure(all)}</span
      >
      <i aria-hidden="true"></i>
    </button>
  {/each}
</div>

<style>
  .kinds {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr));
    gap: 0.5rem;
    margin-bottom: 0.9rem;
  }
  button {
    --glyph: 1.9rem;
    position: relative;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    column-gap: 0.65rem;
    align-items: center;
    min-height: 3.6rem;
    padding: 0.45rem 0.8rem 0.65rem;
    overflow: hidden;
    border: 1.5px solid var(--key-line);
    border-radius: var(--radius-key);
    background: var(--key-face);
    background-origin: border-box;
    box-shadow: var(--shadow-key);
    color: var(--key-text);
    text-align: left;
  }
  button :global(svg) {
    grid-row: 1 / 3;
  }
  button:hover {
    border-color: var(--key-line-lit);
  }
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  button[aria-pressed='true'] {
    border-color: var(--menu-on-line);
    background: var(--menu-on-face);
    box-shadow: var(--shadow-menu-on);
    color: var(--menu-on-text);
  }
  .name {
    align-self: end;
    font-family: var(--font-hud);
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1.1;
  }
  .count {
    align-self: start;
    font-size: 0.78rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  /* How far along, on the key's own foot. */
  i {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    height: 3px;
    background: linear-gradient(
      90deg,
      var(--neon) calc(var(--share) * 100%),
      var(--panel-sunken) 0
    );
  }
  @media (max-width: 40rem) {
    .kinds {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    button {
      --glyph: 1.4rem;
      column-gap: 0.4rem;
      padding-inline: 0.45rem;
    }
    .name {
      font-size: 0.92rem;
    }
    .count {
      font-size: 0.72rem;
    }
  }
</style>
