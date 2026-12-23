<script lang="ts">
  // Keys for ED-Finder's EDMC plugin ("Haul — design", step 2a). A key is
  // shown once, straight after it is made; the site keeps only a scrambled
  // copy, so it can never show it again.
  import { LANGUAGE } from '$lib/words/figures';
  import { onDestroy } from 'svelte';
  import { asset } from '$app/paths';
  import { ApiError } from '@ed-finder/api-client/core';
  import {
    cancelPluginKey,
    getPluginKeys,
    makePluginKey,
    type PluginKey,
  } from '$lib/api/client';
  import { auth } from '$lib/auth/auth';

  let keys = $state<readonly PluginKey[]>([]);
  let loading = $state(false);
  let busy = $state<string | null>(null);
  let problem = $state<string | null>(null);
  let notReady = $state(false);
  let label = $state('');
  let shown = $state<{ label: string; secret: string } | null>(null);
  let copied = $state(false);
  let wasAuthenticated = false;
  let generation = 0;
  // Open for a member with no key yet, shut once there is one. Settled when
  // the keys are first read, so that making a key does not fold the steps
  // away from under the member who is following them.
  let stepsOpen = $state(false);
  let settled = false;

  const live = $derived(keys.filter((key) => !key.revoked_at));

  function when(value: string | null | undefined, never: string): string {
    if (!value) return never;
    const date = new Date(value);
    if (Number.isNaN(date.valueOf())) return never;
    return new Intl.DateTimeFormat(LANGUAGE, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  }

  function explain(cause: unknown): string {
    if (cause instanceof ApiError) {
      const detail =
        cause.body && typeof cause.body === 'object' && 'detail' in cause.body
          ? (cause.body as { detail: unknown }).detail
          : null;
      if (cause.status === 403 && detail === 'Sign in again to make a key')
        return 'For safety, making a key needs a fresh sign-in. Sign out, sign in again, and then make the key.';
      if (typeof detail === 'string') return detail;
    }
    return cause instanceof Error ? cause.message : String(cause);
  }

  async function refresh(): Promise<void> {
    const mine = ++generation;
    loading = true;
    problem = null;
    try {
      const next = await getPluginKeys();
      if (mine === generation) {
        keys = next;
        notReady = false;
        if (!settled) stepsOpen = !next.some((key) => !key.revoked_at);
        settled = true;
      }
    } catch (cause) {
      if (mine !== generation) return;
      if (cause instanceof ApiError && cause.status === 503) notReady = true;
      else problem = explain(cause);
    } finally {
      if (mine === generation) loading = false;
    }
  }

  async function make(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    busy = 'make';
    problem = null;
    copied = false;
    try {
      const made = await makePluginKey(label.trim());
      shown = { label: made.key.label, secret: made.secret };
      label = '';
      await refresh();
    } catch (cause) {
      problem = explain(cause);
    } finally {
      busy = null;
    }
  }

  async function copy(): Promise<void> {
    if (!shown) return;
    try {
      await navigator.clipboard.writeText(shown.secret);
      copied = true;
    } catch {
      problem =
        'Copying did not work here; select the key and copy it by hand.';
    }
  }

  async function cancel(key: PluginKey): Promise<void> {
    if (
      !window.confirm(
        `Cancel the key "${key.label}"? The plugin using it stops sending at once.`,
      )
    )
      return;
    busy = key.plugin_key_id;
    problem = null;
    try {
      await cancelPluginKey(key.plugin_key_id);
      await refresh();
    } catch (cause) {
      problem = explain(cause);
    } finally {
      busy = null;
    }
  }

  $effect(() => {
    const authenticated = $auth.authenticated;
    if (!authenticated) {
      wasAuthenticated = false;
      keys = [];
      shown = null;
      return;
    }
    if (!wasAuthenticated) {
      wasAuthenticated = true;
      void refresh();
    }
  });

  onDestroy(() => {
    generation += 1;
    shown = null;
  });
</script>

{#if $auth.authenticated}
  <section class="identity-panel" aria-labelledby="plugin-keys-heading">
    <h2 id="plugin-keys-heading">The EDMC plugin</h2>
    <p class="identity-panel-copy">
      The plugin sends your construction sites' shopping lists here, and what
      Haul needs beside them. Your credits and your carrier's bank balance never
      leave your PC from version 0.8.1 on. It needs a key: make one for each PC.
    </p>
    <p class="identity-panel-copy">
      It also says whether anyone has walked on a planet you scan. And if you
      tick "Tell ED-Finder which system I'm in" in its settings, the Exobiology
      page starts from where you are, and the plugin can show your next
      exobiology target. If you tick "Tell ED-Finder where my fleet carrier is",
      Haul and the map show which system your carrier is in, also when it jumps
      without you. If you tick "Send my exploration to ED-Finder", your jumps,
      scans, mapping, samples, sales of scans and samples, and deaths come here
      as you play, and you need not upload them. All of these are off until you
      tick them.
    </p>
    <figure class="plugin-tracker">
      <img
        src={asset('/assets/plugin-tracker.webp')}
        alt="The tracker at a market: a build's name and how far along it is, what to buy here, and the goods still needed with what is in the ship and on the carrier."
        width="383"
        height="412"
        loading="lazy"
      />
      <figcaption>
        <strong>The tracker.</strong> A small window that stays on top of the game
        while you haul: what your builds still need, what is in your ship and on your
        carrier, and what to load now. Press Show tracker in EDMC's window. It needs
        plugin 0.9.0 or newer, and the game in Borderless.
      </figcaption>
    </figure>
    <!-- eslint-disable svelte/no-navigation-without-resolve -- the API's download, not a page of the app -->
    <p>
      <a
        class="primary-button"
        href="/api/v1/plugin/download"
        download
        data-testid="plugin-download">Download the EDMC plugin</a
      >
    </p>
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
    <!-- Setting up is done once: with a key made, the steps fold away. -->
    <details class="plugin-setup" bind:open={stepsOpen}>
      <summary>How to install and update it</summary>
      <ol class="plugin-steps" data-testid="plugin-steps">
        <li>
          Unzip it. In EDMC open File, Settings, Plugins, press Open, and put
          the
          <code>EDFinder</code> folder there. Restart EDMC.
        </li>
        <li>
          Make a key below. In EDMC's Settings, open the ED-Finder tab and paste
          it.
        </li>
        <li>
          With the game running, press Test connection there, then Send past
          journals once.
        </li>
      </ol>
      <p class="identity-panel-copy">
        Have it already? To update, download it again, put the new folder in
        place of the old one and restart EDMC. Your key is kept.
      </p>
    </details>
    {#if notReady}
      <p role="status" data-testid="plugin-keys-not-ready">
        Plugin keys are not ready on this site yet.
      </p>
    {:else}
      {#if shown}
        <div
          class="plugin-key-shown"
          role="status"
          data-testid="plugin-key-shown"
        >
          <p>
            <strong>Your new key "{shown.label}".</strong> Copy it now: it is shown
            only this once, and the site cannot show it again.
          </p>
          <code class="plugin-key-secret" data-testid="plugin-key-secret"
            >{shown.secret}</code
          >
          <div class="plugin-key-actions">
            <button
              type="button"
              class="secondary-button"
              onclick={() => void copy()}
              >{copied ? 'Copied' : 'Copy the key'}</button
            >
            <button
              type="button"
              class="quiet-button"
              onclick={() => (shown = null)}>I have copied it</button
            >
          </div>
        </div>
      {/if}
      <form class="plugin-key-form" onsubmit={(event) => void make(event)}>
        <label for="plugin-key-label">Name for the new key</label>
        <input
          id="plugin-key-label"
          type="text"
          maxlength="60"
          placeholder="gaming PC"
          bind:value={label}
          disabled={busy !== null}
        />
        <button
          type="submit"
          class="secondary-button"
          disabled={busy !== null || !label.trim()}
          data-testid="make-plugin-key"
          >{busy === 'make' ? 'Making…' : 'Make a key'}</button
        >
      </form>
      {#if problem}
        <p role="alert" data-testid="plugin-keys-problem">{problem}</p>
      {/if}
      {#if loading && keys.length === 0}
        <p aria-live="polite">Loading your keys…</p>
      {:else if live.length === 0}
        <p class="state-copy">You have no keys yet.</p>
      {:else}
        <ul class="identity-list" data-testid="plugin-keys">
          {#each live as key (key.plugin_key_id)}
            <li>
              <div>
                <strong>{key.label}</strong>
                <small
                  >Made {when(key.created_at, 'recently')} · last used {when(
                    key.last_used_at,
                    'never',
                  )}</small
                >
              </div>
              <button
                type="button"
                class="quiet-button"
                onclick={() => void cancel(key)}
                disabled={busy !== null}
                aria-label={`Cancel the key ${key.label}`}
                data-testid={`cancel-plugin-key-${key.plugin_key_id}`}
                >{busy === key.plugin_key_id ? 'Cancelling…' : 'Cancel'}</button
              >
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  </section>
{/if}

<style>
  .identity-panel-copy {
    margin: 0 0 0.75rem;
  }
  .plugin-setup {
    margin: 1rem 0;
  }
  .plugin-setup summary {
    width: fit-content;
    color: var(--neon);
    cursor: pointer;
  }
  /* The steps, in order, each with its number on a plate of its own. */
  .plugin-tracker {
    display: flex;
    flex-wrap: wrap;
    gap: 0.9rem 1.2rem;
    align-items: center;
    margin: 0.9rem 0 1.1rem;
  }
  .plugin-tracker img {
    width: min(18rem, 100%);
    height: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  .plugin-tracker figcaption {
    flex: 1 1 16rem;
    max-width: 34rem;
    color: var(--text-muted);
    font-size: 0.9rem;
    line-height: 1.55;
  }
  .plugin-tracker strong {
    color: var(--text);
  }
  .plugin-steps {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(16rem, 100%), 1fr));
    gap: 0.6rem;
    margin: 0.75rem 0 1rem;
    padding: 0;
    counter-reset: step;
    list-style: none;
    font-size: 0.9rem;
    line-height: 1.5;
  }
  .plugin-steps li {
    padding: 0.7rem 0.9rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--row-face);
    counter-increment: step;
  }
  .plugin-steps li::before {
    content: counter(step);
    display: block;
    color: var(--number);
    font-family: var(--font-hud);
    font-size: 1.8rem;
    font-weight: 700;
    line-height: 1.1;
  }
  .plugin-key-shown {
    margin-block: 0.75rem;
    padding: 0.8rem 1rem;
    border: 1px solid var(--number-line);
    border-radius: var(--radius);
    background: var(--number-face);
  }
  .plugin-key-secret {
    display: block;
    margin-block: 0.5rem;
    color: var(--number);
    font-size: 1.05rem;
    overflow-wrap: anywhere;
    user-select: all;
  }
  .plugin-key-actions,
  .plugin-key-form {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .plugin-key-form label {
    color: var(--text-muted);
    font-size: 0.85rem;
  }
  .plugin-key-form input {
    flex: 0 1 16rem;
    min-width: 8rem;
    min-height: 2.7rem;
    padding-inline: 0.8rem;
  }
</style>
