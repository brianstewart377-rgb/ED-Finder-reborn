<script lang="ts">
  import { planSchematic } from '$lib/persistence/stores';
  import { BODY_COLOURS, type BodyLook } from './body-colours';
  import { shortBodyName } from './locations';
  import type { SchematicItem } from './schematic';

  let {
    items,
    selectedRef = null,
    systemName = '',
    onselect = () => {},
    looks = () => null,
  }: {
    items: SchematicItem[];
    /** The drawn item the selected body belongs to, if any. */
    selectedRef?: string | null;
    /** Left off the front of each body's name on screen, as the body list does. */
    systemName?: string;
    /** A body in the drawing was chosen: the body list shows its card. */
    onselect?: (ref: string) => void;
    /** Each body's colour and type in words, as the body list draws it. */
    looks?: (ref: string) => BodyLook | null;
  } = $props();

  const id = $props.id();
  const drawingId = `${id}-drawing`;
  // Shown or folded away, this browser's own choice. Until it has chosen, the
  // drawing is shown on a wide screen and folded on a phone, where it would
  // push the first body below the first screen.
  planSchematic.hydrate();
  let wide = $state(true);
  $effect(() => {
    const query = window.matchMedia?.('(min-width: 641px)');
    if (!query) return;
    const update = () => (wide = query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  });
  const open = $derived(
    $planSchematic.value === 'shown' ||
      ($planSchematic.value !== 'hidden' && wide),
  );

  // One stop on the Tab key for the whole drawing: the arrow keys move along
  // it, as in a toolbar, so the drawing does not add a stop for every body.
  let focusRef = $state<string | null>(null);
  const tabRef = $derived(
    [focusRef, selectedRef].find(
      (ref) => ref !== null && items.some((item) => item.body_ref === ref),
    ) ?? items[0]?.body_ref,
  );
  let list = $state<HTMLOListElement>();

  function moonNote(count: number): string {
    return `+${count} ${count === 1 ? 'moon' : 'moons'}`;
  }
  /** The body's name, then its type, as its title says it. */
  function title(item: SchematicItem): string {
    const look = looks(item.body_ref);
    return look ? `${item.name}, ${look.words}` : item.name;
  }
  function label(item: SchematicItem): string {
    return `${title(item)}${item.moons ? `, ${moonNote(item.moons)}` : ''}: ${item.marker ?? 'no builds'}`;
  }
  /** The key's circle: a few of the body colours side by side. */
  const keyColours = `conic-gradient(${[
    BODY_COLOURS.other_star,
    BODY_COLOURS.icy_body,
    BODY_COLOURS.water_world,
    BODY_COLOURS.gas_giant,
    BODY_COLOURS.rocky_body,
  ]
    .map(
      (colour, at, all) =>
        `${colour} ${(at / all.length) * 100}% ${((at + 1) / all.length) * 100}%`,
    )
    .join(', ')})`;
  /** Drawn size only hints at relative size; the drawing is not to scale. */
  function discSize(item: SchematicItem): number {
    if (item.kind === 'star') return 30;
    if (item.kind === 'belt') return 24;
    return item.radius_km === null
      ? 18
      : Math.min(
          28,
          Math.max(16, 10 + Math.log10(Math.max(1, item.radius_km)) * 4.5),
        );
  }
  function keydown(event: KeyboardEvent, index: number): void {
    const last = items.length - 1;
    const next =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? Math.min(last, index + 1)
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? Math.max(0, index - 1)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    focusRef = items[next].body_ref;
    list?.querySelectorAll<HTMLButtonElement>('.schematic-body')[next]?.focus();
  }
</script>

<figure class="plan-schematic" class:folded={!open} data-plan-schematic>
  <figcaption>
    <span class="schematic-title">
      <button
        type="button"
        class="schematic-toggle"
        aria-expanded={open}
        aria-controls={open ? drawingId : undefined}
        title={open ? 'Fold the drawing away' : 'Show the drawing'}
        onclick={() => planSchematic.set(open ? 'hidden' : 'shown')}
        ><span class="schematic-chevron" aria-hidden="true"
          >{open ? '▾' : '▸'}</span
        >
        System drawing</button
      >
      {#if open}<small class="plan-muted">· not to scale</small>{/if}
    </span>
    {#if open}
      <span class="schematic-legend" aria-hidden="true">
        <span
          ><i class="legend-observed" style:--key-colours={keyColours}></i> Body,
          in the colour of its type</span
        >
        <span><i class="legend-planned"></i> Planned facility</span>
      </span>
    {/if}
  </figcaption>
  {#if open}
    <div
      id={drawingId}
      class="schematic-scroll"
      role="toolbar"
      aria-label="System drawing, not to scale: choose a body for its card"
    >
      <ol class="schematic-line" bind:this={list}>
        {#each items as item, index (item.body_ref)}
          {@const look = looks(item.body_ref)}
          <li
            class="schematic-item"
            class:selected={selectedRef === item.body_ref}
            data-schematic-body={item.body_ref}
          >
            <button
              type="button"
              class="schematic-body"
              aria-label={label(item)}
              aria-current={selectedRef === item.body_ref ? 'true' : undefined}
              title={title(item)}
              tabindex={item.body_ref === tabRef ? 0 : -1}
              onfocus={() => (focusRef = item.body_ref)}
              onkeydown={(event) => keydown(event, index)}
              onclick={() => onselect(item.body_ref)}
            >
              <span
                class="schematic-marker"
                data-schematic-marker={!!item.marker}
              >
                {#if item.marker}
                  <span class="marker-label" class:is-primary={item.primary}
                    >{item.marker}</span
                  >
                  <i class="marker-ring"></i>
                  <i class="marker-link"></i>
                {/if}
              </span>
              <span class="schematic-disc-cell">
                <!-- Coloured by the body's type, which the button's name
                     and title say in words. -->
                <span
                  class="schematic-disc"
                  class:star={look ? look.star : item.kind === 'star'}
                  class:dark={look?.dark}
                  class:belt={item.kind === 'belt'}
                  class:unknown={look && !look.belt && !look.colour}
                  style:--disc-size={`${discSize(item)}px`}
                  style:--body-colour={look?.colour}
                  data-body-kind={look
                    ? (look.kind ?? (look.belt ? 'belt' : 'unknown'))
                    : undefined}
                  data-body-class={look?.bodyClass}
                ></span>
              </span>
              <span class="schematic-name"
                >{shortBodyName(item.name, systemName)}</span
              >
              {#if item.moons}<span class="schematic-note"
                  >{moonNote(item.moons)}</span
                >{/if}
            </button>
          </li>
        {/each}
      </ol>
    </div>
  {/if}
</figure>

<style>
  .plan-schematic {
    --marker-height: 2.75rem;
    --disc-row: 2.1rem;
    margin: 0.5rem 0;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--panel-sunken);
  }
  figcaption {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.25rem 1rem;
    padding: 0.25rem 0.5rem;
    border-bottom: 1px solid var(--line);
    font-size: 0.8rem;
    font-weight: 650;
  }
  .folded figcaption {
    border-bottom: 0;
  }
  .schematic-title {
    display: inline-flex;
    align-items: baseline;
    gap: 0.35rem;
  }
  .schematic-title small {
    font-size: 0.75rem;
    font-weight: 400;
  }
  :global(.plan-workspace) .schematic-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.1rem 0.35rem;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--text);
    font-size: 0.8rem;
    font-weight: 650;
  }
  :global(.plan-workspace) .schematic-toggle:hover {
    border-color: var(--line-strong);
  }
  .schematic-chevron {
    display: inline-block;
    width: 0.7rem;
    color: var(--neon-hi);
  }
  .schematic-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    color: var(--text-muted);
    font-size: 0.72rem;
    font-weight: 400;
  }
  .schematic-legend i {
    display: inline-block;
    width: 0.65rem;
    height: 0.65rem;
    margin-right: 0.25rem;
    border-radius: 50%;
    vertical-align: -0.05rem;
  }
  .legend-observed {
    background: var(--key-colours, var(--text));
  }
  .legend-planned {
    border: 1.5px dashed var(--neon);
  }
  .schematic-scroll {
    overflow-x: auto;
    padding: 0.25rem 0.5rem 0.4rem;
  }
  .schematic-line {
    position: relative;
    display: flex;
    width: max-content;
    min-width: 100%;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* The orbit line runs through the middle of every disc. */
  .schematic-line::before {
    content: '';
    position: absolute;
    top: calc(var(--marker-height) + var(--disc-row) / 2);
    right: 0;
    left: 0;
    border-top: 1px solid var(--line-strong);
  }
  .schematic-item {
    position: relative;
    display: flex;
    flex: 1 0 4.25rem;
    min-width: 4.25rem;
    max-width: 6rem;
  }
  :global(.plan-workspace) .schematic-body {
    display: grid;
    grid-template-rows: var(--marker-height) var(--disc-row) auto auto;
    justify-items: center;
    width: 100%;
    padding: 0 0.15rem 0.1rem;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    color: inherit;
    text-align: center;
    cursor: pointer;
  }
  :global(.plan-workspace) .schematic-body:hover {
    border-color: var(--line-strong);
  }
  .schematic-body:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  .schematic-marker {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-end;
    width: 100%;
  }
  .marker-label {
    max-width: 100%;
    padding-bottom: 0.1rem;
    overflow: hidden;
    color: var(--neon-hi);
    font-size: 0.66rem;
    line-height: 1.15;
    text-overflow: ellipsis;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow-wrap: anywhere;
  }
  .marker-label.is-primary {
    color: var(--accent-hi);
    font-weight: 650;
  }
  .marker-ring {
    width: 0.75rem;
    height: 0.75rem;
    border: 1.5px dashed var(--neon);
    border-radius: 50%;
  }
  .marker-link {
    height: 0.3rem;
    border-left: 1.5px dashed var(--neon);
  }
  .schematic-disc-cell {
    display: grid;
    place-items: center;
    position: relative;
  }
  /* Each body in the colour of its type, as in the body list
     (body-colours.ts); its edge is the colour itself. */
  .schematic-disc {
    display: block;
    width: var(--disc-size);
    height: var(--disc-size);
    border-radius: var(--radius-pill);
    background: radial-gradient(
      circle at 30% 25%,
      color-mix(in srgb, var(--body-colour, var(--neon)) 55%, var(--text)),
      var(--body-colour, var(--neon)) 55%,
      color-mix(in srgb, var(--body-colour, var(--neon)) 60%, var(--bg-void))
    );
    border: 1px solid var(--body-colour, var(--neon));
  }
  .schematic-disc.star {
    background: radial-gradient(
      circle at 35% 30%,
      var(--text),
      var(--body-colour, var(--accent-hi)) 45%,
      color-mix(in srgb, var(--body-colour, var(--accent)) 75%, var(--bg-void))
    );
    border-color: var(--body-colour, var(--accent-hi));
    box-shadow: 0 0 6px
      color-mix(in srgb, var(--body-colour, var(--accent)) 60%, transparent);
  }
  .schematic-disc.dark {
    background: radial-gradient(
      circle,
      var(--bg-void) 55%,
      color-mix(in srgb, var(--body-colour) 70%, var(--bg-void))
    );
  }
  .schematic-disc.unknown {
    background: var(--panel-raised);
    border: 1px dashed var(--text-muted);
  }
  .schematic-disc.belt {
    background: repeating-radial-gradient(
      ellipse,
      var(--line) 0 2px,
      var(--text-muted) 3px 4px,
      transparent 5px 6px
    );
    transform: rotate(-25deg) scaleY(0.65);
    border: 2px dotted var(--text-muted);
  }
  /* The body chosen in the list: the same blue as its row there. */
  .selected .schematic-disc {
    box-shadow:
      0 0 0 2px var(--panel-sunken),
      0 0 0 4px var(--neon);
  }
  .schematic-name {
    max-width: 100%;
    margin-top: 0.1rem;
    overflow: hidden;
    font-size: 0.72rem;
    font-weight: 650;
    line-height: 1.2;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .selected .schematic-name {
    color: var(--neon-hi);
  }
  .schematic-note {
    color: var(--text-muted);
    font-size: 0.66rem;
  }
</style>
