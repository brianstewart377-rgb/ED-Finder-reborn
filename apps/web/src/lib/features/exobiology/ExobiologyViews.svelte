<script lang="ts">
  // The Exobiology page's two views: where to go, and what the member has.
  import { tick } from 'svelte';
  import { auth } from '$lib/auth/auth';
  import ExobiologyBoard from './ExobiologyBoard.svelte';
  import MySamples from './MySamples.svelte';

  const VIEWS = [
    { id: 'targets', label: 'Targets' },
    { id: 'mine', label: 'My samples' },
  ] as const;
  type View = (typeof VIEWS)[number]['id'];

  let view = $state<View>('targets');
  // My journals are read when they are first asked for, and not before.
  let opened = $state(false);
  const member = $derived(!$auth.loading && $auth.authenticated);

  $effect(() => {
    if (!member) {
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

{#if member}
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
{/if}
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
  /* As the tabs of a system's page. */
  [role='tablist'] {
    display: flex;
    gap: 0.4rem;
    margin-bottom: 1.25rem;
    padding-bottom: 0.45rem;
    border-bottom: 1px solid var(--line);
  }
  [role='tab'] {
    padding: 0.6rem 0.85rem;
    border: 1px solid transparent;
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--text-muted);
    font: inherit;
    font-family: var(--font-hud);
    cursor: pointer;
  }
  [role='tab'][aria-selected='true'] {
    color: inherit;
    box-shadow: inset 0 -2px var(--accent);
  }
  [role='tab']:hover {
    color: inherit;
  }
  [role='tab']:not([aria-selected='true']):hover {
    box-shadow: inset 0 -2px var(--line-strong);
  }
  [role='tab']:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
