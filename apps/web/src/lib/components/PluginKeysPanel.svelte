<script lang="ts">
  // Keys for ED-Finder's EDMC plugin ("Haul — design", step 2a). A key is
  // shown once, straight after it is made; the site keeps only a scrambled
  // copy, so it can never show it again.
  import { onDestroy } from 'svelte';
  import { ApiError } from '@ed-finder/api-client/core';
  import {
    cancelPluginKey,
    getPluginKeys,
    makePluginKey,
    renamePluginKey,
    type PluginKey,
  } from '$lib/api/client';
  import { whenChanged } from '$lib/api/pulse';
  import { auth } from '$lib/auth/auth';
  import { ask } from '$lib/components/kit/ask';
  import YourPcs from '$lib/features/pcs/YourPcs.svelte';
  import { BOXES, SEND_EXPLORATION } from './plugin-sent';
  import PluginSent from './PluginSent.svelte';
  import SidePanel from './SidePanel.svelte';
  import { inItsWords } from '$lib/api/in-its-words';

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
  // How to update it is for who has it: with no key yet it would stand between
  // them and the box where they make one.
  let hasIt = $state(false);
  let sentOpen = $state(false);
  let sentButton = $state<HTMLButtonElement>();

  const live = $derived(keys.filter((key) => !key.revoked_at));

  function explain(cause: unknown): string {
    const said = inItsWords(cause);
    if (said === 'Sign in again to make a key')
      return 'For safety, making a key needs a fresh sign-in. Sign out, sign in again, and then make the key.';
    return said ?? (cause instanceof Error ? cause.message : String(cause));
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
        if (!settled) {
          hasIt = next.some((key) => !key.revoked_at);
          stepsOpen = !hasIt;
        }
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

  // While it can be seen it is asked again whenever a PC has been heard: they tick
  // a box in EDMC, and look here whether it helped. False: not just now, or it
  // failed. What was read before stays.
  let section = $state<HTMLElement>();
  async function askAgain(): Promise<boolean> {
    if (live.length === 0 || section?.closest('details:not([open])'))
      return true;
    if (loading || busy !== null) return false;
    const mine = ++generation;
    const next = await getPluginKeys().catch(() => null);
    if (next && mine === generation) keys = next;
    return next !== null;
  }
  $effect(() => {
    if (!section) return;
    const stop = whenChanged({ pcs: 0, playing: 0 }, askAgain);
    // Haul keeps all of this folded away.
    const fold = section.closest('details');
    const again = () => void askAgain();
    fold?.addEventListener('toggle', again);
    return () => {
      stop();
      fold?.removeEventListener('toggle', again);
    };
  });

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
    const agreed = await ask({
      title: `Cancel the key “${key.label}”?`,
      words: 'The plugin that uses it stops sending at once.',
      yes: 'Cancel the key',
      danger: true,
    });
    if (!agreed) return;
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

  /** What is wrong with the name, or null once it is kept. */
  async function rename(key: PluginKey, name: string): Promise<string | null> {
    busy = 'rename';
    // What was asked before this still has the old name.
    generation += 1;
    try {
      const { label } = await renamePluginKey(key.plugin_key_id, name);
      keys = keys.map((one) =>
        one.plugin_key_id === key.plugin_key_id ? { ...one, label } : one,
      );
      return null;
    } catch (cause) {
      return explain(cause);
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
  <section
    class="identity-panel"
    aria-labelledby="plugin-keys-heading"
    bind:this={section}
  >
    <h2 id="plugin-keys-heading">The EDMC plugin</h2>
    <p class="identity-panel-copy">
      EDMC, the E:D Market Connector, is a free program that runs beside the
      game on your PC. With this plugin in it, what you build is here by itself,
      and what you fly too if you want. A small window shows what to load.
    </p>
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
      <summary
        >{hasIt ? 'How to install and update it' : 'How to install it'}</summary
      >
      <ol class="plugin-steps" data-testid="plugin-steps">
        <li>
          <!-- eslint-disable svelte/no-navigation-without-resolve -- EDMC's own page -->
          No EDMC yet?
          <a
            href="https://github.com/EDCD/EDMarketConnector/releases/latest"
            target="_blank"
            rel="noreferrer">Get it from its makers</a
          >: the file that ends in <code>.exe</code>. The first time you play
          with it, it opens Frontier's sign-in for itself. That is as it should
          be.
          <!-- eslint-enable svelte/no-navigation-without-resolve -->
        </li>
        <li>
          Download the plugin with the button above and open the zip: the <code
            >EDFinder</code
          >
          folder is in it. In EDMC open File, Settings, Plugins, press Open Plugins
          Folder, and drag it there: the one called just
          <code>EDFinder</code>, not the one round it. Restart EDMC.
        </li>
        <li>
          Make a key below, one for each PC. In EDMC's Settings, open the
          ED-Finder tab and paste it. There, tick what you want ED-Finder to
          have: without “{SEND_EXPLORATION.name}” your flights and samples do
          not come. Press Save or OK.
        </li>
        <li>
          With the game running, press Test connection there, then Send past
          journals once: what you did before is then here too.
        </li>
      </ol>
      {#if hasIt}
        <h3 id="plugin-update-heading">To update, on each PC</h3>
        <ol
          class="plugin-steps"
          aria-labelledby="plugin-update-heading"
          data-testid="plugin-update-steps"
        >
          <li>
            Download it and open the zip. If you unzip it instead, take the
            inner
            <code>EDFinder</code> folder, not the one round it.
          </li>
          <li>
            In EDMC open File, Settings, Plugins, and press Open Plugins Folder.
            Then close EDMC: File, Exit.
          </li>
          <li>
            Delete the old <code>EDFinder</code> folder there, drag the new one in,
            and start EDMC. Your key is kept.
          </li>
        </ol>
      {/if}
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
      {#if live.length > 0}
        <YourPcs
          keys={live}
          {busy}
          oncancel={(key) => void cancel(key)}
          onrename={rename}
        />
      {/if}
      <form class="plugin-key-form" onsubmit={(event) => void make(event)}>
        <label for="plugin-key-label">Name for the new key</label>
        <input
          id="plugin-key-label"
          type="text"
          maxlength="60"
          bind:value={label}
          disabled={busy !== null}
        />
        <button
          type="submit"
          class="secondary-button"
          disabled={busy !== null || !label.trim()}
          aria-describedby={label.trim() ? undefined : 'plugin-key-why'}
          data-testid="make-plugin-key"
          >{busy === 'make' ? 'Making…' : 'Make a key'}</button
        >
        <!-- The key is grey until the box holds a name: said beside it. The
             box is empty, with no grey example that looks filled in. -->
        {#if !label.trim() && busy === null}<span
            class="state-copy"
            id="plugin-key-why"
            data-testid="plugin-key-why"
            >Type a name for this PC first, for example “gaming PC”.</span
          >{/if}
      </form>
      {#if problem}
        <p role="alert" data-testid="plugin-keys-problem">{problem}</p>
      {/if}
      {#if loading && keys.length === 0}
        <p aria-live="polite">Loading your keys…</p>
      {:else if live.length === 0}
        <p class="state-copy">You have no keys yet.</p>
      {/if}
    {/if}
    <h3 id="plugin-boxes-heading">Three boxes you can tick</h3>
    <p class="identity-panel-copy">
      In EDMC's Settings, on the ED-Finder tab. All are off until you tick them.
    </p>
    <ul class="plugin-boxes" aria-labelledby="plugin-boxes-heading">
      {#each BOXES as box (box.name)}
        <li>
          <strong>{box.name}</strong>
          <span><b>Sends:</b> {box.sends}</span>
          <span><b>You get:</b> {box.gives}</span>
        </li>
      {/each}
    </ul>
    <button
      type="button"
      class="secondary-button"
      bind:this={sentButton}
      aria-expanded={sentOpen}
      aria-controls="plugin-sent-panel"
      onclick={() => (sentOpen = !sentOpen)}
      data-testid="plugin-sent-open">What is sent</button
    >
    <SidePanel
      id="plugin-sent-panel"
      heading="What is sent"
      subtitle="The EDMC plugin"
      reading
      trigger={() => sentButton}
      open={sentOpen}
      onclose={() => (sentOpen = false)}
    >
      <PluginSent />
    </SidePanel>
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
  /* Three plates side by side, one under the other on a phone. */
  .plugin-boxes {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(14.5rem, 100%), 1fr));
    gap: 0.6rem;
    margin: 0 0 1rem;
    padding: 0;
    list-style: none;
    font-size: 0.9rem;
    line-height: 1.5;
  }
  .plugin-boxes li {
    display: grid;
    gap: 0.35rem;
    align-content: start;
    padding: 0.7rem 0.9rem 0.8rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--row-face);
  }
  .plugin-boxes b {
    color: var(--text-muted);
    font-weight: 650;
  }
  #plugin-boxes-heading {
    margin: 1.4rem 0 0.3rem;
  }
  #plugin-update-heading {
    margin: 0;
  }
  /* The steps, in order, each with its number on a plate of its own. */
  .plugin-steps {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(14.5rem, 100%), 1fr));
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
  .plugin-steps a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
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
