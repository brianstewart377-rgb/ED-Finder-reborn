<script lang="ts">
  // The top of a system's Overview: the few facts that decide whether to
  // colonise it (what it is best for and how far that goes, how much there is
  // to build on), over its bodies in the order they stand from the star.
  import { createQuery } from '@tanstack/svelte-query';
  import {
    getSystemEconomies,
    type SystemDetail as SystemDetailData,
  } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import {
    amount,
    economyLabel,
    HELP,
  } from '$lib/features/explore/economy-words';
  import Term from '$lib/features/explore/Term.svelte';
  import {
    allCounted,
    countedSlots,
    countedSystemWords,
  } from '$lib/features/plan/counted-slots';
  import { economyColour } from '$lib/features/plan/economy-presentation';
  import YouCounted from '$lib/features/plan/YouCounted.svelte';
  import { colonyProjects } from '$lib/persistence/stores';
  import { stellarClassification } from '$lib/spatial/system-scene';
  import { aboutOf, lookOf, rgb1, spokenOf } from '$lib/system-map/draw';
  import { drawnRadius } from '$lib/system-map/layout';
  import type { MapNode, MapTree } from '$lib/system-map/tree';
  import Badge from './kit/Badge.svelte';
  import Gauge from './kit/Gauge.svelte';

  let {
    detail,
    tree,
    onbody,
  }: {
    detail: SystemDetailData;
    /** Its bodies as the System map hangs them. */
    tree: MapTree | null;
    /** A body was pressed: the Bodies tab shows it. */
    onbody: (bodyKey: string) => void;
  } = $props();

  // SystemEconomies asks; this only watches the same answer.
  const economies = createQuery(() => ({
    queryKey: queryKeys.systemEconomies(detail.id64),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getSystemEconomies(detail.id64, signal),
    enabled: false,
  }));
  const card = $derived(economies.data?.card ?? null);
  const best = $derived(card?.picks[0] ?? null);
  const upTo = $derived(best?.numbers[0]?.ground_part ?? null);
  /** A gauge runs to 10, which is about as far as one body goes. */
  const FULL = 10;

  const star = $derived(
    detail.bodies.find((body) => body.isMainStar === true) ?? null,
  );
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

  /** The bodies that stand by themselves: a pair's two, not the pair. */
  function standing(nodes: readonly MapNode[]): MapNode[] {
    return nodes.flatMap((node) =>
      node.type === 'barycentre'
        ? standing([...node.members, ...node.children])
        : [node],
    );
  }
  const moonsOf = (node: MapNode): number =>
    standing(node.children).reduce((sum, moon) => sum + 1 + moonsOf(moon), 0);
  // The first star is the large one above; any other heads a row of its own.
  const rows = $derived(
    (tree?.heads ?? []).map((head, at) => ({
      head,
      standing: [
        ...new Map(
          [
            ...(at === 0 && head.type === 'star' ? [] : standing([head])),
            ...standing(head.children),
          ].map((node) => [node.id, node]),
        ).values(),
      ],
    })),
  );
  const size = (node: MapNode): number =>
    node.type === 'star'
      ? 60
      : Math.min(60, Math.round(17 + drawnRadius(node) * 1.6));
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
          ? (stellarClassification(star) ?? 'Star (class not recorded)')
          : 'Main star not known'}
      </p>
      {#if best}
        <p class="best">
          <span
            class="economy"
            style:--economy-colour={economyColour(best.economies[0])}
            >{economyLabel(best.economies[0])}</span
          >
          at {best.body.name}
          {#if best.also_at_that_port.length === 0}<Badge tone="good"
              >pure</Badge
            >{/if}
        </p>
      {:else if card}
        <p class="best">No body here suits an economy</p>
      {/if}
    </div>
    <ul class="figures">
      <li>
        <strong>{detail.bodies.length}</strong>
        {detail.bodies.length === 1 ? 'body' : 'bodies'}
      </li>
      <li><strong>{landable}</strong> landable</li>
      {#if counted && mine.ground}
        <li data-counted="ground">
          <strong>{counted.ground.slots}</strong> ground slots, you counted
        </li>
      {:else if room}
        <li>
          <strong
            >{room.ground_slots}{room.ground_slots_at_limit ? '+' : ''}</strong
          >
          <Term label="ground slots" help={HELP.room} />
        </li>
      {/if}
      {#if counted && mine.orbital}
        <li data-counted="orbital">
          <strong>{counted.orbital.slots}</strong> orbital slots, you counted
        </li>
      {:else if room?.orbital_slots}
        <li>
          <strong>{room.orbital_slots.low} to {room.orbital_slots.high}</strong>
          <span title="Probably: check each body in the game"
            >orbital slots</span
          >
        </li>
      {/if}
      {#if countedWords}
        <li class="counted"><YouCounted words={countedWords} /></li>
      {/if}
    </ul>
    {#if best && upTo !== null}
      <Gauge
        value={upTo}
        max={Math.max(FULL, upTo)}
        text={amount(upTo)}
        label={`${economyLabel(best.economies[0])}, up to`}
      />
    {/if}
  </div>

  {#each rows.filter((row) => row.standing.length) as row (row.head.id)}
    <ol class="bodies" aria-label={`Bodies from ${row.head.name} outwards`}>
      {#each row.standing as node (node.id)}
        {@const count = node.type === 'star' ? 0 : moonsOf(node)}
        {@const moons = count
          ? `${count} ${count === 1 ? 'moon' : 'moons'}`
          : ''}
        <li>
          <!-- svelte-ignore a11y_role_supports_aria_props_implicit (aria-description is for every role: Svelte's list is older) -->
          <button
            type="button"
            title={spokenOf(node)}
            aria-label={[node.short, moons, aboutOf(node)]
              .filter(Boolean)
              .join(', ')}
            aria-description="Show it on the Bodies tab"
            onclick={() => onbody(node.id)}
          >
            <span class="stand">{@render ball(node, size(node))}</span>
            <span class="short">{node.short}</span>
            <small>{moons}</small>
          </button>
        </li>
      {/each}
    </ol>
  {/each}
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
      'ball words gauge' auto 'ball figures gauge' auto / auto minmax(0, 1fr)
      auto;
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
    align-items: flex-end;
    gap: 0.25rem;
    margin: 0;
    padding: 0.6rem 0 0;
    border-top: 1px solid var(--line);
    list-style: none;
  }
  .bodies button {
    display: grid;
    justify-items: center;
    min-width: 4.1rem;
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
  .bodies small {
    min-height: 1.1em;
    color: var(--text-muted);
    font-size: 0.7rem;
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
        'words gauge' auto 'figures figures' auto / minmax(0, 1fr)
        auto;
    }
    .decide > .ball {
      display: none;
    }
    .economy {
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
