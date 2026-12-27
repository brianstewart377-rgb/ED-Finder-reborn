<script lang="ts">
  // The Map page's layers and how the map looks, drawn from the plain lists
  // in $lib/galaxy-map/layers.ts. Nothing here is about any one layer.
  //
  // A layer is one line: its name, how many it has, its switch, and an arrow
  // that opens the rest (what it is, how it stands, its colours, its list).
  // The lines are in groups that fold. A layer in trouble says so whatever is
  // folded. What was opened and shut is kept in the browser.
  import { figure } from '$lib/words/figures';
  import type { Snippet } from 'svelte';
  import { ChevronRight } from '@lucide/svelte';
  import CopyText from '$lib/components/CopyText.svelte';
  import {
    MAP_LAYER_GROUPS,
    MAP_LAYERS,
    MAP_LOOKS,
    type MapData,
    type MapLayer,
    type MapLayerGroupId,
    type MapLayerId,
    type MapLookId,
  } from '$lib/galaxy-map/layers';
  import type { MapLayerPreferences } from '$lib/persistence/map-layers';
  import { mapPanel } from '$lib/persistence/stores';

  /** How many systems a layer's list shows: enough to choose from. */
  const LISTED = 50;

  let {
    data,
    on,
    hidden,
    signedIn,
    signedOutHint,
    trouble,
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
    /** The layers with something to say that must not be folded away. */
    trouble: ReadonlySet<MapLayerId>;
    /** How a layer stands: words, and a Retry or a link where one helps. */
    status: Snippet<[MapLayerId, string]>;
    onswitch: (id: MapLayerId | MapLookId) => void;
    onhide: (group: string) => void;
    /** A system in a layer's list was pressed. */
    onpick: (id64: string) => void;
  } = $props();

  const layers = $derived(
    MAP_LAYERS.filter(
      (layer: MapLayer) =>
        (signedIn || !layer.signedInOnly) && (layer.there?.(data) ?? true),
    ).map((layer: MapLayer & { id: MapLayerId }) => {
      const drawing = on[layer.id] ? layer.draw(data) : null;
      const counts: Record<string, number> = {};
      for (const { groups } of drawing?.systems ?? [])
        for (const name of groups) counts[name] = (counts[name] ?? 0) + 1;
      return {
        ...layer,
        colours: (drawing?.groups ?? []).map((group) => ({
          ...group,
          count: counts[group.name] ?? 0,
        })),
        systems: drawing ? layer.list(data) : [],
        many: drawing ? layer.count(data) : null,
        words: layer.says(data),
      };
    }),
  );
  /** Every group with what is in it, and how many of those are on. */
  const groups = $derived(
    MAP_LAYER_GROUPS.map((group) => {
      const own = layers.filter((layer) => layer.group === group.id);
      const switches = group.id === 'galaxy' ? MAP_LOOKS : own;
      return {
        ...group,
        layers: own,
        lit: switches.filter((one) => on[one.id]).length,
      };
    }),
  );

  const groupOpen = (id: MapLayerGroupId, startsOpen: boolean): boolean =>
    $mapPanel.value[`group:${id}`] ?? startsOpen;
  const layerOpen = (id: MapLayerId): boolean =>
    $mapPanel.value[`layer:${id}`] ?? false;
  const fold = (name: string, open: boolean): boolean =>
    mapPanel.set({ ...$mapPanel.value, [name]: open });
</script>

