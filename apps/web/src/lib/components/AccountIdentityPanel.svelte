<script lang="ts">
  import { LANGUAGE } from '$lib/words/figures';
  import { onDestroy } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import {
    getAuthIdentities,
    signOutEverywhere,
    startFrontierLink,
    unlinkAuthIdentity,
    type AuthIdentity,
  } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';
  import { leaveThisBrowser } from '$lib/auth/sign-out';
  import { ask } from '$lib/components/kit/ask';

  let identities = $state<readonly AuthIdentity[]>([]);
  let loading = $state(false);
  let actionId = $state<string | null>(null);
  let error = $state<string | null>(null);
  let needsSignIn = $state(false);
  let wasAuthenticated = false;
  let refreshGeneration = 0;

  /** Whose it is: the commander it signed in as last, and its first one. */
  const whose = (identity: AuthIdentity): string =>
    identity.commander_names?.join(' and ') || 'Commander not known yet';

  function lastUsed(identity: AuthIdentity): string {
    const date = new Date(identity.linked_at);
    if (Number.isNaN(date.valueOf())) return '';
    return `Signed in last on ${new Intl.DateTimeFormat(LANGUAGE, {
      dateStyle: 'medium',
    }).format(date)}`;
  }

  /** Why linking or unlinking did not go through, in words. */
  function explain(cause: unknown): void {
    needsSignIn = cause instanceof ApiError && cause.status === 403;
    error = needsSignIn
      ? 'For safety, this needs a sign-in from the last 15 minutes.'
      : cause instanceof ApiError && cause.status === 429
        ? 'Too many tries. Wait a minute, then try again.'
        : 'That did not work just now. Try again in a minute.';
  }

  async function refresh(): Promise<void> {
    const generation = ++refreshGeneration;
    loading = true;
    error = null;
    try {
      const next = await getAuthIdentities();
      if (generation === refreshGeneration) identities = next;
    } catch {
      if (generation === refreshGeneration)
        error = 'Your linked accounts could not be loaded just now.';
    } finally {
      if (generation === refreshGeneration) loading = false;
    }
  }

  async function linkIdentity(): Promise<void> {
    actionId = 'link';
    error = null;
    needsSignIn = false;
    try {
      const returnTo = `${location.pathname}${location.search}${location.hash}`;
      const authorizationUrl = await startFrontierLink(returnTo);
      location.assign(authorizationUrl);
    } catch (cause) {
      explain(cause);
      actionId = null;
    }
  }

  async function unlinkIdentity(identity: AuthIdentity): Promise<void> {
    if (identities.length <= 1) return;
    const label = identity.commander_names?.length
      ? `the Frontier account of ${whose(identity)}`
      : 'this Frontier account';
    const agreed = await ask({
      title: `Unlink ${label}?`,
      words:
        'You can link it again with Frontier. Messages on your phones are switched off.',
      yes: 'Unlink it',
    });
    if (!agreed) return;
    actionId = identity.external_identity_id;
    error = null;
    needsSignIn = false;
    try {
      await unlinkAuthIdentity(identity.external_identity_id);
      await auth.bootstrap();
      await refresh();
    } catch (cause) {
      explain(cause);
    } finally {
      actionId = null;
    }
  }

  async function everywhere(): Promise<void> {
    const agreed = await ask({
      title: 'Sign out in every browser, this one too?',
      words: 'Your plugin goes on working.',
      yes: 'Sign out everywhere',
      no: 'Stay signed in',
    });
    if (!agreed) return;
    actionId = 'everywhere';
    error = null;
    needsSignIn = false;
    try {
      await leaveThisBrowser(signOutEverywhere);
    } catch (cause) {
      explain(cause);
    } finally {
      actionId = null;
    }
  }

  $effect(() => {
    const authenticated = $auth.authenticated;
    if (!authenticated) {
      wasAuthenticated = false;
      identities = [];
      return;
    }
    if (!wasAuthenticated) {
      wasAuthenticated = true;
      void refresh();
    }
  });

  onDestroy(() => {
    refreshGeneration += 1;
  });
</script>

{#if $auth.authenticated}
  <section class="identity-panel" aria-labelledby="identity-panel-heading">
    <div class="identity-panel-heading">
      <h2 id="identity-panel-heading">Linked Frontier accounts</h2>
      <button
        type="button"
        class="secondary-button"
        onclick={() => void linkIdentity()}
        disabled={actionId !== null}
        data-testid="link-frontier-identity"
        >{actionId === 'link'
          ? 'Opening Frontier…'
          : 'Link another account'}</button
      >
    </div>
    <p class="identity-panel-copy">
      Link a second Frontier account to sign in with either one. Linking and
      unlinking need a fresh sign-in.
    </p>
    {#if loading}
      <p aria-live="polite">Loading your linked accounts…</p>
    {:else if error}
      <p role="alert">{error}</p>
      {#if needsSignIn}
        <button
          type="button"
          class="secondary-button"
          onclick={() => auth.signIn()}>Sign in again</button
        >
      {/if}
    {:else}
      <ul class="identity-list">
        {#each identities as identity (identity.external_identity_id)}
          {@const unlink =
            actionId === identity.external_identity_id
              ? 'Unlinking…'
              : 'Unlink'}
          <li>
            <div>
              <strong>{whose(identity)}</strong>
              <small>{lastUsed(identity)}</small>
            </div>
            <button
              type="button"
              class="quiet-button"
              onclick={() => void unlinkIdentity(identity)}
              disabled={identities.length <= 1 || actionId !== null}
              aria-label={`${unlink} ${whose(identity)}`}
              data-testid={`unlink-frontier-identity-${identity.external_identity_id}`}
              >{unlink}</button
            >
          </li>
        {/each}
      </ul>
      <p class="identity-panel-note">
        {#if identities.length <= 1}
          You can't unlink the only account you sign in with.
        {:else}
          An unlinked account can't sign in here until you link it again.
        {/if}
      </p>
    {/if}
    <div class="everywhere">
      <p>
        A browser stays signed in for 30 days after your last visit, and for 90
        days at most. Lost a phone or a laptop, or left one open somewhere?
      </p>
      <button
        type="button"
        class="secondary-button"
        disabled={actionId !== null}
        onclick={() => void everywhere()}
        >{actionId === 'everywhere'
          ? 'Signing out…'
          : 'Sign out everywhere'}</button
      >
    </div>
  </section>
{/if}

<style>
  .identity-panel-heading {
    flex-wrap: wrap;
    gap: 0.5rem 1rem;
  }
  p {
    margin: 0.35rem 0;
    font-size: 0.88rem;
  }
  .identity-list {
    margin: 0.9rem 0;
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
  .identity-list strong {
    overflow-wrap: anywhere;
  }
</style>
