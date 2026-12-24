<script lang="ts" module>
  /** One build as a small square on the drawing. */
  export interface DrawnBuild {
    id: string;
    colour: string;
    status: string;
    blocked: boolean;
  }
</script>

<script lang="ts">
  // The system seen from above its orbits, above Plan's bodies: its star at
  // the left, each planet on an orbit of its own, and under each the builds on
  // it and its moons as small squares in their economies' colours. A picture to
  // take the plan in at a glance, and the quick way to a body's card.
  import { planSchematic } from '$lib/persistence/stores';
  import { BODY_COLOURS, type BodyLook } from './body-colours';
  import { drawnSize } from './families';
  import { placeName } from './locations';
  import Planet from './Planet.svelte';
  import type { SchematicItem } from './schematic';

  let {
    items,
    selectedRef = null,
    systemName = '',
    onselect = () => {},
    looks = () => null,
    builds = () => [],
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
    /** The builds on a drawn body and its moons, for its squares. */
    builds?: (ref: string) => DrawnBuild[];
  } = $props();

  const id = $props.id();
  const drawingId = `${id}-drawing`;
  // Shown or folded away, this browser's own choice. Until it has chosen, the
  // drawing is shown on a wide screen and folded on a phone, where it would
  // push the first body below the first screen.
  planSchematic.hydrate();
  let wide = $state(true);
  $effect(() => {
    const query = window.matchMedia?.('(width > 40rem)');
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
  /** Its name as it stands under it: "Star B", "10 a". */
  const nameOf = (item: SchematicItem): string =>
    placeName({ name: item.name, body: { body_type: item.kind } }, systemName);
  /** Its spoken name begins with the one on screen (WCAG 2.5.3). */
  function label(item: SchematicItem): string {
    const name = nameOf(item);
    const kind = looks(item.body_ref)?.words ?? name;
    return `${name}${kind === name ? '' : `, ${kind}`}${item.moons ? `, ${moonNote(item.moons)}` : ''}: ${item.marker ?? 'no builds'}`;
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
  /** How a body with no recorded look is drawn: its kind is not known. */
  const lookOf = (item: SchematicItem): BodyLook =>
    looks(item.body_ref) ?? {
      kind: null,
      bodyClass: null,
      colour: null,
      words: item.name,
      star: false,
      dark: false,
      belt: item.kind === 'belt',
    };

  // Where each body stands. The star is half out of the picture at the left;
  // the rest are spread along the width by their size, each a little above or
  // below the middle, and each orbit is the ellipse round the star that goes
  // through its body.
  const TALL = 264;
  const MIDDLE = TALL / 2;
  const TILT = 0.34;
  const STAR_X = -36;
  const STAR_SIZE = 228;
  /** Room for the star and its name. */
  const FIRST_X = 150;
  const SWING = [-0.42, 0.5, -0.12, 0.72, -0.62, 0.24, -0.3, 0.58];
  let sky = $state<HTMLElement>();
  let shownWidth = $state(1150);
  $effect(() => {
    const box = sky;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => (shownWidth = box.clientWidth));
    observer.observe(box);
    return () => observer.disconnect();
  });
  const fullSizes = $derived(
    items.map((item) =>
      item.kind === 'belt'
        ? 26
        : lookOf(item).star
          ? 46
          : drawnSize(item.radius_km, 17, 72),
    ),
  );
  const ROOM = FIRST_X + 40;
  const share = (size: number) => size * 0.6 + 27;
  const across = $derived(
    fullSizes.slice(1).reduce((sum, size) => sum + share(size), 0),
  );
  /** Smaller planets where there is less room, down to just over half; with less
   * than that, the drawing scrolls sideways. */
  const scale = $derived(
    across ? Math.max(0.55, Math.min(1, (shownWidth - ROOM) / across)) : 1,
  );
  const sizes = $derived(
    fullSizes.map((size, at) =>
      at === 0 ? STAR_SIZE : Math.max(14, Math.round(size * scale)),
    ),
  );
  const shares = $derived(
    fullSizes.slice(1).map((size) => share(size) * scale),
  );
  const wideAs = $derived(
    Math.max(shownWidth, Math.ceil(ROOM + across * scale)),
  );
  const places = $derived.by(() => {
    const total = shares.reduce((sum, share) => sum + share, 0);
    const room = wideAs - ROOM;
    let x = FIRST_X;
    return items.map((_, at) => {
      if (at === 0) return { x: STAR_X, y: MIDDLE, orbit: 0 };
      const step = (shares[at - 1] / total) * room;
      x += step / 2;
      const off = SWING[(at - 1) % SWING.length] * (MIDDLE - 60) - 16;
      const place = {
        x,
        y: MIDDLE + off,
        orbit: Math.hypot(x - STAR_X, off / TILT),
      };
      x += step / 2;
      return place;
    });
  });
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
    {#if open}
      <small>not to scale</small>
      <span class="schematic-legend" aria-hidden="true">
        <span
          ><i class="legend-observed" style:--key-colours={keyColours}></i> Body,
          in the colour of its type</span
        >
        <span><i class="legend-build"></i> Build, in its economy's colour</span>
      </span>
    {/if}
  </figcaption>
  {#if open}
    <div
      id={drawingId}
      class="schematic-scroll"
      role="toolbar"
      aria-label="System drawing, not to scale: choose a body for its card"
      bind:this={sky}
    >
      <div
        class="schematic-sky"
        style:width={`${wideAs}px`}
        style:height={`${TALL}px`}
      >
        <svg width={wideAs} height={TALL} aria-hidden="true">
          {#each places as place, at (items[at].body_ref)}{#if at > 0}<ellipse
                cx={STAR_X}
                cy={MIDDLE}
                rx={place.orbit}
                ry={place.orbit * TILT}
                class:lit={items[at].builds > 0}
              />{/if}{/each}
        </svg>
        <ol bind:this={list}>
          {#each items as item, index (item.body_ref)}
            {@const here = builds(item.body_ref)}
            <li
              class="schematic-item"
              class:selected={selectedRef === item.body_ref}
              class:first={index === 0}
              style:left={`${places[index].x}px`}
              style:top={`${places[index].y}px`}
              data-schematic-body={item.body_ref}
            >
              <button
                type="button"
                class="schematic-body"
                aria-label={label(item)}
                aria-current={selectedRef === item.body_ref
                  ? 'true'
                  : undefined}
                title={title(item)}
                tabindex={item.body_ref === tabRef ? 0 : -1}
                onfocus={() => (focusRef = item.body_ref)}
                onkeydown={(event) => keydown(event, index)}
                onclick={() => onselect(item.body_ref)}
              >
                <Planet
                  look={lookOf(item)}
                  size={sizes[index]}
                  ringed={item.ringed}
                  named={false}
                  class="schematic-disc"
                />
                <span class="schematic-tag">
                  <span class="schematic-name">{nameOf(item)}</span>
                  {#if here.length}<span
                      class="schematic-builds"
                      data-schematic-builds={here.length}
                      >{#each here as build (build.id)}<i
                          data-status={build.status}
                          class:blocked={build.blocked}
                          style:--economy-colour={build.colour}
                        ></i>{/each}</span
                    >{/if}
                </span>
              </button>
            </li>
          {/each}
        </ol>
      </div>
    </div>
  {/if}
</figure>

<style>
  .plan-schematic {
    position: relative;
    margin: 0 0 0.9rem;
    overflow: hidden;
    border: var(--bezel) solid transparent;
    border-radius: var(--radius-frame);
    background: var(--frame-face);
    box-shadow: var(--shadow-frame);
  }
  figcaption {
    position: absolute;
    z-index: 3;
    top: 0.45rem;
    right: 0.6rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 0.2rem 0.75rem;
    color: var(--text-muted);
    font-size: 0.72rem;
  }
  .plan-schematic.folded {
    margin-bottom: 0.6rem;
    border: 0;
    background: none;
    box-shadow: none;
  }
  .folded figcaption {
    position: static;
    justify-content: flex-start;
    padding: 0.15rem 0.3rem;
  }
  :global(.plan-workspace) .schematic-toggle {
    order: 3;
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-height: 1.75rem;
    padding: 0.1rem 0.6rem;
    font-size: 0.75rem;
    font-weight: 650;
  }
  .folded .schematic-toggle {
    order: 0;
  }
  .schematic-chevron {
    width: 0.7rem;
    color: var(--neon-hi);
  }
  .schematic-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem 0.75rem;
  }
  .schematic-legend i {
    display: inline-block;
    width: 0.6rem;
    height: 0.6rem;
    margin-right: 0.2rem;
    vertical-align: -0.05rem;
  }
  .legend-observed {
    border-radius: 50%;
    background: var(--key-colours, var(--text));
  }
  .legend-build {
    border-radius: 2px;
    background: var(--cool);
  }
  /* The sky: the page's own scene, seen through the frame. */
  .schematic-scroll {
    overflow-x: auto;
    border-radius: var(--radius-screen);
    background: var(--page-scene);
    box-shadow: var(--shadow-screen);
    scrollbar-width: thin;
  }
  .schematic-sky {
    position: relative;
    overflow: hidden;
  }
  svg {
    position: absolute;
    inset: 0;
  }
  ellipse {
    fill: none;
    stroke: color-mix(in srgb, var(--line-strong) 45%, transparent);
  }
  ellipse.lit {
    stroke: color-mix(in srgb, var(--accent-hi) 60%, transparent);
  }
  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .schematic-item {
    position: absolute;
    width: 0;
    height: 0;
  }
  :global(.plan-workspace) .schematic-body {
    position: absolute;
    display: block;
    max-width: none;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    box-shadow: none;
    color: var(--text);
    line-height: 0;
    transform: translate(-50%, -50%);
  }
  .schematic-body > :global(.planet) {
    transition: scale 0.2s var(--ease);
  }
  .schematic-item:not(.first)
    .schematic-body:is(:hover, :focus-visible)
    > :global(.planet) {
    scale: 1.08;
  }
  .schematic-body:focus-visible {
    outline: 3px solid var(--focus);
    outline-offset: 3px;
  }
  .selected .schematic-body {
    outline: 3px solid var(--focus);
    outline-offset: 3px;
  }
  .schematic-tag {
    position: absolute;
    z-index: 1;
    top: calc(100% + 0.25rem);
    left: 50%;
    display: grid;
    justify-items: center;
    gap: 0.2rem;
    width: 3.9rem;
    line-height: 1;
    transform: translateX(-50%);
  }
  .first .schematic-tag {
    top: auto;
    right: 0.75rem;
    bottom: 1.35rem;
    left: auto;
    transform: none;
  }
  /* On their own dark plate: they stand on a sky, a planet or the star. */
  .schematic-name {
    max-width: 100%;
    padding: 0.15rem 0.4rem;
    overflow: hidden;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--bg-void) 78%, transparent);
    font-family: var(--font-hud);
    font-size: 0.95rem;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .schematic-body:is(:hover, :focus-visible) .schematic-name {
    background: var(--bg-void);
    color: var(--heading);
  }
  .schematic-builds {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 3px;
    padding: 2px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--bg-void) 60%, transparent);
  }
  .schematic-builds i {
    box-sizing: border-box;
    width: 9px;
    height: 9px;
    border: 1.5px solid var(--economy-colour);
    border-radius: 2px;
    background: var(--economy-colour);
  }
  .schematic-builds i[data-status='planned'] {
    background: none;
  }
  .schematic-builds i[data-status='building'] {
    background: linear-gradient(
      90deg,
      var(--economy-colour) 50%,
      transparent 0
    );
  }
  .schematic-builds i[data-status='demolished'] {
    border-color: var(--text-dim);
    background: var(--text-dim);
    opacity: 0.5;
  }
  .schematic-builds i.blocked {
    border-color: var(--alarm);
    background: var(--alarm);
  }
  @media (max-width: 43.75rem) {
    .schematic-legend,
    figcaption small {
      display: none;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .schematic-body > :global(.planet) {
      transition: none;
    }
  }
</style>
