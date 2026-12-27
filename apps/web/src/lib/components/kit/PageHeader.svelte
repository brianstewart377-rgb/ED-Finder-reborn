<script lang="ts">
  // The top of a page: what it is about, a line of facts, its switches, and at
  // the right its one main action, in that order on every tab.
  import type { Snippet } from 'svelte';
  import SystemName from './SystemName.svelte';

  let {
    title,
    system = false,
    facts,
    factsId,
    switches,
    actions,
  }: {
    title: string;
    /** The title is a system's name, which can be copied. */
    system?: boolean;
    /** A line of words, or a line with buttons and links of its own. */
    facts?: string | Snippet;
    /** So that a list can be described by them. */
    factsId?: string;
    switches?: Snippet;
    /** Quiet keys first, the main one last. */
    actions?: Snippet;
  } = $props();
</script>

<header class="kit-page-header">
  <div class="about">
    {#if system}
      <SystemName name={title} level={1} />
    {:else}
      <h1>{title}</h1>
    {/if}
    {#if typeof facts === 'string'}<p id={factsId}>{facts}</p>
    {:else if facts}<div class="facts" id={factsId}>{@render facts()}</div>{/if}
  </div>
  {#if switches}<div class="row">{@render switches()}</div>{/if}
  {#if actions}<div class="row actions">{@render actions()}</div>{/if}
</header>

<style>
  .kit-page-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem 1.1rem;
    padding: 0.9rem 0.35rem;
  }
  /* The name stands at the same height on every page, with or without a line
     under it: it does not jump as one goes from tab to tab. */
  .about {
    flex: 1 1 20rem;
    align-self: flex-start;
    min-width: 0;
  }
  h1 {
    margin: 0;
    color: var(--title);
    font-family: var(--font-hud);
    font-size: clamp(1.6rem, 2.4vw, 2.15rem);
    font-weight: 700;
    line-height: 1.1;
  }
  p,
  .facts {
    margin: 0.2rem 0 0;
    color: var(--text);
    font-size: 0.85rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }
  /* On a phone the actions have a row of their own. */
  @media (max-width: 40rem) {
    .actions {
      flex: 1 1 100%;
    }
  }
</style>
