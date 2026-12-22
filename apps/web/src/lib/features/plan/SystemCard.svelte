<script lang="ts">
  // One system on Plan's opening page: how many builds are finished, being
  // built and planned there, and, when a plan is kept in this browser, its
  // construction points and system stats so far.
  //
  // The figures are Plan's own check of the plan, asked for only once the
  // card has been on the screen for a moment, and kept, so that scrolling
  // past a long list or coming back to it asks nothing more.
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import { Star } from '@lucide/svelte';
  import { resolve } from '$app/paths';
  import { ApiError, evaluateV3Plan, listV3PlanBodies } from '$lib/api';
  import { queryKeys } from '$lib/api/query';
  import CopyText from '$lib/components/CopyText.svelte';
  import { planStatsWeighting } from '$lib/persistence/stores';
  import { signedPoints } from './header';
  import { planKey } from './history';
  import { toPlanRequest } from './model';
  import { systemLabel, type SystemOverview } from './overview';
  import PlanIcon from './PlanIcon.svelte';
  import { askPolitely } from './polite-queue';
  import {
    STAT_ROWS,
    signedStat,
    statBarPercent,
    statDirection,
    statScale,
  } from './stats-presentation';

  let {
    system,
    favourite,
    onfavourite,
    ready = true,
  }: {
    system: SystemOverview;
    favourite: boolean;
    onfavourite: () => void;
    /** False while Haul may still move the plan's steps on: the figures are
     * asked for after that, once. */
    ready?: boolean;
  } = $props();

  /** How long a card is on the screen before its figures are asked for. */
  const SETTLED_MS = 250;
  const KEPT_MS = 10 * 60_000;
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
        return evaluateV3Plan(toPlanRequest(asked, bodies), signal);
      }, signal);
    },
    enabled: seen && ready && plan !== null,
    staleTime: KEPT_MS,
    gcTime: KEPT_MS,
    retry: false,
  }));
  const points = $derived(figures.data?.now);
  // The same choice as the Summary's: the experimental weighting, where the
  // API sends it, unless this browser turned it off.
  planStatsWeighting.hydrate();
  const answer = $derived(
    ($planStatsWeighting.value !== 'off'
      ? figures.data?.stats_weighted
      : null) ?? figures.data?.stats,
  );
  const stats = $derived(answer?.now);
  const scale = $derived(answer ? statScale(answer) : 0);
  /** Plan's check read the plan and found something in it to put right. */
  const refused = $derived(
    figures.error instanceof ApiError && figures.error.status === 400,
  );

  const COUNTS = [
    ['complete', 'finished'],
    ['building', 'being built'],
    ['planned', 'planned'],
  ] as const;
  const changed = $derived(
    system.changedAt
      ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(
          new Date(system.changedAt),
        )
      : null,
  );
</script>

