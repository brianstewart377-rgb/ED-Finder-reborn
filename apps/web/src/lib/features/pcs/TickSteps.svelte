<script lang="ts">
  // How to have the plugin send a member's exploration: the box to tick, and
  // the past to send. The one text for it, wherever it is missing.
  import { resolve } from '$app/paths';
  import type { PluginKey } from '$lib/api/plugin';
  import { auth } from '$lib/auth/auth';
  import { SEND_EXPLORATION } from '$lib/components/plugin-sent';
  import { calledAll } from './who-sends';
  import { tooOld } from './your-pcs';

  let {
    pcs = [],
  }: {
    /** The PCs it is about, by their keys. None: the site does not know. */
    pcs?: readonly PluginKey[];
  } = $props();
  const old = $derived(pcs.find(tooOld));
</script>

<div class="steps">
  {#if old}
    <!-- eslint-disable svelte/no-navigation-without-resolve -- the API's download, not a page of the app -->
    <p>
      The plugin there is {old.plugin_version}, and it cannot send exploration.
      First
      <a href="/api/v1/plugin/download" download>download {old.newer_version}</a
      >, put it in place of the old one and restart EDMC. Your key is kept.
    </p>
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
  {/if}
  <ol>
    {#if pcs.length > 0}
      <li>
        On <strong>{calledAll(pcs, $auth.user?.commander_names)}</strong>, in
        EDMC, open File, Settings, and the ED-Finder tab.
      </li>
    {:else}
      <li>In EDMC open File, Settings, and the ED-Finder tab.</li>
    {/if}
    <li>Tick <strong>{SEND_EXPLORATION.name}</strong> and press Save or OK.</li>
    <li>In EDMC’s main window press <strong>Send past journals</strong>.</li>
  </ol>
  <p>
    From then on they come by themselves as you play. It sends {SEND_EXPLORATION.sends}
    Only you can see them.
  </p>
  {#if pcs.length > 0}
    <p>
      Is it ticked already? Then EDMC’s main window says what is in the way.
    </p>
  {:else}
    <p>
      Is there no such box? Then your plugin is an older one. The newest is on
      your <a href={resolve('/account')}>Account page</a>.
    </p>
  {/if}
</div>

<style>
  .steps {
    display: grid;
    gap: 0.9rem;
    font-size: 0.95rem;
    line-height: 1.55;
  }
  p,
  ol {
    margin: 0;
  }
  ol {
    display: grid;
    gap: 0.6rem;
    padding-left: 1.4rem;
    list-style: decimal;
  }
  a {
    color: var(--neon-hi);
    text-decoration: underline;
    text-underline-offset: 0.2rem;
  }
</style>
