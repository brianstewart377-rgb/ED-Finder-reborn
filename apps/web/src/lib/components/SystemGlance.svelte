<script lang="ts">
  // The top of a system's Overview: the few facts that decide whether to
  // colonise it (what it is best for and how far that goes, how much there is
  // to build on), over its bodies in the order they stand from the star. Where
  // people live already, or the member has a colony, it says what stands there
  // instead.
  import type { SystemDetail as SystemDetailData } from '$lib/api/client';
  import { Sprout } from '@lucide/svelte';
  import { starsAndPlanets } from '$lib/domain/stars-and-planets';
  import { economyLabel, upToWords } from '$lib/features/explore/economy-words';
  import { createSystemEconomies } from '$lib/features/explore/system-economies.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import {
    allCounted,
    countedSlots,
    countedSystemWords,
  } from '$lib/features/plan/counted-slots';
  import {
    asTheGameShows,
    economyColour,
  } from '$lib/features/plan/economy-presentation';
  import YouCounted from '$lib/features/plan/YouCounted.svelte';
  import { colonyProjects } from '$lib/persistence/stores';
  import { stellarPresentationSubtype } from '$lib/spatial/system-scene';
  import { lookOf, rgb1 } from '$lib/system-map/draw';
  import { drawnRadius } from '$lib/system-map/layout';
  import type { MapNode, MapTree } from '$lib/system-map/tree';
  import BodyName from './BodyName.svelte';
  import Badge from './kit/Badge.svelte';
  import {
    inGameOrder,
    kindOf,
    roomWords,
    standing,
    worldOf,
    worldWords,
  } from './glance-worlds';
  import Gauge from './kit/Gauge.svelte';
  import type { Lived } from './system-lived';

  let {
    detail,
    tree,
    lived = null,
    waiting = false,
    since = null,
    ruler = null,
    built = null,
    onbody,
    ontab,
  }: {
    detail: SystemDetailData;
    /** Its bodies as the System map hangs them. */
    tree: MapTree | null;
    /** What stands there, where people live or the member has a colony. */
    lived?: Lived | null;
    /** Whether anybody lives there is on its way. */
    waiting?: boolean;
    /** How its people have grown: "up 1.2 million since 21 December". */
    since?: string | null;
    /** Who runs it, with their share. */
    ruler?: string | null;
    /** How much of the member's plan stands. */
    built?: Readonly<{ complete: number; all: number }> | null;
    /** A body was pressed: the Bodies tab shows it. */
    onbody: (bodyKey: string) => void;
    /** A port or the faction was pressed: the tab about them. */
    ontab: (tab: 'stations' | 'factions') => void;
  } = $props();

  // SystemEconomies asks; this only watches the same answer.
  const economies = createSystemEconomies(() => detail.id64, { watch: true });
  const card = $derived(economies.data?.card ?? null);
  const where = $derived(economies.data?.where ?? null);
  /** What the system is best for, and at which body: the first row of the table. */
  const best = $derived.by(() => {
    const [first] = where?.economies ?? [];
    const [place] = first?.places ?? [];
    const body = where?.bodies.find((one) => one.id === place?.body);
    return first && place && body
      ? { economy: first.economy, body, upTo: place.up_to }
      : null;
  });
  /** Between words, for who hears them. */
  const SPACE = ' ';
  /** A gauge runs to 1,000%: the game shows no more than 999%. */
  const FULL = 10;

  const star = $derived(
    detail.bodies.find((body) => body.isMainStar === true) ?? null,
  );
  const known = $derived(starsAndPlanets(detail.bodies).length);
  const landable = $derived(
    detail.bodies.filter((body) => body.isLandable === true).length,
  );
  const room = $derived(card && card.room.bodies_known > 0 ? card.room : null);

  // What the member counted in the game: beside the prediction, and in its
  // place once every body is counted.
  const counted = $derived(
    countedSlots($colonyProjects.value.state.projects, detail.id64),
  );
  const mine = $derived(allCounted(counted, room));
  const countedWords = $derived(
    countedSystemWords(
      counted,
      (['ground', 'orbital'] as const).filter((kind) => !mine[kind]),
    ),
  );

  // The first star is the large one above; any other heads a row of its own. In
  // the game's order, by number, as on its own map.
  const rows = $derived(
    (tree?.heads ?? []).map((head, at) => ({
      head,
      worlds: [
        ...new Map(
          [
            ...(at === 0 && head.type === 'star' ? [] : standing([head])),
            ...inGameOrder(standing(head.children)),
          ].map((node) => [node.id, node]),
        ).values(),
      ].map((node) =>
        worldOf(
          // A star at the head of its row has its planets beside it, not under it.
          node.id === head.id ? { ...node, children: [] } : node,
          detail.bodies,
          where?.bodies ?? null,
        ),
      ),
    })),
  );
  const size = (node: MapNode): number =>
    node.type === 'star'
      ? 48
      : Math.min(60, Math.round(17 + drawnRadius(node) * 1.6));
  /** A moon: as small as it can be and still show what it is. */
  const moonSize = (node: MapNode): number =>
    Math.round(6 + Math.min(12, drawnRadius(node)) * 0.7);
  const worlds = $derived(rows.flatMap((row) => row.worlds));
  const some = $derived({
    moons: worlds.some((one) => one.moons.length > 0),
    life: worlds.some((one) => one.life || one.moons.some((moon) => moon.life)),
  });
  const ringed = (node: MapNode): boolean => node.rings.length > 0;
