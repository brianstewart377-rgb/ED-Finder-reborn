<script lang="ts">
  // At the foot of the page: the EDMC plugin, the member's PCs with what each
  // one sends, and their keys.
  import { tick } from 'svelte';
  import { lateParts } from './late-parts';

  let { open = $bindable(false) }: { open?: boolean } = $props();

  const parts = $derived(lateParts.here);
  let setup = $state<HTMLDetailsElement>();
  /** Unfolds it, with the focus on its line. */
  export async function show(): Promise<void> {
    open = true;
    await tick();
    setup?.scrollIntoView?.({ block: 'start' });
    setup?.querySelector('summary')?.focus({ preventScroll: true });
  }
</script>

<details
  class="haul-setup"
  bind:open
  bind:this={setup}
  data-testid="haul-setup"
>
  <summary>The EDMC plugin: your PCs, their keys and the download</summary>
  {#if parts}<parts.PluginKeysPanel />{/if}
</details>

<style>
  .haul-setup {
    margin-block: 1.5rem 1rem;
  }
  .haul-setup summary {
    width: fit-content;
    margin-bottom: 0.5rem;
    color: var(--neon);
    font-size: 0.9rem;
    cursor: pointer;
  }
</style>
