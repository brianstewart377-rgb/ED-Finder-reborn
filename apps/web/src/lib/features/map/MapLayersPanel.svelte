<script lang="ts">
  // The Map page's layers and how the map looks, drawn from the plain lists
  // in $lib/galaxy-map/layers.ts. Nothing here is about any one layer.
  import type { Snippet } from 'svelte';
  import CopyText from '$lib/components/CopyText.svelte';
  import {
    MAP_LAYERS,
    MAP_LOOKS,
    type MapData,
    type MapLayer,
    type MapLayerId,
    type MapLookId,
  } from '$lib/galaxy-map/layers';
  import type { MapLayerPreferences } from '$lib/persistence/map-layers';

  /** How many systems a layer's list shows: enough to choose from. */
  const LISTED = 50;

  let {
    data,
    on,
    hidden,
    signedIn,
    signedOutHint,
    status,
    onswitch,
    onhide,
    onpick,
  }: {
    data: MapData;
    /** Which switches are on. */
    on: MapLayerPreferences;
    /** The groups of a layer that are switched off by themselves. */
    hidden: ReadonlySet<string>;
    /** Whether the layers about the member's own systems are there. */
    signedIn: boolean;
    /** Said in their place when they are not. */
    signedOutHint: Snippet;
    /** How a layer stands: words, and a Retry or a link where one helps. */
    status: Snippet<[MapLayerId, string]>;
    onswitch: (id: MapLayerId | MapLookId) => void;
    onhide: (group: string) => void;
    /** A system in a layer's list was pressed. */
    onpick: (id64: string) => void;
  } = $props();

  const layers = $derived(
    MAP_LAYERS.filter((layer: MapLayer) => signedIn || !layer.signedInOnly).map(
      (layer: MapLayer & { id: MapLayerId }) => {
        const drawing = on[layer.id] ? layer.draw(data) : null;
        const counts: Record<string, number> = {};
        for (const { groups } of drawing?.systems ?? [])
          for (const name of groups) counts[name] = (counts[name] ?? 0) + 1;
        return {
          ...layer,
          groups: (drawing?.groups ?? []).map((group) => ({
            ...group,
            count: counts[group.name] ?? 0,
          })),
          systems: drawing ? layer.list(data) : [],
          words: layer.says(data),
        };
      },
    ),
  );
</script>

