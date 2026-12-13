<script lang="ts">
  // "Let ED-Finder read my carrier's goods" ("Carrier link", step 3). The
  // button begins a Frontier sign-in whose key the site keeps, locked; each
  // commander the member has agreed shows a line about it and a Remove button.
  // The box is empty for a member who has nothing agreed and is not offered
  // the button: the button appears only while the site has its lock key and
  // the member signed in recently. The site enforces both; this only hides.
  import { onMount } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import { frontierLoginUrl } from '$lib/api/auth';
  import { auth } from '$lib/auth/auth';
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
    needsYou,
    returnedNote,
    shortStatus,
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
  // The box is one line until the member opens it. It opens by itself when
  // there is something to do (nothing agreed yet, a sign-in needed, a note
  // about coming back from Frontier, a problem); once the member opens or
  // closes it, that choice wins.
  let chosen = $state<boolean | null>(null);
  // The site accepts the button only for a short while after a sign-in. It
  // says how long is left when it answers; the page counts down from there
  // with its own clock, so a clock that is out cannot make it wrong.
  let loadedAt = $state(now());
  let clock = $state(now());

  const note = $derived(
    dismissed || !answer ? null : returnedNote(search, answer.links.length),
  );
  const shown = $derived(
    answer !== null &&
      (answer.available || answer.links.length > 0 || note !== null),
  );

  const leftMs = $derived(
    answer === null
      ? 0
      : answer.recent_seconds_left * 1000 - Math.max(0, clock - loadedAt),
  );
  const fresh = $derived(answer !== null && leftMs > 0);
  const pressBefore = $derived(
    new Date(clock + leftMs).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    }),
  );
  const attention = $derived(
    answer !== null && answer.links.some((link) => needsYou(link)),
  );
  // The commanders of this login that have no agreed link yet; null when the
  // login's commanders are not known (then the page offers the sign-in as it
  // always did). Once every commander has a link, the "fresh sign-in" hint
  // has nothing to ask for, so it stays away.
  const unlinked = $derived.by(() => {
    const names = $auth.user?.commander_names;
    if (!answer || !names || names.length === 0) return null;
    const linked = new Set(answer.links.map((link) => link.commander_name));
    return names.filter((name) => !linked.has(name));
  });
  const wantsSignIn = $derived(
    answer !== null &&
      (answer.links.length === 0 ||
        attention ||
        unlinked === null ||
        unlinked.length > 0),
  );
  const open = $derived(
    chosen ??
      (answer !== null &&
        (answer.links.length === 0 ||
          attention ||
          note !== null ||
          problem !== null)),
  );

  function toggled(event: Event & { currentTarget: HTMLDetailsElement }): void {
    // Only the member's own click changes what the box shows.
    if (event.currentTarget.open !== open) chosen = event.currentTarget.open;
  }

  function explain(cause: unknown): string {
    if (cause instanceof ApiError) {
      const detail =
        cause.body && typeof cause.body === 'object' && 'detail' in cause.body
          ? (cause.body as { detail: unknown }).detail
          : null;
      if (cause.status === 403)
        return 'For safety this needs a fresh sign-in. Press Sign in again, and then press the carrier button.';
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
      loadedAt = now();
      clock = loadedAt;
    } catch (cause) {
      // Not signed in is not a problem to report here; the page says so.
      if (!(cause instanceof ApiError && cause.status === 401)) {
        problem = 'The carrier link could not be checked just now.';
      }
    }
  }

  /** Signs the member in again, without signing them out first: Frontier
   * sends them back here with a fresh sign-in, and the button appears. */
  function signInAgain(): void {
    go(frontierLoginUrl(returnTo));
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
      // A refused sign-in means the time ran out: ask again, so the page
      // stops offering the button.
      if (cause instanceof ApiError && cause.status === 403) await load();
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

  onMount(() => {
    void load();
    const timer = setInterval(() => (clock = now()), 15_000);
    return () => clearInterval(timer);
  });
</script>

{#if shown && answer}
  <section class="haul-carrier-link" data-testid="haul-carrier-link">
    <details {open} ontoggle={toggled} data-testid="haul-carrier-details">
      <summary data-testid="haul-carrier-summary">
        <strong>Your carrier's goods from Frontier</strong>
        <span class="haul-carrier-line">
          {#if answer.links.length === 0}
            not set up yet
          {:else}
            {#each answer.links as link, index (link.journal_fid)}
              {#if index > 0}<span aria-hidden="true"> · </span>{/if}
              {link.commander_name ?? 'Your commander'}: {shortStatus(
                link,
                now(),
              )}
            {/each}
          {/if}
        </span>
        {#if attention}
          <span
            class="haul-carrier-attention"
            data-testid="haul-carrier-attention">Needs you</span
          >
        {/if}
      </summary>
      <div class="haul-carrier-body">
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
        {#if answer.available && fresh}
          <p class="state-copy" data-testid="haul-carrier-link-consent">
            {CONSENT_LINE}
          </p>
          <button
            type="button"
            class="primary-button haul-carrier-button"
            disabled={busy}
            onclick={() => void press()}
            data-testid="haul-carrier-link-button">{BUTTON_TEXT}</button
          >
          <p class="state-copy" data-testid="haul-carrier-link-window">
            Press it before {pressBefore}: the site accepts it only for a short
            while after you sign in.
          </p>
        {:else if answer.available && wantsSignIn}
          <p class="state-copy" data-testid="haul-carrier-link-fresh">
            Letting ED-Finder read a carrier needs a fresh sign-in. Press the
            button to sign in again (there is no need to sign out first), and
            the carrier button appears here when you are back.
          </p>
          <button
            type="button"
            class="secondary-button"
            onclick={signInAgain}
            data-testid="haul-carrier-link-signin">Sign in again</button
          >
        {/if}
        {#if problem}<p role="alert" data-testid="haul-carrier-link-problem">
            {problem}
          </p>{/if}
      </div>
    </details>
  </section>
{:else if problem}
  <p role="alert" data-testid="haul-carrier-link-problem">{problem}</p>
{/if}

<style>
  .haul-carrier-link {
    margin-block: 0.75rem;
  }
  .haul-carrier-link summary {
    cursor: pointer;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.75rem;
  }
  .haul-carrier-line {
    color: var(--text-muted);
  }
  .haul-carrier-attention {
    color: var(--warn);
    font-weight: 700;
  }
  .haul-carrier-body {
    display: grid;
    gap: 0.5rem;
    margin-top: 0.5rem;
  }
  .haul-carrier-body p {
    margin: 0;
  }
  .haul-carrier-button {
    justify-self: start;
  }
  .haul-carrier-links {
    list-style: none;
    padding: 0;
    margin: 0;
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