</script>

{#snippet ball(node: MapNode, wide: number | null)}
  {@const look = lookOf(node)}
  <span
    class="ball"
    class:star={look.star}
    class:dark={look.dark}
    class:banded={look.banded}
    class:ringed={ringed(node)}
    style:--ball={wide === null ? undefined : `${wide}px`}
    style:--tone={rgb1(look.colour)}
    style:--halo={rgb1(look.halo ?? look.colour)}
    aria-hidden="true"
  ></span>
{/snippet}

<section
  class="kit-panel glance"
  aria-label="At a glance"
  data-system-glance={detail.id64}
>
  <div class="decide">
    {#if rows.length && rows[0].head.type === 'star'}
      {@render ball(rows[0].head, null)}
    {/if}
    <div class="words">
      <p class="star-words">
        {star
          ? (stellarPresentationSubtype(star) ?? 'Star (class not recorded)')
          : 'Main star not known'}
      </p>
      {#if lived}
        <p class="best">
          <strong class="people">{lived.people ?? 'A colony'}</strong
          >{#if since}<span class="since" data-people-since>, {since}</span
            >{/if}
        </p>
        {#if lived.security || ruler}
          <p>
            {lived.security ?? ''}{lived.security && ruler ? ', run by ' : ''}
            {#if ruler}{lived.security ? '' : 'Run by '}<button
                type="button"
                class="ruler"
                onclick={() => ontab('factions')}>{ruler}</button
              >{/if}
          </p>
        {/if}
      {:else if waiting}
        <p class="best" role="status">Reading who lives here…</p>
      {:else if best}
        <p class="best">
          <span
            class="economy"
            style:--economy-colour={economyColour(best.economy)}
            >{economyLabel(best.economy)}</span
          >
          at <BodyName name={best.body.name} system={detail.name} />
          {#if best.body.starts_with.every((one) => one.economy === best.economy)}<Badge
              tone="good"><Term of="pure" label="clean" /></Badge
            >{/if}
        </p>
      {:else if card}
        <p class="best">No body here suits an economy</p>
      {/if}
    </div>
    {#if lived}
      <ul class="figures">
        <li>
          <strong>{lived.finished}</strong>
          {lived.finished === 1 ? 'station' : 'stations'}
        </li>
        {#if lived.building > 0}
          <li><strong>{lived.building}</strong> being built</li>
        {/if}
        {#if lived.sells}
          <li>
            <strong>{lived.sells.goods}</strong> of {lived.sells.of} building goods
            sold here
          </li>
        {/if}
        <li>
          <strong>{landable}</strong> landable of {known}
          {known === 1 ? 'body' : 'bodies'}
        </li>
      </ul>
      {#if lived.ports.length > 0}
        <ul class="ports" aria-label="Its stations">
          {#each lived.ports as port (port.id)}
            <li>
              <button type="button" onclick={() => ontab('stations')}>
                <strong>{port.name}</strong>
                {#each port.economies as one (one.name)}
                  {SPACE}<span style:--economy-colour={economyColour(one.name)}
                    ><i aria-hidden="true"
                    ></i>{one.words}{#if one.share}{SPACE}<b>{one.share}</b
                      >{/if}</span
                  >
                {/each}
              </button>
            </li>
          {/each}
          {#if lived.finished > lived.ports.length}
            <li>
              <button
                type="button"
                class="more"
                onclick={() => ontab('stations')}
                >and {lived.finished - lived.ports.length} more</button
              >
            </li>
          {/if}
        </ul>
      {/if}
    {:else}
      <ul class="figures">
        <li>
          <strong>{known}</strong>
          {known === 1 ? 'body' : 'bodies'}
        </li>
        <li><strong>{landable}</strong> landable</li>
        {#if counted && mine.ground}
          <li data-counted="ground">
            <strong>{counted.ground.slots}</strong>
            ground {counted.ground.slots === 1 ? 'slot' : 'slots'}, you counted
          </li>
        {:else if room}
          <li>
            <strong
              >{room.ground_slots}{room.ground_slots_at_limit
                ? '+'
                : ''}</strong
            >
            <Term
              of="ground-slots"
              label={room.ground_slots === 1 && !room.ground_slots_at_limit
                ? 'ground slot'
                : 'ground slots'}
            />
          </li>
        {/if}
        {#if counted && mine.orbital}
          <li data-counted="orbital">
            <strong>{counted.orbital.slots}</strong>
            orbital {counted.orbital.slots === 1 ? 'slot' : 'slots'}, you
            counted
          </li>
        {:else if room?.orbital_slots}
          <li>
            <strong
              >{room.orbital_slots.low} to {room.orbital_slots.high}</strong
            >
            <Term
              of="orbital-slots"
              label="orbital slots"
              help="So many are likely round all its bodies together."
            />
          </li>
        {/if}
        {#if countedWords}
          <li class="counted"><YouCounted words={countedWords} /></li>
        {/if}
      </ul>
    {/if}
    {#if lived || waiting}
      {#if built && built.all > 0}
        <Gauge
          value={built.complete}
          max={built.all}
          text={`${built.complete}`}
          label={`of ${built.all} in your plan built`}
        />
      {/if}
    {:else if best}
      <Gauge
        value={asTheGameShows(best.upTo)}
        max={FULL}
        text={upToWords(best.upTo)}
        label={`${economyLabel(best.economy)}, up to`}
        means="up-to"
      />
    {/if}
  </div>

  {#each rows.filter((row) => row.worlds.length) as row (row.head.id)}
    <ol class="bodies" aria-label={`Bodies from ${row.head.name} outwards`}>
      {#each row.worlds as world (world.node.id)}
        {@const { node, moons } = world}
        {@const words = worldWords(world)}
        <li>
          <!-- svelte-ignore a11y_role_supports_aria_props_implicit (aria-description is for every role: Svelte's list is older) -->
          <button
            type="button"
            title={`${node.short}: ${words}.`}
            aria-label={[
              node.short,
              kindOf(node),
              roomWords(world),
              words,
            ].join(', ')}
            aria-description="Show it on the Bodies tab"
            onclick={() => onbody(node.id)}
          >
            <span class="stand">{@render ball(node, size(node))}</span>
            <span class="short"
              >{node.short}{#if world.life || moons.some((moon) => moon.life)}<Sprout
                  aria-hidden="true"
                  size={14}
                />{/if}</span
            >
            <small>{kindOf(node)}</small>
            <small class:room={roomWords(world) !== 'orbit only'}
              >{roomWords(world)}</small
            >
            {#if moons.length}<span class="moons" data-moons={moons.length}
                >{#each moons as moon (moon.node.id)}<span
                    class="moon"
                    class:land={moon.landable}
                    >{@render ball(moon.node, moonSize(moon.node))}</span
                  >{/each}</span
              >{/if}
          </button>
        </li>
      {/each}
    </ol>
  {/each}
  {#if worlds.length}
    <p class="legend">
      In the game's order, out from the star.
      {#if room?.ground_slots}<span
          ><b>7 builds</b>: so many fit on its ground{some.moons
            ? ', its moons counted in'
            : ''}.</span
        >{/if}
      {#if some.moons}<span
          ><i class="dot land"></i>a moon to land on,
          <i class="dot"></i>one that is not.</span
        >{/if}
      {#if some.life}<span
          ><Sprout aria-hidden="true" size={14} />life there.</span
        >{/if}
    </p>
  {/if}
</section>

<style>
  .glance {
    container-type: inline-size;
    display: grid;
    gap: 0.75rem;
    min-width: 0;
    padding: 1.1rem 1.4rem 0.9rem;
  }
  .decide {
    --ball: 8rem;
    --gauge-size: 11rem;
    display: grid;
    grid-template:
      'ball words gauge' auto 'ball figures gauge' auto 'ball ports gauge' auto /
      auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.6rem 2rem;
  }
  .decide > .ball {
    grid-area: ball;
  }
  .decide > :global(.kit-gauge) {
    grid-area: gauge;
  }
  .words {
    grid-area: words;
    align-self: end;
    min-width: 0;
  }
  p {
    margin: 0;
  }
  .star-words {
    color: var(--text-muted);
    font-size: 0.9rem;
  }
  .best {
    margin-top: 0.15rem;
    font-size: 1.05rem;
    line-height: 1.35;
  }
  .people {
    color: var(--name);
    font-family: var(--font-hud);
    font-size: 1.9rem;
    line-height: 1.1;
  }
  .since {
    color: var(--text-muted);
    font-size: 0.95rem;
  }
  .ruler {
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon-hi);
    font: inherit;
    text-align: left;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  .ports {
    display: grid;
    grid-area: ports;
    gap: 0.1rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .ports button {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.1rem 0.9rem;
    width: 100%;
    min-height: 2.1rem;
    padding: 0.25rem 0.4rem;
    border: 0;
    border-radius: var(--radius);
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 0.92rem;
    text-align: left;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .ports button:is(:hover, :focus-visible) {
    background: var(--neon-soft);
  }
  .ports strong {
    min-width: 12rem;
  }
  .ports i {
    display: inline-block;
    width: 0.6rem;
    height: 0.6rem;
    margin-right: 0.35rem;
    background: var(--economy-colour);
  }
  .ports .more {
    color: var(--text-muted);
  }
  .economy {
    color: var(--economy-colour);
    font-family: var(--font-hud);
    font-size: 1.9rem;
    font-weight: 700;
  }
  .figures {
    grid-area: figures;
    display: flex;
    flex-wrap: wrap;
    align-self: start;
    gap: 0.35rem 1.6rem;
    margin: 0;
    padding: 0;
    list-style: none;
    color: var(--text-muted);
    font-size: 0.8rem;
  }
  .figures .counted {
    flex-basis: 100%;
    font-size: 0.88rem;
  }
  .figures strong {
    display: block;
    color: var(--text);
    font-family: var(--font-hud);
    font-size: 2rem;
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    line-height: 1;
  }

  /* A body as a lit ball in the colour of its class, its star at the left. */
  .ball {
    --light: color-mix(in srgb, var(--tone) 30%, var(--text));
    --shade: var(--bg-void);
    position: relative;
    display: block;
    flex: none;
    width: var(--ball);
    height: var(--ball);
    border-radius: 50%;
    background:
      radial-gradient(
        circle at 22% 34%,
        color-mix(in srgb, var(--light) 80%, transparent),
        transparent 32%
      ),
      linear-gradient(
        100deg,
        transparent 42%,
        color-mix(in srgb, var(--shade) 50%, transparent) 72%,
        color-mix(in srgb, var(--shade) 82%, transparent) 96%
      ),
      radial-gradient(
        circle at 40% 42%,
        color-mix(in srgb, var(--tone) 84%, var(--text)),
        var(--tone) 46%,
        color-mix(in srgb, var(--tone) 58%, var(--shade))
      );
    box-shadow:
      inset 0 0 0 1px color-mix(in srgb, var(--tone) 60%, transparent),
      calc(var(--ball) * -0.05) 0 calc(var(--ball) * 0.32)
        color-mix(in srgb, var(--tone) 50%, transparent);
  }
  .banded::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: linear-gradient(
      172deg,
      transparent 17%,
      color-mix(in srgb, var(--light) 26%, transparent) 21% 26%,
      transparent 31% 38%,
      color-mix(in srgb, var(--shade) 26%, transparent) 42% 47%,
      transparent 52% 58%,
      color-mix(in srgb, var(--light) 20%, transparent) 61% 68%,
      transparent 72%
    );
  }
  .ringed::before {
    content: '';
    position: absolute;
    z-index: 1;
    inset: 37% -36%;
    border: calc(var(--ball) * 0.05) solid var(--light);
    border-radius: 50%;
    opacity: 0.8;
    transform: rotate(-16deg);
    clip-path: polygon(0 48%, 100% 48%, 100% 100%, 0 100%);
  }
  .star {
    background: radial-gradient(
      circle,
      var(--text) 0 16%,
      color-mix(in srgb, var(--tone) 45%, var(--text)) 40%,
      var(--tone) 72%,
      var(--halo)
    );
    box-shadow:
      0 0 calc(var(--ball) * 0.12) var(--halo),
      0 0 calc(var(--ball) * 0.42)
        color-mix(in srgb, var(--halo) 60%, transparent);
  }
  .star.dark {
    background: radial-gradient(circle, var(--bg-void) 58%, var(--halo));
  }

  .bodies {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 0.5rem 0.15rem;
    margin: 0;
    padding: 0.6rem 0 0;
    border-top: 1px solid var(--line);
    list-style: none;
  }
  .bodies button {
    display: grid;
    justify-items: center;
    min-width: 4.35rem;
    padding: 0.4rem 0.2rem 0.3rem;
    border: 1px solid transparent;
    border-radius: var(--radius);
    background: none;
    color: var(--text);
    font: inherit;
    cursor: pointer;
    transition:
      border-color 0.16s var(--ease),
      background-color 0.16s var(--ease),
      transform 0.16s var(--ease);
  }
  .bodies button:is(:hover, :focus-visible) {
    border-color: var(--key-line-lit);
    background-color: var(--neon-soft);
  }
  .bodies button:active {
    transform: scale(0.95);
  }
  .stand {
    display: grid;
    place-items: center;
    height: 4.2rem;
  }
  .short {
    font-family: var(--font-hud);
    font-weight: 700;
  }
  .short {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
  }
  .short :global(svg),
  .legend :global(svg) {
    color: var(--ok);
  }
  .bodies small {
    color: var(--text-muted);
    font-size: 0.75rem;
    line-height: 1.3;
  }
  .bodies .room {
    color: var(--number);
    font-weight: 600;
  }
  /* Its moons under it, as the game hangs them: three in a row. */
  .moons {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 0.25rem;
    max-width: 3.9rem;
    margin-top: 0.35rem;
  }
  .moon {
    display: grid;
    place-items: center;
    padding: 2px;
    border: 1px solid transparent;
    border-radius: 50%;
    opacity: 0.6;
  }
  .moon.land {
    border-color: var(--number);
    opacity: 1;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem 1rem;
    color: var(--text-muted);
    font-size: 0.78rem;
  }
  .legend :global(svg),
  .dot {
    display: inline-block;
    margin-right: 0.25rem;
    vertical-align: -0.1rem;
  }
  .legend b {
    color: var(--number);
  }
  .dot {
    width: 0.7rem;
    height: 0.7rem;
    border: 1px solid transparent;
    border-radius: 50%;
    background: var(--text-dim);
    background-clip: content-box;
    padding: 2px;
  }
  .dot.land {
    border-color: var(--number);
  }
  @container (max-width: 48rem) {
    .decide {
      --ball: 5rem;
      --gauge-size: 8rem;
      gap: 0.75rem 1.1rem;
    }
  }
  /* On a phone the gauge takes the star's place beside the words. */
  @container (max-width: 34rem) {
    .decide {
      --gauge-size: 6.6rem;
      grid-template:
        'words gauge' auto 'figures figures' auto 'ports ports' auto /
        minmax(0, 1fr) auto;
    }
    .decide > .ball {
      display: none;
    }
    :is(.economy, .people) {
      font-size: 1.5rem;
    }
    .figures {
      gap: 0.35rem 1.1rem;
    }
    .figures strong {
      font-size: 1.5rem;
    }
    .bodies button {
      min-width: 3.4rem;
    }
    .bodies {
      align-items: flex-start;
    }
    .bodies .ball {
      scale: 0.8;
    }
    .stand {
      height: 3.2rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .bodies button {
      transition: none;
    }
  }
</style>
