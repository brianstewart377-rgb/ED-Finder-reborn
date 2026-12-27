<script lang="ts">
  // "How old is this?": the day each kind of data on the page is from. Which
  // copy of the galaxy it is and which rulebook, for finding a fault, is in the
  // pop-out's attributes and not in its words.
  import InspectPopout from './InspectPopout.svelte';
  import type { SystemDetailStation } from '$lib/api/client';
  import type { Id64 } from '$lib/domain/id64';
  import { ago } from '$lib/features/haul/carrier-link';
  import { onDay } from '$lib/words/on-day';
  import type { FactsSourceState } from './source-freshness';

  let {
    systemId,
    sourceUpdatedAt,
    canonicalGenerationId,
    canonicalGenerationLabel,
    facts,
    stations,
    active = true,
  }: {
    systemId: Id64;
    sourceUpdatedAt?: string | null;
    canonicalGenerationId?: string;
    canonicalGenerationLabel?: string;
    facts: FactsSourceState | null;
    /** Only stations whose economies this page actually displays. */
    stations: readonly SystemDetailStation[];
    active?: boolean;
  } = $props();

  const id = $props.id();
  let openedFor = $state<Id64 | null>(null);
  const open = $derived(openedFor === systemId);
  let trigger = $state<HTMLButtonElement>();
  /** The day it is from, and how long ago that was. */
  const howOld = (when: string) => `${onDay(when)}, ${ago(when, Date.now())}`;
  const dated = (when: string | null | undefined): when is string =>
    !!when && !Number.isNaN(Date.parse(when));
  const lastSeen = $derived(
    stations
      .map((station) => station.lastObservedAt)
      .filter(dated)
      .sort((a, b) => Date.parse(b) - Date.parse(a))
      .at(0),
  );

  function close() {
    openedFor = null;
    trigger?.focus({ preventScroll: true });
  }

  function toggle() {
    if (open) close();
    else openedFor = systemId;
  }

  $effect.pre(() => {
    if (openedFor !== null && openedFor !== systemId) openedFor = null;
  });
</script>

<button
  bind:this={trigger}
  class="sources-trigger"
  data-inspect-popout-trigger
  type="button"
  aria-haspopup="dialog"
  aria-expanded={open}
  aria-controls={open ? `${id}-dialog` : undefined}
  onclick={toggle}>How old is this?</button
>

{#snippet day(when: string)}<time datetime={when}>{howOld(when)}</time
  >{/snippet}

<InspectPopout
  id={`${id}-dialog`}
  title="How old is this?"
  {open}
  {active}
  {trigger}
  kind="sources"
  onclose={() => (openedFor = null)}
>
  <dl class="ages">
    <div
      data-source-product="canonical"
      data-generation={canonicalGenerationLabel ?? canonicalGenerationId}
    >
      <dt>Bodies and stations</dt>
      <dd>
        {#if dated(sourceUpdatedAt)}{@render day(sourceUpdatedAt)}{:else}<span
            data-unavailable-fields
            data-availability="unknown">Not known</span
          >{/if}
        <small>From Spansh, where players’ programs send what they see.</small>
      </dd>
    </div>
    <div data-source-product="find-facts" data-rulebook={facts?.facts?.version}>
      <dt>What each economy can do here</dt>
      <dd>
        {#if !facts || facts.status === 'loading'}
          <span role="status">Reading…</span>
        {:else if facts.status !== 'available'}
          <span data-unavailable-fields data-availability={facts.status}
            >{facts.status === 'unknown'
              ? 'Not worked out: nobody lives within 500 ly.'
              : 'It could not be read just now.'}</span
          >
          {#if facts.status === 'unavailable'}
            <button type="button" onclick={facts.retry}>Try again</button>
          {/if}
        {:else if facts.facts && dated(facts.facts.finished_at)}
          {@render day(facts.facts.finished_at)}
          <small
            >{facts.facts.updating
              ? 'It is being worked out again. What you see is from the newest data.'
              : 'ED-Finder works it out from the bodies.'}</small
          >
        {:else}Not known{/if}
      </dd>
    </div>
    {#if stations.length > 0}
      <div data-source-product="station-observations">
        <dt>The stations’ own economies</dt>
        <dd>
          {#if lastSeen}
            {@render day(lastSeen)}
            {#if stations.length > 1}
              <small>That is the newest. The others can be older.</small>
            {/if}
          {:else}<span data-unavailable-fields data-availability="unknown"
              >Not known</span
            >{/if}
        </dd>
      </div>
    {/if}
  </dl>
</InspectPopout>

<style>
  button {
    padding: 0.35rem 0.55rem;
    border: 1px solid var(--line);
    border-radius: var(--radius, 0.4rem);
    background: var(--panel-raised);
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .sources-trigger {
    margin-left: 0.45rem;
    font-size: 0.75rem;
    vertical-align: middle;
  }
  .ages {
    display: grid;
    gap: 0.9rem;
    margin: 0;
    text-align: start;
  }
  .ages dt {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .ages dd {
    margin: 0.1rem 0 0;
    color: var(--text);
    font-weight: 600;
    text-align: start;
  }
  small {
    display: block;
    color: var(--text-muted);
    font-size: 0.8rem;
    font-weight: 400;
  }
</style>
