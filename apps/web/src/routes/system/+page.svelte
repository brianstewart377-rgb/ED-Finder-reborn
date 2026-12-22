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
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import { parseId64, type Id64 } from '$lib/domain/id64';
  import { queryClient, queryKeys } from '$lib/api/query';
  import {
    ApiError,
    getSystem,
    type SystemDetail as SystemDetailData,
  } from '$lib/api/client';
  import { findHome, findOptions } from '$lib/features/explore/find-home';
  import {
    navigateWithAnchor,
    readExploreAnchor,
  } from '$lib/features/explore/navigation';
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

<svelte:head><title>System — ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main
  class="inspect-page product-page"
  class:inspect-wide={systemId && !notFound && tab === 'bodies'}
>
  {#if systemId && !notFound}
    <!-- The actions sit above the system card, as in the concept: Back to
         Find at the left, the forward actions at the right. -->
    <nav class="detail-actions inspect-actions" aria-label="System actions">
      <!-- eslint-disable svelte/no-navigation-without-resolve -- exploreHref resolves Find's page -->
      <a
        class="secondary-button"
        href={backHref}
        onclick={(event) => followExplore(event, backHref)}>{backLabel}</a
      >
      <span class="inspect-actions-end">
        <a class="secondary-button" href={nearHref!} onclick={followSearchNear}
          >Search near this system</a
        >
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
        <a
          class="primary-button"
          href={resolve(`/build/plan?system=${systemId}`)}>Continue to Plan</a
        >
      </span>
    </nav>
    <SystemDetail
      id64={systemId}
      {tab}
      onTabChange={changeTab}
      autofocusHeading
    />
  {:else}
    {#if page.url.searchParams.get('from')}
      <nav class="detail-actions inspect-actions" aria-label="System actions">
        <!-- eslint-disable svelte/no-navigation-without-resolve -- exploreHref resolves Find's page -->
        <a
          class="secondary-button"
          href={backHref}
          onclick={(event) => followExplore(event, backHref)}>{backLabel}</a
        >
        <!-- eslint-enable svelte/no-navigation-without-resolve -->
      </nav>
    {/if}
    <SystemLookUp asked={rawSystem || null} />
  {/if}
</main>

<style>
  .inspect-actions {
    justify-content: space-between;
    margin: 0 0 1rem;
  }

  .inspect-actions-end {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  @media (max-width: 700px) {
    /* Two short rows, so that the system's name is on the first screen. */
    .inspect-actions > a {
      flex: 0 1 auto;
    }

    .inspect-actions-end {
      flex: 1 1 100%;
      gap: 0.5rem;
    }

    .inspect-actions-end a {
      flex: 1 1 0;
    }
  }
</style>
