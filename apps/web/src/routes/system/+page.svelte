<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import { afterNavigate, replaceState } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import SystemDetail from '$lib/components/SystemDetail.svelte';
  import {
    parseInspectTab,
    type InspectTab,
  } from '$lib/components/inspect-tabs';
  import Key from '$lib/components/kit/Key.svelte';
  import { isFleetCarrier } from '$lib/components/system-detail-format';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import { parseId64, type Id64 } from '$lib/domain/id64';
  import { queryClient, queryKeys } from '$lib/api/query';
  import {
    ApiError,
    getSystem,
    type SystemDetail as SystemDetailData,
  } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import { createMyPlace } from '$lib/features/claims/my-place.svelte';
  import MyPlace from '$lib/features/claims/MyPlace.svelte';
  import SystemStands from '$lib/features/claims/SystemStands.svelte';
  import { findOptions } from '$lib/features/explore/find-home';
  import { lookedFor, picksFor } from '$lib/features/explore/looked-for';
  import {
    navigateWithAnchor,
    readExploreAnchor,
  } from '$lib/features/explore/navigation';
  import { createSystemEconomies } from '$lib/features/explore/system-economies.svelte';
  import { mapHref } from '$lib/features/map/map-href';
  import { rowsOf, takenNow } from '$lib/features/explore/where-to-build';
  import { planHereQuery, planRowQuery } from '$lib/features/plan/find-advice';
  import NextInEdmc from '$lib/features/route/NextInEdmc.svelte';
  import AddToTrip from '$lib/features/trips-ahead/AddToTrip.svelte';
  import { rememberSystem } from '$lib/persistence/recent-systems';
  import { takenBodies } from '$lib/persistence/taken-bodies';
  import SystemLookUp from './SystemLookUp.svelte';

  const rawSystem = $derived(page.url.searchParams.get('system'));
  const urlTab = $derived(parseInspectTab(page.url.searchParams.get('tab')));
  // A tab is chosen with SvelteKit's shallow replaceState, which changes the
  // address bar and page.state but not page.url. So the choice is kept here,
  // for the address it was made on; a real navigation (Back, a link) gives a
  // new page.url, and the tab comes from that again. Back comes with the address
  // the page was opened on, though: only the address bar has the tab then.
  let chosen = $state<{ href: string; tab: InspectTab } | null>(null);
  const tab = $derived(chosen?.href === page.url.href ? chosen.tab : urlTab);

  afterNavigate(() => {
    const kept = new URLSearchParams(location.search).get('tab');
    if (kept) chosen = { href: page.url.href, tab: parseInspectTab(kept) };
  });

  function changeTab(next: InspectTab): void {
    chosen = { href: page.url.href, tab: next };
    const url = new URL(page.url);
    url.searchParams.set('tab', next);
    // Shallow URL state: retain mounted queries, focus, scroll and Finder context.
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- the current page URL already contains the resolved base path
    replaceState(url, page.state);
  }
  const systemId = $derived.by((): Id64 | null => {
    if (!rawSystem) return null;
    try {
      return parseId64(rawSystem);
    } catch {
      return null;
    }
  });
  // SystemDetail asks for the system; this only watches the same answer, and
  // never asks itself.
  const detail = createQuery(() => ({
    queryKey: queryKeys.system(systemId ?? ('' as Id64)),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getSystem(systemId!, signal),
    enabled: false,
  }));
  // 404: we have no such system. 422: a number no system can have. Any other
  // trouble is SystemDetail's to show, with its Retry.
  const notFound = $derived(
    systemId !== null &&
      detail.error instanceof ApiError &&
      (detail.error.status === 404 || detail.error.status === 422),
  );
  $effect(() => {
    if (systemId && detail.data?.id64 === systemId)
      rememberSystem({ id64: systemId, name: detail.data.name });
  });
  /** What the signed-in member has there. */
  const mine = createMyPlace(() => systemId);
  // Back to the search this page was opened from. From none there is no way
  // back to offer: Find itself is in the menu.
  const from = $derived(page.url.searchParams.get('from'));
  const backHref = $derived(
    from ? `${resolve('/find')}?${new URLSearchParams(from)}` : null,
  );
  const nearHref = $derived(systemId ? searchNearHref(systemId) : null);

  // What Find advises here goes along to an empty plan, as from Find itself: for
  // the economy that was looked for, or else what it is best for.
  const facts = createSystemEconomies(() => systemId ?? ('' as Id64), {
    watch: true,
  });
  const planHref = $derived.by((): string => {
    // Looked for nothing in particular: the first row of "Where to build what", which
    // is a body they chose there, if they did.
    if (facts.data && !mine.planned && !lookedFor(from).economies.length)
      return `/build/plan?${planRowQuery(
        systemId ?? '',
        rowsOf(
          facts.data.where,
          takenNow([], $takenBodies.value[systemId ?? ''] ?? {}),
        )[0],
      )}`;
    const picks =
      facts.data && !mine.planned
        ? picksFor(facts.data, lookedFor(from))
        : null;
    return `/build/plan?${planHereQuery({
      id64: systemId ?? '',
      card: { picks: picks ?? [] },
    })}`;
  });

  /** The same search (economy, distances, filters), near this system, with
   *  it selected so the map shows it. Opened from no search, Find by economy
   *  with no economy chosen, as Find opens. */
  function searchNearHref(id64: Id64): string {
    const from = page.url.searchParams.get('from');
    const params = new URLSearchParams(from ?? '');
    for (const name of ['near', 'offset', 'selected', 'system'])
      params.delete(name);
    params.set('near', id64);
    params.set('selected', id64);
    return `${resolve('/find')}?${from ? params : findOptions(params)}`;
  }

  function followSearchNear(event: MouseEvent): void {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    // Hand Explore the system's position, which Inspect already has, so it
    // need not look the system up again.
    const detail = systemId
      ? queryClient.getQueryData<SystemDetailData>(queryKeys.system(systemId))
      : undefined;
    const anchor = detail ? readExploreAnchor({ anchor: detail }) : null;
    void navigateWithAnchor(nearHref!, anchor ? { state: { anchor } } : {});
  }

  function followExplore(event: MouseEvent, destination: string): void {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    void navigateWithAnchor(destination);
  }
