<script lang="ts">
  // "Since you were last here": what happened while the member was away, each
  // line opening its page. "Got it" puts it away on every device, and with it
  // what Haul says of the same finished build. The front page asks this last,
  // once the rest of it stands; with nothing to say there is no box.
  import { createQuery } from '@tanstack/svelte-query';
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import {
    getHaulSites,
    getSystemPorts,
    visitHome,
    type HaulAnswer,
  } from '$lib/api/client';
  import { queryKeys } from '$lib/api/query';
  import { onComingBack } from '$lib/api/while-open';
  import Key from '$lib/components/kit/Key.svelte';
  import { parseId64 } from '$lib/domain/id64';
  import { buildsPutBack } from '$lib/features/haul/build-marks';
  import { finishedBetween, putAwayBefore } from '$lib/features/haul/finished';
  import { HAUL_SITES_KEY } from '$lib/features/plan/haul-sites';
  import { portOfStep } from '$lib/features/ports/ports';
  import { lookWhileOpen } from '$lib/marks/account-marks';
  import {
    finishedNews,
    finishedPutAway,
    newsMarks,
    newsPutAway,
    putNewsAway,
  } from '$lib/marks/news-marks';
  import { linesOf } from './since';

  let {
    account,
    answer,
  }: {
    account: string;
    /** The member's builds, when they could be read. */
    answer: HaulAnswer | undefined;
  } = $props();

  // Each asking says that the member is here. So the page never asks by itself:
  // left in view overnight it would say so all night, and they would not have
  // been away. It asks as it is opened, and then when they do something on it.
  const AGAIN_AFTER_MS = 10 * 60_000;
  const visit = createQuery(() => ({
    queryKey: queryKeys.lastVisit(account),
    queryFn: ({ signal }: { signal: AbortSignal }) => visitHome(signal),
    staleTime: AGAIN_AFTER_MS,
    refetchOnReconnect: false,
    retry: false,
  }));
  function here(): void {
    const last = Math.max(visit.dataUpdatedAt, visit.errorUpdatedAt);
    if (visit.isFetching || Date.now() - last < AGAIN_AFTER_MS) return;
    void visit.refetch();
  }
  onMount(() => {
    // What a hand does, and not "scroll": that also comes when the page itself
    // gets longer or shorter. A press is taken as it ends, so that "Got it" is
    // for what they have read, and not for what came of the press.
    const kinds = ['click', 'keyup', 'wheel', 'touchmove'] as const;
    const how = { capture: true, passive: true };
    for (const kind of kinds) document.addEventListener(kind, here, how);
    const stop = onComingBack(here);
    return () => {
      for (const kind of kinds) document.removeEventListener(kind, here, how);
      stop();
    };
  });
  lookWhileOpen(newsMarks);
  const news = $derived(
    visit.data?.box && !$newsPutAway.has(visit.data.box) ? visit.data : null,
  );

  // The finished builds: Haul's own question, and what the one port is now.
  const sites = createQuery(() => ({
    queryKey: HAUL_SITES_KEY,
    queryFn: ({ signal }: { signal: AbortSignal }) => getHaulSites(signal),
    enabled: news !== null,
    staleTime: 60_000,
    retry: false,
  }));
  const before = putAwayBefore(
    typeof localStorage === 'undefined' ? null : localStorage,
  );
  const finished = $derived(
    news?.since && news.until && sites.data
      ? finishedBetween(
          sites.data.sites.filter(
            (site) => !$buildsPutBack.includes(site.market_id),
          ),
          { markets: $finishedPutAway, before },
          answer?.claims_known
            ? new Set((sites.data.claims ?? []).map((one) => one.system_id64))
            : null,
          news.since,
          news.until,
        )
      : [],
  );
  const single = $derived(
    finished.length === 1 && finished[0].markets.length === 1
      ? {
          system: parseId64(finished[0].system),
          market_id: finished[0].markets[0],
          site_name: finished[0].names[0],
        }
      : null,
  );
  const ports = createQuery(() => ({
    queryKey: queryKeys.systemPorts(single?.system ?? parseId64('1')),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getSystemPorts(single!.system, signal),
    enabled: single !== null,
    staleTime: 5 * 60_000,
    retry: false,
  }));
  const lines = $derived(
    // All of it at once, so that the box does not grow while it is read.
    news && !sites.isPending && !(single && ports.isPending)
      ? linesOf(
          news,
          finished,
          single && portOfStep({ name: '' }, single, ports.data?.ports ?? []),
          answer?.shared ?? [],
        )
      : [],
  );

  const gotIt = () =>
    void putNewsAway([
      ...(news?.box ? [news.box] : []),
      ...finished.flatMap((one) => one.markets).map(finishedNews),
    ]);
</script>

{#if lines.length > 0}
  <section
    class="kit-panel since"
    aria-labelledby="since-title"
    data-testid="now-since"
  >
    <h2 id="since-title">Since you were last here</h2>
    <ul>
      {#each lines as line (line.what)}
        <li>
          <a href={resolve(line.href as '/build/haul')} data-news={line.what}
            ><span>{line.text}</span><b aria-hidden="true">›</b></a
          >
        </li>
      {/each}
    </ul>
    <Key onclick={gotIt} data-testid="now-since-got-it">Got it</Key>
  </section>
{/if}

<style>
  .since {
    display: grid;
    grid-template: 'title key' auto 'lines lines' auto / minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.35rem 1.2rem;
    padding: 0.9rem 1rem;
  }
  h2 {
    margin: 0;
    font-size: 1.15rem;
  }
  ul {
    display: grid;
    grid-area: lines;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr));
    gap: 0 1.6rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  a {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    min-height: 2.4rem;
    padding-block: 0.35rem;
    border-top: 1px solid var(--field-line);
    color: var(--text);
    font-size: 0.95rem;
    line-height: 1.35;
    overflow-wrap: anywhere;
    text-decoration: none;
  }
  a b {
    color: var(--accent);
    font-size: 1.3rem;
    line-height: 1;
    transition: transform 0.18s var(--ease);
  }
  a:is(:hover, :focus-visible) {
    color: var(--accent);
  }
  a:is(:hover, :focus-visible) b {
    transform: translateX(3px);
  }
  @media (prefers-reduced-motion: reduce) {
    a b {
      transition: none;
    }
  }
</style>
