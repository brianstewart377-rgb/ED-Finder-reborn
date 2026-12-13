<script lang="ts">
  // "Let ED-Finder read my carrier's goods" ("Carrier link", step 3). The
  // button begins a Frontier sign-in whose key the site keeps, locked; each
  // commander the member has agreed shows a line about it and a Remove button.
  // The box is empty for a member who has nothing agreed and is not offered
  // the button: the button appears only while the site has its lock key and
  // the member signed in recently. The site enforces both; this only hides.
  import { onMount } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import {
    getCarrierLink,
    removeCarrierLink,
    startCarrierLink,
    type CarrierLink,
    type CarrierLinkAnswer,
  } from '$lib/api/client';
  import {
    BUTTON_TEXT,
    CONSENT_LINE,
    returnedNote,
    statusLine,
  } from './carrier-link';

  let {
    returnTo = '/haul',
    search = typeof location === 'undefined' ? '' : location.search,
    now = () => Date.now(),
    go = (url: string) => location.assign(url),
  }: {
    /** Where Frontier sends the member back to. */
    returnTo?: string;
    /** The page's query, which says how a sign-in at Frontier went. */
    search?: string;
    now?: () => number;
    /** Sends the browser to Frontier. */
    go?: (url: string) => void;
  } = $props();

  let answer = $state<CarrierLinkAnswer | null>(null);
  let busy = $state(false);
  let problem = $state<string | null>(null);
  let dismissed = $state(false);

  const note = $derived(
    dismissed || !answer ? null : returnedNote(search, answer.links.length),
  );
  const shown = $derived(
    answer !== null &&
      (answer.available || answer.links.length > 0 || note !== null),
  );

  function explain(cause: unknown): string {
    if (cause instanceof ApiError) {
      const detail =
        cause.body && typeof cause.body === 'object' && 'detail' in cause.body
          ? (cause.body as { detail: unknown }).detail
          : null;
      if (cause.status === 403)
        return 'For safety this needs a fresh sign-in. Sign out, sign in again, and then press the button.';
      if (typeof detail === 'string') return detail;
      return 'The site could not be reached. Try again in a minute.';
    }
    return cause instanceof Error ? cause.message : String(cause);
  }

  async function load(): Promise<void> {
    try {
      const next = await getCarrierLink();
      answer =
        next && typeof next === 'object' && Array.isArray(next.links)
          ? next
          : null;
    } catch (cause) {
      // Not signed in is not a problem to report here; the page says so.
      if (!(cause instanceof ApiError && cause.status === 401)) {
        problem = 'The carrier link could not be checked just now.';
      }
    }
  }

  async function press(): Promise<void> {
    if (!answer) return;
    busy = true;
    problem = null;
    try {
      go(await startCarrierLink(returnTo, answer.consent_version));
    } catch (cause) {
      problem = explain(cause);
      busy = false;
    }
  }

  async function remove(link: CarrierLink): Promise<void> {
    busy = true;
    problem = null;
    try {
      await removeCarrierLink(link.journal_fid);
      dismissed = true;
      await load();
    } catch (cause) {
      problem = explain(cause);
    } finally {
      busy = false;
    }
  }

  onMount(() => void load());
</script>

{#if shown && answer}
  <section class="haul-carrier-link" data-testid="haul-carrier-link">
    <h2>Your carrier's goods from Frontier</h2>
    {#if note}
      <p
        role={note.kind === 'problem' ? 'alert' : 'status'}
        data-testid="haul-carrier-link-note"
      >
        {note.text}
        <button
          type="button"
          class="quiet-button"
          onclick={() => (dismissed = true)}>Dismiss</button
        >
      </p>
    {/if}
    {#if answer.links.length > 0}
      <ul class="haul-carrier-links">
        {#each answer.links as link (link.journal_fid)}
          <li data-testid={`haul-carrier-link-${link.journal_fid}`}>
            <strong>{link.commander_name ?? 'Your commander'}</strong>
            <span data-testid="haul-carrier-link-status"
              >{statusLine(link, now())}</span
            >
            <button
              type="button"
              class="secondary-button"
              disabled={busy}
              onclick={() => void remove(link)}
              data-testid="haul-carrier-link-remove">Remove</button
            >
          </li>
        {/each}
      </ul>
    {/if}
    {#if answer.available && answer.recently_signed_in}
      <p class="state-copy" data-testid="haul-carrier-link-consent">
        {CONSENT_LINE}
      </p>
      <button
        type="button"
        class="primary-button"
        disabled={busy}
        onclick={() => void press()}
        data-testid="haul-carrier-link-button">{BUTTON_TEXT}</button
      >
    {:else if answer.available}
      <p class="state-copy" data-testid="haul-carrier-link-fresh">
        Letting ED-Finder read your carrier needs a fresh sign-in. Sign out and
        sign in again, and the button appears here.
      </p>
    {/if}
    {#if problem}<p role="alert" data-testid="haul-carrier-link-problem">
        {problem}
      </p>{/if}
  </section>
{:else if problem}
  <p role="alert" data-testid="haul-carrier-link-problem">{problem}</p>
{/if}

<style>
  .haul-carrier-link {
    margin-block: 0.75rem;
  }
  .haul-carrier-links {
    list-style: none;
    padding: 0;
    margin: 0 0 0.75rem;
    display: grid;
    gap: 0.5rem;
  }
  .haul-carrier-links li {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 1rem;
    align-items: baseline;
  }
</style>
