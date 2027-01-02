<script lang="ts" module>
  const VIEWS = [
    { value: 'where', text: 'Where to mine' },
    { value: 'runs', text: 'My runs' },
  ] as const;
  export type MiningView = (typeof VIEWS)[number]['value'];
</script>

<script lang="ts">
  // The Mining page's two views: where to mine, and what the member's own runs gave.
  import { auth } from '$lib/auth/auth';
  import PageHeader from '$lib/components/kit/PageHeader.svelte';
  import Switch from '$lib/components/kit/Switch.svelte';
  import MiningBoard from './MiningBoard.svelte';
  import MyRuns from './MyRuns.svelte';

  let {
    asked = null,
    onview,
  }: {
    /** The view that the address names. */
    asked?: string | null;
    onview?: (view: MiningView) => void;
  } = $props();
  // A link or "Go to" can name another while the page is open.
  let view = $derived<MiningView>(asked === 'runs' ? 'runs' : 'where');
  const show = (next: MiningView): void => {
    view = next;
    onview?.(next);
  };
</script>

{#snippet switches()}<Switch
    label="Mining"
    options={[...VIEWS]}
    value={view}
    onchange={show}
  />{/snippet}
<div class="head">
  <PageHeader
    title="Mining"
    facts={view === 'runs'
      ? 'What your own runs paid, and what one merit costs you.'
      : 'Where a full hold of what you mine pays the most merits, or helps your power most.'}
    switches={$auth.authenticated ? switches : undefined}
  />
</div>
{#if view === 'runs'}<MyRuns />{:else}<MiningBoard />{/if}

<style>
  /* On a phone the two views stand beside the name, and the answer is on the first
     screen. */
  @media (max-width: 40rem) {
    .head :global(.about) {
      flex: 1 1 auto;
    }
    .head:has(:global(.kit-switch-row)) :global(.about p) {
      display: none;
    }
  }
</style>
