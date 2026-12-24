<script lang="ts">
  // Beside the page's title: when the plugin was last heard, Refresh, and the
  // way to what each PC sends.
  import Term from '$lib/features/explore/Term.svelte';
  import { thisMinute } from '$lib/words/this-minute';
  import { pluginLine } from './haul';
  import type { HaulAsking } from './haul-asking.svelte';
  import './haul-words.css';

  let {
    asking,
    onpcs,
  }: {
    asking: HaulAsking;
    /** Shows what each PC sends; not given while there is nothing listed. */
    onpcs?: () => void;
  } = $props();

  // When the plugin last reached the site, amber once it has been quiet a while.
  const plugin = $derived(
    pluginLine(asking.answer?.plugin_seen_at, thisMinute()),
  );
</script>

<div class="haul-status">
  <span
    class="haul-plugin"
    class:haul-plugin-quiet={plugin.quiet}
    data-testid="haul-plugin-line"
    ><Term
      label="Plugin"
      help="When ED-Finder's plugin for EDMC last sent something. Haul only learns what happens while the game and EDMC are running."
    />: {plugin.text}</span
  >
  <button
    type="button"
    class="haul-text-button"
    onclick={() => void asking.refresh()}
    disabled={asking.loading}
    data-testid="haul-refresh"
    >{asking.loading ? 'Refreshing…' : 'Refresh'}</button
  >
  {#if onpcs}
    <button
      type="button"
      class="haul-text-button"
      onclick={onpcs}
      data-testid="haul-your-pcs">Your PCs</button
    >
  {/if}
</div>

<style>
  .haul-status {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 1.25rem;
  }
  .haul-plugin-quiet {
    color: var(--warn);
  }
</style>
