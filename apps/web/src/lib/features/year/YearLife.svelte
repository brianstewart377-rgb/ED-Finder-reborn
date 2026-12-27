<script lang="ts">
  // The life they sampled, by kind, the most first: a player's picture where the
  // site has one, else the codex's own drawing. What a kind pays is not said.
  import type { YearLife } from '$lib/api/client';
  import Panel from '$lib/components/kit/Panel.svelte';
  import Glyph from '$lib/features/codex/Glyph.svelte';
  import { counted } from '$lib/features/exobiology/my-samples';
  import { figure } from '$lib/words/figures';

  let { life }: { life: readonly YearLife[] } = $props();

  /** So many are shown; the rest are named. */
  const SHOWN = 8;
  const first = $derived(life.slice(0, SHOWN));
  const rest = $derived(life.slice(SHOWN));
  let missing = $state<readonly string[]>([]);
  const kinds = (one: YearLife) =>
    one.species.length === 1
      ? one.species[0].name === one.name
        ? ''
        : one.species[0].name
      : `${one.species.length} species, most ${one.species[0].name}`;
</script>

<Panel title="Life you sampled" data-testid="year-life">
  <ul>
    {#each first as one (one.name)}
      <li>
        {#if one.picture && !missing.includes(one.name)}
          <figure>
            <img
              src={one.picture.thumb}
              alt=""
              width="160"
              height="100"
              loading="lazy"
              decoding="async"
              onerror={() => (missing = [...missing, one.name])}
            />
            <figcaption>{one.picture.credit}</figcaption>
          </figure>
        {:else}
          <div class="drawn"><Glyph group={one.name} kind="life" /></div>
        {/if}
        <p>
          <strong>{figure(one.samples)}</strong>
          <span>{one.name}</span>
          {#if kinds(one)}<small>{kinds(one)}</small>{/if}
        </p>
      </li>
    {/each}
  </ul>
  {#if rest.length}
    <p class="rest">
      And {rest
        .map(({ name, samples }) => `${counted(samples, name, name)}`)
        .join(', ')}.
    </p>
  {/if}
</Panel>

<style>
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
    gap: 0.8rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--well-face);
    box-shadow: var(--shadow-well);
  }
  figure {
    margin: 0;
  }
  img {
    display: block;
    width: 100%;
    height: auto;
    aspect-ratio: 16 / 10;
    object-fit: cover;
  }
  figcaption {
    padding: 0.25rem 0.6rem 0;
    color: var(--text-muted);
    font-size: 0.68rem;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
  .drawn {
    display: grid;
    place-items: center;
    aspect-ratio: 16 / 10;
    color: var(--accent);
    --glyph: 4.5rem;
  }
  p {
    margin: 0;
  }
  li p {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: baseline;
    gap: 0 0.5rem;
    padding: 0.45rem 0.6rem 0.6rem;
  }
  strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.7rem;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }
  li span {
    color: var(--name);
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  small {
    grid-column: 1 / -1;
    color: var(--text-muted);
    font-size: 0.75rem;
    line-height: 1.3;
  }
  .rest {
    margin-top: 0.8rem;
    font-size: 0.85rem;
  }
</style>
