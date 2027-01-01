<script lang="ts" module>
  import type { MapView } from '@elite-dangerous-almanac/galaxy-map';

  /** Where the map was when it was last left, to open there again. */
  export type MapResume = Readonly<{
    view: MapView;
    /** The whole-galaxy view the map first opened on. */
    home: MapView;
    /** What it was showing: the key of its aim, or null. */
    shownId: string | null;
    /** The system whose card was open. */
    picked: string | null;
  }>;

  /** What the camera is to look at. Another key is another flight. */
  export type MapAim = Readonly<{
    /** The id of the chosen system, or a name for what else is framed. */
    key: string;
    cursor: readonly [number, number, number];
    distance: number;
    /** From how far above, in degrees; the map's own way of opening without it. */
    pitch?: number;
    /** The system to pick on arrival, if it is a system. */
    pick: string | null;
    /** What has to be in the picture: the map then looks from where all of it just fits
     *  the picture it has (./marks/fit.ts). `cursor` and `distance` are for a map whose
     *  size is not known. */
    all?: readonly (readonly [number, number, number])[];
  }>;
</script>

<script lang="ts">
  /**
   * The galaxy map: Almanac's Galaxy-Map, as published but for how far out the
   * region borders are drawn (`patches/README.md`), given our own data
   * (`./map-content`). This file only hands that data to the map and
   * moves its camera; every rule about what is shown is in `./layers.ts` and
   * `./map-content.ts`.
   *
   * The map library can build switches and an information panel of its own
   * over the map. They are left out: the Map page has its own Layers panel
   * and its own card for a picked system, which work with a keyboard, on a
   * phone, and where the map itself cannot start.
   *
   * The map needs WebGL2 on a real graphics card. Where it cannot start, the
   * page says so in plain words and the rest of the site works without it.
   */
  import { onMount, untrack, type Snippet } from 'svelte';
  import { asset } from '$app/paths';
  import type { GalaxyMap } from '@elite-dangerous-almanac/galaxy-map';
  import Key from '$lib/components/kit/Key.svelte';
  import type { MapLooks } from './layers';
  import { fitted } from './marks/fit';
  import type { Marks } from './marks/draw';
  import MapMarks from './marks/MapMarks.svelte';
  import {
    OPENING_DISTANCE_LY,
    OPENING_PITCH_DEG,
    whatToAdd,
    type MapContent,
    type MapRecord,
  } from './map-content';

  const NOTHING_HIDDEN: ReadonlySet<string> = new Set();

  let {
    content,
    aim = null,
    looks,
    marks = null,
    picked = null,
    hidden = NOTHING_HIDDEN,
    resume = null,
    onLeave,
    onPick,
    over,
    phase = $bindable('starting'),
  }: {
    /** Everything that is to be on the map. */
    content: MapContent;
    /** Where the camera goes; null leaves it with the player. */
    aim?: MapAim | null;
    looks: MapLooks;
    /** The signs and the names of a view (./marks): in their place the
     *  map's own names, pictures and cursor are not drawn. */
    marks?: Marks | null;
    /** The system whose card is open. */
    picked?: string | null;
    /** The groups that are switched off: their markers and their lines. */
    hidden?: ReadonlySet<string>;
    resume?: MapResume | null;
    onLeave?: (resume: MapResume) => void;
    /** Another system is picked, by a click or by the page, or none is. */
    onPick?: (id64: string | null) => void;
    /** What the page lays over the map: it is beside it for the keyboard. */
    over?: Snippet;
    phase?: 'starting' | 'ready' | 'failed';
  } = $props();

  const uid = $props.id();
  let stage = $state<HTMLDivElement>();
  let canvas = $state<HTMLCanvasElement>();
  let problem = $state('');
  /** The map's own two reasons for having no graphics card to draw with. */
  const noCard = $derived(/WebGL2|hardware rendering/u.test(problem));
  // The map itself is not page state: nothing is drawn from it by Svelte.
  let map: GalaxyMap | null = null;
  let held = $state.raw<GalaxyMap | null>(null);
  let home: MapView | null = null;
  /** What is on the map now. */
  let drawn: MapContent | null = null;
  /** The aim the map was last given. */
  let aimed: MapAim | null = null;
  /** The key of the aim the map last flew to. */
  let shownId: string | null = null;
  /** The key of the aim a flight of ours is still on its way to. */
  let flyingTo: string | null = null;
  let flight = 0;
  /** The system the page was last told is picked. */
  let told: string | null = null;
  /** The card that was open when the map was left: it opens again once its system is on
   * the map, if nothing else is picked or gone to before. */
  let leftOpen: string | null = null;
  /** The map drops and takes back its selection while it is filled again. */
  let filling = false;

  function tellPicked(): void {
    if (!map || filling) return;
    const picked = map.getSelection()?.id64 ?? null;
    if (picked === told) return;
    told = picked;
    if (picked) leftOpen = null;
    onPick?.(picked);
  }

  function fly(to: MapAim): void {
    if (!map) return;
    const mine = ++flight;
    flyingTo = to.key;
    const pitch = to.pitch ?? OPENING_PITCH_DEG;
    const { yaw } = map.getView();
    const fit =
      to.all && canvas
        ? fitted(
            to.all,
            { yaw, pitch },
            { width: canvas.clientWidth, height: canvas.clientHeight },
            OPENING_DISTANCE_LY,
          )
        : null;
    void map
      .flyTo({
        cursor: [...(fit ?? to).cursor],
        distance: (fit ?? to).distance,
        pitch,
        // It fits only as it is turned now.
        ...(fit ? { yaw } : {}),
      })
      .then(() => {
        // Landed, or the player took the camera. A newer flight of ours
        // ending this one is neither.
        if (mine === flight) flyingTo = null;
      });
  }

  /** Fly back to what the map was last aimed at, as "Centre on …" asks. */
  export function centre(): void {
    // A flight of ours already on its way there is left to finish.
    if (map && aimed && flyingTo !== aimed.key) fly(aimed);
  }

  /** Fly out to the whole galaxy. */
  export function wholeGalaxy(): void {
    if (!map || !home) return;
    flight += 1;
    flyingTo = null;
    void map.flyTo({
      cursor: home.cursor,
      distance: home.distance,
      yaw: home.yaw,
      pitch: home.pitch,
    });
  }

  /** Pick a system that is on the map, as a click on it does, or none. */
  export function pick(id64: string | null): void {
    leftOpen = null;
    map?.setSelection(id64);
  }

  /** Put the keyboard on the map. */
  export function focus(): void {
    stage?.focus({ preventScroll: true });
  }

  /**
   * Make sure what the map is handed gets drawn.
   *
   * The map rests when nothing moves. A change wakes it, but only for about
   * a second: if the page is busy for longer than that before its next
   * frame (as it is just after opening, on a slow device), the map goes back
   * to rest without drawing the change, and it stays undrawn until the
   * camera moves. Seen on a map opened where it was left: no markers.
   *
   * An animation frame only comes once the page is free to draw, so the map
   * is woken once more from the next one. Setting a switch to the value it
   * already has is the map's wake with nothing else attached: it ends no
   * flight and no zoom, as moving the camera would.
   */
  let wakeAsked = 0;
  function wakeWhenFree(): void {
    if (wakeAsked !== 0 || typeof requestAnimationFrame !== 'function') return;
    wakeAsked = requestAnimationFrame(() => {
      wakeAsked = 0;
      const held = map;
      held?.setSystemNamesVisible(held.areSystemNamesVisible());
    });
  }

  /** The map's own copy of a system. */
  const forTheMap = ({ icons, ...record }: MapRecord) => ({
    ...record,
    ...(icons ? { icons: [...icons] } : {}),
  });

  function warnOfRejected(
    report: { rejected: readonly unknown[] },
    asked: number,
    what: 'systems' | 'lines',
  ): void {
    if (report.rejected.length > 0)
      console.warn(
        `Galaxy map: ${report.rejected.length} of ${asked} ${what} were not drawn`,
        report.rejected.slice(0, 5),
      );
  }

  /** The shaded balls and the lines. A line names its group, so groups go first. */
  function addShapes(held: GalaxyMap, next: MapContent): void {
    held.addSpheres(next.spheres.map((sphere) => ({ ...sphere })));
    if (next.lines.length === 0) return;
    warnOfRejected(
      held.addLines(
        next.lines.map((line) => ({
          ...line,
          points: line.points.map((point) => [...point] as const),
        })),
      ),
      next.lines.length,
      'lines',
    );
  }

  function hideGroups(held: GalaxyMap): void {
    for (const { name } of drawn?.groups ?? []) {
      held.setCategoryVisible(name, !hidden.has(name));
      held.setShapeCategoryVisible(name, !hidden.has(name));
    }
  }

  /**
   * Hand the map what it should show.
   *
   * Where there is only more to show (a system's stars arriving), it is
   * added to what is drawn, and the picked system, the camera and any flight
   * are left exactly as they are. Where something has to come off (another
   * system chosen, a layer switched off) the map can only be emptied and
   * filled again, which drops its selection: what was picked is then picked
   * again, and the camera put back.
   */
  function draw(held: GalaxyMap, next: MapContent): void {
    const more = drawn && whatToAdd(drawn, next);
    if (more) {
      if (more.groups.length > 0)
        held.addCategories(more.groups.map((group) => ({ ...group })));
      if (more.records.length > 0)
        warnOfRejected(
          held.addSystems(more.records.map(forTheMap)),
          more.records.length,
          'systems',
        );
      if (more.shapes) {
        held.clearShapes();
        addShapes(held, next);
      }
      drawn = next;
      return;
    }
    const picked = held.getSelection()?.id64 ?? null;
    const viewBefore = held.getView();
    held.clearSystemsAndCategories();
    held.clearShapes();
    held.addCategories(next.groups.map((group) => ({ ...group })));
    warnOfRejected(
      held.addSystems(next.records.map(forTheMap)),
      next.records.length,
      'systems',
    );
    addShapes(held, next);
    drawn = next;
    if (picked === null || !next.records.some((one) => one.id64 === picked))
      return;
    // Picking moves the camera: a flight of ours carries on, otherwise the
    // camera goes back where the player had it.
    held.setSelection(picked);
    if (aimed && flyingTo === aimed.key) fly(aimed);
    else held.setView(viewBefore);
  }

  function give(next: MapContent, to: MapAim | null): void {
    const held = map;
    if (!held) return;
    wakeWhenFree();
    const first = drawn === null;
    filling = true;
    draw(held, next);
    hideGroups(held);
    filling = false;
    aimed = to;
    if (to && to.key !== shownId) {
      leftOpen = null;
      shownId = to.key;
      held.setSelection(to.pick);
      fly(to);
    } else if (first && to?.pick) {
      // Opened where it was left: the system is picked again, and the camera
      // stays where it is.
      const view = held.getView();
      held.setSelection(to.pick);
      held.setView(view);
    } else if (!to) shownId = null;
    if (leftOpen && next.records.some((one) => one.id64 === leftOpen)) {
      const view = held.getView();
      held.setSelection(leftOpen);
      held.setView(view);
    }
    tellPicked();
  }

  $effect(() => {
    const next = content;
    const to = aim;
    if (phase === 'ready') untrack(() => give(next, to));
  });

  $effect(() => {
    void hidden;
    if (phase !== 'ready' || !map) return;
    hideGroups(map);
    wakeWhenFree();
  });

  $effect(() => {
    const { names, regions, nebulae, grid } = looks;
    if (phase !== 'ready' || !map) return;
    const ours = marks !== null;
    if (map.areSystemNamesVisible() !== (names && !ours))
      map.setSystemNamesVisible(names && !ours);
    map.setSystemIconsVisible(!ours);
    map.setCursorMarkerVisible(!ours);
    map.setRegionsVisible(regions);
    map.setNebulaeVisible(nebulae);
    map.setGridVisible(grid);
  });

  function allowKeys(on: boolean): void {
    map?.setInteraction({ keys: on });
  }

  /**
   * Hand a finished map's graphics memory back at once. A browser keeps the
   * memory of a canvas that has left the page until it next tidies up, and
   * allows only so many at a time: leaving the Map tab and coming back a
   * couple of dozen times would otherwise pile them up.
   */
  function releaseGraphics(used: HTMLCanvasElement): void {
    // Only where there are real graphics (not in the tests' browser).
    if (typeof WebGL2RenderingContext === 'undefined') return;
    try {
      used
        .getContext('webgl2')
        ?.getExtension('WEBGL_lose_context')
        ?.loseContext();
    } catch {
      // Nothing to hand back.
    }
  }

  onMount(() => {
    let gone = false;
    let made: GalaxyMap | null = null;
    void (async () => {
      try {
        const [{ createGalaxyMap }, { nebulae }] = await Promise.all([
          import('@elite-dangerous-almanac/galaxy-map'),
          import('@elite-dangerous-almanac/galaxy-map/nebulae'),
        ]);
        if (gone || !canvas) return;
        made = createGalaxyMap(canvas, {
          systemNames: looks.names,
          nebulae,
          // The map's movement keys (W A S D R F Q E) are heard anywhere on
          // the page, so they are on only while the map is being used.
          interaction: { keys: false },
          ...(resume ? { startView: { ...resume.view } } : {}),
        });
        home = resume?.home ?? made.getView();
        await made.ready;
        if (gone) return;
        map = made;
        made.onSelectionChange(tellPicked);
        // Opening where it was left: the same system is not flown to again.
        shownId = resume?.shownId ?? null;
        leftOpen = resume?.picked ?? null;
        // The effects above hand the map its systems once it is ready.
        held = made;
        phase = 'ready';
      } catch (error) {
        if (gone) return;
        made?.dispose();
        made = null;
        // The map's own reason, without its pointer to its developers' notes.
        problem = (error instanceof Error ? error.message : String(error))
          .replace(/\s*See \.devcontainer\/README\.md\.?\s*$/u, '')
          .trim();
        phase = 'failed';
      }
    })();
    const used = canvas;
    return () => {
      gone = true;
      if (wakeAsked !== 0) cancelAnimationFrame(wakeAsked);
      // A flight of ours that was still on its way has not shown its system
      // yet: opening there again must fly the rest of the way.
      if (map && home)
        onLeave?.({
          view: map.getView(),
          home,
          shownId: flyingTo === null ? shownId : null,
          picked: leftOpen ?? map.getSelection()?.id64 ?? null,
        });
      map = null;
      held = null;
      if (!made) return;
      made.dispose();
      if (used) releaseGraphics(used);
    };
  });
