<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { getPlanSystem } from '$lib/api';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';
  import LateNotice from '$lib/components/LateNotice.svelte';
  import { late, LatePart } from '$lib/components/late-part.svelte';
  import PlanWorkspace from '$lib/features/plan/PlanWorkspace.svelte';
  import {
    readFindAdvice,
    withoutFindAdvice,
  } from '$lib/features/plan/find-advice';
  import { planAccount } from '$lib/features/plan/account/plan-account.svelte';
  import {
    planTabUrl,
    readPlanTab,
    type PlanTab,
  } from '$lib/features/plan/tabs';
  import { parseId64, type Id64 } from '$lib/domain/id64';
  import { selectedSystem } from '$lib/persistence/stores';

  const rawSystem = $derived(page.url.searchParams.get('system'));
  // "?choose" shows the list of systems, whatever system was open last.
  const choosing = $derived(page.url.searchParams.has('choose'));
  const activeTab = $derived(readPlanTab(page.url.searchParams));
  function selectTab(tab: PlanTab): void {
    // Same-system navigation retains the keyed planner while updating page.url
    // and the history URL used when returning from another product route.
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- cloned from the already resolved page URL
    void goto(planTabUrl(page.url, tab), {
      replaceState: true,
      keepFocus: true,
      noScroll: true,
      state: page.state,
    });
  }
  // What Find advised, for as long as the address carries it.
  const advice = $derived(readFindAdvice(page.url.searchParams));
  function takeAdviceAway(): void {
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- cloned from the already resolved page URL
    void goto(withoutFindAdvice(page.url), {
      replaceState: true,
      keepFocus: true,
      noScroll: true,
      state: page.state,
    });
  }
  const systemId = $derived.by((): Id64 | null => {
    if (choosing) return null;
    if (rawSystem === null) return $selectedSystem.value;
    try {
      return parseId64(rawSystem);
    } catch {
      return null;
    }
  });
  // Which systems there are to choose from is a page of its own, with a good
  // deal of other pages' code. Who opens a plan does not wait for it.
  const chooser = new LatePart(() =>
    import('$lib/features/plan/PlanChooser.svelte').then(
      (part) => part.default,
    ),
  );
  $effect(() => {
    if (
      !systemId &&
      (choosing || rawSystem !== null || $selectedSystem.hydrated)
    )
      void chooser.wanted();
  });
  // The plan asks for the system's name; this only watches the same answer, so
  // that one tab can be told from another.
  const its = createQuery(() => ({
    queryKey: ['ed-finder', 'plan-system', systemId ?? ''],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      getPlanSystem(systemId!, signal),
    enabled: false,
  }));
  $effect(() => {
    if (
      systemId &&
      $selectedSystem.hydrated &&
      $selectedSystem.value !== systemId
    )
      selectedSystem.set(systemId);
  });
</script>

<svelte:head
  ><title
    >{systemId && its.data?.name ? `${its.data.name} · ` : ''}Plan · ED-Finder</title
  ></svelte:head
>
<WorkspaceHeader />
{#if systemId && planAccount.waiting}
  <main class="product-page"><p role="status">Reading your plans…</p></main>
{:else if systemId}
  <!-- Afresh for another system, and for another member's plans. -->
  {#key `${systemId} ${planAccount.shown}`}<PlanWorkspace
      {systemId}
      {activeTab}
      ontabchange={selectTab}
      {advice}
      onadviceaway={takeAdviceAway}
    />{/key}
{:else if chooser.here}
  <chooser.here
    problem={!choosing && rawSystem !== null
      ? 'That is not a system number. Choose a system below.'
      : null}
  />
{:else}
  <main class="product-page"><p role="status">Reading your systems…</p></main>
  {#if late.missing}
    <LateNotice words="The list of your systems could not be fetched." />
  {/if}
{/if}
