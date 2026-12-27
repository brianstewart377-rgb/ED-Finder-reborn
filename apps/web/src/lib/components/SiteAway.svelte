<script lang="ts">
  // In the place of "Sign in": whether they are is what could not be asked. It
  // is asked again by itself (plan-account.svelte.ts).
  import Nothing from './kit/Nothing.svelte';

  let {
    line = false,
  }: {
    /** One line, where it is not all that the page has: in a panel, or over
     * what a visitor sees. */
    line?: boolean;
  } = $props();
</script>

{#if line}
  <p class="state-copy" role="status">
    ED-Finder does not answer just now. This page tries again by itself.
  </p>
{:else}
  <Nothing title="ED-Finder does not answer just now" role="status">
    This page tries again by itself.
  </Nothing>
{/if}
