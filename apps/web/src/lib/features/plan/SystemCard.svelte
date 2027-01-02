<script lang="ts">
  // One system on Plan's opening page: how many builds are finished, being
  // built and planned there, and, when the member has a plan there, its
  // construction points and system stats so far.
  //
  // The figures are Plan's own check of the plan, asked for only once the
  // card has been on the screen for a moment, and kept, so that scrolling
  // past a long list or coming back to it asks nothing more.
  import { LANGUAGE } from '$lib/words/figures';
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import { Star } from '@lucide/svelte';
  import { resolve } from '$app/paths';
  import { ApiError, evaluateV3Plan, listV3PlanBodies } from '$lib/api';
  import { queryKeys } from '$lib/api/query';
  import CopyText from '$lib/components/CopyText.svelte';
  import Badge from '$lib/components/kit/Badge.svelte';
  import Gauge from '$lib/components/kit/Gauge.svelte';
  import StatBar from '$lib/components/kit/StatBar.svelte';
  import FirstPortClock from '$lib/features/build/FirstPortClock.svelte';
  import type { ClaimLine } from '$lib/features/claims/can-claim';
  import CanClaim from '$lib/features/claims/CanClaim.svelte';
  import Term from '$lib/features/explore/Term.svelte';
  import { percentDone } from '$lib/features/haul/haul';
  import { dayWords } from '$lib/features/ports/ports';
  import { planStatsWeighting } from '$lib/persistence/stores';
  import {
    apartFromPoints,
    attentionCount,
    attentionItems,
    attentionLine,
  } from './attention';
  import { signedPoints } from './header';
  import { sitesLeftOut } from './new-site';
  import { planKey } from './history';
  import { toPlanRequest } from './model';
  import {
    finishedShare,
    goesOn,
    systemLabel,
    type BuildingSite,
    type SystemOverview,
  } from './overview';
  import PlanIcon from './PlanIcon.svelte';
  import { askPolitely } from './polite-queue';
  import { statsInWords } from './stats-presentation';

  let {
    system,
    favourite,
    onfavourite,
    whose = null,
    people = null,
    claimable = null,
    ready = true,
  }: {
    system: SystemOverview;
    favourite: boolean;
    onfavourite: () => void;
    /** Whose system it is, where the member has more than one commander. */
    whose?: string | null;
    /** How many people live there, and how that has changed. */
    people?: string | null;
    /** Whether it can be claimed, where it is planned and not theirs yet. */
    claimable?: ClaimLine | null;
    /** False while Haul may still move the plan's steps on: the figures are
     * asked for after that, once. */
    ready?: boolean;
  } = $props();

  /** How long a card is on the screen before its figures are asked for. */
  const SETTLED_MS = 250;
  const KEPT_MS = 10 * 60_000;
  /** How many sites being built, and things to put right, a card names. */
  const NAMED = 3;
  const uid = $props.id();
  const client = useQueryClient();

  let card = $state<HTMLElement>();
  let seen = $state(false);
  $effect(() => {
    if (!card || seen) return;
    if (typeof IntersectionObserver === 'undefined') {
      seen = true;
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver((entries) => {
      clearTimeout(timer);
      if (entries.at(-1)?.isIntersecting)
        timer = setTimeout(() => (seen = true), SETTLED_MS);
    });
    observer.observe(card);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  });

  const label = $derived(systemLabel(system));
  const plan = $derived(system.plan);
  const figures = createQuery(() => ({
    queryKey: [
      ...queryKeys.all,
      'plan-card',
      system.id64,
      plan ? planKey(plan) : '',
    ],
    queryFn: ({ signal }) => {
      const asked = plan!;
      return askPolitely(async () => {
        const bodies = await client.fetchQuery({
          queryKey: queryKeys.planBodies(asked.system_id64),
          queryFn: ({ signal: own }) =>
            listV3PlanBodies(asked.system_id64, own),
          staleTime: KEPT_MS,
          retry: false,
        });
        const checked = await evaluateV3Plan(
          toPlanRequest(asked, bodies),
          signal,
        );
        return { checked, bodies };
      }, signal);
    },
    enabled: seen && ready && plan !== null,
    staleTime: KEPT_MS,
    gcTime: KEPT_MS,
    retry: false,
  }));
  const checked = $derived(figures.data?.checked);
  const points = $derived(checked?.now);
  // The same choice as the Summary's: the experimental weighting, where the
  // API sends it, unless this browser turned it off.
  planStatsWeighting.hydrate();
  const answer = $derived(
    ($planStatsWeighting.value !== 'off' ? checked?.stats_weighted : null) ??
      checked?.stats,
  );
  const stats = $derived(answer ? statsInWords(answer.now) : []);
  // What Plan's own list says needs the member, without the names, which need
  // the catalogue: each thing in a few words with how many builds it is about.
  const attention = $derived(
    plan && figures.data
      ? attentionItems({
          model: plan,
          bodies: figures.data.bodies,
          facilities: [],
          evaluation: figures.data.checked,
          view: 'now',
        })
      : [],
  );
  // Sites the plan does not know of are the first of them, but for those the
  // member has said are not to be in it.
  const leftOut = sitesLeftOut(
    typeof localStorage === 'undefined' ? null : localStorage,
  );
  const outside = $derived(
    system.notInPlan.filter((market) => !leftOut.includes(market)).length,
  );
  /** Points come by building on: that is no fault in the plan. */
  const { waiting, short, rest } = $derived(apartFromPoints(attention));
  const needing = $derived(attentionCount(rest) + outside);
  /** What is said of it, in lines. */
  const lines = $derived([
    ...(outside > 0
      ? [
          outside === 1
            ? '1 of your sites here is not in the plan'
            : `${outside} of your sites here are not in the plan`,
        ]
      : []),
    ...rest.map(attentionLine),
  ]);
  const finished = $derived(plan ? finishedShare(system.counts) : null);

  /** Plan's check read the plan and found something in it to put right. */
  const refused = $derived(
    figures.error instanceof ApiError && figures.error.status === 400,
  );

  /** Claimed, and nothing else is known of it yet. */
  const justClaimed = $derived(
    system.claim !== null &&
      !plan &&
      Object.values(system.counts).every((count) => count === 0),
  );

  const COUNTS = [
    ['complete', 'finished'],
    ['building', 'being built'],
    ['planned', 'planned'],
  ] as const;
  const changed = $derived(
    system.changedAt
      ? new Intl.DateTimeFormat(LANGUAGE, { dateStyle: 'medium' }).format(
          new Date(system.changedAt),
        )
      : null,
  );
</script>

{#snippet tierPoints(tier: 2 | 3, value: number)}
  <p class="card-tier" class:short={value < 0}>
    <span><Term of={tier === 2 ? 't2' : 't3'} /></span>
    <strong>{signedPoints(value)}</strong>
    <small>{value < 0 ? 'short' : 'so far'}</small>
  </p>
{/snippet}

{#snippet beingBuilt(sites: BuildingSite[], gauges: boolean)}
  {#if system.finished.length}
    <ul class="card-finished" aria-label="Finished since you were there">
      {#each system.finished.slice(0, NAMED) as site (site.market_id)}<li>
          <PlanIcon kind="complete" />
          <span
            ><b>{site.name}</b>
            <Term
              label={`Finished: seen ${dayWords(site.at)}`}
              help="The first day a player docked at the finished port. You have not been back since."
            /></span
          >
        </li>{/each}
      {#if system.finished.length > NAMED}<li class="card-muted">
          and {system.finished.length - NAMED} more finished
        </li>{/if}
    </ul>
  {/if}
  {#if sites.length}
    <ul class="card-building" class:gauges aria-label="Being built">
      {#each sites.slice(0, NAMED) as site (site.market_id)}
        {@const share = percentDone(site.progress)}
        <li>
          <a
            href={resolve(
              `/build/haul?system=${system.id64}&build=${site.market_id}` as '/build/haul',
            )}
            aria-label={`${site.name}, ${share}%: its goods in Haul`}
            title="Its goods in Haul"
            >{#if gauges}<Gauge
                value={share}
                max={100}
                text={`${share}%`}
                label={site.name}
              />{:else}<StatBar
                label={site.name}
                value={share}
                max={100}
                text={`${share}%`}
              />{/if}</a
          >
        </li>
      {/each}
      {#if sites.length > NAMED}<li class="card-muted">
          and {sites.length - NAMED} more
        </li>{/if}
    </ul>
  {/if}
{/snippet}

<!-- To the goods, where there are any to bring: of a build under way, of the
     first port, or of what is planned next.
     Then to the plan: the same key in the same place on every card, whether
     a plan is kept for the system or not. -->
{#snippet keys()}
  <div class="card-keys">
    {#if goesOn(system)}<a
        class="secondary-button card-open"
        href={resolve(`/build/haul?system=${system.id64}`)}
        aria-label={`Haul for ${label}`}>Haul</a
      >{/if}
    <a
      class="secondary-button card-open"
      href={resolve(`/build/plan?system=${system.id64}`)}
      aria-label={`Plan ${label}`}
      data-card-plan>Plan</a
    >
  </div>
{/snippet}

{#snippet counts()}
  <ul class="card-counts" aria-label="Builds">
    {#each COUNTS as [key, words] (key)}
      <!-- With no plan, Haul knows only the sites the member has docked at:
           none of a kind is then not known, so it is not written as 0. -->
      {#if plan || system.counts[key]}<li data-count={key}>
          <PlanIcon kind={key} />
          <b>{system.counts[key]}</b>
          {words}
        </li>{/if}
    {/each}
    {#if system.counts.failed}<li data-count="failed">
        <PlanIcon kind="BLOCKED" />
        {system.counts.failed} failed
      </li>{/if}
  </ul>
{/snippet}

{#snippet changes()}
  {#if whose || changed}<p class="card-muted card-changed">
      {#if whose}<strong data-card-whose>{whose}</strong>{/if}
      {#if changed}<span
          >{justClaimed ? 'Claimed' : 'Last change'} {changed}</span
        >{/if}
    </p>{/if}
{/snippet}

<article
  class="plan-pane system-card"
  aria-labelledby={`${uid}-name`}
  data-system-card={system.id64}
  bind:this={card}
>
  <div class="card-head">
    <div class="card-name">
      <h3 id={`${uid}-name`}>
        <a href={resolve(`/build/plan?system=${system.id64}`)}>{label}</a>
      </h3>
      {#if system.name}<CopyText text={system.name} />{:else}<CopyText
          text={system.id64}
          what="ID64"
        />{/if}
    </div>
    <button
      type="button"
      class="card-star"
      class:on={favourite}
      aria-label={`Favourite: ${label}`}
      aria-pressed={favourite}
      title={favourite ? 'Take off your favourites' : 'Make a favourite'}
      onclick={onfavourite}
      data-card-star
    >
      <Star
        size={18}
        fill={favourite ? 'currentColor' : 'none'}
        aria-hidden="true"
      />
    </button>
  </div>

  {#if people}<p class="card-muted card-people" data-card-people>
      {people}
    </p>{/if}
  {#if claimable}<div class="card-claim">
      <CanClaim line={claimable} name={label} />
    </div>{/if}
  <FirstPortClock claim={system.claim} canLeave />
  {#if plan}
    <div class="card-top">
      {#if finished !== null}
        <Gauge
          value={finished}
          max={100}
          text={`${finished}%`}
          label="finished"
        />
      {/if}
      {#if points}
        <div class="card-points" data-card-points>
          {@render tierPoints(2, points.t2)}
          {@render tierPoints(3, points.t3)}
        </div>
      {:else if !figures.isError}
        <p class="card-muted" data-card-waiting>Working out the points…</p>
      {/if}
    </div>
    {@render counts()}
    <div class="card-figures" aria-busy={figures.isFetching}>
      {#if points}
        <div class="card-attention" data-card-attention>
          {#if needing}
            <Badge tone="bad"
              >{needing} {needing === 1 ? 'needs' : 'need'} attention</Badge
            >
            <ul>
              {#each lines.slice(0, NAMED) as line (line)}
                <li>{line}</li>
              {/each}
              {#if lines.length > NAMED}<li>
                  and {lines.length - NAMED} more in the plan
                </li>{/if}
            </ul>
          {/if}
          {#if waiting}
            <Badge
              >{waiting === 1
                ? '1 planned build waits'
                : `${waiting} planned builds wait`} for points</Badge
            >
          {:else if !needing && !short.length}
            <Badge tone="good">Nothing needs attention</Badge>
          {/if}
          {#each short as line (line)}<p>{line}</p>{/each}
        </div>
        <!-- The two that do something in the game. The other three are in Plan:
             nobody has shown what they change. -->
        {#if stats.length}<ul
            class="card-says"
            aria-label="System stats, built so far"
          >
            {#each stats as { key, means, figure, says } (key)}
              <li data-card-stat={key}>
                <Term of={means} /> <strong>{figure}</strong>: {says}
              </li>
            {/each}
          </ul>{/if}
      {:else if figures.isError}
        <p class="card-muted" data-card-problem>
          {refused
            ? 'Something in this plan needs putting right before its points can be worked out. Open it to see what.'
            : 'The points and stats could not be worked out just now.'}
        </p>
        {#if !refused}<button
            type="button"
            class="quiet-button card-again"
            aria-label={`Try again: ${label}`}
            onclick={() => void figures.refetch()}>Try again</button
          >{/if}
      {/if}
      {@render beingBuilt(system.building, false)}
    </div>
    <div class="card-foot">
      {@render changes()}
      {@render keys()}
    </div>
  {:else}
    <!-- With no plan it is as small as what is known of it. -->
    <div
      class="card-known"
      class:counts-only={system.building.length === 0}
      data-card-no-plan
    >
      {#if justClaimed}
        <p class="card-muted">
          Yours, with nothing built yet. Dock at the colonisation ship with EDMC
          running and its shopping list is in Haul.
        </p>
      {:else}
        {@render beingBuilt(system.building, true)}
        {@render counts()}
      {/if}
    </div>
    <div class="card-foot">
      {@render changes()}
      {@render keys()}
    </div>
  {/if}
</article>

<style>
  .system-card {
    --gauge-size: 6.2rem;
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    min-width: 0;
    height: 100%;
    padding: 0.85rem 1rem;
    transition: box-shadow 0.18s var(--ease);
  }
  .system-card:has(h3 a:is(:hover, :focus-visible)) {
    box-shadow: var(--shadow-frame), var(--line-glow);
  }
  .card-head {
    display: flex;
    align-items: flex-start;
    gap: 0.25rem;
  }
  /* All of the width beside the star: no wider than its words, it would leave
     the button no room, and send it to a line of its own. */
  .card-name {
    flex: 1 1 auto;
    min-width: 0;
    font-size: 1.3rem;
    line-height: 1.5rem;
    overflow-wrap: anywhere;
  }
  /* The button stays beside the last word of a name on two lines, as in the
     kit's SystemName. */
  .card-head h3 {
    display: inline;
    margin: 0;
    padding-right: 1.75rem;
    font-size: inherit;
    line-height: inherit;
  }
  .card-head h3 a {
    color: var(--name);
    text-decoration: none;
  }
  /* The whole card opens the plan; what else can be pressed lies over that. */
  .card-head h3 a::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: var(--radius);
  }
  .card-head h3 a:focus-visible {
    outline: none;
  }
  .card-head h3 a:focus-visible::after {
    outline: 3px solid var(--focus);
  }
  .card-name > :global(.copy-text),
  .card-claim,
  .card-star,
  .card-again,
  .card-building a,
  .card-tier > span,
  .card-open {
    position: relative;
    z-index: 1;
  }
  .card-building a {
    display: block;
    border-radius: var(--radius-sm);
    color: inherit;
    text-decoration: none;
  }
  .card-building a:hover {
    background: var(--neon-soft);
  }
  .card-name > :global(.copy-text) {
    /* The space before it is taken back: it stands as near as on Find. */
    margin: -0.3rem 0 -0.3rem calc(-1.5rem - 0.28em - 1px);
  }
  /* Close under the name: it is about the system, not about its builds. */
  .card-people {
    margin: -0.35rem 0 0;
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
    /* On two lines, with a year in it, the year does not stand alone. */
    text-wrap: balance;
  }
  .card-star {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 2rem;
    height: 2rem;
    margin: -0.25rem -0.35rem 0 auto;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    cursor: pointer;
    transition: transform 0.16s var(--ease);
  }
  .card-star.on {
    color: var(--warn);
  }
  .card-star:hover,
  .card-star:focus-visible {
    border-color: var(--accent);
  }
  .card-star:active {
    transform: scale(0.88);
  }
  .card-top {
    display: flex;
    align-items: center;
    gap: 0.9rem;
  }
  .card-points {
    display: grid;
    flex: 1 1 auto;
    grid-template-columns: 1fr 1fr;
    gap: 0.5rem;
  }
  .card-tier {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: baseline;
    gap: 0 0.5rem;
    margin: 0;
    padding: 0.45rem 0.65rem 0.5rem;
    border: 1px solid var(--number-line);
    border-radius: var(--radius);
    background: var(--number-face);
    box-shadow: var(--shadow-well);
  }
  .card-tier span {
    color: var(--heading);
    font-family: var(--font-hud);
    font-size: 0.95rem;
    font-weight: 700;
  }
  .card-tier strong {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 2.1rem;
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    line-height: 1;
    text-align: right;
    text-shadow: var(--number-glow);
  }
  .card-tier small {
    grid-column: 1 / -1;
    color: var(--text-muted);
    font-size: 0.75rem;
    text-align: right;
  }
  .card-tier.short :is(strong, small) {
    color: var(--danger);
  }
  .card-counts,
  .card-building,
  .card-finished,
  .card-attention ul {
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 0.82rem;
  }
  .card-counts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.9rem;
    font-variant-numeric: tabular-nums;
  }
  .card-finished {
    display: grid;
    gap: 0.25rem;
  }
  .card-finished li {
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
  }
  .card-building {
    --stat-bar-name: minmax(6rem, 10rem);
    display: grid;
    gap: 0.35rem;
  }
  /* With no plan, what is being built is what the card is about: that, how
     many there are, and the way in, in as little height as they take. */
  .card-known p {
    margin: 0;
    font-size: 0.82rem;
    line-height: 1.45;
  }
  .card-known {
    --gauge-size: 4.9rem;
    display: grid;
    flex: 1 0 auto;
    align-content: center;
    gap: 0.45rem;
  }
  .card-counts b {
    font-weight: inherit;
  }
  /* Only finished sites: how many is the figure the card is about. */
  .counts-only .card-counts li {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.95rem;
  }
  .counts-only .card-counts b {
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 2.6rem;
    font-weight: 700;
    line-height: 1;
    text-shadow: var(--number-glow);
  }
  .card-foot {
    display: flex;
    margin-top: auto;
    align-items: end;
    justify-content: space-between;
    gap: 0.5rem 1rem;
  }
  .card-foot .card-changed {
    display: grid;
    /* A commander's name can be 22 letters with no space. */
    overflow-wrap: anywhere;
  }
  .card-building.gauges {
    display: flex;
    flex-wrap: wrap;
    align-items: start;
    gap: 0.5rem 0.9rem;
  }
  .card-figures {
    display: grid;
    gap: 0.7rem;
  }
  .card-figures p,
  .card-changed {
    margin: 0;
    font-size: 0.82rem;
    line-height: 1.45;
  }
  .card-muted {
    color: var(--text-muted);
  }
  .card-attention {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .card-attention > :is(ul, p) {
    flex-basis: 100%;
  }
  .card-attention ul {
    display: grid;
    gap: 0.2rem;
    line-height: 1.4;
  }
  .card-keys {
    display: flex;
    gap: 0.5rem;
    margin-left: auto;
  }
  .card-open,
  .card-again {
    justify-self: start;
  }
  .card-changed {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0.1rem 1rem;
    font-size: 0.75rem;
  }
  /* The five stats on small instruments, all on one scale. */
  /* The two long names have a little more room than the rest. */
  .card-says {
    display: grid;
    gap: 0.2rem;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 0.82rem;
    line-height: 1.45;
  }
  /* The "?" of T2 and T3 stays beside them. */
  .card-tier > span {
    white-space: nowrap;
  }
  @media (max-width: 26rem) {
    .card-top {
      gap: 0.6rem;
    }
    .card-points {
      gap: 0.35rem;
    }
    .card-tier {
      gap: 0 0.3rem;
      padding-inline: 0.5rem;
    }
    .card-tier strong {
      font-size: 1.75rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .system-card,
    .card-star {
      transition: none;
    }
  }
</style>
