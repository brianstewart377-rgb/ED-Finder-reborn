<script lang="ts">
  // The Exobiology page's three views: where to go, what the member has, and
  // what they left behind.
  import { onDestroy, tick, untrack } from 'svelte';
  import { auth } from '$lib/auth/auth';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import AtRiskLine from './AtRiskLine.svelte';
  import { createCarried } from './carried.svelte';
  import ExobiologyBoard from './ExobiologyBoard.svelte';
  import FlownPast from './FlownPast.svelte';
  import MySamples from './MySamples.svelte';

  const VIEWS = [
    { id: 'targets', label: 'Targets' },
    { id: 'mine', label: 'My samples' },
    { id: 'flown', label: 'Flown past' },
  ] as const;
  type View = (typeof VIEWS)[number]['id'];

  /** The view the address asks for (?view=mine, ?view=flown). */
  let { first = 'targets' }: { first?: string | null } = $props();
  const asked = untrack(
    () => VIEWS.find((one) => one.id === first)?.id ?? 'targets',
  );

  let view = $state<View>(asked);
  let opened = $state<readonly View[]>([asked]);
  const member = $derived(!$auth.loading && $auth.authenticated);
  // Read once, when the page opens: what is not sold is said above the targets
  // too.
  const carried = createCarried();

  $effect(() => {
    if (member) void untrack(carried.ask);
    else if (!$auth.loading) {
      view = 'targets';
      opened = [];
      untrack(carried.forget);
    }
  });
  onDestroy(carried.forget);

  function show(next: View): void {
    view = next;
    if (!opened.includes(next)) opened = [...opened, next];
  }

  async function navigate(event: KeyboardEvent): Promise<void> {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const at = VIEWS.findIndex((one) => one.id === view);
    const step = event.key === 'ArrowLeft' ? VIEWS.length - 1 : 1;
    const to =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? VIEWS.length - 1
          : (at + step) % VIEWS.length;
    await go(VIEWS[to].id);
  }

  /** Opens a view and puts the keyboard on its tab. */
  async function go(next: View): Promise<void> {
    show(next);
    await tick();
    document.getElementById(`exo-tab-${view}`)?.focus();
  }
</script>

{#snippet views()}
  <div role="tablist" aria-label="Exobiology">
    {#each VIEWS as one (one.id)}
      <button
        id={`exo-tab-${one.id}`}
        type="button"
        role="tab"
        aria-selected={view === one.id}
        aria-controls={`exo-view-${one.id}`}
        tabindex={view === one.id ? 0 : -1}
        onclick={() => show(one.id)}
        onkeydown={(event) => void navigate(event)}>{one.label}</button
      >
    {/each}
  </div>
{/snippet}
<PageHeader
  title="Exobiology"
  facts="The best planets to sample near you, the samples you carry, and the life you flew past."
  switches={member ? views : undefined}
/>
<!-- A search stays as it is while the member looks at their samples. -->
<div
  id="exo-view-targets"
  role={member ? 'tabpanel' : undefined}
  aria-labelledby={member ? 'exo-tab-targets' : undefined}
  hidden={view !== 'targets'}
>
  {#if member}
    <AtRiskLine
      holding={carried.answer?.holdings[0] ?? null}
      where={carried.places}
      onshow={() => void go('mine')}
    />
  {/if}
  <ExobiologyBoard shown={view === 'targets'} />
</div>
{#if member}
  <div
    id="exo-view-mine"
    role="tabpanel"
    aria-labelledby="exo-tab-mine"
    hidden={view !== 'mine'}
  >
    {#if opened.includes('mine')}<MySamples {carried} />{/if}
  </div>
  <div
    id="exo-view-flown"
    role="tabpanel"
    aria-labelledby="exo-tab-flown"
    hidden={view !== 'flown'}
  >
    {#if opened.includes('flown')}<FlownPast />{/if}
  </div>
{/if}

<style>
  /* Painted by the kit, as the tabs of a system's page are. */
  [role='tablist'] {
    display: flex;
    gap: 0.15rem;
    width: fit-content;
    max-width: 100%;
  }
  [role='tab'] {
    min-height: 2.5rem;
    padding: 0 1rem;
  }
</style>