<div class="groups" role="group" aria-label="Layers">
  {#each groups as group (group.id)}
    {@const open = groupOpen(group.id, group.startsOpen)}
    <section
      class="group"
      aria-labelledby={`map-group-${group.id}`}
      data-map-group={group.id}
    >
      <h2>
        <button
          type="button"
          class="group-fold"
          aria-expanded={open}
          onclick={() => fold(`group:${group.id}`, !open)}
        >
          <ChevronRight aria-hidden="true" size={16} />
          <span id={`map-group-${group.id}`}>{group.name}</span>
          <span class="lit">{group.lit ? `${group.lit} on` : 'none on'}</span>
        </button>
      </h2>
      {#if group.id === 'mine'}<div hidden={!open}>
          {@render signedOutHint()}
        </div>{/if}
      <ul class="layers">
        {#each group.layers as layer (layer.id)}
          {@const inTrouble = trouble.has(layer.id)}
          {@const details = open && layerOpen(layer.id)}
          <li data-map-layer={layer.id} hidden={!open && !inTrouble}>
            <div class="line">
              <button
                type="button"
                class="layer-fold"
                aria-label={`Details of ${layer.name}`}
                aria-expanded={details}
                aria-controls={`map-details-${layer.id}`}
                data-layer-details={layer.id}
                onclick={() => {
                  if (!open) fold(`group:${group.id}`, true);
                  fold(`layer:${layer.id}`, !details);
                }}><ChevronRight aria-hidden="true" size={16} /></button
              >
              <button
                type="button"
                class="layer-switch"
                role="switch"
                aria-checked={on[layer.id]}
                aria-describedby={`map-layer-${layer.id}`}
                data-layer-switch={layer.id}
                onclick={() => onswitch(layer.id)}
              >
                <span class="name">{layer.name}</span>
                {#if layer.colours.length}<span
                    class="swatch"
                    style:background={`rgb(${layer.colours[0].color.join(', ')})`}
                    aria-hidden="true"
                  ></span>{/if}
                {#if layer.many}<span class="many" aria-hidden="true"
                    >{layer.many}</span
                  >{/if}
                <span class="knob" aria-hidden="true"></span>
              </button>
            </div>
            <div
              id={`map-details-${layer.id}`}
              class="details"
              hidden={!details && !inTrouble}
            >
              <p id={`map-layer-${layer.id}`} class="about" hidden={!details}>
                {layer.about}
              </p>
              {@render status(layer.id, layer.words)}
              <div hidden={!details}>
                {#if layer.colours.length > 1}
                  <details>
                    <summary>Colours</summary>
                    <ul class="colours">
                      {#each layer.colours as colour (colour.name)}
                        <li>
                          <label>
                            <input
                              type="checkbox"
                              checked={!hidden.has(colour.name)}
                              onchange={() => onhide(colour.name)}
                            />
                            <span
                              class="swatch"
                              style:background={`rgb(${colour.color.join(', ')})`}
                              aria-hidden="true"
                            ></span>
                            {colour.name}{colour.count
                              ? ` (${figure(colour.count)})`
                              : ''}
                          </label>
                        </li>
                      {/each}
                    </ul>
                  </details>
                {/if}
                {#if layer.systems.length}
                  <details data-map-list={layer.id} open>
                    <summary
                      >{layer.notes
                        ? `${layer.notes.title} (${layer.systems.length > LISTED ? `first ${LISTED} of ` : ''}${figure(layer.systems.length)})`
                        : layer.systems.length > LISTED
                          ? `First ${LISTED} of ${figure(layer.systems.length)} systems`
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
                            >{system.name}{#if note}<span class="note"
                                >{note}</span
                              >{/if}</button
                          >{#if layer.notes}<CopyText text={system.name} />{/if}
                        </li>
                      {/each}
                    </ol>
                  </details>
                {/if}
              </div>
            </div>
          </li>
        {/each}
      </ul>
      {#if group.id === 'galaxy'}
        <ul class="looks" hidden={!open}>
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
      {/if}
    </section>
  {/each}
</div>

<style>
  [hidden] {
    display: none !important;
  }
  h2 {
    margin: 0;
    font-size: 1.1rem;
    line-height: 1.2;
  }
  ul,
  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .groups {
    display: grid;
    gap: 0.6rem;
  }
  /* A group is one plate; its layers are lines on it. */
  .group {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--row-face);
  }
  .group-fold {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    width: 100%;
    min-height: 2.35rem;
    padding: 0.2rem 0.75rem 0.2rem 0.5rem;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--heading);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .lit {
    margin-left: auto;
    color: var(--text-muted);
    font-family: var(--font-sans);
    font-size: 0.78rem;
    font-weight: 500;
  }
  .group-fold :global(svg),
  .layer-fold :global(svg) {
    flex: none;
    transition: transform 0.16s var(--ease);
  }
  [aria-expanded='true'] > :global(svg) {
    transform: rotate(90deg);
  }
  .layers > li {
    border-top: 1px solid var(--line);
  }
  .line {
    display: flex;
    align-items: center;
    padding-right: 0.75rem;
  }
  .layer-fold {
    display: grid;
    flex: none;
    place-items: center;
    width: 2rem;
    height: 2.2rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    cursor: pointer;
  }
  .group-fold:hover,
  .layer-fold:hover {
    color: var(--accent);
  }
  .layer-switch {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 0.45rem;
    min-width: 0;
    min-height: 2.2rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    font-family: var(--font-hud);
    font-size: 1rem;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
  }
  .layer-switch[aria-checked='true'] {
    color: var(--text);
  }
  .many {
    margin-left: auto;
    color: var(--number);
    font-size: 0.92rem;
    font-variant-numeric: tabular-nums;
  }
  .knob {
    position: relative;
    flex: 0 0 2.1rem;
    height: 1.15rem;
    margin-left: auto;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-pill);
    background: var(--well-face);
  }
  .many + .knob {
    margin-left: 0.15rem;
  }
  .knob::after {
    position: absolute;
    top: 0.125rem;
    left: 0.125rem;
    width: 0.775rem;
    height: 0.775rem;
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
    transform: translateX(0.95rem);
  }
  button:focus-visible,
  summary:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
  .layer-fold:focus-visible,
  .group-fold:focus-visible {
    outline-offset: -3px;
  }
  .details {
    padding: 0 0.75rem 0.65rem;
  }
  .about {
    margin: 0 0 0.25rem;
    color: var(--text-muted);
    font-size: 0.78rem;
    line-height: 1.4;
  }
  .swatch {
    flex: 0 0 0.65rem;
    width: 0.65rem;
    height: 0.65rem;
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
  .colours,
  .systems {
    margin-top: 0.25rem;
  }
  .systems {
    position: relative;
    display: grid;
    gap: 0.25rem;
    max-height: 16rem;
    /* The copy key's room to press is wider than the key. */
    overflow: hidden auto;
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
    padding: 0.35rem 0.75rem 0.55rem;
    border-top: 1px solid var(--line);
  }
  @media (prefers-reduced-motion: reduce) {
    .knob::after,
    .group-fold :global(svg),
    .layer-fold :global(svg) {
      transition: none;
    }
  }
</style>