{#snippet tierPoints(tier: 2 | 3, value: number)}
  <span class="card-tier" class:short={value < 0}
    >T{tier}
    {signedPoints(value)}{#if value < 0}&nbsp;short{/if}</span
  >
{/snippet}

<article
  class="plan-pane system-card"
  aria-labelledby={`${uid}-name`}
  data-system-card={system.id64}
  bind:this={card}
>
  <div class="card-head">
    <h3 id={`${uid}-name`}>
      <a href={resolve(`/build/plan?system=${system.id64}`)}>{label}</a>
    </h3>
    {#if system.name}<CopyText text={system.name} />{:else}<CopyText
        text={system.id64}
        what="ID64"
      />{/if}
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

  <ul class="card-counts" aria-label="Builds">
    {#each COUNTS as [key, words] (key)}
      <!-- With no plan, Haul knows only the sites the member has docked at:
           none of a kind is then not known, so it is not written as 0. -->
      {#if plan || system.counts[key]}<li data-count={key}>
          <PlanIcon kind={key} />
          {system.counts[key]}
          {words}
        </li>{/if}
    {/each}
    {#if system.counts.failed}<li data-count="failed">
        <PlanIcon kind="BLOCKED" />
        {system.counts.failed} failed
      </li>{/if}
  </ul>

  {#if plan}
    <div class="card-figures" aria-busy={figures.isFetching}>
      {#if points}
        <p class="card-points" data-card-points>
          <span class="card-muted">Points so far</span>
          {@render tierPoints(2, points.t2)}
          <span aria-hidden="true">·</span>
          {@render tierPoints(3, points.t3)}
        </p>
        {#if stats}<dl
            class="card-stats"
            aria-label="System stats, built so far"
          >
            {#each STAT_ROWS as [key, name] (key)}
              {@const value = stats[key]}
              {@const direction = statDirection(value)}
              <div data-card-stat={key}>
                <dt>{name}</dt>
                <dd>
                  <span class="stat-track" aria-hidden="true"
                    >{#each ['minus', 'plus'] as const as half (half)}<span
                        class={`stat-half ${half}`}
                        >{#if direction === half}<span
                            class="stat-bar"
                            style:width={`${statBarPercent(value, scale)}%`}
                          ></span>{/if}</span
                      >{/each}</span
                  ><span class="stat-value">{signedStat(value)}</span>
                </dd>
              </div>
            {/each}
          </dl>{/if}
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
      {:else}
        <p class="card-muted" data-card-waiting>Working out the points…</p>
      {/if}
      {#if system.notInPlan}<p class="card-muted" data-card-not-in-plan>
          {system.notInPlan === 1
            ? '1 of your sites here is not in the plan, so the points and stats leave it out.'
            : `${system.notInPlan} of your sites here are not in the plan, so the points and stats leave them out.`}
        </p>{/if}
    </div>
  {:else}
    <div class="card-figures" data-card-no-plan>
      <p><strong>No plan here yet</strong></p>
      <p class="card-muted">
        Open it to start one, or to bring in the one you have on Raven Colonial
        with Import from Raven.
      </p>
      <a
        class="secondary-button card-open"
        href={resolve(`/build/plan?system=${system.id64}`)}
        aria-label={`Open ${label}`}>Open</a
      >
    </div>
  {/if}
  {#if changed}<p class="card-muted card-changed">Last change {changed}</p>{/if}
</article>

<style>
  .system-card {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-width: 0;
    height: 100%;
    padding: 0.85rem 1rem;
  }
  .card-head {
    display: flex;
    align-items: flex-start;
    gap: 0.25rem;
  }
  .card-head h3 {
    min-width: 0;
    margin: 0;
    font-size: 1.05rem;
    line-height: 1.5rem;
    overflow-wrap: anywhere;
  }
  .card-head h3 a {
    color: var(--neon-hi);
    text-decoration: none;
  }
  .card-head h3 a:is(:hover, :focus-visible) {
    text-decoration: underline;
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
  }
  .card-star.on {
    color: var(--warn);
  }
  .card-star:hover,
  .card-star:focus-visible {
    border-color: var(--accent);
  }
  .card-counts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.9rem;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
  }
  .card-figures {
    display: grid;
    gap: 0.5rem;
  }
  .card-figures p,
  .card-changed {
    margin: 0;
    font-size: 0.85rem;
    line-height: 1.4;
  }
  .card-muted {
    color: var(--text-muted);
  }
  .card-points {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.75rem;
    font-variant-numeric: tabular-nums;
  }
  .card-tier {
    font-weight: 600;
  }
  .card-tier.short {
    color: var(--danger);
  }
  .card-open,
  .card-again {
    justify-self: start;
    min-height: 2.25rem;
    padding: 0.35rem 1rem;
  }
  .card-changed {
    margin-top: auto;
    font-size: 0.75rem;
  }
  /* The five stats, drawn as the Summary draws them: a bar to the right for
     plus and to the left for minus, all on one scale, and the figure. */
  .card-stats {
    display: grid;
    gap: 0.3rem;
    margin: 0;
    font-size: 0.8rem;
  }
  .card-stats > div {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(7.5rem, 50%);
    align-items: center;
    gap: 0.5rem;
  }
  .card-stats dt {
    color: var(--text-muted);
  }
  .card-stats dd {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin: 0;
  }
  .stat-track {
    display: flex;
    flex: 1 1 auto;
    min-width: 4rem;
    height: 0.55rem;
    border-radius: var(--radius-pill);
    background: var(--panel-sunken);
  }
  .stat-half {
    display: flex;
    flex: 1 1 0;
  }
  .stat-half.minus {
    justify-content: flex-end;
  }
  .stat-half.plus {
    border-left: 1px solid var(--line-strong);
  }
  .stat-bar {
    min-width: 2px;
    height: 100%;
  }
  .minus .stat-bar {
    border-radius: var(--radius-pill) 0 0 var(--radius-pill);
    background: var(--danger);
  }
  .plus .stat-bar {
    border-radius: 0 var(--radius-pill) var(--radius-pill) 0;
    background: var(--ok);
  }
  .stat-value {
    min-width: 2.8rem;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
</style>
