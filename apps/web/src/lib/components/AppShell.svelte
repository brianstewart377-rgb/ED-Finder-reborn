<script lang="ts">
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { createQuery } from '@tanstack/svelte-query';
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { getSystemSummary, type SystemDetail } from '$lib/api/client';
  import { queryClient, queryKeys } from '$lib/api/query';
  import { auth } from '$lib/auth/auth';
  import { parseId64, type Id64 } from '$lib/domain/id64';
  import {
    inspectHref,
    navigateWithAnchor,
  } from '$lib/features/explore/navigation';
  import { usePersistenceContext } from '$lib/persistence/context';
  import { hydrateApplicationStores } from '$lib/persistence/stores';
  import {
    applyLegacyHash,
    oldMapLinkDestination,
  } from '$lib/routing/legacy-hash';
  import SystemOverlay from './SystemOverlay.svelte';

  let { children } = $props<{ children: import('svelte').Snippet }>();
  const persistence = usePersistenceContext();
  const { selectedSystem } = persistence;
  let persistenceReady = $state(false);

  // The bar above every page names the selected system, with one small
  // request (or from Inspect's look-up, if it already has the system); until
  // the name arrives, or if it cannot be had, the bar shows the id64.
  const selectedName = createQuery(() => {
    const id64 = $selectedSystem.value;
    const known = id64
      ? queryClient.getQueryData<SystemDetail>(queryKeys.system(id64))
      : undefined;
    return {
      queryKey: queryKeys.systemSummary(id64),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getSystemSummary(id64!, signal),
      enabled: persistenceReady && $selectedSystem.hydrated && id64 !== null,
      initialData: known?.name
        ? {
            name: known.name,
            loadedBodyCount: known.loadedBodyCount,
            sourceBodyCount: known.sourceBodyCount,
          }
        : undefined,
      staleTime: Infinity,
      retry: 0,
    };
  });

  const detailId = $derived.by((): Id64 | null => {
    const raw = page.url.searchParams.get('system');
    if (!raw) return null;
    try {
      return parseId64(raw);
    } catch {
      return null;
    }
  });

  const exploreSelection = $derived(page.url.pathname === '/explore');
  // The plan page shows the selected system's plan itself, so a bar offering
  // "Open plan" has nothing to add there and only pushes the plan down. The
  // list of systems still gets it: asked for ("?choose"), or shown because the
  // address names something that is not a system ("?system=junk").
  const planShown = $derived(
    page.url.pathname === '/plan' &&
      !page.url.searchParams.has('choose') &&
      (page.url.searchParams.get('system') === null || detailId !== null),
  );
  // The map has a card for the system picked on it, with the same links.
  const mapShown = $derived(page.url.pathname === '/map');
  const urlSelection = $derived.by((): Id64 | null => {
    if (!exploreSelection) return detailId;
    const values = page.url.searchParams.getAll('selected');
    if (values.length !== 1) return null;
    try {
      return parseId64(values[0]);
    } catch {
      return null;
    }
  });

  // Inspect is the canonical detail route. The modal lifecycle is retained
  // only as an Explore-context affordance, never as a competing route model.
  let overlayId = $derived(page.url.pathname === '/explore' ? detailId : null);

  function establishUrlSelection(): void {
    // Explore owns even an absent selection. Other routes keep the
    // detail-driven selection without clearing on omission.
    if (!urlSelection && !exploreSelection) return;
    if (get(selectedSystem).value !== urlSelection)
      selectedSystem.set(urlSelection);
  }

  function followInspect(event: MouseEvent, id64: Id64): void {
    if (
      !exploreSelection ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    void navigateWithAnchor(inspectHref(id64, page.url));
  }

  $effect(() => {
    if (persistenceReady) establishUrlSelection();
  });

  onMount(() => {
    hydrateApplicationStores();
    establishUrlSelection();
    persistenceReady = true;

    const normaliseLegacyHash = () =>
      applyLegacyHash(location, (url) => {
        // eslint-disable-next-line svelte/no-navigation-without-resolve -- compatibility destination is closed and validated
        void goto(url, { replaceState: true });
      });
    normaliseLegacyHash();
    // Only for a link being opened: reloading Find, or going back to it, with
    // a system still selected and its search cleared, stays in Find.
    const [opened] = performance.getEntriesByType?.('navigation') ?? [];
    const oldMap =
      !location.hash &&
      (!opened || (opened as PerformanceNavigationTiming).type === 'navigate')
        ? oldMapLinkDestination(location.pathname, location.search)
        : null;
    if (oldMap)
      // eslint-disable-next-line svelte/no-navigation-without-resolve -- compatibility destination is closed and validated
      void goto(`${oldMap.pathname}${oldMap.search}`, { replaceState: true });
    window.addEventListener('hashchange', normaliseLegacyHash);
    void auth.bootstrap();

    return () => window.removeEventListener('hashchange', normaliseLegacyHash);
  });
</script>

<a class="skip-link" href="#main-content">Skip to main content</a>
{#if persistenceReady && $selectedSystem.hydrated && $selectedSystem.value && !planShown && !mapShown}
  <aside class="context-chip" data-testid="selected-system-context">
    Selected system <strong
      >{selectedName.data?.name ?? $selectedSystem.value}</strong
    >
    <!-- eslint-disable svelte/no-navigation-without-resolve -- inspectHref resolves the Inspect route -->
    <a
      href={exploreSelection
        ? inspectHref($selectedSystem.value, page.url)
        : resolve(`/inspect?system=${$selectedSystem.value}`)}
      onclick={(event) => followInspect(event, $selectedSystem.value!)}
      >Inspect</a
    >
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
    <a href={resolve(`/plan?system=${$selectedSystem.value}`)}>Open plan</a>
  </aside>
{/if}
<div id="main-content" tabindex="-1">{@render children()}</div>
{#if overlayId}<SystemOverlay id64={overlayId} />{/if}
