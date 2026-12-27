<script lang="ts">
  // At the top of Haul, only when the game has something to say about a plan:
  // a site that is finished, with the next step of the plan there; and a new
  // site that no step of a plan is yet, with the step it probably is. All of it
  // is in one frame, a line to each.
  import { untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import type { HaulAnswer } from '$lib/api/client';
  import Key from '$lib/components/kit/Key.svelte';
  import NewSite from '$lib/features/plan/NewSite.svelte';
  import { planStep } from '$lib/features/plan/haul-sites';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import {
    finishedNews,
    finishedPutAway,
    newsMarks,
    putNewsAway,
  } from '$lib/marks/news-marks';
  import {
    askedFor,
    leaveOut,
    likelyStep,
    sitesLeftOut,
    stepsItCouldBe,
  } from '$lib/features/plan/new-site';
  import {
    finishedLately,
    finishedText,
    nextText,
    putAwayBefore,
  } from './finished';
  import { looksNow, newsFrom } from './away';
  import { isForgotten } from './haul';
  import type { PlannedBuild } from './planned';
  import type { PlannedBuilds } from './planned-builds.svelte';

  let {
    answer,
    planned,
    now,
    putBack,
    onputback,
    onshop,
  }: {
    answer: HaulAnswer;
    planned: PlannedBuilds;
    now: Date;
    /** The builds the member has put back in the list: not finished. */
    putBack: readonly number[];
    onputback: (marketIds: number[]) => void;
    /** Opens a planned build on this page. */
    onshop: (build: PlannedBuild) => void;
  } = $props();

  const storage = typeof localStorage === 'undefined' ? null : localStorage;
  // Here, on another device, or on the front page.
  lookWhileOpen(newsMarks);
  const before = putAwayBefore(storage);
  // Kept as the page is opened, before the news is worked out.
  const looks = looksNow(
    storage,
    untrack(() => now),
  );
  const mine = $derived(
    answer.claims_known
      ? new Set((planned.sites?.claims ?? []).map((one) => one.system_id64))
      : null,
  );
  const finished = $derived(
    planned.ready
      ? finishedLately(
          (planned.sites?.sites ?? []).filter(
            (site) => !putBack.includes(site.market_id),
          ),
          { markets: $finishedPutAway, before },
          mine,
          now,
          newsFrom(looks, now),
        )
      : [],
  );

  let left = $state.raw(sitesLeftOut(storage));
  // One question at a time, about the site docked at last.
  const asked = $derived.by(() => {
    if (!planned.ready || !planned.figures) return null;
    for (const site of answer.builds) {
      const steps = planned.stepsOf(site.system_id64);
      if (
        steps.length === 0 ||
        isForgotten(site, now) ||
        left.includes(site.market_id) ||
        planStep(site, steps, planned.joined) !== null
      )
        continue;
      const could = stepsItCouldBe(
        site,
        steps,
        [...answer.builds, ...(planned.sites?.sites ?? [])],
        planned.joined,
      );
      if (could.length === 0) continue;
      const likely = likelyStep(askedFor(site), could, steps, planned.figures);
      return {
        site,
        steps: could.map((index) => ({
          id: steps[index].site_id,
          words: planned.stepWords(site.system_id64, steps[index], index),
        })),
        likely: likely === null ? null : steps[likely].site_id,
      };
    }
    return null;
  });
  // What the member has just said, with the way back.
  let linked = $state.raw<{ market: number; words: string } | null>(null);
</script>

{#if finished.length > 0 || asked || linked}
  <div class="kit-panel all" data-testid="haul-news">
    {#each finished as one (one.system)}
      {@const next = planned.nextIn(one.system)}
      <!-- The ones that left by themselves; the game's own word has no way back. -->
      {@const undo = one.markets.filter((id) =>
        answer.finished?.some((build) => build.market_id === id),
      )}
      <section
        class="news"
        aria-label="Finished"
        data-testid={`haul-finished-${one.system}`}
      >
        <p>
          <span role="status">
            <strong>{finishedText(one)}</strong>
            {next
              ? nextText(next, answer.together)
              : planned.stepsOf(one.system).length > 0
                ? 'Nothing is left to start in its plan.'
                : ''}
          </span>
          <a href={resolve(`/build/plan?system=${one.system}`)}
            >{planned.stepsOf(one.system).length > 0
              ? 'Open the plan'
              : 'Plan what is next'}</a
          >
          {#if undo.length > 0}
            <button
              type="button"
              title="Still being built? Put it back in the list"
              onclick={() => onputback(undo)}
              data-testid="haul-finished-undo">Undo</button
            >
          {/if}
        </p>
        <div class="keys">
          {#if next}
            <!-- That is the answer to it: with nothing to take back, it goes. -->
            <Key
              onclick={() => {
                onshop(next);
                if (undo.length === 0)
                  void putNewsAway(one.markets.map(finishedNews));
              }}
              data-testid="haul-finished-shop">Shop for this</Key
            >
          {/if}
          <Key
            onclick={() => void putNewsAway(one.markets.map(finishedNews))}
            data-testid="haul-finished-seen">Got it</Key
          >
        </div>
      </section>
    {/each}
    {#if asked}
      {@const { site, steps, likely } = asked}
      {#key site.market_id}
        <NewSite
          framed={false}
          site={[site.site_name ?? 'not named yet', site.system_name]
            .filter(Boolean)
            .join(', ')}
          {steps}
          {likely}
          onyes={(id) => {
            // First what is said: with the link made, there is no question left.
            const words = steps.find((step) => step.id === id)?.words;
            linked = {
              market: site.market_id,
              words: `${site.site_name ?? 'The site'} is ${words ?? 'in your plan'}.`,
            };
            planned.join(site.market_id, id);
          }}
          onleave={() => (left = leaveOut(storage, site.market_id))}
        />
      {/key}
    {/if}
    {#if linked}
      {@const { market, words } = linked}
      <section class="news" aria-label="Linked" data-testid="haul-linked">
        <p role="status">{words}</p>
        <div class="keys">
          <Key
            onclick={() => {
              planned.join(market, null);
              linked = null;
            }}
            data-testid="haul-linked-undo">Undo</Key
          >
          <Key onclick={() => (linked = null)}>Got it</Key>
        </div>
      </section>
    {/if}
  </div>
{/if}

<style>
  .all {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    margin-bottom: 1rem;
    padding: 0.2rem 1rem;
  }
  .all > :global(* + *) {
    border-top: 1px solid var(--line);
  }
  .news {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem 1.25rem;
    padding-block: 0.5rem;
  }
  p {
    flex: 1 1 20rem;
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
  }
  /* The lesser two are words, beside the two keys. */
  a,
  button {
    margin-right: 0.5rem;
    padding: 0;
    border: 0;
    background: none;
    color: var(--neon);
    font: inherit;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    white-space: nowrap;
    cursor: pointer;
  }
  a:is(:hover, :focus-visible),
  button:is(:hover, :focus-visible) {
    color: var(--neon-hi);
  }
  .keys {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
  }
</style>
