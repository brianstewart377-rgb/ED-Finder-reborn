<script lang="ts">
  // The browsers a member is signed in with, and signing one of them out, or all.
  // All that is kept of one is when it signed in and when it was here last, so
  // that is all a line can say: which PC or phone it is nobody knows but them.
  import { onDestroy, onMount, tick } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import {
    endSignIn,
    getSignIns,
    signOutEverywhere,
    type SignIn,
  } from '$lib/api/client';
  import { leaveThisBrowser } from '$lib/auth/sign-out';
  import { ask } from '$lib/components/kit/ask';
  import { LANGUAGE } from '$lib/words/figures';

  /** A browser that forgets everything when it is shut signs in anew each day,
   * and has a line for each. */
  const FEW = 6;
  let signIns = $state<readonly SignIn[] | null>(null);
  let all = $state(false);
  let failed = $state(false);
  let busy = $state<string | null>(null);
  let said = $state('');
  let trouble = $state('');
  let line = $state<HTMLElement>();
  const leaving = new AbortController();

  const day = new Intl.DateTimeFormat(LANGUAGE, { dateStyle: 'medium' });
  const time = new Intl.DateTimeFormat(LANGUAGE, {
    hour: '2-digit',
    minute: '2-digit',
  });
  /** "today, 14:02", or "3 Dec 2026, 14:02". */
  function when(stamp: string): string {
    const at = new Date(stamp);
    if (Number.isNaN(at.valueOf())) return 'at a time not known';
    const today = at.toDateString() === new Date().toDateString();
    return `${today ? 'today' : day.format(at)}, ${time.format(at)}`;
  }

  async function refresh(): Promise<void> {
    try {
      signIns = await getSignIns(leaving.signal);
      failed = false;
    } catch {
      if (!leaving.signal.aborted) failed = true;
    }
  }

  const why = (cause: unknown): string =>
    cause instanceof ApiError && cause.status === 429
      ? 'Too many tries. Wait a minute, then try again.'
      : 'That did not work just now. Try again in a minute.';

  async function end(one: SignIn): Promise<void> {
    const agreed = await ask({
      title: `Sign out the browser with the last visit ${when(one.last_visit_at)}?`,
      // Signing it out from here takes nothing off it (plan-account.svelte.ts).
      words:
        'It can no longer ask for anything of yours, or change it. If it is a phone that gets messages from ED-Finder, they end too. It keeps its copy of your plans, which can still be read there.',
      yes: 'Sign it out',
      no: 'Leave it signed in',
    });
    if (!agreed) return;
    busy = one.sign_in_id;
    said = trouble = '';
    let how = 'That browser is signed out.';
    try {
      await endSignIn(one.sign_in_id);
    } catch (cause) {
      busy = null;
      if (!(cause instanceof ApiError && cause.status === 404)) {
        trouble = why(cause);
        return;
      }
      how = 'That browser was signed out already.';
    }
    signIns = (signIns ?? []).filter((other) => other !== one);
    said = how;
    busy = null;
    void refresh();
    // The key that was pressed has gone with its line.
    await tick();
    line?.focus({ preventScroll: true });
  }

  async function everywhere(): Promise<void> {
    const agreed = await ask({
      title: 'Sign out in every browser, this one too?',
      words:
        'Your plugin goes on working. Messages on your phones end. Another browser keeps its copy of your plans, which can still be read there.',
      yes: 'Sign out everywhere',
      no: 'Stay signed in',
    });
    if (!agreed) return;
    busy = 'everywhere';
    said = trouble = '';
    try {
      await leaveThisBrowser(signOutEverywhere);
    } catch (cause) {
      trouble = why(cause);
    } finally {
      busy = null;
    }
  }

  onMount(() => void refresh());
  onDestroy(() => leaving.abort());
</script>

<section class="identity-panel" aria-labelledby="where-signed-in-heading">
  <h2 id="where-signed-in-heading">Where you are signed in</h2>
  <p>
    One line for each browser. ED-Finder can't tell which PC or phone it is on:
    it keeps only these two times. A browser stays signed in for 30 days after
    your last visit, and for 90 days at most.
  </p>
  {#if signIns}
    <ul class="identity-list">
      {#each all ? signIns : signIns.slice(0, FEW) as one (one.sign_in_id)}
        <li data-testid="sign-in">
          <div>
            <strong
              >{one.this_browser
                ? 'This browser'
                : `Last visit ${when(one.last_visit_at)}`}</strong
            >
            <small>Signed in since {when(one.signed_in_at)}</small>
          </div>
          {#if !one.this_browser}
            <button
              type="button"
              class="quiet-button"
              disabled={busy !== null}
              aria-label={`Sign out the browser with the last visit ${when(one.last_visit_at)}`}
              onclick={() => void end(one)}
              >{busy === one.sign_in_id ? 'Signing out…' : 'Sign out'}</button
            >
          {/if}
        </li>
      {/each}
    </ul>
    {#if !all && signIns.length > FEW}
      <button type="button" class="quiet-button" onclick={() => (all = true)}
        >Show all {signIns.length}</button
      >
    {/if}
  {:else if !failed}
    <p role="status">Loading…</p>
  {/if}
  {#if failed}
    <p role="alert">
      {signIns
        ? 'This list may be old: it could not be read again just now.'
        : 'The list could not be loaded just now.'}
    </p>
    <button type="button" class="quiet-button" onclick={() => void refresh()}
      >Try again</button
    >
  {/if}
  <p role="status" tabindex="-1" bind:this={line}>{said}</p>
  {#if trouble}<p role="alert">{trouble}</p>{/if}
  <div class="everywhere">
    <p>Lost a phone or a laptop, and not sure which line it is?</p>
    <button
      type="button"
      class="secondary-button"
      disabled={busy !== null}
      onclick={() => void everywhere()}
      >{busy === 'everywhere' ? 'Signing out…' : 'Sign out everywhere'}</button
    >
  </div>
</section>

<style>
  p {
    margin: 0.35rem 0;
    font-size: 0.88rem;
    line-height: 1.5;
  }
  .identity-list {
    margin: 0.9rem 0;
  }
  .identity-list button {
    white-space: nowrap;
  }
  .everywhere {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 1rem;
    margin-top: 1rem;
    padding-top: 0.9rem;
    border-top: 1px solid var(--line);
  }
</style>
