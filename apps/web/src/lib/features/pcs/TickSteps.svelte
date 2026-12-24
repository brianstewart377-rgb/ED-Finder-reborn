<script lang="ts">
  // How to have the plugin send a member's exploration: the box to tick, and
  // the past to send.
  import { SEND_EXPLORATION } from '$lib/components/plugin-sent';

  let {
    pc = null,
  }: {
    /** The PC it is about, by the name of its key. */
    pc?: string | null;
  } = $props();
</script>

<ol>
  <li>
    {#if pc}On <strong>{pc}</strong>, in EDMC,{:else}In EDMC{/if} open File, Settings,
    and the ED-Finder tab.
  </li>
  <li>Tick <strong>{SEND_EXPLORATION.name}</strong> and press OK.</li>
  <li>In EDMC’s main window press <strong>Send past journals</strong>.</li>
</ol>
<p>
  From then on they come by themselves as you play. It sends {SEND_EXPLORATION.sends}
  Only you can see them.
</p>

<style>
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
</style>
