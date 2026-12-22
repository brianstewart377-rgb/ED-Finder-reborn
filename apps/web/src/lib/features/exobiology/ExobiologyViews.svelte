<script lang="ts">
  // The Exobiology page's two views: where to go, and what the member has.
  import { tick, untrack } from 'svelte';
  import { auth } from '$lib/auth/auth';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import ExobiologyBoard from './ExobiologyBoard.svelte';
  import MySamples from './MySamples.svelte';

  const VIEWS = [
    { id: 'targets', label: 'Targets' },
    { id: 'mine', label: 'My samples' },
  ] as const;
  type View = (typeof VIEWS)[number]['id'];

  /** The view the address asks for (?view=mine). */
  let { first = 'targets' }: { first?: string | null } = $props();
  const mineFirst = untrack(() => first) === 'mine';

  let view = $state<View>(mineFirst ? 'mine' : 'targets');
  // My journals are read when they are first asked for, and not before.
  let opened = $state(mineFirst);
  const member = $derived(!$auth.loading && $auth.authenticated);

  $effect(() => {
    if (!$auth.loading && !member) {
      view = 'targets';
      opened = false;
    }
  });

  function show(next: View): void {
    view = next;
    if (next === 'mine') opened = true;
  }

  async function navigate(event: KeyboardEvent): Promise<void> {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const other = view === 'targets' ? 'mine' : 'targets';
    show(
      event.key === 'Home' ? 'targets' : event.key === 'End' ? 'mine' : other,
    );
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
  facts="The best planets to sample near you, and the samples you carry."
  switches={member ? views : undefined}
/>
<!-- A search stays as it is while the member looks at their samples. -->
<div
  id="exo-view-targets"
  role={member ? 'tabpanel' : undefined}
  aria-labelledby={member ? 'exo-tab-targets' : undefined}
  hidden={view !== 'targets'}
>
  <ExobiologyBoard />
</div>
{#if member}
  <div
    id="exo-view-mine"
    role="tabpanel"
    aria-labelledby="exo-tab-mine"
    hidden={view !== 'mine'}
  >
    {#if opened}<MySamples />{/if}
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
