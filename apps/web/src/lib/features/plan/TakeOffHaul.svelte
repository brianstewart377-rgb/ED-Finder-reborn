<script lang="ts">
  // Asked under a step of the plan the member has just set to "demolished",
  // when that step was linked to a real construction site still being built:
  // take the site off Haul too? The game writes nothing when a site is
  // demolished, so Haul would list it for good, and Plan would go on saying
  // it is a site not in the plan. One press here, after the press that set
  // the status: no browser box. Nothing is deleted on the site, and the
  // build comes back by itself if the member docks there again.
  import { tick } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import type { HaulSite } from '$lib/api/client';

  let {
    site,
    onyes,
    onclose,
  }: {
    /** The real site the step was linked to. */
    site: HaulSite;
    /** Take it off Haul. Throws when the site will not. */
    onyes: () => Promise<void>;
    onclose: () => void;
  } = $props();
  const id = $props.id();

  const name = $derived(site.site_name ?? 'that site');
  let busy = $state(false);
  let done = $state(false);
  let problem = $state<string | null>(null);
  let box = $state<HTMLElement | null>(null);

  $effect(() => {
    void tick().then(() =>
      box?.querySelector<HTMLElement>('[data-first]')?.focus(),
    );
  });

  function explain(cause: unknown): string {
    if (cause instanceof ApiError) {
      const detail =
        cause.body && typeof cause.body === 'object' && 'detail' in cause.body
          ? (cause.body as { detail: unknown }).detail
          : null;
      if (typeof detail === 'string') return detail;
      return 'The site could not be reached. Try again in a minute.';
    }
    return cause instanceof Error ? cause.message : String(cause);
  }

  async function yes(): Promise<void> {
    busy = true;
    problem = null;
    try {
      await onyes();
      done = true;
      await tick();
      box?.querySelector<HTMLElement>('[data-first]')?.focus();
    } catch (cause) {
      problem = explain(cause);
    } finally {
      busy = false;
    }
  }
</script>

<!-- The listener only catches Escape from the controls inside the box. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="off-haul"
  role="group"
  aria-labelledby={`${id}-title`}
  bind:this={box}
  onkeydown={(event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onclose();
    }
  }}
  data-testid="plan-off-haul"
>
  {#if done}
    <p id={`${id}-title`} role="status">
      <strong>{name} is off your Haul list.</strong> If you dock at it again, it comes
      back.
    </p>
    <div class="off-haul-buttons">
      <button
        type="button"
        onclick={onclose}
        data-first
        data-testid="plan-off-haul-ok">OK</button
      >
    </div>
  {:else}
    <p id={`${id}-title`}>
      <strong>Take {name} off Haul too?</strong>
    </p>
    <p class="plan-muted">
      This step was linked to that construction site. The game does not tell
      Haul when a site is demolished, so it would stay in your Haul list.
      Nothing else changes, and if you dock at the site again it comes back by
      itself.
    </p>
    <div class="off-haul-buttons">
      <button
        type="button"
        class="off-haul-yes"
        disabled={busy}
        onclick={() => void yes()}
        data-first
        data-testid="plan-off-haul-yes"
        >{busy ? 'Taking it off…' : 'Yes, take it off Haul'}</button
      >
      <button
        type="button"
        disabled={busy}
        onclick={onclose}
        data-testid="plan-off-haul-no">Leave it in Haul</button
      >
    </div>
    {#if problem}<p role="alert" data-testid="plan-off-haul-problem">
        {problem}
      </p>{/if}
  {/if}
</div>

<style>
  .off-haul {
    grid-column: 1 / -1;
    display: grid;
    gap: 0.4rem;
    margin-top: 0.25rem;
    padding: 0.5rem 0.6rem;
    border: 1px solid var(--danger);
    border-radius: var(--radius-sm);
    background: var(--panel-raised);
    font-size: 0.8rem;
    line-height: 1.35;
  }
  .off-haul p {
    margin: 0;
  }
  .off-haul-buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .off-haul-buttons button {
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: var(--panel-raised);
    padding: 0.2rem 0.6rem;
    font-size: inherit;
    cursor: pointer;
  }
  .off-haul-buttons .off-haul-yes {
    border-color: var(--danger);
    color: var(--danger);
  }
  .off-haul-buttons button:disabled {
    opacity: 0.6;
    cursor: default;
  }
</style>