<section aria-labelledby="map-layers-title">
  <h2 id="map-layers-title">Layers</h2>
  {@render signedOutHint()}
  <ul class="layers">
    {#each layers as layer (layer.id)}
      <li data-map-layer={layer.id}>
        <button
          type="button"
          class="layer-switch"
          role="switch"
          aria-checked={on[layer.id]}
          aria-describedby={`map-layer-${layer.id}`}
          data-layer-switch={layer.id}
          onclick={() => onswitch(layer.id)}
        >
          {#if layer.groups.length === 1}<span
              class="swatch"
              style:background={`rgb(${layer.groups[0].color.join(', ')})`}
              aria-hidden="true"
            ></span>{/if}
          <span>{layer.name}</span>
          <span class="knob" aria-hidden="true"></span>
        </button>
        <p id={`map-layer-${layer.id}`} class="about">{layer.about}</p>
        {@render status(layer.id, layer.words)}
        {#if layer.groups.length > 1}
          <details>
            <summary>Colours</summary>
            <ul class="groups">
              {#each layer.groups as group (group.name)}
                <li>
                  <label>
                    <input
                      type="checkbox"
                      checked={!hidden.has(group.name)}
                      onchange={() => onhide(group.name)}
                    />
                    <span
                      class="swatch"
                      style:background={`rgb(${group.color.join(', ')})`}
                      aria-hidden="true"
                    ></span>
                    {group.name}{group.count
                      ? ` (${group.count.toLocaleString('en-GB')})`
                      : ''}
                  </label>
                </li>
              {/each}
            </ul>
          </details>
        {/if}
        {#if layer.systems.length}
          <details data-map-list={layer.id} open={layer.notes !== undefined}>
            <summary
              >{layer.notes
                ? `${layer.notes.title} (${layer.systems.length > LISTED ? `first ${LISTED} of ` : ''}${layer.systems.length.toLocaleString('en-GB')})`
                : layer.systems.length > LISTED
                  ? `First ${LISTED} of ${layer.systems.length.toLocaleString('en-GB')} systems`
                  : layer.systems.length === 1
                    ? 'The 1 system'
                    : `The ${layer.systems.length} systems`}</summary
            >
            <ol class="systems">
              {#each layer.systems.slice(0, LISTED) as system (system.id64)}
                {@const note = layer.notes?.of(data, system.id64)}
                <li>
                  <button
                    type="button"
                    data-map-pick={system.id64}
                    onclick={() => onpick(system.id64)}
                    >{system.name}{#if note}<span class="note">{note}</span
                      >{/if}</button
                  >{#if layer.notes}<CopyText text={system.name} />{/if}
                </li>
              {/each}
            </ol>
          </details>
        {/if}
      </li>
    {/each}
  </ul>
</section>

<section aria-labelledby="map-looks-title">
  <h2 id="map-looks-title">How the map looks</h2>
  <ul class="looks">
    {#each MAP_LOOKS as look (look.id)}
      <li>
        <label
          ><input
            type="checkbox"
            checked={on[look.id]}
            data-look-switch={look.id}
            onchange={() => onswitch(look.id)}
          />
          {look.name}</label
        >
      </li>
    {/each}
  </ul>
</section>

<style>
  h2 {
    margin: 0 0 0.6rem;
    font-size: 1.25rem;
    line-height: 1.2;
  }
  ul,
  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .layers {
    display: grid;
    gap: 0.5rem;
  }
  /* Each layer on a plate of its own; one that is on has a lit edge. */
  .layers > li {
    padding: 0.45rem 0.75rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--row-face);
    transition: border-color 0.16s var(--ease);
  }
  .layers > li:has(> [aria-checked='true']) {
    border-color: var(--number-line);
  }
  .layer-switch {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    min-height: 2rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text);
    font-family: var(--font-hud);
    font-size: 1.05rem;
    font-weight: 700;
    text-align: left;
    cursor: pointer;
  }
  .knob {
    position: relative;
    flex: 0 0 2.4rem;
    height: 1.3rem;
    margin-left: auto;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-pill);
    background: var(--well-face);
  }
  .knob::after {
    position: absolute;
    top: 0.125rem;
    left: 0.125rem;
    width: 0.925rem;
    height: 0.925rem;
    border-radius: calc(var(--radius-pill) - 3px);
    background: var(--text-muted);
    content: '';
    transition: transform 0.18s var(--ease);
  }
  .layer-switch:hover > .knob {
    border-color: var(--key-line-lit);
  }
  [aria-checked='true'] > .knob {
    border-color: var(--accent);
    background: var(--accent);
  }
  [aria-checked='true'] > .knob::after {
    background: var(--accent-text);
    transform: translateX(1.1rem);
  }
  button:focus-visible,
  summary:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .about {
    margin: 0.1rem 0 0.25rem;
    color: var(--text-muted);
    font-size: 0.78rem;
    line-height: 1.4;
  }
  .swatch {
    flex: 0 0 0.75rem;
    width: 0.75rem;
    height: 0.75rem;
    border: 1px solid var(--line-strong);
    border-radius: 50%;
  }
  details {
    margin-top: 0.3rem;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  summary {
    cursor: pointer;
  }
  label {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    min-height: 1.6rem;
    font-size: 0.82rem;
    cursor: pointer;
  }
  .groups,
  .systems {
    margin-top: 0.25rem;
  }
  .systems {
    position: relative;
    display: grid;
    gap: 0.25rem;
    max-height: 16rem;
    overflow: auto;
    scrollbar-width: thin;
  }
  .systems li {
    display: flex;
    align-items: center;
  }
  .note {
    display: block;
    color: var(--text-muted);
    font-size: 0.76rem;
  }
  .systems [data-map-pick] {
    flex: 1;
    min-width: 0;
    min-height: 2.1rem;
    padding: 0.3rem 0.65rem;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--well-face);
    color: var(--text);
    font-size: 0.82rem;
    text-align: left;
    cursor: pointer;
  }
  .systems [data-map-pick]:is(:hover, :focus-visible) {
    border-color: var(--key-line-lit);
    background: var(--menu-lit-face);
  }
  .systems [data-map-pick]:active {
    background: var(--neon-soft);
  }
  .looks {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0 0.5rem;
  }
  @media (prefers-reduced-motion: reduce) {
    .layers > li,
    .knob::after {
      transition: none;
    }
  }
</style>
