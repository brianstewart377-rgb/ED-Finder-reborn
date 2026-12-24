<script lang="ts">
  import { LANGUAGE } from '$lib/words/figures';
  // "Let ED-Finder read my carrier's goods and fuel" ("Carrier link", step 3). The
  // button begins a Frontier sign-in whose key the site keeps, locked; each
  // commander the member has agreed shows a line about it and a Remove button.
  // It is one part of the page's "Your carrier" panel, and empty for a member
  // who has nothing agreed and is not offered the button: the button appears
  // only while the site has its lock key and the member signed in recently.
  // The site enforces both; this only hides.
  import { onMount } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import { frontierLoginUrl } from '$lib/api/auth';
  import { onComingBack } from '$lib/api/while-open';
  import { auth } from '$lib/auth/auth';
  import {
    agreeToCarrierFuel,
    getCarrierLink,
    removeCarrierLink,
    startCarrierLink,
    type CarrierLink,
    type CarrierLinkAnswer,
  } from '$lib/api/client';
  import {
    BUTTON_TEXT,
    COME_BACK,
    CONSENT_LINE,
    CONSENT_VERSION,
    FUEL_QUESTION,
    FUEL_YES,
    cameBack,
    isRefused,
    linkName,
    needsYou,
    returnedNote,
    saidNoToFuel,
    sayNoToFuel,
    statusLine,
    type Counted,
  } from './carrier-link';

  let {
    returnTo = '/build/haul',
    search = typeof location === 'undefined' ? '' : location.search,
    now = () => Date.now(),
    go = (url: string) => location.assign(url),
    answer = $bindable(null),
    failed = $bindable(false),
    counted = null,
    onreturned,
  }: {
    /** Where Frontier sends the member back to. */
    returnTo?: string;
    /** The page's query, which says how a sign-in at Frontier went. */
    search?: string;
    now?: () => number;
    /** Sends the browser to Frontier. */
    go?: (url: string) => void;
    /** What the site says about the links, for the page's Carrier button. */
    answer?: CarrierLinkAnswer | null;
    /** True when the site could not be asked. */
    failed?: boolean;
    /** What Haul counts on the carriers now. */
    counted?: Counted | null;
    /** Called once the member is seen to be back from a sign-in this box sent
     * them to, so the page can show it. */
    onreturned?: () => void;
  } = $props();

  let busy = $state(false);
  let problem = $state<string | null>(null);
  let dismissed = $state(false);
  // The site accepts the button only for a short while after a sign-in. It
  // says how long is left when it answers; the page counts down from there
  // with its own clock, so a clock that is out cannot make it wrong.
  let loadedAt = $state(now());
  /** When it was asked last, answered or not. */
  let askedAt = 0;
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
    new Date(clock + leftMs).toLocaleTimeString(LANGUAGE, {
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
  // Frontier refused a commander's list: signing in again is what may help, so
  // it is offered whether or not the last sign-in was a moment ago.
  // The hint about the button below is for a commander who has no link, and
  // says nothing of use to one who has.
  const offersAgain = $derived(
    answer !== null &&
      answer.links.some(isRefused) &&
      (fresh || !(attention || (unlinked?.length ?? 0) > 0)),
  );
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

  /** `quietly`: the page does it by itself, and what it says stays when the
   * site does not answer. */
  async function load(quietly = false): Promise<void> {
    askedAt = now();
    try {
      const next = await getCarrierLink();
      answer =
        next && typeof next === 'object' && Array.isArray(next.links)
          ? next
          : null;
      failed = false;
      loadedAt = now();
      clock = loadedAt;
    } catch (cause) {
      // Not signed in is not a problem to report here; the page says so.
      if (!quietly && !(cause instanceof ApiError && cause.status === 401)) {
        failed = true;
        problem = 'The carrier link could not be checked just now.';
      }
    }
  }

  /** Signs the member in again, without signing them out first: Frontier
   * sends them back to this panel with a fresh sign-in, and the button
   * appears. */
  function signInAgain(): void {
    go(frontierLoginUrl(`${returnTo}?carrier=${COME_BACK}`));
  }

  async function press(): Promise<void> {
    if (!answer) return;
    busy = true;
    problem = null;
    try {
      go(await startCarrierLink(returnTo, CONSENT_VERSION));
    } catch (cause) {
      problem = explain(cause);
      busy = false;
      // A refused sign-in means the time ran out: ask again, so the page
      // stops offering the button.
      if (cause instanceof ApiError && cause.status === 403) await load();
    }
  }

  const storage = typeof localStorage === 'undefined' ? null : localStorage;
  let withoutFuel = $state.raw(saidNoToFuel(storage));

  async function readFuelToo(link: CarrierLink): Promise<void> {
    busy = true;
    problem = null;
    try {
      await agreeToCarrierFuel(link.journal_fid, CONSENT_VERSION);
      await load();
    } catch (cause) {
      problem = explain(cause);
    } finally {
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

  /** The page is left open for hours, and its Carrier button says when the last
   * list came. A few rows of the member's own. */
  const AGAIN_EVERY_MS = 5 * 60_000;
  function again(): void {
    if (busy || !answer || now() - askedAt < AGAIN_EVERY_MS) return;
    void load(true);
  }

  onMount(() => {
    void load().then(() => {
      if (cameBack(search, answer?.links.length ?? 0)) onreturned?.();
    });
    const timer = setInterval(() => {
      clock = now();
      if (document.visibilityState === 'visible') again();
    }, 15_000);
    const stop = onComingBack(again);
    return () => {
      clearInterval(timer);
      stop();
    };
  });
</script>

{#if shown && answer}
  <section class="haul-carrier-link" data-testid="haul-carrier-link">
    <h3>From Frontier</h3>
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
              <strong>{linkName(link)}</strong>
              <span data-testid="haul-carrier-link-status"
                >{statusLine(link, now(), counted)}</span
              >
              <button
                type="button"
                class="secondary-button"
                disabled={busy}
                onclick={() => void remove(link)}
                data-testid="haul-carrier-link-remove">Remove</button
              >
              {#if answer.available && link.without_fuel && !withoutFuel.includes(link.journal_fid)}
                <div class="fuel-too" data-testid="haul-carrier-link-fuel">
                  <p>{FUEL_QUESTION}</p>
                  <button
                    type="button"
                    class="secondary-button"
                    disabled={busy}
                    onclick={() => void readFuelToo(link)}>{FUEL_YES}</button
                  >
                  <button
                    type="button"
                    class="no"
                    onclick={() =>
                      (withoutFuel = sayNoToFuel(storage, link.journal_fid))}
                    >No, thank you</button
                  >
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      {#if answer.available && offersAgain}
        <button
          type="button"
          class="secondary-button"
          onclick={signInAgain}
          data-testid="haul-carrier-link-refused-signin">Sign in again</button
        >
      {/if}
      {#if answer.available && fresh}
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
        <p class="state-copy" data-testid="haul-carrier-link-window">
          Press it before {pressBefore}: the site accepts it only for a short
          while after you sign in.
        </p>
      {:else if answer.available && wantsSignIn && !offersAgain}
        <p class="state-copy" data-testid="haul-carrier-link-fresh">
          To let ED-Finder read your carrier, sign in again first. Then the
          button shows here.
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
  </section>
{:else if problem}
  <p role="alert" data-testid="haul-carrier-link-problem">{problem}</p>
{/if}

<style>
  .haul-carrier-body {
    display: grid;
    gap: 0.5rem;
    justify-items: start;
  }
  .haul-carrier-body p {
    margin: 0;
  }
  .haul-carrier-links {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 0.5rem;
  }
  .haul-carrier-links li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 0.25rem 1rem;
    align-items: center;
  }
  .haul-carrier-links strong {
    overflow-wrap: anywhere;
  }
  .haul-carrier-links span {
    grid-column: 1 / -1;
    line-height: 1.5;
  }
  .haul-carrier-links li > button {
    grid-row: 1;
    grid-column: 2;
  }
  .fuel-too {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 0.75rem;
    grid-column: 1 / -1;
  }
  .fuel-too p {
    flex: 1 0 100%;
    line-height: 1.5;
  }
  .no {
    padding: 0.4rem 0;
    border: 0;
    background: none;
    color: var(--neon);
    font: inherit;
    font-size: 0.9rem;
    text-decoration: underline;
    text-underline-offset: 0.2em;
    cursor: pointer;
  }
  .no:is(:hover, :focus-visible) {
    color: var(--neon-hi);
  }
</style>
