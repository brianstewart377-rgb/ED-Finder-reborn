<script lang="ts">
  // "Download everything": what the site keeps that is the member's own, as one
  // file (apps/api/src/edfinder_api/my_data.py says what is in it).
  import { onDestroy, onMount } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import { downloadMyData } from '$lib/api/client';
  import { goesOn, signInAndGoOn } from '$lib/auth/go-on';
  import Term from '$lib/features/explore/Term.svelte';
  import { figure } from '$lib/words/figures';

  let bytes = $state<number | null>(null);
  let said = $state('');
  let trouble = $state('');
  // Everything of theirs at once is not for whoever finds a browser left open.
  let needsSignIn = $state(false);
  let section = $state<HTMLElement>();
  const THIS = 'my-data';
  const leaving = new AbortController();
  onDestroy(() => leaving.abort());

  const size = (of: number): string =>
    of < 100_000 ? 'less than 0.1 MB' : `${figure(of / 1_000_000, 1)} MB`;

  function why(cause: unknown): string {
    const status = cause instanceof ApiError ? cause.status : null;
    if (status === 403)
      return 'For safety, this needs a sign-in from the last 15 minutes. Sign in again, and the download starts by itself.';
    if (status === 503)
      return 'Another member is downloading just now. Try again in a minute.';
    if (status === 429)
      return 'That was a lot of downloads. Try again in an hour.';
    return 'The file did not arrive whole, so nothing was saved. Try again in a minute.';
  }

  async function download(): Promise<void> {
    if (bytes !== null) return;
    bytes = 0;
    said = trouble = '';
    needsSignIn = false;
    try {
      const file = await downloadMyData((so) => (bytes = so), leaving.signal);
      if (leaving.signal.aborted) return;
      const now = new Date();
      const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
        .map((one) => String(one).padStart(2, '0'))
        .join('-');
      const name = `ed-finder-${day}.json`;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      said = `${name} is ready, ${size(file.size)}. Your browser keeps it with your downloads.`;
    } catch (cause) {
      if (leaving.signal.aborted) return;
      trouble = why(cause);
      needsSignIn = cause instanceof ApiError && cause.status === 403;
    } finally {
      bytes = null;
    }
  }

  onMount(() => {
    if (!goesOn(THIS)) return;
    section?.scrollIntoView?.({ block: 'center' });
    void download();
  });
</script>

<section
  class="identity-panel"
  aria-labelledby="my-data-heading"
  bind:this={section}
>
  <h2 id="my-data-heading">Download all that’s yours</h2>
  <p>
    Your plans, notes, trips, builds, samples and journals in one file, to keep
    a copy of your own. <Term
      label="What is not in it?"
      help="How you sign in, your PCs’ keys, and anything of another member. The file begins with a list of what is in it. It is made to be read by programs (JSON), and opens in any text editor. ED-Finder cannot read it back in yet."
    />
  </p>
  <button
    type="button"
    class="secondary-button"
    disabled={bytes !== null}
    onclick={() => void download()}
    >{bytes === null ? 'Download everything' : 'Getting it…'}</button
  >
  <p class="how" role="status">
    {#if bytes !== null}{bytes
        ? `${size(bytes)} so far`
        : 'Asking…'}{:else}{said}{/if}
  </p>
  {#if trouble}<p role="alert">{trouble}</p>{/if}
  {#if needsSignIn}
    <button
      type="button"
      class="secondary-button"
      onclick={() => signInAndGoOn(THIS)}>Sign in again</button
    >
  {/if}
</section>

<style>
  p {
    margin: 0.35rem 0 0.7rem;
    font-size: 0.88rem;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  .how {
    min-height: 1.3rem;
    margin: 0.5rem 0 0;
  }
</style>
