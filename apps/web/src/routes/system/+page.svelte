<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import { replaceState } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import SystemDetail from '$lib/components/SystemDetail.svelte';
  import {
    parseInspectTab,
    type InspectTab,
  } from '$lib/components/inspect-tabs';
  import Key from '$lib/components/kit/Key.svelte';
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
  import { findHome, findOptions } from '$lib/features/explore/find-home';
  import {
    navigateWithAnchor,
    readExploreAnchor,
  } from '$lib/features/explore/navigation';
  import { mapHref } from '$lib/features/map/map-href';
  import AddToTrip from '$lib/features/trips-ahead/AddToTrip.svelte';
  import { rememberSystem } from '$lib/persistence/recent-systems';
  import SystemLookUp from './SystemLookUp.svelte';

  const rawSystem = $derived(page.url.searchParams.get('system'));
  const urlTab = $derived(parseInspectTab(page.url.searchParams.get('tab')));
  // A tab is chosen with SvelteKit's shallow replaceState, which changes the
  // address bar and page.state but not page.url. So the choice is kept here,
  // for the address it was made on; a real navigation (Back, a link) gives a
  // new page.url, and the tab comes from that again.
  let chosen = $state<{ href: string; tab: InspectTab } | null>(null);
  const tab = $derived(chosen?.href === page.url.href ? chosen.tab : urlTab);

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
  const backHref = $derived(exploreHref());
  // Back to the search Inspect was opened from; "results" only if there was one.
  const backLabel = $derived(
    page.url.searchParams.get('from') ? 'Back to results' : 'Back to Find',
  );
  const nearHref = $derived(systemId ? searchNearHref(systemId) : null);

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

  /** Back to the search Inspect was opened from; from none, to Find as it
   *  opens. */
  function exploreHref(): string {
    const query = page.url.searchParams.get('from') ?? '';
    return query
      ? `${resolve('/find')}?${new URLSearchParams(query)}`
      : resolve(findHome());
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

{#snippet back()}
  <Key href={backHref} onclick={(event) => followExplore(event, backHref)}
    >{backLabel}</Key
  >
{/snippet}
{#snippet actions()}
  <nav
    class="system-actions"
    class:four={mine.building || $auth.authenticated}
    aria-label="System actions"
  >
    {@render back()}
    <Key href={nearHref!} onclick={followSearchNear}
      >Search near this system</Key
    >
    <Key href={mapHref(systemId)}>Show on map</Key>
    {#if mine.building}
      <Key href={resolve(`/build/haul?system=${systemId}`)}>Haul</Key>
    {/if}
    <Key kind="main" href={resolve(`/build/plan?system=${systemId}`)}
      >{mine.planned ? 'Open your plan' : 'Plan here'}</Key
    >
    {#if detail.data?.id64 === systemId}
      <AddToTrip
        stops={[{ system_id64: systemId!, system: detail.data!.name }]}
      />
    {/if}
  </nav>
{/snippet}

{#snippet stands(name: string)}
  <SystemStands id64={systemId!} {name} words={mine.words} />
  <MyPlace id64={systemId!} {mine} />
{/snippet}

<svelte:head><title>System · ED-Finder</title></svelte:head>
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
    {#if page.url.searchParams.get('from')}
      <nav class="system-actions" aria-label="System actions">
        {@render back()}
      </nav>
    {/if}
    <SystemLookUp asked={rawSystem || null} />
  {/if}
</main>

<style>
  .inspect-page {
    max-width: 100rem;
  }
  .system-actions {
    gap: 0.5rem;
  }
  @media (max-width: 640px) {
    .system-actions {
      display: grid;
      flex: 1 1 100%;
      grid-template-columns: auto minmax(0, 1fr) auto;
      gap: 0.4rem;
    }
    /* With Haul among them: two and two. */
    .system-actions.four {
      grid-template-columns: repeat(2, minmax(0, 1fr));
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
