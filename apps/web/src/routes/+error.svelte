<script lang="ts">
  // What a visitor sees where there is no page, or when one could not open.
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import Key from '$lib/components/kit/Key.svelte';
  import WorkspaceHeader from '$lib/components/WorkspaceHeader.svelte';

  const missing = $derived(page.status === 404);
</script>

<svelte:head>
  <title>{missing ? 'No such page' : 'Something went wrong'} · ED-Finder</title>
</svelte:head>
<WorkspaceHeader />
<main class="product-page">
  <section class="kit-panel" aria-labelledby="error-title">
    <p class="status" aria-hidden="true">{page.status}</p>
    <div>
      <h1 id="error-title">
        {missing ? 'There is no page here' : 'This page could not be opened'}
      </h1>
      <p>
        {missing
          ? 'The address may be old or mistyped. The menu above has every page.'
          : 'Something went wrong on the way. Try it again in a minute.'}
      </p>
      <div class="ways">
        {#if !missing}
          <Key kind="main" onclick={() => location.reload()}>Try again</Key>
        {/if}
        <Key kind={missing ? 'main' : 'quiet'} href={resolve('/')}>Home</Key>
      </div>
    </div>
  </section>
</main>

<style>
  section {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1rem 2.5rem;
    margin-top: 1rem;
    padding: 2.2rem 2.4rem;
  }
  .status {
    margin: 0;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: clamp(4rem, 12vw, 7.5rem);
    font-weight: 700;
    line-height: 0.9;
    text-shadow: var(--number-glow);
  }
  section > div {
    flex: 1 1 18rem;
  }
  h1 {
    margin: 0;
    font-size: clamp(1.6rem, 2.4vw, 2.15rem);
    line-height: 1.1;
  }
  section > div > p {
    margin: 0.6rem 0 1.2rem;
    color: var(--text-muted);
  }
  .ways {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem;
  }
</style>