</script>

<div class="galaxy-map" data-galaxy-map={phase}>
  <div class="galaxy-map-frame">
    <!-- The map's own movement keys work while this has the focus or the
       pointer. A group, not an application: a screen reader's own keys go on
       working in it. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="galaxy-map-stage"
      bind:this={stage}
      role="group"
      aria-label="Galaxy map"
      aria-describedby={`${uid}-keys`}
      tabindex="0"
      onpointerenter={() => allowKeys(true)}
      onpointerleave={() => allowKeys(stage?.matches(':focus-within') ?? false)}
      onfocusin={() => allowKeys(true)}
      onfocusout={() => allowKeys(stage?.matches(':hover') ?? false)}
    >
      <canvas bind:this={canvas}></canvas>
      {#if held && marks}<MapMarks
          map={held}
          {marks}
          {picked}
          onpick={(id64) => pick(id64)}
        />{/if}
      <p id={`${uid}-keys`} class="galaxy-map-keys">
        Drag to turn the map, right-drag to move it, scroll to zoom. With the
        map in focus, W A S D R and F move it and Q and E turn it.
      </p>
      {#if phase === 'starting'}
        <p class="galaxy-map-note" role="status">Starting the galaxy map…</p>
      {:else if phase === 'failed'}
        <div class="galaxy-map-note" role="alert">
          <p>
            <strong>The galaxy map could not start on this device.</strong>
          </p>
          <p>
            {#if noCard}Your browser would not give it the graphics card. Close
              every window of the browser and open it again: that is often all
              it needs. If not, check in the browser's settings that hardware
              acceleration is on.{/if}
            The rest of the site works without it.
          </p>
          <Key onclick={() => location.reload()}>Try again</Key>
          {#if problem}<p class="galaxy-map-problem">{problem}</p>{/if}
        </div>
      {/if}
    </div>
    {@render over?.()}
  </div>
  <p class="galaxy-map-notice">
    Map:
    <a href="https://github.com/Elite-Dangerous-Almanac/Galaxy-Map"
      >Galaxy-Map</a
    >. Required Notice: Copyright 2026 Dark Session
    (https://github.com/Elite-Dangerous-Almanac/Galaxy-Map) ·
    <a href="https://polyformproject.org/licenses/noncommercial/1.0.0"
      >PolyForm Noncommercial License 1.0.0</a
    >
    · <a href={asset('/licences/galaxy-map-LICENSE.txt')}>terms</a> ·
    <a href={asset('/licences/galaxy-map-THIRD_PARTY_NOTICES.txt')}>notices</a>
    · Elite Dangerous game data and visuals are the property of Frontier Developments
    plc.
  </p>
</div>

<style>
  .galaxy-map {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .galaxy-map-frame {
    position: relative;
    display: flex;
    flex: 1;
    min-height: 0;
  }
  .galaxy-map-stage {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 16rem;
    overflow: hidden;
    border: 1px solid var(--line);
    border-radius: var(--radius-md, 0.5rem);
    background: var(--bg-void);
  }
  .galaxy-map-keys {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
  }
  .galaxy-map-stage:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
  }
  .galaxy-map-note {
    position: absolute;
    inset: 50% auto auto 50%;
    z-index: 2;
    width: min(30rem, calc(100% - 2rem));
    margin: 0;
    padding: 0.75rem 1rem;
    transform: translate(-50%, -50%);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-md, 0.5rem);
    background: var(--panel);
    color: var(--text);
    text-align: center;
  }
  .galaxy-map-note p {
    margin: 0.25rem 0;
  }
  /* That it could not start is red; what to do about it is to be read. */
  .galaxy-map-note p + p:not(.galaxy-map-problem) {
    margin-bottom: 0.75rem;
    color: var(--text);
  }
  .galaxy-map-problem {
    color: var(--text-muted, inherit);
    font-size: 0.8rem;
    overflow-wrap: anywhere;
  }
  .galaxy-map-notice {
    flex-shrink: 0;
    margin: 0;
    padding: 0.25rem 0.5rem 0;
    color: var(--text-muted, inherit);
    font-size: 0.75rem;
    line-height: 1.35;
  }
  .galaxy-map-notice a {
    color: inherit;
  }
</style>