</script>

{#snippet back(href: string)}
  <Key {href} onclick={(event) => followExplore(event, href)}
    >Back to results</Key
  >
{/snippet}
{#snippet actions()}
  <nav
    class="system-actions"
    class:member={$auth.authenticated}
    aria-label="System actions"
  >
    {#if backHref}{@render back(backHref)}{/if}
    <Key href={nearHref!} onclick={followSearchNear}>Search near here</Key>
    <Key href={mapHref(systemId)}>Show on map</Key>
    {#if detail.data?.id64 === systemId}
      <NextInEdmc
        stop={{ system_id64: systemId!, system: detail.data!.name }}
        brief
      />
      <AddToTrip
        stops={[{ system_id64: systemId!, system: detail.data!.name }]}
        floating
      />
    {/if}
    <!-- The main one last, as on every page. It keeps its place while those
         before it come. -->
    <Key kind="main" href={resolve(planHref as '/build/plan')}
      >{mine.planned ? 'Open your plan' : 'Plan here'}</Key
    >
  </nav>
{/snippet}

{#snippet stands(name: string)}
  <SystemStands
    id64={systemId!}
    {name}
    words={mine.words}
    empty={detail.data?.stations.every(({ stationType }) =>
      isFleetCarrier(stationType),
    )}
  />
  <MyPlace id64={systemId!} {mine} />
{/snippet}

<svelte:head
  ><title
    >{detail.data && detail.data.id64 === systemId
      ? `${detail.data.name} · `
      : ''}System · ED-Finder</title
  ></svelte:head
>
<WorkspaceHeader />
<main
  class="inspect-page product-page"
  class:inspect-wide={systemId && !notFound && tab === 'bodies'}
>
  {#if systemId && !notFound}
    <SystemDetail
      id64={systemId}
      {tab}
      onTabChange={changeTab}
      {actions}
      {stands}
      autofocusHeading
    />
  {:else}
    {#if backHref}
      <nav class="system-actions" aria-label="System actions">
        {@render back(backHref)}
      </nav>
    {/if}
    <SystemLookUp asked={rawSystem || null} />
  {/if}
</main>

<style>
  .inspect-page {
    max-width: 100rem;
  }
  /* On a line of its own (somebody who comes from Find has six keys) it stands
     at the right, where the main key of every page is. */
  .system-actions {
    align-items: center;
    justify-content: flex-end;
    margin-left: auto;
    gap: 0.5rem;
  }
  @media (max-width: 40rem) {
    .system-actions {
      display: grid;
      flex: 1 1 100%;
      align-items: stretch;
      grid-template-columns: auto minmax(0, 1fr) auto;
      gap: 0.4rem;
    }
    /* A member has more of them: two and two. */
    .system-actions.member {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .system-actions :global(.next-in-edmc) {
      display: grid;
    }
    .system-actions :global(.kit-key:not(.main)) {
      padding: 0.3rem 0.45rem;
      font-size: 0.75rem;
      white-space: normal;
    }
    /* What comes next is the first thing under the thumb. */
    .system-actions :global(.main) {
      grid-row: 1;
      grid-column: 1 / -1;
    }
  }
</style>
