<script lang="ts">
  // Beside the page's title: when the plugin was last heard, Refresh, and the
  // way to what each PC sends.
  import { resolve } from '$app/paths';
  import Term from '$lib/features/explore/Term.svelte';
  import { createYourPcs } from '$lib/features/pcs/your-pcs.svelte';
  import { thisMinute } from '$lib/words/this-minute';
  import { pluginLine } from './haul';
  import type { HaulAsking } from './haul-asking.svelte';
  import './haul-words.css';

  let {
    asking,
    onpcs,
    guide = false,
  }: {
    asking: HaulAsking;
    /** Shows what each PC sends; not given while there is nothing listed. */
    onpcs?: () => void;
    /** The plugin, its steps and its keys stand open on this page. */
    guide?: boolean;
  } = $props();

  // A plugin that was never heard from: whether they have a key at all is
  // asked then, and only then. Without one they are not asked about EDMC.
  const never = $derived(
    asking.answer !== null && !asking.answer.plugin_seen_at,
  );
  const pcs = createYourPcs(() => never);
  const keys = $derived(
    !never || !pcs.known
      ? undefined
      : pcs.keys.some((key) => !key.revoked_at)
        ? ('some' as const)
        : ('none' as const),
  );
  // When the plugin last reached the site, amber once it has been quiet a while.
  const plugin = $derived(
    pluginLine(asking.answer?.plugin_seen_at, thisMinute(), keys),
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
    />: {plugin.text}
    {#if plugin.get && guide}<a
        class="haul-text-button"
        href="#plugin-keys-heading"
        data-testid="haul-set-up-below">Set it up below</a
      >{:else if plugin.get}<a
        class="haul-text-button"
        href={resolve('/account')}
        data-testid="haul-get-plugin"
        >Get the plugin and make a key on Account</a
      >{/if}</span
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
