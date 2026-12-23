<script lang="ts">
  // A page that says one thing and offers the ways on: a sign-in that went
  // wrong, or an invite.
  import type { Snippet } from 'svelte';
  import WorkspaceHeader from './WorkspaceHeader.svelte';

  let {
    title,
    children,
    ways,
  }: {
    title: string;
    children: Snippet;
    /** The keys, the main one first. */
    ways?: Snippet;
  } = $props();
</script>

<svelte:head><title>{title} · ED-Finder</title></svelte:head>
<WorkspaceHeader />
<main class="product-page">
  <section class="kit-panel" aria-labelledby="plain-page-title">
    <h1 id="plain-page-title">{title}</h1>
    {@render children()}
    {#if ways}<div class="ways">{@render ways()}</div>{/if}
  </section>
</main>

<style>
  section {
    max-width: 46rem;
    margin: clamp(1rem, 6vh, 4rem) auto 0;
    padding: clamp(1.5rem, 4vw, 2.6rem);
  }
  h1 {
    margin: 0;
    font-size: clamp(1.7rem, 3vw, 2.4rem);
    line-height: 1.1;
  }
  section > :global(p) {
    margin: 0.8rem 0 0;
    font-size: 1.05rem;
    line-height: 1.5;
  }
  section > :global(p.also) {
    color: var(--text-muted);
    font-size: 0.92rem;
  }
  .ways {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem;
    margin-top: 1.6rem;
  }
</style>
